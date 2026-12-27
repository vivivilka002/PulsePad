/* Virtual microphone guide and pad picker modals. */

import { $, esc, icon, formatTime } from './util.js';
import { cableOutputName } from './devices.js';
import { comboLabel } from './hotkeys.js';
import { openPadEditor } from './pad-editor.js';

const GUIDE_TITLES = {
  ok: 'Virtual microphone is ready',
  none: 'Virtual cable not found',
  error: 'Cable cannot be opened',
  plain: 'Broadcast goes to a regular device',
  wait: 'Broadcast is not active yet',
};

export class Modals {
  constructor(app, overlays) {
    this.app = app;
    this.overlays = overlays;
    this._guideOpen = false;
  }

  onDevicesChanged() {
    if (this._guideOpen && !this._guideBusy) this._renderGuide();
  }

  statusKind(s) {
    if (s.state === 'ok') return 'ok';
    if (s.state === 'loading') return 'info';
    const dev = this.app.devices;
    if (dev.settings.broadcastId === 'none') return 'none';
    if (dev.out.broadcast.error) return 'error';
    if (dev.out.broadcast.active && !s.virtual) return 'plain';
    return 'wait';
  }

  _guideHtml() {
    const app = this.app;
    const dev = app.devices;
    const s = dev.summary();
    const d = dev.settings;
    const kind = this.statusKind(s);
    const statusIcon = kind === 'ok' ? 'check' : kind === 'none' || kind === 'error' ? 'warning' : kind === 'plain' ? 'warning' : kind === 'info' ? 'info' : 'info';
    const micLabel = dev.mic.active ? (dev.mic.label || dev.inputLabel(d.inputId)) : 'not connected';
    const outName = s.outName || (s.virtual ? cableOutputName(s.cableName) : 'CABLE Output (VB-Audio Virtual Cable)');
    const cableSub = kind === 'ok' ? 'active' : kind === 'none' ? 'not found' : kind === 'error' ? 'error' : kind === 'plain' ? 'not a cable' : 'waiting';
    const cableOn = kind === 'ok';

    return `
      <div class="modal-head">
        <div class="modal-head-icon ${kind === 'ok' ? 'ok' : kind === 'error' || kind === 'none' ? 'warn' : 'cyan'}">${icon('broadcast')}</div>
        <div>
          <div class="modal-title" id="modalTitle">Virtual microphone</div>
          <div class="modal-sub">Voice and soundpad audio reach Discord, OBS, Zoom, and games as a single microphone.</div>
        </div>
        <button class="modal-x" type="button" data-modal-close aria-label="Close">${icon('x')}</button>
      </div>

      <div class="guide-status" data-state="${kind === 'ok' ? 'ok' : kind === 'error' || kind === 'plain' ? 'warn' : kind === 'info' ? 'info' : 'warn'}">
        <div class="guide-status-ico">${icon(statusIcon)}</div>
        <div><b>${esc(GUIDE_TITLES[kind] || GUIDE_TITLES.wait)}</b><small>${esc(s.text)}</small></div>
      </div>

      <div class="guide-path" data-state="${cableOn ? 'ok' : 'warn'}" aria-hidden="true">
        <div class="gp-node" data-kind="mic" data-on="${dev.mic.active}">
          <span class="gp-ico">${icon('mic')}</span><b>Voice</b><small>${esc(micLabel)}</small>
        </div>
        <span class="gp-link"></span>
        <div class="gp-node" data-kind="pads" data-on="true">
          <span class="gp-ico">${icon('wave')}</span><b>Soundpad</b><small>16 pads</small>
        </div>
        <span class="gp-link"></span>
        <div class="gp-node" data-kind="pulse" data-on="true">
          <span class="gp-ico"><svg viewBox="0 0 40 40"><use href="#i-logo"/></svg></span><b>PulsePad</b><small>mixer</small>
        </div>
        <span class="gp-link"></span>
        <div class="gp-node ${cableOn ? 'is-live' : ''}" data-kind="cable" data-on="${cableOn || kind === 'plain' || kind === 'wait'}">
          <span class="gp-ico">${icon('link')}</span><b>Cable</b><small>${esc(cableSub)}</small>
        </div>
        <span class="gp-link"></span>
        <div class="gp-node" data-kind="app" data-on="${cableOn}">
          <span class="gp-ico">${icon('headphones')}</span><b>Discord / OBS</b><small>${esc(cableOn ? outName : 'waiting for signal')}</small>
        </div>
      </div>

      <div class="guide-quick">
        <label class="guide-field">
          <span>On Air · virtual microphone</span>
          <div class="select-wrap">
            <select id="guideBroadcast" aria-label="Broadcast device">${dev.optionsHtml('broadcast', d.broadcastId)}</select>
            ${icon('chevron', 'icon select-chev')}
          </div>
        </label>
        <label class="guide-field">
          <span>Monitor · headphones / speakers</span>
          <div class="select-wrap">
            <select id="guideMonitor" aria-label="Monitor device">${dev.optionsHtml('monitor', d.monitorId)}</select>
            ${icon('chevron', 'icon select-chev')}
          </div>
        </label>
        <button class="btn btn-secondary btn-small" type="button" id="guideRefresh">${icon('refresh')}<span>Refresh</span></button>
      </div>

      <ol class="guide-steps">
        <li>
          <span class="step-num">01</span>
          <div>
            <b>Install a virtual audio cable</b>
            <p>Click <code>Install automatically</code> — PulsePad downloads and installs <code>VB-CABLE</code> from the official website (you will need to confirm the Windows administrator prompt). If the cable does not appear right away, restart PulsePad or your computer.</p>
          </div>
        </li>
        <li>
          <span class="step-num">02</span>
          <div>
            <b>Select the cable in PulsePad</b>
            <p>In the “On Air” field, choose <code>CABLE Input (VB-Audio Virtual Cable)</code> — the app finds it automatically and highlights the “Active” status. In the “Monitor” field, keep your headphones or speakers.</p>
          </div>
        </li>
        <li>
          <span class="step-num">03</span>
          <div>
            <b>Enable the virtual microphone in your app</b>
            <p>In Discord, OBS, Zoom, or your game, open audio settings and choose input device <code>${esc(outName)}</code>. In Discord, turn off “Noise Suppression” and “Echo” if soundpad audio gets cut off.</p>
          </div>
        </li>
        <li>
          <span class="step-num">04</span>
          <div>
            <b>Check the sound</b>
            <p>Click any pad in the studio: the sound goes to both the broadcast and the monitor. The headphones button on the “Monitor” channel adds your voice to the headphones so you can hear yourself.</p>
          </div>
        </li>
      </ol>

      <div class="guide-tip">${icon('info')}<span>If the device list is empty or the cable does not appear, click “Refresh”. Windows sometimes duplicates device names with a “Communications” suffix: PulsePad hides those copies automatically.</span></div>

      <div class="modal-foot">
        ${cableOn ? '' : `<button class="btn btn-primary btn-small" type="button" id="guideAuto">${icon('upload')}<span>Install automatically</span></button>`}
        <button class="btn btn-ghost btn-small" type="button" id="guideDownload">${icon('external')}<span>Download manually</span></button>
        <button class="btn btn-ghost btn-small" type="button" id="guideSound">${icon('sliders')}<span>Windows sound settings</span></button>
        <span class="spacer"></span>
        <button class="btn ${cableOn ? 'btn-primary' : 'btn-secondary'}" type="button" data-modal-close data-autofocus>Done</button>
      </div>`;
  }

