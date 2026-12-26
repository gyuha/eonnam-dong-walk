// 건물: OSM 외곽선 압출 + 로드뷰로 확인한 단지별 입면
import * as THREE from 'three';
import { FONT, canvasTexture } from './kit.ts';
import type { Building, HeightAt, MapData, Pt } from './types.ts';

type Facade = 'glass' | 'mauve' | 'blue' | 'school' | 'low' | 'panel';
interface Style { facade: Facade; wall: string; base: string; title: string; gable: [left: string, slot: string, right: string] }
interface Edge { a: Pt; q: Pt; L: number; d: Pt }
interface Gable { e: Edge; y0: number; y1: number; name: string; style: Style }
export interface Solid { p: Pt[]; y1: number }

// 로드뷰에서 확인한 단지별 외벽
const STYLE: Record<string, Style> = {
  '성원상떼빌2차아파트': { facade: 'glass', wall: '#e4e5e4', base: '#cbc8c2', title: '초원마을', gable: ['#dba3a0', '#e3e4e3', '#e3e4e3'] },
  '기흥파크뷰': { facade: 'blue', wall: '#e3e6ea', base: '#bfb6aa', title: '기흥파크뷰', gable: ['#dfe3e8', '#5d7389', '#dfe3e8'] },
  '산양마을푸르지오': { facade: 'glass', wall: '#dfe5e2', base: '#c9cdc8', title: '산양마을', gable: ['#a8b8b1', '#c6d0cb', '#c6d0cb'] },
  '파크시엘': { facade: 'mauve', wall: '#e2e4e8', base: '#b08c74', title: 'PARKCIEL', gable: ['#9c8c8c', '#4e5257', '#d6dbe2'] },
};
const PLAIN: Style = { facade: 'glass', wall: '#e2e3e0', base: '#c4bdb2', title: '', gable: ['#b4bcc2', '#dedfdc', '#dedfdc'] };
const LOW: Record<string, string> = { school: '#e2b99c', house: '#b89a82', commercial: '#d2c5b6', residential: '#bb9c86', hospital: '#dedad0', church: '#cdb39c', kindergarten: '#e3d2a8' };
// 개별 건물 외벽: [x, z, 반경, 색, 강조색]
const PAINT: [number, number, number, string, string?][] = [[-768, 128, 34, '#e6e7e6', '#c4a63c'], [40, -76, 22, '#b67f66'], [85, -36, 14, '#d0b9a8', '#d8b25a']];
const EONNAM: Pt = [-62, -62];

