// Captura de recibos para gastos: reduce la imagen en canvas, la envía al OCR
// y, si no hay red o falla la subida, la guarda en la cola offline.
import { enqueue, subirFoto, MAX_PENDIENTES } from '../ocrQueue.js';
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
  };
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
    logEvent('Recibo leído por OCR.', 'success', 'ocr-lectura');
    window.dispatchEvent(new CustomEvent('ocr-resultado', { detail: res.data }));
    return res.data;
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
