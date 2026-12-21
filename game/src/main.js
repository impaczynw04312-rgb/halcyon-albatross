// main.js — Halcyon Albatross: The Glacier Rescue Run. Game state, screens
// (title / season chart / contracts & hangar / logbook / flight / results),
// input (keyboard + mouse steering), sortie setup and scoring for the
// campaign, winch rescue, cargo drop, gate slalom, the beluga photo survey
// and the three expedition sorties (storm-front crossing, icebreaker
// escort, aurora night leg) and
// the glacier calving rescue, persistence, radio, achievements and the
// screenshot staging hooks (?shot=cover|rescue|survey|escort|storm|aurora|cargo|calving|chart).
import { clamp, lerp, fmtClock, fmtDist, fmtInt, pad3, roundedPanel, drawText, textWithShadow, headingTo, dist2d, DEG } from './util.js';
import { STATIONS, stationById, runwayFrame, groundHeight, onRunway, RUNWAY_LENGTH } from './world.js';
import { createFlightState, stepFlight, gradeLanding, predictCargoImpact, GEAR_HEIGHT } from './flight.js';
import {
  LEGS, WEATHERS, buildRingCourse, buildSlalomCourse, SLALOM_PAR, RESCUE_SPOTS, CARGO_TARGET,
  generateContracts, UPGRADES, ACHIEVEMENTS, RADIO_CHATTER, RADIO_EVENTS, gradeForScore, starsForGrade,
} from './modes.js';
import {
  EXPEDITION_MODES, buildStormFrontCourse, buildAuroraNightCourse,
  createIcebreakerEscort, stepIcebreakerEscort, stormTurbulenceAt, stormFrontDepth,
  lightningFlashAt,
} from './expeditions.js';
import { SURVEY_PODS, SURVEY_PAR, createSurvey, currentPod, stepSurvey, photoGrade } from './survey.js';
import {
  CALVING_PAR, CALVING_FRONT as CALVING_FRONT_SHOT, createCalving, currentSurvivor, savedCount, calvingDone, dropRaft, stepCalving,
} from './calving.js';
import { drawScene } from './render.js';
import {
  drawButton, drawInstrumentPanel, drawCompassAndTapes, drawMinimap, drawObjectiveCard,
  drawModeCard, drawWarningsAndTicker, drawChart, drawSurveyViewfinder, INK, PAPER, ACCENT, TEAL,
} from './hud.js';
import * as sfx from './audio.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
let W = 1280, H = 720;
function resize() {
  W = window.innerWidth; H = window.innerHeight;
  canvas.width = W; canvas.height = H;
}
window.addEventListener('resize', resize);
resize();

// ---- persistent save --------------------------------------------------------
const SAVE_KEY = 'halcyon-albatross-v1';
function freshSave() {
  return {
    credits: 120,
    legs: LEGS.map(() => ({ stars: 0, grade: null, best: 0 })),
    upgrades: { engine: 0, wing: 0, tank: 0, hull: 0, winch: 0, sight: 0 },
    achievements: [], logbook: [], contractsDone: 0, sorties: 0,
  };
}
function loadSave() {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return freshSave();
    const parsed = JSON.parse(raw);
    const base = freshSave();
    return { ...base, ...parsed, upgrades: { ...base.upgrades, ...(parsed.upgrades || {}) },
             legs: LEGS.map((_, i) => ({ stars: 0, grade: null, best: 0, ...((parsed.legs || [])[i] || {}) })) };
  } catch { return freshSave(); }
}
const params = new URLSearchParams(location.search);
const shotName = params.get('shot');
const G = {
  screen: 'title', paused: false, helpOpen: false, frozen: false, shotScene: false,
  save: shotName ? freshSave() : loadSave(),
  time: 0, flight: null, mode: 'campaign', legIndex: 0, contract: null,
  rings: null, ringIndex: 0, chain: 0, bestChain: 0,
  gates: null, gateIndex: 0, lastSplit: null,
  rescue: null, cargoTarget: null, cargoCrates: [], cratesLeft: 0, bestCrate: null, dropSight: null,
  escort: null, survey: null, calving: null, turbulence: 0, stormCrossed: false, stormAnnounced: false, thunderSlot: -1,
  originStation: null, destStation: null, weather: 'clear', weatherLabel: '',
  wind: { x: 0, y: 0, fromDeg: 0, speed: 0 },
  score: 0, elapsed: 0, par: 0, maxScore: 3000, components: [],
  objectiveTitle: '', objectiveLines: [],
  targetPoint: null, targetBearing: null, targetDistance: undefined,
  radio: null, toast: null, particles: [], buttons: [],
  mouse: { x: W / 2, y: H / 2, active: false }, mouseSteer: true,
  cameraMode: 'chase', camOverride: null, cam: null,
  traffic: [], birds: [], result: null, finishTimer: -1, chatterTimer: 14,
  contracts: generateContracts(Math.floor(Date.now() / 86400000)),
  autopilotAngle: 0, startedAt: 0, ringPrevSide: null, gatePrevSide: null,
  landingGrade: null, touchdownCount: 0,
};
function persist() {
  if (shotName) return;
  try { localStorage.setItem(SAVE_KEY, JSON.stringify(G.save)); } catch { /* private mode */ }
}

// Ambient traffic: three other rescue planes working circuits, plus bird flocks.
G.traffic = [
  { callsign: 'ALBATROSS 3', cx: -4700, cy: 700, r: 1500, z: 380, angle: 0.4, speed: 0.021, color: '#1f8a9e', x: 0, y: 0, heading: 0 },
  { callsign: 'PETREL 1', cx: 2500, cy: 3900, r: 1700, z: 440, angle: 2.4, speed: -0.018, color: '#c63b2a', x: 0, y: 0, heading: 0 },
  { callsign: 'SKUA 5', cx: 1900, cy: -4300, r: 1400, z: 340, angle: 4.1, speed: 0.024, color: '#7a3b8f', x: 0, y: 0, heading: 0 },
];
G.birds = [
  { x: -3600, y: -2600, z: 210, heading: 70 }, { x: 800, y: 900, z: 260, heading: 200 },
  { x: -5200, y: 1800, z: 190, heading: 130 },
];

// ---- helpers ----------------------------------------------------------------
function radio(text, seconds = 5.5) {
  G.radio = { text, until: G.time + seconds };
  sfx.playRadioBlip();
}
function unlock(id) {
  if (G.save.achievements.includes(id)) return;
  const ach = ACHIEVEMENTS.find((a) => a.id === id);
  if (!ach) return;
  G.save.achievements.push(id);
  G.toast = { title: ach.name, desc: ach.desc, until: G.time + 4.6 };
  sfx.playAchievementFanfare();
  persist();
}
function addScore(points, label) {
  G.score += points;
  if (label) G.components.push({ label, points });
}
function spawnParticles(x, y, z, count, color, size, spread, rise, life) {
  for (let i = 0; i < count; i++) {
    G.particles.push({
      x: x + (Math.random() - 0.5) * spread, y: y + (Math.random() - 0.5) * spread,
      z: z + (Math.random() - 0.5) * spread * 0.4,
      vx: (Math.random() - 0.5) * 6, vy: (Math.random() - 0.5) * 6, vz: rise * (0.5 + Math.random()),
      color, size: size * (0.6 + Math.random() * 0.8), life: life * (0.6 + Math.random() * 0.7),
      maxLife: life, alpha: 0.85,
    });
  }
  if (G.particles.length > 420) G.particles.splice(0, G.particles.length - 420);
}
function setWeather(weatherKey, seedAngle) {
  G.weather = weatherKey;
  const w = WEATHERS[weatherKey];
  G.weatherLabel = `${w.icon} ${w.label}`;
  const fromDeg = (seedAngle * 47 + 210) % 360;
  G.wind = {
    fromDeg, speed: w.wind,
    x: -Math.sin(fromDeg * DEG) * w.wind,
    y: -Math.cos(fromDeg * DEG) * w.wind,
  };
}
function fuelCapacity() { return 100 * (1 + G.save.upgrades.tank * 0.45); }

