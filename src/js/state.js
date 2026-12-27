/* Persistent application state: defaults, migration and library helpers. */

import { digitCombo, normalizeCombo, DEFAULT_PAD_KEYS, comboKey } from './hotkeys.js';
import { clamp, clampInt, normalizePeaks, safeColor, titleFromFilename } from './util.js';
import { DEFAULT_SEED, normalizeSeed } from './theme.js';

export const PAD_COUNT = 16;
export const STATE_VERSION = 2;
export const CATEGORY_PRESETS = ['Reactions', 'Memes', 'Music', 'Effects', 'Gaming'];
export const DEFAULT_COLOR = '#699fff';
export const RECORD_COLOR = '#f08fa9';

const PAD_VOLUME_KEYS = ['mic', 'pads', 'monitor', 'master'];
const PAD_MUTE_KEYS = ['micMuted', 'padsMuted', 'monitorMuted', 'masterMuted', 'monitorMic'];

export function defaultSettings() {
  return {
    devices: { inputId: 'default', broadcastId: 'auto', monitorId: 'default' },
    globalHotkeys: false,
    clickStop: true,
    closeToTray: false,
    animations: true,
    themeColor: DEFAULT_SEED,
    processing: {
      gate: true,
      gateThreshold: -44,
      compressor: true,
      limiter: true,
      ducking: false,
      duckAmount: 0.6,
    },
  };
}

export function defaultMixer() {
  return {
    mic: 85,
    pads: 80,
    monitor: 70,
    master: 90,
    micPan: 0,
    padPan: 0,
    micMuted: false,
    padsMuted: false,
    monitorMuted: false,
    masterMuted: false,
    monitorMic: false,
  };
}

export function makeEmptyPad(index) {
  return { id: `pad-${index + 1}`, soundId: null, hotkey: null, volume: 100 };
}

/* Sixteen empty pads; the first twelve get the familiar 1…= keys ready for user sounds. */
export function createDefaultPads() {
  const pads = [];
  for (let i = 0; i < PAD_COUNT; i += 1) {
    const pad = makeEmptyPad(i);
    if (i < DEFAULT_PAD_KEYS.length) pad.hotkey = digitCombo(DEFAULT_PAD_KEYS[i]);
    pads.push(pad);
  }
  return pads;
}

export function defaultState() {
  return {
    version: STATE_VERSION,
    library: [],
    pads: createDefaultPads(),
    settings: defaultSettings(),
    mixer: defaultMixer(),
  };
}

function safeFile(file) {
  return typeof file === 'string' && file.length > 0 && file.length < 180 && !/[\\/]/.test(file) && !file.includes('..')
    ? file
    : null;
}

function sanitizeSound(raw) {
  if (!raw || typeof raw !== 'object') return null;
  if (typeof raw.id !== 'string' || !raw.id || raw.id.length > 90) return null;
  const file = safeFile(raw.file);
  if (!file) return null;
  const source = raw.source === 'record' ? 'record' : 'custom';
  return {
    id: raw.id,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 48) : 'Sound',
    emoji: typeof raw.emoji === 'string' && raw.emoji ? raw.emoji.slice(0, 8) : '🎵',
    color: safeColor(raw.color, DEFAULT_COLOR),
    category: typeof raw.category === 'string' && raw.category.trim()
      ? raw.category.trim().slice(0, 24)
      : (source === 'record' ? 'My recordings' : 'My sounds'),
    duration: Math.max(0.05, Number(raw.duration) || 1),
    peaks: normalizePeaks(raw.peaks, 28),
    source,
    file,
    favorite: !!raw.favorite,
    size: Number.isFinite(Number(raw.size)) ? Number(raw.size) : undefined,
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : undefined,
    originalName: typeof raw.originalName === 'string' ? raw.originalName.slice(0, 120) : undefined,
  };
}

function sanitizeSettings(raw) {
  const def = defaultSettings();
  const s = raw && typeof raw === 'object' ? raw : {};
  const d = s.devices && typeof s.devices === 'object' ? s.devices : {};
  const p = s.processing && typeof s.processing === 'object' ? s.processing : {};
  const str = (v, fb) => (typeof v === 'string' && v ? v : fb);
  return {
    devices: {
      inputId: str(d.inputId, def.devices.inputId),
      broadcastId: str(d.broadcastId, def.devices.broadcastId),
      monitorId: str(d.monitorId, def.devices.monitorId),
    },
    globalHotkeys: s.globalHotkeys === undefined ? def.globalHotkeys : !!s.globalHotkeys,
    clickStop: s.clickStop === undefined ? def.clickStop : !!s.clickStop,
    closeToTray: s.closeToTray === undefined ? def.closeToTray : !!s.closeToTray,
    animations: s.animations === undefined ? def.animations : !!s.animations,
    themeColor: normalizeSeed(s.themeColor ?? def.themeColor),
    processing: {
      gate: p.gate === undefined ? def.processing.gate : !!p.gate,
      gateThreshold: clampInt(p.gateThreshold, -65, -20, def.processing.gateThreshold),
      compressor: p.compressor === undefined ? def.processing.compressor : !!p.compressor,
      limiter: p.limiter === undefined ? def.processing.limiter : !!p.limiter,
      ducking: p.ducking === undefined ? def.processing.ducking : !!p.ducking,
      duckAmount: clamp(
        Number.isFinite(Number(p.duckAmount)) ? Number(p.duckAmount) : def.processing.duckAmount,
        0.1,
        0.95,
      ),
    },
  };
}

