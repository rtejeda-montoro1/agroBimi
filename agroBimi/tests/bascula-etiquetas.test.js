const test = require("node:test");
const assert = require("node:assert/strict");
const { createElement, loadModule, flush } = require("./helpers");

// Etiquetas automáticas de palet: la tablet con su localStorage (que se
// conserva entre "recargas") y un QZ Tray falso que imprime o falla.
const hoy = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit",
}).format(new Date());

const PALET = { id: 9, codigo: "P-9", secuencia: 9, num_cajas: 60, fecha_completo: hoy,
  lineas: [{ nombre: "Ana", cajas: 60 }] };

async function cargarBascula({ almacen, palets, qz, alRegistrar = () => {}, alert = () => {},
  sesion = async () => ({ data: { session: { user: { id: "operario" } } } }), servidor = null }) {
  const elements = new Map();
  const $ = (id) => {
    if (!elements.has(id)) elements.set(id, createElement());
    return elements.get(id);
  };
  const intervalos = [];
  const bodyClasses = new Set();
  let alCambiarSesion = () => {};
  const db = {
    auth: {
      getSession: sesion,
      onAuthStateChange(f) { alCambiarSesion = f; },
      signOut: async () => ({ error: null }),
    },
    rpc: async (nombre) => {
      if (servidor) return servidor(nombre);
      if (nombre === "bascula_palets") return { data: { cajas_por_palet: 60, palets: palets() }, error: null };
      if (nombre === "bascula_campanas") return { data: [{ id: 1, nombre: "26/27" }], error: null };
      if (nombre === "bascula_emisor") return { data: "", error: null };
      if (nombre === "bascula_registrar") return (await alRegistrar()) || { data: 7, error: null };
      return { data: [], error: null };
    },
  };
  loadModule("bascula.js", {}, {
    window: {
      addEventListener() {}, print() {}, BASCULA_ETIQUETAS: true,
      QZEtiquetas: { imprimir: async (trabajo) => qz(trabajo) },
    },
    document: {
      title: "Báscula",
      visibilityState: "hidden",
      body: { classList: {
        toggle(n, on) { if (on) bodyClasses.add(n); else bodyClasses.delete(n); },
        contains: (n) => bodyClasses.has(n),
      } },
      getElementById: $,
      addEventListener() {},
      querySelectorAll: () => [],
      querySelector: (sel) => (sel === ".bascula-main" ? $("bascula-main") : null),
    },
    navigator: { onLine: true },
    supabase: { createClient: () => db },
    crypto: { randomUUID: () => "uuid-nuevo" },
    setInterval: (f) => { intervalos.push(f); return intervalos.length; },
    localStorage: {
      getItem: (k) => (almacen.has(k) ? almacen.get(k) : null),
      setItem: (k, v) => almacen.set(k, String(v)),
      removeItem: (k) => almacen.delete(k),
    },
    console: { error() {} },
    alert,
  });
  for (let i = 0; i < 12; i++) await flush();
  return {
    $,
    dentro: () => bodyClasses.has("authed"),
    cambiarSesion: (evento, s) => alCambiarSesion(evento, s),
    async cadaMinuto() {
      intervalos.forEach((f) => f());
      for (let i = 0; i < 12; i++) await flush();
    },
  };
}

const leer = (almacen, k) => JSON.parse(almacen.get(k) || "null");
const pesadaPendiente = { uuid: "u1", agricultor_id: 1, nombre: "Ana", campana_id: 1, ciclo: "1",
  cajas: 5, vacias: 0, pesada_en: new Date().toISOString() };

test("bascula keeps a failed automatic label pending and prints it after a reload", async () => {
  // La tablet ya conocía la lista (vacía); la pesada pendiente completa el palet 9.
  const almacen = new Map([
    ["bascula_palets_completos", "[]"],
    ["bascula_pendientes", JSON.stringify([pesadaPendiente])],
  ]);
  let enviada = false;
  const pedidas = [];
  await cargarBascula({
    almacen,
    palets: () => (enviada ? [PALET] : []),
    alRegistrar: () => { enviada = true; },
    qz: async (t) => {
      pedidas.push(t);
      throw Object.assign(new Error("ws"), { aviso: "QZ Tray no está abierto en la tablet." });
    },
  });

  assert.equal(pedidas.length, 1, "lo intentó");
  assert.deepEqual(leer(almacen, "bascula_palets_completos"), [], "no se da por impresa");
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), [9]);

  // Se recarga la página con QZ ya abierto: al entrar sale la pendiente.
  const impresas = [];
  await cargarBascula({ almacen, palets: () => [PALET], qz: async (t) => { impresas.push(t); } });
  assert.equal(impresas.length, 1);
  assert.match(impresas[0].html, /P-9/);
  assert.deepEqual(leer(almacen, "bascula_palets_completos"), [9]);
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), []);

  // Y ya no se vuelve a imprimir.
  const otra = [];
  await cargarBascula({ almacen, palets: () => [PALET], qz: async (t) => { otra.push(t); } });
  assert.equal(otra.length, 0);
});

