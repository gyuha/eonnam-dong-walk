// 로드뷰에서 확인한 거리 시설물: 신호등, 표지판, 난간, 볼라드, 육교, 석축, 경비실, 정류장, 주차 차량
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { FONT, Kit, board, box, canvasTexture, merge, part, pole, solid, type Line, type V3 } from './kit.ts';
import { sampleLine, type Textures } from './world.ts';
import type { HeightAt, MapData, Pt } from './types.ts';

const GREY = '#8f979c', STEEL = '#b3b9bc', DARK = '#3b4146', YELLOW = '#e9b32a';
const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S = new THREE.Vector3(1, 1, 1);

/** 두 점을 잇는 각재 */
function beam(a: V3, b: V3, w: number, h: number, color: string) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), g = part(new THREE.BoxGeometry(w, h, A.distanceTo(B)), color);
  return g.applyMatrix4(new THREE.Matrix4().lookAt(A, B, UP).setPosition(A.lerp(B, 0.5)));
}

export async function buildStreet(map: MapData, heightAt: HeightAt, tex: Textures) {
  const group = new THREE.Group(), kit = new Kit(), rnd = (i: number) => { const s = Math.sin(i * 91.7) * 43758.5; return s - Math.floor(s); };
  const roads = map.roads.filter((r) => r.s === 3).map((r) => ({ ...r, line: sampleLine(r.p, 1) }));
  type At = { x: number; z: number; nx: number; nz: number; fx: number; fz: number; h: number };
  /** 이름이 같은 도로에서 x(axis 0) 또는 z(axis 1)가 at 인 지점 */
  const find = (name: string, at: number, axis = 0): At => {
    let best: { d: number; v: At } | null = null;
    for (const r of roads) if (r.name === name) for (const s of r.line) {
      const d = Math.abs((axis ? s.z : s.x) - at);
      if (!best || d < best.d) best = { d, v: { x: s.x, z: s.z, nx: s.nx, nz: s.nz, fx: s.nz, fz: -s.nx, h: r.w / 2 } };
    }
    return best!.v;
  };
  const sign = (b: THREE.Object3D, x: number, y: number, z: number, angle: number) => { b.position.set(x, y, z); b.rotation.y = angle; group.add(b); };
  const instanced = (geo: THREE.BufferGeometry, items: number[][], shadow = false) => { // [x, z, angle, y?]
    if (!items.length) return;
    const m = new THREE.InstancedMesh(geo, solid, items.length);
    items.forEach(([x, z, a, y = 0], i) => m.setMatrixAt(i, M.compose(P.set(x, heightAt(x, z) + y, z), Q.setFromAxisAngle(UP, a), S)));
    m.castShadow = shadow; m.receiveShadow = true;
    group.add(m);
  };

  // ── 난간, 가로등, 볼라드 ──
  const rail = merge([box(0.09, 1.05, 0.09, DARK, [-1, 0.6, 0]), ...[0.42, 0.7, 0.98].map((y) => box(2, 0.055, 0.05, STEEL, [0, y, 0]))]);
  instanced(rail, map.fences.map(([x, z, a]) => [x, z, a]));
  map.fences.forEach(([x, z, a], i) => { if (i % 13 === 5) sign(board(1.25, 0.36, YELLOW, [['어린이보호구역', 0.19, 800, '#3a3320', 0.52]]), x, heightAt(x, z) + 0.78, z, a); });
  const arc = Array.from({ length: 6 }, (_, i) => { const t = (i / 6) * 1.35, u = ((i + 1) / 6) * 1.35; return beam([0, 7 + Math.sin(t) * 1.5, (1 - Math.cos(t)) * 2.1], [0, 7 + Math.sin(u) * 1.5, (1 - Math.cos(u)) * 2.1], 0.09, 0.09, GREY); });
  instanced(merge([part(new THREE.CylinderGeometry(0.07, 0.13, 7, 8), GREY, [0, 3.5, 0]), ...arc, box(0.26, 0.13, 0.75, '#6a7278', [0, 8.5, 2])]), map.lamps.map(([x, z, nx, nz]) => [x, z, Math.atan2(nx, nz)]), true);
  const bollards: number[][] = [], cones: number[][] = [], centre: number[][] = [];
  for (const [x, z, dx, dz, w, , bare] of map.crossings) if (w > 10 && !bare) for (const side of [1, -1]) for (const t of [-3.4, -1.7, 0, 1.7, 3.4]) {
    const o = (w / 2 + 0.45) * side;
    bollards.push([x - dz * o + dx * t, z + dx * o + dz * t, 0]);
  }
  const each = (lane: string, step: number, keep: (x: number, z: number) => boolean, f: (s: At) => void) => {
    for (const r of roads) if (r.lane === lane) r.line.forEach((s, i) => { if (i % step === 0 && keep(s.x, s.z) && !map.crossings.some((c) => !c[6] && Math.hypot(c[0] - s.x, c[1] - s.z) < 5)) f({ ...s, fx: s.nz, fz: -s.nx, h: r.w / 2 }); });
  };
  const along = (s: At) => Math.atan2(-s.fz, s.fx);
  for (const [ax, az, ar] of map.aprons) if (ar === 14) for (let i = 0; i < 44; i++) { // 두 사거리의 모퉁이
    const x = ax + Math.cos(i / 7) * (ar + 0.8), z = az + Math.sin(i / 7) * (ar + 0.8);
    if (!roads.some((r) => r.line.some((s) => Math.hypot(s.x - x, s.z - z) < r.w / 2 + 0.7))) bollards.push([x, z, 0]);
  }
  each('red', 3, (x) => x > -128, (s) => cones.push([s.x, s.z, 0]));
  each('three', 4, (x) => x > -412 && x < -352, (s) => cones.push([s.x - s.nx * 1.8, s.z - s.nz * 1.8, 0]));
  each('east', 6, (x) => x > 70 && x < 114, (s) => cones.push([s.x - s.nx * 2.2, s.z - s.nz * 2.2, 0]));
  each('rail', 2, (x) => x > -472 && x < -338, (s) => centre.push([s.x, s.z, along(s)]));
  each('post', 2, (_, z) => z > 26 && z < 236, (s) => centre.push([s.x, s.z, along(s)]));
  instanced(merge([pole(0.09, 0.85, DARK, [0, 0.55, 0]), pole(0.095, 0.08, YELLOW, [0, 0.8, 0]), pole(0.095, 0.08, YELLOW, [0, 0.55, 0])]), bollards);
  instanced(merge([pole(0.05, 0.75, '#d3432f', [0, 0.55, 0]), pole(0.054, 0.1, '#f4f2ee', [0, 0.7, 0]), pole(0.054, 0.1, '#f4f2ee', [0, 0.48, 0]), box(0.24, 0.07, 0.24, '#33373a', [0, 0.2, 0])]), cones);
  instanced(merge([box(0.1, 0.95, 0.1, '#8b949a', [-1, 0.6, 0]), box(0.11, 0.2, 0.11, YELLOW, [-1, 0.25, 0]), ...[0.4, 0.62, 0.84, 1.04].map((y) => box(2, 0.05, 0.05, '#9aa3a8', [0, y, 0]))]), centre);
  const guard: number[][] = [];
  each('east', 2, (x) => x > 236, (s) => guard.push([s.x - s.nx * (s.h + 0.7), s.z - s.nz * (s.h + 0.7), along(s)]));
  instanced(merge([box(0.12, 0.8, 0.14, GREY, [-1, 0.4, -0.08]), box(2, 0.12, 0.07, '#c6cbcd', [0, 0.72, 0.04]), box(2, 0.1, 0.03, '#9aa1a4', [0, 0.62, 0]), box(2, 0.12, 0.07, '#c6cbcd', [0, 0.52, 0.04])]), guard);

  // ── 신호등 ──
  const lamp = (c: string, x: number, y: number, z: number) => part(new THREE.CylinderGeometry(0.13, 0.13, 0.06, 10), c, [x, y, z], [Math.PI / 2, 0, 0]);
  const head = (x: number, y: number, z: number) => [box(1.34, 0.4, 0.2, '#1c1f21', [x, y, z]), ...['#4a1713', '#4a3a12', '#123c22', '#2fe0a0'].map((c, i) => lamp(c, x - 0.48 + i * 0.32, y, z + 0.12))];
  const mid = find('새천년로26번길', 228, 1); // 홈플러스 앞
  for (const [x, z, dx, dz, w, school, bare] of [...map.crossings, [mid.x, mid.z, mid.fx, mid.fz, 13.5, 0, 0]] as MapData['crossings']) {
    if (w < 10 || bare || (x > 0 && x < 110) || (x > -560 && x < -530)) continue; // 육교, 회전교차로, 신릉공원 앞에는 신호등이 없다
    for (const dir of [1, -1]) { // dir: 차가 다가오는 진행 방향. 기둥은 그 오른쪽 보도에 선다
      const fx = dx * dir, fz = dz * dir, o = w / 2 + 0.9, px = x - fz * o + fx * 6, pz = z + fx * o + fz * 6, y = heightAt(px, pz), arm = Math.min(w / 2 + 1.5, 8.2);
      // 로컬 +z = 다가오는 차 쪽(-f), 로컬 -x = 도로 쪽
      const list = [part(new THREE.CylinderGeometry(0.1, 0.15, 6.9, 8), '#a9adac', [0, 3.45, 0]), beam([0, 5.6, 0], [-arm, 6, 0], 0.11, 0.11, '#a9adac'), ...head(-arm + 0.7, 5.7, 0.1), ...head(-arm + 4, 5.6, 0.1),
        box(0.34, 0.75, 0.24, '#23272a', [-0.32, 2.6, 0]), lamp('#ff4433', -0.32, 2.8, 0.15), lamp('#1a3324', -0.32, 2.45, 0.15)];
      if (school) list.push(pole(0.17, 1.9, YELLOW, [0, 0.95, 0]));
      const angle = Math.atan2(-fx, -fz);
      kit.place(list, px, y, pz, angle);
      const at = (lx: number): Pt => [px + Math.cos(angle) * lx, pz - Math.sin(angle) * lx];
      const [bx, bz] = at(-arm + 2.35), [nx, nz] = at(-1.1), road = roads.find((r) => r.line.some((s) => Math.hypot(s.x - x, s.z - z) < 1.2))?.name;
      sign(board(0.66, 0.95, '#2458a6', [['↰', 0.5, 800, '#fff', 0.36], ['비보호', 0.2, 700, '#fff', 0.8]], { border: '#fff' }), bx, y + 6.25, bz, angle);
      if (road) sign(board(1.5, 0.4, '#2458a6', [[road, 0.23, 700, '#fff', 0.52]], { border: '#fff' }), nx, y + 6.2, nz, angle);
    }
  }

  // ── 표지판: [도로, 좌표, 축, 중심선 거리, 보는 방향(1 = 선 방향으로 걷는 사람), 종류] ──
  const SIGNS: [string, number, 0 | 1, number, 1 | -1, string][] = [
    ['기흥로116번길', -272, 0, 8.2, 1, 'zone30'], ['기흥로116번길', 87, 0, 6, 1, 'slope'], ['기흥로116번길', 427, 0, -6.2, -1, '50'], ['기흥로116번길', 74, 0, 9.5, -1, 'salt'],
    ['기흥로116번길', -402, 0, 7.6, 1, 'kids'], ['기흥로116번길', -398, 0, 7.8, 1, 'work'], ['기흥로116번길', -182.5, 0, 9, -1, 'end'], ['새천년로', -400, 0, -6.8, -1, 'zone30'], ['새천년로', -455, 0, -7, 1, 'gantry'], ['새천년로', -672, 0, -6.9, 1, 'zone30'], ['새천년로26번길', 134, 1, 7.6, 1, 'zone30'], ['기흥로116번길', -179, 0, 9.2, 1, 'back'], ['기흥로116번길', 101, 0, -13.6, 1, 'back'],
    ['새천년로26번길', 105, 1, 7.6, 1, 'zone30'], ['기흥로116번길', -4, 0, 9.4, 1, 'zone30'], ['기흥로116번길', -120, 0, -8.4, -1, 'zone30'],
  ];
  for (const [road, at, axis, off, dir, kind] of SIGNS) {
    const s = find(road, at, axis), x = s.x + s.nx * off, z = s.z + s.nz * off, y = heightAt(x, z), a = Math.atan2(-s.fx * dir, -s.fz * dir), post = (h: number) => kit.place([pole(0.05, h, '#c4c8ca', [0, h / 2, 0])], x, y, z);
    const put = (b: THREE.Object3D, h: number, lx = 0) => sign(b, x + Math.sin(a) * 0.09 + Math.cos(a) * lx, y + h, z + Math.cos(a) * 0.09 - Math.sin(a) * lx, a);
    const limit = (v: string, d: number) => board(d, d, '#fbfaf6', [[v, d * 0.44, 800, '#2b2b2b', 0.53]], { border: '#cf2f2b', shape: 'circle' });
    const warn = (t: string) => board(1.3, 1.15, '#f2b632', [[t, 0.42, 800, '#2b2b2b', 0.66]], { border: '#cf3a2b', shape: 'triangle' });
    if (kind === 'zone30') { post(5.6); put(board(0.8, 1.1, YELLOW, [['▲', 0.5, 800, '#2458a6', 0.34], ['어린이보호', 0.18, 800, '#33302a', 0.8]]), 5); put(limit('30', 0.95), 3.9); put(board(0.8, 0.95, YELLOW, [['단속중', 0.23, 800, '#33302a', 0.36], ['100m', 0.18, 600, '#33302a', 0.72]]), 2.9); }
    else if (kind === '50') { post(2.7); put(limit('50', 0.9), 2.5); }
    else if (kind === 'slope') { // 내리막 경사 표지
      post(2.3);
      const m = new THREE.MeshLambertMaterial({ alphaTest: 0.5, map: canvasTexture(256, 226, (g) => { const tri = (k: number, c: string) => { g.fillStyle = c; g.beginPath(); g.moveTo(128, 4 + k * 30); g.lineTo(252 - k * 26, 222 - k * 15); g.lineTo(4 + k * 26, 222 - k * 15); g.fill(); }; tri(0, '#c22f2b'); tri(1, '#e9b02f'); g.fillStyle = '#22211f'; g.beginPath(); g.moveTo(72, 128); g.lineTo(214, 200); g.lineTo(42, 200); g.fill(); g.font = `800 40px ${FONT}`; g.textAlign = 'center'; g.fillText('5%', 142, 122); }) });
      put(new THREE.Mesh(new THREE.PlaneGeometry(1.25, 1.1), m), 2.5);
    }
    else if (kind === 'kids') { post(5); put(warn('어린이'), 5.1); }
    else if (kind === 'work') { post(4.8); put(warn('굽은길'), 5.1); }
    else if (kind === 'salt') { post(3.8); put(board(0.55, 1.9, '#2458a6', [...'염수분사구간'].map((t, i): Line => [t, 0.26, 800, '#fff', 0.11 + i * 0.157]), { border: '#fff' }), 2.9); }
    else if (kind === 'back') { kit.place([pole(0.13, 6.4, '#a9adac', [0, 3.2, 0]), beam([0, 5.4, 0], [2.6, 5.7, 0], 0.09, 0.09, '#a9adac'), box(2.6, 1.3, 0.06, '#b9bdbc', [2, 5.6, 0.08]), ...(at === -179 ? [part(new THREE.CylinderGeometry(0.8, 0.8, 0.08, 20), '#c3c7c8', [-1.5, 5.9, 0.08], [Math.PI / 2, 0, 0]), beam([0, 5.6, 0], [-1.5, 5.9, 0], 0.07, 0.07, '#a9adac')] : [])], x, y, z, a); } // 반대편에서 읽는 안내판의 뒷면
    else if (kind === 'gantry') {
      kit.place([pole(0.16, 7.6, '#6f767b', [0, 3.8, 0]), beam([0, 7.4, 0], [5.4, 7.5, 0], 0.1, 0.1, '#6f767b'), beam([0, 5.9, 0], [7.2, 6, 0], 0.1, 0.1, '#6f767b')], x, y, z, a);
      put(limit('30', 1.05), 6, 4.6); put(board(1.7, 0.42, YELLOW, [['어린이보호구역', 0.24, 800, '#33302a', 0.53]]), 6, 3.1); put(board(1.7, 0.42, YELLOW, [['신호·과속단속', 0.24, 800, '#33302a', 0.53]]), 6, 6.1);
    }
    else { // 도로 위로 뻗은 노란 표지
      kit.place([pole(0.12, 6.2, YELLOW, [0, 3.1, 0]), beam([0, 5.8, 0], [off > 0 === dir > 0 ? -3.6 : 3.6, 5.9, 0], 0.1, 0.1, GREY)], x, y, z, a);
      put(board(3, 1.15, YELLOW, [[kind === 'end' ? '어린이보호구역해제' : '어린이보호구역', 0.42, 800, '#3a2a1a', 0.32], ['30', 0.42, 800, '#cf2f2b', 0.74]]), 5.7, off > 0 === dir > 0 ? -2.2 : 2.2);
    }
  }

  // ── 버스정류장 ──
  const shelter = () => [...[-1.7, 1.7].map((x) => box(0.09, 2.5, 0.09, DARK, [x, 1.25, -0.55])), box(3.9, 0.12, 1.6, '#4a5257', [0, 2.55, -0.1]), box(3.3, 1.7, 0.04, '#a9bbbd', [0, 1.45, -0.57]), box(2.3, 0.08, 0.4, '#9a7350', [0, 0.52, -0.28]), box(0.08, 0.5, 0.3, DARK, [-1, 0.25, -0.28]), box(0.08, 0.5, 0.3, DARK, [1, 0.25, -0.28]), pole(0.05, 2.9, STEEL, [2.4, 1.45, 0.3])];
  for (const s of map.stops) {
    const a = Math.atan2(s.nx, s.nz), y = heightAt(s.x, s.z) + 0.1;
    kit.place(shelter(), s.x, y, s.z, a);
    sign(board(0.95, 0.5, '#2458a6', [['버스', 0.13, 700, '#cfe0f5', 0.22], [s.name, 0.17, 700, '#fff', 0.62]]), s.x + Math.cos(a) * 2.4 + Math.sin(a) * 0.3, y + 2.6, s.z - Math.sin(a) * 2.4 + Math.cos(a) * 0.3, a + Math.PI / 2);
  }

  // ── 상가 간판 ──
  const SIGN = ['#c8463b', '#2f6d4f', '#275a94', '#e0a32c', '#f1efe8', '#7b3f8c'];
  const shop = (name: string, x: number, y: number, z: number, a: number, w = 4.2, h = 0.95, k = 0) => sign(board(w, h, SIGN[k % 6], [[name, h * 0.55, 800, k % 6 === 4 ? '#333' : '#fff', 0.53]], { px: 64 }), x + Math.sin(a) * 0.14, y, z + Math.cos(a) * 0.14, a);
  map.signs.forEach((s, i) => shop(s.name, s.x, heightAt(s.x, s.z) + 3.6 + s.row * 1.1, s.z, Math.atan2(s.nx, s.nz), 4.2, 0.95, i));
  { // 회전교차로 옆 상가: 서쪽과 남쪽 벽에 간판이 층층이 붙어 있다
    const a: Pt = [78, -44], b: Pt = [75, -33], c: Pt = [105, -26], y = heightAt(78, -38), names = ['GS25', '음악학원', '큐리아트', '태권도', '영어교습소', '부동산', '미술학원', '치킨호프', '세탁소', '수학교실', '약국', '헤어샵'];
    const wa = Math.atan2(-(b[1] - a[1]), b[0] - a[0]), sa = Math.atan2(-(c[1] - b[1]), c[0] - b[0]);
    names.forEach((n, i) => { const f = Math.floor(i / 4), u = (i % 4) / 4 + 0.13; shop(n, b[0] + (c[0] - b[0]) * u, y + 3.4 + f * 3.4, b[1] + (c[1] - b[1]) * u, sa, 5.6, 1.15, i); });
    names.slice(0, 6).forEach((n, i) => { const u = (i % 2) / 2 + 0.25; shop(n, a[0] + (b[0] - a[0]) * u, y + 4.6 + Math.floor(i / 2) * 3.4, a[1] + (b[1] - a[1]) * u, wa + (Math.sin(wa) > 0 ? Math.PI : 0), 4.4, 1.6, i + 2); });
  }

  // ── 경비실과 학교 앞 지붕 보도 ──
  for (const [x, z, a, k] of [[-83, 24, 2.7, 1.4], [62, -17, 0.4, 1.25], [-152, 30, 3.6, 1]]) kit.place([
    box(5.4, 2.6, 3.4, '#b99a86', [0, 1.3, 0]), box(4.6, 1, 3.5, '#5e6c72', [0, 1.75, 0]), box(4.7, 0.12, 3.6, '#e8e6e0', [0, 1.2, 0]), box(7.4, 0.35, 4.8, '#8d8780', [0, 2.8, 0]), box(6.6, 0.3, 4, '#a39c93', [0, 3.1, 0]), ...[-3.3, 3.3].map((p) => pole(0.09, 2.7, '#8d8780', [p, 1.35, 2])),
  ].map((g) => g.scale(k, 1.1, k)), x, heightAt(x, z), z, a);
  for (const r of roads) if (r.lane === 'median' || r.lane === 'red') r.line.forEach((s, i) => { // 북쪽 보도
    if (i % 3 || s.x < -160 || s.x > -34 || (s.x > -112 && s.x < -90)) return;
    const o = -(r.w / 2 + 2.3), x = s.x + s.nx * o, z = s.z + s.nz * o, a = Math.atan2(s.nz, -s.nx);
    kit.place([pole(0.05, 2.4, '#7d8286', [0, 1.2, -1]), beam([-1.05, 2.5, 0.2], [2.05, 2.5, 0.2], 2.6, 0.06, '#74787b'), box(0.06, 0.06, 2.6, '#7d8286', [0, 2.42, 0.1]), ...[-1.3, -0.8, -0.3, 0.2, 0.7, 1.2].map((q) => box(0.1, 1.25, 0.04, '#d9dcd6', [q + 0.05, 0.7, -1.2]))], x, heightAt(x, z), z, a + Math.PI / 2);
  });

  // ── 새천년로26번길 동쪽 석축과 녹색 철망 ──
  {
    const pos: number[] = [], uv: number[] = [], H = 3.9;
    let prev: { x: number; z: number; y: number; d: number } | null = null;
    for (const r of roads) if (r.lane === 'post') for (const s of r.line) {
      if (s.z < 40 || s.z > 262) { prev = null; continue; }
      const o = -(r.w / 2 + 3.3), q = { x: s.x + s.nx * o, z: s.z + s.nz * o, y: 0, d: s.d };
      q.y = heightAt(q.x, q.z);
      if (prev) {
        const { x, z, y, d } = prev;
        pos.push(x, y - 0.5, z, q.x, q.y - 0.5, q.z, q.x, q.y + H, q.z, x, y - 0.5, z, q.x, q.y + H, q.z, x, y + H, z);
        uv.push(d / 4, 0, q.d / 4, 0, q.d / 4, (H + 0.5) / 4, d / 4, 0, q.d / 4, (H + 0.5) / 4, d / 4, (H + 0.5) / 4);
        kit.parts.push(beam([x, y + H + 0.08, z], [q.x, q.y + H + 0.08, q.z], 0.5, 0.18, '#a39c8f'));
        for (const h of [0.5, 0.95, 1.4]) kit.parts.push(beam([x, y + H + h, z], [q.x, q.y + H + h, q.z], 0.04, 0.05, '#4d8063'));
        if (Math.floor(q.d) % 2 === 0) kit.parts.push(box(0.05, 1.4, 0.05, '#4d8063', [q.x, q.y + H + 0.75, q.z]));
      }
      prev = q;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex.block, side: THREE.DoubleSide })));
  }

  // ── 벽: 신릉공원 앞 암석과 벽화, 동쪽 끝 돌담, 회전교차로 동쪽 담쟁이 축대 ──
  const strip = (name: string, x0: number, x1: number, off: number, H: number, map: THREE.Texture, color: string, wave = 0) => {
    const pos: number[] = [], uv: number[] = [], top = (d: number) => H + Math.sin(d * 0.9) * wave + Math.sin(d * 0.37) * wave;
    for (const r of roads) if (r.name === name) r.line.forEach((q, i) => {
      const p = r.line[i - 1];
      if (!p || q.x < x0 || q.x > x1) return;
      const o = (r.w / 2 + Math.abs(off)) * Math.sign(off), a: Pt = [p.x + p.nx * o, p.z + p.nz * o], b: Pt = [q.x + q.nx * o, q.z + q.nz * o], ya = heightAt(...a), yb = heightAt(...b), ha = top(p.d), hb = top(q.d);
      pos.push(a[0], ya - 0.4, a[1], b[0], yb - 0.4, b[1], b[0], yb + hb, b[1], a[0], ya - 0.4, a[1], b[0], yb + hb, b[1], a[0], ya + ha, a[1]);
      uv.push(p.d / 6, 0, q.d / 6, 0, q.d / 6, hb / 6, p.d / 6, 0, q.d / 6, hb / 6, p.d / 6, ha / 6);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
    group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map, color, side: THREE.DoubleSide })));
  };
  strip('새천년로', -735, -678, 14.5, 4.6, tex.rock, '#ffffff', 0.35);
  { // 타일 벽화
    const s = find('새천년로', -671), o = s.h + 14.2, x = s.x + s.nx * o, z = s.z + s.nz * o, C = ['#5fa3c4', '#8fc3d4', '#e6d9a8', '#d98a6a', '#f2efe6', '#5b8f74', '#3f7fa8'];
    const m = new THREE.Mesh(new THREE.PlaneGeometry(15, 3.6), new THREE.MeshLambertMaterial({ map: canvasTexture(480, 120, (g) => { for (let i = 0; i < 60; i++) for (let j = 0; j < 15; j++) { g.fillStyle = C[Math.floor((Math.sin(i * 0.21 + j * 0.5) + Math.sin(i * 0.13 - j * 0.7) + 2) * 1.2 + rnd(i * 15 + j) * 2.2) % 7]; g.fillRect(i * 8, j * 8, 7.4, 7.4); } }) }));
    sign(m, x, heightAt(x, z) + 1.8, z, Math.atan2(-s.nx, -s.nz));
  }
  strip('새천년로', -664, -628, 14.5, 2.2, tex.rock, '#ffffff', 0.3);
  strip('기흥로116번길', 531, 545, 3.7, 1.7, tex.block, '#8d8a80');
  strip('기흥로116번길', 552, 640, 6.5, 2.2, tex.rock, '#e9e4da');
  strip('기흥로116번길', 76, 150, 4.4, 4.6, tex.ivy, '#a9b89a', 0.25);

  { // 도서관사거리 관리동 뒤 석축
    const g = new THREE.PlaneGeometry(24, 4.4), uv = g.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, uv.getX(k) * 4, uv.getY(k) * 0.75);
    sign(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ map: tex.rock, color: '#d9d6cc' })), -600.5, heightAt(-600.5, 285) + 2, 285, -0.69);
  }
  [[84, -46.6], [81.5, -46.8], [79.3, -46.6], [77, -46.4], [75.4, -44.8], [74.8, -42.4], [74.2, -40.2], [73.6, -38]].forEach(([x, z], i) => kit.place([part(new THREE.DodecahedronGeometry(0.75 + rnd(i) * 0.35).scale(1.3, 0.8, 1), i % 2 ? '#77756c' : '#8b897f')], x, heightAt(x, z) + 0.2, z, i * 1.3)); // 상가 옆 바위

  // 회전교차로 남동쪽 보도 난간, 붉은 유도봉, 육교에 걸린 안내판
  for (let i = 0; i < 13; i++) { const a = -0.42 + i * 0.108, x = 55 + Math.cos(a) * 18.9, z = -40 + Math.sin(a) * 18.9; kit.place([rail.clone()], x, heightAt(x, z), z, -a + Math.PI / 2); }
  sign(board(1.7, 1.1, '#2458a6', [['↻ 회전교차로', 0.26, 800, '#fff', 0.36], ['기흥로116번길', 0.2, 700, '#fff', 0.72]], { border: '#fff' }), 9.4, heightAt(10, -25) + 5, -27.6, Math.atan2(-0.92, 0.4));

  // ── 로드뷰에서 확인한 자리에 하나씩 놓는 것들 ──
  const free = (list: THREE.BufferGeometry[], x: number, z: number, a = 0) => kit.place(list, x, heightAt(x, z), z, a);
  for (let x = -177.5; x > -192; x -= 2) kit.place([rail.clone()], x, heightAt(x, 18.7), find('기흥로116번길', x).z + 9.1, 0.05); // 기흥파크뷰 모퉁이
  free([pole(0.13, 1.9, YELLOW, [0, 0.95, 0]), pole(0.07, 3.4, YELLOW, [0, 1.7, 0]), ...[-0.35, 0.35].flatMap((x) => [box(0.4, 0.95, 0.3, '#24282b', [x, 2.9, 0]), lamp('#ff4433', x, 3.12, 0.17), lamp('#1a3324', x, 2.72, 0.17)])], -176, 19.6, Math.PI);
  for (const [x, z] of [[-79, 12.2], [-80.6, 13.6], [-81.8, 15.4], [-82.4, 17.4]]) free([pole(0.09, 0.85, DARK, [0, 0.45, 0])], x, z);
  free([pole(0.06, 4.6, '#d9dcdc', [0, 2.3, 0])], -679.7, 241); // 풍림아파트 안내 표지와 우편함
  sign(board(1.9, 0.6, '#eceee9', [['풍림아파트', 0.34, 800, '#2a4d7c', 0.53]]), -680.5, heightAt(-679.7, 241) + 4.1, 241.3, 2.65);
  sign(board(1.5, 0.7, '#8f7a5a', [['노인복지관', 0.26, 700, '#f4efe2', 0.53]]), -680.4, heightAt(-679.7, 241) + 4.8, 241.3, 2.65);
  free([box(0.12, 0.9, 0.12, '#4f5557', [0, 0.45, 0]), box(0.75, 0.95, 0.5, '#5b6163', [0, 1.35, 0]), box(0.85, 0.1, 0.6, '#474d4f', [0, 1.86, 0])], -678.7, 243.4, 2.65);
  for (const [x, z] of [[543.8, -50.6], [553.5, -47.6]]) free([pole(0.16, 9.5, '#b5b2aa', [0, 4.75, 0]), box(1.6, 0.1, 0.1, '#8f8d86', [0, 8.8, 0])], x, z); // 전봇대
  for (const [x, z] of [[62, -25], [58.5, -23.2], [55, -22.4], [51, -22.2], [47, -22.8]]) free([part(new THREE.CylinderGeometry(0.05, 0.2, 0.8, 8), '#e2592e', [0, 0.4, 0]), box(0.45, 0.06, 0.45, '#e2592e', [0, 0.03, 0])], x, z);
  for (const x of [-582, -578, -574, -570]) free([pole(0.09, 0.85, DARK, [0, 0.42, 0])], x, find('새천년로', x).z + 7.2);
  // 새천년로 남쪽 흰 건물과 녹색 장식 난간
  free([box(12, 4.6, 6, '#e3e6e1', [0, 2.3, 0]), box(12.3, 0.3, 6.3, '#c9cdc8', [0, 4.7, 0]), ...[-3.5, 0, 3.5].map((x) => box(1.8, 1, 0.08, '#56636a', [x, 1.9, -3.02]))], -467, 11, -0.2);
  for (let x = -472; x < -446; x += 2) { const s = find('새천년로', x), z = s.z + s.h + 3.5; free([box(0.07, 1.15, 0.07, '#3f7d64', [0, 0.57, 0]), box(2, 0.06, 0.05, '#3f7d64', [1, 1.1, 0]), box(2, 0.06, 0.05, '#3f7d64', [1, 0.2, 0]), ...[0.5, 1, 1.5].map((q) => box(0.04, 0.9, 0.04, '#5a9a80', [q, 0.65, 0]))], x, z, 0.03); }
  // 두 사거리와 보도의 자잘한 시설
  free([pole(0.05, 2.5, '#4a4f52', [0, 1.25, 0]), part(new THREE.ConeGeometry(2, 0.6, 8), '#3a86b8', [0, 2.6, 0])], -314.8, 64.1); // 파라솔
  free([part(new THREE.CylinderGeometry(1.05, 1.05, 0.14, 24), '#d9dcda', [0, 1.35, 0], [Math.PI / 2, 0, 0]), part(new THREE.TorusGeometry(0.75, 0.07, 6, 24), '#8d9499', [0, 1.35, 0.08]), box(0.5, 0.5, 0.3, '#8d8a80', [0, 0.25, 0])], -298.8, 53.6, 2.4); // 둥근 안내판
  free([box(0.9, 1.9, 0.8, '#3f7fb5', [0, 0.95, 0]), box(1, 0.12, 0.9, '#2f5f88', [0, 1.95, 0])], -300.3, 54.2, 2.4);
  for (const [x, z] of [[-299.6, 69.2], [-646, 281], [-196, 13], [-560, -3]]) free([part(new THREE.CylinderGeometry(0.42, 0.42, 0.03, 20), '#55575a', [0, 0.18, 0]), part(new THREE.TorusGeometry(0.34, 0.02, 4, 20), '#3a3c3f', [0, 0.2, 0], [Math.PI / 2, 0, 0])], x, z); // 맨홀
  for (const [x, z, h] of [[-589.8, 13.2, 4.6], [-366.1, 13.6, 5.6]]) free([pole(0.11, h, '#e08a2a', [0, h / 2, 0]), box(0.34, 1.05, 0.3, '#e0a32c', [0, h - 1.6, 0.25]), lamp('#4a1713', 0, h - 1.3, 0.42), lamp('#4a3a12', 0, h - 1.6, 0.42), lamp('#2fe0a0', 0, h - 1.9, 0.42)], x, z, h > 5 ? -Math.PI / 2 : Math.PI); // 주황 신호 기둥
  for (const [x, z] of [[-583.9, 10.2], [-585.9, 11.2], [-588.5, 12.4], [-592.1, 13.8]]) free([pole(0.09, 0.85, DARK, [0, 0.42, 0])], x, z);
  free([pole(0.08, 3.2, STEEL, [0, 1.6, 0]), box(0.34, 0.75, 0.24, '#23272a', [0, 2.8, 0]), lamp('#ff4433', 0, 3, 0.15), lamp('#1a3324', 0, 2.65, 0.15)], -279.2, 47.7, -2.36);
  free([pole(0.13, 5.6, '#a9adac', [0, 2.8, 0]), box(2.4, 1, 0.06, '#b9bdbc', [1.5, 5.1, 0.08])], -274.9, 43.2, -2.36);
  free([box(2.6, 2.6, 0.12, '#e5ae2a', [0, 1.3, 0])], -450.2, -19.4, 0.5); // 옐로카펫 벽
  free([part(new THREE.IcosahedronGeometry(0.75, 1), '#33602a', [0, 0.6, 0]), part(new THREE.IcosahedronGeometry(0.5, 1), '#3d6d30', [0.35, 0.9, 0.2]), part(new THREE.IcosahedronGeometry(0.5, 1), '#2b5323', [-0.4, 0.75, -0.2])], -71.4, 15.1);
  free([pole(0.05, 2.7, '#c4c8ca', [0, 1.35, 0])], -79.6, 30.1); sign(board(0.8, 0.75, '#2458a6', [['보행', 0.24, 800, '#fff', 0.68]], { shape: 'triangle' }), -79.5, heightAt(-79.6, 30.1) + 2.6, 30, 1.4);
  free([pole(0.05, 3.7, '#c4c8ca', [0, 1.85, 0])], -408.5, 158.9); sign(board(0.75, 0.75, '#2458a6', [['↑', 0.5, 800, '#fff', 0.53]], { shape: 'circle' }), -408.55, heightAt(-408.5, 158.9) + 3.7, 158.95, -2.44 + Math.PI / 2); sign(board(0.75, 0.75, '#2458a6', [['P', 0.42, 800, '#fff', 0.53]], { shape: 'circle', border: '#cf2f2b' }), -408.55, heightAt(-408.5, 158.9) + 2.85, 158.95, -2.44 + Math.PI / 2);
  free([pole(0.05, 2, '#c4c8ca', [0, 1, 0])], -398, 154.7); sign(board(0.7, 0.8, '#e9b32a', [['◀', 0.6, 800, '#22211f', 0.53]]), -398.1, heightAt(-398, 154.7) + 1.8, 154.8, -0.7);
  free([pole(0.13, 6, '#a9adac', [0, 3, 0]), box(2.2, 1.1, 0.06, '#b9bdbc', [1.4, 5.5, 0.08])], -411.5, 132.9, -0.7);
  free([box(0.8, 1.5, 0.8, '#eceeed', [0, 0.75, 0]), box(0.6, 0.7, 0.05, '#2a2f33', [0, 1, 0.42]), box(5, 0.1, 0.1, '#f0efe8', [2.8, 1.1, 0])], -620.6, 290.8, -0.7); // 주차장 차단기
  free([pole(0.14, 7.5, '#a5a7a4', [0, 3.75, 0])], -685.6, 237.9);
  free([box(0.5, 0.03, 1.3, '#6a4e40', [0, 0.17, 0])], -695.7, 2.6, Math.PI / 2); // 빗물받이
  free([pole(0.07, 4.4, '#8f979c', [0, 2.2, 0]), box(0.75, 2.1, 0.05, '#2f6fb0', [0.45, 2.9, 0]), box(0.75, 0.6, 0.06, '#f2d24a', [0.45, 3.1, 0])], -748.9, 131.1, Math.PI); // 어린이집 앞 배너
  free([box(5, 1.5, 1.6, '#c5aea0', [0, 2.1, 0]), ...[-2, 0, 2].map((x) => box(0.35, 1.4, 0.5, '#a8968a', [x, 0.7, 0]))], 81.2, -44.6, -0.24); // 상가 옆 돌출 테라스
  for (let x = 531; x < 545; x += 2) { const s = find('기흥로116번길', x), o = s.h + 3.35; kit.place([rail.clone()], s.x + s.nx * o, heightAt(s.x + s.nx * o, s.z + s.nz * o), s.z + s.nz * o, along(s)); }
  for (let z = 104; z < 150; z += 1.9) { const s = find('새천년로26번길', z, 1), o = s.h + 2.2; free([...[0.35, 1.15].map((y) => box(1.9, 0.07, 0.07, '#eceeea', [0, y, 0])), ...[-0.8, -0.4, 0, 0.4, 0.8].map((q) => box(0.1, 1.25, 0.05, '#eceeea', [q, 0.7, 0]))], s.x + s.nx * o, s.z + s.nz * o, along(s)); } // 어린이집 앞 흰 울타리
  // 언남초 교문, 학교 이름, 현수막
  for (const [x, z] of [[-114, -7.5], [-93, -7]]) free([box(2.4, 2.3, 1.1, '#c4bcae', [0, 1.15, 0]), box(2.7, 0.2, 1.3, '#9c9488', [0, 2.35, 0]), box(1, 1.3, 1.14, '#5b5f58', [0, 1.2, 0])], x, z);
  free(Array.from({ length: 16 }, (_, i) => box(0.14, 1.35, 0.05, '#eceeea', [i * 0.38, 0.8, 0])).concat([box(6.1, 0.08, 0.08, '#d5d8d4', [2.9, 1.2, 0]), box(6.1, 0.08, 0.08, '#d5d8d4', [2.9, 0.4, 0])]), -121.5, -7.4);
  sign(board(7, 1.2, '#eab59d', [['언남초등학교', 0.85, 800, '#46515c', 0.53]], { back: false }), -110, heightAt(-105, -14) + 12.9, -13.2, 0.172);
  { const s = find('기흥로116번길', -109), o = s.h + 0.28; sign(board(4.2, 0.95, '#eef3f7', [['학교 앞은 천천히', 0.36, 800, '#2f6fb0', 0.34], ['30km/h 이하로 운전해 주세요', 0.2, 600, '#4a6f94', 0.74]], { border: '#5fa3d8' }), s.x + s.nx * o, heightAt(s.x, s.z) + 1, s.z + s.nz * o, Math.atan2(-s.nx, -s.nz)); }
  // 만골근린공원 주차장의 현수막
  for (const [x, z, t] of [[-512.6, 197.4, '만골근린공원 주차장'], [-508.6, 202.4, '산책로 이용 안내']] as [number, number, string][]) { free([pole(0.05, 2, '#8a7a68', [-1.9, 1, 0]), pole(0.05, 2, '#8a7a68', [1.9, 1, 0])], x, z, -2.35); sign(board(3.7, 0.8, '#f3f3ef', [[t, 0.36, 700, '#b8433c', 0.53]]), x, heightAt(x, z) + 1.6, z, -2.35 + Math.PI); }
  // 회전교차로 동쪽 고가 옆 난간
  for (const r of roads) if (r.lane === 'east') r.line.forEach((s, i) => { if (i % 2 === 0 && s.x > 74 && s.x < 124) { const o = -(r.w / 2 + 7.8); kit.place([rail.clone()], s.x + s.nx * o, heightAt(s.x + s.nx * o, s.z + s.nz * o), s.z + s.nz * o, Math.atan2(s.nx, s.nz)); } });

  // ── 신릉공원 광장과 놀이터 ──
  free([box(1.1, 1, 1.1, '#3a4044', [0, 0.5, 0]), part(new THREE.CylinderGeometry(0.42, 0.62, 2.1, 6), '#b9b4a6', [0, 2.05, 0]), part(new THREE.CylinderGeometry(0.2, 0.42, 0.4, 6), '#8f8b80', [0, 3.3, 0])], -688, -4.5);
  for (const x of [-694, -676, -664, -652, -640]) free([box(2.6, 0.12, 0.6, '#6b5140', [0, 0.45, 0]), box(0.2, 0.4, 0.5, '#8a8780', [-1, 0.2, 0]), box(0.2, 0.4, 0.5, '#8a8780', [1, 0.2, 0])], x, -7.2);
  { // 그물 놀이대와 노란 원통 미끄럼틀
    const top: V3 = [0, 5.6, 0], ring = Array.from({ length: 6 }, (_, i): V3 => [Math.cos((i / 6) * 6.283) * 3.4, 2.4, Math.sin((i / 6) * 6.283) * 3.4]), foot = ring.map(([x, , z]): V3 => [x * 0.55, 0, z * 0.55]);
    free(ring.flatMap((p, i) => [beam(p, top, 0.09, 0.09, '#d9c56a'), beam(p, ring[(i + 1) % 6], 0.07, 0.07, '#d9c56a'), beam(p, foot[i], 0.09, 0.09, '#d9c56a'), beam(p, foot[(i + 1) % 6], 0.05, 0.05, '#c9c2a4')]), -570, 40);
    const s = Array.from({ length: 7 }, (_, i): V3 => [i * 1.1, 4 - i * 0.55 + Math.sin(i) * 0.2, Math.sin(i * 0.7) * 0.8]);
    free(s.slice(1).flatMap((p, i) => { const a = new THREE.Vector3(...s[i]), b = new THREE.Vector3(...p), g = part(new THREE.CylinderGeometry(0.5, 0.5, a.distanceTo(b) + 0.2, 9), i % 2 ? '#e7b53a' : '#8b9196'); return [g.applyMatrix4(new THREE.Matrix4().makeRotationFromQuaternion(new THREE.Quaternion().setFromUnitVectors(UP, b.clone().sub(a).normalize())).setPosition(a.lerp(b, 0.5)))]; }).concat([box(1.6, 0.15, 1.6, '#7d6a55', [-0.8, 3.6, 0]), ...[[-1.5, -0.7], [-1.5, 0.7], [-0.1, -0.7], [-0.1, 0.7]].map(([x, z]) => pole(0.08, 3.6, '#7d8286', [x, 1.8, z]))]), -567, 36, 2.2);
  }
  free([box(3, 2.4, 3, '#cbb393', [0, 1.2, 0]), box(0.9, 1.9, 0.06, '#7e8a90', [0.6, 0.95, 1.52]), part(new THREE.ConeGeometry(2.7, 1.1, 4).rotateY(Math.PI / 4), '#c0504f', [0, 2.95, 0])], -589, 25.4, 0.2);
  for (const [x, z, c] of [[-579, 15, '#3f7d64'], [-630, 268, '#3a86b8']] as [number, number, string][]) free([pole(0.05, 2.5, '#4a4f52', [0, 1.25, 0]), part(new THREE.ConeGeometry(2, 0.6, 8), c, [0, 2.6, 0])], x, z); // 그늘막
  free([box(26, 0.7, 0.5, '#8d8576', [0, 0.35, 0]), ...[0.35, 0.7, 1.05].map((h, i) => box(12, h, 0.6, '#a9a294', [0, h / 2, 1 + i * 0.6]))], -573, 25, 0.1);
  { // 신릉상가 간판: 도로에서 보이는 북쪽과 동쪽 벽
    const names = ['세움수학', '한토부동산', '새천년슈퍼', '태권도', '미용실', '세탁', '분식', '피아노'], y = heightAt(-618, 22);
    let k = 0;
    for (const [a, b, n] of [[[-631, 27], [-618, 21], 3], [[-618, 21], [-615, 28], 1]] as [Pt, Pt, number][]) for (const h of [2.9, 6]) for (let i = 0; i < n; i++, k++) { const u = (i + 0.5) / n; shop(names[k], a[0] + (b[0] - a[0]) * u, y + h, a[1] + (b[1] - a[1]) * u, Math.atan2(b[1] - a[1], -(b[0] - a[0])), n === 1 ? 5.4 : 4.1, 1.15, k); }
  }
  // 도서관사거리 공원 주차장 관리동과 차단기
  free([box(11, 2.8, 4, '#a9adb2', [0, 1.4, 0]), box(11.6, 0.25, 4.6, '#7f8489', [0, 2.9, 0]), box(3, 2, 0.08, '#dfe6ea', [1.5, 1.1, 2.03]), box(1.2, 0.9, 0.08, '#5f6f78', [-3.4, 1.6, 2.03]), box(0.8, 1.5, 0.8, '#eceeed', [7.5, 0.75, 5]), box(0.6, 0.7, 0.05, '#2a2f33', [7.5, 1, 5.42]), box(5.5, 0.1, 0.1, '#f0efe8', [4.6, 1.1, 5])], -615, 281, -2.4);
  // 새천년로26번길 석축의 부조
  for (const z of [126, 138, 232]) { const q = find('새천년로26번길', z, 1), o = -(q.h + 3.18), x = q.x + q.nx * o, zz = q.z + q.nz * o; sign(board(4.6, 2, '#a5977f', [['여섯 마을이 어우러진', 0.3, 700, '#6f6250', 0.3], ['우리 동네', 0.62, 800, '#6f6250', 0.66]], { border: '#7d705c' }), x, heightAt(x, zz) + 1.8, zz, Math.atan2(q.nx, q.nz)); }

  // ── 육교 ──
  const glass: THREE.BufferGeometry[] = [];
  const tower = (x: number, z: number, a: number, H: number) => {
    const y = heightAt(x, z), W = 3.3, list = [box(W + 0.3, 1.3, W + 0.3, '#aeb1b0', [0, 0.4, 0]), box(W + 1.1, 0.35, W + 1.1, '#9aa1a5', [0, H + 4, 0]), box(W + 0.4, 0.25, W + 0.4, '#7e878c', [0, H + 3.7, 0]), box(1.3, H + 2, 1.3, '#3d5450', [0, H / 2 + 1, 0])];
    for (const i of [-1, 1]) for (const j of [-1, 1]) list.push(box(0.2, H + 3.8, 0.2, '#87929a', [(i * W) / 2, (H + 3.8) / 2, (j * W) / 2]));
    for (let h = 1.2; h < H + 3.8; h += 1.75) for (const i of [-1, 1]) list.push(box(W, 0.12, 0.1, '#87929a', [0, h, (i * W) / 2]), box(0.1, 0.12, W, '#87929a', [(i * W) / 2, h, 0]));
    kit.place(list, x, y, z, a);
    glass.push(new THREE.BoxGeometry(W - 0.05, H + 2.6, W - 0.05).applyMatrix4(new THREE.Matrix4().makeRotationY(a).setPosition(x, y + (H + 2.6) / 2 + 1, z)));
  };
  /** 난간(과 지붕)이 달린 통로 */
  const walkway = (a: V3, b: V3, w: number, color: string, roof: boolean, low = false) => {
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]), nx = -(b[2] - a[2]) / L, nz = (b[0] - a[0]) / L, at = (t: number, o: number, h: number): V3 => [a[0] + (b[0] - a[0]) * t + nx * o, a[1] + (b[1] - a[1]) * t + h, a[2] + (b[2] - a[2]) * t + nz * o];
    kit.parts.push(beam(at(0, 0, -0.3), at(1, 0, -0.3), w, 0.55, color));
    for (const s of [w / 2, -w / 2]) {
      for (const h of [0.2, 1.15]) kit.parts.push(beam(at(0, s, h), at(1, s, h), 0.07, 0.07, '#d9dcda'));
      const n = Math.round(L / 0.45);
      for (let i = 0; i <= n; i++) kit.parts.push(beam(at(i / n, s, 0.1), at(i / n + 1e-4, s, 1.15), 0.035, 0.035, '#d9dcda'));
      if (roof) for (let i = 0; i <= L / 2.6; i++) kit.parts.push(beam(at((i * 2.6) / L, s, 0), at((i * 2.6) / L + 1e-4, s, 2.2), 0.08, 0.08, '#8f8f90'));
    }
    if (roof) for (const [o0, h0, o1, h1] of [[-0.5, 2.3, -0.17, 2.5], [-0.17, 2.52, 0.17, 2.52], [0.17, 2.5, 0.5, 2.3]]) {
      const o = ((o0 + o1) / 2) * w, h = (h0 + h1) / 2;
      kit.parts.push(beam(at(0, o, h), at(1, o, h), w * 0.36, 0.05, '#c9b7b3'));
    }
    if (low) for (let i = 1; i < L / 9; i++) { const c = at((i * 9) / L, 0, 0), y = heightAt(c[0], c[2]); if (c[1] - y > 1.4) kit.parts.push(box(0.4, c[1] - y, 0.4, '#a5a7a6', [c[0], (c[1] + y) / 2 - 0.5, c[2]])); }
  };
  { // 언남초 앞: 지붕 덮인 상판, 도로와 나란한 긴 경사로
    const n: Pt = [4, -37], s: Pt = [16.5, -13], y = heightAt(10, -25.8) + 5.2, up = (p: Pt, h: number): V3 => [p[0], h, p[1]], low = (p: Pt): V3 => [p[0], heightAt(...p) + 0.4, p[1]];
    walkway(up(n, y), up(s, y), 3, '#c4c6c5', true);
    const a = Math.atan2(s[0] - n[0], s[1] - n[1]);
    tower(n[0] + 1.6, n[1] - 1.6, a, 5); tower(13.2, -13.6, a, 5);
    for (const [from, to] of [[n, [-27, -21.5]], [n, [21, -47]], [s, [-13, 2.2]], [s, [32, -21.5]]] as [Pt, Pt][]) walkway(up(from, y), low(to), 2.2, '#b3b5b4', true, true);
  }
  { // 만골근린공원 앞: 지붕 없는 하늘색 난간
    const c = find('기흥로116번길', -388), o = c.h + 3.4, n: Pt = [c.x - c.nx * o, c.z - c.nz * o], s: Pt = [c.x + c.nx * o, c.z + c.nz * o], y = Math.max(heightAt(...n), heightAt(...s)) + 5.6;
    walkway([n[0], y, n[1]], [s[0], y, s[1]], 3, '#b9cfcf', false);
    const a = Math.atan2(c.nx, c.nz);
    tower(n[0] - c.nx * 1.6, n[1] - c.nz * 1.6, a, 5.6); tower(s[0] + c.nx * 1.6, s[1] + c.nz * 1.6, a, 5.6);
    for (const p of [n, s]) { const q: Pt = [p[0] + c.fx * 12, p[1] + c.fz * 12]; walkway([p[0] + c.fx * 1.5, y, p[1] + c.fz * 1.5], [q[0], heightAt(...q) + 0.3, q[1]], 1.8, '#a9adac', false); }
  }
  group.add(new THREE.Mesh(mergeGeometries(glass), new THREE.MeshLambertMaterial({ color: '#6fb3a8', transparent: true, opacity: 0.42, depthWrite: false })));

  // ── 표지석 ──
  for (const [name, x, z] of [['언남초등학교', -101, -9], ['용인신릉중학교', -452, -27], ['만골근린공원', -440, 178]] as [string, number, number][]) {
    let best = { d: 1e9, a: 0 };
    for (const r of roads) for (const s of r.line) { const d = Math.hypot(s.x - x, s.z - z); if (d < best.d) best = { d, a: Math.atan2(s.x - x, s.z - z) }; }
    const y = heightAt(x, z);
    kit.place([box(3.8, 1.5, 0.7, '#c2bcae', [0, 0.75, 0]), box(4.2, 0.2, 0.9, '#aaa497', [0, 1.55, 0])], x, y, z, best.a);
    sign(board(3.4, 0.8, '#5b5f58', [[name, 0.42, 700, '#f4efe2', 0.53]], { back: false }), x + Math.sin(best.a) * 0.37, y + 0.8, z + Math.cos(best.a) * 0.37, best.a);
  }

  // ── 주차 차량 ──
  const cars: number[][] = [];
  each('east', 1, (x) => x > 250 && x < 720, (s) => { const k = Math.round(s.x); if (k % 11 === 0 && rnd(k) < 0.42 && (k < 316 || k > 338)) cars.push([s.x + s.nx * (s.h - 1.6), s.z + s.nz * (s.h - 1.6), Math.atan2(s.fx, s.fz), 0.17]); });
  for (let i = 0; i < 6; i++) cars.push([88 + i * 2.9, -84.5 - i * 1.75, 0.55, 0.05]); // 회전교차로 북동쪽 노상 주차
  cars.push([-519, 200.5, 0.8, 0.13], [-516.5, 205, 0.8, 0.13]);
  for (const a of map.areas) if (a.k === 'asphalt') { // 주차장 가장자리를 따라 직각 주차
    let k = 0;
    for (const s of sampleLine([...a.p, a.p[0]], 1)) {
      if (k++ % 3 || rnd(s.x + s.z) < 0.25) continue;
      const cx = a.p.reduce((t, q) => t + q[0], 0) / a.p.length, cz = a.p.reduce((t, q) => t + q[1], 0) / a.p.length, sg = (cx - s.x) * s.nx + (cz - s.z) * s.nz > 0 ? 1 : -1;
      const x = s.x + s.nx * sg * 3, z = s.z + s.nz * sg * 3;
      if (!cars.some((c) => Math.hypot(c[0] - x, c[1] - z) < 2.6) && z > -160 && !map.trees.some((t) => Math.hypot(t[0] - x, t[1] - z) < 2.4)) cars.push([x, z, Math.atan2(s.nx * sg, s.nz * sg), 0.03]);
    }
  }
  const PAINT = ['#f1f2f2', '#e9eaea', '#2b2e33', '#b9bdc0', '#8d9296', '#f4f4f2', '#1f2226', '#5a6470'].map((c) => new THREE.Color(c));
  await Promise.all(['car', 'sedan'].map(async (name, which) => {
    const g = await new GLTFLoader().loadAsync(`models/${name}.glb`), size = new THREE.Box3().setFromObject(g.scene), dim = size.getSize(new THREE.Vector3()), k = 4.6 / Math.max(dim.x, dim.z), turn = dim.x > dim.z ? Math.PI / 2 : 0;
    const mine = cars.filter((_, i) => i % 3 === 0 === (which === 1));
    if (!mine.length) return;
    g.scene.updateMatrixWorld(true);
    g.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const mat = o.material as THREE.MeshStandardMaterial, paint = /Blue/.test(mat.name), m = new THREE.InstancedMesh(o.geometry, new THREE.MeshLambertMaterial({ color: paint ? '#fff' : mat.color }), mine.length);
      const local = new THREE.Matrix4().makeRotationY(turn).multiply(new THREE.Matrix4().makeScale(k, k, k)).multiply(new THREE.Matrix4().makeTranslation(-(size.min.x + size.max.x) / 2, -size.min.y, -(size.min.z + size.max.z) / 2)).multiply(o.matrixWorld);
      mine.forEach(([x, z, a, y], i) => {
        m.setMatrixAt(i, M.compose(P.set(x, heightAt(x, z) + y, z), Q.setFromAxisAngle(UP, a), S).multiply(local));
        m.setColorAt(i, paint ? PAINT[Math.floor(rnd(i + which * 50) * PAINT.length)] : PAINT[0].clone().set('#fff'));
      });
      m.castShadow = true;
      group.add(m);
    });
  }));
  group.add(kit.mesh());
  return group;
}