  openGuide() {
    this._guideOpen = true;
    this.overlays.openModal({
      className: 'modal-mic',
      html: this._guideHtml(),
      onMount: (card) => this._mountGuide(),
      onClose: () => {
        this._guideOpen = false;
        this._guideBusy = false;
      },
    });
  }

  _renderGuide() {
    if (!this._guideOpen || !this.overlays.modal) return;
    this.overlays.setModalHtml(this._guideHtml());
    this._mountGuide();
  }

  _mountGuide() {
    const card = this.overlays.modalCard;
    const dev = this.app.devices;
    card.querySelector('#guideBroadcast')?.addEventListener('change', (event) => {
      dev.select('broadcast', event.target.value);
    });
    card.querySelector('#guideMonitor')?.addEventListener('change', (event) => {
      dev.select('monitor', event.target.value);
    });
    const refreshBtn = card.querySelector('#guideRefresh');
    refreshBtn?.addEventListener('click', async () => {
      if (this._guideBusy) return;
      this._guideBusy = true;
      refreshBtn.dataset.busy = 'true';
      try {
        await dev.refresh({ silent: false });
      } finally {
        this._guideBusy = false;
        refreshBtn.dataset.busy = 'false';
      }
      this._renderGuide();
    });
    card.querySelector('#guideAuto')?.addEventListener('click', async (event) => {
      if (this._guideBusy) return;
      this._guideBusy = true;
      const btn = event.currentTarget;
      btn.dataset.busy = 'true';
      try {
        const ok = await this.app.installCableAuto();
        if (ok) await dev.refresh({ silent: true });
      } finally {
        this._guideBusy = false;
        this._renderGuide();
      }
    });
    card.querySelector('#guideDownload')?.addEventListener('click', async () => {
      const ok = await window.pulse.app.openExternal('https://vb-audio.com/Cable/');
      this.overlays.toast(ok ? 'Opening the VB-CABLE download page in your browser.' : 'Could not open the link.', {
        title: 'VB-Audio Virtual Cable', type: ok ? 'info' : 'error',
      });
    });
    card.querySelector('#guideSound')?.addEventListener('click', async () => {
      const ok = await window.pulse.app.openExternal('ms-settings:sound');
      if (!ok) this.overlays.toast('Could not open Windows sound settings.', { type: 'error' });
    });
  }