test("bascula retries a pending label every minute until it prints", async () => {
  const almacen = new Map([
    ["bascula_palets_completos", "[]"],
    ["bascula_etiquetas_pendientes", "[9]"],
  ]);
  let falla = true;
  let intentos = 0;
  const b = await cargarBascula({
    almacen,
    palets: () => [PALET],
    qz: async () => { intentos++; if (falla) throw new Error("apagada"); },
  });
  assert.equal(intentos, 1);
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), [9]);

  falla = false;
  await b.cadaMinuto();
  assert.equal(intentos, 2);
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), []);
  assert.deepEqual(leer(almacen, "bascula_palets_completos"), [9]);

  await b.cadaMinuto();
  assert.equal(intentos, 2, "sin pendientes no pregunta más");
});

test("bascula on first use only notes the complete pallets, without printing old labels", async () => {
  const almacen = new Map();
  const impresas = [];
  await cargarBascula({ almacen, palets: () => [PALET], qz: async (t) => { impresas.push(t); } });
  assert.equal(impresas.length, 0);
  assert.deepEqual(leer(almacen, "bascula_palets_completos"), [9]);
});

test("bascula manual label of an unfinished pallet does not stop its automatic label", async () => {
  const almacen = new Map([["bascula_palets_completos", "[]"]]);
  const enProgreso = { ...PALET, num_cajas: 30, fecha_completo: null };
  const impresas = [];
  const b = await cargarBascula({ almacen, palets: () => [enProgreso], qz: async (t) => { impresas.push(t); } });

  b.$("listaPalets").dispatch("click", { target: { closest: () => ({ dataset: { etiqueta: "9" } }) } });
  for (let i = 0; i < 12; i++) await flush();
  assert.equal(impresas.length, 1);
  assert.deepEqual(leer(almacen, "bascula_palets_completos"), [], "uno en progreso no se apunta");
});

test("bascula does not print by itself the label of a pallet completed from the office", async () => {
  // Tras enviar una pesada la tablet mira los palets: el 9 se completó hoy,
  // pero desde la oficina. El 10, con la pesada: ese sí sale.
  const almacen = new Map([
    ["bascula_palets_completos", "[]"],
    ["bascula_pendientes", JSON.stringify([pesadaPendiente])],
  ]);
  let enviada = false;
  const impresas = [];
  await cargarBascula({
    almacen,
    palets: () => (enviada
      ? [{ ...PALET, completado_en_bascula: false },
        { ...PALET, id: 10, codigo: "P-10", secuencia: 10, completado_en_bascula: true }]
      : []),
    alRegistrar: () => { enviada = true; },
    qz: async (t) => { impresas.push(t); },
  });
  assert.equal(impresas.length, 1);
  assert.match(impresas[0].html, /P-10/);
  assert.deepEqual(leer(almacen, "bascula_palets_completos").sort(), [10, 9].sort(), "el 9 se da por conocido");
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), []);
});

test("bascula daily history opens from its side tab and closes with ✕ or the backdrop", async () => {
  const b = await cargarBascula({ almacen: new Map(), palets: () => [], qz: async () => {} });
  const historico = b.$("historico");
  assert.equal(historico.classList.contains("abierto"), false, "cerrado al entrar");
  assert.equal(b.$("historicoAviso").hidden, true, "sin pendientes no avisa");

  b.$("btnHistorico").dispatch("click");
  assert.equal(historico.classList.contains("abierto"), true);
  assert.equal(b.$("historicoFondo").hidden, false);

  b.$("historicoFondo").dispatch("click");
  assert.equal(historico.classList.contains("abierto"), false);
  assert.equal(b.$("historicoFondo").hidden, true);

  b.$("btnHistorico").dispatch("click");
  b.$("btnCerrarHistorico").dispatch("click");
  assert.equal(historico.classList.contains("abierto"), false);
});

test("bascula history tab warns about an unsent entry only when it gets stuck, not while it is being sent", async () => {
  // El envío no termina nunca: la entrada sigue en la cola.
  const colgado = () => new Promise(() => {});

  const reciente = await cargarBascula({
    almacen: new Map([["bascula_pendientes", JSON.stringify([pesadaPendiente])]]),
    palets: () => [], qz: async () => {}, alRegistrar: colgado,
  });
  assert.equal(reciente.$("historicoAviso").hidden, true, "recién apuntada: sin aviso");

  const vieja = { ...pesadaPendiente, pesada_en: new Date(Date.now() - 60 * 1000).toISOString() };
  const atascada = await cargarBascula({
    almacen: new Map([["bascula_pendientes", JSON.stringify([vieja])]]),
    palets: () => [], qz: async () => {}, alRegistrar: colgado,
  });
  assert.equal(atascada.$("historicoAviso").hidden, false, "un minuto sin enviarse: avisa");
  assert.equal(atascada.$("historicoAviso").textContent, 1);
});

