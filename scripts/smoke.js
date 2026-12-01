/**
 * Prueba rápida de la API contra un servidor en marcha (npm run dev en otra terminal).
 * Uso: npm run smoke   (API_URL=http://localhost:4000 por defecto)
 * Usa el usuario demo de energía para no ensuciar el usuario demo por defecto (tech).
 * Se puede repetir: los check-ins/misiones ya hechos devuelven 409 y cuentan como OK.
 */
import "dotenv/config";
import { isDeepStrictEqual } from "node:util";
import { VENUES } from "../db/data/venues.js";

const BASE = process.env.API_URL || `http://localhost:${process.env.PORT || 4000}`;
let userId = null;
let token = null; // access token: si está, se envía Authorization: Bearer en lugar de X-User-Id
let failed = 0;

async function call(method, path, body) {
  const auth = token ? { Authorization: `Bearer ${token}` } : userId ? { "X-User-Id": userId } : {};
  const res = await fetch(BASE + path, {
    method,
    headers: { "Content-Type": "application/json", ...auth },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null };
}

async function check(label, method, path, body, ok = [200]) {
  const r = await call(method, path, body);
  const pass = ok.includes(r.status);
  if (!pass) failed++;
  console.log(`${pass ? "✓" : "✗"} ${String(r.status).padEnd(3)} ${method.padEnd(6)} ${path}  ${label}`);
  if (!pass) console.log("    ", JSON.stringify(r.json));
  return r.json;
}

const health = await check("health", "GET", "/health");
if (!health) process.exit(1);

// Busca el id del usuario demo de energía
const demo = await check("perfil demo por defecto", "GET", "/api/me");
console.log(`    usuario por defecto: ${demo.user.email}`);
// Consulta directa a PostgreSQL (para lo que la API no expone)
async function sql(text, params) {
  const { default: pg } = await import("pg");
  const c = new pg.Client({ connectionString: process.env.DATABASE_URL });
  await c.connect();
  try { return await c.query(text, params); } finally { await c.end(); }
}
const { rows } = await sql("SELECT id FROM users WHERE email = 'demo.energia@knet.local'");
userId = rows[0].id;
console.log(`    usando demo.energia@knet.local (${userId})\n`);

const evs = await check("listar eventos", "GET", "/api/events");
console.log(`    ${evs.events.length} eventos · reales: ${evs.events.filter((e) => e.kind === "real").map((e) => e.id).join(", ")}`);
await check("solo reales", "GET", "/api/events?kind=real");
// Catálogo real (issue #16): exactamente los 4 eventos con fuente oficial, sin los retirados
const REAL_IDS = ["and", "ais", "edu", "adc"];
// (los creados por organizadores en el panel, hosted, no son del catálogo sembrado)
const catalog = (evs?.events || []).filter((e) => !e.hosted);
const listed = catalog.map((e) => e.id).sort();
if (listed.join() !== [...REAL_IDS].sort().join() || !catalog.every((e) => e.kind === "real" && e.sourceUrl)) {
  failed++; console.log(`    ✗ /api/events debería traer solo ${REAL_IDS.join(", ")} (reales, con fuente); llegaron: ${listed.join(", ")}`);
}
const venues = {};
for (const id of REAL_IDS) {
  const d = await check(`detalle ${id}`, "GET", `/api/events/${id}`);
  if (d?.event?.id !== id || !d.event.info || !d.event.venue || !Array.isArray(d.event.speakers)) {
    failed++; console.log(`    ✗ el detalle de ${id} debería traer ficha, recinto y speakers`);
  }
  venues[id] = d?.event?.venue;
  if (!isDeepStrictEqual(venues[id], VENUES[id])) { failed++; console.log(`    ✗ el recinto de ${id} no coincide con db/data/venues.js (¿falta db:seed?)`); }
}
// Multievento (issue #20): cada evento real tiene su propio escenario 3D/AR, no una copia del plano de otro
const layout = (v) => JSON.stringify(v && [v.floor, v.nodes, v.edges, v.ground, v.deco]);
const shared = REAL_IDS.filter((a, i) => REAL_IDS.some((b, j) => j > i && layout(venues[a]) === layout(venues[b])));
if (shared.length) { failed++; console.log(`    ✗ recintos con la misma distribución: ${shared.join(", ")}`); }
for (const id of ["bog", "med", "baq", "x2", "x3", "x4", "x5"]) await check(`retirado ${id}`, "GET", `/api/events/${id}`, undefined, [404]);
await check("evento sin días publicados", "GET", "/api/events/ais/sessions?day=0", undefined, [404]);
const ses = await check("sesiones and día 0", "GET", "/api/events/and/sessions?day=0");
console.log(`    1ª sesión: ${ses.sessions[0].time} · ${ses.sessions[0].title}`);
// Agenda personalizada por industria (paridad completa con el frontend: npm run parity)
const agMine = await check("agenda edu día 0 (industria del perfil)", "GET", "/api/events/edu/sessions?day=0");
const agTech = await check("agenda edu día 0 con industry=tech", "GET", "/api/events/edu/sessions?day=0&industry=tech");
const titles = (r) => r?.sessions?.map((s) => `${s.title} @ ${s.room} · ${s.why}`).join("|");
if (agMine?.industry !== "energia" || agTech?.industry !== "tech") { failed++; console.log("    ✗ industry debería ser energia (perfil) y tech (explícita)"); }
if (titles(agMine) === titles(agTech)) { failed++; console.log("    ✗ la agenda de energía y la de tecnología deberían ser distintas"); }
if (!agMine?.sessions?.length || !agMine.sessions.every((s) => s.why && /^edu:0:\d$/.test(s.code))) {
  failed++; console.log("    ✗ cada sesión debe traer why y un código edu:0:i");
}
console.log(`    energía: ${agMine?.sessions?.[0]?.title} · tech: ${agTech?.sessions?.[0]?.title}`);
await check("agenda con industria inexistente", "GET", "/api/events/edu/sessions?day=0&industry=nope", undefined, [400]);
await check("evento inexistente", "GET", "/api/events/nope", undefined, [404]);
await check("día fuera de rango", "GET", "/api/events/edu/sessions?day=5", undefined, [404]);

await check("mi perfil", "GET", "/api/me");
await check("editar perfil", "PATCH", "/api/me", { location: "Cali, Colombia", interests: ["Gemelos digitales", "Datos"] });
const imp = await check("importar con fieldSources", "PATCH", "/api/me", { company: "Energía del Valle", fieldSources: { company: "mcp" } });
if (imp?.user?.fieldSources?.company !== "mcp") { failed++; console.log("    ✗ fieldSources.company debería ser mcp"); }
const ed = await check("editar sin fieldSources", "PATCH", "/api/me", { role: "Director de Operaciones" });
if (ed?.user?.fieldSources?.role !== "edited") { failed++; console.log("    ✗ fieldSources.role debería ser edited"); }
await check("fieldSources inválido", "PATCH", "/api/me", { fieldSources: { company: "robado" } }, [400]);
await check("perfil inválido", "PATCH", "/api/me", { seniority: "Rey" }, [400]);
await check("revocar profile (prohibido)", "PATCH", "/api/me", { scopes: { profile: false } }, [400]);

await check("consentimiento", "POST", "/api/me/consents", { type: "almacenamiento", details: { prefs: true } }, [201]);
const cons = await check("cadena de consentimientos", "GET", "/api/me/consents");
console.log(`    ${cons.consents.length} registros · cadena válida: ${cons.chain.valid}`);
if (!cons.chain.valid) failed++;

await check("check-in", "POST", "/api/me/checkins", { sessionCode: "and:0:1", method: "qr" }, [201, 409]);
await check("check-in repetido", "POST", "/api/me/checkins", { sessionCode: "and:0:1" }, [409]);
await check("mis check-ins", "GET", "/api/me/checkins");
// knet-backend#44: los eventos del catálogo no emiten QR oficial; un token inventado no sirve
const ckBad = await check("check-in con token inventado → 400", "POST", "/api/me/checkins", { token: "knetc1.and:0:2.firma-falsa" }, [400]);
if (ckBad?.error !== "invalid_checkin") { failed++; console.log("    ✗ debería ser invalid_checkin"); }
await check("check-in sin código ni token → 400", "POST", "/api/me/checkins", {}, [400]);

// Misiones verificables (knet-frontend#71): solo se completan con la evidencia real de la acción
const msList = await check("misiones", "GET", "/api/me/missions");
const m0 = msList?.missions?.find((m) => m.code === "energia-m0");
if (!m0?.goal || m0.goal.t !== "checkin" || m0?.progress?.met !== true) { failed++; console.log(`    ✗ energia-m0 debería traer su goal y estar cumplida tras el check-in de and:0:1: ${JSON.stringify(m0)}`); }
if (msList?.missions?.some((m) => ["c0", "c2", "c4", "c5", "energia-m1"].includes(m.code))) { failed++; console.log("    ✗ las misiones retiradas (tótem, stands, quiz) no deberían salir"); }
await check("completar misión con su check-in hecho", "POST", "/api/me/missions/energia-m0/complete", undefined, [201, 409]);
const unmet = await check("misión de pregunta sin preguntar → 422", "POST", "/api/me/missions/energia-m3/complete", undefined, [422, 409]);
if (unmet?.error && unmet.error !== "mission_unmet" && unmet.error !== "conflict") { failed++; console.log("    ✗ debería ser mission_unmet"); }
if (unmet?.error === "mission_unmet" && unmet?.progress?.need !== 1) { failed++; console.log("    ✗ mission_unmet debería traer progress"); }
await check("pregunta demasiado corta → 400", "POST", "/api/me/questions", { sessionCode: "and:0:2", text: "?" }, [400]);
await check("pregunta en una sesión inexistente → 404", "POST", "/api/me/questions", { sessionCode: "and:0:9", text: "¿Existe esta sesión?" }, [404]);
await check("pregunta con campos de más → 400", "POST", "/api/me/questions", { sessionCode: "and:0:2", text: "¿Hola?", speaker: "x" }, [400]);
const qq = await check("pregunta en el panel de mantenimiento predictivo", "POST", "/api/me/questions", { sessionCode: "and:0:2", text: "¿Qué datos mínimos necesita un piloto de mantenimiento predictivo?" }, [201]);
if (qq?.question?.sessionCode !== "and:0:2" || qq?.question?.eventId !== "and") { failed++; console.log("    ✗ la pregunta debería quedar en and:0:2"); }
const myQs = await check("mis preguntas del evento", "GET", "/api/me/questions?eventId=and");
if (!myQs?.questions?.some((x) => x.id === qq?.question?.id)) { failed++; console.log("    ✗ la pregunta debería salir en mis preguntas"); }
await check("completar la misión de pregunta", "POST", "/api/me/missions/energia-m3/complete", undefined, [201, 409]);
await check("misión ya completada → 409", "POST", "/api/me/missions/energia-m3/complete", undefined, [409]);
await check("misión de otra industria", "POST", "/api/me/missions/tech-m0/complete", undefined, [404]);

await check("evento retirado (bog)", "POST", "/api/me/registrations/bog", undefined, [404]);
// Sin inscripción en edu (se borra la de una corrida anterior) el check-in se rechaza
await check("cancelar inscripción previa en edu", "DELETE", "/api/me/registrations/edu", undefined, [204, 404]);
await check("check-in sin inscripción", "POST", "/api/me/checkins", { sessionCode: "edu:0:0" }, [403]);
const qNoReg = await check("pregunta sin inscripción → 403", "POST", "/api/me/questions", { sessionCode: "edu:0:0", text: "¿Puedo preguntar sin inscribirme?" }, [403]);
if (qNoReg?.error !== "not_registered") { failed++; console.log("    ✗ debería ser not_registered"); }
// Inscribirse en los eventos reales (adc no: el smoke nunca inscribe ahí, ver «dossier sin inscripción»)
for (const id of ["and", "ais"]) await check(`inscribirse en ${id}`, "POST", `/api/me/registrations/${id}`, undefined, [200, 201]);
await check("inscribirse en edu", "POST", "/api/me/registrations/edu", undefined, [200, 201]);
await check("check-in en sesión generada edu:0:2", "POST", "/api/me/checkins", { sessionCode: "edu:0:2" }, [201, 409]);
const eduCk = await check("mis check-ins en edu", "GET", "/api/me/checkins?eventId=edu");
const ck = eduCk?.checkins?.find((c) => c.sessionCode === "edu:0:2");
if (ck?.session?.title !== agMine?.sessions?.[2]?.title) { failed++; console.log("    ✗ el check-in debería mostrar la sesión de la agenda de energía"); }

await check("conectar por QR", "POST", "/api/me/connections", { name: "Felipe L.", source: "qr", eventId: "and", context: "Gemelos digitales" }, [201, 409]);
await check("QR con asistente de SUMMIT_POOL", "POST", "/api/me/connections", { name: "Andrea P.", source: "qr" }, [201, 409]);
// Ciclo completo de una solicitud: pendiente → aceptada → eliminada (se deja eliminada para poder repetir el smoke)
await check("solicitud pendiente", "POST", "/api/me/connections", { name: "Paula B." }, [201]);
const conns = await check("mis conexiones", "GET", "/api/me/connections");
const paula = conns.connections.find((c) => c.contact.name === "Paula B.");
if (paula?.status !== "pending") { failed++; console.log("    ✗ Paula B. debería estar pendiente"); }
const acc1 = await check("aceptar solicitud", "PATCH", `/api/me/connections/${paula.id}`, { status: "accepted" });
console.log(`    aceptada · +${acc1.xpAwarded} XP (100 la primera vez, 0 si ya la había ganado antes)`);
const acc2 = await check("aceptar otra vez (idempotente)", "PATCH", `/api/me/connections/${paula.id}`, { status: "accepted" });
if (acc2.xpAwarded !== 0) { failed++; console.log("    ✗ aceptar dos veces no debe sumar XP"); }
await check("estado inválido", "PATCH", `/api/me/connections/${paula.id}`, { status: "pending" }, [400]);
await check("quitar conexión", "DELETE", `/api/me/connections/${paula.id}`, undefined, [204]);
await check("quitar otra vez", "DELETE", `/api/me/connections/${paula.id}`, undefined, [404]);
await check("conexión inexistente", "PATCH", "/api/me/connections/999999", { status: "accepted" }, [404]);

// ───── Cafés 1:1 y chat directo ─────
const energiaId = userId;
const soon = new Date(Date.now() + 86_400_000).toISOString();
const accepted = await check("conexiones aceptadas", "GET", "/api/me/connections?status=accepted");
const felipe = accepted.connections.find((c) => c.contact.name === "Felipe L.");
await check("café con horario pasado", "POST", "/api/me/coffees", { connectionId: felipe.id, slot: "2020-01-01T10:00:00Z" }, [400]);
const cafe = await check("proponer café (contacto del catálogo)", "POST", "/api/me/coffees", { connectionId: felipe.id, slot: soon, place: "Lounge 2" }, [201]);
await check("segundo café activo con la misma persona", "POST", "/api/me/coffees", { connectionId: felipe.id, slot: soon }, [409]);
const cafeOk = await check("aceptar café (respuesta simulada)", "PATCH", `/api/me/coffees/${cafe.coffee.id}`, { status: "accepted" });
if (cafeOk?.xpAwarded !== 50 || cafeOk?.coffee?.status !== "accepted") { failed++; console.log("    ✗ aceptar debería sumar 50 XP"); }
const cafeOk2 = await check("aceptar otra vez (idempotente)", "PATCH", `/api/me/coffees/${cafe.coffee.id}`, { status: "accepted" });
if (cafeOk2?.xpAwarded !== 0) { failed++; console.log("    ✗ aceptar dos veces no debería sumar XP"); }
await check("completar café", "PATCH", `/api/me/coffees/${cafe.coffee.id}`, { status: "done" });
await check("café completado no vuelve a aceptarse", "PATCH", `/api/me/coffees/${cafe.coffee.id}`, { status: "declined" }, [409]);
const misCafes = await check("mis cafés", "GET", "/api/me/coffees?status=done");
if (!misCafes?.coffees?.some((c) => c.id === cafe.coffee.id && c.role === "proposer" && c.with?.name === "Felipe L.")) {
  failed++; console.log("    ✗ el café completado debería aparecer como propuesto a Felipe L.");
}
await check("mensaje a contacto del catálogo", "POST", `/api/me/messages/${felipe.id}`, { body: "¡Hola Felipe! ¿Café mañana?" }, [201]);
const pend = await check("solicitud pendiente", "POST", "/api/me/connections", { name: "Paula B." }, [201]);
const noCafe = await check("café con conexión pendiente → 403", "POST", "/api/me/coffees", { connectionId: pend.connection.id, slot: soon }, [403]);
const noMsg = await check("mensaje con conexión pendiente → 403", "POST", `/api/me/messages/${pend.connection.id}`, { body: "hola" }, [403]);
if (noCafe?.error !== "not_connected" || noMsg?.error !== "not_connected") { failed++; console.log("    ✗ debería ser not_connected"); }
await check("quitar solicitud pendiente", "DELETE", `/api/me/connections/${pend.connection.id}`, undefined, [204]);

// Entre usuarios reales: dos filas espejo. Escanear el QR del otro las crea pendientes; aceptar las conecta.
const LEGAL_V = process.env.LEGAL_VERSION || "1.3";
const realUser = async (name) => (await sql(
  `INSERT INTO users (email, name, industry, role, company, legal_version) VALUES ($1, $2, 'tech', 'CTO', 'Acme', $3) RETURNING id`,
  [`smoke.${name.toLowerCase()}.${Date.now()}@knet.local`, `Smoke ${name}`, LEGAL_V])).rows[0].id;
const ana = await realUser("Ana"), beto = await realUser("Beto"), caro = await realUser("Caro");
await sql("UPDATE users SET interests = $2 WHERE id = $1", [beto, ["IA generativa", "Datos"]]);

// Avatar (knet-backend#28): cada cuenta guarda y recupera el suyo; lo que no tiene la forma de avatarSVG() → 400
const avAna = { gender: "mujer", skin: 2, hair: "bob", hairColor: 3, outfit: 1, acc: "gafas", beard: false, frame: "neon" };
const avBeto = { gender: "hombre", skin: 4, hair: "crespo", hairColor: 0, outfit: 4, acc: "credencial", beard: true };
for (const [id, who, av] of [[ana, "Ana", avAna], [beto, "Beto", avBeto]]) {
  userId = id;
  await check(`${who} guarda su avatar`, "PATCH", "/api/me", { avatar: av });
}
for (const [id, who, av] of [[ana, "Ana", avAna], [beto, "Beto", avBeto]]) {
  userId = id;
  const me = await check(`${who} lee su avatar`, "GET", "/api/me");
  if (!isDeepStrictEqual(me?.user?.avatar, av)) { failed++; console.log(`    ✗ el avatar de ${who} no coincide: ${JSON.stringify(me?.user?.avatar)}`); }
}
userId = ana;
await check("avatar con clave desconocida", "PATCH", "/api/me", { avatar: { ...avAna, script: "x" } }, [400]);
await check("avatar con peinado inexistente", "PATCH", "/api/me", { avatar: { ...avAna, hair: "mohicano" } }, [400]);
await check("avatar con tono fuera de rango", "PATCH", "/api/me", { avatar: { ...avAna, skin: 9 } }, [400]);
await check("avatar incompleto", "PATCH", "/api/me", { avatar: { gender: "mujer" } }, [400]);
await check("avatar con marco inválido", "PATCH", "/api/me", { avatar: { ...avAna, frame: "x".repeat(3000) } }, [400]);
const avAfter = await check("el avatar inválido no cambió nada", "GET", "/api/me");
if (!isDeepStrictEqual(avAfter?.user?.avatar, avAna)) { failed++; console.log("    ✗ un avatar inválido no debería modificar el guardado"); }

// Foto de perfil en lugar del avatar: binario WebP/JPEG ≤ 40 KB, validado por magic bytes y dimensiones
const jpeg = (w, h, pad = 0) => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]),
  Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]),
  Buffer.alloc(pad), Buffer.from([0xff, 0xd9])]);
