/**
 * QR de check-in de cada charla (knet-backend#44): token estático firmado, pensado para imprimirlo en la sala.
 *
 * Token: knetc1.<sessionCode>.<HMAC-SHA256 base64url de "knetc1.<sessionCode>" con CHECKIN_SECRET>.
 * El código de la sesión (evento:día:slot) va en claro para que la app compruebe que es el de la charla escaneada;
 * la firma impide fabricarlo a partir del código, que es predecible. No caduca (vale todo el evento): cambiar
 * CHECKIN_SECRET invalida todos los carteles. Solo se emite para charlas de eventos del panel (`owner_id`):
 * la agenda de los eventos del catálogo la recomienda la IA y no tiene un QR oficial en la sala.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "../config.js";
import { HttpError } from "./http.js";

export const CHECKIN_PREFIX = "knetc1";
const CODE_RE = /^[a-z0-9]{1,24}:\d{1,2}:\d{1,2}$/;

const sign = (code) => createHmac("sha256", config.qr.checkinSecret).update(`${CHECKIN_PREFIX}.${code}`).digest("base64url");

/** Token del QR de la charla `sessionCode` */
export function signCheckinToken(sessionCode) {
  if (!CODE_RE.test(sessionCode)) throw new Error(`Código de sesión no válido: ${sessionCode}`);
  return `${CHECKIN_PREFIX}.${sessionCode}.${sign(sessionCode)}`;
}

/** Comprueba la firma y devuelve el código de la sesión. 400 invalid_checkin si está mal formado o alterado */
export function verifyCheckinToken(token) {
  const invalid = () => new HttpError(400, "El código de check-in no es válido: escanea el QR oficial de la sala", "invalid_checkin");
  const parts = String(token ?? "").split(".");
  if (parts.length !== 3 || parts[0] !== CHECKIN_PREFIX || !CODE_RE.test(parts[1])) throw invalid();
  const expected = Buffer.from(sign(parts[1]));
  const given = Buffer.from(parts[2]);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw invalid();
  return parts[1];
}
