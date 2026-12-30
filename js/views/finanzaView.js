import * as clipboard from '../clipboard.js';
import { capturarRecibo, actualizarMuestraOcr } from '../components/ocrGasto.js';
import { contar as contarRecibosPendientes, trabajosEnProceso } from '../ocrQueue.js';

const TIPOS_OCR = ['oxxo', 'supermercado', 'gasolina', 'luz', 'restaurante', 'farmacia', 'otro'];
const COLAPSADOS_KEY = 'unitrack_finanzas_colapsados';
import { todayLocalStr, parseLocalDate, esc, escAttr, renderMarkdown, importeGasto, propioGasto, hijosGasto, montoGastoArbol, esGastoPagado, esElementoArchivado, getTaskStateIcon, getTypeIcon, calcularMetricasInversion, calcularSaldoPrestamo, esPrestamoPorCobrar, formatearProductoGasto, redondear } from '../helpers.js';

export class FinanzaView {
  constructor(store, form, onTagClick) {
    this.store = store;
    this.form = form;
    this.onTagClick = onTagClick;
    this.container = document.getElementById('view-finanzas');
    this._accordionOpen = { inversiones: false, cuentas: false, prestamos: false, gastos: false, finanzas: true };
    this._delegateEvents();
    this.render();
    window.addEventListener('ocr-cola-cambio', (e) => {
      this._actualizarRecibosPendientes(e.detail?.count ?? 0);
    });
    window.addEventListener('ocr-procesando', (e) => {
      this._actualizarBotonOcr(e.detail?.activos ?? 0);
    });
  }

  _actualizarBotonOcr(activos = trabajosEnProceso()) {
    const label = this.container.querySelector('#fz-ocr-btn-label');
    if (label) label.textContent = activos > 0 ? 'Procesando…' : 'Capturar recibo';
  }

  _actualizarRecibosPendientes(count) {
    const badge = this.container.querySelector('#fz-ocr-pendientes');
    if (!badge) return;
    badge.textContent = count > 0 ? String(count) : '';
    badge.classList.toggle('hidden', count <= 0);
    badge.title = count > 0 ? `${count} recibo${count > 1 ? 's' : ''} pendiente${count > 1 ? 's' : ''} en cola` : '';
  }

  async _capturarRecibo(file) {
    const btn = this.container.querySelector('#fz-ocr-capturar');
    const label = this.container.querySelector('#fz-ocr-btn-label');
    if (btn) btn.disabled = true;
    if (label) label.textContent = 'Leyendo recibo…';
    try {
      await capturarRecibo(file);
    } finally {
      if (btn) btn.disabled = false;
      if (label) label.textContent = trabajosEnProceso() > 0 ? 'Procesando…' : 'Capturar recibo';
      this._actualizarRecibosPendientes(await contarRecibosPendientes());
    }
  }

