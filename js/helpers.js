export function formatDateInput(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function todayLocalStr() {
  return formatDateInput(new Date());
}

export function parseLocalDate(dateStr) {
  if (!dateStr) return new Date(NaN);
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y, m - 1, d);
}

export function esc(s) {
  if (typeof s !== 'string') return '';
  const div = document.createElement('div');
  div.textContent = s;
  return div.innerHTML;
}

export function escAttr(s) {
  if (typeof s !== 'string') return '';
  return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function renderMarkdown(text) {
  if (!text) return '<p style="color:var(--text-muted)"><em>Sin contenido</em></p>';
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/^### (.+)$/gm, '<h3>$1</h3>')
    .replace(/^## (.+)$/gm, '<h2>$1</h2>')
    .replace(/^# (.+)$/gm, '<h1>$1</h1>')
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*(.+?)\*/g, '<em>$1</em>')
    .replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/^\- (.+)$/gm, '<li>$1</li>')
    .replace(/(<li>.*<\/li>\n?)+/g, '<ul>$&</ul>')
    .replace(/\n\n/g, '</p><p>')
    .replace(/^(?!<[hul])/gm, '<p>')
    .replace(/$/gm, '</p>')
    .replace(/<\/p>\n<p>/g, '</p><p>')
    .replace(/<li><\/li>/g, '')
    .replace(/<ul>\s*<\/ul>/g, '')
    .replace(/<p><\/p>/g, '');
}

export function redondear(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// Aporte propio de un gasto (sin hijos): cantidad × precio unitario.
// No cae al monto guardado: un padre con productos no debe sumar su agregado viejo.
export function propioGasto(item) {
  if (!item) return 0;
  return redondear((item.cantidad ?? 1) * (item.precio_unitario || 0));
}

// Importe de un gasto sin considerar hijos: cantidad × precio unitario.
// Si no hay precio unitario capturado, se respeta el monto escrito a mano.
export function importeGasto(item) {
  if (!item) return 0;
  const propio = propioGasto(item);
  if (propio > 0) return propio;
  return redondear(item.monto || 0);
}

// Un producto gasto está pagado si él o alguno de sus padres gasto lo está.
export function esGastoPagado(store, item) {
  const vistos = new Set();
  let actual = item;
  while (actual && actual.type === 'gasto' && !vistos.has(actual.id)) {
    vistos.add(actual.id);
    if (actual.estado === 'pagado') return true;
    actual = actual.parent_id ? store.getById(actual.parent_id) : null;
  }
  return false;
}

// Productos (hijos directos tipo gasto) de un ítem. Única implementación.
export function hijosGasto(store, parentId) {
  if (!store || !parentId) return [];
  return store.getChildren(parentId).filter(c => c.type === 'gasto');
}

// Monto de un gasto con productos anidados (gasto dentro de gasto).
// Única implementación: la usan store, vistas, buscador y formulario.
export function montoGastoArbol(store, item, vistos = new Set()) {
  if (!item || vistos.has(item.id)) return 0;
  vistos.add(item.id);
  const hijos = hijosGasto(store, item.id);
  if (hijos.length === 0) return importeGasto(item);
  return redondear(propioGasto(item) + hijos.reduce((s, k) => s + montoGastoArbol(store, k, vistos), 0));
}

export const ITEM_TYPES = {
  TASK: 'task',
  NOTE: 'note',
  EVENT: 'event',
  SUSCRIPCION: 'suscripcion',
  GASTO: 'gasto',
  AHORRO: 'ahorro',
  CARPETA: 'carpeta',
};

export const PRIORITY_LABELS = { 1: 'Alta', 2: 'Media', 3: 'Baja' };
export const TASK_STATES = [
  { id: 'pendiente', label: 'Pendiente', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="8"/></svg>' },
  { id: 'en_curso', label: 'En curso', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M8 5l11 7l-11 7z"/></svg>' },
  { id: 'pausada', label: 'Pausada', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5v14M15 5v14"/></svg>' },
  { id: 'completada', label: 'Completada', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>' },
];
export const TASK_STATE_LABELS = Object.fromEntries(TASK_STATES.map(e => [e.id, e.label]));
const _taskStateIcons = Object.fromEntries(TASK_STATES.map(e => [e.id, e.icon]));

export function getTaskStateLabel(estado) {
  return TASK_STATE_LABELS[estado] || estado || TASK_STATE_LABELS.pendiente;
}

export function getTaskStateIcon(estado) {
  return _taskStateIcons[estado] || _taskStateIcons.pendiente;
}

export function renderTaskStateButtons(estado, opts = {}) {
  const actual = TASK_STATE_LABELS[estado] ? estado : 'pendiente';
  const idAttr = opts.id ? ` id="${opts.id}"` : '';
  const extraClass = opts.className ? ` ${opts.className}` : '';
  return `<div class="estado-group${extraClass}"${idAttr} role="radiogroup" aria-label="Estado">${TASK_STATES.map(opt => {
    const selected = opt.id === actual;
    return `<button type="button" class="estado-opt estado-${opt.id}${selected ? ' selected' : ''}" data-estado="${opt.id}" role="radio" aria-checked="${selected}" title="${opt.label}">${opt.icon}<span>${opt.label}</span></button>`;
  }).join('')}</div>`;
}
export const TYPE_LABELS = {
  task: 'Tarea', note: 'Nota', event: 'Evento',
  suscripcion: 'Suscripción', gasto: 'Gasto', ahorro: 'Ahorro', carpeta: 'Carpeta',
};

const _icons = {
  task: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/><path d="M9 14l2 2 4-4"/></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>',
  event: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 21h-7a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v3"/><path d="M16 3v4"/><path d="M8 3v4"/><path d="M4 11h12.5"/><path d="M21 15h-2.5a1.5 1.5 0 0 0 0 3h1a1.5 1.5 0 0 1 0 3h-2.5"/><path d="M19 21v1m0 -8v1"/></svg>',
  gasto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 14a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M5.001 8h13.999a2 2 0 0 1 1.977 2.304l-1.255 7.152a3 3 0 0 1 -2.966 2.544h-9.512a3 3 0 0 1 -2.965 -2.544l-1.255 -7.152a2 2 0 0 1 1.977 -2.304"/><path d="M17 10l-2 -6"/><path d="M7 10l2 -6"/></svg>',
  ahorro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 11v.01"/><path d="M5.173 8.378a3 3 0 1 1 4.656 -1.377"/><path d="M16 4v3.803a6.019 6.019 0 0 1 2.658 3.197h1.341a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-1.342c-.336 .95 -.907 1.8 -1.658 2.473v2.027a1.5 1.5 0 0 1 -3 0v-.583a6.04 6.04 0 0 1 -1 .083h-4a6.04 6.04 0 0 1 -1 -.083v.583a1.5 1.5 0 0 1 -3 0v-2l0 -.027a6 6 0 0 1 4 -10.473h2.5l4.5 -3"/></svg>',
  suscripcion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 19a2 2 0 1 0 4 0a2 2 0 0 0 -4 0"/><path d="M11.5 17h-5.5v-14h-2"/><path d="M6 5l14 1l-1 7h-13"/><path d="M15 19l2 2l4 -4"/></svg>',
  carpeta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2v11z"/></svg>',
  'carpeta-open': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v1"/><path d="M17 22h-10a2 2 0 0 1 -2 -2v-4l-1 -6h16l-1.333 4h-2.667a3 3 0 0 0 -3 3v2a3 3 0 0 0 3 3z"/></svg>',
};

export function getTypeIcon(type) {
  return _icons[type] || '';
}

export function getFolderIcon(isExpanded = false) {
  return isExpanded ? _icons['carpeta-open'] : _icons.carpeta;
}
