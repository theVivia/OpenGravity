const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const appDir = path.resolve(__dirname, '..');
const extraArgs = process.argv.slice(2);

if (process.platform === 'win32') {
  const electronDist = path.join(appDir, 'node_modules', 'electron', 'dist');
  const customExe = path.join(electronDist, 'Hachimi.exe');
  const stockExe = path.join(electronDist, 'electron.exe');
  const shortcutScript = path.join(appDir, 'scripts', 'create-shortcuts.ps1');

  if (!fs.existsSync(customExe) && fs.existsSync(shortcutScript)) {
    spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', shortcutScript], {
      cwd: appDir,
      stdio: 'ignore',
      windowsHide: true
    });
  }

  const exe = fs.existsSync(customExe) ? customExe : stockExe;
  const res = spawnSync(exe, [appDir, ...extraArgs], { cwd: appDir, stdio: 'inherit' });
  process.exit(res.status ?? 0);
}

const electronBin = require('electron');
const res = spawnSync(electronBin, [appDir, ...extraArgs], { cwd: appDir, stdio: 'inherit' });
process.exit(res.status ?? 0);
