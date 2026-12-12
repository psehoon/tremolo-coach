# 트레몰로 코치

기타 트레몰로(한 음 고속 피킹)를 마이크로 듣고 음 간격·음량·음정이 얼마나 고른지 점수와 개선점을 알려주는 앱. (samana-app과 같은 Vite + Wrangler + Capacitor 구성)

```
npm install
npm run dev        # 개발 서버 (localhost는 HTTPS 없이도 마이크 허용)
npm test           # 합성 신호로 분석 엔진 테스트
npm run build      # dist/ 생성
```

## Cloudflare Pages
- Git 연결: Build command `npm run build`, Output directory `dist`, Root directory `tremolo`
- 직접 배포: `npx wrangler login` 후 `npm run deploy`

## iPhone 네이티브 앱 (Mac 필요)
```
npx cap add ios      # 최초 1회
# ios/App/App/Info.plist 에 NSMicrophoneUsageDescription 추가 (예: "연주 분석을 위해 마이크를 사용합니다")
npm run cap:ios      # Xcode 열기
```

구조: `src/analysis.js` 분석 엔진 · `src/main.js` UI/녹음 · `index.html`
