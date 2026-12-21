// modes.js — what there is to fly: the six-leg Glacier Rescue campaign, the
// winch-rescue, cargo-drop and gate-slalom sorties, the expedition sorties'
// weather (storm front, aurora night — see expeditions.js), the contracts
// board, hangar upgrades, achievements and the radio script. Pure data +
// generators; main.js runs the state machine, flight.js flies the plane.
import { clamp, dist2d, headingTo, makeRng, DEG } from './util.js';
import { STATIONS, stationById, runwayFrame, terrainHeight } from './world.js';

export const WEATHERS = {
  clear:  { label: 'Clear midday', icon: '☀', visibility: 9800, wind: 3.5, gust: 0.06, fog: [224, 240, 248] },
  squall: { label: 'Snow squall',  icon: '🌨', visibility: 2900, wind: 9.5, gust: 0.85, fog: [226, 238, 244] },
  fog:    { label: 'Sea fog',      icon: '🌫', visibility: 1650, wind: 2.0, gust: 0.12, fog: [232, 240, 244] },
  storm:  { label: 'Storm front',  icon: '⚡', visibility: 3400, wind: 13.5, gust: 1.6, fog: [96, 112, 130] },
  aurora: { label: 'Aurora night', icon: '🌌', visibility: 8600, wind: 2.6, gust: 0.05, fog: [16, 34, 58] },
};

// Campaign legs: station to station, ring count, weather, par time (seconds).
export const LEGS = [
  { from: 'halcyon', to: 'kittiwake', rings: 5, weather: 'clear',  par: 210, title: 'First Light Run', brief: 'Medical crates for the bird counters. Gentle rings, big sky.' },
  { from: 'kittiwake', to: 'sastrugi', rings: 6, weather: 'clear', par: 240, title: 'Over the Pressure Ridges', brief: 'Ice-core samples ride home in the aft hold. Mind the bergs.' },
  { from: 'sastrugi', to: 'beluga', rings: 6, weather: 'squall', par: 250, title: 'Squall Line', brief: 'A snow squall sits on the coast. Gusts will shove the wings.' },
  { from: 'beluga', to: 'aurora', rings: 7, weather: 'fog', par: 260, title: 'Fog Over the Observatory', brief: 'Sea fog swallows the coast. Trust the compass and the rings.' },
  { from: 'aurora', to: 'southlight', rings: 7, weather: 'squall', par: 300, title: 'The Long Southbound', brief: 'Lamp oil and a relief keeper for Southlight. Weather is rude.' },
  { from: 'southlight', to: 'halcyon', rings: 8, weather: 'clear', par: 320, title: 'Home to Port Halcyon', brief: 'The full rescue circuit closes. Bring her home greased.' },
];
export const legDistance = (leg) => {
  const a = stationById(leg.from), b = stationById(leg.to);
  return dist2d(a.x, a.y, b.x, b.y);
};

// Ring sequence along a route: gentle S-curves, climbing then descending to
// set up the approach. Each ring faces along the route heading.
export function buildRingCourse(fromStation, toStation, count, seed = 1) {
  const rng = makeRng(seed * 7919 + count * 131);
  const a = runwayFrame(fromStation), b = runwayFrame(toStation);
  const startX = a.cx + a.fx * 900, startY = a.cy + a.fy * 900;
  const endX = b.cx - b.fx * 1500, endY = b.cy - b.fy * 1500;
  const routeHdg = headingTo(startX, startY, endX, endY);
  const rings = [];
  for (let i = 0; i < count; i++) {
    const t = (i + 1) / (count + 1);
    const sway = Math.sin(t * Math.PI * 2 + seed) * 620 * (0.4 + rng() * 0.6);
    const px = startX + (endX - startX) * t + Math.cos(routeHdg * DEG) * sway;
    const py = startY + (endY - startY) * t - Math.sin(routeHdg * DEG) * sway;
    const ground = Math.max(0, terrainHeight(px, py));
    const cruise = 300 + Math.sin(t * Math.PI) * 190 + (rng() - 0.5) * 70;
    rings.push({
      x: px, y: py, z: Math.max(ground + 150, cruise * (1 - t * 0.45)),
      hdg: routeHdg, radius: 58, passed: false, accuracy: 0, index: i,
    });
  }
  return rings;
}

