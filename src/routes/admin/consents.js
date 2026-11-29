/**
 * Registro de consentimientos para el Responsable del tratamiento (knet-backend#19). Solo cuentas admin.
 *   GET  /api/admin/consents?q=&status=all|linked|unlinked&limit=&offset=  → titulares con su cadena verificada
 *   GET  /api/admin/consents/export?format=csv|json&status=                → todos los registros (descarga)
 *   GET  /api/admin/consents/purges                                       → auditoría de las purgas
 *   GET  /api/admin/consents/purge                                        → vista previa de lo que se purgaría hoy
 *   POST /api/admin/consents/purge { reason, confirm: "PURGAR" }          → purga auditada (src/lib/consent-purge.js)
 *   GET  /api/admin/consents/:subjectId                                   → cadena completa de un titular
 * El correo y el nombre solo salen de titulares con cuenta vigente (los suprimidos ya no los tienen).
 */
import { Router } from "express";
import { z } from "zod";
import { config } from "../../config.js";
import { query, tx } from "../../db.js";
import { executePurge, purgeCandidates, toPurge } from "../../lib/consent-purge.js";
import { verifyChain } from "../../lib/consents.js";
import { HttpError } from "../../lib/http.js";
import { toConsent } from "../../lib/serialize.js";
import { requireRole } from "../../middleware/roles.js";

const router = Router();
router.use(requireRole("admin"));

const EXPORT_MAX = 50_000;
const UUID = z.string().uuid("subjectId debe ser un UUID");
const statusSchema = z.enum(["all", "linked", "unlinked"]).default("all");
const STATUS_SQL = { all: "true", linked: "bool_or(c.user_id IS NOT NULL)", unlinked: "bool_and(c.user_id IS NULL)" };

/** Cadenas de los titulares pedidos → Map(subjectId → { valid, brokenAt }) */
async function chainsOf(subjectIds) {
  if (!subjectIds.length) return new Map();
  const { rows } = await query("SELECT * FROM consents WHERE subject_id = ANY($1) ORDER BY subject_id, id", [subjectIds]);
  const by = new Map();
  for (const r of rows) { if (!by.has(r.subject_id)) by.set(r.subject_id, []); by.get(r.subject_id).push(r); }
  return new Map([...by].map(([id, list]) => [id, verifyChain(list)]));
}

router.get("/", async (req, res) => {
  const q = z.object({
    q: z.string().trim().max(120).optional(),
    status: statusSchema,
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  }).parse(req.query);
  const params = [q.limit, q.offset];
  let search = "";
  if (q.q) { params.push(`%${q.q.toLowerCase()}%`); search = `AND (lower(u.email) LIKE $3 OR lower(u.name) LIKE $3 OR c.subject_id::text LIKE $3)`; }
  const { rows } = await query(
    `SELECT c.subject_id, max(u.email) AS email, max(u.name) AS name, bool_or(c.user_id IS NOT NULL) AS linked,
            count(*)::int AS records, min(c.created_at) AS first_at, max(c.created_at) AS last_at,
            (array_agg(c.event_type ORDER BY c.id DESC))[1] AS last_type, count(*) OVER ()::int AS total
       FROM consents c LEFT JOIN users u ON u.id = c.user_id
      WHERE true ${search}
      GROUP BY c.subject_id HAVING ${STATUS_SQL[q.status]}
      ORDER BY max(c.created_at) DESC LIMIT $1 OFFSET $2`, params);
  const chains = await chainsOf(rows.map((r) => r.subject_id));
  res.json({
    subjects: rows.map((r) => ({
      subjectId: r.subject_id, linked: r.linked, email: r.linked ? r.email : null, name: r.linked ? r.name : null,
      records: r.records, firstAt: r.first_at, lastAt: r.last_at, lastType: r.last_type, chain: chains.get(r.subject_id),
    })),
    total: rows[0]?.total ?? 0,
    retentionDays: config.consentRetentionDays,
  });
});

