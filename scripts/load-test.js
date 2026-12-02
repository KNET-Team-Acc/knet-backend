/**
 * Prueba de carga de la API con los flujos reales del asistente (sección «Piloto» del Plan de Escalabilidad).
 *
 * Crea USERS cuentas de prueba, las pone a trabajar CONCURRENCY a la vez y mide cada acción:
 *   login → catálogo → detalle del evento → inscripción → agenda → check-in → directorio → misiones
 *   (y completar una ya cumplida) → ranking → abrir el stream en vivo (SSE)
 * Después se emparejan (A pide la conexión, B la acepta) y A le escribe a B: se mide cuánto tarda el
 * mensaje en llegarle a B por /api/me/stream (latencia del chat en vivo). Al final borra las cuentas.
 *
 * Uso (con la API en marcha en otro proceso y AUTH_RATE_LIMIT alto, p. ej. 100000):
 *   USERS=10 CONCURRENCY=5 npm run test:load
 * Variables: API_URL (http://localhost:4000), USERS (10), CONCURRENCY (5), SETUP_CONCURRENCY (4), EVENT_ID (and),
 *   MESSAGES (3), LOGIN=0 (sesión ya guardada: renueva en vez de iniciar sesión), KEEP=1 (no borra las cuentas), OUT=<ruta.json> (guarda el resultado). DATABASE_URL debe ser la
 *   misma de la API: la limpieza borra las cuentas load.* directamente en PostgreSQL (también las de corridas
 *   anteriores al empezar).
 * El registro de las cuentas es preparación (no cuenta). El login sí se mide; si no responde en 30 s, ese usuario
 * sigue con su sesión guardada (POST /api/auth/refresh) para medir igual el resto.
 * Metas: p95 < 1000 ms, disponibilidad ≥ 99,5 %, chat en vivo p95 < 2000 ms. Dos veredictos: con sesión ya iniciada
 * (lo que vive el asistente dentro del evento; define el código de salida, 1 si no cumple) y contando la ola de logins.
 */
import { writeFileSync } from "node:fs";
import { pool } from "../src/db.js";

const BASE = (process.env.API_URL || "http://localhost:4000").replace(/\/+$/, "");
const USERS = Math.max(Number(process.env.USERS || 10), 2);
const CONCURRENCY = Math.max(Number(process.env.CONCURRENCY || 5), 1);
const EVENT_ID = process.env.EVENT_ID || "and";
const MESSAGES = Math.max(Number(process.env.MESSAGES || 3), 1);
// LOGIN=0: los asistentes ya tienen la sesión guardada en la app (solo la renuevan, sin bcrypt). Mide lo que pasa
// dentro del evento sin la ola de logins, que con 150+ a la vez satura el servidor por sí sola.
const LOGIN = process.env.LOGIN !== "0";
const KEEP = process.env.KEEP === "1";
const OUT = process.env.OUT || "";
// Preparación: el registro cuesta ~1 s de CPU por cuenta (bcrypt de 12 rondas en JS puro), así que se hace con
// poca concurrencia y sin contar en la prueba. SETUP_CONCURRENCY la cambia.
const SETUP_CONCURRENCY = Math.max(Number(process.env.SETUP_CONCURRENCY || 4), 1);
const SETUP_TIMEOUT_MS = 120_000;
const REQUEST_TIMEOUT_MS = 30_000; // más que esto = el usuario se rinde (cuenta como no disponible)
const LIVE_TIMEOUT_MS = 5_000;
const GOALS = { p95Ms: 1000, availability: 99.5, liveP95Ms: 2000 };
// Acciones de inicio de sesión: se reportan aparte (dos veredictos: con la ola de logins y con sesión ya iniciada)
const AUTH_ACTIONS = new Set(["registro", "login", "renovar sesión"]);

const runId = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const PASSWORD = "carga-segura-123";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- Medición ---------- */

const samples = []; // { action, ms, ok, unavailable, status, cause }
const health = []; // sondas de /health durante la carga: { ms, ok }

/** Causa legible de un fallo de red: «tiempo agotado» (el servidor no respondió a tiempo) o el código del socket */
const netCause = (e) => (e?.name === "TimeoutError" || e?.name === "AbortError" ? "tiempo agotado" : e?.cause?.code || e?.name || "red");
const live = []; // ms por mensaje recibido en vivo
let liveLost = 0;

