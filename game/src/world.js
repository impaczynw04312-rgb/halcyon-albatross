// world.js — the Halcyon Archipelago: six research stations on snow islands in a
// teal arctic sea, a crevassed glacier across the north, icebergs, pressure ridges
// and sea-ice runways. Terrain height is one analytic function so the renderer,
// the flight model and the landing grader always agree about the ground.
import { clamp, lerp, smoothstep, valueNoise, hash2, makeRng, DEG } from './util.js';

export const WORLD_RADIUS = 8200; // metres from origin before open ocean wins

// Each station: island centre, island size/height, ice runway beside the shore.
// Runway heading is the direction you take off / land toward (degrees).
export const STATIONS = [
  { id: 'halcyon',   name: 'Port Halcyon',        short: 'HAL', x: -4300, y: -3900, islandR: 1250, islandH: 95,  rwyHdg: 40,  roof: '#c63b2a', note: 'Rescue HQ & hangar' },
  { id: 'kittiwake', name: 'Kittiwake Station',   short: 'KIT', x: -4700, y: 700,   islandR: 1050, islandH: 80,  rwyHdg: 95,  roof: '#c63b2a', note: 'Seabird research' },
  { id: 'sastrugi',  name: 'Sastrugi Camp',       short: 'SAS', x: -1300, y: 3500,  islandR: 1150, islandH: 120, rwyHdg: 130, roof: '#d2691e', note: 'Ice-core drilling' },
  { id: 'beluga',    name: 'Beluga Bay',          short: 'BEL', x: 2500,  y: 3900,  islandR: 1200, islandH: 85,  rwyHdg: 210, roof: '#c63b2a', note: 'Whale listening post' },
  { id: 'aurora',    name: 'Aurora Observatory',  short: 'AUR', x: 4700,  y: 500,   islandR: 1100, islandH: 140, rwyHdg: 265, roof: '#7a3b8f', note: 'Upper-atmosphere lab' },
  { id: 'southlight',name: 'Southlight Station',  short: 'SOU', x: 1900,  y: -4300, islandR: 1000, islandH: 75,  rwyHdg: 320, roof: '#c63b2a', note: 'Lighthouse & weather' },
];
export const stationById = (id) => STATIONS.find((s) => s.id === id);

// Runway geometry: a groomed sea-ice strip just offshore from each island,
// offset perpendicular to the strip heading so the station sits beside it.
export const RUNWAY_LENGTH = 760, RUNWAY_WIDTH = 64, RUNWAY_ELEV = 2;
export function runwayFrame(st) {
  const h = st.rwyHdg * DEG;
  const fx = Math.sin(h), fy = Math.cos(h);          // along-strip unit vector
  const rx = fy, ry = -fx;                            // right-of-strip unit vector
  const cx = st.x + rx * (st.islandR * 0.72), cy = st.y + ry * (st.islandR * 0.72);
  return { cx, cy, fx, fy, rx, ry, hdg: st.rwyHdg };
}
// Position relative to a runway: along (m from centre, + in landing direction),
// lateral (m right of centreline). Used by the grader and the approach aids.
export function runwayRelative(st, x, y) {
  const f = runwayFrame(st);
  const dx = x - f.cx, dy = y - f.cy;
  return { along: dx * f.fx + dy * f.fy, lateral: dx * f.rx + dy * f.ry, frame: f };
}
export function onRunway(st, x, y, margin = 0) {
  const r = runwayRelative(st, x, y);
  return Math.abs(r.along) <= RUNWAY_LENGTH / 2 + margin && Math.abs(r.lateral) <= RUNWAY_WIDTH / 2 + margin;
}

// ---- terrain height -------------------------------------------------------
const EXTRA_ISLANDS = [ // uninhabited snow islands for visual richness
  { x: -2100, y: -1400, r: 900, h: 70 }, { x: 600, y: -900, r: 750, h: 55 },
  { x: 3300, y: -2100, r: 950, h: 90 }, { x: -3300, y: 2600, r: 800, h: 65 },
  { x: 900, y: 1700, r: 650, h: 45 }, { x: -600, y: -5200, r: 850, h: 60 },
  { x: 5600, y: 2900, r: 900, h: 110 }, { x: -6100, y: -2200, r: 950, h: 85 },
];
function islandBump(x, y, cx, cy, r, h) {
  const d = Math.hypot(x - cx, y - cy) / r;
  if (d >= 1.6) return 0;
  const base = Math.max(0, 1 - d * d);
  return h * base * base * (0.75 + 0.5 * valueNoise(x * 0.0016 + cx, y * 0.0016 + cy));
}
export function terrainHeight(x, y) {
  let h = -14; // sea floor; the water surface is z = 0
  for (const st of STATIONS) h = Math.max(h, islandBump(x, y, st.x, st.y, st.islandR, st.islandH) - 6);
  for (const isl of EXTRA_ISLANDS) h = Math.max(h, islandBump(x, y, isl.x, isl.y, isl.r, isl.h) - 6);
  // The northern glacier: a broad ice cap rising behind Sastrugi and Beluga.
  const glacier = smoothstep(5000, 7200, y + 900 * valueNoise(x * 0.0004, 7.3)) * 300;
  if (glacier > 0) h = Math.max(h, glacier * (0.8 + 0.35 * valueNoise(x * 0.0011, y * 0.0011)) - 4);
  // Groomed aprons: flatten the sea ice around every runway so landings are fair.
  for (const st of STATIONS) {
    const r = runwayRelative(st, x, y);
    const da = Math.max(0, Math.abs(r.along) - RUNWAY_LENGTH / 2 - 160);
    const dl = Math.max(0, Math.abs(r.lateral) - RUNWAY_WIDTH / 2 - 120);
    const d = Math.hypot(da, dl);
    if (d < 420) h = lerp(RUNWAY_ELEV, h, smoothstep(0, 420, d));
  }
  return h;
}
export const groundHeight = (x, y) => Math.max(0, terrainHeight(x, y)); // water surface counts as ground for ditching
export const isWater = (x, y) => terrainHeight(x, y) < 0.5;

