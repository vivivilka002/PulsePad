/* Studio pad grid: rendering, filters, hit feedback and pad menus. */

import { $, esc, icon, formatTime, plural } from './util.js';
import { comboLabel } from './hotkeys.js';

const WAVE_BARS = 28;

function waveMarkup(peaks) {
  const spans = (peaks || []).slice(0, WAVE_BARS).map((h) => `<span style="--h:${Math.max(0.06, Math.min(1, Number(h) || 0.2)).toFixed(3)}"></span>`).join('');
  return `<span class="wf-layer base">${spans}</span><span class="wf-layer fill">${spans}</span>`;
}

export class PadsUI {
  constructor(app) {
    this.app = app;
    this.grid = $('#padGrid');
    this.wrap = $('#padGridWrap');
    this.empty = $('#padEmptyState');
    this.search = $('#padSearch');
    this.searchClear = $('#padSearchClear');
    this.filtersEl = $('#padFilters');
    this.countEl = $('#studioCount');
    this.onboarding = $('#studioOnboarding');
    this.onbTitle = $('#onbTitle');
    this.onbText = $('#onbText');
    this.onbSecondaryLabel = $('#btnOnbSecondaryLabel');
    this.panel = this.grid?.closest('.pad-panel') || null;
    this.filterCategory = 'all';
    this.query = '';
    this.padEls = new Map();
    this._bind();
  }

