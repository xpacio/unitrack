import { Store } from './store.js';
import { Auth } from './auth.js';
import { TaskView } from './views/taskView.js';
import { esc, escAttr, montoGastoArbol, getTypeIcon, esElementoArchivado } from './helpers.js';
import * as clipboard from './clipboard.js';
import { initAuthUI } from './authUI.js';
import { logEvent } from './logger.js';
import { setCsrfTokenProvider, iniciarCola } from './ocrQueue.js';
import { prellenarGastoDesdeOcr } from './components/ocrGasto.js';
import { inicializarAlarmas } from './alarmas.js';

const auth = new Auth();
let store = null;

function onSave() {
  currentView?.render();
}

let form = null;
let formPromise = null;
const lazyForm = {
  currentType: 'task',
  parentId: null,
  open(data = null) {
    ensureForm()
      .then((formInstance) => {
        formInstance.currentType = lazyForm.currentType;
        formInstance.parentId = lazyForm.parentId;
        formInstance.open(data);
      })
      .catch(() => {});
  },
};

function abrirFormularioGastoOcr(prefill) {
  lazyForm.currentType = 'gasto';
  lazyForm.parentId = null;
  lazyForm.open(prefill);
}

window.addEventListener('ocr-resultado', (event) => {
  abrirFormularioGastoOcr(prellenarGastoDesdeOcr(event.detail));
});

window.addEventListener('ocr-manual', (event) => {
  abrirFormularioGastoOcr(event.detail || { type: 'gasto', estado: 'pendiente' });
});

const VIEW_LOADERS = {
  notes: { load: () => import('./views/noteView.js'), exportName: 'NoteView' },
  timeline: { load: () => import('./views/timelineView.js'), exportName: 'TimelineView' },
  finanzas: { load: () => import('./views/finanzaView.js'), exportName: 'FinanzaView' },
  alarmas: { load: () => import('./views/alarmView.js'), exportName: 'AlarmView' },
  asistencias: { load: () => import('./views/asistencia/asistenciaView.js'), exportName: 'AsistenciaView' },
};
const viewPromises = {};
let viewSwitchToken = 0;

function ensureForm() {
  if (form) return Promise.resolve(form);
  if (!formPromise) {
    formPromise = import('./components/itemForm.js')
      .then(({ ItemForm }) => {
        form = new ItemForm(store, onSave);
        return form;
      })
      .catch((err) => {
        formPromise = null;
        logEvent('No se pudo cargar el formulario.', 'error', 'form-load-error');
        throw err;
      });
  }
  return formPromise;
}

async function ensureView(view) {
  if (views[view]) return views[view];
  if (view === 'tasks' || !VIEW_LOADERS[view]) return null;
  if (!viewPromises[view]) {
    const config = VIEW_LOADERS[view];
    viewPromises[view] = config.load()
      .then((module) => {
        const ViewClass = module[config.exportName];
        if (!ViewClass) throw new Error(`Vista no disponible: ${view}`);
        if (!views[view]) views[view] = new ViewClass(store, lazyForm, showTagResults);
        return views[view];
      })
      .catch((err) => {
        viewPromises[view] = null;
        throw err;
      });
  }
  return viewPromises[view];
}

function prefetchModules() {
  const importAll = () => {
    import('./components/itemForm.js').catch(() => {});
    for (const config of Object.values(VIEW_LOADERS)) config.load().catch(() => {});
  };
  if (typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(importAll, { timeout: 2500 });
  } else {
    setTimeout(importAll, 1200);
  }
}

let currentView = null;
const views = {};
const logListEl = document.getElementById('log-list');
const logSummaryEl = document.getElementById('log-summary');
const logOnlyErrorsEl = document.getElementById('log-only-errors');
const modalLogEl = document.getElementById('modal-log');
const userErrorBadgeEl = document.getElementById('user-error-badge');
const btnLogErrorCountEl = document.getElementById('btn-log-error-count');
const logEntries = [];
const LOG_LIMIT = 200;
let lastLogGroup = null;
let brandState = 'idle';
let brandSuccessTimer = null;
let lastBrandStatus = { syncing: false, online: navigator.onLine, pendingCount: 0 };
let lastSyncStartedAttempt = -1;
let lastSyncFinishedAttempt = -1;

