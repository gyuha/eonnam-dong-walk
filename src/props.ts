// 나무, 생울타리, 가로등, 정류장, 간판, 육교
import * as THREE from 'three';
import type { HeightAt, MapData } from './types.ts';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const FONT = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S = new THREE.Vector3();

type V3 = [number, number, number];
type Line = [text: string, size: number, weight: number, color: string, y: number];

const hash = (i: number) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

/** 색을 정점에 구워 합칠 수 있는 부품 */
interface PartOptions { at?: V3; scale?: V3; rot?: V3; rough?: number; shade?: number }
function part(geo: THREE.BufferGeometry, color: string, { at = [0, 0, 0], scale = [1, 1, 1], rot = [0, 0, 0], rough = 0, shade = 0 }: PartOptions = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const p = g.attributes.position, c = new THREE.Color(color), col = new Float32Array(p.count * 3), v = new THREE.Vector3();
  g.computeBoundingBox();
  const { min, max } = g.boundingBox!;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const t = (v.y - min.y) / (max.y - min.y || 1), k = 1 - shade * (1 - t);
    if (rough) { // 같은 위치의 정점은 같은 변위를 받아 틈이 생기지 않는다
      const n = Math.sin(v.x * 5.1 + v.y * 3.7) * Math.cos(v.z * 4.3 + v.y * 2.9);
      v.multiplyScalar(1 + n * rough);
      p.setXYZ(i, v.x, v.y, v.z);
    }
    col.set([c.r * k, c.g * k, c.b * k], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv'); g.deleteAttribute('normal');
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(...scale)));
  return g;
}
const merge = (list: THREE.BufferGeometry[]) => { const g = mergeGeometries(list); g.computeVertexNormals(); return g; };
const box = (w: number, h: number, d: number, c: string, at: V3, rot?: V3) => part(new THREE.BoxGeometry(w, h, d), c, { at, rot });
const solid = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

function treeShapes(detail: number) {
  const blob = (c: string, at: V3, s: V3) => part(new THREE.IcosahedronGeometry(1, detail), c, { at, scale: s, rough: 0.13, shade: 0.42 });
  const trunk = (c: string, h: number, r: number, rot?: V3) => part(new THREE.CylinderGeometry(r * 0.6, r, h, 5), c, { at: [0, h / 2, 0], rot });
  const cone = (c: string, y: number, r: number, h: number) => part(new THREE.ConeGeometry(r, h, detail ? 9 : 5), c, { at: [0, y, 0], shade: 0.4 });
  return [
    // 0 활엽수(참나무류)
    merge([trunk('#6b5744', 3.4, 0.24), blob('#6f8f52', [0, 5.6, 0], [2.6, 2.5, 2.6]), blob('#7f9e5c', [1.3, 4.7, 0.6], [1.8, 1.6, 1.8]), blob('#64834b', [-1.1, 4.6, -0.8], [1.9, 1.7, 1.9]), blob('#8aa965', [-0.2, 7.2, 0.3], [1.6, 1.4, 1.6])]),
    // 1 소나무: 붉은 줄기와 납작한 수관
    merge([trunk('#a07562', 5.4, 0.22, [0, 0, 0.07]), blob('#54745a', [0.2, 6.9, 0], [2.3, 0.95, 2.1]), blob('#5f8063', [-1.4, 5.7, 0.5], [1.6, 0.7, 1.5]), blob('#4b6950', [1.4, 5.3, -0.6], [1.5, 0.65, 1.4])]),
    // 2 침엽수
    merge([trunk('#6b5744', 2, 0.2), cone('#56755c', 3, 2, 3.6), cone('#5f8063', 5, 1.55, 3.2), cone('#6b8c6c', 6.9, 1.05, 2.8)]),
    // 3 가로수(느티나무): 넓게 퍼진 수관
    merge([trunk('#77695a', 3.2, 0.2), blob('#7d9d5a', [0, 5.3, 0], [2.9, 1.7, 2.9]), blob('#92b06c', [1.2, 6.2, -0.7], [1.8, 1.2, 1.8]), blob('#6f8f52', [-1.5, 5.1, 0.9], [1.8, 1.2, 1.7])]),
  ];
}