  _asegurarModalBandeja() {
    if (this._modalBandeja) return this._modalBandeja;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-ocr-bandeja';
    overlay.innerHTML = `
      <div class="modal" style="width:560px;">
        <div class="modal-header">
          <h2>Bandeja OCR</h2>
          <button class="panel-close" id="ocr-bandeja-close" type="button" aria-label="Cerrar">✕</button>
        </div>
        <div class="modal-body" id="ocr-bandeja-body" style="max-height:60vh;overflow:auto;"></div>
      </div>`;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('#ocr-bandeja-close')) {
        this._cerrarBandejaOcr();
      }
    });
    overlay.querySelector('#ocr-bandeja-body').addEventListener('click', (e) => {
      const btn = e.target.closest('.ocr-bandeja-save');
      if (btn) this._guardarTipoMuestra(btn);
    });
    document.body.appendChild(overlay);
    this._modalBandeja = overlay;
    return overlay;
  }

  _cerrarBandejaOcr() {
    this._modalBandeja?.classList.remove('open');
  }

  _abrirBandejaOcr() {
    const modal = this._asegurarModalBandeja();
    modal.classList.add('open');
    this._cargarBandejaOcr();
  }

  async _cargarBandejaOcr() {
    const body = this._modalBandeja?.querySelector('#ocr-bandeja-body');
    if (!body) return;
    body.innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:24px;">Cargando muestras…</p>';
    let data;
    try {
      const res = await fetch('/api/gastos_ocr_bandeja.php?estado=pendiente', { credentials: 'include' });
      data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) throw new Error(data?.error || `Error ${res.status}`);
    } catch (err) {
      body.innerHTML = `<p style="color:var(--danger);text-align:center;padding:24px;">No se pudo cargar la bandeja: ${esc(err?.message || 'error de conexión')}</p>`;
      return;
    }
    const muestras = Array.isArray(data.muestras) ? data.muestras : [];
    if (muestras.length === 0) {
      body.innerHTML = `<div class="empty-state" style="padding:24px;"><h3>Bandeja vacía</h3><p>No hay muestras OCR pendientes de clasificar.</p></div>`;
      return;
    }
    body.innerHTML = muestras.map((m) => {
      const fecha = m.created ? String(m.created).replace('T', ' ').slice(0, 16) : '—';
      const detectado = m.tipo_detectado || 'desconocido';
      const opciones = TIPOS_OCR.map((t) => `<option value="${t}">${t}</option>`).join('');
      return `<div class="ocr-bandeja-row" data-id="${escAttr(m.id)}" style="display:flex;gap:8px;align-items:center;padding:8px 0;border-bottom:1px solid var(--border, #e5e7eb);flex-wrap:wrap;">
        <div style="flex:1;min-width:150px;">
          <div style="font-size:12px;color:var(--text-muted);">${esc(fecha)}</div>
          <div style="font-size:13px;">Tipo detectado: <strong>${esc(detectado)}</strong></div>
          <div style="font-size:12px;color:var(--text-secondary);word-break:break-all;">${esc(m.foto_ruta || '—')}</div>
        </div>
        <select class="ocr-bandeja-tipo" data-id="${escAttr(m.id)}" style="width:140px;">${opciones}</select>
        <button type="button" class="btn btn-primary ocr-bandeja-save" data-id="${escAttr(m.id)}" style="font-size:12px;padding:5px 10px;">Guardar</button>
      </div>`;
    }).join('');
  }

  async _guardarTipoMuestra(btn) {
    const id = btn.dataset.id;
    const row = btn.closest('.ocr-bandeja-row');
    const sel = row?.querySelector('.ocr-bandeja-tipo');
    if (!id || !sel) return;
    btn.disabled = true;
    const res = await actualizarMuestraOcr({ id, tipoCorregido: sel.value });
    if (!res || !res.ok) {
      btn.disabled = false;
      alert('No se pudo guardar la corrección.');
      return;
    }
    await this._cargarBandejaOcr();
  }

  _asegurarModalCuenta() {
    if (this._modalCuenta) return this._modalCuenta;
    const overlay = document.createElement('div');
    overlay.className = 'modal-overlay';
    overlay.id = 'modal-cuenta-select';
    overlay.innerHTML = `
      <div class="modal" style="width:400px;">
        <div class="modal-header">
          <h2>Elegir cuenta de banco</h2>
          <button class="panel-close" id="cuenta-modal-close" type="button" aria-label="Cerrar">✕</button>
        </div>
        <div class="modal-body" id="cuenta-modal-body"></div>
        <div class="modal-footer">
          <button class="btn btn-secondary" id="cuenta-modal-cancel" type="button">Cancelar</button>
          <button class="btn btn-primary" id="cuenta-modal-ok" type="button">Continuar</button>
        </div>
      </div>`;
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay || e.target.closest('#cuenta-modal-close') || e.target.closest('#cuenta-modal-cancel')) {
        this._cerrarModalCuenta(false);
      }
    });
    overlay.querySelector('#cuenta-modal-ok').addEventListener('click', () => this._confirmarModalCuenta());
    document.body.appendChild(overlay);
    this._modalCuenta = overlay;
    return overlay;
  }

  _abrirModalCuenta({ mensaje = '', boton = 'Continuar', accion }) {
    const overlay = this._asegurarModalCuenta();
    const cuentas = this.store.getCuentasBanco();
    const body = overlay.querySelector('#cuenta-modal-body');
    const ok = overlay.querySelector('#cuenta-modal-ok');
    ok.textContent = boton;
    ok.disabled = false;
    const opciones = cuentas.map(c => {
      let saldo = 0;
      try { saldo = this.store.saldoCuenta(c.id); } catch {}
      return `<option value="${escAttr(c.id)}">${esc(c.title)} — $${this.fmt(saldo)}</option>`;
    }).join('');
    body.innerHTML = `
      ${mensaje ? `<p class="fz-cuenta-modal-msg">${esc(mensaje)}</p>` : ''}
      <div class="panel-field"><label>Cuenta de banco</label>
        <select id="cuenta-modal-select">${opciones}</select>
      </div>
      <div class="fz-form-error" id="cuenta-modal-error" hidden></div>`;
    this._cuentaModalAccion = accion;
    overlay.classList.add('open');
    body.querySelector('#cuenta-modal-select')?.focus();
    return new Promise((resolve) => { this._cuentaModalResolve = resolve; });
  }

  async _confirmarModalCuenta() {
    const overlay = this._modalCuenta;
    if (!overlay) return;
    const sel = overlay.querySelector('#cuenta-modal-select');
    const errorEl = overlay.querySelector('#cuenta-modal-error');
    const ok = overlay.querySelector('#cuenta-modal-ok');
    const cuentaId = sel?.value || '';
    if (!cuentaId) {
      if (errorEl) { errorEl.textContent = 'Selecciona una cuenta de banco'; errorEl.hidden = false; }
      return;
    }
    if (typeof this._cuentaModalAccion !== 'function') { this._cerrarModalCuenta(false); return; }
    if (ok) ok.disabled = true;
    if (errorEl) errorEl.hidden = true;
    try {
      await this._cuentaModalAccion(cuentaId);
    } catch (err) {
      if (ok) ok.disabled = false;
      if (errorEl) {
        errorEl.textContent = err?.message || 'No se pudo completar la operación';
        errorEl.hidden = false;
      }
      return;
    }
    this._cerrarModalCuenta(true);
  }

  _cerrarModalCuenta(valor = false) {
    const overlay = this._modalCuenta;
    if (!overlay || !overlay.classList.contains('open')) return;
    overlay.classList.remove('open');
    const resolve = this._cuentaModalResolve;
    this._cuentaModalResolve = null;
    this._cuentaModalAccion = null;
    if (resolve) resolve(valor);
  }

  _mensajePago(item) {
    if (item.type === 'gasto') {
      const children = this.store.getChildren(item.id).filter(c => c.type === 'gasto' && c.estado !== 'pagado');
      const totalProductos = this._hijosGasto(item.id).length;
      const detalleProductos = totalProductos === 0 ? ''
        : children.length === totalProductos
          ? ` (${totalProductos} producto${totalProductos > 1 ? 's' : ''})`
          : ` (${children.length} de ${totalProductos} productos pendientes)`;
      return `¿Pagar ${item.title} - $${this.fmt(this._monto(item))}${detalleProductos}?`;
    }
    return `¿Pagar ${item.title} - $${this.fmt(this._monto(item))}?`;
  }

  _pagarItem(item, onDone = null) {
    const current = this.store.getById(item.id) || item;
    const esGastoHijo = current.type === 'gasto' && this.store._isGastoChild(current);
    const hayCuentas = !esGastoHijo && this.store.getCuentasBanco().length > 0;
    const msg = this._mensajePago(current);
    const ejecutar = (cuentaId) => {
      const opciones = cuentaId ? { cuentaId } : undefined;
      if (current.type === 'gasto') {
        const estadoAnterior = current.estado;
        const actualizado = { ...current, estado: 'pagado', updated: Date.now() };
        this.store.update(actualizado, estadoAnterior, opciones);
      } else {
        this.store.paySubscription(current, opciones);
      }
    };
    if (hayCuentas) {
      this._abrirModalCuenta({ mensaje: msg, boton: 'Pagar', accion: ejecutar }).then((ok) => {
        if (!ok) return;
        this.render();
        if (onDone) onDone();
      });
      return;
    }
    if (confirm(msg)) {
      try {
        ejecutar(null);
        this.render();
        if (onDone) onDone();
      } catch (err) {
        alert(err?.message || 'No se pudo pagar');
      }
    }
  }

  // Hijos gasto directos de un ítem (los productos de un gasto compuesto).
  _hijosGasto(id) {
    return hijosGasto(this.store, id);
  }

  _cargarColapsados() {
    try {
      const raw = localStorage.getItem(COLAPSADOS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter(id => typeof id === 'string') : []);
    } catch {
      return new Set();
    }
  }

  _guardarColapsados(set) {
    try {
      localStorage.setItem(COLAPSADOS_KEY, JSON.stringify([...set]));
    } catch {}
  }

  _aplicarColapso(id, colapsado) {
    for (const row of this.container.querySelectorAll('.fz-row[data-parent-id], .fz-folder-children[data-parent-id]')) {
      if (row.dataset.parentId === id) row.hidden = colapsado;
    }
    for (const btn of this.container.querySelectorAll('[data-fz-colapso-toggle]')) {
      if (btn.dataset.id !== id) continue;
      const kids = Number(btn.dataset.kids) || 0;
      const singular = btn.dataset.kidsLabel || 'producto';
      const plural = kids === 1 ? singular : `${singular}s`;
      btn.setAttribute('aria-expanded', String(!colapsado));
      btn.setAttribute('aria-label', `${colapsado ? 'Expandir' : 'Colapsar'} ${kids} ${plural}`);
      btn.title = `${colapsado ? 'Expandir' : 'Colapsar'} ${kids} ${plural}`;
      const count = btn.closest('.fz-row')?.querySelector('.fz-colapso-count');
      if (count) count.hidden = !colapsado;
    }
  }

  _toggleColapso(id) {
    const colapsados = this._cargarColapsados();
    const colapsado = !colapsados.has(id);
    if (colapsado) colapsados.add(id);
    else colapsados.delete(id);
    this._guardarColapsados(colapsados);
    this._aplicarColapso(id, colapsado);
  }

  // Monto visible de un gasto: lista, detalle y totales usan esta misma cifra.
  _monto(item) {
    return montoGastoArbol(this.store, item);
  }

  render() {
    const suscripciones = this.store.items.filter(i => i.type === 'suscripcion' && i.estado === 'activa')
      .sort((a, b) => (a.fecha_inicio || '').localeCompare(b.fecha_inicio || ''));
    const ahorros = this.store.items.filter(i => i.type === 'ahorro');
    const inversiones = this.store.getInversiones();
    const totales = this.store.getTotalesMes();
    const gastosCount = this.store.items.filter(i => i.type === 'gasto' && !this.store._isGastoChild(i)).length;

    const cuentas = this.store.getCuentasBanco();
    const prestamos = this.store.getPrestamos();
    const contenidoFinanzas = this.renderResumen(totales)
      + this.renderSuscripciones(suscripciones)
      + this.renderAhorros(ahorros)
      + (suscripciones.length === 0 && gastosCount === 0 && ahorros.length === 0 && inversiones.length === 0 && cuentas.length === 0 && prestamos.length === 0
        ? this.emptyState()
        : '');

    const html = `<div class="fz-wrapper">
      ${this.renderAcordeon('inversiones', 'Inversiones', inversiones.length, this.renderInversiones(inversiones), '<button class="btn btn-secondary fz-inv-add" id="fz-inv-add" type="button">+ Nueva inversión</button>')}
      ${this.renderAcordeon('cuentas', 'Cuentas de banco', cuentas.length, this.renderCuentasBanco(cuentas), '<button class="btn btn-secondary fz-cuenta-add" id="fz-cuenta-add" type="button">+ Nueva cuenta</button>')}
      ${this.renderAcordeon('prestamos', 'Préstamos', prestamos.length, this.renderPrestamos(prestamos), '<button class="btn btn-secondary fz-prestamo-add" id="fz-prestamo-add" type="button">+ Nuevo préstamo</button>')}
      ${this.renderAcordeon('gastos', 'Gastos', gastosCount, this.renderGastos())}
      ${this.renderAcordeon('finanzas', 'Finanzas', null, contenidoFinanzas)}
    </div>`;
    this.container.innerHTML = html;
    contarRecibosPendientes()
      .then((count) => this._actualizarRecibosPendientes(count))
      .catch(() => {});
  }

  renderAcordeon(seccion, titulo, cantidad, contenido, accionHeader = '') {
    const abierto = this._accordionOpen[seccion] === true;
    const count = cantidad === null ? '' : ` <span class="fz-acc-count">(${cantidad})</span>`;
    return `
      <section class="fz-acc${abierto ? ' open' : ''}" data-fz-acc-section="${seccion}">
        <div class="fz-acc-head-row">
          <button class="fz-acc-toggle" type="button" data-fz-acc-toggle="${seccion}" aria-expanded="${abierto}" aria-controls="fz-acc-body-${seccion}">
            <span class="fz-acc-title">${titulo}${count}</span>
            <span class="fz-acc-chevron" aria-hidden="true">▾</span>
          </button>
          ${accionHeader}
        </div>
        <div class="fz-acc-body" id="fz-acc-body-${seccion}"${abierto ? '' : ' hidden'}>${contenido}</div>
      </section>`;
  }

  _applyAccordionState() {
    for (const el of this.container.querySelectorAll('[data-fz-acc-section]')) {
      const sec = el.dataset.fzAccSection;
      const abierto = this._accordionOpen[sec] === true;
      el.classList.toggle('open', abierto);
      el.querySelector('[data-fz-acc-toggle]')?.setAttribute('aria-expanded', String(abierto));
      const body = el.querySelector('.fz-acc-body');
      if (body) body.hidden = !abierto;
    }
  }

  _toggleAccordion(seccion) {
    const abrir = !this._accordionOpen[seccion];
    const siguiente = {};
    for (const key of Object.keys(this._accordionOpen)) siguiente[key] = false;
    if (abrir) siguiente[seccion] = true;
    this._accordionOpen = siguiente;
    this._applyAccordionState();
  }

  _abrirAcordeon(seccion) {
    if (this._accordionOpen[seccion]) return;
    const siguiente = {};
    for (const key of Object.keys(this._accordionOpen)) siguiente[key] = false;
    siguiente[seccion] = true;
    this._accordionOpen = siguiente;
    this._applyAccordionState();
  }

  _renderSeccionArbol({ tipo, renderItem, incluirItem = null, vacio = '' }) {
    const carpetaCanonica = this.store.getCarpetaCanonica(tipo);
    const carpetas = this.store.items.filter(i => i.type === 'carpeta' && i.id !== carpetaCanonica?.id);
    const itemsTipo = this.store.items.filter(i => i.type === tipo && (!incluirItem || incluirItem(i)));
    const visibles = new Set(itemsTipo.map(i => i.id));
    const tieneDescendienteTipo = (carpeta, vistos = new Set()) => {
      if (vistos.has(carpeta.id)) return false;
      vistos.add(carpeta.id);
      return this.store.getChildren(carpeta.id).some(h => {
        if (h.type === tipo && (!incluirItem || incluirItem(h))) return true;
        if (h.type === 'carpeta') return tieneDescendienteTipo(h, vistos);
        return false;
      });
    };
    for (const carpeta of carpetas) {
      if (tieneDescendienteTipo(carpeta)) visibles.add(carpeta.id);
    }
    const candidatos = [...carpetas, ...itemsTipo].filter(i => visibles.has(i.id));
    const childrenByParent = new Map();
    for (const item of candidatos) {
      let parentId = item.parent_id || null;
      let saltos = 0;
      while (parentId && !visibles.has(parentId) && saltos++ < 100) {
        parentId = this.store.getById(parentId)?.parent_id || null;
      }
      if (parentId && !visibles.has(parentId)) parentId = null;
      if (!childrenByParent.has(parentId)) childrenByParent.set(parentId, []);
      childrenByParent.get(parentId).push(item);
    }
    const colapsados = this._cargarColapsados();
    const renderNivel = (parentId) => {
      const hijos = [...(childrenByParent.get(parentId) || [])];
      hijos.sort((a, b) => {
        if (a.type === 'carpeta' && b.type !== 'carpeta') return -1;
        if (a.type !== 'carpeta' && b.type === 'carpeta') return 1;
        if (a.type === 'carpeta' && b.type === 'carpeta') return (a.title || '').localeCompare(b.title || '');
        return (b.fecha_inicio || '').localeCompare(a.fecha_inicio || '');
      });
      return hijos.map(item => {
        if (item.type !== 'carpeta') return renderItem(item);
        const kids = childrenByParent.get(item.id) || [];
        const colapsado = colapsados.has(item.id);
        const n = kids.length;
        const singular = 'elemento';
        const plural = n === 1 ? singular : `${singular}s`;
        return `<div class="fz-folder" data-folder-id="${escAttr(item.id)}">
          <div class="fz-folder-row">
            <button type="button" class="fz-colapso-btn" data-fz-colapso-toggle data-id="${escAttr(item.id)}" data-kids="${n}" data-kids-label="${singular}" aria-expanded="${!colapsado}" aria-label="${colapsado ? 'Expandir' : 'Colapsar'} ${n} ${plural}" title="${colapsado ? 'Expandir' : 'Colapsar'} ${n} ${plural}">
              <span class="fz-colapso-chevron" aria-hidden="true">▾</span>
            </button>
            <div class="fz-folder-title" data-id="${escAttr(item.id)}">${getTypeIcon('carpeta')}<span>${esc(item.title)}</span><span class="fz-row-date">${n} ${plural}</span></div>
          </div>
          <div class="fz-folder-children" data-parent-id="${escAttr(item.id)}"${colapsado ? ' hidden' : ''}>${renderNivel(item.id)}</div>
        </div>`;
      }).join('');
    };
    const html = renderNivel(null);
    return html || vacio;
  }

  renderCuentasBanco(cuentas = this.store.getCuentasBanco()) {
    if (cuentas.length === 0) {
      return `<div class="fz-section fz-cuentas-section"><p class="fz-cuenta-empty">Aún no tienes cuentas de banco. Crea tu primera cuenta para registrar pagos, gastos e inversiones.</p></div>`;
    }
    const renderItem = (cuenta) => {
      let saldo = 0;
      try { saldo = this.store.saldoCuenta(cuenta.id); } catch {}
      const banco = cuenta.content ? `<span class="fz-row-date">${esc(cuenta.content)}</span>` : '';
      return `<div class="fz-row fz-cuenta-row" data-id="${escAttr(cuenta.id)}">
        <div class="fz-row-body" data-id="${escAttr(cuenta.id)}" style="cursor:pointer;flex:1;">
          <div class="fz-row-title">${esc(cuenta.title)}</div>
          <div class="fz-row-meta">
            <span class="fz-row-amount">$${this.fmt(saldo)}</span>
            ${banco}
          </div>
        </div>
      </div>`;
    };
    return `<div class="fz-section fz-cuentas-section"><div class="fz-list">${this._renderSeccionArbol({ tipo: 'cuenta_banco', renderItem })}</div></div>`;
  }

  renderPrestamos(prestamos = this.store.getPrestamos()) {
    if (prestamos.length === 0) {
      return `<div class="fz-section fz-prestamos-section"><p class="fz-cuenta-empty">Aún no tienes préstamos. Registra uno para llevar el saldo pendiente y sus abonos.</p></div>`;
    }
    const renderItem = (prestamo) => {
      let calc = { saldoPendiente: Number(prestamo.monto) || 0, liquidado: false };
      try { calc = calcularSaldoPrestamo(prestamo, this.store.getPrestamoPagos(prestamo.id)); } catch {}
      const direccion = esPrestamoPorCobrar(prestamo) ? 'Por cobrar' : 'Por pagar';
      const contraparte = prestamo.content ? `<span class="fz-row-date">${esc(prestamo.content)}</span>` : '';
      return `<div class="fz-row fz-prestamo-row" data-id="${escAttr(prestamo.id)}">
        <div class="fz-row-body" data-id="${escAttr(prestamo.id)}" style="cursor:pointer;flex:1;">
          <div class="fz-row-title">${esc(prestamo.title)}</div>
          <div class="fz-row-meta">
            <span class="fz-row-amount">$${this.fmt(calc.saldoPendiente)}</span>
            <span class="fz-row-date">${esc(direccion)}</span>
            ${contraparte}
            ${calc.liquidado ? '<span class="fz-badge liquidado">Liquidado</span>' : ''}
          </div>
        </div>
      </div>`;
    };
    return `<div class="fz-section fz-prestamos-section"><div class="fz-list">${this._renderSeccionArbol({ tipo: 'prestamo', renderItem })}</div></div>`;
  }

  renderResumen(totales) {
    return `
      <div class="fz-resumen">
        <div class="fz-section-head">
          <h2 class="fz-section-title">Resumen del mes</h2>
          <div style="display:flex;gap:6px;flex-wrap:wrap;">
            <button class="btn btn-secondary fz-ocr-btn" id="fz-ocr-bandeja" type="button">Bandeja OCR</button>
            <button class="btn btn-secondary fz-ocr-btn" id="fz-ocr-capturar" type="button">
              <span id="fz-ocr-btn-label">Capturar recibo</span>
              <span id="fz-ocr-pendientes" class="fz-ocr-pendientes hidden"></span>
            </button>
          </div>
        </div>
        <input type="file" id="fz-ocr-file" accept="image/*" capture="environment" hidden>
        <div class="fz-cards">
          <div class="fz-card">
            <span class="fz-card-label">Suscripciones</span>
            <span class="fz-card-value">$${this.fmt(totales.totalSusc)}/mes</span>
          </div>
          <div class="fz-card">
            <span class="fz-card-label">Gastos</span>
            <span class="fz-card-value">$${this.fmt(totales.totalGastos)}
              <span class="fz-card-diff ${totales.diff >= 0 ? 'up' : 'down'}">${totales.diff >= 0 ? '↑' : '↓'} ${Math.abs(totales.diff)}%</span>
            </span>
          </div>
          <div class="fz-card">
            <span class="fz-card-label">Ahorrado</span>
            <span class="fz-card-value ahorro">$${this.fmt(totales.totalAhorrado)}</span>
          </div>
          <div class="fz-card total">
            <span class="fz-card-label">Total gastos</span>
            <span class="fz-card-value">$${this.fmt(totales.totalGastos + totales.totalSusc)}</span>
          </div>
        </div>
      </div>`;
  }

  renderSuscripciones(items) {
    if (items.length === 0) return '';
    const hoy = todayLocalStr();
    let html = `<div class="fz-section"><h3 class="fz-section-title">Suscripciones activas (${items.length})</h3><div class="fz-list">`;
    for (const item of items) {
      const vencida = item.fecha_inicio && item.fecha_inicio <= hoy;
      html += `
        <div class="fz-row ${vencida ? 'vencida' : ''}" data-id="${item.id}">
          <div class="fz-row-body" data-id="${item.id}" style="cursor:pointer;flex:1;">
            <div class="fz-row-title">${esc(item.title)}</div>
            <div class="fz-row-meta">
              <span class="fz-row-amount">$${this.fmt(item.monto)}/${item.periodicidad || '?'}</span>
              <span class="fz-row-date">${item.fecha_inicio ? parseLocalDate(item.fecha_inicio).toLocaleDateString('es', { day: 'numeric', month: 'short' }) : '—'} ${vencida ? '⏰ Vencida' : this.countdown(item.fecha_inicio)}</span>
            </div>
          </div>
          ${vencida ? `<button class="btn btn-primary fz-pay-btn" data-id="${item.id}">Pagar</button>` : ''}
        </div>`;
    }
    html += `</div></div>`;
    return html;
  }

  renderGastos() {
    const allGastos = this.store.items.filter(i => i.type === 'gasto');
    const childrenByParent = new Map();
    const roots = [];
    for (const g of allGastos) {
      const parent = this.store.getById(g.parent_id);
      if (g.parent_id && parent?.type === 'gasto') {
        if (!childrenByParent.has(g.parent_id)) childrenByParent.set(g.parent_id, []);
        childrenByParent.get(g.parent_id).push(g);
      } else {
        roots.push(g);
      }
    }
    roots.sort((a, b) => (b.fecha_inicio || '').localeCompare(a.fecha_inicio || ''));
    for (const [, kids] of childrenByParent) {
      kids.sort((a, b) => (b.fecha_inicio || '').localeCompare(a.fecha_inicio || ''));
    }
    const colapsados = this._cargarColapsados();
    let depurado = false;
    for (const id of [...colapsados]) {
      if (childrenByParent.has(id)) continue;
      const item = this.store.getById(id);
      if (!item || item.type !== 'carpeta') {
        colapsados.delete(id);
        depurado = true;
      }
    }
    if (depurado) this._guardarColapsados(colapsados);

    const renderItem = (root) => {
      const kids = childrenByParent.get(root.id) || [];
      const colapsado = colapsados.has(root.id);
      let html = this._gastoRow(root, false, kids.length, null, colapsado);
      for (const kid of kids) html += this._gastoRow(kid, true, 0, root.id, colapsado);
      return html;
    };
    const filas = this._renderSeccionArbol({
      tipo: 'gasto',
      renderItem,
      incluirItem: (g) => !this.store._isGastoChild(g),
    });
    return `<div class="fz-section"><div class="fz-list">${filas}</div></div>`;
  }

  _gastoRow(item, indent, kidsCount = 0, parentId = null, colapsado = false) {
    const pagado = esGastoPagado(this.store, item);
    const tags = item.tags?.length
      ? item.tags.map(t => `<span class="fz-tag tag-clickable" data-tag="${esc(t)}">${esc(t)}</span>`).join('')
      : '';
    const prefix = indent ? `<span style="color:var(--text-muted);margin-right:6px;">↳</span>` : '';
    const marginLeft = indent ? 'margin-left:24px;' : '';
    const paidIcon = pagado ? `<span class="fz-paid-icon" title="Pagado">${getTaskStateIcon('pagado')}</span>` : '';
    const expresion = formatearProductoGasto(item);
    const plural = kidsCount === 1 ? 'producto' : 'productos';
    const toggle = kidsCount > 0 ? `
        <button type="button" class="fz-colapso-btn" data-fz-colapso-toggle data-id="${escAttr(item.id)}" data-kids="${kidsCount}" aria-expanded="${!colapsado}" aria-label="${colapsado ? 'Expandir' : 'Colapsar'} ${kidsCount} ${plural}" title="${colapsado ? 'Expandir' : 'Colapsar'} ${kidsCount} ${plural}">
          <span class="fz-colapso-chevron" aria-hidden="true">▾</span>
        </button>` : '';
    const countBadge = kidsCount > 0
      ? `<span class="fz-row-date fz-colapso-count"${colapsado ? '' : ' hidden'}>${kidsCount} ${plural}</span>`
      : '';
    const parentAttr = parentId ? ` data-parent-id="${escAttr(parentId)}"` : '';
    return `
      <div class="fz-row fz-gasto-row ${pagado ? 'pagado' : ''}" data-id="${item.id}"${parentAttr} style="${marginLeft}"${parentId && colapsado ? ' hidden' : ''}>
        ${toggle}
        <div class="fz-row-body fz-gasto-body" data-id="${item.id}" style="cursor:pointer;flex:1;">
          <div class="fz-row-title">${prefix}${paidIcon}${esc(item.title)}</div>
          <div class="fz-row-meta fz-gasto-meta">
            <span class="fz-row-amount">$${this.fmt(this._monto(item))}</span>
            ${expresion ? `<span class="fz-row-date">${esc(expresion)}</span>` : ''}
            <span class="fz-row-date">${item.fecha_inicio ? parseLocalDate(item.fecha_inicio).toLocaleDateString('es', { day: 'numeric', month: 'short' }) : '—'}</span>
            ${countBadge}
            ${pagado ? '<span class="fz-badge pagado">Pagado</span>' : ''}
            ${tags}
          </div>
        </div>
        ${!pagado ? `<button class="btn btn-primary fz-pay-btn" data-id="${item.id}">✓ Pagar</button>` : ''}
      </div>`;
  }

  renderAhorros(items) {
    if (items.length === 0) return '';
    let html = `<div class="fz-section"><h3 class="fz-section-title">Ahorros</h3><div class="fz-list">`;
    for (const item of items) {
      const pct = item.meta > 0 ? Math.min(100, Math.round((item.acumulado || 0) / item.meta * 100)) : 0;
      html += `
        <div class="fz-row" data-id="${item.id}">
          <div class="fz-row-body" data-id="${item.id}" style="cursor:pointer;flex:1;">
            <div class="fz-row-title">${esc(item.title)}</div>
            <div class="fz-row-meta" style="margin-bottom:4px;">
              <span class="fz-row-amount">$${this.fmt(item.acumulado || 0)} / $${this.fmt(item.meta)}</span>
              <span class="fz-row-date">${pct}%</span>
            </div>
            <div class="fz-bar">
              <div class="fz-bar-fill" style="width:${pct}%"></div>
            </div>
          </div>
        </div>`;
    }
    html += `</div></div>`;
    return html;
  }

  renderInversiones(items) {
    const renderItem = (item) => {
      const movimientos = this.store.getInversionMovimientos(item.id);
      const valoraciones = this.store.getInversionValoraciones(item.id);
      const m = calcularMetricasInversion(item, movimientos, valoraciones);
      const ganancia = m.ganancia;
      const claseGanancia = ganancia >= 0 ? 'inv-up' : 'inv-down';
      const signo = ganancia >= 0 ? '+' : '−';
      const rendimiento = m.rendimientoPct === null ? '—' : this.fmtPct(m.rendimientoPct);
      return `<div class="fz-row fz-inv-row" data-id="${item.id}">
        <div class="fz-row-body" data-id="${item.id}" style="cursor:pointer;flex:1;">
          <div class="fz-inv-title-row">
            <span class="fz-inv-icon">${getTypeIcon('inversion')}</span>
            <span class="fz-row-title">${esc(item.title)}</span>
          </div>
          <div class="fz-row-meta">
            <span class="fz-row-amount">$${this.fmt(m.valorActual)}</span>
            <span class="fz-inv-gain ${claseGanancia}">${signo}$${this.fmt(Math.abs(ganancia))} (${rendimiento})</span>
            ${m.tasaDiaria === null
              ? '<span class="fz-row-date">Sin tasa aún</span>'
              : `<span class="fz-row-date">Tasa diaria ${this.fmtPct(m.tasaDiaria, 4)}</span>`}
          </div>
        </div>
      </div>`;
    };
    if (items.length === 0) {
      return `<div class="fz-section fz-inv-section"><p class="fz-inv-empty">Aún no hay inversiones registradas.</p></div>`;
    }
    return `<div class="fz-section fz-inv-section"><div class="fz-list">${this._renderSeccionArbol({ tipo: 'inversion', renderItem })}</div></div>`;
  }

  _delegateEvents() {
    this.container.addEventListener('click', (e) => {
      const accToggle = e.target.closest('[data-fz-acc-toggle]');
      if (accToggle) {
        this._toggleAccordion(accToggle.dataset.fzAccToggle);
        return;
      }

      const colapsoToggle = e.target.closest('[data-fz-colapso-toggle]');
      if (colapsoToggle) {
        e.stopPropagation();
        this._toggleColapso(colapsoToggle.dataset.id);
        return;
      }

      const tag = e.target.closest('.tag-clickable');
      if (tag && this.onTagClick) {
        this.onTagClick(tag.dataset.tag);
        return;
      }

      if (e.target.closest('#fz-inv-add')) {
        this._abrirAcordeon('inversiones');
        this.openNuevaInversion();
        return;
      }

      if (e.target.closest('#fz-cuenta-add')) {
        this._abrirAcordeon('cuentas');
        this.openNuevaCuenta();
        return;
      }

      if (e.target.closest('#fz-prestamo-add')) {
        this._abrirAcordeon('prestamos');
        this.openNuevoPrestamo();
        return;
      }

      const folderTitle = e.target.closest('.fz-folder-title');
      if (folderTitle) {
        const folderId = folderTitle.closest('.fz-folder')?.dataset.folderId;
        if (folderId) this._toggleColapso(folderId);
        return;
      }

      if (e.target.closest('#fz-ocr-capturar')) {
        this.container.querySelector('#fz-ocr-file')?.click();
        return;
      }

      if (e.target.closest('#fz-ocr-bandeja')) {
        this._abrirBandejaOcr();
        return;
      }

      const payBtn = e.target.closest('.fz-pay-btn');
      if (payBtn) {
        const item = this.store.getById(payBtn.dataset.id);
        if (!item) return;
        this._pagarItem(item);
        return;
      }

      const row = e.target.closest('.fz-row-body');
      if (row) {
        const item = this.store.getById(row.dataset.id);
        if (item) this.openDetail(item);
      }
    });

    this.container.addEventListener('change', (e) => {
      if (e.target.id !== 'fz-ocr-file') return;
      const file = e.target.files?.[0];
      e.target.value = '';
      if (file) this._capturarRecibo(file);
    });

    const panel = document.getElementById('detail-panel');
    panel.addEventListener('click', (e) => {
      const tag = e.target.closest('.tag-clickable');
      if (tag && this.onTagClick) {
        this.onTagClick(tag.dataset.tag);
        return;
      }

      const bc = e.target.closest('.bc-link');
      if (bc) {
        e.preventDefault();
        const navItem = this.store.getById(bc.dataset.id);
        if (navItem) this.openDetail(navItem);
        return;
      }

      const btn = e.target.closest('button');
      if (!btn) return;
      const id = btn.id;

      const item = this._currentDetailItem;
      if (id === 'inv-new-save') {
        this._saveNuevaInversion();
        return;
      }
      if (id === 'inv-new-cancel') {
        panel.classList.remove('open');
        return;
      }
      if (id === 'cuenta-new-save') {
        this._saveNuevaCuenta();
        return;
      }
      if (id === 'cuenta-new-cancel') {
        panel.classList.remove('open');
        return;
      }
      if (id === 'prestamo-new-save') {
        this._saveNuevoPrestamo();
        return;
      }
      if (id === 'prestamo-new-cancel') {
        panel.classList.remove('open');
        return;
      }
      if (!item) return;
      const body = document.getElementById('panel-body');
      const actions = document.getElementById('panel-actions');

      if (btn.classList.contains('inv-mov-delete')) {
        const movId = btn.dataset.id;
        if (!movId) return;
        if (confirm('¿Eliminar este movimiento de la inversión?')) {
          try {
            this.store.eliminarMovimientoInversion(movId, item.id);
            this.render();
            const actual = this.store.getById(item.id) || item;
            this.openDetail(actual);
          } catch (err) {
            alert(err?.message || 'No se pudo eliminar el movimiento');
          }
        }
        return;
      }

      if (btn.classList.contains('prestamo-pago-delete')) {
        const pagoId = btn.dataset.id;
        if (!pagoId) return;
        if (confirm('¿Eliminar este abono?')) {
          try {
            this.store.eliminarPagoPrestamo(pagoId);
            this.render();
            const actual = this.store.getById(item.id) || item;
            this.openDetail(actual);
          } catch (err) {
            alert(err?.message || 'No se pudo eliminar el abono');
          }
        }
        return;
      }

      if (id === 'prestamo-add-abono') {
        this._mostrarFormAbonoPrestamo(item);
        return;
      }

      if (id === 'prestamo-pago-save') {
        this._guardarAbonoPrestamo(item);
        return;
      }

      if (id === 'prestamo-pago-cancel') {
        this.openDetail(item);
        return;
      }

      if (id === 'cuenta-add-ingreso' || id === 'cuenta-add-retiro') {
        this._mostrarFormMovimientoCuenta(item, id === 'cuenta-add-ingreso' ? 'ingreso' : 'retiro');
        return;
      }

      if (id === 'cuenta-mov-save') {
        this._guardarMovimientoCuenta(item);
        return;
      }

      if (id === 'cuenta-mov-cancel') {
        this.openDetail(item);
        return;
      }

      if (id === 'fz-detail-edit') {
        body.innerHTML = this.renderDetailEdit(item);
        actions.innerHTML = `
          <button class="btn btn-primary" id="fz-edit-save">Guardar</button>
          <button class="btn btn-secondary" id="fz-edit-cancel">Cancelar</button>
          <div style="flex:1"></div>
          ${item.type === 'inversion' || item.type === 'cuenta_banco' || item.type === 'prestamo' ? '' : '<button class="btn btn-secondary" id="fz-edit-cut">✂ Cortar</button>'}
        `;
        return;
      }

      if (id === 'fz-detail-delete') {
        const msg = item.type === 'cuenta_banco'
          ? '¿Eliminar esta cuenta y todos sus movimientos?'
          : item.type === 'prestamo'
            ? '¿Eliminar este préstamo y todos sus abonos?'
            : '¿Eliminar este elemento?';
        if (confirm(msg)) {
          this.store.delete(item.id);
          panel.classList.remove('open');
          this.render();
        }
        return;
      }

      if (id === 'fz-detail-paste') {
        if (clipboard.getCutCount() === 0) return;
        clipboard.pasteAll(item.id);
        panel.classList.remove('open');
        this.render();
        return;
      }

      if (id === 'fz-edit-save') {
        this._saveDetailEdit();
        return;
      }

      if (id === 'fz-edit-cancel') {
        this.openDetail(item);
        return;
      }

      if (id === 'fz-edit-cut') {
        clipboard.cutItem(item.id);
        this.openDetail(item);
        return;
      }

      if (id === 'fz-detail-pay') {
        this._pagarItem(item, () => {
          const actual = this.store.getById(item.id);
          if (actual) this.openDetail(actual);
        });
        return;
      }

      if (id === 'fz-detail-rebuy') {
        // La copia nace como gasto raíz: si era un producto, no debe duplicarse
        // dentro del mismo padre.
        const clone = { ...item, id: crypto.randomUUID(), parent_id: null, estado: 'pendiente', fecha_fin: '', created: Date.now(), updated: Date.now() };
        this.store.add(clone);
        const kids = this._hijosGasto(item.id);
        for (const kid of kids) {
          const kidClone = { ...kid, id: crypto.randomUUID(), estado: 'pendiente', fecha_fin: '', parent_id: clone.id, created: Date.now(), updated: Date.now() };
          this.store.add(kidClone);
        }
        panel.classList.remove('open');
        this.render();
        return;
      }

      if (id === 'inv-add-aporte' || id === 'inv-withdraw' || id === 'inv-update-value') {
        const tipo = id === 'inv-add-aporte' ? 'aporte' : id === 'inv-withdraw' ? 'retiro' : 'valor';
        this._mostrarFormAccionInversion(item, tipo);
        return;
      }

      if (id === 'inv-action-save') {
        this._guardarAccionInversion(item);
        return;
      }

      if (id === 'inv-action-cancel') {
        this.openDetail(item);
        return;
      }

      if (id === 'fz-edit-md-help') {
        document.getElementById('modal-md').classList.add('open');
        return;
      }
    });

    panel.addEventListener('change', (e) => {
      if (e.target.id !== 'fz-edit-estado') return;
      if (this._currentDetailItem?.type !== 'gasto') return;
      const pagado = e.target.value === 'pagado';
      const wrap = document.getElementById('fz-edit-ff-wrap');
      if (wrap) wrap.style.display = pagado ? 'none' : '';
      const cuentaWrap = document.getElementById('fz-edit-cuenta-wrap');
      if (cuentaWrap) cuentaWrap.style.display = pagado ? '' : 'none';
      if (pagado) {
        const ff = document.getElementById('fz-edit-ff');
        if (ff) ff.value = '';
      }
    });
  }

  _mostrarFormAccionInversion(item, tipo) {
    if (item.type !== 'inversion') return;
    const body = document.getElementById('panel-body');
    const textos = {
      aporte: { titulo: 'Registrar aporte', label: 'Monto del aporte' },
      retiro: { titulo: 'Registrar retiro', label: 'Monto del retiro' },
      valor: { titulo: 'Actualizar valor actual', label: 'Valor actual de la inversión' },
    };
    const t = textos[tipo] || textos.valor;
    const cuentas = this.store.getCuentasBanco();
    let cuentaField = '';
    if ((tipo === 'aporte' || tipo === 'retiro')) {
      if (cuentas.length > 0) {
        const label = tipo === 'retiro' ? 'Cuenta destino' : 'Cuenta de banco';
        cuentaField = `
          <div class="panel-field"><label>${label}</label>
            <select id="inv-action-cuenta">
              <option value="">Selecciona una cuenta</option>
              ${cuentas.map(c => `<option value="${escAttr(c.id)}">${esc(c.title)}</option>`).join('')}
            </select>
          </div>`;
      } else {
        cuentaField = `<div class="inv-note">Crea una cuenta en Finanzas para registrar este movimiento en una cuenta de banco.</div>`;
      }
    }
    body.innerHTML = `
      <div class="inv-action-form" id="inv-action-form" data-tipo="${tipo}">
        <h4>${t.titulo}</h4>
        <div class="panel-field">
          <label>${t.label}</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="inv-action-monto" type="number" step="0.01" min="0" value="${tipo === 'valor' ? Number(item.monto) || 0 : ''}" style="flex:1;">
          </div>
        </div>
        <div class="panel-field"><label>Fecha</label><input id="inv-action-fecha" type="date" value="${todayLocalStr()}" style="flex:1;"></div>
        ${cuentaField}
        <div class="fz-form-error" id="inv-action-error" hidden></div>
        <div class="inv-action-buttons">
          <button type="button" class="btn btn-primary" id="inv-action-save">Guardar</button>
          <button type="button" class="btn btn-secondary" id="inv-action-cancel">Cancelar</button>
        </div>
      </div>
    ` + this.renderDetail(item);
  }

  _guardarAccionInversion(item) {
    const form = document.getElementById('inv-action-form');
    if (!form) return;
    const tipo = form.dataset.tipo;
    const errEl = document.getElementById('inv-action-error');
    const mostrar = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } else alert(m); };
    const raw = document.getElementById('inv-action-monto')?.value;
    if (raw === '' || raw === null || raw === undefined) { mostrar('Captura un monto'); return; }
    const monto = Number(raw);
    if (!Number.isFinite(monto) || monto < 0 || (tipo !== 'valor' && monto <= 0)) {
      mostrar('Captura un monto válido');
      return;
    }
    const cuentas = this.store.getCuentasBanco();
    let cuentaId = null;
    if ((tipo === 'aporte' || tipo === 'retiro') && cuentas.length > 0) {
      cuentaId = document.getElementById('inv-action-cuenta')?.value || '';
      if (!cuentaId) { mostrar('Selecciona una cuenta de banco'); return; }
    }
    const fecha = document.getElementById('inv-action-fecha')?.value || todayLocalStr();
    try {
      if (tipo === 'valor') this.store.actualizarValorInversion(item.id, monto, fecha);
      else this.store.registrarMovimientoInversion(item.id, tipo, monto, fecha, cuentaId);
    } catch (err) {
      mostrar(err?.message || 'No se pudo guardar');
      return;
    }
    this.render();
    this.openDetail(item);
  }

  openNuevaInversion() {
    this._currentDetailItem = null;
    const panel = document.getElementById('detail-panel');
    const body = document.getElementById('panel-body');
    document.getElementById('panel-title').textContent = 'Nueva inversión';
    body.innerHTML = this.renderNuevaInversionForm();
    document.getElementById('panel-actions').innerHTML = `
      <button class="btn btn-primary" id="inv-new-save">Crear</button>
      <button class="btn btn-secondary" id="inv-new-cancel">Cancelar</button>
    `;
    document.getElementById('panel-close').onclick = () => panel.classList.remove('open');
    panel.classList.add('open');
  }

  renderNuevaInversionForm() {
    const cuentas = this.store.getCuentasBanco();
    const cuentaField = cuentas.length > 0
      ? `<div class="panel-field"><label>Cuenta de banco (capital inicial)</label>
           <select id="inv-new-cuenta">
             <option value="">Selecciona una cuenta</option>
             ${cuentas.map(c => `<option value="${escAttr(c.id)}">${esc(c.title)}</option>`).join('')}
           </select>
         </div>`
      : `<div class="inv-note">Crea una cuenta en Finanzas si quieres asociar el capital inicial a una cuenta de banco.</div>`;
    return `
      <div class="inv-action-form">
        <div class="panel-field"><label>Título</label><input id="inv-new-title" type="text" placeholder="Ej. Fondo indexado"></div>
        <div class="panel-field"><label>Capital inicial</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="inv-new-capital" type="number" step="0.01" min="0" placeholder="0.00" style="flex:1;">
          </div>
        </div>
        <div class="panel-field"><label>Fecha inicio</label><input id="inv-new-fecha" type="date" value="${todayLocalStr()}" style="flex:1;"></div>
        ${cuentaField}
        <div class="panel-field"><label>Tags</label><input id="inv-new-tags" type="text" placeholder="tag1, tag2, ..."></div>
        <div class="panel-field"><label>Notas</label><textarea id="inv-new-content"></textarea></div>
        <div class="fz-form-error" id="inv-new-error" hidden></div>
        <div class="inv-note">El capital inicial queda como primer aporte y primera valoración. Después puedes registrar aportes, retiros y nuevos valores para estimar la tasa diaria.</div>
      </div>`;
  }

  _saveNuevaInversion() {
    const errEl = document.getElementById('inv-new-error');
    const mostrar = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } else alert(m); };
    const title = document.getElementById('inv-new-title')?.value.trim();
    if (!title) { mostrar('El título es obligatorio'); return; }
    const capitalRaw = document.getElementById('inv-new-capital')?.value;
    if (capitalRaw === '' || capitalRaw === null || capitalRaw === undefined) { mostrar('Captura el capital inicial'); return; }
    const capital = Number(capitalRaw);
    if (!Number.isFinite(capital) || capital < 0) { mostrar('El capital inicial no puede ser negativo'); return; }
    const cuentas = this.store.getCuentasBanco();
    let cuentaId = null;
    if (cuentas.length > 0) {
      cuentaId = document.getElementById('inv-new-cuenta')?.value || '';
      if (!cuentaId) { mostrar('Selecciona una cuenta de banco'); return; }
    }
    const fecha = document.getElementById('inv-new-fecha')?.value || todayLocalStr();
    const content = document.getElementById('inv-new-content')?.value || '';
    const tags = (document.getElementById('inv-new-tags')?.value || '').split(',').map(t => t.trim()).filter(Boolean);
    try {
      const inversion = this.store.crearInversion({
        title,
        content,
        tags,
        capitalInicial: capital,
        fechaInicio: fecha,
        cuentaId,
      });
      this.render();
      this.openDetail(inversion);
    } catch (err) {
      mostrar(err?.message || 'No se pudo crear la inversión');
    }
  }

  openNuevaCuenta() {
    this._currentDetailItem = null;
    const panel = document.getElementById('detail-panel');
    const body = document.getElementById('panel-body');
    document.getElementById('panel-title').textContent = 'Nueva cuenta';
    body.innerHTML = this.renderNuevaCuentaForm();
    document.getElementById('panel-actions').innerHTML = `
      <button class="btn btn-primary" id="cuenta-new-save">Crear</button>
      <button class="btn btn-secondary" id="cuenta-new-cancel">Cancelar</button>
    `;
    document.getElementById('panel-close').onclick = () => panel.classList.remove('open');
    panel.classList.add('open');
  }

  renderNuevaCuentaForm() {
    return `
      <div class="inv-action-form">
        <div class="panel-field"><label>Nombre de la cuenta</label><input id="cuenta-new-nombre" type="text" placeholder="Ej. Nómina BBVA"></div>
        <div class="panel-field"><label>Banco (opcional)</label><input id="cuenta-new-banco" type="text" placeholder="Ej. BBVA"></div>
        <div class="panel-field"><label>Saldo inicial</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="cuenta-new-saldo" type="number" step="0.01" min="0" value="0" style="flex:1;">
          </div>
        </div>
        <div class="fz-form-error" id="cuenta-form-error" hidden></div>
      </div>`;
  }

  _saveNuevaCuenta() {
    const errEl = document.getElementById('cuenta-form-error');
    const mostrar = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } else alert(m); };
    const title = document.getElementById('cuenta-new-nombre')?.value.trim() || '';
    if (!title) { mostrar('El nombre de la cuenta es obligatorio'); return; }
    const banco = document.getElementById('cuenta-new-banco')?.value.trim() || '';
    const saldoRaw = document.getElementById('cuenta-new-saldo')?.value;
    const saldo = saldoRaw === '' || saldoRaw === null || saldoRaw === undefined ? 0 : Number(saldoRaw);
    if (!Number.isFinite(saldo) || saldo < 0) { mostrar('El saldo inicial no puede ser negativo'); return; }
    try {
      const cuenta = this.store.crearCuenta({ title, banco, saldoInicial: saldo });
      this.render();
      this.openDetail(cuenta);
    } catch (err) {
      mostrar(err?.message || 'No se pudo crear la cuenta');
    }
  }

  _mostrarFormMovimientoCuenta(item, tipo) {
    if (item.type !== 'cuenta_banco') return;
    const body = document.getElementById('panel-body');
    const titulo = tipo === 'ingreso' ? 'Registrar ingreso' : 'Registrar retiro';
    body.innerHTML = `
      <div class="inv-action-form" id="cuenta-mov-form" data-tipo="${tipo}">
        <h4>${titulo}</h4>
        <div class="panel-field"><label>Monto</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="cuenta-mov-monto" type="number" step="0.01" min="0.01" style="flex:1;">
          </div>
        </div>
        <div class="panel-field"><label>Fecha</label><input id="cuenta-mov-fecha" type="date" value="${todayLocalStr()}" style="flex:1;"></div>
        <div class="panel-field"><label>Referencia</label><input id="cuenta-mov-referencia" type="text" placeholder="Ej. Depósito, retiro ATM"></div>
        <div class="fz-form-error" id="cuenta-mov-error" hidden></div>
        <div class="inv-action-buttons">
          <button type="button" class="btn btn-primary" id="cuenta-mov-save">Guardar</button>
          <button type="button" class="btn btn-secondary" id="cuenta-mov-cancel">Cancelar</button>
        </div>
      </div>
    ` + this.renderDetail(item);
  }

  _guardarMovimientoCuenta(item) {
    const form = document.getElementById('cuenta-mov-form');
    if (!form) return;
    const tipo = form.dataset.tipo;
    const errEl = document.getElementById('cuenta-mov-error');
    const mostrar = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } else alert(m); };
    const raw = document.getElementById('cuenta-mov-monto')?.value;
    if (raw === '' || raw === null || raw === undefined) { mostrar('Captura un monto'); return; }
    const monto = Number(raw);
    if (!Number.isFinite(monto) || monto <= 0) { mostrar('Captura un monto mayor a 0'); return; }
    const fecha = document.getElementById('cuenta-mov-fecha')?.value || todayLocalStr();
    const referencia = document.getElementById('cuenta-mov-referencia')?.value.trim() || '';
    try {
      this.store.registrarMovimientoCuenta(item.id, tipo, monto, fecha, { referencia });
    } catch (err) {
      mostrar(err?.message || 'No se pudo registrar el movimiento');
      return;
    }
    this.render();
    const actual = this.store.getById(item.id) || item;
    this.openDetail(actual);
  }

  openNuevoPrestamo() {
    this._currentDetailItem = null;
    const panel = document.getElementById('detail-panel');
    const body = document.getElementById('panel-body');
    document.getElementById('panel-title').textContent = 'Nuevo préstamo';
    body.innerHTML = this.renderNuevoPrestamoForm();
    document.getElementById('panel-actions').innerHTML = `
      <button class="btn btn-primary" id="prestamo-new-save">Crear</button>
      <button class="btn btn-secondary" id="prestamo-new-cancel">Cancelar</button>
    `;
    document.getElementById('panel-close').onclick = () => panel.classList.remove('open');
    panel.classList.add('open');
  }

  renderNuevoPrestamoForm() {
    const cuentas = this.store.getCuentasBanco();
    const cuentaField = cuentas.length > 0
      ? `<div class="panel-field"><label>Cuenta de banco (opcional)</label>
           <select id="prestamo-new-cuenta">
             <option value="">Sin cuenta</option>
             ${cuentas.map(c => `<option value="${escAttr(c.id)}">${esc(c.title)}</option>`).join('')}
           </select>
         </div>`
      : '';
    return `
      <div class="inv-action-form">
        <div class="panel-field"><label>Nombre</label><input id="prestamo-new-nombre" type="text" placeholder="Ej. Préstamo a Juan"></div>
        <div class="panel-field"><label>Contraparte</label><input id="prestamo-new-contraparte" type="text" placeholder="Ej. Juan Pérez"></div>
        <div class="panel-field"><label>Dirección</label>
          <select id="prestamo-new-direccion">
            <option value="por_cobrar">Por cobrar (yo presté)</option>
            <option value="por_pagar">Por pagar (yo debo)</option>
          </select>
        </div>
        <div class="panel-field"><label>Monto</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="prestamo-new-monto" type="number" step="0.01" min="0.01" placeholder="0.00" style="flex:1;">
          </div>
        </div>
        <div class="panel-field"><label>Fecha</label><input id="prestamo-new-fecha" type="date" value="${todayLocalStr()}" style="flex:1;"></div>
        ${cuentaField}
        <div class="panel-field"><label>Tags</label><input id="prestamo-new-tags" type="text" placeholder="tag1, tag2, ..."></div>
        <div class="fz-form-error" id="prestamo-new-error" hidden></div>
        <div class="inv-note">Préstamo simple sin intereses: el saldo pendiente es el monto original menos los abonos.</div>
      </div>`;
  }

  _saveNuevoPrestamo() {
    const errEl = document.getElementById('prestamo-new-error');
    const mostrar = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } else alert(m); };
    const title = document.getElementById('prestamo-new-nombre')?.value.trim() || '';
    if (!title) { mostrar('El nombre es obligatorio'); return; }
    const content = document.getElementById('prestamo-new-contraparte')?.value.trim() || '';
    const direccion = document.getElementById('prestamo-new-direccion')?.value || 'por_cobrar';
    const raw = document.getElementById('prestamo-new-monto')?.value;
    if (raw === '' || raw === null || raw === undefined) { mostrar('Captura el monto'); return; }
    const monto = Number(raw);
    if (!Number.isFinite(monto) || monto <= 0) { mostrar('El monto debe ser mayor a 0'); return; }
    const fecha = document.getElementById('prestamo-new-fecha')?.value || todayLocalStr();
    const tags = (document.getElementById('prestamo-new-tags')?.value || '').split(',').map(t => t.trim()).filter(Boolean);
    const cuentaId = document.getElementById('prestamo-new-cuenta')?.value || null;
    try {
      const prestamo = this.store.crearPrestamo({ title, content, tags, direccion, monto, fechaInicio: fecha, cuentaId });
      this.render();
      this.openDetail(prestamo);
    } catch (err) {
      mostrar(err?.message || 'No se pudo crear el préstamo');
    }
  }

  _mostrarFormAbonoPrestamo(item) {
    if (item.type !== 'prestamo') return;
    const body = document.getElementById('panel-body');
    const cuentas = this.store.getCuentasBanco();
    const movInicial = this.store.getMovimientoPorOrigen(item.id);
    const cuentaDefault = movInicial?.parent_id || '';
    const cuentaField = cuentas.length > 0
      ? `<div class="panel-field"><label>Cuenta de banco (opcional)</label>
           <select id="prestamo-pago-cuenta">
             <option value="">Sin cuenta</option>
             ${cuentas.map(c => `<option value="${escAttr(c.id)}" ${c.id === cuentaDefault ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}
           </select>
         </div>`
      : '';
    body.innerHTML = `
      <div class="inv-action-form" id="prestamo-pago-form">
        <h4>Registrar abono</h4>
        <div class="panel-field"><label>Monto</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="prestamo-pago-monto" type="number" step="0.01" min="0.01" style="flex:1;">
          </div>
        </div>
        <div class="panel-field"><label>Fecha</label><input id="prestamo-pago-fecha" type="date" value="${todayLocalStr()}" style="flex:1;"></div>
        <div class="panel-field"><label>Referencia</label><input id="prestamo-pago-referencia" type="text" placeholder="Ej. Transferencia, efectivo"></div>
        ${cuentaField}
        <div class="fz-form-error" id="prestamo-pago-error" hidden></div>
        <div class="inv-action-buttons">
          <button type="button" class="btn btn-primary" id="prestamo-pago-save">Guardar</button>
          <button type="button" class="btn btn-secondary" id="prestamo-pago-cancel">Cancelar</button>
        </div>
      </div>
    ` + this.renderDetail(item);
  }

  _guardarAbonoPrestamo(item) {
    const form = document.getElementById('prestamo-pago-form');
    if (!form) return;
    const errEl = document.getElementById('prestamo-pago-error');
    const mostrar = (m) => { if (errEl) { errEl.textContent = m; errEl.hidden = false; } else alert(m); };
    const raw = document.getElementById('prestamo-pago-monto')?.value;
    if (raw === '' || raw === null || raw === undefined) { mostrar('Captura un monto'); return; }
    const monto = Number(raw);
    if (!Number.isFinite(monto) || monto <= 0) { mostrar('Captura un monto mayor a 0'); return; }
    const fecha = document.getElementById('prestamo-pago-fecha')?.value || todayLocalStr();
    const referencia = document.getElementById('prestamo-pago-referencia')?.value.trim() || '';
    const cuentaId = document.getElementById('prestamo-pago-cuenta')?.value || null;
    try {
      this.store.registrarPagoPrestamo(item.id, monto, fecha, cuentaId, referencia);
    } catch (err) {
      mostrar(err?.message || 'No se pudo registrar el abono');
      return;
    }
    this.render();
    const actual = this.store.getById(item.id) || item;
    this.openDetail(actual);
  }

  _mostrarErrorEdicion(mensaje) {
    const errEl = document.getElementById('fz-edit-error');
    if (errEl) { errEl.textContent = mensaje; errEl.hidden = false; }
    else alert(mensaje);
  }

  _saveDetailEdit() {
    const item = this._currentDetailItem;
    const estadoAnterior = item.estado;
    const title = document.getElementById('fz-edit-title')?.value.trim();
    if (!title) { this._mostrarErrorEdicion('El título es obligatorio'); return; }
    if (item.type === 'prestamo') {
      item.title = title;
      item.content = document.getElementById('fz-edit-content')?.value.trim() || '';
      const tagsRaw = document.getElementById('fz-edit-tags')?.value || '';
      item.tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);
      item.fecha_inicio = document.getElementById('fz-edit-fi')?.value || item.fecha_inicio;
      const montoInput = document.getElementById('fz-edit-monto');
      if (montoInput) {
        const monto = Number(montoInput.value);
        if (!Number.isFinite(monto) || monto <= 0) { this._mostrarErrorEdicion('El monto debe ser mayor a 0'); return; }
        item.monto = monto;
      }
      const dirSel = document.getElementById('fz-edit-direccion');
      if (dirSel) {
        if (dirSel.value !== 'por_cobrar' && dirSel.value !== 'por_pagar') {
          this._mostrarErrorEdicion('La dirección es inválida');
          return;
        }
        item.periodicidad = dirSel.value;
      }
      try {
        this.store.update(item);
      } catch (err) {
        this._mostrarErrorEdicion(err?.message || 'No se pudo actualizar el préstamo');
        return;
      }
      this.openDetail(item);
      this.render();
      return;
    }
    if (item.type === 'cuenta_banco') {
      item.title = title;
      item.content = document.getElementById('fz-edit-banco')?.value.trim() || '';
      try {
        this.store.update(item);
      } catch (err) {
        this._mostrarErrorEdicion(err?.message || 'No se pudo actualizar la cuenta');
        return;
      }
      this.openDetail(item);
      this.render();
      return;
    }
    item.title = title;
    item.content = document.getElementById('fz-edit-content')?.value || '';
    const tagsRaw = document.getElementById('fz-edit-tags')?.value || '';
    item.tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean);

    if (item.type === 'suscripcion' || item.type === 'gasto' || item.type === 'ahorro') {
      // En un gasto calculado el input no existe: no se pisa el monto.
      const montoInput = document.getElementById('fz-edit-monto');
      if (montoInput) item.monto = parseFloat(montoInput.value) || 0;
    }
    if (item.type === 'suscripcion') {
      const selPri = document.querySelector('#detail-panel .priority-opt.selected');
      item.priority = parseInt(selPri?.dataset.p || '2');
      item.periodicidad = document.getElementById('fz-edit-periodicidad')?.value || 'mensual';
      item.fecha_inicio = document.getElementById('fz-edit-fi')?.value || '';
      item.fecha_fin = document.getElementById('fz-edit-ff')?.value || '';
      item.estado = document.getElementById('fz-edit-estado')?.value || 'activa';
    }
    let cuentaIdGasto = undefined;
    if (item.type === 'gasto') {
      const selPri = document.querySelector('#detail-panel .priority-opt.selected');
      item.priority = parseInt(selPri?.dataset.p || '2');
      item.fecha_inicio = document.getElementById('fz-edit-fi')?.value || '';
      item.estado = document.getElementById('fz-edit-estado')?.value || 'pendiente';
      item.fecha_fin = item.estado === 'pagado' ? '' : (document.getElementById('fz-edit-ff')?.value || '');
      item.cantidad = parseFloat(document.getElementById('fz-edit-cantidad')?.value) || 1;
      item.precio_unitario = parseFloat(document.getElementById('fz-edit-pu')?.value) || 0;
      if (item.unidad) item.total = redondear(item.cantidad * item.precio_unitario);
      // Con productos el monto es derivado; sin productos vale el capturado a mano.
      item.monto = this._monto(item);
      const selCuenta = document.getElementById('fz-edit-cuenta');
      if (selCuenta && item.estado === 'pagado') {
        if (!selCuenta.value) { this._mostrarErrorEdicion('Selecciona una cuenta de banco'); return; }
        cuentaIdGasto = selCuenta.value;
      }
    }
    if (item.type === 'ahorro') {
      item.estado = document.getElementById('fz-edit-estado')?.value || 'activa';
      item.fecha_inicio = document.getElementById('fz-edit-fi')?.value || '';
      item.fecha_fin = document.getElementById('fz-edit-ff')?.value || '';
      item.meta = parseFloat(document.getElementById('fz-edit-meta')?.value) || 0;
      item.acumulado = parseFloat(document.getElementById('fz-edit-acumulado')?.value) || 0;
    }

    try {
      if (item.type === 'gasto') {
        this.store.update(item, estadoAnterior, cuentaIdGasto ? { cuentaId: cuentaIdGasto } : undefined);
      } else {
        this.store.update(item);
      }
    } catch (err) {
      this._mostrarErrorEdicion(err?.message || 'No se pudo actualizar');
      return;
    }
    this.openDetail(item);
    this.render();
  }

  openDetail(item) {
    this._currentDetailItem = item;
    const panel = document.getElementById('detail-panel');
    const body = document.getElementById('panel-body');
    const title = document.getElementById('panel-title');
    const actions = document.getElementById('panel-actions');
    document.getElementById('panel-close').onclick = () => panel.classList.remove('open');

    const ancestors = this.store.getAncestors(item.id);
    const breadcrumb = ancestors.map(a =>
      `<span class="bc-link" data-id="${a.id}">${esc(a.title)}</span>`
    ).join(' › ');
    const archivedMark = esElementoArchivado(item) ? ' <span class="archive-badge">Archivado</span>' : '';
    title.innerHTML = breadcrumb
      ? `<span style="font-size:13px;color:var(--text-secondary);font-weight:400;">${breadcrumb} › </span><span style="font-weight:600;">${esc(item.title)}</span>${archivedMark}`
      : `${esc(item.title)}${archivedMark}`;

    body.innerHTML = this.renderDetail(item);
    const pegCnt = clipboard.getCutCount();
    if (item.type === 'inversion') {
      actions.innerHTML = `
        <button class="btn btn-primary" id="inv-add-aporte">+ Aporte</button>
        <button class="btn btn-secondary" id="inv-withdraw">− Retiro</button>
        <button class="btn btn-secondary" id="inv-update-value">↻ Valor</button>
        <button class="btn btn-secondary" id="fz-detail-edit">✎ Editar</button>
        <button class="btn btn-danger" id="fz-detail-delete">🗑 Eliminar</button>
      `;
    } else if (item.type === 'cuenta_banco') {
      actions.innerHTML = `
        <button class="btn btn-primary" id="cuenta-add-ingreso">+ Ingreso</button>
        <button class="btn btn-secondary" id="cuenta-add-retiro">− Retiro</button>
        <button class="btn btn-secondary" id="fz-detail-edit">✎ Editar</button>
        <button class="btn btn-danger" id="fz-detail-delete">🗑 Eliminar</button>
      `;
    } else if (item.type === 'prestamo') {
      actions.innerHTML = `
        <button class="btn btn-primary" id="prestamo-add-abono">+ Abono</button>
        <button class="btn btn-secondary" id="fz-detail-edit">✎ Editar</button>
        <button class="btn btn-danger" id="fz-detail-delete">🗑 Eliminar</button>
      `;
    } else {
      actions.innerHTML = `
        <button class="btn btn-secondary" id="fz-detail-edit">✎ Editar</button>
        <button class="btn btn-danger" id="fz-detail-delete">🗑 Eliminar</button>
        ${pegCnt > 0 ? `<button class="btn btn-secondary" id="fz-detail-paste">📄 Pegar ${pegCnt}</button>` : ''}
      `;
    }
    panel.classList.add('open');
  }

  renderDetail(item) {
    const tags = item.tags?.length
      ? item.tags.map(t => `<span class="tag tag-clickable" data-tag="${esc(t)}">${esc(t)}</span>`).join('')
      : 'Sin tags';

    let extra = '';
    if (item.type === 'suscripcion') {
      const hoy = todayLocalStr();
      const vencida = item.fecha_inicio && item.fecha_inicio <= hoy;
      extra = `
        <div class="panel-field"><label>Monto</label><div style="font-weight:600;font-size:18px;">$${this.fmt(item.monto)}</div></div>
        <div class="panel-field"><label>Periodicidad</label><div>${item.periodicidad === 'bimestral' ? 'Bimestral' : 'Mensual'}</div></div>
        <div class="panel-field"><label>Próximo pago</label><div style="color:${vencida ? 'var(--danger)' : 'var(--text-secondary)'};font-weight:${vencida ? '600' : '400'};">${item.fecha_inicio ? parseLocalDate(item.fecha_inicio).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'} ${vencida ? '⏰ Vencida' : ''}</div></div>
        ${item.fecha_fin ? `<div class="panel-field"><label>Próximo fin</label><div>${parseLocalDate(item.fecha_fin).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>` : ''}
        ${item.priority ? `<div class="panel-field"><label>Prioridad</label><div>${['','🔴 Alta','🟡 Media','🟢 Baja'][item.priority] || '—'}</div></div>` : ''}
        ${vencida ? `<div style="margin-top:12px;"><button class="btn btn-primary" id="fz-detail-pay" style="width:100%;">Pagar $${this.fmt(item.monto)}</button></div>` : ''}
      `;
    } else if (item.type === 'gasto') {
      const kids = this._hijosGasto(item.id);
      const isParent = kids.length > 0;
      const pagado = esGastoPagado(this.store, item);
      const esRaizGasto = !this.store._isGastoChild(item);
      const displayMonto = this._monto(item);
      let cuentaGastoField = '';
      if (pagado && esRaizGasto) {
        const movCuenta = this.store.getMovimientoPorOrigen(item.id);
        const cuenta = movCuenta ? this.store.getById(movCuenta.parent_id) : null;
        cuentaGastoField = `<div class="panel-field"><label>Cuenta de banco</label><div>${cuenta ? esc(cuenta.title) : '—'}</div></div>`;
      }
      const childrenHtml = isParent ? `
        <div class="panel-field"><label>Productos</label>
        <table class="fz-prod-table">
          <thead><tr><th>Producto</th><th>Cant.</th><th>P.U.</th><th>Subtotal</th></tr></thead>
          <tbody>${kids.map(k => {
            const expresion = formatearProductoGasto(k);
            if (expresion) {
              return `<tr>
                <td>${esc(k.title)}</td>
                <td colspan="3" style="text-align:right;font-weight:600;">${esc(expresion)}</td>
              </tr>`;
            }
            const subtotal = importeGasto(k);
            return `<tr>
              <td>${esc(k.title)}</td>
              <td style="text-align:center;">${Number(k.cantidad ?? 1) || 1}</td>
              <td style="text-align:right;">${(k.precio_unitario || 0) > 0 ? '$' + this.fmt(k.precio_unitario) : '—'}</td>
              <td style="text-align:right;font-weight:600;">$${this.fmt(subtotal)}</td>
            </tr>`;
          }).join('')}</tbody>
        </table></div>` : '';
      extra = `
        <div class="panel-field"><label>Monto</label><div style="font-weight:600;font-size:18px;">$${this.fmt(displayMonto)}</div></div>
        <div class="panel-field"><label>Fecha inicio</label><div class="panel-value-date">${item.fecha_inicio ? parseLocalDate(item.fecha_inicio).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' }) : '—'}</div></div>
        ${!pagado && item.fecha_fin ? `<div class="panel-field"><label>Fecha límite de pago</label><div class="panel-value-date">${parseLocalDate(item.fecha_fin).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>` : ''}
        <div class="panel-field"><label>Estado</label><div style="font-weight:600;color:${pagado ? 'var(--success)' : 'var(--text-secondary)'};">${pagado ? 'Pagado' : 'Pendiente'}</div></div>
        ${cuentaGastoField}
        ${childrenHtml}
        ${pagado ? `<div style="margin-top:12px;"><button class="btn btn-primary" id="fz-detail-rebuy" style="width:100%;">Recomprar $${this.fmt(displayMonto)}</button></div>` : ''}
      `;
    } else if (item.type === 'ahorro') {
      const pct = item.meta > 0 ? Math.min(100, Math.round((item.acumulado || 0) / item.meta * 100)) : 0;
      extra = `
        <div class="panel-field"><label>Estado</label><div style="font-weight:600;color:${item.estado === 'completada' ? 'var(--success)' : 'var(--text-secondary)'};">${item.estado === 'completada' ? 'Completada' : 'Activa'}</div></div>
        <div class="panel-field"><label>Meta</label><div style="font-weight:600;font-size:18px;">$${this.fmt(item.meta)}</div></div>
        <div class="panel-field"><label>Acumulado</label><div style="font-weight:600;font-size:18px;color:var(--success);">$${this.fmt(item.acumulado || 0)}</div></div>
        <div class="panel-field"><label>Progreso</label>
          <div style="display:flex;align-items:center;gap:8px;">
            <div class="fz-bar" style="flex:1;"><div class="fz-bar-fill" style="width:${pct}%"></div></div>
            <span style="font-weight:600;font-size:14px;">${pct}%</span>
          </div>
        </div>
        ${item.fecha_inicio ? `<div class="panel-field"><label>Inicio</label><div>${parseLocalDate(item.fecha_inicio).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>` : ''}
        ${item.fecha_fin ? `<div class="panel-field"><label>Fin</label><div>${parseLocalDate(item.fecha_fin).toLocaleDateString('es', { day: 'numeric', month: 'long', year: 'numeric' })}</div></div>` : ''}
      `;
    } else if (item.type === 'cuenta_banco') {
      let saldo = 0;
      try { saldo = this.store.saldoCuenta(item.id); } catch {}
      const movimientos = [...this.store.getCuentaMovimientos(item.id)].reverse();
      const filasMovs = movimientos.map(mov => {
        const esIngreso = mov.estado === 'ingreso';
        const origen = mov.origen_id ? this.store.getById(mov.origen_id) : null;
        const ref = mov.title || (esIngreso ? 'Ingreso' : 'Retiro');
        return `<div class="fz-cuenta-mov">
          <div class="fz-cuenta-mov-info">
            <div class="fz-cuenta-mov-title">${esc(ref)}</div>
            <div class="fz-cuenta-mov-meta">
              <span>${this.fmtFecha(mov.fecha_inicio)}</span>
              <span>${esIngreso ? 'Ingreso' : 'Retiro'}</span>
              ${origen ? `<span>Origen: ${esc(origen.title || '')}</span>` : ''}
            </div>
          </div>
          <strong class="${esIngreso ? 'inv-up' : 'inv-down'}">${esIngreso ? '+' : '−'}$${this.fmt(Math.abs(Number(mov.monto) || 0))}</strong>
        </div>`;
      }).join('');
      extra = `
        <div class="panel-field"><label>Saldo actual</label><div style="font-weight:600;font-size:18px;">$${this.fmt(saldo)}</div></div>
        <div class="panel-field"><label>Banco</label><div>${item.content ? esc(item.content) : '—'}</div></div>
        <div class="panel-field"><label>Saldo inicial</label><div>$${this.fmt(item.monto)}</div></div>
        <div class="panel-field"><label>Movimientos (${movimientos.length})</label>
          ${filasMovs ? `<div class="fz-cuenta-mov-list">${filasMovs}</div>` : '<div class="inv-note">Sin movimientos.</div>'}
        </div>
      `;
    } else if (item.type === 'prestamo') {
      const pagos = this.store.getPrestamoPagos(item.id);
      const calc = calcularSaldoPrestamo(item, pagos);
      const esPorCobrar = esPrestamoPorCobrar(item);
      const movInicial = this.store.getMovimientoPorOrigen(item.id);
      const cuentaInicial = movInicial ? this.store.getById(movInicial.parent_id) : null;
      const filasPagos = [...pagos].reverse().map(pago => {
        const movCuenta = this.store.getMovimientoPorOrigen(pago.id);
        const cuenta = movCuenta ? this.store.getById(movCuenta.parent_id) : null;
        const ref = pago.title || 'Abono';
        return `<div class="fz-cuenta-mov">
          <div class="fz-cuenta-mov-info">
            <div class="fz-cuenta-mov-title">${esc(ref)}</div>
            <div class="fz-cuenta-mov-meta">
              <span>${this.fmtFecha(pago.fecha_inicio)}</span>
              ${cuenta ? `<span>Cuenta: ${esc(cuenta.title)}</span>` : ''}
            </div>
          </div>
          <strong class="inv-up">+$${this.fmt(pago.monto)}</strong>
          <button type="button" class="fz-mini-del prestamo-pago-delete" data-id="${escAttr(pago.id)}" title="Eliminar abono" aria-label="Eliminar abono">🗑</button>
        </div>`;
      }).join('');
      extra = `
        <div class="panel-field"><label>Contraparte</label><div>${item.content ? esc(item.content) : '—'}</div></div>
        <div class="panel-field"><label>Dirección</label><div>${esPorCobrar ? 'Por cobrar' : 'Por pagar'}</div></div>
        <div class="panel-field"><label>Estado</label><div style="font-weight:600;color:${calc.liquidado ? 'var(--success)' : 'var(--text-secondary)'};">${calc.liquidado ? 'Liquidado' : 'Activo'}</div></div>
        <div class="panel-field"><label>Monto original</label><div style="font-weight:600;font-size:18px;">$${this.fmt(calc.montoOriginal)}</div></div>
        <div class="panel-field"><label>Total abonado</label><div>$${this.fmt(calc.totalAbonado)}</div></div>
        <div class="panel-field"><label>Saldo pendiente</label><div style="font-weight:600;font-size:18px;color:${calc.liquidado ? 'var(--success)' : 'var(--text)'};">$${this.fmt(calc.saldoPendiente)}</div></div>
        <div class="panel-field"><label>Fecha inicio</label><div class="panel-value-date">${this.fmtFecha(item.fecha_inicio)}</div></div>
        ${cuentaInicial ? `<div class="panel-field"><label>Cuenta inicial</label><div>${esc(cuentaInicial.title)}</div></div>` : ''}
        <div class="panel-field"><label>Abonos (${pagos.length})</label>
          ${filasPagos ? `<div class="fz-cuenta-mov-list">${filasPagos}</div>` : '<div class="inv-note">Sin abonos registrados.</div>'}
        </div>
      `;
    } else if (item.type === 'inversion') {
      const movimientos = this.store.getInversionMovimientos(item.id);
      const valoraciones = this.store.getInversionValoraciones(item.id);
      const m = calcularMetricasInversion(item, movimientos, valoraciones);
      const claseGanancia = m.ganancia >= 0 ? 'inv-up' : 'inv-down';
      const signo = m.ganancia >= 0 ? '+' : '−';
      const rendimiento = m.rendimientoPct === null ? '—' : this.fmtPct(m.rendimientoPct);
      const tasaDiaria = m.tasaDiaria === null ? '—' : this.fmtPct(m.tasaDiaria, 4);
      const proyecciones = [30, 90, 365].map(dias => {
        const valor = m.proyecciones[dias];
        const monto = valor === null || valor === undefined ? '—' : `$${this.fmt(valor)}`;
        return `<div class="inv-projection-item"><span>${dias} días</span><strong>${monto}</strong></div>`;
      }).join('');
      const filasSerie = [...m.serie].reverse().map(v => {
        const clase = v.variacion === null ? '' : (v.variacion >= 0 ? 'inv-up' : 'inv-down');
        const variacion = v.variacion === null
          ? '—'
          : `${v.variacion >= 0 ? '+' : '−'}$${this.fmt(Math.abs(v.variacion))}${v.variacionPct === null ? '' : ` (${this.fmtPct(v.variacionPct)})`}`;
        return `<tr>
          <td>${this.fmtFecha(v.fecha)}</td>
          <td style="text-align:right;">$${this.fmt(v.valor)}</td>
          <td style="text-align:right;" class="${clase}">${variacion}</td>
        </tr>`;
      }).join('');
      const filasMovs = [...m.movimientos].reverse().map(mv => `<div class="inv-mov">
        <span>${this.fmtFecha(mv.fecha)} · ${mv.tipo === 'retiro' ? 'Retiro' : 'Aporte'}</span>
        <span style="display:flex;align-items:center;gap:6px;">
          <strong class="${mv.tipo === 'retiro' ? 'inv-down' : 'inv-up'}">${mv.tipo === 'retiro' ? '−' : '+'}$${this.fmt(mv.monto)}</strong>
          ${mv.id ? `<button type="button" class="fz-mini-del inv-mov-delete" data-id="${escAttr(mv.id)}" title="Eliminar movimiento" aria-label="Eliminar movimiento">🗑</button>` : ''}
        </span>
      </div>`).join('');
      extra = `
        <div class="inv-metrics">
          <div class="inv-metric"><span>Valor actual</span><strong>$${this.fmt(m.valorActual)}</strong></div>
          <div class="inv-metric"><span>Capital neto</span><strong>$${this.fmt(m.capitalNeto)}</strong></div>
          <div class="inv-metric"><span>Ganancia</span><strong class="${claseGanancia}">${signo}$${this.fmt(Math.abs(m.ganancia))}</strong></div>
          <div class="inv-metric"><span>Rendimiento</span><strong class="${claseGanancia}">${rendimiento}</strong></div>
          <div class="inv-metric"><span>Tasa diaria estimada</span><strong>${tasaDiaria}</strong></div>
          <div class="inv-metric"><span>Días analizados</span><strong>${m.diasAnalizados}</strong></div>
        </div>
        <div class="panel-field"><label>Proyección</label>
          <div class="inv-projection">${proyecciones}</div>
          <div class="inv-note">${m.tasaDiaria === null
            ? 'Registra una valoración en otra fecha para calcular la tasa diaria.'
            : 'Supuesto: la tasa diaria estimada se mantiene constante. La tasa ajusta aportes y retiros (TWR).'}</div>
        </div>
        <div class="panel-field"><label>Crecimiento por valoración (${m.serie.length})</label>
          ${filasSerie
            ? `<table class="fz-prod-table inv-table"><thead><tr><th>Fecha</th><th style="text-align:right;">Valor</th><th style="text-align:right;">Variación</th></tr></thead><tbody>${filasSerie}</tbody></table>`
            : '<div class="inv-note">Aún no hay valoraciones.</div>'}
        </div>
        <div class="panel-field"><label>Movimientos (${m.movimientos.length})</label>
          ${filasMovs ? `<div class="inv-mov-list">${filasMovs}</div>` : '<div class="inv-note">Sin movimientos.</div>'}
        </div>
        <div class="panel-field"><label>Inicio</label><div>${this.fmtFecha(item.fecha_inicio)}</div></div>
      `;
    }

    if (item.type === 'cuenta_banco') {
      return `
        <div class="panel-field"><label>Título</label><div class="panel-value-title">${esc(item.title)}</div></div>
        ${extra}
      `;
    }
    if (item.type === 'prestamo') {
      return `
        <div class="panel-field"><label>Nombre</label><div class="panel-value-title">${esc(item.title)}</div></div>
        ${extra}
        <div class="panel-field"><label>Tags</label><div class="panel-value-tags">${tags}</div></div>
      `;
    }

    return `
      <div class="panel-field"><label>Título</label><div class="panel-value-title">${esc(item.title)}</div></div>
      ${extra}
      <div class="panel-field"><label>Tags</label><div class="panel-value-tags">${tags}</div></div>
      <div class="panel-field"><label>Notas</label><div class="markdown-preview">${renderMarkdown(item.content || '')}</div></div>
    `;
  }

  renderDetailEdit(item) {
    if (item.type === 'prestamo') {
      const pagos = this.store.getPrestamoPagos(item.id);
      const esPorCobrar = esPrestamoPorCobrar(item);
      const editable = pagos.length === 0;
      let montoDireccion;
      if (editable) {
        montoDireccion = `
          <div class="panel-field"><label>Monto</label>
            <div style="display:flex;align-items:center;gap:4px;">
              <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
              <input id="fz-edit-monto" type="number" step="0.01" min="0.01" value="${Number(item.monto) || 0}" style="flex:1;">
            </div>
          </div>
          <div class="panel-field"><label>Dirección</label>
            <select id="fz-edit-direccion">
              <option value="por_cobrar" ${esPorCobrar ? 'selected' : ''}>Por cobrar (yo presté)</option>
              <option value="por_pagar" ${!esPorCobrar ? 'selected' : ''}>Por pagar (yo debo)</option>
            </select>
          </div>`;
      } else {
        const filas = pagos.map(p => `<div class="inv-mov"><span>${this.fmtFecha(p.fecha_inicio)}</span><strong>$${this.fmt(p.monto)}</strong></div>`).join('');
        montoDireccion = `
          <div class="panel-field"><label>Monto y dirección</label>
            <div>$${this.fmt(item.monto)} · ${esPorCobrar ? 'Por cobrar' : 'Por pagar'}</div>
            <div class="inv-note">No se pueden editar el monto ni la dirección porque ya hay abonos registrados.</div>
          </div>
          <div class="panel-field"><label>Abonos (solo lectura)</label><div class="inv-mov-list">${filas}</div></div>`;
      }
      return `
        <div class="panel-field"><label>Nombre</label><input id="fz-edit-title" type="text" value="${escAttr(item.title)}"></div>
        <div class="panel-field"><label>Contraparte</label><input id="fz-edit-content" type="text" value="${escAttr(item.content || '')}"></div>
        ${montoDireccion}
        <div class="panel-field"><label>Fecha</label><input id="fz-edit-fi" type="date" value="${item.fecha_inicio || ''}" style="flex:1;"></div>
        <div class="panel-field"><label>Tags</label><input id="fz-edit-tags" type="text" value="${(item.tags || []).join(', ')}" placeholder="tag1, tag2, ..."></div>
        <div class="fz-form-error" id="fz-edit-error" hidden></div>
      `;
    }
    if (item.type === 'cuenta_banco') {
      return `
        <div class="panel-field"><label>Título</label><input id="fz-edit-title" type="text" value="${escAttr(item.title)}"></div>
        <div class="panel-field"><label>Banco</label><input id="fz-edit-banco" type="text" value="${escAttr(item.content || '')}" placeholder="Ej. BBVA"></div>
        <div class="fz-form-error" id="fz-edit-error" hidden></div>
      `;
    }
    const productos = item.type === 'gasto' ? this._hijosGasto(item.id) : [];
    const esCompuesto = productos.length > 0;
    // Con productos o con precio unitario el monto es derivado: capturarlo a
    // mano se descartaría al guardar, así que se muestra calculado.
    const esCalculado = item.type === 'gasto' && (esCompuesto || propioGasto(item) > 0);
    let extraFields = '';
    if (item.type === 'suscripcion' || item.type === 'gasto' || item.type === 'ahorro') {
      if (esCalculado) {
        const detalle = esCompuesto
          ? `Suma de ${productos.length} producto${productos.length > 1 ? 's' : ''}; se actualiza al editar un producto.`
          : `Resultado de ${Number(item.cantidad) || 1} × $${this.fmt(item.precio_unitario || 0)}.`;
        extraFields += `
        <div class="panel-field"><label>Monto (calculado)</label>
          <div style="font-weight:600;font-size:18px;">$${this.fmt(this._monto(item))}</div>
          <div style="font-size:12px;color:var(--text-secondary);">${detalle}</div>
        </div>`;
      } else {
        extraFields += `
        <div class="panel-field"><label>Monto</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="fz-edit-monto" type="number" step="0.01" min="0" value="${item.monto || 0}" style="flex:1;">
          </div>
        </div>`;
      }
    }
    if (item.type === 'suscripcion') {
      extraFields += `
        <div class="panel-field"><label>Prioridad</label>
          <div class="priority-group">
            <button class="priority-opt p-1 ${item.priority === 1 ? 'selected' : ''}" data-p="1">🔴 Alta</button>
            <button class="priority-opt p-2 ${item.priority === 2 ? 'selected' : ''}" data-p="2">🟡 Media</button>
            <button class="priority-opt p-3 ${item.priority === 3 ? 'selected' : ''}" data-p="3">🟢 Baja</button>
          </div>
        </div>
        <div class="panel-field"><label>Periodicidad</label>
          <select id="fz-edit-periodicidad">
            <option value="mensual" ${item.periodicidad === 'mensual' ? 'selected' : ''}>Mensual</option>
            <option value="bimestral" ${item.periodicidad === 'bimestral' ? 'selected' : ''}>Bimestral</option>
          </select>
        </div>
        <div class="panel-field"><label>Fechas</label><div style="display:flex;gap:8px;"><input id="fz-edit-fi" type="date" value="${item.fecha_inicio || ''}" style="flex:1;" placeholder="Inicio"><input id="fz-edit-ff" type="date" value="${item.fecha_fin || ''}" style="flex:1;" placeholder="Fin"></div></div>
        <div class="panel-field"><label>Estado</label>
          <select id="fz-edit-estado">
            <option value="activa" ${item.estado === 'activa' ? 'selected' : ''}>Activa</option>
            <option value="pausada" ${item.estado === 'pausada' ? 'selected' : ''}>Pausada</option>
            <option value="cancelada" ${item.estado === 'cancelada' ? 'selected' : ''}>Cancelada</option>
          </select>
        </div>`;
    }
    if (item.type === 'gasto') {
      const kids = productos;
      const isParent = esCompuesto;
      extraFields += `
        <div class="panel-field"><label>Prioridad</label>
          <div class="priority-group">
            <button class="priority-opt p-1 ${item.priority === 1 ? 'selected' : ''}" data-p="1">🔴 Alta</button>
            <button class="priority-opt p-2 ${item.priority === 2 ? 'selected' : ''}" data-p="2">🟡 Media</button>
            <button class="priority-opt p-3 ${item.priority === 3 ? 'selected' : ''}" data-p="3">🟢 Baja</button>
          </div>
        </div>
        <div class="panel-field"><label>Fechas</label>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <div style="flex:1;min-width:120px;">
              <label style="font-size:11px;color:var(--text-secondary);">Fecha inicio</label>
              <input id="fz-edit-fi" type="date" value="${item.fecha_inicio || ''}">
            </div>
            <div id="fz-edit-ff-wrap" style="flex:1;min-width:120px;${item.estado === 'pagado' ? 'display:none;' : ''}">
              <label style="font-size:11px;color:var(--text-secondary);">Fecha límite de pago</label>
              <input id="fz-edit-ff" type="date" value="${item.estado === 'pagado' ? '' : (item.fecha_fin || '')}">
            </div>
          </div>
        </div>
        <div class="panel-field"><label>Estado</label>
          <select id="fz-edit-estado">
            <option value="pendiente" ${item.estado === 'pendiente' || !item.estado ? 'selected' : ''}>Pendiente</option>
            <option value="pagado" ${item.estado === 'pagado' ? 'selected' : ''}>Pagado</option>
          </select>
        </div>`;
      const esRaizGasto = !this.store._isGastoChild(item);
      if (esRaizGasto) {
        const cuentas = this.store.getCuentasBanco();
        const esPagado = item.estado === 'pagado';
        if (cuentas.length > 0) {
          const movCuenta = this.store.getMovimientoPorOrigen(item.id);
          const cuentaActual = movCuenta?.parent_id || '';
          extraFields += `
        <div class="panel-field" id="fz-edit-cuenta-wrap"${esPagado ? '' : ' style="display:none;"'}><label>Cuenta de banco</label>
          <select id="fz-edit-cuenta">
            <option value="" ${!cuentaActual ? 'selected' : ''}>Selecciona una cuenta</option>
            ${cuentas.map(c => `<option value="${escAttr(c.id)}" ${c.id === cuentaActual ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}
          </select>
        </div>`;
        } else if (esPagado) {
          extraFields += `<div class="panel-field"><label>Cuenta de banco</label><div class="inv-note">Crea una cuenta en Finanzas.</div></div>`;
        }
      }
      extraFields += `
        <div class="panel-field"><label>Cantidad</label><input id="fz-edit-cantidad" type="number" step="0.001" min="0.001" value="${escAttr(String(Number(item.cantidad) || 1))}" style="flex:1;"></div>
        <div class="panel-field"><label>Precio unitario</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="fz-edit-pu" type="number" step="0.01" min="0" value="${item.precio_unitario || 0}" style="flex:1;">
          </div>
        </div>`;
      if (isParent) {
        extraFields += `<div class="panel-field"><label>Productos (${kids.length})</label><div style="font-size:12px;color:var(--text-secondary);">${kids.map(k => `${esc(k.title)} ($${this.fmt(importeGasto(k))})`).join(', ')}</div></div>`;
      }
    }
    if (item.type === 'ahorro') {
      extraFields += `
        <div class="panel-field"><label>Estado</label>
          <select id="fz-edit-estado">
            <option value="activa" ${item.estado === 'activa' || !item.estado ? 'selected' : ''}>Activa</option>
            <option value="completada" ${item.estado === 'completada' ? 'selected' : ''}>Completada</option>
          </select>
        </div>
        <div class="panel-field"><label>Fechas</label><div style="display:flex;gap:8px;"><input id="fz-edit-fi" type="date" value="${item.fecha_inicio || ''}" style="flex:1;" placeholder="Inicio"><input id="fz-edit-ff" type="date" value="${item.fecha_fin || ''}" style="flex:1;" placeholder="Fin"></div></div>
        <div class="panel-field"><label>Meta</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="fz-edit-meta" type="number" step="0.01" min="0" value="${item.meta || 0}" style="flex:1;">
          </div>
        </div>
        <div class="panel-field"><label>Acumulado</label>
          <div style="display:flex;align-items:center;gap:4px;">
            <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
            <input id="fz-edit-acumulado" type="number" step="0.01" min="0" value="${item.acumulado || 0}" style="flex:1;">
          </div>
        </div>`;
    }

    return `
      <div class="panel-field"><label>Título</label><input id="fz-edit-title" type="text" value="${escAttr(item.title)}"></div>
      ${extraFields}
      <div class="panel-field"><label>Tags</label><input id="fz-edit-tags" type="text" value="${(item.tags || []).join(', ')}" placeholder="tag1, tag2, ..."></div>
      <div class="panel-field"><label>Notas</label>
        <button class="btn btn-secondary" id="fz-edit-md-help" style="font-size:11px;padding:3px 8px;margin-bottom:4px;">? MD</button>
        <textarea id="fz-edit-content">${esc(item.content || '')}</textarea>
      </div>
    `;
  }

  countdown(dateStr) {
    if (!dateStr) return '';
    const hoy = new Date();
    hoy.setHours(0, 0, 0, 0);
    const target = parseLocalDate(dateStr);
    const diff = Math.ceil((target - hoy) / 86400000);
    if (diff < 0) return '';
    if (diff === 0) return '🔴 Hoy';
    if (diff === 1) return '🟡 Mañana';
    if (diff <= 7) return `🟠 En ${diff} días`;
    return `📅 En ${diff} días`;
  }

  fmt(n) {
    return Number(n || 0).toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  fmtPct(n, decimals = 2) {
    if (n === null || n === undefined || !Number.isFinite(Number(n))) return '—';
    return `${Number(n).toLocaleString('es-MX', { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}%`;
  }

  fmtFecha(dateStr) {
    if (!dateStr) return '—';
    const fecha = parseLocalDate(dateStr);
    if (Number.isNaN(fecha.getTime())) return '—';
    return fecha.toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });
  }

  emptyState() {
    return `<div class="empty-state">
      <h3>Sin movimientos</h3>
      <p>Agrega suscripciones, gastos, metas de ahorro o inversiones</p>
    </div>`;
  }

}
