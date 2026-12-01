/**
 * Prueba de /api/ai/* sin gastar tokens: el SDK oficial de Anthropic hace sus peticiones normales y
 * fetch las intercepta antes de salir (respuestas simuladas de /v1/messages). Verifica el prompt (RAG
 * con sesiones reales, sin correo), el fallback de servidor, el manejo de rechazos y errores, que la key
 * no aparezca en logs ni respuestas, y el rate limit por usuario.
 * Uso: npm run test:ai   (necesita la base de datos con el seed; no necesita la API en marcha)
 */
const KEY = "sk-ant-test-key-que-no-debe-filtrarse";
process.env.AI_API_KEY = KEY;
process.env.AI_RATE_LIMIT = "60";
process.env.AI_TIMEOUT_MS = "5000";

const { createApp } = await import("../src/app.js");
const { pool } = await import("../src/db.js");

const logs = [];
const origError = console.error;
console.error = (...a) => { logs.push(a.join(" ")); };

let mode = "ok";
let lastBody = null;
let lastHeaders = null;
let calls = 0;
const realFetch = globalThis.fetch;
const message = (content, stop = "end_turn") => new Response(JSON.stringify({
  id: "msg_mock", type: "message", role: "assistant", model: "claude-opus-5-5", content,
  stop_reason: stop, stop_sequence: null, stop_details: stop === "refusal" ? { type: "refusal", category: null, explanation: "" } : null,
  usage: { input_tokens: 10, output_tokens: 10 },
}), { status: 200, headers: { "content-type": "application/json", "request-id": "req_mock" } });

globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith("https://api.anthropic.com/")) return realFetch(url, init);
  calls++;
  lastBody = JSON.parse(init.body);
  lastHeaders = new Headers(init.headers);
  if (mode === "error") return new Response(JSON.stringify({ type: "error", error: { type: "api_error", message: "boom" } }), { status: 500, headers: { "content-type": "application/json", "x-should-retry": "false" } });
  if (mode === "refusal") return message([], "refusal");
  if (lastBody.output_config?.format) {
    return message([{ type: "text", text: JSON.stringify({
      resumen: "Cerraste el Summit con buena actividad.", ideas: ["Los datos guían la transición energética."],
      plan: ["Escribir a tus conexiones esta semana."], paraTi: "Prioriza los pilotos con métricas claras." }) }]);
  }
  const sys = lastBody.system || "";
  const ctx = JSON.parse(sys.match(/<contexto>\s*(\{[\s\S]*\})\s*<\/contexto>/)?.[1] ?? "{}");
  const q = String(lastBody.messages.at(-1)?.content ?? "");
  if (mode === "selfcorrect") return message([{ type: "text", text: `Te debo una corrección: en mis respuestas anteriores inventé datos, disculpa la confusión. ${grounded(ctx, q)}` }]);
  if (mode === "hallucinate" || (mode === "hallucinate-once" && !hallucinated++)) return message([{ type: "text", text: "Te recomiendo «Blockchain cuántico para todos» en Sala Orbit con Juan Inventado." }]);
  if (mode === "grounded") return message([{ type: "text", text: grounded(ctx, q) }]);
  const title = ctx.sesionesDelDia?.[0]?.titulo ?? "sin sesiones";
  return message([{ type: "text", text: `Te recomiendo «${title}».` }]);
};
let hallucinated = 0;

/* Lo que respondería un modelo que sigue las reglas: solo datos del <contexto> */
function grounded(ctx, q) {
  const t = q.toLowerCase();
  if (/misi/.test(t)) { const m = ctx.misiones?.pendientes?.[0]; return m ? `Te conviene «${m.titulo}» (+${m.xp} XP).` : "Ya completaste todas tus misiones."; }
  if (/sala de al lado|lado/.test(t)) {
    const r = ctx.enCursoOProxima; if (!r) return "Hoy no hay sesiones programadas en tu agenda.";
    const o = r.otrasSalas?.[0];
    return o ? `A las ${o.hora} en ${o.sala} está programada «${o.titulo}».` : `Solo hay sesiones en ${r.sala} ese día.`;
  }
  if (/match/.test(t)) { const a = Array.isArray(ctx.asistentesDelEvento) ? ctx.asistentesDelEvento[0] : null; return a ? `Te recomiendo a ${a.nombre}${a.cargo ? `, ${a.cargo}` : ""}.` : "Aún no hay otros asistentes inscritos que compartan su red; conecta escaneando la credencial QR en «Mi red»."; }
  if (/pr[oó]xima sesi/.test(t)) { const s = ctx.proximaSesion; return s ? `Tu próxima sesión es «${s.titulo}» a las ${s.hora} en ${s.sala}.` : "Ya hiciste check-in en todas tus sesiones del día."; }
  return "Puedo ayudarte con tu agenda, matches y misiones.";
}

