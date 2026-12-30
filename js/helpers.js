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

// Próximo pago de una suscripción según su periodicidad (30 días mensual, 60 bimestral).
export function avanzarPeriodoSuscripcion(fecha, periodicidad) {
  const avance = periodicidad === 'bimestral' ? 60 : 30;
  const next = parseLocalDate(fecha || todayLocalStr());
  if (Number.isNaN(next.getTime())) next.setTime(parseLocalDate(todayLocalStr()).getTime());
  next.setDate(next.getDate() + avance);
  return formatDateInput(next);
}

export function fechaCorteArchivo(now = new Date()) {
  const mesDestino = now.getMonth() - 3;
  const ultimoDia = new Date(now.getFullYear(), mesDestino + 1, 0).getDate();
  const corte = new Date(now.getFullYear(), mesDestino, Math.min(now.getDate(), ultimoDia));
  return formatDateInput(corte);
}

// Una tarea solo se archiva cuando está completada y su fecha de referencia
// (fin, inicio o última actualización) quedó antes del corte de 3 meses.
export function esElementoArchivado(item, now = new Date()) {
  if (!item || item.type !== 'task' || item.estado !== 'completada') return false;
  let ref = item.fecha_fin || item.fecha_inicio || '';
  if (!ref && item.updated) ref = formatDateInput(new Date(item.updated));
  if (!/^\d{4}-\d{2}-\d{2}/.test(ref)) return false;
  return ref.slice(0, 10) < fechaCorteArchivo(now);
}

