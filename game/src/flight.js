// flight.js — the Albatross flight model: throttle, pitch/roll banking turns,
// stall with nose-drop, flaps, fuel burn, wind and gusts, ground roll and
// rotation, touchdown grading, crash and ditching outcomes. Arcade-true:
// every number is readable on the instruments and forgiving enough to learn.
import { clamp, lerp, wrapAngleDeg, DEG } from './util.js';
import { terrainHeight, groundHeight, isWater, onRunway, runwayRelative, RUNWAY_LENGTH } from './world.js';

export const STALL_SPEED = 27;      // m/s clean (~52 kt)
export const MAX_SPEED = 92;        // m/s in a dive (~179 kt)
export const CRUISE_SPEED = 58;
export const GEAR_HEIGHT = 3.2;     // ski bottom to fuselage datum

export function createFlightState(start) {
  return {
    x: start.x, y: start.y, z: start.z,
    heading: start.heading, pitch: 0, roll: 0,
    speed: start.speed || 0, vspeed: 0,
    throttle: start.throttle || 0, flaps: 0,
    fuel: start.fuel, fuelMax: start.fuel,
    hull: 100, onGround: !!start.onGround, airborneOnce: !start.onGround,
    stalled: false, engineOn: true, brakes: false,
    groundSpeed: 0, driftX: 0, driftY: 0,
    touchdown: null, outcome: null, // 'landed' | 'crashed' | 'ditched' | 'stopped'
    bounceCooldown: 0, scrapeTime: 0,
  };
}

