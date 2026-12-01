import { Router } from "express";
import { requireLegal } from "../../middleware/legal.js";
import { requireRole } from "../../middleware/roles.js";
import consents from "./consents.js";
import events from "./events.js";

// /api/admin/* · solo la cuenta admin (knet-frontend#65: crear eventos es del admin; organizer → 403 forbidden_role).
// resolveUser() lo pone src/app.js: sin sesión → 401
const router = Router();
router.use(requireRole("admin"), requireLegal());
router.use("/events", events);
router.use("/consents", consents);         // registro de consentimientos: solo admin (Responsable)

export default router;
