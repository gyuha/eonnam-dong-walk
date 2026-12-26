// OpenStreetMap + 표고 타일 → public/map.json
// 좌표계: 원점 = 초원마을성원상떼빌 핀, x = 동쪽(m), z = 남쪽(m)
import fs from 'node:fs';
import { PNG } from 'pngjs';
import type { Area, AreaKind, Building, LaneKind, MapData, Pt, Sign } from '../src/types.ts';

type Tags = Record<string, string>;
type LatLon = { lat: number; lon: number };
interface OsmElement extends LatLon { type: 'node' | 'way' | 'relation'; id: number; tags?: Tags; nodes: number[]; geometry: LatLon[]; members: { role: string; geometry?: LatLon[] }[] }
type Sample = [x: number, z: number, dx: number, dz: number];
interface RawRoad { k: string; w: number; s: number; name?: string; p: Pt[]; n: number[]; lane?: LaneKind; loop?: boolean; oneSide?: boolean }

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
  const c = center(p), levels = +t['building:levels'] || (t.name?.startsWith('경비실') ? 1 : DEFAULT_LEVELS[t.building]) || 2;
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
// 기흥파크뷰 경비실: OSM 외곽선이 진입로를 덮고 있어 street.ts 에서 실제 자리에 따로 세운다
const GATE = ways.find((w) => w.t.building && w.t.name === '경비실' && dist(center(w.p), [-165, 27]) < 5)!.id;
for (const w of ways) if (w.t.building && w.id !== GATE) addBuilding(w.t, w.p.slice(0, -1));
for (const e of els)
  if (e.type === 'relation' && e.tags?.building)
    for (const m of e.members) if (m.role === 'outer' && m.geometry) addBuilding(e.tags, m.geometry.map(toXZ).slice(0, -1));

// OSM에 없어 지도와 로드뷰를 보고 직접 넣은 건물(근사 외곽선)
addBuilding({ building: 'school', 'building:levels': '5', name: '벨포레스트 용인' }, [[17, -78], [50, -96], [62, -73], [28, -56]]);
addBuilding({ building: 'commercial', 'building:levels': '5', name: '상가' }, [[78, -44], [107, -37], [105, -26], [75, -33]]);
addBuilding({ building: 'kindergarten', 'building:levels': '2', name: '푸른산어린이집' }, [[114, -37], [142, -30], [140, -20], [112, -25]]);
addBuilding({ building: 'commercial', 'building:levels': '2', name: '신릉상가' }, [[-618, 21], [-615, 28], [-628, 34], [-631, 27]]);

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
// 산책로 옆 구간의 방음벽은 로드뷰에서 도로 중심 약 11m 거리에 붙어 있다
const eastRoad = ways.filter((w) => w.id === 919613552 || w.id === 919613555).flatMap((w) => resample(w.p, 2));
const wallS = offsetLine(EAST, MW / 2 + 2).map((p): Pt => {
  const s = eastRoad.reduce((a, b) => (dist(a, p) < dist(b, p) ? a : b)), d = dist(s, p), want = p[0] > 235 ? 10.8 : 14;
  return p[0] < 175 || d > 30 ? p : [s[0] + ((p[0] - s[0]) * want) / d, s[1] + ((p[1] - s[1]) * want) / d];
}), wallN = offsetLine(WEST, -MW / 2 - 2);
const wallZ = (x: number) => {
  const i = wallS.findIndex((p) => p[0] >= x);
  if (i <= 0) return (i ? wallS.at(-1)! : wallS[0])[1];
  const [a, b] = [wallS[i - 1], wallS[i]];
  return a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0]);
};
const south = (x: number, z: number, m = 0) => z > wallZ(x) + m;