const webp = (w, h) => {
  const b = Buffer.alloc(40);
  b.write("RIFF", 0); b.writeUInt32LE(32, 4); b.write("WEBP", 8); b.write("VP8L", 12); b.writeUInt32LE(20, 16);
  b[20] = 0x2f; b.writeUInt32LE(((w - 1) | ((h - 1) << 14)) >>> 0, 21);
  return b;
};
async function upload(label, buf, type, ok) {
  const res = await fetch(`${BASE}/api/me/photo`, { method: "PUT", headers: { "Content-Type": type, "X-User-Id": userId }, body: buf });
  const json = await res.json().catch(() => null);
  const pass = ok.includes(res.status);
  if (!pass) { failed++; console.log("    ", JSON.stringify(json)); }
  console.log(`${pass ? "✓" : "✗"} ${String(res.status).padEnd(3)} PUT    /api/me/photo  ${label}`);
  return json;
}
userId = ana;
const up1 = await upload("Ana sube una foto JPEG", jpeg(256, 256), "image/jpeg", [200]);
const photoUrl = up1?.user?.photoUrl;
if (!photoUrl?.startsWith(`/api/users/${ana}/photo?v=`) || up1?.user?.photoSource !== "upload") { failed++; console.log(`    ✗ photoUrl debería apuntar a la foto subida: ${photoUrl}`); }
if (!isDeepStrictEqual(up1?.user?.avatar, avAna)) { failed++; console.log("    ✗ subir una foto no debería borrar el avatar"); }
const img = await fetch(BASE + photoUrl);
const imgBytes = Buffer.from(await img.arrayBuffer());
if (img.status !== 200 || img.headers.get("content-type") !== "image/jpeg" || !imgBytes.equals(jpeg(256, 256)) || !/immutable/.test(img.headers.get("cache-control") || "")) {
  failed++; console.log(`    ✗ GET de la foto: ${img.status} ${img.headers.get("content-type")} ${img.headers.get("cache-control")}`);
} else console.log("✓ 200 GET    /api/users/:id/photo  la foto se sirve sin sesión");
const img304 = await fetch(`${BASE}/api/users/${ana}/photo`, { headers: { "If-None-Match": img.headers.get("etag") } });
if (img304.status !== 304) { failed++; console.log(`✗ ${img304.status} la foto con If-None-Match debería responder 304`); } else console.log("✓ 304 GET    /api/users/:id/photo  ETag");
await upload("foto PNG (no permitida)", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), "image/png", [400]);
await upload("texto disfrazado de JPEG", Buffer.from("<svg onload=alert(1)>"), "image/jpeg", [400]);
await upload("foto de más de 40 KB", jpeg(256, 256, 41_000), "image/jpeg", [413]);
await upload("foto demasiado pequeña", jpeg(16, 16), "image/jpeg", [400]);
await upload("foto demasiado grande en píxeles", jpeg(4000, 3000), "image/jpeg", [400]);
await upload("foto vacía", Buffer.alloc(0), "image/jpeg", [400]);
const up2 = await upload("Ana la cambia por un WebP", webp(320, 240), "image/webp", [200]);
if (!up2?.user?.photoUrl || up2.user.photoUrl === photoUrl) { failed++; console.log("    ✗ una foto nueva debería cambiar la v de photoUrl"); }
const meWithPhoto = await check("GET /api/me con foto", "GET", "/api/me");
if (meWithPhoto?.user?.photoUrl !== up2?.user?.photoUrl) { failed++; console.log("    ✗ /api/me debería devolver la foto subida"); }
const noPhoto = await check("Ana quita su foto (vuelve al avatar)", "DELETE", "/api/me/photo");
if (noPhoto?.user?.photoUrl !== null || noPhoto?.user?.photoSource !== null) { failed++; console.log("    ✗ sin foto, photoUrl debería ser null"); }
await check("quitar la foto otra vez (idempotente)", "DELETE", "/api/me/photo");
const gone = await fetch(`${BASE}/api/users/${ana}/photo`);
if (gone.status !== 404) { failed++; console.log(`✗ ${gone.status} la foto quitada debería dar 404`); } else console.log("✓ 404 GET    /api/users/:id/photo  foto quitada");
const badId = await fetch(`${BASE}/api/users/no-es-un-uuid/photo`);
if (badId.status !== 404) { failed++; console.log(`✗ ${badId.status} un id inválido debería dar 404`); }
await upload("Ana vuelve a subir su foto (se borra con la cuenta)", webp(128, 128), "image/webp", [200]);

