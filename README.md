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
| 달리기 | WASD, 방향키 | 화면 왼쪽을 끝까지 밀기 |
| 걷기 | Shift를 누른 채 이동 | 화면 왼쪽을 살짝 밀기 |
| 점프 | Space | 화면을 톡 두드리기 |
| 둘러보기 | 드래그 | 화면 오른쪽을 밀기 |
| 시점 거리 | 휠 | — |

## 지도 데이터

`scripts/build-map.ts`가 OpenStreetMap과 표고 타일을 받아 `.cache/`에 저장하고, 미터 좌표(원점 = 초원마을성원상떼빌)로 바꿔 `public/map.json`을 만든다. 브라우저는 이 파일만 읽어 장면을 구성한다. 원본을 새로 받으려면 `.cache/`를 지우고 실행한다.

- 실제 데이터: 도로, 건물 외곽선·층수·동 번호, 학교·공원·골프장 경계, 버스정류장, 표고
- 로드뷰(2026년 7월 전후)를 보고 손으로 넣은 것: 차로 구성과 노면 표시, 횡단보도, 신호등·표지판, 육교 2곳과 승강기탑, 방음벽, 축대·석축, 난간, 신릉공원 광장과 놀이터, 상가 간판, 단지별 외벽. 로드뷰 이미지는 저장소에 넣지 않았다
- 규칙으로 배치한 것: 나무, 생울타리, 가로등, 창문 모양, 노면 균열과 얼룩, 주차 차량
- 실제와 다를 수 있는 것: 일부 간판 상호와 현수막·부조 문구, 나무 한 그루 한 그루의 위치, 안내판 세부. 로드뷰 경로에서 먼 골목과 단지 안쪽은 지도 데이터만으로 만들었다

```
OSM·표고 → build-map.ts → map.json → 지형·도로·건물·나무 생성 → 산책
```

## 출처

- 지도: © OpenStreetMap contributors, [ODbL](https://www.openstreetmap.org/copyright)
- 표고: [Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) (Mapzen/AWS)
- 사람: [Hoodie Character](https://poly.pizza/m/gKLBoRsyKe) by Quaternius, CC0
- 차량: [Car](https://poly.pizza/m/unqqkULtRU), [Sedan](https://poly.pizza/m/Cz6yDaUcM9) by Quaternius, CC0
- 나무·구름 그림과 바닥·벽 질감: Draw Things로 생성
