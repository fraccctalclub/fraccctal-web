// Recibe la confirmación de pago de Stripe (checkout.session.completed), tanto
// de fundadoras como de miembros generales (se distingue por session.metadata.tier,
// seteado en create-checkout-session.js / create-membership-session.js). Guarda
// a la persona en Supabase, le manda su magic link de acceso de respaldo (el
// acceso principal ya lo dio founder-auto-login.js / member-auto-login.js), el
// email de bienvenida con la carta correspondiente y los links a la comunidad, y
// una notificación interna a NOTIFICACION_EMAIL con los datos de la aplicación.
//
// Configurar en el dashboard de Stripe (modo test primero): Developers → Webhooks →
// Add endpoint → https://fraccctal.com/.netlify/functions/stripe-webhook
// evento a escuchar: checkout.session.completed
//
// Variables de entorno necesarias:
//   STRIPE_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY

const { planSocix } = require("./lib/planes-socix");
const crypto = require("crypto");
const { sendEmail } = require("./lib/send-email");
const { hayPruebaDe20Dias } = require("./lib/periodo-prueba");
const { procesarBaja, esSuscripcionDeSocia } = require("./lib/baja-core");
const { avisoInterno } = require("./lib/notify-internal");

const WHATSAPP_LINK = "https://whatsapp.com/channel/0029Vb7tjMwGufIxndnWvc2J";
const DFOS_LINK = "https://fraccctal.dfos.com";
const NOTIFICACION_EMAIL = "fraccctal.contact@gmail.com";

// Carta de bienvenida de las fundadoras. El saludo con el nombre se arma aparte
// en sendWelcomeEmail, tomando el nombre guardado en founder_applications.
const CARTA_FUNDADORAS = `
  <p>Bienvenida a Fraccctal. Somos Irina y Nat, y estamos felices de que estés aquí: acabas de convertirte en una de las veinte fundadoras, y para nosotras eso significa muchísimo.</p>
  <p>Para que ya estés dentro de todo, te pedimos dos cosas que te llevan un minuto:</p>
  <p><strong><a href="${DFOS_LINK}">Crea tu cuenta en el DFOS</a></strong>, nuestro espacio de comunidad online. Ahí también podrás comunicarte con el resto de socixs de la comunidad: hay distintos canales de conversación según el tema.</p>
  <p><strong><a href="${WHATSAPP_LINK}">Súmate al canal de difusión de WhatsApp</a></strong>, ahí vamos a avisar las novedades y fechas.</p>
  <p>Y ahora sí, te contamos un poco más.</p>
  <p>Hasta hace nada Fraccctal éramos dos personas hablando de lo que echábamos en falta en Madrid: un sitio al que ir sin tener que llegar con respuestas. Sin gurú, sin promesas de transformación, sin networking disfrazado de otra cosa. Lo que hay hoy: los encuentros, la gente, esta lista; existe porque unas cuantas dijisteis que sí cuando todavía no había nada que enseñar. Eso no se nos olvida y no se nos va a olvidar.</p>
  <p>Ser fundadora significa esto.</p>
  <p>Lo primero: hasta el 31 de diciembre no pagas nada, y desde enero de 2027 tu cuota es de 11 € al mes (la mitad de la general) y no subirá más. Te lo contamos ahora, con cinco meses de antelación, porque no queremos que en enero te llegue ninguna sorpresa.</p>
  <p>Lo segundo: sois veinte y no habrá más. En enero se cierra el cupo y la palabra fundadora deja de estar disponible.</p>
  <p>Lo tercero: vas a estar ayudándonos a dar forma a este club. Contaremos con tu opinión, tu feedback, tus ideas y lo que quieras traer. En DFOS, nuestro espacio de encuentro online al que te recomendamos unirte, vas a estar dentro del círculo íntimo.</p>
  <p>Lo cuarto: tienes un 15% de descuento en tu primera sesión con nuestra terapeuta de cabecera, Yaneli García Ríos. Puedes reservar escribiendo a yaneli.psicoterapia@gmail.com.</p>
  <p>Lo quinto: la próxima vez que nos veamos te vamos a dar tu regalo de bienvenida, un merch solo para ti, en agradecimiento a tu apoyo.</p>
  <p>Y lo sexto: hasta que cerremos el club en enero, sois las únicas con acceso a la preventa de los talleres, con la posibilidad de comprar las entradas early bird antes que nadie.</p>
  <p>Y te pedimos algo a cambio, porque esto lo estamos construyendo con vosotras y no para vosotras: que nos digas qué funciona y qué no. Después de cada encuentro te va a llegar una encuesta corta. Contéstala siempre: queremos escucharte, sobre todo en lo que creas que podemos mejorar. Y cuando algo te parezca lo bastante bueno, tráete a alguien.</p>
  <p>Puedes darte de baja cuando quieras, tú misma y sin dar explicaciones, desde <a href="https://fraccctal.com/preventa.html">tu espacio de socixs</a> (entras con tu email y pulsas "Darme de baja"). Mientras estés en el periodo gratuito, la baja es inmediata y no se te cobra nada. A partir del 30 de diciembre, si te das de baja no podrás volver a darte de alta hasta pasados dos meses desde que termine tu membresía.</p>
  <p>Gracias por confiar en nosotras desde el principio. Si tienes cualquier duda, o simplemente quieres decirnos hola, responde a este correo: nos llega directamente a Irina y a Nat.</p>
  <p>Nos vemos pronto, en persona.</p>
  <p>Con cariño,<br>Irina y Nat<br>Fraccctal · club, comunidad, cambio</p>
`;