export function buildTrees(map: MapData, heightAt: HeightAt) {
  type Tree = [MapData['trees'][number], number];
  const CELL = 110, chunks = new Map<string, Tree[][]>();
  map.trees.forEach((t, i) => {
    const k = `${Math.floor(t[0] / CELL)},${Math.floor(t[1] / CELL)}`;
    if (!chunks.has(k)) chunks.set(k, [[], [], [], []]);
    chunks.get(k)![t[2]].push([t, i]);
  });
  const near = treeShapes(1), far = treeShapes(0), group = new THREE.Group(), tint = new THREE.Color();
  const list: { cx: number; cz: number; hi: THREE.Group; lo: THREE.Group }[] = [];
  for (const [k, types] of chunks) {
    const [cx, cz] = k.split(',').map((n) => (+n + 0.5) * CELL), hi = new THREE.Group(), lo = new THREE.Group();
    types.forEach((ts, type) => {
      if (!ts.length) return;
      for (const [holder, shapes] of [[hi, near], [lo, far]] as const) {
        const m = new THREE.InstancedMesh(shapes[type], solid, ts.length);
        ts.forEach(([[x, z, , s], i], n) => {
          const r = hash(i);
          M.compose(P.set(x, heightAt(x, z) - 0.2, z), Q.setFromAxisAngle(UP, r * 6.283), S.set(s, s * (0.9 + hash(i + 9) * 0.25), s));
          m.setMatrixAt(n, M);
          m.setColorAt(n, tint.setHSL(0.22 + r * 0.08, 0.12, 0.82 + hash(i + 5) * 0.16));
        });
        m.castShadow = holder === hi;
        m.receiveShadow = holder === hi;
        m.computeBoundingSphere();
        holder.add(m);
      }
    });
    group.add(hi, lo);
    list.push({ cx, cz, hi, lo });
  }
  return {
    group,
    update(x: number, z: number) {
      for (const c of list) { const near = Math.hypot(c.cx - x, c.cz - z) < 150; c.hi.visible = near; c.lo.visible = !near; }
    },
  };
}

function instanced<T>(geo: THREE.BufferGeometry, items: T[], place: (it: T) => void, shadow = true) {
  const m = new THREE.InstancedMesh(geo, solid, items.length);
  items.forEach((it, i) => { place(it); m.setMatrixAt(i, M); });
  m.castShadow = shadow; m.receiveShadow = true;
  m.computeBoundingSphere();
  return m;
}

/** 글자판. lines = [[글, 크기, 굵기, 색, y]] */
function board(w: number, h: number, bg: string, lines: Line[], px = 128) {
  const cv = document.createElement('canvas');
  cv.width = w * px; cv.height = h * px;
  const g = cv.getContext('2d')!;
  g.fillStyle = bg; g.fillRect(0, 0, cv.width, cv.height);
  g.textAlign = 'center'; g.textBaseline = 'middle';
  for (const [text, size, weight, color, y] of lines) {
    g.fillStyle = color;
    let s = size * px;
    do g.font = `${weight} ${s}px ${FONT}`; while (g.measureText(text).width > cv.width * 0.92 && (s *= 0.93));
    g.fillText(text, cv.width / 2, y * cv.height);
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshLambertMaterial({ map: t })), back = front.clone();
  back.rotation.y = Math.PI; // 뒤에서도 글자가 바로 읽히게 한다
  back.position.z = -0.02;
  return new THREE.Group().add(front, back);
}

