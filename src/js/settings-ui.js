/* Settings view: processing controls, behaviour switches and diagnostics. */

import { $, clamp, esc, formatDb } from './util.js';
import { THEME_PRESETS, DEFAULT_SEED, normalizeSeed } from './theme.js';

function gateText(v) {
  const n = Math.round(Number(v) || 0);
  return `${n < 0 ? '−' : ''}${Math.abs(n)} dB`;
}

export class SettingsUI {
  constructor(app) {
    this.app = app;
    this.els = {
      gate: $('#setGate'),
      gateRow: $('#gateThresholdRow'),
      gateRange: $('#gateThreshold'),
      gateVal: $('#gateThresholdVal'),
      compressor: $('#setCompressor'),
      ducking: $('#setDucking'),
      duckRow: $('#duckAmountRow'),
      duckRange: $('#duckAmount'),
      duckVal: $('#duckAmountVal'),
      limiter: $('#setLimiter'),
      globalHotkeys: $('#setGlobalHotkeys'),
      globalNote: $('#globalNote'),
      issues: $('#hotkeyIssues'),
      clickStop: $('#setClickStop'),
      closeToTray: $('#setCloseToTray'),
      animations: $('#setAnimations'),
      diagEngine: $('#diagEngine'),
      diagRate: $('#diagRate'),
      diagLatency: $('#diagLatency'),
      diagVersion: $('#diagVersion'),
      themePresets: $('#themePresets'),
      themeColor: $('#themeColorInput'),
      themeHex: $('#themeHexInput'),
      themeSeedPill: $('#themeSeedPill'),
      themeReset: $('#btnThemeReset'),
    };
    // Gate follows the app accent, ducking keeps the pink record colour.
    if (this.els.gateRange) this.els.gateRange.style.removeProperty('--accent');
    if (this.els.duckRange) this.els.duckRange.style.setProperty('--accent', '#f08fa9');
    this._buildThemePresets();
    this._bindTheme();
    this._bind();
    this._diagTimer = setInterval(() => this.updateDiagnostics(), 1000);
  }

  /* ---------- App colours (seed-based palette) ---------- */
  _buildThemePresets() {
    const wrap = this.els.themePresets;
    if (!wrap) return;
    wrap.innerHTML = THEME_PRESETS.map((p) => `<button class="theme-preset" type="button" role="option" aria-selected="false" data-color="${p.color}" title="${esc(p.name)} · ${p.color.toUpperCase()}" style="--swatch:${p.color}">
        <span class="theme-preset-dot"></span><span class="theme-preset-name">${esc(p.name)}</span>
      </button>`).join('');
    wrap.addEventListener('click', (event) => {
      const btn = event.target.closest('.theme-preset');
      if (!btn) return;
      this.app.setThemeColor(btn.dataset.color);
    });
  }

