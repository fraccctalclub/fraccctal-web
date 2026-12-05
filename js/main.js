// Nav y render de encuentros a partir de events.js

function initNav() {
  const toggle = document.querySelector(".nav__toggle");
  const links = document.querySelector(".nav__links");
  if (!toggle || !links) return;
  toggle.addEventListener("click", () => {
    const isOpen = links.classList.toggle("is-open");
    toggle.setAttribute("aria-expanded", String(isOpen));
  });
}

function ticketButton(event) {
  const hasLink = event.ticketsUrl && event.ticketsUrl !== "PEGAR_AQUI_EL_LINK_DE_STRIPE";

  if (event.status === "agotado") {
    return `<span class="btn btn--disabled">Agotado</span>`;
  }
  if (event.status === "proximamente" && !hasLink) {
    return `<span class="btn btn--disabled">Fecha por confirmar</span>`;
  }
  if (!hasLink) {
    return `<span class="btn btn--disabled">Entradas próximamente</span>`;
  }
  const isExternal = event.ticketsUrl.startsWith("http");
  const attrs = isExternal ? ' target="_blank" rel="noopener"' : "";
  return `<a class="btn btn--primary" href="${event.ticketsUrl}"${attrs}>Reservar</a>`;
}

// event.tag puede ser un string ("placer") o un array de varios
// ("placer", "conocimiento") — se pinta un <span class="tag"> por cada uno.
function tagsHTML(event) {
  const tags = Array.isArray(event.tag) ? event.tag : [event.tag];
  return tags
    .filter(Boolean)
    .map((t) => `<span class="tag${t === "reflexion" ? " tag--reflexion" : ""}">${t}</span>`)
    .join("");
}

function dateBlockHTML(event) {
  const thumbSrc = event.flyerThumb || event.flyer;
  const thumb = thumbSrc
    ? `<img class="event-card__thumb" src="${thumbSrc}" alt="" loading="lazy">`
    : "";
  return `
    <div class="event-card__datewrap">
      ${thumb}
      <div class="event-card__date">
        ${event.dateLabel}
        <span>${event.dateMonth}</span>
      </div>
    </div>
  `;
}

function upcomingCardHTML(event) {
  const metaParts = [event.venue, event.city, event.price].filter(Boolean);
  return `
    <article class="event-card">
      ${dateBlockHTML(event)}
      <div class="event-card__body">
        ${tagsHTML(event)}
        <h3>${event.title}</h3>
        <p class="event-card__meta">${metaParts.join(" · ")}</p>
        <p>${event.description}</p>
      </div>
      <div class="event-card__action">${ticketButton(event)}</div>
    </article>
  `;
}

function pastCardHTML(event) {
  const credit = event.facilitators ? `Con ${event.facilitators} · ` : "";
  const action = event.detailUrl
    ? `<a class="btn btn--ghost" href="${event.detailUrl}">Ver encuentro</a>`
    : event.lumaUrl
    ? `<a class="btn btn--ghost" href="${event.lumaUrl}" target="_blank" rel="noopener">Ver en Luma</a>`
    : `<span class="btn btn--disabled">Encuentro pasado</span>`;
  const meta = [event.venue, event.city].filter(Boolean).join(" · ");
  return `
    <article class="event-card event-card--closed">
      ${dateBlockHTML(event)}
      <div class="event-card__body">
        ${tagsHTML(event)}
        <h3>${event.title}</h3>
        <p class="event-card__meta">${credit}${meta}</p>
        <p>${event.description}</p>
      </div>
      <div class="event-card__action">${action}</div>
    </article>
  `;
}

