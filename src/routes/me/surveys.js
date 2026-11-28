/**
 * Encuestas de satisfacción (SurveyModal del frontend, knet-backend#27).
 *   POST /api/me/surveys/:eventId { rating, aspects?, nps?, best?, comment?, sessionCode? }
 * Una por persona y evento (o por charla con sessionCode); enviarla otra vez la actualiza. Solo inscritos.
 * El organizador ve el resumen en GET /api/admin/events/:id/surveys (sin datos de quién respondió).
 */
import { Router } from "express";
import { z } from "zod";
import { tx } from "../../db.js";
import { HttpError } from "../../lib/http.js";
import { denyAdmin } from "../../middleware/roles.js";

const router = Router();

const stars = z.number().int().min(1, "Califica de 1 a 5").max(5, "Califica de 1 a 5");
const surveySchema = z.object({
  rating: stars,
  aspects: z.record(z.string().regex(/^[a-z]{1,20}$/, "Aspecto no válido"), stars)
    .refine((o) => Object.keys(o).length <= 8, "Hasta 8 aspectos").optional(),
  nps: z.number().int().min(0, "El NPS va de 0 a 10").max(10, "El NPS va de 0 a 10").nullable().optional(),
  best: z.array(z.string().trim().min(1).max(60)).max(10, "Hasta 10 opciones").optional(),
  comment: z.string().trim().max(400, "El comentario admite hasta 400 caracteres").optional(),
  sessionCode: z.string().regex(/^[a-z0-9]{1,24}:\d{1,2}:\d{1,2}$/, "Código de charla no válido").nullable().optional(),
}).strict();

router.post("/:eventId", denyAdmin(), async (req, res) => {
  const b = surveySchema.parse(req.body ?? {});
  const eventId = req.params.eventId;
  const saved = await tx(async (c) => {
    const { rowCount: reg } = await c.query("SELECT 1 FROM registrations WHERE user_id = $1 AND event_id = $2", [req.user.id, eventId]);
    if (!reg) {
      const { rowCount: exists } = await c.query("SELECT 1 FROM events WHERE id = $1", [eventId]);
      if (!exists) throw new HttpError(404, `No existe el evento ${eventId}`);
      throw new HttpError(403, "Solo quienes se inscribieron pueden calificar este evento", "not_registered");
    }
    const code = b.sessionCode || "";
    if (code) {
      const { rowCount } = await c.query("SELECT 1 FROM sessions WHERE code = $1 AND event_id = $2 LIMIT 1", [code, eventId]);
      if (!rowCount) throw new HttpError(404, `No existe la charla ${code} en este evento`);
    }
    const answers = { aspects: b.aspects ?? {}, nps: b.nps ?? null, best: [...new Set(b.best ?? [])] };
    const { rows: [row] } = await c.query(
      `INSERT INTO event_surveys (user_id, event_id, session_code, rating, answers, comment) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, event_id, session_code) DO UPDATE
         SET rating = EXCLUDED.rating, answers = EXCLUDED.answers, comment = EXCLUDED.comment, updated_at = now()
       RETURNING (xmax = 0) AS created, rating, answers, comment, updated_at`,
      [req.user.id, eventId, code, b.rating, answers, (b.comment ?? "").replace(/[<>]/g, "")]);
    return row;
  });
  res.status(saved.created ? 201 : 200).json({
    survey: { eventId, sessionCode: b.sessionCode || null, rating: saved.rating, answers: saved.answers, comment: saved.comment, updatedAt: saved.updated_at },
    created: saved.created,
  });
});

export default router;
