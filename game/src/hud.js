// hud.js — lit instruments and information: airspeed/altitude tapes, compass
// tape with destination bug, the six-gauge panel, route minimap (stations,
// landmarks, the storm front, the icebreaker), objective and mode cards
// (winch, cargo, slalom, contract, storm turbulence, escort meter, aurora
// KP, beluga photo-survey viewfinder + photo card, glacier calving
// countdown + raft card), warnings, radio
// ticker and the big season chart. The HUD always
// shows altitude, speed and heading, in every view.
import { clamp, lerp, fmtClock, fmtDist, fmtInt, pad3, roundedPanel, drawText, wrapAngleDeg, DEG } from './util.js';
import { STATIONS, stationById, runwayFrame, groundHeight } from './world.js';
import { projectPoint } from './render.js';
import { STORM_FRONT, NAMED_LANDMARKS, auroraActivityAt } from './expeditions.js';
import { SURVEY_PODS, PHOTO_ZONE, photoGrade } from './survey.js';
import { nextCalvingIn, savedCount, calvingStrain, currentSurvivor } from './calving.js';

const INK = '#12303f', PAPER = 'rgba(248,251,252,0.92)', ACCENT = '#e8641c', TEAL = '#14708a';

// A clickable canvas button; registers itself in G.buttons for main.js.
export function drawButton(ctx, G, id, x, y, w, h, label, opts = {}) {
  const hover = G.mouse && G.mouse.x >= x && G.mouse.x <= x + w && G.mouse.y >= y && G.mouse.y <= y + h;
  const fill = opts.disabled ? 'rgba(190,202,210,0.85)' : opts.primary ? (hover ? '#f07a2e' : ACCENT)
    : hover ? 'rgba(255,255,255,0.98)' : PAPER;
  roundedPanel(ctx, x, y, w, h, 10, fill, opts.primary ? '#a8430f' : 'rgba(20,70,95,0.35)');
  drawText(ctx, label, x + w / 2, y + h / 2 + 1, opts.size || 17, opts.primary ? '#ffffff' : opts.disabled ? '#6b7d89' : INK, 'center', 800);
  if (!opts.disabled) G.buttons.push({ id, x, y, w, h, label });
  return hover;
}

function gauge(ctx, x, y, r, value01, label, valueText, color = TEAL, dangerFrom = null) {
  ctx.fillStyle = '#17303f';
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r - 1, 0, Math.PI * 2); ctx.stroke();
  const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
  ctx.strokeStyle = 'rgba(255,255,255,0.28)'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(x, y, r - 8, a0, a1); ctx.stroke();
  if (dangerFrom !== null) {
    ctx.strokeStyle = '#e23b2e';
    ctx.beginPath(); ctx.arc(x, y, r - 8, lerp(a0, a1, dangerFrom), a1); ctx.stroke();
  }
  ctx.strokeStyle = color; ctx.lineWidth = 4.5;
  ctx.beginPath(); ctx.arc(x, y, r - 8, a0, lerp(a0, a1, clamp(value01, 0, 1))); ctx.stroke();
  const na = lerp(a0, a1, clamp(value01, 0, 1));
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + Math.cos(na) * (r - 13), y + Math.sin(na) * (r - 13)); ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.beginPath(); ctx.arc(x, y, 3.4, 0, Math.PI * 2); ctx.fill();
  drawText(ctx, valueText, x, y + r * 0.46, 13, '#ffffff', 'center', 800);
  drawText(ctx, label, x, y + r + 9, 10.5, 'rgba(255,255,255,0.92)', 'center', 700);
}
function artificialHorizon(ctx, x, y, r, pitch, roll) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip();
  ctx.translate(x, y); ctx.rotate(-roll * DEG);
  const py = clamp(pitch, -30, 30) * (r / 26);
  ctx.fillStyle = '#7db9dd'; ctx.fillRect(-r * 1.6, -r * 1.6 + py, r * 3.2, r * 1.6);
  ctx.fillStyle = '#e8f1f5'; ctx.fillRect(-r * 1.6, py, r * 3.2, r * 1.6);
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(-r * 1.6, py); ctx.lineTo(r * 1.6, py); ctx.stroke();
  ctx.restore();
  ctx.strokeStyle = 'rgba(255,255,255,0.3)'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 3.4; ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - r * 0.62, y); ctx.lineTo(x - r * 0.2, y); ctx.lineTo(x, y + r * 0.16);
  ctx.lineTo(x + r * 0.2, y); ctx.lineTo(x + r * 0.62, y);
  ctx.stroke();
  drawText(ctx, 'HORIZON', x, y + r + 9, 10.5, 'rgba(255,255,255,0.92)', 'center', 700);
}

