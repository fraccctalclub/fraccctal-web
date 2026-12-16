// Catálogo de encuentros puntuales (talleres): cupo de sala, precios de
// Stripe y fecha de preventa exclusiva para socias. event-status.js y
// create-event-checkout.js leen de acá en vez de tener un EVENT_ID fijo —
// así se puede vender más de un encuentro a la vez sin que se pisen los
// cupos ni las Checkout Sessions.
//
// Para publicar un encuentro nuevo: agregá una entrada acá con sus price ID
// reales de Stripe. Si un price ID se queda con el placeholder TODO_..., la
// función que lo use devuelve un error explícito en vez de vender con un
// precio roto (ver tiersReady más abajo).

const PRICE_OCT_EARLY = "price_1UJYDjCYD2Pjyybi65Ux5FDg";
const PRICE_OCT_GENERAL = "price_1UJYDmCYD2PjyybirN8jRmSx";
const PRICE_OCT_AMIGXS = "price_1UJYDoCYD2PjyybiddY9WA0Y";

const EVENTS = {
  "una-vida-de-fantasia-2026-09": {
    title: "Una vida de fantasía",
    slug: "/encuentros/una-vida-de-fantasia",
    roomCap: 16,
    membersOnlyUntil: "2026-09-01T00:00:00+02:00",
    endsAt: "2026-09-27T00:00:00+02:00", // pasada esta fecha ya no se venden entradas
    tiers: {
      early: { price: "price_1U3d6yCYD2PjyybiCY6yxF0l", cap: 4, seats: 1 },
      general: { price: "price_1U3d6zCYD2Pjyybiz6N4KB4B", cap: 12, seats: 1 },
      amigxs: { price: "price_1UGcXVCYD2Pjyybiwi8zI9sF", cap: 8, seats: 2 },
    },
  },
  "la-erotica-del-buentrato-2026-10": {
    title: "La erótica del buentrato",
    slug: "/encuentros/la-erotica-del-buentrato",
    roomCap: 18,
    membersOnlyUntil: "2026-10-01T00:00:00+02:00",
    endsAt: "2026-10-25T00:00:00+02:00",
    tiers: {
      early: { price: PRICE_OCT_EARLY, cap: 3, seats: 1 }, // cap 3 (era 4): se dio de baja una early bird y su plaza se reabre solo como general
      general: { price: PRICE_OCT_GENERAL, cap: 12, seats: 1 },
      amigxs: { price: PRICE_OCT_AMIGXS, cap: 2, seats: 2 }, // cerrado: cap = ya vendidas
    },
  },
  "lo-que-el-hambre-sabe-2026-11": {
    title: "Lo que el hambre sabe: Entender el antojo, amasar el snack",
    slug: "/encuentros/lo-que-el-hambre-sabe",
    roomCap: 20,
    // Preventa de socias hasta el 1 de noviembre; desde ahí, venta general.
    // Debe coincidir con MEMBERS_ONLY_UNTIL de encuentro-lo-que-el-hambre-sabe.html.
    membersOnlyUntil: "2026-11-01T00:00:00+01:00",
    endsAt: "2026-11-29T00:00:00+01:00",
    tiers: {
      early: { price: "price_1UQRKwCYD2PjyybiaINDfeBn", cap: 6, seats: 1 }, // 25 €; cap 6 (eran 4): se abrieron 2 early bird más el 9 nov
      general: { price: "price_1UQRKxCYD2Pjyybis4WL15mm", cap: 20, seats: 1 }, // 30 € (el tope real lo pone roomCap)
      amigxs: { price: "price_1UR99tCYD2PjyybiPaj2cbSX", cap: 10, seats: 2, sinCodigos: true }, // 55 €, una compra = 2 plazas
    },
    // El checkout muestra el campo "código promocional" (ej. WHOISFRACCCTAL) en
    // las entradas sueltas; los tiers con sinCodigos (pack amigxs) no lo muestran.
    permiteCodigos: true,
    // Este encuentro pregunta por alergias en el checkout y avisa de los frutos secos.
    pideAlergias: true,
    // Pack amigxs: el checkout pide nombre y email de la segunda persona.
    pideAcompanante: true,
    avisoCheckout: "Las dos recetas llevan frutos secos (anacardos y avellanas), por lo que este taller no es apto para personas con alergia a los frutos secos. Ninguna receta lleva gluten, aunque la harina de avena puede contener trazas.",
  },
  "ver-de-oido-2026-12": {
    title: "Ver de oído: reconocerse a través de la escucha",
    slug: "/encuentros/ver-de-oido",
    roomCap: 21, // 25 → 20 el 9 dic 2026; +1 ese mismo día para Denise (lista de espera); +1 el 15 dic 2026; −1 el 16 dic 2026 (se cierra la plaza de Julieta, que canceló)
    // Preventa de socixs del 14 al 16 de noviembre; desde el 17, venta general.
    // Debe coincidir con MEMBERS_ONLY_UNTIL de encuentro-ver-de-oido.html.
    membersOnlyUntil: "2026-11-17T00:00:00+01:00",
    endsAt: "2026-12-18T00:00:00+01:00",
    tiers: {
      early: { price: "price_1UazuKCYD2PjyybiwJdYm4Up", cap: 4, seats: 1 }, // 16 €
      general: { price: "price_1UazuLCYD2PjyybicyBsWjWv", cap: 25, seats: 1 }, // 19 € (el tope real lo pone roomCap)
      // 35 €, una compra = 2 plazas; desde el 4 dic 2026. Sin códigos de descuento.
      amigxs: { price: "price_1UiwHyCYD2PjyybiH01ZsjRh", cap: 12, seats: 2, sinCodigos: true },
    },
    // Pack amigxs: el checkout pide nombre y email de la segunda persona.
    pideAcompanante: true,
    // La ficha tiene una casilla de "dificultad auditiva o apoyo para participar":
    // si se marca, el checkout pregunta qué necesita la persona.
    pideAccesibilidad: true,
    // Campo "código promocional" en el checkout (código CCC, −10 %, desde el 3 dic 2026).
    permiteCodigos: true,
  },
  "un-yo-seguro-2027-01": {
    title: "Un yo seguro: exploración creativa para el buen vivir",
    slug: "/encuentros/un-yo-seguro",
    roomCap: 15, // aforo de 15 (Irina, 12 dic 2026; antes 18)
    // Preventa de socixs del 15 al 21 de dic 2026; del 22 al 31 de dic, abierto a
    // todo el mundo; desde el 1 de enero, otra vez solo socixs (Irina, 15 dic 2026).
    // Debe coincidir con PREVENTA_HASTA y ABIERTO_HASTA de encuentro-un-yo-seguro.html.
    membersOnlyUntil: "2026-12-22T00:00:00+01:00",
    publicSaleUntil: "2027-01-01T00:00:00+01:00",
    endsAt: "2027-01-31T00:00:00+01:00",
    tiers: {
      // Producto de Stripe prod_VnThMftZwu3nzZ (12 dic 2026).
      early: { price: "price_1UlsjtCYD2PjyybiqoonNVet", cap: 4, seats: 1 }, // 18 €
      general: { price: "price_1UlsjuCYD2Pjyybik2ggn5Sc", cap: 15, seats: 1 }, // 22 € (el tope real lo pone roomCap)
    },
    pideAccesibilidad: true,
  },
};

const DEFAULT_EVENT_ID = "una-vida-de-fantasia-2026-09";

// Lookup seguro: nunca indexar EVENTS directamente con un id que venga del
// cliente (evita pisar propiedades heredadas del objeto, tipo "constructor").
function getEvent(eventId) {
  if (typeof eventId !== "string") return null;
  if (!Object.prototype.hasOwnProperty.call(EVENTS, eventId)) return null;
  return EVENTS[eventId];
}

// Antes de crear una Checkout Session, confirmar que ese encuentro ya tiene
// los price ID reales pegados (ninguno se quedó en el placeholder TODO_...).
function tiersReady(eventConfig) {
  return Object.values(eventConfig.tiers).every((t) => !String(t.price).startsWith("TODO_"));
}

module.exports = { EVENTS, DEFAULT_EVENT_ID, getEvent, tiersReady };
