// Captura de recibos para gastos: reduce la imagen en canvas, la envía al OCR
// y, si no hay red o falla la subida, la guarda en la cola offline.
import { enqueue, subirFoto, seguirTrabajoOcr, MAX_PENDIENTES, obtenerCsrfToken } from '../ocrQueue.js';
import { logEvent } from '../logger.js';
import { todayLocalStr } from '../helpers.js';

const MAX_LADO = 1600;
const CALIDAD_JPEG = 0.85;

export function reducirImagen(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const anchoOrig = img.naturalWidth || img.width;
        const altoOrig = img.naturalHeight || img.height;
        if (!anchoOrig || !altoOrig) throw new Error('Imagen inválida');
        const escala = Math.min(1, MAX_LADO / Math.max(anchoOrig, altoOrig));
        const ancho = Math.max(1, Math.round(anchoOrig * escala));
        const alto = Math.max(1, Math.round(altoOrig * escala));
        const canvas = document.createElement('canvas');
        canvas.width = ancho;
        canvas.height = alto;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas no disponible');
        ctx.drawImage(img, 0, 0, ancho, alto);
        URL.revokeObjectURL(url);
        canvas.toBlob((blob) => {
          if (!blob) {
            reject(new Error('No se pudo reducir la imagen'));
            return;
          }
          const base = (file.name || 'recibo').replace(/\.[^.]+$/, '') || 'recibo';
          resolve(new File([blob], `${base}.jpg`, { type: 'image/jpeg' }));
        }, 'image/jpeg', CALIDAD_JPEG);
      } catch (err) {
        URL.revokeObjectURL(url);
        reject(err);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('No se pudo abrir la imagen'));
    };
    img.src = url;
  });
}

export function prellenarGastoDesdeOcr(data) {
  const campos = data?.campos || {};
  const importe = typeof campos.importe === 'number' ? campos.importe : (parseFloat(campos.importe) || 0);
  const fecha = /^\d{4}-\d{2}-\d{2}$/.test(campos.fecha || '') ? campos.fecha : todayLocalStr();
  const comercio = typeof campos.comercio === 'string' ? campos.comercio.trim() : '';
  const tipo = typeof data?.tipo === 'string' ? data.tipo.trim() : '';
  const tags = tipo && tipo !== 'desconocido' ? [tipo] : [];
  const _ocr = {
    foto_id: typeof data?.foto_id === 'string' ? data.foto_id : '',
    via: typeof data?.via === 'string' ? data.via : null,
    tipo: tipo || null,
    campos: campos && typeof campos === 'object' ? campos : {},
    texto: typeof data?.texto === 'string' ? data.texto : '',
  };
  return {
    type: 'gasto',
    title: comercio,
    content: '',
    parent_id: null,
    priority: null,
    fecha_inicio: fecha,
    fecha_fin: '',
    tags,
    estado: 'pendiente',
    monto: importe,
    periodicidad: null,
    meta: 0,
    acumulado: 0,
    _ocr,
  };
}

function cabecerasJson() {
  const headers = { 'Content-Type': 'application/json' };
  const token = obtenerCsrfToken();
  if (token) headers['X-CSRF-Token'] = token;
  return headers;
}