// ---- sortie setup -------------------------------------------------------------
function placeOnRunway(station) {
  const f = runwayFrame(station);
  const back = RUNWAY_LENGTH / 2 - 130;
  return {
    x: f.cx - f.fx * back, y: f.cy - f.fy * back,
    z: groundHeight(f.cx, f.cy) + GEAR_HEIGHT,
    heading: station.rwyHdg, speed: 0, throttle: 0, onGround: true, fuel: fuelCapacity(),
  };
}
function resetSortieCommon(mode, origin, dest, weatherKey, par) {
  G.mode = mode; G.originStation = origin; G.destStation = dest;
  G.score = 0; G.components = []; G.elapsed = 0; G.par = par;
  G.chain = 0; G.bestChain = 0; G.ringIndex = 0; G.gateIndex = 0;
  G.rings = null; G.gates = null; G.rescue = null; G.cargoCrates = [];
  G.escort = null; G.survey = null; G.calving = null; G.turbulence = 0; G.stormCrossed = false; G.stormAnnounced = false;
  G.dropSight = null; G.lastSplit = null; G.result = null; G.finishTimer = -1;
  G.landingGrade = null; G.touchdownCount = 0; G.contract = null;
  G.paused = false; G.helpOpen = false; G.frozen = false; G.shotScene = false;
  G.camOverride = null; G.cameraMode = 'chase';
  setWeather(weatherKey, origin.x + dest.y);
  G.flight = createFlightState(placeOnRunway(origin));
  G.screen = 'flight';
  G.startedAt = G.time;
}
function startLeg(index) {
  const leg = LEGS[index];
  G.legIndex = index;
  const from = stationById(leg.from), to = stationById(leg.to);
  resetSortieCommon('campaign', from, to, leg.weather, leg.par);
  G.rings = buildRingCourse(from, to, leg.rings, index + 1);
  G.maxScore = leg.rings * 520 + 1000 + 600 + 300;
  G.objectiveTitle = `LEG ${index + 1} · ${leg.title.toUpperCase()}`;
  radio(`${from.name} tower: Albatross, cleared for take-off. ${to.name} expects you.`, 7);
}
function startRescue() {
  const home = stationById('halcyon');
  resetSortieCommon('rescue', home, home, Math.random() < 0.4 ? 'squall' : 'clear', 330);
  const spot = RESCUE_SPOTS[Math.floor(Math.random() * RESCUE_SPOTS.length)];
  G.rescue = { x: spot.x, y: spot.y, name: spot.name, phase: 'search', winch: 0 };
  G.maxScore = 800 + 4 * 520 + 1000 + 600;
  G.objectiveTitle = 'WINCH RESCUE';
  radio(RADIO_EVENTS.rescueStart, 7);
}
function startCargo() {
  const home = stationById('halcyon');
  resetSortieCommon('cargo', home, home, 'clear', 300);
  G.cargoTarget = { ...CARGO_TARGET };
  G.cratesLeft = 3; G.bestCrate = null;
  G.maxScore = 3 * 620 + 1000 + 600;
  G.objectiveTitle = 'CARGO DROP';
  radio('Port Halcyon: three supply crates aboard. Bullseye is painted on the ice east.', 7);
}
function startSlalom() {
  const home = stationById('halcyon');
  resetSortieCommon('slalom', home, home, 'clear', SLALOM_PAR);
  G.gates = buildSlalomCourse();
  G.maxScore = 10 * 190 + 1000 + 700;
  G.objectiveTitle = 'GATE SLALOM';
  radio('Port Halcyon: slalom course is set. Clock starts at take-off, stops on landing.', 7);
}
function startSurvey() {
  const home = stationById('halcyon');
  resetSortieCommon('survey', home, home, 'clear', SURVEY_PAR);
  G.survey = createSurvey();
  G.maxScore = 3 * 600 + 1000 + 600;
  G.objectiveTitle = '📸 BELUGA PHOTO SURVEY';
  radio(RADIO_EVENTS.surveyStart, 7);
}
function startCalving() {
  const home = stationById('halcyon');
  resetSortieCommon('calving', home, home, 'clear', CALVING_PAR);
  G.calving = createCalving();
  G.maxScore = 3 * 920 + 1000 + 600;
  G.objectiveTitle = '🧊 GLACIER CALVING RESCUE';
  radio(RADIO_EVENTS.calvingStart, 7);
}
// ---- expedition sorties -------------------------------------------------------
function startStormFrontCrossing() {
  const from = stationById('halcyon'), to = stationById('southlight');
  resetSortieCommon('storm', from, to, 'storm', EXPEDITION_MODES[0].par);
  G.rings = buildStormFrontCourse();
  G.maxScore = 7 * 520 + 1000 + 600 + 500;
  G.objectiveTitle = '⚡ STORM-FRONT CROSSING';
  radio('Port Halcyon: black front between you and Southlight. Rings mark the way through — hold her steady.', 7);
}
function startIcebreakerEscort() {
  const home = stationById('halcyon');
  resetSortieCommon('escort', home, home, 'clear', EXPEDITION_MODES[1].par);
  G.escort = createIcebreakerEscort();
  G.maxScore = 1100 + 1000 + 600;
  G.objectiveTitle = '🚢 ICEBREAKER ESCORT';
  radio(RADIO_EVENTS.escortStart, 7);
  sfx.playShipHorn();
}
function startAuroraNightLeg() {
  const from = stationById('aurora'), to = stationById('halcyon');
  resetSortieCommon('aurora', from, to, 'aurora', EXPEDITION_MODES[2].par);
  G.rings = buildAuroraNightCourse();
  G.maxScore = 7 * 520 + 1000 + 600 + 400;
  G.objectiveTitle = '🌌 AURORA NIGHT LEG';
  radio(RADIO_EVENTS.auroraStart, 7);
  sfx.playAuroraChime();
}
function startContract(contract) {
  const from = stationById(contract.from), to = stationById(contract.to);
  resetSortieCommon('contract', from, to, contract.weather, contract.par);
  G.contract = contract;
  G.rings = buildRingCourse(from, to, contract.rings, contract.id.length * 3 + contract.pay);
  G.maxScore = contract.rings * 520 + 1000 + 600 + contract.pay * 4;
  G.objectiveTitle = `${contract.kind.toUpperCase()} CONTRACT`;
  radio(`${from.name}: ${contract.item} loaded for ${to.name}. cr ${contract.pay} on delivery.`, 7);
}

// ---- flight events ------------------------------------------------------------
function onFlightEvent(name, data) {
  const f = G.flight;
  if (name === 'liftoff') {
    unlock('first-flight');
    radio(RADIO_EVENTS.takeoff, 4.5);
    spawnParticles(f.x, f.y, f.z - 2, 14, 'rgba(240,248,252,A)', 5, 16, 2, 1.1);
  } else if (name === 'touchdown') {
    G.touchdownCount++;
    sfx.playTouchdownThump(clamp(data.sink / 6, 0, 1));
    spawnParticles(f.x, f.y, f.z - 2, 20, 'rgba(240,248,252,A)', 6, 20, 3, 1.3);
    if (data.sink < 0.8) unlock('gentle-hands');
    const dest = G.destStation;
    if (dest && onRunway(dest, f.x, f.y, 30)) {
      G.landingGrade = gradeLanding(f, dest);
      radio(`Tower: touchdown ${G.landingGrade.label.toLowerCase()} — brake to a stop to finish.`, 5);
    } else {
      radio('Tower: you are down away from the strip. Roll out, then take off again when ready.', 6);
    }
  } else if (name === 'bounce') {
    sfx.playTouchdownThump(0.6);
    radio('Tower: bounce! Ease her back down gentle.', 4);
  } else if (name === 'crash' || name === 'hullDestroyed') {
    sfx.playCrashCrunch();
    spawnParticles(f.x, f.y, f.z, 42, 'rgba(120,130,140,A)', 7, 26, 6, 2);
    spawnParticles(f.x, f.y, f.z, 24, 'rgba(240,248,252,A)', 8, 30, 4, 1.8);
    finishSortie(false, data && data.overWater ? 'The Albatross broke up on the water. The coast watch pulled everyone out.' :
      'The Albatross came to grief on the ice. Everyone walked away; the plane needs the hangar.');
  } else if (name === 'ditch') {
    sfx.playSplash();
    spawnParticles(f.x, f.y, 2, 36, 'rgba(190,230,245,A)', 7, 24, 8, 1.6);
    finishSortie(false, 'A tidy ditching — she floats, the beacon is singing, rescue is on its way.');
  } else if (name === 'fuelEmpty') {
    radio('Tower: Albatross, we heard that silence. Glide her home, you have the height.', 6);
  } else if (name === 'stallStart') {
    sfx.playWarningBeep();
    radio(RADIO_EVENTS.stall, 4);
  }
}

// ---- objective checks -----------------------------------------------------------
function checkRings(prev) {
  if (!G.rings || G.ringIndex >= G.rings.length) return;
  const f = G.flight, ring = G.rings[G.ringIndex];
  const h = ring.hdg * DEG;
  const nx = Math.sin(h), ny = Math.cos(h); // ring normal along route
  const sidePrev = (prev.x - ring.x) * nx + (prev.y - ring.y) * ny;
  const sideNow = (f.x - ring.x) * nx + (f.y - ring.y) * ny;
  const distNow = Math.hypot(f.x - ring.x, f.y - ring.y, f.z - ring.z);
  if ((sidePrev < 0 && sideNow >= 0) || distNow < ring.radius * 0.55) {
    const lateral = Math.abs((f.x - ring.x) * Math.cos(h) - (f.y - ring.y) * Math.sin(h));
    const vertical = Math.abs(f.z - ring.z);
    const offset = Math.hypot(lateral, vertical);
    if (offset <= ring.radius) {
      ring.passed = true;
      ring.accuracy = clamp(1 - offset / ring.radius, 0, 1);
      G.chain++; G.bestChain = Math.max(G.bestChain, G.chain);
      const points = Math.round(300 + ring.accuracy * 200 + Math.min(120, (G.chain - 1) * 30));
      addScore(points, `Ring ${G.ringIndex + 1} (${Math.round(offset)} m off centre)`);
      sfx.playRingChime(G.chain);
      spawnParticles(ring.x, ring.y, ring.z, 22, 'rgba(255,205,80,A)', 4.5, 40, 1, 1.2);
      if (offset < 8) unlock('dead-centre');
      if (G.chain >= 5) unlock('chain5');
      radio(RADIO_EVENTS.ring[G.ringIndex % 2], 3.6);
    } else {
      G.chain = 0;
      radio(RADIO_EVENTS.ringMiss, 3.6);
    }
    G.ringIndex++;
  } else if (sideNow > 900 && distNow > 1100) {
    G.chain = 0; G.ringIndex++; // flown well past it
    radio(RADIO_EVENTS.ringMiss, 3.6);
  }
}
function checkGates(prev) {
  if (!G.gates || G.gateIndex >= G.gates.length) return;
  const f = G.flight, gate = G.gates[G.gateIndex];
  const h = gate.hdg * DEG;
  const nx = Math.sin(h), ny = Math.cos(h);
  const sidePrev = (prev.x - gate.x) * nx + (prev.y - gate.y) * ny;
  const sideNow = (f.x - gate.x) * nx + (f.y - gate.y) * ny;
  if (sidePrev < 0 && sideNow >= 0) {
    const lateral = Math.abs((f.x - gate.x) * Math.cos(h) - (f.y - gate.y) * Math.sin(h));
    const agl = f.z - groundHeight(f.x, f.y);
    if (lateral <= gate.width / 2 && agl < 150) {
      gate.passed = true;
      gate.split = G.elapsed;
      const parPace = (SLALOM_PAR * (G.gateIndex + 1)) / 10;
      G.lastSplit = { gate: G.gateIndex + 1, time: G.elapsed, delta: G.elapsed - parPace };
      addScore(150 + Math.max(0, Math.round((parPace - G.elapsed) * 2)), `Gate ${G.gateIndex + 1} split ${fmtClock(G.elapsed)}`);
      sfx.playGateBeep(G.lastSplit.delta <= 0);
      spawnParticles(gate.x, gate.y, f.z, 14, 'rgba(255,150,80,A)', 4, 30, 1, 1);
    } else {
      G.chain = 0;
      radio('Tower: that gate went by outside the pylons. Next one counts.', 3.6);
    }
    G.gateIndex++;
  }
}
function updateRescue(dt) {
  const r = G.rescue, f = G.flight;
  if (!r || r.phase === 'done') return;
  const dist = Math.hypot(f.x - r.x, f.y - r.y);
  const agl = f.z - groundHeight(f.x, f.y);
  if (r.phase === 'search' && dist < 700) {
    r.phase = 'winching';
    radio('Survivor: I see you! Slow and low, right over the floe!', 5);
  }
  if (r.phase === 'winching') {
    const conditions = dist < 260 && agl >= 40 && agl <= 220 && f.speed * 1.944 < 105 && !f.onGround;
    if (conditions) {
      const rate = (1 / 15) * (1 + G.save.upgrades.winch * 0.55);
      const before = r.winch;
      r.winch = clamp(r.winch + rate * dt, 0, 1);
      if (Math.floor(before * 10) !== Math.floor(r.winch * 10)) sfx.playWinchTick();
      if (r.winch >= 1) {
        r.phase = 'return';
        addScore(800, 'Survivor winched aboard');
        radio(RADIO_EVENTS.winchDone, 6);
        const home = stationById('halcyon');
        G.rings = buildRingCourse({ ...home, x: r.x, y: r.y, rwyHdg: headingTo(r.x, r.y, home.x, home.y), islandR: 10 }, home, 4, 55);
        G.ringIndex = 0;
        sfx.playSuccessJingle();
      }
    } else {
      r.winch = clamp(r.winch - dt * 0.012, 0, 1);
    }
  }
}
function dropCrate() {
  if (G.mode !== 'cargo' || G.cratesLeft <= 0 || G.flight.onGround) return;
  const f = G.flight, h = f.heading * DEG;
  G.cargoCrates.push({
    x: f.x, y: f.y, z: f.z - 4,
    vx: Math.sin(h) * f.speed, vy: Math.cos(h) * f.speed, vz: f.vspeed,
    canopy: false, landed: false, age: 0,
  });
  G.cratesLeft--;
  sfx.playCrateRelease();
  radio(`Loadmaster: crate away! ${G.cratesLeft} left in the hold.`, 3.6);
}
function updateCrates(dt) {
  for (const crate of G.cargoCrates) {
    if (crate.landed) continue;
    crate.age += dt;
    if (crate.vz < -6.5) crate.canopy = true;
    const dragK = crate.canopy ? 0.55 : 0.16;
    crate.vx += (G.wind.x - crate.vx) * dragK * dt * 2.2;
    crate.vy += (G.wind.y - crate.vy) * dragK * dt * 2.2;
    crate.vz += (-7.2 - crate.vz) * Math.min(1, dt * 1.6);
    crate.x += crate.vx * dt; crate.y += crate.vy * dt; crate.z += crate.vz * dt;
    const ground = groundHeight(crate.x, crate.y);
    if (crate.z <= ground + 1) {
      crate.z = ground + 1; crate.landed = true;
      const dist = Math.hypot(crate.x - G.cargoTarget.x, crate.y - G.cargoTarget.y);
      G.bestCrate = G.bestCrate === null ? dist : Math.min(G.bestCrate, dist);
      const points = Math.round(clamp(620 - dist * 2.1, 40, 620));
      addScore(points, `Crate ${Math.round(dist)} m from bullseye`);
      if (dist < 25) unlock('bullseye');
      if (ground <= 0.5) { sfx.playSplash(); radio('Ground crew: that one went swimming. The boat will fetch it.', 4.5); }
      else {
        spawnParticles(crate.x, crate.y, crate.z + 2, 16, 'rgba(240,248,252,A)', 5, 14, 3, 1.2);
        radio(dist < 90 ? RADIO_EVENTS.cargoHit : `Ground crew: crate down ${Math.round(dist)} m out. Sled team rolling.`, 4.5);
      }
      if (G.cratesLeft === 0) radio('Port Halcyon: hold is empty. Bring her home to the strip.', 5);
    }
  }
}

