import { todayLocalStr, parseLocalDate, formatDateInput, avanzarPeriodoSuscripcion, importeGasto, propioGasto, hijosGasto, montoGastoArbol, redondear, TYPE_LABELS, esElementoArchivado, calcularSaldoCuenta, calcularSaldoPrestamo, esPrestamoPorCobrar, nombreCarpetaDeTipo, normalizarNombreCarpeta } from './helpers.js';
import { logEvent } from './logger.js';
import { Persistence } from './persistence.js';
import { SyncEngine } from './syncEngine.js';

export function createItem(data = {}) {
  const type = data.type || 'task';
  const sinPrioridad = type === 'note' || type === 'carpeta' || type === 'ahorro'
    || type === 'inversion' || type === 'inversion_movimiento' || type === 'inversion_valoracion'
    || type === 'cuenta_banco' || type === 'cuenta_movimiento'
    || type === 'prestamo' || type === 'prestamo_pago' || type === 'alarma';
  const estado = data.estado || (
    type === 'note' || type === 'carpeta' ? null
    : (type === 'suscripcion' || type === 'inversion' || type === 'cuenta_banco' || type === 'alarma') ? 'activa'
    : type === 'cuenta_movimiento' ? 'ingreso'
    : type === 'prestamo' ? 'activo'
    : type === 'prestamo_pago' ? 'abono'
    : 'pendiente');
  const item = {
    id: crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    type,
    title: data.title || '',
    content: data.content || '',
    parent_id: data.parent_id || null,
    tags: data.tags || [],
    priority: data.priority ?? (sinPrioridad ? null : 2),
    fecha_inicio: data.fecha_inicio || todayLocalStr(),
    fecha_fin: type === 'gasto' && estado === 'pagado' ? '' : (data.fecha_fin || ''),
    estado,
    monto: data.monto ?? 0,
    periodicidad: data.periodicidad || null,
    meta: data.meta ?? 0,
    acumulado: data.acumulado ?? 0,
    cantidad: data.cantidad ?? 1,
    precio_unitario: data.precio_unitario ?? 0,
    unidad: data.unidad ?? null,
    total: data.total ?? null,
    origen_id: data.origen_id ?? null,
    hora: data.hora || null,
    dias: data.dias || null,
    created: Date.now(),
    updated: Date.now(),
  };
  // `cuentaId` es solo una opción local del alta: no se guarda en el ítem.
  if (data.cuentaId) {
    Object.defineProperty(item, '_cuentaId', {
      value: data.cuentaId,
      enumerable: false,
      writable: true,
      configurable: true,
    });
  }
  return item;
}

export class Store {
  constructor(options = {}) {
    this.items = [];
    this._syncing = false;
    this._pendingCount = 0;
    this._lastSyncAt = 0;
    this._syncAttempt = 0;
    this._syncResult = null;
    this._syncRelevant = false;
    this._syncInitial = false;
    this._syncAuto = false;
    this._online = navigator.onLine;
    this._dirtyIds = new Set();
    this._pendingDeletes = [];
    this._syncNeeded = false;
    this._syncNeededAuto = false;
    this._syncNeededInitial = false;
    this._persistence = new Persistence();
    this._syncEngine = new SyncEngine({
      getCsrfToken: options.getCsrfToken || (() => ''),
    });
    this.load();
    this._markAllDirty();
    if (this.items.length === 0 && !options.noSeed) this.seed();
    this.startAutoSync();
    this._initOnlineListeners();
  }

  _markAllDirty() {
    for (const item of this.items) {
      this._dirtyIds.add(item.id);
    }
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
  }

  _buildSyncPayload() {
    const payload = [];
    for (const item of this.items) {
      if (this._dirtyIds.has(item.id)) {
        payload.push({...item});
      }
    }
    for (const del of this._pendingDeletes) {
      payload.push({...del});
    }
    return payload;
  }

  _initOnlineListeners() {
    window.addEventListener('online', () => {
      this._online = true;
      this._dispatchStatus();
      this.sync();
    });
    window.addEventListener('offline', () => {
      this._online = false;
      this._dispatchStatus();
    });
  }

  _dispatchStatus() {
    window.dispatchEvent(new CustomEvent('sync-status-changed', {
      detail: this.getSyncStatus()
    }));
  }

  getSyncStatus() {
    return {
      syncing: this._syncing,
      pendingCount: this._pendingCount,
      online: this._online,
      syncAttempt: this._syncAttempt,
      syncResult: this._syncResult,
      syncRelevant: this._syncRelevant,
      syncAuto: this._syncAuto,
      syncInitial: this._syncInitial,
    };
  }

  load() {
    this.items = this._persistence.load();
  }

  save({ announce = true } = {}) {
    if (announce) this._dispatchSaveStatus('saving');
    try {
      this._persistence.save(this.items);
      if (announce) this._dispatchSaveStatus('success');
    } catch (error) {
      if (announce) this._dispatchSaveStatus('error');
      throw error;
    }
  }

  _dispatchSaveStatus(state) {
    window.dispatchEvent(new CustomEvent('local-save-status-changed', {
      detail: { state }
    }));
  }

  clear() {
    this.items = [];
    this._lastSyncAt = 0;
    this._dirtyIds.clear();
    this._pendingDeletes = [];
    this._pendingCount = 0;
    this._persistence.clear();
    this._dispatchStatus();
  }

  getAll() {
    return this.items;
  }

  getById(id) {
    return this.items.find(i => i.id === id);
  }

  getByType(type) {
    return this.items.filter(i => i.type === type);
  }

  getChildren(parentId) {
    return this.items.filter(i => i.parent_id === parentId);
  }

  getAncestors(id) {
    const ancestors = [];
    let current = this.getById(id);
    while (current && current.parent_id) {
      const parent = this.getById(current.parent_id);
      if (parent) {
        ancestors.unshift(parent);
        current = parent;
      } else break;
    }
    return ancestors;
  }

  getDescendantIds(parentId) {
    const ids = [];
    const childrenMap = new Map();
    for (const item of this.items) {
      const pid = item.parent_id;
      if (pid != null) {
        if (!childrenMap.has(pid)) childrenMap.set(pid, []);
        childrenMap.get(pid).push(item.id);
      }
    }
    const queue = [parentId];
    while (queue.length) {
      const pid = queue.shift();
      const kids = childrenMap.get(pid);
      if (kids) {
        for (const id of kids) {
          ids.push(id);
          queue.push(id);
        }
      }
    }
    return ids;
  }

  // Estado derivado de una tarea a partir de sus hijas directas tipo task.
  // Las carpetas no tienen estado y no participan; las tareas sin hijas conservan el suyo.
  _calcularEstadoTareaPadre(hijas) {
    const estados = hijas.map(h => h.estado || 'pendiente');
    if (estados.every(e => e === 'completada')) return 'completada';
    if (estados.some(e => e === 'en_curso')) return 'en_curso';
    if (estados.some(e => e === 'pausada')) return 'pausada';
    if (estados.some(e => e === 'completada')) return 'en_curso';
    return 'pendiente';
  }

  _derivarEstadoTarea(tareaId, now) {
    const tarea = this.getById(tareaId);
    if (!tarea || tarea.type !== 'task') return false;
    const hijas = this.getChildren(tareaId).filter(c => c.type === 'task');
    if (!hijas.length) return false;
    const nuevo = this._calcularEstadoTareaPadre(hijas);
    if (tarea.estado === nuevo) return false;
    tarea.estado = nuevo;
    tarea.updated = now;
    const idx = this.items.findIndex(i => i.id === tarea.id);
    if (idx !== -1) this.items[idx] = tarea;
    this._dirtyIds.add(tarea.id);
    return true;
  }