// QR dinámico: Beto muestra su código y Ana lo escanea
userId = beto;
const qrB = await check("token QR de Beto", "GET", "/api/me/qr-token?eventId=and");
if (!/^knet1\.[\w-]+\.[\w-]+$/.test(qrB?.token ?? "") || !(qrB?.refreshIn < qrB?.ttl)) { failed++; console.log("    ✗ el token debería ser knet1.<payload>.<firma> con refreshIn < ttl"); }
const ownQr = await check("Beto escanea su propio QR", "POST", "/api/me/connections/scan", { token: qrB.token }, [400]);
userId = ana;
const [head, payload] = qrB.token.split(".");
const forged = `${head}.${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), u: caro })).toString("base64url")}.${qrB.token.split(".")[2]}`;
const bad = await check("token alterado", "POST", "/api/me/connections/scan", { token: forged }, [400]);
const { signQrToken } = await import("../src/lib/qr.js");
const old = await check("token caducado", "POST", "/api/me/connections/scan", { token: signQrToken({ userId: beto }, Date.now() - 600_000).token }, [400]);
if (ownQr?.error !== "own_qr" || bad?.error !== "invalid_qr" || old?.error !== "qr_expired") { failed++; console.log("    ✗ errores esperados: own_qr, invalid_qr, qr_expired"); }
// knet-backend#24: escanear crea una solicitud pendiente hacia el dueño del QR; la XP llega cuando la acepta
const sc = await check("Ana escanea a Beto (solicitud)", "POST", "/api/me/connections/scan", { token: qrB.token, context: "Charla de RAG" }, [201]);
if (sc?.xpAwarded !== 0 || !sc?.created || sc?.connection?.status !== "pending" || sc?.connection?.direction !== "outgoing"
    || sc?.connection?.contact?.userId !== beto || sc?.connection?.eventId !== "and") {
  failed++; console.log("    ✗ el escaneo debería crear una solicitud pendiente hacia Beto, sin XP");
}
// La tarjeta de Beto trae sus intereses (concedió «interests» por defecto)
if (JSON.stringify(sc?.connection?.contact?.interests) !== JSON.stringify(["IA generativa", "Datos"])) {
  failed++; console.log(`    ✗ el escaneo debería traer los intereses de Beto: ${JSON.stringify(sc?.connection?.contact?.interests)}`);
}
const used = await check("token ya usado", "POST", "/api/me/connections/scan", { token: qrB.token }, [409]);
if (used?.error !== "qr_used") { failed++; console.log("    ✗ debería ser qr_used"); }
userId = beto;
const qrB2 = await check("nuevo token de Beto", "GET", "/api/me/qr-token");
userId = ana;
const sc2 = await check("escanear de nuevo a Beto", "POST", "/api/me/connections/scan", { token: qrB2.token }, [200]);
if (sc2?.created !== false || sc2?.xpAwarded !== 0 || sc2?.connection?.status !== "pending") { failed++; console.log("    ✗ reescanear no debería crear otra solicitud ni sumar XP"); }
userId = caro;
let scanLimited = false;
for (let i = 0; i < 40 && !scanLimited; i++) scanLimited = (await call("POST", "/api/me/connections/scan", { token: "knet1.x.y" })).status === 429;
console.log(`${scanLimited ? "✓" : "✗"} 429 POST   /api/me/connections/scan  rate limit por usuario`);
if (!scanLimited) failed++;
// Beto ve la solicitud entrante; solo él puede aceptarla (+100 XP a cada uno, una sola vez)
userId = beto;
const betoReq = (await check("solicitudes de Beto", "GET", "/api/me/connections?status=pending")).connections.find((c) => c.contact.userId === ana);
if (betoReq?.direction !== "incoming" || betoReq?.source !== "qr") { failed++; console.log("    ✗ Beto debería ver la solicitud de Ana como entrante (qr)"); }
userId = ana;
const anaReq = (await check("solicitudes de Ana", "GET", "/api/me/connections?status=pending")).connections.find((c) => c.contact.userId === beto);
if (anaReq?.contact?.interests?.length !== 2) { failed++; console.log("    ✗ el sync de Ana debería traer los intereses de Beto"); }
// Si Beto revoca «interests», su tarjeta deja de mostrarlos
await sql("INSERT INTO user_scopes (user_id, scope, granted) VALUES ($1, 'interests', false) ON CONFLICT (user_id, scope) DO UPDATE SET granted = false", [beto]);
const anaHidden = (await check("intereses de Beto ocultos", "GET", "/api/me/connections?status=pending")).connections.find((c) => c.contact.userId === beto);
if (anaHidden?.contact?.interests?.length !== 0) { failed++; console.log("    ✗ sin el permiso «interests» no deberían verse los intereses de Beto"); }
await sql("UPDATE user_scopes SET granted = true WHERE user_id = $1 AND scope = 'interests'", [beto]);
const selfAcc = await check("Ana no acepta su propia solicitud", "PATCH", `/api/me/connections/${anaReq?.id}`, { status: "accepted" }, [403]);
if (selfAcc?.error !== "not_recipient") { failed++; console.log("    ✗ debería ser not_recipient"); }
userId = beto;
const qrAcc1 = await check("Beto acepta la solicitud de Ana", "PATCH", `/api/me/connections/${betoReq?.id}`, { status: "accepted" });
const qrAcc2 = await check("Beto acepta otra vez", "PATCH", `/api/me/connections/${betoReq?.id}`, { status: "accepted" });
const { rows: xpAB } = await sql("SELECT id, xp FROM users WHERE id = ANY($1)", [[ana, beto]]);
if (qrAcc1?.xpAwarded !== 100 || qrAcc1?.connection?.status !== "accepted" || qrAcc2?.xpAwarded !== 0 || !xpAB.every((u) => u.xp === 100)) {
  failed++; console.log(`    ✗ aceptar debería dar +100 XP a Ana y a Beto una sola vez: ${JSON.stringify(xpAB)}`);
}

// La tarjeta pública del otro usuario trae su avatar (knet-frontend#68): la conexión de Beto con Ana
userId = beto;
const betoConns = await check("conexiones de Beto (tarjeta de Ana con su avatar)", "GET", "/api/me/connections");
const anaPeer = betoConns?.connections?.find((c) => c.contact?.userId === ana)?.contact;
// Ana tiene 100 XP: su marco «neon» (300 XP) no se muestra a los demás; el resto del avatar sí
if (!isDeepStrictEqual(anaPeer?.avatar, { ...avAna, frame: null }) || "email" in (anaPeer ?? {})) {
  failed++; console.log(`    ✗ la tarjeta de Ana en las conexiones de Beto debería traer su avatar sin el marco que no alcanza (sin correo): ${JSON.stringify(anaPeer?.avatar)}`);
}
// Solo se ve lo que la XP desbloquea: con XP de sobra, el marco y los estilos tal cual; sin ella, los básicos.
// users.xp es la caché del total: se sube y se restaura solo para esta comprobación (el libro xp_ledger no se toca).
{
  const avRich = { gender: "hombre", skin: 1, hair: "cresta", hairColor: 2, outfit: 0, acc: "visor", beard: false, frame: "vip" };
  userId = ana;
  await check("Ana se pone estilos y marco de XP", "PATCH", "/api/me", { avatar: avRich });
  userId = beto;
  const poor = (await check("tarjeta de Ana sin la XP", "GET", "/api/me/connections"))?.connections?.find((c) => c.contact?.userId === ana)?.contact?.avatar;
  if (!isDeepStrictEqual(poor, { ...avRich, hair: "corto", acc: "ninguno", frame: null })) {
    failed++; console.log(`    ✗ sin la XP, la tarjeta debería mostrar el peinado y accesorio básicos y sin marco: ${JSON.stringify(poor)}`);
  }
  await sql("UPDATE users SET xp = xp + 1500 WHERE id = $1", [ana]);
  try {
    const rich = (await check("tarjeta de Ana con XP de sobra", "GET", "/api/me/connections"))?.connections?.find((c) => c.contact?.userId === ana)?.contact?.avatar;
    if (!isDeepStrictEqual(rich, avRich)) { failed++; console.log(`    ✗ con la XP, la tarjeta debería mostrar el marco y los estilos: ${JSON.stringify(rich)}`); }
    userId = ana;
    await check("Ana se pone un marco que no existe", "PATCH", "/api/me", { avatar: { ...avRich, frame: "dorado" } });
    userId = beto;
    const fake = (await check("tarjeta de Ana con marco inexistente", "GET", "/api/me/connections"))?.connections?.find((c) => c.contact?.userId === ana)?.contact?.avatar;
    if (fake?.frame !== null) { failed++; console.log(`    ✗ un marco que no existe no debería mostrarse: ${JSON.stringify(fake)}`); }
  } finally {
    await sql("UPDATE users SET xp = xp - 1500 WHERE id = $1", [ana]);
  }
  userId = ana;
  await check("Ana vuelve a su avatar", "PATCH", "/api/me", { avatar: avAna });
}

// Directorio del evento y solicitudes por peerUserId (knet-backend#24)
const dani = await realUser("Dani");
await sql("INSERT INTO registrations (user_id, event_id) SELECT unnest($1::uuid[]), 'and' ON CONFLICT DO NOTHING", [[ana, beto, caro, dani]]);
userId = caro;
const dir = await check("directorio de and (Caro)", "GET", "/api/me/attendees?eventId=and&limit=100");
const dirIds = (dir?.attendees ?? []).map((a) => a.userId), anaCard = dir?.attendees?.find((a) => a.userId === ana);
if (dir?.eventId !== "and" || typeof dir?.total !== "number" || !dirIds.includes(ana) || !dirIds.includes(dani) || dirIds.includes(caro)
    || anaCard?.headline !== "CTO · Acme" || anaCard?.connection !== null || dir.attendees.some((a) => "email" in a)) {
  failed++; console.log("    ✗ el directorio debería listar a los demás inscritos (sin Caro ni correos) con su conexión");
}
if (!isDeepStrictEqual(anaCard?.avatar, { ...avAna, frame: null }) || dir?.attendees?.find((a) => a.userId === dani)?.avatar !== null) {
  failed++; console.log(`    ✗ el directorio debería traer el avatar de Ana y null para Dani (sin avatar): ${JSON.stringify(anaCard?.avatar)}`);
}
await sql(`INSERT INTO user_scopes (user_id, scope, granted) VALUES ($1, 'network', false)
           ON CONFLICT (user_id, scope) DO UPDATE SET granted = false`, [dani]);
