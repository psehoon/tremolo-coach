/* 기타 트레몰로 분석 엔진 (브라우저/Node 공용) */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TremoloAnalysis = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

  function median(a) {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    const m = s.length >> 1;
    return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
  }
  const mean = a => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
  function std(a) {
    if (a.length < 2) return 0;
    const m = mean(a);
    return Math.sqrt(a.reduce((s, v) => s + (v - m) * (v - m), 0) / (a.length - 1));
  }
  function percentile(a, p) {
    if (!a.length) return 0;
    const s = a.slice().sort((x, y) => x - y);
    return s[Math.min(s.length - 1, Math.floor(p * s.length))];
  }
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  function noteInfo(freq) {
    if (!freq || freq <= 0) return null;
    const midiF = 69 + 12 * Math.log2(freq / 440);
    const midi = Math.round(midiF);
    return {
      name: NOTE_NAMES[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1),
      midi,
      cents: Math.round((midiF - midi) * 100),
    };
  }

  /* 자기상관 기반 피치 검출 (기타 80~1200Hz) */
  function detectPitch(buf, sr) {
    const n = buf.length;
    let rms = 0;
    for (let i = 0; i < n; i++) rms += buf[i] * buf[i];
    rms = Math.sqrt(rms / n);
    if (rms < 0.003) return null;
    const minLag = Math.floor(sr / 1200);
    const maxLag = Math.min(Math.floor(sr / 80), n >> 1);
    const nsdf = new Float32Array(maxLag + 2);
    for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
      let acf = 0, m = 0;
      for (let i = 0; i + lag < n; i++) {
        acf += buf[i] * buf[i + lag];
        m += buf[i] * buf[i] + buf[i + lag] * buf[i + lag];
      }
      nsdf[lag] = m > 0 ? (2 * acf) / m : 0;
    }
    // 첫 번째로 충분히 높은 피크를 선택 (옥타브 오류 방지)
    let best = -1, bestVal = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (nsdf[lag] > nsdf[lag - 1] && nsdf[lag] >= nsdf[lag + 1] && nsdf[lag] > bestVal) {
        bestVal = nsdf[lag];
      }
    }
    if (bestVal < 0.6) return null;
    for (let lag = minLag; lag <= maxLag; lag++) {
      if (nsdf[lag] > nsdf[lag - 1] && nsdf[lag] >= nsdf[lag + 1] && nsdf[lag] >= 0.9 * bestVal) {
        best = lag;
        break;
      }
    }
    if (best < 0) return null;
    const a = nsdf[best - 1], b = nsdf[best], c = nsdf[best + 1];
    const denom = a - 2 * b + c;
    const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    return sr / (best + shift);
  }

  /* 프레임 에너지(dB) */
  function envelopeDb(x, sr, hop) {
    const win = hop * 2;
    const nFrames = Math.max(0, Math.floor((x.length - win) / hop));
    const e = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
      let s = 0;
      const off = f * hop;
      for (let i = 0; i < win; i++) {
        const k = off + i;
        const y = x[k] - (k > 0 ? 0.95 * x[k - 1] : 0); // 프리엠퍼시스: 피킹 어택 강조
        s += y * y;
      }
      e[f] = 10 * Math.log10(s / win + 1e-12);
    }
    return e;
  }

  function detectOnsets(x, sr) {
    const hop = Math.max(32, Math.round(sr * 0.003));
    const e = envelopeDb(x, sr, hop);
    const n = e.length;
    if (n < 20) return { onsets: [], hop };
    let maxE = -Infinity;
    for (let i = 0; i < n; i++) if (e[i] > maxE) maxE = e[i];

    const d = new Float32Array(n);
    for (let i = 3; i < n; i++) {
      d[i] = Math.max(0, e[i] - Math.min(e[i - 1], e[i - 2], e[i - 3]));
    }
    const activeD = [];
    for (let i = 0; i < n; i++) if (e[i] > maxE - 30 && d[i] > 0) activeD.push(d[i]);
    const thr = Math.max(2, 0.4 * percentile(activeD, 0.9));
    const minGap = Math.round(0.045 / (hop / sr)); // 최대 약 22음/초

    const peaks = [];
    for (let i = 3; i < n - 1; i++) {
      if (d[i] < thr || e[i] < maxE - 30) continue;
      let isMax = true;
      const lo = Math.max(3, i - minGap), hi = Math.min(n - 1, i + minGap);
      for (let j = lo; j <= hi; j++) {
        if (d[j] > d[i] || (d[j] === d[i] && j < i)) { isMax = false; break; }
      }
      if (isMax) peaks.push(i);
    }

    const ampWin = Math.round(sr * 0.04);
    const onsets = peaks.map(i => {
      const start = Math.max(0, (i - 2) * hop);
      let pk = 0;
      for (let k = start; k < Math.min(x.length, start + ampWin); k++) {
        const v = Math.abs(x[k]);
        if (v > pk) pk = v;
      }
      return { t: (i * hop) / sr, sample: start, db: 20 * Math.log10(pk + 1e-9) };
    });
    return { onsets, hop };
  }

  /* 가장 길게 이어진 연주 구간 선택 */
  function longestRun(onsets) {
    if (onsets.length < 2) return onsets;
    const iois = [];
    for (let i = 1; i < onsets.length; i++) iois.push(onsets[i].t - onsets[i - 1].t);
    const m = median(iois);
    let best = [], cur = [onsets[0]];
    for (let i = 1; i < onsets.length; i++) {
      if (iois[i - 1] > 3.2 * m) {
        if (cur.length > best.length) best = cur;
        cur = [];
      }
      cur.push(onsets[i]);
    }
    if (cur.length > best.length) best = cur;
    return best;
  }

  function analyze(x, sr) {
    const { onsets: all } = detectOnsets(x, sr);
    let notes = longestRun(all);
    // 시작/끝의 불안정한 음 제거 (손 올리기/뮤트 구간)
    if (notes.length > 14) notes = notes.slice(2, notes.length - 1);
    if (notes.length < 8) {
      return { ok: false, noteCount: notes.length, reason: 'few' };
    }

    const iois = [];
    for (let i = 1; i < notes.length; i++) iois.push(notes[i].t - notes[i - 1].t);
    const medIoi = median(iois);
    const nps = 1 / medIoi;

    // 로컬 기준 간격(이동 중앙값)으로 속도 변화 허용
    const ref = iois.map((_, i) => {
      const lo = Math.max(0, i - 4), hi = Math.min(iois.length, i + 5);
      return median(iois.slice(lo, hi));
    });
    const dev = iois.map((v, i) => (v - ref[i]) / ref[i]);
    const missed = [], rushed = [];
    const goodDev = [];
    dev.forEach((v, i) => {
      if (v > 0.6) missed.push(i + 1);       // 음이 빠진 것처럼 긴 간격
      else if (v < -0.4) rushed.push(i + 1); // 너무 가까운 어택
      else goodDev.push(v);
    });
    const timingCv = std(goodDev) * 100; // %
    const timingScore = clamp(100 - (timingCv - 3) * 3.5 - missed.length * 3 - rushed.length * 2, 0, 100);

    // 짝/홀(다운/업) 간격 비교 - 갤럽/스윙 현상
    const evenI = iois.filter((_, i) => i % 2 === 0), oddI = iois.filter((_, i) => i % 2 === 1);
    const swingPct = ((mean(evenI) - mean(oddI)) / ((mean(evenI) + mean(oddI)) / 2)) * 100;

    // 속도 드리프트
    const third = Math.max(3, Math.floor(iois.length / 3));
    const first = mean(iois.slice(0, third)), last = mean(iois.slice(-third));
    const driftPct = ((first - last) / first) * 100; // +면 가속, -면 감속

    // 음량
    const dbs = notes.map(n => n.db);
    const ampMean = mean(dbs);
    const ampSd = std(dbs);
    const dbEven = mean(dbs.filter((_, i) => i % 2 === 0));
    const dbOdd = mean(dbs.filter((_, i) => i % 2 === 1));
    const altDiff = dbEven - dbOdd; // +면 첫 번째(다운) 스트로크가 큼
    const weak = dbs.map((v, i) => (v < ampMean - 4 ? i : -1)).filter(i => i >= 0);
    // 짝/홀 교대 효과를 빼고 남는 불균일도
    const resid = dbs.map((v, i) => v - (i % 2 === 0 ? dbEven : dbOdd));
    const ampScore = clamp(100 - (ampSd - 1) * 14, 0, 100);

    // 피치 일관성
    const win = 2048;
    const freqs = [];
    notes.forEach(nt => {
      const s = nt.sample + Math.round(sr * 0.015);
      if (s + win < x.length) {
        const f = detectPitch(x.subarray(s, s + win), sr);
        if (f) freqs.push(f);
      }
    });
    let pitch = null;
    if (freqs.length >= notes.length * 0.5) {
      const mf = median(freqs);
      const cents = freqs.map(f => 1200 * Math.log2(f / mf));
      const stray = cents.filter(c => Math.abs(c) > 50).length;
      pitch = { freq: mf, info: noteInfo(mf), centsSd: std(cents), strayPct: (stray / freqs.length) * 100 };
    }

    const total = Math.round(timingScore * 0.5 + ampScore * 0.5);
    const result = {
      ok: true,
      noteCount: notes.length,
      duration: notes[notes.length - 1].t - notes[0].t,
      nps, bpm16: nps * 15, // 16분음표 기준 BPM
      timingCv, timingScore, missed, rushed, swingPct, driftPct,
      ampMean, ampSd, altDiff, weak, ampScore, residSd: std(resid),
      pitch, total,
      notes: notes.map((n, i) => ({ t: n.t, db: n.db, dev: i > 0 ? dev[i - 1] : 0 })),
    };
    result.feedback = buildFeedback(result);
    return result;
  }

  function buildFeedback(r) {
    const fb = [];
    const add = (level, title, text) => fb.push({ level, title, text });

    // 타이밍
    if (r.timingCv <= 5 && !r.missed.length && !r.rushed.length) {
      add('good', '타이밍이 매우 고릅니다', `음 간격 편차 ${r.timingCv.toFixed(1)}%. 메트로놈처럼 일정해요.`);
    } else if (r.timingCv <= 10) {
      add('warn', '타이밍이 조금 흔들립니다', `음 간격 편차 ${r.timingCv.toFixed(1)}%. 메트로놈을 켜고 지금보다 20% 느리게 연습해 보세요.`);
    } else {
      add('bad', '타이밍이 불규칙합니다', `음 간격 편차 ${r.timingCv.toFixed(1)}%. 속도를 절반으로 낮춰 손목 움직임을 일정하게 만든 뒤 천천히 올리세요.`);
    }
    if (r.missed.length) {
      add('warn', `빠진/늦은 음 ${r.missed.length}곳`, `피크가 현에 닿지 못했거나 스트로크가 멈칫한 곳이 있어요. 피크 깊이를 얕게(현에 살짝만 닿게) 하고 손목 회전을 끊지 마세요.`);
    }
    if (r.rushed.length) {
      add('warn', `서두른 음 ${r.rushed.length}곳`, `어택이 너무 붙은 곳이 있어요. 팔에 힘이 들어가면 이런 현상이 생깁니다. 어깨·팔꿈치 힘을 빼세요.`);
    }
    if (Math.abs(r.swingPct) > 6) {
      const who = r.swingPct > 0 ? '다운스트로크 뒤 간격이 더 길어요(업이 서두름)' : '업스트로크 뒤 간격이 더 길어요(다운이 서두름)';
      add('warn', '다운/업 간격이 다릅니다', `${who} (차이 ${Math.abs(r.swingPct).toFixed(1)}%). 다운·업이 대칭이 되도록 동일한 폭으로 움직이세요.`);
    }
    if (Math.abs(r.driftPct) > 8) {
      add('warn', r.driftPct > 0 ? '점점 빨라졌어요' : '점점 느려졌어요',
        `처음 대비 끝 구간 속도가 ${Math.abs(r.driftPct).toFixed(0)}% ${r.driftPct > 0 ? '빨라' : '느려'}졌습니다. ${r.driftPct > 0 ? '긴장으로 가속되는 경향이니 호흡하며 힘을 빼세요.' : '피로 신호예요. 짧게 끊어 자주 쉬며 연습하세요.'}`);
    }

    // 음량
    if (r.ampSd <= 1.5) {
      add('good', '음량이 균일합니다', `음량 편차 ${r.ampSd.toFixed(1)}dB. 피킹 강도가 일정해요.`);
    } else if (r.ampSd <= 3) {
      add('warn', '음량이 약간 들쭉날쭉합니다', `음량 편차 ${r.ampSd.toFixed(1)}dB. 피크가 현에 닿는 깊이와 각도를 일정하게 유지하세요.`);
    } else {
      add('bad', '음량 차이가 큽니다', `음량 편차 ${r.ampSd.toFixed(1)}dB. 어떤 음은 약하게 묻혀요. 거울/녹음을 보며 피킹 깊이를 같게 맞추세요.`);
    }
    if (Math.abs(r.altDiff) > 2) {
      const loud = r.altDiff > 0 ? '첫 스트로크(보통 다운)' : '두 번째 스트로크(보통 업)';
      add('warn', '다운/업 음량 차이', `${loud}가 평균 ${Math.abs(r.altDiff).toFixed(1)}dB 더 큽니다. 약한 쪽 스트로크에 의식적으로 힘을 더 주거나, 강한 쪽을 줄이세요. 업스트로크가 약한 경우가 가장 흔합니다.`);
    }
    if (r.weak.length / r.noteCount > 0.1) {
      add('warn', `약한 음 ${r.weak.length}개`, `평균보다 4dB 이상 약한 음이 ${(r.weak.length / r.noteCount * 100).toFixed(0)}%입니다. 피크가 미끄러지거나 현을 스치는 것일 수 있어요. 피크 그립을 점검하세요.`);
    }

    // 피치
    if (r.pitch && r.pitch.info) {
      if (r.pitch.strayPct > 15) {
        add('warn', '음정이 흔들립니다', `인식된 음 ${r.pitch.info.name} 기준으로 ${r.pitch.strayPct.toFixed(0)}%의 음이 50센트 이상 벗어났어요. 왼손 누르는 힘이 일정한지, 너무 세게 피킹해 음정이 올라가지 않는지 확인하세요.`);
      } else {
        add('good', `음정 안정: ${r.pitch.info.name}`, `인식된 음 ${r.pitch.info.name}가 일관되게 유지되었습니다.`);
      }
    }

    // 속도 안내
    add('info', `속도 ${r.nps.toFixed(1)}음/초`, `16분음표 기준 약 ${Math.round(r.bpm16)} BPM. 고르게 칠 수 있는 속도에서 BPM을 5~10씩 올려 보세요.`);
    return fb;
  }

  return { analyze, detectPitch, detectOnsets, noteInfo, median, mean, std };
});
