/**
 * Pure state machine for mobile virtual keyboard detection.
 *
 * Separates optimistic UI hiding on touch `focusin` (`pendingOpen`) from
 * physically confirmed keyboard contraction (`confirmedOpen`, diff > 140px),
 * so intermediate viewport `resize`/`scroll` events or stale `focusout` checks
 * during keyboard opening never trigger a premature `blur()`.
 */

export const KEYBOARD_OPEN_THRESHOLD_PX = 140;
export const KEYBOARD_FALLBACK_THRESHOLD_PX = 100;
export const ORIENTATION_WIDTH_DELTA_PX = 50;

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

export function isTextEditableTarget(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  const tag = el.tagName;
  if (tag === 'TEXTAREA') {
    return !el.disabled && !el.readOnly;
  }
  if (tag === 'INPUT') {
    if (el.disabled || el.readOnly) return false;
    const type = typeof el.type === 'string' ? el.type.toLowerCase() : 'text';
    return !NON_TEXT_INPUT_TYPES.has(type);
  }
  return false;
}

export function createVirtualKeyboardState({ height = 0, width = 0 } = {}) {
  let baselineHeight = Number.isFinite(height) ? height : 0;
  let lastWidth = Number.isFinite(width) ? width : 0;
  let confirmedOpen = false;
  let pendingOpen = false;

  return {
    getSnapshot() {
      return {
        baselineHeight,
        lastWidth,
        confirmedOpen,
        pendingOpen,
      };
    },

    onFocusIn({ isTouch = false } = {}) {
      if (!isTouch) {
        return {
          keyboardOpenAttr: confirmedOpen,
          shouldBlurActive: false,
          schedulePendingFallback: false,
          scheduleDesktopCheck: true,
        };
      }

      if (!confirmedOpen) {
        pendingOpen = true;
      }

      return {
        keyboardOpenAttr: true,
        shouldBlurActive: false,
        schedulePendingFallback: !confirmedOpen,
        scheduleDesktopCheck: false,
      };
    },

    onViewportChange({ height: currentH, width: currentW } = {}) {
      if (Math.abs(currentW - lastWidth) > ORIENTATION_WIDTH_DELTA_PX) {
        lastWidth = currentW;
        baselineHeight = currentH;
        confirmedOpen = false;
        pendingOpen = false;
        return {
          keyboardOpenAttr: false,
          shouldBlurActive: false,
          cancelPendingFallback: true,
        };
      }

      if (currentH > baselineHeight) {
        baselineHeight = currentH;
      }

      const diff = baselineHeight - currentH;
      const isPhysicallyOpen = diff > KEYBOARD_OPEN_THRESHOLD_PX;

      if (isPhysicallyOpen) {
        confirmedOpen = true;
        pendingOpen = false;
        return {
          keyboardOpenAttr: true,
          shouldBlurActive: false,
          cancelPendingFallback: true,
        };
      }

      if (confirmedOpen) {
        confirmedOpen = false;
        pendingOpen = false;
        return {
          keyboardOpenAttr: false,
          shouldBlurActive: true,
          cancelPendingFallback: true,
        };
      }

      // Keyboard has not been physically confirmed yet: if we are in the optimistic
      // opening grace window after touch focusin, keep the bar hidden and NEVER blur.
      return {
        keyboardOpenAttr: pendingOpen,
        shouldBlurActive: false,
        cancelPendingFallback: false,
      };
    },

    onPendingFallback({ height: currentH } = {}) {
      if (confirmedOpen || !pendingOpen) {
        return {
          keyboardOpenAttr: confirmedOpen || pendingOpen,
          shouldBlurActive: false,
        };
      }

      if (currentH > baselineHeight) {
        baselineHeight = currentH;
      }

      const diff = baselineHeight - currentH;
      if (diff < KEYBOARD_FALLBACK_THRESHOLD_PX) {
        pendingOpen = false;
        return {
          keyboardOpenAttr: false,
          shouldBlurActive: false,
        };
      }

      return {
        keyboardOpenAttr: true,
        shouldBlurActive: false,
      };
    },

    onFocusOutCheck({ height: currentH, width: currentW, hasActiveTextInput = false } = {}) {
      if (hasActiveTextInput) {
        return {
          keyboardOpenAttr: confirmedOpen || pendingOpen,
          shouldBlurActive: false,
        };
      }

      pendingOpen = false;
      const result = this.onViewportChange({ height: currentH, width: currentW });
      return {
        keyboardOpenAttr: result.keyboardOpenAttr,
        shouldBlurActive: false,
      };
    },
  };
}
