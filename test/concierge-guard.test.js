/**
 * Pruebas unitarias del grounding del AI Concierge (src/lib/concierge-guard.js). Sin base de datos ni red.
 * Uso: npm test
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  CONCIERGE_RULES, buildConciergeContext, cleanHistory, conciergeSystem, guardReply, hasSelfCorrection,
  nowInColombia, stripSelfCorrection, ungroundedQuotes,
} from "../src/lib/concierge-guard.js";

const ctx = {
  event: { id: "and", name: "Andicom 2026", city: "Cartagena", venue_name: "Centro de Convenciones", date_label: "Sep 2026", days: 3 },
  day: 0,
  sessions: [
    { code: "and:0:0", time: "08:30", kind: "Keynote", title: "Datos: del piloto a producción", room: "Auditorio principal", why: "Tu industria", checkedIn: true },
    { code: "and:0:1", time: "10:15", kind: "Charla", title: "Casos reales de Cloud en Latinoamérica", room: "Lab 3 · Zona de talleres", checkedIn: false },
    { code: "and:0:2", time: "14:00", kind: "Taller", title: "Taller práctico: Transición energética en 90 minutos", room: "Sala Nova", checkedIn: false },
  ],
  speakers: [{ name: "Laura Gómez", role: "CTO", org: "Acme", session_label: "", talk: "Casos reales de Cloud en Latinoamérica" }],
};
const extras = {
  attendees: [{ nombre: "Mariana Rojas", cargo: "CTO", interesesEnComun: ["Datos"] }],
  connections: 1,
  connectionList: [{ nombre: "Pedro Díaz", cargo: "CFO" }],
  missions: [{ titulo: "Conecta con 3 personas", xp: 150 }],
  missionsDone: [{ titulo: "Primer check-in", xp: 40 }],
};
const context = buildConciergeContext({ profile: { nombre: "Ana" }, scopes: { network: true }, ctx, extras, now: { hora: "09:00", fecha: "2026-09-10" } });

describe("buildConciergeContext", () => {
  it("lleva solo datos reales: sesiones con hora, sala y speakers, check-ins, misiones y red", () => {
    assert.equal(context.sesionesDelDia.length, 3);
    assert.deepEqual(context.sesionesDelDia[1].speakers, ["Laura Gómez"]);
    assert.deepEqual(context.checkInsDelDia.map((s) => s.titulo), ["Datos: del piloto a producción"]);
    assert.equal(context.proximaSesion.titulo, "Casos reales de Cloud en Latinoamérica");
    assert.equal(context.proximaSesion.sala, "Lab 3 · Zona de talleres");
    assert.deepEqual(context.salasDelDia, ["Auditorio principal", "Lab 3 · Zona de talleres", "Sala Nova"]);
    assert.ok(context.enCursoOProxima.otrasSalas.every((s) => s.sala !== "Lab 3 · Zona de talleres"));
    assert.equal(context.misiones.pendientes[0].titulo, "Conecta con 3 personas");
    assert.equal(context.misiones.completadas[0].titulo, "Primer check-in");
    assert.equal(context.asistentesDelEvento[0].nombre, "Mariana Rojas");
    assert.equal(context.conexiones[0].nombre, "Pedro Díaz");
    assert.equal(context.horaActual, "09:00");
  });

  it("sin evento: evento null, sin sesiones ni próxima sesión", () => {
    const c = buildConciergeContext({ profile: {}, scopes: { network: true }, ctx: null, extras: {} });
    assert.equal(c.evento, null);
    assert.deepEqual(c.sesionesDelDia, []);
    assert.equal(c.proximaSesion, null);
    assert.deepEqual(c.misiones, { pendientes: [], completadas: [] });
  });

  it("sin permiso «network» no lleva personas", () => {
    const c = buildConciergeContext({ profile: {}, scopes: { network: false }, ctx, extras });
    assert.equal(typeof c.asistentesDelEvento, "string");
    assert.equal(typeof c.conexiones, "string");
    assert.ok(!JSON.stringify(c).includes("Mariana"));
  });

  it("con todo hecho, la próxima sesión es null", () => {
    const done = { ...ctx, sessions: ctx.sessions.map((s) => ({ ...s, checkedIn: true })) };
    assert.equal(buildConciergeContext({ profile: {}, scopes: {}, ctx: done, extras }).proximaSesion, null);
  });
});

describe("prompt del Concierge", () => {
  const system = conciergeSystem(context, "es");
  it("prohíbe inventar y auto-corregirse, y usa el contexto como única fuente", () => {
    assert.match(system, /FUENTE ÚNICA DE VERDAD/);
    assert.match(system, /PROHIBIDO INVENTAR/);
    assert.match(system, /PROHIBIDO auto-corregirte o disculparte/);
    for (const phrase of ["te debo una corrección", "me equivoqué", "mi respuesta anterior estaba equivocada", "inventé datos", "disculpa la confusión"]) {
      assert.ok(system.includes(phrase), `el prompt nombra «${phrase}» como prohibida`);
    }
    assert.match(system, /ocupación en tiempo real/);
    assert.ok(CONCIERGE_RULES.length >= 10);
  });
  it("incluye el <contexto> real y el idioma", () => {
    const ctxJson = JSON.parse(system.match(/<contexto>\n([\s\S]*)\n<\/contexto>/)[1]);
    assert.equal(ctxJson.proximaSesion.titulo, "Casos reales de Cloud en Latinoamérica");
    assert.match(conciergeSystem(context, "en"), /Respond in English\./);
  });
});

describe("auto-correcciones y disculpas", () => {
  const bad = [
    "Te debo una corrección: en mis respuestas anteriores inventé datos.",
    "Mi respuesta anterior estaba equivocada.",
    "Disculpa la confusión, la sesión es otra.",
    "Me equivoqué con la sala.",
    "Inventé esa sesión, lo siento.",
    "Sorry, my previous answer was wrong.",
    "I owe you a correction: the room is different.",
    "Corrección: la charla es a las 10:15.",
  ];
  it("las detecta (ES y EN)", () => { for (const t of bad) assert.ok(hasSelfCorrection(t), t); });
  it("no marca respuestas normales", () => {
    for (const t of ["Tu próxima sesión es «Casos reales de Cloud en Latinoamérica» a las 10:15 en Lab 3 · Zona de talleres.",
      "Te recomiendo conectar con Mariana Rojas: comparten interés en Datos.", "Your next session is at 10:15."]) assert.ok(!hasSelfCorrection(t), t);
  });
  it("quita solo las frases con auto-corrección", () => {
    const out = stripSelfCorrection("Te debo una corrección: en mis respuestas anteriores inventé datos. Tu próxima sesión es a las 10:15 en Sala Nova.");
    assert.equal(out, "Tu próxima sesión es a las 10:15 en Sala Nova.");
    assert.equal(stripSelfCorrection("Disculpa la confusión."), "");
  });
});

describe("historial", () => {
  it("quita los turnos con auto-corrección (y su pregunta) y empieza por el usuario", () => {
    const h = cleanHistory([
      { role: "assistant", content: "Hola" },
      { role: "user", content: "¿Próxima sesión?" }, { role: "assistant", content: "Es a las 10:15." },
      { role: "user", content: "¿Y la sala?" }, { role: "assistant", content: "Te debo una corrección: inventé la sala." },
      { role: "user", content: "¿Misión?" }, { role: "assistant", content: "«Conecta con 3 personas»." },
      { role: "user", content: "pregunta sin respuesta" },
    ]);
    assert.deepEqual(h.map((m) => m.content), ["¿Próxima sesión?", "Es a las 10:15.", "¿Misión?", "«Conecta con 3 personas»."]);
  });
  it("se limita a los últimos turnos", () => {
    const long = Array.from({ length: 20 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: `m${i}` }));
    const h = cleanHistory(long, 6);
    assert.equal(h.length, 6);
    assert.equal(h[0].role, "user");
    assert.equal(h.at(-1).content, "m19");
  });
});

describe("control de la respuesta (guardReply)", () => {
  it("acepta citas que están en el contexto", () => {
    const r = guardReply("Tu próxima sesión es «Casos reales de Cloud en Latinoamérica» a las 10:15. Revisa «Mi red».", context);
    assert.equal(r.ok, true);
    assert.equal(r.stripped, false);
  });
  it("rechaza sesiones o misiones inventadas entre comillas", () => {
    assert.deepEqual(ungroundedQuotes("Ve a «Blockchain para todos» en Sala Orbit.", context), ["Blockchain para todos"]);
    const r = guardReply("Te recomiendo «Blockchain para todos».", context);
    assert.equal(r.ok, false);
    assert.equal(r.reason, "ungrounded");
  });
  it("limpia la auto-corrección y conserva la respuesta útil", () => {
    const r = guardReply("Mi respuesta anterior estaba equivocada. Tu próxima sesión es «Casos reales de Cloud en Latinoamérica» a las 10:15.", context);
    assert.equal(r.ok, true);
    assert.equal(r.stripped, true);
    assert.ok(!hasSelfCorrection(r.text));
    assert.match(r.text, /^Tu próxima sesión/);
  });
  it("una respuesta que solo se disculpa no se acepta", () => {
    assert.equal(guardReply("Disculpa la confusión.", context).ok, false);
  });
});

it("nowInColombia da HH:MM y fecha", () => {
  const n = nowInColombia(new Date("2026-09-10T15:05:00Z"));
  assert.deepEqual(n, { fecha: "2026-09-10", hora: "10:05" });
});