export function buildProps(map: MapData, heightAt: HeightAt) {
  const group = new THREE.Group();

  group.add(instanced(
    merge([part(new THREE.BoxGeometry(2.15, 1, 1, 3, 2, 2), '#6b8a54', { at: [0, 0.45, 0], rough: 0.09, shade: 0.4 })]),
    map.hedges, ([x, z, a, s]) => M.compose(P.set(x, heightAt(x, z), z), Q.setFromAxisAngle(UP, a), S.set(1, s, 0.95)), false,
  ));
  group.add(instanced(
    merge([box(0.07, 1, 0.07, '#8b9196', [-1, 0.6, 0]), ...[0.45, 0.75, 1.05].map((y) => box(2, 0.05, 0.05, '#a9afb3', [0, y, 0]))]),
    map.fences, ([x, z, a]) => M.compose(P.set(x, heightAt(x, z), z), Q.setFromAxisAngle(UP, a), S.set(1, 1, 1)), false,
  ));
  const face = (nx: number, nz: number) => Q.setFromAxisAngle(UP, Math.atan2(nx, nz));
  group.add(instanced( // 가로등: +z가 도로 쪽
    merge([part(new THREE.CylinderGeometry(0.07, 0.12, 8, 6), '#8d9498', { at: [0, 4, 0] }), box(0.08, 0.08, 2, '#8d9498', [0, 8.05, 0.9], [-0.16, 0, 0]), box(0.24, 0.12, 0.8, '#5d666c', [0, 8.25, 2.1])]),
    map.lamps, ([x, z, nx, nz]) => M.compose(P.set(x, heightAt(x, z), z), face(nx, nz), S.set(1, 1, 1)),
  ));
  group.add(instanced( // 버스 정류장
    merge([
      ...[-1.6, 1.6].map((x) => box(0.09, 2.5, 0.09, '#59646b', [x, 1.25, -0.6])), box(3.7, 0.1, 1.7, '#4f7f74', [0, 2.52, -0.1], [0.06, 0, 0]),
      box(3.2, 1.5, 0.04, '#b8cdd0', [0, 1.4, -0.62]), box(2.4, 0.08, 0.42, '#a4774d', [0, 0.52, -0.3]), box(0.08, 0.5, 0.3, '#59646b', [-1, 0.25, -0.3]), box(0.08, 0.5, 0.3, '#59646b', [1, 0.25, -0.3]),
      box(0.08, 2.9, 0.08, '#59646b', [2.3, 1.45, 0.3]),
    ]),
    map.stops, (s) => M.compose(P.set(s.x, heightAt(s.x, s.z) + 0.1, s.z), face(s.nx, s.nz), S.set(1, 1, 1)),
  ));
  for (const s of map.stops) {
    const b = board(1.5, 0.62, '#1f5fae', [['버스정류장', 0.13, 600, '#cfe0f5', 0.22], [s.name, 0.21, 700, '#fff', 0.62]]);
    const a = Math.atan2(s.nx, s.nz);
    b.rotation.y = a + Math.PI / 2; // 보행자가 걸어오는 방향에서 읽힌다
    b.position.set(s.x + Math.cos(a) * 2.3 + Math.sin(a) * 0.3, heightAt(s.x, s.z) + 2.75, s.z - Math.sin(a) * 2.3 + Math.cos(a) * 0.3);
    group.add(b);
  }
  const SIGN = ['#c8463b', '#2f6d4f', '#275a94', '#e0a32c'];
  map.signs.forEach((s, i) => {
    const b = board(4.2, 0.95, SIGN[i % SIGN.length], [[s.name, 0.52, 800, '#fff', 0.52]], 80);
    b.rotation.y = Math.atan2(s.nx, s.nz);
    b.position.set(s.x + s.nx * 0.15, heightAt(s.x, s.z) + 3.6 + s.row * 1.1, s.z + s.nz * 0.15);
    group.add(b);
  });
  for (const [name, x, z] of [['언남초등학교', -62, -33], ['신릉중학교', -442, -26], ['신릉초등학교', -372, -26], ['만골근린공원', -440, 158]] as [string, number, number][]) {
    const stone = new THREE.Mesh(new THREE.BoxGeometry(4.4, 1.3, 0.5), new THREE.MeshLambertMaterial({ color: '#b9b2a4' }));
    const label = board(4, 0.9, '#4a4f4b', [[name, 0.5, 700, '#f4efe2', 0.53]], 96), y = heightAt(x, z);
    const dir = roadDir(map, x, z);
    for (const m of [stone, label]) m.rotation.y = dir;
    stone.position.set(x, y + 0.7, z); label.position.set(x + Math.sin(dir) * 0.27, y + 0.75, z + Math.cos(dir) * 0.27);
    stone.castShadow = true;
    group.add(stone, label);
  }
  group.add(footbridge(map, heightAt, 9, -26), footbridge(map, heightAt, -395, 147));
  return group;
}