  _recalcularTareaYAscendientes(tareaId, now) {
    const visitados = new Set();
    let actualId = tareaId;
    while (actualId && !visitados.has(actualId)) {
      visitados.add(actualId);
      const tarea = this.getById(actualId);
      if (!tarea || tarea.type !== 'task') break;
      const cambio = this._derivarEstadoTarea(actualId, now);
      if (!cambio) break;
      actualId = tarea.parent_id;
    }
  }

  _getCarpetaCanonica(tipo, crear = false) {
    const nombre = nombreCarpetaDeTipo(tipo);
    if (!nombre) return null;
    const norm = normalizarNombreCarpeta(nombre);
    let carpeta = this.items.find(i =>
      i.type === 'carpeta' && !i.parent_id && normalizarNombreCarpeta(i.title) === norm
    );
    if (!carpeta && crear) {
      const now = Date.now();
      carpeta = createItem({ type: 'carpeta', title: nombre, parent_id: null, estado: null, priority: null });
      carpeta.created = now;
      carpeta.updated = now;
      this.items.push(carpeta);
      this._dirtyIds.add(carpeta.id);
      this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    }
    return carpeta || null;
  }

  getCarpetaCanonica(tipo) {
    return this._getCarpetaCanonica(tipo, false);
  }

  _asignarCarpetaCanonica(item) {
    if (!item || item.parent_id || item.type === 'carpeta') return false;
    if (!nombreCarpetaDeTipo(item.type)) return false;
    const carpeta = this._getCarpetaCanonica(item.type, true);
    if (!carpeta || carpeta.id === item.id) return false;
    item.parent_id = carpeta.id;
    item.updated = Date.now();
    this._dirtyIds.add(item.id);
    return true;
  }

  // Migra ítems raíz existentes a su carpeta canónica (Gastos, Inversiones, ...).
  asegurarCarpetasCanonicas({ sync = false } = {}) {
    let cambios = false;
    for (const item of [...this.items]) {
      if (item.type === 'carpeta' || item.parent_id) continue;
      if (this._asignarCarpetaCanonica(item)) cambios = true;
    }
    if (cambios) {
      this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
      this.save();
      if (sync) this.sync().catch(() => {});
    }
    return cambios;
  }

