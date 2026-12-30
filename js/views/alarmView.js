import { esc, escAttr, getTypeIcon, formatearDiasAlarma } from '../helpers.js';

export class AlarmView {
  constructor(store, form, onTagClick) {
    this.store = store;
    this.form = form;
    this.onTagClick = onTagClick;
    this.container = document.getElementById('view-alarmas');
    this.container.addEventListener('click', (e) => this._onClick(e));
    this.render();
  }

  render() {
    const alarmas = this.store.getAlarmas();
    if (alarmas.length === 0) {
      this.container.innerHTML = `
        <div class="alarm-header">
          <button class="btn btn-primary" id="alarm-add" type="button">+ Nueva alarma</button>
        </div>
        <div class="alarm-empty">
          <p>Aún no tienes alarmas. Crea una para que suene a la hora programada.</p>
        </div>`;
      return;
    }
    const filas = alarmas.map((a) => {
      const activa = a.estado === 'activa';
      return `<div class="fz-row alarm-row${activa ? '' : ' pausada'}" data-id="${escAttr(a.id)}">
        <div class="fz-row-body">
          <div class="fz-row-title">${getTypeIcon('alarma')}<span>${esc(a.title || 'Alarma')}</span></div>
          <div class="fz-row-meta">
            <span class="alarm-hora">${esc(a.hora || '--:--')}</span>
            <span class="fz-row-date">${esc(formatearDiasAlarma(a.dias, a.fecha_inicio))}</span>
            <span class="alarm-estado ${activa ? 'activa' : 'pausada'}">${activa ? 'Activa' : 'Pausada'}</span>
          </div>
        </div>
        <div class="alarm-acciones">
          <button type="button" class="btn btn-secondary" data-alarm-action="toggle" title="${activa ? 'Pausar' : 'Activar'}">${activa ? '⏸' : '▶'}</button>
          <button type="button" class="btn btn-secondary" data-alarm-action="edit" title="Editar">✎</button>
          <button type="button" class="btn btn-danger" data-alarm-action="delete" title="Eliminar">✕</button>
        </div>
      </div>`;
    }).join('');
    this.container.innerHTML = `
      <div class="alarm-header">
        <button class="btn btn-primary" id="alarm-add" type="button">+ Nueva alarma</button>
      </div>
      <div class="fz-list alarm-list">${filas}</div>`;
  }

  _onClick(e) {
    if (e.target.closest('#alarm-add')) {
      this.form.currentType = 'alarma';
      this.form.parentId = null;
      this.form.open(null);
      return;
    }
    const btn = e.target.closest('[data-alarm-action]');
    if (!btn) return;
    const row = btn.closest('.alarm-row');
    const id = row?.dataset.id;
    const item = id ? this.store.getById(id) : null;
    if (!item) return;
    const accion = btn.dataset.alarmAction;
    if (accion === 'toggle') {
      this.store.update({ ...item, estado: item.estado === 'activa' ? 'pausada' : 'activa' });
      this.render();
    } else if (accion === 'edit') {
      this.form.currentType = 'alarma';
      this.form.parentId = item.parent_id || null;
      this.form.open(item);
    } else if (accion === 'delete') {
      if (confirm(`¿Eliminar la alarma "${item.title}"?`)) {
        this.store.delete(item.id);
        this.render();
      }
    }
  }

  openDetail(item) {
    if (!item || item.type !== 'alarma') return;
    this.form.currentType = 'alarma';
    this.form.parentId = item.parent_id || null;
    this.form.open(item);
  }
}
