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

export function stepCurlingPhysics(stones, dt, options = {}) {
  const { activeStoneId = null, sweepIntensity = 0 } = options;
  const collisions = [];
  const subDt = dt / PHYSICS.substeps;

  for (let step = 0; step < PHYSICS.substeps; step++) {
    // 1. Advance active stones with pebbled-ice friction and curl.
    for (const s of stones) {
      if (!s.inPlay) continue;
      const spd = Math.hypot(s.vx, s.vy);
      if (spd <= STONE.minSpeed) {
        s.vx = 0;
        s.vy = 0;
        s.omega *= 0.85;
        continue;
      }

      const isSwept = s.id === activeStoneId && s.x >= SHEET.nearHogX - 24 && s.x <= SHEET.teeX + 36;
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
        continue;
      }

      s.vx = dirX * newSpd + perpX * curlAccel * subDt;
      s.vy = dirY * newSpd + perpY * curlAccel * subDt;

      // Keep total speed equal to newSpd so curl bends direction without adding energy.
      const bentSpd = Math.hypot(s.vx, s.vy);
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
  if (!stone.crossedFarHog && stone.x <= SHEET.farHogX + STONE.radius) {
    stone.inPlay = false;
    stone.hogged = true;
    stone.outReason = 'hogged';
    return true;
  }
  return false;
}

// Simulates an unobstructed curling stone path for aiming broom visualization and AI solver.
export function simulateGhostTrajectory({ aimAngle, speed, spin, sweepIntensity = 0, existingStones = [] }) {
  const ghost = createStone({
    id: -1,
    team: 'red',
    x: SHEET.launchX,
    y: SHEET.centerY,
    vx: Math.cos(aimAngle) * speed,
    vy: Math.sin(aimAngle) * speed,
    spin,
  });

  const points = [{ x: ghost.x, y: ghost.y }];
  const obstacles = existingStones.filter((s) => s.inPlay);
  let hitStone = null;

  for (let tick = 0; tick < 360; tick++) {
    stepCurlingPhysics([ghost], PHYSICS.fixedDt, {
      activeStoneId: ghost.id,
      sweepIntensity,
    });

    if (tick % 2 === 0) {
      points.push({ x: ghost.x, y: ghost.y });
    }

    for (const obs of obstacles) {
      if (Math.hypot(ghost.x - obs.x, ghost.y - obs.y) <= STONE.radius * 2) {
        hitStone = obs;
        points.push({ x: ghost.x, y: ghost.y });
        break;
      }
    }
    if (hitStone || !ghost.inPlay || stoneSpeed(ghost) <= STONE.minSpeed) {
      break;
    }
  }

  return {
    points,
    endX: ghost.x,
    endY: ghost.y,
    inPlay: ghost.inPlay,
    crossedFarHog: ghost.crossedFarHog,
    hitStone,
  };
}