const dirOff = await check("directorio sin quien oculta su red", "GET", "/api/me/attendees?eventId=and&limit=100");
if (dirOff?.attendees?.some((a) => a.userId === dani)) { failed++; console.log("    ✗ Dani ocultó su red: no debería aparecer"); }
const offReq = await check("pedir a quien oculta su red", "POST", "/api/me/connections", { peerUserId: dani }, [403]);
if (offReq?.error !== "peer_network_off") { failed++; console.log("    ✗ debería ser peer_network_off"); }
await sql("UPDATE user_scopes SET granted = true WHERE user_id = $1 AND scope = 'network'", [dani]);
const notReg = await check("directorio de un evento sin inscripción", "GET", "/api/me/attendees?eventId=adc", undefined, [403]);
if (notReg?.error !== "not_registered") { failed++; console.log("    ✗ debería ser not_registered"); }
const own = await check("solicitud a uno mismo", "POST", "/api/me/connections", { peerUserId: caro }, [400]);
const noShared = await check("solicitud fuera de un evento común", "POST", "/api/me/connections", { peerUserId: dani, eventId: "adc" }, [403]);
if (own?.error !== "own_request" || noShared?.error !== "no_shared_event") { failed++; console.log("    ✗ errores esperados: own_request, no_shared_event"); }
const rq1 = await check("Caro pide conectar con Dani", "POST", "/api/me/connections", { peerUserId: dani, eventId: "and" }, [201]);
if (rq1?.connection?.status !== "pending" || rq1?.connection?.direction !== "outgoing" || rq1?.xpAwarded !== 0) { failed++; console.log("    ✗ la solicitud debería quedar pendiente y sin XP"); }
const dup = await check("Caro repite la solicitud", "POST", "/api/me/connections", { peerUserId: dani }, [409]);
if (dup?.error !== "request_pending") { failed++; console.log("    ✗ debería ser request_pending"); }
const pairCount = async () => (await sql("SELECT count(*)::int AS n FROM connections WHERE (user_id = $1 AND peer_user_id = $2) OR (user_id = $2 AND peer_user_id = $1)", [caro, dani])).rows[0].n;
userId = dani;
const daniReq = (await check("solicitudes de Dani", "GET", "/api/me/connections?status=pending")).connections.find((c) => c.contact.userId === caro);
if (daniReq?.direction !== "incoming") { failed++; console.log("    ✗ Dani debería ver la solicitud de Caro como entrante"); }
await check("Dani rechaza", "DELETE", `/api/me/connections/${daniReq?.id}`, undefined, [204]);
if (await pairCount() !== 0) { failed++; console.log("    ✗ rechazar debería borrar las dos filas"); }
userId = caro;
const rq2 = await check("Caro vuelve a pedir", "POST", "/api/me/connections", { peerUserId: dani }, [201]);
await check("Caro cancela", "DELETE", `/api/me/connections/${rq2?.connection?.id}`, undefined, [204]);
if (await pairCount() !== 0) { failed++; console.log("    ✗ cancelar debería borrar las dos filas"); }
await check("Caro pide otra vez", "POST", "/api/me/connections", { peerUserId: dani }, [201]);
userId = dani;
const mutual = await check("Dani también pide: quedan conectados", "POST", "/api/me/connections", { peerUserId: caro }, [200]);
const { rows: xpCD } = await sql("SELECT xp FROM users WHERE id = ANY($1)", [[caro, dani]]);
if (mutual?.connection?.status !== "accepted" || mutual?.xpAwarded !== 100 || !xpCD.every((u) => u.xp === 100)) {
  failed++; console.log(`    ✗ la solicitud mutua debería conectar con +100 XP a cada uno: ${JSON.stringify(xpCD)}`);
}
const again = await check("pedir a quien ya es conexión", "POST", "/api/me/connections", { peerUserId: caro }, [409]);
if (again?.error !== "already_connected") { failed++; console.log("    ✗ debería ser already_connected"); }
userId = caro;
const dirAfter = await check("directorio con la conexión", "GET", "/api/me/attendees?eventId=and&limit=100");
if (dirAfter?.attendees?.find((a) => a.userId === dani)?.connection?.status !== "accepted") { failed++; console.log("    ✗ el directorio debería mostrar la conexión con Dani"); }

// Ranking del evento (Misiones): XP global, mismas reglas de privacidad que el directorio
{
  const { tx } = await import("../src/db.js");
  const { awardXp } = await import("../src/lib/xp.js");
  await tx((c) => awardXp(c, dani, 50, "manual", "smoke:leaderboard")); // Dani 150, Ana/Beto/Caro 100
  const lb = await check("ranking de and (Caro)", "GET", "/api/me/leaderboard?eventId=and");
  const ids = (lb?.entries ?? []).map((e) => e.userId), at = (id) => lb?.entries?.find((e) => e.userId === id);
  const sorted = (lb?.entries ?? []).every((e, i, a) => i === 0 || a[i - 1].xp >= e.xp);
  if (lb?.eventId !== "and" || lb?.scope !== "event" || ![ana, beto, caro, dani].every((id) => ids.includes(id)) || !sorted
      || !at(caro)?.me || at(ana)?.me || at(dani)?.xp !== 150 || at(dani)?.level !== 1 || at(ana)?.pos !== at(caro)?.pos
      || at(dani)?.pos >= at(caro)?.pos || lb?.me?.pos !== at(caro)?.pos || lb?.me?.xp !== 100 || typeof lb?.total !== "number"
      || lb.entries.some((e) => "email" in e)) {
    failed++; console.log(`    ✗ el ranking debería listar a los inscritos por XP (empates en la misma posición), sin correos: ${JSON.stringify(lb?.entries)}`);
  }
  const lbTop = await check("ranking con limit=1", "GET", "/api/me/leaderboard?eventId=and&limit=1");
  if (!lbTop?.entries?.some((e) => e.me) || lbTop.total !== lb?.total) { failed++; console.log("    ✗ quien consulta debería aparecer aunque quede fuera del top"); }
  const lbConn = await check("ranking de mis conexiones (Caro)", "GET", "/api/me/leaderboard?eventId=and&scope=connections");
  if (lbConn?.scope !== "connections" || lbConn?.total !== 2 || JSON.stringify(lbConn?.entries?.map((e) => e.userId)) !== JSON.stringify([dani, caro])
      || lbConn?.me?.pos !== 2) {
    failed++; console.log(`    ✗ el ranking de conexiones debería ser Dani (#1) y Caro (#2): ${JSON.stringify(lbConn?.entries)}`);
  }
  await sql(`INSERT INTO user_scopes (user_id, scope, granted) VALUES ($1, 'network', false)
             ON CONFLICT (user_id, scope) DO UPDATE SET granted = false`, [dani]);
  const lbOff = await check("ranking sin quien oculta su red", "GET", "/api/me/leaderboard?eventId=and&scope=connections");
  if (lbOff?.entries?.some((e) => e.userId === dani) || lbOff?.total !== 1) { failed++; console.log("    ✗ Dani ocultó su red: no debería aparecer en el ranking"); }
  userId = dani;
  const lbMineOff = await check("ranking con la red oculta", "GET", "/api/me/leaderboard?eventId=and", undefined, [403]);
  if (lbMineOff?.error !== "network_off") { failed++; console.log("    ✗ debería ser network_off"); }
  await sql("UPDATE user_scopes SET granted = true WHERE user_id = $1 AND scope = 'network'", [dani]);
  userId = caro;
  const lbNotReg = await check("ranking de un evento sin inscripción", "GET", "/api/me/leaderboard?eventId=adc", undefined, [403]);
  const lbBad = await check("ranking con scope inválido", "GET", "/api/me/leaderboard?eventId=and&scope=amigos", undefined, [400]);
  if (lbNotReg?.error !== "not_registered" || !lbBad) { failed++; console.log("    ✗ errores esperados: not_registered y 400 por scope"); }
}

// Grafo de la red con 1.º y 2.º grado (GET /api/me/network, knet-backend#30). Usuarios propios del bloque:
// Nora–Bruno–Celia, Bruno–Dario y Celia–Dario (desde Nora, arista 2.º–2.º), Nora–Eva y Bruno–Eva (arista 1.º–1.º),
// Dario–Fede (3 saltos desde Nora: fuera) y un admin conectado con Bruno que nunca debe aparecer.
{
  const pair = (a, b) => sql(
    `INSERT INTO connections (user_id, peer_user_id, status, source, accepted_at, requested_by)
     VALUES ($1, $2, 'accepted', 'request', now(), $1), ($2, $1, 'accepted', 'request', now(), $1)`, [a, b]);
  const nora = await realUser("Nora"), bruno = await realUser("Bruno"), celia = await realUser("Celia");
  const dario = await realUser("Dario"), eva = await realUser("Eva"), fede = await realUser("Fede"), admX = await realUser("AdminX");
  await sql("UPDATE users SET account_role = 'admin' WHERE id = $1", [admX]);
  for (const [a, b] of [[nora, bruno], [bruno, celia], [bruno, dario], [celia, dario], [nora, eva], [bruno, eva], [dario, fede], [bruno, admX]]) await pair(a, b);

  userId = celia;
  const role = await check("Celia elige su rol «Soy» (graphRole)", "PATCH", "/api/me", { graphRole: "expert" });
  const roleMe = await check("perfil con graphRole", "GET", "/api/me");
  const badRole = await check("graphRole inválido → 400", "PATCH", "/api/me", { graphRole: "cliente" }, [400]);
  if (role?.user?.graphRole !== "expert" || roleMe?.user?.graphRole !== "expert" || !badRole) {
    failed++; console.log("    ✗ graphRole debería guardarse, devolverse en /api/me y rechazar valores fuera de client|expert|speaker|partner");
  }

  userId = nora;
  const net = await check("red de Nora (depth=2)", "GET", "/api/me/network?depth=2");
  const node = (id) => net?.nodes?.find((n) => n.id === id);
  const hasEdge = (a, b) => net?.edges?.some((e) => (e.a === a && e.b === b) || (e.a === b && e.b === a));
  const ids = (net?.nodes ?? []).map((n) => n.id);
  if (net?.me?.id !== nora || node(bruno)?.degree !== 1 || node(eva)?.degree !== 1 || node(bruno)?.kind !== "user"
      || node(celia)?.degree !== 2 || JSON.stringify(node(celia)?.via) !== JSON.stringify([bruno]) || node(celia)?.graphRole !== "expert"
      || node(celia)?.headline !== "CTO · Acme" || ids.includes(nora) || ids.includes(admX) || ids.includes(fede) || node(dario)?.degree !== 2
      || new Set(ids).size !== ids.length || net.nodes.some((n) => "email" in n)) {
    failed++; console.log(`    ✗ Nora–Bruno–Celia: Bruno y Eva en 1.er grado, Celia y Dario en 2.º con via [Bruno], sin admin, Fede ni correos: ${JSON.stringify(net)}`);
  }
  if (!hasEdge(nora, bruno) || !hasEdge(bruno, celia) || !hasEdge(bruno, eva) || !hasEdge(celia, dario) || hasEdge(bruno, admX)
      || (net?.edges ?? []).some((e) => !(e.a === nora || ids.includes(e.a)) || !(e.b === nora || ids.includes(e.b)))) {
    failed++; console.log(`    ✗ aristas esperadas Nora–Bruno, Bruno–Celia, Bruno–Eva (1.º–1.º) y Celia–Dario (2.º–2.º), solo entre nodos incluidos: ${JSON.stringify(net?.edges)}`);
  }
  const net1 = await check("red de Nora (depth=1)", "GET", "/api/me/network?depth=1");
  if (net1?.nodes?.some((n) => n.degree === 2) || !net1?.nodes?.some((n) => n.id === bruno)) { failed++; console.log("    ✗ depth=1 no debería traer 2.º grado"); }
  const netLim = await check("red de Nora con limit=1", "GET", "/api/me/network?limit=1");
  if (netLim?.nodes?.length !== 1 || netLim.nodes[0].degree !== 1) { failed++; console.log("    ✗ limit debería acotar el total, primero el 1.er grado"); }
  await check("limit > 150 → 400", "GET", "/api/me/network?limit=151", undefined, [400]);

  // Desde Fede: Dario en 1.er grado; Bruno y Celia vía [Dario] (Nora queda a 3 saltos)
  userId = fede;
  const netF = await check("red de Fede", "GET", "/api/me/network");
  const nf = (id) => netF?.nodes?.find((n) => n.id === id);
  if (nf(dario)?.degree !== 1 || nf(celia)?.degree !== 2 || JSON.stringify(nf(bruno)?.via) !== JSON.stringify([dario]) || nf(nora)) {
    failed++; console.log("    ✗ Fede debería ver a Dario en 1.er grado y a Bruno y Celia en 2.º vía Dario (Nora queda a 3 saltos)");
  }
  // Desde Celia: Bruno y Dario en 1.er grado; Nora y Eva vía Bruno y Fede vía Dario en 2.º
  userId = celia;
  const netC = await check("red de Celia", "GET", "/api/me/network");
  const eC = netC?.nodes?.find((n) => n.id === eva), nC = netC?.nodes?.find((n) => n.id === nora);
  if (JSON.stringify(eC?.via) !== JSON.stringify([bruno]) || nC?.degree !== 2 || netC?.nodes?.find((n) => n.id === fede)?.degree !== 2) {
    failed++; console.log("    ✗ Celia debería ver a Eva y Nora vía Bruno y a Fede vía Dario en 2.º grado");
  }

  // Privacidad: Celia revoca «network» → desaparece del grafo de los demás y el suyo responde 403 network_off
  userId = celia;
  await check("Celia revoca «network»", "PATCH", "/api/me", { scopes: { network: false } });
  const netOwnOff = await check("red con «network» revocado → 403", "GET", "/api/me/network", undefined, [403]);
  if (netOwnOff?.error !== "network_off") { failed++; console.log("    ✗ debería ser network_off"); }
  userId = nora;
  const netOff = await check("red de Nora sin Celia", "GET", "/api/me/network");
  if (netOff?.nodes?.some((n) => n.id === celia) || netOff?.edges?.some((e) => e.a === celia || e.b === celia)) {
    failed++; console.log("    ✗ Celia ocultó su red: no debería aparecer ni en nodos ni en aristas");
  }
  userId = admX;
  const netAdm = await check("red de una cuenta admin → 403", "GET", "/api/me/network", undefined, [403]);
  if (netAdm?.error !== "admin_account") { failed++; console.log("    ✗ debería ser admin_account"); }
  await sql("DELETE FROM users WHERE id = $1", [admX]);
  for (const id of [nora, bruno, celia, dario, eva, fede]) { userId = id; await check("limpiar usuario del grafo", "DELETE", "/api/me"); }
}
userId = ana;
const anaConn = (await check("conexiones de Ana", "GET", "/api/me/connections")).connections.find((c) => c.contact.userId === beto);
userId = beto;
const betoConn = (await check("conexiones de Beto", "GET", "/api/me/connections")).connections.find((c) => c.contact.userId === ana);
if (!anaConn || !betoConn || anaConn.contact.name !== "Smoke Beto" || anaConn.contact.headline !== "CTO · Acme") {
  failed++; console.log("    ✗ cada lado debería ver al otro como conexión");
}
userId = caro;
await check("Caro no lee el chat de Ana y Beto", "GET", `/api/me/messages/${anaConn.id}`, undefined, [404]);
await check("Caro no escribe en él", "POST", `/api/me/messages/${anaConn.id}`, { body: "intruso" }, [404]);
await check("Caro no ve cafés ajenos", "PATCH", "/api/me/coffees/999999", { status: "accepted" }, [404]);
userId = ana;
await check("mensaje vacío", "POST", `/api/me/messages/${anaConn.id}`, { body: "   " }, [400]);
await check("mensaje demasiado largo", "POST", `/api/me/messages/${anaConn.id}`, { body: "x".repeat(2001) }, [400]);
for (const body of ["Hola Beto", "¿Viste la charla de RAG?", "Te propongo un café"]) {
  await check("Ana escribe", "POST", `/api/me/messages/${anaConn.id}`, { body }, [201]);
}
userId = beto;
await check("Beto responde", "POST", `/api/me/messages/${betoConn.id}`, { body: "¡Claro, Ana!" }, [201]);
const p1 = await check("chat de Beto, página 1", "GET", `/api/me/messages/${betoConn.id}?limit=2`);
const p2 = await check("chat de Beto, página 2", "GET", `/api/me/messages/${betoConn.id}?limit=2&before=${p1?.nextCursor}`);
const thread = [...(p2?.messages ?? []), ...(p1?.messages ?? [])];
if (thread.map((m) => m.body).join("|") !== "Hola Beto|¿Viste la charla de RAG?|Te propongo un café|¡Claro, Ana!"
    || p2?.nextCursor !== null || !thread.at(-1)?.fromMe || thread[0]?.fromMe) {
  failed++; console.log("    ✗ el hilo paginado debería tener los 4 mensajes en orden");
}
userId = ana;
const c1 = await check("Ana propone café a Beto", "POST", "/api/me/coffees", { connectionId: anaConn.id, slot: soon, place: "Cafetería piso 2" }, [201]);
await check("Beto no puede proponer otro mientras tanto", "POST", "/api/me/coffees", { connectionId: anaConn.id, slot: soon }, [409]);
await check("Ana no acepta su propia invitación", "PATCH", `/api/me/coffees/${c1.coffee.id}`, { status: "accepted" }, [403]);
userId = beto;
const inv = (await check("cafés de Beto", "GET", "/api/me/coffees?status=proposed")).coffees.find((c) => c.id === c1.coffee.id);
if (inv?.role !== "invitee" || inv?.connectionId !== betoConn.id || inv?.with?.name !== "Smoke Ana") {
  failed++; console.log("    ✗ Beto debería ver el café como invitado, con su propia conexión");
}
const a1 = await check("Beto acepta el café", "PATCH", `/api/me/coffees/${c1.coffee.id}`, { status: "accepted" });
const a2 = await check("Beto acepta otra vez", "PATCH", `/api/me/coffees/${c1.coffee.id}`, { status: "accepted" });
const { rows: [{ xp: anaXp }] } = await sql("SELECT xp FROM users WHERE id = $1", [ana]);
if (a1?.xpAwarded !== 50 || a2?.xpAwarded !== 0 || anaXp !== 150) { failed++; console.log("    ✗ aceptar debería dar 50 XP a cada uno, una sola vez (Ana: 100 del QR + 50)"); }

