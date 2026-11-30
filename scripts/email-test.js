/**
 * Prueba de la verificación de correo y la recuperación de contraseña sin enviar correos: levanta la app en un
 * puerto libre y reemplaza el proveedor con setTransport() para leer el enlace. Verifica tokens de un solo uso,
 * que no se revele si una cuenta existe, la revocación de sesiones al cambiar la contraseña, la defensa contra el
 * «pre-registro» al vincular LinkedIn y que ningún token ni correo aparezca en los logs.
 * Uso: npm run test:email   (necesita la base de datos; no necesita la API en marcha)
 */
process.env.EMAIL_RATE_LIMIT = "12";
process.env.LINKEDIN_CLIENT_ID ||= "mock-client";
process.env.LINKEDIN_CLIENT_SECRET ||= "mock-secret";

const { createApp } = await import("../src/app.js");
const { config } = await import("../src/config.js");
const { pool } = await import("../src/db.js");
const { setTransport } = await import("../src/lib/mailer.js");

const logs = [];
const orig = { log: console.log, error: console.error };
console.error = (...a) => { logs.push(a.join(" ")); };
const say = (...a) => orig.log(...a);

const inbox = [];
setTransport(async (mail) => { inbox.push(mail); });
const tokenOf = (mail) => decodeURIComponent(/#(?:verify|reset)=([^&\s"]+)/.exec(mail.link)[1]);

// LinkedIn simulado: devuelve el correo verificado que indique `liEmail`
let liEmail = null;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.startsWith("https://www.linkedin.com/oauth/v2/accessToken")) return new Response(JSON.stringify({ access_token: "mock", expires_in: 3600 }), { status: 200 });
  if (u.startsWith("https://api.linkedin.com/v2/userinfo")) return new Response(JSON.stringify({ sub: `mail-sub-${Date.now()}`, name: "Dueña Real", email: liEmail, email_verified: true }), { status: 200 });
  return realFetch(url, init);
};

const server = createApp().listen(0);
const BASE = `http://127.0.0.1:${server.address().port}`;
let failed = 0;
const ok = (cond, label) => { say(`${cond ? "✓" : "✗"} ${label}`); if (!cond) failed++; };
async function call(method, path, body, token) {
  const r = await realFetch(BASE + path, {
    method, redirect: "manual",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => null), headers: r.headers };
}
const stamp = Date.now();
const mailA = `correo.a.${stamp}@knet.test`;
const mailB = `correo.b.${stamp}@knet.test`;
const mailC = `correo.c.${stamp}@knet.test`;
const register = (email) => call("POST", "/api/auth/register", { email, password: "clave-segura-1", name: "Prueba Correo", acceptLegal: true, legalVersion: config.legalVersion });
const cleanup = [];

