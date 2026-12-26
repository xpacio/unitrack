// Emisor de eventos para el log visible de la app. Quien registra una acción
// solo publica el evento; app.js conserva el historial y pinta la interfaz.
export function logEvent(message, type = 'info', groupKey = null) {
  if (!message || typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('app-log', {
    detail: { message, type, groupKey },
  }));
}