  add(item) {
    this._asignarCarpetaCanonica(item);
    const previousPendingCount = this._pendingCount;
    const dirtyBefore = new Map([[item.id, this._dirtyIds.has(item.id)]]);
    const parentSnapshots = [];
    const seenParents = new Set();
    let parentId = item.parent_id;
    while (parentId && !seenParents.has(parentId)) {
      seenParents.add(parentId);
      const parent = this.getById(parentId);
      if (!parent || parent.type !== 'gasto') break;
      parentSnapshots.push({ item: parent, monto: parent.monto, updated: parent.updated });
      if (!dirtyBefore.has(parent.id)) dirtyBefore.set(parent.id, this._dirtyIds.has(parent.id));
      parentId = parent.parent_id;
    }

    const taskSnapshots = [];
    let taskParentId = item.parent_id;
    const seenTaskParents = new Set();
    while (taskParentId && !seenTaskParents.has(taskParentId)) {
      seenTaskParents.add(taskParentId);
      const parent = this.getById(taskParentId);
      if (!parent || parent.type !== 'task') break;
      taskSnapshots.push({ item: parent, estado: parent.estado, updated: parent.updated });
      if (!dirtyBefore.has(parent.id)) dirtyBefore.set(parent.id, this._dirtyIds.has(parent.id));
      taskParentId = parent.parent_id;
    }

    const cuentaIdAlta = item._cuentaId || null;
    if (item.type === 'gasto' && item.estado === 'pagado' && cuentaIdAlta && !this._isGastoChild(item)) {
      const montoRetiro = redondear(montoGastoArbol(this, item));
      if (montoRetiro > 0) this._validarSaldoCuenta(cuentaIdAlta, montoRetiro);
    }
    this.items.push(item);
    this._dirtyIds.add(item.id);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    try {
      this.recalcGastoParent(item.parent_id);
      if (item.type === 'gasto' && item.estado === 'pagado' && cuentaIdAlta && !this._isGastoChild(item)) {
        this._resincronizarMovimientoGasto(item, cuentaIdAlta);
      }
      if (item.type === 'task') this._recalcularTareaYAscendientes(item.parent_id, Date.now());
      this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
      this.save();
    } catch (error) {
      const addedIndex = this.items.lastIndexOf(item);
      if (addedIndex !== -1) this.items.splice(addedIndex, 1);
      for (const snapshot of parentSnapshots) {
        snapshot.item.monto = snapshot.monto;
        snapshot.item.updated = snapshot.updated;
      }
      for (const snapshot of taskSnapshots) {
        snapshot.item.estado = snapshot.estado;
        snapshot.item.updated = snapshot.updated;
      }
      for (const [id, wasDirty] of dirtyBefore) {
        if (wasDirty) this._dirtyIds.add(id);
        else this._dirtyIds.delete(id);
      }
      this._pendingCount = previousPendingCount;
      throw error;
    }
    logEvent(`${TYPE_LABELS[item.type] || 'Elemento'} agregado: ${item.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
  }

  batchAdd(items) {
    for (const item of items) this._asignarCarpetaCanonica(item);
    // Valida el sobregiro de gastos raíz pagados con cuenta antes de mutar nada,
    // considerando hijos del mismo lote y sumando por cuenta.
    const lenAntes = this.items.length;
    this.items.push(...items);
    try {
      const totalesPorCuenta = new Map();
      for (const item of items) {
        const cuentaIdAlta = item._cuentaId || null;
        if (item.type !== 'gasto' || item.estado !== 'pagado' || !cuentaIdAlta) continue;
        if (this._isGastoChild(item)) continue;
        const monto = redondear(montoGastoArbol(this, item));
        if (monto > 0) totalesPorCuenta.set(cuentaIdAlta, (totalesPorCuenta.get(cuentaIdAlta) || 0) + monto);
      }
      for (const [cuentaId, monto] of totalesPorCuenta) {
        this._validarSaldoCuenta(cuentaId, monto);
      }
    } catch (error) {
      this.items.length = lenAntes;
      throw error;
    }
    this.items.length = lenAntes;
    for (const item of items) {
      this.items.push(item);
      this._dirtyIds.add(item.id);
    }
    for (const parentId of new Set(items.map(i => i.parent_id).filter(Boolean))) {
      this.recalcGastoParent(parentId);
    }
    for (const item of items) {
      const cuentaIdAlta = item._cuentaId || null;
      if (item.type === 'gasto' && item.estado === 'pagado' && cuentaIdAlta && !this._isGastoChild(item)) {
        this._resincronizarMovimientoGasto(item, cuentaIdAlta);
      }
    }
    const now = Date.now();
    for (const parentId of new Set(items.filter(i => i.type === 'task' && i.parent_id).map(i => i.parent_id))) {
      this._recalcularTareaYAscendientes(parentId, now);
    }
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    const primero = items[0];
    const resumen = items.length === 1
      ? `${TYPE_LABELS[primero?.type] || 'Elemento'} agregado: ${primero?.title || ''}`
      : `${items.length} elementos agregados${primero?.title ? ` (${primero.title})` : ''}`;
    logEvent(resumen, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
  }

  update(item, estadoAnterior = undefined, opciones = {}) {
    const idx = this.items.findIndex(i => i.id === item.id);
    if (idx === -1) return;
    const now = Date.now();
    const anterior = this.items[idx];
    this.items[idx] = item;
    const esGastoRaiz = item.type === 'gasto' && !this._isGastoChild(item);
    if (item.type === 'gasto') {
      // Valida el retiro del gasto raíz pagado antes de mutar nada.
      let raiz = item;
      const vistos = new Set();
      while (raiz.parent_id && !vistos.has(raiz.id)) {
        vistos.add(raiz.id);
        const padre = this.getById(raiz.parent_id);
        if (!padre || padre.type !== 'gasto') break;
        raiz = padre;
      }
      if (raiz.estado === 'pagado' && !this._isGastoChild(raiz)) {
        const existente = this.getMovimientoPorOrigen(raiz.id);
        const cuentaId = (raiz.id === item.id ? opciones.cuentaId : null) || existente?.parent_id || null;
        const monto = redondear(montoGastoArbol(this, raiz));
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(raiz.fecha_inicio || '') ? raiz.fecha_inicio : todayLocalStr();
        const misma = existente && existente.parent_id === cuentaId && existente.estado === 'retiro'
          && Math.abs((Number(existente.monto) || 0) - monto) < 0.005 && existente.fecha_inicio === fecha;
        if (cuentaId && monto > 0 && !misma) {
          try {
            this._validarSaldoCuenta(cuentaId, monto, existente && existente.parent_id === cuentaId ? existente : null);
          } catch (error) {
            this.items[idx] = anterior;
            throw error;
          }
        }
      }
    }
    item.updated = now;
    this._dirtyIds.add(item.id);
    if (item.type === 'gasto') {
      if (item.estado === 'pagado') {
        item.fecha_fin = '';
        this._cascadaEstadoGastos(item.id, 'pagado', now);
      } else if (estadoAnterior === 'pagado') {
        this._cascadaEstadoGastos(item.id, 'pendiente', now);
      }
      if (esGastoRaiz) {
        if (item.estado === 'pagado') {
          this._resincronizarMovimientoGasto(item, opciones.cuentaId);
        } else if (this.getMovimientoPorOrigen(item.id)) {
          this._borrarMovimientoPorOrigen(item.id);
        }
      }
    }
    if (item.type === 'task' && estadoAnterior !== undefined && item.estado !== estadoAnterior) {
      this._recalcularTareaYAscendientes(item.parent_id, now);
    }
    this.recalcGastoParent(item.parent_id);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`${TYPE_LABELS[item.type] || 'Elemento'} actualizado: ${item.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
  }

  reparent(itemId, newParentId) {
    if (itemId === newParentId) throw new Error('No puedes pegar en sí mismo');
    const item = this.getById(itemId);
    if (!item) throw new Error('Elemento no encontrado');
    const oldParentId = item.parent_id;
    if (newParentId) {
      const descendants = this.getDescendantIds(itemId);
      if (descendants.includes(newParentId)) throw new Error('Crearía un ciclo');
      const parent = this.getById(newParentId);
      if (parent && parent.fecha_fin) {
        item.fecha_fin = parent.fecha_fin;
      }
    }
    item.parent_id = newParentId;
    item.updated = Date.now();
    this.items[this.items.findIndex(i => i.id === itemId)] = item;
    this._dirtyIds.add(itemId);
    // Solo un gasto que se va deja al padre viejo sin productos.
    this.recalcGastoParent(oldParentId, { forzarDerivado: item.type === 'gasto' });
    this.recalcGastoParent(newParentId);
    if (item.type === 'task') {
      this._recalcularTareaYAscendientes(oldParentId, item.updated);
      this._recalcularTareaYAscendientes(newParentId, item.updated);
    }
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`${TYPE_LABELS[item.type] || 'Elemento'} movido: ${item.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
  }

  delete(id) {
    const eliminado = this.getById(id);
    const parentId = eliminado?.parent_id;
    const descIds = this.getDescendantIds(id);
    const allIds = [id, ...descIds];
    // Los movimientos de cuenta generados por los ítems eliminados (gastos,
    // inversiones y sus movimientos) también se eliminan.
    for (const mov of this.items) {
      if (mov.type === 'cuenta_movimiento' && mov.origen_id && allIds.includes(mov.origen_id) && !allIds.includes(mov.id)) {
        allIds.push(mov.id);
      }
    }
    // Si se borra un ingreso a una cuenta que permanece, el saldo no puede
    // quedar negativo: valida antes de mutar nada.
    const movsCuenta = this.items.filter(i => i.type === 'cuenta_movimiento' && allIds.includes(i.id));
    const cuentasEliminadas = new Set(
      this.items.filter(i => i.type === 'cuenta_banco' && allIds.includes(i.id)).map(i => i.id)
    );
    this._validarSaldoTrasQuitarIngresos(movsCuenta, cuentasEliminadas);
    // Post-orden: hijos y movimientos se borran antes que sus ancestros (FK).
    for (const did of [...allIds].reverse()) {
      this._encolarDelete(did);
    }
    this.items = this.items.filter(i => !allIds.includes(i.id));
    // Solo si el que se fue era producto el padre pierde su monto derivado.
    this.recalcGastoParent(parentId, { forzarDerivado: eliminado?.type === 'gasto' });
    if (eliminado?.type === 'task' && parentId) this._recalcularTareaYAscendientes(parentId, Date.now());
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`${TYPE_LABELS[eliminado?.type] || 'Elemento'} eliminado: ${eliminado?.title || ''}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
  }

  // Foto del estado justo antes de enviar para conservar mutaciones locales
  // que ocurran mientras el servidor procesa el payload.
  _takeSyncSnapshot() {
    const dirtyUpdated = new Map();
    const itemState = new Map();
    for (const item of this.items) {
      itemState.set(item.id, JSON.stringify(item));
    }
    for (const id of this._dirtyIds) {
      const item = this.getById(id);
      dirtyUpdated.set(id, item ? { updated: item.updated, serialized: JSON.stringify(item) } : null);
    }
    return { dirtyUpdated, itemState, deleteEntries: this._pendingDeletes.slice() };
  }

  _mergeServerItem(serverItem, snapshot) {
    const idx = this.items.findIndex(i => i.id === serverItem.id);
    if (idx !== -1) {
      const local = this.items[idx];
      const sentState = snapshot.itemState.get(local.id);
      if (this._dirtyIds.has(local.id) && (sentState === undefined || JSON.stringify(local) !== sentState)) return;
      // Si el local es más reciente (editado durante el vuelo) no lo pisamos.
      if (local.updated > serverItem.updated) return;
      this.items[idx] = serverItem;
    } else if (!this._pendingDeletes.some(d => d.id === serverItem.id)) {
      // Borrado local aún no confirmado: no lo reinsertamos.
      this.items.push(serverItem);
    }
  }

  // Solo se confirman los dirty que conservan su estado serializado al enviar
  // o que ya no existen; los demás siguen sucios.
  _clearDirtyFromSnapshot(snapshot) {
    for (const [id, sentState] of snapshot.dirtyUpdated) {
      const item = this.getById(id);
      if (!item || (sentState && item.updated === sentState.updated && JSON.stringify(item) === sentState.serialized)) {
        this._dirtyIds.delete(id);
      }
    }
  }

  _clearDeletesFromSnapshot(snapshot) {
    const sent = new Set(snapshot.deleteEntries);
    this._pendingDeletes = this._pendingDeletes.filter(d => !sent.has(d));
  }

  async sync({ auto = false, initial = false } = {}) {
    if (this._syncing) {
      this._syncNeeded = true;
      this._syncNeededAuto = auto;
      this._syncNeededInitial = initial;
      return;
    }
    await this._syncInternal(auto, initial);
  }

  async _syncInternal(auto = false, initial = false) {
    this._syncAttempt++;
    this._syncAuto = auto;
    this._syncInitial = initial;
    this._syncResult = null;
    if (!navigator.onLine) {
      this._syncResult = 'offline';
      this._syncRelevant = this._pendingCount > 0;
      this._dispatchStatus();
      return;
    }
    this._syncing = true;
    this._syncNeeded = false;
    this._syncNeededAuto = false;
    this._syncNeededInitial = false;
    const snapshot = this._takeSyncSnapshot();
    const payload = this._buildSyncPayload();
    this._syncRelevant = payload.length > 0 || this._pendingCount > 0;
    this._dispatchStatus();
    let success = false;
    let mergeState = null;
    try {
      const data = await this._syncEngine.sync(payload, this._lastSyncAt);
      if (!data || !Array.isArray(data.changes)) {
        throw new Error('Respuesta de sincronización inválida');
      }
      this._syncRelevant = payload.length > 0 || data.changes.length > 0;
      mergeState = {
        items: JSON.parse(JSON.stringify(this.items)),
        dirtyIds: new Set(this._dirtyIds),
        pendingDeletes: this._pendingDeletes.slice(),
        pendingCount: this._pendingCount,
      };

      // Confirmar lo que no cambió durante el vuelo antes del merge: así el
      // merge (que pisa `updated` con la versión del servidor) no hace parecer
      // "cambiado" lo que solo se mezcló. Los deletes se limpian después del
      // merge para que el guard de re-inserción siga viéndolos vivos.
      this._clearDirtyFromSnapshot(snapshot);

      for (const serverItem of data.changes) {
        this._mergeServerItem(serverItem, snapshot);
      }

      this._clearDeletesFromSnapshot(snapshot);

      const carpetasCambiaron = this.asegurarCarpetasCanonicas();
      this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
      // El monto de un padre es derivado: al mezclar cambios de otro
      // dispositivo se recalcula en vez de confiar en el agregado recibido.
      const padresGasto = new Set(
        this.items.filter(i => i.type === 'gasto' && i.parent_id).map(i => i.parent_id)
      );
      for (const parentId of padresGasto) {
        this.recalcGastoParent(parentId, { silencioso: true });
      }
      this.save({ announce: this._syncRelevant });
      if (data.serverTime) {
        this._lastSyncAt = data.serverTime;
      }
      success = true;
      if (carpetasCambiaron) {
        this._syncNeeded = true;
        this._syncNeededAuto = true;
      }
      this._syncResult = 'success';
    } catch {
      if (mergeState) {
        this.items = mergeState.items;
        this._dirtyIds = mergeState.dirtyIds;
        this._pendingDeletes = mergeState.pendingDeletes;
        this._pendingCount = mergeState.pendingCount;
      }
      this._syncResult = navigator.onLine ? 'error' : 'offline';
      this._syncRelevant = this._syncRelevant || this._pendingCount > 0;
    } finally {
      this._syncing = false;
      this._dispatchStatus();
      if (success && this._syncNeeded) {
        const nextAuto = this._syncNeededAuto;
        const nextInitial = this._syncNeededInitial;
        this._syncNeeded = false;
        this._syncNeededAuto = false;
        this._syncNeededInitial = false;
        await this._syncInternal(nextAuto, nextInitial);
      }
    }
  }

  startAutoSync() {
    if (this._syncInterval) clearInterval(this._syncInterval);
    this.sync({ initial: true });
    this._syncInterval = setInterval(() => this.sync({ auto: true }), 30000);
  }

  destroy() {
    if (this._syncInterval) {
      clearInterval(this._syncInterval);
      this._syncInterval = null;
    }
  }

  getTree(type) {
    const items = type ? this.items.filter(i => i.type === type) : [...this.items];
    const roots = items.filter(i => !i.parent_id);
    const map = new Map(items.map(i => [i.id, { ...i, children: [] }]));
    const tree = [];
    for (const item of items) {
      const node = map.get(item.id);
      if (item.parent_id && map.has(item.parent_id)) {
        map.get(item.parent_id).children.push(node);
      } else if (!item.parent_id) {
        tree.push(node);
      }
    }
    return tree;
  }

  getTimelineItems() {
    return this.items
      .filter(i => i.fecha_inicio && (i.type === 'task' || i.type === 'event' || i.type === 'suscripcion' || i.type === 'gasto'))
      .sort((a, b) => {
        const da = parseLocalDate(a.fecha_inicio);
        const db = parseLocalDate(b.fecha_inicio);
        if (db - da !== 0) return db - da;
        return (a.priority ?? 2) - (b.priority ?? 2);
      });
  }

  search(query) {
    const q = query.toLowerCase();
    return this.items.filter(i =>
      i.type !== 'inversion_movimiento' && i.type !== 'inversion_valoracion' && i.type !== 'cuenta_movimiento'
      && i.type !== 'prestamo_pago' && (
        i.title.toLowerCase().includes(q) ||
        (i.content && i.content.toLowerCase().includes(q)) ||
        (i.tags && i.tags.some(t => t.toLowerCase().includes(q)))
      )
    );
  }

  getByTag(tag) {
    const internos = new Set(['inversion_movimiento', 'inversion_valoracion', 'cuenta_movimiento', 'prestamo_pago']);
    return this.items.filter(i => !internos.has(i.type) && i.tags && i.tags.some(t => t.toLowerCase() === tag.toLowerCase()));
  }

  esArchivado(item, now = new Date()) {
    return esElementoArchivado(item, now);
  }

  getAllTags() {
    const set = new Set();
    for (const item of this.items) {
      if (item.tags) item.tags.forEach(t => set.add(t));
    }
    return Array.from(set).sort();
  }

  paySubscription(item, opciones = {}) {
    const montoGasto = redondear(Number(item.monto) || 0);
    const cuentaId = opciones.cuentaId || null;
    if (cuentaId && montoGasto > 0) this._validarSaldoCuenta(cuentaId, montoGasto);
    const gasto = createItem({
      type: 'gasto',
      title: `${item.title} - Pago`,
      content: `Pago de suscripción ${item.title} - $${item.monto}`,
      monto: item.monto,
      fecha_inicio: todayLocalStr(),
      tags: [...(item.tags || [])],
      estado: 'pagado',
    });
    this.items.push(gasto);
    this._dirtyIds.add(gasto.id);
    if (cuentaId && montoGasto > 0) {
      this._crearMovimientoCuenta(cuentaId, 'retiro', montoGasto, gasto.fecha_inicio, {
        referencia: `Gasto: ${gasto.title}`,
        origenId: gasto.id,
      });
    }

    item.fecha_inicio = avanzarPeriodoSuscripcion(item.fecha_inicio, item.periodicidad);
    item.updated = Date.now();
    this._dirtyIds.add(item.id);

    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`Pago de suscripción registrado: ${item.title}`, 'success');
    this._dispatchStatus();
    this.sync();

    return gasto;
  }

  _isGastoChild(item) {
    return !!item.parent_id && this.getById(item.parent_id)?.type === 'gasto';
  }

  getCuentasBanco() {
    return this.items.filter(i => i.type === 'cuenta_banco');
  }

  getCuentaMovimientos(cuentaId) {
    return this.items
      .filter(i => i.type === 'cuenta_movimiento' && i.parent_id === cuentaId)
      .sort((a, b) => (a.fecha_inicio || '').localeCompare(b.fecha_inicio || ''));
  }

  getMovimientoPorOrigen(origenId) {
    if (!origenId) return null;
    return this.items.find(i => i.type === 'cuenta_movimiento' && i.origen_id === origenId) || null;
  }

  // Saldo calculado: saldo inicial + ingresos - retiros de sus movimientos.
  saldoCuenta(cuentaId) {
    const cuenta = this.getById(cuentaId);
    if (!cuenta || cuenta.type !== 'cuenta_banco') throw new Error('Cuenta de banco no encontrada');
    return calcularSaldoCuenta(cuenta, this.getCuentaMovimientos(cuentaId));
  }

  // Valida que un retiro no deje la cuenta con saldo negativo. `ignorado` es un
  // movimiento que se va a reemplazar y cuyo monto se devuelve al saldo.
  _validarSaldoCuenta(cuentaId, monto, ignorado = null) {
    const cuenta = this.getById(cuentaId);
    if (!cuenta || cuenta.type !== 'cuenta_banco') throw new Error('Cuenta de banco no encontrada');
    const cantidad = redondear(Number(monto) || 0);
    let saldo = this.saldoCuenta(cuentaId);
    if (ignorado && ignorado.parent_id === cuentaId && ignorado.estado === 'retiro') {
      saldo = redondear(saldo + Math.abs(Number(ignorado.monto) || 0));
    }
    if (cantidad > saldo + 0.005) {
      throw new Error(`Saldo insuficiente en la cuenta "${cuenta.title}": disponible $${saldo.toFixed(2)}, se requiere $${cantidad.toFixed(2)}`);
    }
  }

  _crearMovimientoCuenta(cuentaId, tipo, monto, fecha, { referencia = '', origenId = null } = {}) {
    const now = Date.now();
    const mov = createItem({
      type: 'cuenta_movimiento',
      title: referencia || (tipo === 'ingreso' ? 'Ingreso' : 'Retiro'),
      parent_id: cuentaId,
      monto: redondear(Number(monto) || 0),
      fecha_inicio: fecha,
      estado: tipo,
      origen_id: origenId,
      priority: null,
    });
    mov.created = now;
    mov.updated = now;
    this.items.push(mov);
    this._dirtyIds.add(mov.id);
    return mov;
  }

  _encolarDelete(id) {
    this._dirtyIds.delete(id);
    if (!this._pendingDeletes.some(d => d.id === id)) {
      this._pendingDeletes.push({ id, _delete: true });
    }
  }

  _eliminarMovimientoCuenta(mov) {
    const idx = this.items.findIndex(i => i.id === mov.id);
    if (idx !== -1) this.items.splice(idx, 1);
    this._encolarDelete(mov.id);
  }

  // Valida que quitar movimientos de tipo ingreso no deje ninguna cuenta
  // (que no se esté eliminando también) con saldo negativo.
  _validarSaldoTrasQuitarIngresos(movs, cuentasEliminadas = new Set()) {
    const porCuenta = new Map();
    for (const mov of movs || []) {
      if (!mov || mov.type !== 'cuenta_movimiento' || mov.estado !== 'ingreso') continue;
      if (cuentasEliminadas.has(mov.parent_id)) continue;
      const monto = Math.abs(Number(mov.monto) || 0);
      porCuenta.set(mov.parent_id, (porCuenta.get(mov.parent_id) || 0) + monto);
    }
    for (const [cuentaId, monto] of porCuenta) {
      const cuenta = this.getById(cuentaId);
      if (!cuenta || cuenta.type !== 'cuenta_banco') continue;
      const saldo = this.saldoCuenta(cuentaId);
      if (saldo - monto < -0.005) {
        throw new Error(`Saldo insuficiente en la cuenta "${cuenta.title}": disponible $${saldo.toFixed(2)}, quitar el ingreso de $${monto.toFixed(2)} dejaría la cuenta en negativo`);
      }
    }
  }

  _borrarMovimientoPorOrigen(origenId) {
    if (!origenId) return 0;
    const movs = this.items.filter(i => i.type === 'cuenta_movimiento' && i.origen_id === origenId);
    for (const mov of movs) this._eliminarMovimientoCuenta(mov);
    return movs.length;
  }

  crearCuenta({ title = '', banco = '', saldoInicial = 0 } = {}) {
    const limpio = String(title || '').trim();
    if (!limpio) throw new Error('El nombre de la cuenta es obligatorio');
    const saldo = redondear(Number(saldoInicial) || 0);
    if (!Number.isFinite(saldo) || saldo < 0) throw new Error('El saldo inicial no puede ser negativo');
    const cuenta = createItem({
      type: 'cuenta_banco',
      title: limpio,
      content: String(banco || '').trim(),
      monto: saldo,
      estado: 'activa',
      priority: null,
    });
    this.add(cuenta);
    return cuenta;
  }

  registrarMovimientoCuenta(cuentaId, tipo, monto, fecha = todayLocalStr(), opciones = {}) {
    const cuenta = this.getById(cuentaId);
    if (!cuenta || cuenta.type !== 'cuenta_banco') throw new Error('Cuenta de banco no encontrada');
    if (tipo !== 'ingreso' && tipo !== 'retiro') throw new Error('Tipo de movimiento inválido');
    const cantidad = redondear(Number(monto) || 0);
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('El monto debe ser mayor a 0');
    if (tipo === 'retiro') this._validarSaldoCuenta(cuentaId, cantidad);
    const fechaMov = /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') ? fecha : todayLocalStr();
    const mov = this._crearMovimientoCuenta(cuentaId, tipo, cantidad, fechaMov, {
      referencia: opciones.referencia || '',
      origenId: opciones.origenId ?? null,
    });
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`${tipo === 'ingreso' ? 'Ingreso' : 'Retiro'} registrado en cuenta: ${cuenta.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
    return mov;
  }

  // Sincroniza el retiro de un gasto raíz pagado con su cuenta. Si no está
  // pagado, no es raíz o no hay cuenta, elimina el movimiento existente.
  _resincronizarMovimientoGasto(gastoRaiz, cuentaIdOpcional = null) {
    if (!gastoRaiz || gastoRaiz.type !== 'gasto') return null;
    const existente = this.getMovimientoPorOrigen(gastoRaiz.id);
    if (this._isGastoChild(gastoRaiz) || gastoRaiz.estado !== 'pagado') {
      if (existente) this._borrarMovimientoPorOrigen(gastoRaiz.id);
      return null;
    }
    const cuentaId = cuentaIdOpcional || existente?.parent_id || null;
    const monto = redondear(this._montoGasto(gastoRaiz));
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(gastoRaiz.fecha_inicio || '') ? gastoRaiz.fecha_inicio : todayLocalStr();
    if (!cuentaId || monto <= 0) {
      if (existente) this._borrarMovimientoPorOrigen(gastoRaiz.id);
      return null;
    }
    if (existente && existente.parent_id === cuentaId && existente.estado === 'retiro'
      && Math.abs((Number(existente.monto) || 0) - monto) < 0.005 && existente.fecha_inicio === fecha) {
      return existente;
    }
    this._validarSaldoCuenta(cuentaId, monto, existente && existente.parent_id === cuentaId ? existente : null);
    if (existente) this._borrarMovimientoPorOrigen(gastoRaiz.id);
    return this._crearMovimientoCuenta(cuentaId, 'retiro', monto, fecha, {
      referencia: `Gasto: ${gastoRaiz.title}`,
      origenId: gastoRaiz.id,
    });
  }

  getInversiones() {
    return this.items.filter(i => i.type === 'inversion');
  }

  getInversionMovimientos(inversionId) {
    return this.items
      .filter(i => i.type === 'inversion_movimiento' && i.parent_id === inversionId)
      .sort((a, b) => (a.fecha_inicio || '').localeCompare(b.fecha_inicio || ''));
  }

  getInversionValoraciones(inversionId) {
    return this.items
      .filter(i => i.type === 'inversion_valoracion' && i.parent_id === inversionId)
      .sort((a, b) => (a.fecha_inicio || '').localeCompare(b.fecha_inicio || ''));
  }

  _upsertValoracionInversion(inversion, valor, fecha, now) {
    const existente = this.items.find(i =>
      i.type === 'inversion_valoracion' && i.parent_id === inversion.id && i.fecha_inicio === fecha
    );
    if (existente) {
      existente.monto = valor;
      existente.updated = now;
      this._dirtyIds.add(existente.id);
      return existente;
    }
    const nueva = createItem({
      type: 'inversion_valoracion',
      title: 'Valor registrado',
      parent_id: inversion.id,
      monto: valor,
      fecha_inicio: fecha,
      estado: 'activa',
      priority: null,
    });
    nueva.created = now;
    nueva.updated = now;
    this.items.push(nueva);
    this._dirtyIds.add(nueva.id);
    return nueva;
  }

  // Crea la inversión con su valor inicial (también primera valoración) y el
  // aporte inicial si hay capital. Los hijos son internos y no salen en búsqueda.
  crearInversion({ title = '', content = '', tags = [], capitalInicial = 0, fechaInicio, cuentaId = null } = {}) {
    const limpio = String(title || '').trim();
    if (!limpio) throw new Error('El título es obligatorio');
    const capital = redondear(Number(capitalInicial) || 0);
    if (!Number.isFinite(capital) || capital < 0) throw new Error('El capital inicial no puede ser negativo');
    if (cuentaId && capital > 0) this._validarSaldoCuenta(cuentaId, capital);
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaInicio || '') ? fechaInicio : todayLocalStr();
    const now = Date.now();
    const tagsLimpias = (Array.isArray(tags) ? tags : String(tags || '').split(','))
      .map(t => String(t).trim()).filter(Boolean);

    const inversion = createItem({
      type: 'inversion',
      title: limpio,
      content,
      tags: tagsLimpias,
      monto: capital,
      fecha_inicio: fecha,
      estado: 'activa',
      priority: null,
    });
    inversion.created = now;
    inversion.updated = now;

    const valoracion = createItem({
      type: 'inversion_valoracion',
      title: 'Valor inicial',
      parent_id: inversion.id,
      monto: capital,
      fecha_inicio: fecha,
      estado: 'activa',
      priority: null,
    });
    valoracion.created = now;
    valoracion.updated = now;

    const items = [inversion, valoracion];
    if (capital > 0) {
      const aporte = createItem({
        type: 'inversion_movimiento',
        title: 'Aporte inicial',
        parent_id: inversion.id,
        monto: capital,
        fecha_inicio: fecha,
        estado: 'aporte',
        priority: null,
      });
      aporte.created = now;
      aporte.updated = now;
      items.push(aporte);
      if (cuentaId) {
        const movCuenta = createItem({
          type: 'cuenta_movimiento',
          title: `Aporte a inversión: ${limpio}`,
          parent_id: cuentaId,
          monto: capital,
          fecha_inicio: fecha,
          estado: 'retiro',
          origen_id: aporte.id,
          priority: null,
        });
        movCuenta.created = now;
        movCuenta.updated = now;
        items.push(movCuenta);
      }
    }
    this.batchAdd(items);
    return inversion;
  }

  registrarMovimientoInversion(inversionId, tipo, monto, fecha = todayLocalStr(), cuentaId = null) {
    const inversion = this.getById(inversionId);
    if (!inversion || inversion.type !== 'inversion') throw new Error('Inversión no encontrada');
    if (tipo !== 'aporte' && tipo !== 'retiro') throw new Error('Tipo de movimiento inválido');
    const cantidad = redondear(Number(monto) || 0);
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('El monto debe ser mayor a 0');
    const esRetiro = tipo === 'retiro';
    const actual = Number(inversion.monto) || 0;
    if (esRetiro && cantidad > actual + 0.005) throw new Error('El retiro no puede superar el valor actual');
    if (cuentaId) {
      const cuenta = this.getById(cuentaId);
      if (!cuenta || cuenta.type !== 'cuenta_banco') throw new Error('Cuenta de banco no encontrada');
      if (!esRetiro) this._validarSaldoCuenta(cuentaId, cantidad);
    }
    const fechaMov = /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') ? fecha : todayLocalStr();
    const now = Date.now();

    const movimiento = createItem({
      type: 'inversion_movimiento',
      title: esRetiro ? 'Retiro de capital' : 'Aporte de capital',
      parent_id: inversion.id,
      monto: cantidad,
      fecha_inicio: fechaMov,
      estado: esRetiro ? 'retiro' : 'aporte',
      priority: null,
    });
    movimiento.created = now;
    movimiento.updated = now;
    this.items.push(movimiento);
    this._dirtyIds.add(movimiento.id);

    if (cuentaId) {
      this._crearMovimientoCuenta(cuentaId, esRetiro ? 'ingreso' : 'retiro', cantidad, fechaMov, {
        referencia: `${esRetiro ? 'Retiro de inversión' : 'Aporte a inversión'}: ${inversion.title}`,
        origenId: movimiento.id,
      });
    }

    inversion.monto = Math.max(0, redondear(actual + (esRetiro ? -cantidad : cantidad)));
    inversion.updated = now;
    this._dirtyIds.add(inversion.id);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`${esRetiro ? 'Retiro' : 'Aporte'} registrado en inversión: ${inversion.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
    return movimiento;
  }

  // Elimina un movimiento de inversión revirtiendo su efecto en el valor actual
  // y borrando el movimiento de cuenta asociado (origen_id = movId).
  eliminarMovimientoInversion(movId, inversionId = undefined) {
    const mov = this.getById(movId);
    if (!mov || mov.type !== 'inversion_movimiento' || (inversionId && mov.parent_id !== inversionId)) {
      throw new Error('Movimiento de inversión no encontrado');
    }
    const inversion = this.getById(mov.parent_id);
    if (!inversion || inversion.type !== 'inversion') throw new Error('Inversión no encontrada');
    const movsCuenta = this.items.filter(i => i.type === 'cuenta_movimiento' && i.origen_id === mov.id);
    this._validarSaldoTrasQuitarIngresos(movsCuenta);
    const monto = redondear(Number(mov.monto) || 0);
    const actual = Number(inversion.monto) || 0;
    const now = Date.now();
    inversion.monto = mov.estado === 'retiro'
      ? redondear(actual + monto)
      : Math.max(0, redondear(actual - monto));
    inversion.updated = now;
    this._dirtyIds.add(inversion.id);
    const idx = this.items.findIndex(i => i.id === mov.id);
    if (idx !== -1) this.items.splice(idx, 1);
    this._encolarDelete(mov.id);
    this._borrarMovimientoPorOrigen(mov.id);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`Movimiento eliminado de inversión: ${inversion.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
    return inversion;
  }

  actualizarValorInversion(inversionId, nuevoValor, fecha = todayLocalStr()) {
    const inversion = this.getById(inversionId);
    if (!inversion || inversion.type !== 'inversion') throw new Error('Inversión no encontrada');
    const valor = redondear(Number(nuevoValor));
    if (!Number.isFinite(valor) || valor < 0) throw new Error('El valor debe ser mayor o igual a 0');
    const fechaVal = /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') ? fecha : todayLocalStr();
    const now = Date.now();

    inversion.monto = valor;
    inversion.updated = now;
    this._dirtyIds.add(inversion.id);
    this._upsertValoracionInversion(inversion, valor, fechaVal, now);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`Valor actualizado en inversión: ${inversion.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
    return inversion;
  }

  getAlarmas() {
    return this.items
      .filter(i => i.type === 'alarma')
      .sort((a, b) => (a.hora || '').localeCompare(b.hora || '') || (a.title || '').localeCompare(b.title || ''));
  }

  getPrestamos() {
    return this.items.filter(i => i.type === 'prestamo');
  }

  getPrestamoPagos(prestamoId) {
    return this.items
      .filter(i => i.type === 'prestamo_pago' && i.parent_id === prestamoId)
      .sort((a, b) => (a.fecha_inicio || '').localeCompare(b.fecha_inicio || ''));
  }

  // Crea un préstamo simple sin intereses. `direccion` es 'por_cobrar' (yo
  // presto: retiro de cuenta) o 'por_pagar' (yo pido: ingreso a cuenta).
  crearPrestamo({ title = '', content = '', tags = [], direccion = 'por_cobrar', monto = 0, fechaInicio, cuentaId = null } = {}) {
    const limpio = String(title || '').trim();
    if (!limpio) throw new Error('El título es obligatorio');
    if (direccion !== 'por_cobrar' && direccion !== 'por_pagar') throw new Error('La dirección del préstamo es inválida');
    const cantidad = redondear(Number(monto) || 0);
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('El monto debe ser mayor a 0');
    const esPorCobrar = direccion === 'por_cobrar';
    if (cuentaId) {
      const cuenta = this.getById(cuentaId);
      if (!cuenta || cuenta.type !== 'cuenta_banco') throw new Error('Cuenta de banco no encontrada');
      if (esPorCobrar) this._validarSaldoCuenta(cuentaId, cantidad);
    }
    const fecha = /^\d{4}-\d{2}-\d{2}$/.test(fechaInicio || '') ? fechaInicio : todayLocalStr();
    const now = Date.now();
    const tagsLimpias = (Array.isArray(tags) ? tags : String(tags || '').split(','))
      .map(t => String(t).trim()).filter(Boolean);

    const prestamo = createItem({
      type: 'prestamo',
      title: limpio,
      content,
      tags: tagsLimpias,
      monto: cantidad,
      fecha_inicio: fecha,
      estado: 'activo',
      periodicidad: direccion,
      priority: null,
    });
    prestamo.created = now;
    prestamo.updated = now;

    const items = [prestamo];
    if (cuentaId) {
      const tipoMov = esPorCobrar ? 'retiro' : 'ingreso';
      const movCuenta = createItem({
        type: 'cuenta_movimiento',
        title: `${esPorCobrar ? 'Préstamo otorgado' : 'Préstamo recibido'}: ${limpio}`,
        parent_id: cuentaId,
        monto: cantidad,
        fecha_inicio: fecha,
        estado: tipoMov,
        origen_id: prestamo.id,
        priority: null,
      });
      movCuenta.created = now;
      movCuenta.updated = now;
      items.push(movCuenta);
    }
    this.batchAdd(items);
    return prestamo;
  }

  _recalcularEstadoPrestamo(prestamoId, now = Date.now()) {
    const prestamo = this.getById(prestamoId);
    if (!prestamo || prestamo.type !== 'prestamo') return null;
    const calc = calcularSaldoPrestamo(prestamo, this.getPrestamoPagos(prestamoId));
    const nuevo = calc.liquidado ? 'liquidado' : 'activo';
    if (prestamo.estado !== nuevo) {
      prestamo.estado = nuevo;
      prestamo.updated = now;
      this._dirtyIds.add(prestamo.id);
    }
    return prestamo;
  }

  registrarPagoPrestamo(prestamoId, monto, fecha = todayLocalStr(), cuentaId = null, referencia = '') {
    const prestamo = this.getById(prestamoId);
    if (!prestamo || prestamo.type !== 'prestamo') throw new Error('Préstamo no encontrado');
    const cantidad = redondear(Number(monto) || 0);
    if (!Number.isFinite(cantidad) || cantidad <= 0) throw new Error('El monto debe ser mayor a 0');
    const pagos = this.getPrestamoPagos(prestamoId);
    const calc = calcularSaldoPrestamo(prestamo, pagos);
    if (cantidad > calc.saldoPendiente + 0.005) {
      throw new Error(`El abono de $${cantidad.toFixed(2)} supera el saldo pendiente de $${calc.saldoPendiente.toFixed(2)}`);
    }
    const esPorCobrar = esPrestamoPorCobrar(prestamo);
    const movInicial = this.getMovimientoPorOrigen(prestamo.id);
    const cuentaFinal = cuentaId || movInicial?.parent_id || null;
    if (cuentaFinal) {
      const cuenta = this.getById(cuentaFinal);
      if (!cuenta || cuenta.type !== 'cuenta_banco') throw new Error('Cuenta de banco no encontrada');
      if (!esPorCobrar) this._validarSaldoCuenta(cuentaFinal, cantidad);
    }
    const fechaMov = /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') ? fecha : todayLocalStr();
    const now = Date.now();
    const ref = String(referencia || '').trim();

    const pago = createItem({
      type: 'prestamo_pago',
      title: ref,
      parent_id: prestamo.id,
      monto: cantidad,
      fecha_inicio: fechaMov,
      estado: 'abono',
      priority: null,
    });
    pago.created = now;
    pago.updated = now;
    this.items.push(pago);
    this._dirtyIds.add(pago.id);

    if (cuentaFinal) {
      this._crearMovimientoCuenta(cuentaFinal, esPorCobrar ? 'ingreso' : 'retiro', cantidad, fechaMov, {
        referencia: `${esPorCobrar ? 'Cobro de préstamo' : 'Pago de préstamo'}: ${prestamo.title}`,
        origenId: pago.id,
      });
    }

    this._recalcularEstadoPrestamo(prestamo.id, now);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`${esPorCobrar ? 'Cobro' : 'Pago'} registrado en préstamo: ${prestamo.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
    return pago;
  }

  eliminarPagoPrestamo(pagoId) {
    const pago = this.getById(pagoId);
    if (!pago || pago.type !== 'prestamo_pago') throw new Error('Pago de préstamo no encontrado');
    const prestamo = this.getById(pago.parent_id);
    if (!prestamo || prestamo.type !== 'prestamo') throw new Error('Préstamo no encontrado');
    const movsCuenta = this.items.filter(i => i.type === 'cuenta_movimiento' && i.origen_id === pago.id);
    this._validarSaldoTrasQuitarIngresos(movsCuenta);
    const now = Date.now();
    const idx = this.items.findIndex(i => i.id === pago.id);
    if (idx !== -1) this.items.splice(idx, 1);
    this._encolarDelete(pago.id);
    this._borrarMovimientoPorOrigen(pago.id);
    this._recalcularEstadoPrestamo(prestamo.id, now);
    this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
    this.save();
    logEvent(`Pago eliminado de préstamo: ${prestamo.title}`, 'success');
    this._dispatchStatus();
    this.sync().catch(() => {});
    return prestamo;
  }

  _hijosGasto(parentId) {
    return hijosGasto(this, parentId);
  }

  // Monto de un gasto contando productos anidados. Delegado al helper único.
  _montoGasto(item) {
    return montoGastoArbol(this, item);
  }

  // Propaga el estado pagado/pendiente a los productos gasto descendientes.
  _cascadaEstadoGastos(parentId, estado, now) {
    for (const hijo of hijosGasto(this, parentId)) {
      let cambio = false;
      if (hijo.estado !== estado) {
        hijo.estado = estado;
        cambio = true;
      }
      if (estado === 'pagado' && hijo.fecha_fin) {
        hijo.fecha_fin = '';
        cambio = true;
      }
      if (cambio) {
        hijo.updated = now;
        this._dirtyIds.add(hijo.id);
      }
      this._cascadaEstadoGastos(hijo.id, estado, now);
    }
  }

  // Mantiene el monto del padre alineado con sus productos.
  // `forzarDerivado`: el padre perdió su último producto; su monto baja a lo
  // propio (o 0) en vez de conservar el agregado anterior.
  // `silencioso`: recalcula sin bumpear `updated` ni ensuciar para sync
  // (se usa al mezclar cambios de otro dispositivo).
  // `vistos` evita ciclos si el padre es a su vez producto de otro gasto.
  recalcGastoParent(parentId, { forzarDerivado = false, silencioso = false, vistos = new Set() } = {}) {
    if (!parentId || vistos.has(parentId)) return;
    const padre = this.getById(parentId);
    if (!padre || padre.type !== 'gasto') return;
    vistos.add(parentId);
    const hijos = this._hijosGasto(parentId);
    // Un solo resolvedor: el mismo que usan los totales (profundidad completa).
    const nuevo = hijos.length > 0
      ? this._montoGasto(padre)
      : (forzarDerivado ? propioGasto(padre) : importeGasto(padre));
    if (Math.abs((padre.monto || 0) - nuevo) >= 0.005) {
      padre.monto = nuevo;
      // En modo silencioso solo se corrige la copia local: el monto es
      // derivable en cada cliente y marcarlo dirty sin `updated` dejaría
      // una escritura invisible (el upsert de finanza no tiene guardia).
      if (!silencioso) {
        padre.updated = Date.now();
        this._dirtyIds.add(padre.id);
        this._pendingCount = this._dirtyIds.size + this._pendingDeletes.length;
      }
    }
    // Si el gasto raíz está pagado, su retiro de cuenta debe reflejar el nuevo monto.
    if (!silencioso && padre.estado === 'pagado' && !this._isGastoChild(padre)) {
      this._resincronizarMovimientoGasto(padre);
    }
    // Si el padre es producto de otro gasto, su abuelo también cambia.
    if (padre.parent_id) this.recalcGastoParent(padre.parent_id, { silencioso, vistos });
  }

  getTotalesMes() {
    const now = new Date();
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    const monthEnd = formatDateInput(new Date(now.getFullYear(), now.getMonth() + 1, 0));
    const gastosMes = this.items.filter(i =>
      i.type === 'gasto' && !this._isGastoChild(i) && i.fecha_inicio >= monthStart && i.fecha_inicio <= monthEnd
    );
    const totalGastos = gastosMes.reduce((s, i) => s + this._montoGasto(i), 0);
    const suscripciones = this.items.filter(i => i.type === 'suscripcion' && i.estado === 'activa');
    const totalSusc = suscripciones.reduce((s, i) => s + (i.monto || 0), 0);
    const ahorros = this.items.filter(i => i.type === 'ahorro');
    const totalAhorrado = ahorros.reduce((s, i) => s + (i.acumulado || 0), 0);

    const dPrev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const mesAnt = `${dPrev.getFullYear()}-${String(dPrev.getMonth() + 1).padStart(2, '0')}-01`;
    const dPrevEnd = new Date(now.getFullYear(), now.getMonth(), 0);
    const mesAntFin = formatDateInput(dPrevEnd);
    const gastosMesAnt = this.items.filter(i =>
      i.type === 'gasto' && !this._isGastoChild(i) && i.fecha_inicio >= mesAnt && i.fecha_inicio <= mesAntFin
    );
    const totalAnt = gastosMesAnt.reduce((s, i) => s + this._montoGasto(i), 0);
    const diff = totalAnt > 0 ? Math.round((totalGastos - totalAnt) / totalAnt * 100) : 0;

    return { totalGastos, totalSusc, totalAhorrado, diff };
  }

  getNextPrioritySibling(parentId) {
    const siblings = this.getChildren(parentId).filter(i => i.type === 'task');
    if (siblings.length === 0) return null;
    return siblings.reduce((a, b) => (a.priority ?? 2) < (b.priority ?? 2) ? a : b);
  }

  seed() {
    const batch = [];
    const add = (data) => {
      const item = createItem(data);
      batch.push(item);
      return item.id;
    };

    const carpetaDesarrollo = add({ type: 'carpeta', title: 'Desarrollo', content: 'Tareas y notas de desarrollo del proyecto', tags: ['dev'] });
    const carpetaDiseno = add({ type: 'carpeta', title: 'Diseño UI', content: 'Todo lo relacionado a diseño de interfaz', tags: ['diseño', 'ui'] });

    const root1 = add({ type: 'task', title: 'Lanzar MVP', content: 'Plan de lanzamiento de la versión inicial', parent_id: carpetaDesarrollo, priority: 1, fecha_inicio: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 10), estado: 'en_curso', tags: ['meta'] });
    const sub1 = add({ type: 'task', title: 'Diseñar sistema de tareas', content: 'Definir modelo unificado Item con type task/note/event', parent_id: root1, priority: 1, fecha_inicio: new Date(Date.now() + 86400000).toISOString().slice(0, 10), fecha_fin: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), estado: 'en_curso', tags: ['diseño'] });
    add({ type: 'task', title: 'Implementar treeview', content: 'Componente de árbol expandible con drag & drop', parent_id: sub1, priority: 1, fecha_inicio: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10), estado: 'pendiente', tags: ['dev'] });
    add({ type: 'task', title: 'Crear store persistente', content: 'LocalStorage + CRUD completo', parent_id: sub1, priority: 2, estado: 'pendiente', tags: ['dev'] });
    add({ type: 'task', title: 'Estilos CSS modernos', content: 'Variables, layout responsivo, animaciones', parent_id: carpetaDiseno, priority: 3, estado: 'completada', tags: ['diseño'] });
    add({ type: 'task', title: 'Escribir tests', content: 'Cubrir casos de uso principales', parent_id: root1, priority: 2, estado: 'pendiente', tags: ['qa'] });

    add({ type: 'note', title: 'Ideas del modelo unificado', content: '# Modelo Unificado\n\nUn solo tipo `Item` con `type` para task/note/event.\n\n- **parent_id** define jerarquía y prerequisitos\n- **tags** para relaciones transversales\n- fechas solo para task/event', parent_id: null, tags: ['diseño', 'core'] });
    add({ type: 'note', title: 'Referencias de diseño UI', content: 'Inspiración: Things 3, Notion, Linear.\n\n- Clean, minimal\n- Prioridad con colores\n- Treeview con indentación clara', parent_id: carpetaDiseno, tags: ['diseño', 'ui'] });
    add({ type: 'note', title: 'Notas de la reunión', content: '## Sprint Planning\n\n- Definir modelo unificado\n- Implementar CRUD\n- Diseñar timeline\n\n### Pendientes\nRevisar drag & drop', parent_id: null, tags: ['reunión'] });

    add({ type: 'event', title: 'Review semanal', content: 'Revisar progreso del proyecto y ajustar prioridades', parent_id: null, priority: 1, fecha_inicio: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10), tags: ['ritual'] });
    add({ type: 'event', title: 'Demo con el equipo', content: 'Mostrar avances del MVP', parent_id: null, priority: 2, fecha_inicio: new Date(Date.now() + 10 * 86400000).toISOString().slice(0, 10), tags: ['ritual'] });

    const hoy = new Date();
    const mesStr = (d) => formatDateInput(d);
    add({ type: 'suscripcion', title: 'Netflix', content: 'Plan Premium 4K', monto: 199, periodicidad: 'mensual', fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 15)), tags: ['entretenimiento'], estado: 'activa' });
    const intDate = new Date();
    intDate.setDate(intDate.getDate() - 5);
    add({ type: 'suscripcion', title: 'Internet TotalPlay', content: '300mb fibra óptica', monto: 899, periodicidad: 'mensual', fecha_inicio: mesStr(intDate), tags: ['servicios'], estado: 'activa' });
    add({ type: 'suscripcion', title: 'Seguro auto', content: 'Seguro cobertura amplia', monto: 2400, periodicidad: 'bimestral', fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth() + 1, 1)), tags: ['seguros'], estado: 'activa' });
    const superId = add({ type: 'gasto', title: 'Supermercado Soriana', content: 'Despensa quincenal', monto: 250.70, fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 5)), tags: ['alimentacion'] });
    add({ type: 'gasto', title: 'Leche', content: '', monto: 51, fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 5)), parent_id: superId, tags: ['alimentacion'], cantidad: 2, precio_unitario: 25.50 });
    add({ type: 'gasto', title: 'Pan Bimbo', content: '', monto: 45, fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 5)), parent_id: superId, tags: ['alimentacion'], cantidad: 1, precio_unitario: 45 });
    add({ type: 'gasto', title: 'Arroz', content: '', monto: 56.70, fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 5)), parent_id: superId, tags: ['alimentacion'], cantidad: 3, precio_unitario: 18.90 });
    add({ type: 'gasto', title: 'Huevos', content: '', monto: 64, fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 5)), parent_id: superId, tags: ['alimentacion'], cantidad: 2, precio_unitario: 32 });
    add({ type: 'gasto', title: 'Gasolina', content: 'Tanque lleno', monto: 850, fecha_inicio: mesStr(new Date(hoy.getFullYear(), hoy.getMonth(), 3)), tags: ['transporte'] });
    add({ type: 'ahorro', title: 'Fondo de emergencia', content: 'Meta $50,000 para imprevistos', monto: 50000, meta: 50000, acumulado: 8500, tags: ['meta'] });
    add({ type: 'ahorro', title: 'Viaje fin de año', content: 'Ahorro para vacaciones diciembre', monto: 15000, meta: 15000, acumulado: 3200, tags: ['personal'] });

    this.items.push(...batch);
    this._pendingCount += batch.length;
    this.save();
    this._dispatchStatus();
  }
}
