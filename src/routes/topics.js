/**
 * GET /api/topics?q=texto → temas sugeridos para las charlas (público): catálogo base + etiquetas de los eventos
 * publicados + temas de sus charlas. Sin `q`, los más usados primero; con `q`, los que lo contienen.
 */
import { Router } from "express";
import { z } from "zod";
import { query } from "../db.js";
import { BASE_TOPICS, cleanTopic } from "../lib/topics.js";

const router = Router();
const topicsQuery = z.object({ q: z.string().max(60).optional(), limit: z.coerce.number().int().min(1).max(200).default(80) });

router.get("/", async (req, res) => {
  const { q, limit } = topicsQuery.parse(req.query);
  const { rows } = await query(
    `SELECT t, count(*)::int AS n FROM (
        SELECT unnest(e.tags) AS t FROM events e WHERE e.status = 'published'
        UNION ALL
        SELECT unnest(s.tags) FROM sessions s JOIN events e ON e.id = s.event_id WHERE e.status = 'published'
      ) x WHERE t <> '' GROUP BY t ORDER BY n DESC, t LIMIT 500`);
  const seen = new Map();
  for (const t of [...rows.map((r) => r.t), ...BASE_TOPICS]) {
    const c = cleanTopic(t), k = c.toLocaleLowerCase("es");
    if (c && !seen.has(k)) seen.set(k, c);
  }
  const needle = (q ?? "").trim().toLocaleLowerCase("es");
  const topics = [...seen.entries()].filter(([k]) => !needle || k.includes(needle)).map(([, v]) => v).slice(0, limit);
  res.json({ topics });
});

export default router;
