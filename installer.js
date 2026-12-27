/* Automatic VB-CABLE installer: downloads the official archive from vb-audio.com,
   extracts it and runs a silent install with administrator rights. */

const fs = require('node:fs');
const fsp = fs.promises;
const os = require('node:os');
const path = require('node:path');
const https = require('node:https');
const { execFile } = require('node:child_process');

// Official VB-Audio builds (newest first). If one CDN file is unavailable, try the next one.
const CABLE_URLS = [
  'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack46.zip',
  'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack45.zip',
  'https://download.vb-audio.com/Download_CABLE/VBCABLE_Driver_Pack43.zip',
];

function runFile(file, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { windowsHide: true, ...options }, (error, stdout, stderr) => {
      if (error) {
        error.stdout = stdout;
        error.stderr = stderr;
        reject(error);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

function downloadFile(url, destPath, redirects = 0) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'PulsePad' }, timeout: 45000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects >= 5) return reject(new Error('Too many redirects'));
        const next = new URL(res.headers.location, url).toString();
        return resolve(downloadFile(next, destPath, redirects + 1));
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const file = fs.createWriteStream(destPath);
      res.pipe(file);
      file.on('finish', () => file.close(() => resolve(true)));
      file.on('error', (err) => { res.destroy(); reject(err); });
    });
    req.on('timeout', () => req.destroy(new Error('Download timed out')));
    req.on('error', reject);
  });
}

async function downloadAndExtract(workDir) {
  const zipPath = path.join(workDir, 'vbcable.zip');
  const extractDir = path.join(workDir, 'extracted');
  await fsp.mkdir(extractDir, { recursive: true });

  let lastError = null;
  let downloaded = false;
  for (const url of CABLE_URLS) {
    try {
      await downloadFile(url, zipPath);
      const st = await fsp.stat(zipPath);
      if (st.size < 100000) throw new Error('Downloaded archive is too small');
      downloaded = true;
      break;
    } catch (error) {
      lastError = error;
    }
  }
  if (!downloaded) throw lastError || new Error('Could not download VB-CABLE');

  const ps = `Expand-Archive -LiteralPath '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractDir.replace(/'/g, "''")}' -Force`;
  await runFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', ps]);

  const entries = await fsp.readdir(extractDir, { recursive: true });
  const lower = (e) => String(e).toLowerCase();
  const setupRel = entries.find((e) => lower(e).endsWith('vbcable_setup_x64.exe'))
    || entries.find((e) => lower(e).endsWith('vbcable_setup.exe'));
  if (!setupRel) throw new Error('VB-CABLE installer was not found in the archive');
  return path.join(extractDir, setupRel);
}

function runElevatedInstaller(setupExePath) {
  const workDir = path.dirname(setupExePath);
  const scriptPath = path.join(workDir, 'pulsepad-install.ps1');
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const script = [
    "$ErrorActionPreference = 'Stop'",
    `$p = Start-Process -FilePath ${q(setupExePath)} -ArgumentList '-i','-h' -WorkingDirectory ${q(workDir)} -Verb RunAs -Wait -PassThru`,
    'if ($p.ExitCode -ne 0) { exit $p.ExitCode }',
    // Try to surface the new audio endpoints without a full reboot.
    'try { pnputil /scan-devices | Out-Null } catch {}',
    "try { Restart-Service -Name 'AudioEndpointBuilder' -Force -ErrorAction SilentlyContinue } catch {}",
    'exit 0',
  ].join('\r\n');
  fs.writeFileSync(scriptPath, '\ufeff' + script, 'utf8');

  return runFile('powershell.exe', [
    '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath,
  ], { windowsVerbatimArguments: false }).catch((error) => {
    const detail = String(error.stderr || error.stdout || error.message || '').trim();
    if (/cancel|отмен|1223/i.test(detail)) { // also match the Russian Windows UAC cancellation message
      throw new Error('Installation was cancelled by the user (Windows administrator prompt)');
    }
    const line = detail.split(/\r?\n/).find((l) => l.trim()) || 'unknown installer error';
    throw new Error(`VB-CABLE installer failed: ${line.trim().slice(0, 240)}`);
  });
}

async function installVBCable() {
  const workDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'pulsepad-cable-'));
  try {
    const setupPath = await downloadAndExtract(workDir);
    await runElevatedInstaller(setupPath);
    return { ok: true };
  } finally {
    try { await fsp.rm(workDir, { recursive: true, force: true }); } catch { /* ignore */ }
  }
}

module.exports = { installVBCable, downloadAndExtract };
