/**
 * Preguntas de asistentes en una sesión (knet-frontend#71). Solo las ve quien las hizo; no se ligan a un speaker.
 *   POST /api/me/questions { sessionCode, text } → 201 { question }
 *   GET  /api/me/questions?eventId= → { questions } (las propias)
 * Son la evidencia de las misiones «Haz una pregunta…» (src/lib/mission-goals.js).
 */
import { Router } from "express";
import { z } from "zod";
import { pool, tx } from "../../db.js";
import { publish } from "../../lib/events-bus.js";
import { HttpError } from "../../lib/http.js";
import { denyAdmin } from "../../middleware/roles.js";
import { sessionCode } from "./checkins.js";

const router = Router();
const MAX_PER_SESSION = 20;

const postSchema = z.object({
  sessionCode,
  text: z.string().trim().min(3, "La pregunta debe tener al menos 3 caracteres").max(500, "La pregunta admite hasta 500 caracteres"),
}).strict();

const toQuestion = (q) => ({ id: String(q.id), eventId: q.event_id, sessionCode: q.session_code, text: q.text, createdAt: q.created_at });

router.get("/", async (req, res) => {
  const eventId = z.string().max(40).optional().parse(req.query.eventId);
  const { rows } = await pool.query(
    `SELECT * FROM session_questions WHERE user_id = $1 AND ($2::text IS NULL OR event_id = $2) ORDER BY id`,
    [req.user.id, eventId ?? null]);
  res.json({ questions: rows.map(toQuestion) });
});

router.post("/", denyAdmin(), async (req, res) => {
  const b = postSchema.parse(req.body ?? {});
  const eventId = b.sessionCode.split(":")[0];
  const q = await tx(async (c) => {
    const { rowCount: ses } = await c.query("SELECT 1 FROM sessions WHERE code = $1 LIMIT 1", [b.sessionCode]);
    if (!ses) throw new HttpError(404, `No existe la sesión ${b.sessionCode}`);
    const { rowCount: reg } = await c.query("SELECT 1 FROM registrations WHERE user_id = $1 AND event_id = $2", [req.user.id, eventId]);
    if (!reg) throw new HttpError(403, "Inscríbete al evento para hacer preguntas en sus sesiones", "not_registered");
    const { rows: [n] } = await c.query(
      "SELECT count(*)::int AS n FROM session_questions WHERE user_id = $1 AND session_code = $2", [req.user.id, b.sessionCode]);
    if (n.n >= MAX_PER_SESSION) throw new HttpError(429, `Puedes hacer hasta ${MAX_PER_SESSION} preguntas por sesión`, "too_many_questions");
    const { rows: [row] } = await c.query(
      "INSERT INTO session_questions (user_id, event_id, session_code, text) VALUES ($1, $2, $3, $4) RETURNING *",
      [req.user.id, eventId, b.sessionCode, b.text.replace(/[<>]/g, "")]);
    return row;
  });
  const question = toQuestion(q);
  publish(req.user.id, "question.created", { question });
  res.status(201).json({ question });
});

export default router;
