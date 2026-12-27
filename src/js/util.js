/* Shared renderer helpers. */

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function icon(name, cls = 'icon') {
  return `<svg class="${cls}" aria-hidden="true"><use href="#i-${name}"/></svg>`;
}

export function esc(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function clamp(value, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

export function clampInt(value, min, max, fallback = min) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function formatTime(seconds) {
  const s = Math.max(0, Math.round(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function formatDb(db) {
  if (!Number.isFinite(db) || db <= -53.5) return '−∞ dB';
  return `${db.toFixed(1).replace('-', '−')} dB`;
}

export function debounce(fn, ms = 200) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function uid() {
  try {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
  } catch {
    /* ignore */
  }
  return `s-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function plural(n, one, few, many) {
  const abs = Math.abs(Math.trunc(n)) % 100;
  const last = abs % 10;
  if (abs > 10 && abs < 20) return many;
  if (last > 1 && last < 5) return few;
  if (last === 1) return one;
  return many;
}

export function safeColor(value, fallback = '#699fff') {
  return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value.toLowerCase() : fallback;
}

export function titleFromFilename(name) {
  let base = String(name || '').replace(/^.*[\\/]/, '');
  base = base.replace(/\.[a-z0-9]{1,6}$/i, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base) base = 'Sound';
  return base.slice(0, 48);
}

export function normalizePeaks(peaks, count = 28) {
  const out = [];
  if (Array.isArray(peaks) && peaks.length) {
    for (let i = 0; i < count; i += 1) {
      const v = Number(peaks[Math.floor((i / count) * peaks.length)]);
      out.push(Number.isFinite(v) ? Math.min(1, Math.max(0.08, v)) : 0.2);
    }
    return out;
  }
  for (let i = 0; i < count; i += 1) {
    out.push(0.2 + 0.18 * Math.abs(Math.sin(i * 0.7)));
  }
  return out;
}

/* Extracts duration and normalized peaks from a decoded AudioBuffer. */
export function analyzeBuffer(buffer, count = 28) {
  const ch = buffer.getChannelData(0);
  const block = Math.max(1, Math.floor(ch.length / count));
  const raw = [];
  let max = 1e-6;
  for (let i = 0; i < count; i += 1) {
    const start = i * block;
    const end = i === count - 1 ? ch.length : Math.min(ch.length, start + block);
    let peak = 0;
    for (let j = start; j < end; j += 1) {
      const v = Math.abs(ch[j]);
      if (v > peak) peak = v;
    }
    if (peak > max) max = peak;
    raw.push(peak);
  }
  return {
    duration: Number.isFinite(buffer.duration) ? buffer.duration : ch.length / buffer.sampleRate,
    peaks: raw.map((p) => Math.max(0.1, Math.min(1, p / max))),
  };
}

/* Encodes an AudioBuffer to 16-bit PCM WAV. */
export function encodeWav(audioBuffer) {
  const channels = Math.min(2, Math.max(1, audioBuffer.numberOfChannels));
  const sampleRate = audioBuffer.sampleRate;
  const frames = audioBuffer.length;
  const bytesPerSample = 2;
  const dataSize = frames * channels * bytesPerSample;
  const out = new ArrayBuffer(44 + dataSize);
  const view = new DataView(out);
  const writeStr = (offset, str) => {
    for (let i = 0; i < str.length; i += 1) view.setUint8(offset + i, str.charCodeAt(i));
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);
  const data = [];
  for (let c = 0; c < channels; c += 1) data.push(audioBuffer.getChannelData(c));
  let offset = 44;
  for (let i = 0; i < frames; i += 1) {
    for (let c = 0; c < channels; c += 1) {
      const s = Math.max(-1, Math.min(1, data[c][i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      offset += 2;
    }
  }
  return new Uint8Array(out);
}

export const COLOR_PALETTE = [
  '#699fff', '#5b8def', '#7c8cff', '#9a8cff', '#b58cff', '#d48fe0',
  '#ef8fa8', '#f2a07a', '#e8b866', '#86cfa8', '#5fc4cf', '#8d9bb8',
];

export const EMOJI_PALETTE = [
  '🎵', '🎤', '🎙️', '🎧', '🎮', '😂', '😭', '😎', '🔥', '💥', '⚡', '✨',
  '🚀', '👏', '🥁', '🎺', '📢', '🔔', '🪙', '💨', '🐸', '🤡', '💀', '❤️',
  '🏆', '👑', '🍿', '🎉', '🎸', '🎹', '📣', '🤖', '👾', '💎',
];
