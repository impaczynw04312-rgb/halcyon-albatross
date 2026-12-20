// expeditions.js — the three expedition sorties added for the rescue season:
// ⚡ Storm-Front Crossing (turbulence + lightning through a black cloud wall),
// 🚢 Icebreaker Escort (shadow the moving icebreaker "Sisu" while she breaks
// the channel, holding station off her bow), and 🌌 Aurora Night Leg (a
// night ring-run under the aurora to a floodlit ice strip). Also: named
// landmarks, the beluga whale pods and the storm/aurora field maths the
// renderer and HUD share. Pure data + steppers; main.js runs the sorties.
import { clamp, dist2d, headingTo, makeRng, DEG } from './util.js';
import { stationById, runwayFrame, terrainHeight } from './world.js';
import { buildRingCourse } from './modes.js';

export const EXPEDITION_MODES = [
  { id: 'storm', icon: '⚡', title: 'STORM-FRONT CROSSING', weather: 'storm', par: 300,
    brief: 'Punch through the black front between Port Halcyon and Southlight. Turbulence, lightning, gold rings in the murk.' },
  { id: 'escort', icon: '🚢', title: 'ICEBREAKER ESCORT', weather: 'clear', par: 360,
    brief: 'Shadow the icebreaker Sisu as she breaks the channel: hold station low off her bow until the escort meter fills.' },
  { id: 'aurora', icon: '🌌', title: 'AURORA NIGHT LEG', weather: 'aurora', par: 320,
    brief: 'A night ring-run from Aurora Observatory home to Port Halcyon under dancing aurora, to a floodlit strip.' },
];

// ---- ⚡ Storm-Front Crossing -------------------------------------------------
// The front is a band across the Halcyon→Southlight route: a wall of dark
// cumulonimbus with lightning. Rings thread through it; turbulence peaks
// inside the band and eases once you break out the far side.
export const STORM_FRONT = (() => {
  const a = stationById('halcyon'), b = stationById('southlight');
  const mx = (a.x + b.x) / 2 + 350, my = (a.y + b.y) / 2 - 250;
  return { cx: mx, cy: my, heading: headingTo(a.x, a.y, b.x, b.y), halfWidth: 1500, span: 5200 };
})();
// Signed distance into the front band (0 = dead centre of the wall).
export function stormFrontDepth(x, y) {
  const h = STORM_FRONT.heading * DEG;
  const along = (x - STORM_FRONT.cx) * Math.sin(h) + (y - STORM_FRONT.cy) * Math.cos(h);
  return along;
}
// 0 outside the front, 1 in the worst of it — drives turbulence, rain, HUD.
export function stormTurbulenceAt(x, y, z) {
  const depth = Math.abs(stormFrontDepth(x, y));
  const band = clamp(1 - depth / STORM_FRONT.halfWidth, 0, 1);
  const altitudeFactor = clamp(1.15 - Math.max(0, z - 420) / 900, 0.35, 1.15);
  return clamp(band * band * altitudeFactor, 0, 1);
}
// Deterministic lightning: which cell flashes, when, and how bright.
export function lightningFlashAt(time) {
  const slot = Math.floor(time * 1.6);
  const rng = makeRng(slot * 31337 + 7);
  const phase = (time * 1.6) % 1;
  const fires = rng() < 0.78;
  const offset = (rng() - 0.5) * 2; // -1..1 across the front span
  const brightness = fires && phase < 0.30 ? (1 - phase / 0.30) * (0.6 + rng() * 0.4) : 0;
  return { brightness, offset, slot };
}
export function buildStormFrontCourse() {
  const from = stationById('halcyon'), to = stationById('southlight');
  const rings = buildRingCourse(from, to, 7, 41);
  // Dip the middle rings into the murk so the crossing is flown low and busy.
  rings.forEach((ring, i) => {
    const t = stormTurbulenceAt(ring.x, ring.y, ring.z);
    ring.z = Math.max(170, ring.z - t * 120);
    ring.radius = i >= 2 && i <= 4 ? 66 : 58; // kinder gates inside the front
  });
  return rings;
}

