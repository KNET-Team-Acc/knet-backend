/**
 * Avatar ilustrado y foto de perfil (knet-backend#28).
 *
 * El avatar es el objeto que dibuja avatarSVG() del frontend (src/data/avatar.js + avDefault()):
 *   { gender, skin, hair, hairColor, outfit, acc, beard, frame? }
 * skin / hairColor / outfit son índices de AV_SKIN / AV_HAIRC / AV_OUT; hair y acc incluyen los peinados y
 * accesorios desbloqueables (AV_XHAIR / AV_XACC). `frame` (opcional) es el marco de recompensa equipado.
 * Si el frontend añade opciones, hay que añadirlas aquí: lo desconocido responde 400.
 */
import { z } from "zod";
import { HttpError } from "./http.js";

export const AV_GENDERS = ["mujer", "hombre", "neutro"];
export const AV_HAIRS = ["largo", "bob", "coleta", "corto", "ondulado", "rapado", "crespo", "afro", "cresta", "trenzas"];
export const AV_ACCS = ["ninguno", "gafas", "audifonos", "credencial", "gorra", "gafassol", "visor", "pinspeaker"];
export const AVATAR_MAX_BYTES = 2048;

const idx = z.number().int().min(0).max(4);

export const avatarSchema = z.object({
  gender: z.enum(AV_GENDERS),
  skin: idx,
  hair: z.enum(AV_HAIRS),
  hairColor: idx,
  outfit: idx,
  acc: z.enum(AV_ACCS),
  beard: z.boolean().default(false),
  frame: z.string().regex(/^[a-z0-9-]{1,24}$/, "Marco inválido").nullable().optional(),
}).strict().refine((a) => Buffer.byteLength(JSON.stringify(a)) <= AVATAR_MAX_BYTES, `El avatar no puede pasar de ${AVATAR_MAX_BYTES} bytes`);

/* ───────────── Foto de perfil ───────────── */

export const PHOTO_MAX_BYTES = 40960;
export const PHOTO_MIN_SIDE = 32;
export const PHOTO_MAX_SIDE = 1024;

/** Ancho y alto de un JPEG: recorre los segmentos hasta el primer SOFn */
function jpegSize(b) {
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) return null;
    const m = b[i + 1];
    if (m === 0xff) { i++; continue; }                          // relleno
    if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7) || m === 0x01) { i += 2; continue; } // sin longitud
    const len = b.readUInt16BE(i + 2);
    if (len < 2) return null;
    // SOF0..SOF15 salvo DHT (C4), JPG (C8) y DAC (CC)
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + len;
  }
  return null;
}

/** Ancho y alto de un WebP (VP8 con pérdida, VP8L sin pérdida o VP8X extendido) */
function webpSize(b) {
  if (b.length < 30) return null;
  const chunk = b.toString("ascii", 12, 16);
  if (chunk === "VP8 ") {
    if (b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
  }
  if (chunk === "VP8L") {
    if (b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 };
  return null;
}

/**
 * Valida la foto por su contenido (magic bytes), no por el Content-Type que diga el cliente.
 * Devuelve { mime, width, height } o lanza 400 / 413.
 */
export function inspectPhoto(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) throw new HttpError(400, "Envía la foto como imagen WebP o JPEG en el cuerpo", "photo_missing");
  if (buf.length > PHOTO_MAX_BYTES) throw new HttpError(413, `La foto no puede pasar de ${PHOTO_MAX_BYTES / 1024} KB: comprímela antes de subirla`, "photo_too_large");
  let mime = null, size = null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) { mime = "image/jpeg"; size = jpegSize(buf); }
  else if (buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WEBP") { mime = "image/webp"; size = webpSize(buf); }
  if (!mime) throw new HttpError(400, "Formato no permitido: solo WebP o JPEG", "photo_type");
  if (!size) throw new HttpError(400, "No se pudo leer la imagen: el archivo está dañado", "photo_invalid");
  const { width, height } = size;
  if (width < PHOTO_MIN_SIDE || height < PHOTO_MIN_SIDE || width > PHOTO_MAX_SIDE || height > PHOTO_MAX_SIDE) {
    throw new HttpError(400, `La foto debe medir entre ${PHOTO_MIN_SIDE} y ${PHOTO_MAX_SIDE} px por lado (llegó de ${width}×${height})`, "photo_dimensions");
  }
  return { mime, width, height };
}

/** Ruta pública de la foto subida (relativa a la API; ?v= cambia con cada subida) o null */
export const photoPath = (userId, photoAt) => (photoAt ? `/api/users/${userId}/photo?v=${new Date(photoAt).getTime()}` : null);
