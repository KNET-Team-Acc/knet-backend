/** Check-in a una sesión, compartido por la app (POST /api/me/checkins) y los tótems NFC. */
import { verifyCheckinToken } from "./checkin-token.js";
import { HttpError } from "./http.js";
import { XP_REWARDS } from "./levels.js";
import { findSession, isRegistered } from "./queries.js";
import { awardXp } from "./xp.js";

/**
 * Check-in desde la app (POST /api/me/checkins, knet-backend#44) → código de sesión a registrar.
 * token = QR firmado de la sala (knetc1.…); sessionCode = la charla en la que la persona pulsó «Check-in».
 * Con los dos, el QR debe ser el de esa charla: 400 wrong_session (otra charla del evento) o wrong_event.
 */
export function appCheckinCode({ sessionCode, token }) {
  if (!token) return { code: sessionCode, signed: false };
  const code = verifyCheckinToken(token);
  if (sessionCode && sessionCode !== code) {
    const sameEvent = sessionCode.split(":")[0] === code.split(":")[0];
    throw sameEvent
      ? new HttpError(400, "Este QR es de otra charla del evento: escanea el de la sala de tu sesión", "wrong_session")
      : new HttpError(400, "Este QR es de otro evento", "wrong_event");
  }
  return { code, signed: true };
}

/**
 * Registra el check-in de `user` en `sessionCode` dentro de la transacción `c` (+40 XP una vez por sesión).
 * eventId: si se indica, la sesión debe ser de ese evento (404 si no).
 * signed (solo la app): true = llegó con el QR firmado de la sala; false = solo el código. Las charlas de un evento
 * del panel exigen el QR firmado (400 checkin_token_required); las del catálogo no tienen QR oficial (400
 * invalid_checkin si llega uno). Los tótems (credencial propia) no lo pasan.
 * 404 si la sesión no existe, 403 si no está inscrito, 409 si ya hizo check-in.
 */
export async function recordCheckin(c, user, sessionCode, { method, eventId = null, totemId = null, signed }) {
  const session = await findSession(c, sessionCode, user.industry);
  if (!session || (eventId && session.event_id !== eventId)) throw new HttpError(404, `No existe la sesión ${sessionCode}`);
  if (signed !== undefined) {
    const { rows: [ev] } = await c.query("SELECT owner_id FROM events WHERE id = $1", [session.event_id]);
    const hosted = Boolean(ev?.owner_id);
    if (hosted && !signed) throw new HttpError(400, "Escanea el QR oficial de la sala para hacer check-in en esta charla", "checkin_token_required");
    if (!hosted && signed) throw new HttpError(400, "Los eventos del catálogo no tienen QR oficial de check-in", "invalid_checkin");
  }
  if (!(await isRegistered(c, user.id, session.event_id))) {
    throw new HttpError(403, `Inscríbete en el evento ${session.event_id} antes de hacer check-in`);
  }
  const { rows: [checkin] } = await c.query(
    `INSERT INTO checkins (user_id, event_id, session_code, method, totem_id) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (user_id, session_code) DO NOTHING RETURNING *`,
    [user.id, session.event_id, sessionCode, method, totemId]);
  if (!checkin) throw new HttpError(409, `Ya hiciste check-in en ${sessionCode}`);
  const xp = await awardXp(c, user.id, XP_REWARDS.checkin, "checkin", sessionCode);
  return { checkin, session, xp };
}
