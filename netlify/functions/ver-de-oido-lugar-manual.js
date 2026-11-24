// Aviso del lugar de "Ver de oído" a quienes compraron entrada antes de que el
// espacio estuviera confirmado (su correo de confirmación decía "estamos
// terminando de confirmar el espacio"). Desde el 16 nov 2026, 20:24 UTC, la
// confirmación ya lleva el lugar, así que solo se escribe a quien compró antes.
//
// Protegida con SYNC_SECRET. Tres modos (parámetro `modo`):
//   lista   (por defecto) solo muestra a quién se enviaría, sin enviar nada
//   prueba  manda un correo de muestra a fraccctal.contact@gmail.com
//   enviar  envía de verdad. Idempotente: quien ya tiene un correo
//           "lugar_encuentro" en email_log no lo vuelve a recibir.
//
// Uso: https://fraccctal.com/.netlify/functions/ver-de-oido-lugar-manual?secret=TU_SYNC_SECRET&modo=prueba

const { sendEmail, NOTIFICACION_EMAIL } = require("./lib/send-email");

const EVENT_ID = "ver-de-oido-2026-12";
const KIND = "lugar_encuentro";
const LUGAR_EN_CONFIRMACION_DESDE = "2026-11-16T20:24:54Z";
const SUBJECT = "Ya tenemos lugar · Ver de oído";

const HTML = `
  <p>¡Hola!</p>
  <p>Cuando compraste tu entrada para <strong>Ver de oído: reconocerse a través de la escucha</strong> te contamos que estábamos terminando de confirmar el espacio. Ya lo tenemos.</p>
  <p>Nos vemos en <strong>Frecuencia</strong>, un espacio de escucha con equipo de alta fidelidad.</p>
  <ul>
    <li>Jueves 17 de diciembre de 2026, de 19:00 a 22:00 h.</li>
    <li>Frecuencia · C. de Lagasca, 103, local derecha, 28006 Madrid (metro Núñez de Balboa).</li>
  </ul>
  <p>Qué traer: auriculares, si quieres.</p>
  <p>Las novedades del encuentro las compartimos en el DFOS: si todavía no has entrado, puedes hacerlo aquí: <a href="https://fraccctal.dfos.com">fraccctal.dfos.com</a></p>
  <p>Cualquier duda, responde a este mismo correo y te contestamos nosotras directamente.</p>
  <p>Nos vemos el 17.</p>
  <p>Irina y Nat<br>Fraccctal</p>
`;

async function destinatarios({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY }) {
  const headers = { apikey: SUPABASE_SERVICE_ROLE_KEY, Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}` };
  const ticketsRes = await fetch(
    `${SUPABASE_URL}/rest/v1/event_tickets?select=email,created_at&event_id=eq.${EVENT_ID}&status=eq.paid&created_at=lt.${LUGAR_EN_CONFIRMACION_DESDE}&order=created_at.asc`,
    { headers }
  );
  if (!ticketsRes.ok) throw new Error(`Error leyendo event_tickets: ${ticketsRes.status}`);
  const logRes = await fetch(`${SUPABASE_URL}/rest/v1/email_log?select=to_email&kind=eq.${KIND}&status=eq.sent`, { headers });
  if (!logRes.ok) throw new Error(`Error leyendo email_log: ${logRes.status}`);
  const yaAvisadas = new Set((await logRes.json()).map((r) => r.to_email.trim().toLowerCase()));

  const vistos = new Set();
  const lista = [];
  for (const t of await ticketsRes.json()) {
    const email = (t.email || "").trim().toLowerCase();
    if (!email || vistos.has(email)) continue;
    vistos.add(email);
    lista.push({ email, compro: t.created_at, yaAvisada: yaAvisadas.has(email) });
  }
  return lista;
}

exports.handler = async (event) => {
  const { SYNC_SECRET, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY } = process.env;
  const q = event.queryStringParameters || {};
  if (!SYNC_SECRET || q.secret !== SYNC_SECRET) {
    return { statusCode: 401, body: JSON.stringify({ error: "No autorizado" }) };
  }
  const modo = q.modo || "lista";
  if (!["lista", "prueba", "enviar"].includes(modo)) {
    return { statusCode: 400, body: JSON.stringify({ error: "modo debe ser lista, prueba o enviar" }) };
  }

  try {
    const lista = await destinatarios({ SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY });
    if (modo === "lista") {
      return { statusCode: 200, body: JSON.stringify({ modo, total: lista.length, lista }) };
    }
    if (modo === "prueba") {
      const r = await sendEmail(RESEND_API_KEY, { kind: `${KIND}_prueba`, to: NOTIFICACION_EMAIL, subject: `[Prueba] ${SUBJECT}`, html: HTML });
      return { statusCode: 200, body: JSON.stringify({ modo, enviado_a: NOTIFICACION_EMAIL, ok: Boolean(r?.ok) }) };
    }
    const enviados = [];
    const fallidos = [];
    for (const d of lista) {
      if (d.yaAvisada) continue;
      const r = await sendEmail(RESEND_API_KEY, { kind: KIND, to: d.email, subject: SUBJECT, html: HTML });
      (r?.ok ? enviados : fallidos).push(d.email);
    }
    return { statusCode: 200, body: JSON.stringify({ modo, enviados, fallidos, ya_avisadas: lista.filter((d) => d.yaAvisada).map((d) => d.email) }) };
  } catch (err) {
    return { statusCode: 500, body: JSON.stringify({ error: err.message }) };
  }
};
