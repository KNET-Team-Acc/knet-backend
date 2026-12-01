/**
 * Grounding del AI Concierge (Experiencia 05): reglas del prompt, limpieza del historial y control de la respuesta.
 * Lógica pura (sin base de datos ni red): la prueban `test/concierge-guard.test.js` y `scripts/ai-mock.js`.
 *
 * Problema que resuelve: el historial llevaba respuestas viejas (del Concierge local del navegador o de turnos con
 * otros datos) que no coincidían con el <contexto> actual, y el modelo abría el turno siguiente con «te debo una
 * corrección…», «inventé datos…». Ahora:
 *  1. El historial se filtra por evento (loadConciergeHistory) y aquí se quitan los turnos con auto-correcciones o
 *     disculpas, y se acorta: los datos solo salen del <contexto> de esta llamada.
 *  2. El prompt prohíbe inventar y prohíbe referirse a respuestas anteriores, disculparse o «corregirse».
 *  3. La respuesta pasa por `guardReply`: se quitan las frases de auto-corrección y, si cita entre «» algo que no
 *     está en el contexto (sesión, misión, persona inventada), se rechaza (503 → el frontend usa su respuesta local).
 */

/** Frases de auto-corrección o disculpa que el Concierge nunca debe decir (ES y EN) */
export const SELF_CORRECTION = [
  /te\s+debo\s+una\s+correcci[oó]n/i,
  /\b(me|nos)\s+equivoqu[eé]/i,
  /\bestaba\s+(equivocad[oa]|errad[oa])/i,
  /\b(mi|la)\s+respuesta\s+anterior\b/i,
  /\b(en\s+)?mis\s+respuestas\s+anteriores\b/i,
  /\b(antes|anteriormente)\s+(te\s+)?(dije|indiqu[eé]|mencion[eé]|respond[ií])/i,
  /\binvent[eé](?![a-záéíóúñ])/i,
  /\bcorrecci[oó]n:/i,
  /\bdatos\s+inventados\b/i,
  /\bdisculp(a|e|en|as)\b(\s+(la|por|el|mi))?/i,
  /\b(pido|ofrezco)\s+(perd[oó]n|disculpas)/i,
  /\blo\s+siento\b/i,
  /\bperd[oó]n\s+por\b/i,
  /\bcorrijo\b/i,
  /\bpara\s+corregir\b/i,
  /\bfe\s+de\s+erratas\b/i,
  /\bconfusi[oó]n\s+(anterior|previa)\b/i,
  /\bsorry\b/i,
  /\b(my\s+)?apolog(y|ies|ize|ise)\b/i,
  /\bi\s+owe\s+you\s+a\s+correction\b/i,
  /\bi\s+(was\s+)?(made\s+a\s+mistake|was\s+wrong|got\s+(that|it)\s+wrong)\b/i,
  /\b(my|the)\s+(previous|earlier|last)\s+(answer|response|reply|message)\b/i,
  /\bi\s+(made\s+up|invented|fabricated)\b/i,
  /\bto\s+correct\s+(myself|my)\b/i,
  /\bcorrection:/i,
];

export const hasSelfCorrection = (text) => SELF_CORRECTION.some((re) => re.test(String(text ?? "")));

/** Quita las frases con auto-corrección o disculpa; el resto de la respuesta se conserva tal cual */
export function stripSelfCorrection(text) {
  const src = String(text ?? "").trim();
  if (!hasSelfCorrection(src)) return src;
  // Frases: hasta . ! ? … o salto de línea (se conservan los separadores)
  const parts = src.match(/[^.!?…\n]+(?:[.!?…]+|\n+|$)/g) || [src];
  return parts.filter((p) => !hasSelfCorrection(p)).join("").replace(/^[\s,;:—-]+/, "").replace(/[ \t]{2,}/g, " ").trim();
}

/**
 * Historial que se envía al modelo: solo pares pregunta → respuesta completos, sin turnos con auto-correcciones
 * (ni su pregunta), empezando por el usuario y con los últimos `maxTurns` mensajes. No mezcla eventos: eso lo
 * hace el llamador (loadConciergeHistory por evento; el frontend envía solo los del evento activo).
 */
export function cleanHistory(hist, maxTurns = 8) {
  const list = (Array.isArray(hist) ? hist : []).filter((m) => m && (m.role === "user" || m.role === "assistant") && String(m.content ?? "").trim());
  const out = [];
  for (let i = 0; i < list.length; i++) {
    const m = list[i];
    if (m.role !== "user") continue;
    const next = list[i + 1];
    if (!next || next.role !== "assistant") continue; // pregunta sin respuesta: fuera (no se alternarían los roles)
    i++;
    if (hasSelfCorrection(next.content)) continue;
    out.push({ role: "user", content: String(m.content) }, { role: "assistant", content: String(next.content) });
  }
  const max = Math.max(0, maxTurns - (maxTurns % 2));
  return max ? out.slice(-max) : [];
}

