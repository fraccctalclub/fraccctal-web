// Crea una Stripe Checkout Session para una entrada a un encuentro puntual.
// El catálogo de encuentros (cupo de sala, precios, fecha de preventa) vive
// en netlify/functions/lib/events.js — así se puede vender más de un
// encuentro a la vez sin que se pisen los cupos ni las Checkout Sessions.
//
// El encuentro se indica con body.event; sin ese campo cae en
// DEFAULT_EVENT_ID (compatibilidad con clientes viejos, ej. la página de
// septiembre cacheada en algún navegador). Se valida contra el catálogo
// antes que nada — nunca se construye una consulta a Supabase ni una sesión
// de Stripe con un id que venga del cliente sin validar.
//
// Durante la preventa (membersOnlyUntil del catálogo, por evento) la compra
// es exclusiva para socias (fundadora o miembro): hay que mandar el email
// verificado y se chequea contra Supabase acá mismo, server-side (no
// alcanza con que el frontend lo haya validado). Después se abre a
// cualquiera.
//
// Además, quien compra una entrada puede sumarse de paso como fundadora sin
// coste (body.hacerse_fundadora=true): en ese caso la Checkout Session pasa
// a mode:"subscription" con DOS line items — la entrada (pago único, se
// cobra ya) y el precio fundadora (recurrente, en trial hasta el 3 de enero
// de 2027, igual que en create-checkout-session.js). Stripe soporta mezclar
// un ítem de una sola vez dentro de una sesión de suscripción: se factura
// de inmediato aunque la suscripción esté en trial. El cupo de fundadoras
// (FOUNDER_CAP) es global: no depende del encuentro, así que no vive en el
// catálogo.
//
// Variables de entorno necesarias:
//   STRIPE_SECRET_KEY, STRIPE_FOUNDER_PRICE_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY

const { planSocix } = require("./lib/planes-socix");
const { getEvent, DEFAULT_EVENT_ID, tiersReady } = require("./lib/events");
const { avisoInterno, paresSolicitud } = require("./lib/notify-internal");
const { bloqueoPorBaja, respuestaBloqueo, fueFundadoraYSeDioDeBaja, RESPUESTA_FUNDADORA_BAJA, COMUNIDAD_CERRADA_DESDE } = require("./lib/baja-rules");

const FOUNDER_CAP = 20; // global: no depende del encuentro

// Debe coincidir con LEGAL.CONDICIONES_VERSION en js/legal-config.js y con
// la misma constante en create-checkout-session.js.
const CONDICIONES_VERSION = "2026-12-v3";

// 3 de enero de 2027, 00:00 hora de Madrid (CET = UTC+1 en enero) = 2027-01-02T23:00:00Z.
// Debe coincidir con create-checkout-session.js.
const TRIAL_END_TIMESTAMP = Math.floor(Date.parse("2027-01-02T23:00:00Z") / 1000);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const REQUIRED_FOUNDER_FIELDS = [
  "nombre",
  "apellido",
  "telefono",
  "ciudad",
  "que_te_trae",
  "expectativa",
  "como_te_entero",
];

