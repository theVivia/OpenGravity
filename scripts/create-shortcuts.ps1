param(
  [string]$AppDir = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path,
  [string]$AppUserModelId = "com.thevivia.hachimi"
)

$ErrorActionPreference = "Stop"

$electronExe = Join-Path $AppDir "node_modules\electron\dist\electron.exe"
$hachimiExe = Join-Path $AppDir "node_modules\electron\dist\Hachimi.exe"
$iconPath = Join-Path $AppDir "assets\icon.ico"
if (-not (Test-Path $electronExe)) { throw "Electron executable not found: $electronExe" }
if (-not (Test-Path $iconPath)) { throw "App icon not found: $iconPath" }

$code = @"
using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

public static class PeIconPatcher {
  private delegate bool EnumResNameProc(IntPtr hMod, IntPtr lpType, IntPtr lpName, IntPtr lParam);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern IntPtr LoadLibraryExW(string lpFileName, IntPtr hFile, uint dwFlags);

  [DllImport("kernel32.dll")]
  private static extern bool FreeLibrary(IntPtr hMod);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
  private static extern bool EnumResourceNamesW(IntPtr hMod, IntPtr lpszType, EnumResNameProc lpEnumFunc, IntPtr lParam);

  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  private static extern IntPtr BeginUpdateResourceW(string pFileName, bool bDeleteExistingResources);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool UpdateResourceW(IntPtr hUpdate, IntPtr lpType, IntPtr lpName, ushort wLanguage, byte[] lpData, uint cbData);

  [DllImport("kernel32.dll", SetLastError = true)]
  private static extern bool EndUpdateResourceW(IntPtr hUpdate, bool fDiscard);

  public static void PatchExeIcon(string exePath, string icoPath) {
    byte[] ico = File.ReadAllBytes(icoPath);
    if (ico.Length < 6) throw new InvalidDataException("Invalid ICO header");
    ushort reserved = BitConverter.ToUInt16(ico, 0);
    ushort typ = BitConverter.ToUInt16(ico, 2);
    ushort count = BitConverter.ToUInt16(ico, 4);
    if (reserved != 0 || typ != 1 || count == 0) throw new InvalidDataException("Unsupported ICO file");

    const ushort LANG_EN_US = 0x0409;
    IntPtr RT_ICON = (IntPtr)3;
    IntPtr RT_GROUP_ICON = (IntPtr)14;

    var existingIconIds = new System.Collections.Generic.List<IntPtr>();
    IntPtr hMod = LoadLibraryExW(exePath, IntPtr.Zero, 0x00000002);
    if (hMod != IntPtr.Zero) {
      try {
        EnumResourceNamesW(hMod, RT_ICON, (m, t, name, lp) => {
          existingIconIds.Add(name);
          return true;
        }, IntPtr.Zero);
      } finally {
        FreeLibrary(hMod);
      }
    }

    IntPtr hUpdate = BeginUpdateResourceW(exePath, false);
    if (hUpdate == IntPtr.Zero) throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
    bool committed = false;
    try {
      foreach (IntPtr oldId in existingIconIds) {
        if (oldId.ToInt64() > count) {
          UpdateResourceW(hUpdate, RT_ICON, oldId, LANG_EN_US, null, 0);
        }
      }

      byte[] grp = new byte[6 + count * 14];
      Buffer.BlockCopy(ico, 0, grp, 0, 6);

      for (int i = 0; i < count; i++) {
        int dirOff = 6 + i * 16;
        uint imgSize = BitConverter.ToUInt32(ico, dirOff + 8);
        uint imgOff = BitConverter.ToUInt32(ico, dirOff + 12);
        byte[] frame = new byte[imgSize];
        Buffer.BlockCopy(ico, (int)imgOff, frame, 0, (int)imgSize);
        if (!UpdateResourceW(hUpdate, RT_ICON, (IntPtr)(i + 1), LANG_EN_US, frame, imgSize)) {
          throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
        }

        int grpOff = 6 + i * 14;
        Buffer.BlockCopy(ico, dirOff, grp, grpOff, 12);
        ushort resId = (ushort)(i + 1);
        grp[grpOff + 12] = (byte)(resId & 0xFF);
        grp[grpOff + 13] = (byte)((resId >> 8) & 0xFF);
      }

      if (!UpdateResourceW(hUpdate, RT_GROUP_ICON, (IntPtr)1, LANG_EN_US, grp, (uint)grp.Length)) {
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      }
      if (!EndUpdateResourceW(hUpdate, false)) {
        throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error());
      }
      committed = true;
    } finally {
      if (!committed) EndUpdateResourceW(hUpdate, true);
    }
  }
}

