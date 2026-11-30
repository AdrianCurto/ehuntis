import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createVirtualKeyboardState,
  isTextEditableTarget,
} from '../../app/utils/virtualKeyboardState.js';

describe('isTextEditableTarget', () => {
  test('accepts text inputs, textareas, and contenteditable elements', () => {
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'text' }), true);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'search' }), true);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'email' }), true);
    assert.equal(isTextEditableTarget({ tagName: 'TEXTAREA' }), true);
    assert.equal(isTextEditableTarget({ tagName: 'DIV', isContentEditable: true }), true);
  });

  test('rejects non-text inputs, disabled/readonly fields, and buttons', () => {
    assert.equal(isTextEditableTarget({ tagName: 'BUTTON' }), false);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'checkbox' }), false);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'radio' }), false);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'submit' }), false);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'text', disabled: true }), false);
    assert.equal(isTextEditableTarget({ tagName: 'INPUT', type: 'text', readOnly: true }), false);
    assert.equal(isTextEditableTarget(null), false);
  });
});

describe('createVirtualKeyboardState', () => {
  test('hides bar optimistically on touch focusin without blurring on intermediate scroll/resize events', () => {
    const kb = createVirtualKeyboardState({ width: 390, height: 800 });

    // User taps an input on mobile
    const focusRes = kb.onFocusIn({ isTouch: true });
    assert.equal(focusRes.keyboardOpenAttr, true);
    assert.equal(focusRes.shouldBlurActive, false);
    assert.equal(focusRes.schedulePendingFallback, true);

    // Browser scrolls visualViewport before keyboard rises (diff = 0)
    const scrollRes = kb.onViewportChange({ width: 390, height: 800 });
    assert.equal(scrollRes.keyboardOpenAttr, true);
    assert.equal(scrollRes.shouldBlurActive, false);

    // Browser hides address bar or animates first frame of keyboard (diff <= 140)
    const addrBarRes = kb.onViewportChange({ width: 390, height: 856 });
    assert.equal(addrBarRes.keyboardOpenAttr, true);
    assert.equal(addrBarRes.shouldBlurActive, false);

    const midAnimRes = kb.onViewportChange({ width: 390, height: 760 });
    assert.equal(midAnimRes.keyboardOpenAttr, true);
    assert.equal(midAnimRes.shouldBlurActive, false);

    // Keyboard finishes opening (diff = 856 - 500 = 356 > 140)
    const openRes = kb.onViewportChange({ width: 390, height: 500 });
    assert.equal(openRes.keyboardOpenAttr, true);
    assert.equal(openRes.shouldBlurActive, false);
    assert.equal(openRes.cancelPendingFallback, true);
    assert.equal(kb.getSnapshot().confirmedOpen, true);
    assert.equal(kb.getSnapshot().pendingOpen, false);
  });

  test('blurs active input and restores bar when physically confirmed keyboard closes (e.g. Android back)', () => {
    const kb = createVirtualKeyboardState({ width: 390, height: 800 });

    kb.onFocusIn({ isTouch: true });
    kb.onViewportChange({ width: 390, height: 480 }); // diff = 320 > 140 -> confirmedOpen

    const closeRes = kb.onViewportChange({ width: 390, height: 800 });
    assert.equal(closeRes.keyboardOpenAttr, false);
    assert.equal(closeRes.shouldBlurActive, true);
    assert.equal(kb.getSnapshot().confirmedOpen, false);

    // Subsequent resize events do not keep triggering blur
    const idleRes = kb.onViewportChange({ width: 390, height: 800 });
    assert.equal(idleRes.shouldBlurActive, false);
  });

  test('restores bar without blurring when fallback fires for physical Bluetooth keyboard', () => {
    const kb = createVirtualKeyboardState({ width: 390, height: 800 });

    kb.onFocusIn({ isTouch: true });
    const fallbackRes = kb.onPendingFallback({ height: 800 });
    assert.equal(fallbackRes.keyboardOpenAttr, false);
    assert.equal(fallbackRes.shouldBlurActive, false);
    assert.equal(kb.getSnapshot().pendingOpen, false);
  });

  test('ignores focusout check if focus moved to another text input', () => {
    const kb = createVirtualKeyboardState({ width: 390, height: 800 });

    kb.onFocusIn({ isTouch: true });
    const res = kb.onFocusOutCheck({ width: 390, height: 800, hasActiveTextInput: true });
    assert.equal(res.keyboardOpenAttr, true);
    assert.equal(res.shouldBlurActive, false);
  });

  test('clears pending state on focusout when no text input remains active', () => {
    const kb = createVirtualKeyboardState({ width: 390, height: 800 });

    kb.onFocusIn({ isTouch: true });
    const res = kb.onFocusOutCheck({ width: 390, height: 800, hasActiveTextInput: false });
    assert.equal(res.keyboardOpenAttr, false);
    assert.equal(res.shouldBlurActive, false);
    assert.equal(kb.getSnapshot().pendingOpen, false);
  });

  test('resets baseline and clears flags on screen orientation change', () => {
    const kb = createVirtualKeyboardState({ width: 390, height: 800 });

    kb.onFocusIn({ isTouch: true });
    kb.onViewportChange({ width: 390, height: 480 });

    const rotateRes = kb.onViewportChange({ width: 800, height: 390 });
    assert.equal(rotateRes.keyboardOpenAttr, false);
    assert.equal(rotateRes.shouldBlurActive, false);
    assert.equal(kb.getSnapshot().baselineHeight, 390);
    assert.equal(kb.getSnapshot().lastWidth, 800);
    assert.equal(kb.getSnapshot().confirmedOpen, false);
    assert.equal(kb.getSnapshot().pendingOpen, false);
  });

  test('does not set optimistic open state on desktop focusin', () => {
    const kb = createVirtualKeyboardState({ width: 1280, height: 800 });

    const res = kb.onFocusIn({ isTouch: false });
    assert.equal(res.keyboardOpenAttr, false);
    assert.equal(res.schedulePendingFallback, false);
    assert.equal(res.scheduleDesktopCheck, true);
  });
});