const server = createApp().listen(0);
const BASE = `http://127.0.0.1:${server.address().port}`;
const { rows: [demo] } = await pool.query("SELECT id, email FROM users WHERE email = 'demo.energia@knet.local'");
let failed = 0;
const ok = (cond, label) => { console.log(`${cond ? "✓" : "✗"} ${label}`); if (!cond) failed++; };
const req = async (method, path, body) => {
  const r = await realFetch(BASE + path, { method, headers: { "Content-Type": "application/json", "X-User-Id": demo.id }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
const post = (path, body) => req("POST", path, body);
await req("DELETE", "/api/me/concierge"); // historial limpio para la prueba

try {
  const chat = await post("/api/ai/chat", { message: "¿Qué sesión sigue?", eventId: "and", day: 0, history: [{ role: "assistant", content: "Hola" }, { role: "user", content: "Hola" }, { role: "assistant", content: "¿En qué te ayudo?" }] });
  ok(chat.status === 200 && chat.json.reply.startsWith("Te recomiendo"), "chat responde con el texto del modelo");
  ok(lastBody.model === "claude-opus-5-5" && lastBody.fallbacks === "default" && (lastHeaders.get("anthropic-beta") || "").includes("server-side-fallback-2026-07-01"), "usa claude-opus-5-5 con server-side fallback");
  ok(/sesionesDelDia/.test(lastBody.system) && chat.json.sources.length === 1, "RAG: el prompt lleva las sesiones reales y la respuesta cita una (sources)");
  ok(!lastBody.system.includes(demo.email) && !lastBody.system.includes(demo.id), "no envía correo ni id del usuario al proveedor");
  ok(lastBody.messages[0].role === "user" && lastBody.messages.at(-1).content === "¿Qué sesión sigue?", "historial empieza por el usuario y termina con el mensaje nuevo");

  // Red y misiones en el contexto: asistentes reales del evento (sin correo) y misiones pendientes
  const peerEmail = `ai.peer.${Date.now()}@knet.local`;
  const { rows: [peer] } = await pool.query(
    "INSERT INTO users (email, name, role, industry, interests) VALUES ($1, 'Mariana Prueba Rojas', 'CTO', 'tech', $2) RETURNING id",
    [peerEmail, ["Energía", "Datos"]]);
  await pool.query("INSERT INTO registrations (user_id, event_id) VALUES ($1, 'and'), ($2, 'and') ON CONFLICT DO NOTHING", [peer.id, demo.id]);
  try {
    await post("/api/ai/chat", { message: "¿Qué match debería hacer?", eventId: "and", save: false });
    const ctx = JSON.parse(lastBody.system.match(/<contexto>\s*(\{[\s\S]*\})\s*<\/contexto>/)[1]);
    ok(Array.isArray(ctx.asistentesDelEvento) && ctx.asistentesDelEvento.some((a) => a.nombre === "Mariana Prueba" && a.cargo === "CTO"), "el contexto lleva a los asistentes reales del evento (nombre corto y cargo)");
    ok(!lastBody.system.includes(peerEmail) && !lastBody.system.includes(peer.id), "no envía correo ni id de los demás asistentes");
    ok(Array.isArray(ctx.misiones?.pendientes) && Array.isArray(ctx.misiones?.completadas) && typeof ctx.conexionesAceptadas === "number" && Array.isArray(ctx.conexiones), "el contexto lleva misiones (pendientes y completadas), conexiones y su número");
    ok(Array.isArray(ctx.sesionesDelDia) && ctx.sesionesDelDia.every((s) => s.hora && s.titulo && "checkIn" in s) && Array.isArray(ctx.checkInsDelDia) && "proximaSesion" in ctx && Array.isArray(ctx.salasDelDia), "el contexto lleva sesiones con hora y sala, check-ins del día, próxima sesión y salas");
    await pool.query("INSERT INTO user_scopes (user_id, scope, granted) VALUES ($1, 'network', false) ON CONFLICT (user_id, scope) DO UPDATE SET granted = false", [peer.id]);
    await post("/api/ai/chat", { message: "¿Y ahora?", eventId: "and", save: false });
    ok(!lastBody.system.includes("Mariana"), "quien no comparte su red no aparece");
  } finally {
    await pool.query("DELETE FROM users WHERE id = $1", [peer.id]);
  }

  // Historial del Concierge en la base (knet-backend#19)
  const h1 = await req("GET", "/api/me/concierge");
  ok(h1.status === 200 && h1.json.messages.length === 2 && h1.json.messages[0].role === "user" && h1.json.messages[0].content === "¿Qué sesión sigue?"
    && h1.json.messages[1].content === chat.json.reply && h1.json.messages[1].sources.length === 1 && h1.json.messages[1].eventId === "and", "la pregunta y la respuesta quedan guardadas (con sources y evento)");
  ok(chat.json.messageIds?.user && chat.json.messageIds?.assistant, "chat devuelve los ids guardados");
  const c2 = await post("/api/ai/chat", { message: "¿Y después?", eventId: "and" });
  ok(c2.status === 200 && lastBody.messages.length === 3 && lastBody.messages[0].content === "¿Qué sesión sigue?" && lastBody.messages[1].role === "assistant", "sin history, el contexto sale del historial guardado");
  await post("/api/ai/chat", { message: "No lo guardes", eventId: "and", save: false });
  ok((await req("GET", "/api/me/concierge")).json.messages.length === 4, "save: false no guarda");
  for (let i = 0; i < 8; i++) await pool.query("INSERT INTO concierge_messages (user_id, event_id, role, content) VALUES ($1, 'and', 'user', $2), ($1, 'and', 'assistant', $3)", [demo.id, `p${i}`, "r".repeat(2000)]);
  await post("/api/ai/chat", { message: "Resume", eventId: "and" });
  ok(lastBody.messages.length === 9 && lastBody.messages[0].role === "user" && lastBody.messages.every((m) => m.content.length <= 2000), "el historial guardado respeta los límites (4 turnos completos, 2000 caracteres)");
  await pool.query("DELETE FROM concierge_messages WHERE user_id = $1 AND content ~ '^(p[0-9]|r+)$'", [demo.id]);

  // Historial aislado por evento: una pregunta sobre otro evento no arrastra la conversación de «and»
  const { rows: [other] } = await pool.query("SELECT id FROM events WHERE id <> 'and' AND status = 'published' ORDER BY id LIMIT 1");
  await post("/api/ai/chat", { message: "¿Qué hay hoy?", eventId: other.id, save: false });
  ok(lastBody.messages.length === 1, "el historial de otro evento no se envía al modelo");
  const onlyAnd = await req("GET", "/api/me/concierge?eventId=and");
  ok(onlyAnd.status === 200 && onlyAnd.json.messages.length > 0 && onlyAnd.json.messages.every((m) => m.eventId === "and"), "GET ?eventId= devuelve solo la conversación de ese evento");

  // Historial contaminado: una respuesta vieja con auto-corrección (y su pregunta) nunca vuelve al modelo
  await pool.query("INSERT INTO concierge_messages (user_id, event_id, role, content) VALUES ($1, 'and', 'user', 'zz-pregunta'), ($1, 'and', 'assistant', 'Te debo una corrección: en mis respuestas anteriores inventé datos.')", [demo.id]);
  await post("/api/ai/chat", { message: "¿Algo más?", eventId: "and", save: false });
  ok(!JSON.stringify(lastBody.messages).includes("corrección") && !JSON.stringify(lastBody.messages).includes("zz-pregunta"), "los turnos con auto-corrección no se envían al modelo");
  const sysRules = lastBody.system;
  ok(/PROHIBIDO INVENTAR/.test(sysRules) && /PROHIBIDO auto-corregirte o disculparte/.test(sysRules) && sysRules.includes("te debo una corrección") && sysRules.includes("disculpa la confusión"),
    "el system prompt prohíbe inventar y las frases de auto-corrección");
  await pool.query("DELETE FROM concierge_messages WHERE user_id = $1 AND content IN ('zz-pregunta', 'Te debo una corrección: en mis respuestas anteriores inventé datos.')", [demo.id]);

  // Preguntas sugeridas: dos veces seguidas cada una (con historial guardado) → solo datos reales, sin contradecirse
  // ni auto-corregirse. Lo citado entre «» y los nombres deben existir en la base para ese usuario y evento.
  mode = "grounded";
  await req("DELETE", "/api/me/concierge?eventId=and");
  const { rows: realTitles } = await pool.query(
    "SELECT title FROM sessions WHERE event_id = 'and' UNION SELECT title FROM missions UNION SELECT name FROM users");
  const real = new Set(realTitles.map((r) => r.title));
  const SELF = /corrección|me equivoqué|anterior|inventé|disculpa|lo siento|sorry|apolog/i;
  for (const q of ["¿Qué misión me conviene?", "¿Quién está en la sala de al lado?", "Recomiéndame un match", "¿Cuándo es mi próxima sesión?"]) {
    const a = await post("/api/ai/chat", { message: q, eventId: "and", day: 0 });
    const b = await post("/api/ai/chat", { message: q, eventId: "and", day: 0 });
    const quoted = [a, b].flatMap((r) => [...String(r.json?.reply).matchAll(/«([^»]+)»/g)].map((m) => m[1])).filter((x) => x !== "Mi red");
    ok(a.status === 200 && b.status === 200 && a.json.reply === b.json.reply, `«${q}»: dos turnos seguidos dan la misma respuesta (no se contradice)`);
    ok(quoted.every((x) => real.has(x)) && ![a, b].some((r) => SELF.test(r.json.reply)), `«${q}»: solo cita sesiones/misiones reales y sin auto-correcciones`);
    ok(lastBody.messages.length >= 3, `«${q}»: el segundo turno llevó el historial del mismo evento`);
  }
  // Recomiéndame un match: la persona sugerida existe y está inscrita en el evento
  const { rows: regs } = await pool.query("SELECT split_part(u.name, ' ', 1) AS first FROM registrations r JOIN users u ON u.id = r.user_id WHERE r.event_id = 'and' AND u.id <> $1", [demo.id]);
  const matchReply = (await post("/api/ai/chat", { message: "Recomiéndame un match", eventId: "and", save: false })).json.reply;
  ok(/credencial QR/.test(matchReply) || regs.some((r) => matchReply.includes(r.first)), "el match sugerido es un asistente real del evento (o se dice que aún no hay)");

  // El modelo se auto-corrige → se quita esa frase; inventa → reintento sin historial y, si sigue, 503 sin guardar nada
  mode = "selfcorrect";
  const sc = await post("/api/ai/chat", { message: "¿Cuándo es mi próxima sesión?", eventId: "and", save: false });
  ok(sc.status === 200 && !SELF.test(sc.json.reply) && /próxima sesión|check-in/.test(sc.json.reply), "las frases de auto-corrección o disculpa se quitan de la respuesta");
  mode = "hallucinate-once"; hallucinated = 0;
  const h1b = await post("/api/ai/chat", { message: "¿Qué misión me conviene?", eventId: "and", save: false });
  ok(h1b.status === 200 && !h1b.json.reply.includes("Blockchain") && lastBody.messages.length === 1, "una sesión inventada se descarta y se reintenta sin historial");
  mode = "hallucinate";
  const before = (await req("GET", "/api/me/concierge?eventId=and")).json.messages.length;
  const hz = await post("/api/ai/chat", { message: "¿Qué hay en la sala de al lado?", eventId: "and" });
  ok(hz.status === 503 && hz.json.error === "ai_unavailable", "si insiste en inventar → 503 ai_unavailable (el frontend usa su respuesta real local)");
  ok((await req("GET", "/api/me/concierge?eventId=and")).json.messages.length === before, "una respuesta inventada nunca se guarda en el historial");
  mode = "ok";

  // «Nueva conversación»: DELETE ?eventId= borra solo la conversación de ese evento
  await pool.query("INSERT INTO concierge_messages (user_id, event_id, role, content) VALUES ($1, $2, 'user', 'zz-otro'), ($1, $2, 'assistant', 'zz-otro-r')", [demo.id, other.id]);
  const delAnd = await req("DELETE", "/api/me/concierge?eventId=and");
  ok(delAnd.status === 200 && delAnd.json.deleted > 0 && (await req("GET", "/api/me/concierge?eventId=and")).json.messages.length === 0, "DELETE ?eventId= borra la conversación del evento");
  ok((await req("GET", `/api/me/concierge?eventId=${other.id}`)).json.messages.length === 2, "… y conserva la de los demás eventos");
  await req("DELETE", `/api/me/concierge?eventId=${other.id}`);

  const sim = await post("/api/ai/simulate", { contactName: "Felipe L.", message: "¡Hola! ¿Qué te trae al Summit?" });
  ok(sim.status === 200 && !!sim.json.reply && /Felipe L\./.test(lastBody.system), "simulate interpreta al contacto");
  ok((await post("/api/ai/simulate", { contactName: "Nadie Existe", message: "hola" })).status === 404, "simulate con contacto inexistente → 404");

  const dos = await post("/api/ai/dossier", { eventId: "and" });
  ok([200, 201].includes(dos.status) && dos.json.dossier.content.generatedBy === "ai", "dossier generado por la IA y guardado");
  ok(Array.isArray(dos.json.dossier.content.summary.sessionsAttended) && typeof dos.json.dossier.content.summary.xp === "number", "el dossier guarda el resumen real (check-ins, conexiones, XP)");
  ok(/sesionesConCheckIn/.test(lastBody.messages[0].content) && /porMotivo/.test(lastBody.messages[0].content), "el prompt del dossier usa check-ins y xp_ledger");
  await pool.query("DELETE FROM registrations WHERE user_id = $1 AND event_id = 'adc'", [demo.id]); // adc: sin inscripción
  ok((await post("/api/ai/dossier", { eventId: "adc" })).status === 403, "dossier de un evento sin inscripción → 403");

  mode = "refusal";
  const ref = await post("/api/ai/chat", { message: "hola" });
  ok(ref.status === 503 && ref.json.error === "ai_unavailable", "rechazo del modelo → 503 ai_unavailable");

  mode = "error"; calls = 0;
  const err = await post("/api/ai/chat", { message: "hola" });
  ok(err.status === 503 && err.json.error === "ai_unavailable", "error del proveedor → 503 ai_unavailable");

  ok(!(await req("GET", "/api/me/concierge")).json.messages.some((m) => m.content === "hola"), "una pregunta sin respuesta (503) no queda en el historial");
  mode = "ok";
  await pool.query("INSERT INTO concierge_messages (user_id, event_id, role, content) VALUES ($1, NULL, 'user', 'zz-sin-evento'), ($1, 'and', 'user', 'zz-and')", [demo.id]);
  ok((await req("DELETE", "/api/me/concierge")).json.deleted >= 2 &&(await req("GET", "/api/me/concierge")).json.messages.length === 0, "DELETE /api/me/concierge borra el historial");
  const imp = await post("/api/me/concierge", { messages: [{ role: "user", content: "Hola" }, { role: "assistant", content: "¿En qué te ayudo?" }] });
  ok(imp.status === 201 && imp.json.saved === 2, "sube el chat local cuando el historial está vacío");
  ok((await post("/api/me/concierge", { messages: [{ role: "user", content: "otra vez" }] })).status === 409, "con historial ya guardado → 409 history_exists");
  await req("DELETE", "/api/me/concierge");
  const bad = await post("/api/ai/chat", { message: "x".repeat(1001) });
  ok(bad.status === 400, "mensaje demasiado largo → 400");

  let limited = null;
  for (let i = 0; i < 70 && !limited; i++) { const r = await post("/api/ai/chat", { message: "hola" }); if (r.status === 429) limited = r; }
  ok(limited?.json?.error === "rate_limited", "superar el rate limit por usuario → 429");

  const everything = JSON.stringify(logs);
  ok(!everything.includes(KEY), "la key no aparece en los logs");
} finally {
  console.error = origError;
  server.close();
  await pool.end();
}
console.log(failed ? `\n${failed} prueba(s) fallaron` : "\nIA OK");
process.exit(failed ? 1 : 0);
