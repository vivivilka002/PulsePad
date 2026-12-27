<div align="center">

<img src="assets/icon.png" width="112" alt="PulsePad icon">

# PulsePad

**Your voice and your sounds in one virtual microphone.**

A Windows soundpad, mixer, and virtual audio router with a Material 3 interface.

[![Platform](https://img.shields.io/badge/platform-Windows%2010%20%7C%2011-699fff?style=flat-square)](#installation)
[![Electron](https://img.shields.io/badge/Electron-45-2b2e3b?style=flat-square&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-3ecb92?style=flat-square)](LICENSE)

<img src="docs/screenshot-studio.png" alt="PulsePad Studio: 16 sound pads and a four-channel mixer" width="900">

</div>

## Overview

PulsePad plays sound effects from a grid of 16 pads and mixes them with your microphone into a single virtual microphone that Discord, OBS, Zoom, and games can use. You keep hearing everything in your headphones or speakers, while other people hear your voice and your sounds together.

The library starts empty on purpose: add your own audio files by dragging them into the window or picking them in the native file dialog, or record clips straight from your microphone. The first twelve sounds automatically land on pads with the default keys `1`–`9`, `0`, `-`, `=`.

## Features

- **16-pad soundboard** — click to play, drag audio files straight onto a pad, reorder by category or favorites, search and filter.
- **Virtual microphone routing** — microphone + pads are summed into the *On Air* bus and sent to a virtual cable, while the *Monitor* bus goes to your headphones or speakers.
- **Four-channel mixer** — MIC, PADS, MONITOR, and ON AIR channels with faders, pan knobs, peak meters, mute buttons, and an oscilloscope.
- **One-click "Hear yourself"** — adds your own voice to the monitor so you can check how you sound. It always starts off after a restart.
- **Voice processing** — light noise reduction is always on, with an optional stronger noise gate, compressor, auto-ducking, and a broadcast limiter.
- **Automatic VB-CABLE setup** — if no virtual cable is found, PulsePad downloads the official driver pack from vb-audio.com and starts the installer with a standard Windows UAC prompt.
- **Material 3 dark interface** — flat tonal panels, pill controls, a left navigation rail, and no neon glow.
- **Custom app colors** — 10 presets, a color picker, HEX input, and one-click reset. Every surface, accent, and the scope trace follows the selected color.
- **Library and recorder** — preview, favorite, delete, record up to 5 minutes from the microphone, and import MP3, WAV, OGG, OGA, M4A, AAC, FLAC, OPUS, WebM, AIF, or AIFF files up to 200 MB.
- **Pad editor** — sound, title, emoji, category, color, hotkey, and per-pad volume.
- **Hotkeys** — in-app keys work out of the box; optional global hotkeys trigger pads while PulsePad is in the background.
- **Tray support** — optionally keep sounds and routing alive when the window is closed.

## How it works

```text
Microphone ──┐
             ├──▶  PulsePad mixer  ──┬──▶  ON AIR   ──▶  CABLE Input  ══▶  CABLE Output  ──▶  Discord / OBS / game
Pad sounds ──┘                       └──▶  MONITOR ──▶  headphones / speakers
                   ▲
                   └── optional self-monitoring ("Hear yourself") adds your voice to the monitor only
```

In the receiving app, select **CABLE Output (VB-Audio Virtual Cable)** as the microphone / audio input. PulsePad sends audio to **CABLE Input**.

## Installation

### Portable build (recommended for users)

1. Download `PulsePad-1.0.0-portable.exe` from the **Releases** page of this repository.
2. Run it. No installation is required; the app unpacks itself to a temporary folder and keeps your library in your user profile.
3. On first launch, if PulsePad does not detect a virtual audio cable, it starts the automatic **VB-CABLE** setup. Confirm the Windows administrator prompt and wait for the driver to install.

> The portable executable is not code-signed, so Windows SmartScreen may show a warning on first launch. Choose **More info → Run anyway**, or [build from source](#building-from-source).

**Requirements:** Windows 10 or 11 (64-bit), an audio output device, and an internet connection for the VB-CABLE download. Administrator rights are needed once to install the virtual audio driver.

### Setting up the virtual microphone

PulsePad can prepare the whole audio path for you:

1. Click **Virtual microphone** in the Studio header (or **Set up virtual microphone** in Settings).
2. If no cable is installed, PulsePad starts the automatic installer: it downloads the official VB-CABLE archive from `vb-audio.com`, asks for administrator permission, installs the driver, and then routes *On Air* to the new cable automatically. When the cable is already present, the same button opens the setup guide instead.
3. If the cable does not appear right away, restart PulsePad or your PC. You can also install VB-CABLE manually from [vb-audio.com/Cable](https://vb-audio.com/Cable/) and click **Refresh**.

If you cancel the Windows UAC prompt during the automatic first-run setup, PulsePad will not ask again on the next launch. You can restart the installation at any time with **Install cable automatically** in **Settings → Virtual microphone**.

### Connecting Discord, OBS, Zoom, or a game

1. Open the voice or audio settings of the app.
2. Choose **CABLE Output (VB-Audio Virtual Cable)** as the input / microphone device.
3. In Discord, turn off **Noise Suppression** and **Echo** if your soundpad clips are being cut off or processed strangely.
4. In PulsePad, keep **On Air** pointed at `CABLE Input (VB-Audio Virtual Cable)` and **Monitor** pointed at your real headphones or speakers.

## Using PulsePad

### Studio

- **Add sound** opens the native Windows file dialog and immediately puts the imported files into your library and onto the first free pads.
- You can also **drag audio files from File Explorer** into the window. Dropping a file onto a specific pad assigns it to that pad (the previous sound on the pad is replaced; the old sound stays in the library).
- Click a pad to play it. By default, a second click stops it; this can be changed in **Settings → Controls**.
- **Hear yourself** temporarily adds your microphone to the monitor output. It is always off after a restart.
- **Using hotkeys in Roblox, Discord, or another app:** turn on **Global hotkeys** in the Studio footer (or **Settings → Controls**, or the button in the pad editor). While it is off, pad keys only work when the PulsePad window is focused. When global hotkeys are on, keys are captured system-wide, so plain number keys will not type in other apps — prefer `F`-keys, Numpad keys, or `Ctrl`/`Alt` combinations.
- The mixer has four strips: **MIC**, **PADS**, **MONITOR**, and **ON AIR**. Each has its own level, pan (MIC/PADS), mute button, meter, and the monitor strip has a microphone-monitoring shortcut.

### Library

The Library lists every imported or recorded sound. From the context menu or row actions you can preview, stop, assign to a pad, put on the first free pad, add to favorites, or delete the sound and its file.

Recording from the microphone saves a new clip to the library (up to 5 minutes). If there is a free pad, the recording is placed there automatically.

### Settings

- **Virtual microphone** — live signal-chain status, routing check, automatic or manual VB-CABLE installation, and the setup guide.
- **App colors** — 10 curated presets plus a custom color picker and HEX field. The chosen color is saved in your settings.
- **Voice processing** — enhanced noise gate with an adjustable threshold (−44 dB by default), compressor, auto-ducking, and broadcast limiter.
- **Controls** — global hotkeys, click-to-stop behavior, minimize to tray, stop-all shortcut, and smooth animations.
- **Interface & data** — clear all pads (sounds stay in the library) and open the sounds folder.

### Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `1` … `9`, `0`, `-`, `=` | Play pads 1–12 (out of the box) |
| `Esc` | Stop all sounds |
| Custom combinations, e.g. `F6` or `Ctrl + Alt + 1` | Assign per pad in the pad editor (click `…` on a pad) |
| Global hotkeys toggle | Studio footer, pad editor, or **Settings → Controls** |

Global hotkeys are captured system-wide, so number keys may interfere with typing in other apps. Prefer `F`-keys, Numpad keys, or combinations with `Ctrl` / `Alt` when the global mode is enabled.

## Data and privacy

PulsePad runs entirely on your computer. There is no telemetry, no account, and no bundled sound library.

| What | Where |
| --- | --- |
| Settings, pads, and library index | `%APPDATA%\PulsePad\pulsepad-state.json` |
| Imported and recorded audio files | `%APPDATA%\PulsePad\sounds\` |

The app only makes network requests when you ask it to download VB-CABLE or open the official VB-Audio page. Fonts and all interface assets are bundled locally.

## Building from source

**Prerequisites:** Windows 10/11 x64, Node.js 22 LTS (with npm), and Git.

```powershell
git clone https://github.com/vivivilka002/PulsePad.git
cd PulsePad
npm ci
npm start          # run in development
npm test           # smoke test: boots Electron in an isolated profile
npm run pack       # unpacked build in dist/win-unpacked
npm run dist       # portable executable in dist/
```

- `npm test` launches the real app with `PULSEPAD_TEST=1`, which disables the automatic VB-CABLE prompt and replaces the installer IPC handler with a safe stub. It checks that the Studio, Library, and Settings views render in English with no console errors.
- `npm run dist` produces `dist/PulsePad-1.0.0-portable.exe` with electron-builder. The first build downloads Electron and can take several minutes.

### Project structure

```text
PulsePad/
├─ main.js                 Electron main process: windows, tray, IPC, custom pulse:// protocol
├─ preload.js              Context-isolated bridge exposed as window.pulse
├─ installer.js            Downloads, extracts, and elevates the official VB-CABLE installer
├─ src/
│  ├─ index.html           Interface markup (English)
│  ├─ styles*.css          Base, mixer, views, and Metrolist-style theme layers
│  ├─ fonts/               Self-hosted Manrope and Unbounded fonts + OFL licenses
│  └─ js/
│     ├─ app.js            Boot, actions, auto-install flow, toasts
│     ├─ audio-engine.js   Web Audio graph, mixing, processing, metering
│     ├─ devices.js        Device discovery, routing, signal-chain diagnostics
│     ├─ mixer.js          Mixer strips and oscilloscope
│     ├─ pads-ui.js        Pad grid and context menus
│     ├─ library-ui.js     Library list, search, and filters
│     ├─ importer.js       Native file picker, path imports, decoding
│     ├─ recorder.js       Microphone recorder
│     ├─ modals.js         Virtual microphone guide and pad picker
│     ├─ pad-editor.js     Pad editor modal
│     ├─ settings-ui.js    Settings controls and diagnostics
│     ├─ theme.js          OKLCH palette generator and presets
│     ├─ state.js          Defaults, sanitizing, migration
│     ├─ hotkeys.js / hotkey-manager.js / dnd.js / overlays.js / util.js
├─ assets/                 App, tray, and installer icons
├─ scripts/make_icon.py    Rebuilds the icons with Pillow
├─ tests/smoke.mjs         Playwright smoke test
└─ docs/                   README screenshots
```

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Discord or OBS does not list the virtual microphone | Make sure `CABLE Output (VB-Audio Virtual Cable)` is enabled in Windows Sound settings, then restart the app. PulsePad sends audio to `CABLE Input`; other apps listen on `CABLE Output`. |
| Nobody hears my microphone or pads | The **Virtual microphone** chip should say the virtual microphone is live / **Active**, and the signal chain in Settings should end at `CABLE Input`. Check that *On Air* is not muted and the fader is up. |
| Echo or double voice | Set **On Air** to the virtual cable and **Monitor** to real headphones/speakers, never both to the same device. Turn **Hear yourself** off when you do not need it. |
| Soundpad clips are cut off in Discord | Disable Discord's **Noise Suppression** (Krisp), **Echo Cancellation**, and **Advanced Voice Activity** for the virtual microphone. |
| Virtual cable does not appear after installation | Restart PulsePad or Windows. Open the virtual microphone setup and click **Refresh**. PulsePad hides duplicate "(Communications)" device entries automatically. |
| Automatic installation fails | Check your internet connection or proxy, then use **Download manually** in the setup guide and install VB-CABLE yourself. After it finishes, click **Refresh**. |
| Global hotkeys do not trigger pads | Another app may already own the key. Pick `F`-keys, Numpad keys, or `Ctrl`/`Alt` combinations in the pad editor. Some exclusive-fullscreen games may also block global shortcuts. |
| Microphone access is blocked | Open **Windows Settings → Privacy & security → Microphone** and allow desktop apps to use the microphone, then click **Refresh** in PulsePad. |
| Windows shows a SmartScreen warning | The portable executable is unsigned. Choose **More info → Run anyway**, or build it yourself with `npm run dist`. |

## Credits

- **[VB-CABLE](https://vb-audio.com/Cable/)** by VB-Audio Software — virtual audio cable driver. PulsePad downloads the official archive from `vb-audio.com` when you choose to install it; no VB-Audio binaries are bundled in this repository.
- **Manrope** (The Manrope Project Authors) and **Unbounded** (The Unbounded Project Authors) — self-hosted fonts under the SIL Open Font License 1.1. License texts are in [`src/fonts/OFL-Manrope.txt`](src/fonts/OFL-Manrope.txt) and [`src/fonts/OFL-Unbounded.txt`](src/fonts/OFL-Unbounded.txt).
- **[Electron](https://www.electronjs.org/)**, **[electron-builder](https://www.electron.build/)**, and **[Playwright](https://playwright.dev/)** — application runtime and build/test tooling.

PulsePad is an independent project and is not affiliated with VB-Audio Software, Discord, OBS, Zoom, or any game publisher.

## Contributing

Issues and pull requests are welcome. Before opening a PR:

1. Keep the interface and documentation in English.
2. Run `npm test` and confirm the smoke test passes.
3. Do not commit `node_modules/`, `dist/`, or personal audio files.

## License

PulsePad is released under the [MIT License](LICENSE).