// Bottom instrument panel: six lit gauges + throttle quadrant + flaps.
export function drawInstrumentPanel(ctx, G, W, H) {
  const f = G.flight;
  const panelH = G.cameraMode === 'cockpit' ? 150 : 122;
  const y0 = H - panelH;
  const grad = ctx.createLinearGradient(0, y0, 0, H);
  grad.addColorStop(0, 'rgba(18,42,56,0.88)');
  grad.addColorStop(1, 'rgba(10,28,40,0.94)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, y0, W, panelH);
  ctx.fillStyle = ACCENT;
  ctx.fillRect(0, y0, W, 3);
  const cy = y0 + panelH / 2 - 8;
  const r = panelH * 0.34;
  const slots = 7;
  const xFor = (i) => W / 2 + (i - (slots - 1) / 2) * (r * 2 + 34);
  const knots = f.speed * 1.944;
  gauge(ctx, xFor(0), cy, r, knots / 180, 'AIRSPEED KT', `${Math.round(knots)}`, f.stalled ? '#e23b2e' : '#35c4e8');
  artificialHorizon(ctx, xFor(1), cy, r, f.pitch, f.roll);
  gauge(ctx, xFor(2), cy, r, f.z / 1200, 'ALTITUDE M', `${Math.round(f.z)}`, '#7dd87d');
  gauge(ctx, xFor(3), cy, r, ((f.heading % 360) / 360), 'HEADING', `${pad3(f.heading)}°`, '#ffd23f');
  gauge(ctx, xFor(4), cy, r, 0.5 + clamp(f.vspeed, -12, 12) / 24, 'VERT SPEED', `${f.vspeed >= 0 ? '+' : ''}${f.vspeed.toFixed(1)}`, '#c792ea');
  gauge(ctx, xFor(5), cy, r, f.fuelMax ? f.fuel / f.fuelMax : 0, 'FUEL', `${Math.round(f.fuelMax ? (f.fuel / f.fuelMax) * 100 : 0)}%`,
    f.fuel / Math.max(1, f.fuelMax) < 0.18 ? '#e23b2e' : '#f2b705');
  gauge(ctx, xFor(6), cy, r, f.hull / 100, 'AIRFRAME', `${Math.round(f.hull)}%`, f.hull < 40 ? '#e23b2e' : '#4ecb8f');
  // Throttle quadrant + flaps indicator at the left of the panel.
  const qx = 42, qy = y0 + 18, qh = panelH - 46;
  roundedPanel(ctx, qx - 16, qy - 8, 96, qh + 26, 9, 'rgba(255,255,255,0.08)', 'rgba(255,255,255,0.18)');
  drawText(ctx, 'THROTTLE', qx + 32, qy + 2, 10.5, 'rgba(255,255,255,0.85)', 'center', 700);
  ctx.fillStyle = 'rgba(255,255,255,0.16)';
  ctx.fillRect(qx + 8, qy + 14, 14, qh - 22);
  ctx.fillStyle = f.engineOn ? '#f2b705' : '#e23b2e';
  const th = (qh - 22) * f.throttle;
  ctx.fillRect(qx + 8, qy + 14 + (qh - 22) - th, 14, th);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(qx + 2, qy + 14 + (qh - 22) - th - 3, 26, 6);
  drawText(ctx, `${Math.round(f.throttle * 100)}%`, qx + 52, qy + 30, 15, '#ffffff', 'center', 800);
  drawText(ctx, 'FLAPS', qx + 14, qy + qh - 2, 11.5, 'rgba(255,255,255,0.85)', 'center', 700);
  for (let i = 0; i < 2; i++) {
    ctx.fillStyle = i < f.flaps ? '#7dd87d' : 'rgba(255,255,255,0.22)';
    ctx.beginPath(); ctx.roundRect(qx + 36 + i * 20, qy + qh - 8, 16, 11, 3); ctx.fill();
  }
  // Right side: score, clock, wind.
  const rx = W - 128;
  drawText(ctx, 'SCORE', rx, qy + 4, 10.5, 'rgba(255,255,255,0.8)', 'center', 700);
  drawText(ctx, fmtInt(G.score), rx, qy + 26, 24, '#ffffff', 'center', 800);
  const parText = G.par ? `⏱ ${fmtClock(G.elapsed)} / par ${fmtClock(G.par)}` : `⏱ ${fmtClock(G.elapsed)}`;
  drawText(ctx, parText, rx, qy + 52, 13.5, G.par && G.elapsed > G.par ? '#ff9d8a' : '#bfe3f2', 'center', 700);
  if (G.wind) drawText(ctx, `WIND ${pad3(G.wind.fromDeg)}° ${Math.round(G.wind.speed * 1.944)} kt`, rx, qy + 74, 12.5, '#bfe3f2', 'center', 700);
}

// Top compass tape with destination bug; speed/altitude tapes at the edges.
export function drawCompassAndTapes(ctx, G, W, H) {
  const f = G.flight;
  const tapeW = Math.min(560, W * 0.46), x0 = W / 2 - tapeW / 2, y0 = 14;
  roundedPanel(ctx, x0, y0, tapeW, 40, 9, 'rgba(14,38,52,0.78)', 'rgba(255,255,255,0.22)');
  ctx.save();
  ctx.beginPath(); ctx.rect(x0 + 4, y0 + 3, tapeW - 8, 34); ctx.clip();
  const pxPerDeg = tapeW / 110;
  for (let d = -70; d <= 70; d += 5) {
    const hdg = Math.round((f.heading + d) / 5) * 5;
    const off = wrapAngleDeg(hdg - f.heading);
    const x = W / 2 + off * pxPerDeg;
    const label = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }[((hdg % 360) + 360) % 360];
    ctx.strokeStyle = 'rgba(255,255,255,0.75)'; ctx.lineWidth = label ? 2.4 : 1.2;
    ctx.beginPath(); ctx.moveTo(x, y0 + 26); ctx.lineTo(x, y0 + (label ? 16 : 21)); ctx.stroke();
    if (label) drawText(ctx, label, x, y0 + 10, 13, '#ffffff', 'center', 800);
    else if (hdg % 30 === 0) drawText(ctx, `${(((hdg % 360) + 360) % 360) / 10}`, x, y0 + 10, 11, 'rgba(255,255,255,0.8)', 'center', 700);
  }
  if (G.targetBearing !== null && G.targetBearing !== undefined) {
    const off = wrapAngleDeg(G.targetBearing - f.heading);
    if (Math.abs(off) < 62) {
      const x = W / 2 + off * pxPerDeg;
      ctx.fillStyle = '#ffd23f';
      ctx.beginPath(); ctx.moveTo(x, y0 + 38); ctx.lineTo(x - 7, y0 + 27); ctx.lineTo(x + 7, y0 + 27); ctx.closePath(); ctx.fill();
    }
  }
  ctx.restore();
  ctx.fillStyle = ACCENT;
  ctx.beginPath(); ctx.moveTo(W / 2, y0 + 40); ctx.lineTo(W / 2 - 8, y0 + 52); ctx.lineTo(W / 2 + 8, y0 + 52); ctx.closePath(); ctx.fill();
  roundedPanel(ctx, W / 2 - 44, y0 + 54, 88, 30, 7, 'rgba(14,38,52,0.85)', 'rgba(255,255,255,0.25)');
  drawText(ctx, `${pad3(f.heading)}°`, W / 2, y0 + 70, 19, '#ffffff', 'center', 800);

  // Vertical tapes: airspeed left, altitude right.
  const tape = (x, value, unit, step, fmt, color) => {
    const th = Math.min(300, H * 0.42), ty = H * 0.355;
    roundedPanel(ctx, x, ty, 74, th, 9, 'rgba(14,38,52,0.72)', 'rgba(255,255,255,0.2)');
    ctx.save();
    ctx.beginPath(); ctx.rect(x + 3, ty + 3, 68, th - 6); ctx.clip();
    const pxPer = th / (step * 7);
    const base = Math.round(value / step) * step;
    for (let v = base - step * 4; v <= base + step * 4; v += step) {
      const yy = ty + th / 2 - (v - value) * pxPer;
      ctx.strokeStyle = 'rgba(255,255,255,0.7)'; ctx.lineWidth = 1.6;
      ctx.beginPath(); ctx.moveTo(x + 52, yy); ctx.lineTo(x + 66, yy); ctx.stroke();
      drawText(ctx, fmt(v), x + 26, yy, 13, 'rgba(255,255,255,0.92)', 'center', 700);
    }
    ctx.restore();
    ctx.fillStyle = color;
    ctx.beginPath();
    const cyMid = ty + th / 2;
    ctx.moveTo(x + 74, cyMid); ctx.lineTo(x + 60, cyMid - 9); ctx.lineTo(x + 60, cyMid + 9);
    ctx.closePath(); ctx.fill();
    roundedPanel(ctx, x - 4, ty + th + 8, 82, 34, 7, 'rgba(14,38,52,0.88)', color);
    drawText(ctx, `${fmt(value)} ${unit}`, x + 37, ty + th + 26, 16, '#ffffff', 'center', 800);
  };
  tape(16, f.speed * 1.944, 'KT', 20, (v) => `${Math.round(v)}`, f.stalled ? '#e23b2e' : '#35c4e8');
  tape(W - 90, f.z, 'M', 100, (v) => `${Math.max(0, Math.round(v))}`, '#7dd87d');
  // Radio-altitude callout when low.
  const agl = f.z - groundHeight(f.x, f.y);
  if (!f.onGround && agl < 220) {
    drawText(ctx, `RAD ALT ${Math.max(0, Math.round(agl))} m`, W - 53, H * 0.355 - 22, 13,
      agl < 60 ? '#ffb020' : 'rgba(255,255,255,0.9)', 'center', 800);
  }
}