// Carta de bienvenida para la membresía general (no fundadora). Misma
// estructura que la de fundadoras; el saludo lo arma sendWelcomeEmail.
function cartaMiembros(plan = planSocix()) {
  const prueba = hayPruebaDe20Dias();
  return `
  <p>Bienvenida a Fraccctal. Somos Irina y Nat, y estamos felices de que estés aquí: acabas de convertirte en socix del club, y para nosotras eso significa muchísimo.</p>
  <p>Para que ya estés dentro de todo, te pedimos dos cosas que te llevan un minuto:</p>
  <p><strong><a href="${DFOS_LINK}">Crea tu cuenta en el DFOS</a></strong>, nuestro espacio de comunidad online. Ahí también podrás comunicarte con el resto de socixs de la comunidad: hay distintos canales de conversación según el tema.</p>
  <p><strong><a href="${WHATSAPP_LINK}">Súmate al canal de difusión de WhatsApp</a></strong>, ahí vamos a avisar las novedades y fechas.</p>
  <p>Y ahora sí, te contamos un poco más.</p>
  <p>Hasta hace nada Fraccctal éramos dos personas hablando de lo que echábamos en falta en Madrid: un sitio al que ir sin tener que llegar con respuestas. Sin gurú, sin promesas de transformación, sin networking disfrazado de otra cosa. Lo que hay hoy: los encuentros, la gente, esta lista; existe porque unas cuantas dijeron que sí cuando todavía no había nada que enseñar, y ahora tú también has dicho que sí.</p>
  <p>Ser socix significa esto.</p>
  <p>${prueba
    ? "Lo primero: tienes 20 días de prueba gratis, y cuando terminan tu cuota es de ${plan.cuota}. Te lo contamos desde el principio porque no queremos que te llegue ninguna sorpresa."
    : "Lo primero: hasta el 3 de enero de 2027 no pagas nada, y desde entonces tu cuota es de ${plan.cuota}. Te lo contamos ahora, con antelación, porque no queremos que en enero te llegue ninguna sorpresa."}</p>
  <p>Lo segundo: tienes acceso a los encuentros y talleres de Fraccctal, y al club de lectura y al walking club. ${prueba ? "Los encuentros y talleres son solo para la comunidad: no los abrimos fuera de ella" : "Desde enero los encuentros y talleres son solo para la comunidad: ya no los abrimos fuera de ella"}, y solo pueden acceder lxs socixs. Los talleres facilitados por profesionales se pagan aparte: la cuota te da acceso, y cada taller tiene su propia entrada.</p>
  <p>Lo tercero: en DFOS, nuestro espacio de encuentro online, la conversación sigue cada día entre encuentro y encuentro. Es la forma más fácil de conocer a la gente y de proponer lo que te apetezca.</p>
  <p>Lo cuarto: tienes un 15% de descuento en tu primera sesión con nuestra terapeuta de cabecera, Yaneli García Ríos (puedes reservar escribiendo a yaneli.psicoterapia@gmail.com), y descuentos con el resto de nuestra red de terapeutas y talleristas.</p>
  <p>Lo quinto: la próxima vez que nos veamos te vamos a dar tu regalo de bienvenida, un merch solo para ti, en agradecimiento a tu apoyo.</p>
  <p>Y te pedimos algo a cambio, porque esto lo estamos construyendo con vosotras y no para vosotras: que nos digas qué funciona y qué no. Después de cada encuentro te va a llegar una encuesta corta. Contéstala siempre: queremos escucharte, sobre todo en lo que creas que podemos mejorar. Y cuando algo te parezca lo bastante bueno, tráete a alguien.</p>
  <p>Puedes darte de baja cuando quieras, tú misma y sin dar explicaciones, desde <a href="https://fraccctal.com/preventa.html">tu espacio de socixs</a> (entras con tu email y pulsas "Darme de baja"). ${prueba
    ? "Mientras estés en los 20 días de prueba, la baja es inmediata y no se te cobra nada. Si te das de baja, no podrás volver a darte de alta hasta pasados dos meses desde que termine tu membresía."
    : "Mientras estés en el periodo gratuito, la baja es inmediata y no se te cobra nada. A partir del 30 de diciembre, si te das de baja no podrás volver a darte de alta hasta pasados dos meses desde que termine tu membresía."}</p>
  <p>Gracias por confiar en nosotras. Si tienes cualquier duda, o simplemente quieres decirnos hola, responde a este correo: nos llega directamente a Irina y a Nat.</p>
  <p>Nos vemos pronto, en persona.</p>
  <p>Con cariño,<br>Irina y Nat<br>Fraccctal · club, comunidad, cambio</p>
`;
}