function founderCardHTML(event, yaTieneEntrada) {
  const metaParts = [event.venue, event.city].filter(Boolean);
  const hasFounderPrice = Boolean(event.founderPrice);
  const priceLine = hasFounderPrice
    ? `<span class="tag">Precio fundadora: ${event.founderPrice}</span>`
    : `<span class="tag">${event.price || "Precio fundadora próximamente"}</span>`;
  const hasFounderLink = event.founderTicketsUrl && event.founderTicketsUrl !== "";
  const isExternalFounderLink = hasFounderLink && event.founderTicketsUrl.startsWith("http");
  const founderAttrs = isExternalFounderLink ? ' target="_blank" rel="noopener"' : "";
  const founderLabel = hasFounderPrice ? "Reservar con precio fundadora" : "Ver entradas";
  const action = yaTieneEntrada
    ? `<a class="btn btn--ghost" href="#mis-entradas">Ya tienes entrada</a>`
    : hasFounderLink
    ? `<a class="btn btn--primary" href="${event.founderTicketsUrl}"${founderAttrs}>${founderLabel}</a>`
    : `<span class="btn btn--disabled">Preventa próximamente</span>`;
  return `
    <article class="event-card">
      ${dateBlockHTML(event)}
      <div class="event-card__body">
        ${tagsHTML(event)}
        <h3>${event.title}</h3>
        <p class="event-card__meta">${metaParts.join(" · ")}</p>
        <p>${event.description}</p>
        <p style="margin-top:10px">${priceLine}</p>
      </div>
      <div class="event-card__action">${action}</div>
    </article>
  `;
}

// conEntrada: ids de encuentros para los que la socix ya tiene entrada (llega
// después, con "Mis entradas"); en esas tarjetas el botón dice "Ya tienes entrada".
function renderFounderEvents(containerId, conEntrada = []) {
  const el = document.getElementById(containerId);
  if (!el || typeof FRACCCTAL_EVENTS === "undefined") return;
  const upcoming = FRACCCTAL_EVENTS.filter((e) => e.status !== "cerrado");
  el.innerHTML = upcoming.length
    ? upcoming.map((e) => founderCardHTML(e, conEntrada.includes(e.id))).join("")
    : `<p>Todavía no hay encuentros abiertos para preventa.</p>`;
}

