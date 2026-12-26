// OpenStreetMap + 표고 타일 → public/map.json
// 좌표계: 원점 = 초원마을성원상떼빌 핀, x = 동쪽(m), z = 남쪽(m)
import fs from 'node:fs';
import { PNG } from 'pngjs';
import type { Area, AreaKind, Building, MapData, Pt, Sign } from '../src/types.ts';

type Tags = Record<string, string>;
type LatLon = { lat: number; lon: number };
interface OsmElement extends LatLon { type: 'node' | 'way' | 'relation'; id: number; tags?: Tags; nodes: number[]; geometry: LatLon[]; members: { role: string; geometry?: LatLon[] }[] }
type Sample = [x: number, z: number, dx: number, dz: number];
interface RawRoad { k: string; w: number; s: number; name?: string; p: Pt[]; n: number[]; median?: boolean; loop?: boolean; oneSide?: boolean }

const LAT0 = 37.2893, LON0 = 127.1206;
const MX = 111320 * Math.cos((LAT0 * Math.PI) / 180), MZ = 110950;
const BBOX = '37.2815,127.1075,37.2945,127.1290';
const CACHE = '.cache';

const toXZ = (g: LatLon): Pt => [(g.lon - LON0) * MX, (LAT0 - g.lat) * MZ];
const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const pts1 = (p: Pt[]) => p.map(([x, z]): Pt => [r1(x), r1(z)]);

let seed = 20261226;
const rnd = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

// ── 원본 데이터 ────────────────────────────────────────────
async function loadOsm(): Promise<OsmElement[]> {
  const file = `${CACHE}/osm.json`;
  if (!fs.existsSync(file)) {
    const q = `[out:json][timeout:90];(way(${BBOX});node(${BBOX})[~"."~"."];relation(${BBOX})[type=multipolygon];);out body geom;`;
    const res = await fetch('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'User-Agent': 'osm-fetch/1.0' },
      body: new URLSearchParams({ data: q }),
    });
    if (!res.ok) throw new Error(`Overpass ${res.status}`);
    fs.writeFileSync(file, await res.text());
  }
  return JSON.parse(fs.readFileSync(file, 'utf8')).elements;
}

