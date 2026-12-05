const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');

class AcpClient extends EventEmitter {
  constructor(executable, args, cwd, extraEnv = {}) {
    super();
    this.nextId = 0;
    this.pending = new Map();
    this.permissions = new Map();
    this.stderrLines = [];
    this.process = spawn(executable, args, {
      cwd,
      windowsHide: true,
      env: { ...process.env, ...extraEnv },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    this.lines = createInterface({ input: this.process.stdout });
    this.lines.on('line', (line) => this.receive(line));
    this.stderrLinesReader = createInterface({ input: this.process.stderr });
    this.stderrLinesReader.on('line', (line) => {
      const trimmed = String(line || '').trim();
      if (!trimmed) return;
      this.stderrLines.push(trimmed);
      if (this.stderrLines.length > 40) this.stderrLines.shift();
    });
    this.process.on('error', (error) => this.end(error));
    this.process.stdin.on('error', (error) => this.end(error));
    this.process.on('exit', (code) => this.end(new Error(`ACP 已退出（${code ?? '终止'}）`)));
  }

  getRecentStderr(limit = 25) {
    return this.stderrLines.slice(-limit);
  }

  send(message) {
    if (this.closed) throw new Error('ACP 已断开');
    this.process.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
  }

  request(method, params, timeout = 30000) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = timeout && setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`ACP 请求超时：${method}`));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.send({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  initialize() {
    return this.request('initialize', {
      protocolVersion: 1,
      clientCapabilities: {},
      clientInfo: { name: 'hachimi', title: 'Hachimi', version: '0.1.0' }
    });
  }

  receive(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== 'object') return;
    const { id, method, params, result, error } = message;
    if (!method) {
      const request = this.pending.get(id);
      if (!request) return;
      clearTimeout(request.timer);
      this.pending.delete(id);
      if (error) request.reject(Object.assign(new Error(error.message), { code: error.code }));
      else request.resolve(result);
      return;
    }
    if (method === 'session/update' && id === undefined) {
      this.emit('update', params);
    } else if (method === 'session/request_permission' && id !== undefined) {
      this.permissions.set(id, params?.options ?? []);
      this.emit('permission', { id, ...params });
    } else if (method === '$/cancel_request' && this.permissions.has(params?.requestId)) {
      this.decide(params.requestId, null);
    } else if (id !== undefined && !this.closed) {
      this.send({ id, error: { code: -32601, message: 'Client method not supported' } });
    }
  }

  decide(id, optionId) {
    const options = this.permissions.get(id);
    if (!options) return;
    if (optionId !== null && !options.some((option) => option.optionId === optionId)) {
      throw new Error('该审批选项已失效');
    }
    this.permissions.delete(id);
    const outcome = optionId === null ? { outcome: 'cancelled' } : { outcome: 'selected', optionId };
    this.send({ id, result: { outcome } });
    this.emit('permissionClosed', id);
  }

  cancel(sessionId) {
    this.send({ method: 'session/cancel', params: { sessionId } });
    for (const id of this.permissions.keys()) this.decide(id, null);
  }

  end(error) {
    if (this.closed) return;
    this.closed = true;
    this.lines.close();
    for (const request of this.pending.values()) {
      clearTimeout(request.timer);
      request.reject(error);
    }
    this.pending.clear();
    this.permissions.clear();
    this.emit('closed', error.message);
  }

  close() {
    this.end(new Error('ACP 已关闭'));
    this.process.kill();
  }
}

function choices(config) {
  return (config.options ?? []).flatMap((item) => item.options ?? [item]);
}

module.exports = { AcpClient, choices };
