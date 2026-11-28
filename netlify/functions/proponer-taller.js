// Formulario "Propón un taller" (proponer-taller.html). Guarda la propuesta en
// Supabase (tabla propuestas_talleres), avisa a fraccctal.contact con todos los
// datos y manda a la tallerista un acuse de recibo ("respondemos en 10 días").
// Los dos correos quedan en email_log.
//
// Variables de entorno: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY

const { sendEmail } = require("./lib/send-email");
const { avisoInterno } = require("./lib/notify-internal");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PILARES = ["placer", "movimiento", "conocimiento", "espiritualidad"];

// campo: [obligatorio, largo máximo]
const CAMPOS = {
  nombre: [true, 120],
  nombre_publico: [false, 120],
  email: [true, 200],
  telefono: [false, 40],
  ciudad: [false, 100],
  instagram: [true, 200],
  otro_enlace: [true, 300],
  colectivo: [false, 300],
  bio: [true, 1500],
  formacion: [true, 3000],
  titulo: [true, 200],
  en_una_frase: [true, 300],
  que_pasa: [true, 4000],
  que_es_y_no_es: [true, 3000],
  que_se_llevan: [true, 2000],
  lo_has_dado: [false, 2000],
  experiencia_previa: [false, 500],
  idioma: [false, 100],
  duracion: [false, 100],
  aforo: [false, 100],
  necesidades_espacio: [false, 2000],
  materiales: [false, 2000],
  que_traer: [false, 1000],
  avisos: [false, 1000],
  accesibilidad: [false, 1500],
  disponibilidad: [false, 1000],
  acuerdo_economico: [false, 2000],
  como_nos_conociste: [false, 500],
  algo_mas: [false, 3000],
};

const ETIQUETAS = {
  nombre: "Nombre",
  nombre_publico: "Cómo quiere aparecer",
  email: "Email",
  telefono: "Teléfono / WhatsApp",
  ciudad: "Ciudad",
  instagram: "Instagram",
  otro_enlace: "Web / LinkedIn / otro",
  colectivo: "Colectivo o proyecto",
  bio: "Bio corta",
  formacion: "Formación y trayectoria",
  titulo: "Título provisional",
  en_una_frase: "En una frase",
  que_pasa: "Qué pasa en el taller",
  que_es_y_no_es: "Qué es y qué no es",
  que_se_llevan: "Qué se llevan",
  pilares: "Pilares",
  lo_has_dado: "¿Lo ha dado antes?",
  experiencia_previa: "Experiencia previa necesaria",
  idioma: "Idioma",
  duracion: "Duración",
  aforo: "Personas (mín.–máx.)",
  necesidades_espacio: "Necesidades del espacio",
  materiales: "Materiales y coste",
  que_traer: "Qué traen las asistentes",
  avisos: "Avisos",
  accesibilidad: "Accesibilidad",
  disponibilidad: "Disponibilidad",
  acuerdo_economico: "Acuerdo económico",
  como_nos_conociste: "Cómo nos conoció",
  algo_mas: "Algo más",
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

const respuesta = (statusCode, obj) => ({ statusCode, body: JSON.stringify(obj) });

exports.handler = async (event) => {
  if (event.httpMethod !== "POST") return respuesta(405, { error: "Método no permitido" });

  const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY } = process.env;
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) return respuesta(500, { error: "config" });

  let body;
  try {
    body = JSON.parse(event.body || "{}");
  } catch {
    return respuesta(400, { error: "Body inválido" });
  }

  // Trampa para bots: campo oculto que una persona nunca rellena. Se responde
  // "ok" para no darles pistas, pero no se guarda nada.
  if (String(body.web_empresa || "").trim()) return respuesta(200, { ok: true });
  if (!body.privacidad) return respuesta(400, { error: "privacidad_requerida" });

  const fila = {};
  for (const [campo, [obligatorio, max]] of Object.entries(CAMPOS)) {
    const valor = String(body[campo] ?? "").trim().slice(0, max);
    if (obligatorio && !valor) return respuesta(400, { error: "falta_campo", campo });
    fila[campo] = valor || null;
  }
  fila.email = fila.email.toLowerCase();
  if (!EMAIL_RE.test(fila.email)) return respuesta(400, { error: "email_invalido", campo: "email" });
  fila.pilares = (Array.isArray(body.pilares) ? body.pilares : []).filter((p) => PILARES.includes(p));

  const sbRes = await fetch(`${SUPABASE_URL}/rest/v1/propuestas_talleres`, {
    method: "POST",
    headers: {
      apikey: SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
      "Content-Type": "application/json",
      Prefer: "return=minimal",
    },
    body: JSON.stringify(fila),
  });
  if (!sbRes.ok) {
    console.error("propuestas_talleres: Supabase respondió", sbRes.status, await sbRes.text().catch(() => ""));
    return respuesta(502, { error: "no_guardado" });
  }

  // Aviso interno con toda la propuesta. Nunca rompe el flujo.
  await avisoInterno({
    kind: "aviso_interno_propuesta_taller",
    subject: `Propuesta de taller · ${fila.titulo} (${fila.nombre})`,
    intro: "Nueva propuesta de taller desde la web. Para contestarle, responde a su email.",
    pares: Object.keys(ETIQUETAS).map((k) => [ETIQUETAS[k], k === "pilares" ? fila.pilares.join(", ") : fila[k]]),
  });

  // Acuse de recibo a la tallerista.
  if (RESEND_API_KEY) {
    try {
      const nombre = (fila.nombre_publico || fila.nombre).split(" ")[0];
      await sendEmail(RESEND_API_KEY, {
        kind: "acuse_propuesta_taller",
        to: fila.email,
        subject: "Recibimos tu propuesta · Fraccctal",
        html: `
          <p>Hola, ${esc(nombre)}:</p>
          <p>Gracias por proponernos <strong>${esc(fila.titulo)}</strong>. Ya nos llegó tu propuesta y la vamos a leer con calma.</p>
          <p>Te respondemos en un plazo de 10 días, a este mismo correo.</p>
          <p>Si mientras tanto quieres añadir algo, responde a este correo y nos llega directamente a nosotras.</p>
          <p>Irina y Nat<br>Fraccctal</p>
        `,
      });
    } catch (err) {
      console.error("propuesta taller: acuse falló", err.message);
    }
  }

  return respuesta(200, { ok: true });
};