// Check-in NFC desde un tótem (X-Totem-Key)
const TOTEM = process.env.TOTEM_SECRET || "knet-dev-totem";
async function totem(path, body, key = TOTEM) {
  const res = await fetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { "X-Totem-Key": key } : {}), "X-Totem-Id": "smoke-1" }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}
async function totemCheck(label, path, body, ok, key) {
  const r = await totem(path, body, key);
  const pass = ok.includes(r.status);
  if (!pass) { failed++; console.log("    ", JSON.stringify(r.json)); }
  console.log(`${pass ? "✓" : "✗"} ${String(r.status).padEnd(3)} POST   ${path}  ${label}`);
  return r.json;
}
userId = ana;
await check("Ana se inscribe en and", "POST", "/api/me/registrations/and", undefined, [200, 201]);
await totemCheck("NFC sin credencial de tótem", "/api/events/and/nfc-checkin", { sessionCode: "and:0:1", userId: ana }, [401], null);
await totemCheck("NFC con credencial inválida", "/api/events/and/nfc-checkin", { sessionCode: "and:0:1", userId: ana }, [401], "no-es-la-clave");
const nfc1 = await totemCheck("NFC con la credencial (UUID)", "/api/events/and/nfc-checkin", { sessionCode: "and:0:1", userId: ana }, [201]);
if (nfc1?.checkin?.method !== "nfc" || nfc1?.xpAwarded !== 40) { failed++; console.log("    ✗ el check-in NFC debería quedar con method nfc y +40 XP"); }
await totemCheck("NFC repetido", "/api/events/and/nfc-checkin", { sessionCode: "and:0:1", userId: ana }, [409]);
const qrA = await check("token QR de Ana", "GET", "/api/me/qr-token?eventId=and");
await totemCheck("NFC con el teléfono (token)", "/api/events/and/nfc-checkin", { sessionCode: "and:0:2", token: qrA.token }, [201]);
await totemCheck("NFC con token ya usado", "/api/events/and/nfc-checkin", { sessionCode: "and:0:3", token: qrA.token }, [409]);
await totemCheck("NFC con sesión de otro evento", "/api/events/and/nfc-checkin", { sessionCode: "edu:0:1", userId: ana }, [404]);
const nfcList = await check("check-ins de Ana", "GET", "/api/me/checkins?eventId=and");
if (nfcList?.checkins?.filter((k) => k.method === "nfc").length !== 2) { failed++; console.log("    ✗ deberían aparecer 2 check-ins NFC"); }
const delAna = await check("Ana borra su cuenta", "DELETE", "/api/me");
console.log(`    borrado: cafés ${delAna?.deleted?.coffees} · mensajes ${delAna?.deleted?.messages}`);
const { rows: [left] } = await sql(
  `SELECT (SELECT count(*) FROM coffees WHERE proposer_id = $1 OR invitee_id = $1)::int AS coffees,
          (SELECT count(*) FROM messages m JOIN connections cn ON cn.id = m.connection_id
            WHERE m.sender_id = $1 OR cn.user_id = $1 OR cn.peer_user_id = $1)::int AS messages,
          (SELECT count(*) FROM connections WHERE user_id = $1 OR peer_user_id = $1)::int AS connections`, [ana]);
if (delAna?.deleted?.coffees !== 1 || delAna?.deleted?.messages !== 4 || left.coffees + left.messages + left.connections !== 0) {
  failed++; console.log(`    ✗ borrar la cuenta debería eliminar sus cafés, mensajes y conexiones: ${JSON.stringify(left)}`);
}
const { rows: [photoLeft] } = await sql("SELECT count(*)::int AS n FROM user_photos WHERE user_id = $1", [ana]);
if (delAna?.deleted?.photos !== 1 || photoLeft.n !== 0) { failed++; console.log(`    ✗ borrar la cuenta debería eliminar su foto (deleted.photos = ${delAna?.deleted?.photos})`); }
const anaPhoto = await fetch(`${BASE}/api/users/${ana}/photo`);
if (anaPhoto.status !== 404) { failed++; console.log(`✗ ${anaPhoto.status} la foto de una cuenta borrada debería dar 404`); }
for (const id of [beto, caro, dani]) { userId = id; await check("limpiar usuario de prueba", "DELETE", "/api/me"); }
userId = energiaId;

await check("generar dossier", "POST", "/api/me/dossiers/and", { ideas: ["Los gemelos digitales rinden más en activos críticos."], plan: ["Priorizar 2 activos críticos"] }, [200, 201]);
const dos = await check("leer dossier", "GET", "/api/me/dossiers/and");
console.log(`    sesiones: ${dos.dossier.content.summary.sessionsAttended.length} · contactos: ${dos.dossier.content.summary.contacts.length} · XP: ${dos.dossier.content.summary.xp}`);
await check("cancelar inscripción previa en adc", "DELETE", "/api/me/registrations/adc", undefined, [204, 404]);
await check("dossier sin inscripción", "POST", "/api/me/dossiers/adc", {}, [403]); // adc: el smoke no inscribe al demo en este evento

// IA: sin AI_API_KEY los tres endpoints responden 503 ai_unavailable (con key: npm run test:ai)
if (!process.env.AI_API_KEY) {
  for (const [path, body] of [["/api/ai/chat", { message: "¿Qué sesión sigue?" }], ["/api/ai/simulate", { contactName: "Felipe L.", message: "Hola" }], ["/api/ai/dossier", { eventId: "and" }]]) {
    const r = await check("IA sin key → 503", "POST", path, body, [503]);
    if (r?.error !== "ai_unavailable") { failed++; console.log("    ✗ debería ser ai_unavailable"); }
  }
  let limited = false;
  for (let i = 0; i < 25 && !limited; i++) limited = (await call("POST", "/api/ai/chat", { message: "hola" })).status === 429;
  console.log(`${limited ? "✓" : "✗"} 429 POST   /api/ai/chat  rate limit por usuario`);
  if (!limited) failed++;
}

// Supresión (DELETE /api/me) con un usuario desechable: no hay endpoint para crear usuarios.
// Cada corrida deja sus consentimientos desvinculados (user_id NULL): son inmutables a propósito.
await check("borrar cuenta demo (prohibido)", "DELETE", "/api/me", undefined, [403]);
const demoId = userId;
userId = null;
await check("borrar sin X-User-Id", "DELETE", "/api/me", undefined, [400]);
const { rows: [tmp] } = await sql(
  `INSERT INTO users (email, name, industry) VALUES ($1, 'Smoke Borrado', 'energia') RETURNING id`,
  [`smoke.borrado.${Date.now()}@knet.local`]);
userId = tmp.id;
// Sin versión legal aceptada: /api/me/* responde 409 legal_outdated hasta registrar la aceptación
const out = await check("sin aceptación legal → 409", "GET", "/api/me", undefined, [409]);
if (out?.error !== "legal_outdated" || !out?.required) { failed++; console.log("    ✗ debería ser legal_outdated con required"); }
const acc = await check("consentimiento del usuario a borrar", "POST", "/api/me/consents",
  { type: "aceptacion", documents: [{ id: "terminos", version: LEGAL_V }, { id: "privacidad", version: LEGAL_V }] }, [201]);
