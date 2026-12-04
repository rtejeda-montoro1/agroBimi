const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

// Service worker de la báscula con caches y fetch falsos: la tablet abre
// sin red con lo que guardó, y con red coge lo nuevo.
const BASE = "https://ejemplo.github.io/agroBimi/";
const SUPABASE_CDN = "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.118.0/dist/umd/supabase.js";

function cargarSW({ red }) {
  const almacen = new Map();
  const clave = (r) => new URL(typeof r === "string" ? r : r.url, BASE).href.split("?")[0];
  const cache = {
    async add(req) { const r = await red(req.url); if (!r.ok) throw new Error("no"); almacen.set(clave(req), r); },
    async put(req, r) { almacen.set(clave(req), r); },
    async match(req) { return almacen.get(clave(req)); },
  };
  const listeners = {};
  const self = {
    registration: { scope: BASE + "bascula" },
    addEventListener: (t, f) => { listeners[t] = f; },
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "bascula-sw.js"), "utf8"), {
    self,
    caches: { open: async () => cache, keys: async () => [], delete: async () => true },
    fetch: (req) => red(typeof req === "string" ? req : req.url),
    Request: class { constructor(url) { this.url = new URL(url, BASE).href; } },
    URL, Promise, setTimeout, clearTimeout,
  });
  return {
    almacen,
    async instalar() {
      let espera;
      listeners.install({ waitUntil: (p) => { espera = p; } });
      await espera;
    },
    // Devuelve la respuesta del SW, o null si deja pasar la petición.
    async pedir(url, { method = "GET", mode = "cors" } = {}) {
      let respuesta = null;
      listeners.fetch({ request: { url: new URL(url, BASE).href, method, mode }, respondWith: (p) => { respuesta = p; } });
      return respuesta && (await respuesta);
    },
  };
}

const respuesta = (cuerpo) => ({ ok: true, cuerpo, clone() { return this; } });

test("bascula service worker opens the tablet page and its scripts without network", async () => {
  let conRed = true;
  let version = "v1";
  const sw = cargarSW({
    red: async (url) => {
      if (!conRed) throw new TypeError("Failed to fetch");
      return respuesta(`${version} ${url}`);
    },
  });
  await sw.instalar();
  assert.ok(sw.almacen.has(BASE + "bascula.html"));
  assert.ok(sw.almacen.has(BASE + "js/bascula.js"));
  assert.ok(sw.almacen.has(SUPABASE_CDN));

  // Con red: lo propio viene de la red (y se guarda lo nuevo).
  version = "v2";
  assert.match((await sw.pedir("js/bascula.js")).cuerpo, /^v2/);

  // Sin red: la página (también como «bascula», sin .html) y los scripts salen de la copia.
  conRed = false;
  assert.match((await sw.pedir("bascula.html", { mode: "navigate" })).cuerpo, /bascula\.html/);
  assert.match((await sw.pedir("bascula", { mode: "navigate" })).cuerpo, /bascula\.html/);
  assert.match((await sw.pedir("js/bascula.js")).cuerpo, /^v2/);
  assert.match((await sw.pedir(SUPABASE_CDN)).cuerpo, /supabase/);
});

test("bascula service worker does not touch Supabase calls, non-GET requests or the office page", async () => {
  const sw = cargarSW({ red: async (url) => respuesta(url) });
  assert.equal(await sw.pedir("https://xyz.supabase.co/rest/v1/rpc/bascula_registrar", { method: "POST" }), null);
  assert.equal(await sw.pedir("https://xyz.supabase.co/rest/v1/parametros"), null);
  assert.equal(await sw.pedir("bascula.html", { method: "POST" }), null);
  assert.equal(await sw.pedir("index.html"), null);
  assert.equal(await sw.pedir("js/liquidaciones.js"), null);
});
