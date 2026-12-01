/**
 * Pruebas unitarias de los objetivos verificables de las misiones (src/lib/mission-goals.js, knet-frontend#71).
 * Sin base de datos ni red. Uso: npm test
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMMON_M } from "../db/data/gamification.js";
import { IND } from "../db/data/industries.js";
import { EVENT_GOALS, GOAL_TYPES, evaluate, goalOf, slotCode } from "../src/lib/mission-goals.js";

const base = { mainEv: "and", checkins: [], questions: [], surveys: [], coffees: [], conns: [] };
const facts = (extra) => ({ ...base, ...extra });
const ses = (code, kind, ev = code.split(":")[0]) => ({ code, ev, kind });

describe("evaluate", () => {
  it("check-in por slot de la agenda curada del evento principal", () => {
    const g = { t: "checkin", slot: 1 };
    assert.equal(slotCode(g, "and"), "and:0:1");
    assert.deepEqual(evaluate(g, facts()), { met: false, cur: 0, need: 1 });
    assert.equal(evaluate(g, facts({ checkins: [ses("and:0:2", "Panel")] })).met, false);
    assert.equal(evaluate(g, facts({ checkins: [ses("and:1:1", "Panel")] })).met, false, "otro día no cuenta");
    assert.equal(evaluate(g, facts({ checkins: [ses("and:0:1", "Deep dive")] })).met, true);
  });

  it("check-in por tipo de sesión (keynote de cualquier evento)", () => {
    const g = { t: "checkin", kind: "Keynote" };
    assert.equal(evaluate(g, facts({ checkins: [ses("and:0:1", "Panel")] })).met, false);
    assert.equal(evaluate(g, facts({ checkins: [ses("cop:2:0", "Keynote")] })).met, true);
  });

  it("pregunta: cuenta sesiones distintas, no preguntas repetidas", () => {
    const g = { t: "question", kind: "Keynote", n: 2 };
    const q = ses("and:0:0", "Keynote");
    assert.deepEqual(evaluate(g, facts({ questions: [q, q] })), { met: false, cur: 1, need: 2 });
    assert.equal(evaluate(g, facts({ questions: [q, ses("cop:0:0", "Keynote")] })).met, true);
    assert.equal(evaluate({ t: "question", slot: 2 }, facts({ checkins: [ses("and:0:2", "Panel")] })).met, false, "el check-in no es una pregunta");
  });

  it("calificación de una sesión a la que asististe", () => {
    const g = { t: "survey", attended: true };
    assert.equal(evaluate(g, facts({ surveys: [ses("and:0:1", "Panel")] })).met, false, "sin check-in no cuenta");
    assert.equal(evaluate(g, facts({ surveys: [{ code: "", ev: "and", kind: null }], checkins: [ses("and:0:1", "Panel")] })).met, false, "la del evento no es de una sesión");
    assert.equal(evaluate(g, facts({ surveys: [ses("and:0:1", "Panel")], checkins: [ses("and:0:1", "Panel")] })).met, true);
    assert.equal(evaluate({ t: "survey", slot: 0 }, facts({ surveys: [ses("and:0:0", "Keynote")] })).met, true);
  });

  it("café y conexiones (n y source)", () => {
    assert.equal(evaluate({ t: "coffee" }, facts()).met, false);
    assert.equal(evaluate({ t: "coffee" }, facts({ coffees: [{ ev: null }] })).met, true);
    const two = { t: "conn", n: 2 };
    assert.deepEqual(evaluate(two, facts({ conns: [{ ev: null, source: "request" }] })), { met: false, cur: 1, need: 2 });
    assert.deepEqual(evaluate(two, facts({ conns: [{ source: "qr" }, { source: "match" }, { source: "qr" }] })), { met: true, cur: 2, need: 2 });
    assert.equal(evaluate({ t: "conn", source: "qr" }, facts({ conns: [{ source: "request" }] })).met, false);
    assert.equal(evaluate({ t: "conn", source: "qr" }, facts({ conns: [{ source: "qr" }] })).met, true);
  });

  it("objetivo inválido o ausente nunca se cumple", () => {
    assert.equal(evaluate(null, facts({ checkins: [ses("and:0:0", "Keynote")] })).met, false);
    assert.equal(evaluate({ t: "tocar-totem" }, facts()).met, false);
  });
});

describe("goalOf", () => {
  it("misiones del panel: el objetivo sale de su tipo (tags[0]) y se limita a su evento", () => {
    const m = (type) => ({ code: "o1-ab", kind: "event", eventId: "o1", tags: [type] });
    assert.deepEqual(goalOf(m("presencial")), { t: "checkin", ev: "o1" });
    assert.deepEqual(goalOf(m("networking")), { t: "net", ev: "o1" });
    assert.deepEqual(goalOf(m("contenido")), { t: "question", ev: "o1" });
    assert.deepEqual(goalOf(m("quiz")), { t: "survey", ev: "o1" });
    assert.equal(goalOf(m("otro")), null);
    const pres = goalOf(m("presencial"));
    assert.equal(evaluate(pres, facts({ checkins: [ses("and:0:0", "Keynote")] })).met, false, "check-in de otro evento");
    assert.equal(evaluate(pres, facts({ checkins: [ses("o1:0:1", "Taller")] })).met, true);
    const net = goalOf(m("networking"));
    assert.equal(evaluate(net, facts({ conns: [{ ev: "and", source: "qr" }] })).met, false);
    assert.equal(evaluate(net, facts({ coffees: [{ ev: "o1" }] })).met, true);
    const quiz = goalOf(m("quiz"));
    assert.equal(evaluate(quiz, facts({ surveys: [{ code: "", ev: "o1", kind: null }] })).met, true, "la encuesta del evento cuenta");
  });

  it("el goal guardado en la fila (seed) manda; snake_case de la BD también sirve", () => {
    assert.deepEqual(goalOf({ kind: "common", goal: { t: "coffee" } }), { t: "coffee" });
    assert.deepEqual(goalOf({ kind: "event", event_id: "o2", tags: ["contenido"] }), { t: "question", ev: "o2" });
    assert.equal(goalOf({ kind: "group", tags: ["MCP"] }), null);
  });
});

describe("catálogo", () => {
  const all = [...COMMON_M, ...Object.values(IND).flatMap((d) => d.missions)];
  it("toda misión del catálogo tiene código único y un objetivo verificable", () => {
    assert.equal(new Set(all.map((m) => m.code)).size, all.length);
    for (const m of all) assert.ok(GOAL_TYPES.includes(m.goal?.t), `${m.code} sin goal`);
  });
  it("los slots apuntan a sesiones reales de la agenda curada de su industria", () => {
    for (const d of Object.values(IND)) {
      for (const m of d.missions) if (m.goal.slot != null) assert.ok(d.agenda[m.goal.slot], `${m.code} → slot ${m.goal.slot}`);
    }
  });
  it("no quedan misiones simuladas (tótem, stands, quiz)", () => {
    assert.ok(!all.some((m) => /tótem|stand|quiz|muro/i.test(m.title)));
    assert.deepEqual(Object.keys(EVENT_GOALS).sort(), ["contenido", "networking", "presencial", "quiz"]);
  });
});
