/**
 * Foto de perfil del usuario (alternativa al avatar ilustrado, knet-backend#28 / #29).
 *   PUT    /api/me/photo   cuerpo binario (Content-Type image/webp o image/jpeg), ≤ 40 KB, 32–1024 px por lado
 *   DELETE /api/me/photo   vuelve al avatar (o a la foto de LinkedIn si la hay)
 * La foto se ve en GET /api/users/:id/photo (src/routes/users.js).
 */
import express, { Router } from "express";
import { rateLimit } from "express-rate-limit";
import { pool, tx } from "../../db.js";
import { inspectPhoto } from "../../lib/avatar.js";
import { getScopes } from "../../lib/queries.js";
import { toUser } from "../../lib/serialize.js";

const router = Router();

// El tipo real se comprueba por los magic bytes en inspectPhoto(); aquí solo se acepta el cuerpo. El límite
// del parser es holgado para que lo que se pase de 40 KB reciba el 413 con el mensaje de inspectPhoto().
const rawImage = express.raw({ type: ["image/*", "application/octet-stream"], limit: "256kb" });

const uploadLimit = rateLimit({
  windowMs: 10 * 60_000,
  limit: 20,
  keyGenerator: (req) => req.user.id,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  handler: (_req, res) => res.status(429).json({ error: "rate_limited", message: "Demasiadas fotos subidas: espera unos minutos" }),
});

const reply = async (res, user) => res.json({ user: toUser(user, await getScopes(pool, user.id)) });

// PUT /api/me/photo
router.put("/", uploadLimit, rawImage, async (req, res) => {
  const buf = Buffer.isBuffer(req.body) ? req.body : null;
  const { mime, width, height } = inspectPhoto(buf);
  const user = await tx(async (c) => {
    const { rows: [p] } = await c.query(
      `INSERT INTO user_photos (user_id, mime, bytes, width, height) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET mime = EXCLUDED.mime, bytes = EXCLUDED.bytes, width = EXCLUDED.width,
         height = EXCLUDED.height, updated_at = now()
       RETURNING updated_at`, [req.user.id, mime, buf, width, height]);
    const { rows: [u] } = await c.query("UPDATE users SET photo_at = $2 WHERE id = $1 RETURNING *", [req.user.id, p.updated_at]);
    return u;
  });
  await reply(res, user);
});

// DELETE /api/me/photo (idempotente)
router.delete("/", async (req, res) => {
  const user = await tx(async (c) => {
    await c.query("DELETE FROM user_photos WHERE user_id = $1", [req.user.id]);
    const { rows: [u] } = await c.query("UPDATE users SET photo_at = NULL WHERE id = $1 RETURNING *", [req.user.id]);
    return u;
  });
  await reply(res, user);
});

export default router;