// Route minimap (top-right): islands, stations, rings, aircraft.
export function drawMinimap(ctx, G, W, H) {
  const size = 196, x0 = W - size - 16, y0 = 66;
  roundedPanel(ctx, x0, y0, size, size, 12, 'rgba(16,74,96,0.88)', 'rgba(255,255,255,0.3)');
  const scale = size / 17800;
  const mx = (wx) => x0 + size / 2 + wx * scale;
  const my = (wy) => y0 + size / 2 - wy * scale;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x0, y0, size, size, 12); ctx.clip();
  for (const st of STATIONS) { // island blobs
    ctx.fillStyle = 'rgba(240,247,250,0.92)';
    ctx.beginPath(); ctx.ellipse(mx(st.x), my(st.y), st.islandR * scale, st.islandR * scale * 0.86, 0.4, 0, Math.PI * 2); ctx.fill();
  }
  // Named landmarks as tiny chart symbols.
  ctx.font = '10px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  for (const mark of NAMED_LANDMARKS) ctx.fillText(mark.icon, mx(mark.x), my(mark.y));
  // The storm front as a bruised band across the chart.
  if (G.mode === 'storm' || G.weather === 'storm') {
    const fh = STORM_FRONT.heading * DEG;
    const rx = Math.cos(fh), ry = -Math.sin(fh);
    ctx.strokeStyle = 'rgba(40,54,78,0.55)';
    ctx.lineWidth = Math.min(17, Math.max(7, STORM_FRONT.halfWidth * 2 * scale));
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(mx(STORM_FRONT.cx - rx * STORM_FRONT.span / 2), my(STORM_FRONT.cy - ry * STORM_FRONT.span / 2));
    ctx.lineTo(mx(STORM_FRONT.cx + rx * STORM_FRONT.span / 2), my(STORM_FRONT.cy + ry * STORM_FRONT.span / 2));
    ctx.stroke();
    ctx.fillStyle = '#ffd23f';
    ctx.font = '800 11px system-ui, sans-serif';
    ctx.fillText('⚡ FRONT', mx(STORM_FRONT.cx), my(STORM_FRONT.cy));
  }
  // The icebreaker, steaming her channel.
  if (G.escort) {
    const ship = G.escort.ship;
    ctx.save();
    ctx.translate(mx(ship.x), my(ship.y)); ctx.rotate(ship.heading * DEG);
    ctx.fillStyle = '#c63b2a';
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -9); ctx.lineTo(4.5, -2); ctx.lineTo(4.5, 8); ctx.lineTo(-4.5, 8); ctx.lineTo(-4.5, -2);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.restore();
    drawText(ctx, 'SISU', mx(ship.x), my(ship.y) - 15, 9.5, '#ffffff', 'center', 800);
  }
  ctx.fillStyle = 'rgba(220,238,248,0.85)'; // glacier cap
  ctx.fillRect(x0, y0, size, size * 0.16);
  if (G.originStation && G.destStation) {
    ctx.strokeStyle = 'rgba(255,210,63,0.85)'; ctx.lineWidth = 2; ctx.setLineDash([6, 5]);
    ctx.beginPath();
    ctx.moveTo(mx(G.originStation.x), my(G.originStation.y));
    ctx.lineTo(mx(G.destStation.x), my(G.destStation.y));
    ctx.stroke(); ctx.setLineDash([]);
  }
  for (const ring of G.rings || []) {
    ctx.fillStyle = ring.passed ? '#4ecb8f' : '#ffd23f';
    ctx.beginPath(); ctx.arc(mx(ring.x), my(ring.y), 3.4, 0, Math.PI * 2); ctx.fill();
  }
  for (const gate of G.gates || []) {
    ctx.fillStyle = gate.passed ? '#4ecb8f' : '#ff8a5c';
    ctx.fillRect(mx(gate.x) - 3, my(gate.y) - 3, 6, 6);
  }
  if (G.rescue && G.rescue.phase !== 'done') {
    ctx.fillStyle = '#ff3b30';
    ctx.beginPath(); ctx.arc(mx(G.rescue.x), my(G.rescue.y), 5 + Math.sin(G.time * 5) * 1.6, 0, Math.PI * 2); ctx.fill();
    drawText(ctx, 'SOS', mx(G.rescue.x), my(G.rescue.y) - 13, 10.5, '#ffffff', 'center', 800);
  }
  if (G.mode === 'survey' && G.survey) {
    SURVEY_PODS.forEach((pod, i) => {
      const done = i < G.survey.photos.length, next = i === G.survey.podIndex;
      ctx.fillStyle = done ? '#2f9e63' : next ? '#ffd23f' : 'rgba(255,255,255,0.75)';
      ctx.beginPath(); ctx.arc(mx(pod.cx), my(pod.cy), next ? 7 : 5, 0, Math.PI * 2); ctx.fill();
      drawText(ctx, done ? '✓' : '🐋', mx(pod.cx), my(pod.cy) + 0.5, 9, '#12303f', 'center', 800);
      drawText(ctx, pod.short, mx(pod.cx), my(pod.cy) - 14, 9.5, '#ffffff', 'center', 800);
    });
  }
  if (G.mode === 'calving' && G.calving) {
    for (const s of G.calving.survivors) {
      ctx.fillStyle = s.saved ? '#2f9e63' : '#ff8a3c';
      ctx.beginPath(); ctx.arc(mx(s.x), my(s.y), 6, 0, Math.PI * 2); ctx.fill();
      drawText(ctx, s.saved ? '✓' : '🧊', mx(s.x), my(s.y) + 0.5, 9, '#ffffff', 'center', 800);
    }
  }
  if (G.mode === 'cargo' && G.cargoTarget) {
    ctx.strokeStyle = '#ffd23f'; ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(mx(G.cargoTarget.x), my(G.cargoTarget.y), 7, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.arc(mx(G.cargoTarget.x), my(G.cargoTarget.y), 2.6, 0, Math.PI * 2); ctx.stroke();
  }
  for (const st of STATIONS) {
    const isDest = G.destStation && st.id === G.destStation.id;
    ctx.fillStyle = isDest ? '#ffd23f' : '#e8641c';
    ctx.beginPath(); ctx.arc(mx(st.x), my(st.y), isDest ? 5 : 3.6, 0, Math.PI * 2); ctx.fill();
    drawText(ctx, st.short, mx(st.x), my(st.y) - 11, 9.5, '#ffffff', 'center', 800);
  }
  // Aircraft arrow.
  const f = G.flight;
  ctx.save();
  ctx.translate(mx(f.x), my(f.y)); ctx.rotate(f.heading * DEG);
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = INK; ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.moveTo(0, -9); ctx.lineTo(6, 7); ctx.lineTo(0, 3.4); ctx.lineTo(-6, 7);
  ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.restore();
  ctx.restore();
  drawText(ctx, 'N ↑', x0 + size - 24, y0 + 15, 12, '#ffffff', 'center', 800);
  drawText(ctx, 'HALCYON CHART', x0 + 58, y0 + 15, 10.5, 'rgba(255,255,255,0.85)', 'center', 700);
}