// Gate slalom: ten striped pylons in a slalom between Port Halcyon and the
// mid-sea islands, then land back at Port Halcyon to stop the clock.
export function buildSlalomCourse() {
  const home = stationById('halcyon');
  const f = runwayFrame(home);
  const gates = [];
  let x = f.cx + f.fx * 1100, y = f.cy + f.fy * 1100;
  let hdg = home.rwyHdg;
  for (let i = 0; i < 10; i++) {
    hdg += (i % 2 === 0 ? 1 : -1) * (26 + (i % 3) * 7);
    x += Math.sin(hdg * DEG) * 780;
    y += Math.cos(hdg * DEG) * 780;
    gates.push({ x, y, z: 0, hdg, width: 150, passed: false, split: 0, index: i });
  }
  return gates;
}
export const SLALOM_PAR = 168;

// Rescue: a survivor on a drifting floe; winch them up slow and low, then
// ring-run home to Port Halcyon and land them at the HQ strip.
export const RESCUE_SPOTS = [
  { x: -2050, y: -2350, name: 'overturned fishing boat' },
  { x: 1150, y: -2650, name: 'stranded snowmobile party' },
  { x: -2950, y: 1650, name: 'research sledge team' },
];
// Cargo: bullseye painted on the sea ice east of Port Halcyon.
export const CARGO_TARGET = { x: -1500, y: -4550, name: 'Kittiwake supply cache' };

// ---- contracts board ------------------------------------------------------
const CARGO_KINDS = [
  { kind: 'Medical', items: ['insulin crates', 'vaccine cold-boxes', 'a surgeon\'s kit', 'blood plasma'] },
  { kind: 'Standard', items: ['tinned peaches', 'mail sacks', 'boot liners', 'chart paper'] },
  { kind: 'Fragile', items: ['seismograph glass', 'egg incubators', 'a telescope mirror', 'hothouse seedlings'] },
  { kind: 'Urgent', items: ['generator parts', 'a radio valve set', 'storm-warning buoys', 'antivenom'] },
  { kind: 'Heavy', items: ['diesel drums', 'a snowcat track', 'lead ballast', 'an anchor chain'] },
];
export function generateContracts(daySeed, count = 5) {
  const rng = makeRng(daySeed * 104729 + 17);
  const contracts = [];
  for (let i = 0; i < count; i++) {
    const from = STATIONS[Math.floor(rng() * STATIONS.length)];
    let to = STATIONS[Math.floor(rng() * STATIONS.length)];
    if (to.id === from.id) to = STATIONS[(STATIONS.indexOf(from) + 2) % STATIONS.length];
    const spec = CARGO_KINDS[Math.floor(rng() * CARGO_KINDS.length)];
    const item = spec.items[Math.floor(rng() * spec.items.length)];
    const km = dist2d(from.x, from.y, to.x, to.y) / 1000;
    const weather = ['clear', 'clear', 'squall', 'fog'][Math.floor(rng() * 4)];
    const base = 90 + km * 16;
    const mult = spec.kind === 'Urgent' ? 1.7 : spec.kind === 'Fragile' ? 1.45 : spec.kind === 'Heavy' ? 1.3 : spec.kind === 'Medical' ? 1.25 : 1;
    contracts.push({
      id: `c${daySeed}-${i}`, from: from.id, to: to.id, kind: spec.kind, item,
      pay: Math.round(base * mult / 5) * 5, weather,
      rings: 4 + Math.floor(rng() * 4),
      par: Math.round(120 + km * 26),
      condition: spec.kind === 'Fragile' ? 'Touchdown sink under 2.0 m/s'
        : spec.kind === 'Urgent' ? 'Beat the par time'
        : spec.kind === 'Heavy' ? 'Heavy load: slower climb, thirstier engine'
        : spec.kind === 'Medical' ? 'Land on the strip, any grade'
        : 'Deliver in one piece',
      accepted: false, done: false,
    });
  }
  return contracts;
}

