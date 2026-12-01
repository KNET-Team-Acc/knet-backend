/**
 * Evidencia real de las misiones (knet-frontend#71): reúne en una consulta lo que el usuario hizo
 * (check-ins, preguntas, calificaciones, cafés y conexiones) para que evaluate() de mission-goals.js
 * decida si una misión se cumple antes de sumar su XP.
 */
import { MAIN_EV } from "../../db/data/events.js";
import { evaluate, goalOf } from "./mission-goals.js";

// Tipo de la sesión: la variante de la industria del usuario o, si no hay, la genérica
const KIND = `(SELECT s.kind FROM sessions s WHERE s.code = x.session_code
                ORDER BY (s.industry = $2) DESC NULLS LAST LIMIT 1)`;

export async function loadFacts(c, user) {
  const { rows: [r] } = await c.query(
    `SELECT
       (SELECT COALESCE(json_agg(json_build_object('code', x.session_code, 'ev', x.event_id, 'kind', ${KIND})), '[]')
          FROM checkins x WHERE x.user_id = $1) AS checkins,
       (SELECT COALESCE(json_agg(json_build_object('code', x.session_code, 'ev', x.event_id, 'kind', ${KIND})), '[]')
          FROM (SELECT DISTINCT session_code, event_id FROM session_questions WHERE user_id = $1) x) AS questions,
       (SELECT COALESCE(json_agg(json_build_object('code', x.session_code, 'ev', x.event_id, 'kind', ${KIND})), '[]')
          FROM event_surveys x WHERE x.user_id = $1) AS surveys,
       (SELECT COALESCE(json_agg(json_build_object('ev', x.event_id)), '[]')
          FROM coffees x WHERE (x.proposer_id = $1 OR x.invitee_id = $1) AND x.status IN ('accepted', 'done')) AS coffees,
       (SELECT COALESCE(json_agg(json_build_object('ev', x.event_id, 'source', x.source)), '[]')
          FROM connections x WHERE x.user_id = $1 AND x.status = 'accepted') AS conns`,
    [user.id, user.industry]);
  return { mainEv: MAIN_EV, ...r };
}

/** Avance de una misión con los hechos ya cargados → { met, cur, need } */
export const missionProgress = (m, facts) => evaluate(goalOf(m), facts);