if (acc?.legalVersion !== LEGAL_V) { failed++; console.log(`    ✗ la aceptación debería fijar legalVersion ${LEGAL_V}`); }
// Un usuario nuevo puede inscribirse en cualquiera de los 4 eventos reales
for (const id of REAL_IDS) await check(`inscripción del usuario a borrar en ${id}`, "POST", `/api/me/registrations/${id}`, undefined, [201]);
// Cambiar la industria del perfil cambia la agenda (con el usuario desechable, para no tocar los demo)
await check("cambiar industria a tech", "PATCH", "/api/me", { industry: "tech" });
const agAfter = await check("agenda edu día 0 tras el cambio", "GET", "/api/events/edu/sessions?day=0");
if (titles(agAfter) !== titles(agTech) || titles(agAfter) === titles(agMine)) {
  failed++; console.log("    ✗ tras cambiar a tech la agenda debería ser la de tecnología");
}
await check("cliente no puede registrar «supresion»", "POST", "/api/me/consents", { type: "supresion" }, [400]);
const del = await check("borrar mi cuenta", "DELETE", "/api/me");
console.log(`    borrado: ${JSON.stringify(del?.deleted)} · consentimientos conservados: ${del?.consentsRetained}`);
if (del?.deleted?.registrations !== REAL_IDS.length) { failed++; console.log(`    ✗ debería haber borrado ${REAL_IDS.length} inscripciones`); }
await check("perfil borrado", "GET", "/api/me", undefined, [404]);
const { rows: kept } = await sql("SELECT * FROM consents WHERE subject_id = $1 ORDER BY id", [tmp.id]);
const { verifyChain } = await import("../src/lib/consents.js");
const keptChain = verifyChain(kept);
console.log(`    ${kept.length} consentimientos conservados · user_id NULL: ${kept.every((r) => r.user_id === null)} · último: ${kept.at(-1)?.event_type} · cadena válida: ${keptChain.valid}`);
if (kept.length !== 2 || !kept.every((r) => r.user_id === null) || kept.at(-1)?.event_type !== "supresion" || !keptChain.valid) {
  failed++; console.log("    ✗ el registro de consentimientos debería conservarse desvinculado, con la cadena válida");
}
let blocked = false;
try { await sql("UPDATE consents SET payload = '{}'::jsonb WHERE id = $1", [kept[0].id]); } catch { blocked = true; }
console.log(`    modificar un consentimiento conservado: ${blocked ? "bloqueado" : "PERMITIDO"}`);
if (!blocked) failed++;
userId = demoId;