  _bindTheme() {
    const el = this.els;
    const app = this.app;

    el.themeColor?.addEventListener('input', () => {
      app.setThemeColor(el.themeColor.value);
    });
    el.themeColor?.addEventListener('change', () => {
      app.setThemeColor(el.themeColor.value);
    });

    el.themeHex?.addEventListener('input', () => {
      const clean = el.themeHex.value.replace(/[^0-9a-fA-F]/g, '').slice(0, 6).toUpperCase();
      if (el.themeHex.value !== clean) el.themeHex.value = clean;
      if (clean.length === 6) app.setThemeColor(`#${clean}`);
    });
    el.themeHex?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        el.themeHex.blur();
      } else if (event.key === 'Escape') {
        el.themeHex.value = normalizeSeed(app.state?.settings?.themeColor).slice(1).toUpperCase();
        el.themeHex.blur();
      }
    });
    el.themeHex?.addEventListener('blur', () => {
      const clean = el.themeHex.value.replace(/[^0-9a-fA-F]/g, '');
      if (/^[0-9a-fA-F]{6}$/.test(clean)) app.setThemeColor(`#${clean.toUpperCase()}`);
      this.syncTheme();
    });

    el.themeReset?.addEventListener('click', () => {
      app.setThemeColor(DEFAULT_SEED);
    });
  }

  syncTheme(seed) {
    const app = this.app;
    if (!app?.state) return;
    const s = normalizeSeed(seed ?? app.state.settings.themeColor);
    const el = this.els;
    if (el.themeHex && document.activeElement !== el.themeHex) el.themeHex.value = s.slice(1).toUpperCase();
    if (el.themeColor && el.themeColor.value.toLowerCase() !== s) el.themeColor.value = s;
    if (el.themeSeedPill) el.themeSeedPill.textContent = s.toUpperCase();
    el.themePresets?.querySelectorAll('.theme-preset').forEach((btn) => {
      const on = btn.dataset.color.toLowerCase() === s;
      btn.classList.toggle('is-active', on);
      btn.setAttribute('aria-selected', String(on));
    });
  }

  _bind() {
    const app = this.app;
    const el = this.els;

    el.gate?.addEventListener('change', () => {
      app.updateProcessing({ gate: el.gate.checked });
      this._syncDisabled();
    });

    el.gateRange?.addEventListener('input', () => {
      const v = clamp(Math.round(Number(el.gateRange.value) || -40), -65, -20);
      el.gateVal.textContent = gateText(v);
      this._setFill(el.gateRange, (v + 65) / 45);
      app.updateProcessing({ gateThreshold: v });
    });

    el.compressor?.addEventListener('change', () => {
      app.updateProcessing({ compressor: el.compressor.checked });
    });

    el.ducking?.addEventListener('change', () => {
      app.updateProcessing({ ducking: el.ducking.checked });
      this._syncDisabled();
    });

    el.duckRange?.addEventListener('input', () => {
      const v = clamp(Math.round(Number(el.duckRange.value) || 60), 10, 95);
      el.duckVal.textContent = `${v}%`;
      this._setFill(el.duckRange, (v - 10) / 85);
      app.updateProcessing({ duckAmount: v / 100 });
    });

    el.limiter?.addEventListener('change', () => {
      app.updateProcessing({ limiter: el.limiter.checked });
    });

    el.globalHotkeys?.addEventListener('change', () => {
      app.setGlobalHotkeys(el.globalHotkeys.checked);
    });

    el.clickStop?.addEventListener('change', () => {
      app.updateSettings({ clickStop: el.clickStop.checked });
    });

    el.closeToTray?.addEventListener('change', () => {
      app.updateSettings({ closeToTray: el.closeToTray.checked });
      app.syncCloseToTray();
    });

    el.animations?.addEventListener('change', () => {
      app.updateSettings({ animations: el.animations.checked });
      document.body.classList.toggle('no-anim', !el.animations.checked);
    });
  }

  _setFill(range, ratio) {
    range.style.setProperty('--fill', `${clamp(ratio, 0, 1) * 100}%`);
  }

  _syncDisabled() {
    const p = this.app.state.settings.processing;
    this.els.gateRow?.classList.toggle('is-disabled', !(p.gate || p.ducking));
    this.els.duckRow?.classList.toggle('is-disabled', !p.ducking);
  }

  sync() {
    const app = this.app;
    if (!app.state) return;
    const s = app.state.settings;
    const p = s.processing;
    const el = this.els;

    if (el.gate) el.gate.checked = !!p.gate;
    if (el.compressor) el.compressor.checked = !!p.compressor;
    if (el.ducking) el.ducking.checked = !!p.ducking;
    if (el.limiter) el.limiter.checked = !!p.limiter;
    if (el.globalHotkeys) el.globalHotkeys.checked = !!s.globalHotkeys;
    if (el.clickStop) el.clickStop.checked = !!s.clickStop;
    if (el.closeToTray) el.closeToTray.checked = !!s.closeToTray;
    if (el.animations) el.animations.checked = !!s.animations;
    if (el.globalNote) el.globalNote.hidden = !s.globalHotkeys;

    const gt = clamp(Math.round(Number(p.gateThreshold) || -40), -65, -20);
    if (el.gateRange) {
      el.gateRange.value = String(gt);
      this._setFill(el.gateRange, (gt + 65) / 45);
    }
    if (el.gateVal) el.gateVal.textContent = gateText(gt);

    const da = clamp(Math.round((Number(p.duckAmount) || 0.6) * 100), 10, 95);
    if (el.duckRange) {
      el.duckRange.value = String(da);
      this._setFill(el.duckRange, (da - 10) / 85);
    }
    if (el.duckVal) el.duckVal.textContent = `${da}%`;

    this._syncDisabled();
    document.body.classList.toggle('no-anim', !s.animations);
    this.syncTheme(s.themeColor);
  }

  setHotkeyIssues(issues) {
    const el = this.els.issues;
    if (!el) return;
    if (!issues || !issues.length) {
      el.hidden = true;
      el.innerHTML = '';
      return;
    }
    el.hidden = false;
    el.innerHTML = issues
      .map((i) => `<div><b>${esc(i.combo)}</b> — ${esc(i.reason)}</div>`)
      .join('');
  }

  updateDiagnostics(info) {
    const app = this.app;
    if (!app.engine) return;
    const el = this.els;
    const ctx = app.engine.ctx;
    if (el.diagEngine) {
      el.diagEngine.textContent = ctx ? (ctx.state === 'running' ? 'Active' : ctx.state === 'suspended' ? 'Suspended' : 'Stopped') : 'Idle';
      el.diagEngine.title = ctx ? `AudioContext: ${ctx.state}` : 'Audio engine has not started yet';
    }
    if (el.diagRate) {
      el.diagRate.textContent = ctx ? `${(ctx.sampleRate / 1000).toFixed(1)} kHz` : '—';
    }
    if (el.diagLatency) {
      const lat = ctx ? ((ctx.baseLatency || 0) + (ctx.outputLatency || 0)) : 0;
      el.diagLatency.textContent = ctx ? `${Math.round(lat * 1000)} ms` : '—';
      if (ctx) el.diagLatency.title = `base ${(ctx.baseLatency || 0).toFixed(3)} s · output ${(ctx.outputLatency || 0).toFixed(3)} s`;
    }
    if (el.diagVersion) {
      const v = info || app.appInfo;
      el.diagVersion.textContent = v && v.electron ? v.electron : '—';
      if (v) el.diagVersion.title = `Electron ${v.electron || '—'} · Chromium ${v.chrome || '—'}`;
    }
  }
}
