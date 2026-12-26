// 지형, 바닥, 도로, 고속도로 방음벽
import * as THREE from 'three';
import type { AreaKind, HeightAt, MapData, Pt, TerrainData } from './types.ts';

const AREA_COLOR: Record<AreaKind | 'base', string> = {
  base: '#8b9670', residential: '#87986a', paved: '#a9a79c', school: '#b0aa92', golf: '#8fae66',
  forest: '#6b7d50', park: '#8ba566', grass: '#90aa69', fairway: '#a2c074', green: '#b4d18a',
  asphalt: '#7b7d7f', playground: '#c9764f', pitch: '#cdb083', water: '#5f9fb8',
};

export function createTerrain({ x0, z0, step, nx, nz, h }: TerrainData) {
  const at = (i: number, j: number) => h[j * nx + i] / 100;
  // 렌더링되는 삼각형과 같은 방식으로 보간해야 도로와 발이 지면에 정확히 붙는다
  const heightAt: HeightAt = (x, z) => {
    const u = Math.min(nx - 1.001, Math.max(0, (x - x0) / step)), v = Math.min(nz - 1.001, Math.max(0, (z - z0) / step));
    const i = Math.floor(u), j = Math.floor(v), fx = u - i, fz = v - j;
    const b = at(i, j + 1), c = at(i + 1, j);
    if (fx + fz <= 1) { const a = at(i, j); return a + (c - a) * fx + (b - a) * fz; }
    const d = at(i + 1, j + 1);
    return d + (b - d) * (1 - fx) + (c - d) * (1 - fz);
  };
  return { heightAt, at, x0, z0, step, nx, nz, w: (nx - 1) * step, d: (nz - 1) * step };
}

export type Terrain = ReturnType<typeof createTerrain>;
export interface Textures { paver: THREE.Texture; asphalt: THREE.Texture; grass: THREE.Texture }
interface LinePoint { x: number; z: number; nx: number; nz: number; d: number }

function groundTexture(map: MapData, T: Terrain, anisotropy: number) {
  const W = 4096, s = W / T.w, cv = document.createElement('canvas');
  cv.width = W; cv.height = Math.round(T.d * s);
  const g = cv.getContext('2d')!;
  g.fillStyle = AREA_COLOR.base;
  g.fillRect(0, 0, W, cv.height);
  for (const a of map.areas) {
    g.fillStyle = AREA_COLOR[a.k];
    g.beginPath();
    a.p.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo']((x - T.x0) * s, (z - T.z0) * s));
    g.fill();
    if (a.k === 'pitch') { g.strokeStyle = '#efe6d2'; g.lineWidth = 0.5 * s; g.stroke(); }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = anisotropy;
  t.flipY = false;
  return t;
}

/** 폴리라인을 잘게 나누고 각 점의 법선을 계산 */
export function sampleLine(p: Pt[], step: number): LinePoint[] {
  const o: Pt[] = [];
  for (let i = 0; i < p.length - 1; i++) {
    const L = Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]), n = Math.max(1, Math.ceil(L / step));
    for (let k = 0; k < n; k++) o.push([p[i][0] + ((p[i + 1][0] - p[i][0]) * k) / n, p[i][1] + ((p[i + 1][1] - p[i][1]) * k) / n]);
  }
  o.push(p.at(-1)!);
  let d = 0;
  return o.map(([x, z], i) => {
    const a = o[Math.max(0, i - 1)], b = o[Math.min(o.length - 1, i + 1)], L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    if (i) d += Math.hypot(x - o[i - 1][0], z - o[i - 1][1]);
    return { x, z, nx: -(b[1] - a[1]) / L, nz: (b[0] - a[0]) / L, d };
  });
}

