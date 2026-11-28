import { CalendarDate } from '@internationalized/date';
import { formatTime } from './timeFormat.js';

export { formatTime };

export const SPANISH_MONTHS = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

export const SPANISH_MONTHS_SHORT = [
  'Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun',
  'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'
];

export const SPANISH_WEEKDAYS_SHORT = ['Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sá', 'Do'];

export function stepYearMonth(year, month, deltaMonths) {
  const totalMonths = year * 12 + (month - 1) + deltaMonths;
  const minTotal = 1900 * 12;
  const maxTotal = 2100 * 12 + 11;
  const clamped = Math.min(maxTotal, Math.max(minTotal, totalMonths));
  return {
    year: Math.floor(clamped / 12),
    month: (clamped % 12) + 1,
  };
}

export function compareYearMonth(a, b) {
  if (!a || !b) return 0;
  if (a.year !== b.year) return a.year < b.year ? -1 : 1;
  if (a.month !== b.month) return a.month < b.month ? -1 : 1;
  return 0;
}

export function buildCalendarMonthGrid(year, month) {
  const jsFirstDay = new Date(year, month - 1, 1).getDay();
  // ISO Monday start: Lu=0, Ma=1, ..., Do=6
  const startOffset = (jsFirstDay + 6) % 7;
  const daysInCurrent = getDaysInMonth(year, month);

  const prev = stepYearMonth(year, month, -1);
  const daysInPrev = getDaysInMonth(prev.year, prev.month);
  const next = stepYearMonth(year, month, 1);

  const cells = [];

  for (let i = startOffset - 1; i >= 0; i--) {
    const day = daysInPrev - i;
    const date = new CalendarDate(prev.year, prev.month, day);
    cells.push({
      date,
      isOutsideMonth: true,
      key: `${prev.year}-${String(prev.month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    });
  }

  for (let day = 1; day <= daysInCurrent; day++) {
    const date = new CalendarDate(year, month, day);
    cells.push({
      date,
      isOutsideMonth: false,
      key: `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
    });
  }

  let nextDay = 1;
  while (cells.length < 42) {
    const date = new CalendarDate(next.year, next.month, nextDay);
    cells.push({
      date,
      isOutsideMonth: true,
      key: `${next.year}-${String(next.month).padStart(2, '0')}-${String(nextDay).padStart(2, '0')}`,
    });
    nextDay++;
  }

  return cells;
}

export function getDaysInMonth(year, month) {
  if (!Number.isInteger(year) || !Number.isInteger(month) || month < 1 || month > 12) {
    return 0;
  }
  return new Date(year, month, 0).getDate();
}

export function clampDayToMonth(day, month, year) {
  const maxDay = getDaysInMonth(year, month);
  if (maxDay === 0) return 1;
  return Math.min(maxDay, Math.max(1, day));
}

export function buildValidCalendarDate(day, month, year) {
  const d = Number(day);
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y)) return null;
  if (y < 1900 || y > 2100) return null;
  if (m < 1 || m > 12) return null;
  const maxDay = getDaysInMonth(y, m);
  if (d < 1 || d > maxDay) return null;
  return new CalendarDate(y, m, d);
}

export function resolveDateSegmentInput(prevValue, rawNextValue, maxDigits, isFreshEntry, isDeletion = false) {
  const digits = String(rawNextValue ?? '').replace(/\D/g, '');
  if (!digits) return '';

  if (isFreshEntry) {
    if (isDeletion) return '';
    const prev = String(prevValue ?? '').replace(/\D/g, '');
    if (prev && digits.length > prev.length) {
      if (digits.startsWith(prev)) {
        return digits.slice(prev.length, prev.length + maxDigits);
      }
      if (digits.endsWith(prev)) {
        return digits.slice(0, digits.length - prev.length).slice(0, maxDigits);
      }
    }
    return digits.slice(0, maxDigits);
  }

  return digits.slice(0, maxDigits);
}

