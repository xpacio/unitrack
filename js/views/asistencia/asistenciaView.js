import { esc } from '../../helpers.js';

const API = 'api/asistencia.php';
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const NOMBRES_DIA = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const LETRAS_SEMANA = ['D', 'L', 'M', 'X', 'J', 'V', 'S'];
const META = {
  ontime: 'A tiempo',
  late: 'Tarde',
  absent: 'No asistió',
  guardia: 'Guardia',
  vacaciones: 'Vacaciones',
  future: 'Pendiente',
  off: 'Sin registro',
  nodata: 'Sin datos',
};

function aSegundos(hms) {
  const [h = 0, m = 0, s = 0] = String(hms).split(':').map(Number);
  return h * 3600 + m * 60 + s;
}

function hhmm(hms) {
  return hms ? String(hms).slice(0, 5) : '--:--';
}

function fechaISO(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function capitalizar(texto) {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function desfaseCorte(d) {
  if (d === 7 || d === 23) return 'Descarga de incidencias 10:30 h';
  if (d === 6 || d === 22) return 'Último día para capturar';
  return '';
}

function dedupe(horas) {
  const orden = [...(horas || [])].sort((a, b) => aSegundos(a) - aSegundos(b));
  const out = [];
  for (const h of orden) {
    if (!out.length || aSegundos(h) - aSegundos(out[out.length - 1]) > 120) out.push(h);
  }
  return out;
}

// Descanso cada 2 semanas; el último fue el sábado 19 de diciembre de 2026.
function generarDescansos() {
  const ancla = Date.UTC(2026, 11, 19);
  const set = new Set();
  for (let k = -26; k <= 4; k++) {
    const dt = new Date(ancla + k * 14 * 86400000);
    if (dt.getUTCFullYear() === 2026) {
      set.add(fechaISO(dt.getUTCFullYear(), dt.getUTCMonth(), dt.getUTCDate()));
    }
  }
  return set;
}
const DESCANSOS = generarDescansos();

function analizarDia(fecha, registro, hoyISO) {
  const [y, m, d] = fecha.split('-').map(Number);
  const dow = new Date(y, m - 1, d).getDay();
  const finde = dow === 0 || dow === 6;
  const marcas = registro ? dedupe(registro.m) : [];
  const incidencia = registro ? (registro.i || []).filter(Boolean).join(' · ') : '';
  const inc = incidencia.toLowerCase();
  const dia = { fecha, y, m: m - 1, d, dow, finde, marcas, incidencia, status: 'off', nota: '' };

  if (marcas.length) {
    const entrada = marcas[0];
    const diff = aSegundos(entrada) - 9 * 3600;
    const minutos = Math.abs(Math.round(diff / 60));
    const estilo = registro && registro.e ? registro.e[0] : null;
    let tarde;
    if (estilo === 'clase_narajna' || estilo === 'clase_rojo') tarde = true;
    else if (estilo === 'clase_verde') tarde = false;
    else tarde = diff > 0;
    if (finde) {
      dia.status = 'guardia';
      dia.nota = DESCANSOS.has(fecha) ? 'Guardia en día de descanso programado' : 'Jornada de guardia';
    } else if (!tarde) {
      dia.status = 'ontime';
      dia.nota = diff <= 0
        ? `Entrada ${hhmm(entrada)} h · ${minutos} min antes`
        : `Entrada ${hhmm(entrada)} h · dentro de tolerancia GTH`;
    } else {
      dia.status = 'late';
      dia.nota = diff > 0
        ? `Entrada ${hhmm(entrada)} h · ${minutos} min tarde`
        : `Entrada ${hhmm(entrada)} h · marcada tarde en GTH`;
    }
    if (incidencia) dia.nota += ' · ' + incidencia;
    return dia;
  }
  if (finde) {
    dia.status = 'off';
    if (DESCANSOS.has(fecha)) dia.nota = 'Día de descanso · cada 2 semanas (último: 19 dic)';
    else dia.nota = incidencia || 'Fin de semana · Sin jornada laboral';
  } else if (inc.includes('vacacion')) {
    dia.status = 'vacaciones';
    dia.nota = incidencia || 'Vacaciones';
  } else if (inc) {
    dia.status = 'off';
    dia.nota = incidencia;
  } else if (fecha > hoyISO) {
    dia.status = 'future';
    dia.nota = 'Jornada programada · 09:00 h';
  } else if (!registro) {
    dia.status = 'nodata';
    dia.nota = 'Sin datos en el corte de GTH';
  } else {
    dia.status = 'absent';
    dia.nota = 'No asistió · Sin registro de entrada';
  }
  return dia;
}

function detalleMarcas(dia) {
  const m = dia.marcas;
  if (!m.length) return ['--:--', '--:--', '--:--', '--:--'];
  const entrada = m[0];
  const salida = m.length > 1 ? m[m.length - 1] : '';
  const medias = m.slice(1, m.length - 1);
  let comidaOut = '';
  let comidaIn = '';
  for (const t of medias) {
    const s = aSegundos(t);
    if (!comidaOut && s >= 13 * 3600 && s <= 16.5 * 3600) {
      comidaOut = t;
    } else if (comidaOut && !comidaIn && s > aSegundos(comidaOut) && s <= aSegundos(comidaOut) + 5400) {
      comidaIn = t;
    }
  }
  return [hhmm(entrada), hhmm(comidaOut), hhmm(comidaIn), hhmm(salida)];
}

export class AsistenciaView {
  constructor(store, form, onTagClick) {
    this.store = store;
    this.container = document.getElementById('view-asistencias');
    this.cache = new Map();
    this.loading = new Set();
    this.empleado = '13010';
    this.meses = [];
    this.mesIdx = 0;
    this.diaSel = 1;
    this.filtro = null;
    this.rango = 'trim';
    this.error = '';
    this.container.addEventListener('click', (e) => this._onClick(e));
    this._iniciar();
  }

  _hoyISO() {
    const h = new Date();
    return fechaISO(h.getFullYear(), h.getMonth(), h.getDate());
  }

  _estadoHtml(mensaje, conBoton) {
    return `<div class="as-wrap"><section class="as-card"><p class="as-note">${esc(mensaje)}</p>${
      conBoton ? '<button type="button" class="btn btn-secondary as-today" data-as-action="reload">Reintentar</button>' : ''
    }</section></div>`;
  }

  async _json(url) {
    const res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
    let datos = null;
    try {
      datos = await res.json();
    } catch {
      datos = null;
    }
    if (!res.ok || !datos || datos.ok !== true) {
      throw new Error((datos && datos.error) || `Error ${res.status}`);
    }
    return datos;
  }

  async _iniciar() {
    this.container.innerHTML = this._estadoHtml('Cargando asistencias…', false);
    try {
      const data = await this._json(`${API}?meses=1`);
      if (!Array.isArray(data.meses) || !data.meses.length) throw new Error('Sin meses de asistencia');
      this.empleado = data.empleado || this.empleado;
      this.meses = data.meses;
      const hoy = new Date();
      const keyHoy = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
      let idx = this.meses.indexOf(keyHoy);
      if (idx < 0) idx = this.meses.length - 1;
      this.mesIdx = idx;
      this.diaSel = Math.min(hoy.getDate(), this._diasDelMes(idx));
      this.error = '';
      await this._cargarMes(idx);
      this.render();
      this._cargarRango();
    } catch (err) {
      this.error = err.message || 'Error';
      this.container.innerHTML = this._estadoHtml(`No se pudo cargar la asistencia: ${this.error}`, true);
    }
  }

  _claveMes(idx) {
    return this.meses[idx] || '';
  }

  _anioMes(idx) {
    const [y, m] = this._claveMes(idx).split('-').map(Number);
    return { y, m: m - 1 };
  }

  _diasDelMes(idx) {
    const { y, m } = this._anioMes(idx);
    return new Date(y, m + 1, 0).getDate();
  }

  _labelMes(idx) {
    const { y, m } = this._anioMes(idx);
    return `${capitalizar(MESES[m])} ${y}`;
  }

  async _cargarMes(idx, forzar = false) {
    const key = this._claveMes(idx);
    if (!key) return;
    if (this.cache.has(key) && !forzar) return;
    this.loading.add(key);
    try {
      const data = await this._json(`${API}?mes=${encodeURIComponent(key)}`);
      if (!Array.isArray(data.dias)) throw new Error('Mes inválido');
      this.cache.set(key, data.dias);
      this.error = '';
    } finally {
      this.loading.delete(key);
    }
  }

  _mesesDelRango() {
    let desde = 9;
    if (this.rango === 'sem') desde = 6;
    else if (this.rango === 'year') desde = 0;
    const out = [];
    for (let m = desde; m < 12; m++) out.push(`2026-${String(m + 1).padStart(2, '0')}`);
    return out;
  }

  async _cargarRango() {
    const keys = this._mesesDelRango().filter((k) => this.meses.includes(k) && !this.cache.has(k));
    for (const key of keys) {
      const idx = this.meses.indexOf(key);
      try {
        await this._cargarMes(idx);
      } catch (err) {
        this.error = err.message || 'Error';
      }
    }
    if (keys.length && this.meses.length && this.cache.has(this._claveMes(this.mesIdx))) {
      this.render();
    }
  }

  async _abrirMes(idx) {
    if (idx < 0 || idx >= this.meses.length) return;
    this.mesIdx = idx;
    this.filtro = null;
    const key = this._claveMes(idx);
    if (!this.cache.has(key)) {
      this.diaSel = 1;
      this.render();
      try {
        await this._cargarMes(idx);
      } catch (err) {
        this.error = err.message || 'Error';
      }
      this.render();
      return;
    }
    const hoy = new Date();
    const { y, m } = this._anioMes(idx);
    this.diaSel = (hoy.getFullYear() === y && hoy.getMonth() === m)
      ? Math.min(hoy.getDate(), this._diasDelMes(idx))
      : 1;
    this.render();
  }

  async _consultarMes() {
    const idx = this.mesIdx;
    const key = this._claveMes(idx);
    this.error = '';
    this.render();
    try {
      await this._cargarMes(idx, true);
      this.diaSel = Math.min(this.diaSel, this._diasDelMes(idx));
    } catch (err) {
      this.error = err.message || 'Error';
    }
    if (key) this.render();
  }

  _onClick(e) {
    const btn = e.target.closest('button');
    if (!btn || !this.container.contains(btn)) return;
    const action = btn.dataset.asAction;
    if (action === 'prev') { this._abrirMes(this.mesIdx - 1); return; }
    if (action === 'next') { this._abrirMes(this.mesIdx + 1); return; }
    if (action === 'refresh') { this._consultarMes(); return; }
    if (action === 'reload') { this._iniciar(); return; }
    if (action === 'today') {
      const hoy = new Date();
      const keyHoy = `${hoy.getFullYear()}-${String(hoy.getMonth() + 1).padStart(2, '0')}`;
      let idx = this.meses.indexOf(keyHoy);
      if (idx < 0) idx = this.meses.length - 1;
      this._abrirMes(idx);
      return;
    }
    if (btn.dataset.asFilter) {
      const f = btn.dataset.asFilter;
      this.filtro = this.filtro === f ? null : f;
      this.render();
      return;
    }
    if (btn.dataset.asDay) {
      this.diaSel = Number(btn.dataset.asDay);
      this.render();
      return;
    }
    if (btn.dataset.asRange) {
      this.rango = btn.dataset.asRange;
      this.render();
      this._cargarRango();
      return;
    }
    if (btn.dataset.asFecha) {
      const readout = this.container.querySelector('#as-readout');
      const dia = this._diaDesdeCache(btn.dataset.asFecha);
      if (readout && dia) {
        const mete = dia.marcas.length ? ` (${hhmm(dia.marcas[0])})` : '';
        const corte = desfaseCorte(dia.d) ? ' · Corte' : '';
        readout.textContent = `${dia.d} ${MESES_CORTOS[dia.m]} · ${META[dia.status]}${mete}${corte}`;
      }
    }
  }

  _diaDesdeCache(fecha) {
    const key = fecha.slice(0, 7);
    const dias = this.cache.get(key);
    if (!dias) return analizarDia(fecha, null, this._hoyISO());
    const reg = dias.find((x) => x.f === fecha) || null;
    return analizarDia(fecha, reg, this._hoyISO());
  }

  _bloques() {
    const bloques = [];
    for (const key of this._mesesDelRango()) {
      const [y, m] = key.split('-').map(Number);
      const totalDias = new Date(y, m, 0).getDate();
      const dias = this.meses.includes(key) ? this.cache.get(key) : null;
      const mapa = dias ? new Map(dias.map((x) => [x.f, x])) : null;
      for (let d = 1; d <= totalDias; d++) {
        const fecha = fechaISO(y, m - 1, d);
        const dia = analizarDia(fecha, mapa ? mapa.get(fecha) || null : null, this._hoyISO());
        const corte = desfaseCorte(d);
        const clases = ['as-block', this.rango === 'year' ? 'as-block-sm' : '', `as-block-${dia.status}`];
        if (corte && dia.status !== 'nodata') clases.push('as-block-cutoff');
        bloques.push(`<button type="button" class="${clases.filter(Boolean).join(' ')}" data-as-fecha="${fecha}" aria-label="${esc(`${d} ${MESES_CORTOS[m - 1]}: ${META[dia.status]}`)}" title="${esc(`${d} ${MESES_CORTOS[m - 1]} · ${META[dia.status]}`)}"></button>`);
      }
    }
    return bloques.join('');
  }

  render() {
    if (!this.meses.length) return;
    const idx = this.mesIdx;
    const key = this._claveMes(idx);
    const { y, m } = this._anioMes(idx);
    const diasMes = this._diasDelMes(idx);
    const hoyISO = this._hoyISO();
    const cargando = this.loading.has(key);
    const diasCache = this.cache.get(key);
    const mapa = diasCache ? new Map(diasCache.map((x) => [x.f, x])) : null;

    const dias = [];
    const conteo = { ontime: 0, late: 0, absent: 0 };
    for (let d = 1; d <= diasMes; d++) {
      const fecha = fechaISO(y, m, d);
      const dia = analizarDia(fecha, mapa ? mapa.get(fecha) || null : null, hoyISO);
      dias.push(dia);
      if (conteo[dia.status] !== undefined) conteo[dia.status]++;
    }
    const total = conteo.ontime + conteo.late + conteo.absent;
    const pct = total > 0 ? Math.round((conteo.ontime / total) * 100) : 0;

    const primerDow = new Date(y, m, 1).getDay();
    const celdas = [];
    for (let i = 0; i < primerDow; i++) celdas.push('<span class="as-cell as-spacer" aria-hidden="true"></span>');
    for (const dia of dias) {
      const esSel = dia.d === this.diaSel;
      const corte = desfaseCorte(dia.d);
      const atenuada = this.filtro && dia.status !== this.filtro;
      const clases = ['as-cell', `as-${dia.status}`];
      if (esSel) clases.push('as-selected');
      else if (corte) clases.push('as-cutoff');
      if (atenuada) clases.push('as-dim');
      const aria = `${dia.d} de ${MESES[m]}: ${META[dia.status]}${corte ? ` (${corte})` : ''}`;
      celdas.push(`<button type="button" class="${clases.join(' ')}" data-as-day="${dia.d}" aria-label="${esc(aria)}" aria-pressed="${esSel ? 'true' : 'false'}">${dia.d}</button>`);
    }

    const sel = dias[Math.min(Math.max(this.diaSel, 1), diasMes) - 1];
    const pill = desfaseCorte(sel.d);
    const marcas = detalleMarcas(sel);
    const punches = ['Entrada', 'Salida comida', 'Regreso comida', 'Salida'].map((rotulo, i) =>
      `<div class="as-punch"><span class="as-punch-label">${rotulo}</span><span class="as-punch-time">${esc(marcas[i])}</span></div>`
    ).join('');

    const chips = [['ontime', 'A tiempo'], ['late', 'Tarde'], ['absent', 'No asistió']].map(([clave, texto]) => {
      const activo = this.filtro === clave;
      const dim = this.filtro && !activo;
      return `<button type="button" class="as-chip as-chip-${clave}${activo ? ' as-chip-active' : ''}${dim ? ' as-dim' : ''}" data-as-filter="${clave}" aria-pressed="${activo ? 'true' : 'false'}">
        <span class="as-dot as-dot-${clave}" aria-hidden="true"></span>
        <span>${texto}</span>
        <span class="as-chip-count">${conteo[clave]}</span>
      </button>`;
    }).join('');

    const rangos = [['trim', 'Trimestre'], ['sem', 'Semestre'], ['year', 'Año']].map(([clave, texto]) => {
      const activo = this.rango === clave;
      return `<button type="button" class="as-range${activo ? ' as-range-active' : ''}" data-as-range="${clave}" aria-pressed="${activo ? 'true' : 'false'}">${texto}</button>`;
    }).join('');

    let subtitulo = 'Bloques diarios · Trimestre oct–dic 2026';
    if (this.rango === 'sem') subtitulo = 'Bloques diarios · Semestre jul–dic 2026';
    else if (this.rango === 'year') subtitulo = 'Bloques diarios · Año completo 2026';

    const deshabilitarPrev = idx === 0 ? ' disabled' : '';
    const deshabilitarNext = idx === this.meses.length - 1 ? ' disabled' : '';

    this.container.innerHTML = `
      <div class="as-wrap">
        <header class="as-head">
          <div>
            <h2 class="as-title">Asistencia</h2>
            <p class="as-sub">Empleado ${esc(this.empleado)} · datos GTH por mes (se consultan bajo demanda)</p>
          </div>
          <button type="button" class="btn btn-secondary as-today" data-as-action="today">Hoy</button>
        </header>

        ${this.error ? `<p class="as-error" role="alert">${esc(this.error)}</p>` : ''}

        <section class="as-card" aria-label="Calendario mensual de asistencia">
          <div class="as-card-head">
            <button type="button" class="as-icon-btn" data-as-action="prev" aria-label="Mes anterior"${deshabilitarPrev}>‹</button>
            <div class="as-month">
              <h3 class="as-month-title">${esc(this._labelMes(idx))}</h3>
              <span class="as-rate" role="status">${cargando ? '…' : `${pct}%`}</span>
            </div>
            <button type="button" class="as-icon-btn" data-as-action="next" aria-label="Mes siguiente"${deshabilitarNext}>›</button>
          </div>

          <div class="as-filters" role="group" aria-label="Filtrar por estado">${chips}</div>

          <button type="button" class="as-consultar" data-as-action="refresh"${cargando ? ' disabled' : ''}>${cargando ? 'Consultando…' : '↻ Consultar mes'}</button>

          ${!diasCache && !cargando ? '<p class="as-note">Sin datos cargados para este mes.</p>' : ''}
          ${cargando && !diasCache ? '<p class="as-note">Cargando mes…</p>' : ''}

          <div class="as-weekdays" aria-hidden="true">${LETRAS_SEMANA.map((d) => `<span>${d}</span>`).join('')}</div>
          <div class="as-grid" role="grid" aria-label="Días del mes">${celdas.join('')}</div>
        </section>

        <section class="as-detail" aria-live="polite">
          <div class="as-detail-head">
            <h3 class="as-detail-date">${NOMBRES_DIA[sel.dow]} ${sel.d} ${MESES_CORTOS[sel.m]}</h3>
            ${pill ? `<span class="as-pill">${esc(pill)}</span>` : ''}
            <span class="as-badge as-badge-${sel.status}">
              <span class="as-dot as-dot-${sel.status}" aria-hidden="true"></span>
              <span>${META[sel.status]}</span>
            </span>
          </div>
          <p class="as-note">${esc(sel.nota)}</p>
          <div class="as-punches">${punches}</div>
        </section>

        <section class="as-card" aria-label="Mapa global de asistencia">
          <div class="as-card-head as-card-head-wrap">
            <div>
              <h3 class="as-month-title">Mapa de asistencia</h3>
              <p class="as-sub">${subtitulo}</p>
            </div>
            <div class="as-ranges" role="group" aria-label="Rango del mapa">${rangos}</div>
          </div>
          <div class="as-defrag" role="grid" aria-label="Bloques condensados de asistencia">${this._bloques()}</div>
          <p class="as-readout" id="as-readout">Toca un bloque para ver el detalle.</p>
          <div class="as-legend">
            <span><i class="as-dot as-dot-ontime"></i>A tiempo</span>
            <span><i class="as-dot as-dot-late"></i>Tarde</span>
            <span><i class="as-dot as-dot-absent"></i>No asistió</span>
            <span><i class="as-dot as-dot-guardia"></i>Guardia</span>
            <span><i class="as-dot as-dot-off"></i>Descanso / sin registro</span>
          </div>
        </section>

        <p class="as-foot">Cortes de nómina (según avisos de Nóminas): descarga de incidencias los días 7 y 23 de cada mes a las 10:30 h; el día anterior (6 y 22) es el último para capturar, corregir o aprobar incidencias. Actualizaciones tras la descarga: 8:10, 11:10, 14:10, 17:10 y 20:10 h. Descanso cada 2 semanas; el último fue el 19 de diciembre. Desde el 01/12/2026 Nóminas ya no captura incidencias ni modifica horarios, y lo no aprobado en tiempo no se reintegra.</p>
      </div>`;
  }
}
