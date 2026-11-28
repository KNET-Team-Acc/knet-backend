-- 009_user_photos.sql · Foto de perfil subida por el usuario, alternativa al avatar (knet-backend#28 y #29)
-- Aditiva: el código anterior sigue funcionando mientras Vercel y esta migración se despliegan en paralelo
-- (tabla nueva y columna que admite NULL).
--
-- La foto la comprime el navegador (WebP o JPEG, ≤ 40 KB) y se guarda en la propia BD: ~1 000 usuarios con
-- foto ≈ 25–40 MB, dentro del plan gratuito y sin credenciales de un almacenamiento externo. Va en una tabla
-- aparte para que `SELECT * FROM users` (lo hace cada petición autenticada) no arrastre los bytes.

CREATE TABLE user_photos (
  user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, -- se borra con la cuenta (DELETE /api/me)
  mime       text NOT NULL CHECK (mime IN ('image/webp', 'image/jpeg')),
  bytes      bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 40960),
  width      int NOT NULL CHECK (width BETWEEN 32 AND 1024),
  height     int NOT NULL CHECK (height BETWEEN 32 AND 1024),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Caché en users de «tiene foto y desde cuándo»: toUser() y las tarjetas de otros usuarios construyen la URL
-- (con ?v= para invalidar la caché del navegador) sin hacer JOIN con los bytes. NULL = sin foto subida.
ALTER TABLE users ADD COLUMN photo_at timestamptz;
