/* Keyboard shortcuts: in-app pad hotkeys, Esc = stop all, global shortcuts via main process. */

import { comboMatchesEvent, comboToAccelerator, comboLabel, normalizeCombo } from './hotkeys.js';
import { plural } from './util.js';

const TEXT_INPUT_SELECTOR = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const INTERACTIVE_SELECTOR = 'button, a, [role="button"], [tabindex]';

export class HotkeyManager {
  constructor(app) {
    this.app = app;
    this.registered = new Set();
    this.issues = [];
    this._applying = false;
    this._pending = null;

    window.pulse.hotkeys.onPressed((payload) => this._onGlobalPressed(payload));
    document.addEventListener('keydown', (event) => this._onKeydown(event));
  }

  _onGlobalPressed(payload) {
    if (!payload || !payload.id) return;
    const app = this.app;
    if (!app.state?.settings.globalHotkeys) return;
    const pad = app.state.pads.find((p) => p.id === payload.id);
    if (!pad || !pad.soundId) return;
    app.handlePadHit(pad.id, { source: 'global' });
  }

  _onKeydown(event) {
    const app = this.app;
    const overlays = app.overlays;
    if (overlays && (overlays.isModalOpen || overlays.isContextOpen)) return;
    if (!app.state) return;

    if (event.key === 'Escape') {
      event.preventDefault();
      app.stopAll({ fromKey: true });
      return;
    }
    if (event.defaultPrevented || event.repeat) return;

    const target = event.target instanceof Element ? event.target : null;
    if (target) {
      const editable = target.closest(TEXT_INPUT_SELECTOR);
      if (editable) return;
      const interactive = target.closest(INTERACTIVE_SELECTOR);
      if (interactive && (event.code === 'Space' || event.code === 'Enter' || event.code === 'NumpadEnter')) return;
    }

    const globalOn = !!app.state.settings.globalHotkeys;
    for (const pad of app.state.pads) {
      const combo = normalizeCombo(pad.hotkey);
      if (!combo || !pad.soundId || !comboMatchesEvent(combo, event)) continue;
      if (globalOn) {
        const accel = comboToAccelerator(combo);
        if (accel && this.registered.has(accel)) return; // main process handles this key globally
      }
      event.preventDefault();
      app.handlePadHit(pad.id, { source: 'key' });
      return;
    }
  }

  /* Registers or unregisters global shortcuts according to the current state. */
  async apply({ silent = true } = {}) {
    const app = this.app;
    if (!app.state) return;
    if (this._applying) {
      this._pending = { silent: this._pending ? this._pending.silent && silent : silent };
      return;
    }
    this._applying = true;

    const settings = app.state.settings;
    const items = [];
    if (settings.globalHotkeys) {
      for (const pad of app.state.pads) {
        const combo = normalizeCombo(pad.hotkey);
        if (!combo || !pad.soundId) continue;
        const accelerator = comboToAccelerator(combo);
        if (accelerator) items.push({ id: pad.id, accelerator });
      }
    }

    let registered = [];
    let failed = [];
    let error = null;
    try {
      if (items.length) {
        const res = await window.pulse.hotkeys.register(items);
        registered = Array.isArray(res?.registered) ? res.registered : [];
        failed = Array.isArray(res?.failed) ? res.failed : [];
      } else {
        await window.pulse.hotkeys.unregister();
      }
    } catch (err) {
      console.error('Global hotkey registration failed', err);
      error = err;
      failed = items.map((item) => ({ ...item, reason: 'error' }));
    }

    this.registered = new Set(registered.map((r) => r.accelerator));
    const padsById = new Map(app.state.pads.map((p) => [p.id, p]));
    this.issues = failed.map((f) => {
      const pad = padsById.get(f.id);
      const combo = pad && pad.hotkey ? comboLabel(pad.hotkey) : (f.accelerator || '—');
      let reason = 'registration failed';
      if (f.reason === 'busy') reason = 'the key is already used by another app or by the system';
      else if (f.reason === 'duplicate') reason = 'the same combination is assigned to several pads';
      return { combo, reason };
    });

    this._applying = false;
    app.syncGlobalUi(this.issues);

    if (this._pending) {
      const next = this._pending;
      this._pending = null;
      this.apply(next);
      return;
    }
    if (!silent) this._notify({ error, items, registered, failed });
  }

  _notify({ error, items, registered, failed }) {
    const app = this.app;
    if (error) {
      app.toast('Could not register global hotkeys. Try restarting the app or turn this mode off.', {
        title: 'Global hotkeys', type: 'error', duration: 6000,
      });
      return;
    }
    if (!app.state.settings.globalHotkeys) return;
    if (failed.length) {
      app.toast(`Could not capture ${failed.length} of ${items.length} hotkeys: they are already in use or unavailable. See Settings → Controls for details.`, {
        title: 'Global hotkeys partially enabled', type: 'warning', duration: 6400,
      });
      return;
    }
    if (registered.length) {
      const n = registered.length;
      app.toast(`${n} ${plural(n, 'hotkey', 'hotkeys', 'hotkeys')} captured. Pads trigger even when PulsePad is not focused.`, {
        title: 'Global hotkeys enabled', type: 'success',
      });
      return;
    }
    app.toast('No pads have hotkeys yet. Click “…” on a pad and assign a key combination.', {
      title: 'Global hotkeys', type: 'info', duration: 5600,
    });
  }
}
