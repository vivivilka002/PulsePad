/* Mixer panel: faders, pan knobs, mute buttons, LED meters and oscilloscope. */

import { $, clamp, formatDb, icon } from './util.js';
import { dbToMeter, METER_FLOOR_DB } from './audio-engine.js';

const SEGMENTS = 14;

function hexToRgba(hex, alpha) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return `rgba(105, 159, 255, ${alpha})`;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const CHANNELS = [
  { id: 'mic', meterKey: 'mic', faderKey: 'mic', muteKey: 'micMuted', panKey: 'micPan', name: 'MIC', icon: 'mic', hasKnob: true, defaultFader: 85 },
  { id: 'pads', meterKey: 'pad', faderKey: 'pads', muteKey: 'padsMuted', panKey: 'padPan', name: 'PADS', icon: 'wave', hasKnob: true, defaultFader: 80 },
  { id: 'monitor', meterKey: 'monitor', faderKey: 'monitor', muteKey: 'monitorMuted', name: 'MONITOR', icon: 'headphones', hasMonitorMic: true, defaultFader: 70 },
  { id: 'master', meterKey: 'master', faderKey: 'master', muteKey: 'masterMuted', name: 'ON AIR', icon: 'broadcast', defaultFader: 90 },
];

export class MixerUI {
  constructor(app) {
    this.app = app;
    this.stripsEl = $('#strips');
    this.masterDbEl = $('#masterDb');
    this.stateDot = $('#mixerStateDot');
    this.scopeWrap = $('.scope');
    this.scopeCanvas = $('#scopeCanvas');
    this.scopeCtx = this.scopeCanvas.getContext('2d');
    this.selfHearBtn = $('#btnSelfHear');
    this._scopeW = 0;
    this._scopeH = 0;
    this._scopeDpr = 0;
    this.waveOut = new Float32Array(160);
    this.channels = {};
    this._lastMeterTime = 0;
    this._lastDbText = '';
    this._lastLive = null;
    this._scopeColors = null;
    this._build();
    this.selfHearBtn?.addEventListener('click', () => this._toggleMonitorMic());
    this._bindResize();
    this.syncAll();
  }

  _build() {
    const mixer = this.app.state.mixer;
    this.stripsEl.innerHTML = CHANNELS.map((ch) => {
      const v = clamp(mixer[ch.faderKey] ?? 0, 0, 100);
      const cols = `<div class="meter-col">${'<span></span>'.repeat(SEGMENTS)}</div>`.repeat(2);
      let ctl = '';
      if (ch.hasKnob) {
        ctl += `<div class="knob-col" data-knob="${ch.id}">
          <div class="knob" role="slider" tabindex="0" aria-label="Pan: ${ch.name}" aria-valuemin="-100" aria-valuemax="100" aria-valuenow="0"><span class="knob-dial"><i></i></span></div>
          <span class="knob-val">C</span>
        </div>`;
      }
      if (ch.hasMonitorMic) {
        ctl += `<button class="mon-btn" type="button" data-action="monitor-mic" aria-pressed="false" aria-label="Hear microphone in monitor" title="Hear the microphone in the monitor (headphones)">${icon('mic')}</button>`;
      }
      ctl += `<button class="mute-btn${ch.id === 'master' ? ' mute-btn-wide' : ''}" type="button" data-mute="${ch.muteKey}" aria-pressed="false" aria-label="${ch.name}: mute" title="Mute channel">M</button>`;
      return `<div class="strip" data-ch="${ch.id}" style="--v:${v}">
        <div class="strip-head"><span class="strip-ico">${icon(ch.icon)}</span><span class="strip-name">${ch.name}</span></div>
        <div class="strip-body">
          <div class="meter" data-meter="${ch.id}" aria-hidden="true">${cols}</div>
          <div class="fader-track" data-ch="${ch.id}" data-fader="${ch.faderKey}" role="slider" tabindex="0" aria-label="Volume: ${ch.name}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(v)}" aria-valuetext="${Math.round(v)}%">
            <div class="fader-groove"><div class="fader-fill"></div></div>
            <div class="fader-thumb"><i></i></div>
          </div>
        </div>
        <output class="strip-val">${Math.round(v)}</output>
        <div class="strip-ctl">${ctl}</div>
      </div>`;
    }).join('');

    for (const ch of CHANNELS) {
      const root = this.stripsEl.querySelector(`.strip[data-ch="${ch.id}"]`);
      const cols = Array.from(root.querySelectorAll('.meter-col')).map((col) => ({
        spans: Array.from(col.children),
        lit: -1,
        peak: 0,
        peakIdx: -1,
      }));
      const c = {
        cfg: ch,
        root,
        track: root.querySelector('.fader-track'),
        valEl: root.querySelector('.strip-val'),
        muteBtn: root.querySelector('.mute-btn'),
        knobCol: root.querySelector('.knob-col'),
        knob: root.querySelector('.knob'),
        knobVal: root.querySelector('.knob-val'),
        monBtn: root.querySelector('.mon-btn'),
        cols,
        faderDragging: false,
        knobDrag: null,
      };
      this.channels[ch.id] = c;
      this._bindChannel(c);
    }
  }