// 🧊 Glacier Calving Rescue: bergs calve off the front on a clock, the swell
// shoves the three researchers in the water, and orange life rafts dropped
// under canopy (X / click, lead the drift with the ✕ sight) raft them.
function dropLifeRaft() {
  if (G.mode !== 'calving' || !G.calving || G.flight.onGround) return;
  if (!dropRaft(G.calving, G.flight)) return;
  sfx.playCrateRelease();
  radio(`Loadmaster: raft away! ${G.calving.raftsLeft} left in the hold.`, 3.6);
}
function updateCalving(dt) {
  if (G.mode !== 'calving' || !G.calving) return;
  for (const event of stepCalving(G.calving, dt, G.wind)) {
    if (event.type === 'calving') {
      sfx.playThunderRumble();
      radio(RADIO_EVENTS.calvingWave, 5.5);
      spawnParticles(400, 5100, 30, 30, 'rgba(235,248,253,A)', 7, 260, 9, 1.8);
    } else if (event.type === 'raft-saved') {
      addScore(event.points, `Rafted ${event.survivor.name} (${Math.round(event.dist)} m)`);
      sfx.playSplash(); sfx.playSuccessJingle();
      spawnParticles(event.survivor.x, event.survivor.y, 8, 22, 'rgba(255,170,80,A)', 5, 60, 6, 1.4);
      radio(savedCount(G.calving) >= 3 ? RADIO_EVENTS.calvingDone : RADIO_EVENTS.calvingSaved, 6);
    } else if (event.type === 'raft-missed') {
      sfx.playSplash();
      radio(G.calving.raftsLeft > 0
        ? `Coast watch: raft down ${Math.round(event.dist)} m from the nearest swimmer — lead the drift!`
        : 'Coast watch: that was the last raft. Bring her home.', 5);
    }
  }
}

// 📸 Beluga Photo Survey: track each pod in the camera zone until the
// shutter fires, score the photograph, then send the pilot to the next pod.
function updateSurvey(dt) {
  if (G.mode !== 'survey' || !G.survey) return;
  const event = stepSurvey(G.survey, G.flight, dt, G.time);
  if (!event) return;
  addScore(event.points, `Photo: ${event.pod.name} (${event.score} ${photoGrade(event.score).toLowerCase()})`);
  sfx.playCameraShutter();
  if (event.score >= 90) unlock('cover-shot');
  spawnParticles(event.pod.cx, event.pod.cy, 26, 24, 'rgba(255,255,255,A)', 4.5, 90, 3, 1.2);
  radio(event.done ? RADIO_EVENTS.surveyDone : RADIO_EVENTS.surveyPhoto, 6);
}
// Expedition per-frame logic: storm turbulence + thunder, the moving
// icebreaker and her escort meter.
function updateExpeditions(dt) {
  const f = G.flight;
  if (G.mode === 'storm') {
    G.turbulence = f.onGround ? 0 : stormTurbulenceAt(f.x, f.y, f.z);
    if (!f.onGround && G.turbulence > 0.25) {
      // The front shoves the wings: visible rocking the pilot must ride out.
      f.roll += Math.sin(G.time * 7.3) * G.turbulence * dt * 26;
      f.pitch += Math.sin(G.time * 5.9 + 1.7) * G.turbulence * dt * 13;
      if (!G.stormAnnounced) { G.stormAnnounced = true; radio(RADIO_EVENTS.stormEnter, 6); }
    }
    const flash = lightningFlashAt(G.time);
    if (flash.brightness > 0.4 && flash.slot !== G.thunderSlot) {
      G.thunderSlot = flash.slot;
      sfx.playThunderRumble();
    }
    if (!G.stormCrossed && stormFrontDepth(f.x, f.y) > 1500 && !f.onGround) {
      G.stormCrossed = true;
      addScore(500, 'Storm front crossed');
      radio(RADIO_EVENTS.stormExit, 6);
      sfx.playSuccessJingle();
    }
  }
  if (G.mode === 'escort' && G.escort) {
    const event = stepIcebreakerEscort(G.escort, f, dt, G.time);
    if (event === 'escort-complete') {
      addScore(1100, 'Icebreaker escort complete');
      radio(RADIO_EVENTS.escortDone, 7);
      sfx.playShipHorn();
      sfx.playSuccessJingle();
    }
  }
}

