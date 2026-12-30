import { esc, formatearDiasAlarma } from './helpers.js';

// true si la alarma activa debe sonar en el minuto de `now` (hora local).
export function alarmaDebeSonar(alarma, now = new Date()) {
  if (!alarma || alarma.type !== 'alarma' || alarma.estado !== 'activa' || !alarma.hora) return false;
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  if (alarma.hora !== `${hh}:${mm}`) return false;
  const diaIso = String(((now.getDay() + 6) % 7) + 1);
  const dias = String(alarma.dias || '').split(',').map(s => s.trim()).filter(Boolean);
  if (dias.length > 0) return dias.includes(diaIso);
  const fecha = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  return alarma.fecha_inicio === fecha;
}

export function inicializarAlarmas(store, { intervalMs = 15000, ahora = () => new Date() } = {}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return { revisar() {}, detener() {} };
  }
  let audio = null;
  let overlay = null;
  const disparadas = new Set();
  let diaActual = '';

  function detener() {
    if (audio) {
      try { audio.pause(); audio.currentTime = 0; } catch {}
      audio = null;
    }
    if (overlay) {
      overlay.remove();
      overlay = null;
    }
  }

  function mostrar(alarma, now) {
    detener();
    const fecha = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const diasTxt = formatearDiasAlarma(alarma.dias, alarma.fecha_inicio);
    overlay = document.createElement('div');
    overlay.className = 'alarm-overlay';
    overlay.id = 'alarm-overlay';
    overlay.setAttribute('role', 'alertdialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-live', 'assertive');
    overlay.innerHTML = `
      <div class="alarm-card">
        <div class="alarm-ring" aria-hidden="true">⏰</div>
        <div class="alarm-title">${esc(alarma.title || 'Alarma')}</div>
        <div class="alarm-meta">${esc(alarma.hora || '')} · ${esc(diasTxt)}</div>
        <button type="button" class="btn btn-primary alarm-stop" id="alarm-stop">Detener</button>
      </div>`;
    document.body.appendChild(overlay);
    overlay.querySelector('#alarm-stop')?.addEventListener('click', detener);
    overlay.addEventListener('click', (e) => {
      if (e.target === overlay && audio && audio.paused) audio.play().catch(() => {});
    });
    try {
      audio = new Audio('sounds/alarm.mp3');
      audio.loop = true;
      audio.play().catch(() => {});
    } catch {
      audio = null;
    }
    if ('Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(`⏰ ${alarma.title || 'Alarma'}`, {
          body: `${alarma.hora || ''} · ${diasTxt}`,
          tag: `alarma-${alarma.id}-${fecha}`,
        });
      } catch {}
    }
  }

  function revisar() {
    const now = ahora();
    const dia = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    if (dia !== diaActual) {
      diaActual = dia;
      disparadas.clear();
    }
    for (const alarma of store.items) {
      if (alarma.type !== 'alarma' || alarma.estado !== 'activa') continue;
      if (!alarmaDebeSonar(alarma, now)) continue;
      const key = `${alarma.id}|${dia}|${alarma.hora}`;
      if (disparadas.has(key)) continue;
      disparadas.add(key);
      mostrar(alarma, now);
    }
  }

  const timer = setInterval(revisar, intervalMs);
  revisar();
  window.addEventListener('online', revisar);
  return {
    revisar,
    detener,
    destroy() {
      clearInterval(timer);
      window.removeEventListener('online', revisar);
      detener();
    },
  };
}
