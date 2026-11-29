/**
 * Recompensas reclamadas del avatar (knet-backend#19): marcos y estilos que se desbloquean con XP.
 *   GET  /api/me/rewards            → { frames, items, catalog }
 *   POST /api/me/rewards { kind, id } → reclama (idempotente). 409 not_enough_xp si la XP del servidor no alcanza
 * El marco equipado sigue en el avatar (PATCH /api/me { avatar: { …, frame } }).
 */
import { Router } from "express";
import { z } from "zod";
import { query, tx } from "../../db.js";
import { HttpError } from "../../lib/http.js";
import { REWARDS } from "../../lib/rewards.js";

const router = Router();

async function owned(db, userId) {
  const { rows } = await db.query("SELECT kind, reward_id FROM avatar_rewards WHERE user_id = $1 ORDER BY claimed_at, reward_id", [userId]);
  return {
    frames: rows.filter((r) => r.kind === "frame").map((r) => r.reward_id),
    items: rows.filter((r) => r.kind === "item").map((r) => r.reward_id),
  };
}

router.get("/", async (req, res) => {
  res.json({ ...(await owned({ query }, req.user.id)), catalog: REWARDS });
});

const claimSchema = z.object({ kind: z.enum(["frame", "item"]), id: z.string().regex(/^[a-z0-9-]{1,24}$/) }).strict();

router.post("/", async (req, res) => {
  const { kind, id } = claimSchema.parse(req.body ?? {});
  const need = REWARDS[kind][id];
  if (need === undefined) throw new HttpError(404, `No existe la recompensa ${id}`);
  const result = await tx(async (c) => {
    const { rows: [u] } = await c.query("SELECT xp FROM users WHERE id = $1 FOR UPDATE", [req.user.id]);
    const { rowCount: had } = await c.query(
      "SELECT 1 FROM avatar_rewards WHERE user_id = $1 AND kind = $2 AND reward_id = $3", [req.user.id, kind, id]);
    if (!had) {
      if (u.xp < need) throw new HttpError(409, `Necesitas ${need} XP para reclamar esta recompensa`, "not_enough_xp", { required: need, xp: u.xp });
      await c.query("INSERT INTO avatar_rewards (user_id, kind, reward_id) VALUES ($1, $2, $3)", [req.user.id, kind, id]);
    }
    return { created: !had, ...(await owned(c, req.user.id)) };
  });
  res.status(result.created ? 201 : 200).json(result);
});

export default router;
