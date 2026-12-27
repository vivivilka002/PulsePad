/* Sound library view: search, filters, rows, preview and actions. */

import { $, esc, icon, formatTime, plural, safeColor } from './util.js';

const WAVE_BARS = 28;
const SRC_LABEL = { custom: 'My file', record: 'Recording' };

function waveMarkup(peaks) {
  const list = peaks && peaks.length ? peaks : new Array(WAVE_BARS).fill(0.22);
  const spans = list.slice(0, WAVE_BARS).map((h) => `<span style="--h:${Math.max(0.06, Math.min(1, Number(h) || 0.2)).toFixed(3)}"></span>`).join('');
  return `<span class="wf-layer base">${spans}</span><span class="wf-layer fill">${spans}</span>`;
}

export class LibraryUI {
  constructor(app) {
    this.app = app;
    this.list = $('#libraryList');
    this.empty = $('#libraryEmpty');
    this.head = document.querySelector('.library-list-head');
    this.filtersEl = $('#libraryFilters');
    this.countEl = $('#libraryCount');
    this.search = $('#librarySearch');
    this.searchClear = $('#librarySearchClear');
    this.filter = 'all';
    this.query = '';
    this.rowEls = new Map();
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

    this.filtersEl?.addEventListener('click', (event) => {
      const chip = event.target.closest('.chip[data-filter]');
      if (!chip) return;
      this.filter = chip.dataset.filter || 'all';
      this.render();
    });

    this.list?.addEventListener('click', (event) => {
      const reset = event.target.closest('[data-lib-reset]');
      if (reset) {
        this.resetFilters();
        return;
      }
      const row = event.target.closest('.lib-row');
      if (!row) return;
      const id = row.dataset.soundId;
      const act = event.target.closest('[data-act]');
      if (act) {
        event.preventDefault();
        event.stopPropagation();
        const kind = act.dataset.act;
        if (kind === 'fav') this.app.toggleFavorite(id);
        else if (kind === 'assign') this.app.quickAssign(id);
        else if (kind === 'delete') this.app.deleteSound(id);
        return;
      }
      const play = event.target.closest('.lib-play');
      if (play) {
        event.preventDefault();
        this.app.previewSound(id);
      }
    });

    this.list?.addEventListener('dblclick', (event) => {
      if (event.target.closest('button')) return;
      const row = event.target.closest('.lib-row');
      if (row) this.app.previewSound(row.dataset.soundId);
    });

    this.list?.addEventListener('contextmenu', (event) => {
      const row = event.target.closest('.lib-row');
      if (!row) return;
      event.preventDefault();
      this.openMenu(row.dataset.soundId, event.clientX, event.clientY);
    });
  }

  openMenu(soundId, x, y) {
    const app = this.app;
    const sound = app.getSound(soundId);
    if (!sound) return;
    const playing = !!app.engine.getVoice(`preview:${soundId}`);
    const free = app.findFirstEmptyPad();
    const items = [
      { header: true, label: sound.title },
      {
        label: playing ? 'Stop' : 'Preview',
        icon: playing ? 'stop' : 'play',
        action: () => app.previewSound(soundId),
      },
      { label: 'Assign to pad…', icon: 'studio', action: () => app.modals.openPadPicker(soundId) },
      {
        label: free ? 'Put on first free pad' : 'No free pads left',
        icon: 'plus',
        disabled: !free,
        action: () => app.quickAssign(soundId),
      },
      { separator: true },
      {
        label: sound.favorite ? 'Remove from favorites' : 'Add to favorites',
        icon: sound.favorite ? 'star-filled' : 'star',
        action: () => app.toggleFavorite(soundId),
      },
      { separator: true },
      { label: 'Delete sound…', icon: 'trash', danger: true, action: () => app.deleteSound(soundId) },
    ];
    app.overlays.contextMenu(x, y, items);
  }

  resetFilters() {
    this.filter = 'all';
    this.query = '';
    if (this.search) this.search.value = '';
    if (this.searchClear) this.searchClear.hidden = true;
    this.render();
  }

  padUsage(soundId) {
    const indexes = [];
    this.app.state.pads.forEach((pad, i) => {
      if (pad.soundId === soundId) indexes.push(i + 1);
    });
    if (!indexes.length) return 'not on a pad';
    return indexes.length === 1 ? `pad ${indexes[0]}` : `pads ${indexes.join(', ')}`;
  }

  _chip(value, label, count, active) {
    return `<button class="chip${active ? ' is-active' : ''}" type="button" role="tab" aria-selected="${active}" data-filter="${esc(value)}">${esc(label)}<span class="chip-count">${count}</span></button>`;
  }

  _renderChips() {
    if (!this.filtersEl) return;
    const lib = this.app.state.library;
    const counts = new Map();
    let favs = 0;
    for (const s of lib) {
      if (s.favorite) favs += 1;
      counts.set(s.category, (counts.get(s.category) || 0) + 1);
    }
    if (this.filter !== 'all' && this.filter !== 'favorite' && !counts.has(this.filter)) this.filter = 'all';
    let html = this._chip('all', 'All', lib.length, this.filter === 'all');
    html += this._chip('favorite', '★ Favorites', favs, this.filter === 'favorite');
    for (const [cat, n] of counts) html += this._chip(cat, cat, n, this.filter === cat);
    this.filtersEl.innerHTML = html;
  }