test("bascula does not queue a label twice while the printer is busy with another one", async () => {
  // Dos etiquetas pendientes: la primera se queda imprimiendo y, mientras,
  // salta la comprobación de cada minuto. La segunda ya está en la cola.
  const P8 = { ...PALET, id: 8, codigo: "P-8", secuencia: 8 };
  const almacen = new Map([
    ["bascula_palets_completos", "[]"],
    ["bascula_etiquetas_pendientes", "[8,9]"],
  ]);
  const pedidas = [];
  let soltar;
  const tablet = await cargarBascula({
    almacen,
    palets: () => [P8, PALET],
    qz: (t) => {
      pedidas.push(t.html.match(/P-\d/)[0]);
      return pedidas.length === 1 ? new Promise((r) => { soltar = r; }) : undefined;
    },
  });
  assert.deepEqual(pedidas, ["P-8"]);
  await tablet.cadaMinuto();
  soltar();
  for (let i = 0; i < 12; i++) await flush();
  assert.deepEqual(pedidas, ["P-8", "P-9"], "cada etiqueta una sola vez");
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), []);
});

test("bascula does not retry by itself a label QZ did not answer for, it asks to check", async () => {
  const almacen = new Map([
    ["bascula_palets_completos", "[]"],
    ["bascula_etiquetas_pendientes", "[9]"],
  ]);
  let intentos = 0;
  const avisos = [];
  const tablet = await cargarBascula({
    almacen,
    palets: () => [PALET],
    alert: (m) => avisos.push(m),
    qz: async () => {
      intentos++;
      throw Object.assign(new Error("timeout"), { aviso: "QZ Tray no responde.", sinRespuesta: true });
    },
  });
  assert.equal(intentos, 1);
  assert.match(avisos[0] || "", /Puede que haya salido/);
  assert.deepEqual(leer(almacen, "bascula_etiquetas_pendientes"), []);
  await tablet.cadaMinuto();
  assert.equal(intentos, 1, "no se reintenta sola");
});

test("bascula stays logged in with the saved session when the token cannot be renewed without network", async () => {
  // Token caducado y sin red: supabase-js devuelve «sin sesión» pero la deja guardada.
  const sinRed = async () => ({ data: { session: null },
    error: { name: "AuthRetryableFetchError", message: "Failed to fetch" } });
  const guardada = JSON.stringify({ access_token: "a", refresh_token: "r", expires_at: 1 });
  const almacen = new Map([["bimi-bascula-auth", guardada], ["bascula_palets_completos", "[]"]]);
  const tablet = await cargarBascula({ almacen, palets: () => [], qz: async () => {}, sesion: sinRed });
  assert.equal(tablet.dentro(), true, "no pide el login");

  // La sesión inicial vacía que avisa supabase-js no la saca...
  tablet.cambiarSesion("INITIAL_SESSION", null);
  assert.equal(tablet.dentro(), true);
  // ...un cierre de sesión de verdad, sí.
  tablet.cambiarSesion("SIGNED_OUT", null);
  assert.equal(tablet.dentro(), false);

  // Sin sesión guardada, o con un error que no es de red, sale el login.
  const sinGuardar = await cargarBascula({ almacen: new Map(), palets: () => [], qz: async () => {}, sesion: sinRed });
  assert.equal(sinGuardar.dentro(), false);
  const rechazada = await cargarBascula({ almacen: new Map([["bimi-bascula-auth", guardada]]), palets: () => [],
    qz: async () => {}, sesion: async () => ({ data: { session: null }, error: { name: "AuthApiError" } }) });
  assert.equal(rechazada.dentro(), false);
});

test("bascula shows campaigns and farmers from the tablet copy at once, while the server does not answer", async () => {
  // Sin red, supabase-js tarda en rendirse con el token: getSession y las
  // llamadas se quedan esperando. La báscula tiene que poder usarse ya.
  const nunca = () => new Promise(() => {});
  const almacen = new Map([
    ["bimi-bascula-auth", JSON.stringify({ access_token: "a", refresh_token: "r", expires_at: 1 })],
    ["bascula_cache", JSON.stringify({
      campanas: [{ id: 3, nombre: "26/27" }],
      agricultores: [{ id: 1, codigo: 7, nombre: "Ana" }],
      emisor: "", hoy: [], dia: "2000-01-01",
    })],
  ]);
  const tablet = await cargarBascula({ almacen, palets: () => [], qz: async () => {}, sesion: nunca, servidor: nunca });
  assert.equal(tablet.dentro(), true);
  assert.match(tablet.$("selCampana").innerHTML, /26\/27/);
  assert.equal(tablet.$("selCampana").disabled, false);
  assert.match(tablet.$("sugerencias").innerHTML, /Ana/);
});
