// survey.js — 📸 Beluga Photo Survey: the wildlife-count sortie. Three beluga
// pods porpoise in the teal water (see expeditions.js WHALE_PODS); fly each
// pod into the camera zone — near, low and slow — and hold it in frame while
// the survey camera tracks, then the shutter fires and the photograph is
// scored on framing, distance and altitude. Photograph all three pods, then
// land back at Port Halcyon to deliver the film. Pure data + stepper;
// main.js runs the sortie, hud.js draws the viewfinder and photo card,
// render.js paints the photo ring and pod labels on the water.
import { clamp, dist2d } from './util.js';
import { WHALE_PODS } from './expeditions.js';

// The three pods, in survey order, with the names the chart and radio use.
export const SURVEY_PODS = [
  { ...WHALE_PODS[2], name: 'West Floe Pod', short: 'POD 1' },
  { ...WHALE_PODS[0], name: 'Beluga Channel Pod', short: 'POD 2' },
  { ...WHALE_PODS[1], name: 'North Bay Pod', short: 'POD 3' },
];
export const SURVEY_PAR = 420;
// The camera zone: close enough to frame the pod, low enough to read the
// backs, slow enough not to blur the shot.
export const PHOTO_ZONE = { maxDist: 720, minAlt: 70, maxAlt: 340, maxKnots: 140 };

export function createSurvey() {
  return {
    podIndex: 0, meter: 0, photos: [], // photos: { pod, score, grade }
    quality: 0, dist: Infinity, inZone: false, flashUntil: -1, bestPhoto: 0,
  };
}
export const currentPod = (survey) =>
  survey && survey.podIndex < SURVEY_PODS.length ? SURVEY_PODS[survey.podIndex] : null;

// How well the pod sits in the camera frame right now, 0..1, plus the raw
// distance and whether every zone condition holds.
export function photoFraming(survey, flight) {
  const pod = currentPod(survey);
  if (!pod) return { quality: 0, dist: Infinity, inZone: false };
  const dist = dist2d(flight.x, flight.y, pod.cx, pod.cy);
  const knots = flight.speed * 1.944;
  const inZone = !flight.onGround && dist < PHOTO_ZONE.maxDist
    && flight.z >= PHOTO_ZONE.minAlt && flight.z <= PHOTO_ZONE.maxAlt
    && knots < PHOTO_ZONE.maxKnots;
  if (!inZone) return { quality: 0, dist, inZone: false };
  const distScore = clamp(1 - Math.abs(dist - 380) / 430, 0, 1); // sweet spot ~380 m
  const altScore = clamp(1 - Math.abs(flight.z - 180) / 190, 0, 1); // sweet spot ~180 m
  const speedScore = clamp(1 - Math.max(0, knots - 95) / 60, 0, 1);
  return { quality: clamp(distScore * 0.5 + altScore * 0.32 + speedScore * 0.18, 0, 1), dist, inZone: true };
}

// Advance the tracking meter; returns a photo event once per pod when the
// shutter fires: { type:'photo', pod, score (0..100), points, done }.
export function stepSurvey(survey, flight, dt, time) {
  const pod = currentPod(survey);
  if (!pod) { survey.inZone = false; survey.quality = 0; return null; }
  const { quality, dist, inZone } = photoFraming(survey, flight);
  survey.quality = quality; survey.dist = dist; survey.inZone = inZone;
  if (inZone) survey.meter = clamp(survey.meter + dt * (0.14 + quality * 0.20), 0, 1);
  else survey.meter = clamp(survey.meter - dt * 0.05, 0, 1);
  if (survey.meter < 1) return null;
  const score = Math.round(45 + quality * 55); // 45..100 framing score
  const points = Math.round(240 + quality * 360); // up to 600 per photograph
  survey.photos.push({ pod: pod.name, score, points });
  survey.bestPhoto = Math.max(survey.bestPhoto, score);
  survey.podIndex++;
  survey.meter = 0;
  survey.flashUntil = time + 0.55; // shutter flash the HUD draws
  return { type: 'photo', pod, score, points, done: survey.podIndex >= SURVEY_PODS.length };
}
export const photoGrade = (score) =>
  score >= 90 ? 'COVER SHOT' : score >= 78 ? 'SHARP' : score >= 62 ? 'GOOD' : 'SOFT FOCUS';