// OSM 도로 중심 보정. 로드뷰 차량 궤적(294점, 양방향 평균)과 비교해 구한 값: [x(26번길은 z), 진행 방향 오른쪽으로 옮길 거리(m)]
const NORTH_SOUTH = 302403798;
const SHIFT: Record<number, [at: number, off: number][]> = {
  302403805: [[-740, -2], [-720, -1.8], [-680, -0.3], [-640, 0.5], [-600, 0.3], [-580, -1], [-540, -0.9], [-520, -2.4], [-500, -4], [-480, -3.7], [-460, -5], [-440, -5], [-420, -4.5], [-400, -3.3], [-380, -2.2], [-360, 1.1], [-340, 2.6], [-300, 1.7], [-280, -0.3], [-260, -2.6], [-240, -2.9], [-200, -2], [-180, -0.8], [-160, -2], [-140, -4], [-120, -4.7], [-100, -4.6], [-80, -3.3], [-60, -3.9], [-40, -2.9], [-20, -1.6], [30, 0]],
  302403803: [[-744, 0.5], [-680, 0.8], [-600, 2], [-560, 3.2], [-520, 4.3], [-440, 5.8], [-383, 7.4], [-340, 5], [-300, 0]],
  [NORTH_SOUTH]: [[26, 0], [66, 0], [97, 2.4], [127, 2.4], [156, 1.2], [175, -1], [192, -5.5], [201, -6.2], [220, -5.6], [243, -7], [300, -7]],
};
const shifted = new Map<number, Pt>();
for (const w of ways) {
  const table = SHIFT[w.id]?.toSorted((a, b) => a[0] - b[0]);
  if (!table) continue;
  const axis = w.id === NORTH_SOUTH ? 1 : 0;
  const p = w.p.map((q, i): Pt => {
    const j = table.findIndex((t) => t[0] >= q[axis]);
    if (j < 0 || (j === 0 && q[axis] < table[0][0] - 1)) return q;
    const [a, b] = [table[Math.max(0, j - 1)], table[j]], f = b[0] === a[0] ? 0 : (q[axis] - a[0]) / (b[0] - a[0]);
    const off = a[1] + (b[1] - a[1]) * f, u = w.p[Math.max(0, i - 1)], v = w.p[Math.min(w.p.length - 1, i + 1)], L = dist(u, v);
    return [q[0] - ((v[1] - u[1]) / L) * off, q[1] + ((v[0] - u[0]) / L) * off];
  });
  w.p = p;
  p.forEach((q, i) => shifted.set(w.n[i], q));
}
for (const w of ways) if (w.t.highway) w.p = w.p.map((q, i) => shifted.get(w.n[i]) ?? q);

/** x 좌표를 기준으로 길을 나눈다. 새로 생긴 점의 노드 번호는 0 */
const cut = (p: Pt[], n: number[], xs: number[]) => {
  const out: { p: Pt[]; n: number[] }[] = [{ p: [p[0]], n: [n[0]] }];
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]], up = b[0] > a[0];
    for (const x of xs.filter((v) => (up ? v > a[0] && v <= b[0] : v < a[0] && v >= b[0])).toSorted((u, v) => (up ? u - v : v - u))) {
      const q: Pt = [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
      out.at(-1)!.p.push(q); out.at(-1)!.n.push(0);
      out.push({ p: [q], n: [0] });
    }
    out.at(-1)!.p.push(b); out.at(-1)!.n.push(n[i]);
  }
  return out.filter((o) => o.p.length > 1);
};
// 로드뷰로 확인한 구간별 도로 구성: [구간 끝 x, 차로 구성, 폭]
const SECTIONS: Record<number, [end: number, lane: LaneKind, w: number][]> = {
  302403805: [[-485, 'four', 14], [-325, 'rail', 14.5], [-205, 'four', 14], [-88, 'red', 17.5], [99, 'median', 17]],
  302403803: [[-744, 'three', 12], [-2000, 'four', 13.5]],
  302403801: [],
};