// Estado visible de un ítem en Timeline. Cuenta días calendario (no horas):
// "Hoy" nunca es atrasado. En tareas manda el estado; una tarea pendiente solo
// se marca atrasada si su fecha_fin ya pasó. El resto muestra el conteo hasta
// su fecha de referencia (fecha_fin en gastos pendientes, fecha_inicio si no).
export function calcularEstadoTimeline(item, now = new Date()) {
  if (!item) return { text: '', tone: 'neutral', urgent: false, soon: false };
  const hoy = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const inicio = parseLocalDate(item.fecha_inicio);
  if (Number.isNaN(inicio.getTime())) return { text: '', tone: 'neutral', urgent: false, soon: false };
  const esTarea = item.type === 'task';
  if (esTarea) {
    if (item.estado === 'completada') return { text: 'Completada', tone: 'done', urgent: false, soon: false };
    if (item.estado === 'en_curso') return { text: 'En curso', tone: 'soon', urgent: false, soon: true };
    if (item.estado === 'pausada') return { text: 'Pausada', tone: 'neutral', urgent: false, soon: false };
  }
  if (item.type === 'gasto' && item.estado === 'pagado') {
    return { text: 'Pagado', tone: 'done', urgent: false, soon: false };
  }

  let objetivo = inicio;
  let etiquetaVencido = null;
  if (esTarea && item.estado !== 'completada') {
    const fin = parseLocalDate(item.fecha_fin);
    if (!Number.isNaN(fin.getTime())) {
      objetivo = fin;
      etiquetaVencido = 'Atrasada';
    }
  }
  if (item.type === 'gasto' && item.estado !== 'pagado') {
    const fin = parseLocalDate(item.fecha_fin);
    if (!Number.isNaN(fin.getTime())) {
      objetivo = fin;
      etiquetaVencido = 'Pago vencido';
    }
  }
  if (item.type === 'suscripcion' && item.estado === 'activa') etiquetaVencido = 'Pago vencido';

  const dias = Math.round((objetivo.getTime() - hoy.getTime()) / 86400000);
  if (dias < 0) {
    if (etiquetaVencido) return { text: etiquetaVencido, tone: 'urgent', urgent: true, soon: false };
    if (dias === -1) return { text: 'Ayer', tone: 'neutral', urgent: false, soon: false };
    return { text: `Hace ${Math.abs(dias)} días`, tone: 'neutral', urgent: false, soon: false };
  }
  if (dias === 0) return { text: 'Hoy', tone: 'urgent', urgent: true, soon: false };
  if (dias === 1) return { text: 'Mañana', tone: 'urgent', urgent: true, soon: false };
  if (dias <= 7) return { text: `En ${dias} días`, tone: 'soon', urgent: false, soon: true };
  if (dias <= 30) return { text: `En ${dias} días`, tone: 'later', urgent: false, soon: false };
  const meses = Math.floor(dias / 30);
  return { text: `En ${meses} mes${meses > 1 ? 'es' : ''}`, tone: 'later', urgent: false, soon: false };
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

export function redondear3(n) {
  return Math.round((n + Number.EPSILON) * 1000) / 1000;
}

// Unidades de medida para productos gasto y cotizador.
export const UNIDADES_MEDIDA = ['kg', 'g', 'L', 'ml', 'pza'];
export const MODOS_CAPTURA = [
  { id: 'cantidad_precio', label: 'Cantidad + precio unitario' },
  { id: 'cantidad_total', label: 'Cantidad + total' },
  { id: 'total_precio', label: 'Total + precio unitario' },
];
const _INFO_UNIDAD = {
  kg: { dimension: 'peso', base: 'kg', factor: 1 },
  g: { dimension: 'peso', base: 'kg', factor: 0.001 },
  L: { dimension: 'volumen', base: 'L', factor: 1 },
  ml: { dimension: 'volumen', base: 'L', factor: 0.001 },
  pza: { dimension: 'pieza', base: 'pza', factor: 1 },
};

function _numero(v) {
  if (v === '' || v === null || v === undefined) return NaN;
  const n = Number(v);
  return Number.isFinite(n) ? n : NaN;
}

export function infoUnidad(unidad) {
  return _INFO_UNIDAD[unidad] || null;
}

// Calcula el tercer valor según el modo de captura. cantidad a 3 decimales,
// precio_unitario y total a 2. Devuelve los tres valores sin mutar la entrada.
export function derivarProductoGasto(modo, valores = {}) {
  const cantidad = _numero(valores.cantidad);
  const precio = _numero(valores.precio_unitario);
  const total = _numero(valores.total);
  const out = { cantidad, precio_unitario: precio, total };
  if (modo === 'cantidad_precio') {
    if (Number.isFinite(cantidad) && Number.isFinite(precio)) out.total = redondear(cantidad * precio);
  } else if (modo === 'cantidad_total') {
    if (Number.isFinite(cantidad) && cantidad > 0 && Number.isFinite(total)) out.precio_unitario = redondear(total / cantidad);
  } else if (modo === 'total_precio') {
    if (Number.isFinite(precio) && precio > 0 && Number.isFinite(total)) out.cantidad = redondear3(total / precio);
  }
  return out;
}

// Costo por unidad base: $/kg (kg y g), $/L (L y ml) o $/pza.
export function costoUnidadBase(precio, cantidad, unidad) {
  const info = infoUnidad(unidad);
  const p = _numero(precio);
  const c = _numero(cantidad);
  if (!info || !Number.isFinite(p) || !Number.isFinite(c) || p <= 0 || c <= 0) return null;
  return { dimension: info.dimension, base: info.base, costo: p / (c * info.factor) };
}

// Evalúa opciones del cotizador. Si hay dimensiones mezcladas devuelve error y
// ninguna opción se marca como mejor.
export function evaluarCotizador(opciones = []) {
  const resultados = opciones.map(o => {
    const r = costoUnidadBase(o?.precio, o?.cantidad, o?.unidad);
    return r ? { ...r, valida: true } : { valida: false };
  });
  const validas = resultados.map((r, i) => ({ r, i })).filter(x => x.r.valida);
  if (validas.length === 0) {
    return { resultados, mejorIndex: -1, base: null, error: null };
  }
  const dimensiones = new Set(validas.map(x => x.r.dimension));
  if (dimensiones.size > 1) {
    return {
      resultados: resultados.map(r => r.valida ? { ...r, esMejor: false } : r),
      mejorIndex: -1,
      base: null,
      error: 'Todas las opciones deben ser de la misma dimensión (peso, volumen o pieza).',
    };
  }
  let mejorIndex = -1;
  let mejorCosto = Infinity;
  for (const { r, i } of validas) {
    if (r.costo < mejorCosto) {
      mejorCosto = r.costo;
      mejorIndex = i;
    }
  }
  return {
    resultados: resultados.map((r, i) => r.valida ? { ...r, esMejor: i === mejorIndex } : r),
    mejorIndex,
    base: validas[0].r.base,
    error: null,
  };
}

// Traslada una opción del cotizador al producto en modo cantidad + precio
// unitario: unidad mayor (kg/L/pza), cantidad equivalente a la presentación
// original y precio por unidad base.
export function opcionCotizadorAProducto(opcion) {
  const info = infoUnidad(opcion?.unidad);
  const costo = costoUnidadBase(opcion?.precio, opcion?.cantidad, opcion?.unidad);
  if (!info || !costo) return null;
  const cantidadBase = _numero(opcion.cantidad) * info.factor;
  return {
    unidad: info.base,
    cantidad: redondear3(cantidadBase),
    precio_unitario: redondear(costo.costo),
  };
}

// Texto de un producto gasto con unidad: "0.3 kg × $10.00 = $3.00".
export function formatearProductoGasto(item) {
  if (!item || !infoUnidad(item.unidad)) return null;
  const cantidad = _numero(item.cantidad);
  const precio = _numero(item.precio_unitario);
  const cant = Number.isFinite(cantidad) ? cantidad : 0;
  const pu = Number.isFinite(precio) ? precio : 0;
  const totalGuardado = _numero(item.total);
  const total = Number.isFinite(totalGuardado) ? totalGuardado : redondear(cant * pu);
  const cantTxt = Number(cant.toFixed(3));
  return `${cantTxt} ${item.unidad} × $${pu.toFixed(2)} = $${total.toFixed(2)}`;
}

// Aporte propio de un gasto (sin hijos): cantidad × precio unitario.
// No cae al monto guardado: un padre con productos no debe sumar su agregado viejo.
export function propioGasto(item) {
  if (!item) return 0;
  if (item.unidad && item.total !== null && item.total !== undefined && item.total !== '') {
    const total = Number(item.total);
    if (Number.isFinite(total)) return redondear(total);
  }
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

// Saldo de un préstamo simple sin intereses: monto original − Σ abonos.
export function calcularSaldoPrestamo(prestamo, pagos = []) {
  const montoOriginal = redondear(Number(prestamo?.monto) || 0);
  const totalAbonado = redondear((Array.isArray(pagos) ? pagos : []).reduce((total, pago) => {
    if (!pago || pago.type !== 'prestamo_pago') return total;
    const monto = Number(pago.monto);
    return total + (Number.isFinite(monto) && monto > 0 ? monto : 0);
  }, 0));
  const saldoPendiente = redondear(montoOriginal - totalAbonado);
  const liquidado = saldoPendiente <= 0.005;
  return { montoOriginal, totalAbonado, saldoPendiente, liquidado };
}

// Un préstamo es por cobrar cuando yo presto (periodicidad = 'por_cobrar').
export function esPrestamoPorCobrar(item) {
  return !!item && item.type === 'prestamo' && item.periodicidad === 'por_cobrar';
}

// Movimientos de cuenta de banco (hijos internos de una cuenta).
export function esMovimientoCuenta(item) {
  return !!item && item.type === 'cuenta_movimiento';
}

// Saldo calculado de una cuenta: saldo inicial (monto) + ingresos - retiros.
export function calcularSaldoCuenta(cuenta, movimientos = []) {
  const inicial = Number(cuenta?.monto) || 0;
  const saldo = (Array.isArray(movimientos) ? movimientos : []).reduce((total, mov) => {
    if (!esMovimientoCuenta(mov)) return total;
    const monto = Math.abs(Number(mov.monto) || 0);
    if (mov.estado === 'ingreso') return total + monto;
    if (mov.estado === 'retiro') return total - monto;
    return total;
  }, inicial);
  return redondear(saldo);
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
  { id: 'pendiente', label: 'Pendiente', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v10a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -10" /></svg>' },
  { id: 'en_curso', label: 'En curso', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4v16l13 -8l-13 -8" /></svg>' },
  { id: 'pausada', label: 'Pausada', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -12" /><path d="M14 6a1 1 0 0 1 1 -1h2a1 1 0 0 1 1 1v12a1 1 0 0 1 -1 1h-2a1 1 0 0 1 -1 -1l0 -12" /></svg>' },
  { id: 'completada', label: 'Completada', icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>' },
];
export const TASK_STATE_LABELS = Object.fromEntries(TASK_STATES.map(e => [e.id, e.label]));
const _taskStateIcons = {
  ...Object.fromEntries(TASK_STATES.map(e => [e.id, e.icon])),
  pagado: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 12a3 3 0 1 0 6 0a3 3 0 0 0 -6 0" /><path d="M11.131 18h-6.131c-1.105 0 -2 -.895 -2 -2v-8c0 -1.105 .895 -2 2 -2h14c1.105 0 2 .895 2 2v5.001" /><path d="M18 12h.01" /><path d="M6 12h.01" /><path d="M15 19l2 2l4 -4" /></svg>',
};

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
export const CARPETAS_POR_TIPO = {
  task: 'Tareas', note: 'Notas', event: 'Eventos',
  suscripcion: 'Suscripciones', gasto: 'Gastos', ahorro: 'Ahorros',
  inversion: 'Inversiones', cuenta_banco: 'Cuentas', prestamo: 'Préstamos',
  alarma: 'Alarmas',
};

export function normalizarNombreCarpeta(nombre) {
  return String(nombre || '').trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function nombreCarpetaDeTipo(tipo) {
  return CARPETAS_POR_TIPO[tipo] || null;
}

export const TYPE_LABELS = {
  task: 'Tarea', note: 'Nota', event: 'Evento',
  suscripcion: 'Suscripción', gasto: 'Gasto', ahorro: 'Ahorro', carpeta: 'Carpeta',
  inversion: 'Inversión', inversion_movimiento: 'Movimiento de inversión', inversion_valoracion: 'Valoración',
  cuenta_banco: 'Cuenta de banco', cuenta_movimiento: 'Movimiento de cuenta',
  prestamo: 'Préstamo', prestamo_pago: 'Abono de préstamo',
  alarma: 'Alarma',
};

export const DIAS_ALARMA = [['1','L'],['2','M'],['3','X'],['4','J'],['5','V'],['6','S'],['7','D']];

export function formatearDiasAlarma(dias, fechaInicio = '') {
  const lista = String(dias || '').split(',').map(x => x.trim()).filter(Boolean);
  if (lista.length === 0) return fechaInicio ? `Una vez (${fechaInicio})` : 'Sin programar';
  if (lista.length === 7) return 'Diaria';
  return lista.map(d => (DIAS_ALARMA.find(([v]) => v === d) || [d, d])[1]).join(', ');
}

const _icons = {
  task: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5h-2a2 2 0 0 0 -2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2 -2v-12a2 2 0 0 0 -2 -2h-2" /><path d="M9 5a2 2 0 0 1 2 -2h2a2 2 0 0 1 2 2a2 2 0 0 1 -2 2h-2a2 2 0 0 1 -2 -2" /><path d="M9 14l2 2l4 -4" /></svg>',
  note: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 5a2 2 0 0 1 2 -2h10a2 2 0 0 1 2 2v14a2 2 0 0 1 -2 2h-10a2 2 0 0 1 -2 -2l0 -14" /><path d="M9 7l6 0" /><path d="M9 11l6 0" /><path d="M9 15l4 0" /></svg>',
  event: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v12a2 2 0 0 1 -2 2h-12a2 2 0 0 1 -2 -2l0 -12" /><path d="M16 3l0 4" /><path d="M8 3l0 4" /><path d="M4 11l16 0" /><path d="M8 15h2v2h-2l0 -2" /></svg>',
  gasto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 10l-2 -6" /><path d="M7 10l2 -6" /><path d="M13 20h-5.756a3 3 0 0 1 -2.965 -2.544l-1.255 -7.152a2 2 0 0 1 1.977 -2.304h13.999a2 2 0 0 1 1.977 2.304" /><path d="M10 14a2 2 0 1 0 4 0a2 2 0 0 0 -4 0" /><path d="M21 15h-2.5a1.5 1.5 0 0 0 0 3h1a1.5 1.5 0 0 1 0 3h-2.5" /><path d="M19 21v1m0 -8v1" /></svg>',
  ahorro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 11v.01" /><path d="M5.173 8.378a3 3 0 1 1 4.656 -1.377" /><path d="M16 4v3.803a6.019 6.019 0 0 1 2.658 3.197h1.341a1 1 0 0 1 1 1v2a1 1 0 0 1 -1 1h-1.342c-.336 .95 -.907 1.8 -1.658 2.473v2.027a1.5 1.5 0 0 1 -3 0v-.583a6.04 6.04 0 0 1 -1 .083h-4a6.04 6.04 0 0 1 -1 -.083v.583a1.5 1.5 0 0 1 -3 0v-2l0 -.027a6 6 0 0 1 4 -10.473h2.5l4.5 -3" /></svg>',
  suscripcion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 21h-6.5a2 2 0 0 1 -2 -2v-12a2 2 0 0 1 2 -2h12a2 2 0 0 1 2 2v3" /><path d="M16 3v4" /><path d="M8 3v4" /><path d="M4 11h12" /><path d="M20 14l2 2h-3" /><path d="M20 18l2 -2" /><path d="M19 16a3 3 0 1 0 2 5.236" /></svg>',
  carpeta: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 01-2 2H4a2 2 0 01-2-2V5a2 2 0 012-2h5l2 3h9a2 2 0 012 2v11z"/></svg>',
  'carpeta-open': '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 19a2 2 0 0 1 -2 -2v-10a2 2 0 0 1 2 -2h4l3 3h7a2 2 0 0 1 2 2v1"/><path d="M17 22h-10a2 2 0 0 1 -2 -2v-4l-1 -6h16l-1.333 4h-2.667a3 3 0 0 0 -3 3v2a3 3 0 0 0 3 3z"/></svg>',
  inversion: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14c0 1.657 2.686 3 6 3s6 -1.343 6 -3s-2.686 -3 -6 -3s-6 1.343 -6 3" /><path d="M9 14v4c0 1.656 2.686 3 6 3s6 -1.344 6 -3v-4" /><path d="M3 6c0 1.072 1.144 2.062 3 2.598s4.144 .536 6 0c1.856 -.536 3 -1.526 3 -2.598c0 -1.072 -1.144 -2.062 -3 -2.598s-4.144 -.536 -6 0c-1.856 .536 -3 1.526 -3 2.598" /><path d="M3 6v10c0 .888 .772 1.45 2 2" /><path d="M3 11c0 .888 .772 1.45 2 2" /></svg>',
  cuenta_banco: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21l18 0" /><path d="M3 10l18 0" /><path d="M5 6l7 -3l7 3" /><path d="M4 10l0 11" /><path d="M20 10l0 11" /><path d="M8 14l0 3" /><path d="M12 14l0 3" /><path d="M16 14l0 3" /></svg>',
  cuenta_movimiento: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17l-2 -2l2 -2" /><path d="M5 15h14" /><path d="M17 7l2 2l-2 2" /><path d="M19 9h-14" /></svg>',
  prestamo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17 8v-3a1 1 0 0 0 -1 -1h-10a2 2 0 0 0 0 4h12a1 1 0 0 1 1 1v6a1 1 0 0 1 -1 1h-12a2 2 0 0 1 -2 -2v-8" /><path d="M17 12h-2" /></svg>',
  prestamo_pago: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17l-2 -2l2 -2" /><path d="M5 15h14" /><path d="M17 7l2 2l-2 2" /><path d="M19 9h-14" /></svg>',
  alarma: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 5a2 2 0 1 1 4 0a7 7 0 0 1 4 6v3a4 4 0 0 0 2 3h-16a4 4 0 0 0 2 -3v-3a7 7 0 0 1 4 -6" /><path d="M9 17v1a3 3 0 0 0 6 0v-1" /></svg>',
};

export function getTypeIcon(type) {
  return _icons[type] || '';
}

export function getFolderIcon(isExpanded = false) {
  return isExpanded ? _icons['carpeta-open'] : _icons.carpeta;
}

function _fechaCorta(value) {
  const raw = typeof value === 'string' ? value : '';
  return /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : '';
}

function _diasEntreFechas(desde, hasta) {
  const a = parseLocalDate(desde);
  const b = parseLocalDate(hasta);
  if (Number.isNaN(a.getTime()) || Number.isNaN(b.getTime())) return 0;
  return Math.round((b - a) / 86400000);
}

// Métricas de una inversión: capital neto (aportes - retiros), ganancia no
// realizada, rendimiento simple y tasa diaria estimada por TWR encadenando
// valoraciones ajustadas por flujos (los aportes/retiros no son rendimiento).
export function calcularMetricasInversion(inversion, movimientos = [], valoraciones = []) {
  const movs = (movimientos || []).map(m => {
    const fecha = _fechaCorta(m?.fecha_inicio);
    const monto = Math.abs(Number(m?.monto) || 0);
    return {
      id: m?.id || '',
      fecha,
      monto,
      tipo: m?.estado === 'retiro' ? 'retiro' : 'aporte',
      ts: Number(m?.updated) || Number(m?.created) || 0,
    };
  }).filter(m => m.monto > 0).sort((a, b) => a.fecha.localeCompare(b.fecha));

  const porFecha = new Map();
  for (const v of valoraciones || []) {
    const fecha = _fechaCorta(v?.fecha_inicio);
    const valor = Number(v?.monto);
    if (!fecha || !Number.isFinite(valor) || valor < 0) continue;
    const updated = Number(v?.updated) || 0;
    const prev = porFecha.get(fecha);
    if (!prev || updated >= prev.updated) porFecha.set(fecha, { fecha, valor, updated });
  }
  const serieBase = [...porFecha.values()].sort((a, b) => a.fecha.localeCompare(b.fecha));

  const capitalNeto = movs.reduce((total, m) => total + (m.tipo === 'retiro' ? -m.monto : m.monto), 0);
  const montoInversion = Number(inversion?.monto);
  const valorActual = Number.isFinite(montoInversion)
    ? montoInversion
    : (serieBase[serieBase.length - 1]?.valor || 0);
  const ganancia = valorActual - capitalNeto;
  const rendimientoPct = capitalNeto > 0 ? (ganancia / capitalNeto) * 100 : null;

  let factorAcumulado = 1;
  let diasAnalizados = 0;
  for (let i = 1; i < serieBase.length; i++) {
    const anterior = serieBase[i - 1];
    const actual = serieBase[i];
    const dias = _diasEntreFechas(anterior.fecha, actual.fecha);
    if (dias <= 0 || anterior.valor <= 0) continue;
    const flujoNeto = movs
      .filter(m => m.fecha && (
        (m.fecha > anterior.fecha && m.fecha < actual.fecha) ||
        (m.fecha === anterior.fecha && m.ts > anterior.updated) ||
        (m.fecha === actual.fecha && m.ts <= actual.updated)
      ))
      .reduce((total, m) => total + (m.tipo === 'retiro' ? -m.monto : m.monto), 0);
    const rendimientoPeriodo = (actual.valor - anterior.valor - flujoNeto) / anterior.valor;
    factorAcumulado *= Math.max(0, 1 + rendimientoPeriodo);
    diasAnalizados += dias;
  }

  let tasaDiaria = null;
  if (diasAnalizados > 0 && factorAcumulado > 0) {
    tasaDiaria = Math.pow(factorAcumulado, 1 / diasAnalizados) - 1;
    if (!Number.isFinite(tasaDiaria)) tasaDiaria = null;
  } else if (diasAnalizados > 0 && factorAcumulado === 0) {
    tasaDiaria = -1;
  }

  const proyecciones = { 30: null, 90: null, 365: null };
  if (tasaDiaria !== null) {
    for (const dias of [30, 90, 365]) {
      const factor = 1 + tasaDiaria;
      proyecciones[dias] = factor <= 0 ? 0 : valorActual * Math.pow(factor, dias);
    }
  }

  const serie = serieBase.map((v, idx) => {
    const anterior = serieBase[idx - 1];
    const variacion = anterior ? v.valor - anterior.valor : null;
    const variacionPct = anterior && anterior.valor > 0
      ? ((v.valor - anterior.valor) / anterior.valor) * 100
      : null;
    return { fecha: v.fecha, valor: v.valor, variacion, variacionPct };
  });

  return {
    valorActual: redondear(valorActual),
    capitalNeto: redondear(capitalNeto),
    ganancia: redondear(ganancia),
    rendimientoPct: rendimientoPct === null ? null : Number(rendimientoPct.toFixed(4)),
    tasaDiaria: tasaDiaria === null ? null : Number(tasaDiaria.toFixed(8)),
    diasAnalizados,
    proyecciones,
    serie,
    movimientos: movs,
  };
}
