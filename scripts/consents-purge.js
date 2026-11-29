/**
 * Purga controlada de consentimientos desvinculados (knet-backend#19). Por defecto solo muestra qué se purgaría.
 *
 *   npm run consents:purge                                   → vista previa (no borra nada)
 *   npm run consents:purge -- --execute --reason "Purga anual 2031"   → purga y deja la auditoría en consent_purges
 *
 * Usa CONSENT_RETENTION_DAYS (por defecto 1825 días). Mismo proceso que POST /api/admin/consents/purge.
 */
import { config } from "../src/config.js";
import { pool, tx } from "../src/db.js";
import { executePurge, purgeCandidates, toPurge } from "../src/lib/consent-purge.js";

const args = process.argv.slice(2);
const execute = args.includes("--execute");
const reason = args.includes("--reason") ? args[args.indexOf("--reason") + 1] : "";

async function main() {
  const days = config.consentRetentionDays;
  const plan = await purgeCandidates(pool, days);
  console.log(`Retención: ${days} días · corte: ${plan.cutoff.toISOString()}`);
  console.log(`Titulares suprimidos con la retención vencida: ${plan.subjects.length} (${plan.records} registros)`);
  if (!execute) { console.log("Vista previa: no se borró nada. Agrega --execute --reason \"…\" para purgar."); return; }
  if (!reason || reason.trim().length < 3) throw new Error("La purga necesita --reason \"motivo\" (queda en la auditoría)");
  if (!plan.subjects.length) { console.log("No hay nada que purgar."); return; }
  const audit = await tx((c) => executePurge(c, { retentionDays: days, runBy: { id: null, label: "script" }, reason: reason.trim() }));
  console.log("Purga hecha:", JSON.stringify(toPurge(audit)));
}

main()
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => pool.end());