const drive = ways.filter((w) => w.t.highway && !['motorway', 'motorway_link'].includes(w.t.highway));
const roads: RawRoad[] = [], tunnels: Pt[][] = [];
const sidewalk = (k: string) => (MAJOR.has(k) ? 3 : k === 'residential' ? 1.6 : 0);
for (const w of drive) {
  const k = w.t.highway;
  if (w.t.tunnel) { tunnels.push(w.p); continue; }
  if (!w.p.some(([x, z]) => south(x, z)) && !MAJOR.has(k)) continue; // 고속도로 북쪽 골목은 보이지 않는다
  const sec = SECTIONS[w.id];
  if (sec?.length) {
    const up = w.p.at(-1)![0] > w.p[0][0];
    for (const part of cut(w.p, w.n, sec.slice(0, -1).map((v) => v[0]))) {
      const m = (part.p[0][0] + part.p.at(-1)![0]) / 2, [, lane, width] = sec.find((v) => (up ? m <= v[0] : m >= v[0])) ?? sec.at(-1)!;
      roads.push({ k, s: 3, w: width, lane, name: w.t.name, ...part });
    }
    continue;
  }
  let width = WIDTH[k] ?? 6, lane: LaneKind | undefined = MAJOR.has(k) ? 'four' : undefined;
  if (k === 'secondary' || k === 'trunk') width = (+w.t.lanes || (k === 'trunk' ? 3 : 6)) * 3.3;
  const east = w.id === 919613552 || w.id === 919613555, loop = w.id === 919613553;
  if (east) { width = 10.8; lane = 'east'; } // 고속도로 옆 구간: 3차로, 남쪽에만 보도
  if (w.id === 302403798) lane = 'post'; // 새천년로26번길: 중앙 볼라드
  if (w.id === 473850052) width = 9; // 기흥파크뷰 진입로
  if (loop) { width = 7; lane = undefined; } // 회전교차로
  roads.push({ k, w: width, s: loop ? 0 : sidewalk(k), lane, name: w.t.name, p: w.p, n: w.n, loop, oneSide: east });
}

// OSM에 보행로로만 있는 산양마을 진입로
roads.push({ k: 'residential', w: 8, s: 1.6, p: [[-171, 4], [-168, -13], [-161, -42], [-154, -62]], n: [0, 0, 0, 0] });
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
    if (!id) return;
    const d = deg.get(id) ?? { p: r.p[i], all: 0, major: 0, w: 0 };
    const n = i === 0 || i === r.n.length - 1 ? 1 : 2;
    d.all += n;
    if (MAJOR.has(r.k)) d.major += n;
    d.w = Math.max(d.w, r.w);
    deg.set(id, d);
  });
}
const junctions = [...deg.values()].filter((d) => d.all >= 3);
// 차도가 넓게 트인 곳(교차로, 단지 진입로): [x, z, 반경]
const APRONS: [number, number, number][] = [[-300, 71, 14], [-645, 286, 14], [-596, 9, 9], [-163, 22, 7], [-68, 13, 6.5], [55, -40, 18.5], [-626, 291, 6.5]];
const nearJunction = (p: Pt, m: number) => junctions.some((j) => dist(j.p, p) < j.w / 2 + m) || APRONS.some((a) => dist(a, p) < a[2] + m);

