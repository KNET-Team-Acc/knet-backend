-- 010_capacity_surveys_topics.sql · Aforo, encuestas de satisfacción y varios temas por charla (knet-backend#27)
-- Aditiva: el código anterior sigue funcionando mientras Vercel y esta migración se despliegan en paralelo
-- (columnas que admiten NULL o con DEFAULT, y una tabla nueva).

-- 1. Aforo del evento. NULL = sin límite. POST /api/me/registrations/:id responde 409 event_full al llenarse.
ALTER TABLE events ADD COLUMN capacity integer CHECK (capacity > 0);

-- 2. Varios temas por charla (hasta 6, incluidos temas propios del organizador). `tag` se conserva como el
--    primero de la lista para los clientes anteriores y para el seed, que sigue escribiendo solo `tag`.
ALTER TABLE sessions ADD COLUMN tags text[] NOT NULL DEFAULT '{}';
UPDATE sessions SET tags = ARRAY[tag] WHERE tag IS NOT NULL AND tag <> '' AND tags = '{}';

-- 3. Encuestas de satisfacción (SurveyModal del frontend): una por persona y evento o charla. session_code = ''
--    es la del evento completo. Se borran con la cuenta (DELETE /api/me) y con el evento.
CREATE TABLE event_surveys (
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id     text NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  session_code text NOT NULL DEFAULT '',
  rating       smallint NOT NULL CHECK (rating BETWEEN 1 AND 5),
  answers      jsonb NOT NULL DEFAULT '{}',   -- { aspects: { contenido: 1–5, … }, nps: 0–10 | null, best: [..] }
  comment      text NOT NULL DEFAULT '' CHECK (length(comment) <= 400),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, event_id, session_code)
);
CREATE INDEX event_surveys_event_idx ON event_surveys (event_id);
