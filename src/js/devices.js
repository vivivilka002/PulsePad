/* Audio device discovery, virtual-cable detection and routing UI. */

import { $, esc, icon } from './util.js';

export const VIRTUAL_RE = /cable|vb[- ]?audio|voicemeeter|voicemod|virtual|blackhole|soundflower|loopback|wave link stream|obs|ndi|виртуальн/i;

export function isVirtualLabel(label) {
  return VIRTUAL_RE.test(String(label || ''));
}

function virtualScore(label) {
  const l = String(label || '');
  if (!isVirtualLabel(l)) return 0;
  let score = 10;
  if (/cable input/i.test(l)) score += 60;
  if (/vb[- ]?audio|vb-cable/i.test(l)) score += 30;
  else if (/cable/i.test(l)) score += 25;
  if (/voicemeeter/i.test(l)) score += 20;
  if (/voicemod/i.test(l)) score += 20;
  if (/virtual/i.test(l)) score += 10;
  return score;
}

/* Removes "Communications - X" / "Default - X" duplicates when a plain "X" exists. */
export function dedupeDevices(list) {
  const plain = new Set();
  for (const d of list) {
    const label = String(d.label || '').trim();
    const m = /^(?:Default|Communications)\s*[-–—]\s*(.+)$/i.exec(label);
    if (!m) plain.add(label || `#${d.deviceId}`);
  }
  const seen = new Set();
  const out = [];
  for (const d of list) {
    const label = String(d.label || '').trim();
    const m = /^(?:Default|Communications)\s*[-–—]\s*(.+)$/i.exec(label);
    if (m && plain.has(m[1].trim())) continue;
    const key = d.deviceId || `${d.kind}:${label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(d);
  }
  return out;
}

export function cableOutputName(label) {
  const l = String(label || '');
  if (/cable input/i.test(l)) return l.replace(/cable input/i, 'CABLE Output');
  if (/voicemeeter input/i.test(l)) return l.replace(/voicemeeter input/i, 'VoiceMeeter Output');
  if (/voicemod/i.test(l)) return 'Voicemod Microphone';
  return l;
}

function micErrorText(code) {
  switch (code) {
    case 'NotAllowedError': return 'Microphone access is blocked. Allow it in Windows privacy settings.';
    case 'NotFoundError': return 'No microphone found. Connect a device and click “Refresh”.';
    case 'NotReadableError': return 'The microphone is in use by another app or is unavailable.';
    case 'OverconstrainedError': return 'The selected microphone is not supported.';
    default: return 'Could not open the microphone. Check the connection and click “Refresh”.';
  }
}

export class Devices {
  constructor(app) {
    this.app = app;
    this.settings = app.state.settings.devices;
    this.inputs = [];
    this.outputs = [];
    this.loading = true;
    this.mic = { active: false, connecting: false, label: '', error: null, fallbackUsed: false, deviceId: 'default', everActive: false };
    this.out = {
      broadcast: { deviceId: 'none', active: false, error: null },
      monitor: { deviceId: 'default', active: false, error: null },
    };
    this._applyingInput = false;
    this._outSeq = { broadcast: 0, monitor: 0 };

    this.selInput = $('#selInput');
    this.selBroadcast = $('#selBroadcast');
    this.selMonitor = $('#selMonitor');
    this.routeInput = $('#routeInput');
    this.routeBroadcast = $('#routeBroadcast');
    this.routeMonitor = $('#routeMonitor');
    this.badgeInput = $('#inputBadge');
    this.badgeBroadcast = $('#broadcastBadge');
    this.badgeMonitor = $('#monitorBadge');
    this.routeNote = $('#routeNote');
    this.btnRefresh = $('#btnRefreshDevices');

    this._bind();
    this.updateUI();
  }

  _bind() {
    this.selInput?.addEventListener('change', () => this.select('input', this.selInput.value));
    this.selBroadcast?.addEventListener('change', () => this.select('broadcast', this.selBroadcast.value));
    this.selMonitor?.addEventListener('change', () => this.select('monitor', this.selMonitor.value));
    this.btnRefresh?.addEventListener('click', () => this.refresh());
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
      navigator.mediaDevices.addEventListener('devicechange', () => {
        if (this._deviceChangeTimer) clearTimeout(this._deviceChangeTimer);
        this._deviceChangeTimer = setTimeout(() => this.refresh({ silent: true, keepToast: true }), 700);
      });
    }
  }

  // ------------------------------------------------------------------ enumerate
  async enumerate() {
    try {
      const all = await navigator.mediaDevices.enumerateDevices();
      this.inputs = dedupeDevices(all.filter((d) => d.kind === 'audioinput'));
      const rawOut = dedupeDevices(all.filter((d) => d.kind === 'audiooutput'));
      // Put virtual devices first, keeping the rest in system order.
      this.outputs = rawOut.slice().sort((a, b) => virtualScore(b.label) - virtualScore(a.label));
    } catch (error) {
      console.error('enumerateDevices failed', error);
      this.inputs = [];
      this.outputs = [];
    }
    this._updateDiagDevices();
    return { inputs: this.inputs, outputs: this.outputs };
  }

  pickVirtualOutput() {
    let best = null;
    let bestScore = 0;
    for (const d of this.outputs) {
      const score = virtualScore(d.label);
      if (score > bestScore) {
        best = d;
        bestScore = score;
      }
    }
    return best;
  }

  inputLabel(id) {
    if (!id || id === 'default') return 'Default microphone';
    return this.inputs.find((d) => d.deviceId === id)?.label || 'Microphone';
  }

  outputLabel(id) {
    if (!id || id === 'none') return 'Off';
    if (id === 'default') return 'System default device';
    if (id === 'auto') return 'Auto';
    return this.outputs.find((d) => d.deviceId === id)?.label || 'Output device';
  }

  resolvedBroadcastLabel() {
    return this.outputLabel(this.settings.broadcastId);
  }

  // ------------------------------------------------------------------ startup
  async init() {
    this.loading = true;
    this.updateUI();
    await this.enumerate();

    const wantInput = this.settings.inputId || 'default';
    this._applyingInput = true;
    const res = await this.applyInput(wantInput, { silent: true });
    this._applyingInput = false;

    // Device labels become available only after microphone access is granted.
    await this.enumerate();
    let changed = this.resolveMissing();
    changed = !!res.changed || changed;

    this.settings.broadcastId = this.settings.broadcastId === 'auto'
      ? (this.pickVirtualOutput()?.deviceId || 'none')
      : this.settings.broadcastId;
    this.loading = false;

    await this.applyOutput('broadcast', this.settings.broadcastId, { silent: true });
    await this.applyOutput('monitor', this.settings.monitorId, { silent: true });
    this.renderSelects();
    this.updateUI();
    if (changed) this.app.save();
  }

  resolveMissing() {
    const d = this.settings;
    const outputs = this.outputs;
    const inputs = this.inputs;
    let changed = false;
    const hasInput = (id) => id === 'default' || inputs.some((x) => x.deviceId === id);
    const hasOutput = (id) => id === 'default' || id === 'none' || outputs.some((x) => x.deviceId === id);

    if (!hasInput(d.inputId)) {
      d.inputId = 'default';
      changed = true;
    }
    if (!d.broadcastId || d.broadcastId === 'auto') {
      d.broadcastId = this.pickVirtualOutput()?.deviceId || 'none';
      changed = true;
    } else if (!hasOutput(d.broadcastId)) {
      d.broadcastId = this.pickVirtualOutput()?.deviceId || 'none';
      changed = true;
    }
    if (d.monitorId !== 'default' && !hasOutput(d.monitorId)) {
      d.monitorId = 'default';
      changed = true;
    }
    if (d.monitorId === 'none') {
      d.monitorId = 'default';
      changed = true;
    }
    return changed;
  }

  // ------------------------------------------------------------------ apply
  async applyInput(id, { silent = false } = {}) {
    const engine = this.app.engine;
    const want = id || 'default';
    this.mic.connecting = true;
    let changed = false;
    if (!silent) this.updateUI();
    try {
      const res = await engine.setInputDevice(want);
      if (res && res.ok === false && res.stale) {
        this.mic.connecting = false;
        return { changed: false, stale: true };
      }
      if (res && res.ok) {
        this.mic.connecting = false;
        this.mic.active = true;
        this.mic.everActive = true;
        this.mic.label = res.label || '';
        this.mic.error = null;
        this.mic.deviceId = res.deviceId || 'default';
        if (res.fallbackUsed && want !== 'default') {
          this.mic.fallbackUsed = true;
          if (this.settings.inputId !== 'default') {
            this.settings.inputId = 'default';
            changed = true;
          }
          if (!silent) {
            this.app.toast(`Could not open “${this.inputLabel(want)}”. Using the default microphone${res.label ? `: ${res.label}` : ''}.`, { title: 'Microphone switched', type: 'warning' });
          }
        } else {
          this.mic.fallbackUsed = false;
        }
        return { changed };
      }
    } catch (error) {
      this.mic.connecting = false;
      this.mic.active = false;
      this.mic.fallbackUsed = false;
      this.mic.label = '';
      this.mic.error = (error && (error.name || error.message)) || 'Error';
      if (!silent) this.app.toast(micErrorText(this.mic.error), { title: 'Microphone unavailable', type: 'error' });
    }
    return { changed };
  }

  async applyOutput(kind, id, { silent = false } = {}) {
    const seq = ++this._outSeq[kind];
    const value = kind === 'broadcast' ? (id || 'none') : (id || 'default');
    const res = await this.app.engine.setOutputDevice(kind, value);
    if (seq !== this._outSeq[kind]) return res;
    this.out[kind] = { deviceId: value, active: !!res.active, error: res.error || null };
    if (!res.ok && !silent && value !== 'none') {
      const what = kind === 'broadcast' ? 'broadcast' : 'monitor';
      this.app.toast(`Could not route audio to the ${what} device “${this.outputLabel(value)}”${res.error ? ` (${res.error})` : ''}. Try choosing another device.`, { title: 'Audio output error', type: 'error' });
    }
    if (!this.loading) {
      this.updateUI();
      this.app.onDevicesChanged?.();
    }
    return res;
  }

  handleMicState(payload) {
    if (!payload) return;
    if (payload.active) {
      this.mic.active = true;
      this.mic.everActive = true;
      this.mic.error = null;
      if (payload.label) this.mic.label = payload.label;
    } else {
      const wasActive = this.mic.active;
      this.mic.active = false;
      this.mic.error = payload.error || 'error';
      if (wasActive && !this._applyingInput && !this.loading) {
        this.mic.label = '';
        this.app.toast('The microphone disconnected or became unavailable. Check the connection and click “Refresh”.', { title: 'Microphone lost', type: 'warning' });
      }
    }
    if (!this.loading) {
      this.updateUI();
      this.app.onDevicesChanged?.();
    }
  }

  handleOutputState(kind, state) {
    if (!state) return;
    if (this.loading) return;
    // Only trust the engine state while no newer apply request is in flight.
    this.out[kind] = { deviceId: state.deviceId, active: !!state.active, error: state.error || null };
  }

  // ------------------------------------------------------------------ user actions
  async select(kind, value) {
    const d = this.settings;
    if (kind === 'input') {
      d.inputId = value || 'default';
      this._applyingInput = true;
      await this.applyInput(d.inputId, { silent: false });
      this._applyingInput = false;
      this.renderSelects();
      this.updateUI();
      this.app.onDevicesChanged?.();
      this.app.save();
      return;
    }

    if (kind === 'broadcast') {
      let next = value;
      if (value === 'auto' || !value) {
        const v = this.pickVirtualOutput();
        next = v ? v.deviceId : 'none';
        if (v) {
          this.app.toast(`Broadcast routed to “${v.label || 'virtual cable'}”. In Discord/OBS, choose microphone “${cableOutputName(v.label)}”.`, { title: 'Virtual microphone connected', type: 'success' });
        } else {
          this.app.toast('No virtual cable found. Install VB-CABLE or choose a device manually.', { title: 'Cable not detected', type: 'warning' });
        }
      }
      // Switching the broadcast device: stop anything playing through the old route.
      this.app.engine.stopAll();
      d.broadcastId = next;
      await this.applyOutput('broadcast', next);
      this.renderSelects();
      this.updateUI();
      this.app.onDevicesChanged?.();
      this.app.save();
      return;
    }

    d.monitorId = value || 'default';
    await this.applyOutput('monitor', d.monitorId);
    this.renderSelects();
    this.updateUI();
    this.app.onDevicesChanged?.();
    this.app.save();
  }

  async refresh({ silent = false } = {}) {
    if (this._refreshing) return false;
    this._refreshing = true;
    this.btnRefresh?.classList.add('is-spinning');
    const wasLoading = this.loading;
    this.loading = true;
    if (!silent) this.updateUI();

    await this.enumerate();
    const d = this.settings;
    const before = { ...d };
    this.resolveMissing();
    let changed = ['inputId', 'broadcastId', 'monitorId'].some((k) => before[k] !== d[k]);

    // Re-open the microphone if it was lost, fell back, or the selection changed.
    const micNeeds = !this.mic.active || this.mic.fallbackUsed || this.mic.deviceId !== d.inputId || !!this.mic.error || changed;
    if (micNeeds) {
      this._applyingInput = true;
      const res = await this.applyInput(d.inputId, { silent: true });
      this._applyingInput = false;
      if (res.changed) changed = true;
    }

    if (changed || !this.out.broadcast.active && d.broadcastId !== 'none' || this.out.broadcast.error) {
      await this.applyOutput('broadcast', d.broadcastId, { silent: true });
    }
    if (changed || !this.out.monitor.active || this.out.monitor.error) {
      await this.applyOutput('monitor', d.monitorId, { silent: true });
    }

    this.loading = wasLoading ? false : false;
    this._refreshing = false;
    this.btnRefresh?.classList.remove('is-spinning');
    this.renderSelects();
    this.updateUI();
    this.app.onDevicesChanged?.();
    if (changed) this.app.save();

    if (!silent) {
      const s = this.summary();
      if (s.state === 'ok') {
        this.app.toast(`On Air: ${s.cableName}. ${s.hint}`, { title: 'Devices refreshed', type: 'success' });
      } else {
        this.app.toast(s.text, { title: 'Devices refreshed', type: 'warning', duration: 5600 });
      }
    }
    return changed;
  }

  // ------------------------------------------------------------------ rendering
  optionsHtml(kind, selected) {
    const opt = (value, label, disabled = false) =>
      `<option value="${esc(value)}"${value === selected ? ' selected' : ''}${disabled ? ' disabled' : ''}>${esc(label)}</option>`;

    if (kind === 'input') {
      const items = this.inputs.map((d) => opt(d.deviceId, d.label || 'Microphone'));
      const known = this.inputs.some((d) => d.deviceId === selected);
      const extra = selected !== 'default' && !known ? opt(selected, 'Unavailable microphone') : '';
      return opt('default', 'Default microphone') + extra + items.join('');
    }

    const outputs = this.outputs;
    const virtual = outputs.filter((d) => isVirtualLabel(d.label));
    const regular = outputs.filter((d) => !isVirtualLabel(d.label));
    const known = outputs.some((d) => d.deviceId === selected);
    let html = '';
    if (kind === 'broadcast') {
      html += opt('auto', 'Auto — find the virtual cable');
      html += opt('none', 'Off (do not broadcast)');
    } else {
      html += opt('default', 'System default device');
    }
    if (selected !== 'default' && selected !== 'none' && selected !== 'auto' && !known) {
      html += opt(selected, 'Unavailable device');
    }
    const vItems = virtual.map((d) => opt(d.deviceId, d.label || 'Virtual cable'));
    const rItems = regular.map((d) => opt(d.deviceId, d.label || 'Output device'));
    if (vItems.length) {
      html += `<optgroup label="${kind === 'broadcast' ? 'Virtual cables' : 'Virtual devices'}">${vItems.join('')}</optgroup>`;
    }
    if (rItems.length) {
      html += `<optgroup label="${kind === 'broadcast' ? 'Other output devices' : 'Speakers and headphones'}">${rItems.join('')}</optgroup>`;
    }
    return html;
  }

  renderSelects() {
    const d = this.settings;
    if (this.selInput) this.selInput.innerHTML = this.optionsHtml('input', d.inputId);
    if (this.selBroadcast) this.selBroadcast.innerHTML = this.optionsHtml('broadcast', d.broadcastId);
    if (this.selMonitor) this.selMonitor.innerHTML = this.optionsHtml('monitor', d.monitorId);
  }

  _setBadge(el, text, state) {
    if (!el) return;
    el.textContent = text;
    el.dataset.state = state;
  }

  _setRow(row, state) {
    if (!row) return;
    row.classList.toggle('is-ok', state === 'ok');
    row.classList.toggle('is-warn', state === 'warn' || state === 'error');
  }

  summary() {
    const d = this.settings;
    const bId = d.broadcastId;
    const bLabel = this.outputLabel(bId);
    const bVirtual = isVirtualLabel(bLabel);
    const bActive = bId !== 'none' && this.out.broadcast.active;
    const bError = bId !== 'none' ? this.out.broadcast.error : null;
    const loading = this.loading;

    const base = {
      state: 'warn', issue: true, pipelineOn: false, virtual: false,
      chipValue: '', chipTitle: 'Open virtual microphone setup',
      text: '', pill: '', hint: '', cableName: 'Virtual cable', cableSub: 'not selected',
      targetName: 'pick the cable output', broadcastLabel: bLabel, outName: '',
    };

    if (loading) {
      return {
        ...base, state: 'loading', issue: false, chipValue: 'Checking devices…', chipTitle: 'Checking devices…',
        text: 'Checking devices and connecting the virtual cable…', pill: 'Checking', cableSub: 'searching…', loading: true,
      };
    }
    if (bId === 'none') {
      return {
        ...base, state: 'warn', issue: true,
        chipValue: 'Cable not found — install',
        chipTitle: 'Install the virtual cable automatically',
        text: 'No virtual cable found. PulsePad will install VB-CABLE automatically — confirm the Windows administrator prompt.',
        pill: 'Not found', hint: 'Without a cable, sound only goes to the monitor (headphones).',
        cableSub: 'not selected', targetName: 'install VB-CABLE',
      };
    }
    if (bError) {
      return {
        ...base, state: 'warn', issue: true,
        chipValue: `No access: ${bLabel}`,
        text: `Could not open “${bLabel}” (${bError}). Choose another device or refresh the list.`,
        pill: 'Error', hint: 'Make sure no other app is using the cable in exclusive mode.',
        cableName: bLabel, cableSub: 'access error', targetName: 'no signal',
      };
    }
    if (bActive && bVirtual) {
      const outName = cableOutputName(bLabel);
      return {
        ...base, state: 'ok', issue: false, pipelineOn: true, virtual: true,
        chipValue: bLabel,
        text: `Virtual microphone is live: voice and soundpad audio go to “${bLabel}”.`,
        pill: 'Active',
        hint: `In Discord, OBS, or your game, choose microphone “${outName}”.`,
        cableName: bLabel, cableSub: 'active', targetName: outName, outName,
      };
    }
    if (bActive && !bVirtual) {
      return {
        ...base, state: 'warn', issue: true,
        chipValue: bLabel,
        text: `Broadcast goes to “${bLabel}” — this is not a virtual cable. Discord and OBS will not see it as a microphone.`,
        pill: 'Not a cable', hint: 'Select a virtual cable in the “On Air” field or install VB-CABLE.',
        cableName: bLabel, cableSub: 'regular device', targetName: 'not a virtual microphone',
      };
    }
    return {
      ...base, state: 'warn', issue: true,
      chipValue: 'Broadcast is off — set up',
      text: 'Broadcast is off. Select a virtual cable in the “On Air” field or refresh the device list.',
      pill: 'Waiting', hint: '', cableName: bLabel, cableSub: 'not active',
    };
  }

  _updateDiagDevices() {
    const el = $('#diagDevices');
    if (el) el.textContent = `${this.inputs.length} inputs · ${this.outputs.length} outputs`;
  }

  _renderNote() {
    const note = this.routeNote;
    if (!note) return;
    const d = this.settings;
    const bLabel = this.outputLabel(d.broadcastId);
    const mLabel = this.outputLabel(d.monitorId);
    const bState = this.out.broadcast;
    const mState = this.out.monitor;
    let type = '';
    let html = '';

    if (!this.loading) {
      if (d.broadcastId !== 'none' && bState.error) {
        type = 'error';
        html = `Could not open the broadcast device “${esc(bLabel)}” (${esc(bState.error)}). Choose another device.`;
      } else if (d.broadcastId === 'none') {
        type = 'warn';
        html = 'Broadcast is off: select a virtual cable in the “On Air” field or click “Set up virtual microphone”.';
      } else if (d.broadcastId !== 'none' && !isVirtualLabel(bLabel) && bState.active) {
        type = 'warn';
        html = `Broadcast goes to the regular device “${esc(bLabel)}”. For others to hear you in Discord or OBS, select a virtual cable (for example, CABLE Input).`;
      } else if (d.broadcastId !== 'none' && d.monitorId !== 'default' && d.broadcastId === d.monitorId) {
        type = 'warn';
        html = `Broadcast and monitor use the same device “${esc(bLabel)}” — this will cause echo. Separate them: broadcast to the cable, monitor to your headphones.`;
      } else if (mState.error) {
        type = 'error';
        html = `Could not open the monitor device “${esc(mLabel)}” (${esc(mState.error)}). Choose other headphones or speakers.`;
      } else if (!this.mic.active && this.mic.error) {
        type = 'info';
        html = 'No microphone connected — soundpad audio can still be broadcast.';
      }
    }

    if (!type) {
      note.removeAttribute('data-type');
      note.innerHTML = '';
      return;
    }
    note.dataset.type = type;
    note.innerHTML = `${icon(type === 'info' ? 'info' : 'warning')}<span>${html}</span>`;
  }

  updateUI() {
    const d = this.settings;
    const s = this.summary();
    const m = this.mic;

    // --- routing selects & badges
    const inputState = m.active && !m.fallbackUsed ? 'ok' : (m.connecting ? 'info' : 'error');
    this._setRow(this.routeInput, inputState);
    if (m.connecting) this._setBadge(this.badgeInput, 'Connecting…', 'info');
    else if (m.active && m.fallbackUsed) this._setBadge(this.badgeInput, 'Fallback', 'warn');
    else if (m.active) this._setBadge(this.badgeInput, 'Active', 'ok');
    else this._setBadge(this.badgeInput, 'No access', 'error');

    let bBadge = { text: '…', state: 'info' };
    let bRow = 'info';
    if (this.loading) bBadge = { text: 'Checking', state: 'info' };
    else if (d.broadcastId === 'none') { bBadge = { text: 'Off', state: 'warn' }; bRow = 'warn'; }
    else if (this.out.broadcast.error) { bBadge = { text: 'Error', state: 'error' }; bRow = 'error'; }
    else if (this.out.broadcast.active && s.virtual) { bBadge = { text: 'On air', state: 'ok' }; bRow = 'ok'; }
    else if (this.out.broadcast.active) { bBadge = { text: 'Not a cable', state: 'warn' }; bRow = 'warn'; }
    else { bBadge = { text: 'Waiting', state: 'warn' }; bRow = 'warn'; }
    this._setBadge(this.badgeBroadcast, bBadge.text, bBadge.state);
    this._setRow(this.routeBroadcast, bRow);

    const conflict = d.broadcastId !== 'none' && d.monitorId !== 'default' && d.broadcastId === d.monitorId;
    let mBadge = { text: '…', state: 'info' };
    let mRow = 'info';
    if (this.loading) mBadge = { text: 'Checking', state: 'info' };
    else if (conflict) { mBadge = { text: 'Conflict', state: 'warn' }; mRow = 'warn'; }
    else if (this.out.monitor.error) { mBadge = { text: 'Error', state: 'error' }; mRow = 'error'; }
    else if (this.out.monitor.active) { mBadge = { text: d.monitorId === 'default' ? 'Default' : 'Active', state: 'ok' }; mRow = 'ok'; }
    else { mBadge = { text: 'Waiting', state: 'warn' }; mRow = 'warn'; }
    this._setBadge(this.badgeMonitor, mBadge.text, mBadge.state);
    this._setRow(this.routeMonitor, mRow);

    this._renderNote();

    // --- studio header chip + rail dot
    const chip = $('#micChip');
    if (chip) {
      chip.dataset.state = s.state;
      chip.title = s.chipTitle || 'Open virtual microphone setup';
    }
    const chipValue = $('#micChipValue');
    if (chipValue) chipValue.textContent = s.chipValue;
    const dot = $('#railHelpDot');
    if (dot) dot.hidden = !s.issue;

    // --- settings summary card + pipeline
    const setText = $('#settingsVirtualText');
    if (setText) setText.textContent = s.text;
    const pill = $('#settingsVirtualState');
    if (pill) {
      pill.textContent = s.pill;
      pill.dataset.state = s.state === 'loading' ? 'loading' : s.state;
      if (s.state === 'warn') pill.dataset.state = 'warn';
      if (s.state === 'ok') pill.dataset.state = 'ok';
    }
    const hint = $('#settingsVirtualHint');
    if (hint) hint.textContent = s.hint || '';
    const pipeline = $('#settingsPipeline');
    if (pipeline) {
      pipeline.dataset.state = s.pipelineOn ? 'ok' : 'idle';
      const nodes = pipeline.querySelectorAll('.pipe-node');
      if (nodes[0]) nodes[0].dataset.on = String(!!m.active);
      if (nodes[1]) nodes[1].dataset.on = 'true';
      if (nodes[2]) nodes[2].dataset.on = 'true';
      if (nodes[3]) nodes[3].dataset.on = String(s.pipelineOn);
      if (nodes[4]) nodes[4].dataset.on = String(s.pipelineOn);
      const cableIco = pipeline.querySelector('.pipe-ico.cable');
      if (cableIco) cableIco.classList.toggle('is-live', s.pipelineOn);
    }
    const cableName = $('#settingsCableName');
    if (cableName) cableName.textContent = s.cableName;
    const cableSub = $('#settingsCableSub');
    if (cableSub) cableSub.textContent = s.cableSub;
    const targetName = $('#settingsTargetName');
    if (targetName) targetName.textContent = s.targetName;

    // keep selects in sync with the resolved ids unless the user is interacting
    if (this.selInput && document.activeElement !== this.selInput) this.selInput.value = d.inputId;
    if (this.selBroadcast && document.activeElement !== this.selBroadcast) this.selBroadcast.value = d.broadcastId;
    if (this.selMonitor && document.activeElement !== this.selMonitor) this.selMonitor.value = d.monitorId;
  }
}
