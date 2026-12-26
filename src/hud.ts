// 현재 위치 도로명판과 작은 지도
import type { Player } from './player.ts';
import type { AreaKind, MapData, Pt } from './types.ts';

const COLOR: Record<AreaKind, string> = { residential: '#ece8d9', paved: '#dddad2', school: '#e4d6ba', golf: '#cfe6bf', forest: '#a9cd9c', park: '#bfe0ad', grass: '#c9e3b2', fairway: '#b4da9d', green: '#98cc83', asphalt: '#c9cacb', playground: '#efb58d', pitch: '#dcc093', water: '#8fc7e4' };
const NICK: Record<string, string> = { '성원상떼빌2차아파트': '초원마을 성원상떼빌', '파크시엘': '새천년그린빌4단지 파크시엘' };

const inPoly = (x: number, z: number, p: Pt[]) => {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
};
const segDist = (x: number, z: number, a: Pt, b: Pt) => {
  const dx = b[0] - a[0], dz = b[1] - a[1], t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - a[0] - dx * t, z - a[1] - dz * t);
};

export function createHud(map: MapData) {
  const road = document.querySelector('#road')!, place = document.querySelector('#place')!, hint = document.querySelector('#hint')!;
  const cv = document.querySelector<HTMLCanvasElement>('#map')!, g = cv.getContext('2d')!, T = map.terrain, K = 1.6;
  const big = document.createElement('canvas');
  big.width = (T.nx - 1) * T.step * K; big.height = (T.nz - 1) * T.step * K;
  const b = big.getContext('2d')!, path = (p: Pt[]) => { b.beginPath(); p.forEach(([x, z], i) => b[i ? 'lineTo' : 'moveTo']((x - T.x0) * K, (z - T.z0) * K)); };
  b.fillStyle = '#f2f0ea'; b.fillRect(0, 0, big.width, big.height);
  for (const a of map.areas) { b.fillStyle = COLOR[a.k]; path(a.p); b.fill(); }
  b.lineCap = b.lineJoin = 'round';
  for (const l of map.motorway.lanes) { b.strokeStyle = '#8fa3c4'; b.lineWidth = map.motorway.w * K; path(l); b.stroke(); }
  for (const r of map.roads) { b.strokeStyle = r.foot ? '#c9ab86' : '#b9c2cd'; b.lineWidth = Math.max(2, r.w * K); path(r.p); b.stroke(); }
  for (const q of map.buildings) { b.fillStyle = q.k === 'apartments' ? '#8b929b' : '#b5a898'; path(q.p); b.fill(); }

  const zones = map.areas.filter((a) => a.name && ['residential', 'school', 'park', 'golf'].includes(a.k)).toReversed();
  const named = map.roads.filter((r) => r.name);
  let timer = 0;
  return (dt: number, player: Player) => {
    const { x, z } = player.pos;
    if (player.moved) hint.classList.add('gone');
    if ((timer -= dt) < 0) {
      timer = 0.4;
      let best = 40, name = '';
      for (const r of named) for (let i = 1; i < r.p.length; i++) { const d = segDist(x, z, r.p[i - 1], r.p[i]); if (d < best) { best = d; name = r.name!; } }
      // 길 위에서는 가장 가까운 단지·학교·공원 이름을 보여준다
      let zone = zones.find((a) => inPoly(x, z, a.p)), near = 45;
      if (!zone) for (const a of zones) for (let i = 1; i < a.p.length; i++) { const d = segDist(x, z, a.p[i - 1], a.p[i]); if (d < near) { near = d; zone = a; } }
      const stop = map.stops.find((s) => Math.hypot(s.x - x, s.z - z) < 12);
      road.textContent = name || '산책로';
      place.textContent = stop ? `${stop.name} 정류장` : zone ? NICK[zone.name!] ?? zone.name!.replace(/ Suwon.*/, '') : '언남동 · 신갈동';
    }
    const W = cv.width, s = 1.1; // 화면 픽셀 / 큰 지도 픽셀
    g.fillStyle = '#f2f0ea'; g.fillRect(0, 0, W, W);
    g.drawImage(big, (x - T.x0) * K - W / 2 / s, (z - T.z0) * K - W / 2 / s, W / s, W / s, 0, 0, W, W);
    g.save(); g.translate(W / 2, W / 2); g.rotate(Math.PI - player.heading);
    g.beginPath(); g.moveTo(0, -15); g.lineTo(10, 11); g.lineTo(0, 5); g.lineTo(-10, 11); g.closePath();
    g.fillStyle = '#d5402f'; g.strokeStyle = '#fff'; g.lineWidth = 4; g.stroke(); g.fill(); g.restore();
  };
}