// ---- hangar upgrades (3 levels each, bought with rescue credits) ----------
export const UPGRADES = [
  { id: 'engine', name: 'Supercharged Radial', icon: '⚙', blurb: '+thrust, shorter take-off roll', costs: [220, 420, 720] },
  { id: 'wing', name: 'Long-Span Wing', icon: '🪽', blurb: 'Lower stall speed, floatier landings', costs: [200, 380, 640] },
  { id: 'tank', name: 'Auxiliary Tank', icon: '⛽', blurb: '+45% fuel in the wing tanks', costs: [180, 340, 560] },
  { id: 'hull', name: 'Reinforced Skis & Hull', icon: '🛡', blurb: 'Hard landings hurt much less', costs: [190, 360, 600] },
  { id: 'winch', name: 'Fast Winch', icon: '🪝', blurb: 'Rescue winch fills far quicker', costs: [170, 320, 540] },
  { id: 'sight', name: 'Drift-Compensating Sight', icon: '◎', blurb: 'Cargo drop sight reads the wind true', costs: [160, 300, 500] },
];

// ---- achievements ----------------------------------------------------------
export const ACHIEVEMENTS = [
  { id: 'first-flight', name: 'Wheels—Skis—Up', desc: 'Take off for the first time' },
  { id: 'first-landing', name: 'Back on the Ice', desc: 'Land on a station strip' },
  { id: 'greased', name: 'Greased It', desc: 'Score 880+ on a landing' },
  { id: 'chain5', name: 'Threading the Needle', desc: 'Chain 5 rings without a miss' },
  { id: 'dead-centre', name: 'Dead Centre', desc: 'Pass a ring within 8 m of centre' },
  { id: 's-grade', name: 'S for Superb', desc: 'Earn an S grade on any sortie' },
  { id: 'all-legs', name: 'The Full Circuit', desc: 'Complete all six campaign legs' },
  { id: 'rescuer', name: 'Guardian of the Floes', desc: 'Winch a survivor aboard and land them home' },
  { id: 'bullseye', name: 'Bullseye', desc: 'Drop a crate within 25 m of the mark' },
  { id: 'slalom-par', name: 'Pylon Dancer', desc: 'Beat the slalom par time' },
  { id: 'storm-rider', name: 'Squall Rider', desc: 'Complete a sortie in a snow squall' },
  { id: 'fog-walker', name: 'Fog Walker', desc: 'Complete a sortie in sea fog' },
  { id: 'dead-stick', name: 'Dead Stick', desc: 'Land safely with the engine out of fuel' },
  { id: 'contract-pro', name: 'Contract Pro', desc: 'Complete 5 contracts' },
  { id: 'rich', name: 'Flush with Credits', desc: 'Hold 1,500 rescue credits at once' },
  { id: 'full-hangar', name: 'Full Hangar', desc: 'Buy every upgrade to level 3' },
  { id: 'night-owl', name: 'Ten in the Logbook', desc: 'Log 10 completed sorties' },
  { id: 'speedster', name: 'Low and Fast', desc: 'Exceed 160 kt below 150 m' },
  { id: 'gentle-hands', name: 'Gentle Hands', desc: 'Touch down under 0.8 m/s sink' },
  { id: 'three-stars', name: 'Three-Star Pilot', desc: 'Earn 3 stars on any leg' },
  { id: 'front-runner', name: 'Front Runner', desc: 'Cross the storm front and land at Southlight' },
  { id: 'sisu-escort', name: 'Sisu\'s Wingman', desc: 'Complete the icebreaker escort and land home' },
  { id: 'aurora-pilot', name: 'Aurora Pilot', desc: 'Fly the aurora night leg home under the lights' },
  { id: 'whale-whisperer', name: 'Whale Whisperer', desc: 'Photograph all three beluga pods and land the film home' },
  { id: 'cover-shot', name: 'Cover Shot', desc: 'Take a beluga photograph scoring 90 or better' },
  { id: 'wave-runner', name: 'Wave Runner', desc: 'Raft all three swimmers between calving waves' },
];

