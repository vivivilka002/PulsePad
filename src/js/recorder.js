/* Microphone recorder: MediaRecorder -> decode -> 16-bit WAV -> library. */

import { $, clamp, encodeWav } from './util.js';

const MAX_SECONDS = 300;

const MIME_CANDIDATES = [
  'audio/webm;codecs=opus',
  'audio/webm',
  'audio/ogg;codecs=opus',
  'audio/mp4',
];

export class Recorder {
  constructor(app) {
    this.app = app;
    this.recording = false;
    this.starting = false;
    this.recorder = null;
    this.chunks = [];
    this.stream = null;
    this.ownStream = false;
    this.startedAt = 0;
    this.timer = null;
    this.mime = '';
    this.cancelRequested = false;
    this.pendingStop = false;
    this.els = {
      bar: $('#recordBar'),
      fill: $('#recMeterFill'),
      time: $('#recTime'),
      btn: $('#btnRecord'),
      stop: $('#btnRecStop'),
      cancel: $('#btnRecCancel'),
    };
    this._bind();
  }

  _bind() {
    this.els.btn?.addEventListener('click', () => this.toggle());
    this.els.stop?.addEventListener('click', () => this.stop());
    this.els.cancel?.addEventListener('click', () => this.cancel());
  }

  _pickMime() {
    if (typeof MediaRecorder === 'undefined') return '';
    for (const m of MIME_CANDIDATES) {
      try {
        if (MediaRecorder.isTypeSupported(m)) return m;
      } catch {
        /* ignore */
      }
    }
    return '';
  }

  async toggle() {
    if (this.starting) return;
    if (this.recording) await this.stop();
    else await this.start();
  }

  async start() {
    if (this.recording || this.starting) return;
    if (typeof MediaRecorder === 'undefined') {
      this.app.toast('Microphone recording is not supported on this device.', { title: 'Recording', type: 'error' });
      return;
    }
    this.starting = true;
    this.cancelRequested = false;
    this.pendingStop = false;
    try {
      const engine = this.app.engine;
      await engine.ensureRunning();
      let stream = engine.micStream && engine.micActive ? engine.micStream : null;
      let own = false;
      if (!stream) {
        const deviceId = this.app.state.settings.devices.inputId;
        const base = { echoCancellation: false, noiseSuppression: false, autoGainControl: false };
        try {
          stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId && deviceId !== 'default' ? { ...base, deviceId: { exact: deviceId } } : base });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        }
        own = true;
      }

      const mime = this._pickMime();
      let rec = null;
      try {
        rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      } catch {
        rec = new MediaRecorder(stream);
      }

      this.recorder = rec;
      this.stream = stream;
      this.ownStream = own;
      this.chunks = [];
      this.mime = rec.mimeType || mime || '';

      rec.addEventListener('dataavailable', (event) => {
        if (event.data && event.data.size > 0) this.chunks.push(event.data);
      });
      rec.addEventListener('error', (event) => {
        console.error('MediaRecorder error', event);
        this.app.toast('An error occurred while recording. Please try again.', { title: 'Recording', type: 'error' });
        this.cancelRequested = true;
        this._finish(true);
      });
      rec.addEventListener('stop', () => this._onStop());

