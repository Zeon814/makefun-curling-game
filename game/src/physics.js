// Pebble & Granite — v3
// Curling stone kinematics: pebbled-ice drag, speed-dependent curl, sweeping effects,
// elastic stone-to-stone collisions, hog/back/sidebar rules, and trajectory preview.

import { PHYSICS, SHEET, STONE } from './constants.js';

export function createStone({ id, team, x, y, vx = 0, vy = 0, spin = 1 }) {
  return {
    id,
    team,
    x,
    y,
    vx,
    vy,
    spin, // +1 = clockwise (in-turn, curls +y), -1 = counter-clockwise (out-turn, curls -y)
    angle: 0,
    omega: spin * 2.4,
    inPlay: true,
    crossedFarHog: x > SHEET.farHogX + STONE.radius,
    hogged: false,
    outReason: null,
  };
}

export function stoneSpeed(stone) {
  return Math.hypot(stone.vx, stone.vy);
}

export function isAnyStoneMoving(stones) {
  for (const s of stones) {
    if (s.inPlay && stoneSpeed(s) > STONE.minSpeed) return true;
  }
  return false;
}

export function computeDragAndCurl(speed, spin, sweepIntensity) {
  const dragScale = 1 - PHYSICS.sweepDragReduction * sweepIntensity;
  const lowSpeedFactor = 1 / (1 + speed / 95);
  const drag = (PHYSICS.baseDrag + PHYSICS.lowSpeedDragBoost * lowSpeedFactor) * dragScale;

  // Authentic curling hook: lateral curl increases as forward velocity decreases near the house.
  const curlScale = 1 - PHYSICS.sweepCurlReduction * sweepIntensity;
  const curlCurve = 0.42 + 1.25 / (1 + speed / 215);
  const curlAccel = spin * PHYSICS.baseCurlAccel * curlCurve * curlScale;

  return { drag, curlAccel };
}

// The guide and live throw must use identical substeps and sweep limits.
export function updateSweep(meter, stone, held, dt) {
  const available = stone?.inPlay && stone.x >= SHEET.nearHogX - 24 &&
    stone.x <= SHEET.teeX + 36 && stoneSpeed(stone) > 22;
  if (held && available && meter.sweepEnergy > 0.02) {
    meter.sweepIntensity = Math.min(1, meter.sweepIntensity + dt * 9);
    meter.sweepEnergy = Math.max(0, meter.sweepEnergy - PHYSICS.sweepDrainPerSec * dt);
    return true;
  }
  meter.sweepIntensity = Math.max(0, meter.sweepIntensity - dt * 10);
  if (!held) meter.sweepEnergy = Math.min(1, meter.sweepEnergy + PHYSICS.sweepRechargePerSec * dt);
  return false;
}

function advanceStone(s, subDt, sweepIntensity) {
  const spd = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
  if (spd <= STONE.minSpeed) {
    s.vx = 0;
    s.vy = 0;
    s.omega *= 0.85;
    return;
  }

  const isSwept = s.x >= SHEET.nearHogX - 24 && s.x <= SHEET.teeX + 36;
  const sweep = isSwept ? sweepIntensity : 0;
  const { drag, curlAccel } = computeDragAndCurl(spd, s.spin, sweep);

  const dirX = s.vx / spd;
  const dirY = s.vy / spd;
  // Right-hand normal of travel vector: clockwise (+1) curls toward thrower's right (+y when moving +x).
  const perpX = -dirY;
  const perpY = dirX;

  const newSpd = Math.max(0, spd - drag * subDt);
  if (newSpd <= STONE.minSpeed) {
    s.vx = 0;
    s.vy = 0;
    s.omega = 0;
    return;
  }

  s.vx = dirX * newSpd + perpX * curlAccel * subDt;
  s.vy = dirY * newSpd + perpY * curlAccel * subDt;

  // Keep total speed equal to newSpd so curl bends direction without adding energy.
  const bentSpd = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
  if (bentSpd > 0.001) {
    s.vx = (s.vx / bentSpd) * newSpd;
    s.vy = (s.vy / bentSpd) * newSpd;
  }

  s.x += s.vx * subDt;
  s.y += s.vy * subDt;
  s.omega = s.spin * (1.2 + Math.min(2.6, newSpd / 220));
  s.angle += s.omega * subDt;

  if (s.x > SHEET.farHogX + STONE.radius) {
    s.crossedFarHog = true;
  }

  // Sidebar & back-line removal rules.
  if (s.y - STONE.radius <= SHEET.iceTop || s.y + STONE.radius >= SHEET.iceBottom) {
    s.inPlay = false;
    s.vx = 0;
    s.vy = 0;
    s.outReason = 'sidebar';
  } else if (s.x - STONE.radius >= SHEET.backLineX) {
    s.inPlay = false;
    s.vx = 0;
    s.vy = 0;
    s.outReason = 'backline';
  }
}

