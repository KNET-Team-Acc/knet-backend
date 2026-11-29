-- 011_email_ai_compliance.sql · Correo (verificación y recuperación), persistencia de la IA y del panel,
-- y purga controlada de consentimientos (knet-backend#19).
-- Aditiva: tablas nuevas y un CREATE OR REPLACE del trigger de consents que solo amplía un caso muy
-- acotado; el código anterior sigue funcionando mientras Vercel y esta migración se despliegan en paralelo.

-- 1. Tokens de un solo uso que llegan por correo. Igual que refresh_tokens: solo se guarda el SHA-256.
--    purpose: verify = confirmar el correo; reset = cambiar la contraseña olvidada.
CREATE TABLE email_tokens (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose     text NOT NULL CHECK (purpose IN ('verify', 'reset')),
  token_hash  text NOT NULL UNIQUE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_tokens_user_idx ON email_tokens (user_id, purpose, created_at DESC);

-- 2. Historial del AI Concierge por usuario (y evento). Alimenta `history` de POST /api/ai/chat
--    con los mismos límites (12 turnos, 2000 caracteres). Se borra con la cuenta.
CREATE TABLE concierge_messages (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  event_id    text,                                  -- sin FK: el evento puede retirarse del catálogo
  role        text NOT NULL CHECK (role IN ('user', 'assistant')),
  content     text NOT NULL CHECK (length(content) BETWEEN 1 AND 2000),
  sources     jsonb NOT NULL DEFAULT '[]',           -- sesiones citadas por la respuesta ({ code, title, time, room })
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX concierge_messages_user_idx ON concierge_messages (user_id, id DESC);

-- 3. Centro de notificaciones. client_id = id que generó el frontend (idempotente al reenviar la cola).
CREATE TABLE notifications (
  id          bigserial PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  client_id   text NOT NULL CHECK (length(client_id) BETWEEN 1 AND 40),
  type        text NOT NULL CHECK (type ~ '^[a-z]{1,20}$'),
  title       text NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  sub         text NOT NULL DEFAULT '' CHECK (length(sub) <= 300),
  data        jsonb NOT NULL DEFAULT '{}',
  read_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_id)
);
CREATE INDEX notifications_user_idx ON notifications (user_id, created_at DESC);

-- 4. Recompensas reclamadas del avatar: marcos (FRAMES) y estilos (AV_XHAIR / AV_XACC) del frontend.
--    El marco equipado sigue en users.avatar.frame.
CREATE TABLE avatar_rewards (
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('frame', 'item')),
  reward_id   text NOT NULL CHECK (reward_id ~ '^[a-z0-9-]{1,24}$'),
  claimed_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, reward_id)
);

-- 5. Purga controlada de consentimientos desvinculados (titular suprimido) al vencer la retención.
--    Cada ejecución queda auditada aquí antes de borrar; el registro de purgas también es de solo inserción.
CREATE TABLE consent_purges (
  id              bigserial PRIMARY KEY,
  run_by          uuid,                              -- admin que la ejecutó (NULL = script de operación)
  run_by_label    text NOT NULL,                     -- correo del admin o "script" (se conserva si el admin se borra)
  retention_days  integer NOT NULL CHECK (retention_days > 0),
  cutoff          timestamptz NOT NULL,              -- se purgan titulares cuya supresión es anterior a esta fecha
  subjects        uuid[] NOT NULL,                   -- titulares purgados (UUID seudónimo, sin datos personales)
  records         integer NOT NULL,                  -- registros de consentimiento borrados
  reason          text NOT NULL CHECK (length(reason) BETWEEN 3 AND 300),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE FUNCTION consent_purges_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'consent_purges es un registro de solo inserción';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER consent_purges_no_update BEFORE UPDATE OR DELETE ON consent_purges
  FOR EACH ROW EXECUTE FUNCTION consent_purges_append_only();

-- El trigger de consents sigue bloqueando todo, con dos excepciones:
--  a) pasar user_id a NULL sin tocar nada más (ON DELETE SET NULL al borrar el usuario), como en 002;
--  b) DELETE de un registro YA desvinculado cuyo titular es exactamente el que la transacción autorizó con
--     set_config('knet.consent_purge', '<subject_id>', true). Solo lo hace src/lib/consent-purge.js, después
--     de insertar la fila de consent_purges en la misma transacción. El trigger no se desactiva nunca.
CREATE OR REPLACE FUNCTION consents_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.user_id IS NOT NULL AND NEW.user_id IS NULL
     AND (NEW.id, NEW.subject_id, NEW.event_type, NEW.payload, NEW.client, NEW.prev_hash, NEW.hash, NEW.created_at)
         IS NOT DISTINCT FROM
         (OLD.id, OLD.subject_id, OLD.event_type, OLD.payload, OLD.client, OLD.prev_hash, OLD.hash, OLD.created_at) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' AND OLD.user_id IS NULL
     AND current_setting('knet.consent_purge', true) = OLD.subject_id::text THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'consents es un registro de solo inserción';
END;
$$ LANGUAGE plpgsql;
