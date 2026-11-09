const TYPE_PREFIXES = {
  tarea: 'task',
  nota: 'note',
  evento: 'event',
  gasto: 'gasto',
};

const PRIORITIES = {
  baja: 3,
  media: 2,
  alta: 1,
};

const TAG_PATTERN = /^#[\p{L}\p{N}_-]+$/u;
const AMOUNT_PATTERN = /^\$\d{1,10}(?:[.,]\d{1,2})?$/;

function isIsoDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 1 || month < 1 || month > 12) return false;

  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day >= 1 && day <= daysInMonth[month - 1];
}

export function parseQuickCapture(text) {
  if (typeof text !== 'string') {
    return { ok: false, error: 'Escribe un título para continuar.' };
  }

  let remaining = text.trim();
  let type = 'task';
  const prefix = /^(tarea|nota|evento|gasto):\s*/i.exec(remaining);
  const explicitGasto = prefix?.[1].toLowerCase() === 'gasto';
  if (prefix) {
    type = TYPE_PREFIXES[prefix[1].toLowerCase()];
    remaining = remaining.slice(prefix[0].length);
  }

  const tags = [];
  const data = { type, tags };
  let hasAmount = false;
  let hasDate = false;
  let hasPriority = false;
  const titleParts = [];

  for (const token of remaining.split(/\s+/).filter(Boolean)) {
    if (token.startsWith('#')) {
      if (!TAG_PATTERN.test(token)) {
        return { ok: false, error: 'Las etiquetas solo pueden contener letras, números, guion y guion bajo.' };
      }
      const tag = token.slice(1);
      if (!tags.includes(tag)) tags.push(tag);
      continue;
    }

    if (token.startsWith('@')) {
      const date = token.slice(1);
      if (hasDate || !isIsoDate(date)) {
        return { ok: false, error: 'La fecha debe ser una fecha real con formato AAAA-MM-DD.' };
      }
      data.fecha_inicio = date;
      hasDate = true;
      continue;
    }

    if (token.startsWith('!')) {
      const priority = PRIORITIES[token.slice(1).toLowerCase()];
      if (hasPriority || priority === undefined) {
        return { ok: false, error: 'La prioridad debe ser !baja, !media o !alta.' };
      }
      if (type !== 'note') data.priority = priority;
      hasPriority = true;
      continue;
    }

    if (token.startsWith('$')) {
      if (!explicitGasto) {
        return { ok: false, error: 'El monto solo se permite con el tipo explícito gasto:.' };
      }
      if (hasAmount) {
        return { ok: false, error: 'Solo se permite un monto por captura.' };
      }
      if (!AMOUNT_PATTERN.test(token)) {
        return { ok: false, error: 'El monto debe tener hasta 10 dígitos enteros y máximo 2 decimales, sin separadores de miles.' };
      }
      const amount = Number(token.slice(1).replace(',', '.'));
      if (!Number.isFinite(amount) || amount <= 0) {
        return { ok: false, error: 'El monto de un gasto debe ser mayor que cero.' };
      }
      data.monto = amount;
      hasAmount = true;
      continue;
    }

    titleParts.push(token);
  }

  const title = titleParts.join(' ').trim();
  if (!title) return { ok: false, error: 'Escribe un título para continuar.' };
  if (type === 'gasto' && !hasAmount) {
    return { ok: false, error: 'Para registrar un gasto, incluye un monto mayor que cero, por ejemplo $125.50.' };
  }

  return { ok: true, data: { ...data, title } };
}
