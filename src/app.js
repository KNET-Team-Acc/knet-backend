import cors from "cors";
import express from "express";
import { config } from "./config.js";
import { errorHandler, notFound } from "./middleware/errors.js";
import { requireLegal } from "./middleware/legal.js";
import { resolveUser } from "./middleware/user.js";
import adminRouter from "./routes/admin/index.js";
import aiRouter from "./routes/ai.js";
import authRouter from "./routes/auth.js";
import contactsRouter from "./routes/contacts.js";
import eventsRouter from "./routes/events.js";
import healthRouter from "./routes/health.js";
import meRouter from "./routes/me/index.js";
import topicsRouter from "./routes/topics.js";
import totemRouter from "./routes/totem.js";
import usersRouter from "./routes/users.js";
import { streamAuthFromQuery } from "./routes/me/stream.js";

export function createApp() {
  const app = express();
  app.disable("x-powered-by");
  if (config.trustProxy) app.set("trust proxy", config.trustProxy);
  app.use(cors({ origin: config.corsOrigin, allowedHeaders: ["Content-Type", "Authorization", "X-User-Id", "X-Totem-Key", "X-Totem-Id"] }));
  app.use(express.json({ limit: "100kb" }));

  app.use(healthRouter);

  const api = express.Router();
  api.use("/auth", authRouter);                                  // público
  api.use("/events", totemRouter);                              // tótems NFC: X-Totem-Key, sin usuario
  api.use("/events", resolveUser({ optional: true }), eventsRouter); // catálogo: con o sin sesión
  api.use("/contacts", resolveUser({ optional: true }), contactsRouter);
  api.use("/topics", topicsRouter);                             // temas sugeridos para las charlas (público)
  api.use("/users", usersRouter);                               // foto de perfil pública (la pinta un <img>)
  api.use("/me/stream", streamAuthFromQuery);                   // EventSource: token por query
  api.use("/me", resolveUser(), meRouter);
  api.use("/ai", resolveUser(), requireLegal(), aiRouter);
  api.use("/admin", resolveUser(), adminRouter);                // panel de creador de eventos: organizer/admin
  app.use("/api", api);

  app.use(notFound);
  app.use(errorHandler);
  return app;
}
