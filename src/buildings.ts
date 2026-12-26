// 건물: OSM 외곽선 압출 + 한국 아파트 입면(발코니 창, 측벽 동 번호)
import * as THREE from 'three';
import type { HeightAt, MapData, Pt } from './types.ts';

type Palette = [wall: string, base: string, stripe: string, title: string];
interface Edge { a: Pt; q: Pt; L: number; d: Pt }
interface Gable { e: Edge; y0: number; y1: number; name?: string; pal: Palette }
export interface Solid { p: Pt[]; y1: number }

const FONT = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
// 단지별 외벽색. [벽, 저층부, 측벽 줄무늬] — 로드뷰로 확인한 인상에 맞춘 근사값
const PALETTE: Record<string, Palette> = {
  '성원상떼빌2차아파트': ['#e9e8e2', '#c9beb0', '#d98f8a', '초원마을'],
  '기흥파크뷰': ['#e4e6e6', '#b9b4aa', '#5f7690', '기흥파크뷰'],
  '산양마을푸르지오': ['#e6e4da', '#b99a84', '#7f9a86', '푸르지오'],
  '파크시엘': ['#dcd9d6', '#b08f7e', '#93868a', '파크시엘'],
};
const DEFAULT_APT: Palette = ['#e6e3da', '#bcae9e', '#8797a3', ''];
const LOW: Record<string, string> = { school: '#b88b78', house: '#b98f74', commercial: '#c9bda8', residential: '#b58b72', hospital: '#d9d4c8', church: '#c7a58c' };