// One physics step. `input` = {pitch, roll, throttleDelta, brake} each -1..1.
// `env` = {windX, windY, gust, upgrades:{engine,wing,tank,hull}, heavy}
export function stepFlight(f, input, env, dt, emit) {
  if (f.outcome === 'crashed') { f.speed = Math.max(0, f.speed - 30 * dt); return; }
  const up = env.upgrades;
  const stallSpeed = STALL_SPEED - up.wing * 2.2 - f.flaps * 3.4 + (env.heavy ? 3 : 0);
  f.stallSpeedNow = stallSpeed;

  // --- throttle & fuel ---
  f.throttle = clamp(f.throttle + input.throttleDelta * dt * 0.55, 0, 1);
  if (f.fuel <= 0) { f.fuel = 0; if (f.engineOn) { f.engineOn = false; emit('fuelEmpty'); } }
  if (f.engineOn) f.fuel = Math.max(0, f.fuel - dt * (0.16 + f.throttle * 0.85) * (env.heavy ? 1.35 : 1));

  // --- attitude ---
  const authority = clamp(f.speed / 34, 0.25, 1); // controls bite harder with airflow
  const targetRoll = input.roll * 52;
  f.roll += (targetRoll - f.roll) * Math.min(1, dt * (f.onGround ? 6 : 2.6));
  if (f.onGround) f.roll *= Math.max(0, 1 - dt * 5);
  const pitchRate = input.pitch * 26 * authority;
  f.pitch = clamp(f.pitch + pitchRate * dt, -24, 22);
  if (input.pitch === 0 && !f.onGround) f.pitch += (2 - f.pitch) * Math.min(1, dt * 0.55); // gentle self-level
  if (f.onGround && f.speed < stallSpeed * 0.92) f.pitch += (0 - f.pitch) * Math.min(1, dt * 4);

  // Gusts shove the wings around in squalls.
  if (!f.onGround && env.gust > 0.05) {
    const t = env.time;
    f.roll += Math.sin(t * 2.3 + f.x * 0.004) * env.gust * dt * 16;
    f.pitch += Math.sin(t * 3.1 + f.y * 0.005) * env.gust * dt * 5;
  }
  f.roll = clamp(f.roll, -68, 68);

  // --- stall ---
  const wasStalled = f.stalled;
  f.stalled = !f.onGround && f.speed < stallSpeed;
  if (f.stalled) {
    f.pitch = Math.max(-16, f.pitch - dt * 30); // nose drops
    if (!wasStalled) emit('stallStart');
  }

  // --- speed: thrust vs drag vs gravity along the flight path ---
  const maxThrust = (15.5 + up.engine * 2.4) * (env.heavy ? 0.86 : 1);
  const thrust = f.engineOn ? f.throttle * maxThrust : 0;
  const drag = 0.00155 * f.speed * f.speed * (1 + f.flaps * 0.55 + Math.abs(f.roll) / 160);
  const gravityAlongPath = -9.81 * Math.sin(f.pitch * DEG) * (f.onGround ? 0.25 : 1);
  let accel = thrust - drag + gravityAlongPath;
  if (f.onGround) {
    accel -= 1.1 + f.speed * 0.012;                    // ski friction on snow/ice
    if (input.brake) accel -= 7.5;
    if (f.throttle < 0.05 && f.speed < 2.2) accel = Math.min(accel, -f.speed / Math.max(dt, 0.001));
  }
  f.speed = clamp(f.speed + accel * dt, 0, MAX_SPEED + 14);

  // --- heading: banked turn, plus nose-wheel steering on the ground ---
  if (!f.onGround) {
    const turnRate = (9.81 * Math.tan(clamp(f.roll, -60, 60) * DEG) / Math.max(24, f.speed)) / DEG;
    f.heading = (f.heading + turnRate * dt + 360) % 360;
  } else if (f.speed > 2) {
    f.heading = (f.heading + input.roll * clamp(f.speed, 0, 26) * 0.55 * dt + 360) % 360;
  }

  // --- vertical speed from pitch, lift margin and flap float ---
  const liftMargin = clamp((f.speed - stallSpeed) / 16, -1, 1);
  let targetVspeed;
  if (f.onGround) targetVspeed = 0;
  else if (f.stalled) targetVspeed = -9 - (stallSpeed - f.speed) * 0.55;
  else targetVspeed = Math.sin(f.pitch * DEG) * f.speed + liftMargin * 1.1 + f.flaps * 0.35;
  f.vspeed += (targetVspeed - f.vspeed) * Math.min(1, dt * 2.4);

  // --- integrate position (air velocity + wind drift) ---
  const hRad = f.heading * DEG;
  const airX = Math.sin(hRad) * f.speed, airY = Math.cos(hRad) * f.speed;
  const windFactor = f.onGround ? 0.12 : 1;
  f.driftX = env.windX * windFactor; f.driftY = env.windY * windFactor;
  f.x += (airX + f.driftX) * dt;
  f.y += (airY + f.driftY) * dt;
  f.groundSpeed = Math.hypot(airX + f.driftX, airY + f.driftY);
  if (!f.onGround) f.z += f.vspeed * dt;
  f.bounceCooldown = Math.max(0, f.bounceCooldown - dt);

  const ground = groundHeight(f.x, f.y);
  const skiZ = ground + GEAR_HEIGHT;

  // --- liftoff ---
  if (f.onGround) {
    f.z = skiZ;
    if (f.speed >= stallSpeed * 0.98 && f.pitch > 4) {
      f.onGround = false; f.airborneOnce = true; f.vspeed = 2.5;
      emit('liftoff');
    } else if (f.speed >= stallSpeed * 1.22 && f.throttle > 0.55 && !input.brake) {
      f.onGround = false; f.airborneOnce = true; f.vspeed = 1.2; // fast enough to fly off flat
      emit('liftoff');
    }
    // Rolling into a building-height obstacle or deep rough at speed hurts.
    if (terrainHeight(f.x, f.y) > 26 && f.speed > 30) damageHull(f, dt * 14, env, emit, 'terrain scrape');
    return;
  }

  // --- touchdown / crash / ditch ---
  if (f.z <= skiZ && f.vspeed <= 1.5) {
    const sink = -f.vspeed;
    const overWater = isWater(f.x, f.y);
    const rough = terrainHeight(f.x, f.y) > 14;
    f.z = skiZ;
    if (sink > 7.5 || Math.abs(f.roll) > 34 || (rough && f.speed > 46) || (overWater && f.speed > 52)) {
      f.outcome = overWater && sink <= 9 ? 'ditched-hard' : 'crashed';
      f.onGround = true;
      damageHull(f, overWater ? 46 : 100, env, emit, 'impact');
      emit('crash', { sink, overWater });
      return;
    }
    // A bounce if we arrive fast and flat with energy to spare.
    if (sink > 4.3 && f.speed > stallSpeed * 1.75 && f.bounceCooldown <= 0 && !overWater) {
      f.vspeed = sink * 0.42; f.z = skiZ + 1.5; f.bounceCooldown = 1.2;
      damageHull(f, 6, env, emit, 'bounce');
      emit('bounce', { sink });
      return;
    }
    f.onGround = true;
    f.pitch = Math.min(f.pitch, 3);
    f.touchdown = {
      x: f.x, y: f.y, sink, speed: f.speed, roll: f.roll,
      heading: f.heading, overWater, rough, time: env.time,
    };
    if (overWater) { f.outcome = 'ditched'; emit('ditch', f.touchdown); }
    else {
      damageHull(f, Math.max(0, (sink - 2.6)) * 7 + (rough ? 9 : 0), env, emit, 'hard landing');
      emit('touchdown', f.touchdown);
    }
  }
  // Terrain strike while climbing away shallow (hillside).
  if (!f.onGround && f.z < skiZ - 2) {
    f.outcome = 'crashed'; f.onGround = true; f.z = skiZ;
    damageHull(f, 100, env, emit, 'terrain strike');
    emit('crash', { sink: -f.vspeed, overWater: false });
  }
}