/** 가로 4칸(약 14m) × 세로 1층짜리 입면 타일 */
const TILE: Record<Facade, (g: CanvasRenderingContext2D) => void> = {
  glass: (g) => { // 통유리 발코니와 실외기 띠 (푸르지오, 성원상떼빌)
    for (const x of [0, 128, 384]) {
      const s = g.createLinearGradient(0, 14, 0, 92);
      s.addColorStop(0, '#7f9793'); s.addColorStop(0.5, '#a9bdb8'); s.addColorStop(1, '#6d8380');
      g.fillStyle = s; g.fillRect(x + 6, 14, 116, 78);
      g.fillStyle = '#566663'; g.fillRect(x + 10 + (x % 3) * 26, 18, 26, 40);
      g.fillStyle = '#f0f2f1'; for (let i = 0; i <= 4; i++) g.fillRect(x + 5 + i * 28.5, 14, 3, 78);
      g.fillStyle = '#dfe4e2'; g.fillRect(x + 6, 58, 116, 3); g.fillRect(x + 6, 88, 116, 5);
      g.globalAlpha = 0.45; for (let i = 0; i < 19; i++) g.fillRect(x + 8 + i * 6, 60, 1.6, 30); g.globalAlpha = 1;
    }
    g.fillStyle = '#4d565b'; g.fillRect(262, 0, 30, 100);
    g.fillStyle = '#8b959a'; for (let y = 6; y < 100; y += 12) g.fillRect(262, y, 30, 3);
    g.fillStyle = '#6f8481'; g.fillRect(314, 28, 48, 46); g.fillStyle = '#f0f2f1'; g.fillRect(336, 28, 4, 46);
  },
  mauve: (g) => { // 흰 벽과 자회색 세로 띠에 작은 창 (파크시엘)
    g.fillStyle = '#8b7d80'; g.fillRect(118, 0, 74, 100); g.fillRect(402, 0, 74, 100);
    g.fillStyle = '#6c6468'; g.fillRect(262, 0, 26, 100);
    for (const [x, w] of [[34, 62], [130, 50], [206, 40], [306, 62], [414, 50]]) {
      g.fillStyle = '#f3f4f5'; g.fillRect(x, 22, w, 56);
      g.fillStyle = '#5f6f78'; g.fillRect(x + 4, 26, w - 8, 48); g.fillStyle = '#93a4ab'; g.fillRect(x + 4, 26, (w - 8) / 2, 30);
      g.fillStyle = '#f3f4f5'; g.fillRect(x + w / 2 - 2, 26, 3, 48); g.fillRect(x, 56, w, 2.5);
    }
  },
  blue: (g) => { // 흰 벽과 청회색 세로 띠 (기흥파크뷰)
    g.fillStyle = '#6d8197'; g.fillRect(0, 0, 40, 100); g.fillRect(256, 0, 40, 100);
    g.fillStyle = '#c5cdd6'; g.fillRect(150, 0, 22, 100); g.fillRect(420, 0, 22, 100);
    for (const [x, w] of [[52, 88], [180, 64], [308, 100], [448, 54]]) {
      g.fillStyle = '#f2f4f6'; g.fillRect(x, 18, w, 66);
      g.fillStyle = '#62747f'; g.fillRect(x + 4, 22, w - 8, 58); g.fillStyle = '#8ea2ad'; g.fillRect(x + 4, 22, (w - 8) / 2, 36);
      g.fillStyle = '#f2f4f6'; g.fillRect(x + w / 2 - 2, 22, 3, 58); g.fillRect(x, 58, w, 3);
    }
    g.fillStyle = '#4e6177'; g.fillRect(10, 30, 20, 40); g.fillRect(266, 30, 20, 40);
  },
  school: (g) => { // 살구색 벽, 황토 벽돌 띠, 녹색 창틀 (언남초)
    g.fillStyle = '#dcc09a'; g.fillRect(0, 70, 512, 30);
    g.strokeStyle = '#a98a68'; g.lineWidth = 1; for (let y = 74; y < 100; y += 5) { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }
    g.fillStyle = '#6d9a78'; g.fillRect(14, 66, 484, 5);
    for (let i = 0; i < 4; i++) {
      g.fillStyle = '#434d51'; g.fillRect(18 + i * 122, 18, 112, 48); g.fillStyle = '#74868a'; g.fillRect(18 + i * 122, 18, 112, 18);
      g.fillStyle = '#eceae2'; for (let k = 0; k <= 4; k++) g.fillRect(17 + i * 122 + k * 28, 18, 3, 48); g.fillRect(18 + i * 122, 36, 112, 3);
    }
  },
  panel: (g) => { // 흰 판넬 벽에 작은 창 (새천년로26번길 어린이집)
    g.strokeStyle = '#c3c7c8'; g.lineWidth = 1.5;
    for (let y = 0; y <= 100; y += 25) { g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }
    for (let x = 0; x < 512; x += 64) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 100); g.stroke(); }
    g.fillStyle = '#4f5c63'; g.fillRect(70, 28, 46, 26); g.fillRect(300, 28, 46, 26);
  },
  low: (g) => {
    for (let i = 0; i < 4; i++) {
      g.fillStyle = '#f1efe9'; g.fillRect(24 + i * 128, 24, 80, 52);
      g.fillStyle = '#5f7078'; g.fillRect(28 + i * 128, 28, 72, 44); g.fillStyle = '#8b9ca3'; g.fillRect(28 + i * 128, 28, 34, 28);
      g.fillStyle = '#f1efe9'; g.fillRect(62 + i * 128, 28, 4, 44);
    }
    g.fillStyle = 'rgba(0,0,0,.12)'; g.fillRect(0, 96, 512, 3);
  },
};

const styleOf = (b: Building): Style => STYLE[b.cx ?? ''] ?? PLAIN;

