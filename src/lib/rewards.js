/**
 * Recompensas desbloqueables del avatar (pestaña Recompensas del frontend).
 * Marcos = FRAMES de src/data/gamification.js (copiado en db/data/gamification.js).
 * Estilos = AV_XHAIR y AV_XACC de src/data/avatar.js del frontend: [id, nombre, XP necesaria].
 * Si el frontend añade o cambia una recompensa, actualízala aquí (y en src/lib/avatar.js si es un estilo).
 */
import { FRAMES } from "../../db/data/gamification.js";

const AV_XHAIR = [["afro", 350], ["cresta", 650], ["trenzas", 950]];
const AV_XACC = [["gorra", 200], ["gafassol", 450], ["visor", 800], ["pinspeaker", 1200]];

/** kind → id → XP necesaria */
export const REWARDS = {
  frame: Object.fromEntries(FRAMES.map((f) => [f.id, f.xp])),
  item: Object.fromEntries([...AV_XHAIR, ...AV_XACC]),
};

/**
 * Avatar tal como lo ven los demás (tarjeta pública: toPeer, toAttendee). PATCH /api/me acepta cualquier marco o
 * estilo válido sin mirar la XP (el frontend guarda el avatar antes de que llegue el reclamo de la recompensa, y
 * offline en otro orden), así que aquí solo se muestra lo que la XP de esa persona desbloquea: un marco que no
 * existe o que no alcanza se quita, y un peinado o accesorio sin la XP vuelve al básico. `xp` = users.xp.
 */
export function publicAvatar(av, xp) {
  if (!av || typeof av !== "object") return null;
  const has = (kind, id) => REWARDS[kind][id] === undefined || (Number(xp) || 0) >= REWARDS[kind][id];
  const out = { ...av };
  if (out.hair && !has("item", out.hair)) out.hair = out.gender === "hombre" ? "corto" : "largo";
  if (out.acc && !has("item", out.acc)) out.acc = "ninguno";
  if ("frame" in out) out.frame = out.frame && REWARDS.frame[out.frame] !== undefined && has("frame", out.frame) ? out.frame : null;
  return out;
}
