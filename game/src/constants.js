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
  { max: 0.22, label: 'GUARD' },
  { max: 0.36, label: 'TOP HOUSE' },
  { max: 0.50, label: 'TEE DRAW' },
  { max: 0.64, label: 'BACK HOUSE' },
  { max: 0.82, label: 'TAKE-OUT' },
  { max: 1.01, label: 'PEEL' },
];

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
