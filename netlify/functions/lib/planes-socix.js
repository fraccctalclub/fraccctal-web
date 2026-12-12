// Planes de la membresía general (socix), desde el 12 de diciembre de 2026.
// Antes era un único precio de 22 €/mes (price_1U3d9YCYD2PjyybifMA37mNP, ya
// sin uso). Ningún plan puede salir a 11 €/mes o menos: ese es el precio de
// haber sido fundadorx.
//
// Los ids son precios de Stripe (modo real) del producto prod_V3keUEQK0DiQ2T.

const PLANES = {
  mensual: {
    priceId: "price_1UlsB3CYD2Pjyybi8Ve9MZbm",
    importe: 15,
    nombre: "Mensual",
    cuota: "15 € al mes", // "tu cuota es de …"
    cobro: "15 € al mes", // "después se cobran …"
  },
  semestral: {
    priceId: "price_1UlsB4CYD2PjyybiXivAhhYJ",
    importe: 80,
    nombre: "Semestral",
    cuota: "80 € cada seis meses (13,33 € al mes)",
    cobro: "80 € por seis meses, y se renueva cada seis meses",
  },
  anual: {
    priceId: "price_1UlsB4CYD2PjyybiPhIkhZUv",
    importe: 150,
    nombre: "Anual",
    cuota: "150 € al año (12,50 € al mes)",
    cobro: "150 € por un año, y se renueva cada año",
  },
};

// Cualquier valor desconocido o vacío cae en el plan mensual.
function planSocix(clave) {
  const k = String(clave || "").toLowerCase();
  return { clave: PLANES[k] ? k : "mensual", ...(PLANES[k] || PLANES.mensual) };
}

module.exports = { PLANES, planSocix };