// ---- finishing a sortie ---------------------------------------------------------
function currentTarget() {
  const f = G.flight;
  if (G.rings && G.ringIndex < G.rings.length) {
    const ring = G.rings[G.ringIndex];
    return { x: ring.x, y: ring.y, z: ring.z, label: `Ring ${G.ringIndex + 1}/${G.rings.length}` };
  }
  if (G.gates && G.gateIndex < G.gates.length) {
    const gate = G.gates[G.gateIndex];
    return { x: gate.x, y: gate.y, z: groundHeight(gate.x, gate.y) + 60, label: `Gate ${G.gateIndex + 1}/10` };
  }
  if (G.mode === 'rescue' && G.rescue && G.rescue.phase !== 'return' && G.rescue.phase !== 'done')
    return { x: G.rescue.x, y: G.rescue.y, z: 10, label: 'Survivor floe' };
  if (G.mode === 'cargo' && G.cratesLeft > 0)
    return { x: G.cargoTarget.x, y: G.cargoTarget.y, z: 4, label: 'Bullseye' };
  if (G.mode === 'survey' && G.survey && currentPod(G.survey)) {
    const pod = currentPod(G.survey);
    return { x: pod.cx, y: pod.cy, z: 30, label: `🐋 ${pod.short} ${pod.name}` };
  }
  if (G.mode === 'calving' && G.calving && currentSurvivor(G.calving)) {
    const s = currentSurvivor(G.calving);
    return { x: s.x, y: s.y, z: 20, label: `🧊 ${s.short} in the water` };
  }
  if (G.mode === 'escort' && G.escort && G.escort.phase === 'escort')
    return { x: G.escort.ship.x, y: G.escort.ship.y, z: 60, label: 'Icebreaker Sisu' };
  if (G.destStation) {
    const fr = runwayFrame(G.destStation);
    return { x: fr.cx, y: fr.cy, z: 30, label: `${G.destStation.name} strip` };
  }
  return null;
}
function finishSortie(success, note) {
  if (G.result) return;
  const f = G.flight;
  let landing = null;
  if (success && G.destStation) {
    landing = G.landingGrade || gradeLanding(f, G.destStation);
    addScore(landing.score, `Landing — ${landing.label.toLowerCase()} (sink ${landing.sink.toFixed(1)} m/s)`);
    if (landing.score >= 880) unlock('greased');
    unlock('first-landing');
    if (!f.engineOn) unlock('dead-stick');
  }
  if (success) {
    const timeBonus = Math.round(clamp((G.par - G.elapsed) * 4, 0, 600));
    if (timeBonus > 0) addScore(timeBonus, `Under par by ${fmtClock(G.par - G.elapsed)}`);
    const fuelBonus = Math.round((f.fuel / Math.max(1, f.fuelMax)) * 300);
    if (fuelBonus > 0) addScore(fuelBonus, 'Fuel to spare');
    if (G.weather === 'squall') unlock('storm-rider');
    if (G.weather === 'fog') unlock('fog-walker');
    if (G.mode === 'rescue') unlock('rescuer');
    if (G.mode === 'slalom' && G.elapsed < SLALOM_PAR) unlock('slalom-par');
    if (G.mode === 'storm') unlock('front-runner');
    if (G.mode === 'escort') unlock('sisu-escort');
    if (G.mode === 'aurora') unlock('aurora-pilot');
    if (G.mode === 'survey') unlock('whale-whisperer');
    if (G.mode === 'calving' && G.calving && savedCount(G.calving) >= 3) unlock('wave-runner');
  }
  const grade = success ? gradeForScore(G.score, G.maxScore) : '—';
  const stars = success ? starsForGrade(grade) : 0;
  if (grade === 'S') unlock('s-grade');
  if (stars === 3) unlock('three-stars');
  let creditsEarned = success ? Math.round(G.score / 12) : 25;
  let contractNote = null;
  if (success && G.contract) {
    const c = G.contract;
    const conditionMet =
      c.kind === 'Fragile' ? (landing && landing.sink < 2.0) :
      c.kind === 'Urgent' ? G.elapsed <= G.par :
      c.kind === 'Medical' ? (landing && landing.onStrip) : true;
    const pay = conditionMet ? c.pay : Math.round(c.pay * 0.55);
    creditsEarned += pay;
    contractNote = conditionMet ? `Contract paid in full: cr ${pay}` : `Condition missed — partial pay cr ${pay}`;
    c.done = true;
    G.save.contractsDone++;
    if (G.save.contractsDone >= 5) unlock('contract-pro');
    G.contracts = G.contracts.filter((x) => x.id !== c.id);
  }
  G.save.credits += creditsEarned;
  if (G.save.credits >= 1500) unlock('rich');
  G.save.sorties++;
  if (G.save.sorties >= 10) unlock('night-owl');
  if (success && G.mode === 'campaign') {
    const rec = G.save.legs[G.legIndex];
    rec.stars = Math.max(rec.stars, stars);
    rec.best = Math.max(rec.best, G.score);
    if (!rec.grade || 'SABCD'.indexOf(grade) < 'SABCD'.indexOf(rec.grade)) rec.grade = grade;
    if (G.save.legs.every((l) => l.stars > 0)) unlock('all-legs');
  }
  const routeLabel = G.mode === 'campaign' ? `${G.originStation.name} → ${G.destStation.name}`
    : G.mode === 'contract' ? `Contract: ${G.originStation.name} → ${G.destStation.name}`
    : { rescue: 'Winch rescue', cargo: 'Cargo drop', slalom: 'Gate slalom',
        storm: '⚡ Storm-front crossing', escort: '🚢 Icebreaker escort',
        aurora: '🌌 Aurora night leg', survey: '📸 Beluga photo survey', calving: '🧊 Glacier calving rescue' }[G.mode];
  G.save.logbook.unshift({
    when: new Date().toISOString().slice(0, 10), route: routeLabel,
    score: G.score, grade, time: Math.round(G.elapsed), success,
  });
  G.save.logbook = G.save.logbook.slice(0, 40);
  persist();
  G.result = { success, note, grade, stars, creditsEarned, contractNote, landing, routeLabel };
  G.finishTimer = success ? 0.4 : 1.7;
  if (success) { sfx.playSuccessJingle(); sfx.playCashRegister(); }
}
function checkSortieComplete() {
  const f = G.flight;
  if (G.result || !f.onGround || !f.airborneOnce) return;
  if (f.speed > 2.2) return;
  const dest = G.destStation;
  if (!dest) return;
  const objectivesDone =
    (G.mode === 'campaign' || G.mode === 'contract') ? true :
    G.mode === 'rescue' ? (G.rescue && G.rescue.phase === 'return') :
    G.mode === 'cargo' ? G.cratesLeft === 0 && G.cargoCrates.every((c) => c.landed) :
    G.mode === 'slalom' ? G.gateIndex >= 10 :
    G.mode === 'escort' ? (G.escort && G.escort.phase === 'return') :
    G.mode === 'survey' ? (G.survey && G.survey.photos.length >= SURVEY_PODS.length) :
    G.mode === 'calving' ? (G.calving && calvingDone(G.calving)) : true;
  if (objectivesDone && onRunway(dest, f.x, f.y, 60)) {
    if (G.mode === 'rescue') G.rescue.phase = 'done';
    finishSortie(true, null);
  }
}

// ---- input ----------------------------------------------------------------------
const keys = new Set();
window.addEventListener('keydown', (e) => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
  sfx.ensureAudio();
  if (key === 'm') { sfx.setMuted(!sfx.isMuted()); return; }
  if (G.screen === 'flight') {
    if (key === 'p' || key === 'escape') { G.paused = !G.paused; return; }
    if (key === 'h') { G.helpOpen = !G.helpOpen; return; }
    if (key === 'c') { G.cameraMode = G.cameraMode === 'chase' ? 'cockpit' : 'chase'; return; }
    if (key === 't') { G.mouseSteer = !G.mouseSteer; radio(`Mouse steering ${G.mouseSteer ? 'on' : 'off'}.`, 2.6); return; }
    if (key === 'f' && !e.repeat) {
      G.flight.flaps = (G.flight.flaps + 1) % 3;
      radio(`Flaps ${['up', 'take-off', 'landing'][G.flight.flaps]}.`, 2.2);
      return;
    }
    if (key === 'x' && !e.repeat) { dropCrate(); dropLifeRaft(); return; }
    if (/^[0-9]$/.test(key)) { G.flight.throttle = Number(key) / 9; return; }
  } else if (key === 'escape' || key === 'h') {
    if (G.helpOpen) { G.helpOpen = false; return; }
    if (G.screen !== 'title') { G.screen = 'title'; return; }
  }
  keys.add(key);
});
window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
canvas.addEventListener('mousemove', (e) => {
  G.mouse.x = e.clientX; G.mouse.y = e.clientY; G.mouse.active = true;
});
canvas.addEventListener('mousedown', (e) => {
  sfx.ensureAudio();
  G.mouse.x = e.clientX; G.mouse.y = e.clientY;
  const button = [...G.buttons].reverse().find((b) =>
    e.clientX >= b.x && e.clientX <= b.x + b.w && e.clientY >= b.y && e.clientY <= b.y + b.h);
  if (button) { sfx.playClick(); handleButton(button.id); return; }
  if (G.screen === 'flight' && !G.paused && G.mode === 'cargo') dropCrate();
  if (G.screen === 'flight' && !G.paused && G.mode === 'calving') dropLifeRaft();
});
canvas.addEventListener('wheel', (e) => {
  if (G.screen === 'flight' && G.flight) {
    G.flight.throttle = clamp(G.flight.throttle - Math.sign(e.deltaY) * 0.07, 0, 1);
  }
}, { passive: true });

function handleButton(id) {
  if (id === 'to-chart') G.screen = 'chart';
  else if (id === 'to-office') G.screen = 'office';
  else if (id === 'to-logbook') G.screen = 'logbook';
  else if (id === 'to-title') { G.screen = 'title'; G.paused = false; }
  else if (id === 'to-help') G.helpOpen = true;
  else if (id === 'close-help') G.helpOpen = false;
  else if (id === 'start-rescue') startRescue();
  else if (id === 'start-cargo') startCargo();
  else if (id === 'start-slalom') startSlalom();
  else if (id === 'start-survey') startSurvey();
  else if (id === 'start-calving') startCalving();
  else if (id === 'start-storm') startStormFrontCrossing();
  else if (id === 'start-escort') startIcebreakerEscort();
  else if (id === 'start-aurora') startAuroraNightLeg();
  else if (id.startsWith('leg-')) startLeg(Number(id.slice(4)));
  else if (id.startsWith('contract-')) {
    const contract = G.contracts.find((c) => c.id === id.slice(9));
    if (contract) startContract(contract);
  } else if (id.startsWith('upgrade-')) buyUpgrade(id.slice(8));
  else if (id === 'resume') G.paused = false;
  else if (id === 'restart') restartSortie();
  else if (id === 'quit-flight') { G.screen = 'title'; G.paused = false; sfx.silenceFlightAudio(); }
  else if (id === 'fly-again') restartSortie();
  else if (id === 'results-chart') { G.screen = G.mode === 'campaign' ? 'chart' : 'title'; }
}
function restartSortie() {
  if (G.mode === 'campaign') startLeg(G.legIndex);
  else if (G.mode === 'rescue') startRescue();
  else if (G.mode === 'cargo') startCargo();
  else if (G.mode === 'slalom') startSlalom();
  else if (G.mode === 'survey') startSurvey();
  else if (G.mode === 'calving') startCalving();
  else if (G.mode === 'storm') startStormFrontCrossing();
  else if (G.mode === 'escort') startIcebreakerEscort();
  else if (G.mode === 'aurora') startAuroraNightLeg();
  else if (G.mode === 'contract' && G.contract) startContract(G.contract);
  else G.screen = 'title';
}
function buyUpgrade(id) {
  const spec = UPGRADES.find((u) => u.id === id);
  const level = G.save.upgrades[id];
  if (!spec || level >= 3) return;
  const cost = spec.costs[level];
  if (G.save.credits < cost) { radio('Hangar chief: not enough credits yet, pilot.', 3); return; }
  G.save.credits -= cost;
  G.save.upgrades[id]++;
  sfx.playCashRegister();
  if (UPGRADES.every((u) => G.save.upgrades[u.id] >= 3)) unlock('full-hangar');
  persist();
}