  _bindChannel(c) {
    const ch = c.cfg;
    const track = c.track;

    track.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      event.preventDefault();
      c.faderDragging = true;
      track.classList.add('is-dragging');
      try {
        track.setPointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
      this._faderFromPointer(c, event);
    });
    track.addEventListener('pointermove', (event) => {
      if (!c.faderDragging) return;
      this._faderFromPointer(c, event);
    });
    const endDrag = (event) => {
      if (!c.faderDragging) return;
      c.faderDragging = false;
      track.classList.remove('is-dragging');
      try {
        track.releasePointerCapture(event.pointerId);
      } catch {
        /* ignore */
      }
    };
    track.addEventListener('pointerup', endDrag);
    track.addEventListener('pointercancel', endDrag);
    track.addEventListener('lostpointercapture', () => {
      c.faderDragging = false;
      track.classList.remove('is-dragging');
    });
    track.addEventListener('dblclick', () => this._setFader(ch, ch.defaultFader));
    track.addEventListener('wheel', (event) => {
      event.preventDefault();
      const cur = Math.round(Number(this.app.state.mixer[ch.faderKey]) || 0);
      this._setFader(ch, clamp(cur + (event.deltaY < 0 ? 2 : -2), 0, 100));
    }, { passive: false });
    track.addEventListener('keydown', (event) => {
      const cur = Math.round(Number(this.app.state.mixer[ch.faderKey]) || 0);
      let next;
      switch (event.key) {
        case 'ArrowUp': case 'ArrowRight': next = cur + 2; break;
        case 'ArrowDown': case 'ArrowLeft': next = cur - 2; break;
        case 'PageUp': next = cur + 10; break;
        case 'PageDown': next = cur - 10; break;
        case 'Home': next = 0; break;
        case 'End': next = 100; break;
        case 'Enter': case ' ': next = ch.defaultFader; break;
        default: return;
      }
      event.preventDefault();
      this._setFader(ch, clamp(next, 0, 100));
    });

    c.muteBtn.addEventListener('click', () => {
      const next = !this.app.state.mixer[ch.muteKey];
      this.app.updateMixer({ [ch.muteKey]: next });
      this._syncMute(c);
    });