public static class ShortcutHelper {
  [ComImport, Guid("00021401-0000-0000-C000-000000000046")]
  internal class ShellLink {}

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("000214F9-0000-0000-C000-000000000046")]
  internal interface IShellLinkW {
    void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszFile, int cchMaxPath, IntPtr pfd, int fFlags);
    void GetIDList(out IntPtr ppidl);
    void SetIDList(IntPtr pidl);
    void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszName, int cchMaxName);
    void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string pszName);
    void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszDir, int cchMaxPath);
    void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string pszDir);
    void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszArgs, int cchMaxPath);
    void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string pszArgs);
    void GetHotkey(out short pwHotkey);
    void SetHotkey(short wHotkey);
    void GetShowCmd(out int piShowCmd);
    void SetShowCmd(int iShowCmd);
    void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder pszIconPath, int cchIconPath, out int piIcon);
    void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string pszIconPath, int iIcon);
    void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string pszPathRel, int dwReserved);
    void Resolve(IntPtr hwnd, int fFlags);
    void SetPath([MarshalAs(UnmanagedType.LPWStr)] string pszFile);
  }

  [StructLayout(LayoutKind.Sequential, Pack = 4)]
  internal struct PROPERTYKEY {
    public Guid fmtid;
    public uint pid;
  }

  [StructLayout(LayoutKind.Explicit)]
  internal struct PROPVARIANT {
    [FieldOffset(0)] public ushort vt;
    [FieldOffset(8)] public IntPtr ptr;
    [FieldOffset(16)] public IntPtr pad;
  }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
  internal interface IPropertyStore {
    int GetCount(out uint cProps);
    int GetAt(uint iProp, out PROPERTYKEY pkey);
    int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
    int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
    int Commit();
  }

  [DllImport("shell32.dll")]
  private static extern void SHChangeNotify(uint wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

  private static void SetStringProp(IPropertyStore store, uint pid, string value) {
    var key = new PROPERTYKEY { fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"), pid = pid };
    var pv = new PROPVARIANT { vt = 31, ptr = Marshal.StringToCoTaskMemUni(value) };
    try {
      store.SetValue(ref key, ref pv);
    } finally {
      Marshal.FreeCoTaskMem(pv.ptr);
    }
  }

  public static void Create(string lnkPath, string target, string args, string workDir, string iconPath, string description, string appUserModelId, string relaunchCommand, string relaunchIconResource, string relaunchDisplayName) {
    var link = (IShellLinkW)new ShellLink();
    link.SetPath(target);
    link.SetArguments(args);
    link.SetWorkingDirectory(workDir);
    link.SetIconLocation(iconPath, 0);
    link.SetDescription(description);

    var store = (IPropertyStore)link;
    SetStringProp(store, 5, appUserModelId);
    SetStringProp(store, 2, relaunchCommand);
    SetStringProp(store, 3, relaunchIconResource);
    SetStringProp(store, 4, relaunchDisplayName);
    store.Commit();

    var file = (IPersistFile)link;
    file.Save(lnkPath, true);
  }

  public static void RefreshShellIcons() {
    SHChangeNotify(0x08000000, 0x0000, IntPtr.Zero, IntPtr.Zero);
  }
}
"@

Add-Type -TypeDefinition $code -Language CSharp

$needCopy = (-not (Test-Path $hachimiExe)) -or ((Get-Item $electronExe).LastWriteTimeUtc -gt (Get-Item $hachimiExe).LastWriteTimeUtc)
$needPatch = $needCopy -or ((Get-Item $iconPath).LastWriteTimeUtc -gt (Get-Item $hachimiExe).LastWriteTimeUtc)
if ($needPatch) {
  try {
    Copy-Item -Path $electronExe -Destination $hachimiExe -Force
    [PeIconPatcher]::PatchExeIcon($hachimiExe, $iconPath)
    Write-Output "PATCHED_EXE=$hachimiExe"
  } catch {
    Write-Warning ("Could not update locked Hachimi.exe: " + $_.Exception.Message)
  }
}

$launcherExe = if (Test-Path $hachimiExe) { $hachimiExe } else { $electronExe }

$startMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$desktopDir = [Environment]::GetFolderPath("Desktop")

$startMenuLnk = Join-Path $startMenuDir "Hachimi.lnk"
$desktopLnk = Join-Path $desktopDir "Hachimi.lnk"

$wshShell = New-Object -ComObject WScript.Shell
$appDirNorm = $AppDir.TrimEnd('\', '/')
Get-ChildItem -Path $startMenuDir -Filter "*.lnk" -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
  if ($_.FullName -ieq $startMenuLnk) { return }
  $sc = $null
  try { $sc = $wshShell.CreateShortcut($_.FullName) } catch {}
  if (-not $sc) { return }
  $target = $sc.TargetPath
  if (-not $target) { return }
  $pointsToElectron = $target -ieq $electronExe
  $isRepoElectronLnk = ($_.Name -ieq "Electron.lnk") -and ($target.StartsWith($appDirNorm + "\", [System.StringComparison]::OrdinalIgnoreCase))
  if ($pointsToElectron -or $isRepoElectronLnk) {
    Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue
    if (-not (Test-Path -LiteralPath $_.FullName)) {
      Write-Output ("REMOVED_STALE_LNK=" + $_.FullName)
    }
  }
}

$quotedArgs = "`"$AppDir`""
$relaunchCmd = "`"$launcherExe`" $quotedArgs"
$relaunchIcon = "$iconPath,0"
$relaunchName = "Hachimi"
$desc = "Hachimi (OpenGravity) — Antigravity ACP Desktop Workbench"

[ShortcutHelper]::Create($startMenuLnk, $launcherExe, $quotedArgs, $AppDir, $iconPath, $desc, $AppUserModelId, $relaunchCmd, $relaunchIcon, $relaunchName)
[ShortcutHelper]::Create($desktopLnk, $launcherExe, $quotedArgs, $AppDir, $iconPath, $desc, $AppUserModelId, $relaunchCmd, $relaunchIcon, $relaunchName)
[ShortcutHelper]::RefreshShellIcons()

Write-Output "LAUNCHER_EXE=$launcherExe"
Write-Output "START_MENU_LNK=$startMenuLnk"
Write-Output "DESKTOP_LNK=$desktopLnk"