/** Petición medida. expect = estados que cuentan como éxito. Devuelve { status, json } (status 0 = fallo de red). */
async function call(action, method, path, { token, body, expect = [200], timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const t0 = performance.now();
  let status = 0, json = null, cause = null;
  try {
    const r = await fetch(BASE + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
    status = r.status;
    const text = await r.text();
    json = text ? JSON.parse(text) : null;
  } catch (e) { cause = netCause(e); } // red caída o tiempo agotado: status 0
  const ms = performance.now() - t0;
  samples.push({ action, ms, ok: expect.includes(status), unavailable: status === 0 || status >= 500, status, cause });
  return { status, json };
}

/** Abre /api/me/stream y deja escuchar los message.new (también lo mide como acción «abrir chat en vivo») */
async function openStream(token) {
  const ctrl = new AbortController();
  const waiters = new Map(); // marca → resolve(t)
  const t0 = performance.now();
  let status = 0, cause = null;
  const connectTimer = setTimeout(() => ctrl.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`${BASE}/api/me/stream?access_token=${encodeURIComponent(token)}`, { signal: ctrl.signal });
    clearTimeout(connectTimer);
    status = res.status;
    if (status === 200) {
      (async () => {
        const dec = new TextDecoder();
        let buf = "";
        try {
          for await (const chunk of res.body) {
            buf += dec.decode(chunk, { stream: true });
            let i;
            while ((i = buf.indexOf("\n\n")) !== -1) {
              const raw = buf.slice(0, i); buf = buf.slice(i + 2);
              const lines = raw.split("\n");
              const type = lines.find((l) => l.startsWith("event:"))?.slice(6).trim();
              const data = lines.find((l) => l.startsWith("data:"))?.slice(5).trim();
              if (type !== "message.new" || !data) continue;
              const body = JSON.parse(data).message?.body || "";
              for (const [mark, resolve] of waiters) if (body.includes(mark)) { waiters.delete(mark); resolve(performance.now()); }
            }
          }
        } catch { /* cerrado */ }
      })();
    }
  } catch (e) { cause = netCause(e); }
  clearTimeout(connectTimer);
  samples.push({ action: "abrir chat en vivo", ms: performance.now() - t0, ok: status === 200, unavailable: status === 0 || status >= 500, status, cause });
  return {
    ok: status === 200,
    /** Promesa que se cumple con el instante en que llega un mensaje con esa marca (null si no llega a tiempo) */
    waitFor(mark) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => { waiters.delete(mark); resolve(null); }, LIVE_TIMEOUT_MS);
        waiters.set(mark, (t) => { clearTimeout(timer); resolve(t); });
      });
    },
    close: () => ctrl.abort(),
  };
}

/** Ejecuta fn sobre cada elemento con como máximo `limit` a la vez */
async function pool_(items, limit, fn) {
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

const pct = (arr, p) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
};
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
const r0 = (n) => Math.round(n);

/* ---------- Flujos ---------- */

async function registerUser(i, legalVersion) {
  const email = `load.${runId}.${i}@knet.local`;
  const r = await call("registro", "POST", "/api/auth/register", {
    body: { email, password: PASSWORD, name: `Carga ${i}`, industry: "tech", acceptLegal: true, legalVersion },
    expect: [201], timeoutMs: SETUP_TIMEOUT_MS,
  });
  return r.status === 201 ? { i, email, id: r.json.user.id, refreshToken: r.json.refreshToken } : null;
}

/** Recorrido de un asistente que llega al evento. Deja u.token y u.stream abiertos para el chat.
    Si el login no responde a tiempo, sigue con su sesión guardada (POST /api/auth/refresh, como hace la app)
    para medir igual el resto de acciones. */