function getLogErrorCount() {
  return logEntries.reduce((total, entry) => total + (entry.type === 'error' ? entry.count : 0), 0);
}

function getLogIcon(type) {
  if (type === 'error') return '✕';
  if (type === 'success') return '✓';
  if (type === 'warning') return '!';
  return '›';
}

function formatLogTime(time) {
  return new Date(time).toLocaleTimeString('es-MX', { hour12: false });
}

function logEntryText(entry) {
  return entry.count > 1 ? `${entry.message} ×${entry.count}` : entry.message;
}

function renderLogIndicators() {
  const errors = getLogErrorCount();
  if (userErrorBadgeEl) {
    userErrorBadgeEl.textContent = errors > 99 ? '99+' : String(errors);
    userErrorBadgeEl.classList.toggle('hidden', errors === 0);
  }
  if (btnLogErrorCountEl) {
    btnLogErrorCountEl.textContent = errors > 99 ? '99+' : String(errors);
    btnLogErrorCountEl.classList.toggle('hidden', errors === 0);
  }
  const userBtn = document.getElementById('btn-user');
  if (userBtn) {
    userBtn.title = errors > 0
      ? `Usuario (${errors} error${errors !== 1 ? 'es' : ''} en el log)`
      : 'Usuario';
  }
  if (logSummaryEl) {
    const total = logEntries.reduce((sum, entry) => sum + entry.count, 0);
    logSummaryEl.textContent = `${total} evento${total !== 1 ? 's' : ''} · ${errors} error${errors !== 1 ? 'es' : ''}`;
  }
}

function renderLogList() {
  if (!logListEl) return;
  const onlyErrors = !!logOnlyErrorsEl?.checked;
  const visible = [...logEntries].reverse().filter(entry => !onlyErrors || entry.type === 'error');
  if (!visible.length) {
    logListEl.innerHTML = `<div class="log-empty">${onlyErrors ? 'Sin errores registrados.' : 'Aún no hay actividad registrada.'}</div>`;
    return;
  }
  logListEl.innerHTML = visible.map(entry => `
    <div class="log-row log-row--${entry.type}">
      <span class="log-time">${formatLogTime(entry.time)}</span>
      <span class="log-icon" aria-hidden="true">${getLogIcon(entry.type)}</span>
      <span class="log-message">${esc(logEntryText(entry))}</span>
    </div>`).join('');
}

function renderLogUI() {
  renderLogIndicators();
  renderLogList();
}

function showBrandSuccess() {
  clearTimeout(brandSuccessTimer);
  brandState = 'success';
  updateBrandStatus(lastBrandStatus);
  brandSuccessTimer = setTimeout(() => {
    brandSuccessTimer = null;
    if (brandState === 'success') brandState = 'idle';
    updateBrandStatus(lastBrandStatus);
  }, 1600);
}

function showBrandError() {
  clearTimeout(brandSuccessTimer);
  brandSuccessTimer = null;
  brandState = 'error';
  updateBrandStatus(lastBrandStatus);
}

function resetBrandState() {
  clearTimeout(brandSuccessTimer);
  brandSuccessTimer = null;
  brandState = 'idle';
  updateBrandStatus(lastBrandStatus);
}

function addLog(message, type = 'info', groupKey = null) {
  if (!message) return;
  const normalizedType = ['success', 'error', 'warning'].includes(type) ? type : 'info';
  if (groupKey && lastLogGroup?.key === groupKey) {
    const grouped = lastLogGroup.entry;
    if (grouped.type === normalizedType && grouped.message === message) {
      grouped.count++;
      grouped.time = Date.now();
      if (normalizedType === 'error') showBrandError();
      else if (normalizedType === 'success') showBrandSuccess();
      renderLogUI();
      return;
    }
  }
  const entry = { time: Date.now(), message, type: normalizedType, groupKey, count: 1 };
  logEntries.push(entry);
  if (logEntries.length > LOG_LIMIT) logEntries.splice(0, logEntries.length - LOG_LIMIT);
  lastLogGroup = groupKey ? { key: groupKey, entry } : null;
  if (normalizedType === 'error') showBrandError();
  else if (normalizedType === 'success') showBrandSuccess();
  renderLogUI();
}

