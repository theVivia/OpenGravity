const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { promisify } = require('node:util');

const execFileAsync = promisify(execFile);
const ROOT = path.resolve(__dirname, '..');
const ICO_PATH = path.join(ROOT, 'assets', 'icon.ico');
const MAIN_PATH = path.join(ROOT, 'main.cjs');

test('assets/icon.ico contains valid Windows DIB frames (16..128) and 256px PNG frame', () => {
  assert.equal(fs.existsSync(ICO_PATH), true, 'assets/icon.ico must exist');
  const buf = fs.readFileSync(ICO_PATH);
  assert.ok(buf.length > 10000, 'assets/icon.ico must not be empty');

  const reserved = buf.readUInt16LE(0);
  const type = buf.readUInt16LE(2);
  const count = buf.readUInt16LE(4);
  assert.equal(reserved, 0);
  assert.equal(type, 1);
  assert.ok(count >= 7, `expected at least 7 frames, got ${count}`);

  const seenSizes = new Map();
  for (let i = 0; i < count; i++) {
    const dirOff = 6 + i * 16;
    const width = buf.readUInt8(dirOff) || 256;
    const height = buf.readUInt8(dirOff + 1) || 256;
    const size = buf.readUInt32LE(dirOff + 8);
    const offset = buf.readUInt32LE(dirOff + 12);
    assert.equal(width, height, `frame ${i} must be square`);
    assert.ok(offset + size <= buf.length, `frame ${i} exceeds ICO bounds`);

    const chunk = buf.subarray(offset, offset + size);
    const isPng = chunk.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]));
    if (width === 256) {
      assert.equal(isPng, true, '256x256 frame must be PNG');
    } else {
      assert.equal(isPng, false, `${width}x${height} frame must be Win32 DIB/BMP, not PNG`);
      const biSize = chunk.readUInt32LE(0);
      const biWidth = chunk.readInt32LE(4);
      const biHeight = chunk.readInt32LE(8);
      const biPlanes = chunk.readUInt16LE(12);
      const biBitCount = chunk.readUInt16LE(14);
      const biCompression = chunk.readUInt32LE(16);
      assert.equal(biSize, 40);
      assert.equal(biWidth, width);
      assert.equal(biHeight, height * 2);
      assert.equal(biPlanes, 1);
      assert.equal(biBitCount, 32);
      assert.equal(biCompression, 0);

      const xorBytes = width * height * 4;
      const andStride = Math.floor((width + 31) / 32) * 4;
      const andBytes = andStride * height;
      assert.equal(size, 40 + xorBytes + andBytes);

      let nonZeroAlpha = 0;
      for (let p = 3; p < xorBytes; p += 4) {
        if (chunk[40 + p] > 0) nonZeroAlpha++;
      }
      assert.ok(nonZeroAlpha > (width * height) / 4, `frame ${width}x${height} has mostly blank alpha`);
    }
    seenSizes.set(width, isPng ? 'png' : 'dib');
  }

  for (const required of [16, 24, 32, 48, 64, 128]) {
    assert.equal(seenSizes.get(required), 'dib', `missing ${required}x${required} DIB frame`);
  }
  assert.equal(seenSizes.get(256), 'png', 'missing 256x256 PNG frame');
});