// 횡단보도
const schools = areas.filter((a) => a.k === 'school').map((a) => a.p);
const nearSchool = (p: Pt, m: number) => schools.some((s) => inPoly(...p, s) || s.some((q) => dist(q, p) < m));
const crossings: MapData['crossings'] = [];
const addCrossing = (x: number, z: number, dx: number, dz: number, w: number, bare = 0) => {
  if (!south(x, z) || crossings.some((c) => dist(c, [x, z]) < 9)) return;
  crossings.push([r1(x), r1(z), r2(dx), r2(dz), w, nearSchool([x, z], 60) || (x > -260 && x < 30 && z < 60) ? 1 : 0, bare || (x > 40 && x < 115 ? 1 : 0)]);
};
// 로드뷰에는 있으나 OSM에 없는 횡단보도
for (const [name, x] of [['새천년로', -348], ['새천년로', -451], ['새천년로', -545], ['기흥로116번길', 10], ['기흥로116번길', -250]] as const) {
  let best: { d: number; s: Sample; w: number } | null = null;
  for (const r of roads) if (r.name === name) for (const s of resample(r.p, 1)) { const d = Math.abs(s[0] - x); if (!best || d < best.d) best = { d, s, w: r.w }; }
  addCrossing(...best!.s, best!.w);
}
addCrossing(-172, 9, 1, 0.05, 19); // 기흥파크뷰 앞: 진입로까지 넓게 트여 길다
// 신호 시설 없이 그림만 있는 횡단보도: [x, z, 차량 진행 방위각, 폭]. 앞의 여섯은 두 사거리의 대각선(X자, 한쪽은 가운데가 끊긴다)
for (const [x, z, a, w] of [[-301, 68, 0, 25], [-301, 59.5, 90, 9], [-301, 76.5, 90, 9], [-641, 285, 95, 25], [-649, 285.7, 5, 9], [-633, 284.3, 5, 9], [-598, 14, 200, 12], [-161, 27, 165, 11], [-169, -7, 12, 8], [18, -35.5, 68, 6], [-627.7, 290.6, 130, 9]]) {
  const t = (a * Math.PI) / 180;
  crossings.push([x, z, r2(Math.sin(t)), r2(-Math.cos(t)), w, nearSchool([x, z], 60) ? 1 : 0, 1]);
}
const BIG: [Pt, (dx: number, dz: number) => number][] = [[[-300, 73], (dx, dz) => (dx > 0 && dz < 0 ? 27 : 24)], [[-647, 286], (dx, dz) => (dx > 0 && dz < 0 ? 28 : 18)]];
for (const [id, d] of deg) {
  if (d.major < 3 || d.all < 3) continue;
  for (const r of roads) {
    const i = r.n.indexOf(id);
    if (i < 0 || r.loop || FOOT.has(r.k) || !(MAJOR.has(r.k) || r.k === 'residential')) continue;
    for (const arm of [r.p.slice(i), r.p.slice(0, i + 1).toReversed()]) {
      if (arm.length < 2) continue;
      const big = BIG.find(([p]) => dist(p, d.p) < 12)?.[1], line = resample(arm, 1), ahead = line[Math.min(8, line.length - 1)];
      const s = line[Math.round(big ? big(ahead[2], ahead[3]) : d.w / 2 + 5)];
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
  if (best && best.q < 7) addCrossing(...best.s, best.r.w);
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
const trees: MapData['trees'] = [];
const clearStop = (p: Pt, m: number) => !stops.some((s) => dist([s.x, s.z], p) < m) && !crossings.some((c) => dist(c, p) < c[4] / 2 + m);
// 로드뷰에서 숲띠가 끊기는 곳(광장, 교문, 단지 입구, 상가 앞): [x, z, 반경]
const CLEAR: [number, number, number][] = [[-600, 20, 16], [17.5, -14, 7.5], [5.5, -39, 5], [-466, 9, 9], [86, -80, 9], [-384, 159, 7], [-392, 137, 6], [-616, 20, 12], [-628, 24, 12], [-588, 25, 6], [-98, -20, 9], [-84, 22, 8], [-76, 16, 6], [66, -24, 12], [40, -76, 26], [-154, 30, 7], [92, -36, 18], [-452, -14, 4], [-616, 281, 11], [-624, 296, 9], [-531, 190, 8], [-522, 184, 7], [-584, 11, 4]];
// 광장: 신릉공원 앞(북쪽)과 놀이터 앞(남쪽)
const PLAZA: Pt[][] = [[[-735, 1], [-628, 0], [-628, -13], [-735, -14]], [[-592, 6], [-556, 4], [-552, 46], [-586, 46]]];
const clearing = (x: number, z: number) => CLEAR.some(([cx, cz, r]) => Math.hypot(cx - x, cz - z) < r) || PLAZA.some((p) => inPoly(x, z, p)) || APRONS.some((a) => dist(a, [x, z]) < a[2] + 3.5);
// 놀이터 뒤 숲
areas.unshift({ k: 'forest', name: undefined, p: [[-582, 48], [-535, 50], [-530, 62], [-472, 64], [-470, 106], [-575, 106]] });
areas.push(...PLAZA.map((p, i): Area => ({ k: i ? 'playground' : 'paved', name: undefined, p })));
const open = areas.filter((a) => ['pitch', 'playground', 'water', 'asphalt', 'fairway', 'green'].includes(a.k));
const inOpen = (p: Pt) => open.some((q) => inPoly(...p, q.p));
const canPlant = (p: Pt, road: number, wall: number) => south(...p, 5) && !clearing(...p) && !inOpen(p) && !nearRoad(...p, road) && !nearBuilding(...p, wall);
const pick = (types: number[]) => types[Math.floor(rnd() * types.length)];
for (const r of roads) {
  if (!MAJOR.has(r.k) || r.loop) continue;
  const line = chaikin(r.p);
  resample(line, 2).forEach(([x, z, dx, dz], i) => {
    for (const side of r.oneSide ? [1] : [1, -1]) {
      const at = (off: number): Pt => [x - dz * (r.w / 2 + off) * side, z + dx * (r.w / 2 + off) * side];
      const ok = (off: number, m: number) => { const p = at(off); return south(...p, 3) && !nearRoad(...p, m, r) && clearStop(p, 3) && !APRONS.some((a) => dist(a, p) < a[2] + 0.5) ? p : null; };
      const railAt = (q: Pt, ux: number, uz: number) => south(...q, 3) && !nearRoad(...q, 1, r) && !APRONS.some((a) => dist(a, q) < a[2] + 0.5) && !crossings.some((c) => dist(c, q) < c[4] / 2 + 5 && Math.abs((q[0] - c[0]) * ux + (q[1] - c[1]) * uz) < 4) ? q : null;
      const ivy = r.lane === 'east' && x < 150, conifer = r.lane === 'east' && x < 470 && !ivy, schoolFront = side < 0 && x > -165 && x < -20 && r.name === '기흥로116번길';
      let p: Pt | null;
      // 보도 안의 가로수는 신릉공원 광장 앞에만 있다
      if (i % 4 === 0 && r.name === '새천년로' && side > 0 && x < -612 && x > -725 && Math.abs(x + 689) > 5 && (p = ok(2.3, 1.5))) trees.push([...p, 3, 0.42 + rnd() * 0.1]);
      if (ivy && i % 7 === 3 && (p = ok(2.1, 1.5))) trees.push([...p, 3, 0.95 + rnd() * 0.2]);
      if (i % 16 === (side > 0 ? 3 : 11) && !(r.lane === 'post' && side < 0) && (p = ok(0.6, 1))) lamps.push([r1(p[0]), r1(p[1]), r2(dz * side), r2(-dx * side)]);
      if (!ivy && (p = ok(4.1, 1.2)) && !nearBuilding(...p, 1.5) && !clearing(...p)) hedges.push([r1(p[0]), r1(p[1]), r2(Math.atan2(-dz, dx)), r2((conifer ? 0.7 : 1.05) + rnd() * 0.3)]);
      if (!conifer && !schoolFront && !ivy && (p = ok(5.5, 1.2)) && !nearBuilding(...p, 1.5) && !clearing(...p)) hedges.push([r1(p[0]), r1(p[1]), r2(Math.atan2(-dz, dx)), r2(1.4 + rnd() * 0.7)]);
      if ((p = r.lane !== 'east' ? railAt(at(0.35), dx, dz) : x > 500 && x < 545 ? ok(3.3, 0.5) : null) && !nearJunction([x, z], 1) && (nearSchool([x, z], 130) || r.name === '새천년로' || (r.lane === 'post' && z > 60 && z < 215))) fences.push([r1(p[0]), r1(p[1]), r2(Math.atan2(-dz, dx))]);
      // 도로변 숲띠
      if (i % 2) continue;
      const rows = conifer ? [6.2, 9.4, 12.8, 16.4] : schoolFront ? [5.6] : ivy ? [9.5, 13, 17] : [6, 8.6, 12, 16, 20.5];
      rows.forEach((off, k) => {
        if (!conifer && rnd() < 0.12 + k * 0.05) return;
        const q = at(off + (rnd() - 0.5) * 2);
        q[0] += dx * (rnd() - 0.5) * 2.4; q[1] += dz * (rnd() - 0.5) * 2.4;
        if (!canPlant(q, 2.2, 2.6)) return;
        const type = conifer ? 2 : schoolFront ? pick([0, 3]) : pick(k ? [0, 0, 0, 3, 3, 1, 2] : [0, 3, 3, 0]);
        trees.push([...q, type, schoolFront ? 0.55 + rnd() * 0.15 : conifer ? 1.1 + rnd() * 0.35 : 0.78 + k * 0.05 + rnd() * 0.32]);
      });
    }
    if (r.lane === 'median' && x < 32 && i % 3 === 0) trees.push([x - dz * (rnd() - 0.6), z + dx * (rnd() - 0.6), 4, 0.7 + rnd() * 0.4]);
    if (r.lane === 'median' && x < 32 && x > -80 && i % 2 === 0 && i % 14 < 9) hedges.push([r1(x), r1(z), r2(Math.atan2(-dz, dx)), 1]);
  });
}
lamps.push([85.3, -76.5, 0.5, 0.87]);
for (const [x, z, dx, dz] of resample(wallS, 3)) { // 방음벽 앞 나무
  const p: Pt = [x - dz * 2, z + dx * 2];
  if (!nearRoad(...p, 2.4) && !nearBuilding(...p, 3) && !tunnels.some((t) => resample(t, 2).some((s) => dist(s, p) < 7))) {
    if (x > 480) trees.push([...p, 2, 0.42 + rnd() * 0.2]);
    else if (x > 380) trees.push([...p, rnd() < 0.35 ? 1 : 3, 0.6 + rnd() * 0.3]);
    else if (x < 60 || (x > 300 && rnd() < 0.3)) trees.push([...p, 0, 0.4 + rnd() * 0.25]);
  }
}
const scatter = (a: Area, gap: number, types: number[], rScale: number, avoid: Area[] = []) => {
  const [x0, z0, x1, z1] = bounds(a.p);
  for (let x = x0; x < x1; x += gap)
    for (let z = z0; z < z1; z += gap) {
      const p: Pt = [x + rnd() * gap, z + rnd() * gap];
      if (!inPoly(...p, a.p) || !south(...p, 6) || clearing(...p) || nearRoad(...p, 1.6) || nearBuilding(...p, 3.5)) continue;
      if (avoid.some((q) => inPoly(...p, q.p))) continue;
      trees.push([...p, types[Math.floor(rnd() * types.length)], rScale + rnd() * 0.5]);
    }
};
const woods = areas.filter((a) => a.k === 'forest'), yards = areas.filter((a) => a.k === 'school');
for (const a of woods) scatter(a, 6.4, [0, 0, 3, 1, 1, 2], 0.8, [...open, ...yards]);
for (const a of areas) {
  if (a.k === 'park') scatter(a, 9, [0, 1, 1, 3], 0.7, [...open, ...woods]);
  if (a.k === 'golf') scatter(a, 19, [1, 1, 0], 0.8, [...open, ...woods]);
  if (a.k === 'residential') scatter(a, 8, [0, 1, 3, 3, 2], 0.5, [...open, ...woods, ...yards]);
}
for (const [x, z] of [[-527.2, 200], [-530, 195.5], [-520.5, 191.5], [-511, 187.2], [-501, 182.5]]) trees.push([x, z, 5, 0.9 + rnd() * 0.2]); // 주차장 화단의 튤립나무
for (const [x, z] of [[-528.4, 201.4], [-526.4, 199.6], [-531, 196.8], [-529, 194.6], [-521.5, 192.8], [-512, 188.4]]) hedges.push([x, z, 0.75, 0.75]);
// 회전교차로 남쪽 단지 입구 숲, 상가 주변 화단, 고속도로 쪽 가로수
for (let i = 0; i < 18; i++) { const p: Pt = [32 + i * 2.5, -15 + rnd() * 2.5]; if (!nearBuilding(...p, 1.5) && dist(p, [62, -17]) > 4.5) trees.push([...p, pick([0, 0, 3, 2]), 0.95 + rnd() * 0.35]); }
for (let i = 0; i < 9; i++) hedges.push([r1(76.6 - (i % 5) * 0.75), r1(-44 + (i % 5) * 2.7), 1.3, 0.9 + rnd() * 0.5]);
trees.push([75.2, -42, 2, 0.36], [74, -36, 3, 0.42], [87, -77.5, 3, 0.72], [96, -83.5, 3, 0.7]);
for (let x = -582; x < -530; x += 3.6) for (const z of [48, 52, 56, 61]) if (!nearBuilding(x, z, 3)) trees.push([x + rnd() * 2, z + rnd() * 2, pick([0, 0, 3, 2]), 1.1 + rnd() * 0.4]); // 놀이터 뒤 숲
trees.push([-611, 19, 1, 0.55], [-752, 131, 3, 0.5], [-750, 143, 3, 0.5]);
for (const [x, z, t, k] of [[-606, 272, 1, 1.1], [-602, 279, 1, 0.95], [-609, 266, 1, 1], [-598, 273, 1, 1.15], [-604, 287, 1, 1.05], [-682, 239.5, 3, 0.75]]) trees.push([x, z, t, k]);
for (let i = 0; i < 9; i++) trees.push([49.5 + Math.cos(i * 2.4) * (i % 3) * 2.2, -43 + Math.sin(i * 2.4) * (i % 3) * 2.2, i % 2 ? 4 : 3, i % 2 ? 1 : 0.5]); // 회전교차로 화단
for (let i = 0; i < 20; i++) hedges.push([r1(49.5 + Math.cos(i * 0.314) * 6.3), r1(-43 + Math.sin(i * 0.314) * 6.3), r2(-i * 0.314 - 1.571), 0.6]);
// 기흥파크뷰 앞 모퉁이 화단과 소나무
for (let x = -174.5; x > -193; x -= 2.1) hedges.push([r1(x), 22.4, 0.06, r2(1 + rnd() * 0.3)], [r1(x), 23.9, 0.06, r2(1.5 + rnd() * 0.4)]);
for (const [x, z, t, k] of [[-176.5, 25.2, 3, 0.8], [-181, 25.4, 1, 1.15], [-186, 25, 3, 0.85], [-191, 24.6, 0, 0.8], [-174, 37.5, 1, 1.2], [-180, 38, 0, 1], [-187, 37, 1, 1.15], [-193, 36, 0, 1]]) if (!nearBuilding(x, z, 2)) trees.push([x, z, t, k]);
trees.push([23.2, -20.5, 3, 0.95], [-683, -1.6, 3, 0.45], [-677, -2.2, 3, 0.48], [-670, -2.6, 3, 0.46], [-663, -3.4, 3, 0.48], [-18.7, -22.6, 3, 0.75], [-9, -27, 3, 0.7], [-27.5, -18.8, 3, 0.75], [82, -48.3, 0, 0.75], [87, -48.8, 0, 0.85], [90.5, -51, 3, 0.85]); // 학교 쪽 경사로와 상가 옆
for (const [x, z, t, k] of [[-509, 206.5, 1, 1.1], [-505.5, 201.5, 1, 1.15], [-512, 211, 0, 0.9], [-503, 197.5, 1, 1.05], [-506, 206, 2, 0.8], [-499, 194.5, 1, 1.1], [-508, 213, 1, 1.1], [-501, 203, 0, 1]]) trees.push([x, z, t, k]); // 주차장 동쪽 솔숲
for (const [x, z] of [[-512.4, 206.6], [-511.8, 204.2], [-510.6, 201.8], [-509, 199.6], [-507, 197.6], [-511.6, 209]]) hedges.push([x, z, 1.05, 1.1]);
for (let x = -607; x > -634; x -= 2.2) hedges.push([r1(x), r1(16.2 + (x + 607) * -0.12), 0.12, 0.8]); // 신릉상가 앞
trees.push([-606, 24, 3, 0.7], [-604, 31, 0, 0.9], [-608, 38, 0, 1], [-637, 22, 3, 0.7]);
// 가까이 겹친 나무 솎기
const seen = new Hash<Pt>(3);
const spaced = trees.filter(([x, z, t]) => {
  if (t === 4) return true;
  for (const q of seen.near(x, z)) if (dist(q, [x, z]) < 2.5) return false;
  seen.add(x, z, [x, z]);
  return true;
});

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
      return { k: r.k, w: r1(r.w), s: r.s, name: r.name, lane: r.lane, oneSide: r.oneSide || undefined, foot: FOOT.has(r.k) || undefined, p: pts1(p) };
    })
    .filter((r) => r.p.length > 1),
  buildings: buildings.filter((b) => b.p.every(inside)).map((b) => ({ ...b, p: pts1(b.p) })),
  motorway: { w: MW, lanes: [pts1(clip(EAST)), pts1(clip(WEST))], wallS: pts1(wallS.filter(inside)), wallN: pts1(wallN.filter(inside)) },
  tunnels: tunnels.map(pts1),
  junctions: junctions.filter((j) => south(...j.p)).map((j) => [r1(j.p[0]), r1(j.p[1]), r1(j.w / 2)]),
  aprons: APRONS, crossings, stops, lamps, hedges, fences, signs,
  trees: spaced.filter(inside).map(([x, z, t, s]) => [r1(x), r1(z), t, r2(s)]),
};
fs.writeFileSync('public/map.json', JSON.stringify(out));
for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) console.log(k, v.length);
console.log('표고', Math.min(...h) / 100, '~', Math.max(...h) / 100, 'm,', (fs.statSync('public/map.json').size / 1024) | 0, 'KB');
console.log('정류장', stops.map((s) => s.name).join(' / '));
console.log('간판', signs.map((s) => s.name).join(' / '));