      rec.start(100);
      this.recording = true;
      this.startedAt = performance.now();
      this._setUiRecording(true);
      this._updateClock();
      this._updateMeter();
      this.timer = setInterval(() => {
        this._updateClock();
        this._updateMeter();
      }, 100);
    } catch (error) {
      const code = error && error.name;
      const message = code === 'NotAllowedError'
        ? 'No microphone access. Allow microphone access in Windows privacy settings.'
        : code === 'NotFoundError'
          ? 'Microphone not found — connect one and try again.'
          : 'Could not start recording. Check your microphone and try again.';
      this.app.toast(message, { title: 'Recording unavailable', type: 'error' });
    } finally {
      this.starting = false;
    }
  }

  _setUiRecording(on) {
    const { bar, btn, fill, time } = this.els;
    if (bar) bar.hidden = !on;
    if (fill) fill.style.width = '0%';
    if (time) time.textContent = '00:00';
    if (btn) {
      btn.classList.toggle('is-recording', on);
      const label = btn.querySelector('span:last-child');
      if (label) label.textContent = on ? 'Stop recording' : 'Record from mic';
      btn.setAttribute('aria-pressed', String(on));
    }
  }

  _elapsed() {
    return this.recording ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  _updateClock() {
    if (!this.recording) return;
    const elapsed = this._elapsed();
    const s = Math.floor(elapsed);
    if (this.els.time) this.els.time.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
    if (elapsed >= MAX_SECONDS) {
      this.app.toast(`Recording limit of ${MAX_SECONDS / 60} minutes reached — saving the recording.`, { title: 'Recording', type: 'info' });
      this.stop();
    }
  }

  _updateMeter() {
    if (!this.recording || !this.els.fill) return;
    const engine = this.app.engine;
    const db = engine.ctx && engine.micActive ? engine.readRawMicDb() : -180;
    const pct = clamp((db + 60) / 60, 0, 1) * 100;
    this.els.fill.style.width = `${pct.toFixed(1)}%`;
  }

  async stop() {
    if (!this.recording || !this.recorder || this.pendingStop) return;
    this.pendingStop = true;
    try {
      if (this.recorder.state !== 'inactive') this.recorder.stop();
      else this._finish(false);
    } catch (error) {
      console.error('Stop recording failed', error);
      this._finish(false);
    }
  }

  cancel() {
    if (this.starting) return;
    if (!this.recording) {
      this._setUiRecording(false);
      return;
    }
    this.cancelRequested = true;
    this.stop();
    this.app.toast('Recording cancelled.', { title: 'Recording', type: 'info', duration: 2200 });
  }

  _finish(forceDiscard = false) {
    if (forceDiscard) this.cancelRequested = true;
    const wasOwn = this.ownStream;
    const stream = this.stream;
    clearInterval(this.timer);
    this.timer = null;
    const duration = this._elapsed();
    const chunks = this.chunks;
    const mime = this.mime || 'audio/webm';
    const cancelled = this.cancelRequested;

    this.recorder = null;
    this.stream = null;
    this.ownStream = false;
    this.chunks = [];
    this.recording = false;
    this.pendingStop = false;
    this.startedAt = 0;
    this._setUiRecording(false);

    if (wasOwn && stream) {
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        /* ignore */
      }
    }
    if (cancelled) return;
    if (duration < 0.3 || !chunks.length) {
      this.app.toast('Recording is too short — please try again.', { title: 'Recording', type: 'warning' });
      return;
    }
    const blob = new Blob(chunks, { type: mime });
    this._save(blob, duration);
  }

  _onStop() {
    this._finish(false);
  }

  async _save(blob, duration) {
    const app = this.app;
    try {
      const arr = await blob.arrayBuffer();
      let audioBuffer = null;
      const ctx = app.engine.ctx;
      const decode = async (context) => {
        const copy = arr.slice(0);
        return new Promise((resolve, reject) => {
          const maybe = context.decodeAudioData(copy, resolve, reject);
          if (maybe && typeof maybe.then === 'function') maybe.then(resolve, reject);
        });
      };
      try {
        if (ctx) audioBuffer = await decode(ctx);
      } catch {
        audioBuffer = null;
      }
      if (!audioBuffer) {
        const OAC = window.AudioContext || window.webkitAudioContext;
        const tmp = new OAC();
        try {
          audioBuffer = await decode(tmp);
        } finally {
          tmp.close().catch(() => {});
        }
      }
      if (!audioBuffer) throw new Error('decode_failed');

      const wav = encodeWav(audioBuffer);
      const now = new Date();
      const date = now.toLocaleDateString('ru-RU');
      const time = now.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const title = `Recording ${date} ${time}`;
      const safeName = `record-${now.getTime()}.wav`;
      const res = await window.pulse.library.importBuffer(safeName, wav);
      if (!res || !res.imported) throw new Error((res && res.error) || 'import_failed');
      app.addRecordedSound(res.imported, audioBuffer, title, duration);
    } catch (error) {
      console.error('Saving recording failed', error);
      app.toast('Could not save the recording. Please try again.', { title: 'Recording', type: 'error' });
    }
  }
}
