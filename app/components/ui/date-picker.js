'use client';

import * as React from 'react';
import {
  DateField,
  DateInput,
  DateSegment,
} from 'react-aria-components';
import { Calendar as CalendarIcon, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from './popover';
import { Dialog, DialogContent, DialogTitle } from './dialog';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from './sheet';
import { Button } from './button';
import { cn } from '@/app/utils/cn';
import { useIsDesktop } from '@/app/utils/useMediaQuery';
import {
  SPANISH_MONTHS_SHORT,
  SPANISH_WEEKDAYS_SHORT,
  parseValueToCalendarDate,
  formatMonthYearHeading,
  buildValidCalendarDate,
  clampDayToMonth,
  resolveDateSegmentInput,
  computePopoverPlacement,
  stepYearMonth,
  compareYearMonth,
  buildCalendarMonthGrid,
} from '@/app/utils/dateTimeUtils';

export { parseValueToCalendarDate };

function getTodayCalendarDate() {
  const now = new Date();
  return parseValueToCalendarDate(now);
}

function formatDateParts(date) {
  if (!date) return { day: '', month: '', year: '' };
  return {
    day: String(date.day).padStart(2, '0'),
    month: String(date.month).padStart(2, '0'),
    year: String(date.year).padStart(4, '0'),
  };
}

function toDateKey(date) {
  if (!date) return '';
  return `${date.year}-${String(date.month).padStart(2, '0')}-${String(date.day).padStart(2, '0')}`;
}

function toDatePayload(date) {
  if (!date) return { str: null, num: null, jsDate: null, key: '' };
  const str = toDateKey(date);
  const num = date.year * 10000 + date.month * 100 + date.day;
  const jsDate = new Date(date.year, date.month - 1, date.day);
  return { str, num, jsDate, key: str };
}

export function CalendarView({
  value,
  onSelect,
  onDraftChange,
  ariaLabel = 'Fecha',
  className,
}) {
  const parsedValue = React.useMemo(() => parseValueToCalendarDate(value), [value]);
  const todayDate = React.useMemo(() => getTodayCalendarDate(), []);
  const todayKey = React.useMemo(() => toDateKey(todayDate), [todayDate]);

  const [draftDate, setDraftDate] = React.useState(() => parsedValue);
  const [visibleMonth, setVisibleMonth] = React.useState(() => {
    const base = parsedValue || todayDate;
    return { year: base.year, month: base.month };
  });
  const [focusedDate, setFocusedDate] = React.useState(() => parsedValue || todayDate);
  const [viewMode, setViewMode] = React.useState('days'); // 'days' | 'months'

  const [monthSlide, setMonthSlide] = React.useState({ dir: null, seq: 0 });
  const [viewAnimSeq, setViewAnimSeq] = React.useState(0);
  const [displayPulseSeq, setDisplayPulseSeq] = React.useState(0);
  const [cellPopSeq, setCellPopSeq] = React.useState(0);

  const initialParts = React.useMemo(() => formatDateParts(parsedValue), [parsedValue]);
  const [dayInput, setDayInput] = React.useState(() => initialParts.day);
  const [monthInput, setMonthInput] = React.useState(() => initialParts.month);
  const [yearInput, setYearInput] = React.useState(() => initialParts.year);
  const [isInputInvalid, setIsInputInvalid] = React.useState(false);

  const dayInputRef = React.useRef(null);
  const monthInputRef = React.useRef(null);
  const yearInputRef = React.useRef(null);
  const freshEntryRef = React.useRef(null); // 'day' | 'month' | 'year' | null
  const skipBlurPadRef = React.useRef(null); // 'day' | 'month' | null
  const touchStartRef = React.useRef(null);
  const cellRefs = React.useRef(new Map());

  const parsedValueKey = toDateKey(parsedValue);
  const [prevValueKey, setPrevValueKey] = React.useState(parsedValueKey);
  if (parsedValueKey !== prevValueKey) {
    setPrevValueKey(parsedValueKey);
    setDraftDate(parsedValue);
    if (parsedValue) {
      setVisibleMonth({ year: parsedValue.year, month: parsedValue.month });
      setFocusedDate(parsedValue);
    }
    const parts = formatDateParts(parsedValue);
    setDayInput(parts.day);
    setMonthInput(parts.month);
    setYearInput(parts.year);
    setIsInputInvalid(false);
  }

  const gridCells = React.useMemo(
    () => buildCalendarMonthGrid(visibleMonth.year, visibleMonth.month),
    [visibleMonth.year, visibleMonth.month]
  );

  const gridWeeks = React.useMemo(() => {
    const weeks = [];
    for (let i = 0; i < gridCells.length; i += 7) {
      weeks.push(gridCells.slice(i, i + 7));
    }
    return weeks;
  }, [gridCells]);

  const emitDraft = (date) => {
    const { str, num, jsDate } = toDatePayload(date);
    onDraftChange?.(str, num, jsDate);
  };

  const commitDate = (date) => {
    const { str, num, jsDate } = toDatePayload(date);
    onSelect?.(str, num, jsDate);
  };

  const syncInputsFromDate = (date) => {
    const parts = formatDateParts(date);
    setDayInput(parts.day);
    setMonthInput(parts.month);
    setYearInput(parts.year);
    setIsInputInvalid(false);
  };

  const navigateMonth = (targetYear, targetMonth, explicitDir = null) => {
    if (targetYear === visibleMonth.year && targetMonth === visibleMonth.month) return;
    const cmp = compareYearMonth({ year: targetYear, month: targetMonth }, visibleMonth);
    const dir = explicitDir || (cmp >= 0 ? 'next' : 'prev');
    setVisibleMonth({ year: targetYear, month: targetMonth });
    setMonthSlide((prev) => ({ dir, seq: prev.seq + 1 }));
    const clampedDay = clampDayToMonth(focusedDate?.day ?? 1, targetMonth, targetYear);
    const nextFocused = buildValidCalendarDate(clampedDay, targetMonth, targetYear);
    if (nextFocused) {
      setFocusedDate(nextFocused);
    }
  };

  const stepMonth = (delta) => {
    const next = stepYearMonth(visibleMonth.year, visibleMonth.month, delta);
    navigateMonth(next.year, next.month, delta > 0 ? 'next' : 'prev');
  };

  const selectAllText = (el) => {
    if (!el) return;
    try {
      el.setSelectionRange(0, el.value.length);
    } catch {
      el.select();
    }
  };

  const tryApplyTypedDate = (nextDay, nextMonth, nextYear) => {
    if (!nextDay && !nextMonth && !nextYear) {
      setIsInputInvalid(false);
      return null;
    }
    if (nextDay.length >= 1 && nextMonth.length >= 1 && nextYear.length === 4) {
      const valid = buildValidCalendarDate(nextDay, nextMonth, nextYear);
      if (valid) {
        setDraftDate(valid);
        setFocusedDate(valid);
        if (valid.year !== visibleMonth.year || valid.month !== visibleMonth.month) {
          navigateMonth(valid.year, valid.month);
        }
        setIsInputInvalid(false);
        setCellPopSeq((s) => s + 1);
        emitDraft(valid);
        return valid;
      }
      setIsInputInvalid(true);
      return null;
    }
    setIsInputInvalid(false);
    return null;
  };

  const focusAndSelect = (ref, segmentName) => {
    const el = ref.current;
    if (!el) return;
    freshEntryRef.current = segmentName;
    el.focus();
    requestAnimationFrame(() => selectAllText(el));
  };

  const isDeleteEvent = (e) =>
    typeof e.nativeEvent?.inputType === 'string' && e.nativeEvent.inputType.startsWith('delete');

  const handleDayInputChange = (e) => {
    const isFresh = freshEntryRef.current === 'day';
    const nextVal = resolveDateSegmentInput(dayInput, e.target.value, 2, isFresh, isDeleteEvent(e));
    freshEntryRef.current = null;

    setDayInput(nextVal);
    tryApplyTypedDate(nextVal, monthInput, yearInput);

    if (nextVal.length === 2) {
      skipBlurPadRef.current = 'day';
      focusAndSelect(monthInputRef, 'month');
    }
  };

  const handleMonthInputChange = (e) => {
    const isFresh = freshEntryRef.current === 'month';
    const nextVal = resolveDateSegmentInput(monthInput, e.target.value, 2, isFresh, isDeleteEvent(e));
    freshEntryRef.current = null;

    setMonthInput(nextVal);
    tryApplyTypedDate(dayInput, nextVal, yearInput);

    if (nextVal.length === 2) {
      skipBlurPadRef.current = 'month';
      focusAndSelect(yearInputRef, 'year');
    }
  };

  const handleYearInputChange = (e) => {
    const isFresh = freshEntryRef.current === 'year';
    const nextVal = resolveDateSegmentInput(yearInput, e.target.value, 4, isFresh, isDeleteEvent(e));
    freshEntryRef.current = null;

    setYearInput(nextVal);
    tryApplyTypedDate(dayInput, monthInput, nextVal);
  };

  const handleConfirmTyped = () => {
    const hasAnyInput = Boolean(dayInput || monthInput || yearInput);
    if (hasAnyInput) {
      const valid = buildValidCalendarDate(dayInput, monthInput, yearInput);
      if (!valid) {
        setIsInputInvalid(true);
        return;
      }
      setDraftDate(valid);
      setFocusedDate(valid);
      setIsInputInvalid(false);
      commitDate(valid);
      return;
    }
    if (draftDate) {
      commitDate(draftDate);
    }
  };

  const handleGridSelect = (cellDate, { confirmImmediately = false } = {}) => {
    if (!cellDate) return;
    if (cellDate.year !== visibleMonth.year || cellDate.month !== visibleMonth.month) {
      navigateMonth(cellDate.year, cellDate.month);
    }
    setDraftDate(cellDate);
    setFocusedDate(cellDate);
    syncInputsFromDate(cellDate);
    setDisplayPulseSeq((s) => s + 1);
    setCellPopSeq((s) => s + 1);
    emitDraft(cellDate);
    if (confirmImmediately) {
      commitDate(cellDate);
    }
  };

  const handleSetToday = () => {
    const nowDate = getTodayCalendarDate();
    if (!nowDate) return;
    if (nowDate.year !== visibleMonth.year || nowDate.month !== visibleMonth.month) {
      navigateMonth(nowDate.year, nowDate.month);
    }
    setDraftDate(nowDate);
    setFocusedDate(nowDate);
    syncInputsFromDate(nowDate);
    if (viewMode !== 'days') {
      setViewMode('days');
      setViewAnimSeq((s) => s + 1);
    }
    setDisplayPulseSeq((s) => s + 1);
    setCellPopSeq((s) => s + 1);
    emitDraft(nowDate);
  };

  const handleToggleViewMode = (nextMode) => {
    if (viewMode === nextMode) return;
    setViewMode(nextMode);
    setViewAnimSeq((s) => s + 1);
  };

  const handleMonthGridSelect = (monthIndex) => {
    navigateMonth(visibleMonth.year, monthIndex);
    setViewMode('days');
    setViewAnimSeq((s) => s + 1);
  };

  const handleYearStep = (delta) => {
    const nextYear = Math.min(2100, Math.max(1900, visibleMonth.year + delta));
    navigateMonth(nextYear, visibleMonth.month, delta > 0 ? 'next' : 'prev');
  };

  const handleCellKeyDown = (e, cellDate) => {
    let targetDate = null;
    if (e.key === 'ArrowLeft') targetDate = cellDate.subtract({ days: 1 });
    else if (e.key === 'ArrowRight') targetDate = cellDate.add({ days: 1 });
    else if (e.key === 'ArrowUp') targetDate = cellDate.subtract({ days: 7 });
    else if (e.key === 'ArrowDown') targetDate = cellDate.add({ days: 7 });
    else if (e.key === 'Home') {
      const jsDow = (new Date(cellDate.year, cellDate.month - 1, cellDate.day).getDay() + 6) % 7;
      targetDate = cellDate.subtract({ days: jsDow });
    } else if (e.key === 'End') {
      const jsDow = (new Date(cellDate.year, cellDate.month - 1, cellDate.day).getDay() + 6) % 7;
      targetDate = cellDate.add({ days: 6 - jsDow });
    } else if (e.key === 'PageUp') {
      targetDate = cellDate.subtract({ months: 1 });
    } else if (e.key === 'PageDown') {
      targetDate = cellDate.add({ months: 1 });
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      handleGridSelect(cellDate);
      return;
    }

    if (!targetDate) return;
    e.preventDefault();
    if (targetDate.year !== visibleMonth.year || targetDate.month !== visibleMonth.month) {
      navigateMonth(targetDate.year, targetDate.month);
    }
    setFocusedDate(targetDate);
    const targetKey = toDateKey(targetDate);
    requestAnimationFrame(() => {
      cellRefs.current.get(targetKey)?.focus();
    });
  };

  const handleGridTouchStart = (e) => {
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleGridTouchEnd = (e) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    if (!start || !e.changedTouches?.[0]) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    if (Math.abs(dx) >= 42 && Math.abs(dx) > Math.abs(dy) * 1.3) {
      stepMonth(dx < 0 ? 1 : -1);
    }
  };

  const segmentInputClass = cn(
    'h-10 rounded-xl text-center text-base font-bold tabular-nums tracking-tight bg-[var(--surface-hover)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] placeholder:font-medium border-2 transition-colors focus:outline-none focus:bg-[var(--surface)]',
    isInputInvalid
      ? 'border-[var(--destructive)] focus:border-[var(--destructive)]'
      : 'border-transparent focus:border-[var(--accent)]'
  );

  const canConfirm = Boolean(draftDate) && !isInputInvalid;
  const draftKey = toDateKey(draftDate);
  const focusedKey = toDateKey(focusedDate);
  const headingText = formatMonthYearHeading(visibleMonth.year, visibleMonth.month);
  const slideClass =
    monthSlide.dir === 'next'
      ? 'picker-cal-slide-next'
      : monthSlide.dir === 'prev'
        ? 'picker-cal-slide-prev'
        : '';

  return (
    <div className={cn('p-1 w-[280px] flex flex-col select-none', className)}>
      {/* Display digital editable DD / MM / AAAA */}
      <div
        key={`display-${displayPulseSeq}`}
        className={cn(
          'flex items-center justify-center gap-1.5 pb-3 mb-2 border-b border-[var(--border)] rounded-xl',
          displayPulseSeq > 0 && 'picker-display-pulse'
        )}
        role="group"
        aria-label="Escribir fecha"
      >
        <input
          ref={dayInputRef}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={dayInput}
          placeholder="DD"
          aria-label="Día"
          aria-invalid={isInputInvalid || undefined}
          onFocus={(e) => {
            const el = e.currentTarget;
            freshEntryRef.current = 'day';
            requestAnimationFrame(() => selectAllText(el));
          }}
          onMouseUp={(e) => {
            if (freshEntryRef.current === 'day') {
              e.preventDefault();
              selectAllText(e.currentTarget);
            }
          }}
          onClick={(e) => {
            freshEntryRef.current = 'day';
            selectAllText(e.currentTarget);
          }}
          onBlur={() => {
            if (freshEntryRef.current === 'day') freshEntryRef.current = null;
            if (skipBlurPadRef.current === 'day') {
              skipBlurPadRef.current = null;
              return;
            }
            if (dayInput.length === 1 && Number(dayInput) >= 1) {
              const padded = `0${dayInput}`;
              setDayInput(padded);
              tryApplyTypedDate(padded, monthInput, yearInput);
            }
          }}
          onChange={handleDayInputChange}
          onKeyDown={(e) => {
            if (e.key === '/' || e.key === '-' || (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length)) {
              e.preventDefault();
              focusAndSelect(monthInputRef, 'month');
            } else if (e.key === 'Enter') {
              e.preventDefault();
              handleConfirmTyped();
            }
          }}
          className={cn(segmentInputClass, 'w-12')}
        />
        <span className="text-base font-bold text-[var(--text-muted)]">/</span>
        <input
          ref={monthInputRef}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={monthInput}
          placeholder="MM"
          aria-label="Mes"
          aria-invalid={isInputInvalid || undefined}
          onFocus={(e) => {
            const el = e.currentTarget;
            freshEntryRef.current = 'month';
            requestAnimationFrame(() => selectAllText(el));
          }}
          onMouseUp={(e) => {
            if (freshEntryRef.current === 'month') {
              e.preventDefault();
              selectAllText(e.currentTarget);
            }
          }}
          onClick={(e) => {
            freshEntryRef.current = 'month';
            selectAllText(e.currentTarget);
          }}
          onBlur={() => {
            if (freshEntryRef.current === 'month') freshEntryRef.current = null;
            if (skipBlurPadRef.current === 'month') {
              skipBlurPadRef.current = null;
              return;
            }
            if (monthInput.length === 1 && Number(monthInput) >= 1) {
              const padded = `0${monthInput}`;
              setMonthInput(padded);
              tryApplyTypedDate(dayInput, padded, yearInput);
            }
          }}
          onChange={handleMonthInputChange}
          onKeyDown={(e) => {
            if (e.key === '/' || e.key === '-' || (e.key === 'ArrowRight' && e.currentTarget.selectionStart === e.currentTarget.value.length)) {
              e.preventDefault();
              focusAndSelect(yearInputRef, 'year');
            } else if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && e.currentTarget.selectionStart === 0 && (e.key === 'ArrowLeft' || e.currentTarget.value === '')) {
              e.preventDefault();
              focusAndSelect(dayInputRef, 'day');
            } else if (e.key === 'Enter') {
              e.preventDefault();
              handleConfirmTyped();
            }
          }}
          className={cn(segmentInputClass, 'w-12')}
        />
        <span className="text-base font-bold text-[var(--text-muted)]">/</span>
        <input
          ref={yearInputRef}
          type="text"
          inputMode="numeric"
          pattern="[0-9]*"
          value={yearInput}
          placeholder="AAAA"
          aria-label="Año"
          aria-invalid={isInputInvalid || undefined}
          onFocus={(e) => {
            const el = e.currentTarget;
            freshEntryRef.current = 'year';
            requestAnimationFrame(() => selectAllText(el));
          }}
          onMouseUp={(e) => {
            if (freshEntryRef.current === 'year') {
              e.preventDefault();
              selectAllText(e.currentTarget);
            }
          }}
          onClick={(e) => {
            freshEntryRef.current = 'year';
            selectAllText(e.currentTarget);
          }}
          onBlur={() => {
            if (freshEntryRef.current === 'year') freshEntryRef.current = null;
          }}
          onChange={handleYearInputChange}
          onKeyDown={(e) => {
            if ((e.key === 'ArrowLeft' || e.key === 'Backspace') && e.currentTarget.selectionStart === 0 && (e.key === 'ArrowLeft' || e.currentTarget.value === '')) {
              e.preventDefault();
              focusAndSelect(monthInputRef, 'month');
            } else if (e.key === 'Enter') {
              e.preventDefault();
              handleConfirmTyped();
            }
          }}
          className={cn(segmentInputClass, 'w-16')}
        />
      </div>

      <div className="w-full select-none">
        {viewMode === 'days' ? (
          <div key={`view-days-${viewAnimSeq}`} className={viewAnimSeq > 0 ? 'picker-view-in' : undefined}>
            <header className="flex items-center justify-between pb-2 px-1">
              <button
                type="button"
                onClick={() => stepMonth(-1)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] active:scale-90 transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
                aria-label="Mes anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleToggleViewMode('months')}
                aria-label={`Cambiar mes o año (${headingText})`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-semibold text-[var(--text-primary)] font-[var(--font-display)] hover:bg-[var(--surface-hover)] active:scale-95 transition-all duration-150 cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
              >
                <span>{headingText}</span>
                <ChevronDown className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>
              <button
                type="button"
                onClick={() => stepMonth(1)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] active:scale-90 transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
                aria-label="Mes siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </header>

            <div
              className="h-[244px] overflow-hidden"
              onTouchStart={handleGridTouchStart}
              onTouchEnd={handleGridTouchEnd}
            >
              <table
                key={`month-${visibleMonth.year}-${visibleMonth.month}-${monthSlide.seq}`}
                role="grid"
                aria-label={ariaLabel}
                className={cn('w-full border-collapse table-fixed [&_td]:p-0 [&_th]:p-0', slideClass)}
              >
                <thead>
                  <tr role="row">
                    {SPANISH_WEEKDAYS_SHORT.map((day) => (
                      <th
                        key={day}
                        scope="col"
                        className="h-7 text-[11px] font-semibold text-[var(--text-muted)] text-center align-middle"
                      >
                        {day}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {gridWeeks.map((week, wIdx) => (
                    <tr key={wIdx} role="row">
                      {week.map((cell) => {
                        const isSelected = cell.key === draftKey;
                        const isToday = cell.key === todayKey;
                        const isFocused = cell.key === focusedKey;
                        return (
                          <td
                            key={cell.key}
                            role="gridcell"
                            aria-selected={isSelected}
                            className="text-center align-middle"
                          >
                            <button
                              ref={(node) => {
                                if (node) cellRefs.current.set(cell.key, node);
                                else cellRefs.current.delete(cell.key);
                              }}
                              type="button"
                              tabIndex={isFocused ? 0 : -1}
                              aria-current={isToday ? 'date' : undefined}
                              aria-label={`${cell.date.day} de ${formatMonthYearHeading(cell.date.year, cell.date.month)}`}
                              onClick={() => handleGridSelect(cell.date)}
                              onDoubleClick={() => handleGridSelect(cell.date, { confirmImmediately: true })}
                              onKeyDown={(e) => handleCellKeyDown(e, cell.date)}
                              className={cn(
                                'w-8 h-8 mx-auto flex items-center justify-center rounded-full text-xs font-medium tabular-nums cursor-pointer transition-all duration-150 active:scale-90 outline-none my-0.5 focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60',
                                isSelected && 'bg-[var(--accent)] text-white font-bold shadow-xs',
                                isSelected && cellPopSeq > 0 && 'picker-cell-pop',
                                !isSelected && isToday && 'border border-[var(--accent)] text-[var(--accent)] font-semibold hover:bg-[var(--accent-light)]',
                                !isSelected && !isToday && !cell.isOutsideMonth && 'hover:bg-[var(--surface-hover)] text-[var(--text-primary)]',
                                !isSelected && !isToday && cell.isOutsideMonth && 'text-[var(--text-muted)]/75 hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                              )}
                            >
                              {cell.date.day}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div key={`view-months-${viewAnimSeq}`} className="picker-view-in">
            <header className="flex items-center justify-between pb-2 px-1">
              <button
                type="button"
                onClick={() => handleYearStep(-1)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] active:scale-90 transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
                aria-label="Año anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => handleToggleViewMode('days')}
                aria-label={`Volver al calendario (${visibleMonth.year})`}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-sm font-semibold text-[var(--text-primary)] font-[var(--font-display)] tabular-nums hover:bg-[var(--surface-hover)] active:scale-95 transition-all duration-150 cursor-pointer select-none outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
              >
                <span>{visibleMonth.year}</span>
                <ChevronUp className="w-3.5 h-3.5 text-[var(--text-muted)]" />
              </button>
              <button
                type="button"
                onClick={() => handleYearStep(1)}
                className="w-8 h-8 flex items-center justify-center rounded-lg hover:bg-[var(--surface-hover)] text-[var(--text-secondary)] active:scale-90 transition-all duration-150 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
                aria-label="Año siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </header>
            <div className="h-[244px] grid grid-cols-3 gap-2 py-2 content-center">
              {SPANISH_MONTHS_SHORT.map((label, idx) => {
                const monthNum = idx + 1;
                const isSelectedMonth = visibleMonth.month === monthNum;
                const isCurrentRealMonth = todayDate.year === visibleMonth.year && todayDate.month === monthNum;
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => handleMonthGridSelect(monthNum)}
                    className={cn(
                      'h-11 rounded-xl text-xs font-semibold transition-all duration-150 active:scale-95 cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60',
                      isSelectedMonth && 'bg-[var(--accent)] text-white shadow-xs',
                      !isSelectedMonth && isCurrentRealMonth && 'border border-[var(--accent)] text-[var(--accent)]',
                      !isSelectedMonth && !isCurrentRealMonth && 'text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Pie de acciones rápidas (alineado con TimePicker) */}
      <div className="flex items-center justify-between px-1 pt-3 mt-2 border-t border-[var(--border)]">
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={handleSetToday}
          className="rounded-lg font-semibold"
        >
          Hoy
        </Button>
        <Button
          type="button"
          variant="default"
          size="sm"
          onClick={handleConfirmTyped}
          disabled={!canConfirm}
          className="rounded-lg font-semibold"
        >
          <Check className="w-3.5 h-3.5" />
          <span>Listo</span>
        </Button>
      </div>
    </div>
  );
}

export function DatePicker({
  value,
  onChange,
  disabled = false,
  error = false,
  className,
  ariaLabel = 'Fecha',
  ...props
}) {
  const parsedValue = React.useMemo(() => parseValueToCalendarDate(value), [value]);
  const [uncontrolledDate, setUncontrolledDate] = React.useState(() => parsedValue);
  const calendarDate = value !== undefined ? parsedValue : uncontrolledDate;
  const [isOpen, setIsOpen] = React.useState(false);
  const [confirmedPulse, setConfirmedPulse] = React.useState(false);
  const [placement, setPlacement] = React.useState({ mode: 'popover', side: 'bottom', align: 'start' });
  const triggerRef = React.useRef(null);
  const openedValueKeyRef = React.useRef('');
  const pendingDraftRef = React.useRef(null);
  const pulseTimerRef = React.useRef(null);
  const isDesktop = useIsDesktop();

  React.useEffect(() => {
    return () => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    };
  }, []);

  const triggerConfirmedPulse = () => {
    if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current);
    setConfirmedPulse(false);
    requestAnimationFrame(() => {
      setConfirmedPulse(true);
      pulseTimerRef.current = setTimeout(() => {
        setConfirmedPulse(false);
        pulseTimerRef.current = null;
      }, 340);
    });
  };

  const openPicker = () => {
    if (disabled) return;
    openedValueKeyRef.current = toDateKey(calendarDate);
    pendingDraftRef.current = null;
    if (isDesktop && typeof window !== 'undefined' && triggerRef.current) {
      const rect = triggerRef.current.getBoundingClientRect();
      setPlacement(
        computePopoverPlacement(rect, {
          width: window.innerWidth,
          height: window.innerHeight,
        })
      );
    }
    setIsOpen(true);
  };

  const commitValue = (str, num) => {
    if (value === undefined) {
      setUncontrolledDate(parseValueToCalendarDate(str));
    }
    onChange?.(str, num);
  };

  const handleOpenChange = (nextOpen) => {
    if (nextOpen) {
      openPicker();
    } else {
      const pending = pendingDraftRef.current;
      pendingDraftRef.current = null;
      if (pending && pending.key !== openedValueKeyRef.current) {
        commitValue(pending.str, pending.num);
        triggerConfirmedPulse();
      }
      setIsOpen(false);
    }
  };

  const handleDateChange = (newDate) => {
    if (value === undefined) setUncontrolledDate(newDate);
    if (!newDate) {
      onChange?.(null, null);
      return;
    }
    const str = toDateKey(newDate);
    const num = newDate.year * 10000 + newDate.month * 100 + newDate.day;
    onChange?.(str, num);
  };

  const handleDraftChange = (str, num) => {
    if (!str) return;
    pendingDraftRef.current = { str, num, key: str };
  };

  const handleCalendarSelect = (str, num) => {
    pendingDraftRef.current = null;
    commitValue(str, num);
    setIsOpen(false);
    if (str && str !== openedValueKeyRef.current) {
      triggerConfirmedPulse();
    }
  };

  const triggerContent = (
    <div
      ref={triggerRef}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      data-invalid={Boolean(error) || undefined}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget || !e.target.closest('[role="spinbutton"]')) {
          e.preventDefault();
        }
      }}
      onClick={() => {
        if (!disabled && (!isDesktop || placement.mode === 'dialog')) {
          openPicker();
        }
      }}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ') && (!isDesktop || placement.mode === 'dialog')) {
          e.preventDefault();
          openPicker();
        }
      }}
      className={cn(
        'group flex h-10 w-full items-center justify-between rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-sans text-sm font-medium text-[var(--text-primary)] transition-colors cursor-pointer select-none',
        'hover:border-[var(--accent)]/50 focus:outline-none focus-visible:border-[var(--accent)] focus-visible:ring-2 focus-visible:ring-[var(--accent)]/50',
        error && 'border-[var(--destructive)] focus-visible:border-[var(--destructive)] focus-visible:ring-[var(--destructive)]/50',
        disabled && 'cursor-not-allowed opacity-50 pointer-events-none',
        confirmedPulse && 'picker-trigger-confirmed'
      )}
    >
      <DateField
        value={calendarDate}
        onChange={handleDateChange}
        isDisabled={disabled}
        shouldForceLeadingZeros
        aria-label={ariaLabel}
        className="flex items-center pointer-events-none"
      >
        <DateInput className="flex items-center font-sans text-sm font-medium tabular-nums">
          {(segment) => (
            <DateSegment
              segment={segment}
              className={cn(
                'rounded outline-none focus-visible:bg-[var(--accent)] focus-visible:text-white data-[placeholder]:text-[var(--text-muted)] font-sans text-sm font-medium tabular-nums',
                segment.type === 'literal' ? 'px-0 text-[var(--text-muted)]' : 'px-0.5'
              )}
            />
          )}
        </DateInput>
      </DateField>
      <div className="flex items-center justify-center text-[var(--text-muted)] group-hover:text-[var(--text-primary)] transition-colors p-0.5 rounded-md">
        <CalendarIcon className="w-4 h-4" />
      </div>
    </div>
  );

  return (
    <div className={cn('relative flex items-center w-full', className)} {...props}>
      {isDesktop ? (
        placement.mode === 'dialog' ? (
          <>
            {triggerContent}
            <Dialog open={isOpen} onOpenChange={handleOpenChange}>
              <DialogContent
                showCloseButton={false}
                onOpenAutoFocus={(e) => e.preventDefault()}
                className="w-auto max-w-[calc(100vw-24px)] p-3"
              >
                <DialogTitle className="sr-only">Seleccionar fecha</DialogTitle>
                <CalendarView
                  value={calendarDate}
                  onDraftChange={handleDraftChange}
                  onSelect={handleCalendarSelect}
                  ariaLabel={ariaLabel}
                />
              </DialogContent>
            </Dialog>
          </>
        ) : (
          <Popover open={isOpen} onOpenChange={handleOpenChange}>
            <PopoverTrigger asChild>
              {triggerContent}
            </PopoverTrigger>
            <PopoverContent
              side={placement.side}
              align={placement.align}
              sideOffset={6}
              collisionPadding={12}
              sticky="always"
              className="w-auto p-2 max-h-[calc(100dvh-24px)] overflow-y-auto"
              onOpenAutoFocus={(e) => e.preventDefault()}
            >
              <CalendarView
                value={calendarDate}
                onDraftChange={handleDraftChange}
                onSelect={handleCalendarSelect}
                ariaLabel={ariaLabel}
              />
            </PopoverContent>
          </Popover>
        )
      ) : (
        <>
          {triggerContent}
          <Sheet open={isOpen} onOpenChange={handleOpenChange}>
            <SheetContent className="p-4 pb-8 flex flex-col items-center">
              <SheetHeader className="mb-2 w-full">
                <SheetTitle className="text-base text-center">Seleccionar fecha</SheetTitle>
              </SheetHeader>
              <CalendarView
                value={calendarDate}
                onDraftChange={handleDraftChange}
                onSelect={handleCalendarSelect}
                ariaLabel={ariaLabel}
              />
            </SheetContent>
          </Sheet>
        </>
      )}
    </div>
  );
}