  _rowMarkup(sound, order) {
    const tone = safeColor(sound.color, '#699fff');
    const src = sound.source === 'record' ? 'record' : 'custom';
    const fav = !!sound.favorite;
    const usage = this.padUsage(sound.id);
    return `<div class="lib-row" draggable="true" data-sound-id="${esc(sound.id)}" style="--tone:${tone};--i:${order}">
      <button class="lib-play" type="button" aria-label="Preview “${esc(sound.title)}”" title="Preview">${icon('play')}</button>
      <span class="lib-emoji" aria-hidden="true">${esc(sound.emoji || '🎵')}</span>
      <div class="lib-info">
        <div class="lib-title-line">
          <span class="lib-title" title="${esc(sound.title)}">${esc(sound.title)}</span>
          <span class="lib-src" data-src="${src}">${SRC_LABEL[src]}</span>
        </div>
        <div class="lib-meta">
          <span class="dot"></span><span>${esc(sound.category)}</span>
          <span class="sep">·</span><span class="on-pad">${esc(usage)}</span>
        </div>
      </div>
      <div class="lib-wave" style="--progress:0">${waveMarkup(sound.peaks)}</div>
      <span class="lib-dur">${esc(formatTime(sound.duration))}</span>
      <div class="lib-actions">
        <button class="lib-act is-fav${fav ? ' is-active' : ''}" data-act="fav" type="button" aria-pressed="${fav}" aria-label="${fav ? 'Remove from favorites' : 'Add to favorites'}" title="${fav ? 'Remove from favorites' : 'Add to favorites'}">${icon(fav ? 'star-filled' : 'star')}</button>
        <button class="lib-act add-pad" data-act="assign" type="button" aria-label="Assign to pad" title="Assign to pad (quick: first free pad)">${icon('plus')}</button>
        <button class="lib-act delete" data-act="delete" type="button" aria-label="Delete sound" title="Delete sound">${icon('trash')}</button>
      </div>
    </div>`;
  }

  render() {
    if (!this.list) return;
    const app = this.app;
    const lib = app.state.library;
    const q = this.query.trim().toLowerCase();
    const filtering = q.length > 0 || this.filter !== 'all';

    this._renderChips();
    if (this.countEl) this.countEl.textContent = `${lib.length} ${plural(lib.length, 'sound', 'sounds', 'sounds')}`;
    if (this.empty) this.empty.hidden = lib.length !== 0;
    if (this.head) this.head.hidden = lib.length === 0;

    const items = lib.filter((s) => {
      if (this.filter === 'favorite' && !s.favorite) return false;
      if (this.filter !== 'all' && this.filter !== 'favorite' && s.category !== this.filter) return false;
      if (q) {
        const hay = `${s.title} ${s.category} ${s.originalName || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!lib.length) {
      this.list.innerHTML = '';
      this.list.hidden = true;
      this.rowEls.clear();
      return;
    }
    this.list.hidden = false;

    if (!items.length) {
      this.list.innerHTML = `<div class="library-empty">
        <div class="pad-empty-orb">${icon('search')}</div>
        <div class="pad-empty-title">Nothing found</div>
        <div class="pad-empty-text">Try a different search or category.</div>
        <button class="btn btn-secondary btn-small" type="button" data-lib-reset>Reset filters</button>
      </div>`;
      this.rowEls.clear();
      return;
    }

    this.list.innerHTML = items.map((s, i) => this._rowMarkup(s, i)).join('');
    this.rowEls.clear();
    this.list.querySelectorAll('.lib-row').forEach((el) => {
      const id = el.dataset.soundId;
      this.rowEls.set(id, {
        el,
        wave: el.querySelector('.lib-wave'),
        playBtn: el.querySelector('.lib-play'),
        playing: false,
        progress: '0',
      });
    });
  }

  /* Called from the global animation frame loop. */
  tick() {
    const engine = this.app.engine;
    for (const [id, entry] of this.rowEls) {
      const voice = engine.getVoice(`preview:${id}`);
      if (voice) {
        if (!entry.playing) {
          entry.playing = true;
          entry.el.classList.add('is-previewing');
          if (entry.playBtn) {
            entry.playBtn.innerHTML = icon('stop');
            entry.playBtn.title = 'Stop';
          }
        }
        const p = engine.getProgress(voice.key).toFixed(3);
        if (p !== entry.progress) {
          entry.progress = p;
          if (entry.wave) entry.wave.style.setProperty('--progress', p);
        }
      } else if (entry.playing) {
        entry.playing = false;
        entry.el.classList.remove('is-previewing');
        entry.progress = '0';
        if (entry.wave) entry.wave.style.setProperty('--progress', '0');
        if (entry.playBtn) {
          entry.playBtn.innerHTML = icon('play');
          entry.playBtn.title = 'Preview';
        }
      }
    }
  }
}
