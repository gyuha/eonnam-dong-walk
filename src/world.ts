// 지형, 바닥, 도로, 고속도로 방음벽
import * as THREE from 'three';
import { FONT, canvasTexture } from './kit.ts';
import type { AreaKind, HeightAt, LaneKind, MapData, Pt, TerrainData } from './types.ts';

const AREA_COLOR: Record<AreaKind | 'base', string> = {
  base: '#6f7455', residential: '#6d7354', paved: '#a9a79c', school: '#a59d86', golf: '#87a45f',
  forest: '#575440', park: '#74804f', grass: '#7f9558', fairway: '#97b86c', green: '#aacb80',
  asphalt: '#a3a695', playground: '#b58d7c', pitch: '#c9b08a', water: '#5f8fa3',
};
const BELT = '#55523c'; // 도로변 숲띠 바닥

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
export interface Textures { paver: THREE.Texture; asphalt: THREE.Texture; grass: THREE.Texture; block: THREE.Texture; rock: THREE.Texture; ivy: THREE.Texture }
interface LinePoint { x: number; z: number; nx: number; nz: number; d: number }

function groundTexture(map: MapData, T: Terrain, anisotropy: number) {
  const W = 4096, s = W / T.w, cv = document.createElement('canvas');
  cv.width = W; cv.height = Math.round(T.d * s);
  const g = cv.getContext('2d')!;
  g.fillStyle = AREA_COLOR.base;
  g.fillRect(0, 0, W, cv.height);
  const belt = () => {
    g.strokeStyle = BELT;
    for (const r of map.roads) if (r.s === 3) {
      g.lineWidth = (r.w + 50) * s;
      g.beginPath();
      r.p.forEach(([x, z], i) => g[i ? 'lineTo' : 'moveTo']((x - T.x0) * s, (z - T.z0) * s));
      g.stroke();
    }
  };
  let belted = false;
  for (const a of map.areas) {
    if (!belted && !['forest', 'residential', 'paved'].includes(a.k)) { belt(); belted = true; }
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
  disc(x: number, z: number, r: number) { // 지형 굴곡을 따라가도록 동심원으로 나눈다
    const n = 24, rings = Math.ceil(r / 3), o = this.vert(x, z);
    let prev: number[] = Array(n).fill(o);
    for (let k = 1; k <= rings; k++) {
      const q = (r * k) / rings, ring = Array.from({ length: n }, (_, i) => this.vert(x + Math.cos((i / n) * 6.2832) * q, z + Math.sin((i / n) * 6.2832) * q));
      for (let i = 0; i < n; i++) this.idx.push(prev[i], ring[(i + 1) % n], ring[i], prev[i], prev[(i + 1) % n], ring[(i + 1) % n]);
      prev = ring;
    }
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
        diffuseColor.rgb *= 1.0 + (d1 - 0.6) * 2.6 + (d2 - 0.6) * 2.2;`);
  };
  const land = new THREE.Mesh(g, ground);
  land.receiveShadow = true;
  group.add(land);

  const layer = (lift: number, uv: number) => new Sheet(heightAt, lift, uv);
  const walk = layer(0.1, 4), strip = layer(0.115, 4), curb = layer(0.12, 4), trail = layer(0.09, 4), minor = layer(0.14, 6), major = layer(0.16, 6);
  const red = layer(0.18, 6), white = layer(0.21, 1), yellow = layer(0.21, 1), lawn = layer(0.3, 5), edge = layer(0.22, 4), cobble = layer(0.24, 1.5), tactile = layer(0.13, 0.6);
  const nearJ = (s: LinePoint, m: number) => map.junctions.some((j) => (j[0] - s.x) ** 2 + (j[1] - s.z) ** 2 < (j[2] + m) ** 2) || map.aprons.some((a) => a[2] === 14 && (a[0] - s.x) ** 2 + (a[1] - s.z) ** 2 < 484);
  const nearX = (s: LinePoint) => map.crossings.some((c) => !c[6] && (c[0] - s.x) ** 2 + (c[1] - s.z) ** 2 < 25);
  for (const r of lines) {
    const h = r.w / 2, a = r.line[0], b = r.line.at(-1)!;
    if (r.foot) { trail.ribbon(r.line, -h, h); continue; }
    if (r.s) { walk.ribbon(r.line, r.oneSide ? 0 : -h - r.s, h + r.s); curb.ribbon(r.line, -h - 0.25, h + 0.25); }
    if (r.lane === 'east') major.ribbon(r.line, -h - 5.5, -h, (s) => s.x > 176 && s.x < 232); // 길가 정차 공간
    if (r.lane === 'east') strip.ribbon(r.line, h + r.s - 1.1, h + r.s); // 보도 안쪽 붉은 벽돌 띠
    const road = r.s === 3 ? major : minor;
    road.ribbon(r.line, -h, h);
    road.disc(a.x, a.z, h); road.disc(b.x, b.z, h);
    if (r.lane) paintLanes(r.lane, r.p, h, { red, white, yellow, edge, lawn, major, walk }, r.lane === 'median' ? () => true : (s) => !nearJ(s, 1.5) && !nearX(s));
  }
  for (const [x, z, r] of map.aprons) { walk.disc(x, z, r + 3); curb.disc(x, z, r + 0.25); major.disc(x, z, r); }
  for (const [x, z, dx, dz, w, school, bare] of map.crossings) { // 횡단보도: 진행 방향으로 긴 막대를 도로 폭만큼 반복
    for (let o = -w / 2 + 0.6; o < w / 2 - 0.3; o += 1.05) {
      const cx = x - dz * o, cz = z + dx * o;
      (school ? yellow : white).ribbon(sampleLine([[cx - dx * 2.6, cz - dz * 2.6], [cx + dx * 2.6, cz + dz * 2.6]], 2), -0.27, 0.27);
    }
    if (!bare && !(x > -90 && x < 40)) for (const dir of [1, -1]) { // 정지선: 다가오는 차로에만
      const at = (o: number): Pt => [x - dx * dir * 5 - dz * dir * o, z - dz * dir * 5 + dx * dir * o];
      white.ribbon(sampleLine([at(0.4), at(w / 2 - 0.6)], 2), -0.18, 0.18);
    }
    if (!bare) for (const side of [1, -1]) { // 보도의 노란 점자블록
      const o = (w / 2 + 1.35) * side, cx = x - dz * o, cz = z + dx * o;
      tactile.ribbon(sampleLine([[cx - dx * 2.8, cz - dz * 2.8], [cx + dx * 2.8, cz + dz * 2.8]], 2), -1, 1);
    }
  }

  cobble.disc(49.5, -43, 9.6); lawn.disc(49.5, -43, 7); // 회전교차로 가운데 섬
  red.disc(67.4, -47.8, 3.4); red.ribbon(sampleLine([[-68.5, 12.5], [-80, 18.5]], 2), -2.6, 2.6); // 회전교차로와 기흥파크뷰 동쪽 진입부
  for (const l of HATCH) yellow.ribbon(sampleLine(l, 1.5), -0.08, 0.08);
  // 만골근린공원 주차장의 황색조 잔디블록
  const lot = layer(0.12, 0.9), park = map.areas.find((a) => a.k === 'asphalt' && inside(-515, 195, a.p))!;
  for (let x = -545; x < -485; x++) for (let z = 170; z < 245; z++) if (inside(x + 0.5, z + 0.5, park.p)) {
    const [a, b, c, d] = [lot.vert(x, z), lot.vert(x + 1, z), lot.vert(x + 1, z + 1), lot.vert(x, z + 1)];
    lot.idx.push(a, b, c, a, c, d);
  }

  edge.ribbon(sampleLine([...park.p, park.p[0]], 1), -0.12, 0.12); // 주차장 연석
  tactile.ribbon(sampleLine([[-580.5, 9.4], [-588.7, 12.9]], 1), -0.9, 0.9); // 신릉공원 앞 점자블록
  const turf = canvasTexture(128, 128, (g) => { g.fillStyle = '#96946a'; g.fillRect(0, 0, 128, 128); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { g.fillStyle = (i + j) % 2 ? '#c4b88f' : '#b5aa84'; g.fillRect(i * 32 + 3, j * 32 + 3, 26, 26); g.fillStyle = '#a19d74'; g.fillRect(i * 32 + 11, j * 32 + 11, 10, 10); } });
  turf.wrapS = turf.wrapT = THREE.RepeatWrapping;
  const lam = (color: string, map?: THREE.Texture) => new THREE.MeshLambertMaterial({ color, map: map ?? null });
  // 노면의 세월: 얼룩, 때운 자국, 균열. 도색은 닳아 군데군데 벗겨진다
  const worn = (m: THREE.MeshLambertMaterial, paint = false) => {
    m.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('void main() {', 'varying vec2 vW;\nvoid main() {\n vW = position.xz;');
      s.fragmentShader = s.fragmentShader.replace('void main() {', `varying vec2 vW;
        float h2(vec2 p) { p = fract(p * vec2(0.1031, 0.1137)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x * 7.13); }
        float n2(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y); }
        float edge(vec2 p) { vec2 i = floor(p), f = fract(p); float a = 9., b = 9.; // 보로노이 칸의 경계까지 거리
          for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 g = vec2(x, y), c = i + g; float d = length(g + vec2(h2(c), h2(c + 57.0)) - f); if (d < a) { b = a; a = d; } else b = min(b, d); }
          return b - a; }
        void main() {`).replace('#include <map_fragment>', `#include <map_fragment>
        float big = n2(vW * 0.09) * 0.6 + n2(vW * 0.31) * 0.4, fine = n2(vW * 5.0) * 0.6 + n2(vW * 13.0) * 0.4;` + (paint ? `
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.3), smoothstep(0.6, 0.85, fine * 0.75 + big * 0.35) * 0.6);` : `
        vec2 w = vW + (vec2(n2(vW * 3.0), n2(vW * 3.0 + 40.0)) - 0.5) * 0.35;
        float near = 1.0 - smoothstep(12.0, 45.0, vFogDepth), a = edge(w * 0.16), b = edge(w * 1.7);
        float crack = (1.0 - smoothstep(0.004, 0.012, a)) * smoothstep(0.45, 0.55, n2(vW * 0.13 + 70.0)) + (1.0 - smoothstep(0.03, 0.12, b)) * smoothstep(0.62, 0.7, big);
        vec2 c = floor(vW / vec2(5.0, 4.0)), q = abs(fract(vW / vec2(5.0, 4.0)) - 0.5);
        float patchy = step(0.9, h2(c + 3.0)) * step(q.x, 0.36) * step(q.y, 0.3);
        diffuseColor.rgb *= (0.72 + big * 0.5) * (0.9 + fine * 0.2) * (1.0 - min(1.0, crack) * 0.32 * near) * (1.0 - patchy * 0.3);`));
    };
    return m;
  };
  group.add(
    walk.mesh(lam('#c9c8c4', tex.paver)), strip.mesh(lam('#a8736a', tex.paver)), curb.mesh(lam('#bcbdbb')), trail.mesh(lam('#c9b99c', tex.paver)),
    minor.mesh(worn(lam('#c2c1bc', tex.asphalt))), major.mesh(worn(lam('#c2c1bc', tex.asphalt))), red.mesh(worn(lam('#e78c82', tex.asphalt))),
    white.mesh(worn(lam('#cfcfca'), true)), yellow.mesh(worn(lam('#dba41e'), true)), edge.mesh(lam('#bcbdbb')), cobble.mesh(lam('#dddcd8', tex.paver)), lot.mesh(lam('#ffffff', turf)), lawn.mesh(lam('#7c8652')), tactile.mesh(lam('#e6b93c')),
  );
  group.add(roadText(map, heightAt), buildMotorway(map, T, tex));
  return group;
}

const inside = (x: number, z: number, p: Pt[]) => p.reduce((c, [xi, zi], i) => { const [xj, zj] = p[(i || p.length) - 1]; return zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi ? !c : c; }, false);
/** 회전교차로 남동 출구의 노란 빗금 */
const HATCH: Pt[][] = (() => {
  const at = (t: number, bulge: number): Pt => { const a = -0.5 + t * 1.25, q = 18.2 - bulge * Math.sin(t * Math.PI) * 4.6; return [55 + Math.cos(a) * q, -40 + Math.sin(a) * q]; };
  const arc = (bulge: number) => Array.from({ length: 13 }, (_, i) => at(i / 12, bulge));
  return [arc(0), arc(1), ...Array.from({ length: 11 }, (_, i): Pt[] => [at((i + 0.7) / 12, 0), at((i + 1.2) / 12, 1)])];
})();

/** 구간별 차선. o 는 진행 방향 오른쪽이 + 인 중심선 거리 */
function paintLanes(lane: LaneKind, p: Pt[], h: number, L: Record<'red' | 'white' | 'yellow' | 'edge' | 'lawn' | 'major' | 'walk', Sheet>, free: (s: LinePoint) => boolean) {
  const line = sampleLine(p, 1.5), dash = (s: LinePoint) => free(s) && s.d % 8 < 4;
  const solidLine = (sheet: Sheet, o: number, keep = free) => sheet.ribbon(line, o - 0.075, o + 0.075, keep);
  const double = (o: number, keep = free) => { solidLine(L.yellow, o - 0.17, keep); solidLine(L.yellow, o + 0.17, keep); };
  if (lane === 'east') { // 3차로: 황색 실선 하나, 흰 가장자리선
    solidLine(L.yellow, -1.7);
    solidLine(L.white, h - 0.5, (s) => free(s) && s.x > 150 && s.x < 505); solidLine(L.yellow, h - 0.5, (s) => free(s) && s.x >= 505); for (const o of [0.35, 0.65]) solidLine(L.yellow, h - o, (s) => s.x > 76 && s.x <= 150); solidLine(L.white, -h + 0.5); solidLine(L.white, 1.7, dash);
    // 회전교차로 쪽 입구: 북쪽으로 넓어지며 노란 빗금 섬과 붉은 차로가 있다
    const mouth = (a: number, b: number) => (s: LinePoint) => s.x > a && s.x < b;
    L.major.ribbon(line, -h - 7, -h, mouth(66, 124)); L.edge.ribbon(line, -h - 7.3, -h - 7, mouth(66, 124)); L.walk.ribbon(line, -h - 10.5, -h - 7.3, mouth(70, 124));
    L.red.ribbon(line, -h - 4.4, -h - 1.2, mouth(66, 122));
    const nose = (s: LinePoint) => -1.8 - 4.6 * Math.max(0, Math.min(1, (112 - s.x) / 34));
    line.forEach((s, i) => {
      const e = line[i + 1], f = line[i + 2];
      if (!f || s.x < 68 || s.x > 112) return;
      const stroke = (a: LinePoint, oa: number, b: LinePoint, ob: number) => L.yellow.ribbon(sampleLine([[a.x + a.nx * oa, a.z + a.nz * oa], [b.x + b.nx * ob, b.z + b.nz * ob]], 1), -0.08, 0.08);
      stroke(s, nose(s), e, nose(e));
      if (i % 2 === 0) stroke(s, -1.8, f, nose(f));
    });
    return;
  }
  if (lane === 'median') { // 언남초 앞: 방향별 붉은 1차로와 소나무 중앙분리대
    for (const side of [1, -1]) {
      const c = 5 * side;
      L.red.ribbon(line, c - 1.75, c + 1.75, (s) => s.x < 47);
      solidLine(L.yellow, c - 1.95); solidLine(L.yellow, c + 1.95);
    }
    // 붉은 차로와 연석 사이의 노란 빗금
    line.forEach((s, i) => { if (i % 4 === 0 && i + 2 < line.length && s.x > -84 && s.x < 40) for (const o of [6.95, -6.95]) { const e = line[i + 2], q = o + Math.sign(o) * 1.4; L.yellow.ribbon(sampleLine([[s.x + s.nx * o, s.z + s.nz * o], [e.x + e.nx * q, e.z + e.nz * q]], 1.5), -0.07, 0.07); } });
    const med = (s: LinePoint) => s.x > -84 && s.x < 36;
    L.edge.ribbon(line, -1.75, 1.75, med); L.lawn.ribbon(line, -1.5, 1.5, med);
    return;
  }
  solidLine(L.yellow, h - 0.4); solidLine(L.yellow, -h + 0.4);
  if (lane === 'red') L.red.ribbon(line, -h + 0.7, h - 0.7, (s) => s.x < -179 || (s.x > -161 && s.x < -130) || s.x > -118.5);
  if (lane === 'three') { // 새천년로: 북쪽 2차로 + 남쪽 1차로. 스쿨존 구간만 붉다
    double(-1.8);
    solidLine(L.white, 1.9, dash);
    L.red.ribbon(line, -1.5, h - 0.6, (s) => s.x < -549 && s.x > -592);
    L.red.ribbon(line, -h + 0.6, h - 0.6, (s) => s.x < -457 && s.x > -478);
    return;
  }
  if (lane === 'post') solidLine(L.yellow, -h + 0.4, (s) => s.z > 222 && s.z < 266);
  if (lane === 'post') L.red.ribbon(line, -h + 0.7, h - 0.7, (s) => s.z > 62 && s.z < 205);
  double(0);
  const w = h > 10 ? 3.3 : h / 2;
  for (let o = w; o < h - 2; o += w) for (const side of [1, -1]) solidLine(L.white, o * side, dash);
}

/** 노면 글자: [도로, x 또는 z, 중심선 거리, 읽는 방향(1 = 선 방향), 글자, 폭, 길이] */
const TEXTS: [road: string, at: number, axis: 0 | 1, off: number, dir: 1 | -1, text: string, w: number, l: number][] = [
  ['기흥로116번길', -112, 0, 1.9, 1, '30', 2.6, 4.2], ['기흥로116번길', -112, 0, 5.4, 1, '30', 2.6, 4.2],
  ['기흥로116번길', -103, 0, 1.9, 1, '어린이|보호구역', 2.8, 6], ['기흥로116번길', -103, 0, 5.4, 1, '어린이|보호구역', 2.8, 6],
  ['기흥로116번길', -263, 0, 1.8, 1, '30', 2.6, 4.2], ['기흥로116번길', -258, 0, 1.8, 1, '어린이|보호구역', 2.8, 6],
  ...[-5.4, -1.9].map((o): (typeof TEXTS)[number] => ['기흥로116번길', -274, 0, o, 1, '[종점]', 3, 2.6]), ...[1.9, 5.4].map((o): (typeof TEXTS)[number] => ['기흥로116번길', -274, 0, o, 1, '[기점]', 3, 2.6]),
  ['기흥로116번길', -168, 0, -1.9, -1, '↑', 1.4, 5], ['기흥로116번길', -168, 0, -5.4, -1, '↑', 1.4, 5], ['기흥로116번길', 96, 0, 0, 1, '30', 2.6, 4.2], ['기흥로116번길', 103, 0, 0, 1, '어린이|보호구역', 2.8, 6],
  ['기흥로116번길', 430, 0, -3.4, 1, '↑', 1.2, 5], ['기흥로116번길', -114, 0, -2.6, -1, '↰', 1.8, 4.6], ['기흥로116번길', -112, 0, -6.2, -1, '↑', 1.4, 5], ['기흥로116번길', -104, 0, -6.2, -1, '↑', 1.4, 5], ['기흥로116번길', -188, 0, 2, 1, '↰', 1.8, 4.6], ['기흥로116번길', -188, 0, 5.4, 1, '↑', 1.4, 5], ['기흥로116번길', -197, 0, 2, 1, '어린이|보호구역', 2.8, 6], ['기흥로116번길', -197, 0, 5.4, 1, '어린이|보호구역', 2.8, 6], ['새천년로', -362, 0, -3.8, -1, '↰', 1.8, 4.6], ['기흥로116번길', -78, 0, -5, -1, '30', 2.4, 4],
  ['새천년로', -551.5, 0, 0, 1, '30', 2.4, 3.6], ['새천년로', -551.5, 0, 3.4, 1, '30', 2.4, 3.6], ['새천년로', -557, 0, 0, 1, '어린이|보호구역', 2.6, 5], ['새천년로', -557, 0, 3.4, 1, '어린이|보호구역', 2.6, 5],
  ['새천년로', -466, 0, 0, 1, '↑', 1.4, 5], ['새천년로', -466, 0, 3.6, 1, '↑', 1.4, 5], ['새천년로', -372, 0, -3.8, -1, '↑', 1.4, 5], ['새천년로', -690, 0, -3.8, -1, '어린이|보호구역', 2.8, 6],
  ['새천년로26번길', 128, 1, -1.9, 1, '여기부터|속도를 줄이세요', 3, 9], ['새천년로26번길', 128, 1, -5.2, 1, '여기부터|속도를 줄이세요', 3, 9], ['새천년로26번길', 130, 1, 1.9, 1, '30', 2.6, 4.2], ['새천년로26번길', 130, 1, 5.2, 1, '30', 2.6, 4.2],
];
function roadText(map: MapData, heightAt: HeightAt) {
  const group = new THREE.Group(), mats = new Map<string, THREE.Material>();
  for (const [road, at, axis, off, dir, text, w, l] of TEXTS) {
    let best: { d: number; s: LinePoint } | null = null;
    for (const r of map.roads) if (r.name === road) for (const s of sampleLine(r.p, 1)) { const d = Math.abs((axis ? s.z : s.x) - at); if (!best || d < best.d) best = { d, s }; }
    if (!mats.has(text)) mats.set(text, new THREE.MeshLambertMaterial({ alphaTest: 0.4, map: canvasTexture(256, Math.round((256 * l) / w), (g) => {
      const W = 256, H = g.canvas.height;
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = g.strokeStyle = '#ecece8';
      const write = (t: string, y: number, hh: number, ww = W * 0.92) => { g.save(); g.translate(W / 2, y); g.font = `800 100px ${FONT}`; g.scale(ww / g.measureText(t).width, hh / 92); g.fillText(t, 0, 4); g.restore(); };
      if (text === '30') { g.lineWidth = 22; g.beginPath(); g.ellipse(W / 2, H / 2, W / 2 - 13, H / 2 - 13, 0, 0, 7); g.stroke(); g.strokeStyle = '#c8605c'; g.lineWidth = 9; g.beginPath(); g.ellipse(W / 2, H / 2, W / 2 - 6, H / 2 - 6, 0, 0, 7); g.stroke(); write('30', H / 2, H * 0.5, W * 0.6); }
      else if (text === '↑') { g.fillRect(W / 2 - 22, H * 0.3, 44, H * 0.7); g.beginPath(); g.moveTo(W / 2, 0); g.lineTo(W * 0.95, H * 0.34); g.lineTo(W * 0.05, H * 0.34); g.fill(); }
      else if (text === '↰') { g.fillRect(W * 0.62, H * 0.3, 44, H * 0.7); g.fillRect(W * 0.3, H * 0.24, W * 0.5, 70); g.beginPath(); g.moveTo(0, H * 0.3); g.lineTo(W * 0.42, H * 0.1); g.lineTo(W * 0.42, H * 0.5); g.fill(); }
      else if (text[0] === '[') { g.strokeStyle = '#eeb41f'; g.lineWidth = 16; g.strokeRect(8, 8, W - 16, H - 16); write(text.slice(1, -1), H / 2, H * 0.62, W * 0.7); }
      else { const t = text.split('|'); t.forEach((v, i) => write(v, (H * (t.length - i - 0.5)) / t.length, (H / t.length) * 0.78)); }
    }) }));
    const { x, z, nx, nz } = best!.s, fx = nz * dir, fz = -nx * dir, rx = -fz, rz = fx; // f: 읽는 사람이 나아가는 방향
    const cx = x + nx * off, cz = z + nz * off, pos: number[] = [], uv: number[] = [], idx: number[] = [], N = 4;
    for (let j = 0; j <= N; j++) for (let i = 0; i <= 2; i++) {
      const u = i / 2, v = j / N, px = cx + rx * (u - 0.5) * w + fx * (v - 0.5) * l, pz = cz + rz * (u - 0.5) * w + fz * (v - 0.5) * l;
      pos.push(px, heightAt(px, pz) + 0.23, pz); uv.push(u, v);
      if (i < 2 && j < N) { const k = j * 3 + i; idx.push(k, k + 1, k + 4, k, k + 4, k + 3); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const m = new THREE.Mesh(g, mats.get(text)!);
    m.receiveShadow = true;
    group.add(m);
  }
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

  // 방음벽: x < 255 는 낮은 투명 난간벽, 그 동쪽은 약 11m 높이의 판넬벽
  const parts: Record<'concrete' | 'louver' | 'grey' | 'panel' | 'glass', number[]> = { concrete: [], louver: [], grey: [], panel: [], glass: [] };
  const uvs: Record<keyof typeof parts, number[]> = { concrete: [], louver: [], grey: [], panel: [], glass: [] };
  const quad = (k: keyof typeof parts, a: Pt, b: Pt, ha: number, hb: number, y0: number, y1: number, d: number) => {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    parts[k].push(a[0], ha + y0, a[1], b[0], hb + y0, b[1], b[0], hb + y1, b[1], a[0], ha + y0, a[1], b[0], hb + y1, b[1], a[0], ha + y1, a[1]);
    uvs[k].push(d / 4, y0, (d + L) / 4, y0, (d + L) / 4, y1, d / 4, y0, (d + L) / 4, y1, d / 4, y1);
  };
  const posts: [x: number, y: number, z: number, h: number][] = [], rails: [Pt, Pt, number, number][] = [];
  for (const L of [S, N]) {
    let d = 0;
    for (let i = 0; i < L.length - 1; i++) {
      const [a, b] = [L[i], L[i + 1]], ha = T.heightAt(...a) + DECK, hb = T.heightAt(...b) + DECK, high = a[0] > 255, top = high ? 13 : 5.5;
      const east = a[0] > 470; // 동쪽 끝은 회백색 루버
      quad('concrete', a, b, ha, hb, -4, high ? 0.7 : -0.9, d);
      if (high) { quad(east ? 'grey' : 'louver', a, b, ha, hb, 0.7, 4.4, d); quad('panel', a, b, ha, hb, 4.4, top, d); } else quad('glass', a, b, ha, hb, -0.9, top, d);
      for (let k = 0; k < 3; k++) posts.push([a[0] + ((b[0] - a[0]) * k) / 3, ha + ((hb - ha) * k) / 3, a[1] + ((b[1] - a[1]) * k) / 3, top]);
      for (const y of high ? [top] : [-0.8, 2.1, top]) rails.push([a, b, ha + y, hb + y]);
      d += Math.hypot(b[0] - a[0], b[1] - a[1]);
    }
  }
  const stripes = (h: number, draw: (g: CanvasRenderingContext2D) => void) => { const t = canvasTexture(128, h, draw); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; };
  const lit = (o: THREE.MeshLambertMaterialParameters) => new THREE.MeshLambertMaterial({ side: THREE.DoubleSide, ...o });
  const mats = {
    concrete: lit({ color: '#5f5e58' }),
    louver: lit({ map: stripes(64, (g) => { g.fillStyle = '#b58a6c'; g.fillRect(0, 0, 128, 64); for (let y = 0; y < 64; y += 21) { g.fillStyle = '#6b5a52'; g.fillRect(0, y, 128, 7); g.fillStyle = '#c9b0a0'; g.fillRect(0, y + 9, 128, 4); } }) }),
    grey: lit({ map: stripes(64, (g) => { g.fillStyle = '#c9c6c2'; g.fillRect(0, 0, 128, 64); for (let y = 0; y < 64; y += 21) { g.fillStyle = '#7f7c7a'; g.fillRect(0, y, 128, 8); g.fillStyle = '#e6e4e1'; g.fillRect(0, y + 10, 128, 4); } }) }),
    panel: lit({ map: stripes(64, (g) => { g.fillStyle = '#d9cdc4'; g.fillRect(0, 0, 128, 64); g.fillStyle = '#b3a79f'; g.fillRect(0, 0, 128, 3); g.fillStyle = '#e4dad2'; g.fillRect(0, 30, 128, 12); }) }),
    glass: lit({ color: '#dccfc0', transparent: true, opacity: 0.42, depthWrite: false }),
  };
  for (const k of Object.keys(parts) as (keyof typeof parts)[]) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(parts[k], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs[k], 2));
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, mats[k]));
  }
  const steel = lit({ color: '#7f8a92' }), m4 = new THREE.Matrix4();
  const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.26, 1, 0.5), steel, posts.length);
  posts.forEach(([x, y, z, h], i) => pm.setMatrixAt(i, m4.makeScale(1, h, 1).setPosition(x, y + h / 2, z)));
  const rm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.22, 0.2, 1), steel, rails.length), A = new THREE.Vector3(), B = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);
  rails.forEach(([a, b, ya, yb], i) => { A.set(a[0], ya, a[1]); B.set(b[0], yb, b[1]); m4.lookAt(A, B, UP).scale(new THREE.Vector3(1, 1, A.distanceTo(B))).setPosition(A.lerp(B, 0.5)); rm.setMatrixAt(i, m4); });
  group.add(pm, rm);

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