function sanitizeMixer(raw) {
  const def = defaultMixer();
  const m = raw && typeof raw === 'object' ? raw : {};
  const out = { ...def };
  for (const key of PAD_VOLUME_KEYS) {
    out[key] = Number.isFinite(Number(m[key])) ? clampInt(m[key], 0, 100, def[key]) : def[key];
  }
  out.micPan = Number.isFinite(Number(m.micPan)) ? clamp(m.micPan, -1, 1) : 0;
  out.padPan = Number.isFinite(Number(m.padPan)) ? clamp(m.padPan, -1, 1) : 0;
  for (const key of PAD_MUTE_KEYS) out[key] = m[key] === undefined ? def[key] : !!m[key];
  // Privacy/safety: self-listening is a per-session toggle and must never be restored as "always on".
  out.monitorMic = false;
  return out;
}

function sanitizePads(rawPads, libraryMap) {
  if (!Array.isArray(rawPads)) return createDefaultPads();
  const pads = [];
  const usedKeys = new Set();
  for (let i = 0; i < PAD_COUNT; i += 1) {
    const raw = rawPads[i] && typeof rawPads[i] === 'object' ? rawPads[i] : {};
    const pad = makeEmptyPad(i);
    if (typeof raw.id === 'string' && raw.id && raw.id.length < 60) pad.id = raw.id;
    if (typeof raw.soundId === 'string' && libraryMap.has(raw.soundId)) pad.soundId = raw.soundId;
    let hotkey = normalizeCombo(raw.hotkey);
    if (hotkey) {
      const key = comboKey(hotkey);
      if (usedKeys.has(key)) hotkey = null;
      else usedKeys.add(key);
    }
    pad.hotkey = hotkey;
    pad.volume = Number.isFinite(Number(raw.volume)) ? clampInt(raw.volume, 0, 100, 100) : 100;
    pads.push(pad);
  }
  return pads;
}

/* Builds a clean state from disk. Legacy bundled demo sounds (builtin-*) are dropped,
   pads pointing at them are emptied while keeping user hotkeys, files and recordings. */
export function buildState(saved) {
  if (!saved || typeof saved !== 'object' || !Array.isArray(saved.library)) {
    return defaultState();
  }

  const library = [];
  const seen = new Set();
  for (const raw of saved.library) {
    if (raw && (raw.source === 'builtin' || (typeof raw.id === 'string' && raw.id.startsWith('builtin-')))) continue;
    const sound = sanitizeSound(raw);
    if (!sound || seen.has(sound.id)) continue;
    seen.add(sound.id);
    library.push(sound);
  }

  const libraryMap = new Map(library.map((s) => [s.id, s]));
  return {
    version: STATE_VERSION,
    library,
    pads: sanitizePads(saved.pads, libraryMap),
    settings: sanitizeSettings(saved.settings),
    mixer: sanitizeMixer(saved.mixer),
  };
}

/* Clears all sixteen pads and restores the default 1…= keys; the library is untouched. */
export function resetPads() {
  return createDefaultPads();
}

/* Creates a custom/recorded sound entry from imported file info. */
export function makeCustomSound({
  id, file, originalName, size, source = 'custom', title, emoji, color, category, duration, peaks,
}) {
  const isRecord = source === 'record';
  return {
    id,
    title: (title || titleFromFilename(originalName || file)).slice(0, 48),
    emoji: emoji || (isRecord ? '🎙️' : '🎵'),
    color: safeColor(color, isRecord ? RECORD_COLOR : DEFAULT_COLOR),
    category: category || (isRecord ? 'My recordings' : 'My sounds'),
    duration: Math.max(0.05, Number(duration) || 1),
    peaks: normalizePeaks(peaks, 28),
    source: isRecord ? 'record' : 'custom',
    file,
    favorite: false,
    size: Number.isFinite(Number(size)) ? Number(size) : undefined,
    createdAt: Date.now(),
    originalName: originalName || undefined,
  };
}
