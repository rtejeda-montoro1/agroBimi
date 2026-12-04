// =====================================================================
//  Liquidaciones
//  ---------------------------------------------------------------------
//  Una liquidación agrupa los registros de UN agricultor dentro de un
//  rango de fechas, les pone precio y calcula el total a pagarle:
//
//      + kg de bimi (cajas × kg por caja) × precio por kg
//      − descuento en kg               × precio por kg
//      − cajas vacías no devueltas     × precio de caja perdida
//      ± concepto libre
//      = base  →  + IVA / compensación  →  − retención IRPF  →  total
//
//  La retención se aplica sobre base + IVA, igual que en los recibos de
//  compensación en papel del cliente.
//
//  Las líneas se guardan calculadas, así que una liquidación ya cerrada
//  no cambia de importe si después se editan los registros.
//
//  Un registro solo puede entrar en UNA liquidación (columna
//  registros.liquidacion_id): así no se paga dos veces lo mismo.
//  Al facturar, el nº de factura se copia también al campo num_factura
//  de cada registro incluido.
// =====================================================================

(function initLiquidacionesModule(App) {
  const ANCHO_NUMERO = 4;

  const ESTADOS = {
    borrador:  { texto: "Borrador",  clase: "badge" },
    cerrada:   { texto: "Cerrada",   clase: "badge badge-aviso" },
    facturada: { texto: "Facturada", clase: "badge badge-ok" },
  };

  // ------------------------------------------------------------------
  //  Listado
  // ------------------------------------------------------------------
  async function abrirModalLiquidaciones(agricultorId = null) {
    await App.asegurarAgricultoresTodos();
    App.$("filtroAgriLiq").value = agricultorId ? String(agricultorId) : "";
    App.abrirModal(App.dom.modalLiquidaciones);
    await filtrarLiquidaciones();
  }

  // El listado va por páginas (js/paginacion.js): los filtros se aplican
  // en el servidor y solo se traen 150 liquidaciones cada vez. Los totales
  // de arriba (base y total) sí suman todas las que cumplen los filtros.
  function filtrarConsultaLiq(q) {
    const agri = App.$("filtroAgriLiq").value;
    const campana = App.$("filtroCampanaLiq").value;
    const estado = App.$("filtroEstadoLiq").value;
    const desde = App.$("filtroDesdeLiq").value;
    const hasta = App.$("filtroHastaLiq").value;
    if (agri) q = q.eq("agricultor_id", agri);
    if (campana) q = q.eq("campana_id", campana);
    if (estado) q = q.eq("estado", estado);
    // El filtro de fechas mira el periodo liquidado: entra cualquier
    // liquidación que se solape con el rango buscado.
    if (desde) q = q.gte("fecha_hasta", desde);
    if (hasta) q = q.lte("fecha_desde", hasta);
    return q;
  }

  function consultaLiquidaciones({ contar = false } = {}) {
    return filtrarConsultaLiq(App.db.from("liquidaciones")
      .select("*, liquidacion_lineas(*)", contar ? { count: "exact" } : undefined))
      .order("fecha", { ascending: false })
      .order("secuencia", { ascending: false, nullsFirst: false })
      .order("id");
  }

  let paginadorLiq = null;
  function paginador() {
    paginadorLiq ||= App.crearPaginador({
      nombre: "Liquidaciones",
      consulta: consultaLiquidaciones,
      cuerpoId: "cuerpoLiquidaciones",
      columnas: 10,
      texto: "las liquidaciones",
      contadorId: "countLiquidaciones",
      alCargar: (filas, { error }) => {
        App.state.liquidacionesActuales = filas;
        if (!error) pintarLiquidaciones();
        else App.$("btnExportLiquidaciones").disabled = true;
      },
    });
    return paginadorLiq;
  }

  // Base y total de todas las que cumplen los filtros (no solo la página).
  // Son dos números por liquidación: se traen enteras sin problema.
  async function pintarTotalesLiq() {
    App.$("liqTotalBase").textContent = "…";
    App.$("liqTotalTotal").textContent = "…";
    const filas = await App.consultar(
      App.traerTodo(() => filtrarConsultaLiq(App.db.from("liquidaciones").select("base,total")).order("id")),
      "los totales de las liquidaciones"
    );
    const suma = (campo) => filas === null ? "—" : App.fmtEuro(filas.reduce((s, l) => s + App.num(l[campo]), 0));
    App.$("liqTotalBase").textContent = suma("base");
    App.$("liqTotalTotal").textContent = suma("total");
  }

  // Tras crear, editar o borrar se recarga la página en la que se estaba.
  async function cargarLiquidaciones() {
    await Promise.all([paginador().cargar(), pintarTotalesLiq()]);
  }

  // Al cambiar un filtro se vuelve a la primera página.
  async function filtrarLiquidaciones() {
    await Promise.all([paginador().filtrar(), pintarTotalesLiq()]);
  }

  function liquidacionDeLaPagina(id) {
    return App.state.liquidacionesActuales.find((x) => String(x.id) === String(id));
  }

  // La línea de bimi lleva kg (cajas × kg por caja); las de antes de pagar
  // por kg (sin kg_por_caja) llevan cajas.
  function cajasDeLiquidacion(l) {
    const linea = (l.liquidacion_lineas || []).find((x) => x.tipo === "bimi");
    if (!linea) return 0;
    return l.kg_por_caja
      ? App.redondear(App.num(linea.cantidad) / App.num(l.kg_por_caja))
      : App.num(linea.cantidad);
  }

  function pintarLiquidaciones() {
    const filas = App.state.liquidacionesActuales;
    const cuerpo = App.$("cuerpoLiquidaciones");

    App.$("btnExportLiquidaciones").disabled = filas.length === 0;

    cuerpo.innerHTML = filas.length === 0
      ? App.filaMensaje(10, "No hay liquidaciones con esos filtros.")
      : filas.map((l) => {
          const a = App.agricultorPorId(l.agricultor_id);
          const estado = ESTADOS[l.estado] || ESTADOS.borrador;
          const esBorrador = l.estado === "borrador";
          return `
        <tr>
          <td><b>${App.valor(l.numero)}</b></td>
          <td>${App.formatearFecha(l.fecha)}</td>
          <td>${App.etiquetaAgricultor(a)}</td>
          <td>${App.formatearFecha(l.fecha_desde)} → ${App.formatearFecha(l.fecha_hasta)}</td>
          <td class="col-num">${App.fmtNum(cajasDeLiquidacion(l))}</td>
          <td class="col-num">${App.fmtEuro(l.base)}</td>
          <td class="col-num"><b>${App.fmtEuro(l.total)}</b></td>
          <td><span class="${estado.clase}">${estado.texto}</span></td>
          <td>${App.valor(l.num_factura)}${l.factura_agricultor
            ? ' <span class="badge badge-mini" title="Factura que trajo el agricultor">del agricultor</span>' : ""}</td>
          <td class="col-acciones">
            <button class="btn-ghost btn-sm" data-ver-liq="${l.id}">Ver</button>
            ${esBorrador ? `<button class="btn-edit btn-sm" data-edit-liq="${l.id}">Editar</button>` : ""}
            ${esBorrador ? `<button class="btn-ghost btn-sm" data-cerrar-liq="${l.id}">Cerrar</button>` : ""}
            ${l.estado !== "facturada"
              ? `<button class="btn-fact btn-sm" data-facturar-liq="${l.id}">🧾 Facturar</button>`
              : `<button class="btn-fact btn-sm" data-ver-liq="${l.id}">🧾 Factura</button>`}
            ${tieneReciboPropio(l)
              ? `<button class="btn-del btn-sm" disabled title="Tiene recibo emitido (${App.escapar(l.num_factura || "")}): no se puede eliminar">Eliminar</button>`
              : `<button class="btn-del btn-sm" data-del-liq="${l.id}">Eliminar</button>`}
          </td>
        </tr>`;
        }).join("");

    App.actualizarContador("countLiquidaciones", paginador().total(), "liquidación", "liquidaciones");
  }

  // ------------------------------------------------------------------
  //  Alta / edición: formulario y cálculo
  // ------------------------------------------------------------------
  async function abrirModalLiquidacion(liquidacion = null, prefijos = {}) {
    await App.asegurarAgricultoresTodos();
    App.dom.formLiquidacion.reset();
    App.state.liquidacionPrevia = null;
    limpiarCalculo();

    if (liquidacion) {
      App.$("modalLiquidacionTitulo").textContent = `Editar liquidación ${liquidacion.numero || ""}`.trim();
      App.$("liqId").value = liquidacion.id;
      App.$("liqAgricultor").value = liquidacion.agricultor_id ?? "";
      App.ponerCampana(App.$("liqCampana"), liquidacion.campana_id);
      App.$("liqDesde").value = liquidacion.fecha_desde ?? "";
      App.$("liqHasta").value = liquidacion.fecha_hasta ?? "";
      App.$("liqPrecioKg").value = liquidacion.precio_kg ?? "";
      App.$("liqKgPorCaja").value = liquidacion.kg_por_caja ?? App.param("kg_por_caja");
      App.$("liqPrecioCajaPerdida").value = liquidacion.precio_caja_perdida ?? "";
      App.$("liqIva").value = liquidacion.iva_porcentaje ?? "";
      App.$("liqRetencion").value = liquidacion.retencion_porcentaje ?? "";
      App.$("liqObservaciones").value = liquidacion.observaciones ?? "";
      // Las cajas vacías se descuentan normalmente a final de campaña: al
      // editar se respeta si esta liquidación ya las llevaba.
      const lineasGuardadas = liquidacion.liquidacion_lineas || [];
      App.$("liqIncluirCajas").checked = lineasGuardadas.some((l) => l.tipo === "cajas_perdidas");
      // El descuento de kg va marcado siempre, como en una nueva: un
      // borrador sin línea de descuento puede ser solo porque entonces no
      // había kg que descontar, y si después se apuntan, al recalcular
      // tienen que entrar. Si no se quieren, se desmarca a mano (y el
      // cálculo avisa de lo que se deja sin descontar).
      App.$("liqIncluirDescuento").checked = true;
      // La línea libre (anticipos, etc.): si no se recupera aquí, al
      // recalcular y guardar desaparecería del borrador.
      const otra = lineasGuardadas.find((l) => l.tipo === "otro");
      if (otra) {
        App.$("liqOtroConcepto").value = otra.concepto ?? "";
        App.$("liqOtraCantidad").value = otra.cantidad ?? "";
        App.$("liqOtroPrecio").value = otra.precio ?? "";
        App.$("liqOtroConcepto").closest("details").open = true;
      }
      // El agricultor no se cambia al editar: los registros ya están
      // vinculados a esta liquidación.
      App.$("liqAgricultor").disabled = true;
    } else {
      App.$("modalLiquidacionTitulo").textContent = "Nueva liquidación";
      App.$("liqId").value = "";
      App.$("liqAgricultor").disabled = false;
      App.$("liqAgricultor").value = prefijos.agricultorId ? String(prefijos.agricultorId) : "";
      App.ponerCampana(App.$("liqCampana"), prefijos.campanaId);
      App.$("liqDesde").value = prefijos.desde || App.primerDiaMes();
      App.$("liqHasta").value = prefijos.hasta || App.hoyISO();
      // Precios e IVA por defecto vienen de Ajustes; se pueden cambiar aquí
      // solo para esta liquidación.
      App.$("liqPrecioKg").value = App.param("precio_kg");
      App.$("liqKgPorCaja").value = App.param("kg_por_caja");
      App.$("liqPrecioCajaPerdida").value = App.param("precio_caja_perdida");
      App.$("liqIva").value = App.param("iva_porcentaje");
      App.$("liqRetencion").value = App.param("retencion_porcentaje");
      App.$("liqIncluirCajas").checked = false;
      App.$("liqIncluirDescuento").checked = true;
    }

    App.abrirModal(App.dom.modalLiquidacion);
  }

  // Si se cambian los Ajustes con una liquidación NUEVA abierta, sus
  // precios e IVA pasan a los nuevos valores. Solo se tocan los campos que
  // seguían con el valor anterior de Ajustes: lo escrito a mano se respeta.
  function aplicarAjustesALiquidacion(anteriores) {
    if (!App.dom.modalLiquidacion.classList.contains("open") || App.$("liqId").value) return;

    let cambiado = false;
    [["liqPrecioKg", "precio_kg"],
     ["liqKgPorCaja", "kg_por_caja"],
     ["liqPrecioCajaPerdida", "precio_caja_perdida"],
     ["liqIva", "iva_porcentaje"],
     ["liqRetencion", "retencion_porcentaje"]].forEach(([id, clave]) => {
      const input = App.$(id);
      const previo = anteriores[clave] ?? App.PARAMETROS_DEFECTO[clave] ?? "";
      const nuevo = App.param(clave);
      if (App.num(input.value) === App.num(previo) && App.num(nuevo) !== App.num(previo)) {
        input.value = nuevo;
        cambiado = true;
      }
    });

    if (cambiado) {
      App.state.liquidacionPrevia = null;
      limpiarCalculo();
    }
  }

  function limpiarCalculo() {
    App.$("cuerpoLiqLineas").innerHTML =
      App.filaMensaje(4, "Pulsa «Calcular» para ver las líneas de la liquidación.");
    App.$("liqResumenRegistros").textContent = "—";
    App.$("liqBase").textContent = "—";
    App.$("liqIvaEtiqueta").textContent = "IVA / compensación";
    App.$("liqIvaImporte").textContent = "—";
    App.$("liqRetencionEtiqueta").textContent = "Retención IRPF";
    App.$("liqRetencionImporte").textContent = "—";
    App.$("liqTotal").textContent = "—";
    App.$("btnGuardarLiquidacion").disabled = true;
  }

  function leerFormulario() {
    const agricultorId = App.$("liqAgricultor").value;
    const desde = App.$("liqDesde").value;
    const hasta = App.$("liqHasta").value;

    if (!agricultorId) {
      App.toast("Elige el agricultor que se va a liquidar.");
      return null;
    }
    if (!desde || !hasta) {
      App.toast("Indica el periodo (desde y hasta) que se liquida.");
      return null;
    }
    if (desde > hasta) {
      App.toast("La fecha «desde» no puede ser posterior a la fecha «hasta».");
      return null;
    }

    const campana = App.$("liqCampana").value;
    if (!campana) {
      App.toast("Crea primero una campaña: la liquidación se hace por campaña.");
      return null;
    }

    // Sin texto en «Concepto» la línea libre no se añade: si hay cantidad
    // o precio, se avisa en vez de ignorarlos sin decir nada.
    const otroConcepto = App.$("liqOtroConcepto").value.trim();
    const hayOtraLinea = App.$("liqOtraCantidad").value.trim() !== ""
      || App.$("liqOtroPrecio").value.trim() !== "";
    if (!otroConcepto && hayOtraLinea) {
      App.$("liqOtroConcepto").closest("details").open = true;
      App.$("liqOtroConcepto").focus();
      App.toast("Escribe el concepto de la línea libre, o borra su cantidad y precio.");
      return null;
    }

    const kgPorCaja = App.num(App.$("liqKgPorCaja").value);
    if (!(kgPorCaja > 0)) {
      App.toast("Indica los kg por caja.");
      return null;
    }

    return {
      id: App.$("liqId").value || null,
      agricultorId: parseInt(agricultorId, 10),
      campanaId: parseInt(campana, 10),
      desde,
      hasta,
      precioKg: App.num(App.$("liqPrecioKg").value),
      kgPorCaja,
      precioCajaPerdida: App.num(App.$("liqPrecioCajaPerdida").value),
      iva: App.num(App.$("liqIva").value),
      retencion: App.num(App.$("liqRetencion").value),
      incluirCajas: App.$("liqIncluirCajas").checked,
      incluirDescuento: App.$("liqIncluirDescuento").checked,
      otroConcepto,
      otraCantidad: App.num(App.$("liqOtraCantidad").value),
      otroPrecio: App.num(App.$("liqOtroPrecio").value),
      observaciones: App.$("liqObservaciones").value.trim() || null,
    };
  }

  // Registros del agricultor dentro del periodo que todavía no están
  // liquidados (o que ya pertenecen a ESTA liquidación, al reeditarla).
  async function registrosDelPeriodo(datos) {
    const data = await App.consultar(App.traerTodo(() => {
      const q = App.db.from("registros")
        .select("id,fecha,cajas_entradas,descuento_kg,liquidacion_id,campana_id")
        .eq("agricultor_id", datos.agricultorId)
        .gte("fecha", datos.desde)
        .lte("fecha", datos.hasta)
        .order("id");
      return datos.campanaId ? q.eq("campana_id", datos.campanaId) : q;
    }), "los registros del periodo");
    if (data === null) return null;

    return data.filter((r) =>
      r.liquidacion_id === null || String(r.liquidacion_id) === String(datos.id));
  }

  // Líneas e importes de una liquidación. Sin consultas ni pantalla: solo
  // la aritmética, para poder probarla. saldoCajas: el de
  // App.saldoCajasAgricultor, o null si no se cobran las cajas vacías.
  function calcularLiquidacion(datos, registros, saldoCajas) {
    const cajas = registros.reduce((s, r) => s + App.num(r.cajas_entradas), 0);
    // Se paga por kg: cada caja cuenta como kgPorCaja kg. El servidor
    // comprueba lo mismo al guardar (liquidacion_guardar).
    const kg = App.redondear(cajas * datos.kgPorCaja);
    const descuento = registros.reduce((s, r) => s + App.num(r.descuento_kg), 0);
    const lineas = [];

    lineas.push({
      tipo: "bimi",
      concepto: `Kg de bimi: ${App.fmtNum(cajas)} cajas × ${App.fmtCantidad(datos.kgPorCaja)} kg `
        + `(${App.formatearFecha(datos.desde)} — ${App.formatearFecha(datos.hasta)})`,
      cantidad: kg,
      precio: datos.precioKg,
      importe: App.redondear(kg * datos.precioKg),
      orden: 1,
    });

    if (datos.incluirDescuento && descuento > 0) {
      lineas.push({
        tipo: "descuento",
        concepto: "Descuento (kg)",
        cantidad: descuento,
        precio: datos.precioKg,
        importe: App.redondear(-descuento * datos.precioKg),
        orden: 2,
      });
    }

    if (saldoCajas && saldoCajas.pendiente > 0) {
      lineas.push({
        tipo: "cajas_perdidas",
        concepto: "Cajas vacías no devueltas (descuadre)",
        cantidad: saldoCajas.pendiente,
        precio: datos.precioCajaPerdida,
        importe: App.redondear(-saldoCajas.pendiente * datos.precioCajaPerdida),
        orden: 3,
      });
    }

    if (datos.otroConcepto) {
      lineas.push({
        tipo: "otro",
        concepto: datos.otroConcepto,
        cantidad: datos.otraCantidad,
        precio: datos.otroPrecio,
        importe: App.redondear(datos.otraCantidad * datos.otroPrecio),
        orden: 4,
      });
    }

    const base = App.redondear(lineas.reduce((s, l) => s + l.importe, 0));
    const ivaImporte = App.redondear(base * datos.iva / 100);
    const retencionImporte = App.redondear((base + ivaImporte) * datos.retencion / 100);
    const total = App.redondear(base + ivaImporte - retencionImporte);

    return { lineas, base, ivaImporte, retencionImporte, total, cajas, kg, descuento };
  }

  // Sube con cada cálculo y con cada cambio del formulario: un cálculo que
  // termina cuando ya se ha tocado algo se descarta, en vez de guardar como
  // "calculado" algo que no es lo que hay en pantalla.
  let calculoActual = 0;

  async function calcular() {
    const datos = leerFormulario();
    if (!datos) return;
    const id = ++calculoActual;

    App.$("cuerpoLiqLineas").innerHTML = App.spinnerFila(4, "Calculando...");

    const registros = await registrosDelPeriodo(datos);
    if (id !== calculoActual) return;
    if (registros === null) {
      limpiarCalculo();
      return;
    }

    // Descuadre de cajas vacías del agricultor (todo el histórico, menos lo
    // que ya se le haya cobrado en otras liquidaciones).
    let saldoCajas = null;
    if (datos.incluirCajas) {
      // Sin filtro de campaña: las cajas son físicas y lo ya cobrado se
      // cuenta de todas las campañas. Si solo se mirasen los movimientos
      // de esta campaña, lo cobrado en campañas anteriores taparía los
      // descuadres nuevos y no se cobrarían.
      saldoCajas = await App.saldoCajasAgricultor(datos.agricultorId, {
        // El precio de esta liquidación manda sobre el de Ajustes.
        precioCaja: datos.precioCajaPerdida,
        // Al reeditar, sus propias cajas ya cobradas no cuentan.
        excluirLiquidacionId: datos.id,
      });
    }

    if (id !== calculoActual) return;
    // Sin el saldo de cajas saldría una liquidación sin la línea de cajas
    // perdidas, con pinta de buena y lista para guardar: no se calcula.
    if (datos.incluirCajas && saldoCajas === null) {
      limpiarCalculo();
      App.$("cuerpoLiqLineas").innerHTML = App.filaMensaje(4,
        "No se han podido cargar las cajas del agricultor. Comprueba la conexión y vuelve a pulsar «Calcular».",
        "empty error");
      return;
    }
    const calculo = calcularLiquidacion(datos, registros, saldoCajas);
    App.state.liquidacionPrevia = {
      datos,
      registrosIds: registros.map((r) => r.id),
      ...calculo,
    };

    pintarCalculo(registros.length, calculo.cajas, calculo.kg);
  }

  function pintarCalculo(numRegistros, cajas, kg) {
    const previa = App.state.liquidacionPrevia;

    // Kg de descuento apuntados en los registros que no se van a descontar.
    const sinDescontar = !previa.datos.incluirDescuento && previa.descuento > 0
      ? App.filaMensaje(4, `Hay ${App.fmtCantidad(previa.descuento)} kg de descuento en los registros `
        + "que NO se descuentan: marca «Descontar los kg de descuento» si deben restarse.", "empty error")
      : "";

    App.$("cuerpoLiqLineas").innerHTML = previa.lineas.map((l) => `
      <tr>
        <td>${App.escapar(l.concepto)}</td>
        <td class="col-num">${App.fmtCantidad(l.cantidad)}</td>
        <td class="col-num">${App.fmtPrecio(l.precio)}</td>
        <td class="col-num ${l.importe < 0 ? "negativo" : ""}"><b>${App.fmtEuro(l.importe)}</b></td>
      </tr>`).join("") + sinDescontar;

    App.$("liqResumenRegistros").textContent = numRegistros === 0
      ? "Ningún registro sin liquidar en este periodo"
      : `${numRegistros} registro/s · ${App.fmtNum(cajas)} cajas · ${App.fmtCantidad(kg)} kg`;

    App.$("liqBase").textContent = App.fmtEuro(previa.base);
    App.$("liqIvaEtiqueta").textContent =
      `IVA / compensación (${App.fmtNum(previa.datos.iva, 2)} %)`;
    App.$("liqIvaImporte").textContent = App.fmtEuro(previa.ivaImporte);
    App.$("liqRetencionEtiqueta").textContent =
      `Retención IRPF (${App.fmtNum(previa.datos.retencion, 2)} %)`;
    App.$("liqRetencionImporte").textContent = App.fmtEuro(-previa.retencionImporte);
    App.$("liqTotal").textContent = App.fmtEuro(previa.total);
    // Sin registros y sin líneas con importe no hay nada que liquidar.
    App.$("btnGuardarLiquidacion").disabled =
      numRegistros === 0 && previa.lineas.every((l) => l.importe === 0);
  }

  // Evita guardar dos veces a la vez (doble clic, Enter + clic): cada
  // guardado borra e inserta las líneas, y dos en paralelo las duplicarían.
  let guardando = false;

  async function guardarLiquidacion(e) {
    e.preventDefault();
    if (guardando) return;

    const previa = App.state.liquidacionPrevia;
    if (!previa) {
      App.toast("Pulsa «Calcular» antes de guardar.");
      return;
    }

    const boton = App.$("btnGuardarLiquidacion");
    guardando = true;
    boton.disabled = true;
    try {
      await guardarPrevia(previa);
    } finally {
      guardando = false;
      // Si el modal sigue abierto (hubo un error) se puede reintentar.
      if (App.state.liquidacionPrevia) boton.disabled = false;
    }
  }

  async function guardarPrevia(previa) {
    const { datos, lineas } = previa;
    const cabecera = {
      agricultor_id: datos.agricultorId,
      campana_id: datos.campanaId,
      // A propósito también al reeditar un borrador: la fecha de la
      // liquidación es la del último cambio, no la de su creación.
      fecha: App.hoyISO(),
      fecha_desde: datos.desde,
      fecha_hasta: datos.hasta,
      // precio_caja es de las liquidaciones de antes de pagar por kg.
      precio_caja: null,
      precio_kg: datos.precioKg,
      kg_por_caja: datos.kgPorCaja,
      precio_caja_perdida: datos.precioCajaPerdida,
      iva_porcentaje: datos.iva,
      base: previa.base,
      iva: previa.ivaImporte,
      retencion_porcentaje: datos.retencion,
      retencion: previa.retencionImporte,
      total: previa.total,
      observaciones: datos.observaciones,
      // No se guarda como columna: liquidacion_guardar lo usa para comprobar
      // que no ha aparecido un descuento nuevo desde el cálculo.
      incluir_descuento: datos.incluirDescuento,
    };

    // Todo en una transacción (liquidacion_guardar, schema.sql sección 18):
    // número, cabecera, líneas y registros, o nada si algo falla.
    const { error } = await App.db.rpc("liquidacion_guardar", {
      p_id: datos.id ? Number(datos.id) : null,
      p_datos: cabecera,
      p_lineas: lineas,
      p_registros: previa.registrosIds,
    });

    if (error) {
      App.toast("No se ha guardado: " + error.message);
      // Si otra persona ha liquidado alguno de los registros, o han cambiado
      // las cajas desde el cálculo (la báscula sigue apuntando), el cálculo
      // ya no vale: hay que volver a calcular antes de guardar.
      if (/otra liquidación|ya no es un borrador|Calcular/.test(error.message)) {
        App.state.liquidacionPrevia = null;
        App.$("btnGuardarLiquidacion").disabled = true;
      }
      return;
    }

    App.state.liquidacionPrevia = null;
    App.cerrarModal(App.dom.modalLiquidacion);
    App.toast(datos.id ? "Liquidación actualizada" : "Liquidación creada");
    await cargarLiquidaciones();
    if (App.state.agricultorAbierto) await App.cargarRegistros();
  }

  // ------------------------------------------------------------------
  //  Cerrar, facturar y eliminar
  // ------------------------------------------------------------------
  async function cerrarLiquidacion(id) {
    if (!confirm("¿Cerrar esta liquidación? Ya no se podrá editar, solo facturarla o eliminarla.")) return;

    const { error } = await App.db.from("liquidaciones").update({ estado: "cerrada" }).eq("id", id);
    if (error) {
      App.toast("Error: " + error.message);
      return;
    }
    App.toast("Liquidación cerrada");
    await cargarLiquidaciones();
  }

  // Facturar abre una ventana con dos opciones: generar nuestro recibo de
  // compensación (nº automático de la serie) o apuntar la factura que trae
  // el agricultor (su nº y su fecha, a mano, sin gastar nº de la serie).
  async function abrirModalFacturar(id) {
    const l = liquidacionDeLaPagina(id);
    if (!l) return;

    let secuencia;
    try {
      secuencia = await App.siguienteSecuencia("liquidaciones", "factura_secuencia");
    } catch (err) {
      App.toast("Error al numerar la factura: " + err.message);
      return;
    }

    const form = App.$("formFacturar");
    form.reset();
    App.$("facturarLiqId").value = l.id;
    App.$("modalFacturarTitulo").textContent = `🧾 Facturar ${l.numero || "liquidación"}`;
    App.$("facturarResumen").textContent =
      `${App.agricultorPorId(l.agricultor_id)?.nombre || ""} · Total: ${App.fmtEuro(l.total)}`;
    App.$("facturarNumPropio").textContent =
      `(${App.fmtDocumento(App.param("serie_factura"), secuencia, ANCHO_NUMERO)})`;
    App.$("facturarFechaAgricultor").value = App.hoyISO();
    mostrarDatosFacturaAgricultor();
    App.abrirModal(App.dom.modalFacturar);
  }

  function tipoFacturaElegido() {
    return App.$("formFacturar").querySelector('input[name="facturarTipo"]:checked')?.value || "propia";
  }

  function mostrarDatosFacturaAgricultor() {
    const deAgricultor = tipoFacturaElegido() === "agricultor";
    App.$("facturarDatosAgricultor").hidden = !deAgricultor;
    App.$("facturarNumAgricultor").required = deAgricultor;
    App.$("facturarFechaAgricultor").required = deAgricultor;
  }

  // Un doble clic no puede pedir dos números de recibo: el segundo
  // sobrescribiría al primero y dejaría un hueco en la serie.
  let facturando = false;

  async function guardarFacturar(e) {
    e.preventDefault();
    if (facturando) return;
    const boton = e.submitter || App.$("formFacturar").querySelector('[type="submit"]');
    facturando = true;
    if (boton) boton.disabled = true;
    try {
      await facturar();
    } finally {
      facturando = false;
      if (boton) boton.disabled = false;
    }
  }

  async function facturar() {
    const l = liquidacionDeLaPagina(App.$("facturarLiqId").value);
    if (!l) return;

    const deAgricultor = tipoFacturaElegido() === "agricultor";
    let numAgricultor = null;
    let fechaAgricultor = null;

    if (deAgricultor) {
      numAgricultor = App.$("facturarNumAgricultor").value.trim();
      fechaAgricultor = App.$("facturarFechaAgricultor").value;
      if (!numAgricultor || !fechaAgricultor) {
        App.toast("Escribe el nº y la fecha de la factura del agricultor.");
        return;
      }
      // El mismo nº ya apuntado a otra liquidación de este agricultor suele
      // ser un error al teclear.
      // Se busca en todas sus liquidaciones, no solo en la página que se ve.
      const otras = await App.consultar(
        App.db.from("liquidaciones").select("id,numero,num_factura")
          .eq("agricultor_id", l.agricultor_id)
          .ilike("num_factura", App.patronContiene(numAgricultor)),
        "las facturas del agricultor"
      );
      if (otras === null) return;
      const repetida = otras.find((x) => String(x.id) !== String(l.id) &&
        (x.num_factura || "").trim().toLowerCase() === numAgricultor.toLowerCase());
      if (repetida &&
          !confirm(`La factura ${numAgricultor} ya está apuntada en la liquidación ${repetida.numero}. ¿Apuntarla también aquí?`)) {
        return;
      }
    }

    // Todo en una transacción (liquidacion_facturar, schema.sql sección 21):
    // el nº de recibo lo da la base de datos, así dos personas a la vez no
    // chocan, y los registros reciben el nº en el mismo paso.
    const { data: numFactura, error } = await App.db.rpc("liquidacion_facturar", {
      p_id: l.id,
      p_agricultor: deAgricultor,
      p_num: numAgricultor,
      p_fecha: fechaAgricultor || null,
    });

    if (error) {
      App.toast("Error al facturar: " + error.message);
      return;
    }
    App.cerrarModal(App.dom.modalFacturar);
    App.toast(deAgricultor
      ? `Factura del agricultor ${numFactura} apuntada`
      : `Recibo ${numFactura} generado`);

    await cargarLiquidaciones();
    if (App.state.agricultorAbierto) await App.cargarRegistros();

    // Solo el recibo propio se abre para imprimirlo: la factura del
    // agricultor ya la tiene él en papel.
    if (deAgricultor) return;
    const actualizada = liquidacionDeLaPagina(l.id) || (await App.consultar(
      App.db.from("liquidaciones").select("*, liquidacion_lineas(*)").eq("id", l.id),
      "la liquidación"
    ))?.[0];
    if (actualizada) App.abrirModalFactura(actualizada);
  }

  // Recibo de compensación emitido por nosotros (con nº de nuestra serie).
  // La factura que trae el agricultor no gasta número y sí se puede borrar.
  function tieneReciboPropio(l) {
    return l.factura_secuencia !== null && l.factura_secuencia !== undefined;
  }

  async function eliminarLiquidacion(id) {
    const l = liquidacionDeLaPagina(id);
    if (!l) return;

    // Con recibo propio no se borra: su número podría volver a darse a otro
    // recibo. La base de datos también lo impide.
    if (tieneReciboPropio(l)) {
      alert(`La liquidación ${l.numero} no se puede eliminar: ya se emitió el recibo ${l.num_factura}.\n\n` +
        "Los números de recibo son correlativos y no se pueden reutilizar.");
      return;
    }

    const aviso = l.estado === "facturada"
      ? `\n\n⚠ Esta liquidación ya está FACTURADA (${l.num_factura}). Al eliminarla se borra también el nº de factura de sus registros.`
      : "";

    if (!confirm(
      `¿Eliminar la liquidación ${l.numero}?${aviso}\n\n` +
      "Sus registros volverán a quedar pendientes de liquidar. Esta acción no se puede deshacer."
    )) return;

    // Soltar los registros y borrar, todo en una transacción
    // (liquidacion_eliminar, schema.sql sección 19): si algo falla, los
    // registros siguen en su liquidación y no se pueden pagar dos veces.
    const { error } = await App.db.rpc("liquidacion_eliminar", { p_id: l.id });
    if (error) {
      App.toast("Error: " + error.message);
      return;
    }

    App.toast("Liquidación eliminada");
    await cargarLiquidaciones();
    if (App.state.agricultorAbierto) await App.cargarRegistros();
  }

  async function clickLiquidaciones(e) {
    const ver = e.target.closest("[data-ver-liq]");
    const editar = e.target.closest("[data-edit-liq]");
    const cerrar = e.target.closest("[data-cerrar-liq]");
    const facturar = e.target.closest("[data-facturar-liq]");
    const eliminar = e.target.closest("[data-del-liq]");

    if (ver) {
      const l = liquidacionDeLaPagina(ver.dataset.verLiq);
      if (l) App.abrirModalFactura(l);
      return;
    }
    if (editar) {
      const l = liquidacionDeLaPagina(editar.dataset.editLiq);
      if (l) await abrirModalLiquidacion(l);
      return;
    }
    if (cerrar) return cerrarLiquidacion(cerrar.dataset.cerrarLiq);
    if (facturar) return abrirModalFacturar(facturar.dataset.facturarLiq);
    if (eliminar) return eliminarLiquidacion(eliminar.dataset.delLiq);
  }

  // ------------------------------------------------------------------
  //  Atajo desde un registro: ver su liquidación o crear una nueva
  // ------------------------------------------------------------------
  // Si el registro ya está liquidado se abre su liquidación; si no, se
  // propone una nueva para ese agricultor y el mes de ese registro.
  async function liquidarRegistro(registro) {
    if (!registro) return;

    if (registro.liquidacion_id) {
      const data = await App.consultar(
        App.db.from("liquidaciones").select("*, liquidacion_lineas(*)").eq("id", registro.liquidacion_id),
        "la liquidación"
      );
      if (data && data.length) {
        App.abrirModalFactura(data[0]);
        return;
      }
    }

    const fecha = registro.fecha || App.hoyISO();
    await abrirModalLiquidacion(null, {
      agricultorId: registro.agricultor_id,
      campanaId: registro.campana_id,
      desde: App.primerDiaMes(fecha),
      hasta: App.ultimoDiaMes(fecha) > App.hoyISO() ? App.hoyISO() : App.ultimoDiaMes(fecha),
    });
  }

  // ------------------------------------------------------------------
  //  Export
  // ------------------------------------------------------------------
  // Exporta todas las que cumplen los filtros, no solo la página.
  async function exportarLiquidaciones() {
    const todas = await App.consultar(App.traerTodo(() => consultaLiquidaciones()), "las liquidaciones");
    if (todas === null) return;
    const filas = todas.map((l) => {
      const a = App.agricultorPorId(l.agricultor_id) || {};
      const linea = (tipo) => (l.liquidacion_lineas || []).find((x) => x.tipo === tipo);
      return {
        "Nº Liquidación": l.numero || "",
        "Fecha": l.fecha || "",
        "Código": App.fmtCodigo(a.codigo),
        "Agricultor": a.nombre || "",
        "Campaña": l.campana_id ? App.campanaNombre(l.campana_id) : "",
        "Desde": l.fecha_desde || "",
        "Hasta": l.fecha_hasta || "",
        // Las de antes de pagar por kg (sin kg_por_caja) llevan cajas en la línea.
        "Nº Cajas": cajasDeLiquidacion(l),
        "Kg": l.kg_por_caja ? App.num(linea("bimi")?.cantidad) : "",
        "Precio kg": l.precio_kg == null ? "" : App.num(l.precio_kg),
        "Precio caja": l.precio_caja == null ? "" : App.num(l.precio_caja),
        "Cajas perdidas": App.num(linea("cajas_perdidas")?.cantidad),
        "Base": App.num(l.base),
        "IVA %": App.num(l.iva_porcentaje),
        "IVA": App.num(l.iva),
        "Retención %": App.num(l.retencion_porcentaje),
        "Retención": App.num(l.retencion),
        "Total": App.num(l.total),
        "Estado": ESTADOS[l.estado]?.texto || l.estado,
        "Nº Factura": l.num_factura || "",
        "Fecha Factura": l.fecha_factura || "",
        "Factura del agricultor": l.factura_agricultor ? "Sí" : "No",
      };
    });

    if (filas.length === 0) {
      App.toast("No hay liquidaciones que exportar.");
      return;
    }

    App.descargarLibro(filas, "Liquidaciones", "Liquidaciones");
    App.toast("Excel exportado");
  }

  // ------------------------------------------------------------------
  //  Eventos
  // ------------------------------------------------------------------
  function configurarEventosLiquidaciones() {
    App.$("btnLiquidaciones").addEventListener("click", () => abrirModalLiquidaciones());
    App.$("btnLiquidarAgricultor").addEventListener("click", () =>
      abrirModalLiquidaciones(App.state.agricultorAbierto?.id));

    App.$("btnNuevaLiquidacion").addEventListener("click", () =>
      abrirModalLiquidacion(null, { agricultorId: App.$("filtroAgriLiq").value || null }));

    App.$("btnCalcularLiquidacion").addEventListener("click", calcular);
    App.dom.formLiquidacion.addEventListener("submit", guardarLiquidacion);
    App.$("cuerpoLiquidaciones").addEventListener("click", clickLiquidaciones);
    App.$("formFacturar").addEventListener("submit", guardarFacturar);
    App.$("formFacturar").querySelectorAll('input[name="facturarTipo"]').forEach((r) =>
      r.addEventListener("change", mostrarDatosFacturaAgricultor));
    App.$("btnExportLiquidaciones").addEventListener("click", exportarLiquidaciones);

    ["filtroAgriLiq", "filtroCampanaLiq", "filtroEstadoLiq",
     "filtroDesdeLiq", "filtroHastaLiq"].forEach((id) =>
      App.$(id).addEventListener("change", filtrarLiquidaciones));
    paginador().conectar();

    // Cambiar cualquier dato del cálculo invalida el resultado anterior:
    // hay que volver a pulsar «Calcular». Se invalida al escribir («input»)
    // y no solo con «change»: «change» salta al perder el foco, justo al
    // pulsar «Calcular», y al vaciar la tabla el botón se movía bajo el
    // ratón y el clic se perdía (había que pulsar dos veces).
    const invalidarCalculo = () => {
      calculoActual++;
      if (!App.state.liquidacionPrevia) return;
      App.state.liquidacionPrevia = null;
      limpiarCalculo();
    };
    ["liqAgricultor", "liqCampana", "liqDesde", "liqHasta", "liqPrecioKg", "liqKgPorCaja",
     "liqPrecioCajaPerdida", "liqIva", "liqRetencion", "liqIncluirCajas", "liqIncluirDescuento",
     "liqOtroConcepto", "liqOtraCantidad", "liqOtroPrecio"].forEach((id) => {
      App.$(id).addEventListener("input", invalidarCalculo);
      App.$(id).addEventListener("change", invalidarCalculo);
    });
  }

  Object.assign(App, {
    abrirModalLiquidaciones,
    abrirModalLiquidacion,
    aplicarAjustesALiquidacion,
    liquidarRegistro,
    cargarLiquidaciones,
    configurarEventosLiquidaciones,
    calcularLiquidacion,
  });
})(window.App);