async function attendeeFlow(u) {
  const login = LOGIN ? await call("login", "POST", "/api/auth/login", { body: { email: u.email, password: PASSWORD } }) : null;
  if (login?.status === 200) u.token = login.json.accessToken;
  else {
    const r = await call("renovar sesión", "POST", "/api/auth/refresh", { body: { refreshToken: u.refreshToken } });
    if (r.status !== 200) return;
    u.token = r.json.accessToken;
  }
  const token = u.token;
  const ev = encodeURIComponent(EVENT_ID);
  await call("catálogo de eventos", "GET", "/api/events", { token });
  await call("detalle del evento", "GET", `/api/events/${ev}`, { token });
  await call("inscripción", "POST", `/api/me/registrations/${ev}`, { token, expect: [201, 200] });
  const agenda = await call("agenda", "GET", `/api/events/${ev}/sessions?day=0`, { token });
  const sessions = agenda.json?.sessions || [];
  const session = sessions.find((s) => s.kind === "Keynote") || sessions[0];
  if (session) await call("check-in (QR)", "POST", "/api/me/checkins", { token, body: { sessionCode: session.code, method: "qr" }, expect: [201] });
  await call("directorio", "GET", `/api/me/attendees?eventId=${ev}&limit=50&offset=0`, { token });
  const missions = await call("misiones", "GET", "/api/me/missions", { token });
  const ready = (missions.json?.missions || []).find((m) => !m.completed && m.progress?.met);
  if (ready) await call("completar misión", "POST", `/api/me/missions/${encodeURIComponent(ready.code)}/complete`, { token, expect: [201] });
  await call("ranking", "GET", `/api/me/leaderboard?eventId=${ev}&scope=event&limit=20`, { token });
  u.stream = await openStream(token);
}

/** A pide la conexión, B la acepta y A le escribe MESSAGES mensajes: se mide la llegada en vivo a B */
async function chatFlow([a, b]) {
  if (!a.token || !b.token) return;
  const req = await call("pedir conexión", "POST", "/api/me/connections", { token: a.token, body: { peerUserId: b.id, eventId: EVENT_ID }, expect: [201, 200] });
  if (!req.json?.connection) return;
  const incoming = await call("ver solicitudes", "GET", "/api/me/connections?status=pending", { token: b.token });
  const mine = incoming.json?.connections?.find((c) => c.contact?.userId === a.id);
  if (!mine) return;
  await call("aceptar conexión", "PATCH", `/api/me/connections/${mine.id}`, { token: b.token, body: { status: "accepted" } });
  for (let k = 0; k < MESSAGES; k++) {
    const mark = `[${runId}:${a.i}:${k}]`;
    const arrived = b.stream?.ok ? b.stream.waitFor(mark) : Promise.resolve(null);
    const t0 = performance.now();
    const sent = await call("enviar mensaje", "POST", `/api/me/messages/${req.json.connection.id}`, { token: a.token, body: { body: `Hola, ¿nos vemos en el café? ${mark}` }, expect: [201] });
    if (sent.status !== 201) continue;
    const t = await arrived;
    if (t == null) liveLost++; else live.push(t - t0);
  }
  await call("leer chat", "GET", `/api/me/messages/${mine.id}?limit=30`, { token: b.token });
}

/* ---------- Informe ---------- */

function summarize(list) {
  const ms = list.map((s) => s.ms);
  return {
    requests: list.length,
    avgMs: r0(avg(ms)), p50Ms: r0(pct(ms, 50)), p95Ms: r0(pct(ms, 95)), maxMs: r0(Math.max(0, ...ms)),
    errors: list.filter((s) => !s.ok).length,
    unavailable: list.filter((s) => s.unavailable).length,
  };
}