function clearLog() {
  logEntries.length = 0;
  lastLogGroup = null;
  resetBrandState();
  renderLogUI();
}

function setupLogUI() {
  renderLogUI();
  document.getElementById('btn-open-log')?.addEventListener('click', () => {
    document.getElementById('modal-user')?.classList.remove('open');
    modalLogEl?.classList.add('open');
    renderLogUI();
  });
  document.getElementById('modal-log-close')?.addEventListener('click', () => {
    modalLogEl?.classList.remove('open');
  });
  modalLogEl?.addEventListener('click', (event) => {
    if (event.target === modalLogEl) modalLogEl.classList.remove('open');
  });
  logOnlyErrorsEl?.addEventListener('change', renderLogList);
  document.getElementById('btn-log-clear')?.addEventListener('click', clearLog);
}

window.addEventListener('app-log', (event) => {
  const { message, type, groupKey } = event.detail || {};
  addLog(message, type, groupKey);
});

window.addEventListener('error', (event) => {
  if (event.message) addLog(`Error inesperado: ${event.message}`, 'error', 'unexpected-error');
});

window.addEventListener('unhandledrejection', (event) => {
  const reason = event.reason?.message || event.reason || 'promesa rechazada';
  addLog(`Error inesperado: ${reason}`, 'error', 'unhandled-rejection');
});

function shouldAnnounceSyncResult(status) {
  if (status.syncAuto && status.syncResult === 'success' && status.pendingCount === 0) return false;
  return status.syncResult === 'error' || status.syncRelevant || (status.syncResult === 'offline' && status.pendingCount > 0) || (status.syncInitial && status.syncResult !== 'success');
}

window.addEventListener('local-save-status-changed', (event) => {
  const state = event.detail?.state;
  if (state === 'saving') addLog('Guardando cambios…', 'info');
  else if (state === 'success') addLog('Cambios guardados en este dispositivo.', 'success');
  else if (state === 'error') addLog('Error al guardar en este dispositivo.', 'error', 'local-save-error');
});

window.addEventListener('sync-status-changed', (event) => {
  const status = event.detail;
  updateBrandStatus(status);

  if (status.syncing && status.syncAttempt !== lastSyncStartedAttempt) {
    lastSyncStartedAttempt = status.syncAttempt;
    if (status.syncRelevant && !status.syncAuto) addLog('Sincronizando…', 'info');
  }

  if (!status.syncing && status.syncResult && status.syncAttempt !== lastSyncFinishedAttempt) {
    lastSyncFinishedAttempt = status.syncAttempt;
    const shouldAnnounce = shouldAnnounceSyncResult(status);
    if (shouldAnnounce) {
      if (status.syncResult === 'success' && status.pendingCount > 0) addLog('Sincronización parcial; quedan cambios pendientes.', 'warning', 'sync-partial');
      else if (status.syncResult === 'success') addLog('Cambios sincronizados.', 'success');
      else if (status.syncResult === 'error') addLog('Error al sincronizar; inténtalo de nuevo.', 'error', 'sync-error');
      else if (status.syncResult === 'offline' && status.pendingCount > 0) addLog('Sin conexión; cambios pendientes.', 'warning', 'sync-offline');
      else if (status.syncResult === 'offline' && status.syncInitial) addLog('Sin conexión; no se completó la sincronización inicial.', 'warning', 'sync-offline');
    } else if (status.syncResult === 'success' && brandState === 'error') {
      showBrandSuccess();
    }
  }

  if (!status.syncing && currentView) currentView.render();
});

