/* Toasts, modal host, confirm dialog and custom context menu. */

import { $, esc, icon } from './util.js';

const TOAST_ICONS = { info: 'info', success: 'check', warning: 'warning', error: 'warning' };

export class Overlays {
  constructor() {
    this.toastsEl = $('#toasts');
    this.modalLayer = $('#modalLayer');
    this.modalCard = $('#modalCard');
    this.ctxEl = $('#ctxMenu');
    this.toasts = [];
    this.modal = null;
    this._lastFocus = null;
    this._bind();
  }

  get isModalOpen() {
    return !!this.modal;
  }

  get isContextOpen() {
    return !this.ctxEl.hidden;
  }

  _bind() {
    this.modalLayer.addEventListener('click', (event) => {
      const closer = event.target.closest('[data-modal-close]');
      if (closer) {
        event.preventDefault();
        this.closeModal();
      }
    });

    document.addEventListener('keydown', (event) => {
      if (this.isContextOpen) {
        const items = Array.from(this.ctxEl.querySelectorAll('.ctx-item:not(:disabled)'));
        if (event.key === 'Escape') {
          event.preventDefault();
          event.stopImmediatePropagation();
          this.hideContextMenu();
          return;
        }
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault();
          event.stopImmediatePropagation();
          if (items.length) {
            const i = items.indexOf(document.activeElement);
            const next = event.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
            items[next].focus();
          }
          return;
        }
      }
      if (!this.modal) return;
      if (event.key === 'Escape') {
        if (this.modal.onEscape && this.modal.onEscape(event) === true) {
          event.preventDefault();
          return;
        }
        event.preventDefault();
        event.stopImmediatePropagation();
        this.closeModal();
        return;
      }
      if (event.key === 'Tab') this._trapFocus(event);
    }, true);

    document.addEventListener('pointerdown', (event) => {
      if (this.isContextOpen && !this.ctxEl.contains(event.target)) this.hideContextMenu();
    }, true);

