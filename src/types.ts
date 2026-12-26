// public/map.json 의 형태. scripts/build-map.ts 가 만들고 src 가 읽는다.
export type Pt = [x: number, z: number];

export type AreaKind =
  | 'residential' | 'paved' | 'school' | 'golf' | 'forest' | 'park' | 'grass'
  | 'fairway' | 'green' | 'asphalt' | 'playground' | 'pitch' | 'water';

/** 로드뷰로 확인한 차로 구성. world.ts 의 LANES 가 그린다 */
export type LaneKind = 'four' | 'rail' | 'red' | 'median' | 'three' | 'post' | 'east';

export interface Area { k: AreaKind; name?: string; p: Pt[] }
export interface Road { k: string; w: number; s: number; name?: string; lane?: LaneKind; oneSide?: boolean; foot?: boolean; p: Pt[] }
export interface Building { k: string; h: number; l: number; name?: string; cx?: string; p: Pt[] }
export interface Stop { name: string; x: number; z: number; nx: number; nz: number }
export interface Sign extends Stop { row: number }
export interface TerrainData { x0: number; z0: number; step: number; nx: number; nz: number; h: number[] }

export interface MapData {
  terrain: TerrainData;
  areas: Area[];
  roads: Road[];
  buildings: Building[];
  motorway: { w: number; lanes: Pt[][]; wallS: Pt[]; wallN: Pt[] };
  tunnels: Pt[][];
  junctions: [x: number, z: number, r: number][];
  crossings: [x: number, z: number, dx: number, dz: number, w: number, school: number, bare: number][];
  aprons: [x: number, z: number, r: number][];
  stops: Stop[];
  lamps: [x: number, z: number, nx: number, nz: number][];
  hedges: [x: number, z: number, angle: number, scale: number][];
  fences: [x: number, z: number, angle: number][];
  signs: Sign[];
  trees: [x: number, z: number, type: number, scale: number][];
}

export type HeightAt = (x: number, z: number) => number;