async function existsActive(table, email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) {
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/${table}?select=id&status=eq.active&email=eq.${encodeURIComponent(email)}`,
    {
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    }
  );
  if (!res.ok) return false;
  const rows = await res.json();
  return rows.length > 0;
}

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: JSON.stringify({ error: "Método no permitido" }) };
  }

  const { STRIPE_SECRET_KEY, STRIPE_FOUNDER_PRICE_ID, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } =
    process.env;

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: "Body inválido" }) };
  }

  // Validar el encuentro contra el catálogo antes que nada.
  const eventId = body.event || DEFAULT_EVENT_ID;
  const eventConfig = getEvent(eventId);
  if (!eventConfig) {
    return { statusCode: 400, body: JSON.stringify({ error: "evento_desconocido" }) };
  }

  const tier = body.tier;
  const config = eventConfig.tiers[tier];
  if (!config) {
    return { statusCode: 400, body: JSON.stringify({ error: "Tier inválido" }) };
  }

  // Encuentro ya celebrado: la página sigue visible, pero no se vende nada.
  if (eventConfig.endsAt && new Date() >= new Date(eventConfig.endsAt)) {
    return { statusCode: 410, body: JSON.stringify({ error: "encuentro_finalizado" }) };
  }

  if (!tiersReady(eventConfig)) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: "Este encuentro todavía no tiene los precios de Stripe cargados" }),
    };
  }

  const membersOnlyUntil = new Date(eventConfig.membersOnlyUntil);
  // Fin de la venta abierta: publicSaleUntil del encuentro si lo tiene y es antes;
  // si no, el cierre general de la comunidad (3 de enero de 2027).
  const publicSaleUntil = eventConfig.publicSaleUntil ? new Date(eventConfig.publicSaleUntil) : null;
  const cierreVentaAbierta =
    publicSaleUntil && publicSaleUntil < COMUNIDAD_CERRADA_DESDE ? publicSaleUntil : COMUNIDAD_CERRADA_DESDE;

  // Preventa de socias del propio encuentro, o comunidad cerrada (desde el 3 de
  // enero de 2027 los encuentros son solo para socias).
  const ahora = new Date();
  let email = null;
  if (ahora < membersOnlyUntil || ahora >= cierreVentaAbierta) {
    email = (body.email || "").trim().toLowerCase();
    if (!email || !EMAIL_RE.test(email)) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email inválido" }) };
    }
    const [isFounder, isMember] = await Promise.all([
      existsActive("founders", email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
      existsActive("members", email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
    ]);
    if (!isFounder && !isMember) {
      // Quien se dio de baja hace poco ve cuándo puede volver, no un "no eres socia" a secas.
      const bloqueo = await bloqueoPorBaja(email, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY });
      if (bloqueo) return respuestaBloqueo(bloqueo);
      return { statusCode: 403, body: JSON.stringify({ error: "solo_socias" }) };
    }
  }

  // ¿Quiere sumarse como fundadora de paso? Solo tiene sentido si todavía no
  // es socia — si ya lo es, se ignora el flag y sigue como compra normal.
  let hacerseFundadora = Boolean(body.hacerse_fundadora);
  if (hacerseFundadora) {
    const emailFundadora = (body.email || "").trim().toLowerCase();
    if (!emailFundadora || !EMAIL_RE.test(emailFundadora)) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email inválido" }) };
    }
    const bloqueoFundadora = await bloqueoPorBaja(emailFundadora, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY });
    if (bloqueoFundadora) return respuestaBloqueo(bloqueoFundadora);
    if (await fueFundadoraYSeDioDeBaja(emailFundadora, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY })) return RESPUESTA_FUNDADORA_BAJA;
    if (REQUIRED_FOUNDER_FIELDS.some((field) => !body[field])) {
      return { statusCode: 400, body: JSON.stringify({ error: "Faltan campos obligatorios" }) };
    }
    if (!body.acepta_condiciones || !body.acepta_privacidad || !body.acepta_codigo_conducta) {
      return {
        statusCode: 400,
        body: JSON.stringify({
          error: "Hay que aceptar las condiciones, la privacidad y el código de conducta",
        }),
      };
    }

    const [yaFundadora, yaMiembro] = await Promise.all([
      existsActive("founders", emailFundadora, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
      existsActive("members", emailFundadora, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
    ]);
    if (yaFundadora || yaMiembro) {
      hacerseFundadora = false; // ya es socia, no hace falta crear nada nuevo
    } else {
      const countRes = await fetch(
        `${SUPABASE_URL}/rest/v1/founders?select=id&counts_toward_cap=is.true`,
        {
          headers: {
            apikey: SUPABASE_SERVICE_ROLE_KEY,
            Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
          },
        }
      );
      if (!countRes.ok) {
        return { statusCode: 500, body: JSON.stringify({ error: "No se pudo consultar el cupo de fundadoras" }) };
      }
      const founders = await countRes.json();
      if (founders.length >= FOUNDER_CAP) {
        return { statusCode: 409, body: JSON.stringify({ error: "cupo_fundadoras_completo" }) };
      }
      email = emailFundadora;
    }
  }

  // ¿Quiere sumarse como miembrx de paso? (el cupo de fundadorxs está completo,
  // así que esta es la opción que se ofrece). Gratis hasta el 3 de enero de 2027,
  // igual que el alta de miembrx normal. Solo antes de esa fecha: después los
  // encuentros ya son solo para socixs.
  let hacerseMiembro = Boolean(body.hacerse_miembro) && !hacerseFundadora && Date.now() < TRIAL_END_TIMESTAMP * 1000;
  if (hacerseMiembro) {
    const emailMiembro = (body.email || "").trim().toLowerCase();
    if (!emailMiembro || !EMAIL_RE.test(emailMiembro)) {
      return { statusCode: 400, body: JSON.stringify({ error: "Email inválido" }) };
    }
    const bloqueoMiembro = await bloqueoPorBaja(emailMiembro, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY });
    if (bloqueoMiembro) return respuestaBloqueo(bloqueoMiembro);
    if (REQUIRED_FOUNDER_FIELDS.some((field) => !body[field])) {
      return { statusCode: 400, body: JSON.stringify({ error: "Faltan campos obligatorios" }) };
    }
    if (!body.acepta_condiciones || !body.acepta_privacidad || !body.acepta_codigo_conducta) {
      return {
        statusCode: 400,
        body: JSON.stringify({ error: "Hay que aceptar las condiciones, la privacidad y el código de conducta" }),
      };
    }
    const [yaFundadora, yaMiembro] = await Promise.all([
      existsActive("founders", emailMiembro, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
      existsActive("members", emailMiembro, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY),
    ]);
    if (yaFundadora || yaMiembro) {
      hacerseMiembro = false; // ya es socia, compra normal
    } else {
      email = emailMiembro;
    }
  }

  // Chequear cupo: cuántas entradas ya pagadas hay de este encuentro, por
  // tier y en total (para el tope real de la sala, contando 2 plazas por
  // cada "amigxs").
  const countTicketsRes = await fetch(
    `${SUPABASE_URL}/rest/v1/event_tickets?select=ticket_tier&event_id=eq.${eventId}&status=eq.paid`,
    {
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      },
    }
  );
  if (!countTicketsRes.ok) {
    return { statusCode: 500, body: JSON.stringify({ error: "No se pudo consultar el cupo" }) };
  }
  const allSold = await countTicketsRes.json();
  const soldPorTier = allSold.filter((t) => t.ticket_tier === tier).length;
  if (soldPorTier >= config.cap) {
    return { statusCode: 409, body: JSON.stringify({ error: "agotado" }) };
  }
  const plazasVendidas = allSold.reduce((sum, t) => sum + (eventConfig.tiers[t.ticket_tier]?.seats || 1), 0);
  if (plazasVendidas + config.seats > eventConfig.roomCap) {
    return { statusCode: 409, body: JSON.stringify({ error: "agotado" }) };
  }

  // Si se suma como fundadora, guardar su aplicación antes de ir a pagar
  // (igual que create-checkout-session.js).
  if (hacerseFundadora) {
    await fetch(`${SUPABASE_URL}/rest/v1/founder_applications`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        nombre: body.nombre,
        apellido: body.apellido,
        telefono: body.telefono,
        edad: body.edad ? Number(body.edad) : null,
        ciudad: body.ciudad,
        barrio: body.barrio || null,
        que_te_trae: body.que_te_trae,
        expectativa: body.expectativa,
        compartir: body.compartir || null,
        como_te_entero: body.como_te_entero,
        acepta_condiciones: true,
        acepta_privacidad: true,
        acepta_codigo_conducta: true,
        condiciones_version: CONDICIONES_VERSION,
      }),
    });
    await avisoInterno({
      kind: "aviso_interno_solicitud_fundadora",
      subject: `Solicitud de fundadora con entrada (aún sin pagar): ${body.nombre || email}`,
      intro: `Alguien ha empezado a comprar una entrada (${eventId}, ${tier}) y a hacerse fundadora de paso.`,
      pares: paresSolicitud(body, email),
    });
  }

  // Si se suma como miembrx, guardar su aplicación antes de ir a pagar
  // (igual que create-membership-session.js).
  if (hacerseMiembro) {
    await fetch(`${SUPABASE_URL}/rest/v1/member_applications`, {
      method: "POST",
      headers: {
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email,
        nombre: body.nombre,
        apellido: body.apellido,
        telefono: body.telefono,
        edad: body.edad ? Number(body.edad) : null,
        ciudad: body.ciudad,
        barrio: body.barrio || null,
        que_te_trae: body.que_te_trae,
        expectativa: body.expectativa,
        compartir: body.compartir || null,
        como_te_entero: body.como_te_entero,
        acepta_condiciones: true,
        acepta_privacidad: true,
        acepta_codigo_conducta: true,
        condiciones_version: CONDICIONES_VERSION,
      }),
    });
    await avisoInterno({
      kind: "aviso_interno_solicitud_miembro",
      subject: `Solicitud de miembro con entrada (aún sin pagar): ${body.nombre || email}`,
      intro: `Alguien ha empezado a comprar una entrada (${eventId}, ${tier}) y a hacerse miembro de paso.`,
      pares: paresSolicitud(body, email),
    });
  }

  const origin = event.headers.origin || "https://fraccctal.com";
  const params = new URLSearchParams({
    "line_items[0][price]": config.price,
    "line_items[0][quantity]": "1",
    "metadata[event_id]": eventId,
    "metadata[ticket_tier]": tier,
    // ticket-auto-login.js deja a las socixs dentro de su espacio, con la entrada
    // a la vista; al resto las devuelve a la ficha (?compra=ok&tier&sid), que mide la compra.
    success_url: `${origin}/.netlify/functions/ticket-auto-login?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}${eventConfig.slug}?compra=cancelado`,
  });

  if (hacerseFundadora) {
    params.set("mode", "subscription");
    params.set("line_items[1][price]", STRIPE_FOUNDER_PRICE_ID);
    params.set("line_items[1][quantity]", "1");
    params.set("subscription_data[trial_end]", String(TRIAL_END_TIMESTAMP));
    params.set("metadata[tier]", "event_founder");
    params.set("customer_email", email);
  } else if (hacerseMiembro) {
    params.set("mode", "subscription");
    params.set("line_items[1][price]", planSocix("mensual").priceId); // entrada + socix: siempre plan mensual
    params.set("line_items[1][quantity]", "1");
    params.set("subscription_data[trial_end]", String(TRIAL_END_TIMESTAMP));
    params.set("metadata[tier]", "event_member");
    params.set("customer_email", email);
  } else {
    params.set("mode", "payment");
    params.set("metadata[tier]", "event");
    const etiquetaTier = tier === "early" ? "early bird" : tier === "amigxs" ? "amigxs (2 entradas)" : "general";
    params.set("payment_intent_data[description]", `${eventConfig.title} — entrada ${etiquetaTier}`);
    // Copiar la metadata al Payment Intent además de la Checkout Session:
    // así se ve de qué encuentro es cada cobro directo en el dashboard de
    // Stripe, sin tener que entrar a la sesión.
    params.set("payment_intent_data[metadata][event_id]", eventId);
    params.set("payment_intent_data[metadata][ticket_tier]", tier);
    if (email) {
      params.set("customer_email", email);
    }
    // Solo en compra suelta: con alta de socia en el mismo carrito el descuento
    // se aplicaría también a la cuota.
    if (eventConfig.permiteCodigos && !config.sinCodigos) {
      params.set("allow_promotion_codes", "true");
    }
  }

  // Encuentros con comida: pregunta obligatoria por alergias e intolerancias y,
  // junto al botón de pago, el aviso del catálogo (ej. frutos secos). La
  // etiqueta de Stripe admite 50 caracteres como máximo.
  // Casilla de intolerancia a la lactosa (alguien de la compra): se guarda en la
  // metadata de la sesión y el webhook la pasa a la entrada.
  if (eventConfig.pideAlergias && body.sin_lactosa === true) {
    params.set("metadata[sin_lactosa]", "true");
  }
  if (eventConfig.pideAlergias) {
    params.set("custom_fields[0][key]", "alergias");
    params.set("custom_fields[0][label][type]", "custom");
    params.set("custom_fields[0][label][custom]", "¿Alergia o intolerancia? Si no, escribe 'ninguna'");
    params.set("custom_fields[0][type]", "text");
    params.set("custom_fields[0][optional]", "false");
    params.set("custom_fields[0][text][minimum_length]", "1");
    params.set("custom_fields[0][text][maximum_length]", "250");
  }
  // Índice del siguiente campo personalizado: depende de cuántos lleve ya la
  // sesión (alergias solo en algunos encuentros). Stripe admite 3 como máximo.
  const siguienteCampo = () => [...params.keys()].filter((k) => /^custom_fields\[\d+\]\[key\]$/.test(k)).length;
  // Pack amigxs: nombre y email de la segunda persona, para tenerla en la base
  // de datos.
  if (eventConfig.pideAcompanante && tier === "amigxs") {
    for (const [key, etiqueta] of [["amigx_nombre", "Nombre y apellido de tu amigx"], ["amigx_email", "Email de tu amigx"]]) {
      const i = siguienteCampo();
      params.set(`custom_fields[${i}][key]`, key);
      params.set(`custom_fields[${i}][label][type]`, "custom");
      params.set(`custom_fields[${i}][label][custom]`, etiqueta);
      params.set(`custom_fields[${i}][type]`, "text");
      params.set(`custom_fields[${i}][optional]`, "false");
    }
  }
  // Casilla de dificultad auditiva / apoyo para participar: se marca en la
  // metadata y se pregunta qué necesita.
  if (eventConfig.pideAccesibilidad && body.necesita_apoyo === true) {
    params.set("metadata[necesita_apoyo]", "true");
    const i = siguienteCampo();
    params.set(`custom_fields[${i}][key]`, "apoyo");
    params.set(`custom_fields[${i}][label][type]`, "custom");
    params.set(`custom_fields[${i}][label][custom]`, "¿Qué necesitas para participar con comodidad?");
    params.set(`custom_fields[${i}][type]`, "text");
    params.set(`custom_fields[${i}][optional]`, "false");
    params.set(`custom_fields[${i}][text][minimum_length]`, "1");
    params.set(`custom_fields[${i}][text][maximum_length]`, "250");
  }
  if (eventConfig.avisoCheckout) {
    params.set("custom_text[submit][message]", eventConfig.avisoCheckout);
  }

  const sessionRes = await fetch("https://api.stripe.com/v1/checkout/sessions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${STRIPE_SECRET_KEY}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: params.toString(),
  });

  const session = await sessionRes.json();
  if (!sessionRes.ok) {
    return {
      statusCode: 500,
      body: JSON.stringify({ error: session.error?.message || "Error de Stripe" }),
    };
  }

  return { statusCode: 200, body: JSON.stringify({ url: session.url }) };
};
