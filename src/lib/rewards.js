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
