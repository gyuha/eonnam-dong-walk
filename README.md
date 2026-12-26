# eonnam-dong-walk

언남동 산책 — 용인시 기흥구 언남동·신갈동(초원마을 성원상떼빌 일대)을 걷는 3D 사이트. Vite + Three.js + TypeScript.

```bash
npm install
npm run dev      # 개발 서버
npm run build    # 타입 검사 + 배포 빌드(dist/)
npm run map      # public/map.json 다시 만들기
```

| 조작 | 키보드·마우스 | 터치 |
|------|------|------|
| 걷기 | WASD, 방향키 | 화면 왼쪽을 밀기 |
| 달리기 | Shift | 더 멀리 밀기 |
| 둘러보기 | 드래그 | 화면 오른쪽을 밀기 |
| 시점 거리 | 휠 | — |

## 지도 데이터

`scripts/build-map.ts`가 OpenStreetMap과 표고 타일을 받아 `.cache/`에 저장하고, 미터 좌표(원점 = 초원마을성원상떼빌)로 바꿔 `public/map.json`을 만든다. 브라우저는 이 파일만 읽어 장면을 구성한다. 원본을 새로 받으려면 `.cache/`를 지우고 실행한다.

- 실제 데이터: 도로, 건물 외곽선·층수·동 번호, 학교·공원·골프장 경계, 버스정류장, 표고
- 지도·로드뷰를 보고 손으로 넣은 것: 학교 뒤 숲, 회전교차로 옆 건물 3동, 육교 2곳, 방음벽, 소나무 중앙분리대, 단지별 외벽색
- 규칙으로 배치한 것: 나무, 생울타리, 가로등, 보행자 울타리, 창문 모양

```
OSM·표고 → build-map.ts → map.json → 지형·도로·건물·나무 생성 → 산책
```

## 출처

- 지도: © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright)
- 표고: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen/AWS)
- 사람: [Hoodie Character](https://poly.pizza/m/gKLBoRsyKe) by Quaternius, CC0
- 바닥 질감: Draw Things로 생성