// ---- per-frame update -------------------------------------------------------------
function readFlightInput() {
  let pitch = 0, roll = 0, throttleDelta = 0;
  if (keys.has('w') || keys.has('arrowup')) pitch += 1;
  if (keys.has('s') || keys.has('arrowdown')) pitch -= 1;
  if (keys.has('a') || keys.has('arrowleft')) roll -= 1;
  if (keys.has('d') || keys.has('arrowright')) roll += 1;
  if (keys.has('shift') || keys.has('r')) throttleDelta += 1;
  if (keys.has('control') || keys.has('v')) throttleDelta -= 1;
  if (G.mouseSteer && G.mouse.active && pitch === 0 && roll === 0) {
    const dx = (G.mouse.x - W / 2) / (W / 2);
    const dy = (H * 0.46 - G.mouse.y) / (H / 2);
    if (Math.abs(dx) > 0.07) roll = clamp(dx * 1.7, -1, 1);
    if (Math.abs(dy) > 0.07) pitch = clamp(dy * 1.5, -1, 1);
  }
  return { pitch, roll, throttleDelta, brake: keys.has('b') || keys.has(' ') };
}
function updateAmbient(dt) {
  for (const plane of G.traffic) {
    plane.angle += plane.speed * dt;
    plane.x = plane.cx + Math.cos(plane.angle) * plane.r;
    plane.y = plane.cy + Math.sin(plane.angle) * plane.r;
    plane.heading = ((Math.atan2(-Math.sin(plane.angle) * Math.sign(plane.speed),
      Math.cos(plane.angle) * Math.sign(plane.speed)) / DEG) + 360) % 360;
    plane.z += Math.sin(G.time * 0.4 + plane.r) * dt * 2;
  }
  for (const flock of G.birds) {
    flock.x += Math.sin(flock.heading * DEG) * 13 * dt;
    flock.y += Math.cos(flock.heading * DEG) * 13 * dt;
    if (Math.hypot(flock.x, flock.y) > 7600) flock.heading = (flock.heading + 140) % 360;
  }
  for (const pt of G.particles) {
    pt.life -= dt;
    pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.z += pt.vz * dt;
    pt.vz -= dt * 1.2;
  }
  G.particles = G.particles.filter((pt) => pt.life > 0);
}
function updateFlight(dt) {
  const f = G.flight;
  if (!G.result) G.elapsed += dt;
  const prev = { x: f.x, y: f.y, z: f.z };
  const input = G.result ? { pitch: 0, roll: 0, throttleDelta: -1, brake: true } : readFlightInput();
  const weather = WEATHERS[G.weather];
  stepFlight(f, input, {
    windX: G.wind.x, windY: G.wind.y,
    gust: weather.gust + (G.mode === 'storm' ? (G.turbulence || 0) * 1.5 : 0), time: G.time,
    upgrades: G.save.upgrades, heavy: !!(G.contract && G.contract.kind === 'Heavy'),
  }, dt, onFlightEvent);
  updateExpeditions(dt);
  if (!f.onGround) {
    checkRings(prev);
    checkGates(prev);
    if (f.speed * 1.944 > 160 && f.z - groundHeight(f.x, f.y) < 150) unlock('speedster');
  }
  updateRescue(dt);
  updateCrates(dt);
  updateSurvey(dt);
  updateCalving(dt);
  checkSortieComplete();
  // Exhaust puffs and snow spray sell the speed.
  if (f.engineOn && f.throttle > 0.25 && Math.random() < dt * 22) {
    const h = f.heading * DEG;
    spawnParticles(f.x - Math.sin(h) * 9, f.y - Math.cos(h) * 9, f.z - 1, 1,
      'rgba(225,235,240,A)', 3.2, 2, 0.4, 0.9);
  }
  if (f.onGround && f.speed > 14 && Math.random() < dt * 30) {
    spawnParticles(f.x, f.y, f.z - GEAR_HEIGHT + 1, 2, 'rgba(245,250,252,A)', 4.5, 10, 2.4, 0.8);
  }
  if (G.mode === 'rescue' && G.rescue && G.rescue.phase !== 'done' && Math.random() < dt * 7)
    spawnParticles(G.rescue.x, G.rescue.y, 6, 1, 'rgba(255,110,60,A)', 4, 4, 7, 2.2);
  if (G.mode === 'cargo' && G.cratesLeft > 0 && Math.random() < dt * 5)
    spawnParticles(G.cargoTarget.x + 120, G.cargoTarget.y, 4, 1, 'rgba(255,190,60,A)', 4, 4, 6, 2);
  // Target tracking for compass bug, arrow and objective card.
  const target = currentTarget();
  G.targetPoint = target;
  if (target) {
    G.targetBearing = headingTo(f.x, f.y, target.x, target.y);
    G.targetDistance = Math.hypot(target.x - f.x, target.y - f.y);
  } else { G.targetBearing = null; G.targetDistance = undefined; }
  if ((G.mode === 'cargo' && G.cratesLeft > 0 || G.mode === 'calving' && G.calving && G.calving.raftsLeft > 0) && !f.onGround)
    G.dropSight = predictCargoImpact(f, G.wind.x, G.wind.y, G.save.upgrades.sight);
  else G.dropSight = null;
  // Radio chatter keeps the archipelago feeling staffed.
  G.chatterTimer -= dt;
  if (G.chatterTimer <= 0) {
    G.chatterTimer = 26 + Math.random() * 22;
    if (!G.radio || G.time > G.radio.until)
      radio(RADIO_CHATTER[Math.floor(Math.random() * RADIO_CHATTER.length)], 5);
  }
  sfx.updateFlightAudio(f.throttle, f.speed, f.engineOn);
  if (G.finishTimer > 0) {
    G.finishTimer -= dt;
    if (G.finishTimer <= 0) { G.screen = 'results'; sfx.silenceFlightAudio(); }
  }
}
function buildObjectiveLines() {
  const f = G.flight;
  const target = currentTarget();
  const lines = [];
  if (f.onGround && !f.airborneOnce)
    lines.push('Shift / wheel: throttle up · W: rotate');
  if (target) lines.push(`▶ ${target.label} · ${fmtDist(G.targetDistance || 0)} · steer ${pad3(G.targetBearing || 0)}°`);
  if (G.mode === 'campaign' || G.mode === 'contract') {
    if (G.rings && G.ringIndex < G.rings.length) lines.push(`Thread the gold rings, then land at ${G.destStation.name}`);
    else lines.push(`Line up on the ice strip at ${G.destStation.name} (hdg ${pad3(G.destStation.rwyHdg)}°)`);
  } else if (G.mode === 'rescue') {
    if (G.rescue.phase === 'return') lines.push('Survivor aboard — rings home, then land gentle');
    else lines.push('Hold slow + low over the floe to winch');
  } else if (G.mode === 'cargo') {
    lines.push(G.cratesLeft > 0 ? 'Put the ✕ sight on the bullseye, press X' : 'Land at Port Halcyon to finish');
  } else if (G.mode === 'slalom') {
    lines.push(G.gateIndex < 10 ? 'Stay low through the pylons' : 'Land at Port Halcyon — stop the clock!');
  } else if (G.mode === 'survey') {
    lines.push(G.survey && G.survey.photos.length >= SURVEY_PODS.length
      ? 'Film full — land at Port Halcyon'
      : 'Frame the beluga pod: near, low, slow');
  } else if (G.mode === 'calving') {
    lines.push(G.calving && calvingDone(G.calving)
      ? 'Swimmers rafted — land at Port Halcyon'
      : 'Lead the drift, drop rafts with X before the next wave');
  } else if (G.mode === 'storm') {
    lines.push(G.rings && G.ringIndex < G.rings.length
      ? 'Thread rings through the lightning'
      : `Break out and land at ${G.destStation.name}`);
  } else if (G.mode === 'escort') {
    lines.push(G.escort && G.escort.phase === 'return'
      ? 'Escort complete — land at Port Halcyon'
      : 'Hold station low off Sisu\'s bow');
  } else if (G.mode === 'aurora') {
    lines.push(G.rings && G.ringIndex < G.rings.length
      ? 'Night rings — trust the lights'
      : 'Floodlit strip ahead at Port Halcyon');
  }
  G.objectiveLines = lines.slice(0, 3);
}
// Title/menu backdrop: the Albatross flies a lazy circuit over Port Halcyon.
function updateBackdrop(dt) {
  G.autopilotAngle += dt * 0.045;
  const home = stationById('halcyon');
  const r = 2100;
  const x = home.x + Math.cos(G.autopilotAngle) * r;
  const y = home.y + Math.sin(G.autopilotAngle) * r;
  if (!G.flight || G.screen !== 'flight') {
    G.flight = G.flight && G.backdrop ? G.flight : createFlightState({
      x, y, z: 340, heading: 0, speed: 56, throttle: 0.72, onGround: false, fuel: 100,
    });
    G.backdrop = true;
  }
  const f = G.flight;
  f.x = x; f.y = y;
  f.z = 340 + Math.sin(G.time * 0.35) * 36;
  f.heading = ((Math.atan2(-Math.sin(G.autopilotAngle), Math.cos(G.autopilotAngle)) / DEG) + 360) % 360;
  f.roll = -24 + Math.sin(G.time * 0.5) * 5;
  f.pitch = 3 + Math.sin(G.time * 0.35 + 1) * 2.4;
  f.speed = 56; f.throttle = 0.72; f.onGround = false; f.flaps = 0;
  G.weather = 'clear';
  G.rings = null; G.gates = null; G.rescue = null; G.dropSight = null; G.escort = null; G.survey = null; G.calving = null;
  G.originStation = home; G.destStation = stationById('kittiwake');
  if (Math.random() < dt * 16) {
    const h = f.heading * DEG;
    spawnParticles(f.x - Math.sin(h) * 9, f.y - Math.cos(h) * 9, f.z - 1, 1,
      'rgba(225,235,240,A)', 3, 2, 0.3, 0.9);
  }
}