// ---- static props (generated once, deterministic) -------------------------
function scatterIcebergs() {
  const rng = makeRng(20261220);
  const bergs = [];
  for (let i = 0; i < 90 && bergs.length < 46; i++) {
    const x = (rng() * 2 - 1) * 7600, y = (rng() * 2 - 1) * 7600;
    if (terrainHeight(x, y) > -4) continue;
    if (STATIONS.some((st) => onRunway(st, x, y, 500))) continue;
    bergs.push({ x, y, r: 60 + rng() * 150, h: 22 + rng() * 55, rot: rng() * Math.PI * 2, seed: rng() * 10 });
  }
  return bergs;
}
function scatterIceFloes() {
  const rng = makeRng(777);
  const floes = [];
  for (let i = 0; i < 260 && floes.length < 130; i++) {
    const x = (rng() * 2 - 1) * 7800, y = (rng() * 2 - 1) * 7800;
    if (terrainHeight(x, y) > -3) continue;
    floes.push({ x, y, r: 40 + rng() * 130, rot: rng() * Math.PI * 2, seed: rng() * 10 });
  }
  return floes;
}
// Station buildings: red-roof huts, a hangar, fuel drums, antenna mast, crates.
// Positions are offsets from the island centre, rotated per station for variety.
function stationBuildings(st, index) {
  const rng = makeRng(1000 + index * 137);
  const rot = index * 0.9;
  const place = (ox, oy) => ({
    x: st.x + ox * Math.cos(rot) - oy * Math.sin(rot),
    y: st.y + ox * Math.sin(rot) + oy * Math.cos(rot),
  });
  const buildings = [];
  const hutSpots = [[0, 0], [130, 60], [-120, 90], [60, -140], [-160, -70], [210, -40], [-40, 190]];
  for (const [ox, oy] of hutSpots) {
    const p = place(ox, oy);
    buildings.push({ kind: 'hut', x: p.x, y: p.y, w: 34 + rng() * 22, d: 26 + rng() * 16, h: 13 + rng() * 6, rot: rot + (rng() - 0.5) * 0.7, roof: st.roof });
  }
  const hangar = place(300, 150);
  buildings.push({ kind: 'hangar', x: hangar.x, y: hangar.y, w: 95, d: 62, h: 26, rot, roof: '#e8641c' });
  const mast = place(-260, 220);
  buildings.push({ kind: 'mast', x: mast.x, y: mast.y, w: 6, d: 6, h: 95, rot: 0, roof: '#8899aa' });
  for (let i = 0; i < 5; i++) {
    const p = place(180 + rng() * 160, -160 + rng() * 120);
    buildings.push({ kind: 'crates', x: p.x, y: p.y, w: 16, d: 16, h: 9, rot: rng() * 3, roof: '#b07a3f' });
  }
  if (st.id === 'southlight' || st.id === 'halcyon') {
    const p = place(-420, -300);
    buildings.push({ kind: 'lighthouse', x: p.x, y: p.y, w: 20, d: 20, h: 78, rot: 0, roof: '#c63b2a' });
  }
  if (st.id === 'aurora') {
    const p = place(120, 260);
    buildings.push({ kind: 'dome', x: p.x, y: p.y, w: 44, d: 44, h: 30, rot: 0, roof: '#dfe9f2' });
  }
  return buildings;
}
export const ICEBERGS = scatterIcebergs();
export const ICE_FLOES = scatterIceFloes();
export const BUILDINGS = STATIONS.flatMap((st, i) => stationBuildings(st, i));
// Snowmobile tracks / pressure ridges: short pale line segments on the sea ice.
export const PRESSURE_RIDGES = (() => {
  const rng = makeRng(4242);
  const ridges = [];
  for (let i = 0; i < 140 && ridges.length < 60; i++) {
    const x = (rng() * 2 - 1) * 7200, y = (rng() * 2 - 1) * 7200;
    if (terrainHeight(x, y) > -3) continue;
    ridges.push({ x, y, len: 180 + rng() * 420, rot: rng() * Math.PI, seed: rng() * 10 });
  }
  return ridges;
})();
// A few drifting clouds for parallax (billboards in the renderer).
export const CLOUDS = (() => {
  const rng = makeRng(99);
  return Array.from({ length: 42 }, () => ({
    x: (rng() * 2 - 1) * 8000, y: (rng() * 2 - 1) * 8000,
    z: 860 + rng() * 460, r: 230 + rng() * 380, seed: rng() * 10,
  }));
})();
export const hash01 = hash2;
export { clamp };