  _bind() {
    this.search?.addEventListener('input', () => {
      this.query = this.search.value;
      if (this.searchClear) this.searchClear.hidden = !this.query;
      this.render();
    });
    this.searchClear?.addEventListener('click', () => {
      this.query = '';
      if (this.search) {
        this.search.value = '';
        this.search.focus();
      }
      if (this.searchClear) this.searchClear.hidden = true;
      this.render();
    });
    $('#btnResetPadFilter')?.addEventListener('click', () => this.resetFilters());

    this.filtersEl?.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip[data-filter]');
      if (!chip) return;
      this.filterCategory = chip.dataset.filter || 'all';
      this.render();
    });

    this.grid?.addEventListener('click', (event) => {
      const more = event.target.closest('.pad-more');
      if (more) {
        event.preventDefault();
        event.stopPropagation();
        const padEl = more.closest('.pad');
        if (!padEl) return;
        const rect = more.getBoundingClientRect();
        this.openMenu(padEl.dataset.padId, rect.right - 4, rect.bottom + 6);
        return;
      }
      const hit = event.target.closest('.pad-hit');
      if (!hit) return;
      const padEl = hit.closest('.pad');
      if (padEl) this.app.handlePadHit(padEl.dataset.padId);
    });

    this.grid?.addEventListener('contextmenu', (event) => {
      const padEl = event.target.closest('.pad');
      if (!padEl) return;
      event.preventDefault();
      this.openMenu(padEl.dataset.padId, event.clientX, event.clientY);
    });

    this.grid?.addEventListener('pointermove', (event) => {
      if (!(event.target instanceof Element)) return;
      const hit = event.target.closest('.pad-hit');
      if (!hit) return;
      const padEl = hit.closest('.pad');
      if (!padEl || padEl.classList.contains('is-empty')) return;
      const rect = padEl.getBoundingClientRect();
      padEl.style.setProperty('--mx', `${(event.clientX - rect.left).toFixed(0)}px`);
      padEl.style.setProperty('--my', `${(event.clientY - rect.top).toFixed(0)}px`);
    });
  }

  resetFilters() {
    this.filterCategory = 'all';
    this.query = '';
    if (this.search) this.search.value = '';
    if (this.searchClear) this.searchClear.hidden = true;
    this.render();
  }

  padTitle(pad) {
    const s = this.app.getSound(pad.soundId);
    if (s) return s.title;
    const idx = this.app.state.pads.findIndex((p) => p.id === pad.id);
    return `Pad ${idx + 1}`;
  }

  openMenu(padId, x, y) {
    const app = this.app;
    const pad = app.state.pads.find((p) => p.id === padId);
    if (!pad) return;
    const index = app.state.pads.findIndex((p) => p.id === padId);
    const sound = app.getSound(pad.soundId);
    const playing = !!app.getPadVoice(padId);
    const items = [
      { header: true, label: `Pad ${index + 1}${sound ? ` · ${sound.title}` : ''}` },
      { label: sound ? 'Edit pad' : 'Choose sound', icon: 'edit', action: () => app.modals.openPadEditor(padId) },
    ];
    if (sound) {
      items.push({
        label: playing ? 'Stop sound' : 'Play sound',
        icon: playing ? 'stop' : 'play',
        action: () => (playing ? app.stopPad(padId) : app.handlePadHit(padId)),
      });
      if (sound.favorite) {
        items.push({ label: 'Remove from favorites', icon: 'star', action: () => app.toggleFavorite(sound.id) });
      } else {
        items.push({ label: 'Add to favorites', icon: 'star', action: () => app.toggleFavorite(sound.id) });
      }
    }
    if (pad.hotkey) {
      items.push({
        label: `Remove key ${comboLabel(pad.hotkey)}`,
        icon: 'keyboard',
        action: () => app.clearPadHotkey(padId),
      });
    }
    if (sound || pad.hotkey) {
      items.push({ separator: true });
      items.push({
        label: 'Clear pad',
        icon: 'trash',
        danger: true,
        action: () => app.clearPad(padId),
      });
    }
    app.overlays.contextMenu(x, y, items);
  }

  _chip(value, label, count, active) {
    return `<button class="chip${active ? ' is-active' : ''}" type="button" role="tab" aria-selected="${active}" data-filter="${esc(value)}">${esc(label)}${count !== null ? `<span class="chip-count">${count}</span>` : ''}</button>`;
  }

  _renderChips(padSounds) {
    if (!this.filtersEl) return;
    const total = padSounds.length;
    const counts = new Map();
    let favorites = 0;
    for (const s of padSounds) {
      if (s.favorite) favorites += 1;
      counts.set(s.category, (counts.get(s.category) || 0) + 1);
    }
    if (this.filterCategory !== 'all' && this.filterCategory !== 'favorite' && !counts.has(this.filterCategory)) {
      this.filterCategory = 'all';
    }
    let html = this._chip('all', 'All', total, this.filterCategory === 'all');
    if (favorites > 0) html += this._chip('favorite', '★ Favorites', favorites, this.filterCategory === 'favorite');
    for (const [cat, n] of counts) html += this._chip(cat, cat, n, this.filterCategory === cat);
    this.filtersEl.innerHTML = html;
  }

  _padMarkup(pad, index, sound, order) {
    const hotkey = pad.hotkey
      ? `<kbd class="pad-key" title="Hotkey: ${esc(comboLabel(pad.hotkey))}">${esc(comboLabel(pad.hotkey))}</kbd>`
      : '';

    if (!sound) {
      return `<article class="pad is-empty" data-pad-id="${esc(pad.id)}" style="--tone:#699fff;--i:${order}">
        <button class="pad-hit" type="button" aria-label="Pad ${index + 1}: add sound">
          <span class="pad-empty-plus">${icon('plus')}</span>
          <span class="pad-empty-label">Add sound</span>
          <span class="pad-empty-sub">Pad ${index + 1} · click to choose</span>
        </button>
        ${hotkey}
      </article>`;
    }

    const playing = !!this.app.getPadVoice(pad.id);
    const peaks = sound.peaks && sound.peaks.length ? sound.peaks : new Array(WAVE_BARS).fill(0.25);
    const tone = /^#[0-9a-fA-F]{6}$/.test(sound.color) ? sound.color : '#699fff';
    return `<article class="pad${playing ? ' is-playing' : ''}" data-pad-id="${esc(pad.id)}" style="--tone:${tone};--i:${order}">
      <button class="pad-hit" type="button" aria-label="${esc(sound.title)} — play sound">
        <span class="pad-top"><span class="pad-emoji">${esc(sound.emoji || '🎵')}</span></span>
        <span class="pad-mid">
          <span class="pad-title">${esc(sound.title)}</span>
          <span class="pad-wf" style="--progress:0">${waveMarkup(peaks)}</span>
        </span>
        <span class="pad-foot">
          <span class="pad-cat"><i></i>${esc(sound.category)}</span>
          <span class="pad-dur"><span class="pad-dur-text">${esc(formatTime(sound.duration))}</span><span class="pad-live" aria-hidden="true"><i></i><i></i><i></i></span></span>
        </span>
      </button>
      ${hotkey}
      <button class="pad-more" type="button" aria-label="Pad actions for “${esc(sound.title)}”" title="Actions">${icon('more')}</button>
    </article>`;
  }

  render() {
    if (!this.grid) return;
    const app = this.app;
    const q = this.query.trim().toLowerCase();
    const cat = this.filterCategory;
    const filtering = q.length > 0 || cat !== 'all';

    const padSounds = [];
    for (const pad of app.state.pads) {
      const s = app.getSound(pad.soundId);
      if (s) padSounds.push(s);
    }
    this._renderChips(padSounds);

    const items = [];
    app.state.pads.forEach((pad, index) => {
      const sound = app.getSound(pad.soundId);
      if (filtering) {
        if (!sound) return;
        if (cat === 'favorite' && !sound.favorite) return;
        if (cat !== 'all' && cat !== 'favorite' && sound.category !== cat) return;
        if (q) {
          const hay = `${sound.title} ${sound.category}`.toLowerCase();
          if (!hay.includes(q)) return;
        }
      }
      items.push({ pad, index, sound });
    });

    this.grid.classList.toggle('is-filtered', filtering);
    this.grid.innerHTML = items.map((it, order) => this._padMarkup(it.pad, it.index, it.sound, order)).join('');
    if (this.empty) this.empty.hidden = !(filtering && items.length === 0);

    // First-run helper: shown while no sound is placed on any tile.
    const showOnboarding = !filtering && padSounds.length === 0;
    const hasLibrary = app.state.library.length > 0;
    if (this.onboarding) this.onboarding.hidden = !showOnboarding;
    if (this.panel) this.panel.classList.toggle('has-onboarding', showOnboarding);
    if (showOnboarding) {
      if (this.onbTitle) this.onbTitle.textContent = hasLibrary ? 'Your library already has sounds' : 'Build your own soundpad';
      if (this.onbText) {
        this.onbText.textContent = hasLibrary
          ? 'Click an empty pad and choose a sound from your library. Or add new files — they land on free pads automatically.'
          : 'Add audio files or record from your microphone — the first sounds land on pads with keys 1–9, 0, −, =.';
      }
      if (this.onbSecondaryLabel) this.onbSecondaryLabel.textContent = hasLibrary ? 'Open library' : 'Record from mic';
    }

    this.padEls.clear();
    this.grid.querySelectorAll('.pad').forEach((el) => {
      this.padEls.set(el.dataset.padId, {
        el,
        wf: el.querySelector('.pad-wf'),
        lastPlaying: el.classList.contains('is-playing'),
        lastProgress: '0',
      });
    });

    if (this.countEl) {
      const n = padSounds.length;
      this.countEl.textContent = `${n} ${plural(n, 'sound', 'sounds', 'sounds')}`;
    }
  }

  pulsePad(padId) {
    const entry = this.padEls.get(padId);
    if (!entry) return;
    const el = entry.el;
    el.classList.remove('is-hit');
    void el.offsetWidth; // restart the tap animation
    el.classList.add('is-hit');
    clearTimeout(el._hitTimer);
    el._hitTimer = setTimeout(() => el.classList.remove('is-hit'), 340);
  }

  /* Called from the global animation frame loop. */
  tick() {
    const engine = this.app.engine;
    for (const [padId, entry] of this.padEls) {
      const voice = this.app.getPadVoice(padId);
      if (voice) {
        if (!entry.lastPlaying) {
          entry.lastPlaying = true;
          entry.el.classList.add('is-playing');
        }
        const p = engine.getProgress(voice.key).toFixed(3);
        if (p !== entry.lastProgress) {
          entry.lastProgress = p;
          if (entry.wf) entry.wf.style.setProperty('--progress', p);
        }
      } else if (entry.lastPlaying) {
        entry.lastPlaying = false;
        entry.el.classList.remove('is-playing');
        entry.lastProgress = '0';
        if (entry.wf) entry.wf.style.setProperty('--progress', '0');
      }
    }
  }
}