// Objective card (top-left) + ring/gate pips + mode-specific card.
export function drawObjectiveCard(ctx, G, W, H) {
  const x = 16, y = 66, w = 308;
  const lines = G.objectiveLines || [];
  const h = 64 + lines.length * 21 + (G.rings || G.gates ? 26 : 0);
  roundedPanel(ctx, x, y, w, h, 12, PAPER, 'rgba(20,70,95,0.3)');
  ctx.fillStyle = ACCENT;
  ctx.beginPath(); ctx.roundRect(x, y, w, 34, [12, 12, 0, 0]); ctx.fill();
  const titleText = G.objectiveTitle || 'SORTIE';
  ctx.font = '800 15.5px system-ui, sans-serif';
  const titleW = ctx.measureText(titleText).width;
  const titleSize = titleW > w - 150 ? 12 : titleW > w - 128 ? 13.5 : 15.5;
  drawText(ctx, titleText, x + 14, y + 18, titleSize, '#ffffff', 'left', 800);
  ctx.font = `800 ${titleSize}px system-ui, sans-serif`;
  if (G.weatherLabel && ctx.measureText(titleText).width < w - 150)
    drawText(ctx, G.weatherLabel, x + w - 12, y + 18, 13, '#ffe2cf', 'right', 700);
  lines.forEach((line, i) => drawText(ctx, line, x + 14, y + 52 + i * 21, 14.5, INK, 'left', 600));
  const items = G.rings || G.gates;
  if (items) {
    const idx = G.rings ? G.ringIndex : G.gateIndex;
    items.forEach((item, i) => {
      const px = x + 18 + i * 26, py = y + h - 15;
      ctx.fillStyle = item.passed ? '#2f9e63' : i === idx ? '#f2b705' : 'rgba(20,70,95,0.22)';
      ctx.beginPath(); ctx.arc(px, py, 8.5, 0, Math.PI * 2); ctx.fill();
      drawText(ctx, item.passed ? '✓' : `${i + 1}`, px, py + 0.5, 10.5, '#ffffff', 'center', 800);
    });
    if (G.chain > 1) drawText(ctx, `CHAIN ×${G.chain}`, x + w - 14, y + h - 15, 13, ACCENT, 'right', 800);
  }
  return y + h;
}

