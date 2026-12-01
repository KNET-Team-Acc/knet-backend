import { Router } from "express";
import { query, tx } from "../../db.js";
import { HttpError } from "../../lib/http.js";
import { levelInfo } from "../../lib/levels.js";
import { loadFacts, missionProgress } from "../../lib/mission-rules.js";
import { toMission } from "../../lib/serialize.js";
import { awardXp } from "../../lib/xp.js";

const router = Router();

// Misiones visibles: las de la industria del usuario + comunes + grupales + las de los eventos en los que está inscrito
const APPLIES = `(CASE m.kind WHEN 'industry' THEN m.industry = $2
                              WHEN 'event' THEN EXISTS (SELECT 1 FROM registrations r WHERE r.user_id = $3 AND r.event_id = m.event_id)
                              ELSE true END)`;

// GET /api/me/missions → cada misión con su avance real (progress = { met, cur, need }; las grupales no tienen)
router.get("/", async (req, res) => {
  const [{ rows }, facts] = await Promise.all([
    query(
      `SELECT m.*, p.completed_at FROM missions m
         LEFT JOIN mission_progress p ON p.mission_code = m.code AND p.user_id = $1
        WHERE ${APPLIES}
        ORDER BY CASE m.kind WHEN 'industry' THEN 0 WHEN 'common' THEN 1 WHEN 'group' THEN 2 ELSE 3 END, m.event_id, m.sort_order`,
      [req.user.id, req.user.industry, req.user.id]),
    loadFacts({ query }, req.user),
  ]);
  const missions = rows.map((m) => ({ ...toMission(m), ...(m.kind === "group" ? {} : { progress: missionProgress(m, facts) }) }));
  res.json({ missions, completed: missions.filter((m) => m.completed).length, xp: req.user.xp, ...levelInfo(req.user.xp) });
});

// POST /api/me/missions/:code/complete → verifica la evidencia real y, si se cumple, marca la misión y suma su XP
router.post("/:code/complete", async (req, res) => {
  const result = await tx(async (c) => {
    const { rows: [m] } = await c.query(
      `SELECT * FROM missions m WHERE m.code = $1 AND ${APPLIES}`, [req.params.code, req.user.industry, req.user.id]);
    if (!m) throw new HttpError(404, `No existe la misión ${req.params.code} para tu industria o tus eventos`);
    const { rowCount: done } = await c.query("SELECT 1 FROM mission_progress WHERE user_id = $1 AND mission_code = $2", [req.user.id, m.code]);
    if (done) throw new HttpError(409, `Ya completaste la misión ${m.code}`);
    const progress = missionProgress(m, await loadFacts(c, req.user));
    if (!progress.met) {
      throw new HttpError(422, `Aún no cumples la misión «${m.title}»: haz la acción en la app (${progress.cur}/${progress.need})`,
        "mission_unmet", { progress });
    }
    const { rows: [p] } = await c.query(
      `INSERT INTO mission_progress (user_id, mission_code) VALUES ($1, $2)
       ON CONFLICT DO NOTHING RETURNING completed_at`, [req.user.id, m.code]);
    if (!p) throw new HttpError(409, `Ya completaste la misión ${m.code}`);
    const xp = await awardXp(c, req.user.id, m.xp, "mission", m.code);
    return { mission: { ...m, completed_at: p.completed_at }, xp, progress };
  });
  res.status(201).json({ mission: { ...toMission(result.mission), progress: result.progress }, ...result.xp, ...levelInfo(result.xp.xp) });
});

export default router;
