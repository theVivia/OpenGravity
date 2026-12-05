const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fsp = require('node:fs/promises');
const { LocalStreamingAsr, resampleTo16k, cleanAsrText, appendSegment } = require('../speech.cjs');

test('speech helpers resample audio to 16kHz and merge CJK/English segments cleanly', () => {
  const src = new Float32Array(4800);
  for (let i = 0; i < src.length; i++) src[i] = Math.sin(i / 20);
  const resampled = resampleTo16k(src, 48000);
  assert.equal(resampled.length, 1600);
  assert.equal(cleanAsrText('你 好  world  测试'), '你好 world 测试');
  assert.equal(appendSegment('打开设置', '关闭鼠标高亮'), '打开设置，关闭鼠标高亮');
  assert.equal(appendSegment('fix bug in', 'main.cjs'), 'fix bug in main.cjs');
});

test('LocalStreamingAsr streams chunks, commits on endpoint, and flushes trailing audio', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'hachimi-speech-test-'));
  try {
    const modelDir = path.join(dir, 'models', 'paraformer-bilingual-zh-en-int8');
    await fsp.mkdir(modelDir, { recursive: true });
    for (const f of ['tokens.txt', 'encoder.int8.onnx', 'decoder.int8.onnx']) {
      await fsp.writeFile(path.join(modelDir, f), Buffer.alloc(2048, 1));
    }

    let step = 0;
    const mockSherpa = {
      version: '2.0.3-mock',
      OnlineRecognizer: class {
        createStream() {
          return { samples: 0, finished: false, acceptWaveform({ samples }) { this.samples += samples.length; }, inputFinished() { this.finished = true; } };
        }
        isReady(s) { return s.samples > 0; }
        decode(s) { s.samples = 0; step++; }
        getResult(s) {
          if (s.finished) return { text: '测试完成' };
          return { text: step === 1 ? '你好' : '你好世界' };
        }
        isEndpoint() { return step === 2; }
        reset() {}
      }
    };

    const asr = new LocalStreamingAsr(dir, { loader: () => mockSherpa });
    const st = await asr.getStatus();
    assert.equal(st.available, true);
    assert.equal(st.modelReady, true);

    await asr.startSession();
    const r1 = asr.feedSamples(new Float32Array(1600), 16000);
    assert.equal(r1.text, '你好');
    assert.equal(r1.isEndpoint, false);

    const r2 = asr.feedSamples(new Float32Array(1600), 16000);
    assert.equal(r2.isEndpoint, true);
    assert.equal(r2.committed, '你好世界');

    const fin = asr.finishSession();
    assert.equal(fin.text, '你好世界，测试完成');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});
