import { esc } from '../../helpers.js';
import { ASISTENCIAS } from './asistenciaData.js';

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const MESES_CORTOS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const NOMBRES_DIA = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const DIAS_SEMANA = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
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

function analizarDia(fecha, registro) {
  const [y, m, d] = fecha.split('-').map(Number);
  const dow = (new Date(y, m - 1, d).getDay() + 6) % 7;
  const finde = dow >= 5;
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
      dia.nota = 'Jornada de guardia';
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
    dia.nota = incidencia || 'Fin de semana · Sin jornada laboral';
  } else if (inc.includes('vacacion')) {
    dia.status = 'vacaciones';
    dia.nota = incidencia || 'Vacaciones';
  } else if (inc) {
    dia.status = 'off';
    dia.nota = incidencia;
  } else if (fecha > ASISTENCIAS.fin) {
    dia.status = 'future';
    dia.nota = 'Jornada programada · 09:00 h';
  } else {
    dia.status = 'absent';
    dia.nota = 'No asistió · Sin registro de entrada';
  }
  return dia;
}

const REGISTRO_POR_FECHA = new Map(ASISTENCIAS.dias.map((d) => [d.f, d]));
const CACHE_DIAS = new Map();

function diaDe(fecha) {
  if (CACHE_DIAS.has(fecha)) return CACHE_DIAS.get(fecha);
  let dia;
  if (fecha < ASISTENCIAS.inicio || fecha > ASISTENCIAS.fin) {
    const [y, m, d] = fecha.split('-').map(Number);
    const dow = (new Date(y, m - 1, d).getDay() + 6) % 7;
    const finde = dow >= 5;
    let status = 'nodata';
    let nota = 'Sin datos en el corte de GTH';
    if (finde) {
      status = 'off';
      nota = 'Fin de semana · Sin jornada laboral';
    } else if (fecha > ASISTENCIAS.fin) {
      status = 'future';
      nota = 'Jornada programada · 09:00 h';
    }
    dia = { fecha, y, m: m - 1, d, dow, finde, marcas: [], incidencia: '', status, nota };
  } else {
    dia = analizarDia(fecha, REGISTRO_POR_FECHA.get(fecha));
  }
  CACHE_DIAS.set(fecha, dia);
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

function capitalizar(texto) {
  return texto.charAt(0).toUpperCase() + texto.slice(1);
}

function listaMeses() {
  const [yi, mi] = ASISTENCIAS.inicio.split('-').map(Number);
  const [yf, mf] = ASISTENCIAS.fin.split('-').map(Number);
  const out = [];
  let y = yi;
  let m = mi - 1;
  while (y < yf || (y === yf && m <= mf - 1)) {
    out.push({ y, m, label: `${capitalizar(MESES[m])} ${y}` });
    m++;
    if (m > 11) {
      m = 0;
      y++;
    }
  }
  return out;
}

function fechaISO(y, m, d) {
  return `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export class AsistenciaView {
  constructor(store, form, onTagClick) {
    this.store = store;
    this.container = document.getElementById('view-asistencias');
    this.meses = listaMeses();
    const hoy = new Date();
    let idx = this.meses.findIndex((mm) => mm.y === hoy.getFullYear() && mm.m === hoy.getMonth());
    if (idx < 0) idx = this.meses.length - 1;
    this.mesIdx = idx;
    this.diaSel = Math.min(hoy.getDate(), this._diasDelMes(this.mesIdx));
    this.filtro = null;
    this.rango = 'trim';
    this.container.addEventListener('click', (e) => this._onClick(e));
    this.render();
  }

  _diasDelMes(idx) {
    const mm = this.meses[idx];
    return new Date(mm.y, mm.m + 1, 0).getDate();
  }

  _irHoy() {
    const hoy = new Date();
    let idx = this.meses.findIndex((mm) => mm.y === hoy.getFullYear() && mm.m === hoy.getMonth());
    if (idx < 0) idx = this.meses.length - 1;
    this.mesIdx = idx;
    this.diaSel = Math.min(hoy.getDate(), this._diasDelMes(idx));
    this.filtro = null;
    this.render();
  }

  _onClick(e) {
    const btn = e.target.closest('button');
    if (!btn || !this.container.contains(btn)) return;
    const action = btn.dataset.asAction;
    if (action === 'prev' || action === 'next') {
      const next = this.mesIdx + (action === 'prev' ? -1 : 1);
      if (next < 0 || next >= this.meses.length) return;
      this.mesIdx = next;
      this.filtro = null;
      const mm = this.meses[next];
      const hoy = new Date();
      this.diaSel = (hoy.getFullYear() === mm.y && hoy.getMonth() === mm.m)
        ? Math.min(hoy.getDate(), this._diasDelMes(next))
        : 1;
      this.render();
      return;
    }
    if (action === 'today') {
      this._irHoy();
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
      return;
    }
    if (btn.dataset.asFecha) {
      const readout = this.container.querySelector('#as-readout');
      if (readout) readout.textContent = this._lecturaBloque(btn.dataset.asFecha);
    }
  }

  _lecturaBloque(fecha) {
    const dia = diaDe(fecha);
    const mete = dia.marcas.length ? ` (${hhmm(dia.marcas[0])})` : '';
    const corte = desfaseCorte(dia.d) ? ' · Corte' : '';
    return `${dia.d} ${MESES_CORTOS[dia.m]} · ${META[dia.status]}${mete}${corte}`;
  }

  render() {
    const mes = this.meses[this.mesIdx];
    const diasMes = this._diasDelMes(this.mesIdx);
    const dias = [];
    const conteo = { ontime: 0, late: 0, absent: 0 };
    for (let d = 1; d <= diasMes; d++) {
      const dia = diaDe(fechaISO(mes.y, mes.m, d));
      dias.push(dia);
      if (conteo[dia.status] !== undefined) conteo[dia.status]++;
    }
    const total = conteo.ontime + conteo.late + conteo.absent;
    const pct = total > 0 ? Math.round((conteo.ontime / total) * 100) : 0;

    const primerDow = (new Date(mes.y, mes.m, 1).getDay() + 6) % 7;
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
      const aria = `${dia.d} de ${MESES[mes.m]}: ${META[dia.status]}${corte ? ` (${corte})` : ''}`;
      celdas.push(`<button type="button" class="${clases.join(' ')}" data-as-day="${dia.d}" aria-label="${esc(aria)}" aria-pressed="${esSel ? 'true' : 'false'}">${dia.d}</button>`);
    }

    const sel = diaDe(fechaISO(mes.y, mes.m, this.diaSel));
    const pill = desfaseCorte(sel.d);
    const marcas = detalleMarcas(sel);
    const punctual = ['<span class="as-punch-label">Entrada</span><span class="as-punch-time">%T%</span>',
      '<span class="as-punch-label">Salida comida</span><span class="as-punch-time">%T%</span>',
      '<span class="as-punch-label">Regreso comida</span><span class="as-punch-time">%T%</span>',
      '<span class="as-punch-label">Salida</span><span class="as-punch-time">%T%</span>']
      .map((tpl, i) => tpl.replace('%T%', esc(marcas[i]))).join('');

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

    let startMonth = 9;
    let subtitulo = 'Bloques diarios · Trimestre oct–dic 2026';
    if (this.rango === 'sem') {
      startMonth = 6;
      subtitulo = 'Bloques diarios · Semestre jul–dic 2026';
    } else if (this.rango === 'year') {
      startMonth = 0;
      subtitulo = 'Bloques diarios · Año completo 2026';
    }
    const bloques = [];
    for (let mIdx = startMonth; mIdx < 12; mIdx++) {
      const totalDias = new Date(2026, mIdx + 1, 0).getDate();
      for (let d = 1; d <= totalDias; d++) {
        const fecha = fechaISO(2026, mIdx, d);
        const dia = diaDe(fecha);
        const corte = desfaseCorte(d);
        const clases = ['as-block', this.rango === 'year' ? 'as-block-sm' : '', `as-block-${dia.status}`];
        if (corte && dia.status !== 'nodata') clases.push('as-block-cutoff');
        bloques.push(`<button type="button" class="${clases.filter(Boolean).join(' ')}" data-as-fecha="${fecha}" aria-label="${esc(`${d} ${MESES_CORTOS[mIdx]}: ${META[dia.status]}`)}" title="${esc(`${d} ${MESES_CORTOS[mIdx]} · ${META[dia.status]}`)}"></button>`);
      }
    }

    const deshabilitarPrev = this.mesIdx === 0 ? ' disabled' : '';
    const deshabilitarNext = this.mesIdx === this.meses.length - 1 ? ' disabled' : '';

    this.container.innerHTML = `
      <div class="as-wrap">
        <header class="as-head">
          <div>
            <h2 class="as-title">Asistencia</h2>
            <p class="as-sub">Empleado ${esc(ASISTENCIAS.empleado)} · datos GTH del ${esc(ASISTENCIAS.inicio)} al ${esc(ASISTENCIAS.fin)}</p>
          </div>
          <button type="button" class="btn btn-secondary as-today" data-as-action="today">Hoy</button>
        </header>

        <section class="as-card" aria-label="Calendario mensual de asistencia">
          <div class="as-card-head">
            <button type="button" class="as-icon-btn" data-as-action="prev" aria-label="Mes anterior"${deshabilitarPrev}>‹</button>
            <div class="as-month">
              <h3 class="as-month-title">${esc(mes.label)}</h3>
              <span class="as-rate" role="status">${pct}%</span>
            </div>
            <button type="button" class="as-icon-btn" data-as-action="next" aria-label="Mes siguiente"${deshabilitarNext}>›</button>
          </div>

          <div class="as-filters" role="group" aria-label="Filtrar por estado">${chips}</div>

          <div class="as-weekdays" aria-hidden="true">${DIAS_SEMANA.map((d, i) => `<span>${d}</span>`).join('')}</div>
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
          <div class="as-punches">${punctual}</div>
        </section>

        <section class="as-card" aria-label="Mapa global de asistencia">
          <div class="as-card-head as-card-head-wrap">
            <div>
              <h3 class="as-month-title">Mapa de asistencia</h3>
              <p class="as-sub">${subtitulo}</p>
            </div>
            <div class="as-ranges" role="group" aria-label="Rango del mapa">${rangos}</div>
          </div>
          <div class="as-defrag" role="grid" aria-label="Bloques condensados de asistencia">${bloques.join('')}</div>
          <p class="as-readout" id="as-readout">Toca un bloque para ver el detalle.</p>
          <div class="as-legend">
            <span><i class="as-dot as-dot-ontime"></i>A tiempo</span>
            <span><i class="as-dot as-dot-late"></i>Tarde</span>
            <span><i class="as-dot as-dot-absent"></i>No asistió</span>
            <span><i class="as-dot as-dot-guardia"></i>Guardia</span>
            <span><i class="as-dot as-dot-off"></i>Descanso / sin registro</span>
          </div>
        </section>

        <p class="as-foot">Cortes de nómina (según avisos de Nóminas): descarga de incidencias los días 7 y 23 de cada mes a las 10:30 h; el día anterior (6 y 22) es el último para capturar, corregir o aprobar incidencias. Actualizaciones tras la descarga: 8:10, 11:10, 14:10, 17:10 y 20:10 h. Desde el 01/12/2026 Nóminas ya no captura incidencias ni modifica horarios, y lo no aprobado en tiempo no se reintegra.</p>
      </div>`;
  }
}
