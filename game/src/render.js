// render.js — bright midday arctic (plus the storm front and the aurora
// night), drawn on canvas 2D with a hand-rolled perspective projector:
// snow-island terrain mesh, teal sea, icebergs, red-roof research stations,
// a striped lighthouse, glowing target rings, ice runways with approach
// lights, the icebreaker Sisu, beluga whale pods, named-landmark labels and
// the orange-and-white Albatross big in frame. Everything is procedural;
// there are no image assets.
import { clamp, lerp, mixRgb, shadeRgb, cssRgb, hexRgb, hash2, valueNoise, DEG } from './util.js';
import {
  STATIONS, BUILDINGS, ICEBERGS, ICE_FLOES, PRESSURE_RIDGES, CLOUDS,
  terrainHeight, groundHeight, runwayFrame, RUNWAY_LENGTH, RUNWAY_WIDTH, RUNWAY_ELEV,
} from './world.js';
import { WEATHERS } from './modes.js';
import {
  STORM_FRONT, stormTurbulenceAt, lightningFlashAt, icebreakerWakePoints,
  auroraRibbonPoint, NAMED_LANDMARKS, WHALE_PODS, whalePodPositions,
} from './expeditions.js';
import { SURVEY_PODS } from './survey.js';
import { CALVING_FRONT, waveRadius, calvingStrain } from './calving.js';

// ---- camera ---------------------------------------------------------------
export function makeCamera(G, W, H) {
  const f = G.flight;
  const o = G.camOverride;
  let cx, cy, cz, heading, pitch, rollFollow = 0;
  if (o) { cx = o.x; cy = o.y; cz = o.z; heading = o.heading; pitch = o.pitch; }
  else if (G.cameraMode === 'cockpit') {
    cx = f.x; cy = f.y; cz = f.z + 2.2; heading = f.heading; pitch = f.pitch - 2; rollFollow = f.roll * 0.85;
  } else {
    const h = f.heading * DEG;
    const back = 40, up = 12.5;
    cx = f.x - Math.sin(h) * back; cy = f.y - Math.cos(h) * back;
    cz = Math.max(f.z + up, groundHeight(cx, cy) + 7);
    heading = f.heading; pitch = f.pitch * 0.45 - 6.5; rollFollow = f.roll * 0.32;
  }
  const hR = heading * DEG, pR = pitch * DEG;
  const fwd = [Math.sin(hR) * Math.cos(pR), Math.cos(hR) * Math.cos(pR), Math.sin(pR)];
  let right = [Math.cos(hR), -Math.sin(hR), 0];
  let up = [
    right[1] * fwd[2] - right[2] * fwd[1],
    right[2] * fwd[0] - right[0] * fwd[2],
    right[0] * fwd[1] - right[1] * fwd[0],
  ];
  if (rollFollow) { // bank the horizon a little with the aircraft
    const r = -rollFollow * DEG, cos = Math.cos(r), sin = Math.sin(r);
    const r2 = right.map((v, i) => v * cos + up[i] * sin);
    const u2 = up.map((v, i) => up[i] * cos - right[i] * sin);
    right = r2; up = u2;
  }
  return { x: cx, y: cy, z: cz, fwd, right, up, focal: H * 1.12, W, H, heading, pitch };
}
export function projectPoint(cam, x, y, z) {
  const dx = x - cam.x, dy = y - cam.y, dz = z - cam.z;
  const cz = dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
  if (cz < 2.5) return null;
  const cx = dx * cam.right[0] + dy * cam.right[1] + dz * cam.right[2];
  const cy = dx * cam.up[0] + dy * cam.up[1] + dz * cam.up[2];
  return { x: cam.W / 2 + (cx / cz) * cam.focal, y: cam.H / 2 - (cy / cz) * cam.focal, depth: cz, scale: cam.focal / cz };
}

// ---- sky ------------------------------------------------------------------
const SKIES = {
  clear:  { top: [86, 156, 219], mid: [168, 210, 240], horizon: [232, 244, 250] },
  squall: { top: [110, 138, 168], mid: [176, 198, 216], horizon: [228, 238, 244] },
  fog:    { top: [188, 206, 220], mid: [218, 231, 238], horizon: [240, 246, 248] },
  storm:  { top: [38, 52, 72], mid: [78, 96, 116], horizon: [150, 166, 180] },
  aurora: { top: [6, 14, 38], mid: [14, 34, 66], horizon: [38, 78, 104] },
};
// How much each weather dims the world (night + storm read darker, the
// floodlit strips and gold rings then pop against it).
const WEATHER_SHADE = { clear: 0, squall: 0.10, fog: 0.04, storm: 0.34, aurora: 0.52 };
const shadeForWeather = (G, color) => {
  const shade = WEATHER_SHADE[G.weather] || 0;
  return shade ? mixRgb(color, G.weather === 'aurora' ? [18, 38, 66] : [52, 66, 82], shade) : color;
};
function drawSky(ctx, G, cam) {
  const sky = SKIES[G.weather] || SKIES.clear;
  const grad = ctx.createLinearGradient(0, 0, 0, cam.H * 0.72);
  grad.addColorStop(0, cssRgb(sky.top));
  grad.addColorStop(0.55, cssRgb(sky.mid));
  grad.addColorStop(1, cssRgb(sky.horizon));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cam.W, cam.H);
  if (G.weather === 'aurora') drawStarfieldAndAurora(ctx, G, cam);
  if (G.weather === 'storm') drawStormSkyGlow(ctx, G, cam);
  // Sun: high and bright, fixed in the south-east sky.
  const sunDir = { x: cam.x + Math.sin(140 * DEG) * 9000, y: cam.y + Math.cos(140 * DEG) * 9000, z: cam.z + 5200 };
  const sun = projectPoint(cam, sunDir.x, sunDir.y, sunDir.z);
  if (sun && G.weather !== 'fog' && G.weather !== 'aurora' && G.weather !== 'storm') {
    const glow = ctx.createRadialGradient(sun.x, sun.y, 4, sun.x, sun.y, 190);
    glow.addColorStop(0, 'rgba(255,252,230,0.95)');
    glow.addColorStop(0.18, 'rgba(255,246,200,0.55)');
    glow.addColorStop(1, 'rgba(255,246,200,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(sun.x - 200, sun.y - 200, 400, 400);
    ctx.fillStyle = '#fffbe8';
    ctx.beginPath(); ctx.arc(sun.x, sun.y, 26, 0, Math.PI * 2); ctx.fill();
  }
}

