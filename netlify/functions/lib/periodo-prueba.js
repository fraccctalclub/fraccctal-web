// Desde el 3 de enero de 2027 (00:00 hora de Madrid) se acaba el "gratis hasta
// el 3 de enero": cada alta nueva tiene 20 días de prueba gratis (trial de
// Stripe en create-membership-session.js) y después la cuota del plan elegido. Los correos
// automáticos usan esto para cambiar de texto solos ese día.
const INICIO_PRUEBA_20_DIAS = Date.parse("2027-01-03T00:00:00+01:00");

function hayPruebaDe20Dias(ahora = Date.now()) {
  return ahora >= INICIO_PRUEBA_20_DIAS;
}

module.exports = { hayPruebaDe20Dias };