// "Mis entradas" de la zona de socixs: recibe lo que devuelve la función
// my-tickets ({ event_id, tier, plazas, invitadx }) y lo cruza con el catálogo
// de encuentros. Arriba, los próximos (con fecha, hora y lugar); abajo, a los
// que ya fue.
// opciones.nueva: id del encuentro recién comprado (vuelve de Stripe); su
// entrada sale destacada.
function renderMisEntradas(containerId, entradas, opciones = {}) {
  const el = document.getElementById(containerId);
  if (!el || typeof fraccctalEvento !== "function") return;

  const conEvento = (entradas || [])
    .map((t) => ({ ...t, ev: fraccctalEvento(t.event_id) }))
    .filter((t) => t.ev);
  const proximas = conEvento
    .filter((t) => t.ev.status !== "cerrado")
    .sort((a, b) => (a.ev.dateSort < b.ev.dateSort ? -1 : 1));
  const pasadas = conEvento
    .filter((t) => t.ev.status === "cerrado")
    .sort((a, b) => (a.ev.dateSort < b.ev.dateSort ? 1 : -1));

  const tz = { timeZone: "Europe/Madrid" };
  const cuando = (ev) => {
    if (!ev.startsAt) return ev.dateSort ? new Date(`${ev.dateSort}T12:00:00`).toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", ...tz }) : "";
    const d = new Date(ev.startsAt);
    const dia = d.toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long", ...tz });
    const hora = d.toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit", ...tz });
    return `${dia.charAt(0).toUpperCase()}${dia.slice(1)} · ${hora} h`;
  };
  const tipo = (t) => {
    if (t.invitadx) return "Te reservaron plaza en un pack amigxs";
    if (t.tier === "organizacion") return "Organizadoras";
    const nombre = { early: "Early bird", general: "General", amigxs: "Pack amigxs" }[t.tier] || "Entrada";
    return `${nombre} · ${t.plazas} ${t.plazas === 1 ? "plaza" : "plazas"}`;
  };
  const donde = (ev) => {
    if (!ev.venue) return `<p class="entrada__donde">El lugar se avisa en el DFOS y por correo.</p>`;
    const sitio = [ev.venue, ev.address].filter(Boolean).join(" · ");
    const mapa = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([ev.venue, ev.address || ev.city].filter(Boolean).join(", "))}`;
    return `<p class="entrada__donde">${sitio} · <a href="${mapa}" target="_blank" rel="noopener">Cómo llegar</a></p>`;
  };

  const proximasHTML = proximas.length
    ? `<ul class="entradas">${proximas
        .map(
          (t) => `
        <li class="entrada${t.event_id === opciones.nueva ? " entrada--nueva" : ""}">
          ${t.event_id === opciones.nueva ? `<span class="entrada__nueva">¡nueva!</span>` : ""}
          <div class="entrada__talon">
            ${t.ev.flyerThumb || t.ev.flyer ? `<img src="${t.ev.flyerThumb || t.ev.flyer}" alt="" loading="lazy">` : ""}
            <span class="entrada__dia">${t.ev.dateLabel}<span>${t.ev.dateMonth}</span></span>
          </div>
          <div class="entrada__cuerpo">
            <h4><a href="${t.ev.detailUrl}">${t.ev.title}</a></h4>
            <p class="entrada__cuando">${cuando(t.ev)}</p>
            ${donde(t.ev)}
            <p class="entrada__tipo">${tipo(t)}</p>
          </div>
        </li>`
        )
        .join("")}</ul>`
    : `<p class="mis-entradas__vacio">Todavía no tienes entrada para ningún próximo encuentro.</p>`;

  const pasadasHTML = pasadas.length
    ? `<h3 class="mis-entradas__titulo">Encuentros a los que asististe</h3>
       <ul class="asistidos">${pasadas
         .map(
           (t) => `
         <li><a href="${t.ev.detailUrl}">
           ${t.ev.flyerThumb || t.ev.flyer ? `<img src="${t.ev.flyerThumb || t.ev.flyer}" alt="" loading="lazy">` : ""}
           <span class="asistidos__titulo">${t.ev.title}</span>
           <span class="asistidos__fecha">${t.ev.dateLabel} ${t.ev.dateMonth.toLowerCase()}</span>
         </a></li>`
         )
         .join("")}</ul>`
    : "";

  el.innerHTML = `<h3 class="mis-entradas__titulo">Tus próximos encuentros</h3>${proximasHTML}${pasadasHTML}`;
}

function renderFeaturedEvent(containerId) {
  const el = document.getElementById(containerId);
  if (!el || typeof FRACCCTAL_EVENTS === "undefined") return;
  const next =
    FRACCCTAL_EVENTS.find((e) => e.status === "abierto") ||
    FRACCCTAL_EVENTS.find((e) => e.status === "proximamente") ||
    FRACCCTAL_EVENTS.find((e) => e.status !== "cerrado");
  if (!next) return;
  el.innerHTML = upcomingCardHTML(next);
}

function renderEventsList(upcomingId, pastId) {
  if (typeof FRACCCTAL_EVENTS === "undefined") return;
  const upcomingEl = document.getElementById(upcomingId);
  const pastEl = pastId ? document.getElementById(pastId) : null;

  const upcoming = FRACCCTAL_EVENTS.filter((e) => e.status !== "cerrado");
  const past = FRACCCTAL_EVENTS.filter((e) => e.status === "cerrado");

  if (upcomingEl) {
    upcomingEl.innerHTML = upcoming.length
      ? upcoming.map(upcomingCardHTML).join("")
      : `<p>Todavía no hay fecha confirmada. Suscríbete al newsletter para enterarte antes que nadie.</p>`;
  }
  if (pastEl) {
    pastEl.innerHTML = past.map(pastCardHTML).join("");
  }
}

// Disponibilidad de una entrada para Google: PreOrder mientras solo pueden comprar
// socixs, InStock cuando queda y SoldOut cuando se agota.
function availabilityDe(e, quedan) {
  if (quedan === 0) return "https://schema.org/SoldOut";
  if (e.publicSaleFrom && Date.now() < Date.parse(e.publicSaleFrom)) return "https://schema.org/PreOrder";
  return "https://schema.org/InStock";
}

async function injectEventSchema() {
  if (typeof FRACCCTAL_EVENTS === "undefined") return;
  const upcoming = FRACCCTAL_EVENTS.filter(
    (e) => e.status !== "cerrado" && e.dateSort && e.title
  );
  if (!upcoming.length) return;

  const abs = (u) => (u && u.startsWith("/") ? `https://fraccctal.com${u}` : u);
  const construir = (estados) => upcoming.map((e, i) => {
    const estado = estados[i];
    const item = {
      "@context": "https://schema.org",
      "@type": "Event",
      name: e.title,
      startDate: e.startsAt || e.dateSort,
      eventAttendanceMode: "https://schema.org/OfflineEventAttendanceMode",
      eventStatus: "https://schema.org/EventScheduled",
      location: {
        "@type": "Place",
        name: e.venue || e.city,
        address: e.city,
      },
      description: e.description,
      organizer: {
        "@type": "Organization",
        name: "Fraccctal",
        url: "https://fraccctal.com/",
      },
    };
    if (e.endsAt) item.endDate = e.endsAt;
    if (e.flyer) item.image = abs(e.flyer);
    if (e.facilitators) item.performer = { "@type": "Person", name: e.facilitators };
    if (e.offers && e.offers.length) {
      item.offers = e.offers.map((o) => {
        const quedan = estado && o.tier && estado[o.tier] ? estado[o.tier].quedan : null;
        const offer = {
          "@type": "Offer",
          name: o.name,
          price: String(o.price),
          priceCurrency: "EUR",
          url: abs(e.ticketsUrl) || "https://fraccctal.com/encuentros.html",
          availability: availabilityDe(e, quedan),
        };
        if (e.publicSaleFrom) offer.validFrom = e.publicSaleFrom;
        return offer;
      });
    }
    return item;
  });
  const serializar = (estados) => {
    const schema = construir(estados);
    return JSON.stringify(schema.length === 1 ? schema[0] : schema);
  };

  // Primero, sin esperar a la red (Google puede fotografiar la página antes de
  // que termine un fetch): la disponibilidad se deduce solo de las fechas.
  const script = document.createElement("script");
  script.type = "application/ld+json";
  script.textContent = serializar([]);
  document.head.appendChild(script);

  // Después, con las plazas que quedan de cada tier en directo.
  const estados = await Promise.all(
    upcoming.map((e) =>
      fetch(`/.netlify/functions/event-status?event=${encodeURIComponent(e.id)}`)
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
    )
  );
  if (estados.some(Boolean)) script.textContent = serializar(estados);
}