// ---- 🚢 Icebreaker Escort -----------------------------------------------------
// The icebreaker Sisu steams a channel east of Port Halcyon, breaking ice.
// Hold station within the escort bubble (near, low, roughly her speed band)
// to fill the meter; stray and it drains. Then land home.
export const ICEBREAKER = {
  name: 'Sisu', callsign: 'ICEBREAKER SISU',
  startX: -2600, startY: -5600, heading: 78, speed: 7.5, // m/s, ~15 kt
  length: 150, beam: 34,
};
export function createIcebreakerEscort() {
  return {
    ship: { x: ICEBREAKER.startX, y: ICEBREAKER.startY, heading: ICEBREAKER.heading, speed: ICEBREAKER.speed },
    meter: 0, phase: 'escort', // escort → return
    closestApproach: Infinity, timeInBubble: 0, hornCooldown: 0,
  };
}
// The escort bubble: near the ship, low, airborne. Returns quality 0..1.
export function escortBubbleQuality(escort, flight) {
  const dist = dist2d(flight.x, flight.y, escort.ship.x, escort.ship.y);
  const agl = flight.z;
  if (flight.onGround || dist > 720 || agl > 330 || agl < 35) return { quality: 0, dist, inBubble: false };
  const distScore = clamp(1 - Math.abs(dist - 330) / 420, 0, 1);
  const altScore = clamp(1 - Math.abs(agl - 165) / 190, 0, 1);
  const quality = clamp(distScore * 0.65 + altScore * 0.35, 0, 1);
  return { quality, dist, inBubble: quality > 0.18 };
}
// Advance the ship along her channel (gentle S-turns) and the escort meter.
// Returns 'escort-complete' once, when the meter fills.
export function stepIcebreakerEscort(escort, flight, dt, time) {
  const ship = escort.ship;
  ship.heading = ICEBREAKER.heading + Math.sin(time * 0.045) * 16;
  ship.x += Math.sin(ship.heading * DEG) * ship.speed * dt;
  ship.y += Math.cos(ship.heading * DEG) * ship.speed * dt;
  escort.hornCooldown = Math.max(0, escort.hornCooldown - dt);
  if (escort.phase !== 'escort') return null;
  const { quality, dist, inBubble } = escortBubbleQuality(escort, flight);
  escort.closestApproach = Math.min(escort.closestApproach, dist);
  escort.quality = quality;
  escort.distToShip = dist;
  escort.inBubble = inBubble;
  if (inBubble) {
    escort.timeInBubble += dt;
    escort.meter = clamp(escort.meter + dt * (0.016 + quality * 0.030), 0, 1);
  } else {
    escort.meter = clamp(escort.meter - dt * 0.008, 0, 1);
  }
  if (escort.meter >= 1) { escort.phase = 'return'; return 'escort-complete'; }
  return null;
}
// Wake/broken-channel trail points behind the ship (renderer draws the foam).
export function icebreakerWakePoints(escort, count = 14) {
  const ship = escort.ship, h = ship.heading * DEG;
  const pts = [];
  for (let i = 0; i < count; i++) {
    const back = 80 + i * 95;
    const sway = Math.sin(i * 0.9 + ship.x * 0.001) * i * 7;
    pts.push({
      x: ship.x - Math.sin(h) * back + Math.cos(h) * sway,
      y: ship.y - Math.cos(h) * back - Math.sin(h) * sway,
      width: 30 + i * 13, fade: 1 - i / count,
    });
  }
  return pts;
}

// ---- 🌌 Aurora Night Leg -------------------------------------------------------
export function buildAuroraNightCourse() {
  const from = stationById('aurora'), to = stationById('halcyon');
  const rings = buildRingCourse(from, to, 7, 97);
  rings.forEach((ring) => { ring.z = Math.max(ring.z, 260); ring.radius = 64; });
  return rings;
}
// Aurora activity (KP index shown on the HUD) breathing over the night.
export function auroraActivityAt(time) {
  return clamp(5.4 + Math.sin(time * 0.05) * 1.8 + Math.sin(time * 0.013 + 2) * 1.2, 2, 9);
}
// One aurora ribbon: a curtain of light across the northern sky. The renderer
// samples this for the band's lower edge height and brightness along its span.
export function auroraRibbonPoint(u, time, ribbonIndex) {
  const wave = Math.sin(u * 3.1 + time * 0.22 + ribbonIndex * 1.7)
    + 0.4 * Math.sin(u * 6.3 - time * 0.30 + ribbonIndex * 3.1);
  return {
    lift: clamp(wave * 0.36 + 0.5, 0, 1), // 0..1
    brightness: clamp(0.82 + 0.18 * Math.sin(u * 4.2 + time * 0.5 + ribbonIndex * 2.3), 0.6, 1),
  };
}

// ---- named landmarks & whale pods (chart + 3D labels) -------------------------
export const NAMED_LANDMARKS = [
  { id: 'glacier-gate', name: 'Glacier Gate', x: -400, y: 5200, icon: '🧊' },
  { id: 'iceberg-cathedral', name: 'Iceberg Cathedral', x: 1500, y: -1500, icon: '⛪' },
  { id: 'beluga-pod', name: 'Beluga Whale Pod', x: 900, y: -3200, icon: '🐋' },
  { id: 'pressure-ridge', name: 'The Pressure Ridges', x: -3600, y: -600, icon: '〰' },
  { id: 'sisu-channel', name: 'Sisu Channel', x: -900, y: -5400, icon: '🚢' },
  { id: 'aurora-dome', name: 'Aurora Dome', x: 4700, y: 900, icon: '🌌' },
];
// Beluga pods: slow circles in the teal water, spouting. Positions are a
// pure function of time so renderer, minimap and labels always agree.
export const WHALE_PODS = [
  { cx: 900, cy: -3200, r: 420, count: 6, phase: 0.4 },
  { cx: 2900, cy: 3100, r: 360, count: 5, phase: 2.2 },
  { cx: -5400, cy: -1500, r: 380, count: 5, phase: 4.0 },
];
export function whalePodPositions(pod, time) {
  const whales = [];
  for (let i = 0; i < pod.count; i++) {
    const a = pod.phase + time * 0.021 + (i / pod.count) * Math.PI * 2;
    const x = pod.cx + Math.cos(a) * pod.r * (0.75 + 0.25 * Math.sin(i * 2.1));
    const y = pod.cy + Math.sin(a) * pod.r * 0.8;
    const surface = 0.5 + 0.5 * Math.sin(time * 0.55 + i * 1.9); // porpoising
    whales.push({
      x, y, heading: ((Math.atan2(-Math.sin(a), Math.cos(a)) / DEG) + 360) % 360,
      surface, spouting: surface > 0.93,
      inWater: terrainHeight(x, y) < 0.5,
    });
  }
  return whales;
}
export { runwayFrame };