export function buildBuildings(map: MapData, heightAt: HeightAt) {
  const faces: Record<Facade, number[]> = { glass: [], mauve: [], blue: [], school: [], low: [], panel: [] }, plain: number[] = [];
  const v = (L: number[], x: number, y: number, z: number, u: number, w: number, c: THREE.Color) => L.push(x, y, z, u, w, c.r, c.g, c.b);
  const wall = (L: number[], a: Pt, b: Pt, y0: number, y1: number, u: number, w0: number, w1: number, c: THREE.Color) => {
    v(L, a[0], y0, a[1], 0, w0, c); v(L, b[0], y0, b[1], u, w0, c); v(L, b[0], y1, b[1], u, w1, c);
    v(L, a[0], y0, a[1], 0, w0, c); v(L, b[0], y1, b[1], u, w1, c); v(L, a[0], y1, a[1], 0, w1, c);
  };
  const cap = (p: Pt[], y: number, c: THREE.Color) => {
    const q = p.map(([x, z]) => new THREE.Vector2(x, z));
    for (const t of THREE.ShapeUtils.triangulateShape(q, [])) for (const i of [t[0], t[2], t[1]]) v(plain, p[i][0], y, p[i][1], 0, 0, c);
  };
  const col = (s: string) => new THREE.Color(s), roof = col('#9da19f');
  const gables: Gable[] = [], solids: Solid[] = [];

  for (const b of map.buildings) {
    // 외곽선을 항상 같은 방향으로 돌려 벽이 바깥을 향하게 한다
    let area = 0;
    b.p.forEach(([x, z], i) => { const q = b.p[(i + 1) % b.p.length]; area += x * q[1] - q[0] * z; });
    const p = area > 0 ? b.p.toReversed() : b.p;
    const hs = p.map((q) => heightAt(...q)), y0 = Math.min(...hs) - 1, yb = hs.reduce((a, c) => a + c) / hs.length, y1 = yb + b.h;
    solids.push({ p, y1 });
    const isApt = b.k === 'apartments', style = styleOf(b), mid = p.reduce((s, q) => [s[0] + q[0] / p.length, s[1] + q[1] / p.length], [0, 0]);
    const paint = PAINT.find(([x, z, r]) => !isApt && Math.hypot(mid[0] - x, mid[1] - z) < r), eonnam = b.k === 'school' && Math.hypot(mid[0] - EONNAM[0], mid[1] - EONNAM[1]) < 45;
    const own = eonnam ? '#e8b49c' : paint?.[3] ?? LOW[b.k] ?? '#cfc6ba', body = col(isApt ? style.wall : own), base = col(isApt ? style.base : own), accent = paint?.[4] && col(paint[4]);
    const face = faces[isApt ? style.facade : eonnam ? 'school' : paint?.[4] === '#c4a63c' ? 'panel' : 'low'];
    // 긴 변 방향 = 판상형 건물의 축
    let ax: Pt = [1, 0], best = 0;
    const edges = p.map((a, i): Edge => {
      const q = p[(i + 1) % p.length], L = Math.hypot(q[0] - a[0], q[1] - a[1]), d: Pt = [(q[0] - a[0]) / L, (q[1] - a[1]) / L];
      if (L > best) { best = L; ax = d; }
      return { a, q, L, d };
    });
    const along = p.map((q) => q[0] * ax[0] + q[1] * ax[1]), lo = Math.min(...along), hi = Math.max(...along);
    const ends: { lo: Edge | null; hi: Edge | null } = { lo: null, hi: null };
    for (const e of edges) {
      if (!e.L) continue;
      const side = Math.abs(e.d[0] * ax[0] + e.d[1] * ax[1]) < 0.35; // 축에 수직인 벽 = 측벽
      const n = b.l;
      if (isApt) {
        const yb3 = yb + Math.min(3, n) * 2.8;
        const blank = side || e.L < 2.6;
        const L = blank ? plain : face, u = Math.max(1, Math.round(e.L / 3.6)) / 4;
        wall(L, e.a, e.q, y0, yb3, u, 0, 3, base);
        wall(L, e.a, e.q, yb3, y1 - 0.6, u, 3, n, body);
        wall(plain, e.a, e.q, y1 - 0.6, y1 + 0.5, 1, 0, 1, body);
        if (side && e.L > 5) {
          const m = ((e.a[0] + e.q[0]) / 2) * ax[0] + ((e.a[1] + e.q[1]) / 2) * ax[1];
          if (m - lo < 3 && (!ends.lo || e.L > ends.lo.L)) ends.lo = e;
          if (hi - m < 3 && (!ends.hi || e.L > ends.hi.L)) ends.hi = e;
        }
      } else if (e.L > 3) wall(face, e.a, e.q, y0, y1, Math.max(1, Math.round(e.L / 3.2)) / 4, 0, Math.max(1, Math.round((y1 - y0) / 3.3)), accent && edges.indexOf(e) % 3 === 1 ? accent : body);
      else wall(plain, e.a, e.q, y0, y1, 1, 0, 1, body);
    }
    cap(p, isApt ? y1 : y1 - 0.05, roof);
    if (isApt) {
      for (const e of [ends.lo, ends.hi]) if (e) gables.push({ e, y0: yb + Math.min(3, b.l) * 2.8, y1, name: b.name?.replace('동', '') ?? '', style });
      // 옥상 승강기 기계실
      const cs = (hi - lo) > 40 ? [0.27, 0.73] : [0.5], perp = p.map((q) => -q[0] * ax[1] + q[1] * ax[0]), ridge = (Math.min(...perp) + Math.max(...perp)) / 2;
      for (const t of cs) {
        const s = lo + (hi - lo) * t, P = (i: number, j: number): Pt => { const A = s + i, B = ridge + j; return [A * ax[0] - B * ax[1], A * ax[1] + B * ax[0]]; };
        const box = [P(-3.5, -2.5), P(-3.5, 2.5), P(3.5, 2.5), P(3.5, -2.5)];
        box.forEach((a, i) => wall(plain, a, box[(i + 1) % 4], y1, y1 + 4, 1, 0, 1, body));
        cap(box, y1 + 4, roof);
      }
    }
  }

  const group = new THREE.Group();
  const add = (data: number[], tex: THREE.Texture | null) => {
    const buf = new THREE.InterleavedBuffer(new Float32Array(data), 8), g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.InterleavedBufferAttribute(buf, 3, 0));
    g.setAttribute('uv', new THREE.InterleavedBufferAttribute(buf, 2, 3));
    g.setAttribute('color', new THREE.InterleavedBufferAttribute(buf, 3, 5));
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex, vertexColors: true, side: THREE.DoubleSide, flatShading: true }));
    m.castShadow = m.receiveShadow = true;
    group.add(m);
  };
  for (const k of Object.keys(faces) as Facade[]) {
    if (!faces[k].length) continue;
    const t = canvasTexture(512, 100, (g) => { g.fillStyle = '#fff'; g.fillRect(0, 0, 512, 100); TILE[k](g); });
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    add(faces[k], t);
  }
  add(plain, null);
  group.add(gableDecals(gables));
  return { group, solids };
}