function report(setupSamples, loadMs) {
  const byAction = {};
  for (const s of samples) (byAction[s.action] ||= []).push(s);
  const actions = Object.fromEntries(Object.entries(byAction).map(([k, v]) => {
    const sum = summarize(v);
    const statuses = {};
    for (const s of v) if (!s.ok) { const key = s.status === 0 ? s.cause || "red" : s.status; statuses[key] = (statuses[key] || 0) + 1; }
    return [k, { ...sum, errorStatuses: statuses }];
  }));
  const liveTotal = live.length + liveLost;
  const liveP95 = liveLost / Math.max(liveTotal, 1) > 0.05 ? Infinity : pct(live, 95); // >5 % perdidos = no cumple
  const liveOk = liveTotal > 0 && liveP95 < GOALS.liveP95Ms;
  /** Resumen y metas de un conjunto de peticiones (sin peticiones = no cumple) */
  const verdict = (list) => {
    const sum = summarize(list);
    const availabilityPct = list.length ? +((1 - sum.unavailable / list.length) * 100).toFixed(2) : 0;
    const errorPct = list.length ? +((sum.errors / list.length) * 100).toFixed(2) : 100;
    const goals = { p95: list.length > 0 && sum.p95Ms < GOALS.p95Ms, availability: availabilityPct >= GOALS.availability, live: liveOk };
    return { ...sum, errorPct, availabilityPct, goals, passed: Object.values(goals).every(Boolean) };
  };
  // «Con sesión iniciada» = la experiencia dentro del evento; «con la ola de logins» = todos entrando a la vez
  const inSession = verdict(samples.filter((s) => !AUTH_ACTIONS.has(s.action)));
  const withLogin = verdict(samples);
  return {
    runId, apiUrl: BASE, eventId: EVENT_ID, users: USERS, concurrency: CONCURRENCY, messagesPerPair: MESSAGES, login: LOGIN,
    startedAt: new Date(startedAt).toISOString(), loadSeconds: +(loadMs / 1000).toFixed(1),
    throughputRps: +(samples.length / (loadMs / 1000)).toFixed(1),
    setup: summarize(setupSamples), activeUsers: users.filter((u) => u.token).length,
    health: { probes: health.length, ok: health.filter((x) => x.ok).length, maxMs: r0(Math.max(0, ...health.map((x) => x.ms))) },
    inSession, withLogin,
    live: { messages: liveTotal, received: live.length, lost: liveLost, avgMs: r0(avg(live)), p95Ms: r0(pct(live, 95)), maxMs: r0(Math.max(0, ...live)) },
    passed: inSession.passed,
    actions,
  };
}

function print(res) {
  const pad = (s, n) => String(s).padEnd(n);
  const padL = (s, n) => String(s).padStart(n);
  console.log(`\nPrueba de carga KNET · ${res.users} usuarios, ${res.concurrency} a la vez · ${res.login ? "con login" : "con sesión guardada (LOGIN=0)"} · evento ${res.eventId} · ${res.loadSeconds} s · ${res.throughputRps} pet/s`);
  console.log(`Preparación (registro de cuentas): ${res.setup.requests} pet., promedio ${res.setup.avgMs} ms, p95 ${res.setup.p95Ms} ms, errores ${res.setup.errors}\n`);
  console.log(`${pad("Acción", 22)}${padL("pet.", 6)}${padL("prom.", 8)}${padL("p50", 8)}${padL("p95", 8)}${padL("máx.", 8)}${padL("errores", 9)}`);
  const rows = Object.entries(res.actions).filter(([k]) => k !== "registro").sort((a, b) => b[1].p95Ms - a[1].p95Ms);
  for (const [k, a] of rows) {
    const errs = a.errors ? `${a.errors} (${Object.entries(a.errorStatuses).map(([s, n]) => `${s}×${n}`).join(", ")})` : "0";
    console.log(`${pad(k, 22)}${padL(a.requests, 6)}${padL(a.avgMs, 8)}${padL(a.p50Ms, 8)}${padL(a.p95Ms, 8)}${padL(a.maxMs, 8)}  ${errs}`);
  }
  const h = res.health;
  console.log(`\nServidor vivo (sonda /health cada 2 s): ${h.ok}/${h.probes} respondieron, la más lenta tardó ${h.maxMs} ms`);
  const mark = (b) => (b ? "✓" : "✗");
  console.log(`\nUsuarios que lograron entrar: ${res.activeUsers}/${res.users}`);
  console.log(`Chat en vivo: ${res.live.received}/${res.live.messages} recibidos, promedio ${res.live.avgMs} ms, p95 ${res.live.p95Ms} ms, perdidos ${res.live.lost}`);
  for (const [label, v] of [["Con sesión ya iniciada (dentro del evento)", res.inSession], ["Contando la ola de logins", res.withLogin]]) {
    console.log(`\n${label}: ${v.requests} pet., promedio ${v.avgMs} ms, p95 ${v.p95Ms} ms, errores ${v.errorPct} %, disponibilidad ${v.availabilityPct} %`);
    console.log(`  ${mark(v.goals.p95)} p95 < ${GOALS.p95Ms} ms   ${mark(v.goals.availability)} disponibilidad ≥ ${GOALS.availability} %   ${mark(v.goals.live)} chat en vivo p95 < ${GOALS.liveP95Ms} ms   → ${v.passed ? "CUMPLE" : "NO CUMPLE"}`);
  }
}

