// =====================================================================
//  Service worker de la báscula
//  Guarda en la tablet una copia de la página y de sus scripts para que,
//  si se recarga o se enciende sin red, la báscula abra igual y siga
//  apuntando pesadas en su cola (se envían al volver la red).
//  - Archivos propios: primero la red (así una versión nueva llega en
//    cuanto se recarga con red) y, si no hay, la copia guardada.
//  - Librerías de la CDN: van con versión fija en la URL, no cambian; se
//    sirve la copia guardada.
//  - Lo demás (Supabase, QZ Tray...) no se toca: pasa directo a la red.
//  Solo controla bascula.html (se registra con scope «./bascula»), no la
//  web de la oficina.
// =====================================================================

const CACHE = "bascula-v1";

const PROPIOS = [
  "bascula.html",
  "styles.css",
  "bascula.css",
  "config.js",
  "js/login-bloqueo.js",
  "js/qz-etiquetas.js",
  "js/bascula.js",
  "logo_web.png",
];

const CDN = [
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.js",
  "https://cdn.jsdelivr.net/npm/qz-tray@2.3.0/qz-tray.js",
];

// Con red lenta, lo que tarde más que esto se sirve de la copia (si hay).
const ESPERA_RED_MS = 4000;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // Uno a uno: si falla alguno, los demás quedan guardados igual.
    await Promise.all([
      ...PROPIOS.map((url) => cache.add(new Request(url, { cache: "reload" })).catch(() => {})),
      ...CDN.map((url) => cache.add(new Request(url, { mode: "cors" })).catch(() => {})),
    ]);
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const claves = await caches.keys();
    await Promise.all(claves.filter((k) => k.startsWith("bascula-") && k !== CACHE)
      .map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

function esPropio(url) {
  const base = new URL(self.registration.scope);
  // GitHub Pages sirve bascula.html también como «bascula», sin .html.
  return url.origin === base.origin &&
    PROPIOS.some((p) => {
      const ruta = new URL(p, base).pathname;
      return url.pathname === ruta || url.pathname === ruta.replace(/\.html$/, "");
    });
}

async function primeroRed(request) {
  const cache = await caches.open(CACHE);
  const red = fetch(request).then((respuesta) => {
    if (respuesta.ok) cache.put(request, respuesta.clone()).catch(() => {});
    return respuesta;
  });
  const guardada = await cache.match(request, { ignoreSearch: true, ignoreVary: true })
    // «bascula» sin .html es la misma página.
    ?? (request.mode === "navigate" ? await cache.match("bascula.html", { ignoreVary: true }) : undefined);
  if (!guardada) return red;
  let temporizador;
  const tarde = new Promise((resolve) => {
    temporizador = setTimeout(() => resolve(guardada), ESPERA_RED_MS);
  });
  return Promise.race([red.catch(() => guardada), tarde])
    .finally(() => clearTimeout(temporizador));
}

async function primeroCopia(request) {
  const cache = await caches.open(CACHE);
  const guardada = await cache.match(request, { ignoreVary: true });
  if (guardada) return guardada;
  const respuesta = await fetch(request);
  if (respuesta.ok) cache.put(request, respuesta.clone()).catch(() => {});
  return respuesta;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (CDN.includes(url.href)) {
    event.respondWith(primeroCopia(request));
  } else if (esPropio(url)) {
    event.respondWith(primeroRed(request));
  }
});
