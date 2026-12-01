/**
 * Funciones de IA del panel (autenticadas, con la versión legal vigente y rate limit por usuario):
 *  - POST /api/ai/chat      AI Concierge con RAG: en cada llamada el <contexto> real del evento activo (sesiones del
 *                           día con sala y speakers, check-ins, próxima sesión, misiones con progreso, matches y
 *                           conexiones) es la única fuente de verdad (src/lib/concierge-guard.js: reglas, historial
 *                           limpio y control de la respuesta). Cada pregunta y respuesta se guardan en
 *                           concierge_messages (GET /api/me/concierge); sin `history` en el cuerpo, el historial
 *                           sale de ahí, solo el del mismo evento (12 mensajes, 2000 car.).
 *  - POST /api/ai/simulate  Simulador de networking: el contacto responde en un chat 1:1.
 *  - POST /api/ai/dossier   Dossier redactado por el LLM con check-ins, conexiones y XP reales; se guarda en dossiers.
 * Al proveedor solo se envía lo que cubren los permisos del usuario (aiProfile); nunca correo ni ids.
 * Sin AI_API_KEY o si el proveedor falla → 503 ai_unavailable (el frontend responde con su contenido local).
 */
import { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { config } from "../config.js";
import { pool, query, tx } from "../db.js";
import { generate } from "../lib/ai.js";
import { loadConciergeHistory, saveConciergeTurn } from "../lib/concierge.js";
import { buildConciergeContext, cleanHistory, conciergeSystem, guardReply } from "../lib/concierge-guard.js";
import { dossierSummary, saveDossier } from "../lib/dossier.js";
import { HttpError } from "../lib/http.js";
import { aiProfile, conciergeExtras, eventContext } from "../lib/queries.js";
import { toDossier } from "../lib/serialize.js";

const router = Router();

// Rate limit por usuario y por minuto (antes de comprobar la key: protege también al proveedor)
router.use(rateLimit({
  windowMs: 60_000,
  limit: config.ai.rateLimit,
  keyGenerator: (req) => req.user.id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: "rate_limited", message: "Demasiadas peticiones a la IA: espera un minuto" }),
}));

const lang = z.enum(["es", "en"]).default("es");
const HISTORY_MAX = 12;
const historyItems = z.array(z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string().trim().min(1).max(2000),
}).strict()).max(HISTORY_MAX);
const history = historyItems.default([]);

const LANG_RULE = { es: "Responde en español de Colombia.", en: "Respond in English." };
const json = (v) => JSON.stringify(v, null, 0);

/** Historial acotado + mensaje nuevo, empezando siempre por un turno del usuario */
function turns(hist, message) {
  const h = hist.slice();
  while (h.length && h[0].role !== "user") h.shift();
  return [...h, { role: "user", content: message }];
}

// POST /api/ai/chat { message, history?, eventId?, day?, lang? } → { reply, sources }
const chatSchema = z.object({
  message: z.string().trim().min(1).max(1000),
  history: historyItems.optional(),          // sin enviar = el guardado en el servidor
  save: z.boolean().default(true),           // false = no guarda la pregunta ni la respuesta
  eventId: z.string().max(40).optional(),
  day: z.number().int().min(0).max(30).optional(),
  lang,
}).strict();

router.post("/chat", async (req, res) => {
  const body = chatSchema.parse(req.body ?? {});
  const [{ profile, scopes }, ctx] = await Promise.all([
    aiProfile(pool, req.user), eventContext(pool, req.user, body.eventId, body.day),
  ]);
  const eventId = ctx?.event?.id ?? null;
  // Historial del mismo evento (nunca se mezclan conversaciones de eventos distintos), sin auto-correcciones
  const [extras, stored] = await Promise.all([
    conciergeExtras(pool, req.user, scopes, eventId),
    body.history ? null : loadConciergeHistory(pool, req.user.id, HISTORY_MAX, eventId),
  ]);
  const context = buildConciergeContext({ profile, scopes, ctx, extras });
  const system = conciergeSystem(context, body.lang);
  const hist = cleanHistory(body.history ?? stored);
  // Si la respuesta se auto-corrige del todo o cita algo que no está en el contexto, se reintenta una vez sin
  // historial (la causa habitual es un turno viejo); si sigue mal → 503 y el frontend usa su respuesta local.
  let guarded = null;
  for (const messages of [turns(hist, body.message), turns([], body.message)]) {
    const { text: raw } = await generate({ system, messages, maxTokens: 1024, effort: "low" });
    guarded = guardReply(raw, context);
    if (guarded.ok) break;
    console.error(`[IA] respuesta del Concierge descartada (${guarded.reason})`);
    if (!hist.length) break;
  }
  if (!guarded.ok) throw new HttpError(503, "La IA no está disponible ahora", "ai_unavailable");
  const text = guarded.text;
  const sources = context.sesionesDelDia.filter((s) => text.includes(s.titulo)).map((s) => ({ code: s.code, title: s.titulo, time: s.hora, room: s.sala ?? "" }));
  // Solo se guarda lo que sí respondió el modelo (un 503 no deja una pregunta sin respuesta en el historial)
  const saved = body.save ? await saveConciergeTurn(pool, req.user.id, eventId, body.message, text, sources) : null;
  res.json({ reply: text, sources, eventId, ...(saved ? { messageIds: saved } : {}) });
});

