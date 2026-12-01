-- 012_mission_goals_questions.sql · Misiones verificables y preguntas por sesión (knet-frontend#71).
-- Aditiva: una columna nullable y una tabla nueva; el código anterior sigue funcionando mientras Vercel
-- y esta migración se despliegan en paralelo.

-- 1. Objetivo verificable de cada misión del catálogo ({ t: "checkin" | "question" | "survey" | "coffee" | "conn", ... }).
--    Lo escribe el seed; las misiones del panel (kind 'event') lo derivan de su tipo (tags[0]).
ALTER TABLE missions ADD COLUMN goal jsonb;

-- 2. Preguntas de asistentes en una sesión (por código "evento:día:slot"; sin ligar a un speaker).
CREATE TABLE session_questions (
  id           bigserial PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id     text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  session_code text NOT NULL,
  text         text NOT NULL CHECK (length(text) BETWEEN 3 AND 500),
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX session_questions_user_idx ON session_questions (user_id, event_id);
CREATE INDEX session_questions_session_idx ON session_questions (session_code);
