// 걷는 사람 + 조작 + 3인칭 카메라 + 충돌
import * as THREE from 'three';
import type { Solid } from './buildings.ts';
import type { HeightAt, MapData, Pt } from './types.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const WALK = 2.4, RUN = 6.5, JUMP = 4.8, GRAVITY = 12, RADIUS = 0.45, CELL = 12;

type Seg = [ax: number, az: number, bx: number, bz: number];
interface Options {
  canvas: HTMLCanvasElement;
  camera: THREE.PerspectiveCamera;
  heightAt: HeightAt;
  solids: Solid[];
  map: MapData;
  start: { x: number; z: number; yaw: number };
}
export type Player = Awaited<ReturnType<typeof createPlayer>>;

export async function createPlayer({ canvas, camera, heightAt, solids, map, start }: Options) {
  const gltf = await new GLTFLoader().loadAsync('models/walker.glb');
  const body = gltf.scene, root = new THREE.Group();
  const size = new THREE.Box3().setFromObject(body, true);
  body.scale.multiplyScalar(1.72 / (size.max.y - size.min.y));
  body.traverse((o) => { if (o instanceof THREE.Mesh) { o.castShadow = true; o.frustumCulled = false; } });
  root.add(body);
  const mixer = new THREE.AnimationMixer(body);
  const clip = (n: string) => mixer.clipAction(gltf.animations.find((a) => a.name.split('|').at(-1) === n)!);
  const act = { idle: clip('Idle_Neutral'), walk: clip('Walk'), run: clip('Run') };
  for (const a of Object.values(act)) a.play().setEffectiveWeight(a === act.idle ? 1 : 0);

  // 벽 선분 격자: 건물 + 방음벽
  const grid = new Map<string, Seg[]>();
  const addSeg = (a: Pt, b: Pt) => {
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 4)), seg: Seg = [a[0], a[1], b[0], b[1]], seen = new Set<string>();
    for (let i = 0; i <= n; i++) {
      const k = `${Math.floor((a[0] + ((b[0] - a[0]) * i) / n) / CELL)},${Math.floor((a[1] + ((b[1] - a[1]) * i) / n) / CELL)}`;
      if (seen.has(k)) continue;
      seen.add(k);
      if (!grid.has(k)) grid.set(k, []);
      grid.get(k)!.push(seg);
    }
  };
  for (const { p } of solids) p.forEach((a, i) => addSeg(a, p[(i + 1) % p.length]));
  map.motorway.wallS.forEach((a, i, L) => { if (i) addSeg(L[i - 1], a); });
  for (const a of map.areas) if (a.k === 'water') a.p.forEach((q, i) => { if (i) addSeg(a.p[i - 1], q); });
  function* segs(x: number, z: number): Generator<Seg> {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) yield* grid.get(`${i + a},${j + b}`) ?? [];
  }
  const trunks = new Map<string, Pt[]>();
  for (const [x, z] of map.trees) {
    const k = `${Math.floor(x / 4)},${Math.floor(z / 4)}`;
    if (!trunks.has(k)) trunks.set(k, []);
    trunks.get(k)!.push([x, z]);
  }
  const T = map.terrain, lim = { x0: T.x0 + 60, x1: T.x0 + (T.nx - 1) * T.step - 60, z1: T.z0 + (T.nz - 1) * T.step - 60 };
  const pos = new THREE.Vector3(start.x, 0, start.z);
  const collide = () => {
    pos.x = Math.min(lim.x1, Math.max(lim.x0, pos.x)); pos.z = Math.min(lim.z1, pos.z);
    const i = Math.floor(pos.x / 4), j = Math.floor(pos.z / 4);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const [x, z] of trunks.get(`${i + a},${j + b}`) ?? []) {
      const ex = pos.x - x, ez = pos.z - z, d = Math.hypot(ex, ez);
      if (d < 0.6 && d > 1e-6) { pos.x += (ex / d) * (0.6 - d); pos.z += (ez / d) * (0.6 - d); }
    }
    for (let k = 0; k < 2; k++) for (const [ax, az, bx, bz] of segs(pos.x, pos.z)) {
      const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((pos.x - ax) * dx + (pos.z - az) * dz) / (dx * dx + dz * dz || 1)));
      const ex = pos.x - ax - dx * t, ez = pos.z - az - dz * t, d = Math.hypot(ex, ez);
      if (d < RADIUS && d > 1e-6) { pos.x += (ex / d) * (RADIUS - d); pos.z += (ez / d) * (RADIUS - d); }
    }
  };
  /** 플레이어→카메라 사이를 막는 벽까지의 거리 비율 */
  const blocked = (cx: number, cz: number) => {
    let best = 1;
    const rx = cx - pos.x, rz = cz - pos.z, n = Math.ceil(Math.hypot(rx, rz) / CELL);
    for (let i = 0; i <= n; i++) for (const [ax, az, bx, bz] of segs(pos.x + (rx * i) / (n || 1), pos.z + (rz * i) / (n || 1))) {
      const sx = bx - ax, sz = bz - az, den = rx * sz - rz * sx;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((ax - pos.x) * sz - (az - pos.z) * sx) / den, u = ((ax - pos.x) * rz - (az - pos.z) * rx) / den;
      if (t > 0 && t < best && u >= 0 && u <= 1) best = t;
    }
    return best;
  };

  // 조작
  const keys = new Set<string>();
  let yaw = start.yaw, pitch = 0.16, dist = 5, moved = false;
  addEventListener('keydown', (e) => { keys.add(e.code); if (e.code.startsWith('Arrow') || e.code === 'Space') e.preventDefault(); });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('blur', () => keys.clear());
  const pointers = new Map<number, { x: number; y: number }>();
  let hop = 0, rise = 0, tap = { id: -1, x: 0, y: 0, t: 0 }, tapped = false; // 지면에서 뜬 높이와 수직 속도, 화면 톡 두드리기
  const stick = { id: null as number | null, x: 0, y: 0, ox: 0, oy: 0 };
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (e.pointerType === 'touch') tap = { id: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp };
    if (e.pointerType === 'touch' && e.clientX < innerWidth * 0.45 && stick.id === null) Object.assign(stick, { id: e.pointerId, x: 0, y: 0, ox: e.clientX, oy: e.clientY });
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = pointers.get(e.pointerId);
    if (!p) return;
    if (e.pointerId === stick.id) { stick.x = (e.clientX - stick.ox) / 60; stick.y = (e.clientY - stick.oy) / 60; return; }
    yaw -= (e.clientX - p.x) * 0.0045;
    pitch = Math.min(1.2, Math.max(-0.35, pitch + (e.clientY - p.y) * 0.0035));
    p.x = e.clientX; p.y = e.clientY;
  });
  const release = (e: PointerEvent) => { pointers.delete(e.pointerId); if (e.pointerId === stick.id) Object.assign(stick, { id: null, x: 0, y: 0 }); };
  canvas.addEventListener('pointerup', (e) => { release(e); if (e.pointerId === tap.id && e.timeStamp - tap.t < 250 && Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < 12) tapped = true; });
  canvas.addEventListener('pointercancel', release);
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); dist = Math.min(16, Math.max(2.2, dist * (1 + e.deltaY * 0.001))); }, { passive: false });

  let heading = start.yaw + Math.PI, speed = 0, camDist = dist;
  const focus = new THREE.Vector3(), on = (...c: string[]) => c.some((k) => keys.has(k));
  let first = true;

  function update(dt: number) {
    let fx = (on('KeyD', 'ArrowRight') ? 1 : 0) - (on('KeyA', 'ArrowLeft') ? 1 : 0) + stick.x;
    let fz = (on('KeyS', 'ArrowDown') ? 1 : 0) - (on('KeyW', 'ArrowUp') ? 1 : 0) + stick.y;
    const len = Math.hypot(fx, fz), push = Math.min(1, len);
    const target = len < 0.15 ? 0 : on('ShiftLeft', 'ShiftRight') ? WALK : RUN * push;
    speed += (target - speed) * Math.min(1, dt * 8);
    if (target) {
      moved = true;
      fx /= len; fz /= len;
      const want = Math.atan2(fx * Math.cos(yaw) + fz * Math.sin(yaw), fz * Math.cos(yaw) - fx * Math.sin(yaw));
      heading += Math.atan2(Math.sin(want - heading), Math.cos(want - heading)) * Math.min(1, dt * 9);
    }
    pos.x += Math.sin(heading) * speed * dt; pos.z += Math.cos(heading) * speed * dt;
    collide();
    if (hop === 0 && (tapped || on('Space'))) { rise = JUMP; moved = true; }
    tapped = false;
    hop = Math.max(0, hop + rise * dt); rise = hop ? rise - GRAVITY * dt : 0;
    pos.y = heightAt(pos.x, pos.z) + 0.13 + hop;
    root.position.copy(pos); root.rotation.y = heading;

    const run = hop ? 1 : THREE.MathUtils.smoothstep(speed, WALK + 0.4, RUN - 1), walk = Math.min(1, speed / 1.2) * (1 - run);
    act.run.setEffectiveWeight(run); act.walk.setEffectiveWeight(walk); act.idle.setEffectiveWeight(Math.max(0, 1 - run - walk));
    act.walk.timeScale = Math.max(0.5, speed / 1.9); act.run.timeScale = hop ? 0.25 : Math.max(0.6, speed / 6.2);
    mixer.update(dt);

    P.set(pos.x, pos.y + 1.45, pos.z);
    focus.lerp(P, first ? 1 : Math.min(1, dt * 12)); first = false;
    const c = Math.cos(pitch), dirX = Math.sin(yaw) * c, dirZ = Math.cos(yaw) * c;
    const free = Math.max(0.6, dist * blocked(pos.x + dirX * (dist + 0.4), pos.z + dirZ * (dist + 0.4)) - 0.3);
    camDist = free < camDist ? free : camDist + (Math.min(free, dist) - camDist) * Math.min(1, dt * 4);
    camera.position.set(focus.x + dirX * camDist, focus.y + Math.sin(pitch) * camDist + 0.25, focus.z + dirZ * camDist);
    camera.position.y = Math.max(camera.position.y, heightAt(camera.position.x, camera.position.z) + 0.5);
    camera.lookAt(focus.x, focus.y + 0.25, focus.z);
  }
  const P = new THREE.Vector3();
  return { root, pos, update, get heading() { return heading; }, get moved() { return moved; }, set yaw(v: number) { yaw = v; }, set pitch(v: number) { pitch = v; }, set dist(v: number) { dist = v; } };
}