class Sheet { // 지면에 붙는 얇은 면 묶음
  pos: number[] = [];
  tex: number[] = [];
  idx: number[] = [];
  constructor(private heightAt: HeightAt, private lift: number, private uv: number) {}
  vert(x: number, z: number) {
    this.pos.push(x, this.heightAt(x, z) + this.lift, z);
    this.tex.push(x / this.uv, z / this.uv);
    return this.pos.length / 3 - 1;
  }
  ribbon(line: LinePoint[], from: number, to: number, keep: (s: LinePoint) => boolean = () => true) {
    const cols = Math.max(1, Math.ceil((to - from) / 3));
    let prev: number[] | null = null;
    for (const s of line) {
      if (!keep(s)) { prev = null; continue; }
      const row: number[] = [];
      for (let c = 0; c <= cols; c++) { const o = from + ((to - from) * c) / cols; row.push(this.vert(s.x + s.nx * o, s.z + s.nz * o)); }
      if (prev) for (let c = 0; c < cols; c++) this.idx.push(prev[c], row[c], prev[c + 1], prev[c + 1], row[c], row[c + 1]);
      prev = row;
    }
  }
  disc(x: number, z: number, r: number) {
    const o = this.vert(x, z), n = 16, ring: number[] = [];
    for (let i = 0; i < n; i++) ring.push(this.vert(x + Math.cos((i / n) * 6.2832) * r, z + Math.sin((i / n) * 6.2832) * r));
    for (let i = 0; i < n; i++) this.idx.push(o, ring[(i + 1) % n], ring[i]);
  }
  mesh(mat: THREE.Material) {
    // 폴리라인 방향과 무관하게 모든 삼각형이 위를 보게 한다
    const { pos: p, idx } = this;
    for (let i = 0; i < idx.length; i += 3) {
      const [a, b, c] = [idx[i] * 3, idx[i + 1] * 3, idx[i + 2] * 3];
      if ((p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]) < 0) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.tex, 2));
    g.setIndex(this.idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, mat);
    m.receiveShadow = true;
    return m;
  }
}

