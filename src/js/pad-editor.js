/* Pad editor modal: assign a sound, edit title/emoji/color, hotkey and volume. */

import { esc, icon, formatTime, clampInt, safeColor, EMOJI_PALETTE, COLOR_PALETTE } from './util.js';
import { CATEGORY_PRESETS } from './state.js';
import { comboLabel, comboFromEvent, normalizeCombo } from './hotkeys.js';

function padTitleOf(app, pad) {
  const s = app.getSound(pad.soundId);
  if (s) return s.title;
  const idx = app.state.pads.findIndex((p) => p.id === pad.id);
  return `Pad ${idx + 1}`;
}

function categoriesFor(app, current) {
  const set = new Set();
  if (current) set.add(current);
  for (const s of app.state.library) if (s.category) set.add(s.category);
  for (const c of CATEGORY_PRESETS) set.add(c);
  set.add('My sounds');
  set.add('My recordings');
  return Array.from(set);
}

function hotkeyMarkup(draft, capturing) {
  if (capturing) return '<span>Press a combination…</span>';
  if (draft.hotkey) return `<kbd>${esc(comboLabel(draft.hotkey))}</kbd>`;
  return '<span>Assign key</span>';
}

function buildHtml(ctx) {
  const { app, draft } = ctx;
  const sound = draft.soundId ? app.getSound(draft.soundId) : null;
  const hasSound = !!sound;
  const disabled = hasSound ? '' : ' disabled';

  // Sound select grouped by category
  const groups = new Map();
  for (const s of app.state.library) {
    if (!groups.has(s.category)) groups.set(s.category, []);
    groups.get(s.category).push(s);
  }
  let soundOptions = `<option value=""${hasSound ? '' : ' selected'}>— Empty pad —</option>`;
  for (const [cat, list] of groups) {
    soundOptions += `<optgroup label="${esc(cat)}">${list.map((s) =>
      `<option value="${esc(s.id)}"${s.id === draft.soundId ? ' selected' : ''}>${esc(s.emoji)} ${esc(s.title)} · ${esc(formatTime(s.duration))}</option>`).join('')}</optgroup>`;
  }
  if (!app.state.library.length) {
    soundOptions = '<option value="">Library is empty — add some sounds</option>';
  }

  const emojis = Array.from(new Set([draft.emoji || '✨', ...EMOJI_PALETTE]));
  const colors = Array.from(new Set([safeColor(draft.color, '#699fff'), ...COLOR_PALETTE]));
  const cats = categoriesFor(app, draft.category);
  const peaks = sound ? sound.peaks : new Array(28).fill(0.16 + 0.1 * Math.abs(Math.sin(1.3)));

  return `
    <div class="modal-head">
      <div class="modal-head-icon">${icon('edit')}</div>
      <div>
        <div class="modal-title" id="modalTitle">Pad settings</div>
        <div class="modal-sub">Sound, label, color, hotkey, and pad volume.</div>
      </div>
      <button class="modal-x" type="button" data-modal-close aria-label="Close">${icon('x')}</button>
    </div>

    <div class="pad-preview${hasSound ? '' : ' is-empty'}" id="pePreview" style="--tone:${esc(draft.color)}">
      <div class="pad-preview-emoji">${hasSound ? esc(draft.emoji || '🎵') : '＋'}</div>
      <div class="pad-preview-info">
        <div class="pad-preview-title">${hasSound ? esc(draft.title.trim() || 'Untitled') : 'Empty pad'}</div>
        <div class="pad-preview-sub">${hasSound ? `${esc(draft.category || 'Sounds')} · ${esc(formatTime(sound.duration))} · volume ${Math.round(draft.volume)}%` : 'Choose a sound from the library to assign it to this pad'}</div>
      </div>
      <div class="pad-preview-wave">${peaks.map((h) => `<span style="--h:${Number(h).toFixed(3)}"></span>`).join('')}</div>
      <button class="pad-preview-play" id="pePlay" type="button" title="Preview sound" aria-label="Preview sound"${hasSound ? '' : ' disabled'}>${icon('play')}</button>
    </div>

    <div class="edit-grid">
      <div class="edit-field full">
        <label class="edit-label" for="peSound"><span>Sound on pad</span><small>from library</small></label>
        <div class="edit-select-wrap">
          <select class="edit-select" id="peSound">${soundOptions}</select>
          ${icon('chevron', 'icon select-chev')}
        </div>
      </div>

      <div class="edit-field full">
        <label class="edit-label" for="peTitle"><span>Title</span><small>up to 40 characters</small></label>
        <input class="edit-input" id="peTitle" type="text" maxlength="40" autocomplete="off" spellcheck="false" placeholder="Sound title" value="${esc(draft.title)}"${disabled}>
      </div>

      <div class="edit-field full${hasSound ? '' : ' is-disabled'}">
        <div class="edit-label"><span>Emoji</span><small>click to choose</small></div>
        <div class="emoji-grid" id="peEmoji" role="listbox" aria-label="Emoji">${emojis.map((e) =>
          `<button class="emoji-opt${e === draft.emoji ? ' is-active' : ''}" type="button" data-emoji="${esc(e)}" aria-label="Emoji ${esc(e)}"${disabled}>${esc(e)}</button>`).join('')}</div>
      </div>

      <div class="edit-field">
        <label class="edit-label" for="peCategory"><span>Category</span><small>for filtering</small></label>
        <div class="edit-select-wrap">
          <select class="edit-select" id="peCategory"${disabled}>${cats.map((c) =>
            `<option value="${esc(c)}"${c === draft.category ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
          ${icon('chevron', 'icon select-chev')}
        </div>
      </div>

      <div class="edit-field">
        <div class="edit-label"><span>Pad color</span><small>accent</small></div>
        <div class="color-grid" id="peColors" role="listbox" aria-label="Pad color">${colors.map((c) =>
          `<button class="color-opt${c === draft.color ? ' is-active' : ''}" type="button" data-color="${esc(c)}" style="--c:${esc(c)}" aria-label="Color ${esc(c)}"${disabled}></button>`).join('')}</div>
      </div>

      <div class="edit-field">
        <div class="edit-label"><span>Hotkey</span><small>keyboard</small></div>
        <div class="hotkey-box">
          <button class="hotkey-capture${draft.hotkey ? '' : ' is-empty'}" id="peHotkey" type="button" title="Click, then press a combination. Esc to cancel.">${hotkeyMarkup(draft, false)}</button>
          <button class="hotkey-clear" id="peHotkeyClear" type="button" title="Remove hotkey" aria-label="Remove hotkey">${icon('x')}</button>
        </div>
      </div>

      <div class="edit-field">
        <div class="edit-volume-head">
          <span class="edit-label"><span>Pad volume</span></span>
          <output id="peVolumeVal">${Math.round(draft.volume)}%</output>
        </div>
        <input type="range" id="peVolume" min="0" max="100" step="1" value="${Math.round(draft.volume)}" style="--accent:${esc(draft.color)}">
      </div>

      <div class="hotkey-scope full${app.state.settings.globalHotkeys ? ' is-on' : ''}" id="peHotkeyScope">
        <span class="hotkey-scope-dot"></span>
        <span id="peHotkeyScopeText">${app.state.settings.globalHotkeys ? 'Works in Roblox and other apps — global hotkeys are on' : 'Only works inside the PulsePad window'}</span>
        <button class="hotkey-scope-btn" id="peHotkeyGlobal" type="button"${app.state.settings.globalHotkeys ? ' hidden' : ''}>Enable global hotkeys</button>
      </div>

      <div class="edit-error full" id="peError" role="alert"></div>
    </div>

    <div class="edit-hint">Click the hotkey field and press a combination, for example <b>F6</b> or <b>Ctrl + Alt + 1</b>. Esc cancels capture, Backspace clears it. Duplicate combinations are not allowed.</div>

    <div class="modal-foot">
      <button class="btn btn-ghost" type="button" data-modal-close>Cancel</button>
      <button class="btn btn-primary" type="button" id="peSave">${icon('check')}<span>Save pad</span></button>
    </div>`;
}

function setError(ctx, message) {
  const el = ctx.card?.querySelector('#peError');
  if (el) el.textContent = message || '';
}

function syncHotkeyButton(ctx, capturing) {
  const btn = ctx.card?.querySelector('#peHotkey');
  if (!btn) return;
  btn.classList.toggle('is-capturing', capturing);
  btn.classList.toggle('is-empty', !capturing && !ctx.draft.hotkey);
  btn.innerHTML = hotkeyMarkup(ctx.draft, capturing);
}

function syncHotkeyScope(ctx) {
  const row = ctx.card?.querySelector('#peHotkeyScope');
  if (!row) return;
  const on = !!ctx.app.state.settings.globalHotkeys;
  row.classList.toggle('is-on', on);
  const text = row.querySelector('#peHotkeyScopeText');
  const btn = row.querySelector('#peHotkeyGlobal');
  if (text) text.textContent = on ? 'Works in Roblox and other apps — global hotkeys are on' : 'Only works inside the PulsePad window';
  if (btn) btn.hidden = on;
}

function syncPreview(ctx) {
  const card = ctx.card;
  if (!card) return;
  const { app, draft } = ctx;
  const sound = draft.soundId ? app.getSound(draft.soundId) : null;
  const prev = card.querySelector('#pePreview');
  if (!prev) return;
  prev.style.setProperty('--tone', draft.color || '#699fff');
  prev.classList.toggle('is-empty', !sound);
  prev.querySelector('.pad-preview-emoji').textContent = sound ? (draft.emoji || '🎵') : '＋';
  prev.querySelector('.pad-preview-title').textContent = sound ? (String(draft.title || '').trim() || 'Untitled') : 'Empty pad';
  prev.querySelector('.pad-preview-sub').textContent = sound
    ? `${draft.category || 'Sounds'} · ${formatTime(sound.duration)} · volume ${Math.round(draft.volume)}%`
    : 'Choose a sound from the library to assign it to this pad';
  const play = card.querySelector('#pePlay');
  if (play) play.disabled = !sound;
  const vol = card.querySelector('#peVolume');
  if (vol) vol.style.setProperty('--accent', draft.color || '#699fff');
}

function mount(ctx) {
  const card = ctx.host.modalCard;
  ctx.card = card;
  const { app, draft, pad } = ctx;

  card.querySelector('#peSound')?.addEventListener('change', (event) => {
    const id = event.target.value || null;
    const sound = id ? app.getSound(id) : null;
    draft.soundId = sound ? sound.id : null;
    if (sound) {
      draft.title = sound.title;
      draft.emoji = sound.emoji;
      draft.color = sound.color;
      draft.category = sound.category || 'Sounds';
    } else {
      draft.title = '';
      draft.emoji = '✨';
      draft.color = '#699fff';
      draft.category = 'Sounds';
    }
    ctx.capturing = false;
    ctx.host.setModalHtml(buildHtml(ctx));
    mount(ctx);
  });

  card.querySelector('#peTitle')?.addEventListener('input', (event) => {
    draft.title = event.target.value;
    setError(ctx, '');
    syncPreview(ctx);
  });

  card.querySelector('#peEmoji')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.emoji-opt');
    if (!btn || btn.disabled) return;
    draft.emoji = btn.dataset.emoji;
    card.querySelectorAll('#peEmoji .emoji-opt').forEach((b) => b.classList.toggle('is-active', b === btn));
    setError(ctx, '');
    syncPreview(ctx);
  });

  card.querySelector('#peColors')?.addEventListener('click', (event) => {
    const btn = event.target.closest('.color-opt');
    if (!btn || btn.disabled) return;
    draft.color = btn.dataset.color;
    card.querySelectorAll('#peColors .color-opt').forEach((b) => b.classList.toggle('is-active', b === btn));
    setError(ctx, '');
    syncPreview(ctx);
  });

  card.querySelector('#peCategory')?.addEventListener('change', (event) => {
    draft.category = event.target.value || 'Sounds';
    syncPreview(ctx);
  });

  const vol = card.querySelector('#peVolume');
  vol?.addEventListener('input', () => {
    draft.volume = clampInt(vol.value, 0, 100, 100);
    const out = card.querySelector('#peVolumeVal');
    if (out) out.textContent = `${draft.volume}%`;
    syncPreview(ctx);
  });

  card.querySelector('#peHotkey')?.addEventListener('click', () => {
    if (ctx.capturing) {
      ctx.capturing = false;
      syncHotkeyButton(ctx, false);
      return;
    }
    ctx.capturing = true;
    setError(ctx, '');
    syncHotkeyButton(ctx, true);
  });

  card.querySelector('#peHotkeyClear')?.addEventListener('click', () => {
    ctx.capturing = false;
    draft.hotkey = null;
    setError(ctx, '');
    syncHotkeyButton(ctx, false);
  });

  card.querySelector('#peHotkeyGlobal')?.addEventListener('click', () => {
    app.setGlobalHotkeys(true);
    syncHotkeyScope(ctx);
  });

  card.querySelector('#pePlay')?.addEventListener('click', () => {
    const sound = draft.soundId ? app.getSound(draft.soundId) : null;
    if (sound) app.previewSound(sound.id);
  });

  card.querySelector('#peSave')?.addEventListener('click', () => savePad(ctx));
}

function commitHotkey(ctx, combo) {
  const { app, draft, pad } = ctx;
  const dup = app.findPadByCombo(combo, pad.id);
  if (dup) {
    setError(ctx, `Combination ${comboLabel(combo)} is already assigned to “${padTitleOf(app, dup)}”. Choose another one.`);
    return false;
  }
  draft.hotkey = combo;
  setError(ctx, '');
  return true;
}

function savePad(ctx) {
  const { host, app, draft, pad } = ctx;
  ctx.capturing = false;
  setError(ctx, '');

  const title = String(draft.title || '').trim().slice(0, 40);
  const sound = draft.soundId ? app.getSound(draft.soundId) : null;
  if (draft.soundId && !sound) {
    setError(ctx, 'Sound not found in the library. Choose another one.');
    return;
  }
  if (draft.hotkey) {
    const dup = app.findPadByCombo(draft.hotkey, pad.id);
    if (dup) {
      setError(ctx, `Combination ${comboLabel(draft.hotkey)} is already taken by “${padTitleOf(app, dup)}”. Assign another one.`);
      return;
    }
  }
  if (sound) {
    sound.title = title || sound.title || 'Sound';
    sound.emoji = draft.emoji || sound.emoji || '🎵';
    sound.color = safeColor(draft.color, sound.color || '#699fff');
    sound.category = draft.category || sound.category || 'Sounds';
  }

  const prevSound = pad.soundId;
  pad.soundId = draft.soundId || null;
  pad.hotkey = draft.hotkey ? normalizeCombo(draft.hotkey) : null;
  pad.volume = clampInt(draft.volume, 0, 100, 100);
  if (prevSound !== pad.soundId) app.engine.stopPadVoices(pad.id);

  host.closeModal();
  app.onPadEdited(pad, { soundChanged: prevSound !== pad.soundId });
}

export function openPadEditor(host, app, padId) {
  const pad = app.state.pads.find((p) => p.id === padId);
  if (!pad) return;
  const sound = pad.soundId ? app.getSound(pad.soundId) : null;
  const draft = {
    soundId: sound ? sound.id : null,
    title: sound ? sound.title : '',
    emoji: sound ? sound.emoji : '✨',
    color: sound ? sound.color : '#699fff',
    category: sound ? (sound.category || 'Sounds') : 'Sounds',
    hotkey: normalizeCombo(pad.hotkey),
    volume: Number.isFinite(Number(pad.volume)) ? Number(pad.volume) : 100,
  };
  const ctx = { host, app, pad, draft, capturing: false, card: null, keyHandler: null };

  ctx.keyHandler = (event) => {
    if (!ctx.capturing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (event.key === 'Escape' && !event.ctrlKey && !event.altKey && !event.shiftKey && !event.metaKey) {
      ctx.capturing = false;
      syncHotkeyButton(ctx, false);
      return;
    }
    if (event.code === 'Backspace' || event.code === 'Delete') {
      if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return;
      ctx.capturing = false;
      draft.hotkey = null;
      setError(ctx, '');
      syncHotkeyButton(ctx, false);
      return;
    }
    const combo = comboFromEvent(event);
    if (!combo) return; // pure modifier — keep waiting
    if (commitHotkey(ctx, combo)) {
      ctx.capturing = false;
      syncHotkeyButton(ctx, false);
    }
  };
  window.addEventListener('keydown', ctx.keyHandler, true);

  host.openModal({
    className: 'modal-pad',
    html: buildHtml(ctx),
    onMount: () => mount(ctx),
    onClose: () => {
      ctx.capturing = false;
      window.removeEventListener('keydown', ctx.keyHandler, true);
      app.stopPreview();
      // If a sound's metadata was touched but the modal was cancelled, reload it from state
      // (edits are only committed to state on save, so nothing else is needed here).
    },
  });
}
