/* PulsePad renderer entrypoint: bootstraps state, UI modules, audio and playback. */

import { $, clamp, esc, icon, safeColor, debounce, analyzeBuffer } from './util.js';
import { buildState, resetPads, makeCustomSound } from './state.js';
import { Overlays } from './overlays.js';
import { AudioEngine } from './audio-engine.js';
import { MixerUI } from './mixer.js';
import { Devices } from './devices.js';
import { PadsUI } from './pads-ui.js';
import { LibraryUI } from './library-ui.js';
import { SettingsUI } from './settings-ui.js';
import { Recorder } from './recorder.js';
import { Modals } from './modals.js';
import { Importer } from './importer.js';
import { HotkeyManager } from './hotkey-manager.js';
import { DnDController } from './dnd.js';
import { comboKey, normalizeCombo } from './hotkeys.js';
import { applyTheme, normalizeSeed, DEFAULT_SEED } from './theme.js';

const VIEWS = ['studio', 'library', 'settings'];

class PulseApp {
  constructor() {
    this.state = null;
    this.appInfo = {};
    this.engine = null;
    this.overlays = null;
    this.mixer = null;
    this.padsUI = null;
    this.libraryUI = null;
    this.settingsUI = null;
    this.recorder = null;
    this.devices = null;
    this.modals = null;
    this.importer = null;
    this.hotkeys = null;
    this.dnd = null;
    this.currentView = 'studio';
    this._padHits = new Map();
    this._loadingPads = new Set();
    this._loadingPreviews = new Set();
    this._noBroadcastHintShown = false;
    this._frameBound = (now) => this._frame(now);
    this._saveDebounced = debounce(() => { this.saveNow(); }, 240);
  }

  // ------------------------------------------------------------------ helpers
  toast(message, opts = {}) {
    this.overlays?.toast(message, opts);
  }

  getSound(id) {
    if (!id) return null;
    return this.state.library.find((s) => s.id === id) || null;
  }

  getPad(padId) {
    return this.state.pads.find((p) => p.id === padId) || null;
  }

  padIndex(padId) {
    return this.state.pads.findIndex((p) => p.id === padId);
  }

