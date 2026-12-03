// Success URL del checkout de entradas (create-event-checkout.js). Si quien
// compró es socix (o se hizo socix en el mismo pago), la deja dentro de su
// espacio (preventa.html) con la sesión iniciada y la entrada nueva destacada
// en "Mis entradas", sin pasar por el correo. Si no es socix (venta general),
// vuelve a la ficha del encuentro como siempre (?compra=ok).
//
// La sesión se crea con un token de un solo uso (generate_link) que la propia
// página canjea; viaja en la URL como ?token_hash=..., igual que el enlace del
// correo de "crea tu contraseña" (password-link.js).
//
// Variables de entorno: STRIPE_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

const { getEvent } = require("./lib/events");

const SITE_URL = "https://fraccctal.com";
// Solo se entra así justo después de pagar: pasado este rato, el enlace de
// vuelta (que queda en el historial del navegador) ya no inicia sesión.
const VENTANA_MS = 2 * 60 * 60 * 1000;

const redirigir = (url) => ({ statusCode: 302, headers: { Location: url, "Cache-Control": "no-store" }, body: "" });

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

exports.handler = async (event) => {
  const { STRIPE_SECRET_KEY, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
  const sessionId = event.queryStringParameters?.session_id || "";
  if (!/^cs_[A-Za-z0-9_]+$/.test(sessionId)) return redirigir(`${SITE_URL}/encuentros`);

  let session;
  try {
    const res = await fetch(`https://api.stripe.com/v1/checkout/sessions/${sessionId}`, {
      headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` },
    });
    session = await res.json();
    if (!res.ok) return redirigir(`${SITE_URL}/encuentros`);
  } catch {
    return redirigir(`${SITE_URL}/encuentros`);
  }

  const eventId = session.metadata?.event_id || "";
  const tier = session.metadata?.ticket_tier || "";
  const alta = ["event_founder", "event_member"].includes(session.metadata?.tier);
  const slug = getEvent(eventId)?.slug || "/encuentros";
  // Lo de siempre: la ficha del encuentro con el mensaje de compra (y la
  // medición de la compra, que hace la ficha).
  const ficha = `${SITE_URL}${slug}?compra=ok&tier=${encodeURIComponent(tier)}&sid=${encodeURIComponent(sessionId)}${alta ? "&alta=1" : ""}`;

  const pagada = session.status === "complete" && ["paid", "no_payment_required"].includes(session.payment_status);
  const reciente = Date.now() - (session.created || 0) * 1000 < VENTANA_MS;
  const email = (session.customer_details?.email || session.customer_email || "").trim().toLowerCase();
  if (!pagada || !reciente || !email || !eventId) return redirigir(ficha);

  // Con alta en el mismo pago, la fila de socia la escribe el webhook y puede
  // no estar todavía: el propio pago ya demuestra que es socia.
  if (!alta && !(await esSociaActiva(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY))) return redirigir(ficha);

  try {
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
    if (!linkRes.ok || !tokenHash) return redirigir(ficha);

    const destino = new URLSearchParams({ compra: "ok", evento: eventId, tier, sid: sessionId, token_hash: tokenHash });
    return redirigir(`${SITE_URL}/preventa.html?${destino}`);
  } catch {
    return redirigir(ficha);
  }
};