function nearestRoad(map: MapData, x: number, z: number) {
  let best = { d: 1e9, x, z, a: 0, w: 0 };
  for (const r of map.roads) if (r.s === 3) for (let i = 0; i < r.p.length - 1; i++) {
    const [a, b] = [r.p[i], r.p[i + 1]], dx = b[0] - a[0], dz = b[1] - a[1], L2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / L2)), px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(px - x, pz - z);
    if (d < best.d) best = { d, x: px, z: pz, a: Math.atan2(dx, dz), w: r.w };
  }
  return best;
}
const roadDir = (map: MapData, x: number, z: number) => { const n = nearestRoad(map, x, z); return Math.atan2(n.x - x, n.z - z); };

/** 승강기탑과 계단이 달린 보행육교 (로드뷰로 위치 확인, OSM에는 없음) */
function footbridge(map: MapData, heightAt: HeightAt, x: number, z: number) {
  const r = nearestRoad(map, x, z), H = 5.6, W = r.w / 2 + 3.6;
  const parts = [box(W * 2, 0.7, 3, '#b9bcb9', [0, H, 0])];
  for (const s of [1, -1]) {
    parts.push(box(W * 2, 0.08, 0.08, '#dfe2df', [0, H + 1.5, 1.4 * s]), box(W * 2, 0.08, 0.08, '#dfe2df', [0, H + 0.95, 1.4 * s]));
    for (let i = -W; i <= W; i += 1.2) parts.push(box(0.05, 1.2, 0.05, '#dfe2df', [i, H + 0.95, 1.4 * s]));
    parts.push(box(2.6, H + 4.4, 2.6, '#5c8a83', [s * (W + 1.3), (H + 4.4) / 2 - 0.3, 0]), box(3.3, 0.3, 3.3, '#6b7478', [s * (W + 1.3), H + 4.2, 0]));
    for (const cx of [-1.3, 1.3]) for (const cz of [-1.3, 1.3]) parts.push(box(0.16, H + 4.4, 0.16, '#737c80', [s * (W + 1.3) + cx, (H + 4.4) / 2 - 0.3, cz]));
    for (let y = 1.4; y < H + 4; y += 1.7) parts.push(box(2.7, 0.1, 2.7, '#737c80', [s * (W + 1.3), y, 0]));
    const n = 24; // 도로와 나란히 내려오는 계단
    for (let i = 0; i < n; i++) parts.push(box(2, 0.28, 0.46, '#a9aca8', [s * (W - 1), H - ((i + 0.5) * H) / n, 1.6 + i * 0.44]));
    for (const o of [-1, 1]) parts.push(box(0.07, 0.07, Math.hypot(H, n * 0.44), '#dfe2df', [s * (W - 1) + o, H / 2 + 1, 1.6 + n * 0.22], [Math.atan2(H, n * 0.44), 0, 0]));
  }
  const m = new THREE.Mesh(merge(parts), solid);
  m.position.set(r.x, heightAt(r.x, r.z), r.z);
  m.rotation.y = r.a;
  m.castShadow = m.receiveShadow = true;
  return m;
}