async function initApp() {
  setBootStage(1);
  logEvent('Preparando datos locales…', 'info');
  store = new Store({ noSeed: true, getCsrfToken: () => auth.getCsrfToken() });
  store.asegurarCarpetasCanonicas();
  inicializarAlarmas(store);
  setCsrfTokenProvider(() => auth.getCsrfToken());
  logEvent('Espacio local listo.', 'success');
  clipboard.init(store);

  setBootStage(2);
  views.tasks = new TaskView(store, lazyForm, showTagResults);
  currentView = views.tasks;
  iniciarCola();

  document.querySelectorAll('.nav-btn, .bottom-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => switchView(btn.dataset.view));
  });

  const viewDefaultType = { tasks: 'task', notes: 'note', timeline: 'event', finanzas: 'gasto', alarmas: 'alarma' };
  document.getElementById('btn-add').addEventListener('click', () => {
    lazyForm.currentType = viewDefaultType[getActiveView()] || 'task';
    lazyForm.parentId = null;
    lazyForm.open(null);
  });

  document.getElementById('btn-search')?.addEventListener('click', showGlobalSearch);

  document.getElementById('search-back-btn')?.addEventListener('click', closeGlobalSearch);

  document.getElementById('global-search-input')?.addEventListener('input', (e) => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      const q = e.target.value.trim();
      if (!searchState.active) return;
      const viewSearch = document.getElementById('view-search');
      if (!viewSearch || viewSearch.classList.contains('hidden')) return;
      searchState.query = q;
      searchState.scrollTop = 0;
      viewSearch.scrollTop = 0;
      if (!q) {
        searchState.viewedIds.clear();
        document.getElementById('search-results').innerHTML = '';
        return;
      }
      renderSearchResults(q);
    }, 200);
  });

  const searchContainer = document.getElementById('view-search');
  searchContainer?.addEventListener('scroll', () => {
    if (searchState.active && !searchContainer.classList.contains('hidden')) {
      searchState.scrollTop = searchContainer.scrollTop;
    }
  });

  document.getElementById('panel-close').addEventListener('click', () => {
    document.getElementById('detail-panel').classList.remove('open');
  });

  document.getElementById('modal-md-close').addEventListener('click', () => {
    document.getElementById('modal-md').classList.remove('open');
  });
  document.getElementById('modal-md').addEventListener('click', (e) => {
    if (e.target === document.getElementById('modal-md')) {
      document.getElementById('modal-md').classList.remove('open');
    }
  });

  document.getElementById('tag-results').addEventListener('click', async (e) => {
    const item = e.target.closest('[data-item-id]');
    if (item) {
      const id = item.dataset.itemId;
      const data = store.getById(id);
      if (!data) return;
      const viewMap = {
        task: 'tasks', note: 'notes', event: 'timeline', carpeta: 'tasks', alarma: 'alarmas',
        suscripcion: 'finanzas', gasto: 'finanzas', ahorro: 'finanzas', inversion: 'finanzas', cuenta_banco: 'finanzas', prestamo: 'finanzas'
      };
      const view = viewMap[data.type] || 'tasks';
      const targetView = await switchView(view);
      if (targetView) targetView.openDetail?.(data);
    }
  });

  initDisplayMode();
  updateBrandStatus(store.getSyncStatus());

  currentView.render();
  setBootStage(3);
  prefetchModules();
}

const BOOT_STEP_LABELS = ['Verificando sesión', 'Preparando datos locales', 'Preparando la vista', 'Listo'];
function setBootStage(step) {
  const line = document.getElementById('boot-line');
  if (!line) return;
  const done = step >= 4;
  line.hidden = done;
  line.setAttribute('aria-label', done ? 'Listo' : (BOOT_STEP_LABELS[step] || 'Cargando UniTrack'));
}

function showApp() {
  setBootStage(4);
  document.getElementById('view-auth').classList.add('hidden');
  document.getElementById('view-reset-pw').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
}

function showAuth() {
  setBootStage(4);
  clearSearchSession();
  document.getElementById('app').classList.add('hidden');
  document.getElementById('view-auth').classList.remove('hidden');
  document.getElementById('view-reset-pw').classList.add('hidden');
}

function showResetPw() {
  setBootStage(4);
  document.getElementById('app').classList.add('hidden');
  document.getElementById('view-auth').classList.add('hidden');
  document.getElementById('view-reset-pw').classList.remove('hidden');
}

function getActiveView() {
  const active = document.querySelector('.nav-btn.active');
  return active?.dataset.view || 'tasks';
}

