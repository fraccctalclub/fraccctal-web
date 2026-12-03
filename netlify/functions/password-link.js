// "¿Primera vez o has olvidado tu contraseña?" de la zona de socixs: manda un
// correo con un enlace de un solo uso que deja a la socix dentro de su espacio,
// con la sesión iniciada y el formulario para crear su contraseña a la vista.
//
// Es el único paso que pasa por el correo, y tiene que ser así: si se pudiera
// poner contraseña sin demostrar que el email es tuyo, cualquiera que conozca
// el email de una socix podría entrar en su cuenta (y, por ejemplo, darla de
// baja).
//
// El enlace lleva a preventa.html?contrasena=1&token_hash=..., y es la propia
// página la que canjea el token (supabase.auth.verifyOtp). Así no depende de
// la lista de redirecciones de Supabase, y los antivirus de correo que abren
// los enlaces para revisarlos no lo gastan (no ejecutan el JS de la página).
//
// Variables de entorno: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY

const { sendEmail } = require("./lib/send-email");

const SITE_URL = "https://fraccctal.com";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

async function esSociaActiva(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) {
  const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` };
  const resultados = await Promise.all(
    ["founders", "members"].map(async (tabla) => {
      const res = await fetch(
        `${SUPABASE_URL}/rest/v1/${tabla}?select=id&status=eq.active&email=eq.${encodeURIComponent(email)}`,
        { headers }
      );
      return res.ok && (await res.json()).length > 0;
    })
  );
  return resultados.some(Boolean);
}

function correoHtml(enlace) {
  return `
    <p>¡Hola!</p>
    <p>Para crear tu contraseña de Fraccctal, o cambiarla si la has olvidado, pulsa aquí:</p>
    <p><a href="${enlace}" style="display:inline-block; background:#17160f; color:#EDEAE1; padding:12px 22px; border-radius:999px; text-decoration:none">Crear mi contraseña</a></p>
    <p>Te llevará a tu espacio de socixs, donde podrás escribirla. A partir de ahí entras con tu email y tu contraseña, sin pasar por el correo.</p>
    <p style="color:#57554a; font-size:0.9rem">Por seguridad, el enlace sirve una sola vez y caduca pronto. Si no lo has pedido tú, ignora este correo: tu cuenta sigue igual.</p>
    <p>Irina y Nat<br>Fraccctal</p>
  `;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Método no permitido" });

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY || !RESEND_API_KEY) return json(500, { error: "Falta configuración" });

  let email;
  try {
    ({ email } = JSON.parse(event.body || "{}"));
  } catch {
    return json(400, { error: "Body inválido" });
  }
  email = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!EMAIL_RE.test(email)) return json(400, { error: "Email inválido" });

  if (!(await esSociaActiva(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY))) {
    return json(200, { error: "no_es_socia" });
  }

  // Enlace de acceso de un solo uso. Si la socix todavía no tiene cuenta de
  // acceso (nunca entró), Supabase la crea en este momento.
  const linkRes = await fetch(`${SUPABASE_URL}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ type: "magiclink", email }),
  });
  const linkData = await linkRes.json().catch(() => ({}));
  const tokenHash = linkData.properties?.hashed_token || linkData.hashed_token;
  if (!linkRes.ok || !tokenHash) {
    console.error("password-link: generate_link falló", linkRes.status, linkData.msg || linkData.message || "");
    return json(500, { error: "fallo" });
  }

  const enlace = `${SITE_URL}/preventa.html?contrasena=1&token_hash=${encodeURIComponent(tokenHash)}`;
  try {
    const res = await sendEmail(RESEND_API_KEY, {
      to: email,
      subject: "Crea tu contraseña de Fraccctal",
      html: correoHtml(enlace),
      kind: "contrasena",
    });
    if (!res.ok) return json(500, { error: "fallo" });
  } catch {
    return json(500, { error: "fallo" });
  }
  return json(200, { ok: true });
};
