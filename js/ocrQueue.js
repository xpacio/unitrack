// Cola offline de recibos pendientes de OCR. Guarda blobs en IndexedDB y los
// reenvía uno a uno a api/gastos_ocr.php cuando hay conexión.
import { logEvent } from './logger.js';

const DB_NAME = 'unitrack-ocr';
const STORE = 'pendientes';
export const MAX_PENDIENTES = 10;
const ENDPOINT = '/api/gastos_ocr.php';

let csrfTokenProvider = () => '';
let procesando = false;
let iniciada = false;

export function setCsrfTokenProvider(provider) {
  if (typeof provider === 'function') csrfTokenProvider = provider;
}

export function obtenerCsrfToken() {
  return csrfTokenProvider();
}

function abrirDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no disponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('No se pudo abrir IndexedDB'));
  });
}

async function listarPendientes() {
  const db = await abrirDb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(Array.isArray(req.result) ? req.result : []);
      req.onerror = () => reject(req.error || new Error('No se pudo leer la cola'));
    });
  } finally {
    db.close();
  }
}

async function guardarPendiente(registro) {
  const db = await abrirDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(registro);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('No se pudo guardar el pendiente'));
      tx.onabort = () => reject(tx.error || new Error('No se pudo guardar el pendiente'));
    });
  } finally {
    db.close();
  }
}

async function eliminarPendiente(id) {
  const db = await abrirDb();
  try {
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('No se pudo eliminar el pendiente'));
      tx.onabort = () => reject(tx.error || new Error('No se pudo eliminar el pendiente'));
    });
  } finally {
    db.close();
  }
}

function nuevoId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export async function contar() {
  try {
    return (await listarPendientes()).length;
  } catch {
    return 0;
  }
}

function emitirConteo(count) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('ocr-cola-cambio', { detail: { count } }));
}

export async function enqueue(blob) {
  if (!blob) throw new Error('No hay imagen para guardar en cola.');
  const pendientes = await listarPendientes();
  if (pendientes.length >= MAX_PENDIENTES) {
    throw new Error(`La cola de recibos está llena (máximo ${MAX_PENDIENTES}).`);
  }
  const registro = { id: nuevoId(), blob, createdAt: Date.now() };
  await guardarPendiente(registro);
  const count = pendientes.length + 1;
  emitirConteo(count);
  return count;
}

export async function subirFoto(blob) {
  const form = new FormData();
  const nombre = blob?.name || 'recibo.jpg';
  form.append('foto', blob, nombre);
  const headers = {};
  const token = csrfTokenProvider();
  if (token) headers['X-CSRF-Token'] = token;

  let res;
  try {
    res = await fetch(ENDPOINT, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: form,
    });
  } catch (err) {
    return { ok: false, status: 0, networkError: true, error: err?.message || 'Sin conexión' };
  }

  let data = null;
  try {
    data = await res.json();
  } catch {
    // respuesta sin JSON
  }
  if (res.ok && data && data.ok) {
    return { ok: true, status: res.status, data };
  }
  return {
    ok: false,
    status: res.status,
    data,
    error: data?.error || `Error ${res.status}`,
  };
}

function emitirResultado(data) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('ocr-resultado', { detail: data }));
}

export async function procesar() {
  if (procesando) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  procesando = true;
  try {
    const pendientes = (await listarPendientes()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    for (const pendiente of pendientes) {
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;
      const res = await subirFoto(pendiente.blob);

      if (res.ok) {
        await eliminarPendiente(pendiente.id);
        const count = await contar();
        emitirConteo(count);
        logEvent('Recibo pendiente procesado por OCR.', 'success', 'ocr-cola');
        emitirResultado(res.data);
        continue;
      }

      if (res.status === 401 || res.status === 403) {
        logEvent('No se pudo procesar la cola de recibos: sesión o token inválido.', 'error', 'ocr-cola-auth');
        break;
      }

      if (res.status === 422) {
        await eliminarPendiente(pendiente.id);
        const count = await contar();
        emitirConteo(count);
        logEvent(`No se pudo leer un recibo en cola; se descartó. ${res.error || ''}`.trim(), 'error', 'ocr-cola-error');
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ocr-cola-error', {
            detail: { status: 422, error: res.error || 'No se pudo leer el recibo' },
          }));
        }
        continue;
      }

      if (res.status === 429) {
        logEvent('Límite de OCR alcanzado; los recibos seguirán en cola.', 'warning', 'ocr-cola-tope');
        break;
      }

      // Sin red o error temporal del servidor: se conserva para reintentar.
      logEvent('Sin conexión con el OCR; la cola se reintentará.', 'warning', 'ocr-cola-red');
      break;
    }
  } catch {
    logEvent('Error al procesar la cola de recibos.', 'error', 'ocr-cola-error');
  } finally {
    procesando = false;
    emitirConteo(await contar());
  }
}

export function iniciarCola() {
  if (iniciada) return;
  iniciada = true;
  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => {
      procesar();
    });
  }
  procesar();
  contar().then((count) => {
    emitirConteo(count);
    if (count > 0) logEvent(`Recibos pendientes en cola: ${count}.`, 'info', 'ocr-cola');
  }).catch(() => {});
}
