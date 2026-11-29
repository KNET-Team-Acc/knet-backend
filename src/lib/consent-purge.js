/**
 * Purga controlada del registro de consentimientos (knet-backend#19, Ley 1581).
 *
 * Al suprimir una cuenta (DELETE /api/me) su cadena se conserva desvinculada (user_id = NULL) como prueba
 * durante el periodo de retención (CONSENT_RETENTION_DAYS). Vencido ese plazo, el Responsable puede purgarla:
 *  - solo titulares con TODA la cadena desvinculada y cuyo último registro es anterior al corte;
 *  - siempre la cadena completa (lo que queda sigue siendo verificable);
 *  - primero se inserta la fila de auditoría en consent_purges y después se borra, en la misma transacción;
 *  - el trigger de consents no se desactiva: solo deja borrar filas desvinculadas del titular que la
 *    transacción autorizó con set_config('knet.consent_purge', subject_id, true).
 * La usan POST /api/admin/consents/purge (admin) y scripts/consents-purge.js (operación).
 */

export const PURGE_MAX_SUBJECTS = 1000; // por ejecución

const cutoffFor = (retentionDays, now = Date.now()) => new Date(now - retentionDays * 86_400_000);

/** Titulares que se pueden purgar hoy: { cutoff, subjects: [{ subjectId, records, last }], records } */
export async function purgeCandidates(db, retentionDays) {
  const cutoff = cutoffFor(retentionDays);
  const { rows } = await db.query(
    `SELECT subject_id, count(*)::int AS records, max(created_at) AS last
       FROM consents GROUP BY subject_id
      HAVING bool_and(user_id IS NULL) AND max(created_at) < $1
      ORDER BY max(created_at) LIMIT $2`,
    [cutoff, PURGE_MAX_SUBJECTS]);
  return {
    cutoff,
    subjects: rows.map((r) => ({ subjectId: r.subject_id, records: r.records, last: new Date(r.last).toISOString() })),
    records: rows.reduce((n, r) => n + r.records, 0),
  };
}

/**
 * Ejecuta la purga dentro de la transacción `c` (client de tx()). Devuelve la fila de auditoría.
 * runBy = { id, label } del admin (id null y label "script" desde la terminal).
 */
export async function executePurge(c, { retentionDays, runBy, reason }) {
  const plan = await purgeCandidates(c, retentionDays);
  const ids = plan.subjects.map((s) => s.subjectId);
  // Bloquea las filas (dos purgas a la vez no borran lo mismo). A un titular suprimido ya no se le pueden
  // agregar registros (appendConsent exige la fila de users), y si el conteo no cuadra se deshace todo.
  if (ids.length) await c.query("SELECT id FROM consents WHERE subject_id = ANY($1) FOR UPDATE", [ids]);
  const { rows: [audit] } = await c.query(
    `INSERT INTO consent_purges (run_by, run_by_label, retention_days, cutoff, subjects, records, reason)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
    [runBy.id, runBy.label, retentionDays, plan.cutoff, ids, plan.records, reason]);
  let deleted = 0;
  for (const id of ids) {
    await c.query("SELECT set_config('knet.consent_purge', $1, true)", [id]);
    const { rowCount } = await c.query("DELETE FROM consents WHERE subject_id = $1 AND user_id IS NULL", [id]);
    deleted += rowCount;
  }
  await c.query("SELECT set_config('knet.consent_purge', '', true)");
  if (deleted !== plan.records) throw new Error(`La purga borró ${deleted} registros y esperaba ${plan.records}: se deshace`);
  return audit;
}

export const toPurge = (r) => ({
  id: r.id,
  runBy: r.run_by_label,
  retentionDays: r.retention_days,
  cutoff: new Date(r.cutoff).toISOString(),
  subjects: r.subjects.length,
  records: r.records,
  reason: r.reason,
  at: new Date(r.created_at).toISOString(),
});