// Mode cards under the objective card: winch meter, cargo sight, gate splits.
export function drawModeCard(ctx, G, W, H, topY) {
  const x = 16, w = 308;
  if (G.mode === 'rescue' && G.rescue && G.rescue.phase !== 'done') {
    const r = G.rescue, f = G.flight;
    const h = 108;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(255,244,230,0.95)', 'rgba(198,80,30,0.5)');
    drawText(ctx, '🪝 WINCH RESCUE', x + 14, topY + 30, 15, '#a8430f', 'left', 800);
    const dist = Math.hypot(f.x - r.x, f.y - r.y);
    drawText(ctx, `Survivor ${fmtDist(dist)} · ${r.name}`, x + 14, topY + 54, 13.5, INK, 'left', 600);
    // Condition chips: LOW / SLOW / OVERHEAD.
    const chips = [
      ['LOW 40–220m', f.z - groundHeight(f.x, f.y) >= 40 && f.z - groundHeight(f.x, f.y) <= 220],
      ['SLOW <105kt', f.speed * 1.944 < 105],
      ['OVERHEAD', dist < 260],
    ];
    chips.forEach(([label, ok], i) => {
      const cx = x + 14 + i * 98;
      roundedPanel(ctx, cx, topY + 66, 92, 22, 7, ok ? '#2f9e63' : 'rgba(20,70,95,0.16)', null);
      drawText(ctx, `${ok ? '✓' : '·'} ${label}`, cx + 46, topY + 78, 10.5, ok ? '#ffffff' : INK, 'center', 800);
    });
    ctx.fillStyle = 'rgba(20,70,95,0.16)';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 94, w - 28, 12, 6); ctx.fill();
    ctx.fillStyle = ACCENT;
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 94, (w - 28) * clamp(r.winch, 0, 1), 12, 6); ctx.fill();
    return topY + 10 + h;
  }
  if (G.mode === 'cargo') {
    const h = 96;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(255,244,230,0.95)', 'rgba(198,80,30,0.5)');
    drawText(ctx, '📦 CARGO DROP', x + 14, topY + 30, 15, '#a8430f', 'left', 800);
    drawText(ctx, `Crates left ${G.cratesLeft} · best ${G.bestCrate !== null ? `${Math.round(G.bestCrate)} m` : '—'}`,
      x + 14, topY + 54, 14, INK, 'left', 600);
    const sightDist = G.dropSight && G.cargoTarget
      ? Math.hypot(G.dropSight.x - G.cargoTarget.x, G.dropSight.y - G.cargoTarget.y) : null;
    const cue = G.cratesLeft === 0 ? 'Hold empty — land at Port Halcyon'
      : sightDist !== null && sightDist < 90 ? '✕ SIGHT ON TARGET — DROP! (X)'
      : sightDist !== null ? `Sight ${fmtDist(sightDist)} from bullseye` : 'Line up the ✕ sight';
    drawText(ctx, cue, x + 14, topY + 80, 14.5, sightDist !== null && sightDist < 90 && G.cratesLeft > 0 ? '#2f9e63' : INK, 'left', 800);
    return topY + 10 + h;
  }
  if (G.mode === 'slalom' && G.lastSplit) {
    const h = 74;
    roundedPanel(ctx, x, topY + 10, w, h, 12, PAPER, 'rgba(20,70,95,0.3)');
    drawText(ctx, '🏁 GATE SPLIT', x + 14, topY + 30, 15, INK, 'left', 800);
    const ahead = G.lastSplit.delta <= 0;
    drawText(ctx, `Gate ${G.lastSplit.gate} · ${fmtClock(G.lastSplit.time)}  (${ahead ? '−' : '+'}${Math.abs(G.lastSplit.delta).toFixed(1)}s vs par pace)`,
      x + 14, topY + 56, 14.5, ahead ? '#2f9e63' : '#c63b2a', 'left', 800);
    return topY + 10 + h;
  }
  if (G.mode === 'storm') {
    const h = 104;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(24,36,54,0.94)', 'rgba(255,210,63,0.65)');
    drawText(ctx, '⚡ STORM-FRONT CROSSING', x + 14, topY + 30, 15, '#ffd23f', 'left', 800);
    const turb = G.turbulence || 0;
    const label = turb > 0.66 ? 'SEVERE!' : turb > 0.3 ? 'MODERATE' : turb > 0.05 ? 'LIGHT' : 'CLEAR AIR';
    drawText(ctx, `Turbulence ${Math.round(turb * 100)}% · ${label}`, x + 14, topY + 55, 13.5, '#eaf6fb', 'left', 700);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 66, w - 28, 13, 6); ctx.fill();
    ctx.fillStyle = turb > 0.66 ? '#e23b2e' : turb > 0.3 ? '#f2b705' : '#4ecb8f';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 66, (w - 28) * clamp(turb, 0, 1), 13, 6); ctx.fill();
    drawText(ctx, G.stormCrossed ? '✓ Front crossed — Southlight strip ahead' : 'Thread the rings through the black wall',
      x + 14, topY + 94, 12.5, '#bfe3f2', 'left', 600);
    return topY + 10 + h;
  }
  if (G.mode === 'escort' && G.escort) {
    const e = G.escort, h = 118;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(255,244,230,0.95)', 'rgba(198,80,30,0.5)');
    drawText(ctx, '🚢 ICEBREAKER SISU', x + 14, topY + 30, 15, '#a8430f', 'left', 800);
    drawText(ctx, e.phase === 'return'
      ? 'Escort complete — land at Port Halcyon'
      : `Sisu ${fmtDist(e.distToShip || 0)} · ${e.inBubble ? '✓ IN THE BUBBLE' : 'hold station off her bow'}`,
      x + 14, topY + 55, 13.5, INK, 'left', 700);
    const chips = [
      ['NEAR <720m', (e.distToShip || 9999) < 720],
      ['LOW 35–330m', G.flight.z >= 35 && G.flight.z <= 330],
      ['AIRBORNE', !G.flight.onGround],
    ];
    chips.forEach(([chipLabel, ok], i) => {
      const cx = x + 14 + i * 98;
      roundedPanel(ctx, cx, topY + 66, 92, 22, 7, ok ? '#2f9e63' : 'rgba(20,70,95,0.16)', null);
      drawText(ctx, `${ok ? '✓' : '·'} ${chipLabel}`, cx + 46, topY + 78, 10, ok ? '#ffffff' : INK, 'center', 800);
    });
    ctx.fillStyle = 'rgba(20,70,95,0.16)';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 96, w - 28, 12, 6); ctx.fill();
    ctx.fillStyle = '#1f8a9e';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 96, (w - 28) * clamp(e.meter, 0, 1), 12, 6); ctx.fill();
    drawText(ctx, `ESCORT ${Math.round(e.meter * 100)}%`, x + w - 14, topY + 30, 12.5, '#14708a', 'right', 800);
    return topY + 10 + h;
  }
  if (G.mode === 'aurora') {
    const h = 92;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(10,24,48,0.94)', 'rgba(90,240,190,0.6)');
    drawText(ctx, '🌌 AURORA NIGHT LEG', x + 14, topY + 30, 15, '#7dffc8', 'left', 800);
    const kp = auroraActivityAt(G.time);
    drawText(ctx, `Aurora KP ${kp.toFixed(1)} · ${kp > 6.5 ? 'sky is dancing!' : kp > 4.5 ? 'bright ribbons' : 'gentle glow'}`,
      x + 14, topY + 55, 13.5, '#eaf6fb', 'left', 700);
    ctx.fillStyle = 'rgba(255,255,255,0.16)';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 66, w - 28, 11, 6); ctx.fill();
    const kpGrad = ctx.createLinearGradient(x + 14, 0, x + w - 14, 0);
    kpGrad.addColorStop(0, '#2f9e63'); kpGrad.addColorStop(0.6, '#7dffc8'); kpGrad.addColorStop(1, '#c792ea');
    ctx.fillStyle = kpGrad;
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 66, (w - 28) * clamp(kp / 9, 0, 1), 11, 6); ctx.fill();
    return topY + 10 + h;
  }
  if (G.mode === 'survey' && G.survey) {
    const s = G.survey, h = 122;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(232,248,252,0.96)', 'rgba(20,112,138,0.55)');
    drawText(ctx, '📸 PHOTO SURVEY', x + 14, topY + 30, 15, '#0d5a73', 'left', 800);
    drawText(ctx, `PHOTOS ${s.photos.length}/3`, x + w - 14, topY + 30, 13, '#0d5a73', 'right', 800);
    const pod = SURVEY_PODS[s.podIndex];
    drawText(ctx, pod ? `${pod.short} · ${pod.name} · ${fmtDist(s.dist === Infinity ? 0 : s.dist)}`
      : 'All pods photographed — land the film home',
      x + 14, topY + 54, 13.5, INK, 'left', 700);
    const f = G.flight;
    const chips = [
      [`NEAR <${PHOTO_ZONE.maxDist}m`, s.dist < PHOTO_ZONE.maxDist],
      [`LOW ${PHOTO_ZONE.minAlt}–${PHOTO_ZONE.maxAlt}m`, f.z >= PHOTO_ZONE.minAlt && f.z <= PHOTO_ZONE.maxAlt],
      [`SLOW <${PHOTO_ZONE.maxKnots}kt`, f.speed * 1.944 < PHOTO_ZONE.maxKnots],
    ];
    chips.forEach(([chipLabel, ok], i) => {
      const cx = x + 14 + i * 98;
      roundedPanel(ctx, cx, topY + 66, 92, 22, 7, ok ? '#2f9e63' : 'rgba(20,70,95,0.16)', null);
      drawText(ctx, `${ok ? '✓' : '·'} ${chipLabel}`, cx + 46, topY + 78, 10, ok ? '#ffffff' : INK, 'center', 800);
    });
    ctx.fillStyle = 'rgba(20,70,95,0.16)';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 96, w - 28, 12, 6); ctx.fill();
    ctx.fillStyle = '#14708a';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 96, (w - 28) * clamp(s.meter, 0, 1), 12, 6); ctx.fill();
    drawText(ctx, s.inZone ? `TRACKING… ${Math.round(s.meter * 100)}%`
      : s.photos.length ? `Last photo ${s.photos[s.photos.length - 1].score} · ${photoGrade(s.photos[s.photos.length - 1].score)}`
      : 'Hold the pod in frame to shoot',
      x + 14, topY + 118, 11.5, '#0d5a73', 'left', 700);
    return topY + 10 + h;
  }
  if (G.mode === 'calving' && G.calving) {
    const c = G.calving, h = 122;
    const strain = calvingStrain(c);
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(232,248,252,0.96)', 'rgba(198,80,30,0.55)');
    drawText(ctx, '🧊 CALVING RESCUE', x + 14, topY + 30, 15, '#a8430f', 'left', 800);
    drawText(ctx, `${savedCount(c)}/3 RAFTED · ${c.raftsLeft} LEFT`, x + w - 14, topY + 30, 12.5, '#0d5a73', 'right', 800);
    const swimmer = currentSurvivor(c);
    drawText(ctx, swimmer
      ? `${swimmer.short} drifting ${fmtDist(Math.hypot(G.flight.x - swimmer.x, G.flight.y - swimmer.y))} · lead the ✕ sight, drop X`
      : 'All rafted — land at Port Halcyon',
      x + 14, topY + 54, 13, INK, 'left', 700);
    const chips = c.survivors.map((s) => [`${s.saved ? '✓' : '○'} ${s.short}`, s.saved]);
    chips.forEach(([chipLabel, ok], i) => {
      const cx = x + 14 + i * 98;
      roundedPanel(ctx, cx, topY + 66, 92, 22, 7, ok ? '#2f9e63' : 'rgba(232,100,28,0.85)', null);
      drawText(ctx, chipLabel, cx + 46, topY + 78, 10.5, '#ffffff', 'center', 800);
    });
    ctx.fillStyle = 'rgba(20,70,95,0.16)';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 96, w - 28, 12, 6); ctx.fill();
    ctx.fillStyle = strain > 0.75 ? '#e23b2e' : strain > 0.35 ? '#f2b705' : '#1f8a9e';
    ctx.beginPath(); ctx.roundRect(x + 14, topY + 96, (w - 28) * strain, 12, 6); ctx.fill();
    drawText(ctx, strain > 0.75 ? `⚠ FRONT CRACKING — CALVING IN ${Math.ceil(nextCalvingIn(c))}s!`
      : `Next calving in ${Math.ceil(nextCalvingIn(c))}s · wave shoves swimmers south`,
      x + 14, topY + 118, 11.5, strain > 0.75 ? '#c63b2a' : '#0d5a73', 'left', 800);
    return topY + 10 + h;
  }
  if (G.contract && !G.contract.done) {
    const c = G.contract, h = 84;
    roundedPanel(ctx, x, topY + 10, w, h, 12, 'rgba(255,244,230,0.95)', 'rgba(198,80,30,0.5)');
    drawText(ctx, `📋 ${c.kind.toUpperCase()} CONTRACT · cr ${c.pay}`, x + 14, topY + 30, 14.5, '#a8430f', 'left', 800);
    drawText(ctx, `${c.item} → ${stationById(c.to).name}`, x + 14, topY + 54, 13.5, INK, 'left', 600);
    drawText(ctx, c.condition, x + 14, topY + 74, 12.5, '#6b4a2a', 'left', 600);
    return topY + 10 + h;
  }
  return topY;
}