export function damageHull(f, amount, env, emit, why) {
  if (amount <= 0) return;
  const reduced = amount * (1 - env.upgrades.hull * 0.16);
  f.hull = clamp(f.hull - reduced, 0, 100);
  if (f.hull <= 0 && f.outcome !== 'crashed') {
    f.outcome = 'crashed';
    emit('hullDestroyed', { why });
  }
}

// Grade a touchdown on the destination runway: sink, centreline, speed,
// alignment. Returns {score 0..1000, label, bars:{sink,centre,speed,align},
// lateral, along, onStrip}. Off-strip landings still score, just poorly.
export function gradeLanding(f, station) {
  const td = f.touchdown || { x: f.x, y: f.y, sink: 2, speed: f.speed, heading: f.heading };
  const rel = runwayRelative(station, td.x, td.y);
  const onStrip = onRunway(station, td.x, td.y, 6);
  const alignErr = Math.abs(wrapAngleDeg(td.heading - station.rwyHdg));
  const alignErrRev = Math.abs(wrapAngleDeg(td.heading - station.rwyHdg - 180));
  const align = Math.min(alignErr, alignErrRev);
  const bar = (v, good, bad) => clamp(1 - (v - good) / (bad - good), 0, 1);
  const bars = {
    sink: bar(td.sink, 0.7, 5.2),
    centre: bar(Math.abs(rel.lateral), 4, 46),
    speed: bar(td.speed, 34, 58),
    align: bar(align, 3, 40),
  };
  let score = Math.round(1000 * (bars.sink * 0.38 + bars.centre * 0.26 + bars.speed * 0.18 + bars.align * 0.18));
  if (!onStrip) score = Math.round(score * 0.35);
  if (Math.abs(rel.along) > RUNWAY_LENGTH / 2) score = Math.round(score * 0.6);
  const label = !onStrip ? 'OFF-STRIP' : score >= 880 ? 'GREASED IT' : score >= 720 ? 'SMOOTH' :
    score >= 520 ? 'FIRM' : score >= 320 ? 'ROUGH' : 'WHITE-KNUCKLE';
  return { score, label, bars, lateral: rel.lateral, along: rel.along, onStrip, sink: td.sink, speed: td.speed, align };
}

// Predicted cargo impact point: integrate a parachute crate from release.
export function predictCargoImpact(f, windX, windY, sightLevel) {
  let x = f.x, y = f.y, z = f.z - 4;
  const hRad = f.heading * DEG;
  let vx = Math.sin(hRad) * f.speed, vy = Math.cos(hRad) * f.speed, vz = f.vspeed;
  const dt = 0.12;
  for (let i = 0; i < 600 && z > groundHeight(x, y) + 1; i++) {
    const dragK = vz < -6.5 ? 0.55 : 0.16; // canopy opens after the first fall
    vx += (windX - vx) * dragK * dt * 2.2;
    vy += (windY - vy) * dragK * dt * 2.2;
    vz += (-7.2 - vz) * Math.min(1, dt * 1.6);
    x += vx * dt; y += vy * dt; z += vz * dt;
  }
  // A basic sight ignores some wind drift; the upgraded sight is exact.
  if (sightLevel < 2) {
    const err = (2 - sightLevel) * 0.16;
    x = lerp(x, f.x, err * 0.4); y = lerp(y, f.y, err * 0.4);
  }
  return { x, y };
}
