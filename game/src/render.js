// render.js — bright midday arctic, drawn on canvas 2D with a hand-rolled
// perspective projector: snow-island terrain mesh, teal sea, icebergs,
// red-roof research stations, a striped lighthouse, glowing target rings,
// ice runways with approach lights, and the orange-and-white Albatross big
// in frame. Everything is procedural; there are no image assets.
import { clamp, lerp, mixRgb, shadeRgb, cssRgb, hexRgb, hash2, valueNoise, DEG } from './util.js';
import {
  STATIONS, BUILDINGS, ICEBERGS, ICE_FLOES, PRESSURE_RIDGES, CLOUDS,
  terrainHeight, groundHeight, runwayFrame, RUNWAY_LENGTH, RUNWAY_WIDTH, RUNWAY_ELEV,
} from './world.js';
import { WEATHERS } from './modes.js';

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
};
function drawSky(ctx, G, cam) {
  const sky = SKIES[G.weather] || SKIES.clear;
  const grad = ctx.createLinearGradient(0, 0, 0, cam.H * 0.72);
  grad.addColorStop(0, cssRgb(sky.top));
  grad.addColorStop(0.55, cssRgb(sky.mid));
  grad.addColorStop(1, cssRgb(sky.horizon));
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, cam.W, cam.H);
  // Sun: high and bright, fixed in the south-east sky.
  const sunDir = { x: cam.x + Math.sin(140 * DEG) * 9000, y: cam.y + Math.cos(140 * DEG) * 9000, z: cam.z + 5200 };
  const sun = projectPoint(cam, sunDir.x, sunDir.y, sunDir.z);
  if (sun && G.weather !== 'fog') {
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
    const col = fogT > 0 ? mixRgb(q.color, fog, fogT * fogT * 0.92) : q.color;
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
function drawPolygons(ctx, cam, polys, fogColor, viewR) {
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
    const col = fogT > 0 ? mixRgb(poly.color, fogColor, fogT * fogT * 0.92) : poly.color;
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
  drawPolygons(ctx, cam, polys, weather.fog, viewR);

  // Approach + edge lights, windsocks, masts, domes: small bright details.
  drawAirfieldLights(ctx, G, cam);
  drawClouds(ctx, G, cam);
  drawTrafficAndBirds(ctx, G, cam);

  // Objective geometry.
  if (G.rings) G.rings.forEach((ring, i) => {
    drawRing(ctx, cam, ring, ring.passed ? 'passed' : i === G.ringIndex ? 'next' : 'todo', G.time);
  });
  if (G.gates) G.gates.forEach((gate, i) => {
    drawGate(ctx, cam, gate, gate.passed ? 'passed' : i === G.gateIndex ? 'next' : 'todo', G.time);
  });
  if (G.rescue && G.rescue.phase !== 'done') drawSurvivor(ctx, G, cam);
  if (G.cargoCrates) for (const crate of G.cargoCrates) drawFallingCrate(ctx, cam, crate);
  if (G.dropSight && G.mode === 'cargo') drawDropSight(ctx, cam, G.dropSight, G.time);
  drawParticles(ctx, G, cam);

  if (G.screen === 'flight' || G.shotScene) drawAircraft(ctx, G, W, H);
  drawWeatherOverlay(ctx, G, W, H);
  return cam;
}

function drawAirfieldLights(ctx, G, cam) {
  for (const st of STATIONS) {
    const f = runwayFrame(st);
    if (Math.hypot(f.cx - cam.x, f.cy - cam.y) > 6500) continue;
    const at = (along, lateral, z = RUNWAY_ELEV + 2) => projectPoint(cam,
      f.cx + f.fx * along + f.rx * lateral, f.cy + f.fy * along + f.ry * lateral, z);
    const hl = RUNWAY_LENGTH / 2, hw = RUNWAY_WIDTH / 2;
    for (let i = 0; i <= 10; i++) {
      const along = -hl + (i / 10) * RUNWAY_LENGTH;
      for (const side of [-1, 1]) {
        const p = at(along, side * (hw + 7));
        if (!p) continue;
        ctx.fillStyle = '#ffb020';
        ctx.beginPath(); ctx.arc(p.x, p.y, clamp(p.scale * 1.5, 1.2, 4.5), 0, Math.PI * 2); ctx.fill();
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
  if (G.weather === 'fog') return;
  const alpha = G.weather === 'squall' ? 0.42 : 0.6;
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
