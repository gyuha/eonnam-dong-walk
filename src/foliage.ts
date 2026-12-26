// 나무와 생울타리: 나무 한 그루 전체를 담은 그림을 엇갈린 판에 붙인다
import * as THREE from 'three';
import type { HeightAt, MapData } from './types.ts';

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S = new THREE.Vector3();
const hash = (i: number) => { const s = Math.sin(i * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };

const ATLAS = 2048;
type Cell = [x: number, y: number, w: number, h: number]; // trees.webp 안의 위치(px)
const OAK: Cell = [0, 0, 680, 1024], PINE: Cell = [684, 0, 680, 1024], CONIFER: Cell = [1368, 0, 680, 1024], ZELKOVA: Cell = [0, 1028, 900, 900], TABLE: Cell = [904, 1028, 1140, 560], BUSH: Cell = [904, 1592, 1140, 452];
/** 종류별 그림, 폭·높이(m), 색 보정(로드뷰에서 잰 잎 색에 맞춘다) */
const SPECIES: { cell: Cell; w: number; h: number; tint: [number, number, number]; planes: number }[] = [
  { cell: OAK, w: 7.4, h: 11.5, tint: [0.98, 1.4, 1.2], planes: 3 }, // 0 참나무류
  { cell: PINE, w: 6.6, h: 13, tint: [0.95, 1.15, 0.95], planes: 3 }, // 1 소나무
  { cell: CONIFER, w: 6.8, h: 13, tint: [0.85, 1.12, 0.66], planes: 3 }, // 2 잣나무
  { cell: ZELKOVA, w: 8.4, h: 8.6, tint: [0.3, 0.4, 0.62], planes: 3 }, // 3 느티나무·벚나무
  { cell: TABLE, w: 3.7, h: 2.2, tint: [0.95, 1.25, 0.95], planes: 3 }, // 4 중앙분리대 소나무
  { cell: ZELKOVA, w: 9.5, h: 11.5, tint: [0.85, 1.05, 0.95], planes: 3 }, // 5 튤립나무
];

class Quads {
  pos: number[] = []; nor: number[] = []; uv: number[] = []; col: number[] = [];
  /** 네 점(왼아래, 오른아래, 오른위, 왼위). shade: 아래와 위의 밝기 */
  add(v: THREE.Vector3[], n: THREE.Vector3[], [x, y, w, h]: Cell, shade: [number, number]) {
    const u0 = (x + 2) / ATLAS, u1 = (x + w - 2) / ATLAS, v1 = 1 - (y + 2) / ATLAS, v0 = 1 - (y + h - 2) / ATLAS, t = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      this.pos.push(v[i].x, v[i].y, v[i].z); this.nor.push(n[i].x, n[i].y, n[i].z); this.uv.push(...t[i]);
      const k = shade[i < 2 ? 0 : 1];
      this.col.push(k, k, k);
    }
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    for (const [name, data, size] of [['position', this.pos, 3], ['normal', this.nor, 3], ['uv', this.uv, 2], ['color', this.col, 3]] as const) g.setAttribute(name, new THREE.Float32BufferAttribute(data, size));
    return g;
  }
}

function tree({ cell, w, h, planes }: (typeof SPECIES)[number]) {
  const q = new Quads();
  for (let i = 0; i < planes; i++) {
    const a = (i / planes) * Math.PI, d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a)).multiplyScalar(w / 2);
    const v = [d.clone().negate(), d.clone(), d.clone().setY(h), d.clone().negate().setY(h)];
    // 법선은 수관 바깥 위쪽: 판의 방향과 무관하게 둥근 덩어리처럼 빛을 받는다
    q.add(v, v.map((p, k) => new THREE.Vector3(p.x, w * (k < 2 ? 0.25 : 0.7), p.z).normalize()), cell, [0.4, 1.02]);
  }
  return q.geometry();
}

function hedge() {
  const q = new Quads(), V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
  for (const s of [1, -1]) q.add([V(-1.25 * s, -0.1, 0.62 * s), V(1.25 * s, -0.1, 0.62 * s), V(1.25 * s, 1, 0.34 * s), V(-1.25 * s, 1, 0.34 * s)], Array(4).fill(V(0, 0.75, 0.65 * s)), BUSH, [0.6, 1]);
  const [x, y, w, h] = BUSH, top: Cell = [x + 80, y + 60, w - 160, h - 120];
  q.add([V(-1.1, 0.84, 0.42), V(1.1, 0.84, 0.42), V(1.1, 0.84, -0.42), V(-1.1, 0.84, -0.42)], Array(4).fill(UP), top, [1.1, 1.1]);
  for (const e of [-1.1, 1.1]) q.add([V(e, -0.1, 0.55), V(e, -0.1, -0.55), V(e, 0.9, -0.4), V(e, 0.9, 0.4)], Array(4).fill(V(Math.sign(e), 0.6, 0)), top, [0.55, 0.9]);
  return q.geometry();
}

