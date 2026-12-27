/*
 * PulsePad audio engine.
 *
 * One AudioContext feeds two MediaStream destinations:
 *   broadcast  -> "On Air"  (usually a virtual cable such as VB-CABLE Input)
 *   monitor    -> "Monitor" (headphones / speakers)
 * The microphone and the soundpad are mixed on the broadcast bus, so apps
 * like Discord, OBS or a game see a single virtual microphone.
 */

export const METER_FLOOR_DB = -54;
export const METER_CEIL_DB = 3;
const FADER_CURVE = 1.55;
const FADER_MAX_GAIN = 1.22;

export function faderToGain(value) {
  const v = Math.max(0, Math.min(100, Number(value) || 0)) / 100;
  return Math.pow(v, FADER_CURVE) * FADER_MAX_GAIN;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function dbToMeter(db) {
  if (!Number.isFinite(db)) return 0;
  return clamp((db - METER_FLOOR_DB) / (METER_CEIL_DB - METER_FLOOR_DB), 0, 1);
}

export class AudioEngine {
  constructor({ broadcastAudio, monitorAudio } = {}) {
    this.broadcastAudio = broadcastAudio;
    this.monitorAudio = monitorAudio;
    this.ctx = null;
    this.micStream = null;
    this.micSource = null;
    this.micActive = false;
    this._micReq = 0;
    this._sinkIds = { broadcast: null, monitor: null };
    this.outputState = {
      broadcast: { deviceId: 'none', active: false, error: null },
      monitor: { deviceId: 'default', active: false, error: null },
    };
    this.buffers = new Map();
    this.bufferPromises = new Map();
    this.voices = new Map();
    this.gateOpen = true;
    this._lastGateTarget = null;
    this._lastDuckTarget = null;
    this._lastMonitorMic = null;

    this.mixer = {
      mic: 85, pads: 80, monitor: 70, master: 90,
      micPan: 0, padPan: 0,
      micMuted: false, padsMuted: false, monitorMuted: false, masterMuted: false,
      monitorMic: false,
    };
    this.proc = {
      gate: false, gateThreshold: -40, compressor: true, limiter: true,
      ducking: false, duckAmount: 0.6,
    };

    this.onVoiceEnd = null;
    this.onMicState = null;
    this.onOutputState = null;

    this._dynTimer = null;
    this._levelBufs = new WeakMap();
  }

  async init() {
    if (this.ctx) {
      await this.ensureRunning();
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    await this.ensureRunning();
    this.buildGraph();
    this.applyMixer(true);
    this.applyProcessing(true);
    this._dynTimer = setInterval(() => this.processDynamics(), 25);
  }

  async ensureRunning() {
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        /* ignore */
      }
    }
  }

  buildGraph() {
    const ctx = this.ctx;

    // A silent sink keeps metering branches pulled by the audio graph.
    this.meterSink = ctx.createGain();
    this.meterSink.gain.value = 0;
    this.meterSink.connect(ctx.destination);

    this.rawMicAnalyser = ctx.createAnalyser();
    this.rawMicAnalyser.fftSize = 1024;
    this.rawMicAnalyser.smoothingTimeConstant = 0.2;
    this.rawMicAnalyser.connect(this.meterSink);

    // ----- microphone channel
    // Always-on gentle cleanup: 85 Hz high-pass removes rumble/hum, micGate is a soft expander.
    this.micHighpass = ctx.createBiquadFilter();
    this.micHighpass.type = 'highpass';
    this.micHighpass.frequency.value = 85;
    this.micHighpass.Q.value = 0.707;
    this.micGate = ctx.createGain();
    this.micComp = ctx.createDynamicsCompressor();
    this.micPan = ctx.createStereoPanner();
    this.micMute = ctx.createGain();
    this.micFader = ctx.createGain();
    this.micHighpass.connect(this.micGate).connect(this.micComp).connect(this.micPan).connect(this.micMute).connect(this.micFader);
    this.micMeter = this.createStereoMeter(this.micFader, 1024);

    // ----- soundpad channel
    this.padBus = ctx.createGain();
    this.duckGain = ctx.createGain();
    this.padFader = ctx.createGain();
    this.padMute = ctx.createGain();
    this.padPan = ctx.createStereoPanner();
    this.padBus.connect(this.duckGain).connect(this.padFader).connect(this.padMute).connect(this.padPan);
    this.padMeter = this.createStereoMeter(this.padPan, 1024);

    // ----- sends
    this.broadcastMix = ctx.createGain();
    this.monitorMix = ctx.createGain();
    this.monitorMicGain = ctx.createGain();
    this.monitorMicGain.gain.value = 0;

    this.micFader.connect(this.broadcastMix);
    this.micFader.connect(this.monitorMicGain).connect(this.monitorMix);
    this.padPan.connect(this.broadcastMix);
    this.padPan.connect(this.monitorMix);

    // ----- broadcast (master / "On Air") chain
    this.masterFader = ctx.createGain();
    this.masterMute = ctx.createGain();
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.12;
    this.broadcastMix.connect(this.masterFader).connect(this.masterMute).connect(this.limiter);
    this.masterMeter = this.createStereoMeter(this.limiter, 1024);

    this.broadcastDest = ctx.createMediaStreamDestination();
    this.broadcastDest.channelCount = 2;
    this.limiter.connect(this.broadcastDest);

    // ----- monitor chain
    this.monitorFader = ctx.createGain();
    this.monitorMute = ctx.createGain();
    this.monitorMix.connect(this.monitorFader).connect(this.monitorMute);
    this.monitorMeter = this.createStereoMeter(this.monitorMute, 1024);

    this.monitorDest = ctx.createMediaStreamDestination();
    this.monitorDest.channelCount = 2;
    this.monitorMute.connect(this.monitorDest);

    this._rawBuf = new Float32Array(this.rawMicAnalyser.fftSize);
  }

  createStereoMeter(sourceNode, fftSize = 1024) {
    const ctx = this.ctx;
    const splitter = ctx.createChannelSplitter(2);
    sourceNode.connect(splitter);
    const left = ctx.createAnalyser();
    const right = ctx.createAnalyser();
    for (const a of [left, right]) {
      a.fftSize = fftSize;
      a.smoothingTimeConstant = 0.2;
      a.connect(this.meterSink);
    }
    splitter.connect(left, 0);
    splitter.connect(right, 1);
    sourceNode.connect(this.meterSink); // never reached? sink gain is 0
    // Note: sourceNode -> meterSink would double the signal if sink had gain;
    // its gain is strictly 0, so it is safe and keeps the branch active.
    return {
      left, right,
      bufL: new Float32Array(fftSize),
      bufR: new Float32Array(fftSize),
    };
  }

  // ------------------------------------------------------------------ devices
  async setInputDevice(deviceId) {
    if (!this.ctx) await this.init();
    await this.ensureRunning();
    const reqId = ++this._micReq;
    const base = {
      echoCancellation: false,
      noiseSuppression: true,   // light always-on microphone noise reduction
      autoGainControl: false,
      channelCount: { ideal: 1 },
    };
    const wantId = deviceId && deviceId !== 'default' ? deviceId : null;
    let stream = null;
    let fallbackUsed = false;
    let lastError = null;

    const attempts = [];
    if (wantId) attempts.push({ ...base, deviceId: { exact: wantId } });
    attempts.push(base);

    for (let i = 0; i < attempts.length; i += 1) {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: attempts[i], video: false });
        fallbackUsed = i > 0;
        lastError = null;
        break;
      } catch (error) {
        lastError = error;
      }
    }

    if (!stream) {
      if (reqId === this._micReq) {
        this.micActive = false;
        this.onMicState?.({ active: false, error: (lastError && lastError.name) || 'Error' });
      }
      throw lastError || new Error('Microphone unavailable');
    }

    if (reqId !== this._micReq) {
      // A newer request won the race.
      stream.getTracks().forEach((track) => track.stop());
      return { ok: false, stale: true };
    }

    this.detachMicSource();
    this.micStream = stream;
    this.micSource = this.ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.micHighpass);
    this.micSource.connect(this.rawMicAnalyser);
    this.micActive = true;
    this.gateOpen = true;
    this._lastGateTarget = null;

    const track = stream.getAudioTracks()[0];
    if (track) {
      track.onended = () => {
        if (this.micStream !== stream) return;
        this.micActive = false;
        this.onMicState?.({ active: false, error: 'ended' });
      };
    }
    const label = (track && track.label) || '';
    this.onMicState?.({ active: true, label });
    return { ok: true, fallbackUsed, label, deviceId: fallbackUsed ? 'default' : (wantId || 'default') };
  }

  detachMicSource() {
    if (this.micSource) {
      try {
        this.micSource.disconnect();
      } catch {
        /* ignore */
      }
      this.micSource = null;
    }
    if (this.micStream) {
      this.micStream.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      this.micStream = null;
    }
  }

  async setOutputDevice(kind, deviceId) {
    if (!this.ctx) await this.init();
    await this.ensureRunning();
    const isBroadcast = kind === 'broadcast';
    const el = isBroadcast ? this.broadcastAudio : this.monitorAudio;
    const dest = isBroadcast ? this.broadcastDest : this.monitorDest;
    if (!el) return { ok: false, active: false, error: 'no_audio_element' };

    const wanted = deviceId || (isBroadcast ? 'none' : 'default');
    this._sinkIds[kind] = null;

    if (isBroadcast && wanted === 'none') {
      try {
        el.pause();
      } catch {
        /* ignore */
      }
      el.srcObject = null;
      this.outputState[kind] = { deviceId: 'none', active: false, error: null };
      this.onOutputState?.(kind, this.outputState[kind]);
      return { ok: true, active: false };
    }

    const sinkId = wanted === 'default' ? '' : wanted;
    try {
      el.pause();
      if (el.srcObject !== dest.stream) el.srcObject = dest.stream;
      if (typeof el.setSinkId === 'function') {
        await el.setSinkId(sinkId);
      } else if (sinkId) {
        throw new Error('setSinkId is not supported');
      }
      el.muted = false;
      el.volume = 1;
      await el.play();
      this._sinkIds[kind] = sinkId;
      this.outputState[kind] = { deviceId: wanted, active: true, error: null };
      this.onOutputState?.(kind, this.outputState[kind]);
      return { ok: true, active: true };
    } catch (error) {
      try {
        el.pause();
      } catch {
        /* ignore */
      }
      this.outputState[kind] = {
        deviceId: wanted,
        active: false,
        error: (error && (error.name || error.message)) || 'error',
      };
      this.onOutputState?.(kind, this.outputState[kind]);
      return { ok: false, active: false, error: this.outputState[kind].error };
    }
  }

  // ------------------------------------------------------------------ mixer
  setMixerValue(key, value) {
    this.mixer[key] = value;
    if (this.ctx) this.applyMixer();
  }

  setMute(key, muted) {
    this.mixer[key] = !!muted;
    if (this.ctx) this.applyMixer();
  }

  updateMixer(patch) {
    Object.assign(this.mixer, patch);
    if (this.ctx) this.applyMixer();
  }

  applyMixer(instant = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const tau = instant ? 0.001 : 0.018;
    const set = (param, value, t = tau) => {
      try {
        param.setTargetAtTime(value, now, t);
      } catch {
        param.value = value;
      }
    };
    const m = this.mixer;
    set(this.micFader.gain, m.micMuted ? 0 : faderToGain(m.mic));
    set(this.padFader.gain, m.padsMuted ? 0 : faderToGain(m.pads));
    set(this.monitorFader.gain, m.monitorMuted ? 0 : faderToGain(m.monitor));
    set(this.masterFader.gain, m.masterMuted ? 0 : faderToGain(m.master));
    set(this.micPan.pan, clamp(Number(m.micPan) || 0, -1, 1));
    set(this.padPan.pan, clamp(Number(m.padPan) || 0, -1, 1));

    const monMic = m.monitorMic ? 1 : 0;
    if (monMic !== this._lastMonitorMic) {
      this._lastMonitorMic = monMic;
      const g = this.monitorMicGain.gain;
      try {
        g.cancelScheduledValues(now);
        g.setValueAtTime(g.value, now);
        g.linearRampToValueAtTime(monMic, now + (instant ? 0.001 : 0.04));
      } catch {
        g.value = monMic;
      }
      // Hard guarantee: self-listening off means exactly zero mic signal in monitor.
      if (!monMic) {
        clearTimeout(this._monMicZeroTimer);
        this._monMicZeroTimer = setTimeout(() => {
          if (!this.mixer.monitorMic && this.monitorMicGain) this.monitorMicGain.gain.value = 0;
        }, 90);
      }
    }
    // Mute nodes are kept at 1; mutes are applied on the faders so a fader
    // change never accidentally unmutes a channel.
    set(this.micMute.gain, 1, 0.001);
    set(this.padMute.gain, 1, 0.001);
    set(this.monitorMute.gain, 1, 0.001);
    set(this.masterMute.gain, 1, 0.001);
  }

  // ------------------------------------------------------------------ processing
  setProcessing(key, value) {
    this.proc[key] = value;
    if (this.ctx) this.applyProcessing();
  }

  updateProcessing(patch) {
    Object.assign(this.proc, patch);
    if (this.ctx) this.applyProcessing();
  }

  applyProcessing(instant = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const p = this.proc;
    const set = (param, value) => {
      try {
        param.setTargetAtTime(value, now, instant ? 0.001 : 0.02);
      } catch {
        param.value = value;
      }
    };
    // compressor
    set(this.micComp.threshold, p.compressor ? -22 : 0);
    set(this.micComp.ratio, p.compressor ? 3.5 : 1);
    set(this.micComp.knee, p.compressor ? 22 : 0);
    // limiter
    set(this.limiter.threshold, p.limiter ? -2 : 0);
    set(this.limiter.ratio, p.limiter ? 20 : 1);
    set(this.limiter.knee, 0);
    // Gate is driven by processDynamics every 25 ms: light expander when off,
    // stronger noise gate when the user enables "Enhanced noise reduction".
    if (!p.gate) {
      this.gateOpen = true;
    }
    if (!p.ducking) {
      if (this._lastDuckTarget !== 1) {
        this._lastDuckTarget = 1;
        set(this.duckGain.gain, 1);
      }
    }
  }

  processDynamics() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const rawDb = this.micActive ? this.readRawMicDb() : -180;
    this.rawMicDb = rawDb;
    const p = this.proc;
    const m = this.mixer;
    const now = this.ctx.currentTime;
    const set = (param, value, tau) => {
      try {
        param.setTargetAtTime(value, now, tau);
      } catch {
        /* ignore */
      }
    };

    // --- noise reduction: always-on soft expander, stronger gate when enabled
    if (this.micActive) {
      const gateOn = !!p.gate;
      const thr = gateOn ? (Number(p.gateThreshold) || -44) : -48;
      const floor = gateOn ? 0.16 : 0.42;      // off: −7.5 dB, on: −16 dB during pauses
      const hyst = gateOn ? 4 : 3;
      if (rawDb > thr) this.gateOpen = true;
      else if (rawDb < thr - hyst) this.gateOpen = false;
      const target = this.gateOpen ? 1 : floor;
      if (this._lastGateTarget !== target) {
        this._lastGateTarget = target;
        set(this.micGate.gain, target, target < 1 ? (gateOn ? 0.07 : 0.09) : 0.012);
      }
    } else {
      this.gateOpen = true;
      if (this._lastGateTarget !== 1) {
        this._lastGateTarget = 1;
        set(this.micGate.gain, 1, 0.015);
      }
    }

    // --- sidechain ducking of the soundpad when the voice is active
    if (p.ducking) {
      const thr = Number(p.gateThreshold) || -40;
      const speaking = this.micActive && !m.micMuted && rawDb > thr;
      const amount = clamp(Number(p.duckAmount) || 0, 0, 1);
      const target = speaking ? 1 - amount * 0.92 : 1;
      if (this._lastDuckTarget !== target) {
        this._lastDuckTarget = target;
        set(this.duckGain.gain, target, target < 1 ? 0.045 : 0.32);
      }
    } else if (this._lastDuckTarget !== 1) {
      this._lastDuckTarget = 1;
      set(this.duckGain.gain, 1, 0.08);
    }
  }

  // ------------------------------------------------------------------ sound playback
  bufferUrl(sound) {
    return `pulse://media/${encodeURIComponent(sound.file)}`;
  }

  async getBuffer(sound) {
    if (this.buffers.has(sound.id)) return this.buffers.get(sound.id);
    if (this.bufferPromises.has(sound.id)) return this.bufferPromises.get(sound.id);
    const promise = (async () => {
      const res = await fetch(this.bufferUrl(sound));
      if (!res.ok) throw new Error(`Could not load file (${res.status})`);
      const arr = await res.arrayBuffer();
      const buffer = await this.ctx.decodeAudioData(arr);
      this.buffers.set(sound.id, buffer);
      return buffer;
    })();
    this.bufferPromises.set(sound.id, promise);
    try {
      return await promise;
    } finally {
      this.bufferPromises.delete(sound.id);
    }
  }

  async preload(sounds) {
    for (const sound of sounds) {
      if (!sound) continue;
      try {
        await this.getBuffer(sound);
      } catch {
        /* the error will be shown when the user actually plays the sound */
      }
    }
  }

  forgetBuffer(soundId) {
    this.buffers.delete(soundId);
    this.bufferPromises.delete(soundId);
  }

  startVoice({ key, sound, buffer, gain = 1, padId = null }) {
    const ctx = this.ctx;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gainNode = ctx.createGain();
    gainNode.gain.value = clamp(Number(gain) || 1, 0, 3);
    source.connect(gainNode).connect(this.padBus);
    const voice = {
      key,
      source,
      gainNode,
      startedAt: ctx.currentTime,
      duration: buffer.duration,
      soundId: sound.id,
      padId,
    };
    source.onended = () => {
      if (this.voices.get(key) !== voice) return;
      this.voices.delete(key);
      try {
        gainNode.disconnect();
      } catch {
        /* ignore */
      }
      this.onVoiceEnd?.(key, voice);
    };
    this.voices.set(key, voice);
    source.start();
    return voice;
  }

  stopVoice(key) {
    const voice = this.voices.get(key);
    if (!voice) return false;
    this.voices.delete(key);
    try {
      voice.source.onended = null;
      voice.source.stop();
    } catch {
      /* ignore */
    }
    try {
      voice.source.disconnect();
      voice.gainNode.disconnect();
    } catch {
      /* ignore */
    }
    this.onVoiceEnd?.(key, voice);
    return true;
  }

  stopAll() {
    for (const key of Array.from(this.voices.keys())) this.stopVoice(key);
  }

  stopPadVoices(padId) {
    for (const [key, voice] of Array.from(this.voices.entries())) {
      if (voice.padId === padId) this.stopVoice(key);
    }
  }

  hasVoice(key) {
    return this.voices.has(key);
  }

  getVoice(key) {
    return this.voices.get(key) || null;
  }

  setVoiceGain(key, gain) {
    const voice = this.voices.get(key);
    if (!voice) return;
    try {
      voice.gainNode.gain.setTargetAtTime(clamp(Number(gain) || 0, 0, 3), this.ctx.currentTime, 0.02);
    } catch {
      /* ignore */
    }
  }

  getProgress(key) {
    const voice = this.voices.get(key);
    if (!voice || !this.ctx) return 0;
    return clamp((this.ctx.currentTime - voice.startedAt) / Math.max(voice.duration, 0.001), 0, 1);
  }

  // ------------------------------------------------------------------ metering
  readAnalyserDb(analyser, buf) {
    if (!analyser) return -180;
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) {
      const v = buf[i];
      sum += v * v;
    }
    const rms = Math.sqrt(sum / buf.length);
    return 20 * Math.log10(rms + 1e-9);
  }

  readRawMicDb() {
    if (!this.rawMicAnalyser || !this._rawBuf) return -180;
    return this.readAnalyserDb(this.rawMicAnalyser, this._rawBuf);
  }

  _meterDb(meter) {
    return [
      this.readAnalyserDb(meter.left, meter.bufL),
      this.readAnalyserDb(meter.right, meter.bufR),
    ];
  }

  readLevels() {
    if (!this.ctx) {
      return { mic: [-180, -180], pad: [-180, -180], monitor: [-180, -180], master: [-180, -180], rawMicDb: -180 };
    }
    return {
      mic: this._meterDb(this.micMeter),
      pad: this._meterDb(this.padMeter),
      monitor: this._meterDb(this.monitorMeter),
      master: this._meterDb(this.masterMeter),
      rawMicDb: this.micActive ? this.readRawMicDb() : -180,
    };
  }

  // Waveform for the mixer header: master broadcast signal (falls back to monitor).
  readWaveform(out, source = 'master') {
    if (!this.ctx) {
      out.fill(0);
      return;
    }
    const meter = this[`${source}Meter`];
    if (!meter) {
      out.fill(0);
      return;
    }
    const analyser = meter.left;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    const n = out.length;
    const step = buf.length / n;
    for (let i = 0; i < n; i += 1) {
      const idx = Math.min(buf.length - 1, Math.floor(i * step));
      out[i] = buf[idx];
    }
  }

  diagnostics() {
    return {
      state: this.ctx ? this.ctx.state : 'none',
      sampleRate: this.ctx ? this.ctx.sampleRate : 0,
      baseLatency: this.ctx ? this.ctx.baseLatency || 0 : 0,
      voices: this.voices.size,
      micActive: this.micActive,
    };
  }
}