async function switchView(view) {
  const targetContainer = document.getElementById(`view-${view}`);
  if (!targetContainer) return null;
  const token = ++viewSwitchToken;
  const needsLoad = !views[view];
  const tagResults = document.getElementById('tag-results');

  document.querySelectorAll('.nav-btn, .bottom-nav-btn').forEach(b => b.classList.remove('active'));
  document.querySelector(`.nav-btn[data-view="${view}"]`)?.classList.add('active');
  document.querySelector(`.bottom-nav-btn[data-view="${view}"]`)?.classList.add('active');
  document.querySelectorAll('.view-container').forEach(c => c.classList.add('hidden'));
  targetContainer.classList.remove('hidden');
  document.getElementById('detail-panel')?.classList.remove('open');
  if (tagResults && tagResults !== targetContainer) tagResults.classList.add('hidden');
  if (needsLoad) {
    targetContainer.innerHTML = '<div class="view-loading" role="status">Cargando vista…</div>';
  }

  let viewObj;
  try {
    viewObj = await ensureView(view);
  } catch (err) {
    console.error('Error al cargar vista:', err);
    if (token === viewSwitchToken) {
      targetContainer.innerHTML = '<p class="view-load-error" role="alert">No se pudo cargar la vista.</p>';
      logEvent('No se pudo cargar la vista.', 'error', 'view-load-error');
    }
    return null;
  }
  if (token !== viewSwitchToken || !viewObj) return null;

  currentView?.setActive?.(false);
  currentView = viewObj;
  currentView.setActive?.(true);
  currentView.render();
  return viewObj;
}

const searchState = {
  active: false,
  query: '',
  lastView: 'tasks',
  viewedIds: new Set(),
  scrollTop: 0,
};
let searchTimeout = null;

function clearSearchSession() {
  clearTimeout(searchTimeout);
  searchTimeout = null;
  searchState.active = false;
  searchState.query = '';
  searchState.viewedIds.clear();
  searchState.scrollTop = 0;
  const input = document.getElementById('global-search-input');
  const results = document.getElementById('search-results');
  const container = document.getElementById('view-search');
  if (input) input.value = '';
  if (results) results.innerHTML = '';
  if (container) container.scrollTop = 0;
}

function showGlobalSearch() {
  const container = document.getElementById('view-search');
  const input = document.getElementById('global-search-input');
  if (!container || !input) return;
  clearTimeout(searchTimeout);
  searchTimeout = null;

  document.querySelectorAll('.view-container').forEach(c => c.classList.add('hidden'));
  container.classList.remove('hidden');
  document.getElementById('detail-panel').classList.remove('open');

  if (searchState.active) {
    if (input.value !== searchState.query) input.value = searchState.query;
    if (searchState.query) renderSearchResults(searchState.query);
    else document.getElementById('search-results').innerHTML = '';
    const restoreScroll = () => { container.scrollTop = searchState.scrollTop; };
    restoreScroll();
    requestAnimationFrame(restoreScroll);
    return;
  }

  searchState.active = true;
  searchState.query = '';
  searchState.lastView = getActiveView();
  searchState.viewedIds.clear();
  searchState.scrollTop = 0;

  input.value = '';
  document.getElementById('search-results').innerHTML = '';
  container.scrollTop = 0;
  setTimeout(() => input.focus(), 100);
}

function closeGlobalSearch() {
  if (!searchState.active) return;
  const view = searchState.lastView || 'tasks';
  clearSearchSession();
  switchView(view);
}

