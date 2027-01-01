// Pebble & Granite — v3
// Curling scoring rules: button distance, biting-ring check, Free Guard Zone (FGZ),
// hammer ownership transfer, and extra-end tiebreaker resolution.

import { SHEET, STONE } from './constants.js';

export function distanceToButton(stone) {
  return Math.hypot(stone.x - SHEET.teeX, stone.y - SHEET.centerY);
}

// A stone scores if any part of it touches (bites) the 12-foot outer ring.
export function isStoneInHouse(stone) {
  if (!stone.inPlay) return false;
  return distanceToButton(stone) <= SHEET.houseR12 + STONE.radius;
}

// Free Guard Zone: between the far hog line and the tee line, outside the 12-foot ring.
export function isStoneInFreeGuardZone(stone) {
  if (!stone.inPlay) return false;
  const pastHog = stone.x > SHEET.farHogX + STONE.radius;
  const beforeTee = stone.x < SHEET.teeX;
  return pastHog && beforeTee && !isStoneInHouse(stone);
}

export function evaluateHouse(stones) {
  const inHouse = stones
    .filter(isStoneInHouse)
    .map((stone) => ({
      stone,
      dist: distanceToButton(stone),
    }))
    .sort((a, b) => a.dist - b.dist);

  if (inHouse.length === 0) {
    return {
      leader: null,
      points: 0,
      scoringStones: [],
      ordered: [],
      closestDist: Infinity,
      runnerUpDist: Infinity,
    };
  }

  const leader = inHouse[0].stone.team;
  const opponentClosest = inHouse.find(item => item.stone.team !== leader)?.dist ?? Infinity;
  // An equal measure scores for neither stone, regardless of delivery order.
  const scoringStones = inHouse.filter(item => item.dist < opponentClosest - 1e-8);

  return {
    leader: scoringStones.length ? leader : null,
    points: scoringStones.length,
    scoringStones,
    ordered: inHouse,
    closestDist: inHouse[0].dist,
    runnerUpDist: opponentClosest,
  };
}

export function captureFreeGuardIds(stones, opposingTeam) {
  const ids = new Set();
  for (const s of stones) {
    if (s.team === opposingTeam && isStoneInFreeGuardZone(s)) {
      ids.add(s.id);
    }
  }
  return ids;
}

export function checkFreeGuardViolation(stones, protectedIds) {
  if (!protectedIds || protectedIds.size === 0) return false;
  for (const s of stones) {
    if (protectedIds.has(s.id) && !s.inPlay) {
      return true;
    }
  }
  return false;
}

// Resolves who holds hammer next end: scoring team surrenders hammer; blank end keeps it.
export function resolveNextHammer(currentHammer, scoringTeam, points) {
  if (!scoringTeam || points === 0) {
    return currentHammer;
  }
  return scoringTeam === 'red' ? 'yellow' : 'red';
}

export function formatHouseSummary(houseEval) {
  if (!houseEval.leader || houseEval.points === 0) {
    return houseEval.ordered.length ? 'TIED MEASURE' : 'OPEN HOUSE';
  }
  const label = houseEval.leader === 'red' ? 'CRIMSON' : 'AMBER';
  return `${label} LYING ${houseEval.points}`;
}
