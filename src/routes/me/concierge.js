/**
 * Historial del AI Concierge (knet-backend#19).
 *   GET    /api/me/concierge?limit=40  → { messages } en orden cronológico (los más recientes)
 *   POST   /api/me/concierge { messages: [{ role, content, at? }] } → sube el chat que el navegador tenía
 *          sin cuenta (solo si el historial del servidor está vacío; si no, 409 history_exists)
 *   DELETE /api/me/concierge           → borra el historial
 * Las preguntas nuevas se guardan solas desde POST /api/ai/chat.
 */
import { Router } from "express";
import { z } from "zod";
import { query, tx } from "../../db.js";
import { CONCIERGE_KEEP, toConciergeMessage } from "../../lib/concierge.js";
import { HttpError } from "../../lib/http.js";

const router = Router();

router.get("/", async (req, res) => {
  const { limit } = z.object({ limit: z.coerce.number().int().min(1).max(CONCIERGE_KEEP).default(40) }).parse(req.query);
  const { rows } = await query(
    "SELECT * FROM concierge_messages WHERE user_id = $1 ORDER BY id DESC LIMIT $2", [req.user.id, limit]);
  res.json({ messages: rows.reverse().map(toConciergeMessage) });
});

const importSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(["user", "assistant"]),
    content: z.string().trim().min(1).max(2000),
  }).strict()).min(1).max(40),
}).strict();

router.post("/", async (req, res) => {
  const { messages } = importSchema.parse(req.body ?? {});
  const saved = await tx(async (c) => {
    await c.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [req.user.id]); // dos subidas a la vez
    const { rowCount } = await c.query("SELECT 1 FROM concierge_messages WHERE user_id = $1 LIMIT 1", [req.user.id]);
    if (rowCount) throw new HttpError(409, "Ya hay un historial guardado en tu cuenta", "history_exists");
    for (const m of messages) {
      await c.query("INSERT INTO concierge_messages (user_id, role, content) VALUES ($1, $2, $3)", [req.user.id, m.role, m.content]);
    }
    return messages.length;
  });
  res.status(201).json({ saved });
});

router.delete("/", async (req, res) => {
  const { rowCount } = await query("DELETE FROM concierge_messages WHERE user_id = $1", [req.user.id]);
  res.json({ deleted: rowCount });
});

export default router;