/* ---------- Ejecución ---------- */

const startedAt = Date.now();
let users = [];
let result = null;
try {
  const alive = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
  if (alive?.status !== "ok") throw new Error(`La API no responde en ${BASE}/health: arráncala antes (npm start)`);
  const providers = await fetch(`${BASE}/api/auth/providers`).then((r) => r.json());
  // Restos de corridas anteriores (p. ej. registros que la API terminó después de que el cliente se rindiera)
  const { rowCount: old } = await pool.query("DELETE FROM users WHERE email LIKE 'load.%@knet.local'");
  if (old) console.log(`Borradas ${old} cuenta(s) de prueba de corridas anteriores`);

  console.log(`Preparando ${USERS} cuentas de prueba (load.${runId}.*, ${SETUP_CONCURRENCY} a la vez)…`);
  await pool_(Array.from({ length: USERS }, (_, i) => i), SETUP_CONCURRENCY, async (i) => {
    const u = await registerUser(i, providers.legalVersion);
    if (u) users.push(u);
  });
  if (samples.some((s) => s.status === 429)) throw new Error("La API respondió 429 en el registro: arráncala con AUTH_RATE_LIMIT=100000");
  if (users.length < 2) throw new Error(`Solo se crearon ${users.length} cuenta(s) de prueba: revisa el registro (${BASE}/api/auth/register)`);
  users.sort((a, b) => a.i - b.i);
  const setupSamples = samples.splice(0);

  console.log(`Carga: ${users.length} asistentes, ${CONCURRENCY} a la vez…`);
  const t0 = performance.now();
  // Sonda de vida: distingue «servidor lento» de «servidor caído» (no cuenta en las métricas)
  let probing = true;
  const prober = (async () => {
    while (probing) {
      const p0 = performance.now();
      const ok = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) }).then((r) => r.ok, () => false);
      health.push({ ms: performance.now() - p0, ok });
      await sleep(2000);
    }
  })();
  await pool_(users, CONCURRENCY, attendeeFlow);
  const pairs = [];
  for (let k = 0; k + 1 < users.length; k += 2) pairs.push([users[k], users[k + 1]]);
  await pool_(pairs, Math.max(1, Math.ceil(CONCURRENCY / 2)), chatFlow);
  const loadMs = performance.now() - t0;
  probing = false;
  await prober;
  for (const u of users) u.stream?.close();

  result = report(setupSamples, loadMs);
  print(result);
  if (OUT) { writeFileSync(OUT, JSON.stringify(result, null, 2)); console.log(`\nResultado guardado en ${OUT}`); }
} catch (e) {
  console.error(`\n✗ ${e.message}`);
} finally {
  for (const u of users) u.stream?.close();
  if (!KEEP) {
    // Reintenta: la API puede seguir terminando peticiones que el cliente abandonó (choque de bloqueos → deadlock)
    let deleted = null;
    for (let attempt = 1; attempt <= 5 && deleted === null; attempt++) {
      try {
        ({ rowCount: deleted } = await pool.query("DELETE FROM users WHERE email LIKE $1", [`load.${runId}.%@knet.local`]));
      } catch (e) {
        console.error(`Limpieza, intento ${attempt}: ${e.message}`);
        await sleep(3000 * attempt);
      }
    }
    console.log(deleted === null ? "No se pudieron borrar las cuentas de prueba: se borrarán al empezar la próxima corrida"
      : `Limpieza: ${deleted} cuenta(s) de prueba borradas`);
  } else {
    console.log(`KEEP=1: las cuentas load.${runId}.* siguen en la base`);
  }
  await pool.end();
  await sleep(50);
}
process.exit(result?.passed ? 0 : 1);
