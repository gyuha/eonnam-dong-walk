import * as THREE from 'three';
import { createTerrain, buildGround } from './world.ts';
import { buildBuildings } from './buildings.ts';
import { buildFoliage } from './foliage.ts';
import { buildStreet } from './street.ts';
import { createPlayer } from './player.ts';
import type { MapData } from './types.ts';
import { createHud } from './hud.ts';

const canvas = document.querySelector<HTMLCanvasElement>('#view')!;
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.LinearToneMapping;
renderer.toneMappingExposure = 0.96;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(58, 1, 0.3, 2600);
const HAZE = new THREE.Color('#c3e9f8');
scene.fog = new THREE.Fog(HAZE, 160, 1500);

// 7월 오후의 해
const SUN = new THREE.Vector3(-0.42, 0.8, 0.43).normalize();
const sun = new THREE.DirectionalLight('#fff6ea', 2.3);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.25;
Object.assign(sun.shadow.camera, { left: -95, right: 95, top: 95, bottom: -95, near: 10, far: 520 });
scene.add(sun, sun.target, new THREE.HemisphereLight('#e6edf4', '#8f9080', 2.7));

const sky = new THREE.Mesh(
  new THREE.SphereGeometry(2200, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { haze: { value: HAZE }, clouds: { value: null as THREE.Texture | null }, low: { value: new THREE.Color('#6edcf9') }, mid: { value: new THREE.Color('#1bbaf8') }, top: { value: new THREE.Color('#0086f7') } },
    vertexShader: 'varying vec3 d; void main(){ d = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    // 애니메이션풍 여름 하늘: 짙은 파랑 → 하늘색 → 옅은 수평선 위에 360° 구름 띠(높이 0~37°)를 두른다
    fragmentShader: `varying vec3 d; uniform vec3 haze, low, mid, top; uniform sampler2D clouds;
      void main(){
        vec3 v = normalize(d); float e = degrees(asin(v.y));
        vec3 c = mix(mix(mix(haze, low, smoothstep(0., 9., e)), mid, smoothstep(5., 26., e)), top, smoothstep(18., 50., e));
        vec4 t = texture2D(clouds, vec2(atan(v.x, -v.z) / 6.28318 + .02, e / 37.4));
        if (e > 0. && e < 37.4) c = mix(c, t.rgb, t.a);
        gl_FragColor = vec4(c, 1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
);
scene.add(sky);

const loadTex = async (name: string) => {
  const t = await new THREE.TextureLoader().loadAsync(`tex/${name.includes('.') ? name : `${name}.jpg`}`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (name !== 'grass') t.colorSpace = THREE.SRGBColorSpace; // 잔디는 명암 디테일로만 쓴다
  return t;
};

const [map, paver, asphalt, grass, block, rock, ivy, foliage, clouds] = await Promise.all([fetch('map.json').then((r) => r.json() as Promise<MapData>), loadTex('paver'), loadTex('asphalt'), loadTex('grass'), loadTex('block'), loadTex('rock'), loadTex('ivy'), loadTex('trees.webp'), loadTex('clouds.webp')]);
clouds.generateMipmaps = false; clouds.minFilter = THREE.LinearFilter; // 방위각이 한 바퀴 도는 곳의 이음선 방지
sky.material.uniforms.clouds.value = clouds;
const terrain = createTerrain(map.terrain), { heightAt } = terrain;
const { group: buildings, solids } = buildBuildings(map, heightAt);
const trees = buildFoliage(map, heightAt, foliage), tex = { paver, asphalt, grass, block, rock, ivy };
scene.add(buildGround(map, terrain, tex, renderer.capabilities.getMaxAnisotropy()), buildings, trees, await buildStreet(map, heightAt, tex));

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