// Contenido específico de cada encuentro para el email de confirmación de
// entrada (handleEventTicket, más abajo). Al publicar un encuentro nuevo,
// agregar acá sus datos — así el email nunca sale con el copy de otro
// taller pegado.
const EVENT_EMAIL_CONTENT = {
  "una-vida-de-fantasia-2026-09": {
    title: "Una vida de fantasía; o cómo avistar lo extraordinario en lo cotidiano",
    shortTitle: "Una vida de fantasía",
    facilitators: "Marta Argüelles",
    typeLabel: "Taller de escritura y juego",
    dateTimeLabel: "Sábado 26 de septiembre de 2026, de 11:00 a 14:00 h (abrimos la sala a las 10:45)",
    dayLabel: "26",
    venueLabel: "Rito · Lavapiés, Madrid (C. de Tribulete, 21, Centro, 28012 Madrid)",
    capacityWord: "dieciséis",
    queTraer:
      "Bolígrafo, lápiz o cualquier otro utensilio para escribir, y un cuaderno. También puedes traer tu ordenador, si prefieres escribir ahí. Y nada más: no hace falta ningún tipo de experiencia previa, ni haber escrito nunca, ni llegar inspirada, de eso se encargan las consignas. El foco está siempre en el proceso, nunca en el resultado. Nadie corrige nada, y nadie tiene que leer en voz alta si no le apetece.",
    pageUrl: "https://fraccctal.com/encuentros/una-vida-de-fantasia",
  },
  "la-erotica-del-buentrato-2026-10": {
    title: "La erótica del buentrato: Habitando nuevas narrativas",
    shortTitle: "La erótica del buentrato",
    facilitators: "Yaneli García Ríos",
    typeLabel: "Taller teórico-práctico sobre vínculos, límites y buentrato",
    dateTimeLabel: "Sábado 24 de octubre de 2026, de 17:00 a 20:00 h",
    dayLabel: "24",
    venueLabel: "Espacio en Blanco · Madrid (C. de Mira el Sol, 5, Centro, 28005 Madrid)",
    capacityWord: "dieciocho",
    queTraer:
      "Ropa cómoda que permita moverse, calcetines o pies descalzos, una botella de agua y un cuaderno o algo para apuntar. No hace falta ningún tipo de experiencia previa.",
    pageUrl: "https://fraccctal.com/encuentros/la-erotica-del-buentrato",
  },
  "lo-que-el-hambre-sabe-2026-11": {
    title: "Lo que el hambre sabe: Entender el antojo, amasar el snack",
    shortTitle: "Lo que el hambre sabe",
    facilitators: "Kyriaki Erotokritou",
    typeLabel: "Taller de nutrición y cocina",
    dateTimeLabel: "Sábado 28 de noviembre de 2026, de 17:00 a 19:45 h",
    dayLabel: "28",
    venueLabel: "María del Río · Madrid (C. de Doña Urraca, 16, 28011 Madrid, metro Puerta del Ángel)",
    capacityWord: "veinte",
    queTraer:
      "Un táper para llevarte tus energy balls. Nosotras ponemos los ingredientes y los utensilios, y no hace falta saber cocinar.",
    avisosAlergias: [
      "Las dos recetas llevan frutos secos (anacardos y avellanas), por lo que este taller no es apto para personas con alergia a los frutos secos.",
      "Ninguna receta lleva gluten, aunque la harina de avena puede contener trazas.",
      "Si tienes otra alergia o intolerancia, respóndenos a este correo y te contactamos antes del taller.",
    ],
    precios: { early: "25€ (early bird)", general: "30€", amigxs: "55€ (amigxs, 2 entradas)" },
    pageUrl: "https://fraccctal.com/encuentros/lo-que-el-hambre-sabe",
  },
  "ver-de-oido-2026-12": {
    title: "Ver de oído: reconocerse a través de la escucha",
    shortTitle: "Ver de oído",
    facilitators: "Lara Alcázar",
    typeLabel: "Encuentro de cierre de año, en colaboración con ONDA Atelier Sonoro,",
    dateTimeLabel: "Jueves 17 de diciembre de 2026, de 19:00 a 22:00 h",
    dayLabel: "17",
    // Pendiente: mandar un correo con el lugar a quienes compraron antes de que
    // se confirmara el espacio (cuando Irina avise de que el acuerdo está firmado).
    venueLabel: "Frecuencia · Madrid (C. de Lagasca, 103, local derecha, 28006 Madrid, metro Núñez de Balboa)",
    // Sin capacityWord a propósito: este taller no dice cuántas plazas hay.
    queTraer:
      "Nada. Si quieres, tus auriculares. No hace falta saber de música: solo curiosidad, ganas de escuchar y disposición para experimentar.",
    precios: { early: "16€ (early bird)", general: "19€", amigxs: "35€ (amigxs, 2 entradas)" },
    pageUrl: "https://fraccctal.com/encuentros/ver-de-oido",
  },
  "un-yo-seguro-2027-01": {
    title: "Un yo seguro: exploración creativa para el buen vivir",
    shortTitle: "Un yo seguro",
    facilitators: "Sara Villar",
    typeLabel: "Taller de arteterapia",
    dateTimeLabel: "Sábado 30 de enero de 2027, de 11:00 a 14:00 h",
    dayLabel: "30",
    venueLabel: "Espacio Kucúa · Madrid (Calle de la Arquitectura, 11, 28005 Madrid)",
    // Sin capacityWord a propósito: este taller no dice cuántas plazas hay.
    queTraer:
      "Ropa cómoda para moverte. Los materiales los ponemos nosotras. No hace falta experiencia con el arte ni con el movimiento: solo ganas de explorar y de crear.",
    precios: { early: "18€ (early bird)", general: "22€" },
    apoyoTexto:
      "Has marcado que necesitas algún apoyo para participar. Gracias por decírnoslo: te escribimos antes del taller para prepararlo contigo.",
    pageUrl: "https://fraccctal.com/encuentros/un-yo-seguro",
    // Canal del taller en DFOS (creado el 15 dic 2026).
    dfosCanal: "https://app.dfos.com/spaces/space_v9e2nkahrdck3d83vazcft/topics/topic_fh34va27rh8h696cz634z9",
  },
};

function verifyStripeSignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader) return false;

  const parts = {};
  for (const piece of signatureHeader.split(",")) {
    const [key, value] = piece.split("=");
    parts[key] = value;
  }
  const timestamp = parts.t;
  const signature = parts.v1;
  if (!timestamp || !signature) return false;

  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${timestamp}.${rawBody}`, "utf8")
    .digest("hex");

  const expectedBuf = Buffer.from(expected, "hex");
  const gotBuf = Buffer.from(signature, "hex");
  if (expectedBuf.length !== gotBuf.length) return false;
  if (!crypto.timingSafeEqual(expectedBuf, gotBuf)) return false;

  // Rechazar eventos de más de 5 minutos, evita ataques de repetición.
  const age = Math.abs(Date.now() / 1000 - Number(timestamp));
  return age <= 300;
}

// ¿Ya es socix (fundadorx o miembrx activx)? Si falla la consulta, devuelve false.
async function esSocixActiva(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) {
  try {
    const consultas = ["founders", "members"].map((tabla) =>
      fetch(`${SUPABASE_URL}/rest/v1/${tabla}?select=id&status=eq.active&email=eq.${encodeURIComponent(email)}`, {
        headers: { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` },
      }).then((r) => (r.ok ? r.json() : []))
    );
    return (await Promise.all(consultas)).some((filas) => filas.length > 0);
  } catch {
    return false;
  }
}

async function getApplication(email, table, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY) {
  try {
    const appRes = await fetch(
      `${SUPABASE_URL}/rest/v1/${table}?select=*&email=eq.${encodeURIComponent(email)}&order=created_at.desc&limit=1`,
      {
        headers: {
          apikey: SUPABASE_SERVICE_ROLE_KEY,
          Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        },
      }
    );
    const rows = await appRes.json();
    return rows[0] || null;
  } catch {
    return null;
  }
}

async function sendWelcomeEmail(email, application, RESEND_API_KEY, tier, plan = planSocix()) {
  if (!RESEND_API_KEY) return;

  const nombre = application?.nombre || "";
  const saludo = nombre ? `Hola, ${nombre}:` : "Hola:";
  const esFundadora = tier !== "member";
  const carta = esFundadora ? CARTA_FUNDADORAS : cartaMiembros(plan);

  const html = `
    <p>${saludo}</p>
    ${carta}
  `;

  await sendEmail(RESEND_API_KEY, {
    kind: esFundadora ? "bienvenida_fundadora" : "bienvenida_miembro",
    to: email,
    subject: "Bienvenida a Fraccctal",
    html,
  });
}

async function sendInternalNotification(email, application, RESEND_API_KEY, tier, plan = planSocix()) {
  if (!RESEND_API_KEY) return;

  const a = application || {};
  const etiqueta = tier === "member" ? "Nueva miembro" : "Nueva fundadora";
  const categoria = tier === "member"
    ? (hayPruebaDe20Dias() ? `Socix · plan ${plan.nombre.toLowerCase()} (20 días de prueba, después ${plan.cuota})` : `Socix · plan ${plan.nombre.toLowerCase()} (${plan.cuota} desde el 3 de enero de 2027)`)
    : "Fundadora (11 €/mes desde el 3 de enero de 2027)";
  const html = `
    <p>${etiqueta}: <strong>${a.nombre || ""} ${a.apellido || ""}</strong></p>
    <ul>
      <li>Categoría: <strong>${categoria}</strong></li>
      <li>Email: ${email}</li>
      <li>Teléfono: ${a.telefono || "-"}</li>
      <li>Edad: ${a.edad ?? "-"}</li>
      <li>Ciudad: ${a.ciudad || "-"} ${a.barrio ? `(${a.barrio})` : ""}</li>
      <li>Qué la trae: ${a.que_te_trae || "-"}</li>
      <li>Expectativa: ${a.expectativa || "-"}</li>
      <li>Quiere compartir: ${a.compartir || "-"}</li>
      <li>Cómo se enteró: ${a.como_te_entero || "-"}</li>
    </ul>
  `;

  await sendEmail(RESEND_API_KEY, {
    kind: "aviso_interno_alta",
    to: NOTIFICACION_EMAIL,
    subject: `${etiqueta}: ${a.nombre || email}`,
    html,
  });
}

// Entrada a un encuentro puntual (taller, etc.) — no crea cuenta ni socia,
// solo confirma el pago, suma la fila en event_tickets (para el cupo) y
// manda la confirmación por email.
// Lista de Brevo "Primerxs amigxs de Fraccctal".
const BREVO_LISTA_AMIGXS = 4;