document.addEventListener("DOMContentLoaded", initNav);

// Vídeo resumen: la portada lleva su propio botón; al pulsarlo se muestran los
// controles nativos y suena. preload="none": no se descarga hasta entonces.
function initVideosResumen() {
  document.querySelectorAll(".video-resumen").forEach((box) => {
    const video = box.querySelector("video");
    const boton = box.querySelector(".video-resumen__play");
    if (!video || !boton) return;
    boton.addEventListener("click", () => {
      box.classList.add("is-playing");
      video.controls = true;
      video.play().catch(() => {});
      if (typeof umami !== "undefined") umami.track("video_resumen", { video: video.currentSrc.split("/").pop() });
    });
  });
}
document.addEventListener("DOMContentLoaded", initVideosResumen);

// Clips en bucle dentro de la pila de fotos: con movimiento reducido se quedan quietos en el póster.
function initVideosGif() {
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  document.querySelectorAll(".fotos-pila video").forEach((v) => {
    v.removeAttribute("autoplay");
    v.pause();
  });
}
document.addEventListener("DOMContentLoaded", initVideosGif);

// Pila de fotos: la de arriba sale cada 3,2 s y pasa al fondo. Solo se mueve
// mientras se ve en pantalla, y nunca si la persona pidió reducir el movimiento.
function initFotosPila() {
  const quieto = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.querySelectorAll(".fotos-pila").forEach((pila) => {
    const fotos = [...pila.querySelectorAll("img, video")];
    if (!fotos.length) return;
    let orden = fotos.map((_, i) => i);
    const pintar = () => orden.forEach((f, pos) => { fotos[f].dataset.pos = pos; });
    pintar();
    if (quieto || fotos.length < 2) return;

    let timer = null;
    const paso = () => {
      const arriba = fotos[orden[0]];
      arriba.classList.add("sale");
      setTimeout(() => {
        arriba.classList.remove("sale");
        orden = orden.slice(1).concat(orden[0]);
        pintar();
      }, 700);
    };
    const visible = new IntersectionObserver((entradas) => {
      entradas.forEach((e) => {
        if (e.isIntersecting && !timer) timer = setInterval(paso, 3200);
        if (!e.isIntersecting && timer) { clearInterval(timer); timer = null; }
      });
    });
    visible.observe(pila);
  });
}
document.addEventListener("DOMContentLoaded", initFotosPila);

