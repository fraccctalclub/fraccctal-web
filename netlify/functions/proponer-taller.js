// Formulario "Propón un taller" (proponer-taller.html). Cada propuesta:
//   1) se guarda en Supabase (tabla propuestas_talleres), la copia de seguridad;
//   2) crea una ficha en la base de Notion "Propuestas de talleres" (BBDD), que
//      es donde la leemos y le cambiamos el estado;
//   3) avisa a fraccctal.contact con todos los datos y el enlace a Notion;
//   4) manda a la tallerista un acuse de recibo ("respondemos en 10 días").
// Si Notion falla, la propuesta sigue guardada y el aviso interno lo dice.
//
// Variables de entorno: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY,
// NOTION_TOKEN (la misma integración que sincroniza "Socias y compras")

const { sendEmail } = require("./lib/send-email");
const { avisoInterno } = require("./lib/notify-internal");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PILARES = ["placer", "movimiento", "conocimiento", "espiritualidad"];
const DESPLAZA = ["Sí", "No", "Depende"];
const NOTION_DATABASE_ID = "4269b747-a023-8142-b2aa-d0f183fb0b05"; // "Propuestas de talleres"

// campo: [obligatorio, largo máximo]
const CAMPOS = {
  nombre: [true, 120],
  nombre_publico: [false, 120],
  email: [true, 200],
  telefono: [false, 40],
  ciudad: [true, 100],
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
  se_desplaza: "¿Se desplaza a Madrid?",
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

// "@ana", "ana" o "instagram.com/ana" -> https://instagram.com/ana
function urlInstagram(v) {
  const t = v.trim();
  if (/^https?:\/\//i.test(t)) return t;
  if (/instagram\.com\//i.test(t)) return `https://${t.replace(/^\/+/, "")}`;
  return `https://instagram.com/${t.replace(/^@/, "").replace(/\s+/g, "")}`;
}
function urlConEsquema(v) {
  const t = v.trim();
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

// Notion limita cada trozo de texto a 2000 caracteres.
function textoNotion(t) {
  const trozos = [];
  for (let i = 0; i < t.length; i += 1900) trozos.push({ type: "text", text: { content: t.slice(i, i + 1900) } });
  return trozos;
}

const SECCIONES_FICHA = [
  ["Sobre quien propone", ["nombre_publico", "colectivo", "bio", "formacion"]],
  ["El taller", ["que_pasa", "que_es_y_no_es", "que_se_llevan", "lo_has_dado", "experiencia_previa", "idioma"]],
  ["Formato y logística", ["duracion", "aforo", "necesidades_espacio", "materiales", "que_traer", "avisos", "accesibilidad", "disponibilidad", "acuerdo_economico"]],
  ["Para terminar", ["como_nos_conociste", "algo_mas"]],
];

async function crearFichaNotion(fila, NOTION_TOKEN) {
  if (!NOTION_TOKEN) return null;
  const children = [];
  for (const [titulo, campos] of SECCIONES_FICHA) {
    const conDatos = campos.filter((c) => fila[c]);
    if (!conDatos.length) continue;
    children.push({ object: "block", type: "heading_2", heading_2: { rich_text: textoNotion(titulo) } });
    for (const c of conDatos) {
      children.push({ object: "block", type: "heading_3", heading_3: { rich_text: textoNotion(ETIQUETAS[c]) } });
      children.push({ object: "block", type: "paragraph", paragraph: { rich_text: textoNotion(fila[c]) } });
    }
  }
  const nombrePilar = (p) => p.charAt(0).toUpperCase() + p.slice(1);
  try {
    const res = await fetch("https://api.notion.com/v1/pages", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${NOTION_TOKEN}`,
        "Notion-Version": "2022-06-28",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        parent: { database_id: NOTION_DATABASE_ID },
        properties: {
          Taller: { title: textoNotion(fila.titulo) },
          Tallerista: { rich_text: textoNotion(fila.nombre) },
          Email: { email: fila.email },
          ...(fila.telefono ? { "Teléfono": { phone_number: fila.telefono } } : {}),
          Ciudad: { rich_text: textoNotion(fila.ciudad) },
          "Se desplaza": { select: { name: fila.se_desplaza } },
          Instagram: { url: urlInstagram(fila.instagram).slice(0, 2000) },
          "Otro enlace": { url: urlConEsquema(fila.otro_enlace).slice(0, 2000) },
          Pilares: { multi_select: fila.pilares.map((p) => ({ name: nombrePilar(p) })) },
          "En una frase": { rich_text: textoNotion(fila.en_una_frase) },
        },
        children,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      console.error("propuesta taller: Notion respondió", res.status, data.message || "");
      return null;
    }
    return data.url || null;
  } catch (err) {
    console.error("propuesta taller: Notion falló", err.message);
    return null;
  }
}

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
  fila.se_desplaza = DESPLAZA.includes(body.se_desplaza) ? body.se_desplaza : null;
  if (!fila.se_desplaza) return respuesta(400, { error: "falta_campo", campo: "se_desplaza" });

  const sbHeaders = {
    apikey: SUPABASE_SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
  };
  const sbRes = await fetch(`${SUPABASE_URL}/rest/v1/propuestas_talleres?select=id`, {
    method: "POST",
    headers: { ...sbHeaders, Prefer: "return=representation" },
    body: JSON.stringify(fila),
  });
  if (!sbRes.ok) {
    console.error("propuestas_talleres: Supabase respondió", sbRes.status, await sbRes.text().catch(() => ""));
    return respuesta(502, { error: "no_guardado" });
  }
  const filaId = (await sbRes.json().catch(() => []))[0]?.id;

  // Ficha en Notion. Si falla, la propuesta ya está en Supabase.
  const notionUrl = await crearFichaNotion(fila, process.env.NOTION_TOKEN);
  if (notionUrl && filaId) {
    await fetch(`${SUPABASE_URL}/rest/v1/propuestas_talleres?id=eq.${filaId}`, {
      method: "PATCH",
      headers: { ...sbHeaders, Prefer: "return=minimal" },
      body: JSON.stringify({ notion_url: notionUrl }),
    }).catch(() => {});
  }

  // Aviso interno con toda la propuesta. Nunca rompe el flujo.
  await avisoInterno({
    kind: "aviso_interno_propuesta_taller",
    subject: `Propuesta de taller · ${fila.titulo} (${fila.nombre})`,
    intro: `Nueva propuesta de taller desde la web. Para contestarle, responde a su email. ${
      notionUrl ? `Ficha en Notion: ${notionUrl}` : "OJO: no se pudo crear la ficha en Notion (queda guardada en Supabase, tabla propuestas_talleres)."
    }`,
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