// Guarda a la segunda persona de un pack amigxs en Brevo, en la lista de amigxs
// del club. Nunca rompe la venta: devuelve un texto para el aviso interno.
async function guardarAmigxEnBrevo(email, nombreCompleto) {
  const { BREVO_API_KEY } = process.env;
  if (!BREVO_API_KEY) return "no guardado en Brevo: falta BREVO_API_KEY";
  const [nombre, ...resto] = (nombreCompleto || "").split(" ");
  try {
    const res = await fetch("https://api.brevo.com/v3/contacts", {
      method: "POST",
      headers: { "api-key": BREVO_API_KEY, "Content-Type": "application/json" },
      body: JSON.stringify({
        email,
        attributes: { NOMBRE: nombre || "", APELLIDOS: resto.join(" ") },
        listIds: [BREVO_LISTA_AMIGXS],
        updateEnabled: true,
      }),
    });
    return res.ok || res.status === 204 ? "guardado en Brevo (Primerxs amigxs)" : `FALLÓ guardar en Brevo: ${res.status}`;
  } catch (err) {
    return `FALLÓ guardar en Brevo: ${err.message}`;
  }
}

// Correo para la segunda persona de un pack amigxs.
function amigxEmailHtml({ contenido, nombre, quien }) {
  const saludo = nombre ? `¡Hola, ${escapeHtml(nombre.split(" ")[0])}!` : "¡Hola!";
  const invita = quien ? `${escapeHtml(quien)} te ha reservado` : "Una persona amiga te ha reservado";
  const avisos = (contenido.avisosAlergias || []).map((t) => `<p>${t}</p>`).join("");
  return `
    <p>${saludo}</p>
    <p>${invita} una plaza en <strong>${contenido.title}</strong>. Tu entrada ya está pagada dentro de un pack amigxs: no tienes que hacer nada para confirmarla.${contenido.capacityWord ? ` Somos ${contenido.capacityWord} personas, y tú eres una de ellas.` : ""}</p>

    <p><strong>Los datos</strong></p>
    <ul>
      <li><strong>${contenido.title}.</strong> ${contenido.typeLabel} con ${contenido.facilitators}.</li>
      <li>${contenido.dateTimeLabel}.</li>
      <li>${contenido.venueLabel}.</li>
    </ul>

    <p><strong>Qué traer</strong></p>
    <p>${contenido.queTraer}</p>
    ${avisos ? `<p><strong>Alergias e intolerancias</strong></p>${avisos}` : ""}

    <p><strong>Súmate a nuestra comunidad digital</strong></p>
    <p>Las novedades del encuentro pasan por ahí, no por email, y es un buen sitio para conocer a las demás personas antes del taller. <strong><a href="${DFOS_LINK}">Súmate al DFOS</a></strong> (toma dos minutos), y <strong><a href="${WHATSAPP_LINK}">al canal de difusión de WhatsApp</a></strong>, donde avisamos las novedades.</p>

    <p><strong>Si no puedes venir</strong></p>
    <p>Avísanos respondiendo a este correo, o díselo a quien te invitó, y vemos cómo resolverlo entre todxs.</p>

    <p>Cualquier duda, responde a este mismo correo y te contestamos nosotras directamente. Somos dos personas, no un buzón automático.</p>

    <p>Nos vemos el ${contenido.dayLabel}.</p>
    <p>Irina y Nat<br>Fraccctal</p>

    <p style="color:#57554a; font-size:0.9rem; margin-top:24px">Recibes este correo porque quien te ha invitado nos dio tu email al reservar. Lo usaremos para lo que tiene que ver con este encuentro y para contarte de vez en cuando cuándo hay encuentros nuevos: te hemos sumado a la lista de amigxs de Fraccctal. Puedes salir cuando quieras, con el enlace de baja de cualquiera de esos correos o respondiendo a este. Fraccctal es un club nacido en Madrid en 2026.</p>
  `;
}

