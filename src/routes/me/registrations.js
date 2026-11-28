import { Router } from "express";
import { query, tx } from "../../db.js";
import { HttpError } from "../../lib/http.js";
import { levelInfo } from "../../lib/levels.js";
import { denyAdmin } from "../../middleware/roles.js";

const router = Router();

// GET /api/me/registrations
router.get("/", async (req, res) => {
  const { rows } = await query(
    `SELECT r.event_id AS "eventId", e.name, e.city, r.created_at AS "createdAt"
       FROM registrations r JOIN events e ON e.id = r.event_id
      WHERE r.user_id = $1 ORDER BY r.created_at`, [req.user.id]);
  res.json({ registrations: rows });
});

// POST /api/me/registrations/:eventId → inscribirse (respeta los eventos exclusivos por nivel y el aforo).
// El evento se bloquea (FOR UPDATE) mientras se cuenta: dos peticiones por la última plaza se atienden de una en
// una y solo una entra; la otra recibe 409 event_full. Volver a inscribirse ya inscrito sigue siendo 200.
router.post("/:eventId", denyAdmin(), async (req, res) => {
  const out = await tx(async (c) => {
    // Los borradores del panel de creador no admiten inscripciones hasta publicarse
    const { rows: [ev] } = await c.query(
      "SELECT id, name, min_level, capacity FROM events WHERE id = $1 AND status = 'published' FOR UPDATE", [req.params.eventId]);
    if (!ev) throw new HttpError(404, `No existe el evento ${req.params.eventId}`);
    const { level } = levelInfo(req.user.xp);
    if (level < ev.min_level) throw new HttpError(403, `«${ev.name}» es exclusivo del nivel ${ev.min_level}; vas en el nivel ${level}`);
    const { rowCount: already } = await c.query("SELECT 1 FROM registrations WHERE user_id = $1 AND event_id = $2", [req.user.id, ev.id]);
    if (already) return { ev, created: false };
    if (ev.capacity != null) {
      const { rows: [r] } = await c.query("SELECT count(*)::int AS n FROM registrations WHERE event_id = $1", [ev.id]);
      if (r.n >= ev.capacity) throw new HttpError(409, `«${ev.name}» completó su aforo (${ev.capacity} personas)`, "event_full", { capacity: ev.capacity });
    }
    await c.query("INSERT INTO registrations (user_id, event_id) VALUES ($1, $2) ON CONFLICT DO NOTHING", [req.user.id, ev.id]);
    return { ev, created: true };
  });
  res.status(out.created ? 201 : 200).json({ eventId: out.ev.id, registered: true, created: out.created });
});

// DELETE /api/me/registrations/:eventId → cancelar inscripción
router.delete("/:eventId", async (req, res) => {
  const { rowCount } = await query(
    "DELETE FROM registrations WHERE user_id = $1 AND event_id = $2", [req.user.id, req.params.eventId]);
  if (!rowCount) throw new HttpError(404, `No estás inscrito en ${req.params.eventId}`);
  res.status(204).end();
});

export default router;
