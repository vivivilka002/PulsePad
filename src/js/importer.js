/* Importing audio files: picker, drag & drop sources, decoding and placing on pads. */

import { $, analyzeBuffer, safeColor, COLOR_PALETTE } from './util.js';
import { makeCustomSound } from './state.js';

const ERROR_TEXT = {
  unsupported: 'format is not supported',
  too_large: 'file is larger than 200 MB',
  empty: 'file is empty',
  not_a_file: 'not a file',
  read_error: 'could not read the file',
  bad_path: 'invalid path',
  decode: 'could not decode audio',
};

export function errorText(code) {
  return ERROR_TEXT[code] || 'import error';
}

function decodeWith(ctx, arrayBuffer) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (buffer) => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error || new Error('decode_failed'));
    };
    try {
      const maybe = ctx.decodeAudioData(arrayBuffer, ok, fail);
      if (maybe && typeof maybe.then === 'function') maybe.then(ok, fail);
    } catch (error) {
      fail(error);
    }
  });
}

export class Importer {
  constructor(app) {
    this.app = app;
    this.busy = false;
    this.fileInput = $('#fileInput');
    this.fileInput?.addEventListener('change', () => {
      const files = Array.from(this.fileInput.files || []);
      this.fileInput.value = '';
      if (!files.length) return;
      const autoPlace = this.fileInput.dataset.autoPlace === '1';
      this.importFiles(files, { autoPlace });
    });
  }

  async pickFiles({ autoPlace = false } = {}) {
    if (this.busy) return;
    // Native Windows explorer: pick files from any folder, then import immediately.
    try {
      const picked = await window.pulse.library.pickFiles();
      if (picked && !picked.canceled && Array.isArray(picked.paths) && picked.paths.length) {
        await this.importPaths(picked.paths, { autoPlace });
        return;
      }
      if (picked && picked.canceled) return;
    } catch {
      /* fall back to the HTML file input below */
    }
    if (!this.fileInput) return;
    this.fileInput.dataset.autoPlace = autoPlace ? '1' : '0';
    this.fileInput.click();
  }

  _setBusy(on) {
    this.busy = on;
    document.body.classList.toggle('is-importing', on);
    for (const btn of [$('#btnAddSound'), $('#btnAddLibrary'), $('#btnAddLibraryEmpty')]) {
      if (btn) btn.disabled = on;
    }
  }

  async _decode(sound, rawBytes = null) {
    const app = this.app;
    const engine = app.engine;
    if (!engine.ctx) await engine.init();
    await engine.ensureRunning();
    let arr;
    if (rawBytes) {
      arr = rawBytes.buffer.slice(rawBytes.byteOffset, rawBytes.byteOffset + rawBytes.byteLength);
    } else {
      const res = await fetch(engine.bufferUrl(sound));
      if (!res.ok) throw new Error('http_' + res.status);
      arr = await res.arrayBuffer();
    }
    try {
      return await decodeWith(engine.ctx, arr);
    } catch {
      // Some containers fail to decode at the live sample rate; retry in an offline context.
      const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
      if (!OAC) throw new Error('decode_failed');
      const tmp = new OAC(1, 1, 44100);
      const copy = arr.slice(0);
      return await decodeWith(tmp, copy);
    }
  }

  _makeSound(imported, audioBuffer, index) {
    const info = analyzeBuffer(audioBuffer, 28);
    const palette = COLOR_PALETTE;
    const color = safeColor(palette[(this.app.state.library.length + index) % palette.length], '#699fff');
    return makeCustomSound({
      id: imported.id,
      file: imported.file,
      originalName: imported.originalName,
      size: imported.size,
      source: 'custom',
      color,
      duration: info.duration,
      peaks: info.peaks,
    });
  }