test('main.cjs guards BrowserWindow icon and Windows AppDetails across show/restore', () => {
  const src = fs.readFileSync(MAIN_PATH, 'utf8');
  assert.match(src, /APP_USER_MODEL_ID\s*=\s*['"]com\.thevivia\.hachimi['"]/);
  assert.match(src, /function applyWindowIdentity\(/);
  assert.match(src, /function getWindowsLauncherExe\(/);
  assert.match(src, /Hachimi\.exe/);
  assert.match(src, /--hachimi-handed-off/);
  assert.match(src, /setAppDetails\s*\(/);
  assert.match(src, /appIconPath\s*:\s*appIcon/);
  assert.match(src, /relaunchCommand\s*:/);
  assert.match(src, /relaunchDisplayName\s*:\s*['"]Hachimi['"]/);
  assert.match(src, /window\.show\(\);\s*[\r\n]+\s*applyWindowIdentity\(window\)/);
  assert.match(src, /window\.on\(\s*['"]show['"]/);
  assert.match(src, /window\.on\(\s*['"]restore['"]/);
});

test('Windows Electron BrowserWindow exposes non-zero WM_GETICON handles and AppDetails IPropertyStore', {
  skip: process.platform !== 'win32',
  timeout: 15000
}, async (t) => {
  const electronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  assert.equal(fs.existsSync(electronExe), true, 'local electron.exe must exist');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hachimi-icon-test-'));
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

  const psScriptPath = path.join(tmpDir, 'probe_hwnd.ps1');
  const jsScriptPath = path.join(tmpDir, 'probe_win.cjs');

  fs.writeFileSync(psScriptPath, [
    'param([long]$hwnd)',
    'Add-Type @"',
    'using System;',
    'using System.Runtime.InteropServices;',
    'public class HachimiIconRegression {',
    '  [DllImport("user32.dll")] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);',
    '  [StructLayout(LayoutKind.Sequential, Pack = 4)] public struct PROPERTYKEY { public Guid fmtid; public uint pid; }',
    '  [StructLayout(LayoutKind.Explicit)] public struct PROPVARIANT { [FieldOffset(0)] public ushort vt; [FieldOffset(8)] public IntPtr ptr; [FieldOffset(16)] public IntPtr pad; }',
    '  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]',
    '  internal interface IPropertyStore {',
    '    int GetCount(out uint cProps);',
    '    int GetAt(uint iProp, out PROPERTYKEY pkey);',
    '    int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);',
    '    int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);',
    '    int Commit();',
    '  }',
    '  [DllImport("shell32.dll")] static extern int SHGetPropertyStoreForWindow(IntPtr hwnd, ref Guid riid, out IPropertyStore ppv);',
    '  public static string Inspect(long h) {',
    '    IntPtr hw = new IntPtr(h);',
    '    long big = SendMessage(hw, 0x007F, (IntPtr)1, IntPtr.Zero).ToInt64();',
    '    long sm  = SendMessage(hw, 0x007F, (IntPtr)0, IntPtr.Zero).ToInt64();',
    '    Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");',
    '    IPropertyStore store;',
    '    int hr = SHGetPropertyStoreForWindow(hw, ref iid, out store);',
    '    string appId = "", iconRes = "", disp = "", cmd = "";',
    '    if (hr == 0 && store != null) {',
    '      Guid fg = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3");',
    '      PROPERTYKEY k;',
    '      PROPVARIANT pv;',
    '      k = new PROPERTYKEY { fmtid = fg, pid = 5 }; store.GetValue(ref k, out pv); if (pv.vt == 31) appId = Marshal.PtrToStringUni(pv.ptr);',
    '      k = new PROPERTYKEY { fmtid = fg, pid = 3 }; store.GetValue(ref k, out pv); if (pv.vt == 31) iconRes = Marshal.PtrToStringUni(pv.ptr);',
    '      k = new PROPERTYKEY { fmtid = fg, pid = 4 }; store.GetValue(ref k, out pv); if (pv.vt == 31) disp = Marshal.PtrToStringUni(pv.ptr);',
    '      k = new PROPERTYKEY { fmtid = fg, pid = 2 }; store.GetValue(ref k, out pv); if (pv.vt == 31) cmd = Marshal.PtrToStringUni(pv.ptr);',
    '    }',
    '    return string.Join("|", new[] { big.ToString(), sm.ToString(), hr.ToString(), appId, iconRes, disp, cmd });',
    '  }',
    '}',
    '"@',
    '[HachimiIconRegression]::Inspect($hwnd)'
  ].join('\r\n'), 'utf8');

  fs.writeFileSync(jsScriptPath, `
    const { app, BrowserWindow } = require('electron');
    const { execFile } = require('node:child_process');
    const path = require('node:path');
    app.setAppUserModelId('com.thevivia.hachimi.test');
    app.setPath('userData', ${JSON.stringify(path.join(tmpDir, 'ud'))});
    app.whenReady().then(() => {
      const ico = ${JSON.stringify(ICO_PATH)};
      const win = new BrowserWindow({ show: false, frame: false, icon: ico });
      win.setIcon(ico);
      win.setAppDetails({
        appId: 'com.thevivia.hachimi.test',
        appIconPath: ico,
        appIconIndex: 0,
        relaunchCommand: '"' + process.execPath + '" "' + ${JSON.stringify(ROOT)} + '"',
        relaunchDisplayName: 'Hachimi'
      });
      const hwnd = win.getNativeWindowHandle().readBigUInt64LE(0).toString();
      execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', ${JSON.stringify(psScriptPath)}, '-hwnd', hwnd], { encoding: 'utf8' }, (err, stdout, stderr) => {
        if (err) { console.error(stderr || err.message); win.destroy(); app.exit(1); return; }
        console.log('PROBE:' + stdout.trim());
        win.destroy();
        app.exit(0);
      });
    });
  `, 'utf8');

  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const { stdout } = await execFileAsync(electronExe, [jsScriptPath], { encoding: 'utf8', env });
  const line = stdout.split(/\r?\n/).find((l) => l.startsWith('PROBE:'));
  assert.ok(line, `missing probe output: ${stdout}`);
  const [bigStr, smStr, hrStr, appId, iconRes, disp, cmd] = line.slice('PROBE:'.length).split('|');
  assert.notEqual(BigInt(bigStr), 0n, 'WM_GETICON ICON_BIG must be non-zero');
  assert.notEqual(BigInt(smStr), 0n, 'WM_GETICON ICON_SMALL must be non-zero');
  assert.equal(hrStr, '0', 'SHGetPropertyStoreForWindow must succeed');
  assert.equal(appId, 'com.thevivia.hachimi.test');
  assert.ok(iconRes.toLowerCase().endsWith(path.join('assets', 'icon.ico,0').toLowerCase()), `unexpected iconRes: ${iconRes}`);
  assert.equal(disp, 'Hachimi');
  assert.ok(cmd.includes('Hachimi'), `unexpected relaunchCommand: ${cmd}`);
});

test('Windows Hachimi.exe launcher has embedded Hachimi PE icon resources', {
  skip: process.platform !== 'win32',
  timeout: 15000
}, async () => {
  const hachimiExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'Hachimi.exe');
  assert.equal(fs.existsSync(hachimiExe), true, 'node_modules/electron/dist/Hachimi.exe must exist');
  const ps = [
    'Add-Type -AssemblyName System.Drawing',
    'Add-Type -ReferencedAssemblies System.Drawing @"',
    'using System;',
    'using System.Drawing;',
    'using System.Runtime.InteropServices;',
    'public class ExeIconChk {',
    '  [DllImport("shell32.dll", CharSet=CharSet.Unicode)] static extern int ExtractIconEx(string lpszFile, int nIconIndex, IntPtr[] phiconLarge, IntPtr[] phiconSmall, int nIcons);',
    '  [DllImport("user32.dll")] static extern bool DestroyIcon(IntPtr hIcon);',
    '  public static string Verify(string exe) {',
    '    IntPtr[] large = new IntPtr[1];',
    '    int count = ExtractIconEx(exe, 0, large, null, 1);',
    '    if (count <= 0 || large[0] == IntPtr.Zero) return "0|0";',
    '    using (var ico = Icon.FromHandle(large[0]))',
    '    using (var bmp = ico.ToBitmap()) {',
    '      int nz = 0;',
    '      int purple = 0;',
    '      for (int y=0; y<bmp.Height; y++) for (int x=0; x<bmp.Width; x++) {',
    '        var c = bmp.GetPixel(x, y);',
    '        if (c.A > 10) nz++;',
    '        if (c.A > 80 && c.R > 60 && c.B > 100) purple++;',
    '      }',
    '      DestroyIcon(large[0]);',
    '      return count + "|" + nz + "|" + purple;',
    '    }',
    '  }',
    '}',
    '"@',
    `[ExeIconChk]::Verify('${hachimiExe.replace(/'/g, "''")}')`
  ].join('\r\n');
  const { stdout } = await execFileAsync('powershell', ['-NoProfile', '-Command', ps], { encoding: 'utf8' });
  const parts = stdout.trim().split('|').map(Number);
  assert.ok(parts[0] >= 1, `expected embedded icon in Hachimi.exe, got ${stdout}`);
  assert.ok(parts[1] > 200, `expected non-transparent pixels > 200, got ${parts[1]}`);
  assert.ok(parts[2] > 50, `expected Hachimi purple tones in embedded icon, got ${parts[2]}`);
});

test('Windows Start Menu has Hachimi.lnk and no conflicting Electron.lnk pointing to local electron.exe', {
  skip: process.platform !== 'win32',
  timeout: 15000
}, async () => {
  const startMenuPrograms = path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  const hachimiLnk = path.join(startMenuPrograms, 'Hachimi.lnk');
  const electronLnk = path.join(startMenuPrograms, 'Electron.lnk');
  const localElectronExe = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe');
  assert.equal(fs.existsSync(hachimiLnk), true, 'Start Menu Hachimi.lnk must exist');
  if (fs.existsSync(electronLnk)) {
    const { stdout } = await execFileAsync('powershell', [
      '-NoProfile',
      '-Command',
      `(New-Object -ComObject WScript.Shell).CreateShortcut('${electronLnk.replace(/'/g, "''")}').TargetPath`
    ], { encoding: 'utf8' });
    assert.notEqual(
      stdout.trim().toLowerCase(),
      localElectronExe.toLowerCase(),
      'Start Menu Electron.lnk must not hijack local electron.exe'
    );
  }
});
