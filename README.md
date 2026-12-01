<p align="center">
  <img src="https://raw.githubusercontent.com/KNET-Team-Acc/knet-frontend/main/docs/screenshots/banner.webp" alt="KNET · Knowledge Network & Event Technology" width="100%">
</p>

<h1 align="center">KNET · Backend</h1>

<p align="center">
  <b>La API que guarda el perfil, el progreso, la red y los consentimientos de cada asistente, y le da al panel de KNET su IA y su tiempo real.</b>
</p>

<p align="center">
  <img alt="Node.js 22" src="https://img.shields.io/badge/Node.js-22-5FA04E?logo=nodedotjs&logoColor=white&labelColor=0A0710">
  <img alt="Express 5" src="https://img.shields.io/badge/Express-5-FFFFFF?logo=express&logoColor=white&labelColor=0A0710">
  <img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white&labelColor=0A0710">
  <img alt="Claude" src="https://img.shields.io/badge/IA-Claude_Opus_5.5-D97757?logo=anthropic&logoColor=white&labelColor=0A0710">
  <img alt="Vercel + Neon" src="https://img.shields.io/badge/Deploy-Vercel_%2B_Neon-000000?logo=vercel&logoColor=white&labelColor=0A0710">
  <img alt="MIT" src="https://img.shields.io/badge/Licencia-MIT-10B981?labelColor=0A0710">
</p>

<p align="center">
  <a href="https://knet-backend.vercel.app/health"><b>API en producción</b></a> ·
  <a href="https://knet-frontend.vercel.app"><b>App</b></a> ·
  <a href="https://github.com/KNET-Team-Acc/knet-frontend"><b>Frontend</b></a>
</p>

---

## Tabla de contenido

