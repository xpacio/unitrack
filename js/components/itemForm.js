import { createItem } from '../store.js';
import { esc, escAttr, TYPE_LABELS, getTypeIcon, renderTaskStateButtons, todayLocalStr, avanzarPeriodoSuscripcion, UNIDADES_MEDIDA, MODOS_CAPTURA, derivarProductoGasto, evaluarCotizador, opcionCotizadorAProducto, redondear, DIAS_ALARMA } from '../helpers.js';
import { logEvent } from '../logger.js';
import { enviarMuestraOcr } from './ocrGasto.js';

const TIPOS_FORM = ['task', 'note', 'event', 'suscripcion', 'gasto', 'ahorro', 'inversion', 'cuenta_banco', 'prestamo', 'alarma', 'carpeta'];

export class ItemForm {
  constructor(store, onSave) {
    this.store = store;
    this.onSave = onSave;
    this.currentId = null;
    this.currentType = 'task';
    this.parentId = null;
    this.tags = [];
    this._ocr = null;
    this._cotizador = null;
    this.modal = document.getElementById('modal');
    this.title = document.getElementById('modal-title');
    this.body = document.getElementById('modal-body');
    this.saveBtn = document.getElementById('modal-save');
    this.cancelBtn = document.getElementById('modal-cancel');
    this.closeBtn = document.getElementById('modal-close');

    this.cancelBtn.addEventListener('click', () => this.close());
    this.closeBtn.addEventListener('click', () => this.close());
    this.modal.addEventListener('click', (e) => {
      if (e.target === this.modal) this.close();
    });
    this.saveBtn.addEventListener('click', () => this.submit());
    this.bindBodyEvents();
  }

  open(data = null) {
    const esEdicion = !!(data && data.id);
    this._ocr = !esEdicion && data && data._ocr ? data._ocr : null;
    if (esEdicion) {
      this.currentId = data.id;
      this.currentType = data.type;
      this.parentId = data.parent_id || null;
      this.title.textContent = `Editar ${TYPE_LABELS[data.type] || data.type}`;
    } else {
      this.currentId = null;
      if (data && data.type) this.currentType = data.type;
      if (data && 'parent_id' in data) this.parentId = data.parent_id || null;
      this.title.textContent = `Nuevo ${TYPE_LABELS[this.currentType] || this.currentType}`;
    }
    this.render(data);
    this.modal.classList.add('open');
  }

  close() {
    this._cerrarCotizador();
    this.modal.classList.remove('open');
    this.currentId = null;
    this.parentId = null;
    this.tags = [];
    this._ocr = null;
  }