  // ------------------------------------------------------------------ startup
  async init() {
    this.overlays = new Overlays();

    let saved = null;
    let info = null;
    try { saved = await window.pulse.store.load(); } catch (error) { console.error('store.load failed', error); }
    try { info = await window.pulse.app.getInfo(); } catch (error) { console.error('getInfo failed', error); }

    this.appInfo = info || {};
    this.state = buildState(saved);
    this._applyStaticSettings();

    this.engine = new AudioEngine({ broadcastAudio: $('#broadcastAudio'), monitorAudio: $('#monitorAudio') });
    this.engine.onVoiceEnd = (key, voice) => this.onVoiceEnd(key, voice);
    this.engine.onMicState = (payload) => this.devices?.handleMicState(payload);
    this.engine.onOutputState = (kind, state) => this.devices?.handleOutputState(kind, state);
    this.engine.updateMixer(this.state.mixer);
    this.engine.updateProcessing(this.state.settings.processing);

    this.mixer = new MixerUI(this);
    this.padsUI = new PadsUI(this);
    this.libraryUI = new LibraryUI(this);
    this.settingsUI = new SettingsUI(this);
    this.recorder = new Recorder(this);
    this.modals = new Modals(this, this.overlays);
    this.importer = new Importer(this);
    this.hotkeys = new HotkeyManager(this);
    this.dnd = new DnDController(this);
    this.devices = new Devices(this);

    this._bindShell();
    this._bindActions();

    this.padsUI.render();
    this.libraryUI.render();
    this.settingsUI.sync();
    this.mixer.syncAll();
    this.syncGlobalUi([]);

    requestAnimationFrame(() => {
      this.moveRailIndicator();
      this.mixer.onShow();
    });

    try {
      await this.engine.init();
    } catch (error) {
      console.error('Audio engine init failed', error);
      this.toast('Could not start the audio engine. Restart PulsePad — sound cannot play without it.', {
        title: 'Audio engine unavailable', type: 'error', duration: 7000,
      });
    }

    // Device discovery can take a moment (permission prompt, enumeration) — do not block the UI on it.
    this.devices.init()
      .then(() => this._maybeAutoInstallCable())
      .catch((error) => {
        console.error('Device init failed', error);
        this.devices.loading = false;
        try { this.devices.updateUI(); } catch { /* ignore */ }
      });

    this.hotkeys.apply({ silent: true });
    this._preloadSounds();
    requestAnimationFrame(this._frameBound);

    window.addEventListener('resize', () => this.moveRailIndicator());
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => this.moveRailIndicator()).catch(() => {});
    if (typeof ResizeObserver !== 'undefined') {
      const nav = $('#railNav');
      if (nav) new ResizeObserver(() => this.moveRailIndicator()).observe(nav);
    }
    window.addEventListener('beforeunload', () => {
      this._saveDebounced.cancel();
      try { window.pulse.store.save(this.state); } catch { /* ignore */ }
    });
  }

  _applyStaticSettings() {
    document.body.classList.toggle('no-anim', !this.state.settings.animations);
    this.setThemeColor(this.state.settings.themeColor ?? DEFAULT_SEED, { save: false });
    window.pulse.app.setCloseToTray(!!this.state.settings.closeToTray).catch(() => {});
  }

  /* Applies a Metrolist-style seed theme: recolours every surface, control and canvas. */
  setThemeColor(value, { save = true } = {}) {
    if (!this.state) return DEFAULT_SEED;
    const seed = normalizeSeed(value);
    this.state.settings.themeColor = seed;
    const palette = applyTheme(seed);
    try { window.pulse?.app?.setBackgroundColor?.(palette.vars['--bg']); } catch { /* ignore */ }
    this.mixer?.onThemeChange?.();
    this.settingsUI?.syncTheme?.(seed);
    if (save) this.save();
    return seed;
  }

  // ------------------------------------------------------------------ persistence
  save() {
    this._saveDebounced();
  }

  async saveNow() {
    this._saveDebounced.cancel();
    try {
      await window.pulse.store.save(this.state);
    } catch (error) {
      console.error('store.save failed', error);
    }
  }

  syncCloseToTray() {
    window.pulse.app.setCloseToTray(!!this.state.settings.closeToTray).catch(() => {});
  }

  // ------------------------------------------------------------------ window / navigation
  _bindShell() {
    document.querySelectorAll('.rail-item').forEach((el) => {
      el.addEventListener('click', () => this.switchView(el.dataset.view));
    });
    const openGuide = () => this.modals.openGuide();
    const setupMic = () => this._openMicSetup();
    $('#btnHelp')?.addEventListener('click', openGuide);
    $('#micChip')?.addEventListener('click', setupMic);
    $('#btnSettingsHow')?.addEventListener('click', openGuide);
    $('#btnInstallCableAuto')?.addEventListener('click', () => this.installCableAuto());
    $('#btnVirtualFromSettings')?.addEventListener('click', setupMic);
    $('#btnStopAll')?.addEventListener('click', () => this.stopAll({ manual: true }));
    $('#btnGlobalStudio')?.addEventListener('click', () => this.setGlobalHotkeys(!this.state.settings.globalHotkeys));

    // window controls
    $('#btnWinMin')?.addEventListener('click', () => window.pulse.window.minimize());
    $('#btnWinMax')?.addEventListener('click', () => window.pulse.window.toggleMaximize());
    $('#btnWinClose')?.addEventListener('click', () => window.pulse.window.close());
    $('#titlebar')?.addEventListener('dblclick', (event) => {
      if (event.target instanceof Element && event.target.closest('button')) return;
      window.pulse.window.toggleMaximize();
    });
    window.pulse.window.onMaximized((max) => this._setMaximized(!!max));
    window.pulse.window.isMaximized().then((max) => this._setMaximized(!!max)).catch(() => {});
    window.pulse.app.onStopAll(() => this.stopAll());
  }

  _setMaximized(max) {
    const btn = $('#btnWinMax');
    if (!btn) return;
    btn.innerHTML = `<svg class="icon"><use href="#i-${max ? 'restore' : 'max'}"/></svg>`;
    const label = max ? 'Restore down' : 'Maximize';
    btn.setAttribute('aria-label', label);
    btn.title = label;
  }

  switchView(name) {
    if (!VIEWS.includes(name)) return;
    this.currentView = name;
    document.querySelectorAll('.rail-item').forEach((el) => el.classList.toggle('is-active', el.dataset.view === name));
    document.querySelectorAll('.view').forEach((el) => el.classList.toggle('is-active', el.dataset.view === name));
    this.moveRailIndicator();
    this.overlays.hideContextMenu();
    if (name === 'studio') {
      requestAnimationFrame(() => {
        this.mixer.onShow();
        this.padsUI.tick();
      });
    } else if (name === 'library') {
      requestAnimationFrame(() => this.libraryUI.tick());
    } else if (name === 'settings') {
      this.settingsUI.sync();
      this.settingsUI.updateDiagnostics(this.appInfo);
    }
  }

  moveRailIndicator() {
    const nav = $('#railNav');
    const ind = $('#railIndicator');
    if (!nav || !ind) return;
    const active = nav.querySelector('.rail-item.is-active');
    if (!active || !active.offsetHeight) return;
    ind.style.height = `${active.offsetHeight}px`;
    ind.style.transform = `translateY(${active.offsetTop}px)`;
  }

  // ------------------------------------------------------------------ actions binding
  _bindActions() {
    $('#btnAddSound')?.addEventListener('click', () => this.importer.pickFiles({ autoPlace: true }));
    $('#btnOnbAdd')?.addEventListener('click', () => this.importer.pickFiles({ autoPlace: true }));
    $('#btnOnbSecondary')?.addEventListener('click', async () => {
      this.switchView('library');
      if (this.state.library.length > 0) return;
      if (this.recorder && !this.recorder.recording) await this.recorder.start();
    });
    $('#btnAddLibrary')?.addEventListener('click', () => this.importer.pickFiles({ autoPlace: false }));
    $('#btnAddLibraryEmpty')?.addEventListener('click', () => this.importer.pickFiles({ autoPlace: false }));
    $('#btnResetPads')?.addEventListener('click', () => this.resetPadsToDefault());
    $('#btnOpenFolder')?.addEventListener('click', async () => {
      try {
        const error = await window.pulse.library.openFolder();
        if (error) this.toast(`Could not open the folder: ${error}`, { title: 'Sounds folder', type: 'error' });
      } catch (error) {
        this.toast('Could not open the sounds folder.', { title: 'Sounds folder', type: 'error' });
      }
    });
  }

  // ------------------------------------------------------------------ playback
  getPadVoice(padId) {
    return this.engine ? this.engine.getVoice(`pad:${padId}`) : null;
  }

  handlePadHit(padId, { source = 'click' } = {}) {
    const pad = this.getPad(padId);
    if (!pad) return;
    if (!pad.soundId) {
      if (source === 'click' || source === 'key') {
        this.engine.ensureRunning().catch(() => {});
        this.modals.openPadEditor(padId);
      }
      return;
    }
    const now = performance.now();
    const last = this._padHits.get(padId) || 0;
    if (now - last < 140) return;
    this._padHits.set(padId, now);
    this.startPad(padId);
  }

  async startPad(padId) {
    const pad = this.getPad(padId);
    if (!pad || !pad.soundId) return;
    const sound = this.getSound(pad.soundId);
    if (!sound) return;
    const engine = this.engine;
    const key = `pad:${padId}`;
    const existing = engine.getVoice(key);
    if (existing) {
      engine.stopVoice(key);
      if (this.state.settings.clickStop) return; // toggle off
    }
    if (this._loadingPads.has(padId)) return;
    this._loadingPads.add(padId);
    this.padsUI.pulsePad(padId);
    try {
      await engine.ensureRunning();
      const buffer = await engine.getBuffer(sound);
      const freshPad = this.getPad(padId);
      if (!freshPad || freshPad.soundId !== sound.id) return;
      // A voice may have been started while this one was loading.
      if (engine.getVoice(key)) engine.stopVoice(key);
      engine.startVoice({
        key,
        sound,
        buffer,
        gain: clamp((Number(freshPad.volume) || 100) / 100, 0, 2),
        padId,
      });
      this._maybeHintBroadcast();
    } catch (error) {
      console.error('Pad playback failed', error);
      this.toast(`Could not play “${sound.title}”: ${(error && error.message) || 'file is unavailable'}.`, {
        title: 'Playback error', type: 'error', duration: 5200,
      });
    } finally {
      this._loadingPads.delete(padId);
    }
  }

  _maybeHintBroadcast() {
    if (this._noBroadcastHintShown) return;
    if (this.state.settings.devices.broadcastId !== 'none') return;
    this._noBroadcastHintShown = true;
    this.toast('No virtual cable selected — sound only goes to the monitor (headphones). Set up the virtual microphone so others can hear you and your sounds.', {
      title: 'Broadcast is off', type: 'info', duration: 6200,
    });
  }

  stopPad(padId) {
    this.engine?.stopPadVoices(padId);
  }

  stopAll({ fromKey = false, manual = false } = {}) {
    const engine = this.engine;
    if (!engine) return;
    const had = engine.voices.size > 0;
    engine.stopAll();
    if (had && (fromKey || manual)) {
      const btn = $('#btnStopAll');
      if (btn) {
        btn.classList.remove('is-flash');
        void btn.offsetWidth;
        btn.classList.add('is-flash');
        clearTimeout(btn._flashTimer);
        btn._flashTimer = setTimeout(() => btn.classList.remove('is-flash'), 320);
      }
    }
  }

  stopPreview() {
    const engine = this.engine;
    if (!engine) return;
    for (const key of Array.from(engine.voices.keys())) {
      if (key.startsWith('preview:')) engine.stopVoice(key);
    }
  }

  async previewSound(soundId) {
    const sound = this.getSound(soundId);
    if (!sound) return;
    const engine = this.engine;
    const key = `preview:${soundId}`;
    if (engine.getVoice(key)) {
      engine.stopVoice(key);
      return;
    }
    this.stopPreview();
    if (this._loadingPreviews.has(soundId)) return;
    this._loadingPreviews.add(soundId);
    try {
      await engine.ensureRunning();
      const buffer = await engine.getBuffer(sound);
      if (!this.getSound(soundId)) return;
      this.stopPreview();
      engine.startVoice({ key, sound, buffer, gain: 1, padId: null });
      this._maybeHintBroadcast();
    } catch (error) {
      console.error('Preview failed', error);
      this.toast(`Could not play “${sound.title}”: ${(error && error.message) || 'file is unavailable'}.`, {
        title: 'Playback error', type: 'error', duration: 5200,
      });
    } finally {
      this._loadingPreviews.delete(soundId);
    }
  }

  onVoiceEnd() {
    /* The render loop polls engine.voices, so tiles and rows update on the next frame. */
  }

  // ------------------------------------------------------------------ library / pads data changes
  onLibraryChanged() {
    this.padsUI?.render();
    this.libraryUI?.render();
  }

  onPadEdited(pad, info = {}) {
    this.save();
    this.padsUI.render();
    this.libraryUI.render();
    if (info.soundChanged && pad.soundId) {
      const sound = this.getSound(pad.soundId);
      if (sound) this.engine.getBuffer(sound).catch(() => {});
    }
    this.hotkeys.apply({ silent: true });
    this.toast('Pad saved.', { title: 'Pad settings', type: 'success', duration: 2200 });
  }

  assignSoundToPad(soundId, padId, { silent = false, noRender = false } = {}) {
    const pad = this.getPad(padId);
    const sound = this.getSound(soundId);
    if (!pad || !sound) return false;
    const index = this.padIndex(padId);
    const changed = pad.soundId !== soundId;
    if (changed) this.engine.stopPadVoices(padId);
    pad.soundId = soundId;
    this.engine.getBuffer(sound).catch(() => {});
    if (!noRender) {
      this.save();
      this.padsUI.render();
      this.libraryUI.render();
      if (changed) this.hotkeys.apply({ silent: true });
      if (!silent) {
        this.toast(`“${sound.title}” is now on pad ${index + 1}.`, { title: 'Sound assigned', type: 'success', duration: 2600 });
      }
    }
    return true;
  }

  quickAssign(soundId) {
    const sound = this.getSound(soundId);
    if (!sound) return;
    const existing = this.state.pads.find((p) => p.soundId === soundId);
    if (existing) {
      this.toast(`“${sound.title}” is already on pad ${this.padIndex(existing.id) + 1}.`, {
        title: 'Sound already on a pad', type: 'info', duration: 3000,
      });
      return;
    }
    const free = this.findFirstEmptyPad();
    if (!free) {
      this.toast('No free pads left. Choose a pad to replace.', {
        title: 'All pads are occupied', type: 'info', duration: 3600,
      });
      this.modals.openPadPicker(soundId);
      return;
    }
    this.assignSoundToPad(soundId, free.id);
  }

  clearPad(padId) {
    const pad = this.getPad(padId);
    if (!pad) return;
    this.engine.stopPadVoices(padId);
    const had = !!pad.soundId || !!pad.hotkey;
    pad.soundId = null;
    pad.hotkey = null;
    pad.volume = 100;
    this.save();
    this.padsUI.render();
    this.libraryUI.render();
    this.hotkeys.apply({ silent: true });
    if (had) this.toast('Pad cleared.', { type: 'info', duration: 2200 });
  }

  clearPadHotkey(padId) {
    const pad = this.getPad(padId);
    if (!pad || !pad.hotkey) return;
    pad.hotkey = null;
    this.save();
    this.padsUI.render();
    this.hotkeys.apply({ silent: true });
    this.toast('Hotkey removed from the pad.', { type: 'info', duration: 2400 });
  }

  findPadByCombo(combo, exceptPadId = null) {
    const key = comboKey(normalizeCombo(combo));
    if (!key) return null;
    return this.state.pads.find((p) => p.id !== exceptPadId && p.hotkey && comboKey(p.hotkey) === key) || null;
  }

  findFirstEmptyPad() {
    return this.state.pads.find((p) => !p.soundId) || null;
  }

  toggleFavorite(soundId) {
    const sound = this.getSound(soundId);
    if (!sound) return;
    sound.favorite = !sound.favorite;
    this.save();
    this.libraryUI.render();
    this.padsUI.render();
  }

  async deleteSound(soundId) {
    const sound = this.getSound(soundId);
    if (!sound) return;
    const padsUsed = [];
    this.state.pads.forEach((pad, i) => { if (pad.soundId === soundId) padsUsed.push(i + 1); });
    const parts = [
      `Sound “<b>${esc(sound.title)}</b>” will be removed from the library${padsUsed.length ? ` and cleared from ${padsUsed.length === 1 ? 'pad' : 'pads'} ${padsUsed.join(', ')}` : ''}.`,
      'The file will be deleted from disk permanently.',
    ];
    const ok = await this.overlays.confirm({
      title: 'Delete sound?',
      html: `<p>${parts.join(' ')}</p>`,
      confirmLabel: 'Delete',
      cancelLabel: 'Cancel',
      danger: true,
      iconName: 'trash',
    });
    if (!ok) return;
    if (!this.getSound(soundId)) return; // state changed while the dialog was open
    for (const pad of this.state.pads) {
      if (pad.soundId === soundId) {
        this.engine.stopPadVoices(pad.id);
        pad.soundId = null;
      }
    }
    this.engine.stopVoice(`preview:${soundId}`);
    this.state.library = this.state.library.filter((s) => s.id !== soundId);
    this.engine.forgetBuffer(soundId);
    try { await window.pulse.library.removeFile(sound.file); } catch { /* file may be gone already */ }
    this.save();
    this.padsUI.render();
    this.libraryUI.render();
    this.hotkeys.apply({ silent: true });
    this.toast(`“${sound.title}” deleted.`, { title: 'Sound deleted', type: 'success', duration: 2600 });
  }

  addRecordedSound(imported, audioBuffer, title, duration) {
    let analysis = null;
    if (audioBuffer) {
      try { analysis = analyzeBuffer(audioBuffer, 28); } catch { analysis = null; }
    }
    const sound = makeCustomSound({
      id: imported.id,
      file: imported.file,
      originalName: imported.originalName,
      size: imported.size,
      source: 'record',
      title,
      emoji: '🎙️',
      category: 'My recordings',
      duration: analysis ? analysis.duration : duration,
      peaks: analysis ? analysis.peaks : null,
    });
    this.state.library.unshift(sound);
    if (audioBuffer) this.engine.buffers.set(sound.id, audioBuffer);
    let placedOn = null;
    const free = this.findFirstEmptyPad();
    if (free) {
      free.soundId = sound.id;
      placedOn = this.padIndex(free.id) + 1;
    }
    this.save();
    this.padsUI.render();
    this.libraryUI.render();
    if (placedOn) this.hotkeys.apply({ silent: true });
    this.toast(
      placedOn
        ? `“${sound.title}” saved to the library and placed on pad ${placedOn}.`
        : `“${sound.title}” saved to the library. Assign it to a pad with the “+” button.`,
      { title: 'Recording saved', type: 'success', duration: 4400 },
    );
  }

  // ------------------------------------------------------------------ settings / mixer changes
  updateMixer(patch) {
    Object.assign(this.state.mixer, patch);
    this.engine.updateMixer(patch);
    this.save();
  }

  updateProcessing(patch) {
    Object.assign(this.state.settings.processing, patch);
    this.engine.updateProcessing(patch);
    this.save();
  }

  _cableMissing() {
    const dev = this.devices;
    if (!dev || dev.loading) return false;
    if (dev.pickVirtualOutput()) return false;
    return this.state?.settings?.devices?.broadcastId === 'none' || !dev.summary()?.virtual;
  }

  /* First run without a virtual cable: install VB-CABLE automatically (UAC confirms).
     Runs at most once: after a successful install or a declined UAC prompt it stays quiet. */
  _maybeAutoInstallCable() {
    if (this._cableAutoDone || window.pulse?.app?.testMode) return;
    try {
      if (localStorage.getItem('pulsepad-cable-auto-done') === '1') return;
    } catch { /* ignore */ }
    if (!this._cableMissing()) return;
    this._cableAutoDone = true;
    setTimeout(async () => {
      if (!this._cableMissing() || this._cableBusy) return;
      await this.installCableAuto({ auto: true });
    }, 900);
  }

  /* Mic setup entry points: install the cable when missing, otherwise show the guide. */
  async _openMicSetup() {
    if (this._cableMissing() && !this._cableBusy) {
      const ok = await this.installCableAuto();
      if (ok) this.modals.openGuide();
      return;
    }
    this.modals.openGuide();
  }

  async installCableAuto({ auto = false } = {}) {
    if (this._cableBusy) return false;
    this._cableBusy = true;
    const btn = $('#btnInstallCableAuto');
    if (btn) btn.disabled = true;
    this.toast('Downloading and installing VB-CABLE… Confirm the Windows administrator prompt.', {
      title: 'Virtual cable', type: 'info', duration: 6000,
    });
    try {
      const res = await window.pulse.app.installCable();
      if (res && res.ok) {
        try { localStorage.setItem('pulsepad-cable-auto-done', '1'); } catch { /* ignore */ }
        this.toast('Virtual cable installed! Connecting it to the broadcast…', {
          title: 'Done', type: 'success', duration: 7000,
        });
        // Windows may register the new audio endpoints a few seconds after setup exits.
        // Re-scan until the cable appears, then route the broadcast to it automatically.
        const dev = this.devices;
        if (dev) {
          let virt = null;
          for (let i = 0; i < 8; i += 1) {
            try { await dev.refresh({ silent: true }); } catch { /* ignore */ }
            virt = dev.pickVirtualOutput();
            if (virt) break;
            await new Promise((resolve) => setTimeout(resolve, 1000));
          }
          if (virt && dev.settings.broadcastId === 'none') {
            try { await dev.select('broadcast', 'auto'); } catch { /* ignore */ }
          }
        }
        return true;
      }
      const raw = String(res?.error || 'error');
      const canceled = /cancel|отмен|1223/i.test(raw); // Russian Windows UAC cancellation text
      if (canceled) {
        try { localStorage.setItem('pulsepad-cable-auto-done', '1'); } catch { /* ignore */ }
      }
      this.toast(
        canceled
          ? 'Installation cancelled. Click the install button again and confirm the Windows administrator prompt.'
          : `Could not install the cable: ${raw}`,
        { title: 'Virtual cable', type: 'error', duration: 6500 },
      );
      return false;
    } catch (err) {
      this.toast(`Installation error: ${err.message || err}`, { title: 'Virtual cable', type: 'error', duration: 6000 });
      return false;
    } finally {
      this._cableBusy = false;
      if (btn) btn.disabled = false;
    }
  }

  updateSettings(patch) {
    const theme = Object.prototype.hasOwnProperty.call(patch, 'themeColor');
    Object.assign(this.state.settings, patch);
    if (Object.prototype.hasOwnProperty.call(patch, 'animations')) {
      document.body.classList.toggle('no-anim', !this.state.settings.animations);
    }
    if (theme) this.setThemeColor(this.state.settings.themeColor);
    else this.save();
  }

  setGlobalHotkeys(on) {
    const next = !!on;
    if (this.state.settings.globalHotkeys === next) {
      this.settingsUI.sync();
      return;
    }
    this.state.settings.globalHotkeys = next;
    this.settingsUI.sync();
    this.save();
    this.hotkeys.apply({ silent: false });
    if (!next) {
      this.toast('Global hotkeys are off — pads trigger only inside the PulsePad window again.', {
        title: 'Global hotkeys', type: 'info', duration: 3000,
      });
    }
  }

  syncGlobalUi(issues = []) {
    const on = !!this.state.settings.globalHotkeys;
    const btn = $('#btnGlobalStudio');
    const label = $('#globalStudioLabel');
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.title = on ? 'Global hotkeys are on — click to turn them off' : 'Enable global hotkeys';
    }
    if (label) label.textContent = on ? 'Global hotkeys on' : 'Global hotkeys off';
    this.settingsUI?.setHotkeyIssues(issues || []);
  }

  async resetPadsToDefault() {
    const ok = await this.overlays.confirm({
      title: 'Clear all pads?',
      html: '<p>All 16 pads will become empty, and the first twelve will get their default keys back: <b>1–9, 0, −, =</b>. Sounds stay in the library and can be assigned again.</p>',
      confirmLabel: 'Clear pads',
      cancelLabel: 'Cancel',
      danger: false,
      iconName: 'reset',
    });
    if (!ok) return;
    this.engine.stopAll();
    this.state.pads = resetPads();
    this.save();
    this.padsUI.render();
    this.libraryUI.render();
    this.hotkeys.apply({ silent: true });
    this.toast('Pads cleared. Your sounds are still in the library.', { title: 'Pads ready', type: 'success' });
  }

  // ------------------------------------------------------------------ devices / preload / frame loop
  onDevicesChanged() {
    this.modals?.onDevicesChanged();
  }

  _preloadSounds() {
    const sounds = [];
    for (const pad of this.state.pads) {
      const sound = this.getSound(pad.soundId);
      if (sound) sounds.push(sound);
    }
    const run = async () => {
      try {
        if (!this.engine.ctx) return;
        await this.engine.preload(sounds);
      } catch { /* errors surface on playback */ }
    };
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => run(), { timeout: 1500 });
    else setTimeout(run, 400);
  }

  _frame(now) {
    requestAnimationFrame(this._frameBound);
    const engine = this.engine;
    if (!engine || !engine.ctx) return;
    if (this.currentView === 'studio') {
      const levels = engine.readLevels();
      this.mixer.tick(now, levels);
      this.padsUI.tick();
    } else if (this.currentView === 'library') {
      this.libraryUI.tick();
    }
  }
}

const app = new PulseApp();
window.__pulseApp = app; // handy for diagnostics and automated smoke tests

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    app.init().catch((error) => {
      console.error('PulsePad failed to start', error);
      document.body.insertAdjacentHTML('beforeend', '<div style="position:fixed;left:12px;bottom:12px;z-index:9999;padding:10px 14px;border-radius:12px;background:#2a0f18;color:#ffd7df;font:13px sans-serif">PulsePad failed to start. See the console for details (Ctrl+Shift+I).</div>');
    });
  });
} else {
  app.init().catch((error) => {
    console.error('PulsePad failed to start', error);
  });
}