// Home: el bucle de fotos solo corre cuando se ve, y no corre con movimiento reducido.
function initComunidadLoop() {
  const video = document.querySelector(".comunidad-loop video");
  if (!video) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    video.removeAttribute("autoplay");
    video.pause();
    return;
  }
  if (!("IntersectionObserver" in window)) return;
  new IntersectionObserver((entradas) => {
    entradas.forEach((e) => (e.isIntersecting ? video.play().catch(() => {}) : video.pause()));
  }, { threshold: 0.2 }).observe(video);
}
document.addEventListener("DOMContentLoaded", initComunidadLoop);

// Subrayados amarillos: se pintan cuando el texto entra en pantalla.
function initSubrayados() {
  const marcas = document.querySelectorAll(".subrayado");
  if (!marcas.length || !("IntersectionObserver" in window)) return;
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  // Se esconden sin animar (si no, se verían encogerse antes de pintarse).
  marcas.forEach((m) => { m.style.transition = "none"; });
  document.documentElement.classList.add("js-subrayado");
  void document.body.offsetHeight;
  marcas.forEach((m) => { m.style.transition = ""; });
  const io = new IntersectionObserver((entradas) => {
    entradas.forEach((e) => {
      if (!e.isIntersecting) return;
      setTimeout(() => e.target.classList.add("is-visible"), 250);
      io.unobserve(e.target);
    });
  }, { threshold: 0.8 });
  marcas.forEach((m) => io.observe(m));
}
document.addEventListener("DOMContentLoaded", initSubrayados);

// Home: las frases de asistentes van cambiando solas mientras se ven.
// Con movimiento reducido no cambian solas; el botón "otra frase" siempre funciona.
function initTestimonios() {
  const caja = document.querySelector(".testimonios");
  if (!caja) return;
  const frases = [...caja.querySelectorAll(".frase")];
  if (frases.length < 2) return;
  let i = 0;
  const siguiente = () => {
    frases[i].classList.remove("is-activa");
    i = (i + 1) % frases.length;
    frases[i].classList.add("is-activa");
  };
  caja.querySelector(".testimonios__otra").addEventListener("click", siguiente);
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (!("IntersectionObserver" in window)) return;
  let timer = null, encima = false;
  caja.addEventListener("mouseenter", () => { encima = true; });
  caja.addEventListener("mouseleave", () => { encima = false; });
  new IntersectionObserver((entradas) => {
    entradas.forEach((e) => {
      if (e.isIntersecting && !timer) timer = setInterval(() => { if (!encima) siguiente(); }, 6000);
      if (!e.isIntersecting && timer) { clearInterval(timer); timer = null; }
    });
  }, { threshold: 0.5 }).observe(caja);
}
document.addEventListener("DOMContentLoaded", initTestimonios);
