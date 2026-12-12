import * as A from './src/analysis.js';
const sr = 44100;
let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(2 * Math.PI * rnd());

function synth({ nps, secs, f0 = 220, jitter = 0, ampSd = 0, altDb = 0, drop = 0 }) {
  const x = new Float32Array(Math.floor(sr * (secs + 1)));
  let t = 0.5, k = 0;
  while (t < secs + 0.5) {
    t += (1 / nps) * (1 + jitter * gauss());
    k++;
    if (rnd() < drop) continue;
    const db = ampSd * gauss() + (k % 2 ? 0 : altDb);
    const amp = 0.3 * Math.pow(10, db / 20);
    const s0 = Math.floor(t * sr);
    for (let i = 0; i < sr * 0.3 && s0 + i < x.length; i++) {
      const tt = i / sr;
      const env = Math.exp(-tt * 12) * Math.min(1, i / 20);
      let v = 0;
      for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * f0 * h * tt) / h;
      v += (i < 60 ? gauss() * 0.8 : 0);
      x[s0 + i] += amp * env * v;
    }
  }
  return x;
}
function run(label, opts) {
  const r = A.analyze(synth(opts), sr);
  console.log(`\n== ${label}`);
  if (!r.ok) return console.log('FAIL', r);
  console.log(`notes=${r.noteCount} nps=${r.nps.toFixed(2)} timingCv=${r.timingCv.toFixed(1)}% ampSd=${r.ampSd.toFixed(1)}dB altDiff=${r.altDiff.toFixed(1)} swing=${r.swingPct.toFixed(1)} drift=${r.driftPct.toFixed(1)} missed=${r.missed.length} total=${r.total} pitch=${r.pitch && r.pitch.info.name}`);
  return r;
}
run('good (12nps, 3% jitter)', { nps: 12, secs: 6, jitter: 0.03, ampSd: 0.8 });
run('bad timing (12nps, 20% jitter)', { nps: 12, secs: 6, jitter: 0.2, ampSd: 0.8 });
run('bad volume (12nps, 5dB sd, up weak 4dB)', { nps: 12, secs: 6, jitter: 0.03, ampSd: 4, altDb: 4 });
run('dropped notes (8nps, 8% drop)', { nps: 8, secs: 6, jitter: 0.03, ampSd: 1, drop: 0.08 });
run('fast (16nps)', { nps: 16, secs: 5, jitter: 0.03, ampSd: 1 });
const p = A.detectPitch(Float32Array.from({ length: 2048 }, (_, i) => 0.3 * Math.sin(2 * Math.PI * 329.63 * i / sr)), sr);
console.log('\npitch 329.63 ->', p && p.toFixed(2), A.noteInfo(p));
console.log('silence ->', JSON.stringify(A.analyze(new Float32Array(sr * 3), sr)).slice(0, 80));