/** 측벽 도색: 세로로 나뉜 색면 + 단지명 + 동 번호를 아틀라스 한 장으로 */
function gableDecals(gables: Gable[]) {
  const id = (g: Gable) => `${g.style.title}|${g.name}|${g.style.gable.join()}`, kinds = [...new Map(gables.map((g) => [id(g), g])).values()], ids = kinds.map(id);
  const C = 128, R = 512, cols = 32, rows = Math.ceil(kinds.length / cols);
  const tex = canvasTexture(C * cols, R * rows, (g) => {
    g.textAlign = 'center'; g.textBaseline = 'middle';
    kinds.forEach(({ name, style: { title, gable: [left, slot, right] } }, i) => {
      const x = (i % cols) * C, y = Math.floor(i / cols) * R;
      g.fillStyle = left; g.fillRect(x, y, 44, R);
      g.fillStyle = slot; g.fillRect(x + 44, y, 10, R);
      g.fillStyle = right; g.fillRect(x + 54, y, C - 54, R);
      if (slot !== right) { g.fillStyle = '#eef0f2'; for (let k = 8; k < R; k += 27) g.fillRect(x + 43, y + k, 12, 4); }
      g.fillStyle = '#55616d';
      if (title === 'PARKCIEL') { g.fillStyle = '#efe9e6'; g.font = `700 8px ${FONT}`; g.fillText(title, x + 22, y + 62); g.fillStyle = '#5c656e'; }
      else if (title) { g.font = `700 ${title.length > 4 ? 13 : 17}px ${FONT}`; g.fillText(title, x + 89, y + 30); }
      g.font = `600 25px ${FONT}`;
      g.fillText(name, x + 89, y + 62); g.fillText(name, x + 89, y + 420);
    });
  });
  const pos: number[] = [], uv: number[] = [];
  for (const g of gables) {
    const { e, y0, y1 } = g, i = ids.indexOf(id(g)), u0 = (i % cols) / cols, u1 = u0 + 1 / cols, v1 = 1 - Math.floor(i / cols) / rows, v0 = v1 - 1 / rows;
    const nx = -e.d[1] * 0.06, nz = e.d[0] * 0.06, A = [e.a[0] + nx, e.a[1] + nz], B = [e.q[0] + nx, e.q[1] + nz], yt = y1 + 0.4;
    pos.push(A[0], y0, A[1], B[0], y0, B[1], B[0], yt, B[1], A[0], y0, A[1], B[0], yt, B[1], A[0], yt, A[1]);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex }));
  m.receiveShadow = true;
  return m;
}