/** near: 카메라에서 이 거리(m) 안의 나무·울타리는 시야를 가리지 않게 통째로 지운다 */
function material(map: THREE.Texture, near: string) {
  const m = new THREE.MeshLambertMaterial({ map, vertexColors: true, side: THREE.DoubleSide, alphaTest: 0.4, alphaToCoverage: true });
  m.customProgramCacheKey = () => `foliage-${near}`;
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('void main() {', 'varying float vNear;\nvoid main() {')
      .replace('#include <project_vertex>', `#include <project_vertex>
        vNear = smoothstep(${near}, distance((modelMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xz, cameraPosition.xz));`);
    s.fragmentShader = s.fragmentShader
      .replace('void main() {', 'varying float vNear;\nvoid main() {')
      .replace('#include <normal_fragment_begin>', 'vec3 normal = normalize( vNormal );\nvec3 nonPerturbedNormal = normal;') // 뒷면도 같은 법선
      // 멀어질수록 밉맵에서 알파가 옅어져 나무가 앙상해지는 것을 보정
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec2 px = vMapUv * ${ATLAS}.0;
        float lod = max(0.0, 0.5 * log2(max(dot(dFdx(px), dFdx(px)), dot(dFdy(px), dFdy(px)))));
        diffuseColor.a = min(1.0, diffuseColor.a * (1.0 + lod * 0.22));
        diffuseColor.a *= vNear;
        // 옆에서 본 판은 세로 줄로 보이므로 지운다
        vec3 plane = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
        diffuseColor.a *= smoothstep(0.1, 0.3, abs(dot(plane, normalize(vViewPosition))));`);
  };
  return m;
}

export function buildFoliage(map: MapData, heightAt: HeightAt, atlas: THREE.Texture) {
  const SIZE = 60, leaves = material(atlas, '3.0, 5.5'), low = material(atlas, '1.3, 2.2'), group = new THREE.Group(), tint = new THREE.Color(), geos = SPECIES.map(tree), bush = hedge();
  const chunks = new Map<string, { t: number[][]; h: MapData['hedges'] }>();
  const chunk = (x: number, z: number) => {
    const k = `${Math.floor(x / SIZE)},${Math.floor(z / SIZE)}`;
    if (!chunks.has(k)) chunks.set(k, { t: SPECIES.map(() => []), h: [] });
    return chunks.get(k)!;
  };
  map.trees.forEach((t, i) => chunk(t[0], t[1]).t[t[2]].push(i));
  for (const h of map.hedges) chunk(h[0], h[1]).h.push(h);
  const fill = (geo: THREE.BufferGeometry, n: number, shadow: boolean, place: (i: number) => void) => {
    if (!n) return;
    const m = new THREE.InstancedMesh(geo, geo === bush ? low : leaves, n);
    for (let i = 0; i < n; i++) { place(i); m.setMatrixAt(i, M); m.setColorAt(i, tint); }
    m.castShadow = shadow;
    m.computeBoundingSphere();
    group.add(m);
  };
  for (const { t, h } of chunks.values()) {
    t.forEach((list, type) => fill(geos[type], list.length, true, (n) => {
      const i = list[n], [x, z, , s] = map.trees[i], k = (0.78 + hash(i + 5) * 0.4) * (type === 5 ? 1.35 : 0.66), [r, g, b] = SPECIES[type].tint;
      M.compose(P.set(x, heightAt(x, z) - 0.15, z), Q.setFromAxisAngle(UP, hash(i) * 6.283), S.set(s, s * (0.88 + hash(i + 9) * 0.26), s));
      tint.setRGB(r * k * (0.85 + hash(i + 3) * 0.35), g * k, b * k);
    }));
    fill(bush, h.length, false, (n) => {
      const [x, z, a, s] = h[n], k = 0.6 + hash(x * 3 + z) * 0.22;
      M.compose(P.set(x, heightAt(x, z), z), Q.setFromAxisAngle(UP, a), S.set(1, s, 1));
      tint.setRGB(0.95 * k, 1.35 * k, 1.05 * k);
    });
  }
  return group;
}
