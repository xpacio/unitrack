import { createItem } from '../store.js';
import { esc, escAttr, TYPE_LABELS, renderTaskStateButtons, todayLocalStr, avanzarPeriodoSuscripcion } from '../helpers.js';
import { logEvent } from '../logger.js';
import { enviarMuestraOcr } from './ocrGasto.js';

export class ItemForm {
  constructor(store, onSave) {
    this.store = store;
    this.onSave = onSave;
    this.currentId = null;
    this.currentType = 'task';
    this.parentId = null;
    this.tags = [];
    this._ocr = null;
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
    this.modal.classList.remove('open');
    this.currentId = null;
    this.parentId = null;
    this.tags = [];
    this._ocr = null;
  }

  render(data) {
    const item = data || { type: this.currentType, title: '', content: '', parent_id: this.parentId, priority: 2, fecha_inicio: '', fecha_fin: '', tags: [], estado: 'pendiente', monto: 0, periodicidad: this.currentType === 'suscripcion' ? 'mensual' : '', meta: 0, acumulado: 0 };
    if (!data && item.type === 'suscripcion' && !item.fecha_inicio) {
      item.fecha_inicio = avanzarPeriodoSuscripcion(todayLocalStr(), item.periodicidad || 'mensual');
    }
    this.tags = [...(item.tags || [])];

    this.body.innerHTML = `
      <div class="panel-field">
        <label>Tipo</label>
        <select id="f-type">
          <option value="task" ${item.type === 'task' ? 'selected' : ''}>Tarea</option>
          <option value="note" ${item.type === 'note' ? 'selected' : ''}>Nota</option>
          <option value="event" ${item.type === 'event' ? 'selected' : ''}>Evento</option>
          <option value="suscripcion" ${item.type === 'suscripcion' ? 'selected' : ''}>Suscripción</option>
          <option value="gasto" ${item.type === 'gasto' ? 'selected' : ''}>Gasto</option>
          <option value="ahorro" ${item.type === 'ahorro' ? 'selected' : ''}>Ahorro</option>
          <option value="carpeta" ${item.type === 'carpeta' ? 'selected' : ''}>Carpeta</option>
        </select>
      </div>
      <div class="panel-field">
        <label>Título</label>
        <input id="f-title" type="text" value="${escAttr(item.title)}" placeholder="Título..." autofocus>
      </div>
      <div class="panel-field" id="f-monto-group">
        <label>Monto</label>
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
          <thead><tr><th>Producto</th><th>Cant.</th><th>P.U.</th><th></th></tr></thead>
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
      <div class="panel-field" id="f-estado-group">
        <label id="f-estado-label">Estado</label>
        <select id="f-estado">
        </select>
        <div id="f-estado-buttons"></div>
      </div>
      <div class="panel-field">
        <label>Contenido (Markdown)</label>
        <textarea id="f-content" rows="6" placeholder="Notas...">${esc(item.content || '')}</textarea>
      </div>
      <div class="panel-field">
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
  }

  updateEstadoOptions(item) {
    const sel = this.body.querySelector('#f-estado');
    const buttons = this.body.querySelector('#f-estado-buttons');
    if (!sel || !buttons) return;
    const label = this.body.querySelector('#f-estado-label');
    const type = this.body.querySelector('#f-type').value;
    if (label) label.textContent = (type === 'suscripcion' && !this.currentId) ? 'Pago inicial' : 'Estado';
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

  attachEvents() {
    const typeSel = this.body.querySelector('#f-type');
    typeSel.addEventListener('change', () => {
      this.currentType = typeSel.value;
      this.updateVisibility(typeSel.value);
      this.updateEstadoOptions({ type: typeSel.value, estado: null });
      if (typeSel.value === 'suscripcion') {
        const per = this.body.querySelector('#f-periodicidad');
        if (per && !per.value) per.value = 'mensual';
      }
      this.updateDateFields(typeSel.value);
    });

    const estadoSel = this.body.querySelector('#f-estado');
    if (estadoSel) {
      estadoSel.addEventListener('change', () => {
        this.updateDateFields(this.body.querySelector('#f-type').value);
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
        this.updateDateFields(this.body.querySelector('#f-type').value);
        return;
      }
      if (e.target.id === 'f-prod-add') {
        const tbody = this.body.querySelector('#f-prod-table tbody');
        if (!tbody) return;
        const tr = document.createElement('tr');
        tr.className = 'fz-product-row';
        tr.innerHTML = `
          <td><input class="fz-prod-nombre" type="text" placeholder="Producto" style="width:100%;"></td>
          <td><input class="fz-prod-cantidad" type="number" min="0.001" step="0.001" value="1" style="width:60px;"></td>
          <td><input class="fz-prod-precio" type="number" step="0.01" min="0" value="0" style="width:90px;"></td>
          <td><button class="btn btn-danger fz-prod-remove" style="padding:2px 8px;font-size:12px;">×</button></td>
        `;
        tbody.appendChild(tr);
        tr.querySelector('.fz-prod-nombre').focus();
        return;
      }

      const removeBtn = e.target.closest('.fz-prod-remove');
      if (removeBtn) {
        const row = removeBtn.closest('.fz-product-row');
        if (row) row.remove();
      }
    });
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

    const hideAll = type === 'note' || type === 'carpeta';
    pg.style.display = (hideAll || type === 'ahorro' || type === 'gasto') ? 'none' : '';
    dg.style.display = (hideAll || type === 'ahorro') ? 'none' : '';
    eg.style.display = hideAll ? 'none' : '';
    mg.style.display = (type === 'suscripcion' || type === 'gasto' || type === 'ahorro') ? '' : 'none';
    per.style.display = type === 'suscripcion' ? '' : 'none';
    ag.style.display = type === 'ahorro' ? '' : 'none';
    prg.style.display = type === 'gasto' ? '' : 'none';
    this.updateDateFields(type);
  }

  submit() {
    const type = this.body.querySelector('#f-type').value;
    const title = this.body.querySelector('#f-title').value.trim();
    if (!title) { alert('El título es obligatorio'); logEvent('No se pudo guardar: el título es obligatorio.', 'error', 'item-form-error'); return; }

    const selPri = this.body.querySelector('.priority-opt.selected');
    const priority = (type === 'note' || type === 'carpeta' || type === 'ahorro' || type === 'gasto') ? null : parseInt(selPri?.dataset.p || '2');

    const childrenData = [];
    if (type === 'gasto') {
      this.body.querySelectorAll('.fz-product-row').forEach(row => {
        const nombre = row.querySelector('.fz-prod-nombre')?.value.trim();
        const cantidad = parseFloat(row.querySelector('.fz-prod-cantidad')?.value) || 1;
        const precio = parseFloat(row.querySelector('.fz-prod-precio')?.value) || 0;
        if (nombre) {
          childrenData.push({ nombre, cantidad, precio_unitario: precio });
        }
      });
    }

    const montoUser = (type === 'suscripcion' || type === 'gasto' || type === 'ahorro')
      ? parseFloat(this.body.querySelector('#f-monto').value) || 0
      : 0;
    const monto = (type === 'gasto' && childrenData.length > 0)
      ? childrenData.reduce((s, p) => s + (p.cantidad * p.precio_unitario), 0)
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

    if (this.currentId) {
      const existing = this.store.getById(this.currentId);
      const estadoAnterior = existing.estado;
      Object.assign(existing, base, { id: this.currentId });
      this.store.update(existing, (type === 'gasto' || type === 'task') ? estadoAnterior : undefined);
    } else {
      const parent = createItem(base);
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
        });
        this.store.batchAdd([parent, gastoInicial]);
      } else if (type === 'gasto' && childrenData.length > 0) {
        const children = childrenData.map(c => createItem({
          type: 'gasto',
          title: c.nombre,
          content: '',
          monto: c.cantidad * c.precio_unitario,
          cantidad: c.cantidad,
          precio_unitario: c.precio_unitario,
          parent_id: parent.id,
          fecha_inicio: parent.fecha_inicio,
          fecha_fin: parent.estado === 'pagado' ? '' : parent.fecha_fin,
          tags: parent.tags,
          estado: parent.estado === 'pagado' ? 'pagado' : 'pendiente',
        }));
        this.store.batchAdd([parent, ...children]);
      } else {
        this.store.add(parent);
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

    this.close();
    if (this.onSave) this.onSave();
  }

}