    window.addEventListener('blur', () => this.hideContextMenu());
    window.addEventListener('resize', () => this.hideContextMenu());
    document.addEventListener('scroll', () => this.hideContextMenu(), true);
    this.modalLayer.addEventListener('wheel', (event) => event.stopPropagation(), { passive: true });
  }

  _trapFocus(event) {
    const focusables = Array.from(
      this.modalCard.querySelectorAll(
        'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!focusables.length) {
      event.preventDefault();
      this.modalCard.focus({ preventScroll: true });
      return;
    }
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    const active = document.activeElement;
    if (!this.modalCard.contains(active)) {
      event.preventDefault();
      first.focus();
    } else if (event.shiftKey && active === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  }

  openModal({ html = '', className = '', onMount = null, onClose = null, onEscape = null }) {
    if (this.modal) {
      const prev = this.modal;
      this.modal = null;
      try {
        prev.onClose?.(undefined);
      } catch (error) {
        console.error(error);
      }
    }
    this._lastFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.modalCard.className = `modal-card ${className}`.trim();
    this.modalCard.innerHTML = html;
    this.modalLayer.hidden = false;
    this.modalCard.scrollTop = 0;

    const entry = { onClose, onEscape, onMount };
    this.modal = entry;

    requestAnimationFrame(() => {
      if (this.modal !== entry) return;
      const target =
        this.modalCard.querySelector('[data-autofocus]') ||
        this.modalCard.querySelector('input:not([disabled]), select:not([disabled]), button:not([disabled])') ||
        this.modalCard;
      try {
        target.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    });

    if (onMount) {
      try {
        onMount(this.modalCard, (value) => this.closeModal(value));
      } catch (error) {
        console.error(error);
      }
    }
  }

  setModalHtml(html) {
    if (!this.modal) return;
    this.modalCard.innerHTML = html;
    this.modalCard.scrollTop = 0;
  }

  closeModal(value) {
    const entry = this.modal;
    if (!entry) return;
    this.modal = null;
    this.modalLayer.hidden = true;
    this.modalCard.innerHTML = '';
    this.modalCard.className = 'modal-card';
    const prev = this._lastFocus;
    this._lastFocus = null;
    if (prev && prev.isConnected) {
      try {
        prev.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
    try {
      entry.onClose?.(value);
    } catch (error) {
      console.error(error);
    }
  }

  toast(message, { title = '', type = 'info', duration = 4200 } = {}) {
    if (!this.toastsEl) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.dataset.type = type;
    el.setAttribute('role', type === 'error' || type === 'warning' ? 'alert' : 'status');

    const ico = document.createElement('span');
    ico.className = 'toast-ico';
    ico.innerHTML = icon(TOAST_ICONS[type] || 'info');

    const body = document.createElement('div');
    body.className = 'toast-body';
    if (title) {
      const t = document.createElement('div');
      t.className = 'toast-title';
      t.textContent = title;
      body.appendChild(t);
    }
    const msg = document.createElement('div');
    msg.className = 'toast-msg';
    msg.textContent = message;
    body.appendChild(msg);

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'toast-close';
    close.setAttribute('aria-label', 'Dismiss notification');
    close.innerHTML = icon('x');
    close.addEventListener('click', () => this._removeToast(el));

    el.append(ico, body, close);
    this.toastsEl.appendChild(el);
    this.toasts.push(el);
    while (this.toasts.length > 4) {
      const oldest = this.toasts.shift();
      oldest.remove();
    }
    if (duration > 0) {
      setTimeout(() => this._removeToast(el), duration);
    }
  }

  _removeToast(el) {
    const idx = this.toasts.indexOf(el);
    if (idx === -1) return;
    this.toasts.splice(idx, 1);
    el.classList.add('is-leaving');
    setTimeout(() => el.remove(), 240);
  }

  confirm({ title = 'Confirm action', html = '', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', danger = true, iconName = 'trash', iconTone = 'danger' }) {
    return new Promise((resolve) => {
      let settled = false;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        resolve(value === true);
      };
      const markup = `
        <div class="modal-head">
          <div class="modal-head-icon ${iconTone}">${icon(iconName)}</div>
          <div>
            <div class="modal-title" id="modalTitle">${esc(title)}</div>
          </div>
          <button class="modal-x" type="button" data-modal-close aria-label="Close">${icon('x')}</button>
        </div>
        <div class="confirm-body">${html || esc(message)}</div>
        <div class="modal-foot">
          <button class="btn btn-ghost" type="button" data-modal-close data-autofocus>${esc(cancelLabel)}</button>
          <button class="btn ${danger ? 'btn-danger' : 'btn-primary'}" type="button" data-confirm-ok>${esc(confirmLabel)}</button>
        </div>`;
      this.openModal({
        className: 'modal-sm',
        html: markup,
        onClose: (value) => finish(value),
        onMount: (card, close) => {
          card.querySelector('[data-confirm-ok]')?.addEventListener('click', () => {
            finish(true);
            close();
          });
        },
      });
    });
  }

  contextMenu(x, y, items) {
    if (!Array.isArray(items) || !items.length) return;
    this.ctxEl.innerHTML = '';
    for (const item of items) {
      if (!item) continue;
      if (item.separator) {
        const sep = document.createElement('div');
        sep.className = 'ctx-sep';
        this.ctxEl.appendChild(sep);
        continue;
      }
      if (item.header) {
        const label = document.createElement('div');
        label.className = 'ctx-label';
        label.textContent = item.label;
        this.ctxEl.appendChild(label);
        continue;
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ctx-item${item.danger ? ' is-danger' : ''}`;
      btn.setAttribute('role', 'menuitem');
      btn.disabled = !!item.disabled;
      btn.innerHTML = `${item.icon ? icon(item.icon) : ''}<span>${esc(item.label)}</span>`;
      btn.addEventListener('click', () => {
        this.hideContextMenu();
        try {
          item.action?.();
        } catch (error) {
          console.error(error);
        }
      });
      this.ctxEl.appendChild(btn);
    }
    this.ctxEl.hidden = false;
    const rect = this.ctxEl.getBoundingClientRect();
    const left = Math.max(8, Math.min(x, window.innerWidth - rect.width - 8));
    const top = Math.max(8, Math.min(y, window.innerHeight - rect.height - 8));
    this.ctxEl.style.left = `${left}px`;
    this.ctxEl.style.top = `${top}px`;
    const first = this.ctxEl.querySelector('.ctx-item:not(:disabled)');
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch {
        /* ignore */
      }
    }
  }

  hideContextMenu() {
    if (!this.ctxEl || this.ctxEl.hidden) return;
    this.ctxEl.hidden = true;
    this.ctxEl.innerHTML = '';
  }
}