    if (c.knob) {
      const knob = c.knob;
      const panKey = ch.panKey;
      knob.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        c.knobDrag = {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          start: Number(this.app.state.mixer[panKey]) || 0,
        };
        c.knobCol.classList.add('is-dragging');
        try {
          knob.setPointerCapture(event.pointerId);
        } catch {
          /* ignore */
        }
      });
      knob.addEventListener('pointermove', (event) => {
        if (!c.knobDrag) return;
        const drag = c.knobDrag;
        const delta = (drag.y - event.clientY) + (event.clientX - drag.x);
        const sens = event.shiftKey ? 0.003 : 0.008;
        const value = Math.round(clamp(drag.start + delta * sens, -1, 1) * 100) / 100;
        if (value !== Number(this.app.state.mixer[panKey])) {
          this.app.updateMixer({ [panKey]: value });
          this._syncKnob(c);
        }
      });
      const endKnob = () => {
        if (!c.knobDrag) return;
        c.knobDrag = null;
        c.knobCol.classList.remove('is-dragging');
      };
      knob.addEventListener('pointerup', endKnob);
      knob.addEventListener('pointercancel', endKnob);
      knob.addEventListener('lostpointercapture', endKnob);
      knob.addEventListener('dblclick', () => {
        this.app.updateMixer({ [panKey]: 0 });
        this._syncKnob(c);
      });
      knob.addEventListener('wheel', (event) => {
        event.preventDefault();
        const cur = Number(this.app.state.mixer[panKey]) || 0;
        const value = Math.round(clamp(cur + (event.deltaY < 0 ? 0.05 : -0.05), -1, 1) * 100) / 100;
        this.app.updateMixer({ [panKey]: value });
        this._syncKnob(c);
      }, { passive: false });
      knob.addEventListener('keydown', (event) => {
        const cur = Number(this.app.state.mixer[panKey]) || 0;
        let next;
        switch (event.key) {
          case 'ArrowUp': case 'ArrowRight': next = cur + 0.05; break;
          case 'ArrowDown': case 'ArrowLeft': next = cur - 0.05; break;
          case 'PageUp': next = cur + 0.25; break;
          case 'PageDown': next = cur - 0.25; break;
          case 'Home': next = -1; break;
          case 'End': next = 1; break;
          case '0': case 'c': case 'C': case 'Enter': case ' ': next = 0; break;
          default: return;
        }
        event.preventDefault();
        const value = Math.round(clamp(next, -1, 1) * 100) / 100;
        this.app.updateMixer({ [panKey]: value });
        this._syncKnob(c);
      });
    }

    if (c.monBtn) {
      c.monBtn.addEventListener('click', () => this._toggleMonitorMic());
    }
  }

  _toggleMonitorMic() {
    const next = !this.app.state.mixer.monitorMic;
    const patch = { monitorMic: next };
    // Self-listening must be audible: un-mute the monitor channel automatically.
    if (next && this.app.state.mixer.monitorMuted) patch.monitorMuted = false;
    this.app.updateMixer(patch);
    this._syncMute(this.channels.monitor);
    this._syncMonitorMic();
    this.app.toast(
      next
        ? 'You can now hear yourself in your headphones or speakers (Monitor channel).'
        : 'Self-monitoring is off.',
      { title: next ? 'Hear yourself' : 'Self-monitoring', type: next ? 'success' : 'info', duration: 2400 },
    );
  }

  _faderFromPointer(c, event) {
    const rect = c.track.getBoundingClientRect();
    const usable = Math.max(1, rect.height - 26);
    const value = clamp(Math.round((((rect.bottom - event.clientY) - 13) / usable) * 100), 0, 100);
    if (value !== Math.round(Number(this.app.state.mixer[c.cfg.faderKey]) || 0)) {
      this._setFader(c.cfg, value);
    }
  }

  _setFader(ch, value) {
    const v = clamp(Math.round(Number(value) || 0), 0, 100);
    this.app.updateMixer({ [ch.faderKey]: v });
    this._syncFader(this.channels[ch.id]);
  }

  _syncFader(c) {
    const ch = c.cfg;
    const v = clamp(this.app.state.mixer[ch.faderKey], 0, 100);
    const usable = Math.max(1, c.track.clientHeight - 26);
    c.root.style.setProperty('--v', v.toFixed(1));
    c.root.style.setProperty('--y', `${(2 + (usable * v) / 100).toFixed(2)}px`);
    c.root.style.setProperty('--fill', `${((usable * v) / 100).toFixed(2)}px`);
    c.valEl.textContent = String(Math.round(v));
    c.track.setAttribute('aria-valuenow', String(Math.round(v)));
    c.track.setAttribute('aria-valuetext', `${Math.round(v)}%`);
  }

  _syncMute(c) {
    const ch = c.cfg;
    const muted = !!this.app.state.mixer[ch.muteKey];
    c.root.classList.toggle('is-muted', muted);
    c.muteBtn.classList.toggle('is-on', muted);
    c.muteBtn.setAttribute('aria-pressed', String(muted));
    c.muteBtn.setAttribute('aria-label', `${ch.name}: ${muted ? 'unmute' : 'mute'}`);
    c.muteBtn.title = muted ? 'Unmute channel' : 'Mute channel';
  }

  _panLabel(v) {
    if (Math.abs(v) < 0.04) return 'C';
    return `${v < 0 ? 'L' : 'R'}${Math.round(Math.abs(v) * 100)}`;
  }

  _syncKnob(c) {
    if (!c.knob) return;
    const panKey = c.cfg.panKey;
    const v = clamp(this.app.state.mixer[panKey], -1, 1);
    const label = this._panLabel(v);
    c.knob.style.setProperty('--k', ((v + 1) / 2).toFixed(3));
    c.knob.setAttribute('aria-valuenow', String(Math.round(v * 100)));
    c.knob.setAttribute('aria-valuetext', label === 'C' ? 'center' : `${v < 0 ? 'left' : 'right'} ${Math.abs(Math.round(v * 100))}%`);
    c.knobVal.textContent = label;
  }

  _syncMonitorMic() {
    const c = this.channels.monitor;
    const on = !!this.app.state.mixer.monitorMic;
    if (c && c.monBtn) {
      c.monBtn.classList.toggle('is-on', on);
      c.monBtn.setAttribute('aria-pressed', String(on));
      c.monBtn.title = on ? 'Microphone is audible in the monitor — click to turn off' : 'Hear the microphone in the monitor (headphones)';
    }
    const btn = this.selfHearBtn;
    if (btn) {
      btn.classList.toggle('is-on', on);
      btn.setAttribute('aria-pressed', String(on));
      btn.title = on
        ? 'You hear your own voice in the headphones/speakers — click to turn off'
        : 'Hear your own voice in headphones or speakers (monitor)';
      const label = btn.querySelector('.self-hear-label');
      if (label) label.textContent = on ? 'Hearing yourself' : 'Hear yourself';
    }
  }

  syncAll() {
    for (const ch of CHANNELS) {
      const c = this.channels[ch.id];
      if (!c) continue;
      this._syncFader(c);
      this._syncMute(c);
      this._syncKnob(c);
    }
    this._syncMonitorMic();
  }

  layoutFaders() {
    for (const ch of CHANNELS) {
      const c = this.channels[ch.id];
      if (c) this._syncFader(c);
    }
  }

  _bindResize() {
    if (typeof ResizeObserver !== 'undefined') {
      this._roStrips = new ResizeObserver(() => this.layoutFaders());
      this._roStrips.observe(this.stripsEl);
      this._roScope = new ResizeObserver(() => this.resizeScope());
      this._roScope.observe(this.scopeWrap);
    }
    window.addEventListener('resize', () => {
      this.layoutFaders();
      this.resizeScope();
    });
  }

  resizeScope() {
    const rect = this.scopeWrap.getBoundingClientRect();
    if (rect.width < 4 || rect.height < 4) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(rect.width);
    const h = Math.round(rect.height);
    if (w === this._scopeW && h === this._scopeH && dpr === this._scopeDpr) return;
    this._scopeW = w;
    this._scopeH = h;
    this._scopeDpr = dpr;
    this.scopeCanvas.width = Math.round(w * dpr);
    this.scopeCanvas.height = Math.round(h * dpr);
    this.scopeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  onShow() {
    this.syncAll();
    this.layoutFaders();
    this.resizeScope();
    this._lastMeterTime = 0;
    this._lastDbText = '';
    this._lastLive = null;
  }

  _litCount(db) {
    if (!Number.isFinite(db)) return 0;
    return clamp(Math.ceil(dbToMeter(db) * SEGMENTS), 0, SEGMENTS);
  }

  _updateMeters(levels) {
    let live = false;
    for (const ch of CHANNELS) {
      const c = this.channels[ch.id];
      const pair = levels[ch.meterKey] || [-180, -180];
      for (let side = 0; side < 2; side += 1) {
        const col = c.cols[side];
        const db = pair[side];
        if (db > METER_FLOOR_DB) live = true;
        const n = this._litCount(db);
        if (n !== col.lit) {
          col.lit = n;
          for (let i = 0; i < SEGMENTS; i += 1) col.spans[i].classList.toggle('is-lit', i < n);
        }
        col.peak = Math.max(n, col.peak - 0.22);
        const peakIdx = col.peak > n + 0.01 ? Math.min(SEGMENTS - 1, Math.ceil(col.peak) - 1) : -1;
        if (peakIdx !== col.peakIdx) {
          if (col.peakIdx >= 0) col.spans[col.peakIdx]?.classList.remove('is-peak');
          if (peakIdx >= 0) col.spans[peakIdx]?.classList.add('is-peak');
          col.peakIdx = peakIdx;
        }
      }
    }
    if (this.app.engine.voices.size > 0) live = true;

    const masterPair = levels.master || [-180, -180];
    const text = formatDb(Math.max(masterPair[0], masterPair[1]));
    if (text !== this._lastDbText) {
      this._lastDbText = text;
      this.masterDbEl.textContent = text;
    }
    if (live !== this._lastLive) {
      this._lastLive = live;
      this.stateDot.classList.toggle('is-on', live);
    }
  }

  onThemeChange() {
    this._scopeColors = null;
  }

  _readScopeColors() {
    const css = getComputedStyle(document.documentElement);
    const accent = css.getPropertyValue('--accent').trim() || '#699fff';
    const accentLight = css.getPropertyValue('--accent-light').trim() || '#9dbdff';
    return { accent, accentLight, fillTop: hexToRgba(accent, 0.26), fillBottom: hexToRgba(accent, 0) };
  }

  _drawScope() {
    const ctx = this.scopeCtx;
    const w = this._scopeW;
    const h = this._scopeH;
    if (!w || !h) return;
    ctx.clearRect(0, 0, w, h);
    const mid = h / 2;
    const engine = this.app.engine;
    if (engine.ctx) engine.readWaveform(this.waveOut, 'master');
    else this.waveOut.fill(0);

    const data = this.waveOut;
    const n = data.length;
    let amp = 0;
    for (let i = 0; i < n; i += 1) {
      const a = Math.abs(data[i]);
      if (a > amp) amp = a;
    }
    const active = amp > 0.004;
    const gain = h * 0.42;
    const pal = this._scopeColors || (this._scopeColors = this._readScopeColors());

    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let i = 0; i < n; i += 1) {
      const x = (i / (n - 1)) * w;
      const s = Math.tanh(data[i] * 1.25);
      const y = mid - s * gain;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = active ? pal.accentLight : pal.accent;
    ctx.lineWidth = active ? 1.8 : 1.2;
    ctx.globalAlpha = active ? 1 : 0.5;
    ctx.shadowColor = 'transparent';
    ctx.shadowBlur = 0;
    ctx.stroke();

    if (active) {
      ctx.lineTo(w, mid);
      ctx.lineTo(0, mid);
      ctx.closePath();
      const fill = ctx.createLinearGradient(0, 0, 0, mid);
      fill.addColorStop(0, pal.fillTop);
      fill.addColorStop(1, pal.fillBottom);
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.shadowBlur = 0;
  }

  tick(now, levels) {
    if (!levels) return;
    if (now - this._lastMeterTime >= 32) {
      this._lastMeterTime = now;
      this._updateMeters(levels);
      if (this._scopeW && this._scopeH) this._drawScope();
    }
  }
}