const TZ = 15, TX0 = 27953, TY0 = 12720, TN = 3;
async function loadDem() {
  const tiles = await Promise.all(
    Array.from({ length: TN * TN }, async (_, i) => {
      const x = TX0 + (i % TN), y = TY0 + Math.floor(i / TN);
      const file = `${CACHE}/tiles/${x}-${y}.png`;
      if (!fs.existsSync(file)) {
        const res = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${TZ}/${x}/${y}.png`);
        if (!res.ok) throw new Error(`DEM ${res.status}`);
        fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
      }
      return PNG.sync.read(fs.readFileSync(file));
    }),
  );
  return (x: number, z: number) => {
    const lon = LON0 + x / MX, lat = LAT0 - z / MZ, n = 2 ** TZ;
    const px = Math.floor((((lon + 180) / 360) * n - TX0) * 256);
    const py = Math.floor((((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * n - TY0) * 256);
    const t = tiles[Math.floor(py / 256) * TN + Math.floor(px / 256)];
    const i = ((py % 256) * 256 + (px % 256)) * 4;
    return t.data[i] * 256 + t.data[i + 1] + t.data[i + 2] / 256 - 32768;
  };
}

// ── 기하 도구 ──────────────────────────────────────────────
const inPoly = (x: number, z: number, p: Pt[]) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, zi] = p[i], [xj, zj] = p[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
};
const bounds = (p: Pt[]) => {
  const xs = p.map((q) => q[0]), zs = p.map((q) => q[1]);
  return [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)];
};
const center = (p: Pt[]): Pt => {
  const b = bounds(p);
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
};
const dist = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const chaikin = (p: Pt[]) => {
  const o: Pt[] = [p[0]];
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b] = [p[i], p[i + 1]];
    o.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
  }
  o.push(p.at(-1)!);
  return o;
};
/** 폴리라인을 일정 간격으로 샘플링: [x, z, 진행방향x, 진행방향z] */
const resample = (p: Pt[], step: number) => {
  const o: Sample[] = [];
  let carry = 0;
  for (let i = 0; i < p.length - 1; i++) {
    const L = dist(p[i], p[i + 1]);
    if (!L) continue;
    const d = [(p[i + 1][0] - p[i][0]) / L, (p[i + 1][1] - p[i][1]) / L];
    for (; carry <= L; carry += step) o.push([p[i][0] + d[0] * carry, p[i][1] + d[1] * carry, d[0], d[1]]);
    carry -= L;
  }
  return o;
};
class Hash<T> {
  c: number;
  m = new Map<string, T[]>();
  constructor(cell: number) { this.c = cell; }
  add(x: number, z: number, v: T) {
    const k = `${Math.floor(x / this.c)},${Math.floor(z / this.c)}`;
    if (!this.m.has(k)) this.m.set(k, []);
    this.m.get(k)!.push(v);
  }
  *near(x: number, z: number) {
    const i = Math.floor(x / this.c), j = Math.floor(z / this.c);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) yield* this.m.get(`${i + a},${j + b}`) ?? [];
  }
}

const els = await loadOsm();
const dem = await loadDem();
const ways = els.filter((e) => e.type === 'way').map((e) => ({ id: e.id, t: e.tags ?? {}, p: e.geometry.map(toXZ), n: e.nodes }));
const nodes = els.filter((e) => e.type === 'node').map((e) => ({ t: e.tags ?? {}, p: toXZ(e) }));

// ── 구역 ──────────────────────────────────────────────────
const AREA: [AreaKind, (t: Tags) => boolean][] = [ // 아래쪽일수록 나중에(위에) 칠한다
  ['residential', (t) => t.landuse === 'residential'],
  ['paved', (t) => ['commercial', 'industrial'].includes(t.landuse)],
  ['school', (t) => t.amenity === 'school'],
  ['golf', (t) => t.leisure === 'golf_course'],
  ['forest', (t) => t.landuse === 'forest' || t.natural === 'wood'],
  ['park', (t) => t.leisure === 'park'],
  ['grass', (t) => ['grass', 'village_green'].includes(t.landuse)],
  ['fairway', (t) => t.golf === 'fairway'],
  ['green', (t) => t.golf === 'green'],
  ['asphalt', (t) => t.amenity === 'parking' || t.amenity === 'fuel'],
  ['playground', (t) => t.leisure === 'playground'],
  ['pitch', (t) => t.leisure === 'pitch'],
  ['water', (t) => t.natural === 'water' || t.amenity === 'fountain'],
];
const areas: Area[] = AREA.flatMap(([k, f]) => ways.filter((w) => f(w.t) && w.p.length > 3).map((w) => ({ k, name: w.t.name, p: w.p })));
// OSM에 빠진 학교 뒤편 숲(첨부 지도의 녹지대). 고속도로 쪽 경계는 방음벽에서 잘린다
areas.unshift({ k: 'forest', name: undefined, p: [[-765, -137], [-690, -140], [-563, -142], [-342, -139], [-275, -153], [-247, -153], [-216, -144], [-132, -84], [-93, -91], [-58, -86], [-30, -94], [-2, -118], [33, -168], [60, -260], [-765, -260]] });
const complexes = areas.filter((a) => a.k === 'residential' && a.name);

// ── 건물 ──────────────────────────────────────────────────
const DEFAULT_LEVELS: Record<string, number> = { apartments: 15, school: 4, commercial: 4, house: 3, residential: 4, hospital: 5, kindergarten: 2, church: 3 };
const buildings: Building[] = [];
const addBuilding = (t: Tags, p: Pt[]) => {
  if (p.length < 4) return;
  const c = center(p), levels = +t['building:levels'] || DEFAULT_LEVELS[t.building] || 2;
  const cx = complexes.find((a) => inPoly(...c, a.p));
  buildings.push({
    k: t.building,
    // 층수가 표기된 경우 층수 × 층고, 아니면 추정
    h: r1(+t.height || levels * (t.building === 'apartments' ? 2.8 : 3.3) + 1),
    l: levels,
    name: t.name?.replace(/\s*\(.*\)$/, ''),
    cx: cx?.name,
    p,
  });
};
for (const w of ways) if (w.t.building) addBuilding(w.t, w.p.slice(0, -1));
for (const e of els)
  if (e.type === 'relation' && e.tags?.building)
    for (const m of e.members) if (m.role === 'outer' && m.geometry) addBuilding(e.tags, m.geometry.map(toXZ).slice(0, -1));

// OSM에 없어 지도와 로드뷰를 보고 직접 넣은 건물(근사 외곽선)
addBuilding({ building: 'school', 'building:levels': '5', name: '벨포레스트 용인' }, [[17, -78], [50, -96], [62, -73], [28, -56]]);
addBuilding({ building: 'commercial', 'building:levels': '5', name: '상가' }, [[72, -44], [101, -37], [99, -26], [69, -33]]);
addBuilding({ building: 'kindergarten', 'building:levels': '2', name: '푸른산어린이집' }, [[108, -37], [136, -30], [134, -20], [106, -25]]);

const bEdges = new Hash<Sample>(24);
for (const b of buildings)
  for (let i = 0; i < b.p.length; i++) for (const s of resample([b.p[i], b.p[(i + 1) % b.p.length]], 3)) bEdges.add(s[0], s[1], s);
const bGrid = new Hash<Building>(80);
for (const b of buildings) bGrid.add(...center(b.p), b);
const nearBuilding = (x: number, z: number, m: number) => {
  for (const s of bEdges.near(x, z)) if (dist(s, [x, z]) < m) return true;
  for (const b of bGrid.near(x, z)) if (inPoly(x, z, b.p)) return true;
  return false;
};

// ── 도로 ──────────────────────────────────────────────────
const MAJOR = new Set(['tertiary', 'secondary', 'primary']);
const WIDTH: Record<string, number> = { tertiary: 13.5, primary: 22, residential: 7, living_street: 5.5, unclassified: 6, service: 5, trunk_link: 6, secondary_link: 6, tertiary_link: 6, primary_link: 6, pedestrian: 4, footway: 2.4, cycleway: 3, path: 1.6, track: 3, steps: 2.2 };
const FOOT = new Set(['pedestrian', 'footway', 'cycleway', 'path', 'steps', 'track']);

// 영동고속도로 방음벽: 남쪽 면이 산책 영역의 북쪽 한계
const EAST = [1120029187, 43947368, 206489381].flatMap((id) => ways.find((w) => w.id === id)!.p);
const WEST = ways.find((w) => w.id === 70707218)!.p.toReversed();
const MW = 17; // 한 방향 차로 폭
const offsetLine = (p: Pt[], d: number) => resample(p, 12).map(([x, z, dx, dz]): Pt => [x - dz * d, z + dx * d]);
const wallS = offsetLine(EAST, MW / 2 + 2), wallN = offsetLine(WEST, -MW / 2 - 2);
const wallZ = (x: number) => {
  const i = wallS.findIndex((p) => p[0] >= x);
  if (i <= 0) return (i ? wallS.at(-1)! : wallS[0])[1];
  const [a, b] = [wallS[i - 1], wallS[i]];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
};
const south = (x: number, z: number, m = 0) => z > wallZ(x) + m;

const drive = ways.filter((w) => w.t.highway && !['motorway', 'motorway_link'].includes(w.t.highway));
const roads: RawRoad[] = [], tunnels: Pt[][] = [];
const sidewalk = (k: string) => (MAJOR.has(k) ? 3 : k === 'residential' ? 1.6 : 0);
for (const w of drive) {
  const k = w.t.highway;
  if (w.t.tunnel) { tunnels.push(w.p); continue; }
  if (!w.p.some(([x, z]) => south(x, z)) && !MAJOR.has(k)) continue; // 고속도로 북쪽 골목은 보이지 않는다
  let width = WIDTH[k] ?? 6;
  if (k === 'secondary' || k === 'trunk') width = (+w.t.lanes || (k === 'trunk' ? 3 : 6)) * 3.3;
  if (w.id === 919613552 || w.id === 919613555) width = 10.5; // 고속도로 옆 구간은 3차로
  if (w.id === 919613553) width = 7; // 회전교차로
  if (w.id === 302403805) {
    // 언남초 앞 구간(x > -180)은 소나무 중앙분리대만큼 넓다
    const i = w.p.findIndex((p) => p[0] > -180);
    roads.push({ k, s: 3, w: 13.5, name: w.t.name, p: w.p.slice(0, i + 1), n: w.n.slice(0, i + 1) });
    roads.push({ k, s: 3, w: 17, name: w.t.name, p: w.p.slice(i), n: w.n.slice(i), median: true });
    continue;
  }
  const loop = w.id === 919613553;
  roads.push({ k, w: width, s: loop ? 0 : sidewalk(k), name: w.t.name, p: w.p, n: w.n, loop, oneSide: w.id === 919613552 || w.id === 919613555 }); // 고속도로 옆은 남쪽에만 보도가 있다
}

const roadHash = new Hash<[x: number, z: number, half: number, road: RawRoad]>(24);
for (const r of roads) for (const s of resample(r.p, 2)) roadHash.add(s[0], s[1], [s[0], s[1], r.w / 2, r]);
const nearRoad = (x: number, z: number, m: number, skip?: RawRoad) => {
  for (const s of roadHash.near(x, z)) if (s[3] !== skip && Math.hypot(s[0] - x, s[1] - z) < s[2] + m) return true;
  return false;
};

// 교차점
const deg = new Map<number, { p: Pt; all: number; major: number; w: number }>();
for (const r of roads) {
  if (FOOT.has(r.k)) continue;
  r.n.forEach((id, i) => {
    const d = deg.get(id) ?? { p: r.p[i], all: 0, major: 0, w: 0 };
    const n = i === 0 || i === r.n.length - 1 ? 1 : 2;
    d.all += n;
    if (MAJOR.has(r.k)) d.major += n;
    d.w = Math.max(d.w, r.w);
    deg.set(id, d);
  });
}
const junctions = [...deg.values()].filter((d) => d.all >= 3);
const nearJunction = (p: Pt, m: number) => junctions.some((j) => dist(j.p, p) < j.w / 2 + m);

// 횡단보도
const schools = areas.filter((a) => a.k === 'school').map((a) => a.p);
const nearSchool = (p: Pt, m: number) => schools.some((s) => inPoly(...p, s) || s.some((q) => dist(q, p) < m));
const crossings: MapData['crossings'] = [];
const addCrossing = (x: number, z: number, dx: number, dz: number, w: number) => {
  if (!south(x, z) || crossings.some((c) => dist(c, [x, z]) < 9)) return;
  crossings.push([r1(x), r1(z), r2(dx), r2(dz), w, nearSchool([x, z], 60) ? 1 : 0]);
};
for (const [id, d] of deg) {
  if (d.major < 3 || d.all < 3) continue;
  for (const r of roads) {
    const i = r.n.indexOf(id);
    if (i < 0 || r.loop || FOOT.has(r.k) || !(MAJOR.has(r.k) || r.k === 'residential')) continue;
    for (const arm of [r.p.slice(i), r.p.slice(0, i + 1).toReversed()]) {
      if (arm.length < 2) continue;
      const s = resample(arm, 1)[Math.round(d.w / 2 + 5)];
      if (s) addCrossing(...s, r.w);
    }
  }
}
for (const n of nodes) {
  if (n.t.highway !== 'crossing') continue;
  let best: { q: number; s: Sample; r: RawRoad } | null = null;
  for (const r of roads) {
    if (FOOT.has(r.k)) continue;
    for (const s of resample(r.p, 1)) { const q = dist(s, n.p); if (!best || q < best.q) best = { q, s, r }; }
  }
  if (best && best.q < 3) addCrossing(...best.s, best.r.w);
}

// ── 가로 시설 ──────────────────────────────────────────────
const stops = nodes
  .filter((n) => n.t.highway === 'bus_stop' && n.t.name && south(...n.p))
  .map((n) => {
    let best: { q: number; s: Sample; r: RawRoad } | null = null;
    for (const r of roads) {
      if (!MAJOR.has(r.k)) continue;
      for (const s of resample(r.p, 1)) { const q = dist(s, n.p); if (!best || q < best.q) best = { q, s, r }; }
    }
    const [x, z, dx, dz] = best!.s, side = (n.p[0] - x) * -dz + (n.p[1] - z) * dx >= 0 ? 1 : -1;
    const off = (best!.r.w / 2 + 1.9) * side;
    return { name: n.t.name, x: r1(x - dz * off), z: r1(z + dx * off), nx: r2(dz * side), nz: r2(-dx * side) };
  });

const lamps: MapData['lamps'] = [], hedges: MapData['hedges'] = [], fences: MapData['fences'] = [];
const pines: MapData['trees'] = [], trees: MapData['trees'] = [];
const clearStop = (p: Pt, m: number) => !stops.some((s) => dist([s.x, s.z], p) < m) && !crossings.some((c) => dist(c, p) < c[4] / 2 + m);
for (const r of roads) {
  if (!MAJOR.has(r.k) || r.loop) continue;
  const line = chaikin(r.p);
  resample(line, 2).forEach(([x, z, dx, dz], i) => {
    for (const side of r.oneSide ? [1] : [1, -1]) {
      const at = (off: number): Pt => [x - dz * (r.w / 2 + off) * side, z + dx * (r.w / 2 + off) * side];
      const ok = (off: number, m: number) => { const p = at(off); return south(...p, 3) && !nearRoad(...p, m, r) && clearStop(p, 3) ? p : null; };
      let p: Pt | null;
      if (i % 5 === 0 && (p = ok(2.4, 2)) && !nearJunction([x, z], 5)) trees.push([...p, 3, 0.85 + rnd() * 0.35]);
      if (i % 16 === (side > 0 ? 3 : 11) && (p = ok(0.7, 1))) lamps.push([r1(p[0]), r1(p[1]), r2(dz * side), r2(-dx * side)]);
      if ((p = ok(4, 1.2)) && !nearBuilding(...p, 1.5)) hedges.push([r1(p[0]), r1(p[1]), r2(Math.atan2(-dz, dx)), r2(0.8 + rnd() * 0.35)]);
      if ((p = ok(0.35, 1)) && !nearJunction([x, z], 4) && nearSchool([x, z], 70)) fences.push([r1(p[0]), r1(p[1]), r2(Math.atan2(-dz, dx))]);
    }
    if (r.median && x > -130 && x < 25 && i % 3 === 0) pines.push([x + (rnd() - 0.5), z + (rnd() - 0.5), 1, 0.38 + rnd() * 0.14]);
  });
}
trees.push(...pines);
for (const [x, z, dx, dz] of resample(EAST, 4)) { // 방음벽 앞 침엽수
  const p: Pt = [x - dz * (MW / 2 + 5.5), z + dx * (MW / 2 + 5.5)];
  if (!nearRoad(...p, 1.5) && !nearBuilding(...p, 3) && !tunnels.some((t) => resample(t, 2).some((s) => dist(s, p) < 7))) trees.push([...p, 2, 0.5 + rnd() * 0.3]);
}
const scatter = (a: Area, gap: number, types: number[], rScale: number, avoid: Area[] = []) => {
  const [x0, z0, x1, z1] = bounds(a.p);
  for (let x = x0; x < x1; x += gap)
    for (let z = z0; z < z1; z += gap) {
      const p: Pt = [x + rnd() * gap, z + rnd() * gap];
      if (!inPoly(...p, a.p) || !south(...p, 6) || nearRoad(...p, 1.6) || nearBuilding(...p, 3.5)) continue;
      if (avoid.some((q) => inPoly(...p, q.p))) continue;
      trees.push([...p, types[Math.floor(rnd() * types.length)], rScale + rnd() * 0.5]);
    }
};
const open = areas.filter((a) => ['pitch', 'playground', 'water', 'asphalt', 'fairway', 'green', 'school'].includes(a.k));
const woods = areas.filter((a) => a.k === 'forest');
for (const a of woods) scatter(a, 7.5, [0, 0, 1, 1, 2], 0.8, open);
for (const a of areas) {
  if (a.k === 'park') scatter(a, 11, [0, 1, 3], 0.75, [...open, ...woods]);
  if (a.k === 'golf') scatter(a, 21, [1, 1, 0], 0.8, [...open, ...woods]);
  if (a.k === 'residential') scatter(a, 10, [0, 1, 3, 2], 0.55, [...open, ...woods]);
}

// 간판: 점포 노드를 가장 가까운 비주거 건물 벽에 단다
const signs: Sign[] = [];
for (const n of nodes) {
  if (!n.t.name || !(n.t.shop || ['bank', 'pharmacy', 'dentist', 'hospital', 'clinic', 'cafe', 'restaurant', 'veterinary'].includes(n.t.amenity) || /중개|부동산/.test(n.t.name))) continue;
  if (!south(...n.p)) continue;
  let best: { d: number; c: Pt; nx: number; nz: number } | null = null;
  for (const b of buildings) {
    if (b.k === 'apartments' || dist(center(b.p), n.p) > 70) continue;
    for (let i = 0; i < b.p.length; i++) {
      const [p, q] = [b.p[i], b.p[(i + 1) % b.p.length]], L = dist(p, q);
      if (L < 4) continue;
      const u = Math.min(1 - 2 / L, Math.max(2 / L, ((n.p[0] - p[0]) * (q[0] - p[0]) + (n.p[1] - p[1]) * (q[1] - p[1])) / L ** 2));
      const c: Pt = [p[0] + (q[0] - p[0]) * u, p[1] + (q[1] - p[1]) * u], d = dist(c, n.p);
      if (!best || d < best.d) {
        let nx = (q[1] - p[1]) / L, nz = -(q[0] - p[0]) / L;
        if (inPoly(c[0] + nx * 0.3, c[1] + nz * 0.3, b.p)) { nx = -nx; nz = -nz; }
        best = { d, c, nx, nz };
      }
    }
  }
  if (!best || best.d > 25) continue;
  const row = signs.filter((s) => dist([s.x, s.z], best.c) < 4).length;
  signs.push({ name: n.t.name === 'Green Tree' ? '그린트리' : n.t.name.replace(/\s*\(.*\)$/, ''), x: r1(best.c[0]), z: r1(best.c[1]), nx: r2(best.nx), nz: r2(best.nz), row });
}

// ── 지형 ──────────────────────────────────────────────────
// 표고 원본은 약 30m 해상도 지표면 모델이라 아파트가 솟아 있다. 건물 주변 표본을 거의 버리고 평활화한다.
const FINE = 4, STEP = 8, X0 = -1160, Z0 = -576, NX = 239, NZ = 179;
const fw = (NX - 1) * 2 + 1, fh = (NZ - 1) * 2 + 1;
const H = new Float64Array(fw * fh), W = new Float64Array(fw * fh);
for (let j = 0; j < fh; j++)
  for (let i = 0; i < fw; i++) {
    const x = X0 + i * FINE, z = Z0 + j * FINE;
    W[j * fw + i] = nearBuilding(x, z, 14) ? 0.02 : 1;
    H[j * fw + i] = dem(x, z) * W[j * fw + i];
  }
const SIG = 7, R = 21, K = Array.from({ length: 2 * R + 1 }, (_, i) => Math.exp(-((i - R) ** 2) / (2 * SIG * SIG)));
const blur = (A: Float64Array) => {
  for (const [n, m, si, sj] of [[fw, fh, 1, fw], [fh, fw, fw, 1]]) {
    const o = new Float64Array(A.length);
    for (let j = 0; j < m; j++)
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let k = -R; k <= R; k++) s += K[k + R] * A[Math.min(n - 1, Math.max(0, i + k)) * si + j * sj];
        o[i * si + j * sj] = s;
      }
    A.set(o);
  }
};
blur(H); blur(W);
const h: number[] = [];
for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) h.push(Math.round((H[j * 2 * fw + i * 2] / W[j * 2 * fw + i * 2]) * 100));

// ── 출력 ──────────────────────────────────────────────────
const inside = ([x, z]: ArrayLike<number> & Iterable<number>) => x > X0 + 5 && z > Z0 + 5 && x < X0 + (NX - 1) * STEP - 5 && z < Z0 + (NZ - 1) * STEP - 5;
const clip = (p: Pt[]) => { const o: Pt[] = []; for (const q of p) { if (inside(q)) o.push(q); else if (o.length) break; } return o; };
const out: MapData = {
  terrain: { x0: X0, z0: Z0, step: STEP, nx: NX, nz: NZ, h },
  areas: areas.map((a) => ({ k: a.k, name: a.name, p: pts1(a.p) })),
  roads: roads
    .map((r) => {
      let p = r.p.findIndex(inside) > 0 ? clip(r.p.slice(r.p.findIndex(inside))) : clip(r.p);
      if (p.length > 2 && !r.loop) p = chaikin(p);
      return { k: r.k, w: r1(r.w), s: r.s, name: r.name, median: r.median, oneSide: r.oneSide || undefined, foot: FOOT.has(r.k) || undefined, p: pts1(p) };
    })
    .filter((r) => r.p.length > 1),
  buildings: buildings.filter((b) => b.p.every(inside)).map((b) => ({ ...b, p: pts1(b.p) })),
  motorway: { w: MW, lanes: [pts1(clip(EAST)), pts1(clip(WEST))], wallS: pts1(wallS.filter(inside)), wallN: pts1(wallN.filter(inside)) },
  tunnels: tunnels.map(pts1),
  junctions: junctions.filter((j) => south(...j.p)).map((j) => [r1(j.p[0]), r1(j.p[1]), r1(j.w / 2)]),
  crossings, stops, lamps, hedges, fences, signs,
  trees: trees.filter(inside).map(([x, z, t, s]) => [r1(x), r1(z), t, r2(s)]),
};
fs.writeFileSync('public/map.json', JSON.stringify(out));
for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) console.log(k, v.length);
console.log('표고', Math.min(...h) / 100, '~', Math.max(...h) / 100, 'm,', (fs.statSync('public/map.json').size / 1024) | 0, 'KB');
console.log('정류장', stops.map((s) => s.name).join(' / '));
console.log('간판', signs.map((s) => s.name).join(' / '));
