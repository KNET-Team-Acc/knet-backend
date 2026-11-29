/**
 * Correo transaccional (verificación y recuperación de contraseña).
 *
 * Proveedores (EMAIL_PROVIDER):
 *  - resend: API HTTP de Resend (https://resend.com), sin SDK: un POST a /emails con RESEND_API_KEY.
 *  - log:    desarrollo. Solo registra que se envió un correo de cierto tipo; nunca el destinatario ni el enlace.
 *  - none:   sin correo. emailEnabled() = false y las rutas responden 503 email_unavailable.
 *
 * Las pruebas cambian el transporte con setTransport() para leer el enlace sin que salga a ningún log.
 * Nunca se registran tokens, enlaces, correos ni la key: los errores solo dicen el estado HTTP.
 */
import { config } from "../config.js";

const TIMEOUT_MS = 8000;
let transport = null; // (mail) => Promise<void>; lo fija setTransport() en las pruebas

export const emailEnabled = () => !!transport || config.email.provider === "log"
  || (config.email.provider === "resend" && !!config.email.resendApiKey);

/** Solo para pruebas: reemplaza el proveedor (null = vuelve al configurado) */
export function setTransport(fn) { transport = fn; }

async function sendResend(mail) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${config.email.resendApiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: config.email.from, to: [mail.to], subject: mail.subject, html: mail.html, text: mail.text }),
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error(`el proveedor de correo respondió ${r.status}`);
  } finally {
    clearTimeout(timer);
  }
}

/** Envía un correo. Lanza si el proveedor falla (el llamador decide si responde error o lo calla). */
export async function sendMail(mail) {
  if (transport) return transport(mail);
  if (config.email.provider === "resend") return sendResend(mail);
  if (config.email.provider === "log") { console.log(`[correo] ${mail.kind} enviado (proveedor log: el enlace no se registra)`); return; }
  throw new Error("Correo no configurado");
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function layout({ title, intro, cta, link, outro }) {
  const html = `<!doctype html><html lang="es"><body style="margin:0;background:#0A0710;font-family:Segoe UI,Arial,sans-serif;color:#EDE9F6">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#15101F;border:1px solid #2A2140;border-radius:16px">
<tr><td style="padding:28px 28px 8px"><div style="font-weight:800;font-size:22px;letter-spacing:.5px;color:#BE82FF">KNET</div></td></tr>
<tr><td style="padding:8px 28px"><h1 style="margin:0 0 12px;font-size:20px;color:#FFFFFF">${esc(title)}</h1>
<p style="margin:0 0 20px;line-height:1.55;color:#CFC8E0">${esc(intro)}</p>
<a href="${esc(link)}" style="display:inline-block;background:#A100FF;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${esc(cta)}</a>
<p style="margin:20px 0 0;font-size:13px;line-height:1.5;color:#9A90B5">${esc(outro)}</p>
<p style="margin:12px 0 24px;font-size:12px;word-break:break-all;color:#7D7397">${esc(link)}</p></td></tr>
</table></td></tr></table></body></html>`;
  const text = `${title}\n\n${intro}\n\n${cta}: ${link}\n\n${outro}`;
  return { html, text };
}

const hours = (ms) => Math.round(ms / 3_600_000);
const minutes = (ms) => Math.round(ms / 60_000);

/** Correo con el enlace para confirmar la dirección */
export function verifyEmail(to, name, token) {
  const link = `${config.email.appUrl}/#verify=${encodeURIComponent(token)}`;
  return {
    kind: "verify", to, subject: "Confirma tu correo en KNET", link,
    ...layout({
      title: `Hola, ${String(name || "").split(" ")[0] || "asistente"}: confirma tu correo`,
      intro: "Confirma que esta dirección es tuya para proteger tu cuenta de KNET y poder recuperarla si olvidas la contraseña.",
      cta: "Confirmar mi correo", link,
      outro: `El enlace caduca en ${hours(config.email.verifyTtlMs)} h y solo sirve una vez. Si no creaste una cuenta en KNET, ignora este mensaje.`,
    }),
  };
}

/** Correo con el enlace para elegir una contraseña nueva */
export function resetEmail(to, name, token) {
  const link = `${config.email.appUrl}/#reset=${encodeURIComponent(token)}`;
  return {
    kind: "reset", to, subject: "Restablece tu contraseña de KNET", link,
    ...layout({
      title: `Hola, ${String(name || "").split(" ")[0] || "asistente"}: restablece tu contraseña`,
      intro: "Recibimos una solicitud para cambiar la contraseña de tu cuenta de KNET. Al cambiarla se cierran todas tus sesiones abiertas.",
      cta: "Elegir una contraseña nueva", link,
      outro: `El enlace caduca en ${minutes(config.email.resetTtlMs)} min y solo sirve una vez. Si no lo pediste, ignora este mensaje: tu contraseña no cambia.`,
    }),
  };
}
