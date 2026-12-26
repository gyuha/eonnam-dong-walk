import * as THREE from 'three';
import { createTerrain, buildGround } from './world.ts';
import { buildBuildings } from './buildings.ts';
import { buildTrees, buildProps } from './props.ts';
import { createPlayer } from './player.ts';
import type { MapData } from './types.ts';
import { createHud } from './hud.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.NeutralToneMapping;
renderer.toneMappingExposure = 0.92;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 2600);
const HAZE = new THREE.Color('#dfe3d8');
scene.fog = new THREE.Fog(HAZE, 180, 1250);

// 여름 늦은 오후: 서남서쪽에 걸린 해
const SUN = new THREE.Vector3(-0.72, 0.56, 0.42).normalize();
const sun = new THREE.DirectionalLight('#ffe6c4', 2.7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.25;
Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95, near: 10, far: 520 });
scene.add(sun, sun.target, new THREE.HemisphereLight('#d3e0ee', '#a8a58c', 3.1));

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(2200, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { sun: { value: SUN }, haze: { value: HAZE } },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: `varying vec3 d; uniform vec3 sun, haze;
      float h(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
        return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
      void main(){
        vec3 v = normalize(d); float y = max(v.y, 0.);
        vec3 c = mix(haze, vec3(.27, .5, .78), pow(smoothstep(0., .75, y), .62));
        vec2 p = v.xz / (y + .16) * 1.5;
        float f = n(p) * .5 + n(p * 2.1 + 7.) * .27 + n(p * 4.3) * .15 + n(p * 9.) * .08;
        c = mix(c, vec3(1., .97, .92), smoothstep(.5, .78, f) * smoothstep(.02, .22, y) * .8);
        float s = max(dot(v, sun), 0.);
        c += vec3(1., .72, .4) * (pow(s, 7.) * .22 + pow(s, 900.) * 3.);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
);
scene.add(sky);

const loadTex = async (name: string) => {
  const t = await new THREE.TextureLoader().loadAsync(`tex/${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (name !== 'grass') t.colorSpace = THREE.SRGBColorSpace; // 잔디는 명암 디테일로만 쓴다
  return t;
};

const [map, paver, asphalt, grass] = await Promise.all([fetch('map.json').then((r) => r.json() as Promise<MapData>), loadTex('paver'), loadTex('asphalt'), loadTex('grass')]);
const terrain = createTerrain(map.terrain), { heightAt } = terrain;
const { group: buildings, solids } = buildBuildings(map, heightAt);
const trees = buildTrees(map, heightAt);
scene.add(buildGround(map, terrain, { paver, asphalt, grass }, renderer.capabilities.getMaxAnisotropy()), buildings, trees.group, buildProps(map, heightAt));

// 출발점: 초원마을성원상떼빌 핀 앞 기흥로116번길 남쪽 보도, 육교와 회전교차로 쪽을 바라본다
const player = await createPlayer({ canvas, camera, heightAt, solids, map, start: { x: -30, z: 5.2, yaw: -1.08 } });
scene.add(player.root);
const hud = createHud(map);

const resize = () => {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
};
addEventListener('resize', resize);
resize();

const TEXEL = 190 / 2048;
function step(dt: number) {
  player.update(dt);
  trees.update(player.pos.x, player.pos.z);
  // 그림자 영역은 텍셀 단위로 옮겨 가장자리 떨림을 막는다
  const sx = Math.round(player.pos.x / TEXEL / 16) * TEXEL * 16, sz = Math.round(player.pos.z / TEXEL / 16) * TEXEL * 16;
  sun.target.position.set(sx, player.pos.y, sz);
  sun.position.copy(sun.target.position).addScaledVector(SUN, 260);
  sky.position.copy(camera.position);
  hud(dt, player);
}
let last = performance.now();
renderer.setAnimationLoop((now) => {
  step(Math.min(0.05, (now - last) / 1000));
  last = now;
  renderer.render(scene, camera);
});
document.body.classList.add('ready');
if (import.meta.env.DEV) Object.assign(window, { walk: { player, renderer, camera, scene, step, map, heightAt } });