/** Hora actual en Colombia (los eventos del catálogo son en Colombia): «HH:MM» y fecha ISO */
export function nowInColombia(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { fecha: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour === "24" ? "00" : p.hour}:${p.minute}` };
}

const foldText = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
const toMin = (h) => { const [a, b] = String(h || "").split(":").map(Number); return (a || 0) * 60 + (b || 0); };

/**
 * <contexto> del Concierge: la única fuente de verdad de cada llamada (evento activo, sesiones reales del día con
 * sala y speakers, check-ins del usuario, próxima sesión, misiones con su progreso, matches y conexiones reales).
 * ctx = eventContext() (o null), extras = conciergeExtras().
 */
export function buildConciergeContext({ profile, scopes = {}, ctx, extras = {}, now = nowInColombia() }) {
  const speakers = ctx?.speakers ?? [];
  const sessions = (ctx?.sessions ?? []).map((s) => {
    const sp = speakers.filter((x) => [x.talk, x.session_label].some((v) => v && foldText(v) === foldText(s.title))).map((x) => x.name);
    return { code: s.code, hora: s.time, tipo: s.kind, titulo: s.title, sala: s.room || undefined, porQue: s.why || undefined, checkIn: !!s.checkedIn, ...(sp.length ? { speakers: sp } : {}) };
  });
  // Misma regla que el Concierge local del frontend (reply(), conciergePills): la primera sesión del día sin check-in
  const next = sessions.find((s) => !s.checkIn) ?? null;
  const ref = next ?? sessions.at(-1) ?? null;
  const otherRooms = ref ? sessions.filter((s) => s.sala && s.sala !== ref.sala && s.code !== ref.code)
    .sort((a, b) => Math.abs(toMin(a.hora) - toMin(ref.hora)) - Math.abs(toMin(b.hora) - toMin(ref.hora))).slice(0, 3)
    .map((s) => ({ titulo: s.titulo, hora: s.hora, sala: s.sala })) : [];
  return {
    horaActual: now.hora,
    fechaActual: now.fecha,
    asistente: profile,
    evento: ctx ? { nombre: ctx.event.name, ciudad: ctx.event.city, recinto: ctx.event.venue_name, fechas: ctx.event.date_label, dia: ctx.day + 1, diasTotales: ctx.event.days } : null,
    sesionesDelDia: sessions,
    salasDelDia: [...new Set(sessions.map((s) => s.sala).filter(Boolean))],
    checkInsDelDia: sessions.filter((s) => s.checkIn).map((s) => ({ titulo: s.titulo, hora: s.hora, sala: s.sala })),
    proximaSesion: next ? { titulo: next.titulo, hora: next.hora, sala: next.sala, porQue: next.porQue } : null,
    enCursoOProxima: ref ? { titulo: ref.titulo, hora: ref.hora, sala: ref.sala, otrasSalas: otherRooms } : null,
    speakers: speakers.map((s) => ({ nombre: s.name, cargo: s.role || undefined, org: s.org || undefined, sesion: s.session_label || undefined, charla: s.talk || undefined })),
    asistentesDelEvento: scopes.network ? extras.attendees ?? [] : "sin permiso «network»: no se pueden sugerir personas",
    conexiones: scopes.network ? extras.connectionList ?? [] : "sin permiso «network»",
    conexionesAceptadas: extras.connections,
    misiones: { pendientes: extras.missions ?? [], completadas: extras.missionsDone ?? [] },
  };
}

const LANG_RULE = { es: "Responde en español de Colombia.", en: "Respond in English." };

/** Reglas del Concierge (sin el <contexto>). Exportadas para que las pruebas verifiquen que siguen ahí. */
export const CONCIERGE_RULES = [
  "Eres el AI Concierge de KNET, el asistente de un asistente a un Summit de tecnología y negocios en Colombia.",
  "Ayudas con su agenda, qué sesión sigue, speakers, networking, misiones y logística del evento.",
  "FUENTE ÚNICA DE VERDAD: el bloque <contexto> de este mensaje. Es el estado real y actual del evento activo y del usuario. Para sesiones, horas, salas, speakers, check-ins, misiones, personas y conexiones usa SOLO lo que aparece ahí.",
  "PROHIBIDO INVENTAR: nunca menciones una sesión, sala, hora, speaker, check-in, misión, persona, ocupación ni cifra que no esté literalmente en <contexto>. No supongas ni completes datos que falten.",
  "Los mensajes anteriores de la conversación son solo para entender a qué se refiere la pregunta; no son una fuente de datos. Si algo de un turno anterior no coincide con <contexto>, ignóralo en silencio y responde con los datos actuales.",
  "PROHIBIDO auto-corregirte o disculparte: nunca digas «te debo una corrección», «me equivoqué», «mi respuesta anterior estaba equivocada», «inventé datos», «disculpa la confusión», «lo siento» ni nada parecido, y nunca hables de tus respuestas anteriores. Responde siempre de forma directa, segura y profesional, como si fuera la primera respuesta, usando solo el contexto actual.",
  "Si un dato puntual no existe en <contexto> (por ejemplo, la ocupación en tiempo real de una sala o quién está físicamente en ella), no lo inventes ni te disculpes: responde de forma ejecutiva con la información real más útil que sí tienes (por ejemplo, qué sesión real está programada en las otras salas a esa hora según `sesionesDelDia`, o tus matches reales de `asistentesDelEvento`).",
  "Para «¿cuándo es mi próxima sesión?» usa `proximaSesion` (calculada con `horaActual` y tus check-ins): da su título exacto, hora y sala. Si es null, dilo y menciona lo que sí hay en `sesionesDelDia`.",
  "Para «¿quién está en la sala de al lado?» usa `enCursoOProxima` y `salasDelDia`: di qué sesiones reales hay en las otras salas a esa hora; si hay personas en `asistentesDelEvento`, puedes sugerir una con sus intereses en común.",
  "Para networking o matches, recomienda solo personas de `asistentesDelEvento` (prioriza intereses en común y a quien aún no es su conexión) y explica en una frase por qué. Si la lista está vacía, dile que aún no hay otros asistentes inscritos que compartan su red y que puede conectar escaneando la credencial QR en «Mi red».",
  "Para misiones, recomienda de `misiones.pendientes` la que mejor encaje con su agenda o sus intereses, con su XP; si no hay pendientes, dilo con `misiones.completadas`.",
  "Si no hay evento activo (`evento` null) o no hay sesiones ese día, dilo en una frase y sugiere inscribirse o revisar la agenda en el panel.",
  "Usa comillas «» solo para citar títulos exactos de sesiones o misiones del contexto. Cuando recomiendes una sesión, cita su título exacto, la hora y la sala.",
  "Sé breve: 1 a 4 frases, sin Markdown ni listas largas. No pidas ni repitas datos sensibles (salud, creencias, finanzas).",
];

export const conciergeSystem = (context, lang = "es") =>
  [...CONCIERGE_RULES, LANG_RULE[lang] ?? LANG_RULE.es, `<contexto>\n${JSON.stringify(context)}\n</contexto>`].join("\n");

/** Términos de la interfaz que el Concierge puede citar entre «» aunque no sean datos del evento */
const UI_TERMS = ["mi red", "mis eventos", "agenda", "misiones", "dossier", "ai concierge", "concierge", "check-in qr", "check-in", "escanear credencial", "conectar", "my network", "my events", "missions"];

const fold = foldText;

/** Textos citables del contexto: títulos de sesiones y misiones, salas, nombres de speakers y de personas */
export function knownNames(context) {
  const c = context || {};
  const out = [];
  const push = (v) => { if (v) out.push(String(v)); };
  (c.sesionesDelDia || []).forEach((s) => { push(s.titulo); push(s.sala); (s.speakers || []).forEach(push); });
  (c.speakers || []).forEach((s) => { push(s.nombre); push(s.charla); push(s.sesion); });
  const ms = c.misiones || {};
  (ms.pendientes || []).forEach((m) => push(m.titulo));
  (ms.completadas || []).forEach((m) => push(typeof m === "string" ? m : m.titulo));
  (Array.isArray(c.asistentesDelEvento) ? c.asistentesDelEvento : []).forEach((a) => push(a.nombre));
  (c.checkInsDelDia || []).forEach((s) => push(s.titulo));
  if (c.proximaSesion) push(c.proximaSesion.titulo);
  if (c.evento) { push(c.evento.nombre); push(c.evento.recinto); push(c.evento.ciudad); }
  (c.salasDelDia || []).forEach(push);
  (Array.isArray(c.conexiones) ? c.conexiones : []).forEach((x) => push(x.nombre));
  return out;
}

/** Citas entre «» o “” de la respuesta que no corresponden a nada del contexto (posible alucinación) */
export function ungroundedQuotes(text, context) {
  const known = knownNames(context).map(fold).filter(Boolean);
  const quotes = [...String(text ?? "").matchAll(/[«“"]([^»”"\n]{3,160})[»”"]/g)].map((m) => m[1].trim()).filter(Boolean);
  return quotes.filter((q) => {
    const f = fold(q).replace(/[.,;:!?]+$/, "");
    if (UI_TERMS.includes(f)) return false;
    return !known.some((k) => k === f || (f.length >= 6 && k.includes(f)) || (k.length >= 6 && f.includes(k)));
  });
}

/**
 * Control final de la respuesta del modelo: { ok: true, text } o { ok: false, reason }.
 * - quita las frases de auto-corrección / disculpa (si no queda nada útil → no ok)
 * - rechaza si cita entre comillas algo que no está en el contexto
 */
export function guardReply(text, context) {
  const clean = stripSelfCorrection(text);
  if (clean.length < 2) return { ok: false, reason: "self_correction" };
  const bad = ungroundedQuotes(clean, context);
  if (bad.length) return { ok: false, reason: "ungrounded", quotes: bad };
  return { ok: true, text: clean, stripped: clean !== String(text ?? "").trim() };
}
