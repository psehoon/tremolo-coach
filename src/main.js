import * as A from './analysis.js';
const $ = id => document.getElementById(id);
let ctx, stream, node, chunks = [], recording = false, ring = new Float32Array(4096), ringPos = 0, t0 = 0, timerId, lastPitch = 0;
const MAX_SEC = 30;

const workletSrc = `class P extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(1024);this.n=0}
process(i){const c=i[0][0];if(!c)return true;for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===1024){this.port.postMessage(this.b.slice());this.n=0}}return true}}
registerProcessor('cap',P)`;

async function start() {
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1 } });
  ctx = new (window.AudioContext || window.webkitAudioContext)();
  await ctx.resume();
  const src = ctx.createMediaStreamSource(stream);
  const onChunk = f => {
    for (let i = 0; i < f.length; i++) { ring[ringPos] = f[i]; ringPos = (ringPos + 1) % ring.length; }
    let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * f[i];
    const rms = Math.sqrt(s / f.length);
    $('level').style.width = Math.min(100, Math.max(0, (20 * Math.log10(rms + 1e-6) + 60) / 50 * 100)) + '%';
    if (recording) chunks.push(f);
    const now = performance.now();
    if (now - lastPitch > 120) { lastPitch = now; updatePitch(); }
  };
  if (ctx.audioWorklet) {
    const url = URL.createObjectURL(new Blob([workletSrc], { type: 'application/javascript' }));
    await ctx.audioWorklet.addModule(url);
    node = new AudioWorkletNode(ctx, 'cap');
    node.port.onmessage = e => onChunk(e.data);
    src.connect(node);
  } else {
    node = ctx.createScriptProcessor(1024, 1, 1);
    node.onaudioprocess = e => onChunk(new Float32Array(e.inputBuffer.getChannelData(0)));
    src.connect(node);
  }
  node.connect(ctx.destination); // 일부 브라우저에서 처리 유지용 (출력은 무음)
}
// 무음 출력 보장: worklet은 출력 0, ScriptProcessor도 출력 버퍼 0

function updatePitch() {
  const n = 2048, buf = new Float32Array(n);
  for (let i = 0; i < n; i++) buf[i] = ring[(ringPos - n + i + ring.length) % ring.length];
  const f = A.detectPitch(buf, ctx.sampleRate), info = f && A.noteInfo(f);
  $('noteName').textContent = info ? info.name : '–';
  $('noteCents').textContent = info ? (info.cents > 0 ? '+' : '') + info.cents + ' cent' : '음 인식';
}

async function toggle() {
  if (!recording) {
    try { if (!ctx) await start(); else await ctx.resume(); }
    catch (e) { $('timer').textContent = '마이크 권한이 필요합니다 (' + e.name + ')'; return; }
    chunks = []; recording = true; t0 = performance.now();
    $('rec').textContent = '■ 정지 후 분석'; $('rec').classList.add('stop');
    timerId = setInterval(() => {
      const s = (performance.now() - t0) / 1000;
      $('timer').textContent = '녹음 중 ' + s.toFixed(1) + '초';
      if (s >= MAX_SEC) toggle();
    }, 100);
  } else {
    recording = false; clearInterval(timerId);
    $('rec').textContent = '● 다시 녹음'; $('rec').classList.remove('stop');
    finish();
  }
}

function finish() {
  const total = chunks.reduce((a, c) => a + c.length, 0), x = new Float32Array(total);
  let o = 0; chunks.forEach(c => { x.set(c, o); o += c.length; });
  const r = A.analyze(x, ctx.sampleRate);
  if (!r.ok) {
    $('timer').textContent = '연주가 충분히 인식되지 않았어요 (인식된 음 ' + r.noteCount + '개). 폰을 기타에 더 가까이 두고 5초 이상 연주해 보세요.';
    return;
  }
  $('timer').textContent = '분석 완료 · ' + r.duration.toFixed(1) + '초 구간';
  show(r);
}

function color(v) { return v >= 80 ? 'var(--good)' : v >= 60 ? 'var(--warn)' : 'var(--bad)'; }
function show(r) {
  $('result').classList.remove('hidden');
  $('total').textContent = r.total;
  $('ring').style.cssText = `border:8px solid ${color(r.total)};color:${color(r.total)}`;
  $('sSpeed').textContent = r.nps.toFixed(1);
  $('sBpm').textContent = Math.round(r.bpm16);
  $('sCount').textContent = r.noteCount;
  $('sTime').textContent = Math.round(r.timingScore);
  $('sAmp').textContent = Math.round(r.ampScore);
  $('sSd').textContent = r.ampSd.toFixed(1);
  $('fb').innerHTML = r.feedback.map(f => `<div class="fb ${f.level}"><b>${f.title}</b><p>${f.text}</p></div>`).join('');
  draw(r);
  const h = JSON.parse(localStorage.getItem('tremHist') || '[]'); h.push(r.total);
  localStorage.setItem('tremHist', JSON.stringify(h.slice(-20))); renderHist();
  $('result').scrollIntoView({ behavior: 'smooth' });
}
function renderHist() {
  const h = JSON.parse(localStorage.getItem('tremHist') || '[]');
  $('hist').innerHTML = h.map(v => `<div style="height:${v}%" title="${v}"></div>`).join('');
}

function draw(r) {
  const c = $('chart'), g = c.getContext('2d'), dpr = devicePixelRatio || 1;
  c.width = c.clientWidth * dpr; c.height = 150 * dpr; g.scale(dpr, dpr);
  const W = c.clientWidth, H = 150, n = r.notes.length;
  g.clearRect(0, 0, W, H);
  const dbs = r.notes.map(v => v.db), mx = Math.max(...dbs), mn = Math.min(...dbs, mx - 12);
  const bw = W / n;
  r.notes.forEach((nt, i) => {
    const h = Math.max(2, ((nt.db - mn) / (mx - mn + 1e-6)) * (H - 20));
    g.fillStyle = i % 2 ? '#5ab0ff' : '#ff8a3d';
    g.fillRect(i * bw + 0.5, H - h, Math.max(1, bw - 1), h);
  });
  g.strokeStyle = '#ffffff'; g.lineWidth = 1.5; g.beginPath();
  r.notes.forEach((nt, i) => {
    const y = H / 2 - Math.max(-0.5, Math.min(0.5, nt.dev)) * (H - 20);
    i ? g.lineTo(i * bw + bw / 2, y) : g.moveTo(i * bw + bw / 2, y);
  });
  g.stroke();
}
$('rec').onclick = toggle;
renderHist();
