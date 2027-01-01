// Pebble & Granite — v3
// Rink geometry, curling physics parameters, and team palette for Pebble & Granite.

export const SHEET = {
  width: 1240,
  height: 560,
  railHeight: 32,
  iceTop: 32,
  iceBottom: 528,
  iceLeft: 24,
  iceRight: 1196,
  centerY: 280,

  hackX: 68,
  launchX: 112,
  nearHogX: 256,
  farHogX: 642,
  teeX: 974,
  backLineX: 1152,

  houseR12: 178,
  houseR8: 120,
  houseR4: 64,
  buttonR: 18,
};

export const STONE = {
  radius: 19,
  mass: 1.0,
  restitution: 0.9,
  minSpeed: 3.5,
};

export const PHYSICS = {
  fixedDt: 1 / 60,
  substeps: 4,
  baseDrag: 148,
  lowSpeedDragBoost: 24,
  sweepDragReduction: 0.28,
  baseCurlAccel: 26.5,
  sweepCurlReduction: 0.62,
  minLaunchSpeed: 380,
  maxLaunchSpeed: 745,
  maxAimRadians: 0.24,
  sweepDrainPerSec: 0.42,
  sweepRechargePerSec: 0.25,
};

export const MATCH_CONFIG = {
  stonesPerTeam: 6,
  defaultEnds: 4,
  fgzStoneLimit: 4,
};

export const TEAMS = {
  red: {
    id: 'red',
    name: 'CRIMSON',
    short: 'RED',
    handleFill: '#d93838',
    handleHighlight: '#ff7b7b',
    handleDark: '#821818',
    ringTint: 'rgba(217, 56, 56, 0.35)',
  },
  yellow: {
    id: 'yellow',
    name: 'AMBER',
    short: 'YEL',
    handleFill: '#e4a91b',
    handleHighlight: '#ffe278',
    handleDark: '#8c6105',
    ringTint: 'rgba(228, 169, 27, 0.35)',
  },
};

export const WEIGHT_ZONES = [
  { max: 0.20, label: 'GUARD' },
  { max: 0.32, label: 'TOP HOUSE' },
  { max: 0.42, label: 'TEE DRAW' },
  { max: 0.52, label: 'BACK HOUSE' },
  { max: 0.84, label: 'TAKE-OUT' },
  { max: 1.01, label: 'PEEL' },
];

export const SHOT_PRESETS = [
  { id: 'draw', label: 'DRAW', key: '1', hint: 'Button draw' },
  { id: 'guard', label: 'GUARD', key: '2', hint: 'Center guard' },
  { id: 'takeout', label: 'TAKEOUT', key: '3', hint: 'Clear threat' },
  { id: 'freeze', label: 'FREEZE', key: '4', hint: 'Park in front' },
];

export const AI_DIFFICULTIES = {
  club: {
    id: 'club',
    label: 'CLUB',
    jitterAngle: 0.012,
    jitterSpeed: 20,
    sweepMargin: 22,
    useFreeze: false,
    compareTurnsOnHit: false,
  },
  pro: {
    id: 'pro',
    label: 'PRO',
    jitterAngle: 0.0038,
    jitterSpeed: 7,
    sweepMargin: 10,
    useFreeze: true,
    compareTurnsOnHit: true,
  },
};

export function pixelsToFeet(px) {
  // 12-foot ring has a 6-foot radius from the button center.
  return px * (6 / SHEET.houseR12);
}

export function describeWeightZone(weightNorm) {
  for (const zone of WEIGHT_ZONES) {
    if (weightNorm <= zone.max) return zone.label;
  }
  return 'PEEL';
}

export function weightNormToSpeed(weightNorm) {
  const clamped = Math.max(0.1, Math.min(1, weightNorm));
  return PHYSICS.minLaunchSpeed + clamped * (PHYSICS.maxLaunchSpeed - PHYSICS.minLaunchSpeed);
}

export function speedToWeightNorm(speed) {
  return Math.max(
    0.1,
    Math.min(1, (speed - PHYSICS.minLaunchSpeed) / (PHYSICS.maxLaunchSpeed - PHYSICS.minLaunchSpeed)),
  );
}