// Centre-screen warnings + target arrow + radio ticker.
export function drawWarningsAndTicker(ctx, G, W, H) {
  const f = G.flight;
  const warnings = [];
  if (f.stalled) warnings.push(['⚠ STALL — nose down, add power', '#e23b2e']);
  const agl = f.z - groundHeight(f.x, f.y);
  if (!f.onGround && agl < 90 && f.vspeed < -4) warnings.push(['⚠ PULL UP', '#e23b2e']);
  if (!f.engineOn && !f.onGround) warnings.push(['⛽ ENGINE OUT — glide to the ice', '#e8641c']);
  else if (f.fuel / Math.max(1, f.fuelMax) < 0.15 && !f.onGround) warnings.push(['⛽ LOW FUEL', '#e8641c']);
  if (f.hull < 35) warnings.push(['🛠 AIRFRAME CRITICAL', '#e23b2e']);
  warnings.slice(0, 2).forEach(([text, color], i) => {
    if ((G.time * 2) % 1 < 0.72 || i > 0) {
      const w = ctx.measureText(text).width + 190;
      roundedPanel(ctx, W / 2 - w / 2, 118 + i * 44, w, 38, 9, 'rgba(255,255,255,0.94)', color);
      drawText(ctx, text, W / 2, 138 + i * 44, 17, color, 'center', 800);
    }
  });
  // Target arrow at screen edge when the objective is off-view.
  if (G.targetPoint && G.cam) {
    const p = projectPoint(G.cam, G.targetPoint.x, G.targetPoint.y, G.targetPoint.z);
    const off = !p || p.x < 60 || p.x > W - 60 || p.y < 70 || p.y > H - 170;
    if (off) {
      const rel = wrapAngleDeg((G.targetBearing ?? f.heading) - f.heading);
      const ax = clamp(W / 2 + Math.sin(rel * DEG) * W * 0.36, 90, W - 90);
      const ay = 168;
      ctx.save();
      ctx.translate(ax, ay); ctx.rotate(rel * DEG);
      ctx.fillStyle = '#ffd23f';
      ctx.strokeStyle = INK; ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, -20); ctx.lineTo(13, 12); ctx.lineTo(0, 5); ctx.lineTo(-13, 12);
      ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.restore();
      if (G.targetDistance !== undefined)
        drawText(ctx, fmtDist(G.targetDistance), ax, ay + 30, 14, '#ffffff', 'center', 800);
    } else if (G.targetDistance !== undefined) {
      drawText(ctx, fmtDist(G.targetDistance), p.x, p.y - 34, 14, '#ffffff', 'center', 800);
    }
  }
  // Radio ticker above the instrument panel.
  if (G.radio && G.time < G.radio.until) {
    const panelH = G.cameraMode === 'cockpit' ? 150 : 122;
    const text = `📻 ${G.radio.text}`;
    ctx.font = '600 15px system-ui, sans-serif';
    const w = Math.min(W - 40, ctx.measureText(text).width + 36);
    roundedPanel(ctx, W / 2 - w / 2, H - panelH - 46, w, 34, 9, 'rgba(14,38,52,0.82)', 'rgba(255,255,255,0.25)');
    drawText(ctx, text, W / 2, H - panelH - 28, 15, '#eaf6fb', 'center', 600);
  }
  // Achievement toast, top-centre under the compass.
  if (G.toast && G.time < G.toast.until) {
    const w = 430;
    roundedPanel(ctx, W / 2 - w / 2, H - 252, w, 58, 12, 'rgba(255,250,230,0.97)', '#f2b705');
    drawText(ctx, `🏆 ${G.toast.title}`, W / 2, H - 236, 17, '#8a5a00', 'center', 800);
    drawText(ctx, G.toast.desc, W / 2, H - 213, 13.5, INK, 'center', 600);
  }
}

