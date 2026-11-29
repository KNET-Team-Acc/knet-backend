/**
 * Tokens de un solo uso que llegan por correo (verificación y recuperación de contraseña).
 * Igual que refresh_tokens: la base solo guarda el SHA-256; el token en claro solo viaja en el enlace.
 */
import { config } from "../config.js";
import { randomToken, sha256 } from "./auth.js";
import { emailEnabled, resetEmail, sendMail, verifyEmail } from "./mailer.js";

const TTL = { verify: () => config.email.verifyTtlMs, reset: () => config.email.resetTtlMs };
// Un correo del mismo tipo por usuario cada minuto (además del rate limit por IP de las rutas)
const RESEND_GAP_MS = 60_000;

/** Correos que no son de una persona: cuentas creadas por LinkedIn sin correo verificado */
export const isPlaceholderEmail = (email) => /@users\.knet\.local$/i.test(String(email || ""));

/** Crea un token y deja sin efecto los anteriores del mismo tipo. Devuelve el token en claro. db = client de tx() */
export async function issueEmailToken(db, userId, purpose) {
  await db.query("UPDATE email_tokens SET used_at = now() WHERE user_id = $1 AND purpose = $2 AND used_at IS NULL", [userId, purpose]);
  const token = randomToken(32);
  await db.query(
    "INSERT INTO email_tokens (user_id, purpose, token_hash, expires_at) VALUES ($1, $2, $3, $4)",
    [userId, purpose, sha256(token), new Date(Date.now() + TTL[purpose]())]);
  await db.query("DELETE FROM email_tokens WHERE user_id = $1 AND expires_at < now() - interval '7 days'", [userId]); // limpieza
  return token;
}

/** Gasta el token (una sola vez, sin caducar). Devuelve el user_id o null. db = client de tx() */
export async function consumeEmailToken(db, token, purpose) {
  const { rows: [t] } = await db.query(
    `UPDATE email_tokens SET used_at = now()
      WHERE token_hash = $1 AND purpose = $2 AND used_at IS NULL AND expires_at > now() RETURNING user_id`,
    [sha256(token), purpose]);
  return t ? t.user_id : null;
}

/** true si ya se envió un correo de ese tipo al usuario hace menos de un minuto */
export async function sentRecently(db, userId, purpose) {
  const { rowCount } = await db.query(
    "SELECT 1 FROM email_tokens WHERE user_id = $1 AND purpose = $2 AND created_at > $3",
    [userId, purpose, new Date(Date.now() - RESEND_GAP_MS)]);
  return rowCount > 0;
}

/**
 * Emite el token y envía el correo. Nunca lanza: un fallo del proveedor no debe romper el registro ni
 * delatar si la cuenta existe. Devuelve true si el correo salió. Solo registra el tipo y el estado.
 */
export async function sendTokenEmail(db, user, purpose) {
  if (!emailEnabled() || isPlaceholderEmail(user.email)) return false;
  try {
    const token = await issueEmailToken(db, user.id, purpose);
    await sendMail((purpose === "verify" ? verifyEmail : resetEmail)(user.email, user.name, token));
    return true;
  } catch (e) {
    console.error(`[correo] no se pudo enviar el correo de ${purpose}: ${e.message}`);
    return false;
  }
}
