// "Mis entradas" de la zona de socixs (preventa.html): devuelve los encuentros
// para los que la persona que ha iniciado sesión tiene entrada.
//
// El email NO se toma del body: sale de la sesión de Supabase de quien llama
// (Authorization: Bearer <access_token>), verificada aquí. Así nadie puede ver
// las entradas de otra persona solo con conocer su email.
//
// Fuentes:
//   - Supabase event_tickets (pagadas): encuentros vendidos desde la web, desde
//     Una vida de fantasía. Cuenta tanto a quien compró como a la segunda
//     persona de un pack amigxs (acompanante_email).
//   - Stripe, cobros viejos de Un Cuerpo Expresivo y Una Voz Posible (antes de
//     que existiera event_tickets). Se reconocen por la descripción del cobro.
//
// Responde { entradas: [{ event_id, tier, plazas, invitadx }] }, o
// { organizadora: true } para las cuentas de ORGANIZADORAS. Los datos del
// encuentro (título, fecha, lugar, ficha) los pone la página con js/events.js.
//
// Variables de entorno: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
// STRIPE_SECRET_KEY (opcional: sin ella no salen los encuentros viejos).

// Cuentas de la organización: tienen acceso permanente a la zona de socixs
// (fila en members con counts_as_socia = false, que no cuenta como socia en
// Notion ni Brevo ni recibe avisos de cobro) y figuran en todos los
// encuentros. La página rellena sus entradas con el catálogo completo.
const ORGANIZADORAS = ["fraccctal.contact@gmail.com"];

// Cobros de Stripe anteriores a esta fecha = ventas de antes de event_tickets.
const STRIPE_VIEJOS_HASTA = Date.parse("2026-07-15T00:00:00+02:00") / 1000;
const STRIPE_VIEJOS = [
  { prefijo: '"Un Cuerpo Expresivo"', eventId: "un-cuerpo-expresivo-2026-05" },
  { prefijo: '"Una Voz Posible"', eventId: "una-voz-posible-2026-06" },
];

const json = (statusCode, body) => ({
  statusCode,
  headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  body: JSON.stringify(body),
});

const norm = (v) => (v || "").trim().toLowerCase();

// Devuelve el email verificado del token, o null si el token no es válido.
async function emailDeSesion(authHeader, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) {
  const token = (authHeader || "").replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
      headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const user = await res.json();
    return user.email ? norm(user.email) : null;
  } catch {
    return null;
  }
}

async function entradasDeSupabase(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) {
  // La tabla es pequeña: se trae entera (solo las pagadas) y se compara el
  // email en el código, sin ilike ("_" y "%" harían de comodín).
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/event_tickets?select=event_id,ticket_tier,email,acompanante_email&status=eq.paid`,
    { headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` } }
  );
  if (!res.ok) throw new Error(`event_tickets: ${res.status}`);
  const filas = await res.json();
  const entradas = [];
  for (const f of filas) {
    if (norm(f.email) === email) {
      entradas.push({ event_id: f.event_id, tier: f.ticket_tier, plazas: f.ticket_tier === "amigxs" ? 2 : 1, invitadx: false });
    } else if (norm(f.acompanante_email) === email) {
      entradas.push({ event_id: f.event_id, tier: f.ticket_tier, plazas: 1, invitadx: true });
    }
  }
  return entradas;
}

async function entradasDeStripeViejas(email, STRIPE_SECRET_KEY) {
  if (!STRIPE_SECRET_KEY) return [];
  const auth = { headers: { Authorization: `Bearer ${STRIPE_SECRET_KEY}` } };
  try {
    const consulta = new URLSearchParams({ query: `email:'${email.replace(/'/g, "\\'")}'`, limit: "20" });
    const [cargosRes, clientesRes] = await Promise.all([
      fetch(`https://api.stripe.com/v1/charges?limit=100&created[lt]=${STRIPE_VIEJOS_HASTA}`, auth),
      fetch(`https://api.stripe.com/v1/customers/search?${consulta}`, auth),
    ]);
    if (!cargosRes.ok) return [];
    const cargos = (await cargosRes.json()).data || [];
    const clientes = clientesRes.ok ? (await clientesRes.json()).data || [] : [];
    const idsCliente = new Set(clientes.filter((c) => norm(c.email) === email).map((c) => c.id));

    const entradas = [];
    for (const c of cargos) {
      if (c.status !== "succeeded" || c.refunded) continue;
      const delCargo = norm(c.billing_details?.email) || norm(c.receipt_email);
      if (delCargo !== email && !idsCliente.has(c.customer)) continue;
      const viejo = STRIPE_VIEJOS.find((v) => (c.description || "").startsWith(v.prefijo));
      if (viejo) entradas.push({ event_id: viejo.eventId, tier: "general", plazas: 1, invitadx: false });
    }
    return entradas;
  } catch {
    // Si Stripe falla, se muestran igual las entradas de Supabase.
    return [];
  }
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return json(405, { error: "Método no permitido" });

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, STRIPE_SECRET_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return json(500, { error: "Falta configuración" });

  const email = await emailDeSesion(event.headers.authorization || event.headers.Authorization, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  if (!email) return json(401, { error: "Sesión no válida" });
  if (ORGANIZADORAS.includes(email)) return json(200, { entradas: [], organizadora: true });

  try {
    const [nuevas, viejas] = await Promise.all([
      entradasDeSupabase(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
      entradasDeStripeViejas(email, STRIPE_SECRET_KEY),
    ]);
    // Una fila por encuentro: si compró dos veces, se suman las plazas.
    const porEncuentro = {};
    for (const e of [...nuevas, ...viejas]) {
      const previa = porEncuentro[e.event_id];
      if (!previa) porEncuentro[e.event_id] = { ...e };
      else {
        previa.plazas += e.plazas;
        previa.invitadx = previa.invitadx && e.invitadx;
        if (e.tier === "amigxs") previa.tier = "amigxs";
      }
    }
    return json(200, { entradas: Object.values(porEncuentro) });
  } catch (err) {
    console.error("my-tickets:", err.message);
    return json(500, { error: "No pudimos cargar tus entradas" });
  }
};
