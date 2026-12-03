const { spawn } = require('node:child_process');

class WorkspaceTerminal {
  constructor(onEvent) {
    this.onEvent = onEvent;
    this.current = null;
  }

  run(command, cwd) {
    if (!cwd) throw new Error('请先选择工作区目录。');
    if (typeof command !== 'string' || !command.trim()) throw new Error('请输入要执行的命令。');
    if (this.current) throw new Error('当前有命令正在运行，请先停止。');

    const isWin = process.platform === 'win32';
    const shell = isWin ? 'powershell.exe' : '/bin/bash';
    const args = isWin
      ? ['-NoLogo', '-NoProfile', '-Command', `[Console]::OutputEncoding=[System.Text.Encoding]::UTF8; ${command}`]
      : ['-lc', command];

    const proc = spawn(shell, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, FORCE_COLOR: '0', TERM: 'dumb' }
    });
    this.current = proc;

    return new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      let settled = false;
      const finish = (code, extraErr = '') => {
        if (settled) return;
        settled = true;
        if (this.current === proc) this.current = null;
        this.onEvent({ type: 'exit', code, ...(extraErr ? { error: extraErr } : {}) });
        resolve({ code, stdout, stderr: extraErr ? (stderr + '\n' + extraErr).trim() : stderr });
      };
      const append = (stream, chunk) => {
        const text = chunk.toString('utf8');
        if (stream === 'stdout') stdout += text;
        else stderr += text;
        this.onEvent({ type: 'data', stream, text });
      };
      proc.stdout.on('data', (chunk) => append('stdout', chunk));
      proc.stderr.on('data', (chunk) => append('stderr', chunk));
      proc.on('error', (error) => finish(-1, error.message));
      proc.on('close', (code) => finish(code ?? 0));
    });
  }

  kill() {
    if (!this.current) return false;
    const proc = this.current;
    const pid = proc.pid;
    try {
      if (process.platform === 'win32' && pid) {
        // Kill entire Windows process tree so child commands (node/npm/python) don't linger
        spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      } else {
        proc.kill('SIGTERM');
      }
    } catch {
      try { proc.kill(); } catch {}
    }
    this.current = null;
    return true;
  }
}

module.exports = { WorkspaceTerminal };
