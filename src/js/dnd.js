/* Drag & drop: files from Explorer into the window and library rows onto pads. */

import { $ } from './util.js';

const SOUND_MIME = 'application/x-pulse-sound';
const DEFAULT_DROP_SUB = 'MP3, WAV, OGG, FLAC, M4A, OPUS · drop straight onto a pad';

function hasFiles(event) {
  const types = event.dataTransfer && event.dataTransfer.types;
  if (!types) return false;
  for (let i = 0; i < types.length; i += 1) if (types[i] === 'Files') return true;
  return false;
}

export class DnDController {
  constructor(app) {
    this.app = app;
    this.overlay = $('#dropOverlay');
    this.dropSub = $('#dropSub');
    this.depth = 0;
    this.internalId = null;
    this.hoverPad = null;
    this._bind();
  }

  _bind() {
    const list = $('#libraryList');

    list?.addEventListener('dragstart', (event) => {
      const row = event.target instanceof Element ? event.target.closest('.lib-row') : null;
      if (!row || !event.dataTransfer) return;
      const id = row.dataset.soundId;
      if (!id) return;
      this.internalId = id;
      document.body.classList.add('is-dragging-sound');
      event.dataTransfer.setData(SOUND_MIME, id);
      event.dataTransfer.setData('text/plain', id);
      event.dataTransfer.effectAllowed = 'copy';
      row.classList.add('is-dragging');
      this.app.overlays.hideContextMenu();
    });

    list?.addEventListener('dragend', () => {
      this._clearRowDrag();
      this._endInternal();
    });

    window.addEventListener('dragenter', (event) => this._onDragEnter(event));
    window.addEventListener('dragover', (event) => this._onDragOver(event));
    window.addEventListener('dragleave', (event) => this._onDragLeave(event));
    window.addEventListener('drop', (event) => this._onDrop(event));
    window.addEventListener('blur', () => this._resetAll());
  }

  _clearRowDrag() {
    document.querySelectorAll('.lib-row.is-dragging').forEach((el) => el.classList.remove('is-dragging'));
  }

  _padUnder(event) {
    if (this.app.currentView !== 'studio') return null;
    if (!(event.target instanceof Element)) return null;
    const pad = event.target.closest('.pad');
    return pad || null;
  }

  _padNumber(pad) {
    const id = pad?.dataset.padId;
    const idx = this.app.state.pads.findIndex((p) => p.id === id);
    return idx >= 0 ? idx + 1 : 0;
  }

  _setHoverPad(pad) {
    if (this.hoverPad === pad) return;
    this.hoverPad?.classList.remove('is-drop-target');
    this.hoverPad = pad;
    pad?.classList.add('is-drop-target');
  }

  _showOverlay(targetPad) {
    if (!this.overlay) return;
    this.overlay.classList.add('is-visible');
    this.overlay.classList.toggle('is-target', !!targetPad);
    if (this.dropSub) {
      const n = this._padNumber(targetPad);
      this.dropSub.textContent = targetPad
        ? `The sound will go to pad ${n}. If the pad is occupied, it will be replaced.`
        : DEFAULT_DROP_SUB;
    }
  }

  _hideOverlay() {
    this.overlay?.classList.remove('is-visible', 'is-target');
    this.depth = 0;
  }

  _endInternal() {
    this._setHoverPad(null);
    this.internalId = null;
    document.body.classList.remove('is-dragging-sound');
    this._clearRowDrag();
  }

  _resetAll() {
    this._endInternal();
    this._hideOverlay();
  }

  _onDragEnter(event) {
    if (this.internalId) return;
    if (!hasFiles(event)) return;
    event.preventDefault();
    this.depth += 1;
    if (this.depth === 1) this._showOverlay(null);
  }

  _onDragOver(event) {
    const app = this.app;

    if (this.internalId) {
      const railStudio = event.target instanceof Element ? event.target.closest('.rail-item[data-view="studio"]') : null;
      if (railStudio && app.currentView !== 'studio') {
        app.switchView('studio');
      }
      const pad = this._padUnder(event);
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
      this._setHoverPad(pad);
      return;
    }

    if (!hasFiles(event)) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    const pad = this._padUnder(event);
    this._setHoverPad(null);
    if (!this.overlay?.classList.contains('is-visible')) this._showOverlay(pad);
    else {
      this.overlay.classList.toggle('is-target', !!pad);
      if (this.dropSub) {
        this.dropSub.textContent = pad
          ? `The sound will go to pad ${this._padNumber(pad)}. If the pad is occupied, it will be replaced.`
          : DEFAULT_DROP_SUB;
      }
    }
  }

  _onDragLeave(event) {
    if (this.internalId) return;
    if (!hasFiles(event)) return;
    this.depth = Math.max(0, this.depth - 1);
    if (this.depth === 0 || !event.relatedTarget) {
      this._hideOverlay();
      this._setHoverPad(null);
    }
  }

  _onDrop(event) {
    const app = this.app;

    if (this.internalId) {
      event.preventDefault();
      const soundId = this.internalId;
      const pad = this._padUnder(event);
      const inStudio = app.currentView === 'studio';
      this._endInternal();
      if (!inStudio) return;
      if (pad) app.assignSoundToPad(soundId, pad.dataset.padId);
      else app.quickAssign(soundId);
      return;
    }

    if (!hasFiles(event)) return;
    event.preventDefault();
    const files = event.dataTransfer ? Array.from(event.dataTransfer.files || []) : [];
    const pad = this._padUnder(event);
    const targetPadId = pad ? pad.dataset.padId : null;
    const autoPlace = !targetPadId && app.currentView === 'studio';
    this._hideOverlay();
    this._setHoverPad(null);
    if (!files.length) {
      app.toast('No files found in the dropped data. Drag audio files from File Explorer.', {
        title: 'Nothing to add', type: 'warning',
      });
      return;
    }
    app.importer.importFiles(files, { targetPadId, autoPlace });
  }
}