// ───── Panel de creador de eventos (/api/admin/*): roles, borrador → publicado, agenda y misiones ─────
{
  const legalUser = async (name, role) => (await sql(
    `INSERT INTO users (email, name, industry, role, company, legal_version, account_role) VALUES ($1, $2, 'tech', 'Producer', 'KNET Smoke', $3, $4) RETURNING id`,
    [`smoke.${name.toLowerCase()}.${Date.now()}@knet.local`, `Smoke ${name}`, LEGAL_V, role])).rows[0].id;
  // knet-frontend#65: solo la cuenta admin gestiona eventos. orgA = admin que crea; orgB = cuenta organizer (ya sin permisos)
  const orgA = await legalUser("AdmA", "admin"), orgB = await legalUser("OrgB", "organizer"), att = await legalUser("Asistente", "attendee");
  const adm = await legalUser("Admin", "admin");
  token = null;
  userId = att;
  const noRole = await check("asistente en /api/admin → 403", "GET", "/api/admin/events", undefined, [403]);
  if (noRole?.error !== "forbidden_role") { failed++; console.log("    ✗ debería ser forbidden_role"); }
  token = "no.es.un.jwt";
  await check("admin con token inválido → 401", "GET", "/api/admin/events", undefined, [401]);
  token = null;

  userId = orgA;
  const meOrg = await check("perfil de la cuenta admin", "GET", "/api/me");
  if (meOrg?.user?.accountRole !== "admin") { failed++; console.log("    ✗ /api/me debería traer accountRole admin"); }
  const badEv = await check("crear evento sin nombre válido", "POST", "/api/admin/events", { name: "x", city: "Cali" }, [400]);
  if (!badEv?.issues?.some((i) => i.path === "name" && /al menos 3/.test(i.message))) { failed++; console.log("    ✗ el error de validación debería estar en español"); }
  const created = await check("crear borrador", "POST", "/api/admin/events",
    { name: "Smoke Summit de Datos", city: "Cali", venueName: "Centro de eventos Valle", tags: ["Datos", "IA"], industries: ["tech"],
      description: "Encuentro de prueba del smoke para equipos de datos." }, [201]);
  const evId = created?.event?.id;
  if (!/^o[a-z0-9]{9}$/.test(evId ?? "") || created?.event?.status !== "draft" || !created?.event?.hosted) { failed++; console.log("    ✗ el evento debería nacer como borrador hosted con id o<9>"); }
  const mine = await check("mis eventos creados", "GET", "/api/admin/events");
  if (!mine?.events?.some((e) => e.id === evId)) { failed++; console.log("    ✗ el borrador debería aparecer en mis eventos"); }
  await check("publicar incompleto → 400", "POST", `/api/admin/events/${evId}/publish`, undefined, [400]);
  userId = att;
  const pubList = await check("catálogo sin el borrador", "GET", "/api/events");
  if (pubList?.events?.some((e) => e.id === evId)) { failed++; console.log("    ✗ el borrador no debería salir en /api/events"); }
  await check("detalle del borrador → 404", "GET", `/api/events/${evId}`, undefined, [404]);
  await check("inscribirse en un borrador → 404", "POST", `/api/me/registrations/${evId}`, undefined, [404]);

  userId = orgA;
  await check("días desordenados → 400", "PUT", `/api/admin/events/${evId}/days`, { days: ["2027-05-11", "2027-05-10"] }, [400]);
  await check("días", "PUT", `/api/admin/events/${evId}/days`, { days: ["2027-05-10", "2027-05-11"] });
  await check("ficha", "PUT", `/api/admin/events/${evId}/info`, { info: {
    tone: ["#1E1452", "#0E3A4A"], accent: "#BE82FF", lema: "Datos que se usan", para: "Equipos de datos", formato: ["Presencial", "2 días"],
    agenda: [["08:00", "Registro", "Entrega de credenciales"]], llevas: ["Casos aplicables"] } });
  await check("ficha con color inválido → 400", "PUT", `/api/admin/events/${evId}/info`, { info: { tone: ["rojo", "#000"], accent: "#fff", lema: "", para: "", formato: [], agenda: [], llevas: [] } }, [400]);
  const tpl = await check("plantilla de recinto (and)", "GET", "/api/events/and");
  await check("recinto 3D", "PUT", `/api/admin/events/${evId}/venue`, { venue: tpl.event.venue });
  await check("recinto inválido → 400", "PUT", `/api/admin/events/${evId}/venue`, { venue: { ...tpl.event.venue, ent: "NOPE" } }, [400]);
  const sp = await check("speaker", "POST", `/api/admin/events/${evId}/speakers`, { name: "Laura Gómez", role: "CDO", org: "Datalab", bio: "Lidera datos.", talk: "Gobierno de datos" }, [201]);
  await check("speaker repetido → 409", "POST", `/api/admin/events/${evId}/speakers`, { name: "Laura Gómez" }, [409]);
  await check("editar speaker", "PATCH", `/api/admin/events/${evId}/speakers/${sp.speaker.id}`, { org: "Datalab S.A.S." });
  await check("charla en un día inexistente → 400", "POST", `/api/admin/events/${evId}/sessions`, { day: 5, time: "09:00", kind: "Keynote", title: "Nunca" }, [400]);
  const s0 = await check("charla día 1", "POST", `/api/admin/events/${evId}/sessions`, { day: 0, time: "10:00", kind: "Keynote", title: "Gobierno de datos en la práctica", room: "Auditorio", speaker: "Laura Gómez", tag: "Datos" }, [201]);
  await check("otra charla día 1", "POST", `/api/admin/events/${evId}/sessions`, { day: 0, time: "08:30", kind: "Taller", title: "Taller de calidad de datos", room: "Sala 2" }, [201]);
  await check("charla día 2", "POST", `/api/admin/events/${evId}/sessions`, { day: 1, time: "09:00", kind: "Panel", title: "Panel de IA responsable" }, [201]);
  await check("charla con hora inválida → 400", "POST", `/api/admin/events/${evId}/sessions`, { day: 0, time: "25:00", kind: "Panel", title: "Hora mala" }, [400]);
  if (s0?.session?.code !== `${evId}:0:0`) { failed++; console.log("    ✗ la primera charla debería tener el código evento:0:0"); }
  const mi = await check("misión", "POST", `/api/admin/events/${evId}/missions`, { type: "presencial", title: "Visita la feria de datos", condition: "Escanea el tótem de la feria", xp: 120 }, [201]);
  await check("misión con XP fuera de rango → 400", "POST", `/api/admin/events/${evId}/missions`, { type: "quiz", title: "Demasiada XP", xp: 9999 }, [400]);

  userId = orgB;
  await check("una cuenta organizer no lo ve", "GET", `/api/admin/events/${evId}`, undefined, [403]);
  const notOwner = await check("una cuenta organizer no lo edita", "PATCH", `/api/admin/events/${evId}`, { name: "Robado" }, [403]);
  if (notOwner?.error !== "forbidden_role") { failed++; console.log("    ✗ debería ser forbidden_role"); }
  await check("una cuenta organizer no lo borra", "DELETE", `/api/admin/events/${evId}`, undefined, [403]);
  const orgNew = await check("una cuenta organizer no crea eventos", "POST", "/api/admin/events", { name: "Evento de organizer", city: "Cali" }, [403]);
  if (orgNew?.error !== "forbidden_role") { failed++; console.log("    ✗ crear como organizer debería ser forbidden_role"); }

  userId = orgA;
  const pub = await check("publicar", "POST", `/api/admin/events/${evId}/publish`);
  if (pub?.event?.status !== "published" || pub?.event?.counts?.sessions !== 3) { failed++; console.log("    ✗ debería quedar publicado con 3 charlas"); }

  userId = att;
  const list2 = await check("catálogo con el evento publicado", "GET", "/api/events");
  if (!list2?.events?.some((e) => e.id === evId && e.hosted && e.days.length === 2)) { failed++; console.log("    ✗ el evento publicado debería salir en /api/events con hosted y 2 días"); }
  const det = await check("detalle del evento publicado", "GET", `/api/events/${evId}`);
  if (det?.event?.sessions?.length !== 3 || det?.event?.missions?.length !== 1 || !det?.event?.venue || det?.event?.speakers?.[0]?.org !== "Datalab S.A.S.") {
    failed++; console.log("    ✗ el detalle debería traer 3 charlas, 1 misión, recinto y el speaker editado");
  }
  const day0 = await check("agenda del día 1", "GET", `/api/events/${evId}/sessions?day=0`);
  if (day0?.sessions?.length !== 2 || !day0.sessions.some((s) => s.speaker === "Laura Gómez")) { failed++; console.log("    ✗ la agenda del día 1 debería tener 2 charlas con su ponente"); }
  await check("misión del evento sin inscripción → 404", "POST", `/api/me/missions/${mi.mission.code}/complete`, undefined, [404]);
  await check("inscribirse en el evento creado", "POST", `/api/me/registrations/${evId}`, undefined, [201]);
  const myMs = await check("mis misiones incluyen la del evento", "GET", "/api/me/missions");
  if (!myMs?.missions?.some((m) => m.code === mi.mission.code && m.kind === "event" && m.eventId === evId)) { failed++; console.log("    ✗ la misión del evento debería salir para el inscrito"); }
  // Misión «presencial» del panel: exige un check-in en una charla del evento (knet-frontend#71)
  const evUnmet = await check("misión presencial sin check-in → 422", "POST", `/api/me/missions/${mi.mission.code}/complete`, undefined, [422]);
  if (evUnmet?.error !== "mission_unmet") { failed++; console.log("    ✗ debería ser mission_unmet"); }
  // Check-in con QR firmado (knet-backend#44): el código predecible ya no basta en una charla del panel
  const noTok = await check("check-in solo con el código de una charla creada → 400", "POST", "/api/me/checkins", { sessionCode: `${evId}:0:0` }, [400]);
  if (noTok?.error !== "checkin_token_required") { failed++; console.log("    ✗ debería ser checkin_token_required"); }
  await check("una cuenta asistente no ve los QR de check-in", "GET", `/api/admin/events/${evId}/checkin-codes`, undefined, [403]);
  userId = orgA;
  const codes = await check("QR de check-in de las charlas (admin)", "GET", `/api/admin/events/${evId}/checkin-codes`);
  const tok = (code) => codes?.sessions?.find((x) => x.sessionCode === code)?.token;
  if (codes?.sessions?.length !== 3 || !codes.sessions.every((x) => /^knetc1\.[a-z0-9]+:\d+:\d+\.[\w-]{43}$/.test(x.token)) || !codes.eventName) {
    failed++; console.log(`    ✗ debería traer las 3 charlas con su token firmado: ${JSON.stringify(codes?.sessions?.map((x) => x.token))}`);
  }
  const again = await check("los QR son estáticos (se pueden imprimir)", "GET", `/api/admin/events/${evId}/checkin-codes`);
  if (again?.sessions?.[0]?.token !== codes?.sessions?.[0]?.token) { failed++; console.log("    ✗ el token de una charla no debería cambiar"); }
  const catCodes = await check("evento del catálogo sin QR oficial → 409", "GET", "/api/admin/events/and/checkin-codes", undefined, [409]);
  if (catCodes?.error !== "catalog_event") { failed++; console.log("    ✗ debería ser catalog_event"); }
  userId = att;
  const t00 = tok(`${evId}:0:0`), t01 = tok(`${evId}:0:1`);
  const forged = t00 && t00.replace(`${evId}:0:0`, `${evId}:0:1`);
  const fk = await check("token con la firma de otra charla → 400", "POST", "/api/me/checkins", { token: forged }, [400]);
  if (fk?.error !== "invalid_checkin") { failed++; console.log("    ✗ un token alterado debería ser invalid_checkin"); }
  const ws = await check("QR de otra charla del evento → 400", "POST", "/api/me/checkins", { sessionCode: `${evId}:0:0`, token: t01 }, [400]);
  if (ws?.error !== "wrong_session") { failed++; console.log("    ✗ debería ser wrong_session"); }
  const we = await check("QR de otro evento → 400", "POST", "/api/me/checkins", { sessionCode: "and:0:1", token: t00 }, [400]);
  if (we?.error !== "wrong_event") { failed++; console.log("    ✗ debería ser wrong_event"); }
  const okCk = await check("check-in con el QR firmado de la charla", "POST", "/api/me/checkins", { sessionCode: `${evId}:0:0`, token: t00, method: "qr" }, [201]);
  if (okCk?.xpAwarded !== 40 || okCk?.checkin?.sessionCode !== `${evId}:0:0`) { failed++; console.log("    ✗ el check-in firmado debería sumar 40 XP"); }
  await check("mismo QR otra vez → 409 (XP una sola vez)", "POST", "/api/me/checkins", { token: t00 }, [409]);
  const done = await check("completar la misión presencial tras el check-in firmado", "POST", `/api/me/missions/${mi.mission.code}/complete`, undefined, [201]);
  if (done?.xpAwarded !== 120) { failed++; console.log("    ✗ la misión del evento debería sumar 120 XP"); }

  // Aforo, bloqueo al llenarse, inscritos, encuestas y varios temas por charla (knet-backend#27)
  const att2 = await legalUser("Asistente2", "attendee"), att3 = await legalUser("Asistente3", "attendee"), att4 = await legalUser("Asistente4", "attendee");
  userId = orgA;
  const cap1 = await check("aforo 1 (ya hay 1 inscrito)", "PATCH", `/api/admin/events/${evId}`, { capacity: 1 });
  if (cap1?.event?.capacity !== 1 || cap1?.event?.registrations !== 1 || cap1?.event?.full !== true) { failed++; console.log(`    ✗ el evento debería quedar lleno: ${JSON.stringify(cap1?.event && { c: cap1.event.capacity, r: cap1.event.registrations, f: cap1.event.full })}`); }
  await check("aforo 0 → 400", "PATCH", `/api/admin/events/${evId}`, { capacity: 0 }, [400]);
  userId = att2;
  const full = await check("inscribirse con el aforo completo → 409", "POST", `/api/me/registrations/${evId}`, undefined, [409]);
  if (full?.error !== "event_full" || full?.capacity !== 1) { failed++; console.log("    ✗ debería ser event_full con capacity"); }
  userId = att;
  await check("volver a inscribirse ya inscrito (lleno) → 200", "POST", `/api/me/registrations/${evId}`, undefined, [200]);
  const fullList = await check("el catálogo marca el evento lleno", "GET", "/api/events");
  const fe = fullList?.events?.find((e) => e.id === evId);
  if (fe?.full !== true || fe?.capacity !== 1 || fe?.registrations !== 1) { failed++; console.log("    ✗ /api/events debería traer capacity, registrations y full"); }
  userId = orgA;
  await check("sin límite de aforo", "PATCH", `/api/admin/events/${evId}`, { capacity: null });
  userId = att2;
  await check("inscribirse sin límite", "POST", `/api/me/registrations/${evId}`, undefined, [201]);
  userId = orgA;
  const below = await check("aforo menor que los inscritos → 409", "PATCH", `/api/admin/events/${evId}`, { capacity: 1 }, [409]);
  if (below?.error !== "capacity_below_registrations" || below?.registrations !== 2) { failed++; console.log("    ✗ debería ser capacity_below_registrations con registrations: 2"); }
  await check("aforo 3", "PATCH", `/api/admin/events/${evId}`, { capacity: 3 });
  // Dos inscripciones a la vez por la última plaza: solo una entra
  const regAs = (uid) => fetch(`${BASE}/api/me/registrations/${evId}`, { method: "POST", headers: { "X-User-Id": uid } }).then((r) => r.status);
  const race = (await Promise.all([regAs(att3), regAs(att4)])).sort();
  if (race.join() !== "201,409") { failed++; console.log(`✗ dos inscripciones por la última plaza deberían dar 201 y 409: ${race}`); }
  else console.log("✓ 201/409 POST   /api/me/registrations/:id  carrera por la última plaza");
  const regs = await check("inscritos del evento", "GET", `/api/admin/events/${evId}/registrations?limit=2`);
  if (regs?.total !== 3 || regs?.capacity !== 3 || regs?.full !== true || regs?.registrations?.length !== 2 || regs.registrations[0].name !== "Smoke Asistente" || !regs.registrations[0].email) {
    failed++; console.log(`    ✗ la lista de inscritos no es la esperada: ${JSON.stringify(regs && { t: regs.total, c: regs.capacity, n: regs.registrations?.length })}`);
  }
  const regs2 = await check("inscritos, página 2", "GET", `/api/admin/events/${evId}/registrations?limit=2&offset=2`);
  if (regs2?.registrations?.length !== 1) { failed++; console.log("    ✗ la segunda página debería tener 1 inscrito"); }
  // El correo lo ve el admin (responsable del tratamiento), también uno que no creó el evento
  userId = adm;
  const regsAdm = await check("el admin ve el correo de los inscritos", "GET", `/api/admin/events/${evId}/registrations`);
  if (!regsAdm?.registrations?.every((r) => /@knet\.local$/.test(r.email ?? ""))) { failed++; console.log("    ✗ el admin debería recibir el correo de cada inscrito"); }
  userId = orgB;
  const regsOther = await check("una cuenta organizer no ve los inscritos", "GET", `/api/admin/events/${evId}/registrations`, undefined, [403]);
  if (regsOther?.error !== "forbidden_role") { failed++; console.log("    ✗ debería ser forbidden_role"); }
  userId = att;
  await check("un asistente no ve los inscritos", "GET", `/api/admin/events/${evId}/registrations`, undefined, [403]);

  // Encuestas: una por persona y evento (o charla); repetirla la actualiza. Solo inscritos.
  const sv1 = await check("encuesta del evento", "POST", `/api/me/surveys/${evId}`, { rating: 5, aspects: { contenido: 5, ponentes: 4 }, nps: 9, best: ["Las charlas", "El networking"], comment: "Muy útil" }, [201]);
  if (sv1?.survey?.rating !== 5 || sv1?.survey?.answers?.nps !== 9) { failed++; console.log("    ✗ la encuesta debería guardarse con su NPS"); }
  const sv1b = await check("repetir la encuesta la actualiza", "POST", `/api/me/surveys/${evId}`, { rating: 4, comment: "Bien <b>" }, [200]);
  if (sv1b?.survey?.rating !== 4 || sv1b?.survey?.comment !== "Bien b") { failed++; console.log("    ✗ la segunda encuesta debería actualizar la primera (y limpiar < >)"); }
  await check("encuesta con calificación 6 → 400", "POST", `/api/me/surveys/${evId}`, { rating: 6 }, [400]);
  await check("encuesta de una charla de otro evento → 404", "POST", `/api/me/surveys/${evId}`, { rating: 3, sessionCode: "and:0:1" }, [404]);
  userId = att2;
  await check("encuesta de una charla", "POST", `/api/me/surveys/${evId}`, { rating: 2, sessionCode: `${evId}:0:0`, nps: 3 }, [201]);
  userId = orgB;
  const svNoReg = await check("encuesta sin inscripción → 403", "POST", `/api/me/surveys/${evId}`, { rating: 5 }, [403]);
  if (svNoReg?.error !== "not_registered") { failed++; console.log("    ✗ debería ser not_registered"); }
  userId = adm;
  const svs = await check("calificaciones del evento", "GET", `/api/admin/events/${evId}/surveys`);
  // (repetir la encuesta reemplaza todas sus respuestas: la del asistente ya no tiene NPS)
  if (svs?.count !== 2 || svs?.avgRating !== 3 || svs?.avgNps !== 3 || svs?.distribution?.[4] !== 1 || svs?.distribution?.[2] !== 1 || svs?.distribution?.[5] !== 0) {
    failed++; console.log(`    ✗ resumen de calificaciones inesperado: ${JSON.stringify(svs && { c: svs.count, a: svs.avgRating, n: svs.avgNps, d: svs.distribution })}`);
  }
  const ses0 = svs?.responses?.find((r) => r.sessionCode === `${evId}:0:0`);
  if (ses0?.sessionTitle !== "Gobierno de datos en la práctica" || svs?.responses?.some((r) => "userId" in r || "email" in r || "name" in r)) {
    failed++; console.log("    ✗ las respuestas deberían traer la charla y no los datos de quien respondió");
  }

  // Varios temas por charla, incluidos propios; `tag` sigue siendo el primero
  userId = orgA;
  const st = await check("charla con varios temas", "POST", `/api/admin/events/${evId}/sessions`,
    { day: 1, time: "15:00", kind: "Charla", title: "Temas cruzados", tags: ["Datos", "Mi tema <propio>", "datos", "  IA  "] }, [201]);
  if (st?.session?.tags?.join("|") !== "Datos|Mi tema propio|IA" || st?.session?.tag !== "Datos") { failed++; console.log(`    ✗ temas inesperados: ${JSON.stringify(st?.session && { tag: st.session.tag, tags: st.session.tags })}`); }
  await check("charla con 7 temas → 400", "POST", `/api/admin/events/${evId}/sessions`, { day: 1, time: "16:00", kind: "Charla", title: "Demasiados temas", tags: ["a", "b", "c", "d", "e", "f", "g"] }, [400]);
  const stOld = await check("editar con `tag` (cliente anterior)", "PATCH", `/api/admin/events/${evId}/sessions/${st.session.id}`, { tag: "Nube" });
  if (stOld?.session?.tags?.join("|") !== "Nube" || stOld?.session?.tag !== "Nube") { failed++; console.log("    ✗ `tag` solo debería dejar una lista de un tema"); }
  await check("editar los temas", "PATCH", `/api/admin/events/${evId}/sessions/${st.session.id}`, { tags: ["Gemelos digitales", "Mi tema propio"] });
  userId = att;
  const detT = await check("el detalle trae los temas de la charla", "GET", `/api/events/${evId}`);
  if (detT?.event?.sessions?.find((s) => s.title === "Temas cruzados")?.tags?.length !== 2) { failed++; console.log("    ✗ el detalle debería traer tags"); }
  const seeded = await check("charla sembrada con tags", "GET", "/api/events/and/sessions?day=0");
  if (!seeded?.sessions?.every((s) => Array.isArray(s.tags) && (!s.tag || s.tags[0] === s.tag))) { failed++; console.log("    ✗ las charlas sembradas deberían traer tags = [tag]"); }
  const tp = await check("temas sugeridos", "GET", "/api/topics?q=propio");
  if (!tp?.topics?.includes("Mi tema propio")) { failed++; console.log("    ✗ /api/topics debería incluir los temas de las charlas publicadas"); }
  const tpAll = await check("catálogo de temas", "GET", "/api/topics");
  if (!tpAll?.topics?.includes("Agentes de IA") || new Set(tpAll.topics.map((x) => x.toLowerCase())).size !== tpAll.topics.length) { failed++; console.log("    ✗ el catálogo debería traer la base sin repetidos"); }
  userId = att2;
  const delAtt2 = await check("borrar una cuenta borra sus encuestas", "DELETE", "/api/me");
  if (delAtt2?.deleted?.surveys !== 1) { failed++; console.log(`    ✗ deleted.surveys debería ser 1 (${delAtt2?.deleted?.surveys})`); }
  for (const id of [att3, att4]) { userId = id; await check("limpiar usuario de prueba", "DELETE", "/api/me"); }

  // Admin: ve los eventos de todos los organizadores (con su dueño) y los del catálogo (solo lectura)
  userId = orgB;
  const onlyMine = await check("una cuenta organizer no lista eventos ni con ?all=1", "GET", "/api/admin/events?all=1", undefined, [403]);
  if (onlyMine?.error !== "forbidden_role") { failed++; console.log("    ✗ debería ser forbidden_role"); }
  userId = adm;
  const all = await check("admin: todos los eventos", "GET", "/api/admin/events?all=1");
  const other = all?.events?.find((e) => e.id === evId), cat = all?.events?.find((e) => e.id === "and");
  if (other?.owner?.name !== "Smoke AdmA" || other?.catalog !== false || cat?.catalog !== true || cat?.owner !== null) {
    failed++; console.log("    ✗ el admin debería ver el evento de AdmA con su dueño y los del catálogo marcados");
  }
  const admMine = await check("admin sin ?all: solo los suyos", "GET", "/api/admin/events");
  if (admMine?.events?.length !== 0) { failed++; console.log("    ✗ sin ?all=1 el admin solo ve los que creó"); }
  const admEdit = await check("admin edita el evento de otro organizador", "PATCH", `/api/admin/events/${evId}`, { venueName: "Centro de eventos (editado por admin)" });
  if (admEdit?.event?.venueName !== "Centro de eventos (editado por admin)" || admEdit?.event?.owner?.name !== "Smoke AdmA") { failed++; console.log("    ✗ la edición del admin debería guardarse sin cambiar el dueño"); }
  await check("admin agrega una charla a ese evento", "POST", `/api/admin/events/${evId}/sessions`, { day: 1, time: "11:00", kind: "Charla", title: "Charla agregada por el admin" }, [201]);
  await check("admin lee un evento del catálogo", "GET", "/api/admin/events/and");
  const catEdit = await check("admin no edita el catálogo sembrado", "PATCH", "/api/admin/events/and", { name: "Cambiado" }, [409]);
  if (catEdit?.error !== "catalog_event") { failed++; console.log("    ✗ debería ser catalog_event"); }
  // La cuenta admin es de gestión: no se inscribe, no comparte QR ni escanea credenciales
  const admReg = await check("admin no se inscribe a eventos", "POST", "/api/me/registrations/and", undefined, [403]);
  const admQr = await check("admin no tiene QR de asistente", "GET", "/api/me/qr-token", undefined, [403]);
  const admScan = await check("admin no escanea credenciales", "POST", "/api/me/connections/scan", { token: "x" }, [403]);
  const admAsk = await check("admin no pregunta en sesiones", "POST", "/api/me/questions", { sessionCode: "and:0:0", text: "¿Pregunta de admin?" }, [403]);
  if ([admReg, admQr, admScan, admAsk].some((r) => r?.error !== "admin_account")) { failed++; console.log("    ✗ debería ser admin_account"); }

  userId = orgA;
  await check("despublicar", "POST", `/api/admin/events/${evId}/unpublish`);
  userId = att;
  await check("despublicado → 404 en el catálogo", "GET", `/api/events/${evId}`, undefined, [404]);
  userId = orgA;
  const catDel = await check("ni el admin borra el catálogo sembrado", "DELETE", "/api/admin/events/and", undefined, [409]);
  if (catDel?.error !== "catalog_event") { failed++; console.log("    ✗ debería ser catalog_event"); }
  await check("borrar el evento", "DELETE", `/api/admin/events/${evId}`, undefined, [204]);
  await check("evento borrado → 404", "GET", `/api/admin/events/${evId}`, undefined, [404]);
  for (const id of [att, orgA, orgB, adm]) { userId = id; await check("limpiar usuario de prueba", "DELETE", "/api/me"); }
  userId = null;
}

