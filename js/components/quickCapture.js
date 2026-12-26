import { createItem } from '../store.js';
import { parseQuickCapture } from '../quickCaptureParser.js';
import { logEvent } from '../logger.js';

export function calculateVisualViewportBottomInset(layoutHeight, offsetTop, viewportHeight) {
  return layoutHeight - (offsetTop + viewportHeight);
}

export class QuickCapture {
  constructor(store, onSave) {
    this.store = store;
    this.onSave = onSave;
    this.toggle = document.getElementById('quick-capture-toggle');
    this.panel = document.getElementById('quick-capture-panel');
    this.form = document.getElementById('quick-capture-form');
    this.input = document.getElementById('quick-capture-input');
    this.feedback = document.getElementById('quick-capture-feedback');
    this.visualViewport = window.visualViewport ?? null;
    this.virtualKeyboard = window.navigator?.virtualKeyboard ?? null;
    this.fallbackViewportHeight = null;
    this.focusViewportHeight = null;
    this.handleViewportChange = () => this.updateViewportOffset();

    this.toggle.addEventListener('click', () => this.setOpen(this.panel.hidden));
    this.form.addEventListener('submit', (event) => this.submit(event));
    this.input.addEventListener('focus', () => {
      this.fallbackViewportHeight = window.innerHeight;
      this.focusViewportHeight = this.visualViewport?.height ?? window.innerHeight;
      this.updateViewportOffset();
    });
    this.input.addEventListener('input', () => {
      this.input.removeAttribute('aria-invalid');
      if (this.feedback.classList.contains('is-error')) {
        this.setFeedback('', false);
      }
    });
    window.addEventListener('resize', this.handleViewportChange);
    window.addEventListener('scroll', this.handleViewportChange);
    this.visualViewport?.addEventListener('resize', this.handleViewportChange);
    this.visualViewport?.addEventListener('scroll', this.handleViewportChange);
    this.virtualKeyboard?.addEventListener('geometrychange', this.handleViewportChange);
    this.panel.querySelector('.quick-capture-close')?.addEventListener('click', () => this.setOpen(false));
    this.panel.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        this.setOpen(false);
      }
    });
  }

  setOpen(open) {
    this.panel.hidden = !open;
    this.toggle.setAttribute('aria-expanded', String(open));
    this.toggle.setAttribute('aria-label', open ? 'Cerrar captura rápida' : 'Abrir captura rápida');
    if (open) {
      this.input.focus();
    } else {
      this.panel.style.removeProperty('--quick-capture-viewport-bottom');
      this.panel.style.removeProperty('--quick-capture-max-height');
      this.panel.classList.remove('is-viewport-constrained');
      this.fallbackViewportHeight = null;
      this.focusViewportHeight = null;
      this.toggle.focus();
    }
  }

  updateViewportOffset() {
    if (this.panel.hidden) return;

    const viewportHeight = this.visualViewport?.height ?? window.innerHeight;
    const offsetTop = this.visualViewport?.offsetTop ?? 0;
    const keyboardRect = this.virtualKeyboard?.boundingRect;
    const virtualKeyboardVisible = Number.isFinite(keyboardRect?.height)
      && keyboardRect.height > 0
      && Number.isFinite(keyboardRect.top);
    let bottomInset = 0;
    if (this.visualViewport) {
      bottomInset = calculateVisualViewportBottomInset(
        window.innerHeight,
        offsetTop,
        viewportHeight,
      );
    } else if (this.fallbackViewportHeight !== null && document.activeElement === this.input) {
      bottomInset = this.fallbackViewportHeight - viewportHeight;
    }
    if (virtualKeyboardVisible) {
      bottomInset = Math.max(0, window.innerHeight - keyboardRect.top);
    }

    const availableHeight = virtualKeyboardVisible
      ? Math.min(viewportHeight, keyboardRect.top - offsetTop)
      : viewportHeight;
    this.panel.style.setProperty('--quick-capture-max-height', `${Math.max(0, availableHeight - 16)}px`);

    const keyboardOrReducedViewport = virtualKeyboardVisible || (this.visualViewport
      ? bottomInset > 1
        || offsetTop > 0
        || viewportHeight < window.innerHeight - 1
        || (document.activeElement === this.input
          && this.focusViewportHeight !== null
          && viewportHeight < this.focusViewportHeight - 1)
      : this.fallbackViewportHeight !== null
        && document.activeElement === this.input
        && viewportHeight < this.fallbackViewportHeight - 1);
    const tooShortForNormalOffset = this.panel.scrollHeight > Math.max(0, viewportHeight - 140);
    if (keyboardOrReducedViewport || tooShortForNormalOffset) {
      this.panel.classList.add('is-viewport-constrained');
      this.panel.style.setProperty('--quick-capture-viewport-bottom', `${bottomInset}px`);
    } else {
      this.panel.classList.remove('is-viewport-constrained');
      this.panel.style.removeProperty('--quick-capture-viewport-bottom');
    }
  }

  submit(event) {
    event.preventDefault();
    const result = parseQuickCapture(this.input.value);
    if (!result.ok) {
      this.setFeedback(result.error, true);
      logEvent(`Captura rápida rechazada: ${result.error}`, 'error', 'quick-capture-error');
      this.input.setAttribute('aria-invalid', 'true');
      this.input.focus();
      return;
    }
    this.input.removeAttribute('aria-invalid');

    const itemData = result.data.type === 'gasto'
      ? { ...result.data, estado: 'pagado' }
      : result.data;
    try {
      this.store.add(createItem(itemData));
    } catch {
      this.setFeedback('No se pudo guardar. Intenta de nuevo.', true);
      logEvent('No se pudo guardar la captura rápida.', 'error', 'quick-capture-save-error');
      this.input.focus();
      return;
    }
    this.input.value = '';
    this.setFeedback('Elemento guardado.', false);
    this.onSave?.();
  }

  setFeedback(message, isError) {
    this.feedback.textContent = message;
    this.feedback.classList.toggle('is-error', isError);
  }
}