// ---- screens ----------------------------------------------------------------------
function dimBackdrop(alpha = 0.34) {
  ctx.fillStyle = `rgba(10,38,54,${alpha})`;
  ctx.fillRect(0, 0, W, H);
}
function drawTitleScreen() {
  drawScene(ctx, G, W, H);
  const cx = W / 2;
  // Title block, top-left over the live circuit.
  const tx = Math.max(36, W * 0.045), ty = 54;
  roundedPanel(ctx, tx - 18, ty - 22, 560, 214, 18, 'rgba(248,251,252,0.88)', 'rgba(20,70,95,0.25)');
  drawText(ctx, '✈  HALCYON ALBATROSS', tx, ty + 22, 44, INK, 'left', 900);
  drawText(ctx, 'The Glacier Rescue Run', tx + 3, ty + 62, 25, ACCENT, 'left', 800);
  drawText(ctx, 'Fly the orange rescue seaplane between six arctic research', tx + 3, ty + 100, 16.5, INK, 'left', 600);
  drawText(ctx, 'stations: thread the rings, winch survivors off the floes,', tx + 3, ty + 124, 16.5, INK, 'left', 600);
  drawText(ctx, 'drop supply crates and grease the ice-strip landings.', tx + 3, ty + 148, 16.5, INK, 'left', 600);
  const stars = G.save.legs.reduce((sum, l) => sum + l.stars, 0);
  drawText(ctx, `cr  ${fmtInt(G.save.credits)} rescue credits · ★ ${stars}/18 campaign stars · ${G.save.achievements.length}/${ACHIEVEMENTS.length} medals`,
    tx + 3, ty + 178, 15, TEAL, 'left', 800);
  // Menu buttons: sorties left, expeditions + office right.
  const bx = tx - 18, bw = 336, bh = 47;
  const columns = [
    [
      ['to-chart', 'CAMPAIGN — SEASON CHART', true],
      ['start-rescue', '🪝  WINCH RESCUE', false],
      ['start-cargo', '📦  CARGO DROP', false],
      ['start-slalom', '🏁  GATE SLALOM', false],
      ['start-survey', '📸  BELUGA PHOTO SURVEY', false],
    ],
    [
      ['start-calving', '🧊  GLACIER CALVING RESCUE', false],
      ['start-storm', '⚡  STORM-FRONT CROSSING', false],
      ['start-escort', '🚢  ICEBREAKER ESCORT', false],
      ['start-aurora', '🌌  AURORA NIGHT LEG', false],
      ['to-office', '📋  CONTRACTS & HANGAR', false],
      ['to-logbook', '📖  LOGBOOK & MEDALS', false],
      ['to-help', '❓  HOW TO FLY', false],
    ],
  ];
  columns.forEach((items, col) => {
    let by = ty + 212;
    for (const [id, label, primary] of items) {
      drawButton(ctx, G, id, bx + col * (bw + 14), by, bw, bh, label, { primary, size: 17 });
      by += bh + 9;
    }
  });
  drawText(ctx, 'Mouse steers · W/A/S/D pitch & roll · Shift throttle · C cockpit · M mute',
    cx, H - 26, 15, '#ffffff', 'center', 700);
}
function drawChartScreen() {
  drawScene(ctx, G, W, H);
  dimBackdrop(0.42);
  const size = Math.min(H - 150, 620);
  const x0 = Math.max(24, W / 2 - size - 330), y0 = (H - size) / 2 + 24;
  textWithShadow(ctx, 'SEASON CHART — THE GLACIER RESCUE CIRCUIT', W / 2, 44, 27, '#ffffff');
  drawChart(ctx, G, x0, y0, size);
  const cx = x0 + size + 26, cw = Math.min(620, W - cx - 24);
  let cy = y0;
  LEGS.forEach((leg, i) => {
    const from = stationById(leg.from), to = stationById(leg.to);
    const rec = G.save.legs[i];
    const locked = i > 0 && G.save.legs[i - 1].stars === 0;
    const cardH = (size - 5 * 10) / 6;
    roundedPanel(ctx, cx, cy, cw, cardH, 12, locked ? 'rgba(225,233,238,0.92)' : PAPER, 'rgba(20,70,95,0.3)');
    drawText(ctx, `LEG ${i + 1} · ${leg.title}`, cx + 16, cy + 22, 17, locked ? '#7d8f9b' : INK, 'left', 800);
    drawText(ctx, `${from.name} → ${to.name} · ${leg.rings} rings · ${WEATHERS[leg.weather].icon} ${WEATHERS[leg.weather].label} · par ${fmtClock(leg.par)}`,
      cx + 16, cy + 46, 13.5, locked ? '#93a5b1' : TEAL, 'left', 700);
    drawText(ctx, locked ? 'Complete the previous leg to unlock.' : leg.brief, cx + 16, cy + 68, 13, '#4a6272', 'left', 600);
    const starText = '★'.repeat(rec.stars) + '☆'.repeat(3 - rec.stars);
    drawText(ctx, rec.grade ? `${starText}  grade ${rec.grade} · best ${fmtInt(rec.best)}` : starText,
      cx + cw - 128, cy + 24, 15, '#d9930d', 'right', 800);
    drawButton(ctx, G, `leg-${i}`, cx + cw - 112, cy + cardH - 46, 96, 36,
      locked ? '🔒 LOCKED' : 'FLY ▶', { primary: !locked, disabled: locked, size: 15 });
    cy += cardH + 10;
  });
  drawButton(ctx, G, 'to-title', 24, H - 66, 150, 46, '← TITLE', { size: 16 });
  drawText(ctx, `cr  ${fmtInt(G.save.credits)} credits`, W - 24, H - 42, 17, '#ffffff', 'right', 800);
}
function drawOfficeScreen() {
  drawScene(ctx, G, W, H);
  dimBackdrop(0.46);
  textWithShadow(ctx, '📋  CONTRACTS & HANGAR', W / 2, 42, 28, '#ffffff');
  drawText(ctx, `cr  ${fmtInt(G.save.credits)} rescue credits · contracts completed ${G.save.contractsDone}`,
    W / 2, 72, 16, '#eaf6fb', 'center', 700);
  const colW = Math.min(560, W / 2 - 44);
  const leftX = W / 2 - colW - 18, rightX = W / 2 + 18;
  let cy = 96;
  drawText(ctx, 'TODAY\'S CONTRACTS', leftX + 4, cy + 8, 16, '#ffd23f', 'left', 800);
  cy += 26;
  if (G.contracts.length === 0)
    drawText(ctx, 'Board cleared — new contracts tomorrow. Fly the campaign meanwhile!', leftX + 4, cy + 30, 15, '#ffffff', 'left', 600);
  for (const contract of G.contracts) {
    const from = stationById(contract.from), to = stationById(contract.to);
    const cardH = 92;
    roundedPanel(ctx, leftX, cy, colW, cardH, 12, PAPER, 'rgba(20,70,95,0.3)');
    const kindColor = { Fragile: '#7a3b8f', Urgent: '#c63b2a', Heavy: '#8a5a33', Medical: '#14708a', Standard: '#4a6272' }[contract.kind];
    ctx.fillStyle = kindColor;
    ctx.beginPath(); ctx.roundRect(leftX, cy, 118, 26, [12, 0, 8, 0]); ctx.fill();
    drawText(ctx, contract.kind.toUpperCase(), leftX + 59, cy + 14, 12.5, '#ffffff', 'center', 800);
    drawText(ctx, `${contract.item}`, leftX + 130, cy + 15, 16, INK, 'left', 800);
    drawText(ctx, `${from.name} → ${to.name} · ${contract.rings} rings · ${WEATHERS[contract.weather].icon} ${WEATHERS[contract.weather].label} · par ${fmtClock(contract.par)}`,
      leftX + 16, cy + 44, 13.5, TEAL, 'left', 700);
    drawText(ctx, contract.condition, leftX + 16, cy + 66, 13, '#6b4a2a', 'left', 600);
    drawText(ctx, `cr ${contract.pay}`, leftX + colW - 118, cy + 20, 21, '#d9930d', 'right', 900);
    drawButton(ctx, G, `contract-${contract.id}`, leftX + colW - 104, cy + cardH - 44, 90, 34, 'FLY ▶', { primary: true, size: 15 });
    cy += cardH + 10;
  }
  let uy = 96;
  drawText(ctx, 'HANGAR UPGRADES', rightX + 4, uy + 8, 16, '#ffd23f', 'left', 800);
  uy += 26;
  for (const spec of UPGRADES) {
    const level = G.save.upgrades[spec.id];
    const cardH = 76;
    roundedPanel(ctx, rightX, uy, colW, cardH, 12, PAPER, 'rgba(20,70,95,0.3)');
    drawText(ctx, `${spec.icon} ${spec.name}`, rightX + 16, uy + 22, 16.5, INK, 'left', 800);
    drawText(ctx, spec.blurb, rightX + 16, uy + 46, 13.5, '#4a6272', 'left', 600);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = i < level ? '#2f9e63' : 'rgba(20,70,95,0.18)';
      ctx.beginPath(); ctx.roundRect(rightX + 16 + i * 34, uy + 56, 28, 9, 4); ctx.fill();
    }
    if (level >= 3) drawText(ctx, 'MAX ✓', rightX + colW - 16, uy + 38, 16, '#2f9e63', 'right', 800);
    else {
      const cost = spec.costs[level];
      drawButton(ctx, G, `upgrade-${spec.id}`, rightX + colW - 128, uy + 18, 112, 40,
        `BUY cr ${cost}`, { primary: G.save.credits >= cost, disabled: G.save.credits < cost, size: 15 });
    }
    uy += cardH + 10;
  }
  drawButton(ctx, G, 'to-title', 24, H - 66, 150, 46, '← TITLE', { size: 16 });
}
function drawLogbookScreen() {
  drawScene(ctx, G, W, H);
  dimBackdrop(0.48);
  textWithShadow(ctx, '📖  PILOT LOGBOOK & MEDALS', W / 2, 42, 28, '#ffffff');
  const colW = Math.min(560, W / 2 - 44);
  const leftX = W / 2 - colW - 18, rightX = W / 2 + 18;
  roundedPanel(ctx, leftX, 84, colW, H - 180, 14, PAPER, 'rgba(20,70,95,0.3)');
  drawText(ctx, 'RECENT SORTIES', leftX + 18, 110, 16, INK, 'left', 800);
  if (G.save.logbook.length === 0)
    drawText(ctx, 'No sorties yet — the ice is waiting, pilot.', leftX + 18, 146, 15, '#4a6272', 'left', 600);
  G.save.logbook.slice(0, 13).forEach((entry, i) => {
    const y = 142 + i * 34;
    drawText(ctx, `${entry.success ? '✓' : '✗'} ${entry.route}`, leftX + 18, y, 14.5, INK, 'left', 700);
    drawText(ctx, `${entry.when} · ${fmtInt(entry.score)} pts · grade ${entry.grade} · ${fmtClock(entry.time)}`,
      leftX + colW - 18, y, 13, '#4a6272', 'right', 600);
  });
  roundedPanel(ctx, rightX, 84, colW, H - 180, 14, PAPER, 'rgba(20,70,95,0.3)');
  drawText(ctx, `MEDALS ${G.save.achievements.length}/${ACHIEVEMENTS.length}`, rightX + 18, 110, 16, INK, 'left', 800);
  ACHIEVEMENTS.forEach((ach, i) => {
    const col = i % 2, row = Math.floor(i / 2);
    const x = rightX + 18 + col * (colW / 2), y = 140 + row * 36;
    const got = G.save.achievements.includes(ach.id);
    drawText(ctx, `${got ? '🏆' : '☆'} ${ach.name}`, x, y, 14, got ? INK : '#93a5b1', 'left', 800);
    drawText(ctx, ach.desc, x + 24, y + 16, 11, got ? '#4a6272' : '#aebec9', 'left', 600);
  });
  drawButton(ctx, G, 'to-title', 24, H - 66, 150, 46, '← TITLE', { size: 16 });
}
function drawHelpOverlay() {
  dimBackdrop(0.55);
  const w = Math.min(760, W - 60), h = Math.min(600, H - 70);
  const x = (W - w) / 2, y = (H - h) / 2;
  roundedPanel(ctx, x, y, w, h, 16, PAPER, 'rgba(20,70,95,0.35)');
  drawText(ctx, '❓ HOW TO FLY THE ALBATROSS', x + w / 2, y + 38, 24, INK, 'center', 900);
  const rows = [
    ['Mouse', 'Steer: move off-centre to bank & climb (T toggles)'],
    ['A / D or ← / →', 'Roll — bank to turn'],
    ['W / S or ↑ / ↓', 'Pitch — W climbs, S descends'],
    ['Shift / Ctrl, R / V, wheel, 0–9', 'Throttle'],
    ['F', 'Flaps: up → take-off → landing (slower stall)'],
    ['B or Space', 'Ski brakes on the ice'],
    ['C', 'Chase view ⇄ cockpit view'],
    ['X or click', 'Drop a crate (Cargo Drop)'],
    ['P / Esc · H · M', 'Pause · help · mute'],
    ['', ''],
    ['Take-off', 'Throttle up, keep her straight, W at ~55 kt to rotate'],
    ['Rings', 'Thread the gold ring; centre hits + chains pay more'],
    ['Landing', 'Flaps down, ~65 kt, gentle sink, on the centreline'],
    ['Winch', 'Slow (<105 kt) and low (40–220 m) over the survivor'],
    ['⚡ Storm front', 'Ride the turbulence, thread rings through lightning'],
    ['🚢 Escort', 'Hold station near + low off the icebreaker Sisu'],
    ['🌌 Aurora night', 'Night rings; floodlit strip and landing lights'],
    ['📸 Photo survey', 'Frame each beluga pod near, low and slow to shoot'],
    ['🧊 Calving rescue', 'Lead the drift, drop rafts (X) between calving waves'],
    ['Stall', 'Too slow = nose drops. Lower the nose, add power'],
  ];
  rows.forEach(([key, desc], i) => {
    const ry = y + 74 + i * 26;
    if (key) drawText(ctx, key, x + 34, ry, 15, ACCENT, 'left', 800);
    drawText(ctx, desc, x + 300, ry, 15, INK, 'left', 600);
  });
  drawButton(ctx, G, 'close-help', x + w / 2 - 90, y + h - 62, 180, 44, 'GOT IT', { primary: true, size: 16 });
}
function drawPauseOverlay() {
  dimBackdrop(0.5);
  const w = 380, h = 330, x = (W - w) / 2, y = (H - h) / 2;
  roundedPanel(ctx, x, y, w, h, 16, PAPER, 'rgba(20,70,95,0.35)');
  drawText(ctx, '⏸ PAUSED', x + w / 2, y + 44, 27, INK, 'center', 900);
  drawButton(ctx, G, 'resume', x + 50, y + 84, w - 100, 50, '▶ RESUME', { primary: true, size: 17 });
  drawButton(ctx, G, 'restart', x + 50, y + 146, w - 100, 50, '↻ RESTART SORTIE', { size: 17 });
  drawButton(ctx, G, 'to-help', x + 50, y + 208, w - 100, 50, '❓ HOW TO FLY', { size: 17 });
  drawButton(ctx, G, 'quit-flight', x + 50, y + 270, w - 100, 50, '✕ ABANDON TO TITLE', { size: 17 });
}
function drawResultsScreen() {
  drawScene(ctx, G, W, H);
  dimBackdrop(0.38);
  const r = G.result;
  if (!r) return;
  const w = Math.min(640, W - 60), x = (W - w) / 2;
  const lines = G.components.slice(-9);
  const h = 300 + lines.length * 27 + (r.contractNote ? 30 : 0);
  const y = Math.max(30, (H - h) / 2);
  roundedPanel(ctx, x, y, w, h, 18, PAPER, 'rgba(20,70,95,0.35)');
  ctx.fillStyle = r.success ? '#2f9e63' : '#c63b2a';
  ctx.beginPath(); ctx.roundRect(x, y, w, 62, [18, 18, 0, 0]); ctx.fill();
  drawText(ctx, r.success ? `✓ SORTIE COMPLETE — ${r.routeLabel}` : `✗ SORTIE ENDED — ${r.routeLabel}`,
    x + w / 2, y + 32, 19, '#ffffff', 'center', 900);
  if (r.note) {
    drawText(ctx, r.note, x + w / 2, y + 92, 15, INK, 'center', 600);
  }
  // Grade medallion + stars.
  const gy = y + (r.note ? 152 : 128);
  ctx.fillStyle = r.grade === 'S' ? '#f2b705' : r.success ? TEAL : '#93a5b1';
  ctx.beginPath(); ctx.arc(x + 96, gy, 46, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.arc(x + 96, gy, 40, 0, Math.PI * 2); ctx.stroke();
  drawText(ctx, r.grade, x + 96, gy + 2, 46, '#ffffff', 'center', 900);
  drawText(ctx, '★'.repeat(r.stars) + '☆'.repeat(3 - r.stars), x + 96, gy + 66, 24, '#d9930d', 'center', 900);
  drawText(ctx, `${fmtInt(G.score)} POINTS`, x + 190, gy - 26, 30, INK, 'left', 900);
  drawText(ctx, `Time ${fmtClock(G.elapsed)} · par ${fmtClock(G.par)} · best ring chain ×${G.bestChain}`,
    x + 190, gy + 8, 15.5, '#4a6272', 'left', 700);
  drawText(ctx, `+ cr ${r.creditsEarned} rescue credits  (balance cr ${fmtInt(G.save.credits)})`,
    x + 190, gy + 38, 16.5, '#b97a06', 'left', 800);
  if (r.landing) {
    const bars = [['Sink', r.landing.bars.sink], ['Centreline', r.landing.bars.centre],
                  ['Speed', r.landing.bars.speed], ['Alignment', r.landing.bars.align]];
    bars.forEach(([label, v], i) => {
      const bx = x + 190 + (i % 2) * 210, by = gy + 66 + Math.floor(i / 2) * 26;
      drawText(ctx, label, bx, by, 12.5, '#4a6272', 'left', 700);
      ctx.fillStyle = 'rgba(20,70,95,0.15)';
      ctx.beginPath(); ctx.roundRect(bx + 78, by - 6, 104, 12, 6); ctx.fill();
      ctx.fillStyle = v > 0.7 ? '#2f9e63' : v > 0.4 ? '#f2b705' : '#e23b2e';
      ctx.beginPath(); ctx.roundRect(bx + 78, by - 6, 104 * v, 12, 6); ctx.fill();
    });
  }
  let ly = gy + (r.landing ? 132 : 84);
  for (const comp of lines) {
    drawText(ctx, comp.label, x + 36, ly, 14.5, INK, 'left', 600);
    drawText(ctx, `+${fmtInt(comp.points)}`, x + w - 36, ly, 14.5, TEAL, 'right', 800);
    ly += 27;
  }
  if (r.contractNote) { drawText(ctx, r.contractNote, x + w / 2, ly + 4, 15, '#b97a06', 'center', 800); ly += 30; }
  drawButton(ctx, G, 'fly-again', x + 36, y + h - 66, 240, 48, '↻ FLY AGAIN', { primary: true, size: 17 });
  drawButton(ctx, G, 'results-chart', x + w - 276, y + h - 66, 240, 48,
    G.mode === 'campaign' ? 'SEASON CHART' : '← TITLE', { size: 17 });
}
function drawFlightScreen() {
  buildObjectiveLines();
  drawScene(ctx, G, W, H);
  drawCompassAndTapes(ctx, G, W, H);
  const cardBottom = drawObjectiveCard(ctx, G, W, H);
  drawModeCard(ctx, G, W, H, cardBottom);
  drawSurveyViewfinder(ctx, G, W, H);
  drawMinimap(ctx, G, W, H);
  drawWarningsAndTicker(ctx, G, W, H);
  drawInstrumentPanel(ctx, G, W, H);
  if (G.paused) drawPauseOverlay();
}

// ---- screenshot staging -------------------------------------------------------------
function stageShot(name) {
  G.shotScene = true;
  G.frozen = true;
  G.save.credits = 860;
  G.save.legs[0] = { stars: 3, grade: 'A', best: 3410 };
  G.save.legs[1] = { stars: 2, grade: 'B', best: 2980 };
  G.save.upgrades = { engine: 1, wing: 1, tank: 1, hull: 0, winch: 1, sight: 1 };
  const home = stationById('halcyon'), kitti = stationById('kittiwake');
  if (name === 'chart') {
    G.screen = 'chart';
    updateBackdrop(0.016);
    return;
  }
  if (name === 'cover') {
    // Final ring of leg 2 with Sastrugi Camp, its red roofs and ice strip
    // spread out beyond the ring — aircraft, panel, ring and runway in one frame.
    startLeg(1);
    G.shotScene = true; G.frozen = true;
    const ring = G.rings[G.rings.length - 1];
    G.ringIndex = G.rings.length - 1; G.chain = 5; G.bestChain = 5;
    G.rings.forEach((r, i) => { if (i < G.ringIndex) r.passed = true; });
    const px = ring.x - 200, py = ring.y - 455;
    Object.assign(G.flight, {
      x: px, y: py, z: ring.z + 10,
      heading: headingTo(px, py, ring.x, ring.y) + 10,
      pitch: 2, roll: -12, speed: 56, throttle: 0.72,
      onGround: false, airborneOnce: true, fuel: 68, flaps: 0,
    });
    G.score = 2610; G.elapsed = 171;
    radio('Sastrugi camp: Albatross, final ring dead ahead, strip and camp beyond. Bring her home.', 30);
  } else if (name === 'storm') {
    startStormFrontCrossing();
    G.shotScene = true; G.frozen = true;
    const ring = G.rings[2];
    G.ringIndex = 2; G.chain = 2; G.bestChain = 2;
    G.rings[0].passed = true; G.rings[1].passed = true;
    G.turbulence = 0.82; G.stormAnnounced = true;
    const px = ring.x - 780, py = ring.y + 240;
    Object.assign(G.flight, {
      x: px, y: py, z: ring.z + 18,
      heading: headingTo(px, py, ring.x, ring.y) + 7,
      pitch: 3, roll: 17, speed: 54, throttle: 0.86,
      onGround: false, airborneOnce: true, fuel: 74, flaps: 0,
    });
    G.score = 1180; G.elapsed = 104;
    radio('Tower: Albatross, you are in the front. Lightning all around — ring three in the murk.', 30);
  } else if (name === 'escort') {
    startIcebreakerEscort();
    G.shotScene = true; G.frozen = true;
    G.escort.ship = { x: -1750, y: -5380, heading: 82, speed: 7.5 };
    G.escort.meter = 0.62; G.escort.inBubble = true; G.escort.quality = 0.81;
    G.escort.distToShip = 618; G.escort.timeInBubble = 38;
    const px = -2280, py = -5720;
    Object.assign(G.flight, {
      x: px, y: py, z: 152,
      heading: headingTo(px, py, G.escort.ship.x, G.escort.ship.y) - 26,
      pitch: 1, roll: -12, speed: 38, throttle: 0.52,
      onGround: false, airborneOnce: true, fuel: 79, flaps: 1,
    });
    G.score = 940; G.elapsed = 148;
    radio('Sisu: Albatross holding station off my bow. Channel breaking nicely, keep her there.', 30);
  } else if (name === 'aurora') {
    startAuroraNightLeg();
    G.shotScene = true; G.frozen = true;
    const ring = G.rings[G.rings.length - 1];
    G.ringIndex = G.rings.length - 1; G.chain = 6; G.bestChain = 6;
    G.rings.forEach((r, i) => { if (i < G.ringIndex) r.passed = true; });
    const px = ring.x - 430, py = ring.y - 520;
    Object.assign(G.flight, {
      x: px, y: py, z: ring.z + 34,
      heading: headingTo(px, py, ring.x, ring.y) + 8,
      pitch: 2, roll: -11, speed: 52, throttle: 0.68,
      onGround: false, airborneOnce: true, fuel: 61, flaps: 0,
    });
    G.score = 2980; G.elapsed = 214;
    radio('Port Halcyon: aurora is dancing, strip floodlit, final ring ahead. Welcome home.', 30);
  } else if (name === 'survey') {
    startSurvey();
    G.shotScene = true; G.frozen = true;
    // Pod 2 in frame over bright teal water, one photograph already in the
    // camera, tracking meter nearly full — viewfinder, pod ring, photo card.
    G.survey.photos = [{ pod: SURVEY_PODS[0].name, score: 92, points: 566 }];
    G.survey.podIndex = 1; G.survey.meter = 0.74; G.survey.bestPhoto = 92;
    G.survey.inZone = true; G.survey.quality = 0.86; G.survey.dist = 512;
    G.survey.flashUntil = -0.05; // print card visible, shutter flash already faded
    const pod = SURVEY_PODS[1];
    const px = pod.cx - 390, py = pod.cy - 440;
    Object.assign(G.flight, {
      x: px, y: py, z: 185,
      heading: headingTo(px, py, pod.cx, pod.cy) - 15,
      pitch: 1, roll: -9, speed: 42, throttle: 0.55,
      onGround: false, airborneOnce: true, fuel: 72, flaps: 1,
    });
    G.score = 566; G.elapsed = 196;
    radio('Beluga Bay: Pod 2 is spouting in the channel — hold her steady, camera tracking!', 30);
  } else if (name === 'calving') {
    startCalving();
    G.shotScene = true; G.frozen = true;
    // Berg mid-calve off the wall, wave ring racing south, one researcher
    // rafted, a raft under canopy over the next swimmer, sight on the drift.
    G.calving.waveAge = 4.1; G.calving.calvings = 2;
    G.calving.survivors[0].saved = true; G.calving.survivors[0].raftDist = 31;
    G.calving.raftsLeft = 4; G.calving.bestRaft = 31;
    G.calving.rafts = [{ x: 240, y: 4020, z: 155, vx: 6, vy: 9, vz: -7, canopy: true, landed: false, age: 5 }];
    const px = -420, py = 3520;
    Object.assign(G.flight, {
      x: px, y: py, z: 238,
      heading: headingTo(px, py, CALVING_FRONT_SHOT.x, CALVING_FRONT_SHOT.y) - 7,
      pitch: 1, roll: -10, speed: 44, throttle: 0.58,
      onGround: false, airborneOnce: true, fuel: 70, flaps: 1,
    });
    G.score = 824; G.elapsed = 188;
    radio('Coast watch: she calved! Wave is running — raft Tomas before it shoves him south!', 30);
  } else if (name === 'rescue') {
    startRescue();
    G.shotScene = true; G.frozen = true;
    const spot = RESCUE_SPOTS[0];
    G.weather = 'clear'; G.weatherLabel = '☀ Clear midday';
    G.rescue = { x: spot.x, y: spot.y, name: spot.name, phase: 'winching', winch: 0.58 };
    Object.assign(G.flight, {
      x: spot.x - 235, y: spot.y - 105, z: 150,
      heading: headingTo(spot.x - 235, spot.y - 105, spot.x, spot.y) + 19,
      pitch: 2, roll: 11, speed: 33, throttle: 0.46,
      onGround: false, airborneOnce: true, fuel: 64, flaps: 2,
    });
    G.score = 640; G.elapsed = 142;
    radio('Survivor: I see you! Slow and low, right over the floe!', 30);
  } else if (name === 'cargo') {
    startCargo();
    G.shotScene = true; G.frozen = true;
    const t = G.cargoTarget;
    G.cratesLeft = 2; G.bestCrate = 38;
    Object.assign(G.flight, {
      x: t.x - 820, y: t.y - 470, z: 205,
      heading: headingTo(t.x - 820, t.y - 470, t.x, t.y) + 15,
      pitch: 1, roll: -7, speed: 44, throttle: 0.58,
      onGround: false, airborneOnce: true, fuel: 81, flaps: 1,
    });
    G.cargoCrates = [{ x: t.x - 300, y: t.y - 180, z: 118, vx: 8, vy: 5, vz: -7, canopy: true, landed: false, age: 4 }];
    G.score = 1120; G.elapsed = 88;
    radio('Loadmaster: crate away under canopy. Sight is walking onto the bullseye.', 30);
  } else {
    G.screen = 'title';
    updateBackdrop(0.016);
    return;
  }
  const target = currentTarget();
  G.targetPoint = target;
  if (target) {
    G.targetBearing = headingTo(G.flight.x, G.flight.y, target.x, target.y);
    G.targetDistance = Math.hypot(target.x - G.flight.x, target.y - G.flight.y);
  }
  if (G.mode === 'cargo')
    G.dropSight = { x: G.cargoTarget.x - 64, y: G.cargoTarget.y - 30 };
  if (G.mode === 'calving' && G.calving && currentSurvivor(G.calving)) {
    const s = currentSurvivor(G.calving);
    G.dropSight = { x: s.x - 40, y: s.y - 55 };
  }
  void home; void kitti;
}

// ---- main loop ----------------------------------------------------------------------
let lastTs = performance.now();
function frame(ts) {
  const dt = clamp((ts - lastTs) / 1000, 0, 0.05);
  lastTs = ts;
  G.time += dt;
  G.buttons = [];
  updateAmbient(G.frozen ? dt * 0.35 : dt);
  if (G.screen === 'flight' || G.screen === 'results') {
    if (!G.paused && !G.helpOpen && !G.frozen && G.screen === 'flight') updateFlight(dt);
    else if (G.screen === 'results') { /* scene holds still behind the card */ }
  } else if (!shotName || G.screen !== 'flight') {
    if (G.screen !== 'flight') { G.backdrop = G.backdrop && G.screen !== 'flight'; updateBackdrop(dt); }
  }
  if (G.screen === 'title') drawTitleScreen();
  else if (G.screen === 'chart') drawChartScreen();
  else if (G.screen === 'office') drawOfficeScreen();
  else if (G.screen === 'logbook') drawLogbookScreen();
  else if (G.screen === 'results') drawResultsScreen();
  else drawFlightScreen();
  if (G.helpOpen) drawHelpOverlay();
  const status = document.getElementById('status');
  if (status) status.textContent = G.screen === 'flight'
    ? `Flying ${G.objectiveTitle}. Score ${G.score}.` : `Halcyon Albatross ${G.screen} screen.`;
  if (shotName && !window.__shotReady) window.__shotReady = true;
  requestAnimationFrame(frame);
}
if (shotName) stageShot(shotName);
else { G.weather = 'clear'; updateBackdrop(0.016); }
requestAnimationFrame(frame);

// Hooks for headless playtests (read-only state + the same starters buttons use).
window.__game = {
  get screen() { return G.screen; },
  get flight() { return G.flight; },
  get buttons() { return G.buttons; },
  get save() { return G.save; },
  get rings() { return G.rings; },
  get gates() { return G.gates; },
  get rescue() { return G.rescue; },
  get cargoTarget() { return G.cargoTarget; },
  get survey() { return G.survey; },
  get calving() { return G.calving; },
  get destStation() { return G.destStation; },
  legs: LEGS.length, stations: STATIONS.length, achievements: ACHIEVEMENTS.length,
  contracts: G.contracts,
  startLeg, startRescue, startCargo, startSlalom, startSurvey, startCalving, dropCrate, dropLifeRaft,
  state() {
    const f = G.flight;
    return {
      screen: G.screen, mode: G.mode, score: G.score, elapsed: Math.round(G.elapsed),
      x: Math.round(f.x), y: Math.round(f.y), z: Math.round(f.z),
      speed: Math.round(f.speed), heading: Math.round(f.heading),
      onGround: f.onGround, outcome: f.outcome, hull: Math.round(f.hull),
      ringIndex: G.ringIndex, ringsPassed: G.rings ? G.rings.filter((r) => r.passed).length : 0,
      gateIndex: G.gateIndex, gatesPassed: G.gates ? G.gates.filter((g) => g.passed).length : 0,
      rescuePhase: G.rescue ? G.rescue.phase : null, winch: G.rescue ? +G.rescue.winch.toFixed(2) : 0,
      surveyPhotos: G.survey ? G.survey.photos.length : 0,
      surveyMeter: G.survey ? +G.survey.meter.toFixed(2) : 0,
      calvingSaved: G.calving ? savedCount(G.calving) : 0,
      raftsLeft: G.calving ? G.calving.raftsLeft : 0,
      cratesLeft: G.cratesLeft, bestCrate: G.bestCrate === null ? null : Math.round(G.bestCrate),
      result: G.result ? { success: G.result.success, grade: G.result.grade, stars: G.result.stars } : null,
      credits: G.save.credits,
    };
  },
};