1. [¿Qué es?](#qué-es)
2. [Funcionalidades](#funcionalidades)
3. [Stack técnico](#stack-técnico)
4. [Cómo empezar](#cómo-empezar)
5. [Variables de entorno](#variables-de-entorno)
6. [Arquitectura](#arquitectura)
7. [Estructura del proyecto](#estructura-del-proyecto)
8. [Autenticación](#autenticación)
9. [Endpoints](#endpoints)
10. [IA (Claude)](#ia-claude)
11. [Tiempo real (SSE)](#tiempo-real-sse)
12. [Modelo de dominio / Entidades del sistema](#modelo-de-dominio--entidades-del-sistema)
13. [Modelo de datos](#modelo-de-datos)
14. [Pruebas y CI](#pruebas-y-ci)
15. [Despliegue](#despliegue)
16. [Equipo](#equipo)
17. [Licencia](#licencia)

---

## ¿Qué es?

Es la API REST de **KNET (Knowledge Network & Event Technology)**: Node.js + **Express 5** sobre **PostgreSQL 16**. La consume el [frontend](https://github.com/KNET-Team-Acc/knet-frontend) desde `src/services/api.js`.

El frontend funciona también sin servidor: si la API no responde, sigue con `localStorage` y encola lo que haya que enviar. Al volver la conexión, el backend recibe la cola en orden y es la fuente de verdad de la cuenta, la XP y el registro de consentimientos.

> [!NOTE]
> **En producción:** API en https://knet-backend.vercel.app (Vercel Functions) con la base en **Neon**. Cada push a `main` despliega solo y aplica las migraciones nuevas (ver [Despliegue](#despliegue)).

---

## Funcionalidades

| Área | Qué resuelve |
|---|---|
| **Cuentas** | Registro con correo y contraseña, login con JWT y refresh tokens rotatorios, y **Sign In with LinkedIn** (OpenID Connect). |
| **Legal y consentimientos** | Cadena de hashes SHA-256 de solo inserción, bloqueo `409 legal_outdated` hasta re-aceptar la versión vigente y derecho de supresión (Ley 1581). |
| **Eventos y agenda** | Catálogo de eventos, recintos y speakers, y una agenda del día **personalizada por industria**. |
| **Gamificación** | Check-ins, misiones y un libro de XP que impide sumar dos veces lo mismo. 5 niveles, como en el frontend. |
| **Networking** | Conexiones, **QR dinámico** firmado de un solo uso, **cafés 1:1** y **chat directo** entre asistentes reales. |
| **Check-in NFC** | Endpoint para los tótems del recinto, autenticado con su propia clave. |
| **IA** | AI Concierge con RAG ligero, Simulador de networking y Dossier post-Summit con **Claude**, respetando los permisos del usuario. |
| **Tiempo real** | Server-Sent Events por usuario, con reanudación y LISTEN/NOTIFY para varias instancias. |
| **Operación** | Rate limits, `/health`, imagen Docker, CI con pruebas de punta a punta y migraciones automáticas en producción. |

---

## Stack técnico

| Capa | Tecnología |
|---|---|
| Runtime | **Node.js 22** (ESM, `node --watch` en desarrollo) |
| HTTP | **Express 5** + `cors` + `express-rate-limit` |
| Validación | **zod 4** (cada body y query se valida; los errores salen como `400`) |
| Base de datos | **PostgreSQL 16** con `pg`, migraciones SQL numeradas |
| Auth | `jsonwebtoken` (HS256), `bcryptjs` (12 rondas), OAuth 2.0 / OIDC de LinkedIn |
| IA | SDK oficial **`@anthropic-ai/sdk`**, modelo `claude-opus-5-5` con salida estructurada (zod) |
| Despliegue | **Vercel Functions** + **Neon** · imagen **Docker** multi-stage para otras plataformas |
| CI | **GitHub Actions**: smoke + pruebas contra PostgreSQL, build de la imagen y migraciones en Neon |

---

## Cómo empezar

**Requisitos:** Node.js 20 o superior (se recomienda 22) y Docker Desktop con `docker compose`.

```bash
# 1. Clonar e instalar
git clone https://github.com/KNET-Team-Acc/knet-backend.git
cd knet-backend
npm install

# 2. Variables de entorno
cp .env.example .env          # PowerShell: Copy-Item .env.example .env

# 3. Base de datos (PostgreSQL en localhost:5433)
docker compose up -d
npm run db:migrate            # crea las tablas
npm run db:seed:demo          # catálogo real + fixtures de prueba (usuarios demo.*, contactos ficticios)

# 4. API en http://localhost:4000 (se recarga al guardar)
npm run dev

# 5. En otra terminal: probar todos los endpoints
npm run smoke
```

> [!TIP]
> PostgreSQL usa el puerto **5433** del host para no chocar con una instalación local en el 5432 (cámbialo con `POSTGRES_PORT` y `DATABASE_URL`). Si el 4000 está ocupado, usa otro `PORT` y apunta el frontend con `VITE_API_URL`. Consola de la base: `docker exec -it knet-db psql -U knet`.

| Script | Qué hace |
|---|---|
| `npm run dev` / `npm start` | Levanta la API (`dev` se recarga al guardar). |
| `npm run db:migrate` | Aplica las migraciones de `db/migrations/` que falten. |
| `npm run db:seed` | Carga el catálogo real de `db/data/` (los 4 eventos con fuente oficial). Idempotente: hace upserts, retira los eventos del catálogo que ya no están en `EVENTS` (nunca los creados por organizadores) (antes mueve inscripciones, check-ins, dossiers, conexiones y cafés a su sucesor de `EV_ALIAS`, p. ej. `bog` → `and`) y quita los contactos ficticios. Es el que corre en producción. |
| `npm run db:seed:demo` | Lo mismo más los fixtures de prueba de `db/fixtures/demo.js`: usuarios `demo.<industria>@knet.local`, matches ficticios y asistentes simulados del QR. Lo usan `smoke`, `test:ai` y `test:stream` (CI). |
| `npm run db:reset` | **Borra todo** y vuelve a migrar y a cargar el seed (bloqueado con `NODE_ENV=production`). |
| `npm run smoke` | Prueba todos los endpoints contra la API en marcha: cuentas, refresh, legal, misiones, red, QR, cafés, chat, panel de creador, supresión… |
| `npm run test:ai` | Prueba `/api/ai/*` con el proveedor simulado (no gasta tokens ni necesita la API en marcha). |
| `npm run test:linkedin` | Prueba el flujo OAuth de LinkedIn simulando sus endpoints. |
| `npm run test:email` | Prueba la verificación de correo y la recuperación de contraseña con un proveedor simulado (no envía correos). |
| `npm run test:compliance` | Prueba el registro de consentimientos del Responsable (solo admin), la exportación CSV/JSON y la purga auditada. |
| `npm run consents:purge` | Vista previa de los consentimientos de titulares suprimidos con la retención vencida; `-- --execute --reason "…"` los purga y deja la auditoría. |
| `npm run test:stream` | Prueba el SSE de `/api/me/stream`: eventos, heartbeat y reanudación. Con `EVENTS_PG_NOTIFY=true`, LISTEN/NOTIFY. |
| `npm run parity` | Compara la agenda con `sessionsFor()` del frontend (`FRONTEND_DIR`, `../knet-frontend` por defecto) y, con la API en marcha, también su respuesta. |
| `npm run user:role -- <correo> [attendee\|organizer\|admin]` | Muestra o cambia el rol de una cuenta (`users.account_role`). No hay endpoint para darse permisos: lo decide el equipo de KNET. Ojo: usa la `DATABASE_URL` de tu `.env` (en local, el Postgres de Docker). **En producción**, regístrate en https://knet-frontend.vercel.app y lanza el workflow «Cambiar rol de una cuenta» (Actions › Run workflow, con el correo y el rol); luego cierra sesión y vuelve a entrar. |

Al terminar, `npm run db:seed:demo` muestra los UUID de los 4 usuarios demo (`demo.banca`, `demo.tech`, `demo.consultoria`, `demo.energia`). No tienen contraseña: solo se usan con `X-User-Id` en desarrollo.

---

## Variables de entorno

Todas están en [`.env.example`](.env.example) (desarrollo) y [`.env.production.example`](.env.production.example) (producción). Las principales:

| Variable | Para qué | Por defecto |
|---|---|---|
| `DATABASE_URL` | Conexión a PostgreSQL | `postgres://knet:knet@localhost:5433/knet` |
| `DATABASE_SSL` | SSL de PostgreSQL: vacío, `true` o `no-verify` | vacío |
| `PORT` · `NODE_ENV` | Puerto y entorno | `4000` · `development` |
| `CORS_ORIGIN` | Orígenes del frontend, separados por coma | `:5173` y `:4173` |
| `JWT_SECRET` | Firma de los JWT. **Obligatorio en producción** | — |
| `JWT_TTL` · `REFRESH_TTL` | Vida del access y del refresh token | `15m` · `30d` |
| `AUTH_RATE_LIMIT` | Intentos por IP cada 15 min en login, registro y canje | `20` |
| `TRUST_PROXY` | Proxies delante de la API (`1` detrás de un balanceador) | `0` |
| `LEGAL_VERSION` | Versión vigente de Términos y Política (= `LEGAL.version` del frontend) | `1.3` |
| `LINKEDIN_CLIENT_ID` · `LINKEDIN_CLIENT_SECRET` · `LINKEDIN_REDIRECT_URI` | Sign In with LinkedIn. Sin ellas, el frontend usa el formulario manual | — |
| `AI_API_KEY` · `AI_MODEL` | Key de Claude y modelo. Sin key, `/api/ai/*` responde `503` y el frontend usa su contenido local | — · `claude-opus-5-5` |
| `AI_TIMEOUT_MS` · `AI_RATE_LIMIT` | Tiempo por intento y peticiones por usuario y minuto | `20000` · `10` |
| `QR_SECRET` · `QR_TTL_S` · `QR_SCAN_RATE_LIMIT` | Firma y vida de los QR dinámicos, escaneos por minuto | derivado de `JWT_SECRET` · `45` · `30` |
| `CONN_REQUEST_RATE_LIMIT` | Solicitudes de conexión a otros usuarios reales por usuario y minuto | `20` |
| `TOTEM_SECRET` | Clave de los tótems NFC. Vacía fuera de desarrollo = check-in NFC desactivado (`503`) | `knet-dev-totem` solo en desarrollo |
| `CHECKIN_SECRET` | Firma de los QR estáticos de check-in de cada charla (knet-backend#44). Cambiarlo invalida los carteles impresos | derivado de `JWT_SECRET` |
| `EMAIL_PROVIDER` · `RESEND_API_KEY` · `EMAIL_FROM` | Correo de verificación y recuperación: `resend` (API HTTP de [Resend](https://resend.com)), `log` (solo registra que se envió, nunca el enlace) o `none` (`503 email_unavailable`) | `log` en desarrollo, `none` fuera de él |
| `APP_URL` | Frontend al que apuntan los enlaces del correo (`/#verify=…`, `/#reset=…`) | el primer origen de `CORS_ORIGIN` |
| `EMAIL_VERIFY_TTL` · `PASSWORD_RESET_TTL` · `EMAIL_RATE_LIMIT` | Vida de los enlaces y correos por IP cada 15 min | `24h` · `30m` · `5` |
| `CONSENT_RETENTION_DAYS` | Días que se conserva la cadena de un titular suprimido antes de poder purgarla | `1825` (5 años) |
| `EVENTS_PG_NOTIFY` · `SSE_HEARTBEAT_MS` | Tiempo real con varias instancias y heartbeat del SSE | `false` · `25000` |

---

## Arquitectura

```mermaid
flowchart LR
    FE[knet-frontend<br/>src/services/api.js] -->|REST + Bearer JWT| API
    FE -->|EventSource| SSE
    Totem[Tótem NFC] -->|X-Totem-Key| API
    subgraph API[Express 5 · src/app.js]
        MW[middleware<br/>user · legal · errores] --> R[routes<br/>auth · events · me · ai · totem]
        R --> L[lib<br/>auth · xp · qr · consents · ai · agenda]
        SSE["GET /api/me/stream"] --- BUS[events-bus]
    end
    L --> DB[(PostgreSQL 16<br/>Neon en producción)]
    BUS <-.->|LISTEN/NOTIFY| DB
    L -->|SDK oficial| Claude[Claude API]
    R -->|OIDC| LinkedIn[LinkedIn]
```

1. **`middleware/user.js`** resuelve quién llama: Bearer JWT y, solo en desarrollo, `X-User-Id` o el usuario demo.
2. **`middleware/legal.js`** bloquea `/api/me/*` con `409 legal_outdated` si la versión legal aceptada es vieja (salvo consentimientos y supresión).
3. Cada **ruta** valida con zod, trabaja en una transacción cuando toca varias tablas y responde JSON. Los errores siempre tienen la forma `{ "error": "code", "message": "…" }`.
4. Lo que otros deben enterarse al instante (conexiones, mensajes, cafés) se publica en el **bus de eventos**, que lo entrega por SSE.

---

## Estructura del proyecto

```text
knet-backend/
├── api/index.js                 # Entrada en Vercel: exporta la app de Express como función
├── src/
│   ├── server.js                # Entrada local y Docker (app.listen)
│   ├── app.js                   # Express: CORS, JSON, rutas y manejo de errores
│   ├── config.js                # Todas las variables de entorno, validadas
│   ├── db.js                    # Pool de pg y helper tx()
│   ├── middleware/              # user (quién llama), legal (409), errors
│   ├── routes/
│   │   ├── auth.js              # registro, login, refresh, logout, LinkedIn, canje
│   │   ├── events.js · contacts.js · health.js
│   │   ├── totem.js             # check-in NFC de los tótems
│   │   ├── ai.js                # Concierge, Simulador y Dossier
│   │   └── me/                  # perfil, consentimientos, inscripciones, check-ins, misiones,
│   │                            # conexiones, QR, cafés, mensajes, dossiers y stream (SSE)
│   └── lib/                     # auth, xp, levels, qr, consents, checkins, threads, agenda,
│                                # dossier, ai, events-bus, queries, serialize, http
├── db/
│   ├── migrations/              # 001_init … 006_roles (SQL numerado; nunca se editan)
│   ├── data/                    # Copia de src/data/ del frontend (catálogo del seed)
│   ├── migrate.js · seed.js
├── scripts/                     # smoke, ai-mock, linkedin-mock, stream-test, agenda-parity, set-role
├── .github/workflows/           # ci.yml (pruebas) y db-migrate.yml (migraciones en Neon)
├── Dockerfile · docker-entrypoint.sh · docker-compose.yml
└── vercel.json · .vercelignore
```

---

## Autenticación

- **Cuentas con contraseña:** `POST /api/auth/register` o `/api/auth/login` devuelven un **access token JWT** (HS256, `JWT_TTL`) y un **refresh token** opaco y rotatorio (`REFRESH_TTL`). Se envía `Authorization: Bearer <accessToken>`. Al caducar (401 `token_expired`), `POST /api/auth/refresh` entrega un par nuevo y el anterior deja de servir. Reutilizar un refresh ya rotado revoca toda su familia (401 `invalid_refresh`). En la base solo se guarda el SHA-256 del refresh token.
- **LinkedIn (OpenID Connect):**

  ```mermaid
  sequenceDiagram
      participant F as Frontend
      participant A as API
      participant L as LinkedIn
      F->>A: GET /api/auth/linkedin?scopes&legalVersion&returnTo
      A->>A: guarda state (un solo uso, 10 min)
      A->>L: redirige (openid profile email)
      L->>A: /api/auth/linkedin/callback?code&state
      A->>A: crea o vincula la cuenta · registra autorizacion_linkedin
      A->>F: returnTo?knet_auth=<código> (2 min, un solo uso)
      F->>A: POST /api/auth/exchange { code }
      A-->>F: user + accessToken + refreshToken
  ```

  La cuenta se vincula por `linkedin_sub` o por correo verificado. Si el usuario cancela, vuelve con `?knet_auth_error=linkedin_denied`. Con OIDC estándar LinkedIn solo entrega **nombre, foto y correo**: cargo, empresa, industria e intereses los completa el usuario. En LinkedIn Developers, la URL de redirección debe ser **exactamente** `LINKEDIN_REDIRECT_URI` (para probarlo en local, registra también la de localhost).
- **Versión legal:** `users.legal_version` guarda la versión aceptada. Si es menor que `LEGAL_VERSION`, `/api/me/*` responde `409 { error: "legal_outdated", required: "1.3" }`, salvo `/api/me/consents` y `DELETE /api/me`. Para salir del bloqueo: `POST /api/me/consents` con `type: "aceptacion"` y `documents` que incluyan `terminos` y `privacidad` en esa versión. Las cuentas demo no se bloquean.
- **Desarrollo:** solo con `NODE_ENV=development` se acepta `X-User-Id: <uuid>` y, sin nada, el usuario demo `DEMO_USER_EMAIL`. En cualquier otro entorno, sin token responde 401. El catálogo (`/api/events`, `/api/contacts`) es público: sin sesión no trae `registered` ni `locked`.
- **Rate limits:** `/login`, `/register` y `/exchange` por IP (`AUTH_RATE_LIMIT` cada 15 min → 429 `rate_limited`). Detrás de un proxy, define `TRUST_PROXY`.

> **Decisión: cargo y empresa de LinkedIn (knet-backend#19).** *Sign In with LinkedIn using OpenID Connect*, el único producto de autoservicio, solo entrega en `/v2/userinfo` `sub`, `name`, `given_name`, `family_name`, `picture`, `locale`, `email` y `email_verified`. El cargo y la empresa salen de las posiciones del perfil, y las API que las exponen exigen aprobación como partner de LinkedIn o están limitadas a casos y regiones concretos: no hay un scope que KNET pueda pedir hoy. El usuario sigue escribiendo cargo y empresa en el onboarding (quedan como `manual` en `field_sources`), y se vuelve a evaluar si Accenture consigue acceso de partner. El flujo ya guarda qué campos autorizó el usuario (`autorizacion_linkedin`), así que importar más no cambiaría el registro de consentimientos.

> Las cuentas demo son compartidas, así que `DELETE /api/me` las rechaza a propósito. Con el login real ya no se usan fuera de desarrollo.

---

## Endpoints

Todas las respuestas son JSON. Los errores tienen la forma `{ "error": "code", "message": "…" }`.

```bash
curl http://localhost:4000/api/events/and/sessions?day=0
curl -X POST http://localhost:4000/api/me/checkins -H "Content-Type: application/json" -d '{"sessionCode":"and:0:0"}'
```

<details open>
<summary><b>Salud y cuentas</b></summary>

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/health` | Estado de la API, de la base de datos y de las migraciones |
| GET | `/api/auth/providers` | `{ password, linkedin, email, legalVersion }`: métodos de acceso activos (`email` = hay proveedor de correo) y versión legal vigente |
| POST | `/api/auth/register` | `{ email, password (8+), name, industry?, acceptLegal: true, legalVersion, consentDetails? }` → `{ user, consent, accessToken, refreshToken, expiresIn, refreshExpiresAt }`. Registra la `aceptacion` y envía el correo de verificación (`verificationSent`). 409 `email_taken`, 409 `legal_outdated` |
| POST | `/api/auth/login` | `{ email, password }` → `{ user, accessToken, refreshToken, … }`. 401 `invalid_credentials` |
| POST | `/api/auth/refresh` | `{ refreshToken }` → par nuevo (rotación). 401 `invalid_refresh` si está revocado, caducado o reutilizado |
| POST | `/api/auth/logout` | `{ refreshToken }` → 204. Revoca ese refresh token |
| GET | `/api/auth/linkedin` | Inicia OAuth con LinkedIn (`scopes`, `legalVersion`, `returnTo`). 503 `linkedin_unavailable` sin configurar |
| GET | `/api/auth/linkedin/callback` | Retorno de LinkedIn: crea o vincula la cuenta y redirige a `returnTo?knet_auth=<código>` |
| POST | `/api/auth/exchange` | `{ code }` → `{ user, created, linkedinScopes, accessToken, refreshToken, … }` |
| POST | `/api/auth/verify` | `{ token }` (el del enlace `#verify=`) → `{ verified, user }`. Sin sesión (el enlace puede abrirse en otro dispositivo). Un solo uso: 400 `invalid_token` si no sirve, caducó o ya se usó |
| POST | `/api/auth/verify/resend` | Con sesión: reenvía el correo de verificación (202). `alreadyVerified` si ya estaba; 429 si se pidió hace menos de un minuto; 503 `email_unavailable` sin proveedor |
| POST | `/api/auth/forgot` | `{ email }` → 202 siempre, con la misma respuesta exista o no la cuenta. Si existe, envía el enlace `#reset=` (uno por minuto) |
| POST | `/api/auth/reset` | `{ token, password (8+) }` → `{ reset: true }`. Cambia la contraseña, confirma el correo, **revoca todas las sesiones** y anula los demás enlaces de recuperación. 400 `invalid_token` |

</details>

<details>
<summary><b>Catálogo: eventos, agenda y contactos</b></summary>

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/users/:id/photo` | Foto subida por el usuario, sin sesión (la pinta un `<img>`). `ETag` + `Cache-Control: immutable` con el `?v=` vigente. 404 si no tiene. `photoUrl` (en `/api/me`, conexiones y asistentes) ya trae esta ruta, relativa a la API |
| GET | `/api/events` | Eventos publicados (`?kind=real\|demo\|exclusive`, `?industry=tech`). Incluye `locked`, `registered` y `hosted` (creado por un organizador en el panel) |
| GET | `/api/events/:id` | Detalle con ficha (`info`), recinto 3D (`venue`) y speakers. Los `hosted` traen además `sessions` (todas las charlas) y `missions`. Un borrador solo lo ven su organizador y los admin |
| GET | `/api/events/:id/sessions?day=0&industry=tech` | Agenda del día personalizada por industria (la del perfil, o `industry` si se envía), con `why` y `checkedIn` |
| POST | `/api/events/:id/nfc-checkin` | **Tótem**: header `X-Totem-Key` (= `TOTEM_SECRET`) y opcional `X-Totem-Id`. `{ sessionCode, token \| userId }` (token QR del teléfono o UUID de la credencial) → check-in con `method: "nfc"` (+40 XP). 401 `invalid_totem`, 503 `nfc_unavailable`, 409 si ya hizo check-in o el token ya se usó |
| GET | `/api/contacts` | Personas con las que se puede conectar (`?industry=`) |

</details>

<details>
<summary><b>Panel de creador de eventos (solo admin)</b></summary>

Solo la cuenta con `accountRole` `admin` (`npm run user:role`; knet-frontend#65). Cualquier otro rol, también `organizer`: 403 `forbidden_role`; sin sesión: 401. El admin ve los que creó y, con `?all=1`, los de todos (con su dueño); los edita todos. La regla de propiedad (403 `not_owner`) solo aplicaría a un rol sin permisos de admin y hoy no se alcanza. Los del catálogo sembrado son de solo lectura (409 `catalog_event`), porque `db:seed` los reescribe en cada despliegue. Los errores de validación son 400 `validation_error` con `issues[]` en español.

La cuenta admin es de gestión, no de asistente: `POST /api/me/registrations/:id`, `GET /api/me/qr-token`, `POST /api/me/connections/scan`, `GET /api/me/attendees`, `GET /api/me/network` y las solicitudes con `peerUserId` le responden 403 `admin_account` (no cuenta como inscrita ni aparece en la red ni en el directorio de nadie).

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/admin/events` | Mis eventos creados con `status` (`draft`\|`published`), `counts` y `owner` (admin: `?all=1` para ver los de todos los organizadores y, al final, los del catálogo con `catalog: true`) |
| POST | `/api/admin/events` | `{ name, city, venueName?, dateLabel?, lat?, lon?, tags?, industries?, description?, sourceUrl?, organizer?, capacity? }` → 201 borrador con id `o<9>`. `capacity` = aforo (entero ≥ 1 o `null` = sin límite); en `PATCH` no puede quedar por debajo de los inscritos → 409 `capacity_below_registrations` (con `registrations`) |
| GET / PATCH / DELETE | `/api/admin/events/:id` | Detalle completo (ficha, recinto, días, speakers, charlas y misiones), editar los datos básicos o borrar |
| PUT | `/api/admin/events/:id/days` | `{ days: ["AAAA-MM-DD", …] }` en orden. Quitar un día borra sus charlas |
| PUT | `/api/admin/events/:id/info` | `{ info: { tone: [hex, hex], accent, lema, para, formato[], agenda: [[hora, título, detalle]], llevas[] } }` (forma de `EV_INFO`) |
| PUT | `/api/admin/events/:id/venue` | `{ venue }` con la forma de `VENUES` (zonas, nodos y pasillos); `null` lo quita |
| GET / POST | `/api/admin/events/:id/speakers` | `{ name, role?, org?, session?, talk?, bio?, tags?, avatar? }`. 409 si el nombre se repite |
| PATCH / DELETE | `/api/admin/events/:id/speakers/:sid` | Editar o quitar un speaker |
| GET | `/api/admin/events/:id/checkin-codes` | QR de check-in para imprimir: `{ eventId, eventName, status, sessions: [{ ...charla, sessionCode, token }] }`. `token` es estático (no caduca, vale todo el evento) y firmado con `CHECKIN_SECRET`. Solo eventos del panel: uno del catálogo → 409 `catalog_event` (no tiene QR oficial) |
| GET / POST | `/api/admin/events/:id/sessions` | Charla `{ day, time: "HH:MM", kind: Keynote\|Panel\|Taller\|Charla\|Networking, title, room?, speaker?, tag?, tags?, why? }` → `code` = `evento:día:slot`. `tags`: hasta 6 temas, del catálogo o propios (se limpian y no se repiten); `tag` queda como el primero |
| PATCH / DELETE | `/api/admin/events/:id/sessions/:sid` | Editar (sin cambiar el día) o quitar una charla |
| GET / POST | `/api/admin/events/:id/missions` | `{ type: presencial\|networking\|contenido\|quiz, title, condition?, xp (10–500) }` → misión `kind: "event"` para los inscritos |
| PATCH / DELETE | `/api/admin/events/:id/missions/:code` | Editar o quitar una misión |
| GET | `/api/admin/events/:id/registrations` | Inscritos (`?limit=50&offset=0`, máx. 200): `{ total, capacity, full, registrations: [{ userId, name, email?, role, company, industry, createdAt }] }`. Organizer: solo sus eventos (403 `not_owner`). `email` solo para el admin (responsable del tratamiento de los datos) |
| GET | `/api/admin/events/:id/surveys` | Calificaciones: `{ count, avgRating, avgNps, distribution: {1..5}, responses: [{ sessionCode, sessionTitle, rating, answers, comment, createdAt }] }`, sin datos de quién respondió |
| POST | `/api/admin/events/:id/publish` | Lo publica en `GET /api/events`. 400 `incomplete_event` con `missing[]` si falta un día, una charla, la ficha o la descripción |
| POST | `/api/admin/events/:id/unpublish` | Vuelve a borrador |

**Registro de consentimientos (solo `admin`, el Responsable del tratamiento).** Un organizador recibe 403 `forbidden_role`.

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/admin/consents` | `?q=&status=all\|linked\|unlinked&limit=50&offset=0` → `{ subjects: [{ subjectId, linked, email, name, records, firstAt, lastAt, lastType, chain: { valid, brokenAt } }], total, retentionDays }`. Correo y nombre solo de cuentas vigentes |
| GET | `/api/admin/consents/:subjectId` | Cadena completa de un titular con su verificación |
| GET | `/api/admin/consents/export` | `?format=csv\|json&status=` → descarga de todos los registros con `cadena_valida` por titular. CSV con BOM y celdas que empiezan por `= + - @` neutralizadas. Máx. 50 000 filas (413 `export_too_large`) |
| GET | `/api/admin/consents/purge` | Vista previa: titulares suprimidos cuya cadena entera está desvinculada y es anterior a `CONSENT_RETENTION_DAYS` |
| POST | `/api/admin/consents/purge` | `{ reason, confirm: "PURGAR" }` → 201 `{ purge }`. Purga auditada (ver [Modelo de datos](#modelo-de-datos)) |
| GET | `/api/admin/consents/purges` | Auditoría de las purgas: quién, cuándo, corte, titulares y registros |

</details>

<details>
<summary><b>Mi perfil, consentimientos y supresión</b></summary>

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/me` | Perfil, XP, nivel, permisos, rol de la cuenta (`accountRole`), rol «Soy» del grafo (`graphRole`), estadísticas e inscripciones |
| PATCH | `/api/me` | Edita `name`, `role`, `company`, `industry`, `seniority`, `location`, `interests`, `avatar`, `graphRole` (`client`\|`expert`\|`speaker`\|`partner`\|`null`) y `scopes`. `avatar` = `{ gender: "mujer"\|"hombre"\|"neutro", skin, hairColor, outfit: 0–4, hair, acc, beard, frame? }` (los peinados, accesorios y marcos de `src/lib/avatar.js`, ≤ 2 KB) o `null`; otra forma → 400 |
| PUT | `/api/me/photo` | Foto de perfil en lugar del avatar: cuerpo binario WebP o JPEG (`Content-Type: image/webp`\|`image/jpeg`), ≤ 40 KB y de 32 a 1024 px por lado. Se valida por su contenido (*magic bytes*), no por el `Content-Type`. 413 `photo_too_large`; 400 `photo_type` / `photo_invalid` / `photo_dimensions`. Máximo 20 subidas cada 10 min. Devuelve `{ user }` con `photoUrl` y `photoSource: "upload"`. El avatar se conserva |
| DELETE | `/api/me/photo` | Quita la foto subida (idempotente): `photoUrl` vuelve a la de LinkedIn o a `null` |
| DELETE | `/api/me` | Suprime el perfil, el progreso y las sesiones. Exige Bearer (o `X-User-Id` en desarrollo); las cuentas demo responden 403 `demo_account`. Los consentimientos se conservan desvinculados con un evento `supresion`. Devuelve `{ deleted: { profile, registrations, … }, consentsRetained }` |
| GET | `/api/me/consents` | Registro de consentimientos, con la verificación de la cadena (`chain.valid`) |
| POST | `/api/me/consents` | `{ type, documents?, details? }`: agrega un registro (`supresion` solo lo registra el servidor). Una `aceptacion` de `terminos` y `privacidad` actualiza `legalVersion` |
| GET | `/api/me/notifications` | `?limit=40` → `{ notifications: [{ id, type, title, sub, data, read, at }], unread }`, la más reciente primero (se guardan las últimas 100) |
| POST | `/api/me/notifications` | `{ items: [{ id, type, title, sub?, data? (≤ 1 KB), read?, at? }] }` (1–40). Idempotente por `id` (el que generó el panel): reenviar la cola no duplica. Las nuevas se publican por SSE (`notification.new`) |
| POST | `/api/me/notifications/read` | `{ ids? }`: marca esas como leídas, o todas sin `ids` (SSE `notification.read`) |
| DELETE | `/api/me/notifications[/:id]` | Borra una (404 si no existe) o todas |
| GET | `/api/me/rewards` | `{ frames, items, catalog }`: recompensas del avatar reclamadas y la XP que pide cada una |
| POST | `/api/me/rewards` | `{ kind: "frame"\|"item", id }` → reclama (201; 200 si ya la tenía). 409 `not_enough_xp` (con `required` y `xp`) si la XP del servidor no alcanza; 404 si no existe. El marco equipado sigue en `avatar.frame` |

</details>

<details>
<summary><b>Progreso: inscripciones, check-ins, misiones y dossier</b></summary>

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/me/registrations` | Eventos en los que estoy inscrito |
| POST / DELETE | `/api/me/registrations/:eventId` | Inscribirse o cancelar. Los eventos exclusivos exigen el nivel mínimo; los borradores responden 404. Con el aforo completo → 409 `event_full` (con `capacity`); volver a inscribirse ya inscrito sigue siendo 200 |
| POST | `/api/me/surveys/:eventId` | Encuesta de satisfacción `{ rating: 1–5, aspects?: { contenido: 1–5, … }, nps?: 0–10, best?: [..], comment?, sessionCode? }`. Una por evento (o charla); repetirla la reemplaza (201 / 200). Solo inscritos (403 `not_registered`) |
| GET | `/api/topics` | Temas sugeridos para las charlas, sin sesión (`?q=texto`, `?limit=`): catálogo base + temas de los eventos y charlas publicados |
| GET | `/api/me/checkins` | Mis check-ins (`?eventId=`) |
| POST | `/api/me/checkins` | `{ sessionCode?, token?, method?: "qr"\|"nfc"\|"manual" }`: +40 XP una vez por sesión. `token` = QR firmado de la sala (`knetc1.<evento:día:slot>.<firma>`, knet-backend#44); con `sessionCode` y `token`, el QR debe ser de esa charla. Las charlas de **eventos del panel** exigen el token: sin él, 400 `checkin_token_required`. Las del **catálogo** (agenda recomendada por la IA, sin QR oficial) siguen con solo `sessionCode`. 400 `invalid_checkin` (token mal formado o alterado, o token para un evento del catálogo), `wrong_session` (QR de otra charla del evento), `wrong_event` (QR de otro evento). 403 si no está inscrito, 409 si ya hizo check-in |
| GET | `/api/me/missions` | Misiones de mi industria, comunes, grupales y las de los eventos en los que estoy inscrito (`kind: "event"`, con `eventId`), con su estado, su objetivo (`goal`) y su avance real (`progress: { met, cur, need }`) |
| POST | `/api/me/missions/:code/complete` | Verifica la evidencia real (check-in, pregunta, calificación, café o conexión) y, si se cumple, completa la misión y suma su XP. Si falta: 422 `mission_unmet` con `progress` |
| GET / POST | `/api/me/questions` | Mis preguntas (`?eventId=`) / `{ sessionCode, text (3–500) }` → pregunta en una sesión de un evento en el que estoy inscrito (403 `not_registered`; admin 403 `admin_account`; 20 por sesión) |
| GET | `/api/me/dossiers` | Todos mis dossiers |
| GET / POST | `/api/me/dossiers/:eventId` | Lee o genera el dossier. `POST { ideas?, plan?, notes? }`; sesiones, contactos y XP los calcula el servidor |

</details>

<details>
<summary><b>Red: conexiones, QR dinámico, cafés y chat</b></summary>

| Método | Ruta | Descripción |
|---|---|---|
| GET | `/api/me/connections` | Mis conexiones (`?status=pending\|accepted`). Cada una trae `direction`: `outgoing` (la pedí yo), `incoming` (me la pidieron) o `null` (catálogo y anteriores). Con otro usuario real, `contact` es su tarjeta pública (`userId`, `name`, `headline`, `industry` y `interests`, estos solo con su permiso `interests`; lo mismo en `/scan` y en los eventos SSE) |
| POST | `/api/me/connections` | Contacto del catálogo: `{ contactId \| name, source?: "request"\|"match"\|"qr", context?, eventId? }`; por QR queda aceptada y suma +100 XP. Otro usuario real: `{ peerUserId, eventId?, context? }` → 201 solicitud pendiente, sin XP (la otra persona la recibe por SSE). 400 `own_request`, 403 `peer_network_off`/`no_shared_event` (deben compartir una inscripción; con `eventId`, esa), 409 `request_pending`/`already_connected`; si la otra persona ya te la había pedido, 200 y quedan conectados. `CONN_REQUEST_RATE_LIMIT` por minuto (429) |
| PATCH | `/api/me/connections/:id` | `{ status: "accepted" }`: acepta una solicitud y suma +100 XP (una sola vez por contacto). Entre usuarios reales solo la acepta quien la recibió (403 `not_recipient`) y los dos suman +100 XP |
| DELETE | `/api/me/connections/:id` | Quita la conexión (la XP ganada se conserva). Una solicitud pendiente entre usuarios reales se rechaza o cancela: se borran las dos filas y ambos reciben `connection.removed` |
| GET | `/api/me/attendees` | `?eventId=&limit=50&offset=0` → `{ eventId, attendees: [{ userId, name, initials, headline, industry, interests, connection: { id, status, direction } \| null }], total }`: inscritos al evento que comparten su red, sin uno mismo ni admins; intereses solo con el permiso `interests`; ordenados por intereses en común. 403 `not_registered`, `network_off` o `admin_account` |
| GET | `/api/me/leaderboard` | `?eventId=&scope=event\|connections&limit=50` → `{ eventId, scope, entries: [{ pos, userId, name, initials, xp, level, me }], me: { pos, xp, level }, total }`: ranking por XP global (`users.xp`, `pos` = RANK, empates comparten posición) de los inscritos al evento que comparten su red, sin admins; quien consulta siempre aparece. `scope=connections`: solo tú y tus conexiones aceptadas con usuarios reales inscritas al evento. 403 `not_registered`, `network_off` o `admin_account` |
| GET | `/api/me/network` | `?depth=1\|2&eventId=&limit=60` (máx. 150) → `{ me: { id, graphRole }, nodes: [{ id, kind: "user"\|"contact", name, headline, industry, graphRole, degree: 1\|2, via: [ids] }], edges: [{ a, b }] }`: grafo de la red. 1.er grado = conexiones aceptadas (usuarios por uuid y contactos del catálogo como `c:<id>`); 2.º grado (`depth=2`, por defecto) = conexiones aceptadas de esos usuarios que no son tú ni ya de 1.er grado, con `via` = los de 1.er grado que te conectan. `edges` = todas las conexiones aceptadas entre los nodos incluidos y tú (también 1.º–1.º y 2.º–2.º), una por pareja; tus aristas usan `me.id`. Solo usuarios que comparten su red, sin admins, y cada nodo expone solo nombre, titular, industria y `graphRole` (nunca correo). `limit` acota el total: primero el 1.er grado. `eventId` filtra el primer salto. 403 `network_off` o `admin_account` |
| GET | `/api/me/qr-token` | `?eventId=` → `{ token, expiresAt, ttl, refreshIn }`: token HMAC (`QR_SECRET`) de un solo uso que caduca en `QR_TTL_S` s. 403 sin el permiso `network` |
| POST | `/api/me/connections/scan` | `{ token, context? }`: envía una solicitud pendiente al dueño del QR (sin XP hasta que la acepte). 201 nueva; 200 si ya existía la solicitud o la conexión, o si la otra persona ya te la había pedido (quedan conectados, +100 XP a cada uno). 400 `invalid_qr`/`qr_expired`/`own_qr`, 409 `qr_used`, 429 |
| GET | `/api/me/coffees` | Cafés 1:1 donde participo (`?status=proposed\|accepted\|declined\|done\|cancelled`), con `role`, `connectionId` y `with` |
| POST | `/api/me/coffees` | `{ connectionId, slot (ISO, futuro), place?, eventId? }`. 403 `not_connected`, 409 `coffee_active` |
| PATCH | `/api/me/coffees/:id` | `{ status: "accepted"\|"declined"\|"done"\|"cancelled" }`. Aceptar suma +50 XP a cada participante con cuenta, una vez. 409 `invalid_transition` |
| GET | `/api/me/messages/:connId` | Chat, del más antiguo al más reciente (`?limit=30&before=<nextCursor>`). Marca como leídos los recibidos |
| POST | `/api/me/messages/:connId` | `{ body }` (1–2000 caracteres). 403 `not_connected` |

</details>

<details>
<summary><b>IA y tiempo real</b></summary>

| Método | Ruta | Descripción |
|---|---|---|
| POST | `/api/ai/chat` | AI Concierge. `{ message, history?, save?, eventId?, day?, lang? }` → `{ reply, sources, messageIds }`. La agenda del día (variante de la industria) y los speakers van en el prompt; `sources` lista las sesiones citadas. La pregunta y la respuesta se guardan en el historial (`save: false` para no hacerlo); sin `history`, el contexto sale de ahí (últimos 12 turnos, ≤ 2000 caracteres) |
| GET | `/api/me/concierge` | `?limit=40[&eventId=]` → `{ messages: [{ id, role, content, sources, eventId, at }] }` en orden cronológico (se guardan los últimos 200). `eventId` = solo la conversación de ese evento (vacío = sin evento) |
| POST | `/api/me/concierge` | `{ messages: [{ role, content }] }` (1–40): sube el chat que el navegador tenía sin cuenta. Solo con el historial vacío (409 `history_exists`) |
| DELETE | `/api/me/concierge` | `[?eventId=]` → `{ deleted }`: borra la conversación de un evento («Nueva conversación» del panel) o, sin el parámetro, todo el historial |
| POST | `/api/ai/simulate` | Simulador de networking. `{ contactId \| contactName, message, history?, lang? }` → `{ reply }` en la voz del contacto |
| POST | `/api/ai/dossier` | `{ eventId, lang? }` → `{ dossier }` con `content.generatedBy: "ai"` y `content.paraTi`, a partir de check-ins, conexiones y XP reales |
| GET | `/api/me/stream` | Server-Sent Events del usuario (`connection.request`, `connection.accepted`, `connection.removed`, `message.new`, `coffee.updated`, `notification.new`, `notification.read`) |

</details>

---

## IA (Claude)

- `src/lib/ai.js` usa el SDK oficial `@anthropic-ai/sdk` con `AI_MODEL` (por defecto `claude-opus-5-5`), un solo reintento y `AI_TIMEOUT_MS` por intento. Activa el *server-side fallback* de Anthropic (`fallbacks: "default"`): si el modelo declina por seguridad, la API reintenta con un modelo de respaldo en la misma llamada.
- **Siempre degrada con gracia:** sin `AI_API_KEY`, con el proveedor caído, un timeout o un rechazo, los tres endpoints responden `503 { error: "ai_unavailable" }` y el frontend usa su contenido local. El resto de la API no se ve afectado.
- **Límites:** `AI_RATE_LIMIT` peticiones por usuario y minuto (429 `rate_limited`). `history` admite 12 turnos de hasta 2000 caracteres; `message`, 1000 (600 en el simulador). Exigen sesión y la versión legal vigente.
- **Privacidad:** al proveedor solo va lo que cubren los permisos del usuario (`aiProfile()` en `src/lib/queries.js`): nombre de pila y cargo; industria, seniority y empresa con `industry`; intereses con `interests`; las conexiones del dossier con `network`. Nunca correo, id ni foto. La key no aparece en logs ni en respuestas.

---

## Tiempo real (SSE)

`GET /api/me/stream` mantiene abierta una respuesta `text/event-stream`. Cada evento lleva `id`, `event` (tipo) y `data` (JSON con `at` y el objeto afectado).

```js
// En el navegador: EventSource no envía headers, así que el token va en la query
const es = new EventSource(`${API_URL}/api/me/stream?access_token=${accessToken}`);
es.addEventListener("connection.accepted", (e) => console.log(JSON.parse(e.data)));
```

| Tema | Comportamiento |
|---|---|
| Eventos | `connection.request` y `connection.accepted` (`{ connection }`, con `direction`; entre usuarios reales a las dos partes, cada una con su fila), `connection.removed` (`{ connectionId, peerUserId, reason: "declined"\|"cancelled" }`, a las dos partes), `message.new` (`{ connectionId, message }`, con el `connectionId` de quien lo recibe) y `coffee.updated` (`{ coffeeId, status }`, a los dos participantes) |
| Heartbeat | Un comentario `: ping` cada `SSE_HEARTBEAT_MS` para que proxies y balanceadores no corten la conexión |
| Reanudación | `EventSource` reconecta solo (`retry: 5000`) con `Last-Event-ID`; la API reenvía lo que siga en el buffer (100 eventos por usuario, 5 min). También acepta `?lastEventId=` |
| Token | Se valida al conectar. Al reconectar con uno vencido responde 401 y el cliente abre el stream con uno nuevo. En desarrollo también sirve `?userId=<uuid>` |
| Varias instancias | Con `EVENTS_PG_NOTIFY=true` cada evento sale por `NOTIFY knet_events` y todas las instancias lo reciben con `LISTEN` |

> [!NOTE]
> **¿Por qué no WebSockets?** SSE alcanza mientras el tiempo real sea solo servidor → cliente (las acciones siguen por REST). Si hace falta un canal bidireccional (p. ej. «escribiendo…» en el chat), se puede migrar reutilizando el mismo bus.

---

## Modelo de dominio / Entidades del sistema

Las entidades de negocio de KNET y sus relaciones, tal como están hoy en `db/migrations/` (`001`–`012`). Es una vista de dominio: muestra los atributos principales y deja fuera las tablas de autenticación, cumplimiento, cafés y chat (están en [Modelo de datos](#modelo-de-datos)).

```mermaid
erDiagram
    User |o--o{ Event : "crea (owner_id)"
    User ||--o{ Registration : "se inscribe"
    Event ||--o{ Registration : "tiene inscritos"
    Event ||--o{ EventDay : "dura"
    EventDay ||--o{ Session : "agenda del dia"
    Event ||--o{ Speaker : "presenta"
    Speaker |o..o{ Session : "por nombre"
    User ||--o{ CheckIn : "registra"
    Event ||--o{ CheckIn : "en el evento"
    Session ||..o{ CheckIn : "por session_code"
    User ||--o{ SessionQuestion : "pregunta"
    Event ||--o{ SessionQuestion : "en el evento"
    Session ||..o{ SessionQuestion : "por session_code"
    User ||--o{ Connection : "user_id"
    User |o--o{ Connection : "peer_user_id"
    Contact |o--o{ Connection : "contact_id"
    Event |o--o{ Connection : "event_id"
    User ||--o{ Dossier : "genera"
    Event ||--o{ Dossier : "resume"
    Event |o--o{ Mission : "kind event"
    User ||--o{ MissionProgress : "completa"
    Mission ||--o{ MissionProgress : "completada por"

    User {
        uuid id PK
        text email UK
        text name
        text role "cargo"
        text company
        text industry FK
        text account_role "attendee, organizer o admin"
        text graph_role "client, expert, speaker, partner o NULL"
        integer xp "total de xp_ledger"
        jsonb avatar
        text linkedin_sub UK
        text legal_version
        timestamptz email_verified_at
    }
    Event {
        text id PK "bog, med, and..."
        text name
        text kind "real, demo o exclusive"
        text city
        text venue_name
        smallint min_level "1 a 5"
        integer capacity
        uuid owner_id FK "NULL en el catalogo"
        text status "draft o published"
        jsonb info
        jsonb venue "recinto 3D"
    }
    Registration {
        uuid user_id PK, FK
        text event_id PK, FK
        timestamptz created_at
    }
    EventDay {
        text event_id PK, FK
        smallint day_index PK
        date date
    }
    Session {
        integer id PK
        text code "evento:dia:slot"
        text event_id FK
        smallint day_index FK
        smallint slot
        text start_time "HH:MM"
        text kind
        text title
        text room
        text speaker "nombre del ponente"
        text industry FK "NULL = generica"
    }
    Speaker {
        integer id PK
        text event_id FK
        text name "unico por evento"
        text role
        text org
        text talk
        text bio
    }
    CheckIn {
        bigint id PK
        uuid user_id FK
        text event_id FK
        text session_code "unico por usuario"
        text method "qr, nfc o manual"
        text totem_id "si fue por NFC"
        timestamptz created_at
    }
    SessionQuestion {
        bigint id PK
        uuid user_id FK
        text event_id FK
        text session_code
        text text "3 a 500 caracteres"
        timestamptz created_at
    }
    Contact {
        integer id PK
        text name UK
        text headline
        text industry FK
        smallint affinity "0 a 100"
    }
    Connection {
        bigint id PK
        uuid user_id FK
        integer contact_id FK "o peer_user_id"
        uuid peer_user_id FK "o contact_id"
        uuid requested_by FK
        text status "pending o accepted"
        text source "request, match o qr"
        text event_id FK
        timestamptz accepted_at
    }
    Dossier {
        bigint id PK
        uuid user_id FK
        text event_id FK
        jsonb content "ideas, plan de 30 dias, notas"
        timestamptz generated_at
    }
    Mission {
        text code PK
        text kind "industry, common, group o event"
        text industry FK "solo kind industry"
        text event_id FK "solo kind event"
        text title
        integer xp
        jsonb goal "objetivo verificable"
    }
    MissionProgress {
        uuid user_id PK, FK
        text mission_code PK, FK
        timestamptz completed_at
    }
```

| Entidad | Tabla | Notas |
|---|---|---|
| User | `users` | `account_role` da acceso al panel de admin; `xp` es el total en caché de `xp_ledger`. |
| Event | `events` | Los del catálogo no tienen `owner_id`; los creados en el panel tienen dueño y `status`. |
| Registration | `registrations` | Inscripción de un usuario a un evento (clave `user_id` + `event_id`). |
| EventDay / Session | `event_days` / `sessions` | Una sesión pertenece a un día del evento. `code` = `evento:día:slot`; puede haber variantes por `industry` con el mismo código. |
| Speaker | `speakers` | Ponente de un evento. `sessions.speaker` guarda su nombre (texto), no una FK. |
| CheckIn | `checkins` | Uno por usuario y sesión; `method` `qr`, `nfc` (con `totem_id`) o `manual`. |
| SessionQuestion | `session_questions` | Pregunta de un asistente en una sesión, sin ligar a un speaker. |
| Contact | `contacts` | Personas del catálogo (matches) que todavía no son usuarios. |
| Connection | `connections` | Apunta a un `Contact` **o** a otro `User` (`peer_user_id`), nunca a ambos. Entre usuarios reales hay dos filas espejo y `requested_by` dice quién la pidió. |
| Dossier | `dossiers` | Uno por usuario y evento, generado con IA. |
| Mission / MissionProgress | `missions` / `mission_progress` | `goal` es el objetivo verificable; `mission_progress` es el completado por usuario. La XP queda además en `xp_ledger`, sin duplicados. |

Las líneas continuas son claves foráneas. Las punteadas son vínculos lógicos sin FK: `checkins` y `session_questions` apuntan a la sesión por `session_code`, y `sessions.speaker` al ponente por nombre.

---

## Modelo de datos

Doce migraciones en `db/migrations/`: `001_init`, `002_user_erasure`, `003_auth`, `004_coffees_messages`, `005_qr_nfc`, `006_roles`, `007_connection_requests`, `008_graph_role`, `009_user_photos`, `010_capacity_surveys_topics`, `011_email_ai_compliance` y `012_mission_goals_questions`.

```mermaid
erDiagram
    users ||--o{ user_scopes : permisos
    users ||--o{ consents : "cadena SHA-256"
    users ||--o{ refresh_tokens : sesiones
    users ||--o{ registrations : inscripciones
    users ||--o{ checkins : asistencia
    users ||--o{ mission_progress : misiones
    users ||--o{ xp_ledger : XP
    users ||--o{ connections : red
    users ||--o{ dossiers : dossier
    events ||--o{ event_days : dias
    events ||--o{ speakers : speakers
    events ||--o{ sessions : agenda
    connections ||--o{ coffees : cafes
    connections ||--o{ messages : chat
    contacts ||--o{ connections : catalogo
```

| Grupo | Tablas |
|---|---|
| **Perfil** | `users` (con `password_hash`, `linkedin_sub`, `legal_version`, `email_verified_at`, `photo_url` (LinkedIn), `photo_at` (cuándo se subió la foto; NULL = sin foto), `avatar` (jsonb, ver `PATCH /api/me`), `account_role`: `attendee`\|`organizer`\|`admin`, y `graph_role`: rol «Soy» del grafo, `client`\|`expert`\|`speaker`\|`partner` o NULL; `role` es el cargo del perfil), `user_photos` (foto subida: `bytea` ≤ 40 KB, WebP/JPEG; ~1 000 fotos ≈ 25–40 MB, cabe en el plan gratuito sin almacenamiento externo), `user_scopes` (permisos MCP) y `consents` (cadena SHA-256, solo inserción) |
| **Sesiones** | `refresh_tokens` (SHA-256 del token y familia de rotación), `oauth_states` (state de LinkedIn, un solo uso) `auth_handoffs` (código de canje) y `email_tokens` (SHA-256 de los enlaces de verificación y recuperación, un solo uso) |
| **Panel** | `concierge_messages` (historial del AI Concierge), `notifications` (centro de notificaciones, `client_id` único por usuario) y `avatar_rewards` (marcos y estilos reclamados) |
| **Cumplimiento** | `consent_purges` (auditoría de las purgas, solo inserción) |
| **Catálogo** | `industries`, `events` (`owner_id` y `status` `draft`\|`published` para los creados en el panel), `event_days`, `speakers` y `sessions` (`code` = `evento:día:slot`, como en el frontend; `speaker` = ponente) |
| **Progreso** | `registrations`, `checkins` (con `totem_id` si fue por NFC), `missions` (`kind: "event"` + `event_id` para las de un evento; `goal` = objetivo verificable), `mission_progress`, `session_questions` y `xp_ledger` (cada XP queda registrado y no se puede sumar dos veces; `users.xp` guarda el total) |
| **Red** | `contacts` (matches por industria y asistentes de `SUMMIT_POOL`) y `connections`, que apuntan a un contacto (`contact_id`) o a otro usuario (`peer_user_id`); entre usuarios reales hay dos filas espejo |
| **Cafés y chat** | `coffees` (`invitee_id` NULL si el invitado es del catálogo) y `messages` (un hilo entre usuarios reales reúne las dos filas espejo) |
| **QR/NFC** | `qr_nonces`: cada token QR se usa una vez y se purga al caducar |
| **Dossier** | `dossiers` (contenido `jsonb` por usuario y evento) |

**Notas de diseño**

- **Seed:** `db/data/` es una copia de `src/data/` del frontend (`events`, `gamification`, `industries`, `privacy`, `venues`). Si el frontend los cambia, cópialos aquí y corre `npm run db:seed`. Los datos ficticios de prueba viven aparte, en `db/fixtures/demo.js` (solo `db:seed:demo`).
- **Agenda:** el día 1 del evento principal (`MAIN_EV`, hoy `and`) tiene la agenda curada de cada industria (`IND[*].agenda`). Las demás sesiones se siembran por industria con `generateAgenda()` (`src/lib/agenda.js`), port de `sessionsFor()`: mismos códigos, títulos, horas, salas y `why`. Hay además una variante genérica (`industry` NULL) para usuarios sin industria. `npm run parity` verifica que coincidan.
- **Consentimientos:** el frontend envía cada evento a `POST /api/me/consents` (`details` lleva el registro local con su `idLocal` y `hashLocal`). Si la API no responde, queda pendiente en el navegador y se reenvía en orden. La cadena del servidor es propia, independiente de la del navegador.
- **Supresión y retención:** `DELETE /api/me` borra el usuario y el resto cae por `ON DELETE CASCADE`. `consents.user_id` pasa a `NULL` (el trigger de solo inserción permite únicamente ese cambio) y `consents.subject_id` conserva el UUID, que es el que entra en el hash, así que la cadena sigue siendo verificable. El registro queda **desvinculado, no anonimizado**: es la prueba de la autorización (Ley 1581, art. 17) durante el periodo de retención.
- **Purga controlada:** vencida la retención (`CONSENT_RETENTION_DAYS`), `POST /api/admin/consents/purge` o `npm run consents:purge -- --execute --reason "…"` borran las cadenas **completas** de titulares cuyo registro entero está desvinculado y es anterior al corte. En la misma transacción se inserta primero la fila de `consent_purges` y después se borra. El trigger de solo inserción no se desactiva: solo deja borrar filas desvinculadas del titular que la transacción autorizó con `set_config('knet.consent_purge', <subject_id>, true)`; cualquier otro `DELETE` sigue fallando.
- **Correo:** los enlaces llevan el token en el fragmento (`#verify=`, `#reset=`), que el navegador no envía a ningún servidor ni aparece en los logs. Si LinkedIn entrega un correo verificado que coincide con una cuenta con contraseña y correo **sin verificar**, se vincula, pero se le quita la contraseña y se cierran sus sesiones: así nadie puede registrar de antemano el correo de otra persona y quedarse con acceso a su cuenta.
- **Niveles:** `floor(xp / 500) + 1`, con 5 como máximo (`src/lib/levels.js`), igual que el frontend.
- **Cambios de esquema:** agrega `db/migrations/013_<descripcion>.sql` (o el siguiente número). Nunca edites una migración ya aplicada, y escríbelas **aditivas**: en producción la API nueva y la migración se despliegan a la vez.

---

## Pruebas y CI

| Qué | Dónde | Cuándo |
|---|---|---|
| Smoke de todos los endpoints | `scripts/smoke.js` | Local (`npm run smoke`) y CI |
| IA con proveedor simulado | `scripts/ai-mock.js` | Local y CI |
| OAuth de LinkedIn simulado | `scripts/linkedin-mock.js` | Local y CI |
| SSE (memoria y LISTEN/NOTIFY) | `scripts/stream-test.js` | Local y CI |
| Verificación de correo y recuperación de contraseña | `scripts/email-test.js` | Local y CI |
| Registro de consentimientos del Responsable y purga | `scripts/compliance-test.js` | Local y CI |
| Paridad de la agenda con el frontend | `scripts/agenda-parity.js` | Local (`npm run parity`) |
| Imagen Docker: migra y responde `/health` | job `docker` de `ci.yml` | CI |

**CI** (`.github/workflows/ci.yml`, en cada PR y en cada push a `main`): instala, migra y carga el seed contra un PostgreSQL de servicio, arranca la API y corre `smoke`, `test:ai`, `test:linkedin`, `test:email`, `test:compliance` y `test:stream` (también con LISTEN/NOTIFY). Otro job construye la imagen y comprueba que migra y responde 200 en `/health`. El frontend tiene además una suite E2E contra este backend (`npm run e2e:real`).

---

## Despliegue

### Producción actual: Vercel + Neon

```mermaid
flowchart LR
    PR[Pull request] -->|preview| V[Vercel]
    M[Merge a main] --> V2[Vercel<br/>producción]
    M -->|si cambia db/**| GA[GitHub Action<br/>db-migrate.yml]
    GA -->|db:migrate + db:seed| N[(Neon)]
    V2 --> N
```

- **API:** https://knet-backend.vercel.app (proyecto `knet-backend`). `api/index.js` exporta la app de Express como Vercel Function y `vercel.json` reescribe todas las rutas hacia ella; `.vercelignore` evita subir `.env*`.
- **Base de datos:** Neon (`knet-db`, región `iad1`), conectada con la integración de Vercel, que define `DATABASE_URL` y `DATABASE_URL_UNPOOLED`.
- **Deploys:** el repositorio está conectado a Vercel. Cada push a `main` despliega producción y cada PR tiene su preview. A mano: `npx vercel deploy --prod`.
- **Migraciones:** Vercel no las aplica. Las corre `.github/workflows/db-migrate.yml` en cada push a `main` que toque `db/**` (o `src/lib/agenda.js`): `npm run db:migrate` y luego `npm run db:seed` contra Neon, con el secreto `NEON_DATABASE_URL_UNPOOLED` (= `DATABASE_URL_UNPOOLED` de Vercel). También se lanza a mano desde Actions (*Run workflow*).
- **Variables en Vercel:** `JWT_SECRET`, `AI_API_KEY`, `LINKEDIN_CLIENT_SECRET`, `QR_SECRET` y `TOTEM_SECRET` (sensibles), `TRUST_PROXY=1`, `LEGAL_VERSION`, `CORS_ORIGIN=https://knet-frontend.vercel.app`, `LINKEDIN_CLIENT_ID`, `LINKEDIN_REDIRECT_URI` y el resto de valores de `.env.example`.
- **Correo (MVP):** `EMAIL_PROVIDER=resend` con `RESEND_API_KEY` (sensible) y `EMAIL_FROM` = `onboarding@resend.dev`, el remitente de pruebas de [Resend](https://resend.com). Sin un dominio verificado, Resend solo entrega a la dirección dueña de la cuenta de Resend, así que **en producción los correos de verificación y recuperación solo le llegan al equipo**; para el resto de destinatarios Resend rechaza el envío (el registro y el inicio de sesión funcionan igual). Es una decisión del MVP: no compramos un dominio. Para abrirlo a todos basta con verificar un dominio propio en Resend (registros DKIM/SPF/MX en su DNS) y cambiar `EMAIL_FROM` en Vercel, sin tocar código.
- **Límites:** `/api/me/stream` se corta a los 300 s y el cliente reconecta con `Last-Event-ID`. El bus de eventos y los rate limits viven en memoria por instancia.

### Contenedor (cualquier otra plataforma)

Imagen multi-stage (Node 22 Alpine, usuario `node` sin privilegios, solo dependencias de producción):

```bash
docker build -t knet-api .
docker run -p 4000:4000 --env-file .env.production knet-api
```

- Al arrancar aplica las migraciones pendientes (`docker-entrypoint.sh`). Para correrlas en un job previo, define `RUN_MIGRATIONS=false`.
- Healthcheck: `GET /health` (200 con la base arriba, 503 si no).
- Mínimo en producción: `NODE_ENV=production`, `DATABASE_URL` con SSL (`?sslmode=require` y `DATABASE_SSL`), `CORS_ORIGIN` con el dominio del frontend, `JWT_SECRET`, `TRUST_PROXY=1` detrás del balanceador y, si se usan, las de LinkedIn, IA y tótems. `LINKEDIN_REDIRECT_URI` debe apuntar al dominio público de la API.
- El frontend se construye con `VITE_API_URL` = URL pública de la API, y ese origen va en `CORS_ORIGIN`.
- Sirve en Render, Railway, Fly.io, Cloud Run, Azure Container Apps… con un PostgreSQL 16 gestionado.

---

## Equipo

| | Integrante | Rol | Enlaces |
|---|---|---|---|
| <img src="https://raw.githubusercontent.com/KNET-Team-Acc/knet-frontend/main/src/assets/team/anderssonprogramming.webp" width="56"> | **Andersson David Sánchez Méndez** | Custom Software Engineering New Associate · Arquitectura de IA & Backend | [GitHub](https://github.com/AnderssonProgramming) · [LinkedIn](https://www.linkedin.com/in/anderssonsm/) |
| <img src="https://raw.githubusercontent.com/KNET-Team-Acc/knet-frontend/main/src/assets/team/killerzeus666.webp" width="56"> | **Katheryn Sofia Guasca Chavarro** | Infra Managed Service New Associate · Infraestructura, DevOps & Cloud | [GitHub](https://github.com/Killerzeus666) · [LinkedIn](https://www.linkedin.com/in/katheryn-sof%C3%ADa-guasca-chavarro-73a93b35a/) |
| <img src="https://raw.githubusercontent.com/KNET-Team-Acc/knet-frontend/main/src/assets/team/pbclaro96.webp" width="56"> | **Paola de Jesús Barros Claro** | Infra Managed Service New Associate · Frontend, Gamificación & Integración | [GitHub](https://github.com/pbclaro96) · [LinkedIn](https://www.linkedin.com/in/paola-de-jes%C3%BAs-barros/) |

---

## Licencia

Código bajo licencia [MIT](LICENSE) © 2026 KNET Team.

<p align="center"><sub>© 2026 Equipo KNET · API de KNET</sub></p>