export function stepCurlingPhysics(stones, dt, options = {}) {
  const { activeStoneId = null, sweepIntensity = 0 } = options;
  const collisions = [];
  const subDt = dt / PHYSICS.substeps;

  for (let step = 0; step < PHYSICS.substeps; step++) {
    // 1. Advance active stones with pebbled-ice friction and curl.
    for (const s of stones) {
      if (!s.inPlay) continue;
      advanceStone(s, subDt, s.id === activeStoneId ? sweepIntensity : 0);
    }

    // 2. Resolve elastic stone-to-stone collisions.
    const minDist = STONE.radius * 2;
    for (let i = 0; i < stones.length; i++) {
      const a = stones[i];
      if (!a.inPlay) continue;
      for (let j = i + 1; j < stones.length; j++) {
        const b = stones[j];
        if (!b.inPlay) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist <= 0 || dist >= minDist) continue;

        const nx = dx / dist;
        const ny = dy / dist;

        // Positional correction to prevent overlap sticking.
        const overlap = (minDist - dist) * 0.505;
        a.x -= nx * overlap;
        a.y -= ny * overlap;
        b.x += nx * overlap;
        b.y += ny * overlap;

        const rvx = b.vx - a.vx;
        const rvy = b.vy - a.vy;
        const velAlongNormal = rvx * nx + rvy * ny;
        if (velAlongNormal > 0) continue;

        // Contact with a rock already in play exempts a short delivery.
        if (a.id === activeStoneId) a.madeContact = true;
        if (b.id === activeStoneId) b.madeContact = true;
        const impulse = (-(1 + STONE.restitution) * velAlongNormal) / 2;
        a.vx -= impulse * nx;
        a.vy -= impulse * ny;
        b.vx += impulse * nx;
        b.vy += impulse * ny;

        // Subtle tangential gear effect transfers partial spin on glancing blows.
        const tx = -ny;
        const ty = nx;
        const tangentVel = rvx * tx + rvy * ty;
        if (Math.abs(tangentVel) > 20) {
          b.spin = tangentVel > 0 ? -1 : 1;
        }

        collisions.push({
          x: (a.x + b.x) * 0.5,
          y: (a.y + b.y) * 0.5,
          intensity: Math.min(1, Math.abs(impulse) / 480),
          aId: a.id,
          bId: b.id,
          aTeam: a.team,
          bTeam: b.team,
        });
      }
    }
  }

  return collisions;
}

export function enforceHogLine(stone) {
  if (!stone || !stone.inPlay) return false;
  if (!stone.madeContact && !stone.crossedFarHog && stone.x <= SHEET.farHogX + STONE.radius) {
    stone.inPlay = false;
    stone.hogged = true;
    stone.outReason = 'hogged';
    return true;
  }
  return false;
}

// Simulates an unobstructed curling stone path for aiming broom visualization and AI solver.
export function simulateGhostTrajectory({ aimAngle, speed, spin, sweepIntensity = 0, existingStones = [], trace = true }) {
  const ghost = createStone({
    id: -1,
    team: 'red',
    x: SHEET.launchX,
    y: SHEET.centerY,
    vx: Math.cos(aimAngle) * speed,
    vy: Math.sin(aimAngle) * speed,
    spin,
  });

  const points = trace ? [{ x: ghost.x, y: ghost.y, speed }] : [];
  const obstacles = existingStones.filter((s) => s.inPlay);
  const firstContactX = obstacles.reduce((min, s) => Math.min(min, s.x - 2 * STONE.radius), Infinity);
  let hitStone = null;
  let hitImpact = null;

  const meter = { sweepEnergy: 1, sweepIntensity: 0 };
  for (let tick = 0; tick < 360; tick++) {
    if (sweepIntensity) updateSweep(meter, ghost, true, PHYSICS.fixedDt);
    for (let step = 0; step < PHYSICS.substeps; step++) {
      advanceStone(ghost, PHYSICS.fixedDt / PHYSICS.substeps, meter.sweepIntensity * sweepIntensity);
      if (!ghost.inPlay) break;
      if (ghost.x < firstContactX) continue;
      for (const obs of obstacles) {
        const dx = obs.x - ghost.x;
        const dy = obs.y - ghost.y;
        const squared = dx * dx + dy * dy;
        if (squared >= 4 * STONE.radius * STONE.radius) continue;
        const dist = Math.sqrt(squared);
        if (dist > 0 && dist <= STONE.radius * 2) {
          hitStone = obs;
          const nx = dx / dist;
          const ny = dy / dist;
          const rvx = -ghost.vx;
          const rvy = -ghost.vy;
          const velAlongNormal = rvx * nx + rvy * ny;
          const impulse = velAlongNormal < 0 ? (-(1 + STONE.restitution) * velAlongNormal) / 2 : 0;

          // Post-impact velocities for deflection preview arrows.
          const shooterVx = ghost.vx - impulse * nx;
          const shooterVy = ghost.vy - impulse * ny;
          const targetVx = impulse * nx;
          const targetVy = impulse * ny;
          const shooterSpd = Math.hypot(shooterVx, shooterVy);
          const targetSpd = Math.hypot(targetVx, targetVy);

          hitImpact = {
            contactX: (ghost.x + obs.x) * 0.5,
            contactY: (ghost.y + obs.y) * 0.5,
            intensity: Math.min(1, Math.abs(impulse) / 480),
            targetVx,
            targetVy,
            targetSpd,
            shooterVx,
            shooterVy,
            shooterSpd,
          };
          break;
        }
      }
      if (hitStone) break;
    }
    const done = hitStone || !ghost.inPlay || (ghost.vx === 0 && ghost.vy === 0);
    if (trace && (done || tick % 2 === 0)) points.push({ x: ghost.x, y: ghost.y, speed: stoneSpeed(ghost) });
    if (done) break;
  }

  return {
    points,
    endX: ghost.x,
    endY: ghost.y,
    inPlay: ghost.inPlay,
    crossedFarHog: ghost.crossedFarHog,
    hitStone,
    hitImpact,
  };
}