function escapeHtml(v) {
  return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

async function handleEventTicket(session, email, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY }) {
  const eventId = session.metadata?.event_id || "";
  const ticketTier = session.metadata?.ticket_tier || "";
  if (!email || !eventId || !ticketTier) return;

  // Respuesta al campo de alergias del checkout (solo los encuentros que lo piden).
  const campo = (clave) => (session.custom_fields || []).find((f) => f.key === clave)?.text?.value?.trim() || null;
  const alergias = campo("alergias");
  const sinLactosa = session.metadata?.sin_lactosa === "true";
  // Casilla de dificultad auditiva / apoyo para participar, y lo que escribió.
  const necesitaApoyo = session.metadata?.necesita_apoyo === "true";
  const accesibilidad = necesitaApoyo ? campo("apoyo") || "sí (sin detalle)" : null;
  // Pack amigxs: datos de la segunda persona.
  const acompananteNombre = campo("amigx_nombre");
  const acompananteEmail = campo("amigx_email");

  await fetch(`${SUPABASE_URL}/rest/v1/event_tickets`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=ignore-duplicates",
    },
    body: JSON.stringify({
      event_id: eventId,
      ticket_tier: ticketTier,
      email,
      stripe_session_id: session.id,
      status: "paid",
      alergias,
      sin_lactosa: sinLactosa,
      accesibilidad,
      acompanante_nombre: acompananteNombre,
      acompanante_email: acompananteEmail,
    }),
  });

  const contenido = EVENT_EMAIL_CONTENT[eventId];
  if (!contenido) {
    // Encuentro sin copy de email cargado todavía: no inventamos texto —
    // avisamos internamente para completarlo a mano en vez de mandar algo
    // con los datos de otro taller.
    await sendEmail(RESEND_API_KEY, {
      kind: "aviso_interno_falta_copy",
      to: NOTIFICACION_EMAIL,
      subject: `Falta el copy de email para ${eventId}`,
      html: `<p>Se vendió una entrada de <strong>${eventId}</strong> (${email}) pero no hay contenido cargado en EVENT_EMAIL_CONTENT (stripe-webhook.js). Avisale a la persona a mano.</p>`,
    });
    return;
  }

  const esAmigxs = ticketTier === "amigxs";
  // Cualquier respuesta distinta de "ninguna / no / nada" se marca en el asunto del aviso.
  const conAlergia = Boolean(alergias) && !/^\s*(ninguna|ninguno|no|nada|ningun[ao]s?|-)\s*\.?\s*$/i.test(alergias);
  const precio =
    contenido.precios?.[ticketTier] ||
    (ticketTier === "early" ? "20€ (early bird)" : esAmigxs ? "42€ (amigxs, 2 entradas)" : "25€");
  const plazaTexto = esAmigxs ? "tus dos plazas" : "tu plaza";

  // Si ya se hizo fundadorx en esta misma compra, no le repetimos el pitch
  // de la membresía acá — ya le llega su propia carta de bienvenida.
  const esCombo = session.metadata?.tier === "event_founder" || session.metadata?.tier === "event_member";
  // Desde el 3 de enero de 2027 solo compran entrada las socixs: no se les
  // ofrece la membresía que ya tienen.
  // Tampoco a quien ya es socix (en la preventa de socixs, todxs lo son).
  const yaEsSocix = !esCombo && !hayPruebaDe20Dias() && (await esSocixActiva(email, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY));
  const bloqueMembresia = esCombo || hayPruebaDe20Dias() || yaEsSocix
    ? ""
    : `
    <p><strong>¿Y si te haces socix?</strong></p>
    <p>Ser socix de Fraccctal implica esto: acceso a los encuentros y talleres, que desde enero son solo para la comunidad (los talleres facilitados por profesionales se pagan aparte), descuentos con nuestra red de terapeutas y talleristas, un merch de bienvenida, y tu lugar en la comunidad online donde la conversación sigue cada día. Y hoy <strong>ES GRATIS</strong>: no se cobra nada hasta el 3 de enero de 2027.</p>
    <p><strong><a href="https://fraccctal.com/membresia.html">Conoce la membresía →</a></strong></p>
  `;

  const html = `
    <p>¡Hola!</p>
    <p>Ya está: ${plazaTexto} para <strong>${contenido.title}</strong> ${esAmigxs ? "están reservadas" : "está reservada"}.${contenido.capacityWord ? ` Somos ${contenido.capacityWord} personas, y ${esAmigxs ? "sois dos de ellas" : "tú eres una de ellas"}.` : ""}</p>
    <p>Gracias por venir. Fraccctal es un club muy joven (nació en Madrid este año) y cada entrada que se vende es lo que nos permite seguir programando. No lo decimos por cortesía: lo decimos porque es literal.</p>

    <p><strong>Los datos</strong></p>
    <ul>
      <li><strong>${contenido.title}.</strong> ${contenido.typeLabel} con ${contenido.facilitators}.</li>
      <li>${contenido.dateTimeLabel}.</li>
      <li>${contenido.venueLabel}.</li>
      <li>${esAmigxs ? "Tus entradas" : "Tu entrada"}: ${precio}</li>
      ${esAmigxs && acompananteNombre ? `<li>Tu amigx: ${escapeHtml(acompananteNombre)}${acompananteEmail ? ` (${escapeHtml(acompananteEmail)})` : ""}</li>` : ""}
    </ul>

    <p><strong>Qué traer</strong></p>
    <p>${contenido.queTraer}</p>
    ${contenido.avisosAlergias ? `<p><strong>Alergias e intolerancias</strong></p>${contenido.avisosAlergias.map((t) => `<p>${t}</p>`).join("")}${sinLactosa ? `<p>Has marcado que ${esAmigxs ? "alguien del pack es" : "eres"} intolerante a la lactosa: prepararemos una alternativa.</p>` : ""}${esAmigxs ? "<p>Con el pack amigxs has indicado una sola respuesta en el pago: si tu amigx tiene alguna alergia o intolerancia, avísanos también.</p>" : ""}` : ""}

    ${necesitaApoyo ? `<p><strong>Tu participación</strong></p><p>${contenido.apoyoTexto || "Has marcado que tienes alguna dificultad auditiva o necesitas algún apoyo para participar. Gracias por decírnoslo: te escribimos antes del taller para prepararlo contigo."}</p>` : ""}

    <p><strong>Súmate a nuestra comunidad digital</strong></p>
    <p>Todo lo que tiene que ver con tu entrada pasa por ahí, no por email: actualizaciones del encuentro, y la posibilidad de conocer al resto de asistentes antes del taller si te apetece. Llegar con algunas caras ya vistas cambia bastante la experiencia. Es también el lugar donde seguimos encontrándonos y compartiendo reflexiones después de cada taller, y donde vas a tener acceso anticipado a los próximos encuentros, antes de que se abran al público.</p>
    <p><strong><a href="${DFOS_LINK}">Súmate al DFOS</a></strong>, el espacio digital de encuentro de la comunidad donde estamos todxs conectadxs (toma dos minutos), y <strong><a href="${WHATSAPP_LINK}">al canal de difusión de WhatsApp</a></strong>, donde avisamos las novedades.</p>
    ${contenido.dfosCanal ? `<p>${contenido.shortTitle} ya tiene su canal en DFOS: <strong><a href="${contenido.dfosCanal}">entra al canal del taller →</a></strong></p>` : ""}
    ${bloqueMembresia}
    <p><strong>Si necesitas cancelar</strong></p>
    <p>Las entradas no tienen devolución. Si no puedes venir, escríbenos a fraccctal.contact@gmail.com y vemos cómo resolverlo entre todxs.</p>

    <p>${contenido.capacityWord ? `Somos ${contenido.capacityWord} y las plazas` : "Las plazas"} se llenan por el boca a boca. Si se te ocurre alguien a quien esto le vendría bien, reenvíale este correo o pásale el enlace: ${contenido.pageUrl}</p>

    <p>Cualquier duda, responde a este mismo correo y te contestamos nosotras directamente. Somos dos personas, no un buzón automático.</p>

    <p>Nos vemos el ${contenido.dayLabel}.</p>
    <p>Irina y Nat<br>Fraccctal</p>

    <p style="color:#57554a; font-size:0.9rem; margin-top:24px">Fraccctal es un club nacido en Madrid en 2026. Creamos espacios para personas en tránsito (las que tienen la vida más o menos en orden pero sienten que algo no encaja). Cuatro pilares: placer, movimiento, conocimiento y curiosidad espiritual.</p>
  `;
  await sendEmail(RESEND_API_KEY, {
    kind: "entrada_encuentro",
    to: email,
    subject: `Tu plaza · ${contenido.shortTitle}`,
    html,
  });

  // Pack amigxs: la segunda persona recibe su propio correo con los datos del
  // encuentro. Nunca bloquea la venta: si falla, el aviso interno lo cuenta.
  let estadoAmigx = "";
  if (esAmigxs && acompananteEmail) {
    const valido = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(acompananteEmail);
    if (!valido) {
      estadoAmigx = "no enviado: el email no parece válido";
    } else if (acompananteEmail.toLowerCase() === email.toLowerCase()) {
      estadoAmigx = "no enviado: es el mismo email de quien compró";
    } else {
      try {
        const quien = session.customer_details?.name?.trim() || "";
        const r = await sendEmail(RESEND_API_KEY, {
          kind: "entrada_amigx",
          to: acompananteEmail,
          subject: `Tu plaza · ${contenido.shortTitle}`,
          html: amigxEmailHtml({ contenido, nombre: acompananteNombre, quien }),
        });
        estadoAmigx = r?.ok ? "correo enviado" : "correo FALLÓ: Resend rechazó el envío";
        estadoAmigx += " · " + (await guardarAmigxEnBrevo(acompananteEmail, acompananteNombre));
      } catch (err) {
        console.error("correo a la segunda persona del pack falló", err.message);
        estadoAmigx = `correo FALLÓ: ${err.message}`;
      }
    }
  }

  await sendEmail(RESEND_API_KEY, {
    kind: "aviso_interno_entrada",
    to: NOTIFICACION_EMAIL,
    subject: `Nueva entrada (${ticketTier}): ${email}${conAlergia ? " · CON ALERGIA/INTOLERANCIA" : ""}${sinLactosa ? " · SIN LACTOSA" : ""}${necesitaApoyo ? " · NECESITA APOYO" : ""}`,
    html: `<p>Nueva entrada vendida para ${eventId}.</p><ul><li>Tier: ${ticketTier}</li><li>Email: ${email}</li>${necesitaApoyo ? `<li><strong>Dificultad auditiva o apoyo para participar: ${escapeHtml(accesibilidad)}. Hay que escribirle antes del taller.</strong></li>` : ""}${alergias ? `<li><strong>Alergias o intolerancias: ${escapeHtml(alergias)}</strong></li>` : ""}${sinLactosa ? `<li><strong>Intolerancia a la lactosa: SÍ, preparar alternativa${esAmigxs ? " (en el pack, no sabemos si es quien compró o su amigx)" : ""}</strong></li>` : ""}${acompananteNombre || acompananteEmail ? `<li>Segunda persona del pack: ${escapeHtml(acompananteNombre || "—")} · ${escapeHtml(acompananteEmail || "—")}${estadoAmigx ? ` — correo a esa persona: <strong>${escapeHtml(estadoAmigx)}</strong>` : ""}</li>` : ""}<li>Sesión: ${session.id}</li></ul>`,
  });
}