// ───── Autenticación: registro → login → /api/me con Bearer → refresh rotatorio → logout ─────
userId = null;
const mail = `smoke.auth.${Date.now()}@knet.local`;
const LEGAL = process.env.LEGAL_VERSION || "1.3";
await check("registro sin aceptar lo legal", "POST", "/api/auth/register", { email: mail, password: "clave-segura-1", name: "Smoke Auth", legalVersion: LEGAL }, [400]);
await check("registro con versión legal vieja", "POST", "/api/auth/register", { email: mail, password: "clave-segura-1", name: "Smoke Auth", acceptLegal: true, legalVersion: "0.1" }, [409]);
const reg = await check("registro", "POST", "/api/auth/register",
  { email: mail, password: "clave-segura-1", name: "Smoke Auth", industry: "banca", acceptLegal: true, legalVersion: LEGAL }, [201]);
if (!reg?.accessToken || !reg?.refreshToken || reg?.consent?.type !== "aceptacion") { failed++; console.log("    ✗ el registro debe devolver tokens y la aceptación"); }
await check("correo repetido", "POST", "/api/auth/register",
  { email: mail.toUpperCase(), password: "clave-segura-1", name: "Otro", acceptLegal: true, legalVersion: LEGAL }, [409]);
await check("contraseña incorrecta", "POST", "/api/auth/login", { email: mail, password: "no-es-esta" }, [401]);
await check("demo sin contraseña", "POST", "/api/auth/login", { email: "demo.tech@knet.local", password: "cualquiera" }, [401]);
const login = await check("login", "POST", "/api/auth/login", { email: mail, password: "clave-segura-1" });
token = login.accessToken;
const meAuth = await check("GET /api/me con Bearer", "GET", "/api/me");
if (meAuth?.user?.email !== mail || meAuth?.user?.industry !== "banca") { failed++; console.log("    ✗ /api/me debería ser la cuenta registrada"); }
token = "no.es.un.jwt";
await check("Bearer inválido", "GET", "/api/me", undefined, [401]);
token = null;
const ref1 = await check("refresh", "POST", "/api/auth/refresh", { refreshToken: login.refreshToken });
await check("refresh reutilizado → 401", "POST", "/api/auth/refresh", { refreshToken: login.refreshToken }, [401]);
await check("la familia queda revocada", "POST", "/api/auth/refresh", { refreshToken: ref1.refreshToken }, [401]);
await check("logout", "POST", "/api/auth/logout", { refreshToken: reg.refreshToken }, [204]);
await check("refresh tras logout → 401", "POST", "/api/auth/refresh", { refreshToken: reg.refreshToken }, [401]);
// Versión legal antigua: 409 hasta re-aceptar por POST /api/me/consents (que no se bloquea)
const login2 = await check("login otra vez", "POST", "/api/auth/login", { email: mail, password: "clave-segura-1" });
token = login2.accessToken;
await sql("UPDATE users SET legal_version = '0.9' WHERE lower(email) = $1", [mail]);
await check("versión legal antigua → 409", "GET", "/api/me/missions", undefined, [409]);
await check("re-aceptar", "POST", "/api/me/consents", { type: "aceptacion", documents: [{ id: "terminos", version: LEGAL }, { id: "privacidad", version: LEGAL }] }, [201]);
await check("acceso tras re-aceptar", "GET", "/api/me/missions");
const delAuth = await check("borrar cuenta con Bearer", "DELETE", "/api/me");
if (!(delAuth?.deleted?.refreshTokens >= 2)) { failed++; console.log("    ✗ el borrado debería incluir los refresh tokens"); }
const { rows: [{ n: leftTokens }] } = await sql(
  "SELECT count(*)::int AS n FROM refresh_tokens WHERE user_id NOT IN (SELECT id FROM users)");
if (leftTokens !== 0) { failed++; console.log("    ✗ quedaron refresh tokens huérfanos"); }
await check("token de cuenta borrada", "GET", "/api/me", undefined, [401]);
token = null;

// Notificaciones y recompensas guardadas en el servidor (knet-backend#19), con demo.energia
await sql("DELETE FROM notifications WHERE user_id = $1", [userId]);
await sql("DELETE FROM avatar_rewards WHERE user_id = $1", [userId]);
const nid = `smk${Date.now().toString(36)}`;
const items = [
  { id: nid, type: "xp", title: "+100 XP · Prueba", sub: "Puntos sumados", at: Date.now() - 60_000 },
  { id: `${nid}b`, type: "survey", title: "¿Qué tal estuvo?", data: { hid: "and@1" }, read: true },
];
const n1 = await check("guardar notificaciones", "POST", "/api/me/notifications", { items }, [201]);
if (n1?.created !== 2) { failed++; console.log("    ✗ debería crear 2 notificaciones"); }
const n2 = await check("reenviar la misma (cola) es idempotente", "POST", "/api/me/notifications", { items: [items[0]] }, [200]);
if (n2?.created !== 0) { failed++; console.log("    ✗ reenviarla no debería duplicarla"); }
await check("notificación con data > 1 KB → 400", "POST", "/api/me/notifications", { items: [{ id: "big", type: "xp", title: "x", data: { x: "y".repeat(1100) } }] }, [400]);
await check("notificación con tipo inválido → 400", "POST", "/api/me/notifications", { items: [{ id: "bad", type: "XP!", title: "x" }] }, [400]);
const nl = await check("listar notificaciones", "GET", "/api/me/notifications");
if (nl?.unread !== 1 || nl?.notifications?.[0]?.id !== `${nid}b` || nl.notifications[1]?.data === undefined || nl.notifications[0].data.hid !== "and@1") {
  failed++; console.log("    ✗ debería listar 2 (la más nueva primero, con su data) y 1 sin leer");
}
const nr = await check("marcar todas como leídas", "POST", "/api/me/notifications/read", {});
if (nr?.updated !== 1) { failed++; console.log("    ✗ debería marcar 1"); }
await check("borrar una", "DELETE", `/api/me/notifications/${nid}`);
await check("borrar una que no existe → 404", "DELETE", `/api/me/notifications/${nid}`, undefined, [404]);
const nd = await check("borrar todas", "DELETE", "/api/me/notifications");
if (nd?.deleted !== 1) { failed++; console.log("    ✗ debería quedar 1 por borrar"); }

const rw0 = await check("recompensas del avatar", "GET", "/api/me/rewards");
if (!rw0?.catalog?.frame?.neon || rw0.frames.length) { failed++; console.log("    ✗ debería traer el catálogo y ninguna reclamada"); }
const myXp = (await call("GET", "/api/me")).json.user.xp;
const all = Object.entries(rw0.catalog).flatMap(([kind, m]) => Object.entries(m).map(([id, xp]) => ({ kind, id, xp })));
const reach = all.filter((r) => r.xp <= myXp).sort((a, b) => b.xp - a.xp)[0];
const far = all.filter((r) => r.xp > myXp).sort((a, b) => a.xp - b.xp)[0];
await check("recompensa inexistente → 404", "POST", "/api/me/rewards", { kind: "frame", id: "nada" }, [404]);
if (far) {
  const r = await call("POST", "/api/me/rewards", { kind: far.kind, id: far.id });
  const pass = r.status === 409 && r.json?.error === "not_enough_xp" && r.json.required === far.xp;
  if (!pass) failed++;
  console.log(`${pass ? "✓" : "✗"} ${r.status} POST   /api/me/rewards  sin XP suficiente (${far.id}, ${far.xp} > ${myXp}) → 409`);
}
if (reach) {
  await check(`reclamar ${reach.id} (${reach.xp} XP)`, "POST", "/api/me/rewards", { kind: reach.kind, id: reach.id }, [201]);
  const again = await check("reclamarla otra vez es idempotente", "POST", "/api/me/rewards", { kind: reach.kind, id: reach.id }, [200]);
  if (!again?.[reach.kind === "frame" ? "frames" : "items"]?.includes(reach.id)) { failed++; console.log("    ✗ debería aparecer como reclamada"); }
}
await sql("DELETE FROM avatar_rewards WHERE user_id = $1", [userId]);

const prov = await check("proveedores de acceso", "GET", "/api/auth/providers");
console.log(`    LinkedIn configurado: ${prov?.linkedin} · versión legal: ${prov?.legalVersion}`);

console.log(failed ? `\n${failed} prueba(s) fallaron` : "\nTodas las pruebas pasaron");
process.exit(failed ? 1 : 0);
