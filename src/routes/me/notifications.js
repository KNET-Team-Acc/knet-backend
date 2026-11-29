/**
 * Centro de notificaciones (knet-backend#19). Las genera el panel (XP, niveles, conexiones, recordatorios,
 * encuestas…) y el servidor las guarda para verlas en cualquier dispositivo de la cuenta.
 *   GET    /api/me/notifications?limit=40       → { notifications, unread }
 *   POST   /api/me/notifications { items: [...] } → guarda 1–40 (idempotente por `id`, el que generó el cliente)
 *   POST   /api/me/notifications/read { ids? }  → marca como leídas esas (o todas sin `ids`)
 *   DELETE /api/me/notifications[/:id]          → borra una o todas
 * Lo nuevo se publica por SSE (notification.new / notification.read) a las demás sesiones, después de confirmar.
 */
import { Router } from "express";
import { z } from "zod";
import { query, tx } from "../../db.js";
import { publish } from "../../lib/events-bus.js";

const router = Router();
export const NOTIF_KEEP = 100; // por usuario; las más viejas se borran

const clientId = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/, "Id de notificación no válido");
const item = z.object({
  id: clientId,
  type: z.string().regex(/^[a-z]{1,20}$/, "Tipo de notificación no válido"),
  title: z.string().trim().min(1).max(200),
  sub: z.string().trim().max(300).default(""),
  data: z.record(z.string(), z.unknown()).refine((d) => Buffer.byteLength(JSON.stringify(d)) <= 1024, "data admite hasta 1 KB").default({}),
  read: z.boolean().default(false),
  // Hora en que la generó el cliente (ms o ISO); nunca en el futuro
  at: z.union([z.number().int().positive(), z.string().datetime({ offset: true })]).optional(),
}).strict();

export const toNotification = (r) => ({
  id: r.client_id,
  type: r.type,
  title: r.title,
  sub: r.sub,
  data: r.data || {},
  read: !!r.read_at,
  at: new Date(r.created_at).getTime(),
});

const when = (at) => {
  const t = at === undefined ? Date.now() : new Date(at).getTime();
  return new Date(Number.isFinite(t) ? Math.min(t, Date.now()) : Date.now());
};

router.get("/", async (req, res) => {
  const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(NOTIF_KEEP).default(40) }).parse(req.query);
  const [{ rows }, { rows: [{ unread }] }] = await Promise.all([
    query("SELECT * FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2", [req.user.id, limit]),
    query("SELECT count(*)::int AS unread FROM notifications WHERE user_id = $1 AND read_at IS NULL", [req.user.id]),
  ]);
  res.json({ notifications: rows.map(toNotification), unread });
});

router.post("/", async (req, res) => {
  const { items } = z.object({ items: z.array(item).min(1).max(40) }).strict().parse(req.body ?? {});
  const created = await tx(async (c) => {
    const out = [];
    for (const n of items) {
      const { rows: [r] } = await c.query(
        `INSERT INTO notifications (user_id, client_id, type, title, sub, data, read_at, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, CASE WHEN $7 THEN now() END, $8)
         ON CONFLICT (user_id, client_id) DO NOTHING RETURNING *`,
        [req.user.id, n.id, n.type, n.title, n.sub, n.data, n.read, when(n.at)]);
      if (r) out.push(r);
    }
    await c.query(
      `DELETE FROM notifications WHERE user_id = $1 AND id NOT IN (
         SELECT id FROM notifications WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2)`,
      [req.user.id, NOTIF_KEEP]);
    return out;
  });
  for (const r of created) publish(req.user.id, "notification.new", { notification: toNotification(r) });
  res.status(created.length ? 201 : 200).json({ created: created.length, notifications: created.map(toNotification) });
});

router.post("/read", async (req, res) => {
  const { ids } = z.object({ ids: z.array(clientId).max(NOTIF_KEEP).optional() }).strict().parse(req.body ?? {});
  const { rowCount } = ids
    ? await query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL AND client_id = ANY($2)", [req.user.id, ids])
    : await query("UPDATE notifications SET read_at = now() WHERE user_id = $1 AND read_at IS NULL", [req.user.id]);
  if (rowCount) publish(req.user.id, "notification.read", { ids: ids ?? null });
  res.json({ updated: rowCount });
});

router.delete("/", async (req, res) => {
  const { rowCount } = await query("DELETE FROM notifications WHERE user_id = $1", [req.user.id]);
  res.json({ deleted: rowCount });
});

router.delete("/:id", async (req, res) => {
  const id = clientId.parse(req.params.id);
  const { rowCount } = await query("DELETE FROM notifications WHERE user_id = $1 AND client_id = $2", [req.user.id, id]);
  res.status(rowCount ? 200 : 404).json({ deleted: rowCount });
});

export default router;
