/**
 * Prueba del registro de consentimientos para el Responsable (solo admin) y de la purga controlada: permisos,
 * listado con la cadena verificada, exportación CSV/JSON (sin correo de titulares suprimidos y con celdas
 * neutralizadas), y que la purga solo borre cadenas desvinculadas y vencidas, quede auditada y no abra el trigger.
 * Uso: npm run test:compliance   (necesita la base de datos; no necesita la API en marcha)
 */
process.env.CONSENT_RETENTION_DAYS = "30";

const { randomUUID } = await import("node:crypto");
const { createApp } = await import("../src/app.js");
const { config } = await import("../src/config.js");
const { pool } = await import("../src/db.js");

const server = createApp().listen(0);
const BASE = `http://127.0.0.1:${server.address().port}`;
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? "✓" : "✗"} ${label}`); if (!cond) failed++; };
async function call(method, path, body, token) {
  const r = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  // TextDecoder con ignoreBOM: r.text() quitaría el BOM del CSV
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(await r.arrayBuffer());
  let json = null;
  try { json = JSON.parse(text); } catch { /* CSV */ }
  return { status: r.status, json, text, headers: r.headers };
}
const stamp = Date.now();
const register = (email, name = "Prueba Cumplimiento") =>
  call("POST", "/api/auth/register", { email, password: "clave-segura-1", name, acceptLegal: true, legalVersion: config.legalVersion }).then((r) => r.json);
const sqlFails = async (text, params) => { try { await pool.query(text, params); return false; } catch { return true; } };

const admin = await register(`resp.${stamp}@knet.test`);
const org = await register(`org.${stamp}@knet.test`);
const att = await register(`titular.${stamp}@knet.test`, "=HYPERLINK(\"http://x\")");
await pool.query("UPDATE users SET account_role = 'admin' WHERE id = $1", [admin.user.id]);
await pool.query("UPDATE users SET account_role = 'organizer' WHERE id = $1", [org.user.id]);
const old = randomUUID(); // titular suprimido hace 40 días (retención de 30 vencida)
const tokens = [admin.accessToken, org.accessToken];

try {
  ok((await call("GET", "/api/admin/consents", undefined, att.accessToken)).status === 403, "un asistente no ve el registro → 403");
  ok((await call("GET", "/api/admin/consents", undefined, org.accessToken)).status === 403, "un organizador tampoco: solo el admin (Responsable)");

  const list = await call("GET", `/api/admin/consents?q=${encodeURIComponent(`titular.${stamp}`)}`, undefined, admin.accessToken);
  const s = list.json?.subjects?.[0];
  ok(list.status === 200 && s?.subjectId === att.user.id && s.linked && s.email === `titular.${stamp}@knet.test` && s.chain.valid, "lista al titular con su correo y la cadena verificada");
  ok(list.json.retentionDays === 30, "informa la retención vigente");

  ok((await call("DELETE", "/api/me", undefined, att.accessToken)).status === 200, "el titular ejerce la supresión");
  const un = await call("GET", "/api/admin/consents?status=unlinked&limit=200", undefined, admin.accessToken);
  const gone = un.json.subjects.find((x) => x.subjectId === att.user.id);
  ok(gone && !gone.linked && gone.email === null && gone.name === null && gone.lastType === "supresion" && gone.chain.valid, "suprimido: sin correo ni nombre, termina en «supresion» y la cadena sigue válida");

  const one = await call("GET", `/api/admin/consents/${att.user.id}`, undefined, admin.accessToken);
  ok(one.status === 200 && one.json.consents.length >= 2 && one.json.chain.valid, "detalle de un titular con su cadena completa");
  ok((await call("GET", "/api/admin/consents/no-es-uuid", undefined, admin.accessToken)).status === 400, "subjectId inválido → 400");

  const csv = await call("GET", "/api/admin/consents/export?format=csv", undefined, admin.accessToken);
  const csvLine = csv.text.split("\r\n").find((l) => l.startsWith(admin.user.id));
  ok(csv.status === 200 && csv.text.startsWith("﻿subject_id,") && /attachment; filename="knet-consentimientos-/.test(csv.headers.get("content-disposition")), "CSV con BOM y descarga");
  ok(csvLine && csvLine.includes(`resp.${stamp}@knet.test`) && !csv.text.includes(`titular.${stamp}@knet.test`), "el CSV trae el correo de las cuentas vigentes y no el de los suprimidos");
  const js = await call("GET", "/api/admin/consents/export?format=json&status=linked", undefined, admin.accessToken);
  ok(js.status === 200 && js.json.subjects.every((x) => x.linked) && js.json.subjects.some((x) => x.subjectId === admin.user.id), "JSON filtrado por estado");

  // Celda con fórmula: el nombre de una cuenta vigente que empieza por «=»
  const evil = await register(`formula.${stamp}@knet.test`, "=HYPERLINK(\"http://x\")");
  tokens.push(evil.accessToken);
  const csv2 = await call("GET", "/api/admin/consents/export?format=csv&status=linked", undefined, admin.accessToken);
  ok(csv2.text.includes(`"'=HYPERLINK(""http://x"")"`), "las celdas que empiezan por = se neutralizan");

  // ── Purga ──
  await pool.query(
    `INSERT INTO consents (user_id, subject_id, event_type, payload, client, prev_hash, hash, created_at)
     VALUES (NULL, $1, 'aceptacion', '{}', '{}', 'inicio', 'h1', now() - interval '41 days'),
            (NULL, $1, 'supresion', '{}', '{}', 'h1', 'h2', now() - interval '40 days')`, [old]);
  const prev = await call("GET", "/api/admin/consents/purge", undefined, admin.accessToken);
  ok(prev.status === 200 && prev.json.preview.some((x) => x.subjectId === old) && !prev.json.preview.some((x) => x.subjectId === att.user.id), "la vista previa incluye la cadena vencida y no la recién suprimida");
  ok((await call("POST", "/api/admin/consents/purge", { reason: "prueba" }, admin.accessToken)).status === 400, "sin confirm: \"PURGAR\" → 400");
  ok((await call("POST", "/api/admin/consents/purge", { reason: "prueba", confirm: "PURGAR" }, org.accessToken)).status === 403, "un organizador no puede purgar");

  ok(await sqlFails("DELETE FROM consents WHERE subject_id = $1", [old]), "fuera de la purga el trigger sigue bloqueando el DELETE");
  const linkedBlocked = await (async () => {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      await c.query("SELECT set_config('knet.consent_purge', $1, true)", [admin.user.id]);
      await c.query("DELETE FROM consents WHERE subject_id = $1", [admin.user.id]);
      return false;
    } catch { return true; } finally { await c.query("ROLLBACK"); c.release(); }
  })();
  ok(linkedBlocked, "ni autorizando el titular se borra una cadena vinculada a una cuenta vigente");

  const run = await call("POST", "/api/admin/consents/purge", { reason: "Retención vencida (prueba)", confirm: "PURGAR" }, admin.accessToken);
  ok(run.status === 201 && run.json.purge.records >= 2 && run.json.purge.runBy === `resp.${stamp}@knet.test`, "purga hecha y auditada con quién la ejecutó");
  const { rows: [{ n: left }] } = await pool.query("SELECT count(*)::int AS n FROM consents WHERE subject_id = $1", [old]);
  const { rows: [{ n: kept }] } = await pool.query("SELECT count(*)::int AS n FROM consents WHERE subject_id = $1", [att.user.id]);
  ok(left === 0 && kept >= 2, "borró la cadena vencida completa y conservó la recién suprimida");
  const audits = await call("GET", "/api/admin/consents/purges", undefined, admin.accessToken);
  ok(audits.json.purges[0]?.id === run.json.purge.id && audits.json.purges[0].reason === "Retención vencida (prueba)", "la purga aparece en la auditoría");
  ok(await sqlFails("UPDATE consent_purges SET reason = 'x' WHERE id = $1", [run.json.purge.id]), "la auditoría de purgas es de solo inserción");
} finally {
  for (const t of tokens) await call("DELETE", "/api/me", undefined, t).catch(() => {});
  server.close();
  await pool.end();
}
console.log(failed ? `\n${failed} prueba(s) fallaron` : "\nCumplimiento OK");
process.exit(failed ? 1 : 0);