  async _ingestSources(sources) {
    // sources: [{ path?, name, bytes? }]
    const app = this.app;
    const added = [];
    const errors = [];

    const withPath = sources.filter((s) => s.path);
    const withoutPath = sources.filter((s) => !s.path);
    const entries = []; // { imported, bytes? }

    if (withPath.length) {
      let res = { imported: [], errors: [] };
      try {
        res = await window.pulse.library.importPaths(withPath.map((s) => s.path));
      } catch (error) {
        console.error('importPaths failed', error);
        res = { imported: [], errors: withPath.map((s) => ({ name: s.name, error: 'read_error' })) };
      }
      for (const item of res.imported || []) entries.push({ imported: item });
      for (const err of res.errors || []) errors.push({ name: err.name, error: err.error });
    }

    for (const src of withoutPath) {
      try {
        const bytes = src.bytes instanceof Uint8Array ? src.bytes : new Uint8Array(await src.file.arrayBuffer());
        const res = await window.pulse.library.importBuffer(src.name || 'sound', bytes);
        if (res && res.imported) entries.push({ imported: res.imported, bytes });
        else errors.push({ name: src.name, error: (res && res.error) || 'read_error' });
      } catch (error) {
        console.error('importBuffer failed', error);
        errors.push({ name: src.name, error: 'read_error' });
      }
    }

    for (const entry of entries) {
      const { imported } = entry;
      try {
        const placeholder = { id: imported.id, source: 'custom', file: imported.file };
        const audioBuffer = await this._decode(placeholder, entry.bytes || null);
        const sound = this._makeSound(imported, audioBuffer, added.length);
        app.state.library.unshift(sound);
        app.engine.buffers.set(sound.id, audioBuffer);
        added.unshift(sound);
      } catch (error) {
        console.error('Decode imported file failed', imported.originalName, error);
        errors.push({ name: imported.originalName || 'file', error: 'decode' });
        try {
          await window.pulse.library.removeFile(imported.file);
        } catch {
          /* ignore */
        }
      }
    }
    return { added, errors };
  }

  _report(added, errors) {
    const app = this.app;
    const total = added.length;
    if (!total && !errors.length) return;
    const lines = [];
    if (errors.length) {
      const shown = errors.slice(0, 3).map((e) => `${e.name} — ${errorText(e.error)}`);
      const rest = errors.length > 3 ? ` and ${errors.length - 3} more` : '';
      lines.push(`Not added: ${shown.join('; ')}${rest}.`);
    }
    if (total > 0) {
      lines.push(`Added to library: ${total}.`);
      app.toast(lines[0] || `Sounds added: ${total}.`, {
        title: errors.length ? 'Some sounds were added' : 'Sounds added',
        type: errors.length ? 'warning' : 'success',
        duration: errors.length ? 6200 : 3600,
      });
    } else {
      app.toast(lines[0] || 'Could not add the sounds.', { title: 'Import failed', type: 'error', duration: 6200 });
    }
  }

  _assignImported(added, { targetPadId = null, autoPlace = false } = {}) {
    const app = this.app;
    if (!added.length) return;
    let used = 0;
    if (targetPadId) {
      const pad = app.state.pads.find((p) => p.id === targetPadId);
      if (pad) {
        app.assignSoundToPad(added[0].id, pad.id, { silent: true, noRender: true });
        used = 1;
      }
    } else if (autoPlace) {
      for (const sound of added) {
        const pad = app.findFirstEmptyPad();
        if (!pad) break;
        app.assignSoundToPad(sound.id, pad.id, { silent: true, noRender: true });
        used += 1;
      }
    }
    return used;
  }

  async importPaths(paths, { targetPadId = null, autoPlace = false } = {}) {
    if (!Array.isArray(paths) || !paths.length) return;
    const sources = paths.map((p) => ({
      path: p,
      name: String(p).split(/[\\/]/).pop() || 'file',
    }));
    await this._run(sources, { targetPadId, autoPlace });
  }

  async importFiles(fileList, { targetPadId = null, autoPlace = false } = {}) {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const sources = files.map((file) => {
      let path = '';
      try {
        path = window.pulse.library.pathForFile(file) || '';
      } catch {
        path = '';
      }
      return path ? { path, name: file.name }
        : { file, name: file.name || 'sound', get bytes() { return null; } };
    });
    await this._run(sources, { targetPadId, autoPlace });
  }

  async _run(sources, opts) {
    if (this.busy) {
      this.app.toast('Wait for the current import to finish.', { type: 'info', duration: 2200 });
      return;
    }
    this._setBusy(true);
    try {
      const { added, errors } = await this._ingestSources(sources);
      if (added.length) {
        this._assignImported(added, opts);
        this.app.onLibraryChanged();
        this.app.save();
      }
      this._report(added, errors);
    } catch (error) {
      console.error('Import failed', error);
      this.app.toast('Could not add the sounds. Please try again.', { title: 'Import failed', type: 'error' });
    } finally {
      this._setBusy(false);
    }
  }
}