// Alta de socia (fundadora o miembro general): guarda la fila en Supabase,
// dispara el magic link de respaldo, y manda el email de bienvenida + la
// notificación interna. Compartido entre el alta "sola" (metadata.tier ===
// "founder"/"member") y la combinada con entrada a un encuentro
// (metadata.tier === "event_founder").
async function handleMembershipAccount(session, email, tier, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY }) {
  if (!email) return;

  const accountTable = tier === "member" ? "members" : "founders";
  const applicationTable = tier === "member" ? "member_applications" : "founder_applications";

  // Guardar (o actualizar) la fila de la persona. Requiere que la columna
  // "email" tenga una restricción UNIQUE en Supabase para que el upsert funcione.
  await fetch(`${SUPABASE_URL}/rest/v1/${accountTable}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "resolution=merge-duplicates",
    },
    body: JSON.stringify({
      email,
      stripe_customer_id: session.customer,
      stripe_subscription_id: session.subscription,
      status: "active",
    }),
  });

  // Disparar un magic link de respaldo (por si vuelve otro día desde otro
  // dispositivo). El primer acceso normalmente ya lo dio founder-auto-login.js /
  // member-auto-login.js directo desde el pago, sin pasar por el email.
  const redirectTo = encodeURIComponent("https://fraccctal.com/preventa.html");
  await fetch(`${SUPABASE_URL}/auth/v1/otp?redirect_to=${redirectTo}`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ email, create_user: true }),
  });

  const application = await getApplication(email, applicationTable, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const plan = planSocix(session.metadata?.plan);
  await sendWelcomeEmail(email, application, RESEND_API_KEY, tier, plan);
  await sendInternalNotification(email, application, RESEND_API_KEY, tier, plan);
}

exports.handler = async (event) => {
  const { STRIPE_WEBHOOK_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY } =
    process.env;

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;

  const signatureHeader = event.headers["stripe-signature"];
  if (!verifyStripeSignature(rawBody, signatureHeader, STRIPE_WEBHOOK_SECRET)) {
    return { statusCode: 400, body: "Firma inválida" };
  }

  const stripeEvent = JSON.parse(rawBody);

  // Una suscripción de socia terminó (baja pedida, o cancelada por impago):
  // cierre automático en Supabase, Brevo y Notion + aviso a Gmail.
  if (stripeEvent.type === "customer.subscription.deleted") {
    await procesarBaja(stripeEvent.data.object, process.env);
    return { statusCode: 200, body: "ok" };
  }

  // Una socia pidió la baja desde el portal (que cancela "al final del periodo").
  // Si todavía está en periodo de prueba no ha pagado nada, así que no hay
  // periodo abonado que respetar: se cancela ya, y eso dispara el evento
  // "deleted" de arriba. Si ya pagaba, la baja corre hasta fin de periodo y
  // solo te avisamos.
  if (stripeEvent.type === "customer.subscription.updated") {
    const sub = stripeEvent.data.object;
    const prev = stripeEvent.data.previous_attributes || {};
    const acabaDePedirla =
      (sub.cancel_at_period_end === true && "cancel_at_period_end" in prev) ||
      (sub.cancel_at && "cancel_at" in prev && !prev.cancel_at);
    if (acabaDePedirla && (await esSuscripcionDeSocia(sub.id, { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY }))) {
      if (sub.status === "trialing") {
        const res = await fetch(`https://api.stripe.com/v1/subscriptions/${encodeURIComponent(sub.id)}`, {
          method: "DELETE",
          headers: { Authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ "cancellation_details[comment]": "Baja pedida desde el portal durante el periodo de prueba (sin cobros)" }).toString(),
        });
        if (!res.ok) return { statusCode: 500, body: "No se pudo cancelar la suscripción en periodo de prueba" };
      } else {
        const fin = sub.cancel_at || sub.current_period_end || sub.items?.data?.[0]?.current_period_end;
        await avisoInterno({
          kind: "aviso_interno_baja_pedida",
          subject: "Una socia ha pedido la baja (efectiva al final del periodo)",
          intro: "Una socia ha cancelado desde el portal; seguirá activa hasta el final del periodo ya abonado y el cierre automático correrá entonces.",
          pares: [
            ["Suscripción", sub.id],
            ["Fin del periodo", fin ? new Date(fin * 1000).toLocaleDateString("es-ES", { timeZone: "Europe/Madrid" }) : ""],
          ],
        });
      }
    }
    return { statusCode: 200, body: "ok" };
  }

  if (stripeEvent.type === "checkout.session.completed") {
    const session = stripeEvent.data.object;
    // En minúsculas: así las filas de socia y las comprobaciones coinciden siempre.
    const email = (session.customer_email || (session.customer_details && session.customer_details.email) || "").trim().toLowerCase() || undefined;
    const deps = { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY };

    if (session.metadata?.tier === "event") {
      await handleEventTicket(session, email, deps);
      return { statusCode: 200, body: "ok" };
    }

    if (session.metadata?.tier === "event_founder") {
      // Compró entrada Y se sumó como fundadora en la misma Checkout Session
      // (mode:"subscription" con la entrada como line item de una sola vez).
      // Se procesan las dos altas: la entrada al encuentro y la cuenta de
      // fundadora, cada una con su propio email de confirmación.
      await handleEventTicket(session, email, deps);
      await handleMembershipAccount(session, email, "founder", deps);
      return { statusCode: 200, body: "ok" };
    }

    if (session.metadata?.tier === "event_member") {
      // Compró entrada Y se sumó como miembrx en la misma Checkout Session.
      await handleEventTicket(session, email, deps);
      await handleMembershipAccount(session, email, "member", deps);
      return { statusCode: 200, body: "ok" };
    }

    const tier = session.metadata?.tier === "member" ? "member" : "founder";
    await handleMembershipAccount(session, email, tier, deps);
  }

  return { statusCode: 200, body: "ok" };
};