try {
  const prov = await call("GET", "/api/auth/providers");
  ok(prov.json.email === true, "providers anuncia el correo");

  // ── Verificación ──
  const a = await register(mailA);
  cleanup.push(a.json?.accessToken);
  const vmail = inbox.at(-1);
  ok(a.status === 201 && a.json.verificationSent === true && a.json.user.emailVerified === false, "registro envía la verificación y la cuenta nace sin verificar");
  ok(vmail?.kind === "verify" && vmail.to === mailA && /\/#verify=/.test(vmail.link), "el enlace apunta al frontend con #verify= (el token no va a los logs del servidor)");
  ok((await call("POST", "/api/auth/verify", { token: "x".repeat(43) })).status === 400, "token inventado → 400");
  const v = await call("POST", "/api/auth/verify", { token: tokenOf(vmail) });
  ok(v.status === 200 && v.json.verified && v.json.user.emailVerified, "verificar confirma el correo");
  ok((await call("POST", "/api/auth/verify", { token: tokenOf(vmail) })).status === 400, "el enlace de verificación es de un solo uso");
  const again = await call("POST", "/api/auth/verify/resend", {}, a.json.accessToken);
  ok(again.status === 200 && again.json.alreadyVerified, "reenviar con el correo ya verificado no envía nada");
  const { rows: [{ n: plain }] } = await pool.query("SELECT count(*)::int AS n FROM email_tokens WHERE token_hash = $1", [tokenOf(vmail)]);
  ok(plain === 0, "la base guarda el SHA-256, no el token");

  const b = await register(mailB);
  cleanup.push(b.json?.accessToken);
  ok((await call("POST", "/api/auth/verify/resend", {}, b.json.accessToken)).status === 429, "reenviar a los pocos segundos → 429");
  ok([400, 401].includes((await call("POST", "/api/auth/verify/resend", {})).status), "reenviar sin sesión (o con el demo) no envía nada");
  await pool.query("UPDATE email_tokens SET created_at = now() - interval '2 minutes' WHERE user_id = $1", [b.json.user.id]);
  const firstB = inbox.filter((m) => m.to === mailB).at(-1);
  const re = await call("POST", "/api/auth/verify/resend", {}, b.json.accessToken);
  ok(re.status === 202 && inbox.at(-1).to === mailB, "reenviar después de un minuto envía otro enlace");
  ok((await call("POST", "/api/auth/verify", { token: tokenOf(firstB) })).status === 400, "el enlace anterior deja de servir");

  // ── Recuperación de contraseña ──
  const before = inbox.length;
  const unknown = await call("POST", "/api/auth/forgot", { email: `nadie.${stamp}@knet.test` });
  ok(unknown.status === 202 && inbox.length === before, "forgot de un correo sin cuenta → 202 y no envía nada");
  const fa = await call("POST", "/api/auth/forgot", { email: mailA.toUpperCase() });
  const rmail = inbox.at(-1);
  ok(fa.status === 202 && JSON.stringify(fa.json) === JSON.stringify(unknown.json) && rmail.kind === "reset" && rmail.to === mailA, "forgot de una cuenta → la misma respuesta y un correo de reset");
  await call("POST", "/api/auth/forgot", { email: mailA });
  ok(inbox.at(-1) === rmail, "pedirlo dos veces seguidas no envía otro correo");
  ok((await call("POST", "/api/auth/reset", { token: tokenOf(rmail), password: "corta" })).status === 400, "contraseña de menos de 8 → 400");
  const reset = await call("POST", "/api/auth/reset", { token: tokenOf(rmail), password: "clave-nueva-2" });
  ok(reset.status === 200 && reset.json.reset, "reset cambia la contraseña");
  ok((await call("POST", "/api/auth/reset", { token: tokenOf(rmail), password: "clave-nueva-3" })).status === 400, "el enlace de reset es de un solo uso");
  ok((await call("POST", "/api/auth/refresh", { refreshToken: a.json.refreshToken })).status === 401, "las sesiones abiertas quedan revocadas");
  ok((await call("POST", "/api/auth/login", { email: mailA, password: "clave-segura-1" })).status === 401, "la contraseña anterior ya no sirve");
  const la = await call("POST", "/api/auth/login", { email: mailA, password: "clave-nueva-2" });
  ok(la.status === 200, "login con la contraseña nueva");
  cleanup[0] = la.json.accessToken;

  // ── Pre-registro + LinkedIn ──
  const c = await register(mailC); // alguien registra un correo ajeno y no lo verifica
  liEmail = mailC;
  const start = await call("GET", `/api/auth/linkedin?legalVersion=${config.legalVersion}&returnTo=${encodeURIComponent("http://localhost:5173/")}`);
  const state = new URL(start.headers.get("location")).searchParams.get("state");
  const cb = await call("GET", `/api/auth/linkedin/callback?code=mock-code&state=${state}`);
  const code = new URL(cb.headers.get("location")).searchParams.get("knet_auth");
  const ex = await call("POST", "/api/auth/exchange", { code });
  cleanup.push(ex.json?.accessToken);
  ok(ex.status === 200 && ex.json.user.id === c.json.user.id && ex.json.user.emailVerified, "LinkedIn con ese correo verificado vincula la cuenta");
  ok((await call("POST", "/api/auth/login", { email: mailC, password: "clave-segura-1" })).status === 401, "la contraseña del pre-registro deja de servir");
  ok((await call("POST", "/api/auth/refresh", { refreshToken: c.json.refreshToken })).status === 401, "y sus sesiones quedan revocadas");

  // ── Rate limit por IP ──
  let limited = false;
  for (let i = 0; i < 14 && !limited; i++) limited = (await call("POST", "/api/auth/forgot", { email: `x${i}.${stamp}@knet.test` })).status === 429;
  ok(limited, "superar EMAIL_RATE_LIMIT por IP → 429");

  const all = JSON.stringify(logs);
  ok(inbox.every((m) => !all.includes(tokenOf(m))) && ![mailA, mailB, mailC].some((m) => all.includes(m)), "ningún token ni correo aparece en los logs");
} finally {
  for (const t of cleanup.filter(Boolean)) await call("DELETE", "/api/me", undefined, t).catch(() => {});
  console.error = orig.error;
  server.close();
  await pool.end();
}
say(failed ? `\n${failed} prueba(s) fallaron` : "\nCorreo OK");
process.exit(failed ? 1 : 0);
