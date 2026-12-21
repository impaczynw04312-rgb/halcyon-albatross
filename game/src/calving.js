// calving.js — 🧊 Glacier Calving Rescue: the northern glacier front is
// shedding bergs. Every WAVE_PERIOD seconds a house-sized block calves off
// the ice wall at Glacier Gate and the swell races south, shoving three
// researchers in the water further from the front and scattering the brash
// ice. They drift with the current between waves, so a raft dropped where a
// survivor *was* lands empty water: lead the drift, put the predicted-impact
// sight ahead of them, and drop orange life rafts under canopy (X / click).
// Six rafts aboard, three survivors; raft them all, then land at Port
// Halcyon. Pure data + stepper; main.js runs the sortie, hud.js draws the
// calving card, render.js paints the ice wall, the falling berg, the wave
// rings and the survivors.
import { clamp, dist2d } from './util.js';

export const CALVING_PAR = 420;
// The calving front: a point on the glacier wall at Glacier Gate. Waves and
// the falling berg radiate from here; the wall itself spans the north.
export const CALVING_FRONT = { x: 400, y: 5180 };
export const WAVE_PERIOD = 40; // seconds between calvings
export const WAVE_SPEED = 92; // m/s, swell racing south off the front
export const RAFTS_ABOARD = 6;
export const RAFT_SAVE_RADIUS = 95; // raft landing this close counts

const SURVIVOR_SPOTS = [
  { name: 'Dr. Ines Halvorsen', short: 'INES', x: 120, y: 4420 },
  { name: 'Tomas Reyes', short: 'TOMAS', x: 680, y: 4660 },
  { name: 'Pippa Nansen', short: 'PIPPA', x: 1120, y: 4380 },
];

export function createCalving() {
  return {
    survivors: SURVIVOR_SPOTS.map((s, i) => ({
      ...s, vx: 0, vy: 0, saved: false, bobPhase: i * 2.1, raftDist: null,
    })),
    rafts: [], raftsLeft: RAFTS_ABOARD,
    waveAge: WAVE_PERIOD - 14, // first calving 14 s in, then every period
    calvings: 0, bestRaft: null,
  };
}
export const currentSurvivor = (cal) =>
  cal ? cal.survivors.find((s) => !s.saved) || null : null;
export const savedCount = (cal) => cal.survivors.filter((s) => s.saved).length;
export const calvingDone = (cal) =>
  savedCount(cal) >= cal.survivors.length
  || (cal.raftsLeft === 0 && cal.rafts.every((r) => r.landed));
// Seconds until the next berg falls (the HUD countdown).
export const nextCalvingIn = (cal) => Math.max(0, WAVE_PERIOD - cal.waveAge);
// Wavefront radius right now; Infinity once the swell has run out.
export const waveRadius = (cal) =>
  cal.waveAge < 19 ? cal.waveAge * WAVE_SPEED : Infinity;
// How hard the front is about to fall, 0..1 — cracks widen in the last 6 s.
export const calvingStrain = (cal) =>
  clamp(1 - nextCalvingIn(cal) / 6, 0, 1);

export function dropRaft(cal, flight) {
  if (!cal || cal.raftsLeft <= 0 || flight.onGround) return false;
  const h = flight.heading * Math.PI / 180;
  cal.rafts.push({
    x: flight.x, y: flight.y, z: flight.z - 4,
    vx: Math.sin(h) * flight.speed, vy: Math.cos(h) * flight.speed,
    vz: flight.vspeed, canopy: false, landed: false, age: 0,
  });
  cal.raftsLeft--;
  return true;
}

// Advance the wave clock, survivor drift and falling rafts. Returns events:
// { type:'calving' } when a berg falls, { type:'raft-saved', survivor, dist,
// points } when a raft lands beside a survivor, { type:'raft-missed', dist }
// when one lands in empty water.
export function stepCalving(cal, dt, wind) {
  const events = [];
  cal.waveAge += dt;
  if (cal.waveAge >= WAVE_PERIOD) {
    cal.waveAge -= WAVE_PERIOD;
    cal.calvings++;
    events.push({ type: 'calving' });
    // The swell shoves everyone in the water away from the front.
    for (const s of cal.survivors) {
      if (s.saved) continue;
      const d = Math.max(120, dist2d(s.x, s.y, CALVING_FRONT.x, CALVING_FRONT.y));
      const push = clamp(2600 / d, 1.6, 5.2); // nearer the wall, harder shove
      s.vx += ((s.x - CALVING_FRONT.x) / d) * push;
      s.vy += ((s.y - CALVING_FRONT.y) / d) * push;
    }
  }
  for (const s of cal.survivors) {
    if (s.saved) continue;
    // Base current runs south-west; wave shove decays over ~half a minute.
    const decay = Math.exp(-dt / 26);
    s.vx *= decay; s.vy *= decay;
    s.x += (s.vx - 0.55) * dt;
    s.y += (s.vy - 1.15) * dt;
    s.bobPhase += dt * 1.7;
  }
  for (const raft of cal.rafts) {
    if (raft.landed) continue;
    raft.age += dt;
    if (raft.vz < -6.5) raft.canopy = true;
    const dragK = raft.canopy ? 0.55 : 0.16;
    raft.vx += (wind.x - raft.vx) * dragK * dt * 2.2;
    raft.vy += (wind.y - raft.vy) * dragK * dt * 2.2;
    raft.vz += (-7.2 - raft.vz) * Math.min(1, dt * 1.6);
    raft.x += raft.vx * dt; raft.y += raft.vy * dt; raft.z += raft.vz * dt;
    if (raft.z > 1.5) continue;
    raft.z = 1.5; raft.landed = true;
    let nearest = null, nearestDist = Infinity;
    for (const s of cal.survivors) {
      if (s.saved) continue;
      const d = dist2d(raft.x, raft.y, s.x, s.y);
      if (d < nearestDist) { nearestDist = d; nearest = s; }
    }
    if (nearest && nearestDist <= RAFT_SAVE_RADIUS) {
      nearest.saved = true;
      nearest.raftDist = nearestDist;
      cal.bestRaft = cal.bestRaft === null ? nearestDist : Math.min(cal.bestRaft, nearestDist);
      const points = Math.round(clamp(920 - nearestDist * 4.4, 500, 920));
      events.push({ type: 'raft-saved', survivor: nearest, dist: nearestDist, points });
    } else {
      events.push({ type: 'raft-missed', dist: nearestDist });
    }
  }
  return events;
}