  // Cotizador efímero: no se guarda en Store ni en BD.
  _abrirCotizador(row) {
    this._cerrarCotizador();
    this._cotizador = { row, overlay: null, opciones: [{ precio: '', cantidad: '', unidad: 'kg' }] };
    const overlay = document.createElement('div');
    overlay.className = 'cotizador-overlay';
    overlay.innerHTML = `
      <div class="cotizador-panel" role="dialog" aria-label="Cotizador">
        <div class="cotizador-head">
          <strong>Cotizador</strong>
          <button type="button" class="btn btn-secondary cot-close" style="padding:2px 8px;font-size:12px;">✕</button>
        </div>
        <div class="cotizador-sub">Compara precio y cantidad; calcula costo por unidad base ($/kg, $/L o $/pza).</div>
        <div class="cotizador-rows"></div>
        <div class="cot-empty">Sin opciones. Agrega una fila para comparar.</div>
        <div class="cot-error"></div>
        <div class="cotizador-actions">
          <button type="button" class="btn btn-secondary cot-add" style="font-size:12px;">+ Agregar opción</button>
        </div>
      </div>`;
    this._cotizador.overlay = overlay;
    document.body.appendChild(overlay);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay) { this._cerrarCotizador(); return; }
      if (e.target.closest('.cot-close')) { this._cerrarCotizador(); return; }
      if (e.target.closest('.cot-add')) {
        this._cotizador.opciones.push({ precio: '', cantidad: '', unidad: 'kg' });
        this._renderFilasCotizador();
        return;
      }
      const removeBtn = e.target.closest('.cot-remove');
      if (removeBtn) {
        const idx = Number(removeBtn.dataset.index);
        if (Number.isInteger(idx)) {
          this._cotizador.opciones.splice(idx, 1);
          this._renderFilasCotizador();
        }
        return;
      }
      const usarBtn = e.target.closest('.cot-usar');
      if (usarBtn) {
        const idx = Number(usarBtn.dataset.index);
        this._usarOpcionCotizador(idx);
      }
    });
    overlay.addEventListener('input', (e) => {
      if (e.target.matches('.cot-precio, .cot-cantidad')) {
        this._actualizarOpcionCotizador(e.target);
      }
    });
    overlay.addEventListener('change', (e) => {
      if (e.target.matches('.cot-unidad')) {
        this._actualizarOpcionCotizador(e.target);
      }
    });
    this._renderFilasCotizador();
  }

  _cerrarCotizador() {
    if (this._cotizador?.overlay) {
      this._cotizador.overlay.remove();
    }
    this._cotizador = null;
  }

  _actualizarOpcionCotizador(target) {
    if (!this._cotizador) return;
    const rowEl = target.closest('.cot-row');
    if (!rowEl) return;
    const idx = Number(rowEl.dataset.index);
    const op = this._cotizador.opciones[idx];
    if (!op) return;
    if (target.matches('.cot-precio')) op.precio = target.value;
    else if (target.matches('.cot-cantidad')) op.cantidad = target.value;
    else if (target.matches('.cot-unidad')) op.unidad = target.value;
    this._actualizarResultadosCotizador();
  }

  _renderFilasCotizador() {
    if (!this._cotizador?.overlay) return;
    const overlay = this._cotizador.overlay;
    const cont = overlay.querySelector('.cotizador-rows');
    const opciones = this._cotizador.opciones;
    cont.innerHTML = opciones.map((op, i) => `
      <div class="cot-row" data-index="${i}">
        <input type="number" class="cot-precio" min="0" step="0.01" placeholder="Precio" value="${escAttr(String(op.precio))}">
        <input type="number" class="cot-cantidad" min="0" step="0.001" placeholder="Cantidad" value="${escAttr(String(op.cantidad))}">
        <select class="cot-unidad">${UNIDADES_MEDIDA.map(u => `<option value="${u}" ${op.unidad === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
        <span class="cot-resultado"></span>
        <button type="button" class="btn btn-primary cot-usar" data-index="${i}" style="padding:2px 8px;font-size:12px;">Usar</button>
        <button type="button" class="btn btn-danger cot-remove" data-index="${i}" title="Quitar" style="padding:2px 8px;font-size:12px;">×</button>
      </div>`).join('');
    overlay.querySelector('.cot-empty').style.display = opciones.length === 0 ? '' : 'none';
    this._actualizarResultadosCotizador();
  }

  _actualizarResultadosCotizador() {
    if (!this._cotizador?.overlay) return;
    const overlay = this._cotizador.overlay;
    const evaluacion = evaluarCotizador(this._cotizador.opciones);
    overlay.querySelectorAll('.cot-row').forEach((rowEl) => {
      const idx = Number(rowEl.dataset.index);
      const res = evaluacion.resultados[idx];
      const span = rowEl.querySelector('.cot-resultado');
      const btn = rowEl.querySelector('.cot-usar');
      const esMejor = !!res?.esMejor;
      rowEl.classList.toggle('cot-best', esMejor);
      if (res?.valida) {
        span.textContent = `$${res.costo.toFixed(2)} / ${res.base}${esMejor ? ' · mejor' : ''}`;
      } else {
        span.textContent = '—';
      }
      if (btn) btn.disabled = !res?.valida || !!evaluacion.error;
    });
    const errEl = overlay.querySelector('.cot-error');
    if (errEl) errEl.textContent = evaluacion.error || '';
  }

  _usarOpcionCotizador(idx) {
    if (!this._cotizador) return;
    const opcion = this._cotizador.opciones[idx];
    if (!opcion) return;
    const evaluacion = evaluarCotizador([opcion]);
    if (evaluacion.error || evaluacion.mejorIndex === -1) return;
    const producto = opcionCotizadorAProducto(opcion);
    if (!producto) return;
    const row = this._cotizador.row;
    if (row) {
      const uniEl = row.querySelector('.fz-prod-unidad');
      const modoEl = row.querySelector('.fz-prod-modo');
      const cantEl = row.querySelector('.fz-prod-cantidad');
      const precEl = row.querySelector('.fz-prod-precio');
      if (uniEl) uniEl.value = producto.unidad;
      if (modoEl) modoEl.value = 'cantidad_precio';
      if (cantEl) cantEl.value = producto.cantidad;
      if (precEl) precEl.value = producto.precio_unitario;
      this._recalcularFilaProducto(row);
    }
    this._cerrarCotizador();
  }

  render(data) {
    const item = data || { type: this.currentType, title: '', content: '', parent_id: this.parentId, priority: 2, fecha_inicio: '', fecha_fin: '', tags: [], estado: 'pendiente', monto: 0, periodicidad: this.currentType === 'suscripcion' ? 'mensual' : '', meta: 0, acumulado: 0, hora: '', dias: '' };
    const diasAlarma = new Set(String(item.dias || '').split(',').map(d => d.trim()).filter(Boolean));
    if (!data && item.type === 'suscripcion' && !item.fecha_inicio) {
      item.fecha_inicio = avanzarPeriodoSuscripcion(todayLocalStr(), item.periodicidad || 'mensual');
    }
    const tipoInicial = TIPOS_FORM.includes(item.type) ? item.type : 'task';
    this.currentType = tipoInicial;
    this.tags = [...(item.tags || [])];
    const cuentasBanco = this.store.getCuentasBanco();
    const cuentaActualId = data?.id && !this._esGastoHijo() ? (this.store.getMovimientoPorOrigen(data.id)?.parent_id || '') : '';
    const cuentaPlaceholder = cuentasBanco.length > 0 ? 'Selecciona una cuenta' : 'Sin cuentas';
    const cuentaOptions = cuentasBanco.map(c =>
      `<option value="${escAttr(c.id)}" ${c.id === cuentaActualId ? 'selected' : ''}>${esc(c.title)}${c.content ? ` · ${esc(c.content)}` : ''}</option>`
    ).join('');

    this.body.innerHTML = `
      <div class="panel-field">
        <label id="f-type-label">Tipo</label>
        <div class="estado-group tipo-group" id="f-type-buttons" role="radiogroup" aria-labelledby="f-type-label">
          ${TIPOS_FORM.map(t => {
            const selected = t === tipoInicial;
            return `<button type="button" class="estado-opt tipo-opt${selected ? ' selected' : ''}" data-tipo="${t}" role="radio" aria-checked="${selected}" title="${escAttr(TYPE_LABELS[t] || t)}">${getTypeIcon(t)}<span>${esc(TYPE_LABELS[t] || t)}</span></button>`;
          }).join('')}
        </div>
      </div>
      <div class="panel-field">
        <label>Título</label>
        <input id="f-title" type="text" value="${escAttr(item.title)}" placeholder="Título..." autofocus>
      </div>
      <div class="panel-field" id="f-monto-group">
        <label id="f-monto-label">Monto</label>
        <div style="display:flex;align-items:center;gap:4px;">
          <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
          <input id="f-monto" type="number" step="0.01" min="0" value="${item.monto || 0}" style="flex:1;">
        </div>
      </div>
      <div class="panel-field" id="f-periodicidad-group">
        <label>Periodicidad</label>
        <select id="f-periodicidad">
          <option value="">-- Sin periodicidad --</option>
          <option value="mensual" ${item.periodicidad === 'mensual' ? 'selected' : ''}>Mensual</option>
          <option value="bimestral" ${item.periodicidad === 'bimestral' ? 'selected' : ''}>Bimestral</option>
        </select>
      </div>
      <div class="panel-field" id="f-banco-group" style="display:none;">
        <label>Banco</label>
        <input id="f-banco" type="text" value="${escAttr(item.content || '')}" placeholder="Nombre del banco...">
      </div>
      <div class="panel-field" id="f-direccion-group" style="display:none;">
        <label>Dirección</label>
        <select id="f-direccion">
          <option value="por_cobrar">Por cobrar (yo presté)</option>
          <option value="por_pagar">Por pagar (yo debo)</option>
        </select>
      </div>
      <div class="panel-field" id="f-ahorro-group">
        <label>Meta de ahorro</label>
        <div style="display:flex;align-items:center;gap:4px;">
          <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
          <input id="f-meta" type="number" step="0.01" min="0" value="${item.meta || 0}" placeholder="Meta..." style="flex:1;">
        </div>
        <div style="margin-top:6px;display:flex;align-items:center;gap:4px;">
          <span style="font-size:12px;color:var(--text-secondary);">Ahorrado:</span>
          <span style="font-size:16px;font-weight:600;color:var(--text-secondary);">$</span>
          <input id="f-acumulado" type="number" step="0.01" min="0" value="${item.acumulado || 0}" style="flex:1;">
        </div>
      </div>
      <div class="panel-field" id="f-priority-group">
        <label>Prioridad</label>
        <div class="priority-group">
          <button class="priority-opt p-1 ${item.priority === 1 ? 'selected' : ''}" data-p="1">🔴 Alta</button>
          <button class="priority-opt p-2 ${item.priority === 2 ? 'selected' : ''}" data-p="2">🟡 Media</button>
          <button class="priority-opt p-3 ${item.priority === 3 ? 'selected' : ''}" data-p="3">🟢 Baja</button>
        </div>
      </div>
      <div class="panel-field" id="f-productos-group">
        <label>Productos</label>
        <div style="margin-bottom:6px;font-size:12px;color:var(--text-secondary);">Cada producto se guarda como gasto individual</div>
        <table class="fz-prod-table" id="f-prod-table">
          <thead><tr><th>Producto</th><th>Unidad</th><th>Modo de captura</th><th>Cant.</th><th>P.U.</th><th>Total</th><th></th></tr></thead>
          <tbody></tbody>
        </table>
        <button class="btn btn-secondary" id="f-prod-add" style="font-size:12px;margin-top:4px;">+ Agregar producto</button>
      </div>
      <div class="panel-field" id="f-dates-group">
        <div style="display:flex;gap:8px;">
          <div style="flex:1" id="f-fecha-inicio-wrap">
            <label id="f-fecha-inicio-label">Fecha inicio</label>
            <input id="f-fecha-inicio" type="date" value="${item.fecha_inicio || ''}">
          </div>
          <div style="flex:1" id="f-fecha-fin-wrap">
            <label id="f-fecha-fin-label">Fecha fin</label>
            <input id="f-fecha-fin" type="date" value="${item.fecha_fin || ''}">
          </div>
        </div>
      </div>
      <div class="panel-field" id="f-alarma-group" style="display:none;">
        <label for="f-hora">Hora</label>
        <input id="f-hora" type="time" value="${escAttr(item.hora || '')}">
        <div style="margin-top:8px;">
          <label>Días de repetición</label>
          <div class="alarm-dias-group" id="f-dias">
            ${DIAS_ALARMA.map(([valor, letra]) => `<label class="alarm-dia"><input type="checkbox" value="${valor}" ${diasAlarma.has(valor) ? 'checked' : ''}><span>${letra}</span></label>`).join('')}
          </div>
          <div style="margin-top:4px;font-size:12px;color:var(--text-secondary);">Sin días marcados: suena una vez en la fecha indicada.</div>
        </div>
      </div>
      <div class="panel-field" id="f-estado-group">
        <label id="f-estado-label">Estado</label>
        <select id="f-estado">
        </select>
        <div id="f-estado-buttons"></div>
      </div>
      <div class="panel-field" id="f-cuenta-group" style="display:none;">
        <label id="f-cuenta-label" for="f-cuenta-select">Cuenta de banco</label>
        <select id="f-cuenta-select"${cuentasBanco.length === 0 ? ' disabled' : ''}>
          <option value="" ${cuentaActualId ? '' : 'selected'}>${cuentaPlaceholder}</option>
          ${cuentaOptions}
        </select>
        ${cuentasBanco.length === 0 ? '<div id="f-cuenta-nota" style="margin-top:6px;font-size:12px;color:var(--text-secondary);">Crea una cuenta en Finanzas</div>' : ''}
      </div>
      <div class="panel-field" id="f-content-group">
        <label>Contenido (Markdown)</label>
        <textarea id="f-content" rows="6" placeholder="Notas...">${esc(item.content || '')}</textarea>
      </div>
      <div class="panel-field" id="f-tags-group">
        <label>Tags</label>
        <div class="tags-container" id="tags-container">
          ${this.tags.map(t => `<span class="tag">${esc(t)}<button class="tag-remove" data-tag="${esc(t)}">×</button></span>`).join('')}
          <input class="tag-input" id="tag-input" type="text" placeholder="Agregar tag..." autocomplete="off">
        </div>
      </div>

    `;

    this.attachEvents();
    this.updateVisibility(item.type);
    this.updateEstadoOptions(item);
    this.updateDateFields(item.type);
    this.updateCuentaField();
  }

  _esGastoHijo() {
    let parentId = this.parentId;
    if (this.currentId) {
      const actual = this.store.getById(this.currentId);
      if (actual) parentId = actual.parent_id;
    }
    return !!parentId && this.store.getById(parentId)?.type === 'gasto';
  }

  updateCuentaField() {
    const group = this.body.querySelector('#f-cuenta-group');
    if (!group) return;
    const type = this.currentType;
    const label = this.body.querySelector('#f-cuenta-label');
    if (label) {
      if (type === 'inversion') label.textContent = 'Cuenta para el aporte (opcional)';
      else if (type === 'prestamo') label.textContent = 'Cuenta del préstamo (opcional)';
      else label.textContent = 'Cuenta de banco';
    }
    if (type === 'inversion' || type === 'prestamo') {
      group.style.display = '';
      return;
    }
    if (type === 'gasto') {
      const estado = this.body.querySelector('#f-estado-buttons .estado-opt.selected')?.dataset.estado || 'pendiente';
      group.style.display = estado === 'pagado' && !this._esGastoHijo() ? '' : 'none';
      return;
    }
    if (type === 'suscripcion' && !this.currentId) {
      const pago = this.body.querySelector('#f-estado-buttons .estado-opt.selected')?.dataset.pago || 'pendiente';
      group.style.display = pago === 'pagado' ? '' : 'none';
      return;
    }
    group.style.display = 'none';
  }

  updateEstadoOptions(item) {
    const sel = this.body.querySelector('#f-estado');
    const buttons = this.body.querySelector('#f-estado-buttons');
    if (!sel || !buttons) return;
    const label = this.body.querySelector('#f-estado-label');
    const type = this.currentType;
    if (label) label.textContent = (type === 'suscripcion' && !this.currentId) ? 'Pago inicial' : 'Estado';
    if (type === 'inversion' || type === 'cuenta_banco' || type === 'prestamo' || type === 'alarma') {
      sel.style.display = 'none';
      sel.innerHTML = '';
      buttons.innerHTML = '';
      return;
    }
    if (type === 'task') {
      const estado = ['pendiente', 'en_curso', 'pausada', 'completada'].includes(item.estado) ? item.estado : 'pendiente';
      sel.style.display = 'none';
      sel.innerHTML = '';
      buttons.innerHTML = renderTaskStateButtons(estado);
      return;
    }
    if (type === 'gasto') {
      const estado = item.estado === 'pagado' ? 'pagado' : 'pendiente';
      sel.style.display = 'none';
      sel.innerHTML = '';
      buttons.innerHTML = `<div class="estado-group" id="f-gasto-estado" role="radiogroup" aria-label="Estado">${[
        ['pendiente', 'Pendiente'],
        ['pagado', 'Pagado'],
      ].map(([valor, texto]) => {
        const selected = valor === estado;
        return `<button type="button" class="estado-opt estado-${valor}${selected ? ' selected' : ''}" data-estado="${valor}" role="radio" aria-checked="${selected}">${texto}</button>`;
      }).join('')}</div>`;
      return;
    }
    if (type === 'suscripcion' && !this.currentId) {
      const pago = item.pagoInicial === 'pagado' ? 'pagado' : 'pendiente';
      sel.style.display = 'none';
      sel.innerHTML = '';
      buttons.innerHTML = `<div class="estado-group" id="f-pago-inicial" role="radiogroup" aria-label="Pago inicial">${[
        ['pagado', 'Pagado'],
        ['pendiente', 'Pendiente <span style="font-weight:400;">(pago al final del periodo)</span>'],
      ].map(([valor, texto]) => {
        const selected = valor === pago;
        return `<button type="button" class="estado-opt estado-${valor}${selected ? ' selected' : ''}" data-pago="${valor}" role="radio" aria-checked="${selected}">${texto}</button>`;
      }).join('')}</div>`;
      return;
    }
    buttons.innerHTML = '';
    sel.style.display = '';
    let opts = [];
    if (type === 'suscripcion') {
      opts = ['activa', 'pausada', 'cancelada'];
    } else if (type === 'ahorro') {
      opts = ['activa', 'completada'];
    } else if (type === 'note' || type === 'carpeta') {
      opts = [];
    } else {
      opts = ['pendiente', 'en_curso', 'completada'];
    }
    const actual = opts.includes(item.estado) ? item.estado : opts[0];
    sel.innerHTML = opts.map(v =>
      `<option value="${v}" ${actual === v ? 'selected' : ''}>${v.charAt(0).toUpperCase() + v.slice(1)}</option>`
    ).join('');
  }

  updateDateFields(type) {
    const fiLabel = this.body.querySelector('#f-fecha-inicio-label');
    const ffLabel = this.body.querySelector('#f-fecha-fin-label');
    const ffWrap = this.body.querySelector('#f-fecha-fin-wrap');
    if (!fiLabel || !ffLabel || !ffWrap) return;
    if (type === 'alarma') {
      fiLabel.textContent = 'Fecha (si no repite)';
      ffWrap.style.display = 'none';
      return;
    }
    if (type === 'inversion' || type === 'prestamo') {
      fiLabel.textContent = 'Fecha inicio';
      ffWrap.style.display = 'none';
      return;
    }
    if (type === 'suscripcion') {
      fiLabel.textContent = 'Próximo pago';
      ffLabel.textContent = 'Fecha fin';
      ffWrap.style.display = '';
      return;
    }
    if (type === 'gasto') {
      fiLabel.textContent = 'Fecha inicio';
      ffLabel.textContent = 'Fecha límite de pago';
      const estado = this.body.querySelector('#f-estado-buttons .estado-opt.selected')?.dataset.estado
        || this.body.querySelector('#f-estado')?.value || 'pendiente';
      ffWrap.style.display = estado === 'pagado' ? 'none' : '';
      return;
    }
    fiLabel.textContent = 'Fecha inicio';
    ffLabel.textContent = 'Fecha fin';
    ffWrap.style.display = '';
  }

  cambiarTipo(tipo) {
    if (!TIPOS_FORM.includes(tipo)) return;
    this.currentType = tipo;
    this.body.querySelectorAll('#f-type-buttons .tipo-opt').forEach(b => {
      const selected = b.dataset.tipo === tipo;
      b.classList.toggle('selected', selected);
      b.setAttribute('aria-checked', selected ? 'true' : 'false');
    });
    this.updateVisibility(tipo);
    this.updateEstadoOptions({ type: tipo, estado: null });
    if (tipo === 'suscripcion') {
      const per = this.body.querySelector('#f-periodicidad');
      if (per && !per.value) per.value = 'mensual';
    }
    this.updateDateFields(tipo);
    this.updateCuentaField();
  }

  attachEvents() {
    this.body.querySelectorAll('#f-type-buttons .tipo-opt').forEach(btn => {
      btn.addEventListener('click', () => this.cambiarTipo(btn.dataset.tipo));
    });

    const estadoSel = this.body.querySelector('#f-estado');
    if (estadoSel) {
      estadoSel.addEventListener('change', () => {
        this.updateDateFields(this.currentType);
        this.updateCuentaField();
      });
    }

    const container = this.body.querySelector('#tags-container');
    container.addEventListener('click', (e) => {
      const btn = e.target.closest('.tag-remove');
      if (btn) {
        this.tags = this.tags.filter(t => t !== btn.dataset.tag);
        this.renderTags(container);
      }
    });

    this.body.querySelectorAll('.priority-opt').forEach(btn => {
      btn.addEventListener('click', () => {
        this.body.querySelectorAll('.priority-opt').forEach(b => b.classList.remove('selected'));
        btn.classList.add('selected');
      });
    });

    this.bindTagInput();
  }

  bindBodyEvents() {
    this.body.addEventListener('click', (e) => {
      const estadoBtn = e.target.closest('#f-estado-buttons .estado-opt');
      if (estadoBtn) {
        this.body.querySelectorAll('#f-estado-buttons .estado-opt').forEach(b => {
          const selected = b === estadoBtn;
          b.classList.toggle('selected', selected);
          b.setAttribute('aria-checked', selected ? 'true' : 'false');
        });
        this.updateDateFields(this.currentType);
        this.updateCuentaField();
        return;
      }
      if (e.target.id === 'f-prod-add') {
        const tbody = this.body.querySelector('#f-prod-table tbody');
        if (!tbody) return;
        const tr = this._crearFilaProducto();
        tbody.appendChild(tr);
        tr.querySelector('.fz-prod-nombre').focus();
        return;
      }

      const cotBtn = e.target.closest('.fz-prod-cotizador');
      if (cotBtn) {
        const row = cotBtn.closest('.fz-product-row');
        if (row) this._abrirCotizador(row);
        return;
      }

      const removeBtn = e.target.closest('.fz-prod-remove');
      if (removeBtn) {
        const row = removeBtn.closest('.fz-product-row');
        if (row) row.remove();
      }
    });

    this.body.addEventListener('input', (e) => this._onProductoInput(e));
    this.body.addEventListener('change', (e) => this._onProductoInput(e));
  }

  _crearFilaProducto() {
    const tr = document.createElement('tr');
    tr.className = 'fz-product-row';
    tr.innerHTML = `
      <td><input class="fz-prod-nombre" type="text" placeholder="Producto" style="width:100%;"></td>
      <td><select class="fz-prod-unidad" title="Unidad de medida">
        <option value="">—</option>
        ${UNIDADES_MEDIDA.map(u => `<option value="${u}">${u}</option>`).join('')}
      </select></td>
      <td><select class="fz-prod-modo" title="Modo de captura">
        ${MODOS_CAPTURA.map(m => `<option value="${m.id}">${m.label}</option>`).join('')}
      </select></td>
      <td><input class="fz-prod-cantidad" type="number" min="0.001" step="0.001" value="1" style="width:70px;"></td>
      <td><input class="fz-prod-precio" type="number" step="0.01" min="0" value="0" style="width:80px;"></td>
      <td><input class="fz-prod-total" type="number" step="0.01" min="0" value="0" style="width:80px;" readonly></td>
      <td style="white-space:nowrap;">
        <button type="button" class="btn btn-secondary fz-prod-cotizador" style="padding:2px 8px;font-size:12px;">Cotizador</button>
        <button type="button" class="btn btn-danger fz-prod-remove" style="padding:2px 8px;font-size:12px;">×</button>
      </td>
    `;
    this._recalcularFilaProducto(tr);
    return tr;
  }

  _onProductoInput(e) {
    const target = e.target;
    if (!target) return;
    if (target.matches('.fz-prod-modo, .fz-prod-cantidad, .fz-prod-precio, .fz-prod-total')) {
      const row = target.closest('.fz-product-row');
      if (row) this._recalcularFilaProducto(row);
    }
  }

  _recalcularFilaProducto(row) {
    const cantEl = row.querySelector('.fz-prod-cantidad');
    const precEl = row.querySelector('.fz-prod-precio');
    const totEl = row.querySelector('.fz-prod-total');
    const modoEl = row.querySelector('.fz-prod-modo');
    if (!cantEl || !precEl || !totEl || !modoEl) return;
    const modo = modoEl.value || 'cantidad_precio';
    cantEl.readOnly = modo === 'total_precio';
    precEl.readOnly = modo === 'cantidad_total';
    totEl.readOnly = modo === 'cantidad_precio';
    const derivado = derivarProductoGasto(modo, {
      cantidad: cantEl.value,
      precio_unitario: precEl.value,
      total: totEl.value,
    });
    if (modo === 'cantidad_precio' && Number.isFinite(derivado.total)) {
      totEl.value = derivado.total;
    } else if (modo === 'cantidad_total' && Number.isFinite(derivado.precio_unitario)) {
      precEl.value = derivado.precio_unitario;
    } else if (modo === 'total_precio' && Number.isFinite(derivado.cantidad)) {
      cantEl.value = derivado.cantidad;
    }
  }

  bindTagInput() {
    const tagInput = this.body.querySelector('#tag-input');
    if (!tagInput) return;
    tagInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ',') {
        e.preventDefault();
        const val = tagInput.value.trim();
        if (val && !this.tags.includes(val)) {
          this.tags.push(val);
          this.renderTags(this.body.querySelector('#tags-container'));
        }
        tagInput.value = '';
      }
    });
  }

  renderTags(container) {
    const tags = this.tags.map(t =>
      `<span class="tag">${esc(t)}<button class="tag-remove" data-tag="${esc(t)}">×</button></span>`
    ).join('');
    container.innerHTML = tags + `<input class="tag-input" id="tag-input" type="text" placeholder="Agregar tag..." autocomplete="off">`;
    container.querySelector('.tag-input').focus();
    this.bindTagInput();
  }

  updateVisibility(type) {
    const pg = this.body.querySelector('#f-priority-group');
    const dg = this.body.querySelector('#f-dates-group');
    const eg = this.body.querySelector('#f-estado-group');
    const mg = this.body.querySelector('#f-monto-group');
    const per = this.body.querySelector('#f-periodicidad-group');
    const ag = this.body.querySelector('#f-ahorro-group');
    const prg = this.body.querySelector('#f-productos-group');
    const bg = this.body.querySelector('#f-banco-group');
    const dirg = this.body.querySelector('#f-direccion-group');
    const cg = this.body.querySelector('#f-content-group');
    const tg = this.body.querySelector('#f-tags-group');
    const ml = this.body.querySelector('#f-monto-label');
    const alg = this.body.querySelector('#f-alarma-group');

    const hideAll = type === 'note' || type === 'carpeta';
    const financiero = type === 'inversion' || type === 'cuenta_banco' || type === 'prestamo';
    const alarma = type === 'alarma';
    pg.style.display = (hideAll || financiero || alarma || type === 'ahorro' || type === 'gasto') ? 'none' : '';
    dg.style.display = (hideAll || type === 'ahorro' || type === 'cuenta_banco') ? 'none' : '';
    eg.style.display = (hideAll || financiero || alarma) ? 'none' : '';
    mg.style.display = (type === 'suscripcion' || type === 'gasto' || type === 'ahorro' || financiero) ? '' : 'none';
    per.style.display = type === 'suscripcion' ? '' : 'none';
    ag.style.display = type === 'ahorro' ? '' : 'none';
    prg.style.display = type === 'gasto' ? '' : 'none';
    if (bg) bg.style.display = type === 'cuenta_banco' ? '' : 'none';
    if (dirg) dirg.style.display = type === 'prestamo' ? '' : 'none';
    if (cg) cg.style.display = type === 'cuenta_banco' ? 'none' : '';
    if (tg) tg.style.display = type === 'cuenta_banco' ? 'none' : '';
    if (alg) alg.style.display = alarma ? '' : 'none';
    if (ml) {
      ml.textContent = type === 'inversion' ? 'Capital inicial'
        : type === 'cuenta_banco' ? 'Saldo inicial'
        : 'Monto';
    }
    this.updateDateFields(type);
  }

  submit() {
    const type = this.currentType;
    const title = this.body.querySelector('#f-title').value.trim();
    if (!title) { alert('El título es obligatorio'); logEvent('No se pudo guardar: el título es obligatorio.', 'error', 'item-form-error'); return; }

    const selPri = this.body.querySelector('.priority-opt.selected');
    const priority = (type === 'note' || type === 'carpeta' || type === 'ahorro' || type === 'gasto' || type === 'alarma') ? null : parseInt(selPri?.dataset.p || '2');

    const childrenData = [];
    if (type === 'gasto') {
      this.body.querySelectorAll('.fz-product-row').forEach(row => {
        const nombre = row.querySelector('.fz-prod-nombre')?.value.trim();
        const unidad = row.querySelector('.fz-prod-unidad')?.value || null;
        const modo = row.querySelector('.fz-prod-modo')?.value || 'cantidad_precio';
        let cantidad = parseFloat(row.querySelector('.fz-prod-cantidad')?.value);
        if (!Number.isFinite(cantidad) || cantidad <= 0) cantidad = 1;
        let precio = parseFloat(row.querySelector('.fz-prod-precio')?.value);
        if (!Number.isFinite(precio) || precio < 0) precio = 0;
        let total = parseFloat(row.querySelector('.fz-prod-total')?.value);
        if (!Number.isFinite(total) || total < 0) total = 0;
        const derivado = derivarProductoGasto(modo, { cantidad, precio_unitario: precio, total });
        if (modo === 'cantidad_precio') {
          total = Number.isFinite(derivado.total) ? derivado.total : redondear(cantidad * precio);
        } else if (modo === 'cantidad_total') {
          precio = Number.isFinite(derivado.precio_unitario) ? derivado.precio_unitario : 0;
          total = redondear(total);
        } else {
          cantidad = Number.isFinite(derivado.cantidad) && derivado.cantidad > 0 ? derivado.cantidad : cantidad;
          total = redondear(total);
        }
        if (nombre) {
          childrenData.push(unidad
            ? { nombre, cantidad, precio_unitario: precio, unidad, total }
            : { nombre, cantidad, precio_unitario: precio, unidad: null, total: null });
        }
      });
    }

    if (type === 'alarma') {
      const hora = this.body.querySelector('#f-hora')?.value || '';
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(hora)) {
        alert('Indica una hora válida');
        logEvent('No se pudo guardar: indica una hora válida para la alarma.', 'error', 'item-form-error');
        return;
      }
      const dias = [...this.body.querySelectorAll('#f-dias input:checked')].map(i => i.value).join(',');
      const fechaAlarma = this.body.querySelector('#f-fecha-inicio')?.value || '';
      if (!dias && !fechaAlarma) {
        alert('Marca días de repetición o indica una fecha');
        logEvent('No se pudo guardar: la alarma necesita días o fecha.', 'error', 'item-form-error');
        return;
      }
      const existing = this.currentId ? this.store.getById(this.currentId) : null;
      const estadoAlarma = existing?.estado === 'pausada' ? 'pausada' : 'activa';
      const content = this.body.querySelector('#f-content')?.value || '';
      try {
        if (existing) {
          this.store.update({
            ...existing,
            type: 'alarma',
            title,
            content,
            tags: this.tags,
            parent_id: this.parentId || existing.parent_id || null,
            priority: null,
            fecha_inicio: fechaAlarma,
            fecha_fin: '',
            estado: estadoAlarma,
            monto: 0,
            hora,
            dias: dias || null,
          });
        } else {
          const nueva = createItem({
            type: 'alarma',
            title,
            content,
            parent_id: this.parentId,
            tags: this.tags,
            priority: null,
            fecha_inicio: fechaAlarma || todayLocalStr(),
            fecha_fin: '',
            estado: estadoAlarma,
            monto: 0,
            hora,
            dias: dias || null,
          });
          this.store.add(nueva);
        }
      } catch (error) {
        const mensaje = error?.message || 'No se pudo guardar';
        alert(mensaje);
        logEvent(`No se pudo guardar: ${mensaje}`, 'error', 'item-form-error');
        return;
      }
      this.close();
      if (this.onSave) this.onSave();
      return;
    }

    const montoUser = (type === 'suscripcion' || type === 'gasto' || type === 'ahorro'
      || type === 'inversion' || type === 'cuenta_banco' || type === 'prestamo')
      ? parseFloat(this.body.querySelector('#f-monto').value) || 0
      : 0;
    const monto = (type === 'gasto' && childrenData.length > 0)
      ? redondear(childrenData.reduce((s, p) => s + (p.unidad && p.total !== null ? p.total : (p.cantidad * p.precio_unitario)), 0))
      : montoUser;

    const esNuevaSuscripcion = type === 'suscripcion' && !this.currentId;
    let estadoSeleccionado;
    let pagoInicial = null;
    if (type === 'task' || type === 'gasto') {
      estadoSeleccionado = this.body.querySelector('#f-estado-buttons .estado-opt.selected')?.dataset.estado || 'pendiente';
    } else if (esNuevaSuscripcion) {
      estadoSeleccionado = 'activa';
      pagoInicial = this.body.querySelector('#f-estado-buttons .estado-opt.selected')?.dataset.pago || 'pendiente';
    } else {
      estadoSeleccionado = this.body.querySelector('#f-estado').value;
    }
    const periodicidad = type === 'suscripcion' ? (this.body.querySelector('#f-periodicidad').value || 'mensual') : null;
    let fechaInicio = type === 'ahorro' ? '' : this.body.querySelector('#f-fecha-inicio').value;
    if (esNuevaSuscripcion && !fechaInicio) {
      fechaInicio = avanzarPeriodoSuscripcion(todayLocalStr(), periodicidad);
    }
    const fechaFin = (type === 'ahorro' || (type === 'gasto' && estadoSeleccionado === 'pagado'))
      ? ''
      : this.body.querySelector('#f-fecha-fin').value;

    const requiereCuenta = (type === 'gasto' && estadoSeleccionado === 'pagado' && !this._esGastoHijo())
      || (esNuevaSuscripcion && pagoInicial === 'pagado');
    let cuentaId = null;
    if (requiereCuenta) {
      const cuentasBanco = this.store.getCuentasBanco();
      if (cuentasBanco.length > 0) {
        cuentaId = this.body.querySelector('#f-cuenta-select')?.value || null;
        if (!cuentaId) {
          alert('Selecciona la cuenta de banco para registrar el pago');
          logEvent('No se pudo guardar: selecciona la cuenta de banco para el pago.', 'error', 'item-form-error');
          return;
        }
      }
    }
    if (!this.currentId && cuentaId && monto > 0) {
      const cuenta = this.store.getById(cuentaId);
      const saldo = cuenta ? this.store.saldoCuenta(cuentaId) : 0;
      if (!cuenta || monto > saldo + 0.005) {
        const mensaje = cuenta
          ? `Saldo insuficiente en la cuenta "${cuenta.title}": disponible $${saldo.toFixed(2)}, se requiere $${monto.toFixed(2)}`
          : 'Cuenta de banco no encontrada';
        alert(mensaje);
        logEvent(`No se pudo guardar: ${mensaje}`, 'error', 'item-form-error');
        return;
      }
    }

    const base = {
      type,
      title,
      content: this.body.querySelector('#f-content').value,
      parent_id: this.parentId,
      tags: this.tags,
      priority,
      fecha_inicio: fechaInicio,
      fecha_fin: fechaFin,
      estado: (type === 'note' || type === 'carpeta') ? null : estadoSeleccionado,
      monto,
      periodicidad,
      meta: type === 'ahorro' ? parseFloat(this.body.querySelector('#f-meta').value) || 0 : 0,
      acumulado: type === 'ahorro' ? parseFloat(this.body.querySelector('#f-acumulado').value) || 0 : 0,
    };

    if (!this.currentId && (type === 'inversion' || type === 'cuenta_banco' || type === 'prestamo')) {
      try {
        if (type === 'inversion') {
          const cuentaIdInv = this.body.querySelector('#f-cuenta-select')?.value || null;
          const fecha = this.body.querySelector('#f-fecha-inicio').value || todayLocalStr();
          this.store.crearInversion({ title, content: this.body.querySelector('#f-content').value, tags: this.tags, capitalInicial: montoUser, fechaInicio: fecha, cuentaId: cuentaIdInv });
        } else if (type === 'cuenta_banco') {
          const banco = this.body.querySelector('#f-banco').value.trim();
          this.store.crearCuenta({ title, banco, saldoInicial: montoUser });
        } else {
          const direccion = this.body.querySelector('#f-direccion').value || 'por_cobrar';
          const cuentaIdPre = this.body.querySelector('#f-cuenta-select')?.value || null;
          const fecha = this.body.querySelector('#f-fecha-inicio').value || todayLocalStr();
          this.store.crearPrestamo({ title, content: this.body.querySelector('#f-content').value, tags: this.tags, direccion, monto: montoUser, fechaInicio: fecha, cuentaId: cuentaIdPre });
        }
      } catch (error) {
        const mensaje = error?.message || 'No se pudo guardar';
        alert(mensaje);
        logEvent(`No se pudo guardar: ${mensaje}`, 'error', 'item-form-error');
        return;
      }
      this.close();
      if (this.onSave) this.onSave();
      return;
    }

    try {
      if (this.currentId) {
        const existing = this.store.getById(this.currentId);
        const estadoAnterior = existing?.estado;
        const updated = { ...existing, ...base, id: this.currentId };
        this.store.update(updated, (type === 'gasto' || type === 'task') ? estadoAnterior : undefined, { cuentaId });
      } else {
        const parent = createItem(type === 'gasto' && cuentaId ? { ...base, cuentaId } : base);
        if (esNuevaSuscripcion && pagoInicial === 'pagado') {
          // Prepago: el periodo inicial ya se pagó; se registra como gasto pagado.
          const gastoInicial = createItem({
            type: 'gasto',
            title: `${parent.title} - Pago`,
            content: `Pago de suscripción ${parent.title} - $${parent.monto}`,
            monto: parent.monto,
            fecha_inicio: todayLocalStr(),
            tags: [...(parent.tags || [])],
            estado: 'pagado',
            ...(cuentaId ? { cuentaId } : {}),
          });
          this.store.batchAdd([parent, gastoInicial]);
          if (cuentaId && monto > 0) this.store.update(gastoInicial, undefined, { cuentaId });
        } else if (type === 'gasto' && childrenData.length > 0) {
          const children = childrenData.map(c => createItem({
            type: 'gasto',
            title: c.nombre,
            content: '',
            monto: c.unidad && c.total !== null ? c.total : redondear(c.cantidad * c.precio_unitario),
            cantidad: c.cantidad,
            precio_unitario: c.precio_unitario,
            unidad: c.unidad,
            total: c.total,
            parent_id: parent.id,
            fecha_inicio: parent.fecha_inicio,
            fecha_fin: parent.estado === 'pagado' ? '' : parent.fecha_fin,
            tags: parent.tags,
            estado: parent.estado === 'pagado' ? 'pagado' : 'pendiente',
          }));
          this.store.batchAdd([parent, ...children]);
          if (cuentaId && monto > 0) this.store.update(parent, undefined, { cuentaId });
        } else {
          this.store.add(parent);
          if (type === 'gasto' && cuentaId && monto > 0) this.store.update(parent, undefined, { cuentaId });
        }
        if (type === 'gasto' && this._ocr?.foto_id) {
          const ocr = this._ocr;
          const tipoDetectado = ocr.tipo || null;
          const tagsFinales = Array.isArray(base.tags) ? base.tags : [];
          const tipoCorregido = tipoDetectado && tagsFinales.includes(tipoDetectado)
            ? tipoDetectado
            : (tagsFinales[0] || tipoDetectado);
          enviarMuestraOcr({
            fotoId: ocr.foto_id,
            via: ocr.via,
            tipoDetectado,
            detectado: ocr.campos || {},
            corregido: { importe: base.monto, fecha: base.fecha_inicio, comercio: base.title },
            tipoCorregido,
            itemId: parent.id,
            textoOcr: ocr.texto || undefined,
          }).catch(() => {});
        }
      }
    } catch (error) {
      const mensaje = error?.message || 'No se pudo guardar';
      alert(mensaje);
      logEvent(`No se pudo guardar: ${mensaje}`, 'error', 'item-form-error');
      return;
    }

    this.close();
    if (this.onSave) this.onSave();
  }

}