/** Neutraliza celdas que una hoja de cálculo interpretaría como fórmula */
const cell = (v) => {
  let s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

router.get("/export", async (req, res) => {
  const q = z.object({ format: z.enum(["csv", "json"]).default("json"), status: statusSchema }).parse(req.query);
  const { rows } = await query(
    `SELECT c.*, u.email, u.name FROM consents c LEFT JOIN users u ON u.id = c.user_id
      WHERE c.subject_id IN (SELECT subject_id FROM consents c GROUP BY subject_id HAVING ${STATUS_SQL[q.status]})
      ORDER BY c.subject_id, c.id LIMIT $1`, [EXPORT_MAX + 1]);
  if (rows.length > EXPORT_MAX) throw new HttpError(413, `El registro supera ${EXPORT_MAX} filas: exporta por estado (status)`, "export_too_large");
  const by = new Map();
  for (const r of rows) { if (!by.has(r.subject_id)) by.set(r.subject_id, []); by.get(r.subject_id).push(r); }
  const chains = new Map([...by].map(([id, list]) => [id, verifyChain(list)]));
  const stamp = new Date().toISOString().slice(0, 10);
  res.set("Cache-Control", "no-store");

  if (q.format === "json") {
    res.set("Content-Disposition", `attachment; filename="knet-consentimientos-${stamp}.json"`);
    return res.json({
      exportedAt: new Date().toISOString(),
      retentionDays: config.consentRetentionDays,
      subjects: [...by].map(([id, list]) => ({
        subjectId: id, linked: list.some((r) => r.user_id), email: list.find((r) => r.email)?.email ?? null,
        name: list.find((r) => r.name)?.name ?? null, chain: chains.get(id), consents: list.map(toConsent),
      })),
    });
  }
  const head = ["subject_id", "vinculado", "correo", "nombre", "id", "tipo", "fecha", "payload", "cliente", "prev_hash", "hash", "cadena_valida"];
  const lines = rows.map((r) => [r.subject_id, r.user_id ? "sí" : "no", r.email, r.name, r.id, r.event_type,
    new Date(r.created_at).toISOString(), r.payload, r.client, r.prev_hash, r.hash, chains.get(r.subject_id).valid ? "sí" : "no"].map(cell).join(","));
  res.set("Content-Type", "text/csv; charset=utf-8");
  res.set("Content-Disposition", `attachment; filename="knet-consentimientos-${stamp}.csv"`);
  res.send(`﻿${head.join(",")}\r\n${lines.join("\r\n")}\r\n`);
});

router.get("/purges", async (_req, res) => {
  const { rows } = await query("SELECT * FROM consent_purges ORDER BY id DESC LIMIT 100");
  res.json({ purges: rows.map(toPurge) });
});

router.get("/purge", async (_req, res) => {
  const plan = await purgeCandidates({ query }, config.consentRetentionDays);
  res.json({ retentionDays: config.consentRetentionDays, cutoff: plan.cutoff.toISOString(), subjects: plan.subjects.length, records: plan.records, preview: plan.subjects.slice(0, 50) });
});

router.post("/purge", async (req, res) => {
  const body = z.object({
    reason: z.string().trim().min(3).max(300),
    confirm: z.literal("PURGAR", { message: "Escribe PURGAR en confirm para ejecutar la purga" }),
  }).strict().parse(req.body ?? {});
  const audit = await tx((c) => executePurge(c, {
    retentionDays: config.consentRetentionDays,
    runBy: { id: req.user.id, label: req.user.email },
    reason: body.reason,
  }));
  res.status(201).json({ purge: toPurge(audit) });
});

router.get("/:subjectId", async (req, res) => {
  const id = UUID.parse(req.params.subjectId);
  const { rows } = await query(
    "SELECT c.*, u.email, u.name FROM consents c LEFT JOIN users u ON u.id = c.user_id WHERE c.subject_id = $1 ORDER BY c.id", [id]);
  if (!rows.length) throw new HttpError(404, "No hay registros de ese titular");
  const linked = rows.some((r) => r.user_id);
  res.json({
    subjectId: id, linked, email: linked ? rows.find((r) => r.email)?.email : null, name: linked ? rows.find((r) => r.name)?.name : null,
    consents: rows.map(toConsent), chain: verifyChain(rows),
  });
});

export default router;