function windowTexture(draw: (g: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 128;
  const g = cv.getContext('2d')!;
  g.fillStyle = '#fff';
  g.fillRect(0, 0, 128, 128);
  draw(g);
  const t = new THREE.CanvasTexture(cv);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}
const aptTexture = () => windowTexture((g) => { // 한 칸 = 한 세대 발코니 1베이
  g.fillStyle = '#8d9498'; g.fillRect(8, 22, 112, 66);
  const s = g.createLinearGradient(0, 24, 0, 86);
  s.addColorStop(0, '#6d8391'); s.addColorStop(1, '#93a7ae');
  g.fillStyle = s; g.fillRect(12, 26, 50, 58); g.fillRect(66, 26, 50, 58);
  g.fillStyle = '#c4ced0'; g.fillRect(12, 64, 104, 3);
  g.fillStyle = '#c9c7c0'; g.fillRect(0, 118, 128, 6);
});
const lowTexture = () => windowTexture((g) => {
  g.fillStyle = '#e9e6df'; g.fillRect(24, 26, 80, 66);
  g.fillStyle = '#6f828d'; g.fillRect(29, 31, 33, 56); g.fillRect(66, 31, 33, 56);
  g.fillStyle = '#d8d2c6'; g.fillRect(0, 116, 128, 5);
});

export function buildBuildings(map: MapData, heightAt: HeightAt) {
  const apt: number[] = [], low: number[] = [], plain: number[] = [];
  const v = (L: number[], x: number, y: number, z: number, u: number, w: number, c: THREE.Color) => L.push(x, y, z, u, w, c.r, c.g, c.b);
  const wall = (L: number[], a: Pt, b: Pt, y0: number, y1: number, u: number, w0: number, w1: number, c: THREE.Color) => {
    v(L, a[0], y0, a[1], 0, w0, c); v(L, b[0], y0, b[1], u, w0, c); v(L, b[0], y1, b[1], u, w1, c);
    v(L, a[0], y0, a[1], 0, w0, c); v(L, b[0], y1, b[1], u, w1, c); v(L, a[0], y1, a[1], 0, w1, c);
  };
  const cap = (p: Pt[], y: number, c: THREE.Color) => {
    const q = p.map(([x, z]) => new THREE.Vector2(x, z));
    for (const t of THREE.ShapeUtils.triangulateShape(q, [])) for (const i of [t[0], t[2], t[1]]) v(plain, p[i][0], y, p[i][1], 0, 0, c);
  };
  const col = (s: string) => new THREE.Color(s), roof = col('#8f9490');
  const gables: Gable[] = [], solids: Solid[] = [];

  for (const b of map.buildings) {
    // 외곽선을 항상 같은 방향으로 돌려 벽이 바깥을 향하게 한다
    let area = 0;
    b.p.forEach(([x, z], i) => { const q = b.p[(i + 1) % b.p.length]; area += x * q[1] - q[0] * z; });
    const p = area > 0 ? b.p.toReversed() : b.p;
    const hs = p.map((q) => heightAt(...q)), y0 = Math.min(...hs) - 1, yb = hs.reduce((a, c) => a + c) / hs.length, y1 = yb + b.h;
    solids.push({ p, y1 });
    const isApt = b.k === 'apartments', pal = PALETTE[b.cx ?? ''] ?? DEFAULT_APT;
    const body = col(isApt ? pal[0] : LOW[b.k] ?? '#cbbfae'), base = col(isApt ? pal[1] : LOW[b.k] ?? '#cbbfae');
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
        const L = blank ? plain : apt, u = Math.max(1, Math.round(e.L / 3.6));
        wall(L, e.a, e.q, y0, yb3, u, 0, 3, base);
        wall(L, e.a, e.q, yb3, y1 - 0.6, u, 3, n, body);
        wall(plain, e.a, e.q, y1 - 0.6, y1 + 0.5, 1, 0, 1, body);
        if (side && e.L > 5) {
          const m = ((e.a[0] + e.q[0]) / 2) * ax[0] + ((e.a[1] + e.q[1]) / 2) * ax[1];
          if (m - lo < 3 && (!ends.lo || e.L > ends.lo.L)) ends.lo = e;
          if (hi - m < 3 && (!ends.hi || e.L > ends.hi.L)) ends.hi = e;
        }
      } else if (e.L > 3) wall(low, e.a, e.q, y0, y1, Math.max(1, Math.round(e.L / 3.2)), 0, Math.max(1, Math.round((y1 - y0) / 3.3)), body);
      else wall(plain, e.a, e.q, y0, y1, 1, 0, 1, body);
    }
    cap(p, isApt ? y1 : y1 - 0.05, roof);
    if (isApt) {
      for (const e of [ends.lo, ends.hi]) if (e) gables.push({ e, y0: yb, y1, name: b.name?.replace('동', ''), pal });
      // 옥상 승강기 기계실
      const cs = (hi - lo) > 40 ? [0.27, 0.73] : [0.5], perp = p.map((q) => -q[0] * ax[1] + q[1] * ax[0]), mid = (Math.min(...perp) + Math.max(...perp)) / 2;
      for (const t of cs) {
        const s = lo + (hi - lo) * t, P = (i: number, j: number): Pt => { const A = s + i, B = mid + j; return [A * ax[0] - B * ax[1], A * ax[1] + B * ax[0]]; };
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
  add(apt, aptTexture()); add(low, lowTexture()); add(plain, null);
  group.add(gableDecals(gables));
  return { group, solids };
}

/** 측벽 도색: 세로 줄무늬 + 단지명 + 동 번호를 아틀라스 한 장으로 */
function gableDecals(gables: Gable[]) {
  const kinds = [...new Set(gables.map((g) => `${g.pal[3]}|${g.name ?? ''}|${g.pal[2]}`))];
  const C = 128, R = 512, cols = 32, cv = document.createElement('canvas');
  cv.width = C * cols; cv.height = R * Math.ceil(kinds.length / cols);
  const g = cv.getContext('2d')!;
  g.textAlign = 'center'; g.textBaseline = 'middle';
  kinds.forEach((k, i) => {
    const [title, no, color] = k.split('|'), x = (i % cols) * C, y = Math.floor(i / cols) * R;
    g.fillStyle = color; g.globalAlpha = 0.8; g.fillRect(x + 4, y, 26, R); g.globalAlpha = 1;
    g.fillStyle = '#3d4a56';
    if (title) { g.font = `700 ${title.length > 4 ? 15 : 21}px ${FONT}`; g.fillText(title, x + 79, y + 36); }
    g.font = `800 42px ${FONT}`;
    g.fillText(no, x + 79, y + 76);
    g.fillText(no, x + 79, y + 430);
  });
  const tex = new THREE.CanvasTexture(cv);
  tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const pos: number[] = [], uv: number[] = [];
  for (const { e, y0, y1, name, pal } of gables) {
    const i = kinds.indexOf(`${pal[3]}|${name ?? ''}|${pal[2]}`), rows = cv.height / R;
    const u0 = (i % cols) / cols, u1 = u0 + 1 / cols, v1 = 1 - Math.floor(i / cols) / rows, v0 = v1 - 1 / rows;
    // 벽 바깥 법선으로 6cm 띄운다
    const nx = -e.d[1] * 0.06, nz = e.d[0] * 0.06, w = Math.min(e.L - 0.4, 11), m = (e.L - w) / 2;
    const A = [e.a[0] + e.d[0] * m + nx, e.a[1] + e.d[1] * m + nz], B = [e.q[0] - e.d[0] * m + nx, e.q[1] - e.d[1] * m + nz];
    const yb = Math.max(y0 + 1, y1 - w * 4.6), yt = y1 - 0.8;
    pos.push(A[0], yb, A[1], B[0], yb, B[1], B[0], yt, B[1], A[0], yb, A[1], B[0], yt, B[1], A[0], yt, A[1]);
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ map: tex, transparent: true, alphaTest: 0.05, polygonOffset: true, polygonOffsetFactor: -2 }));
}