// Guarda la muestra de auditoría al confirmar un gasto leído por OCR. No lanza:
// un fallo solo se registra en el log y no afecta al gasto ya guardado.
export async function enviarMuestraOcr({ fotoId, via, tipoDetectado, detectado, corregido, tipoCorregido, itemId, textoOcr }) {
  if (!fotoId) return null;
  try {
    const body = {
      foto_id: fotoId,
      via: via ?? null,
      tipo_detectado: tipoDetectado ?? null,
      tipo_corregido: tipoCorregido ?? null,
      detectado: detectado && typeof detectado === 'object' ? detectado : {},
      corregido: corregido && typeof corregido === 'object' ? corregido : {},
      item_id: itemId ?? null,
    };
    if (typeof textoOcr === 'string' && textoOcr !== '') body.texto_ocr = textoOcr;
    const res = await fetch('/api/gastos_ocr_muestra.php', {
      method: 'POST',
      headers: cabecerasJson(),
      credentials: 'include',
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      logEvent(`No se pudo guardar la muestra OCR (HTTP ${res.status}).`, 'warning', 'ocr-muestra');
      return null;
    }
    return data;
  } catch (err) {
    logEvent(`No se pudo guardar la muestra OCR: ${err?.message || 'sin conexión'}.`, 'warning', 'ocr-muestra');
    return null;
  }
}

// Actualiza el tipo corregido de una muestra existente desde la bandeja.
export async function actualizarMuestraOcr({ id, tipoCorregido }) {
  if (!id) return null;
  try {
    const res = await fetch('/api/gastos_ocr_muestra.php', {
      method: 'POST',
      headers: cabecerasJson(),
      credentials: 'include',
      body: JSON.stringify({ id, tipo_corregido: tipoCorregido }),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      logEvent(`No se pudo actualizar la muestra OCR (HTTP ${res.status}).`, 'warning', 'ocr-muestra');
      return null;
    }
    return data;
  } catch (err) {
    logEvent(`No se pudo actualizar la muestra OCR: ${err?.message || 'sin conexión'}.`, 'warning', 'ocr-muestra');
    return null;
  }
}

function emitirManual() {
  window.dispatchEvent(new CustomEvent('ocr-manual', {
    detail: {
      type: 'gasto',
      title: '',
      content: '',
      parent_id: null,
      priority: null,
      fecha_inicio: todayLocalStr(),
      fecha_fin: '',
      tags: [],
      estado: 'pendiente',
      monto: 0,
      periodicidad: null,
      meta: 0,
      acumulado: 0,
    },
  }));
}

async function encolarRecibo(blob) {
  try {
    const count = await enqueue(blob);
    logEvent(`Sin conexión con OCR; recibo guardado en cola (${count}/${MAX_PENDIENTES}).`, 'warning', 'ocr-queue');
    alert(`No se pudo leer el recibo ahora. Quedó en cola (${count}/${MAX_PENDIENTES}) y se procesará al recuperar conexión.`);
  } catch (err) {
    const msg = err?.message || 'No se pudo guardar el recibo en cola.';
    logEvent(`No se pudo guardar el recibo en cola: ${msg}`, 'error', 'ocr-queue');
    alert(msg);
  }
}

export async function capturarRecibo(file) {
  if (!file) return null;

  let reducido;
  try {
    reducido = await reducirImagen(file);
  } catch (err) {
    logEvent(`No se pudo preparar la imagen: ${err?.message || 'formato inválido'}.`, 'error', 'ocr-imagen');
    alert('No se pudo procesar la imagen. Intenta con otra foto.');
    return null;
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    await encolarRecibo(reducido);
    return null;
  }

  logEvent('Enviando recibo al OCR…', 'info', 'ocr-lectura');
  const res = await subirFoto(reducido);

  if (res.ok) {
    const data = res.data || {};
    if (data.trabajo_id) {
      logEvent('Recibo recibido; procesando…', 'info', 'ocr-lectura');
      seguirTrabajoOcr(data.trabajo_id, data.foto_id || '');
      return data;
    }
    logEvent('Recibo leído por OCR.', 'success', 'ocr-lectura');
    window.dispatchEvent(new CustomEvent('ocr-resultado', { detail: data }));
    return data;
  }

  if (res.status === 401 || res.status === 403) {
    logEvent('No se pudo leer el recibo: sesión o token inválido.', 'error', 'ocr-auth');
    alert('Tu sesión no es válida o expiró. Vuelve a iniciar sesión.');
    return null;
  }

  if (res.status === 422 || res.status === 429) {
    const msg = res.error || (res.status === 429
      ? 'Se alcanzó el límite de lecturas OCR. Intenta más tarde.'
      : 'No se pudo leer el recibo.');
    logEvent(`OCR no disponible: ${msg}`, 'error', 'ocr-error');
    alert(msg);
    if (confirm('¿Registrar el gasto manualmente?')) emitirManual();
    return null;
  }

  if (res.networkError || res.status === 0 || res.status >= 500) {
    await encolarRecibo(reducido);
    return null;
  }

  const msg = res.error || 'No se pudo subir el recibo.';
  logEvent(`OCR no disponible: ${msg}`, 'error', 'ocr-error');
  alert(msg);
  if (confirm('¿Registrar el gasto manualmente?')) emitirManual();
  return null;
}
