// =====================================================================
//  Registros
// =====================================================================

(function initRegistrosModule(App) {
  async function abrirAgricultor(agricultor) {
    App.state.agricultorAbierto = agricultor;
    App.state.agrupadoPorFactura = true; // al abrir siempre se muestra agrupado
    // Se vacían antes de cargar: si no, el resumen de rendimiento se pinta
    // un instante con las plantas del agricultor anterior.
    App.state.retiradasAgricultor = [];
    vaciarFiltros();
    primeraPagina = true;
    App.$("nombreAgricultor").innerHTML =
      `<span class="agricultor-codigo">${App.fmtCodigo(agricultor.codigo)}</span>${App.escapar(agricultor.nombre)}`;

    App.mostrarVistaRegistros();
    await cargarRegistros();
    // Las plantas retiradas alimentan el resumen de rendimiento por ciclo
    // que va encima de la tabla.
    await App.cargarRetiradasAgricultor();
  }

  // Reordena los registros agrupando los que comparten Nº de factura,
  // sin tener en cuenta la fecha de entrada. Conserva el orden de
  // aparición del primer registro de cada grupo (que viene por fecha).
  function agruparPorFactura(registros) {
    const grupos = [];
    const indicePorFactura = new Map();

    registros.forEach((r) => {
      const factura = (r.num_factura || "").trim();
      if (factura && indicePorFactura.has(factura)) {
        grupos[indicePorFactura.get(factura)].push(r);
      } else {
        if (factura) indicePorFactura.set(factura, grupos.length);
        grupos.push([r]);
      }
    });

    return grupos.flat();
  }

  function actualizarIconoOrden() {
    App.$("ordenFechaIcono").textContent = App.state.agrupadoPorFactura
      ? "≡"
      : App.state.ordenFechaAsc ? "↑" : "↓";
  }

  async function cargarRegistros() {
    if (!App.state.agricultorAbierto) return;

    // Estado de carga: ocultamos la tabla (y su cabecera) y mostramos un
    // spinner en bloque. Así no se ve la cabecera "colgando" al cambiar de
    // agricultor ni cuando el agricultor no tiene registros.
    App.$("tablaRegistros").hidden = true;
    App.$("registrosVacio").hidden = false;
    App.$("registrosVacio").innerHTML = App.spinner("Cargando registros...");
    App.$("btnExport").disabled = true;
    ["paginacionRegistros", "paginacionRegistrosAbajo"].forEach((id) => {
      const el = App.$(id);
      if (el) el.hidden = true;
    });

    const agricultorId = App.state.agricultorAbierto.id;
    const { data, error } = await App.traerTodo(() => App.db
      .from("registros")
      .select("*")
      .eq("agricultor_id", agricultorId)
      .order("fecha", { ascending: App.state.ordenFechaAsc, nullsFirst: false })
      .order("id"));

    // Si mientras llegaba la respuesta se abrió otro agricultor, se
    // descarta: si no, saldrían sus registros bajo el nombre del nuevo.
    if (App.state.agricultorAbierto?.id !== agricultorId) return;

    if (error) {
      // La tabla está oculta durante la carga; mostramos el error en el bloque.
      App.$("registrosVacio").innerHTML = `<div class="error">Error al cargar: ${App.escapar(error.message)}</div>`;
      return;
    }

    App.state.registrosActuales = data || [];
    refrescarVista();
    // El rendimiento depende de las cajas que acabamos de cargar.
    App.pintarResumenCiclos();
  }

  const FILTROS = ["filtroFacturaReg", "filtroCampanaReg", "filtroCicloReg", "filtroFechaDesde", "filtroFechaHasta"];

  function hayFiltrosActivos() {
    return FILTROS.some((id) => String(App.$(id)?.value || "").trim());
  }

  // Filtra los registros cargados por Nº de factura (texto), campaña,
  // ciclo y rango de fecha de entrada. Todo en cliente sobre
  // registrosActuales: el resumen de rendimiento necesita todos.
  function registrosFiltrados() {
    const texto = App.$("filtroFacturaReg").value.trim().toLowerCase();
    const campana = App.$("filtroCampanaReg")?.value || "";
    const ciclo = App.$("filtroCicloReg")?.value || "";
    const desde = App.$("filtroFechaDesde").value;
    const hasta = App.$("filtroFechaHasta").value;

    return App.state.registrosActuales.filter((r) => {
      if (texto && !(r.num_factura || "").toLowerCase().includes(texto)) return false;
      if (campana && String(r.campana_id ?? "") !== campana) return false;
      if (ciclo && App.cicloValido(r.ciclo) !== ciclo) return false;
      const fecha = r.fecha || "";
      if (desde && (!fecha || fecha < desde)) return false;
      if (hasta && (!fecha || fecha > hasta)) return false;
      return true;
    });
  }

  function vaciarFiltros() {
    FILTROS.forEach((id) => { const el = App.$(id); if (el) el.value = ""; });
  }

  function limpiarFiltros() {
    vaciarFiltros();
    refrescarVista({ primeraPagina: true });
  }

  // Lo que se ve, en el orden de la tabla (filtrado y, si toca, agrupado
  // por factura), todas las páginas juntas.
  function registrosVisibles() {
    const filtrados = registrosFiltrados();
    return App.state.agrupadoPorFactura ? agruparPorFactura(filtrados) : filtrados;
  }

  // Los registros del agricultor ya están todos descargados: las páginas
  // salen de ahí (js/paginacion.js, opción local), sin ir al servidor.
  let paginadorRegistros = null;
  let primeraPagina = true;
  function paginador() {
    paginadorRegistros ||= App.crearPaginador({
      nombre: "Registros",
      consulta: null,
      local: registrosVisibles,
      cuerpoId: "cuerpoRegistros",
      columnas: 8,
      texto: "los registros",
      contadorId: "countRegistros",
      alCargar: (filas, { total }) => pintarRegistros(filas, total),
    });
    return paginadorRegistros;
  }

  // Aplica filtros + agrupación (si procede) y repinta la página. Al
  // cambiar un filtro se vuelve a la primera; al recargar tras guardar,
  // se queda en la que estaba.
  function refrescarVista({ primeraPagina: alPrincipio = false } = {}) {
    if (alPrincipio || primeraPagina) paginador().filtrar();
    else paginador().cargar();
    primeraPagina = false;
    actualizarIconoOrden();
  }

  function pintarRegistros(registros, total = registros.length) {
    ocultarPopoverCajas(); // el repintado invalida los botones actuales
    const vacio = registros.length === 0;
    const hayTotal = App.state.registrosActuales.length > 0;
    App.$("tablaRegistros").hidden = vacio;
    App.$("registrosVacio").hidden = !vacio;
    // El export descarga todos los registros del agricultor: se habilita si hay alguno.
    App.$("btnExport").disabled = !hayTotal;

    if (vacio) {
      App.$("registrosVacio").textContent = hayTotal && hayFiltrosActivos()
        ? "No hay registros que coincidan con la búsqueda."
        : "Este agricultor todavía no tiene registros.";
    }

    if (!vacio) {
      const conteo = {};
      registros.forEach((r) => {
        const f = (r.num_factura || "").trim();
        if (f) conteo[f] = (conteo[f] || 0) + 1;
      });

      const colorPorFactura = {};
      let i = 0;
      Object.keys(conteo).forEach((f) => {
        if (conteo[f] > 1) colorPorFactura[f] = App.COLORES_FACTURA[i++ % App.COLORES_FACTURA.length];
      });

      App.dom.cuerpoRegistros.innerHTML = registros.map((r) => {
        const f = (r.num_factura || "").trim();
        const color = colorPorFactura[f];
        const attrs = color ? ` class="factura-grupo" style="--factura-bg:${color}"` : "";
        const factCell = color ? "fact-cell" : "";

        const cajasBtn = App.botonCajas(r);
        // Un registro ya liquidado no debe volver a entrar en otra
        // liquidación: se marca para que se vea de un vistazo.
        const liquidado = r.liquidacion_id
          ? '<span class="badge badge-ok badge-mini" title="Registro ya incluido en una liquidación">Liquidado</span>'
          : "";
        const bascula = r.origen === "bascula"
          ? ' <span class="badge badge-mini" title="Apuntado desde la tablet de la báscula">⚖ Báscula</span>'
          : r.origen === "oficina_palet"
            ? ' <span class="badge badge-mini" title="Apuntado en la oficina con paletización: sus cajas van a la cámara">📦 Paletizado</span>'
            : "";

        return `
        <tr${attrs}>
          <td>${App.formatearFecha(r.fecha)}${bascula}</td>
          <td>${App.valor(App.campanaNombre(r.campana_id))}</td>
          <td>${App.valor(r.ciclo)}</td>
          <td class="col-cajas">${cajasBtn}</td>
          <td>${App.formatearFecha(r.fecha_cmr)}</td>
          <td class="${factCell}">${App.valor(r.num_factura)} ${liquidado}</td>
          <td class="col-coment">${App.valor(r.comentarios)}</td>
          <td class="col-acciones">
            <button class="btn-edit btn-sm" data-edit-reg="${r.id}">Editar</button>
            <button class="btn-del btn-sm" data-del-reg="${r.id}">Eliminar</button>
            <button class="btn-fact btn-sm" data-fact-reg="${r.id}"
              title="${r.liquidacion_id ? "Ver su liquidación" : "Liquidar este periodo"}">🧾 ${
              r.liquidacion_id ? "Ver liq." : "Liquidar"}</button>
          </td>
        </tr>`;
      }).join("");
    }

    App.actualizarContador("countRegistros", total, "registro", "registros");
  }

  // -------------------------------------------------------------------
  //  Export: lo filtrado o todos los registros del agricultor
  // -------------------------------------------------------------------
  function cerrarMenuExportReg() {
    const menu = App.$("menuExportReg");
    if (menu) menu.hidden = true;
  }

  // Sin filtros no hay nada que elegir: se exporta todo directamente.
  function pulsarExportRegistros(e) {
    e?.stopPropagation(); // que el clic fuera del menú no lo cierre al abrirlo
    if (!hayFiltrosActivos()) {
      App.exportarExcel(App.state.registrosActuales);
      return;
    }
    const menu = App.$("menuExportReg");
    if (!menu.hidden) {
      menu.hidden = true;
      return;
    }
    App.$("btnExportRegFiltrados").textContent =
      `Vista actual, con los filtros (${App.fmtNum(registrosVisibles().length)} registros)`;
    App.$("btnExportRegTodo").textContent =
      `Todos los registros (${App.fmtNum(App.state.registrosActuales.length)})`;
    menu.hidden = false;
  }

  function exportarRegistrosFiltrados() {
    cerrarMenuExportReg();
    App.exportarExcel(registrosVisibles());
  }

  function exportarRegistrosTodos() {
    cerrarMenuExportReg();
    App.exportarExcel(App.state.registrosActuales);
  }

  function abrirModalRegistro(registro = null) {
    App.dom.formRegistro.reset();
    // Refrescamos el tope de los calendarios: si la pestaña lleva abierta
    // desde ayer, "hoy" ya no es el mismo día.
    App.limitarFechasAHoy(App.dom.modalRegistro);

    if (registro) {
      App.$("modalRegistroTitulo").textContent = "Editar registro";
      App.$("registroId").value = registro.id;
      App.CAMPOS_REGISTRO.forEach(({ id }) => {
        App.$(id).value = registro[id] ?? "";
      });
      // El ciclo es un desplegable (1/2/3, nunca vacío): normalizamos lo que
      // haya guardado y, si no es válido, queda el ciclo 1.
      App.$("ciclo").value = App.cicloValido(registro.ciclo) || "1";
      App.ponerCampana(App.$("campana_id"), registro.campana_id);
      // «Guardar CON paletización» solo al dar de alta: un registro ya
      // guardado no cambia de si va o no a la cámara.
      App.$("btnGuardarConPalet").hidden = true;
    } else {
      App.$("btnGuardarConPalet").hidden = false;
      App.$("modalRegistroTitulo").textContent = "Añadir registro";
      App.$("registroId").value = "";
      App.$("fecha").value = App.hoyISO();
      App.$("ciclo").value = "1";
      App.ponerCampana(App.$("campana_id"));
    }

    App.dom.modalRegistro.classList.add("open");
    App.snapshotModal(App.dom.modalRegistro);
  }

  function leerValor(campo, tipo) {
    const raw = App.$(campo).value.trim();
    if (raw === "") return null;

    if (tipo === "num") {
      return Number(raw);
    }

    return raw;
  }

  // Ninguna fecha puede ser posterior a hoy. El calendario ya deshabilita
  // los días futuros, pero el campo también admite escribir a mano.
  // Devuelve la etiqueta del primer campo con fecha futura, o null.
  function primeraFechaFutura(registro) {
    const campo = App.CAMPOS_REGISTRO
      .filter(({ tipo }) => tipo === "fecha")
      .find(({ id }) => App.esFechaFutura(registro[id]));
    if (!campo) return null;
    const etiqueta = document.querySelector(`label[for="${campo.id}"]`);
    return etiqueta ? etiqueta.textContent.trim() : campo.id;
  }

  // Un doble clic (o Enter + clic) no puede crear dos registros.
  let guardandoRegistro = false;

  async function guardarRegistro(e) {
    e.preventDefault();
    if (guardandoRegistro || !App.state.agricultorAbierto) return;
    const boton = e.submitter || App.dom.formRegistro.querySelector('[type="submit"]');
    guardandoRegistro = true;
    if (boton) boton.disabled = true;
    try {
      await guardarRegistroDatos({ paletizar: Boolean(boton?.dataset && "paletizar" in boton.dataset) });
    } finally {
      guardandoRegistro = false;
      if (boton) boton.disabled = false;
    }
  }

  // Registro ya liquidado:
  //  - En un BORRADOR se puede cambiar o borrar, pero hay que recalcular la
  //    liquidación para que cuadre: se avisa.
  //  - En una liquidación CERRADA o FACTURADA, la base de datos no deja
  //    borrarlo ni cambiar fecha, campaña o cajas (schema.sql sección 20).
  //    El borrado se para aquí con una explicación; en una edición se deja
  //    seguir, porque los comentarios, el ciclo, etc. sí se pueden cambiar
  //    y, si se ha tocado algo protegido, el error de la base de datos lo
  //    explica.
  async function confirmarSiLiquidado(registroId, accion) {
    // Se pregunta a la base de datos: lo que hay en memoria puede estar
    // desfasado (otra pestaña puede haberlo liquidado o cerrado).
    const { data: r, error } = await App.db.from("registros")
      .select("liquidacion_id,liquidaciones(numero,num_factura,estado)")
      .eq("id", registroId).maybeSingle();
    // Sin respuesta no se sabe si está liquidado: mejor no seguir.
    if (error) {
      App.toast("No se pudo comprobar si el registro está liquidado. Inténtalo de nuevo.");
      return false;
    }
    const l = r?.liquidaciones;
    if (!r?.liquidacion_id || !l) return true;

    const cual = `la liquidación ${l.numero || ""}`.trim();
    if (l.estado === "borrador") {
      return confirm(
        `⚠ Este registro está en ${cual}, que todavía es un borrador.\n\n` +
        `Si lo ${accion}, vuelve a calcularla (Editar → Calcular → Guardar) para que cuadre.\n\n` +
        "¿Continuar?");
    }
    if (accion === "eliminas") {
      const factura = l.num_factura ? ` (factura ${l.num_factura})` : "";
      alert(`No se puede eliminar: este registro está en ${cual}${factura}, que ya está ${l.estado}.\n\n` +
        "Lo liquidado no se puede cambiar. Si hay que corregirlo, elimina la liquidación (si no tiene recibo emitido) y vuelve a hacerla.");
      return false;
    }
    return true;
  }

  // paletizar: «Guardar CON paletización». El registro se marca con
  // origen 'oficina_palet' y, como una pesada de la báscula, sus cajas
  // entran en la cámara y la base de datos las reparte en palets
  // (schema.sql, sección 16). Con «Guardar» a secas no entra en la cámara.
  async function guardarRegistroDatos({ paletizar = false } = {}) {

    const id = App.$("registroId").value;
    const registro = { agricultor_id: App.state.agricultorAbierto.id };

    App.CAMPOS_REGISTRO.forEach(({ id: campo, tipo }) => {
      registro[campo] = leerValor(campo, tipo);
    });

    const campoNumericoInvalido = App.CAMPOS_REGISTRO.find(({ id: campo, tipo }) =>
      tipo === "num" && registro[campo] !== null && !Number.isInteger(registro[campo]));
    if (campoNumericoInvalido) {
      const etiqueta = document.querySelector(`label[for="${campoNumericoInvalido.id}"]`);
      App.toast(`"${etiqueta ? etiqueta.textContent.trim() : campoNumericoInvalido.id}" debe ser un número entero.`);
      return;
    }

    const fechaFutura = primeraFechaFutura(registro);
    if (fechaFutura) {
      App.toast(`"${fechaFutura}" no puede ser una fecha futura.`);
      return;
    }

    if (!registro.fecha && App.num(registro.cajas_entradas) > 0) {
      App.toast("Pon la fecha de entrada de las cajas.");
      return;
    }

    const campanaSel = App.$("campana_id").value;
    if (!campanaSel) {
      App.toast("Crea primero una campaña: ningún registro puede ir sin campaña.");
      return;
    }
    registro.campana_id = parseInt(campanaSel, 10);

    if (paletizar && !id) {
      if (!(App.num(registro.cajas_entradas) > 0)) {
        App.toast("Para paletizar, indica las cajas entradas.");
        return;
      }
      // La base de datos no paletiza lo anterior a «Paletizar pesadas
      // desde» (Ajustes): se guardaría sin entrar en la cámara.
      const desde = App.param("paletizado_desde");
      if (desde && registro.fecha && registro.fecha < desde) {
        App.toast(`No se puede paletizar: la fecha es anterior a «Paletizar pesadas desde» (${App.formatearFecha(desde)}, en Ajustes). Usa «Guardar».`);
        return;
      }
      registro.origen = "oficina_palet";
    }

    if (id && !(await confirmarSiLiquidado(id, "modificas"))) return;

    let error;
    if (id) {
      ({ error } = await App.db.from("registros").update(registro).eq("id", id));
    } else {
      ({ error } = await App.db.from("registros").insert(registro));
    }

    if (error) {
      App.toast("Error: " + error.message);
      return;
    }

    App.cerrarModal(App.dom.modalRegistro);
    App.toast(id ? "Registro actualizado" : (registro.origen ? "Registro añadido y paletizado" : "Registro añadido"));
    App.state.agrupadoPorFactura = true; // reagrupa al añadir/editar facturas
    cargarRegistros();
  }

  async function clickRegistros(e) {
    const cajas = e.target.closest("[data-cajas]");
    if (cajas) {
      e.stopPropagation(); // evita que el listener global lo cierre al instante
      alternarPopoverCajas(cajas);
      return;
    }

    const editar = e.target.closest("[data-edit-reg]");
    const eliminar = e.target.closest("[data-del-reg]");
    const facturar = e.target.closest("[data-fact-reg]");

    if (editar) {
      const r = App.state.registrosActuales.find((x) => String(x.id) === editar.dataset.editReg);
      if (r) abrirModalRegistro(r);
      return;
    }

    if (facturar) {
      const r = App.state.registrosActuales.find((x) => String(x.id) === facturar.dataset.factReg);
      if (r) await App.liquidarRegistro(r);
      return;
    }

    if (eliminar) {
      if (!(await confirmarSiLiquidado(eliminar.dataset.delReg, "eliminas"))) return;
      if (!confirm("¿Eliminar este registro? Esta acción no se puede deshacer.")) return;

      const { error } = await App.db.from("registros").delete().eq("id", eliminar.dataset.delReg);
      if (error) {
        App.toast("Error: " + error.message);
        return;
      }

      App.toast("Registro eliminado");
      cargarRegistros();
    }
  }

  // ------------------------------------------------------------------
  //  Popover de cajas (entradas / salidas / descuento / vacías)
  // ------------------------------------------------------------------
  let popoverBtnActivo = null;
  let popoverEditando = false;

  // Campos de cajas del registro: columna, clave en el dataset del botón
  // (data-entradas → dataset.entradas) y etiqueta.
  const CAMPOS_CAJAS = [
    { col: "cajas_entradas", attr: "entradas", key: "entradas", label: "Nº Cajas Entradas" },
    { col: "cajas_salidas", attr: "salidas", key: "salidas", label: "Nº Cajas Salidas" },
    { col: "descuento_kg", attr: "descuento", key: "descuento", label: "Descuento (kg)" },
    { col: "cajas_vacias_retiradas", attr: "vacias", key: "vacias", label: "Cajas Vacías retiradas" },
    { col: "cajas_vacias_devueltas", attr: "vacias-devueltas", key: "vaciasDevueltas", label: "Cajas Vacías devueltas" },
  ];

  // Botón 📦 de la columna de cajas. Lo usan la tabla del agricultor y la
  // búsqueda por campaña, así que vive aquí para no duplicarlo.
  function botonCajas(r) {
    const datos = CAMPOS_CAJAS.map((c) => `data-${c.attr}="${r[c.col] ?? ""}"`).join(" ");
    return `
      <button type="button" class="cajas-btn" title="Ver detalle de cajas"
        data-cajas data-reg-id="${r.id}" ${datos}>📦</button>`;
  }

  function ocultarPopoverCajas() {
    const pop = App.$("cajasPopover");
    if (pop) pop.classList.remove("open");
    popoverBtnActivo = null;
    popoverEditando = false;
  }

  function htmlDetalleCajas(btn) {
    const val = (v) => (v === "" || v == null ? "—" : v);
    // Descuadre de este movimiento: lo que se llevó vacío menos lo que
    // ha vuelto (lleno o vacío). Solo se muestra si hay algo que cuadrar.
    const vacias = App.num(btn.dataset.vacias);
    const descuadre = vacias - App.num(btn.dataset.entradas) - App.num(btn.dataset.vaciasDevueltas);

    return `
      ${CAMPOS_CAJAS.map((c) =>
        `<div class="cajas-fila"><span>${c.label}</span><b>${val(btn.dataset[c.key])}</b></div>`).join("")}
      ${vacias > 0
        ? `<div class="cajas-fila ${descuadre > 0 ? "cajas-descuadre" : ""}">
             <span>Descuadre</span><b>${App.fmtNum(descuadre)}</b></div>`
        : ""}
      <div class="cajas-pop-acciones">
        <button type="button" class="btn-edit btn-sm" data-cajas-editar>✏ Editar</button>
      </div>`;
  }

  function htmlEdicionCajas(btn) {
    return `
      <form id="formCajasPop">
        ${CAMPOS_CAJAS.map((c) => `
          <label class="cajas-fila cajas-fila-edit"><span>${c.label}</span>
            <input type="number" min="0" step="1" placeholder="0"
              name="${c.col}" value="${btn.dataset[c.key] ?? ""}" /></label>`).join("")}
        <div class="cajas-pop-acciones">
          <button type="button" class="btn-ghost btn-sm" data-cajas-cancelar>Cancelar</button>
          <button type="submit" class="btn-primary btn-sm">Guardar</button>
        </div>
      </form>`;
  }

  function mostrarPopoverCajas(btn, editar = false) {
    const pop = App.$("cajasPopover");
    popoverEditando = editar;
    pop.innerHTML = editar ? htmlEdicionCajas(btn) : htmlDetalleCajas(btn);

    // Posición fija anclada al icono (así no lo recorta el scroll de la tabla).
    pop.classList.add("open");
    const r = btn.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    let left = r.left + r.width / 2 - w / 2;
    let top = r.bottom + 8;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    if (top + h > window.innerHeight - 8) top = r.top - h - 8; // si no cabe abajo, arriba
    pop.style.left = `${left}px`;
    pop.style.top = `${top}px`;
    popoverBtnActivo = btn;
    if (editar) pop.querySelector("input")?.focus();
  }

  // Guarda solo las cajas del registro y actualiza el botón y el estado en
  // memoria, sin recargar la tabla (la tabla no muestra estos números).
  async function guardarCajasPopover(e) {
    e.preventDefault();
    const btn = popoverBtnActivo;
    if (!btn) return;

    const cambios = {};
    for (const c of CAMPOS_CAJAS) {
      const raw = e.target.elements[c.col].value.trim();
      const n = raw === "" ? null : Number(raw);
      if (n !== null && (!Number.isInteger(n) || n < 0)) {
        App.toast(`"${c.label}" debe ser un número entero sin signo.`);
        return;
      }
      cambios[c.col] = n;
    }

    const id = btn.dataset.regId;
    if (!(await confirmarSiLiquidado(id, "modificas"))) return;
    const { error } = await App.db.from("registros").update(cambios).eq("id", id);
    if (error) {
      App.toast("Error: " + error.message);
      return;
    }

    CAMPOS_CAJAS.forEach((c) => { btn.dataset[c.key] = cambios[c.col] ?? ""; });
    [App.state.registrosActuales, App.state.registrosCampanaActuales].forEach((lista) => {
      const r = (lista || []).find((x) => String(x.id) === id);
      if (r) Object.assign(r, cambios);
    });
    // El resumen de rendimiento depende de estas cajas.
    App.pintarResumenCiclos();

    App.toast("Cajas actualizadas");
    mostrarPopoverCajas(btn);
  }

  function clickPopoverCajas(e) {
    if (!popoverBtnActivo) return;
    // Al repintar, el botón pulsado sale del DOM y el listener global lo
    // tomaría por un clic fuera: cortamos aquí la propagación.
    e.stopPropagation();
    if (e.target.closest("[data-cajas-editar]")) mostrarPopoverCajas(popoverBtnActivo, true);
    else if (e.target.closest("[data-cajas-cancelar]")) mostrarPopoverCajas(popoverBtnActivo);
  }

  function alternarPopoverCajas(btn) {
    if (popoverBtnActivo === btn) ocultarPopoverCajas();
    else mostrarPopoverCajas(btn);
  }

  function configurarEventosRegistros() {
    App.dom.cuerpoRegistros.addEventListener("click", clickRegistros);
    App.dom.formRegistro.addEventListener("submit", guardarRegistro);

    // Cualquier filtro nuevo vuelve a la primera página.
    const filtrar = () => refrescarVista({ primeraPagina: true });
    let debounce;
    App.$("filtroFacturaReg").addEventListener("input", () => {
      clearTimeout(debounce);
      debounce = setTimeout(filtrar, 200);
    });
    ["filtroCampanaReg", "filtroCicloReg", "filtroFechaDesde", "filtroFechaHasta"].forEach((id) =>
      App.$(id).addEventListener("change", filtrar));
    App.$("btnLimpiarFiltrosReg").addEventListener("click", limpiarFiltros);
    paginador().conectar();

    App.$("btnExportRegFiltrados").addEventListener("click", exportarRegistrosFiltrados);
    App.$("btnExportRegTodo").addEventListener("click", exportarRegistrosTodos);
    // El menú de export se cierra al pulsar fuera o con Escape.
    document.addEventListener("click", (e) => {
      if (!e.target.closest?.("#menuExportReg")) cerrarMenuExportReg();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") cerrarMenuExportReg();
    });

    const pop = App.$("cajasPopover");
    pop.addEventListener("click", clickPopoverCajas);
    pop.addEventListener("submit", guardarCajasPopover);

    // Cierre del popover de cajas: clic fuera, scroll, resize o Escape.
    // Mientras se edita no se cierra por scroll/resize: en el móvil, abrir
    // el teclado redimensiona la ventana y se perdería lo escrito.
    document.addEventListener("click", (e) => {
      if (popoverBtnActivo && !e.target.closest("#cajasPopover")) ocultarPopoverCajas();
    });
    const cerrarSiNoEdita = () => { if (!popoverEditando) ocultarPopoverCajas(); };
    window.addEventListener("scroll", cerrarSiNoEdita, true);
    window.addEventListener("resize", cerrarSiNoEdita);
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") ocultarPopoverCajas();
    });
  }

  Object.assign(App, {
    abrirAgricultor,
    cargarRegistros,
    pintarRegistros,
    abrirModalRegistro,
    configurarEventosRegistros,
    pulsarExportRegistros,
    registrosVisibles,
    botonCajas,
    alternarPopoverCajas,
    ocultarPopoverCajas,
  });
})(window.App);
