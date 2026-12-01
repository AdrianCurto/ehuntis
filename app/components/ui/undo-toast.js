'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Undo2, CheckCircle2, Info, AlertCircle, AlertTriangle } from 'lucide-react';

export const DEFAULT_UNDO_TOAST_DURATION = 5000;

const TOAST_VARIANTS = {
  success: {
    Icon: CheckCircle2,
    iconClass: 'text-emerald-600 dark:text-emerald-400',
    defaultDuration: 2600,
  },
  info: {
    Icon: Info,
    iconClass: 'text-[var(--accent)]',
    defaultDuration: 3200,
  },
  warning: {
    Icon: AlertTriangle,
    iconClass: 'text-amber-600 dark:text-amber-400',
    defaultDuration: 3500,
  },
  error: {
    Icon: AlertCircle,
    iconClass: 'text-rose-600 dark:text-rose-400',
    defaultDuration: 4000,
  },
};

function announceToast(message, hasAction) {
  if (typeof document === 'undefined' || typeof document.ariaNotify !== 'function') {
    return;
  }
  try {
    const text = hasAction ? `${message}. Acciones disponibles.` : String(message);
    document.ariaNotify(text, { priority: 'normal' });
  } catch (_) {}
}

function useToastTimer(toastId, duration) {
  const [isPaused, setIsPaused] = useState(false);
  const remainingRef = useRef(duration);
  const startedAtRef = useRef(0);
  const timerRef = useRef(null);

  useEffect(() => {
    if (isPaused) {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (startedAtRef.current > 0) {
        const elapsed = performance.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = 0;
      }
      return;
    }

    if (remainingRef.current <= 0) {
      toast.dismiss(toastId);
      return;
    }

    startedAtRef.current = performance.now();
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      remainingRef.current = 0;
      toast.dismiss(toastId);
    }, remainingRef.current);

    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      if (startedAtRef.current > 0) {
        const elapsed = performance.now() - startedAtRef.current;
        remainingRef.current = Math.max(0, remainingRef.current - elapsed);
        startedAtRef.current = 0;
      }
    };
  }, [isPaused, toastId]);

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const pauseHandlers = {
    onMouseEnter: () => setIsPaused(true),
    onMouseLeave: () => setIsPaused(false),
    onTouchStart: () => setIsPaused(true),
    onTouchEnd: () => setIsPaused(false),
    onTouchCancel: () => setIsPaused(false),
    onFocus: () => setIsPaused(true),
    onBlur: (e) => {
      if (!e.currentTarget.contains(e.relatedTarget)) {
        setIsPaused(false);
      }
    },
  };

  return { isPaused, clearTimer, pauseHandlers };
}

function ToastPill({
  toastId,
  message,
  variant = 'info',
  onUndo,
  duration,
}) {
  const hasUndo = typeof onUndo === 'function';
  const config = TOAST_VARIANTS[variant] || TOAST_VARIANTS.info;
  const resolvedDuration = typeof duration === 'number'
    ? duration
    : hasUndo
      ? DEFAULT_UNDO_TOAST_DURATION
      : config.defaultDuration;

  const { isPaused, clearTimer, pauseHandlers } = useToastTimer(toastId, resolvedDuration);
  const undoneRef = useRef(false);

  const handleUndo = () => {
    if (undoneRef.current) return;
    undoneRef.current = true;
    clearTimer();
    try {
      onUndo?.();
    } finally {
      toast.dismiss(toastId);
    }
  };

  const handleDismiss = () => {
    clearTimer();
    toast.dismiss(toastId);
  };

  const Icon = config.Icon;

  return (
    <div
      role="status"
      aria-live="polite"
      {...pauseHandlers}
      className={`w-fit max-w-[min(420px,calc(100vw-24px))] overflow-hidden border border-[var(--border)] dark:border-white/12 bg-[var(--surface-elevated)] text-[var(--text-primary)] shadow-[0_8px_24px_rgba(15,23,42,0.14)] dark:shadow-[0_12px_32px_rgba(0,0,0,0.55)] select-none ${
        hasUndo ? 'rounded-[18px]' : 'rounded-[20px]'
      }`}
      style={{ fontFamily: 'var(--font-body)' }}
    >
      <div
        className={`flex items-center ${
          hasUndo ? 'gap-2.5 pl-3.5 pr-2 py-1.5' : 'gap-2 px-3.5 py-2'
        }`}
      >
        {!hasUndo && (
          <Icon
            className={`size-4 shrink-0 ${config.iconClass}`}
            strokeWidth={2.3}
            aria-hidden="true"
          />
        )}

        <p className="text-[13px] font-medium leading-snug text-[var(--text-primary)] text-pretty break-words">
          {message}
        </p>

        {hasUndo && (
          <button
            type="button"
            onClick={handleUndo}
            className="touch-target-44 inline-flex items-center gap-1 shrink-0 rounded-full px-2.5 py-1 text-xs font-semibold bg-[var(--accent-light)] text-[var(--accent)] hover:bg-[var(--accent)] hover:text-white active:scale-[0.97] transition-colors duration-150 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
          >
            <Undo2 className="size-3.5 shrink-0" aria-hidden="true" />
            <span>Deshacer</span>
          </button>
        )}

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Cerrar notificación"
          className="sr-only focus:not-sr-only focus:inline-flex focus:items-center focus:justify-center focus:shrink-0 focus:rounded-full focus:px-2 focus:py-1 focus:text-xs focus:font-medium focus:bg-[var(--surface-hover)] focus:text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]/60"
        >
          Cerrar
        </button>
      </div>

      {hasUndo && (
        <div className="h-[2px] w-full bg-[var(--accent)]/12 overflow-hidden" aria-hidden="true">
          <div
            className="h-full w-full origin-left bg-[var(--accent)]/80 undo-toast-progress"
            style={{
              animationDuration: `${resolvedDuration}ms`,
              animationPlayState: isPaused ? 'paused' : 'running',
            }}
          />
        </div>
      )}
    </div>
  );
}

/**
 * Muestra un toast compacto unificado en formato cápsula.
 */
export function showToast({
  message,
  variant = 'info',
  duration,
  id,
} = {}) {
  if (!message) return null;
  announceToast(message, false);
  return toast.custom(
    (toastId) => (
      <ToastPill
        toastId={toastId}
        message={message}
        variant={variant}
        duration={duration}
      />
    ),
    {
      id,
      duration: Infinity,
      dismissible: true,
    }
  );
}

/**
 * Muestra un toast compacto con acción de Deshacer y línea de tiempo sincronizada.
 */
export function showUndoToast({
  message,
  onUndo,
  duration = DEFAULT_UNDO_TOAST_DURATION,
  id,
} = {}) {
  if (!message) return null;
  announceToast(message, typeof onUndo === 'function');
  return toast.custom(
    (toastId) => (
      <ToastPill
        toastId={toastId}
        message={message}
        onUndo={onUndo}
        duration={duration}
      />
    ),
    {
      id,
      duration: Infinity,
      dismissible: true,
    }
  );
}