function renderSearchResults(q) {
  searchState.query = q;
  const results = store.search(q);
  if (!results.length) {
    document.getElementById('search-results').innerHTML = '<p style="color:var(--text-muted);text-align:center;padding:40px;">Sin resultados</p>';
    return;
  }

  const typeLabels = {
    carpeta: 'Carpetas', alarma: 'Alarmas', task: 'Tareas', note: 'Notas', event: 'Eventos',
    suscripcion: 'Suscripciones', gasto: 'Gastos', ahorro: 'Ahorros', inversion: 'Inversiones', cuenta_banco: 'Cuentas de banco', prestamo: 'Préstamos'
  };
  const typeOrder = ['carpeta', 'alarma', 'task', 'note', 'event', 'suscripcion', 'gasto', 'ahorro', 'inversion', 'cuenta_banco', 'prestamo'];

  const grouped = {};
  for (const item of results) {
    if (!grouped[item.type]) grouped[item.type] = [];
    grouped[item.type].push(item);
  }

  let html = '';
  for (const type of typeOrder) {
    const items = grouped[type];
    if (!items) continue;
    html += `<div style="margin-bottom:20px;">
      <h3 style="font-size:13px;font-weight:600;color:var(--text-secondary);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:8px;">${typeLabels[type] || type} (${items.length})</h3>`;
    for (const item of items) {
      const preview = (item.content || '').replace(/[#*`\[\]]/g, '').trim().slice(0, 80);
      const monto = item.type === 'gasto'
        ? montoGastoArbol(store, item)
        : (item.monto || 0);
      const viewedMark = searchState.viewedIds.has(item.id)
        ? '<span class="search-viewed-mark" title="Ya abierto" aria-label="Visto" style="color:var(--primary);font-weight:700;">*</span> '
        : '';
      const priorityClass = item.priority ? ` p-${item.priority}` : '';
      const typeIcon = getTypeIcon(item.type);
      const archivedMark = esElementoArchivado(item) ? ' <span class="archive-badge">Archivado</span>' : '';
      html += `<div class="search-result-item" data-item-id="${item.id}">
        ${typeIcon ? `<span class="tree-type-icon${priorityClass}">${typeIcon}</span>` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-weight:500;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${viewedMark}${esc(item.title)}${archivedMark}</div>
          ${preview ? `<div style="font-size:12px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(preview)}</div>` : ''}
        </div>
        ${monto ? `<span style="font-size:13px;font-weight:600;flex-shrink:0;">$${Number(monto).toLocaleString('es-MX',{minimumFractionDigits:2})}</span>` : ''}
      </div>`;
    }
    html += `</div>`;
  }
  document.getElementById('search-results').innerHTML = html;

  document.querySelectorAll('.search-result-item').forEach(el => {
    el.addEventListener('click', async () => {
      const id = el.dataset.itemId;
      const item = store.getById(id);
      if (!item) return;
      clearTimeout(searchTimeout);
      searchTimeout = null;

      const container = document.getElementById('view-search');
      searchState.active = true;
      searchState.query = q;
      searchState.viewedIds.add(item.id);
      searchState.scrollTop = container?.scrollTop || 0;

      const viewMap = {
        task: 'tasks', note: 'notes', event: 'timeline', carpeta: 'tasks', alarma: 'alarmas',
        suscripcion: 'finanzas', gasto: 'finanzas', ahorro: 'finanzas', inversion: 'finanzas', cuenta_banco: 'finanzas', prestamo: 'finanzas'
      };
      const view = viewMap[item.type] || 'tasks';

      container?.classList.add('hidden');
      const targetView = await switchView(view);
      if (targetView && typeof targetView.openDetail === 'function') {
        targetView.openDetail(item);
      }
    });
  });
}

function showTagResults(tag) {
  const items = store.getByTag(tag);
  const container = document.getElementById('tag-results');

  container.innerHTML = `
    <div style="max-width:560px;margin:0 auto;">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;">
        <button class="btn btn-secondary" id="tag-back-btn" style="font-size:12px;">← Volver</button>
        <h2 style="font-size:16px;font-weight:600;">Tag: <span class="tag">${esc(tag)}</span></h2>
        <span style="font-size:12px;color:var(--text-secondary);">${items.length} resultado${items.length !== 1 ? 's' : ''}</span>
      </div>
      ${items.length === 0
        ? '<p style="color:var(--text-muted);text-align:center;padding:40px;">Sin resultados</p>'
        : items.map(item => renderTagResult(item)).join('')}
    </div>
  `;

  container.querySelector('#tag-back-btn')?.addEventListener('click', () => {
    container.classList.add('hidden');
    const active = getActiveView();
    document.getElementById(`view-${active}`).classList.remove('hidden');
    currentView.render();
  });

  document.querySelectorAll('.view-container').forEach(c => c.classList.add('hidden'));
  container.classList.remove('hidden');

  function renderTagResult(item) {
    const preview = (item.content || '').replace(/[#*`\[\]]/g, '').trim().slice(0, 100);
    const priorityClass = item.priority ? ` p-${item.priority}` : '';
    const typeIcon = getTypeIcon(item.type);
    const archivedMark = esElementoArchivado(item) ? ' <span class="archive-badge">Archivado</span>' : '';
    return `
      <div class="tag-result-item" data-item-id="${item.id}">
        ${typeIcon ? `<span class="tree-type-icon${priorityClass}">${typeIcon}</span>` : ''}
        <div style="flex:1;min-width:0;">
          <div style="font-weight:500;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(item.title)}${archivedMark}</div>
          ${preview ? `<div style="font-size:12px;color:var(--text-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${esc(preview)}</div>` : ''}
        </div>
      </div>
    `;
  }

}

function updateBrandStatus(status) {
  if (!status) status = lastBrandStatus;
  lastBrandStatus = status;
  const brand = document.getElementById('brand');
  const badge = document.getElementById('brand-badge');
  if (!brand) return;

  brand.className = 'brand';
  if (badge) badge.classList.add('hidden');

  if (brandState === 'error') {
    brand.classList.add('brand-error');
  } else if (brandState === 'success') {
    brand.classList.add('brand-success');
  } else if (status.syncing) {
    brand.classList.add('status-syncing');
  } else if (!status.online) {
    brand.classList.add('status-offline');
  }

  if (badge && status.pendingCount > 0) {
    badge.textContent = status.pendingCount;
    badge.classList.remove('hidden');
  }

  let title = status.syncing ? 'Sincronizando…'
    : !status.online ? 'Sin conexión'
    : status.pendingCount > 0 ? `${status.pendingCount} cambio${status.pendingCount !== 1 ? 's' : ''} pendiente${status.pendingCount !== 1 ? 's' : ''}`
    : 'Todo sincronizado';
  if (brandState === 'error') title = `Error reciente · ${title}`;
  brand.title = title;
}

function initDisplayMode() {
  const saved = localStorage.getItem('unitrack_mode');
  if (saved === 'mobile' || saved === 'desktop') {
    applyModeInternal(saved);
  } else {
    const auto = window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
    applyModeInternal(auto);
  }
}

function applyModeInternal(mode) {
  const isMobile = mode === 'mobile';
  document.body.classList.toggle('mode-mobile', isMobile);
  if (currentView && typeof currentView.render === 'function') {
    currentView.render();
  }
}

window.matchMedia('(max-width: 640px)').addEventListener('change', (e) => {
  if (!localStorage.getItem('unitrack_mode')) {
    applyModeInternal(e.matches ? 'mobile' : 'desktop');
  }
});

function initUserModalSettings() {
  const savedMode = localStorage.getItem('unitrack_mode');
  const displayMode = savedMode === 'mobile' || savedMode === 'desktop' ? savedMode : 'auto';
  const dm = document.querySelector('input[name="display-mode"][value="' + displayMode + '"]');
  if (dm) dm.checked = true;
}

function setDisplayMode(mode) {
  if (mode === 'auto') {
    localStorage.removeItem('unitrack_mode');
    const auto = window.matchMedia('(max-width: 640px)').matches ? 'mobile' : 'desktop';
    applyModeInternal(auto);
  } else {
    localStorage.setItem('unitrack_mode', mode);
    applyModeInternal(mode);
  }
}

document.querySelectorAll('input[name="display-mode"]').forEach(el => {
  el.addEventListener('change', (e) => {
    if (e.target.checked) setDisplayMode(e.target.value);
  });
});

function initAppRef() {
  const app = {
    store,
    showAuth,
    onAuthenticated,
    resetApp,
    initUserModalSettings,
  };
  initAuthUI(auth, app);
}

async function onAuthenticated() {
  if (store) {
    store.clear();
  }
  localStorage.removeItem('unified_items');
  if (!store) {
    document.getElementById('view-auth')?.classList.add('hidden');
    document.getElementById('app')?.classList.remove('hidden');
    await initApp();
  } else {
    showApp();
    await store.sync({ initial: true });
    currentView?.render();
    return;
  }
  showApp();
}

async function resetApp() {
  localStorage.clear();
  if (store) {
    store.destroy();
    store.items = [];
    store._lastSyncAt = 0;
    store._pendingCount = 0;
    store.save();
  }
  await auth.logout();
  showAuth();
}

document.getElementById('btn-reset')?.addEventListener('click', async (e) => {
  e.preventDefault();
  if (!confirm('¿Restablecer UniTrack? Se borrarán todos los datos locales y se cerrará tu sesión.')) return;
  await resetApp();
  location.reload();
});

window.addEventListener('auth-required', async () => {
  store?.destroy();
  store?.clear();
  document.getElementById('detail-panel')?.classList.remove('open');
  document.querySelectorAll('.modal-overlay.open').forEach(el => el.classList.remove('open'));
  document.getElementById('tag-results')?.classList.add('hidden');
  await auth.logout();
  showAuth();
});

async function handleResetToken(token) {
  showResetPw();
  const body = document.getElementById('reset-pw-body');
  body.innerHTML = '<p style="text-align:center;color:var(--text-muted);">Verificando token...</p>';
  try {
    const res = await fetch('/api/auth.php?action=verify_reset_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    });
    const data = await res.json();
    if (!res.ok) {
      body.innerHTML = `
        <div style="text-align:center;">
          <div style="font-size:40px;margin-bottom:12px;">🔗</div>
          <p style="color:var(--danger);font-weight:500;">${escAttr(data.error || 'Token inválido')}</p>
          <p style="font-size:13px;color:var(--text-muted);margin-top:8px;">
            <a href="/" style="color:var(--primary);">Volver al inicio</a>
          </p>
        </div>`;
      return;
    }
    const nombre = escAttr(data.user.nombre || data.user.email);
    body.innerHTML = `
      <div style="text-align:center;margin-bottom:16px;">
        <div style="font-size:14px;color:var(--text-secondary);">Hola <strong>${nombre}</strong>, ingresa tu nueva clave</div>
      </div>
      <div class="auth-field" style="margin-bottom:8px;">
        <label for="reset-password">Nueva contraseña</label>
        <input type="password" id="reset-password" placeholder="Mínimo 6 caracteres" autocomplete="new-password" required>
      </div>
      <div class="auth-error" id="reset-error"></div>
      <button class="auth-btn" id="btn-reset-save" style="margin-top:4px;">Guardar nueva clave</button>
      <div style="text-align:center;margin-top:8px;">
        <a href="/" style="font-size:12px;color:var(--text-muted);">Cancelar</a>
      </div>`;

    document.getElementById('btn-reset-save')?.addEventListener('click', async () => {
      const pw = document.getElementById('reset-password').value;
      const errEl = document.getElementById('reset-error');
      if (!pw || pw.length < 6) {
        errEl.textContent = 'Mínimo 6 caracteres';
        return;
      }
      errEl.textContent = '';
      document.getElementById('btn-reset-save').disabled = true;
      try {
        const r2 = await fetch('/api/auth.php?action=reset_password_with_token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token, new_password: pw }),
        });
        const d2 = await r2.json();
        if (!r2.ok) {
          errEl.textContent = d2.error || 'Error';
          document.getElementById('btn-reset-save').disabled = false;
          return;
        }
        history.replaceState(null, '', '/');
        showAuth();
        alert('Clave actualizada. Inicia sesión con tu nueva clave.');
      } catch {
        errEl.textContent = 'Error de conexión';
        document.getElementById('btn-reset-save').disabled = false;
      }
    });
  } catch {
    body.innerHTML = `
      <div style="text-align:center;">
        <p style="color:var(--danger);font-weight:500;">Error de conexión</p>
        <p style="font-size:13px;color:var(--text-muted);margin-top:8px;">
          <a href="/" style="color:var(--primary);">Volver al inicio</a>
        </p>
      </div>`;
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  setupLogUI();
  setBootStage(0);
  const params = new URLSearchParams(window.location.search);
  const resetToken = params.get('reset_token');

  if (resetToken) {
    initAppRef();
    await handleResetToken(resetToken);
    return;
  }

  initAppRef();
  const user = await auth.checkSession();
  if (user) {
    try {
      await onAuthenticated();
    } catch (err) {
      console.error('Error al iniciar app:', err);
      resetApp();
    }
  } else {
    setBootStage(4);
    showAuth();
  }
});