// 🌌 Aurora night sky: starfield, a pale moon and three dancing ribbons of
// green-violet light curtaining across the northern sky.
function drawStarfieldAndAurora(ctx, G, cam) {
  for (let i = 0; i < 220; i++) {
    const sx = hash2(i, 17.3) * cam.W;
    const sy = hash2(4.1, i) * cam.H * 0.62;
    const twinkle = 0.45 + 0.55 * Math.abs(Math.sin(G.time * 1.6 + i * 2.7));
    ctx.fillStyle = `rgba(235,245,255,${0.75 * twinkle})`;
    const r = hash2(i, 9.9) > 0.92 ? 1.9 : 1.1;
    ctx.beginPath(); ctx.arc(sx, sy, r, 0, Math.PI * 2); ctx.fill();
  }
  // Moon, high in the east.
  const moonDir = { x: cam.x + Math.sin(105 * DEG) * 9000, y: cam.y + Math.cos(105 * DEG) * 9000, z: cam.z + 4600 };
  const moon = projectPoint(cam, moonDir.x, moonDir.y, moonDir.z);
  if (moon) {
    const glow = ctx.createRadialGradient(moon.x, moon.y, 4, moon.x, moon.y, 120);
    glow.addColorStop(0, 'rgba(220,235,255,0.5)');
    glow.addColorStop(1, 'rgba(220,235,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(moon.x - 130, moon.y - 130, 260, 260);
    ctx.fillStyle = '#eef4fb';
    ctx.beginPath(); ctx.arc(moon.x, moon.y, 21, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(180,198,216,0.8)';
    ctx.beginPath(); ctx.arc(moon.x - 7, moon.y - 5, 4.5, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(moon.x + 8, moon.y + 7, 3.4, 0, Math.PI * 2); ctx.fill();
  }
  // Aurora ribbons: vertical light curtains with a bright lower edge.
  const ribbonCols = [
    ['rgba(64,255,170,', 'rgba(30,200,140,'],
    ['rgba(90,240,200,', 'rgba(70,160,255,'],
    ['rgba(190,120,255,', 'rgba(90,240,190,'],
  ];
  for (let ribbon = 0; ribbon < 3; ribbon++) {
    const baseY = cam.H * (0.10 + ribbon * 0.085);
    const height = cam.H * (0.30 - ribbon * 0.045);
    const steps = 46;
    for (let i = 0; i < steps; i++) {
      const u = i / steps;
      const p = auroraRibbonPoint(u, G.time, ribbon);
      const x = u * cam.W;
      const wSeg = cam.W / steps + 2;
      const topY = baseY + (1 - p.lift) * cam.H * 0.10;
      const grad = ctx.createLinearGradient(0, topY, 0, topY + height);
      grad.addColorStop(0, `${ribbonCols[ribbon][1]}0)`);
      grad.addColorStop(0.72, `${ribbonCols[ribbon][0]}${0.20 * p.brightness})`);
      grad.addColorStop(0.94, `${ribbonCols[ribbon][0]}${0.52 * p.brightness})`);
      grad.addColorStop(1, `${ribbonCols[ribbon][0]}0)`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, topY, wSeg, height);
    }
  }
}
// ⚡ Storm sky: a bruised glow where the lightning is working the front.
function drawStormSkyGlow(ctx, G, cam) {
  const flash = lightningFlashAt(G.time);
  if (flash.brightness <= 0) return;
  const gx = cam.W * (0.5 + flash.offset * 0.34);
  const glow = ctx.createRadialGradient(gx, cam.H * 0.30, 10, gx, cam.H * 0.30, cam.W * 0.55);
  glow.addColorStop(0, `rgba(210,225,255,${0.5 * flash.brightness})`);
  glow.addColorStop(1, 'rgba(210,225,255,0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, cam.W, cam.H * 0.75);
}

// ---- terrain mesh ---------------------------------------------------------
const SEA_DEEP = [14, 96, 128], SEA_LIGHT = [34, 140, 162], ICE_SHELF = [216, 234, 242];
const SNOW = [244, 249, 253], SNOW_SHADE = [205, 224, 238], ROCK = [116, 130, 148];
const GLACIER = [196, 228, 242], CREVASSE = [122, 190, 220];
function terrainQuadColor(x, y, h, slope) {
  if (h < 0.5) {
    const n = valueNoise(x * 0.00065, y * 0.00065);
    let c = mixRgb(SEA_DEEP, SEA_LIGHT, 0.25 + n * 0.5);
    if (hash2(Math.floor(x / 330), Math.floor(y / 330)) > 0.94) c = mixRgb(c, ICE_SHELF, 0.4); // brash ice
    return c;
  }
  if (h < 5) return mixRgb(ICE_SHELF, SNOW, h / 5);
  let c = mixRgb(SNOW_SHADE, SNOW, clamp(h / 90, 0, 1));
  if (h > 130) { // glacier cap with crevasse banding
    c = mixRgb(c, GLACIER, 0.65);
    const band = Math.sin(x * 0.012 + y * 0.02 + valueNoise(x * 0.002, y * 0.002) * 6);
    if (band > 0.72) c = mixRgb(c, CREVASSE, 0.7);
  }
  if (slope > 0.55) c = mixRgb(c, ROCK, clamp((slope - 0.55) * 1.5, 0, 0.8));
  return c;
}
function drawTerrain(ctx, G, cam) {
  const weather = WEATHERS[G.weather] || WEATHERS.clear;
  const viewR = Math.min(weather.visibility, 6200);
  const step = 200;
  const n = Math.ceil((viewR * 2) / step);
  const ox = Math.round(cam.x / step) * step, oy = Math.round(cam.y / step) * step;
  const pts = [];
  for (let j = 0; j <= n; j++) {
    const row = [];
    for (let i = 0; i <= n; i++) {
      const x = ox + (i - n / 2) * step, y = oy + (j - n / 2) * step;
      const h = terrainHeight(x, y);
      row.push({ x, y, z: Math.max(0, h), h, p: projectPoint(cam, x, y, Math.max(0, h)) });
    }
    pts.push(row);
  }
  const quads = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const a = pts[j][i], b = pts[j][i + 1], c = pts[j + 1][i + 1], d = pts[j + 1][i];
    if (!a.p || !b.p || !c.p || !d.p) continue;
    const depth = (a.p.depth + b.p.depth + c.p.depth + d.p.depth) / 4;
    if (depth > viewR) continue;
    const hAvg = (a.h + b.h + c.h + d.h) / 4;
    const slope = Math.max(Math.abs(a.h - c.h), Math.abs(b.h - d.h)) / step;
    quads.push({ a, b, c, d, depth, color: terrainQuadColor(a.x, a.y, hAvg, slope) });
  }
  quads.sort((p, q) => q.depth - p.depth);
  const fog = weather.fog;
  for (const q of quads) {
    const fogT = clamp((q.depth - viewR * 0.45) / (viewR * 0.55), 0, 1);
    const shaded = shadeForWeather(G, q.color);
    const col = fogT > 0 ? mixRgb(shaded, fog, fogT * fogT * 0.92) : shaded;
    ctx.fillStyle = cssRgb(col);
    ctx.beginPath();
    ctx.moveTo(q.a.p.x, q.a.p.y); ctx.lineTo(q.b.p.x, q.b.p.y);
    ctx.lineTo(q.c.p.x, q.c.p.y); ctx.lineTo(q.d.p.x, q.d.p.y);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = cssRgb(col); ctx.lineWidth = 1; ctx.stroke();
  }
}

// ---- world objects (painter-sorted polygons) ------------------------------
function collectPolygons(G, cam) {
  const polys = [];
  const push = (pts3, color, alpha = 1) => {
    let depth = 0;
    for (const p of pts3) {
      const dx = p[0] - cam.x, dy = p[1] - cam.y, dz = p[2] - cam.z;
      depth += dx * cam.fwd[0] + dy * cam.fwd[1] + dz * cam.fwd[2];
    }
    depth /= pts3.length;
    if (depth < 4 || depth > 9200) return;
    polys.push({ pts3, color, alpha, depth });
  };
  const box = (cx, cy, cz, w, d, h, rot, wall, roof) => {
    const cos = Math.cos(rot), sin = Math.sin(rot);
    const corner = (ox, oy, oz) => [cx + ox * cos - oy * sin, cy + ox * sin + oy * cos, cz + oz];
    const hw = w / 2, hd = d / 2;
    const b = [corner(-hw, -hd, 0), corner(hw, -hd, 0), corner(hw, hd, 0), corner(-hw, hd, 0)];
    const t = b.map((p) => [p[0], p[1], p[2] + h]);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      push([b[i], b[j], t[j], t[i]], shadeRgb(wall, i % 2 ? 0.88 : 1));
    }
    // Pitched roof: two slabs meeting at a ridge.
    const ridgeA = corner(-hw * 1.06, 0, h * 1.42), ridgeB = corner(hw * 1.06, 0, h * 1.42);
    const eave = [corner(-hw * 1.06, -hd * 1.12, h), corner(hw * 1.06, -hd * 1.12, h),
                  corner(hw * 1.06, hd * 1.12, h), corner(-hw * 1.06, hd * 1.12, h)];
    push([eave[0], eave[1], ridgeB, ridgeA], roof);
    push([eave[3], eave[2], ridgeB, ridgeA], shadeRgb(roof, 0.82));
    push([eave[1], eave[2], ridgeB], shadeRgb(wall, 0.94));
    push([eave[3], eave[0], ridgeA], shadeRgb(wall, 0.9));
  };

  // Ice floes and pressure ridges on the sea.
  for (const floe of ICE_FLOES) {
    if (Math.hypot(floe.x - cam.x, floe.y - cam.y) > 7000) continue;
    const pts = [];
    for (let i = 0; i < 7; i++) {
      const a = floe.rot + (i / 7) * Math.PI * 2;
      const r = floe.r * (0.7 + hash2(floe.seed, i) * 0.5);
      pts.push([floe.x + Math.cos(a) * r, floe.y + Math.sin(a) * r, 1.1]);
    }
    push(pts, [228, 240, 246]);
  }
  for (const ridge of PRESSURE_RIDGES) {
    if (Math.hypot(ridge.x - cam.x, ridge.y - cam.y) > 6000) continue;
    const dx = Math.cos(ridge.rot) * ridge.len / 2, dy = Math.sin(ridge.rot) * ridge.len / 2;
    push([[ridge.x - dx, ridge.y - dy, 2.5], [ridge.x + dx, ridge.y + dy, 2.5],
          [ridge.x + dx * 0.9, ridge.y + dy * 0.9, 6], [ridge.x - dx * 0.9, ridge.y - dy * 0.9, 6]], [210, 230, 240]);
  }
  // Icebergs: faceted white-blue prisms.
  for (const berg of ICEBERGS) {
    if (Math.hypot(berg.x - cam.x, berg.y - cam.y) > 8500) continue;
    const base = [], top = [];
    for (let i = 0; i < 6; i++) {
      const a = berg.rot + (i / 6) * Math.PI * 2;
      const r = berg.r * (0.75 + hash2(berg.seed, i) * 0.45);
      base.push([berg.x + Math.cos(a) * r, berg.y + Math.sin(a) * r, 0]);
      top.push([berg.x + Math.cos(a) * r * 0.45, berg.y + Math.sin(a) * r * 0.45, berg.h * (0.8 + hash2(i, berg.seed) * 0.4)]);
    }
    for (let i = 0; i < 6; i++) {
      const j = (i + 1) % 6;
      push([base[i], base[j], top[j], top[i]], i % 2 ? [214, 235, 246] : [238, 248, 252]);
    }
    push(top, [250, 253, 255]);
  }
  // Runways with markings, edge lights, approach lights and a windsock.
  for (const st of STATIONS) {
    const f = runwayFrame(st);
    if (Math.hypot(f.cx - cam.x, f.cy - cam.y) > 9000) continue;
    const at = (along, lateral, z = RUNWAY_ELEV + 0.35) => [
      f.cx + f.fx * along + f.rx * lateral, f.cy + f.fy * along + f.ry * lateral, z];
    const hl = RUNWAY_LENGTH / 2, hw = RUNWAY_WIDTH / 2;
    push([at(-hl - 30, -hw - 16), at(hl + 30, -hw - 16), at(hl + 30, hw + 16), at(-hl - 30, hw + 16)], [196, 222, 234]);
    push([at(-hl, -hw), at(hl, -hw), at(hl, hw), at(-hl, hw)], [168, 205, 226]);
    for (const side of [-1, 1]) // orange edge lines
      push([at(-hl, side * (hw - 2)), at(hl, side * (hw - 2)), at(hl, side * hw), at(-hl, side * hw)], [232, 100, 28]);
    for (let i = 0; i < 9; i++) { // centreline dashes
      const a0 = -hl + 60 + i * 78;
      push([at(a0, -1.6), at(a0 + 42, -1.6), at(a0 + 42, 1.6), at(a0, 1.6)], [250, 252, 253]);
    }
    for (const end of [-1, 1]) for (let i = -2; i <= 2; i++) // threshold piano keys
      push([at(end * (hl - 26), i * 11 - 3), at(end * hl, i * 11 - 3), at(end * hl, i * 11 + 3), at(end * (hl - 26), i * 11 + 3)], [250, 252, 253]);
    // Touchdown zone markers (the aiming point, both ends).
    for (const end of [-1, 1]) for (const side of [-1, 1])
      push([at(end * (hl - 150), side * 14 - 3), at(end * (hl - 110), side * 14 - 3),
            at(end * (hl - 110), side * 14 + 3), at(end * (hl - 150), side * 14 + 3)], [255, 190, 40]);
  }
  // Station buildings.
  for (const b of BUILDINGS) {
    if (Math.hypot(b.x - cam.x, b.y - cam.y) > 8000) continue;
    const gz = Math.max(1, groundHeight(b.x, b.y));
    if (b.kind === 'hut' || b.kind === 'hangar' || b.kind === 'crates') {
      const wall = b.kind === 'crates' ? [176, 132, 80] : [246, 240, 228];
      box(b.x, b.y, gz - 1, b.w, b.d, b.h, b.rot, wall, hexRgb(b.roof));
    } else if (b.kind === 'dome') {
      box(b.x, b.y, gz - 1, b.w, b.d, b.h * 0.5, 0, [230, 238, 244], [200, 216, 228]);
    } else if (b.kind === 'lighthouse') {
      const seg = 8, bands = 5;
      for (let band = 0; band < bands; band++) {
        const z0 = gz + (b.h * band) / bands, z1 = gz + (b.h * (band + 1)) / bands;
        const r0 = 13 - band * 1.1, r1 = 13 - (band + 1) * 1.1;
        const col = band % 2 ? [248, 248, 246] : [198, 52, 38];
        for (let i = 0; i < seg; i++) {
          const a0 = (i / seg) * Math.PI * 2, a1 = ((i + 1) / seg) * Math.PI * 2;
          push([[b.x + Math.cos(a0) * r0, b.y + Math.sin(a0) * r0, z0],
                [b.x + Math.cos(a1) * r0, b.y + Math.sin(a1) * r0, z0],
                [b.x + Math.cos(a1) * r1, b.y + Math.sin(a1) * r1, z1],
                [b.x + Math.cos(a0) * r1, b.y + Math.sin(a0) * r1, z1]], shadeRgb(col, i % 2 ? 0.9 : 1));
        }
      }
      box(b.x, b.y, gz + b.h, 15, 15, 11, 0.4, [40, 52, 66], [198, 52, 38]);
    }
  }
  return { polys, push };
}
function drawPolygons(ctx, G, cam, polys, fogColor, viewR) {
  polys.sort((a, b) => b.depth - a.depth);
  for (const poly of polys) {
    const pts = [];
    let ok = true;
    for (const p of poly.pts3) {
      const s = projectPoint(cam, p[0], p[1], p[2]);
      if (!s) { ok = false; break; }
      pts.push(s);
    }
    if (!ok) continue;
    const fogT = clamp((poly.depth - viewR * 0.45) / (viewR * 0.55), 0, 1);
    const shaded = shadeForWeather(G, poly.color);
    const col = fogT > 0 ? mixRgb(shaded, fogColor, fogT * fogT * 0.92) : shaded;
    ctx.fillStyle = cssRgb(col, poly.alpha);
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath(); ctx.fill();
  }
}

// ---- rings, gates, objectives ----------------------------------------------
function drawRing(ctx, cam, ring, state, time) {
  const h = ring.hdg * DEG;
  const rx = Math.cos(h), ry = -Math.sin(h); // ring plane axes
  const pts = [];
  for (let i = 0; i <= 40; i++) {
    const a = (i / 40) * Math.PI * 2;
    const p = projectPoint(cam,
      ring.x + rx * Math.cos(a) * ring.radius,
      ring.y + ry * Math.cos(a) * ring.radius,
      ring.z + Math.sin(a) * ring.radius);
    if (!p) return;
    pts.push(p);
  }
  const centre = projectPoint(cam, ring.x, ring.y, ring.z);
  if (!centre || centre.depth < 90) return;
  const pulse = 0.75 + Math.sin(time * 4) * 0.25;
  if (state === 'next') {
    // Light pillar so the ring can be found in fog, plus a translucent disc.
    const top = projectPoint(cam, ring.x, ring.y, ring.z + 420);
    const bot = projectPoint(cam, ring.x, ring.y, Math.max(0, groundHeight(ring.x, ring.y)));
    if (top && bot) {
      ctx.strokeStyle = `rgba(255,190,60,${0.20 * pulse})`;
      ctx.lineWidth = Math.max(2, centre.scale * 7);
      ctx.beginPath(); ctx.moveTo(bot.x, bot.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    }
    ctx.fillStyle = `rgba(255,205,80,${0.13 * pulse})`;
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath(); ctx.fill();
  }
  const col = state === 'next' ? `rgba(255,176,32,${pulse})` : state === 'passed' ? 'rgba(70,200,120,0.5)' : 'rgba(120,210,235,0.75)';
  ctx.strokeStyle = col;
  ctx.lineWidth = clamp(centre.scale * (state === 'next' ? 5.2 : 3.4), 2, 15);
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath(); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = clamp(centre.scale * 1.4, 1, 5);
  ctx.beginPath();
  pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
  ctx.closePath(); ctx.stroke();
}
function drawGate(ctx, cam, gate, state, time) {
  const h = gate.hdg * DEG;
  const rx = Math.cos(h), ry = -Math.sin(h);
  const gz = groundHeight(gate.x, gate.y);
  for (const side of [-1, 1]) {
    const px = gate.x + rx * side * gate.width / 2, py = gate.y + ry * side * gate.width / 2;
    const bands = 6, height = 120;
    for (let i = 0; i < bands; i++) {
      const z0 = gz + (height * i) / bands, z1 = gz + (height * (i + 1)) / bands;
      const a = projectPoint(cam, px, py, z0), b = projectPoint(cam, px, py, z1);
      if (!a || !b) continue;
      ctx.strokeStyle = i % 2 ? '#f4f6f8' : '#d63c2a';
      ctx.lineWidth = clamp(a.scale * 5, 2, 16);
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    }
  }
  const left = projectPoint(cam, gate.x - rx * gate.width / 2, gate.y - ry * gate.width / 2, gz + 120);
  const right = projectPoint(cam, gate.x + rx * gate.width / 2, gate.y + ry * gate.width / 2, gz + 120);
  if (left && right) {
    ctx.strokeStyle = state === 'next' ? 'rgba(255,176,32,0.95)' : state === 'passed' ? 'rgba(70,200,120,0.6)' : 'rgba(90,160,200,0.8)';
    ctx.lineWidth = clamp(left.scale * 2.4, 1.5, 8);
    ctx.beginPath(); ctx.moveTo(left.x, left.y);
    ctx.quadraticCurveTo((left.x + right.x) / 2, (left.y + right.y) / 2 + 14, right.x, right.y);
    ctx.stroke();
    // Bunting flags along the banner.
    for (let i = 1; i < 8; i++) {
      const t = i / 8;
      const bx = lerp(left.x, right.x, t), by = lerp(left.y, right.y, t) + Math.sin(t * Math.PI) * 12;
      ctx.fillStyle = ['#e8641c', '#f2b705', '#1f8a9e', '#d63c2a'][i % 4];
      ctx.beginPath(); ctx.moveTo(bx - 5, by); ctx.lineTo(bx + 5, by); ctx.lineTo(bx, by + 11); ctx.closePath(); ctx.fill();
    }
  }
}

// ---- the Albatross herself (drawn big, chase view) --------------------------
export function drawAircraft(ctx, G, W, H) {
  const f = G.flight;
  if (G.cameraMode === 'cockpit') return drawCockpitCowling(ctx, G, W, H);
  const cx = W / 2, cy = H * 0.565 + Math.sin(G.time * 2.1) * 2;
  const S = Math.min(W, H) / 720; // scale unit
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-f.roll * DEG * 0.92);
  const pitchSquash = 1 - clamp(f.pitch, -20, 20) * 0.006;
  ctx.scale(S, S * pitchSquash);
  // Propeller blur disc peeking over the nose.
  ctx.fillStyle = 'rgba(60,70,80,0.13)';
  ctx.beginPath(); ctx.ellipse(0, -118, 86, 30, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(60,70,80,0.35)'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(0, -118, 86, 30, 0, 0, Math.PI * 2); ctx.stroke();
  // Tailplane + fin (drawn first, nearest the camera).
  ctx.fillStyle = '#f4f7f9';
  ctx.beginPath();
  ctx.moveTo(-118, 92); ctx.lineTo(-30, 74); ctx.lineTo(30, 74); ctx.lineTo(118, 92);
  ctx.lineTo(104, 108); ctx.lineTo(-104, 108); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#e8641c';
  ctx.beginPath(); ctx.moveTo(-118, 92); ctx.lineTo(-88, 86); ctx.lineTo(-84, 104); ctx.lineTo(-104, 108); ctx.closePath(); ctx.fill();
  ctx.beginPath(); ctx.moveTo(118, 92); ctx.lineTo(88, 86); ctx.lineTo(84, 104); ctx.lineTo(104, 108); ctx.closePath(); ctx.fill();
  // Wings: long, tapered, orange tips, panel lines and ailerons.
  for (const side of [-1, 1]) {
    const grad = ctx.createLinearGradient(0, -60, 0, 30);
    grad.addColorStop(0, '#ffffff'); grad.addColorStop(1, '#d9e4ec');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(side * 26, -58);
    ctx.lineTo(side * 268, -34);
    ctx.lineTo(side * 282, -16);
    ctx.lineTo(side * 120, 26);
    ctx.lineTo(side * 30, 34);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(90,115,135,0.5)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.fillStyle = '#e8641c'; // tip
    ctx.beginPath();
    ctx.moveTo(side * 224, -40); ctx.lineTo(side * 268, -34); ctx.lineTo(side * 282, -16); ctx.lineTo(side * 226, 4);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#f2b705'; // rescue stripe
    ctx.beginPath();
    ctx.moveTo(side * 60, -52); ctx.lineTo(side * 96, -48); ctx.lineTo(side * 96, 20); ctx.lineTo(side * 60, 28);
    ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(90,115,135,0.45)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(side * 130, -6); ctx.lineTo(side * 252, -18); ctx.stroke(); // aileron hinge
    if (f.flaps > 0) { // deployed flaps droop behind the trailing edge
      ctx.fillStyle = '#cfdde8';
      ctx.beginPath();
      ctx.moveTo(side * 34, 34); ctx.lineTo(side * 118, 26); ctx.lineTo(side * 116, 26 + f.flaps * 13); ctx.lineTo(side * 36, 34 + f.flaps * 13);
      ctx.closePath(); ctx.fill();
    }
    // Wing strut down to the ski.
    ctx.strokeStyle = '#5a6b7a'; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.moveTo(side * 96, 6); ctx.lineTo(side * 58, 96); ctx.stroke();
    // Nav light: red left, green right, strobing white tip.
    const blink = (G.time * 1.4 + (side > 0 ? 0.5 : 0)) % 1 < 0.12;
    ctx.fillStyle = side < 0 ? '#ff3b30' : '#2ecc71';
    ctx.beginPath(); ctx.arc(side * 276, -22, blink ? 7 : 4.5, 0, Math.PI * 2); ctx.fill();
  }
  // Fuselage: rounded body, orange cheatline, teal canopy.
  const body = ctx.createLinearGradient(-40, 0, 40, 0);
  body.addColorStop(0, '#cfdde8'); body.addColorStop(0.5, '#ffffff'); body.addColorStop(1, '#c3d3e0');
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(0, -132);
  ctx.bezierCurveTo(34, -118, 42, -70, 40, -10);
  ctx.bezierCurveTo(38, 48, 26, 92, 12, 112);
  ctx.lineTo(-12, 112);
  ctx.bezierCurveTo(-26, 92, -38, 48, -40, -10);
  ctx.bezierCurveTo(-42, -70, -34, -118, 0, -132);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(90,115,135,0.55)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = '#e8641c'; // cheatline
  ctx.beginPath();
  ctx.moveTo(-40, 6); ctx.quadraticCurveTo(0, 22, 40, 6); ctx.lineTo(38, 30); ctx.quadraticCurveTo(0, 46, -38, 30);
  ctx.closePath(); ctx.fill();
  // Canopy glass with sky reflection.
  const glass = ctx.createLinearGradient(0, -108, 0, -44);
  glass.addColorStop(0, '#bfe6f2'); glass.addColorStop(0.55, '#3d7e96'); glass.addColorStop(1, '#2b5d72');
  ctx.fillStyle = glass;
  ctx.beginPath();
  ctx.moveTo(0, -110);
  ctx.bezierCurveTo(24, -104, 30, -78, 28, -52);
  ctx.quadraticCurveTo(0, -40, -28, -52);
  ctx.bezierCurveTo(-30, -78, -24, -104, 0, -110);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.beginPath(); ctx.ellipse(-11, -88, 7, 17, 0.35, 0, Math.PI * 2); ctx.fill();
  // Cabin windows + rescue door outline.
  ctx.fillStyle = '#2b5d72';
  for (const side of [-1, 1]) for (let i = 0; i < 2; i++) {
    ctx.beginPath();
    ctx.roundRect(side * 24 - 6, -34 + i * 26, 12, 16, 4);
    ctx.fill();
  }
  // Fin with stripes and registration.
  ctx.fillStyle = '#e8641c';
  ctx.beginPath();
  ctx.moveTo(-7, 112); ctx.lineTo(-6, 34); ctx.quadraticCurveTo(0, 22, 8, 34); ctx.lineTo(9, 112);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.moveTo(-6.4, 66); ctx.lineTo(8.4, 66); ctx.lineTo(8.8, 82); ctx.lineTo(-6.8, 82); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#173a4d';
  ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('HA-7', 1, 96);
  // Skis with upturned tips and struts.
  for (const side of [-1, 1]) {
    ctx.strokeStyle = '#5a6b7a'; ctx.lineWidth = 6;
    ctx.beginPath(); ctx.moveTo(side * 22, 52); ctx.lineTo(side * 56, 98); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(side * 20, 6); ctx.lineTo(side * 56, 98); ctx.stroke();
    ctx.fillStyle = '#37424e';
    ctx.beginPath();
    ctx.moveTo(side * 40, 108); ctx.lineTo(side * 74, 108); ctx.quadraticCurveTo(side * 88, 106, side * 90, 92);
    ctx.lineTo(side * 80, 96); ctx.lineTo(side * 72, 100); ctx.lineTo(side * 40, 100);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e8641c';
    ctx.fillRect(side > 0 ? 40 : -74, 100, 34, 4);
  }
  // Landing-light cone in the storm and the aurora night.
  if (G.weather === 'aurora' || G.weather === 'storm') {
    const cone = ctx.createLinearGradient(0, -110, 0, -430);
    cone.addColorStop(0, 'rgba(255,246,200,0.42)');
    cone.addColorStop(1, 'rgba(255,246,200,0)');
    ctx.fillStyle = cone;
    ctx.beginPath();
    ctx.moveTo(-14, -112); ctx.lineTo(-190, -430); ctx.lineTo(190, -430); ctx.lineTo(14, -112);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#fff6c8';
    for (const side of [-1, 1]) {
      ctx.beginPath(); ctx.arc(side * 118, -26, 6.5, 0, Math.PI * 2); ctx.fill();
    }
  }
  // Beacon on the fin, pulsing red.
  if ((G.time * 1.1) % 1 < 0.18) {
    ctx.fillStyle = 'rgba(255,60,50,0.9)';
    ctx.beginPath(); ctx.arc(1, 30, 6, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}
function drawCockpitCowling(ctx, G, W, H) {
  const f = G.flight;
  ctx.save();
  ctx.translate(W / 2, H);
  ctx.rotate(-f.roll * DEG * 0.12);
  const S = Math.min(W, H) / 720;
  ctx.scale(S, S);
  // Prop blur ahead.
  ctx.fillStyle = 'rgba(60,70,80,0.16)';
  ctx.beginPath(); ctx.ellipse(0, -330, 300, 300, 0, 0, Math.PI * 2); ctx.fill();
  // Cowling hump.
  const grad = ctx.createLinearGradient(-190, 0, 190, 0);
  grad.addColorStop(0, '#c9501a'); grad.addColorStop(0.5, '#f07a2e'); grad.addColorStop(1, '#c9501a');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(-200, 0); ctx.quadraticCurveTo(-170, -210, -60, -252);
  ctx.quadraticCurveTo(0, -268, 60, -252); ctx.quadraticCurveTo(170, -210, 200, 0);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.ellipse(0, -238, 46, 17, 0, 0, Math.PI * 2); ctx.fill();
  // Wing roots at the frame edges.
  for (const side of [-1, 1]) {
    ctx.fillStyle = '#eef3f7';
    ctx.beginPath();
    ctx.moveTo(side * 640, -40); ctx.lineTo(side * 210, -96); ctx.lineTo(side * 210, -30); ctx.lineTo(side * 640, 30);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#e8641c';
    ctx.beginPath();
    ctx.moveTo(side * 640, -40); ctx.lineTo(side * 520, -58); ctx.lineTo(side * 520, 12); ctx.lineTo(side * 640, 30);
    ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

// ⚡ The storm front itself: a wall of black cumulonimbus across the route,
// anvils boiling on top, rain shafts underneath, lightning forking inside it.
function drawStormFrontWall(ctx, G, cam) {
  if (G.weather !== 'storm' && G.mode !== 'storm') return;
  const h = STORM_FRONT.heading * DEG;
  const rx = Math.cos(h), ry = -Math.sin(h); // across the front
  const flash = lightningFlashAt(G.time);
  // Cloud towers along the wall, far to near.
  const towers = [];
  for (let i = 0; i < 17; i++) {
    const across = (i / 16 - 0.5) * STORM_FRONT.span;
    const jitter = (hash2(i, 3.7) - 0.5) * 700;
    const x = STORM_FRONT.cx + rx * across + Math.sin(h) * jitter;
    const y = STORM_FRONT.cy + ry * across + Math.cos(h) * jitter;
    const p = projectPoint(cam, x, y, 330 + hash2(8.1, i) * 300);
    if (p) towers.push({ p, i, across });
  }
  towers.sort((a, b) => b.p.depth - a.p.depth);
  for (const { p, i } of towers) {
    const r = clamp(p.scale * (520 + hash2(i, 5.5) * 340), 30, 460);
    const lit = flash.brightness * clamp(1 - Math.abs((i / 16 - 0.5) * 2 - flash.offset), 0, 1);
    for (let puff = 0; puff < 6; puff++) {
      const ox = (hash2(i * 7, puff) - 0.5) * r * 1.35;
      const oy = (hash2(puff, i * 3) - 0.5) * r * 0.62 - puff * r * 0.10;
      const pr = r * (0.42 + hash2(puff * 3, i) * 0.3);
      const base = 44 + puff * 7 + lit * 120;
      ctx.fillStyle = `rgba(${base | 0},${(base + 14) | 0},${(base + 30) | 0},0.88)`;
      ctx.beginPath();
      ctx.ellipse(p.x + ox, p.y + oy, pr, pr * 0.66, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Rain shaft under the tower.
    const shaft = ctx.createLinearGradient(0, p.y, 0, p.y + r * 1.5);
    shaft.addColorStop(0, 'rgba(120,145,168,0.34)');
    shaft.addColorStop(1, 'rgba(120,145,168,0)');
    ctx.fillStyle = shaft;
    ctx.fillRect(p.x - r * 0.55, p.y + r * 0.2, r * 1.1, r * 1.35);
  }
  // Lightning fork inside the wall.
  if (flash.brightness > 0.05) {
    const across = flash.offset * STORM_FRONT.span * 0.5;
    const bx = STORM_FRONT.cx + rx * across, by = STORM_FRONT.cy + ry * across;
    const top = projectPoint(cam, bx, by, 980);
    const bot = projectPoint(cam, bx + 60, by - 40, 30);
    if (top && bot) {
      ctx.strokeStyle = `rgba(235,242,255,${0.95 * flash.brightness})`;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      let px = top.x, py = top.y;
      ctx.moveTo(px, py);
      const rng = makeLightningRng(flash.slot);
      for (let seg = 1; seg <= 7; seg++) {
        const t = seg / 7;
        px = lerp(top.x, bot.x, t) + (rng() - 0.5) * 46 * (1 - t * 0.5);
        py = lerp(top.y, bot.y, t);
        ctx.lineTo(px, py);
      }
      ctx.stroke();
      ctx.strokeStyle = `rgba(170,200,255,${0.45 * flash.brightness})`;
      ctx.lineWidth = 7;
      ctx.stroke();
    }
  }
}
function makeLightningRng(seed) {
  let s = (seed * 2654435761) >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

// 🚢 The icebreaker Sisu: red hull, white superstructure, floodlit deck,
// broken-ice channel and foam wake astern, name board and escort bubble ring.
function drawIcebreakerShip(ctx, G, cam) {
  if (!G.escort) return;
  const ship = G.escort.ship;
  const centre = projectPoint(cam, ship.x, ship.y, 14);
  if (!centre || centre.depth > 8000) return;
  const h = ship.heading * DEG;
  const fx = Math.sin(h), fy = Math.cos(h), rx = Math.cos(h), ry = -Math.sin(h);
  const at = (along, lateral, z) => projectPoint(cam,
    ship.x + fx * along + rx * lateral, ship.y + fy * along + ry * lateral, z);
  const quad = (pts, fill) => {
    if (pts.some((p) => !p)) return;
    ctx.fillStyle = fill;
    ctx.beginPath();
    pts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
    ctx.closePath(); ctx.fill();
  };
  // Broken channel + foam wake astern.
  for (const wake of icebreakerWakePoints(G.escort)) {
    const p = projectPoint(cam, wake.x, wake.y, 1.4);
    if (!p) continue;
    ctx.fillStyle = `rgba(238,248,252,${0.34 * wake.fade})`;
    ctx.beginPath();
    ctx.ellipse(p.x, p.y, clamp(p.scale * wake.width * 0.55, 3, 52), clamp(p.scale * wake.width * 0.16, 2, 17), 0, 0, Math.PI * 2);
    ctx.fill();
  }
  // Hull: icebreaking bow, red topsides, black boot-top.
  quad([at(78, 0, 6), at(46, 17, 6), at(-72, 17, 6), at(-80, 0, 6), at(-72, -17, 6), at(46, -17, 6)], '#8e2f22');
  quad([at(78, 0, 16), at(46, 17, 16), at(-72, 17, 16), at(-80, 0, 16), at(-72, -17, 16), at(46, -17, 16)], '#c63b2a');
  quad([at(46, 17, 6), at(-72, 17, 6), at(-72, 17, 16), at(46, 17, 16)], '#a83224');
  quad([at(-72, -17, 6), at(46, -17, 6), at(46, -17, 16), at(-72, -17, 16)], '#7e281c');
  quad([at(70, 0, 17), at(40, 15, 17), at(-68, 15, 17), at(-74, 0, 17), at(-68, -15, 17), at(40, -15, 17)], '#e8e2d4'); // deck
  // Superstructure, bridge windows, funnel, masts, deck crane, containers.
  const block = (along, lateral, w, d, z0, z1, fill) => {
    quad([at(along + w / 2, lateral - d / 2, z0), at(along + w / 2, lateral + d / 2, z0),
          at(along + w / 2, lateral + d / 2, z1), at(along + w / 2, lateral - d / 2, z1)], fill);
    quad([at(along - w / 2, lateral - d / 2, z1), at(along + w / 2, lateral - d / 2, z1),
          at(along + w / 2, lateral + d / 2, z1), at(along - w / 2, lateral + d / 2, z1)], shadeCss(fill, 1.12));
    quad([at(along - w / 2, lateral + d / 2, z0), at(along + w / 2, lateral + d / 2, z0),
          at(along + w / 2, lateral + d / 2, z1), at(along - w / 2, lateral + d / 2, z1)], shadeCss(fill, 0.86));
  };
  block(6, 0, 44, 27, 17, 38, '#f4f1e8');
  block(18, 0, 20, 29, 38, 52, '#fbf8f0'); // bridge deck
  block(27.5, 0, 3, 25, 43, 50, '#1d3d52'); // bridge glass
  block(-16, 0, 14, 13, 38, 62, '#e8641c'); // funnel
  block(-16, 0, 14.5, 13.5, 57, 62, '#22303c');
  block(-46, -7, 26, 12, 17, 27, '#1f8a9e'); // deck containers
  block(-46, 8, 26, 11, 17, 25, '#f2b705');
  block(44, 0, 16, 20, 17, 24, '#d8d2c2'); // foredeck gear
  // Masts with floodlights + blinking beacon.
  for (const along of [34, -30]) {
    const base = at(along, 0, 30), top = at(along, 0, 76);
    if (base && top) {
      ctx.strokeStyle = '#3c4c5a'; ctx.lineWidth = clamp(base.scale * 1.6, 1.4, 4);
      ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
      ctx.fillStyle = '#fff6d8';
      ctx.beginPath(); ctx.arc(top.x, top.y, clamp(base.scale * 2.6, 2, 6), 0, Math.PI * 2); ctx.fill();
    }
  }
  // Bow foam where she shoulders the ice aside.
  for (const side of [-1, 1]) {
    const p = at(66, side * 22, 2);
    if (p) {
      ctx.fillStyle = 'rgba(245,251,253,0.7)';
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, clamp(p.scale * 15, 3, 30), clamp(p.scale * 5, 1.5, 10), side * 0.5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Escort bubble ring on the ice + callsign label.
  if (G.mode === 'escort' && G.escort.phase === 'escort') {
    const ringPts = [];
    for (let i = 0; i <= 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const p = projectPoint(cam, ship.x + Math.cos(a) * 430, ship.y + Math.sin(a) * 430, 3);
      if (p) ringPts.push(p);
    }
    if (ringPts.length > 8) {
      ctx.strokeStyle = G.escort.inBubble ? 'rgba(78,203,143,0.9)' : 'rgba(255,210,63,0.75)';
      ctx.lineWidth = 3; ctx.setLineDash([14, 10]);
      ctx.beginPath();
      ringPts.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
      ctx.stroke(); ctx.setLineDash([]);
    }
  }
  if (centre.depth < 4200) {
    ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    const label = '🚢 ICEBREAKER SISU';
    const wLabel = ctx.measureText(label).width + 22;
    ctx.fillStyle = 'rgba(14,38,52,0.72)';
    ctx.beginPath(); ctx.roundRect(centre.x - wLabel / 2, centre.y - 86, wLabel, 24, 8); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, centre.x, centre.y - 73);
  }
}
function shadeCss(hex, factor) {
  const c = hexRgb(hex);
  return cssRgb(shadeRgb(c, factor));
}

// 🐋 Beluga whale pods porpoising in the teal water, spouts catching the sun.
function drawWhalePods(ctx, G, cam) {
  for (const pod of WHALE_PODS) {
    if (Math.hypot(pod.cx - cam.x, pod.cy - cam.y) > 5200) continue;
    for (const whale of whalePodPositions(pod, G.time)) {
      if (!whale.inWater || whale.surface < 0.25) continue;
      const p = projectPoint(cam, whale.x, whale.y, 1.5);
      if (!p || p.depth > 4600) continue;
      const s = clamp(p.scale * (G.mode === 'survey' ? 19 : 13), 2.5, G.mode === 'survey' ? 44 : 30);
      ctx.fillStyle = 'rgba(246,250,252,0.95)'; // beluga white back
      ctx.beginPath();
      ctx.ellipse(p.x, p.y, s, s * 0.34 * whale.surface + 1.5, 0, Math.PI, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(190,225,240,0.7)'; // foam ring
      ctx.beginPath();
      ctx.ellipse(p.x, p.y + 2, s * 1.35, s * 0.30, 0, 0, Math.PI * 2);
      ctx.fill();
      if (whale.spouting) { // spout plume
        ctx.fillStyle = 'rgba(240,250,253,0.8)';
        for (let i = 0; i < 5; i++) {
          ctx.beginPath();
          ctx.arc(p.x + (hash2(i, whale.x) - 0.5) * s * 0.7, p.y - s * (0.55 + i * 0.30),
            s * (0.16 + i * 0.05), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }
  }
}

// Named labels floating over stations and landmarks (chart come to life).
function drawStationAndLandmarkLabels(ctx, G, cam) {
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const st of STATIONS) {
    const dist = Math.hypot(st.x - cam.x, st.y - cam.y);
    if (dist > 5600 || dist < 500) continue;
    const p = projectPoint(cam, st.x, st.y, groundHeight(st.x, st.y) + 190);
    if (!p || p.x < 110 || p.x > cam.W - 150 || p.y < 40 || p.y > cam.H - 150) continue;
    const isDest = G.destStation && st.id === G.destStation.id;
    ctx.font = '800 13px system-ui, sans-serif';
    const label = `${isDest ? '▼ ' : ''}${st.name.toUpperCase()}`;
    const wLabel = ctx.measureText(label).width + 20;
    ctx.fillStyle = isDest ? 'rgba(168,67,15,0.88)' : 'rgba(14,38,52,0.62)';
    ctx.beginPath(); ctx.roundRect(p.x - wLabel / 2, p.y - 12, wLabel, 24, 8); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, p.x, p.y + 1);
    ctx.strokeStyle = 'rgba(255,255,255,0.5)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.moveTo(p.x, p.y + 12); ctx.lineTo(p.x, p.y + 30); ctx.stroke();
  }
  for (const mark of NAMED_LANDMARKS) {
    const dist = Math.hypot(mark.x - cam.x, mark.y - cam.y);
    if (dist > 3800 || dist < 700) continue;
    const p = projectPoint(cam, mark.x, mark.y, 150);
    if (!p || p.x < 0 || p.x > cam.W || p.y < 60 || p.y > cam.H - 170) continue;
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillText(`${mark.icon} ${mark.name}`, p.x, p.y);
  }
}

// ---- whole scene ------------------------------------------------------------
export function drawScene(ctx, G, W, H) {
  const cam = makeCamera(G, W, H);
  G.cam = cam;
  drawSky(ctx, G, cam);
  drawTerrain(ctx, G, cam);
  const weather = WEATHERS[G.weather] || WEATHERS.clear;
  const viewR = Math.min(weather.visibility, 6200);
  const { polys, push } = collectPolygons(G, cam);

  // Cargo bullseye + survivor floe go through the polygon pass.
  if (G.cargoTarget && (G.mode === 'cargo' || G.shotScene)) {
    const t = G.cargoTarget;
    const ringsCol = [[214, 60, 42], [250, 250, 248], [214, 60, 42], [250, 250, 248], [242, 183, 5]];
    for (let i = 4; i >= 0; i--) {
      const r = 26 + i * 34, pts = [];
      for (let k = 0; k < 28; k++) {
        const a = (k / 28) * Math.PI * 2;
        pts.push([t.x + Math.cos(a) * r, t.y + Math.sin(a) * r, 2.2]);
      }
      push(pts, ringsCol[i]);
    }
  }
  if (G.rescue && G.rescue.phase !== 'done') {
    const r = G.rescue, pts = [];
    for (let k = 0; k < 9; k++) {
      const a = (k / 9) * Math.PI * 2;
      const rad = 95 * (0.75 + hash2(3.3, k) * 0.4);
      pts.push([r.x + Math.cos(a) * rad, r.y + Math.sin(a) * rad, 1.6]);
    }
    push(pts, [236, 246, 250]);
  }
  // Aircraft ground shadow.
  const f = G.flight;
  if (G.screen === 'flight' || G.shotScene) {
    const gz = groundHeight(f.x, f.y);
    const altAbove = f.z - gz;
    if (altAbove < 700) {
      const pts = [];
      const h = f.heading * DEG;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2;
        const ex = Math.cos(a) * 26, ey = Math.sin(a) * 10;
        pts.push([f.x + ex * Math.cos(h) - ey * Math.sin(h), f.y + ex * Math.sin(h) + ey * Math.cos(h), gz + 0.8]);
      }
      push(pts, [20, 50, 66], clamp(0.34 - altAbove / 2400, 0.05, 0.34));
    }
  }
  drawPolygons(ctx, G, cam, polys, weather.fog, viewR);

  // Approach + edge lights, windsocks, masts, domes: small bright details.
  drawAirfieldLights(ctx, G, cam);
  drawStormFrontWall(ctx, G, cam);
  drawIcebreakerShip(ctx, G, cam);
  drawWhalePods(ctx, G, cam);
  drawGlacierCalving(ctx, G, cam);
  drawClouds(ctx, G, cam);
  drawTrafficAndBirds(ctx, G, cam);
  drawStationAndLandmarkLabels(ctx, G, cam);

  // Objective geometry.
  if (G.rings) G.rings.forEach((ring, i) => {
    drawRing(ctx, cam, ring, ring.passed ? 'passed' : i === G.ringIndex ? 'next' : 'todo', G.time);
  });
  if (G.gates) G.gates.forEach((gate, i) => {
    drawGate(ctx, cam, gate, gate.passed ? 'passed' : i === G.gateIndex ? 'next' : 'todo', G.time);
  });
  if (G.mode === 'survey' && G.survey) drawSurveyPods(ctx, G, cam);
  if (G.rescue && G.rescue.phase !== 'done') drawSurvivor(ctx, G, cam);
  if (G.cargoCrates) for (const crate of G.cargoCrates) drawFallingCrate(ctx, cam, crate);
  if (G.dropSight && (G.mode === 'cargo' || G.mode === 'calving')) drawDropSight(ctx, cam, G.dropSight, G.time);
  drawParticles(ctx, G, cam);

  if (G.screen === 'flight' || G.shotScene) drawAircraft(ctx, G, W, H);
  drawWeatherOverlay(ctx, G, W, H);
  return cam;
}

// 🧊 The calving glacier front: a jagged blue ice wall across the north,
// seracs on top, crevasse stripes down the face, a berg mid-calve with
// spray at its foot, foam wave rings racing south, and the three swimmers
// (orange rings, green once rafted) with rafts falling under canopy.
function drawGlacierCalving(ctx, G, cam) {
  if (G.mode !== 'calving' || !G.calving) return;
  const cal = G.calving;
  const quad = (pts, fill) => {
    if (pts.some((pt) => !pt)) return;
    ctx.fillStyle = fill;
    ctx.beginPath();
    pts.forEach((pt, i) => i ? ctx.lineTo(pt.x, pt.y) : ctx.moveTo(pt.x, pt.y));
    ctx.closePath(); ctx.fill();
  };
  const frontY = (x) => CALVING_FRONT.y + 150 * Math.sin(x * 0.0011 + 1.3) + 70 * Math.sin(x * 0.0037);
  const topH = (x) => 250 + hash2(Math.round(x / 300), 7.7) * 130;
  // Ice wall face + snow cap, segment by segment west to east.
  for (let x = -2800; x < 3600; x += 300) {
    const x2 = x + 300, y1 = frontY(x), y2 = frontY(x2), h1 = topH(x), h2 = topH(x2);
    const shade = 0.82 + hash2(x / 300, 3.1) * 0.30;
    quad([projectPoint(cam, x, y1, 0), projectPoint(cam, x2, y2, 0),
          projectPoint(cam, x2, y2, h2), projectPoint(cam, x, y1, h1)],
         shadeCss('#bfe3f2', shade));
    quad([projectPoint(cam, x, y1, h1), projectPoint(cam, x2, y2, h2),
          projectPoint(cam, x2, y2 + 1100, h2 + 90), projectPoint(cam, x, y1 + 1100, h1 + 90)],
         shadeCss('#eef7fb', shade));
    // Crevasse stripe + serac tooth on the skyline.
    const cxm = x + 90 + hash2(x / 300, 9.2) * 120;
    const cTop = projectPoint(cam, cxm, frontY(cxm), topH(cxm) - 18);
    const cBot = projectPoint(cam, cxm + 26, frontY(cxm), 26);
    if (cTop && cBot) {
      ctx.strokeStyle = 'rgba(38,110,150,0.55)';
      ctx.lineWidth = clamp(cTop.scale * 7, 1.6, 7);
      ctx.beginPath(); ctx.moveTo(cTop.x, cTop.y); ctx.lineTo(cBot.x, cBot.y); ctx.stroke();
    }
    const mx = x + 150;
    quad([projectPoint(cam, mx - 70, frontY(mx), topH(mx) - 6),
          projectPoint(cam, mx + 70, frontY(mx), topH(mx) - 6),
          projectPoint(cam, mx, frontY(mx) + 60, topH(mx) + 74)],
         shadeCss('#dff2fa', shade));
  }
  // Crack glow along the front as the next calving strains.
  const strain = calvingStrain(cal);
  if (strain > 0.05) {
    ctx.strokeStyle = `rgba(255,120,60,${0.25 + strain * 0.6})`;
    ctx.lineWidth = 2 + strain * 3.5;
    ctx.beginPath();
    let started = false;
    for (let x = -900; x <= 1700; x += 130) {
      const pt = projectPoint(cam, x, frontY(x) - 14, topH(x) - 42 - hash2(x, 5.5) * 60);
      if (!pt) { started = false; continue; }
      if (!started) { ctx.moveTo(pt.x, pt.y); started = true; } else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
  }
  // The berg mid-calve: a blue block toppling off the wall into spray.
  if (cal.waveAge < 7) {
    const t = cal.waveAge / 7, fall = t * t;
    const bx = CALVING_FRONT.x, by = frontY(bx) - 60 - fall * 190;
    const bz = 215 - fall * 185, bw = 300 + fall * 170, bh = 300 - fall * 120;
    quad([projectPoint(cam, bx - bw / 2, by, bz), projectPoint(cam, bx + bw / 2, by, bz),
          projectPoint(cam, bx + bw / 2 - fall * 60, by, bz + bh),
          projectPoint(cam, bx - bw / 2 - fall * 60, by, bz + bh)], '#5fb6e0');
    quad([projectPoint(cam, bx - bw / 2 - fall * 60, by, bz + bh),
          projectPoint(cam, bx + bw / 2 - fall * 60, by, bz + bh),
          projectPoint(cam, bx + bw / 2 - fall * 60, by + 150, bz + bh + 36),
          projectPoint(cam, bx - bw / 2 - fall * 60, by + 150, bz + bh + 36)], '#e8f6fc');
    const foot = projectPoint(cam, bx, by - 40, 4);
    if (foot) {
      ctx.fillStyle = `rgba(245,251,253,${0.35 + fall * 0.5})`;
      ctx.beginPath();
      ctx.ellipse(foot.x, foot.y, clamp(foot.scale * (90 + fall * 240), 8, 190),
                  clamp(foot.scale * (26 + fall * 70), 3, 56), 0, 0, Math.PI * 2);
      ctx.fill();
      for (let i = 0; i < 9; i++) {
        const sx = foot.x + (hash2(i, cal.calvings) - 0.5) * foot.scale * 340 * (0.4 + fall);
        const sy = foot.y - hash2(i, 4.4) * foot.scale * 130 * fall;
        ctx.beginPath();
        ctx.arc(sx, sy, clamp(foot.scale * (7 + i * 2.2), 2, 22), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // Foam wave rings racing south off the front.
  const wr = waveRadius(cal);
  if (wr !== Infinity) {
    for (const [off, alpha, lw] of [[0, 0.95, 9], [95, 0.65, 6.5], [200, 0.42, 5]]) {
      const r = wr - off;
      if (r < 60) continue;
      ctx.strokeStyle = `rgba(248,253,255,${alpha})`;
      ctx.lineWidth = lw;
      ctx.beginPath();
      let started = false;
      for (let k = 0; k <= 44; k++) {
        const a = (k / 44) * Math.PI;
        const pt = projectPoint(cam, CALVING_FRONT.x + Math.cos(a) * r,
                                CALVING_FRONT.y - Math.sin(a) * r, 3);
        if (!pt) { started = false; continue; }
        if (!started) { ctx.moveTo(pt.x, pt.y); started = true; } else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
    }
  }
  // Swimmers: pulsing orange ring + waving figure, green raft once saved.
  for (const s of cal.survivors) {
    const bob = Math.sin(s.bobPhase) * 1.6;
    const base = projectPoint(cam, s.x, s.y, 2 + bob);
    if (!base) continue;
    const pulse = 1 + Math.sin(G.time * 3.4 + s.bobPhase) * 0.08;
    ctx.strokeStyle = s.saved ? 'rgba(47,158,99,0.95)' : 'rgba(255,122,40,0.95)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    let started = false;
    for (let k = 0; k <= 32; k++) {
      const a = (k / 32) * Math.PI * 2;
      const pt = projectPoint(cam, s.x + Math.cos(a) * 72 * pulse, s.y + Math.sin(a) * 72 * pulse, 2.5);
      if (!pt) { started = false; continue; }
      if (!started) { ctx.moveTo(pt.x, pt.y); started = true; } else ctx.lineTo(pt.x, pt.y);
    }
    ctx.stroke();
    const sc = clamp(base.scale, 0.05, 2.6);
    ctx.fillStyle = s.saved ? '#2f9e63' : '#e8641c'; // raft / life ring
    ctx.beginPath();
    ctx.ellipse(base.x, base.y, 30 * sc, 10 * sc, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#173a4d'; ctx.lineWidth = Math.max(1.8, sc * 3.4); ctx.lineCap = 'round';
    const waveArm = Math.sin(G.time * 7 + s.bobPhase) * 9 * sc;
    ctx.beginPath();
    ctx.moveTo(base.x, base.y - 4 * sc); ctx.lineTo(base.x, base.y - 30 * sc);
    ctx.moveTo(base.x, base.y - 26 * sc); ctx.lineTo(base.x + 17 * sc, base.y - 44 * sc + waveArm);
    ctx.moveTo(base.x, base.y - 26 * sc); ctx.lineTo(base.x - 15 * sc, base.y - 14 * sc);
    ctx.stroke();
    ctx.fillStyle = '#f2c79b';
    ctx.beginPath(); ctx.arc(base.x, base.y - 37 * sc, 7.5 * sc, 0, Math.PI * 2); ctx.fill();
    if (base.depth < 4600) {
      const label = s.saved ? `✓ ${s.short} RAFTED` : `🆘 ${s.short} IN THE WATER`;
      ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const wLabel = ctx.measureText(label).width + 22;
      const ly = base.y - 74 * sc - 16;
      ctx.fillStyle = s.saved ? 'rgba(47,158,99,0.92)' : 'rgba(198,59,42,0.92)';
      ctx.beginPath(); ctx.roundRect(base.x - wLabel / 2, ly - 13, wLabel, 26, 8); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillText(label, base.x, ly + 1);
    }
  }
  // Rafts under canopy (and landed rafts bobbing orange on the water).
  for (const raft of cal.rafts) {
    const pt = projectPoint(cam, raft.x, raft.y, raft.z);
    if (!pt) continue;
    const sc = clamp(pt.scale * 8, 3.5, 38);
    if (!raft.landed && raft.canopy) {
      ctx.fillStyle = '#e8641c';
      ctx.beginPath();
      ctx.arc(pt.x, pt.y - sc * 1.8, sc * 1.45, Math.PI, 0);
      ctx.quadraticCurveTo(pt.x, pt.y - sc * 1.3, pt.x - sc * 1.45, pt.y - sc * 1.8);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(pt.x, pt.y - sc * 1.8, sc * 0.62, Math.PI, 0); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(40,55,68,0.85)'; ctx.lineWidth = 1.5;
      for (const side of [-1, 0, 1]) {
        ctx.beginPath();
        ctx.moveTo(pt.x + side * sc * 1.3, pt.y - sc * 1.78);
        ctx.lineTo(pt.x, pt.y - sc * 0.35);
        ctx.stroke();
      }
    }
    ctx.fillStyle = '#ff7a28';
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y, sc * 1.05, sc * 0.42, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#a8430f'; ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(pt.x, pt.y, sc * 0.62, sc * 0.24, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  // Front label.
  const gate = projectPoint(cam, CALVING_FRONT.x, CALVING_FRONT.y, 430);
  if (gate && gate.x > 90 && gate.x < cam.W - 90 && gate.y > 50 && gate.y < cam.H - 180) {
    ctx.font = '800 15px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const label = '🧊 GLACIER GATE — CALVING FRONT';
    const wLabel = ctx.measureText(label).width + 24;
    ctx.fillStyle = 'rgba(13,90,115,0.9)';
    ctx.beginPath(); ctx.roundRect(gate.x - wLabel / 2, gate.y - 15, wLabel, 30, 9); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.fillText(label, gate.x, gate.y + 1);
  }
}

// 📸 Photo-survey markers: a pulsing gold ring on the water round the next
// beluga pod, green ticks over pods already photographed, big pod labels.
function drawSurveyPods(ctx, G, cam) {
  SURVEY_PODS.forEach((pod, i) => {
    const done = i < G.survey.photos.length, next = i === G.survey.podIndex;
    if (!done && !next) return;
    const pulse = next ? 1 + Math.sin(G.time * 3.2) * 0.05 : 1;
    for (const [rad, col, lw] of [[pod.r * 1.55 * pulse, next ? 'rgba(242,183,5,0.95)' : 'rgba(47,158,99,0.9)', 5],
                                  [pod.r * 1.15 * pulse, 'rgba(255,255,255,0.75)', 2.5]]) {
      ctx.strokeStyle = col; ctx.lineWidth = lw;
      ctx.beginPath();
      let started = false;
      for (let k = 0; k <= 40; k++) {
        const a = (k / 40) * Math.PI * 2;
        const p = projectPoint(cam, pod.cx + Math.cos(a) * rad, pod.cy + Math.sin(a) * rad, 2.5);
        if (!p) { started = false; continue; }
        if (!started) { ctx.moveTo(p.x, p.y); started = true; } else ctx.lineTo(p.x, p.y);
      }
      ctx.stroke();
    }
    const p = projectPoint(cam, pod.cx, pod.cy, 120);
    if (p && p.x > 80 && p.x < cam.W - 80 && p.y > 60 && p.y < cam.H - 170) {
      const label = done ? `✓ ${pod.short} PHOTOGRAPHED` : `🐋 ${pod.short} · ${pod.name.toUpperCase()}`;
      ctx.font = '800 15px system-ui, sans-serif';
      const wLabel = ctx.measureText(label).width + 24;
      ctx.fillStyle = done ? 'rgba(47,158,99,0.92)' : 'rgba(13,90,115,0.92)';
      ctx.beginPath(); ctx.roundRect(p.x - wLabel / 2, p.y - 15, wLabel, 30, 9); ctx.fill();
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(label, p.x, p.y + 1);
    }
  });
}

function drawAirfieldLights(ctx, G, cam) {
  for (const st of STATIONS) {
    const f = runwayFrame(st);
    if (Math.hypot(f.cx - cam.x, f.cy - cam.y) > 6500) continue;
    const at = (along, lateral, z = RUNWAY_ELEV + 2) => projectPoint(cam,
      f.cx + f.fx * along + f.rx * lateral, f.cy + f.fy * along + f.ry * lateral, z);
    const hl = RUNWAY_LENGTH / 2, hw = RUNWAY_WIDTH / 2;
    if (G.weather === 'aurora' || G.weather === 'storm') {
      // Floodlit strip outline so the runway reads across the dark ice.
      const corners = [at(-hl, -hw - 10), at(hl, -hw - 10), at(hl, hw + 10), at(-hl, hw + 10)];
      if (corners.every(Boolean)) {
        ctx.fillStyle = 'rgba(255,214,140,0.20)';
        ctx.beginPath();
        corners.forEach((p, i) => i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y));
        ctx.closePath(); ctx.fill();
        ctx.strokeStyle = 'rgba(255,190,80,0.9)';
        ctx.lineWidth = 2.6;
        ctx.stroke();
      }
    }
    for (let i = 0; i <= 10; i++) {
      const along = -hl + (i / 10) * RUNWAY_LENGTH;
      for (const side of [-1, 1]) {
        const p = at(along, side * (hw + 7));
        if (!p) continue;
        const nightBoost = G.weather === 'aurora' || G.weather === 'storm' ? 2.1 : 1;
        if (nightBoost > 1) {
          ctx.fillStyle = 'rgba(255,176,32,0.28)';
          ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 1.5, 1.2, 4.5) * 3.2, 0, Math.PI * 2); ctx.fill();
        }
        ctx.fillStyle = '#ffb020';
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 1.5, 1.2, 4.5) * nightBoost, 0, Math.PI * 2); ctx.fill();
      }
    }
    // Sequenced approach flashers running toward each threshold.
    for (const end of [-1, 1]) {
      for (let i = 1; i <= 6; i++) {
        const p = at(end * (hl + i * 85), 0, RUNWAY_ELEV + 3);
        if (!p) continue;
        const flash = ((G.time * 2.2 - i * 0.16) % 1 + 1) % 1 < 0.14;
        ctx.fillStyle = flash ? '#ffffff' : 'rgba(255,220,150,0.75)';
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * (flash ? 2.6 : 1.6), 1.4, 6), 0, Math.PI * 2); ctx.fill();
      }
      // PAPI pair beside the threshold.
      for (let i = 0; i < 2; i++) {
        const p = at(end * (hl - 130), hw + 18 + i * 14, RUNWAY_ELEV + 3);
        if (!p) continue;
        ctx.fillStyle = i === 0 ? '#ffffff' : '#ff4040';
        ctx.fillRect(p.x - 3, p.y - 3, 6, 6);
      }
    }
    // Windsock: pole + animated orange cone pointing downwind.
    const sockBase = at(-hl + 60, hw + 46, RUNWAY_ELEV);
    const sockTop = at(-hl + 60, hw + 46, RUNWAY_ELEV + 26);
    if (sockBase && sockTop) {
      ctx.strokeStyle = '#5a6b7a'; ctx.lineWidth = 2.5;
      ctx.beginPath(); ctx.moveTo(sockBase.x, sockBase.y); ctx.lineTo(sockTop.x, sockTop.y); ctx.stroke();
      const wave = Math.sin(G.time * 3.2 + st.x) * 4;
      ctx.fillStyle = '#e8641c';
      ctx.beginPath();
      ctx.moveTo(sockTop.x, sockTop.y - 4);
      ctx.lineTo(sockTop.x + 30, sockTop.y + wave);
      ctx.lineTo(sockTop.x, sockTop.y + 5);
      ctx.closePath(); ctx.fill();
    }
  }
  // Antenna masts with blinking red beacons.
  for (const b of BUILDINGS) {
    if (b.kind !== 'mast') continue;
    if (Math.hypot(b.x - cam.x, b.y - cam.y) > 7000) continue;
    const gz = Math.max(1, groundHeight(b.x, b.y));
    const base = projectPoint(cam, b.x, b.y, gz), top = projectPoint(cam, b.x, b.y, gz + b.h);
    if (!base || !top) continue;
    ctx.strokeStyle = 'rgba(90,107,122,0.9)'; ctx.lineWidth = clamp(base.scale * 1.2, 1, 3.5);
    ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(top.x, top.y); ctx.stroke();
    if ((G.time * 0.9 + b.x * 0.01) % 1 < 0.2) {
      ctx.fillStyle = '#ff3b30';
      ctx.beginPath(); ctx.arc(top.x, top.y, 3.6, 0, Math.PI * 2); ctx.fill();
    }
  }
}
function drawClouds(ctx, G, cam) {
  if (G.weather === 'fog' || G.weather === 'aurora') return;
  const alpha = G.weather === 'storm' ? 0.16 : G.weather === 'squall' ? 0.42 : 0.6;
  for (const cloud of CLOUDS) {
    const drift = (G.time * 6) % 16000;
    const x = ((cloud.x + drift + 8000) % 16000) - 8000;
    const p = projectPoint(cam, x, cloud.y, cloud.z);
    if (!p || p.depth > 12000) continue;
    const r = cloud.r * p.scale * 0.62;
    if (r < 6) continue;
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    for (let i = 0; i < 5; i++) {
      const ox = (hash2(cloud.seed, i) - 0.5) * r * 1.5;
      const oy = (hash2(i, cloud.seed) - 0.5) * r * 0.34;
      ctx.beginPath();
      ctx.ellipse(p.x + ox, p.y + oy, r * (0.42 + hash2(i * 3, cloud.seed) * 0.3), r * 0.24, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
function drawTrafficAndBirds(ctx, G, cam) {
  for (const plane of G.traffic || []) {
    const p = projectPoint(cam, plane.x, plane.y, plane.z);
    if (!p || p.depth > 7000) continue;
    const s = clamp(p.scale * 15, 3, 42);
    const rel = (plane.heading - cam.heading) * DEG;
    ctx.save();
    ctx.translate(p.x, p.y); ctx.rotate(Math.sin(rel) * 0.7);
    ctx.fillStyle = plane.color;
    ctx.beginPath(); // simple top-view silhouette
    ctx.moveTo(0, -s * 0.9); ctx.lineTo(s * 0.16, -s * 0.1); ctx.lineTo(s, s * 0.28);
    ctx.lineTo(s * 0.9, s * 0.44); ctx.lineTo(s * 0.16, s * 0.3); ctx.lineTo(s * 0.34, s * 0.78);
    ctx.lineTo(-s * 0.34, s * 0.78); ctx.lineTo(-s * 0.16, s * 0.3); ctx.lineTo(-s * 0.9, s * 0.44);
    ctx.lineTo(-s, s * 0.28); ctx.lineTo(-s * 0.16, -s * 0.1);
    ctx.closePath(); ctx.fill();
    ctx.restore();
    if (p.depth < 2600) {
      ctx.font = '700 11px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(23,58,77,0.85)';
      ctx.fillText(plane.callsign, p.x, p.y - s - 9);
    }
  }
  for (const flock of G.birds || []) {
    for (let i = 0; i < 7; i++) {
      const bx = flock.x + (i % 3 - 1) * 26 - Math.floor(i / 3) * 18;
      const by = flock.y + Math.abs(i % 3 - 1) * 20;
      const p = projectPoint(cam, bx, by, flock.z + Math.sin(G.time * 3 + i) * 3);
      if (!p || p.depth > 3200) continue;
      const s = clamp(p.scale * 3.2, 2, 11);
      const flap = Math.sin(G.time * 9 + i * 1.3) * s * 0.55;
      ctx.strokeStyle = 'rgba(40,60,75,0.9)'; ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(p.x - s, p.y - flap); ctx.lineTo(p.x, p.y); ctx.lineTo(p.x + s, p.y - flap);
      ctx.stroke();
    }
  }
}
function drawSurvivor(ctx, G, cam) {
  const r = G.rescue;
  const base = projectPoint(cam, r.x, r.y, 2);
  if (!base) return;
  const s = clamp(base.scale, 0.02, 3);
  const pillarTop = projectPoint(cam, r.x, r.y, 300);
  if (pillarTop) {
    ctx.strokeStyle = 'rgba(255,110,60,0.4)';
    ctx.lineWidth = Math.max(2, base.scale * 5);
    ctx.beginPath(); ctx.moveTo(base.x, base.y); ctx.lineTo(pillarTop.x, pillarTop.y); ctx.stroke();
    ctx.font = '800 14px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillStyle = '#c63b2a';
    ctx.fillText('SOS', pillarTop.x, pillarTop.y - 12);
  }
  // Orange survival tent + sled.
  ctx.fillStyle = '#e8641c';
  ctx.beginPath();
  ctx.moveTo(base.x - 40 * s, base.y); ctx.lineTo(base.x, base.y - 31 * s); ctx.lineTo(base.x + 40 * s, base.y);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#8a5a33';
  ctx.fillRect(base.x + 30 * s, base.y - 6 * s, 34 * s, 6 * s);
  // The survivor, waving; rises on the cable while winching.
  const rise = r.phase === 'winching' ? r.winch * 0.85 : 0;
  const personZ = 2 + rise * Math.max(0, G.flight.z - 14);
  const person = projectPoint(cam, r.x + 14, r.y + 8, personZ);
  if (person) {
    const ps = clamp(person.scale * 5.5, 2, 26);
    ctx.strokeStyle = '#173a4d'; ctx.lineWidth = Math.max(1.6, ps * 0.22); ctx.lineCap = 'round';
    ctx.beginPath(); // legs + torso
    ctx.moveTo(person.x, person.y); ctx.lineTo(person.x, person.y - ps * 1.1);
    ctx.moveTo(person.x, person.y); ctx.lineTo(person.x - ps * 0.4, person.y + ps * 0.7);
    ctx.moveTo(person.x, person.y); ctx.lineTo(person.x + ps * 0.4, person.y + ps * 0.7);
    ctx.stroke();
    ctx.strokeStyle = '#d63c2a'; // waving arm in a red parka
    const wave = Math.sin(G.time * 7) * ps * 0.5;
    ctx.beginPath();
    ctx.moveTo(person.x, person.y - ps * 0.95);
    ctx.lineTo(person.x + ps * 0.75, person.y - ps * 1.7 + wave);
    ctx.moveTo(person.x, person.y - ps * 0.95);
    ctx.lineTo(person.x - ps * 0.6, person.y - ps * 0.4);
    ctx.stroke();
    ctx.fillStyle = '#f2c79b';
    ctx.beginPath(); ctx.arc(person.x, person.y - ps * 1.35, ps * 0.34, 0, Math.PI * 2); ctx.fill();
  }
  if (r.phase === 'winching') { // winch cable from the Albatross belly
    const belly = projectPoint(cam, G.flight.x, G.flight.y, G.flight.z - 3);
    if (belly && person) {
      ctx.strokeStyle = 'rgba(30,45,58,0.85)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(belly.x, belly.y); ctx.lineTo(person.x, person.y - 14); ctx.stroke();
    }
  }
  // Pulsing SOS marker ring on the ice.
  ctx.strokeStyle = `rgba(214,60,42,${0.55 + Math.sin(G.time * 4) * 0.3})`;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.ellipse(base.x, base.y, 130 * s, 44 * s, 0, 0, Math.PI * 2);
  ctx.stroke();
}
function drawFallingCrate(ctx, cam, crate) {
  const p = projectPoint(cam, crate.x, crate.y, crate.z);
  if (!p) return;
  const s = clamp(p.scale * 7, 3, 34);
  if (crate.canopy) { // parachute canopy + shroud lines
    ctx.fillStyle = '#e8641c';
    ctx.beginPath();
    ctx.arc(p.x, p.y - s * 1.7, s * 1.25, Math.PI, 0);
    ctx.quadraticCurveTo(p.x, p.y - s * 1.25, p.x - s * 1.25, p.y - s * 1.7);
    ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(p.x, p.y - s * 1.7, s * 0.55, Math.PI, 0); ctx.closePath(); ctx.fill();
    ctx.strokeStyle = 'rgba(40,55,68,0.8)'; ctx.lineWidth = 1.4;
    for (const side of [-1, 0, 1]) {
      ctx.beginPath(); ctx.moveTo(p.x + side * s * 1.15, p.y - s * 1.68); ctx.lineTo(p.x, p.y - s * 0.4); ctx.stroke();
    }
  }
  ctx.fillStyle = '#b07a3f';
  ctx.fillRect(p.x - s * 0.55, p.y - s * 0.45, s * 1.1, s * 0.95);
  ctx.strokeStyle = '#7a5326'; ctx.lineWidth = 2;
  ctx.strokeRect(p.x - s * 0.55, p.y - s * 0.45, s * 1.1, s * 0.95);
  ctx.beginPath();
  ctx.moveTo(p.x - s * 0.55, p.y - s * 0.45); ctx.lineTo(p.x + s * 0.55, p.y + s * 0.5);
  ctx.moveTo(p.x + s * 0.55, p.y - s * 0.45); ctx.lineTo(p.x - s * 0.55, p.y + s * 0.5);
  ctx.stroke();
}
function drawDropSight(ctx, cam, sight, time) {
  const p = projectPoint(cam, sight.x, sight.y, groundHeight(sight.x, sight.y) + 2);
  if (!p) return;
  const r = clamp(p.scale * 30, 12, 64) * (1 + Math.sin(time * 5) * 0.07);
  ctx.strokeStyle = '#ffcf3f'; ctx.lineWidth = 3.5;
  ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - r * 0.7, p.y - r * 0.7); ctx.lineTo(p.x + r * 0.7, p.y + r * 0.7);
  ctx.moveTo(p.x + r * 0.7, p.y - r * 0.7); ctx.lineTo(p.x - r * 0.7, p.y + r * 0.7);
  ctx.stroke();
  ctx.fillStyle = '#173a4d';
  ctx.font = '800 13px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('DROP SIGHT', p.x, p.y - r - 13);
}
function drawParticles(ctx, G, cam) {
  for (const pt of G.particles || []) {
    const p = projectPoint(cam, pt.x, pt.y, pt.z);
    if (!p) continue;
    const r = clamp(p.scale * pt.size, 1, 30);
    ctx.fillStyle = pt.color.replace('A', String(clamp(pt.life / pt.maxLife, 0, 1) * pt.alpha));
    ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill();
  }
}
function drawWeatherOverlay(ctx, G, W, H) {
  if (G.weather === 'storm' && (G.screen === 'flight' || G.shotScene)) {
    // Driving rain, slanted hard by the front's wind, heavier in the band.
    const f = G.flight;
    const density = 0.45 + stormTurbulenceAt(f.x, f.y, f.z) * 0.55;
    ctx.strokeStyle = 'rgba(210,228,242,0.65)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    const drops = Math.floor(240 * density);
    for (let i = 0; i < drops; i++) {
      const seed = hash2(i, Math.floor(G.time * 3.1));
      const x = ((seed * 1.9 + G.time * 0.85) % 1) * (W + 260) - 130;
      const y = ((hash2(i * 3, Math.floor(G.time * 3.1)) + G.time * 1.5) % 1) * H;
      ctx.moveTo(x, y); ctx.lineTo(x - 22, y + 34);
    }
    ctx.stroke();
    // Lightning flash wash over the whole frame.
    const flash = lightningFlashAt(G.time);
    if (flash.brightness > 0.05) {
      ctx.fillStyle = `rgba(220,232,255,${0.20 * flash.brightness})`;
      ctx.fillRect(0, 0, W, H);
    }
  }
  if (G.weather === 'squall' && (G.screen === 'flight' || G.shotScene)) {
    ctx.strokeStyle = 'rgba(255,255,255,0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = 0; i < 130; i++) {
      const seed = hash2(i, Math.floor(G.time * 2.4));
      const x = ((seed * 1.7 + G.time * 0.55) % 1) * (W + 220) - 110;
      const y = ((hash2(i * 3, Math.floor(G.time * 2.4)) + G.time * 0.9) % 1) * H;
      ctx.moveTo(x, y); ctx.lineTo(x - 16, y + 26);
    }
    ctx.stroke();
  }
  if (G.weather === 'fog' && (G.screen === 'flight' || G.shotScene)) {
    const grad = ctx.createRadialGradient(W / 2, H / 2, H * 0.28, W / 2, H / 2, H * 0.85);
    grad.addColorStop(0, 'rgba(240,246,248,0)');
    grad.addColorStop(1, 'rgba(240,246,248,0.55)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }
}
