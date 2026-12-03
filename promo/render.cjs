// OpenGravity promo renderer: drives promo.html frame-by-frame (deterministic window.seek(t))
// and pipes JPEG frames straight into ffmpeg together with a code-synthesized ambient soundtrack.
//
// Usage:
//   npx electron promo/render.cjs                       -> promo/OpenGravity-promo.mp4
//   npx electron promo/render.cjs --stills=2,6,12,17    -> promo/stills/*.png (quick preview)
//   npx electron promo/render.cjs --fps=60
'use strict';

const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const W = 1920;
const H = 1080;
const argv = process.argv.slice(1);
const arg = (name) => argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1];
const FPS = Number(arg('fps')) || 30;
const stills = arg('stills')?.split(',').map(Number).filter(Number.isFinite);
const outFile = path.join(__dirname, 'OpenGravity-promo.mp4');

app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.commandLine.appendSwitch('high-dpi-support', '1');

function soundtrack(duration) {
  // Am - F - C - G pad with soft octave shimmer and sub bass, 4s per chord.
  const chords = [
    [220.0, 261.63, 329.63],
    [174.61, 220.0, 261.63],
    [261.63, 329.63, 392.0],
    [196.0, 246.94, 293.66]
  ];
  const voice = (f) => `sin(2*PI*${f}*t)+0.3*sin(2*PI*${(f * 2).toFixed(2)}*t)`;
  const terms = chords
    .map((c, i) => {
      const body = c.map(voice).join('+');
      const sub = `0.9*sin(2*PI*${(c[0] / 2).toFixed(2)}*t)`;
      return `between(mod(t,16),${i * 4},${i * 4 + 3.999})*(${body}+${sub})`;
    })
    .join('+');
  const env = '(1-exp(-mod(t,4)*2.5))*(0.6+0.4*exp(-mod(t,4)*0.7))';
  const shimmer = '0.25*sin(2*PI*880*t)*pow(sin(PI*mod(t,0.5)/0.5),8)*between(mod(t,16),8,16)';
  const expr = `0.045*${env}*(${terms})+0.02*${shimmer}`;
  return `aevalsrc=${expr.replace(/,/g, '\\,')}:s=44100:d=${duration}`;
}

async function renderFrame(win, t) {
  await win.webContents.executeJavaScript(
    `window.seek(${t.toFixed(4)}); Promise.all([document.getElementById('pet').decode().catch(()=>{}), new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))]).then(() => true)`
  );
  return win.webContents.capturePage({ x: 0, y: 0, width: W, height: H });
}

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: W, height: H, useContentSize: true, show: false, frame: false,
    enableLargerThanScreen: true, backgroundColor: '#05040c',
    webPreferences: { sandbox: true, contextIsolation: true, backgroundThrottling: false }
  });
  win.setContentSize(W, H);
  await win.loadFile(path.join(__dirname, 'promo.html'));
  await win.webContents.executeJavaScript(
    `document.fonts.ready.then(() => Promise.all([...document.images].map(i => i.decode().catch(() => {})))).then(() => true)`
  );
  // Warm up every pet pose so pose switching never shows a blank frame
  await win.webContents.executeJavaScript(
    `Promise.all(['idle','thinking','writing','asking','happy'].map(p => { const i = new Image(); i.src = '../assets/crosspet/' + p + '.webp'; return i.decode().catch(() => {}); })).then(() => true)`
  );
  const duration = await win.webContents.executeJavaScript('window.PROMO_DURATION');

  if (stills?.length) {
    const dir = path.join(__dirname, 'stills');
    fs.mkdirSync(dir, { recursive: true });
    for (const t of stills) {
      await renderFrame(win, t);
      await renderFrame(win, t);
      const img = await renderFrame(win, t);
      const file = path.join(dir, `t${String(t).replace('.', '_')}.png`);
      fs.writeFileSync(file, img.resize({ width: 960, height: 540, quality: 'best' }).toPNG());
      console.log('still', file, img.getSize());
    }
    app.exit(0);
    return;
  }

  const total = Math.round(duration * FPS);
  const af = [
    'lowpass=f=3000',
    'aecho=0.8:0.55:90|180:0.28|0.16',
    'afade=t=in:d=1.2',
    `afade=t=out:st=${(duration - 2.4).toFixed(2)}:d=2.4`,
    'alimiter=limit=0.9'
  ].join(',');
  const ff = spawn('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(FPS), '-vcodec', 'mjpeg', '-i', '-',
    '-f', 'lavfi', '-i', soundtrack(duration),
    '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,format=yuv420p`,
    '-af', af,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
    '-c:a', 'aac', '-b:a', '160k',
    '-t', String(duration), '-movflags', '+faststart',
    outFile
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise((resolve, reject) => {
    ff.on('error', reject);
    ff.on('close', (code) => (code === 0 ? resolve() : reject(new Error('ffmpeg exited with ' + code))));
  });

  // Prime the hidden window swapchain before piping frames
  await renderFrame(win, 0);
  await renderFrame(win, 0);

  const started = Date.now();
  for (let i = 0; i < total; i++) {
    const img = await renderFrame(win, i / FPS);
    if (!ff.stdin.write(img.toJPEG(94))) await new Promise((r) => ff.stdin.once('drain', r));
    if (i % FPS === 0) console.log(`frame ${i}/${total} (${((Date.now() - started) / 1000).toFixed(1)}s)`);
  }
  ff.stdin.end();
  await done;
  console.log('DONE', outFile, `${((Date.now() - started) / 1000).toFixed(1)}s`);
  app.exit(0);
}).catch((err) => {
  console.error(err);
  app.exit(1);
});