export function parseValueToCalendarDate(val) {
  if (!val) return null;
  if (typeof val === 'number') {
    const y = Math.floor(val / 10000);
    const m = Math.floor((val % 10000) / 100);
    const d = val % 100;
    return new CalendarDate(y, m, d);
  }
  if (typeof val === 'string') {
    if (val.includes('-')) {
      const parts = val.split('-').map(Number);
      if (parts.length === 3 && !parts.some(isNaN)) {
        return new CalendarDate(parts[0], parts[1], parts[2]);
      }
    }
    const num = Number(val);
    if (!isNaN(num)) return parseValueToCalendarDate(num);
  }
  if (val instanceof Date) {
    return new CalendarDate(val.getFullYear(), val.getMonth() + 1, val.getDate());
  }
  return null;
}

export function parseValueToTime(val) {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    const h = Math.floor(val / 100);
    const m = val % 100;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return { hour: h, minute: m };
    }
  }
  if (typeof val === 'string') {
    if (val.includes(':')) {
      const parts = val.split(':').map(Number);
      if (!isNaN(parts[0]) && !isNaN(parts[1])) {
        const h = Math.min(23, Math.max(0, parts[0]));
        const m = Math.min(59, Math.max(0, parts[1]));
        return { hour: h, minute: m };
      }
    }
    const num = Number(val);
    if (!isNaN(num)) return parseValueToTime(num);
  }
  return null;
}

export function calculateMonthGridPadding(year, month) {
  const jsFirstDay = new Date(year, month - 1, 1).getDay();
  // ISO Monday start: Lun=0, Mar=1, ..., Dom=6
  const startOffset = (jsFirstDay + 6) % 7;
  const daysInMonth = new Date(year, month, 0).getDate();
  const totalSlots = startOffset + daysInMonth;
  const weeksCount = Math.ceil(totalSlots / 7);
  const paddingWeeks = Math.max(0, 6 - weeksCount);
  return { weeksCount, paddingWeeks, totalRows: weeksCount + paddingWeeks };
}

export function formatMonthYearHeading(year, month) {
  const monthName = SPANISH_MONTHS[month - 1] || '';
  return `${monthName} ${year}`;
}

/**
 * Calcula la mejor colocación para un popover grande (p. ej. calendario) en escritorio
 * garantizando que quepa completo en pantalla sin recortarse:
 * bottom -> top -> right -> left -> dialog centrado.
 *
 * @param {{ top: number, bottom: number, left: number, right: number }} triggerRect
 * @param {{ width: number, height: number }} viewport
 * @param {{ width: number, height: number }} [popoverSize]
 * @param {number} [margin]
 * @returns {{ mode: 'popover' | 'dialog', side: 'bottom' | 'top' | 'right' | 'left', align: 'start' | 'center' }}
 */
export function computePopoverPlacement(
  triggerRect,
  viewport,
  popoverSize = { width: 304, height: 425 },
  margin = 12
) {
  if (!triggerRect || !viewport) {
    return { mode: 'popover', side: 'bottom', align: 'start' };
  }

  const gap = 8;
  const neededH = popoverSize.height + gap + margin;
  const neededW = popoverSize.width + gap + margin;

  const spaceBelow = viewport.height - triggerRect.bottom;
  const spaceAbove = triggerRect.top;
  const spaceRight = viewport.width - triggerRect.right;
  const spaceLeft = triggerRect.left;

  if (spaceBelow >= neededH) {
    return { mode: 'popover', side: 'bottom', align: 'start' };
  }
  if (spaceAbove >= neededH) {
    return { mode: 'popover', side: 'top', align: 'start' };
  }
  if (spaceRight >= neededW) {
    return { mode: 'popover', side: 'right', align: 'center' };
  }
  if (spaceLeft >= neededW) {
    return { mode: 'popover', side: 'left', align: 'center' };
  }
  return { mode: 'dialog', side: 'bottom', align: 'center' };
}