  // ------------------------------------------------------------------ pad editor
  openPadEditor(padId) {
    openPadEditor(this.overlays, this.app, padId);
  }

  // ------------------------------------------------------------------ pad picker
  openPadPicker(soundId) {
    const app = this.app;
    const sound = app.getSound(soundId);
    if (!sound) return;
    const items = app.state.pads.map((pad, i) => {
      const s = app.getSound(pad.soundId);
      const key = pad.hotkey ? `<kbd>${esc(comboLabel(pad.hotkey))}</kbd>` : '';
      if (!s) {
        return `<button class="picker-pad is-empty" type="button" data-pad-id="${esc(pad.id)}">
          <span class="picker-pad-top"><span>Pad ${i + 1}</span>${key}</span>
          <span class="picker-pad-main"><span class="emoji">＋</span><span class="name">Empty</span></span>
        </button>`;
      }
      return `<button class="picker-pad" type="button" data-pad-id="${esc(pad.id)}" style="--tone:${esc(s.color)}">
        <span class="picker-pad-top"><span>Pad ${i + 1}</span>${key}</span>
        <span class="picker-pad-main"><span class="emoji">${esc(s.emoji)}</span><span class="name">${esc(s.title)}</span></span>
      </button>`;
    }).join('');

    const html = `
      <div class="modal-head">
        <div class="modal-head-icon">${icon('studio')}</div>
        <div>
          <div class="modal-title" id="modalTitle">Which pad should it go on?</div>
          <div class="modal-sub">“${esc(sound.title)}” · ${esc(formatTime(sound.duration))}. Choose a pad — the current sound on it will be replaced.</div>
        </div>
        <button class="modal-x" type="button" data-modal-close aria-label="Close">${icon('x')}</button>
      </div>
      <div class="picker-grid">${items}</div>
      <div class="modal-foot">
        <button class="btn btn-ghost" type="button" data-modal-close>Cancel</button>
      </div>`;

    this.overlays.openModal({
      className: 'modal-lg',
      html,
      onMount: (card, close) => {
        card.querySelectorAll('.picker-pad').forEach((btn) => {
          btn.addEventListener('click', () => {
            const padId = btn.dataset.padId;
            close();
            app.assignSoundToPad(sound.id, padId);
          });
        });
      },
    });
  }
}
