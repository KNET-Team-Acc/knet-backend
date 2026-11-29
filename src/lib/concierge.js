/**
 * Historial del AI Concierge (concierge_messages). Se guarda por usuario; event_id es el evento sobre el que
 * preguntó (el chat del panel es uno solo para todos sus eventos, igual que A.chat en el frontend).
 */

export const CONCIERGE_KEEP = 200; // mensajes que se conservan por usuario (los más viejos se borran)
const MAX_CONTENT = 2000;

const clip = (s) => String(s ?? "").trim().slice(0, MAX_CONTENT);

/** Últimos `max` mensajes en orden cronológico, con la forma de `history` de /api/ai/chat */
export async function loadConciergeHistory(db, userId, max) {
  const { rows } = await db.query(
    "SELECT role, content FROM concierge_messages WHERE user_id = $1 ORDER BY id DESC LIMIT $2", [userId, max]);
  return rows.reverse().map((r) => ({ role: r.role, content: r.content }));
}

/** Guarda la pregunta y la respuesta juntas (una transacción). Devuelve los ids { user, assistant }. */
export async function saveConciergeTurn(db, userId, eventId, question, reply, sources = []) {
  const c = db.connect ? await db.connect() : db;
  try {
    await c.query("BEGIN");
    const { rows } = await c.query(
      `INSERT INTO concierge_messages (user_id, event_id, role, content, sources)
       VALUES ($1, $2, 'user', $3, '[]'), ($1, $2, 'assistant', $4, $5) RETURNING id, role`,
      [userId, eventId, clip(question), clip(reply) || "…", JSON.stringify(sources.slice(0, 8))]);
    await c.query(
      `DELETE FROM concierge_messages WHERE user_id = $1 AND id < (
         SELECT min(id) FROM (SELECT id FROM concierge_messages WHERE user_id = $1 ORDER BY id DESC LIMIT $2) k)`,
      [userId, CONCIERGE_KEEP]);
    await c.query("COMMIT");
    return { user: rows.find((r) => r.role === "user").id, assistant: rows.find((r) => r.role === "assistant").id };
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    if (c !== db) c.release();
  }
}

export const toConciergeMessage = (r) => ({
  id: r.id,
  role: r.role,
  content: r.content,
  sources: r.sources || [],
  eventId: r.event_id,
  at: new Date(r.created_at).toISOString(),
});
