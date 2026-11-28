/**
 * GET /api/users/:id/photo → foto de perfil subida por el usuario (pública, sin sesión).
 * Es pública porque la pinta un <img>, que no puede enviar Authorization; la URL lleva el UUID del titular,
 * que solo conocen él y quienes ya ven su tarjeta (conexiones y asistentes de sus eventos). Se borra con la
 * cuenta (ON DELETE CASCADE) o con DELETE /api/me/photo.
 */
import { Router } from "express";
import { z } from "zod";
import { query } from "../db.js";
import { HttpError } from "../lib/http.js";

const router = Router();

router.get("/:id/photo", async (req, res) => {
  const id = z.string().uuid().safeParse(req.params.id);
  if (!id.success) throw new HttpError(404, "No hay foto");
  const { rows: [p] } = await query("SELECT mime, bytes, updated_at FROM user_photos WHERE user_id = $1", [id.data]);
  if (!p) throw new HttpError(404, "No hay foto");

  const version = String(new Date(p.updated_at).getTime());
  const etag = `"${version}"`;
  // Con ?v= de la versión vigente la URL es inmutable (cada subida cambia la v); si no, se revalida
  res.set({
    ETag: etag,
    "Cache-Control": req.query.v === version ? "public, max-age=31536000, immutable" : "no-cache",
    "Content-Type": p.mime,
    "X-Content-Type-Options": "nosniff",
    "Cross-Origin-Resource-Policy": "cross-origin", // la pinta el frontend desde otro origen
    "Content-Security-Policy": "default-src 'none'",
  });
  if (req.get("If-None-Match") === etag) return res.status(304).end();
  res.send(p.bytes);
});

export default router;