export function buildGround(map: MapData, T: Terrain, tex: Textures, anisotropy: number) {
  const group = new THREE.Group(), { heightAt } = T;
  const lines = map.roads.map((r) => ({ ...r, line: sampleLine(r.p, 3) }));

  // 도로 아래 지형은 살짝 낮춰 도로를 뚫고 나오지 않게 한다
  const sink = new Uint8Array(T.nx * T.nz);
  const mark = (x: number, z: number, r: number) => {
    const n = Math.ceil(r / T.step) + 1, ci = Math.round((x - T.x0) / T.step), cj = Math.round((z - T.z0) / T.step);
    for (let j = Math.max(0, cj - n); j <= Math.min(T.nz - 1, cj + n); j++)
      for (let i = Math.max(0, ci - n); i <= Math.min(T.nx - 1, ci + n); i++)
        if (Math.hypot(T.x0 + i * T.step - x, T.z0 + j * T.step - z) < r) sink[j * T.nx + i] = 1;
  };
  for (const r of lines) if (!r.foot) for (const s of r.line) mark(s.x, s.z, r.w / 2 + r.s + 1);

  const pos = new Float32Array(T.nx * T.nz * 3), uv = new Float32Array(T.nx * T.nz * 2), idx: number[] = [];
  for (let j = 0; j < T.nz; j++)
    for (let i = 0; i < T.nx; i++) {
      const k = j * T.nx + i;
      pos.set([T.x0 + i * T.step, T.at(i, j) - sink[k] * 0.18, T.z0 + j * T.step], k * 3);
      uv.set([i / (T.nx - 1), j / (T.nz - 1)], k * 2);
      if (i < T.nx - 1 && j < T.nz - 1) idx.push(k, k + T.nx, k + 1, k + 1, k + T.nx, k + T.nx + 1);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  const ground = new THREE.MeshLambertMaterial({ map: groundTexture(map, T, anisotropy) });
  ground.onBeforeCompile = (s) => {
    s.uniforms.uDetail = { value: tex.grass };
    s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec2 vW;\nvoid main() {\n vW = position.xz;');
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', 'uniform sampler2D uDetail; varying vec2 vW;\nvoid main() {')
      .replace('#include <map_fragment>', `#include <map_fragment>
        float d1 = texture2D(uDetail, vW / 5.0).g, d2 = texture2D(uDetail, vW / 47.0).g;
        diffuseColor.rgb *= 1.0 + (d1 - 0.6) * 1.7 + (d2 - 0.6) * 1.5;`);
  };
  const land = new THREE.Mesh(g, ground);
  land.receiveShadow = true;
  group.add(land);

  const layer = (lift: number, uv: number) => new Sheet(heightAt, lift, uv);
  const walk = layer(0.1, 4), curb = layer(0.12, 4), trail = layer(0.09, 4), minor = layer(0.14, 6), major = layer(0.16, 6);
  const red = layer(0.18, 6), white = layer(0.21, 1), yellow = layer(0.21, 1), lawn = layer(0.24, 5), edge = layer(0.22, 4);
  const nearJ = (s: LinePoint, m: number) => map.junctions.some((j) => (j[0] - s.x) ** 2 + (j[1] - s.z) ** 2 < (j[2] + m) ** 2);
  const nearX = (s: LinePoint) => map.crossings.some((c) => (c[0] - s.x) ** 2 + (c[1] - s.z) ** 2 < 36);
  for (const r of lines) {
    const h = r.w / 2, a = r.line[0], b = r.line.at(-1)!;
    if (r.foot) { trail.ribbon(r.line, -h, h); continue; }
    if (r.s) { walk.ribbon(r.line, r.oneSide ? 0 : -h - r.s, h + r.s); curb.ribbon(r.line, -h - 0.3, h + 0.3); }
    const main = r.s === 3, road = main ? major : minor;
    road.ribbon(r.line, -h, h);
    road.disc(a.x, a.z, h); road.disc(b.x, b.z, h);
    if (!main || r.k === 'trunk') continue;
    const fine = sampleLine(r.p, 1.5), free = (s: LinePoint) => !nearJ(s, 1.5) && !nearX(s);
    const med = (s: LinePoint) => !!r.median && s.x > -132 && s.x < 28;
    const lane = r.w > 20 ? 3.3 : r.w > 12 ? (r.w - (r.median ? 4 : 0)) / 4 : 0;
    yellow.ribbon(fine, h - 0.55, h - 0.4, free); yellow.ribbon(fine, -h + 0.4, -h + 0.55, free);
    const plain = (s: LinePoint) => free(s) && !med(s);
    yellow.ribbon(fine, 0.1, 0.25, plain); yellow.ribbon(fine, -0.25, -0.1, plain);
    if (lane) for (let o = lane; o < h - 2; o += lane) for (const side of [1, -1]) {
      const c = (r.median ? o + 2 : o) * side;
      white.ribbon(fine, c - 0.07, c + 0.07, (s) => free(s) && s.d % 8 < 4);
    }
    if (r.median) {
      red.ribbon(fine, -h + 0.9, h - 0.9, (s) => s.x > -165 && s.x < 40);
      edge.ribbon(fine, -1.9, 1.9, med);
      lawn.ribbon(fine, -1.65, 1.65, med);
    }
  }
  for (const [x, z, dx, dz, w, school] of map.crossings) // 횡단보도: 진행 방향으로 긴 막대를 도로 폭만큼 반복
    for (let o = -w / 2 + 0.7; o < w / 2 - 0.4; o += 1) {
      const cx = x - dz * o, cz = z + dx * o;
      (school ? yellow : white).ribbon(sampleLine([[cx - dx * 2, cz - dz * 2], [cx + dx * 2, cz + dz * 2]], 2), -0.25, 0.25);
    }

  const lam = (color: string, map?: THREE.Texture) => new THREE.MeshLambertMaterial({ color, map: map ?? null });
  group.add(
    walk.mesh(lam('#e6e1da', tex.paver)), curb.mesh(lam('#c9c8c2')), trail.mesh(lam('#e0d0b6', tex.paver)),
    minor.mesh(lam('#e2e3e8', tex.asphalt)), major.mesh(lam('#e2e3e8', tex.asphalt)), red.mesh(lam('#ff9482', tex.asphalt)),
    white.mesh(lam('#f1f0ea')), yellow.mesh(lam('#e9b131')), edge.mesh(lam('#c9c8c2')), lawn.mesh(lam('#8ba566')),
  );
  group.add(buildMotorway(map, T, tex));
  return group;
}

const DECK = 1.8;
function buildMotorway({ motorway: m, tunnels }: MapData, T: Terrain, tex: Textures) {
  const group = new THREE.Group();
  const deck = new Sheet(T.heightAt, DECK, 6), paint = new Sheet(T.heightAt, DECK + 0.05, 1);
  // 두 방음벽 사이 전체를 상판으로 덮는다
  const S = m.wallS, N = m.wallN;
  const zAt = (L: Pt[], x: number) => { const i = Math.max(1, L.findIndex((p) => p[0] >= x)); const [a, b] = [L[i - 1], L[i]]; return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]); };
  let prev: number[] | null = null;
  for (let x = S[0][0] + 1; x < S.at(-1)![0] - 1; x += 6) {
    const z0 = zAt(S, x), z1 = zAt(N, x), row: number[] = [];
    for (let c = 0; c <= 12; c++) row.push(deck.vert(x, z0 + ((z1 - z0) * c) / 12));
    if (prev) for (let c = 0; c < 12; c++) deck.idx.push(prev[c], row[c], prev[c + 1], prev[c + 1], row[c], row[c + 1]);
    prev = row;
  }
  for (const l of m.lanes) for (const o of [-5.1, -1.7, 1.7, 5.1]) paint.ribbon(sampleLine(l, 4), o - 0.08, o + 0.08, (s) => s.d % 16 < 8);
  group.add(deck.mesh(new THREE.MeshLambertMaterial({ color: '#e2e3e8', map: tex.asphalt })), paint.mesh(new THREE.MeshLambertMaterial({ color: '#f1f0ea' })));

  const parts = { concrete: [] as number[], sound: [] as number[], glass: [] as number[], cap: [] as number[] };
  const quad = (list: number[], a: Pt, b: Pt, y0a: number, y0b: number, y1a: number, y1b: number) => list.push(a[0], y0a, a[1], b[0], y0b, b[1], b[0], y1b, b[1], a[0], y0a, a[1], b[0], y1b, b[1], a[0], y1a, a[1]);
  const posts: [number, number, number][] = [];
  for (const L of [S, N]) for (let i = 0; i < L.length - 1; i++) {
    const [a, b] = [L[i], L[i + 1]], ha = T.heightAt(...a) + DECK, hb = T.heightAt(...b) + DECK;
    quad(parts.concrete, a, b, ha - 4, hb - 4, ha + 1, hb + 1);
    quad(parts.sound, a, b, ha + 1, hb + 1, ha + 4.5, hb + 4.5);
    quad(parts.glass, a, b, ha + 4.5, hb + 4.5, ha + 10.5, hb + 10.5);
    quad(parts.cap, a, b, ha + 10.5, hb + 10.5, ha + 10.9, hb + 10.9);
    for (let k = 0; k < 3; k++) posts.push([a[0] + ((b[0] - a[0]) * k) / 3, ha + ((hb - ha) * k) / 3, a[1] + ((b[1] - a[1]) * k) / 3]);
  }
  const color = { concrete: '#9c9a92', sound: '#a88f86', glass: '#cfc4b4', cap: '#5d6266' };
  for (const k of Object.keys(parts) as (keyof typeof parts)[]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(parts[k], 3));
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: color[k], side: THREE.DoubleSide })));
  }
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.3, 10, 0.5), new THREE.MeshLambertMaterial({ color: '#5d6266' }), posts.length);
  posts.forEach(([x, y, z], i) => pm.setMatrixAt(i, new THREE.Matrix4().setPosition(x, y + 5.8, z)));
  group.add(pm);

  // 굴다리 입구
  for (const t of tunnels) for (let i = 0; i < t.length - 1; i++) {
    const [a, b] = t[i][1] > t[i + 1][1] ? [t[i], t[i + 1]] : [t[i + 1], t[i]];
    const za = zAt(S, a[0]), zb = zAt(S, b[0]);
    if (!(a[1] > za && b[1] < zb) && Math.abs(a[1] - za) > 12) continue;
    const y = T.heightAt(a[0], za);
    const frame = new THREE.Mesh(new THREE.BoxGeometry(8, 4.4, 1.4), new THREE.MeshLambertMaterial({ color: '#b5b2a8' }));
    const hole = new THREE.Mesh(new THREE.PlaneGeometry(6, 3.5), new THREE.MeshBasicMaterial({ color: '#17191b' }));
    frame.position.set(a[0], y + 1.9, za + 0.3); hole.position.set(a[0], y + 1.7, za + 1.02);
    group.add(frame, hole);
  }
  return group;
}