// POST /api/ai/simulate { contactId | contactName, message, history?, lang? } → { reply }
const simulateSchema = z.object({
  contactId: z.number().int().positive().optional(),
  contactName: z.string().trim().min(1).max(120).optional(),
  message: z.string().trim().min(1).max(600),
  history,
  lang,
}).strict().refine((o) => o.contactId || o.contactName, "Envía contactId o contactName");

router.post("/simulate", async (req, res) => {
  const body = simulateSchema.parse(req.body ?? {});
  const { rows: [ct] } = body.contactId
    ? await query("SELECT * FROM contacts WHERE id = $1", [body.contactId])
    : await query("SELECT * FROM contacts WHERE name = $1", [body.contactName]);
  if (!ct) throw new HttpError(404, `No existe el contacto ${body.contactId ?? body.contactName}`);
  const { profile } = await aiProfile(pool, req.user);
  const system = [
    `Interpretas a ${ct.name}, asistente de un Summit de tecnología y negocios en Colombia, en un chat 1:1 de networking dentro de la app KNET.`,
    "Habla en primera persona, con tono profesional y cercano, como en un chat real: 1 a 3 frases, sin Markdown.",
    "Mantente fiel a tu perfil; no inventes datos de contacto (teléfono, correo) ni compromisos fuera del Summit. Si te proponen un café, responde con naturalidad.",
    "Es una simulación para practicar networking: no reveles que eres una IA salvo que te lo pregunten directamente.",
    LANG_RULE[body.lang],
    `<tu_perfil>\n${json({ nombre: ct.name, titular: ct.headline, industria: ct.industry, intereses: ct.interests, teGusta: ct.likes, objetivo: ct.goal })}\n</tu_perfil>`,
    `<con_quien_hablas>\n${json(profile)}\n</con_quien_hablas>`,
  ].join("\n");
  const { text } = await generate({ system, messages: turns(body.history, body.message), maxTokens: 512, effort: "low" });
  res.json({ reply: text });
});

// POST /api/ai/dossier { eventId, lang? } → { dossier } (mismo contrato que /api/me/dossiers/:eventId)
const DossierText = z.object({
  resumen: z.string().describe("Párrafo de 2 a 4 frases con lo que logró en el evento"),
  ideas: z.array(z.string()).describe("3 a 6 ideas clave aprendidas, una frase cada una"),
  plan: z.array(z.string()).describe("4 a 8 acciones concretas para los próximos 30 días"),
  paraTi: z.string().describe("Recomendación personal de 1 a 3 frases según su cargo e intereses"),
});

router.post("/dossier", async (req, res) => {
  const body = z.object({ eventId: z.string().min(1).max(40), lang }).strict().parse(req.body ?? {});
  const [summary, { profile, scopes }] = await Promise.all([dossierSummary(pool, req.user, body.eventId), aiProfile(pool, req.user)]);
  const { rows: xpByReason } = await query(
    "SELECT reason, sum(amount)::int AS xp, count(*)::int AS veces FROM xp_ledger WHERE user_id = $1 GROUP BY reason ORDER BY reason",
    [req.user.id]);
  const activity = {
    asistente: profile,
    evento: { nombre: summary.event.name, ciudad: summary.event.city },
    sesionesConCheckIn: summary.sessionsAttended.map((s) => s.title).filter(Boolean),
    // La red solo se comparte con el proveedor si el permiso «network» está concedido
    // Otros usuarios reales no autorizaron enviar sus datos al proveedor: de ellos solo va el número
    conexiones: scopes.network
      ? summary.contacts.filter((c) => !c.isUser).map((c) => ({ nombre: c.name, titular: c.headline, contexto: c.context || undefined }))
      : `${summary.contacts.length} (sin permiso para detallarlas)`,
    conexionesConAsistentes: scopes.network ? summary.contacts.filter((c) => c.isUser).length : undefined,
    misionesCompletadas: summary.missionsCompleted,
    xp: { total: summary.xp, nivel: summary.level, nombreNivel: summary.levelName, porMotivo: xpByReason },
  };
  const system = [
    "Redactas el Dossier post-evento de KNET: un informe breve y accionable para el asistente.",
    "Básate SOLO en la actividad del bloque <actividad>; no inventes sesiones, personas ni cifras. Si hay poca actividad, dilo con tacto y enfoca el plan en retomar contactos y asistir a más sesiones.",
    "Escribe en segunda persona, frases cortas, sin Markdown.",
    LANG_RULE[body.lang],
  ].join("\n");
  const { data, model } = await generate({
    system,
    messages: [{ role: "user", content: `<actividad>\n${json(activity)}\n</actividad>\nGenera el Dossier.` }],
    maxTokens: 4096,
    effort: "medium",
    format: DossierText,
  });
  const clip = (arr, max, len) => arr.map((x) => String(x).trim()).filter(Boolean).slice(0, max).map((x) => x.slice(0, len));
  const { row, created } = await tx(async (c) => {
    const fresh = await dossierSummary(c, req.user, body.eventId); // por si cambió durante la generación
    return saveDossier(c, req.user.id, fresh.event.id, {
      ideas: clip(data.ideas, 20, 500),
      plan: clip(data.plan, 30, 300),
      notes: String(data.resumen).slice(0, 5000),
      paraTi: String(data.paraTi).slice(0, 1000),
      summary: fresh,
      generatedBy: "ai",
      model,
    });
  });
  res.status(created ? 201 : 200).json({ dossier: toDossier(row) });
});

export default router;
