// 합쳐서 한 번에 그리는 정적 부품과 글자판
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const FONT = '"Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif';
export type V3 = [number, number, number];
/** [글, 크기(m), 굵기, 색, 세로 위치 0~1] */
export type Line = [text: string, size: number, weight: number, color: string, y: number];

export const solid = new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true });

export function part(geo: THREE.BufferGeometry, color: string, at: V3 = [0, 0, 0], rot: V3 = [0, 0, 0]) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const c = new THREE.Color(color), col = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < col.length; i += 3) col.set([c.r, c.g, c.b], i);
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('uv');
  g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...rot)).setPosition(...at));
  return g;
}
export const box = (w: number, h: number, d: number, c: string, at: V3, rot?: V3) => part(new THREE.BoxGeometry(w, h, d), c, at, rot);
export const pole = (r: number, h: number, c: string, at: V3, rot?: V3) => part(new THREE.CylinderGeometry(r, r, h, 8), c, at, rot);
export const merge = (list: THREE.BufferGeometry[]) => mergeGeometries(list);

/** 여러 물체를 한 메시로 모은다 */
export class Kit {
  parts: THREE.BufferGeometry[] = [];
  /** (x, y, z)에서 angle 만큼 돌려 놓는다. angle = 로컬 +z 가 향하는 방향 atan2(dx, dz) */
  place(list: THREE.BufferGeometry[], x: number, y: number, z: number, angle = 0) {
    const m = new THREE.Matrix4().makeRotationY(angle).setPosition(x, y, z);
    for (const g of list) this.parts.push(g.applyMatrix4(m));
  }
  mesh() {
    const m = new THREE.Mesh(merge(this.parts), solid);
    m.castShadow = m.receiveShadow = true;
    return m;
  }
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  draw(cv.getContext('2d')!);
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

const boards = new Map<string, THREE.MeshLambertMaterial>();
/** 글자판. 같은 내용은 재질을 공유한다. +z 를 바라본다 */
export function board(w: number, h: number, bg: string, lines: Line[], { px = 96, border = '', back = true, shape = 'rect' as 'rect' | 'circle' | 'triangle' | 'arrow' } = {}) {
  const key = JSON.stringify([w, h, bg, lines, border, shape]);
  let mat = boards.get(key);
  if (!mat) {
    const map = canvasTexture(Math.round(w * px), Math.round(h * px), (g) => {
      const W = g.canvas.width, H = g.canvas.height;
      g.beginPath();
      if (shape === 'circle') g.arc(W / 2, H / 2, W / 2 - 1, 0, 7);
      else if (shape === 'triangle') { g.moveTo(W / 2, 1); g.lineTo(W - 1, H - 1); g.lineTo(1, H - 1); g.closePath(); }
      else if (shape === 'arrow') { g.moveTo(H * 0.45, 0); g.lineTo(W, 0); g.lineTo(W, H); g.lineTo(H * 0.45, H); g.lineTo(0, H / 2); g.closePath(); }
      else g.rect(0, 0, W, H);
      g.fillStyle = bg; g.fill();
      if (border) { g.clip(); g.strokeStyle = border; g.lineWidth = (shape === 'rect' ? 0.05 : 0.24) * Math.min(W, H); g.stroke(); }
      g.textAlign = 'center'; g.textBaseline = 'middle';
      for (const [text, size, weight, color, y] of lines) {
        g.fillStyle = color;
        let s = size * px;
        do g.font = `${weight} ${s}px ${FONT}`; while (g.measureText(text).width > W * 0.92 && (s *= 0.93));
        g.fillText(text, W / 2, y * H);
      }
    });
    boards.set(key, mat = new THREE.MeshLambertMaterial({ map, alphaTest: 0.5 }));
  }
  const front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  if (!back) return front;
  const rear = new THREE.Mesh(front.geometry, mat);
  rear.rotation.y = Math.PI;
  rear.position.z = -0.03;
  return new THREE.Group().add(front, rear);
}
