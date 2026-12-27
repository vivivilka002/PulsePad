/* Keyboard shortcut helpers: capture, display, matching and Electron accelerators. */

const KEY_LABELS = {
  Minus: '−', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
  Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  NumpadAdd: 'Num +', NumpadSubtract: 'Num −', NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /', NumpadDecimal: 'Num .',
};

const ACCEL_KEYS = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  Space: 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
  Insert: 'Insert', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv', NumpadDecimal: 'numdec',
};

const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight', 'ControlLeft', 'ControlRight', 'AltLeft', 'AltRight',
  'MetaLeft', 'MetaRight', 'CapsLock', 'NumLock', 'ScrollLock', 'ContextMenu',
  'PrintScreen', 'Pause', 'OSLeft', 'OSRight',
]);

export function isCapturableCode(code) {
  if (!code || MODIFIER_CODES.has(code)) return false;
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return true;
  if (/^Key[A-Z]$/.test(code)) return true;
  if (/^Digit[0-9]$/.test(code)) return true;
  if (/^Numpad[0-9]$/.test(code)) return true;
  return Object.prototype.hasOwnProperty.call(KEY_LABELS, code);
}

export function comboFromEvent(event) {
  if (!isCapturableCode(event.code)) return null;
  return {
    code: event.code,
    ctrl: !!event.ctrlKey,
    alt: !!event.altKey,
    shift: !!event.shiftKey,
    meta: !!event.metaKey,
  };
}

export function normalizeCombo(combo) {
  if (!combo || typeof combo.code !== 'string' || !isCapturableCode(combo.code)) return null;
  return {
    code: combo.code,
    ctrl: !!combo.ctrl,
    alt: !!combo.alt,
    shift: !!combo.shift,
    meta: !!combo.meta,
  };
}

export function comboKey(combo) {
  const c = normalizeCombo(combo);
  if (!c) return '';
  const mods = [];
  if (c.ctrl) mods.push('C');
  if (c.alt) mods.push('A');
  if (c.shift) mods.push('S');
  if (c.meta) mods.push('M');
  return `${mods.join('')}:${c.code}`;
}

export function comboLabel(combo) {
  const c = normalizeCombo(combo);
  if (!c) return '—';
  let keyLabel;
  if (/^Digit[0-9]$/.test(c.code)) keyLabel = c.code.slice(5);
  else if (/^Key[A-Z]$/.test(c.code)) keyLabel = c.code.slice(3);
  else if (/^Numpad[0-9]$/.test(c.code)) keyLabel = `Num ${c.code.slice(6)}`;
  else if (/^F\d+$/.test(c.code)) keyLabel = c.code;
  else keyLabel = KEY_LABELS[c.code] || c.code;
  const mods = [];
  if (c.ctrl) mods.push('Ctrl');
  if (c.alt) mods.push('Alt');
  if (c.shift) mods.push('Shift');
  if (c.meta) mods.push('Win');
  return mods.length ? `${mods.join(' + ')} + ${keyLabel}` : keyLabel;
}

export function comboToAccelerator(combo) {
  const c = normalizeCombo(combo);
  if (!c) return null;
  const parts = [];
  if (c.ctrl) parts.push('CommandOrControl');
  if (c.alt) parts.push('Alt');
  if (c.shift) parts.push('Shift');
  if (c.meta) parts.push('Super');

  let key = null;
  if (/^Digit[0-9]$/.test(c.code)) key = c.code.slice(5);
  else if (/^Key[A-Z]$/.test(c.code)) key = c.code.slice(3);
  else if (/^Numpad[0-9]$/.test(c.code)) key = `num${c.code.slice(6)}`;
  else if (/^F([1-9]|1[0-9]|2[0-4])$/.test(c.code)) key = c.code;
  else if (Object.prototype.hasOwnProperty.call(ACCEL_KEYS, c.code)) key = ACCEL_KEYS[c.code];
  if (!key) return null;
  parts.push(key);
  return parts.join('+');
}

export function comboMatchesEvent(combo, event) {
  const c = normalizeCombo(combo);
  if (!c) return false;
  return (
    c.code === event.code &&
    c.ctrl === !!event.ctrlKey &&
    c.alt === !!event.altKey &&
    c.shift === !!event.shiftKey &&
    c.meta === !!event.metaKey
  );
}

export function digitCombo(ch) {
  if (/^[0-9]$/.test(ch)) return { code: `Digit${ch}`, ctrl: false, alt: false, shift: false, meta: false };
  if (ch === '-') return { code: 'Minus', ctrl: false, alt: false, shift: false, meta: false };
  if (ch === '=') return { code: 'Equal', ctrl: false, alt: false, shift: false, meta: false };
  return null;
}

export const DEFAULT_PAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', '-', '='];
