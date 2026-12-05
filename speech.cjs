const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { Readable } = require('node:stream');

const MODEL_ID = 'paraformer-bilingual-zh-en-int8';
const MODEL_REPO = 'csukuangfj/sherpa-onnx-streaming-paraformer-bilingual-zh-en';
const MODEL_FILES = Object.freeze([
  { name: 'tokens.txt', approxBytes: 85 * 1024 },
  { name: 'decoder.int8.onnx', approxBytes: 68 * 1024 * 1024 },
  { name: 'encoder.int8.onnx', approxBytes: 158 * 1024 * 1024 }
]);
const MODEL_MIRRORS = Object.freeze([
  `https://huggingface.co/${MODEL_REPO}/resolve/main/`,
  `https://hf-mirror.com/${MODEL_REPO}/resolve/main/`
]);

function resampleTo16k(samples, inputRate) {
  const src = samples instanceof Float32Array ? samples : new Float32Array(samples || 0);
  if (!src.length || !inputRate || inputRate === 16000) return src;
  const ratio = inputRate / 16000;
  const outLen = Math.max(1, Math.round(src.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const idx = Math.floor(pos);
    const frac = pos - idx;
    const a = src[Math.min(idx, src.length - 1)] || 0;
    const b = src[Math.min(idx + 1, src.length - 1)] || a;
    out[i] = a + (b - a) * frac;
  }
  return out;
}

function cleanAsrText(raw) {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .replace(/([\u4e00-\u9fff])\s+([\u4e00-\u9fff])/g, '$1$2')
    .trim();
}

function appendSegment(base, seg) {
  const a = cleanAsrText(base);
  const b = cleanAsrText(seg);
  if (!b) return a;
  if (!a) return b;
  const endsCjk = /[\u4e00-\u9fff]$/.test(a);
  const startsCjk = /^[\u4e00-\u9fff]/.test(b);
  if (endsCjk && startsCjk) return `${a}，${b}`;
  return `${a} ${b}`;
}

class LocalStreamingAsr {
  constructor(userDataDir, { loader = null } = {}) {
    this.userDataDir = userDataDir;
    this.modelDir = path.join(userDataDir, 'models', MODEL_ID);
    this.loader = loader || (() => require('sherpa-onnx-node'));
    this.sherpa = null;
    this.loadError = '';
    this.recognizer = null;
    this.stream = null;
    this.committedText = '';
    this.currentPartial = '';
    this.downloading = false;
    this.downloadAbort = null;
  }

  ensureLibrary() {
    if (this.sherpa) return this.sherpa;
    try {
      this.sherpa = this.loader();
      this.loadError = '';
      return this.sherpa;
    } catch (err) {
      this.loadError = err?.message || 'sherpa-onnx-node 加载失败';
      return null;
    }
  }

  async isModelReady() {
    for (const f of MODEL_FILES) {
      const full = path.join(this.modelDir, f.name);
      const st = await fsp.stat(full).catch(() => null);
      if (!st || !st.isFile() || st.size < 1024) return false;
    }
    return true;
  }

  async getStatus() {
    const lib = this.ensureLibrary();
    const modelReady = await this.isModelReady();
    let totalSize = 0;
    if (modelReady) {
      for (const f of MODEL_FILES) {
        const st = await fsp.stat(path.join(this.modelDir, f.name)).catch(() => null);
        if (st) totalSize += st.size;
      }
    }
    return {
      available: Boolean(lib),
      version: lib?.version || '',
      loadError: this.loadError,
      modelId: MODEL_ID,
      modelName: 'Paraformer 中英双语流式 (INT8)',
      modelReady,
      downloading: this.downloading,
      modelDir: this.modelDir,
      modelSizeBytes: totalSize,
      expectedBytes: MODEL_FILES.reduce((s, f) => s + f.approxBytes, 0),
      active: Boolean(this.stream)
    };
  }

  cancelDownload() {
    if (this.downloadAbort) {
      try { this.downloadAbort.abort(); } catch {}
      this.downloadAbort = null;
    }
  }

  async downloadModel(fetchFn, onProgress = () => {}) {
    if (this.downloading) throw new Error('模型正在下载中，请稍候');
    this.downloading = true;
    this.downloadAbort = new AbortController();
    const signal = this.downloadAbort.signal;
    await fsp.mkdir(this.modelDir, { recursive: true });

    const totalApprox = MODEL_FILES.reduce((sum, f) => sum + f.approxBytes, 0);
    let completedBase = 0;

    try {
      for (let idx = 0; idx < MODEL_FILES.length; idx++) {
        const file = MODEL_FILES[idx];
        const dest = path.join(this.modelDir, file.name);
        const existing = await fsp.stat(dest).catch(() => null);
        if (existing && existing.isFile() && existing.size >= Math.floor(file.approxBytes * 0.7)) {
          completedBase += existing.size;
          onProgress({
            file: file.name,
            fileIndex: idx + 1,
            fileCount: MODEL_FILES.length,
            receivedBytes: completedBase,
            totalBytes: Math.max(totalApprox, completedBase),
            percent: Math.min(99, Math.round((completedBase / Math.max(totalApprox, completedBase)) * 100))
          });
          continue;
        }

        const partPath = dest + '.part';
        let lastErr = null;
        let downloaded = false;

        for (const base of MODEL_MIRRORS) {
          const url = base + file.name;
          try {
            const res = await fetchFn(url, { redirect: 'follow', signal });
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const contentLength = Number(res.headers?.get?.('content-length')) || file.approxBytes;
            const outStream = fs.createWriteStream(partPath);
            let fileReceived = 0;
            let lastReport = 0;

            const body = res.body;
            if (!body) throw new Error('响应体为空');
            const nodeStream = typeof body.getReader === 'function' ? Readable.fromWeb(body) : body;

            await new Promise((resolve, reject) => {
              const onAbort = () => {
                outStream.destroy();
                reject(new Error('已取消下载'));
              };
              signal.addEventListener('abort', onAbort, { once: true });
              nodeStream.on('data', (chunk) => {
                fileReceived += chunk.length;
                const now = Date.now();
                if (now - lastReport >= 120) {
                  lastReport = now;
                  const overall = completedBase + fileReceived;
                  const denom = Math.max(totalApprox, overall + 1);
                  onProgress({
                    file: file.name,
                    fileIndex: idx + 1,
                    fileCount: MODEL_FILES.length,
                    fileReceived,
                    fileTotal: contentLength,
                    receivedBytes: overall,
                    totalBytes: denom,
                    percent: Math.min(99, Math.round((overall / denom) * 100))
                  });
                }
              });
              nodeStream.on('error', (err) => {
                signal.removeEventListener('abort', onAbort);
                outStream.destroy();
                reject(err);
              });
              outStream.on('error', (err) => {
                signal.removeEventListener('abort', onAbort);
                reject(err);
              });
              outStream.on('finish', () => {
                signal.removeEventListener('abort', onAbort);
                resolve();
              });
              nodeStream.pipe(outStream);
            });

            if (fileReceived < 1024) throw new Error(`文件 ${file.name} 下载不完整`);
            await fsp.rename(partPath, dest);
            completedBase += fileReceived;
            downloaded = true;
            break;
          } catch (err) {
            await fsp.unlink(partPath).catch(() => {});
            lastErr = err;
            if (signal.aborted) throw new Error('已取消下载');
          }
        }
        if (!downloaded) {
          throw new Error(`下载 ${file.name} 失败：${lastErr?.message || '请检查网络连接'}`);
        }
      }

      onProgress({
        file: '完成',
        fileIndex: MODEL_FILES.length,
        fileCount: MODEL_FILES.length,
        receivedBytes: completedBase,
        totalBytes: completedBase,
        percent: 100
      });
      return this.getStatus();
    } finally {
      this.downloading = false;
      this.downloadAbort = null;
    }
  }

  async ensureRecognizer() {
    if (this.recognizer) return this.recognizer;
    const sherpa = this.ensureLibrary();
    if (!sherpa) throw new Error(`本地语音引擎不可用：${this.loadError}`);
    if (!await this.isModelReady()) throw new Error('MODEL_NOT_DOWNLOADED');
    this.recognizer = new sherpa.OnlineRecognizer({
      featConfig: { sampleRate: 16000, featureDim: 80 },
      modelConfig: {
        paraformer: {
          encoder: path.join(this.modelDir, 'encoder.int8.onnx'),
          decoder: path.join(this.modelDir, 'decoder.int8.onnx')
        },
        tokens: path.join(this.modelDir, 'tokens.txt'),
        numThreads: 2,
        provider: 'cpu',
        debug: 0
      },
      decodingMethod: 'greedy_search',
      enableEndpoint: 1,
      rule1MinTrailingSilence: 2.2,
      rule2MinTrailingSilence: 1.0,
      rule3MinUtteranceLength: 20
    });
    return this.recognizer;
  }

  async startSession() {
    const recognizer = await this.ensureRecognizer();
    this.stream = recognizer.createStream();
    this.committedText = '';
    this.currentPartial = '';
    return { ok: true };
  }

  feedSamples(rawSamples, sampleRate = 16000) {
    if (!this.recognizer || !this.stream) {
      return { text: '', committed: this.committedText, partial: '', isEndpoint: false };
    }
    const samples = resampleTo16k(rawSamples, sampleRate);
    if (!samples.length) {
      return { text: appendSegment(this.committedText, this.currentPartial), committed: this.committedText, partial: this.currentPartial, isEndpoint: false };
    }
    this.stream.acceptWaveform({ samples, sampleRate: 16000 });
    while (this.recognizer.isReady(this.stream)) {
      this.recognizer.decode(this.stream);
    }
    const res = this.recognizer.getResult(this.stream);
    const partial = cleanAsrText(res?.text || '');
    const isEndpoint = Boolean(this.recognizer.isEndpoint(this.stream));
    if (isEndpoint) {
      if (partial) this.committedText = appendSegment(this.committedText, partial);
      this.currentPartial = '';
      this.recognizer.reset(this.stream);
    } else {
      this.currentPartial = partial;
    }
    const combined = appendSegment(this.committedText, this.currentPartial);
    return { text: combined, committed: this.committedText, partial: this.currentPartial, isEndpoint };
  }

  finishSession() {
    if (!this.recognizer || !this.stream) {
      const text = appendSegment(this.committedText, this.currentPartial);
      this.committedText = '';
      this.currentPartial = '';
      return { text };
    }
    try {
      // Pad 0.6s trailing silence so the final syllable flushes cleanly
      const tailPad = new Float32Array(16000 * 0.6);
      this.stream.acceptWaveform({ samples: tailPad, sampleRate: 16000 });
      this.stream.inputFinished();
      while (this.recognizer.isReady(this.stream)) {
        this.recognizer.decode(this.stream);
      }
      const finalPartial = cleanAsrText(this.recognizer.getResult(this.stream)?.text || '');
      if (finalPartial) this.committedText = appendSegment(this.committedText, finalPartial);
    } catch {}
    const text = cleanAsrText(this.committedText);
    this.stream = null;
    this.committedText = '';
    this.currentPartial = '';
    return { text };
  }

  cancelSession() {
    this.stream = null;
    this.committedText = '';
    this.currentPartial = '';
    return { ok: true };
  }

  async deleteModel() {
    this.cancelSession();
    this.recognizer = null;
    await fsp.rm(this.modelDir, { recursive: true, force: true }).catch(() => {});
    return this.getStatus();
  }
}

module.exports = {
  LocalStreamingAsr,
  MODEL_ID,
  MODEL_FILES,
  resampleTo16k,
  cleanAsrText,
  appendSegment
};