// 📸 Survey camera viewfinder: big corner brackets + framing readout around
// the aircraft, green while the pod is in the photo zone, plus the shutter
// flash and the just-taken photograph card.
export function drawSurveyViewfinder(ctx, G, W, H) {
  if (G.mode !== 'survey' || !G.survey) return;
  const s = G.survey;
  const vw = Math.min(560, W * 0.46), vh = vw * 0.58;
  const vx = W / 2 - vw / 2, vy = H * 0.44 - vh / 2, arm = 46;
  const col = s.inZone ? '#2f9e63' : 'rgba(255,255,255,0.92)';
  ctx.strokeStyle = col; ctx.lineWidth = 5; ctx.lineCap = 'round';
  for (const [cx, cy, dx, dy] of [[vx, vy, 1, 1], [vx + vw, vy, -1, 1], [vx, vy + vh, 1, -1], [vx + vw, vy + vh, -1, -1]]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * arm, cy); ctx.lineTo(cx, cy); ctx.lineTo(cx, cy + dy * arm);
    ctx.stroke();
  }
  ctx.fillStyle = s.inZone ? '#e23b2e' : 'rgba(255,255,255,0.85)';
  ctx.beginPath(); ctx.arc(vx + 22, vy + 22, 7, 0, Math.PI * 2); ctx.fill();
  roundedPanel(ctx, vx + 34, vy + 8, 168, 30, 8, 'rgba(13,90,115,0.88)', null);
  drawText(ctx, s.inZone ? '● TRACKING POD' : '○ CAMERA READY', vx + 46, vy + 24, 14.5, '#ffffff', 'left', 800);
  const pod = SURVEY_PODS[s.podIndex];
  const caption = pod ? `🐋 ${pod.short} · ${pod.name.toUpperCase()}` : '🐋 ALL PODS PHOTOGRAPHED';
  ctx.font = '800 16px system-ui, sans-serif';
  const capW = ctx.measureText(caption).width + 32;
  roundedPanel(ctx, W / 2 - capW / 2, vy + vh + 8, capW, 32, 9, 'rgba(13,90,115,0.90)', null);
  drawText(ctx, caption, W / 2, vy + vh + 25, 16, '#ffffff', 'center', 800);
  if (G.time < s.flashUntil) { // shutter flash
    ctx.fillStyle = `rgba(255,255,255,${clamp((s.flashUntil - G.time) * 0.9, 0, 0.5)})`;
    ctx.fillRect(0, 0, W, H);
  }
  const last = s.photos[s.photos.length - 1];
  if (last && G.time < s.flashUntil + 3.2) { // the print, bottom-right of frame
    const pw = 168, ph = 118, px = vx - 26, py = vy + vh - ph + 52;
    roundedPanel(ctx, px, py, pw, ph, 8, '#ffffff', 'rgba(20,70,95,0.4)');
    const grad = ctx.createLinearGradient(px, py, px, py + ph - 34);
    grad.addColorStop(0, '#a8d8f0'); grad.addColorStop(0.55, '#1b8aa8'); grad.addColorStop(1, '#14708a');
    ctx.fillStyle = grad; ctx.fillRect(px + 8, py + 8, pw - 16, ph - 42);
    drawText(ctx, '🐋🐋🐋', px + pw / 2, py + 44, 26, '#ffffff', 'center', 800);
    drawText(ctx, `${last.score} · ${photoGrade(last.score)}`, px + pw / 2, py + ph - 16, 13, INK, 'center', 800);
  }
}

