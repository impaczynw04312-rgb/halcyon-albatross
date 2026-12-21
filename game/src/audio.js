// audio.js — every sound is synthesised with WebAudio: radial-engine growl,
// slipstream wind, ring chimes, radio blips, winch whir, touchdown thumps and
// a little rescue jingle. No audio files, no network.
let ctx = null, master = null, engineOsc = null, engineSub = null, engineGain = null;
let windGain = null, windFilter = null, muted = false;

export function ensureAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain();
  master.gain.value = muted ? 0 : 0.55;
  master.connect(ctx.destination);
  // Engine: two detuned saws through a lowpass, pitch follows throttle.
  const engineFilter = ctx.createBiquadFilter();
  engineFilter.type = 'lowpass'; engineFilter.frequency.value = 420; engineFilter.Q.value = 2;
  engineGain = ctx.createGain(); engineGain.gain.value = 0;
  engineOsc = ctx.createOscillator(); engineOsc.type = 'sawtooth'; engineOsc.frequency.value = 55;
  engineSub = ctx.createOscillator(); engineSub.type = 'square'; engineSub.frequency.value = 28;
  const subGain = ctx.createGain(); subGain.gain.value = 0.6;
  engineOsc.connect(engineFilter); engineSub.connect(subGain); subGain.connect(engineFilter);
  engineFilter.connect(engineGain); engineGain.connect(master);
  engineOsc.start(); engineSub.start();
  // Wind: looped noise buffer through a bandpass, loudness follows airspeed.
  const len = ctx.sampleRate * 2;
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const noise = ctx.createBufferSource(); noise.buffer = buffer; noise.loop = true;
  windFilter = ctx.createBiquadFilter(); windFilter.type = 'bandpass'; windFilter.frequency.value = 700; windFilter.Q.value = 0.6;
  windGain = ctx.createGain(); windGain.gain.value = 0;
  noise.connect(windFilter); windFilter.connect(windGain); windGain.connect(master);
  noise.start();
}
export function setMuted(m) { muted = m; if (master) master.gain.value = m ? 0 : 0.55; }
export const isMuted = () => muted;

// Called every frame while flying: engine note + wind roar track the aircraft.
export function updateFlightAudio(throttle, speed, engineOn) {
  if (!ctx) return;
  const t = ctx.currentTime;
  const rpm = engineOn ? 52 + throttle * 95 : 0;
  engineOsc.frequency.setTargetAtTime(Math.max(30, rpm), t, 0.08);
  engineSub.frequency.setTargetAtTime(Math.max(15, rpm / 2), t, 0.08);
  engineGain.gain.setTargetAtTime(engineOn ? 0.05 + throttle * 0.11 : 0, t, 0.1);
  windGain.gain.setTargetAtTime(Math.min(0.16, speed * 0.0016), t, 0.15);
  windFilter.frequency.setTargetAtTime(450 + speed * 9, t, 0.2);
}
export function silenceFlightAudio() {
  if (!ctx) return;
  const t = ctx.currentTime;
  engineGain.gain.setTargetAtTime(0, t, 0.1);
  windGain.gain.setTargetAtTime(0, t, 0.1);
}
function tone(freq, dur, type = 'sine', gain = 0.16, delay = 0, slideTo = null) {
  if (!ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator(), g = ctx.createGain();
  osc.type = type; osc.frequency.setValueAtTime(freq, t0);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(gain, t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g); g.connect(master);
  osc.start(t0); osc.stop(t0 + dur + 0.05);
}
export const playRingChime = (chain) => { tone(880 + chain * 60, 0.35, 'sine', 0.18); tone(1320 + chain * 60, 0.4, 'sine', 0.12, 0.07); };
export const playGateBeep = (ahead) => tone(ahead ? 1180 : 740, 0.18, 'triangle', 0.16);
export const playRadioBlip = () => { tone(1560, 0.07, 'square', 0.05); tone(1170, 0.07, 'square', 0.05, 0.09); };
export const playWarningBeep = () => tone(980, 0.14, 'square', 0.07);
export const playClick = () => tone(640, 0.06, 'triangle', 0.1);
export const playCashRegister = () => { tone(1320, 0.12, 'triangle', 0.14); tone(1760, 0.2, 'triangle', 0.14, 0.09); };
export const playWinchTick = () => tone(2100, 0.05, 'square', 0.04);
export const playCrateRelease = () => tone(520, 0.3, 'sine', 0.12, 0, 240);
export const playSplash = () => tone(300, 0.5, 'sine', 0.14, 0, 90);
export function playTouchdownThump(hardness) {
  tone(90, 0.28, 'sine', 0.1 + hardness * 0.25, 0, 45);
  if (hardness > 0.55) tone(220, 0.2, 'square', 0.08, 0.02, 110);
}
export function playCrashCrunch() {
  tone(140, 0.7, 'sawtooth', 0.22, 0, 40);
  tone(70, 0.9, 'sine', 0.3, 0.03, 32);
}
export function playSuccessJingle() {
  [523, 659, 784, 1046].forEach((f, i) => tone(f, 0.42, 'triangle', 0.16, i * 0.13));
}
export function playAchievementFanfare() {
  [784, 988, 1175].forEach((f, i) => tone(f, 0.3, 'triangle', 0.13, i * 0.09));
}
// Expedition sounds: distant thunder in the front, the icebreaker's horn,
// and a soft shimmering arpeggio for the aurora night.
export function playThunderRumble() {
  tone(58, 1.6, 'sine', 0.30, 0, 34);
  tone(87, 1.1, 'triangle', 0.16, 0.08, 44);
  tone(1400, 0.12, 'sawtooth', 0.05, 0, 300); // the crack before the roll
}
export function playShipHorn() {
  tone(98, 1.15, 'sawtooth', 0.15);
  tone(147, 1.15, 'sawtooth', 0.09);
  tone(98, 0.7, 'sawtooth', 0.13, 1.35);
  tone(147, 0.7, 'sawtooth', 0.08, 1.35);
}
// Beluga Photo Survey: mirror slap + shutter click, then a soft print chime.
export function playCameraShutter() {
  tone(2400, 0.05, 'square', 0.10);
  tone(1500, 0.07, 'square', 0.09, 0.07);
  tone(1046, 0.35, 'triangle', 0.10, 0.16);
  tone(1568, 0.4, 'triangle', 0.08, 0.28);
}
export function playAuroraChime() {
  [659, 988, 1319, 1976].forEach((f, i) => tone(f, 0.9, 'sine', 0.07, i * 0.22));
}