// ---- radio script ----------------------------------------------------------
export const RADIO_CHATTER = [
  'Kittiwake tower: wind light, sea ice holding, mind the bergs east.',
  'Beluga Bay: whale song on the hydrophone, all quiet otherwise.',
  'Sastrugi camp: drill team asks for extra boot liners, over.',
  'Port Halcyon: coffee is on, hangar doors open, come on home.',
  'Southlight: lamp trimmed, keeper reports seals on the floe.',
  'Aurora Observatory: magnetometers calm, sky clear above the fog.',
  'Fishing fleet: good hauls off the pressure ridges today.',
  'Port Halcyon: Albatross, you are looking smart from the tower.',
];
export const RADIO_EVENTS = {
  takeoff: 'Tower: Albatross airborne, good hunting out there.',
  ring: ['Tower: clean through the ring, nice line.', 'Tower: ring confirmed, keep that chain alive.'],
  ringMiss: 'Tower: that ring went begging — next one is yours.',
  final: 'Tower: you are on final, strip is clear, windsock lazy.',
  landed: 'Tower: welcome home, Albatross. Kettle is on.',
  rescueStart: 'Coast watch: survivor sighted, flare smoke rising. Go get them.',
  winchDone: 'Survivor aboard! Tower: hero work, bring them home gentle.',
  cargoHit: 'Ground crew: crate down right where we wanted it!',
  stall: 'Tower: Albatross, your nose is high — ease her down.',
  stormEnter: 'Tower: Albatross, you are entering the front. Turbulence severe, lightning all around.',
  stormExit: 'Southlight: you punched through! Strip lights are on, bring her in.',
  escortStart: 'Sisu: Albatross, good to see you. Hold station off my bow while we break the channel.',
  escortDone: 'Sisu: channel is open, escort complete. Horn salute, Albatross!',
  auroraStart: 'Aurora Observatory: KP is climbing, the sky is dancing. Strip lights on at Halcyon.',
  surveyStart: 'Beluga Bay: three pods are up and spouting. Camera is loaded — low, slow, and frame them gentle.',
  surveyPhoto: 'Beluga Bay: shutter heard from here! That pod is counted. Next pod on your chart.',
  surveyDone: 'Beluga Bay: all three pods photographed. Bring the film home to Port Halcyon.',
  calvingStart: 'Coast watch: the glacier front is calving and three researchers are in the water. Rafts aboard — lead their drift!',
  calvingWave: 'Coast watch: she calved! Wave running south — swimmers shoved, mind the brash ice!',
  calvingSaved: 'Swimmer: raft! Got it — thank you, Albatross! Next one is drifting south!',
  calvingDone: 'Coast watch: all three rafted and waving. Bring her home to Port Halcyon, hero.',
};
export const gradeForScore = (score, maxScore) => {
  const r = maxScore > 0 ? score / maxScore : 0;
  return r >= 0.88 ? 'S' : r >= 0.74 ? 'A' : r >= 0.58 ? 'B' : r >= 0.42 ? 'C' : 'D';
};
export const starsForGrade = (grade) => grade === 'S' || grade === 'A' ? 3 : grade === 'B' ? 2 : grade === 'C' ? 1 : 0;
export { clamp };