// The big season chart: archipelago, routes, station cards' pins.
export function drawChart(ctx, G, x0, y0, size) {
  roundedPanel(ctx, x0, y0, size, size, 16, '#166b87', 'rgba(255,255,255,0.4)');
  const scale = size / 16500;
  const mx = (wx) => x0 + size / 2 + wx * scale;
  const my = (wy) => y0 + size / 2 - wy * scale;
  ctx.save();
  ctx.beginPath(); ctx.roundRect(x0, y0, size, size, 16); ctx.clip();
  const seaGrad = ctx.createLinearGradient(x0, y0, x0, y0 + size);
  seaGrad.addColorStop(0, '#1b7f9e'); seaGrad.addColorStop(1, '#125d7c');
  ctx.fillStyle = seaGrad; ctx.fillRect(x0, y0, size, size);
  ctx.fillStyle = 'rgba(224,240,248,0.95)'; // glacier
  ctx.beginPath();
  ctx.moveTo(x0, y0 + size * 0.14);
  for (let i = 0; i <= 12; i++) ctx.lineTo(x0 + (size * i) / 12, y0 + size * (0.10 + 0.05 * Math.sin(i * 1.7)));
  ctx.lineTo(x0 + size, y0); ctx.lineTo(x0, y0); ctx.closePath(); ctx.fill();
  drawText(ctx, 'THE GLACIER', x0 + size / 2, y0 + size * 0.055, 13, '#4a7d96', 'center', 800);
  for (const st of STATIONS) {
    ctx.fillStyle = '#f2f7fa';
    ctx.beginPath(); ctx.ellipse(mx(st.x), my(st.y), st.islandR * scale, st.islandR * scale * 0.86, 0.4, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = 'rgba(120,160,180,0.6)'; ctx.lineWidth = 1.6; ctx.stroke();
    const f = runwayFrame(st); // runway tick
    ctx.strokeStyle = '#e8641c'; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(mx(f.cx - f.fx * 380), my(f.cy - f.fy * 380));
    ctx.lineTo(mx(f.cx + f.fx * 380), my(f.cy + f.fy * 380));
    ctx.stroke();
  }
  // Campaign route polyline with completed legs in green.
  const routeIds = ['halcyon', 'kittiwake', 'sastrugi', 'beluga', 'aurora', 'southlight', 'halcyon'];
  for (let i = 0; i < routeIds.length - 1; i++) {
    const a = stationById(routeIds[i]), b = stationById(routeIds[i + 1]);
    const done = G.save && G.save.legs[i] && G.save.legs[i].stars > 0;
    ctx.strokeStyle = done ? 'rgba(90,220,150,0.95)' : 'rgba(255,210,63,0.8)';
    ctx.lineWidth = 2.6; ctx.setLineDash([8, 6]);
    ctx.beginPath(); ctx.moveTo(mx(a.x), my(a.y)); ctx.lineTo(mx(b.x), my(b.y)); ctx.stroke();
    ctx.setLineDash([]);
    const midX = (mx(a.x) + mx(b.x)) / 2, midY = (my(a.y) + my(b.y)) / 2;
    ctx.fillStyle = done ? '#2f9e63' : '#f2b705';
    ctx.beginPath(); ctx.arc(midX, midY, 11, 0, Math.PI * 2); ctx.fill();
    drawText(ctx, done ? '✓' : `${i + 1}`, midX, midY + 0.5, 12, '#ffffff', 'center', 800);
  }
  for (const st of STATIONS) {
    ctx.fillStyle = '#c63b2a';
    ctx.beginPath(); ctx.arc(mx(st.x), my(st.y), 6, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(mx(st.x), my(st.y), 2.6, 0, Math.PI * 2); ctx.fill();
    drawText(ctx, st.name, mx(st.x), my(st.y) - 17, 13, '#12303f', 'center', 800);
    drawText(ctx, st.note, mx(st.x), my(st.y) + 19, 10.5, 'rgba(18,48,63,0.75)', 'center', 600);
  }
  ctx.restore();
  drawText(ctx, 'N ↑', x0 + size - 34, y0 + 24, 15, '#ffffff', 'center', 800);
}
export { INK, PAPER, ACCENT, TEAL };
