# 트레몰로 코치

기타 트레몰로(한 음 고속 피킹) 연습용 웹앱. 마이크로 연주를 듣고 **음 간격·음량·음정이 얼마나 고른지** 점수와 개선점을 알려줍니다.

- `index.html` UI + 녹음 (Web Audio, 에코/노이즈 제거 끔)
- `analysis.js` 분석 엔진 (어택 검출 → 타이밍/음량/다운·업 차이/속도 드리프트/음정)
- `test.js` 합성 신호 테스트: `node test.js`

## 사용
마이크는 HTTPS(또는 localhost)에서만 동작합니다. GitHub Pages 등에 올린 뒤 아이폰 Safari로 열고 '홈 화면에 추가'.
로컬 테스트: `python3 -m http.server 8000` 후 `http://localhost:8000`.
