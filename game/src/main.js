// v3
// Main entry point for Pebble & Granite: fixed-timestep simulation loop,
// AI skip execution (Club / Pro), Shot-Type Presets, How-to-Play guide,
// club scoreboard & HUD binding, and URL ?shot staging.

import { chooseAiShot, computePresetShot, shouldAiSweep } from './ai.js';
import { RinkAudio } from './audio.js';
import {
  AI_DIFFICULTIES,
  describeWeightZone,
  MATCH_CONFIG,
  PHYSICS,
  SHEET,
} from './constants.js';
import { InputController } from './input.js';
import { isAnyStoneMoving, stepCurlingPhysics, stoneSpeed } from './physics.js';
import { SheetRenderer } from './renderer.js';
import { evaluateHouse, formatHouseSummary } from './scoring.js';
import {
  addCallout,
  addImpactEffect,
  applyDeterministicShotStage,
  createMatchState,
  finishSlidingShot,
  launchCurrentStone,
  recordSweepStep,
  startNextEnd,
  updateTransientEffects,
} from './state.js';

const canvas = document.getElementById('sheet-canvas');
const renderer = new SheetRenderer(canvas);
const audio = new RinkAudio();

const dom = {
  fgzBadge: document.getElementById('fgz-badge'),
  headRow: document.getElementById('scoreboard-head-row'),
  rowRed: document.getElementById('row-red'),
  rowYellow: document.getElementById('row-yellow'),
  hammerRed: document.getElementById('hammer-red'),
  hammerYellow: document.getElementById('hammer-yellow'),
  totalRed: document.getElementById('total-red'),
  totalYellow: document.getElementById('total-yellow'),
  endReadout: document.getElementById('end-readout'),
  turnReadout: document.getElementById('turn-readout'),
  houseReadout: document.getElementById('house-readout'),
  rackRed: document.getElementById('rack-red'),
  rackYellow: document.getElementById('rack-yellow'),

  btnOutturn: document.getElementById('btn-outturn'),
  btnInturn: document.getElementById('btn-inturn'),
  aimReadout: document.getElementById('aim-readout'),
  presetBtns: Array.from(document.querySelectorAll('.preset-btn')),
  weightBar: document.getElementById('weight-bar'),
  weightZone: document.getElementById('weight-zone'),
  weightFill: document.getElementById('weight-fill'),
  weightThumb: document.getElementById('weight-thumb'),
  btnAction: document.getElementById('btn-action'),
  sweepState: document.getElementById('sweep-state'),
  sweepFill: document.getElementById('sweep-fill'),

  btnMode: document.getElementById('btn-mode'),
  btnDiff: document.getElementById('btn-diff'),
  btnEnds: document.getElementById('btn-ends'),
  btnSound: document.getElementById('btn-sound'),
  btnHowTo: document.getElementById('btn-howto'),
  btnReset: document.getElementById('btn-reset'),

  overlayPanel: document.getElementById('overlay-panel'),
  overlayKicker: document.getElementById('overlay-kicker'),
  overlayTitle: document.getElementById('overlay-title'),
  overlayDetail: document.getElementById('overlay-detail'),
  overlayStats: document.getElementById('overlay-stats'),
  overlayScores: document.getElementById('overlay-scores'),
  btnOverlayPrimary: document.getElementById('btn-overlay-primary'),
  btnOverlaySecondary: document.getElementById('btn-overlay-secondary'),

  howtoPanel: document.getElementById('howto-panel'),
  btnHowtoClose: document.getElementById('btn-howto-close'),
  btnHowtoStart: document.getElementById('btn-howto-start'),
};

const params = new URLSearchParams(window.location.search);
const stage = params.get('shot');
const shotParam = ['sweep', 'aim', 'takeout', 'end'].includes(stage) ? stage : null;
const seedParam = Number(params.get('seed')) || 20261231;

let state = createMatchState({
  totalEnds: MATCH_CONFIG.defaultEnds,
  vsAi: true,
  aiDifficulty: 'club',
  seed: seedParam,
});

// First-visit How-to-Play state (safe against offline/restricted storage).
function hasSeenHowTo() {
  try {
    return window.localStorage.getItem('pebble_granite_howto_v2') === '1';
  } catch {
    return false;
  }
}

function markHowToSeen() {
  try {
    window.localStorage.setItem('pebble_granite_howto_v2', '1');
  } catch {
    // Ignore storage errors in sandboxed/offline contexts.
  }
}

let showHowTo = stage === 'howto' || (!shotParam && !hasSeenHowTo());

function setHowToOpen(open) {
  if (showHowTo === open) return;
  releaseControls();
  showHowTo = Boolean(open);
  if (!showHowTo) markHowToSeen();
  syncHud();
}

function isHumanTurn() {
  return !state.vsAi || state.currentTeam !== state.aiTeam;
}

function performLaunch() {
  const launched = launchCurrentStone(state);
  if (launched) {
    audio.playRelease();
  }
  return launched;
}

function applyShotPreset(presetId) {
  if (state.phase !== 'aiming' || !isHumanTurn() || showHowTo) return;
  const plan = computePresetShot(presetId, state);
  state.aimAngle = plan.aimAngle;
  state.aimWeight = plan.weightNorm;
  state.aimSpin = plan.spin;
  state.activePreset = plan.fallback ?? presetId;
  audio.playUiTick(760);
  addCallout(state, plan.callout, SHEET.farHogX + 90, SHEET.iceTop + 56, '#f4d386', 0.95);
  syncHud();
}

function rebuildScoreboardColumns() {
  const cols = Math.max(state.totalEnds, state.currentEnd);
  dom.headRow.innerHTML = `<th class="col-team">RINK</th>${Array.from(
    { length: cols },
    (_, i) => `<th class="${i + 1 === state.currentEnd ? 'current-end' : ''}">${i + 1}</th>`,
  ).join('')}<th class="col-tot">TOT</th>`;

  const updateRow = (rowEl, teamKey) => {
    const existing = rowEl.querySelectorAll('td[data-end]');
    existing.forEach((el) => el.remove());
    const totCell = rowEl.querySelector('.col-tot');
    for (let i = 0; i < cols; i++) {
      const td = document.createElement('td');
      td.dataset.end = String(i + 1);
      const val = state.endScores[teamKey][i];
      td.textContent = val === undefined ? '-' : String(val);
      rowEl.insertBefore(td, totCell);
    }
  };

  updateRow(dom.rowRed, 'red');
  updateRow(dom.rowYellow, 'yellow');
}

function renderStoneRack(container, teamKey) {
  const total = state.stonesPerTeam;
  const remaining = state.stonesLeft[teamKey];
  if (container.childElementCount !== total) {
    container.innerHTML = '';
    for (let i = 0; i < total; i++) {
      const dot = document.createElement('span');
      dot.className = `rack-stone ${teamKey}`;
      container.appendChild(dot);
    }
  }
  Array.from(container.children).forEach((el, idx) => {
    el.classList.toggle('spent', idx >= remaining);
  });
}

let lastBoard;
let lastHud;
function syncHud() {
  const house = formatHouseSummary(evaluateHouse(state.stones));
  const board = [state.currentEnd, state.totalEnds, state.endScores.red, state.endScores.yellow].join('|');
  const hud = [board, house, state.phase, state.currentTeam, state.hammer, state.vsAi,
    state.aiDifficulty, state.stonesThrownThisEnd, state.aimAngle, state.aimWeight, state.aimSpin,
    state.activePreset, Math.round(state.sweepEnergy * 100), state.sweepIntensity > 0.1,
    audio.enabled, showHowTo].join('|');
  if (lastHud === hud) return;
  lastHud = hud;
  if (board !== lastBoard) {
    lastBoard = board;
    rebuildScoreboardColumns();
  }
  dom.totalRed.textContent = String(state.totals.red);
  dom.totalYellow.textContent = String(state.totals.yellow);

  dom.rowRed.classList.toggle('active-turn', state.phase !== 'match-over' && state.currentTeam === 'red');
  dom.rowYellow.classList.toggle('active-turn', state.phase !== 'match-over' && state.currentTeam === 'yellow');

  dom.hammerRed.classList.toggle('hidden', state.hammer !== 'red');
  dom.hammerYellow.classList.toggle('hidden', state.hammer !== 'yellow');

  const endLabel = state.isExtraEnd ? `EE (${state.currentEnd})` : `${state.currentEnd} / ${state.totalEnds}`;
  dom.endReadout.textContent = endLabel;

  dom.turnReadout.textContent = state.currentTeam === 'red' ? 'CRIMSON' : state.vsAi ? 'AMBER (AI)' : 'AMBER';
  dom.turnReadout.className = state.currentTeam === 'red' ? 'turn-red' : 'turn-yellow';

  dom.houseReadout.textContent = house;

  const completed = state.stonesThrownThisEnd - (state.phase === 'sliding' ? 1 : 0);
  const fgzActive = completed < MATCH_CONFIG.fgzStoneLimit;
  dom.fgzBadge.textContent = fgzActive ? `FGZ ACTIVE (${MATCH_CONFIG.fgzStoneLimit - completed})` : 'FGZ OPEN';
  dom.fgzBadge.classList.toggle('off', !fgzActive);

  renderStoneRack(dom.rackRed, 'red');
  renderStoneRack(dom.rackYellow, 'yellow');

  // Spin & Aim display.
  dom.btnOutturn.classList.toggle('active', state.aimSpin === -1);
  dom.btnInturn.classList.toggle('active', state.aimSpin === 1);
  const aimDeg = (state.aimAngle * 180) / Math.PI;
  const aimDesc =
    Math.abs(aimDeg) < 0.7
      ? 'Center Line'
      : aimDeg < 0
        ? `${Math.abs(aimDeg).toFixed(1)}° Top Ice`
        : `${aimDeg.toFixed(1)}° Bottom Ice`;
  dom.aimReadout.textContent = `Aim: ${aimDesc} · Drag or A/D`;

  // Shot Preset highlights.
  const canPreset = state.phase === 'aiming' && isHumanTurn();
  dom.btnOutturn.disabled = dom.btnInturn.disabled = !canPreset;
  for (const btn of dom.presetBtns) {
    btn.classList.toggle('active', state.activePreset === btn.dataset.preset);
    btn.disabled = !canPreset;
  }

  // Weight gauge display.
  const pct = Math.round(state.aimWeight * 100);
  dom.weightZone.textContent = `${describeWeightZone(state.aimWeight)} · ${pct}%`;
  dom.weightFill.style.width = `${pct}%`;
  dom.weightThumb.style.left = `${pct}%`;
  dom.weightBar.setAttribute('aria-valuenow', String(pct));

  // Sweep gauge & primary action button.
  dom.sweepFill.style.width = `${Math.round(state.sweepEnergy * 100)}%`;
  if (state.phase === 'sliding') {
    const sweepingNow = state.sweepIntensity > 0.1;
    dom.sweepState.textContent = sweepingNow ? 'SWEEPING!' : isHumanTurn() ? 'HOLD SPACE' : 'AI SLIDING';
    dom.btnAction.textContent = sweepingNow ? 'HURRY HARD! (SWEEPING)' : 'HOLD TO SWEEP [SPACE]';
    if (!isHumanTurn()) dom.btnAction.textContent = sweepingNow ? 'AI SWEEPING' : 'AI DELIVERING';
    dom.btnAction.classList.toggle('sweeping', sweepingNow);
    dom.btnAction.disabled = !isHumanTurn();
  } else if (state.phase === 'aiming') {
    const left = state.stonesLeft[state.currentTeam];
    dom.sweepState.textContent = left === 1 ? 'LAST ROCK' : `${left} ROCKS LEFT`;
    dom.btnAction.classList.remove('sweeping');
    dom.btnAction.disabled = !isHumanTurn();
    dom.btnAction.textContent = isHumanTurn() ? 'THROW STONE [SPACE]' : 'AI SKIP READING ICE...';
  } else {
    dom.sweepState.textContent = 'END COMPLETE';
    dom.btnAction.classList.remove('sweeping');
    dom.btnAction.disabled = true;
    dom.btnAction.textContent = 'END COMPLETE';
  }

  // Utility buttons.
  const diffMeta = AI_DIFFICULTIES[state.aiDifficulty] || AI_DIFFICULTIES.club;
  dom.btnMode.textContent = state.vsAi ? 'vs AI SKIP' : '2P LOCAL';
  dom.btnDiff.textContent = `AI: ${diffMeta.label}`;
  dom.btnDiff.disabled = !state.vsAi;
  dom.btnEnds.textContent = `${state.totalEnds} ENDS`;
  dom.btnSound.textContent = audio.enabled ? 'SFX: ON' : 'SFX: OFF';

  // How-to-Play overlay.
  dom.howtoPanel.classList.toggle('hidden', !showHowTo);
  document.getElementById('delivery-hud').inert = showHowTo;

  // End summary / Match over modal.
  const showOverlay = (state.phase === 'end-summary' || state.phase === 'match-over') && !showHowTo;
  dom.overlayPanel.classList.toggle('hidden', !showOverlay);
  if (showOverlay && state.lastEndSummary) {
    const s = state.lastEndSummary;
    dom.overlayKicker.textContent = s.kicker;
    dom.overlayTitle.textContent = s.title;
    dom.overlayDetail.textContent = s.detail;

    const endResultLabel =
      s.pointsScored > 0
        ? `+${s.pointsScored} ${s.scoringTeam === 'red' ? 'CRIMSON' : 'AMBER'}`
        : 'BLANK (0)';
    const endResultClass =
      s.pointsScored > 0 ? (s.scoringTeam === 'red' ? 'turn-red' : 'turn-yellow') : '';
    const nextHammerName = s.nextHammer === 'red' ? 'CRIMSON' : 'AMBER';
    const nextHammerClass = s.nextHammer === 'red' ? 'turn-red' : 'turn-yellow';

    dom.overlayStats.innerHTML = `
      <div class="stat-chip">
        <span>END ${s.endNumber} RESULT</span>
        <strong class="${endResultClass}">${endResultLabel}</strong>
      </div>
      <div class="stat-chip">
        <span>SHOT ROCK</span>
        <strong>${s.closestFeet}</strong>
      </div>
      <div class="stat-chip">
        <span>${s.matchOver ? 'ENDS PLAYED' : 'NEXT HAMMER'}</span>
        <strong class="${s.matchOver ? '' : nextHammerClass}">${s.matchOver ? s.endNumber : nextHammerName}</strong>
      </div>
    `;

    dom.overlayScores.innerHTML = `<span class="turn-red">CRIMSON: ${state.totals.red}</span><span class="turn-yellow">AMBER: ${state.totals.yellow}</span>`;
    dom.btnOverlayPrimary.textContent = s.matchOver ? 'Play Again [Enter]' : 'Next End [Enter]';
  }
}

function releaseControls() {
  actionButtonSweepHeld = false;
  input.releaseControls();
}

function resetMatch(overrides = {}) {
  releaseControls();
  state = createMatchState({
    totalEnds: overrides.totalEnds ?? state.totalEnds,
    vsAi: overrides.vsAi ?? state.vsAi,
    aiDifficulty: overrides.aiDifficulty ?? state.aiDifficulty,
    seed: Date.now() & 0xfffffff,
  });
  syncHud();
}

function handlePrimaryOverlayAction() {
  if (state.phase === 'end-summary') {
    startNextEnd(state);
    syncHud();
  } else if (state.phase === 'match-over') {
    resetMatch();
  }
}

let actionButtonSweepHeld = false;

const input = new InputController({
  canvas,
  weightBar: dom.weightBar,
  callbacks: {
    onUserInteract: () => audio.unlock(),
    isModalOpen: () => showHowTo,
    closeHowTo: () => setHowToOpen(false),
    toggleHowTo: () => setHowToOpen(!showHowTo),
    isSliding: () => state.phase === 'sliding' && isHumanTurn() && !showHowTo,
    setAim: (angle) => {
      if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
        state.aimAngle = angle;
        state.activePreset = null;
      }
    },
    adjustAim: (delta) => {
      if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
        state.aimAngle = Math.max(-PHYSICS.maxAimRadians, Math.min(PHYSICS.maxAimRadians, state.aimAngle + delta));
        state.activePreset = null;
      }
    },
    setWeight: (w) => {
      if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
        state.aimWeight = w;
        state.activePreset = null;
      }
    },
    adjustWeight: (delta) => {
      if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
        state.aimWeight = Math.max(0.1, Math.min(1, state.aimWeight + delta));
        state.activePreset = null;
      }
    },
    setSpin: (spin) => {
      if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
        if (state.aimSpin !== spin) audio.playUiTick(spin > 0 ? 740 : 610);
        state.aimSpin = spin;
        state.activePreset = null;
      }
    },
    applyPreset: (presetId) => applyShotPreset(presetId),
    onSpacePress: () => {
      if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
        performLaunch();
      }
    },
    onEnterPress: () => {
      if (showHowTo) {
        setHowToOpen(false);
      } else if (state.phase === 'aiming' && isHumanTurn()) {
        performLaunch();
      } else if (state.phase === 'end-summary' || state.phase === 'match-over') {
        handlePrimaryOverlayAction();
      }
    },
    toggleMute: () => {
      audio.setEnabled(!audio.enabled);
      syncHud();
    },
    resetMatch: () => resetMatch(),
  },
});

// Wire HUD button interactions.
dom.btnOutturn.addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'aiming' && isHumanTurn()) {
    state.aimSpin = -1;
    state.activePreset = null;
    audio.playUiTick(610);
  }
});
dom.btnInturn.addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'aiming' && isHumanTurn()) {
    state.aimSpin = 1;
    state.activePreset = null;
    audio.playUiTick(740);
  }
});

for (const btn of dom.presetBtns) {
  btn.addEventListener('click', () => {
    audio.unlock();
    applyShotPreset(btn.dataset.preset);
  });
}

dom.btnAction.addEventListener('pointerdown', (event) => {
  if (event.button !== 0) return;
  audio.unlock();
  if (state.phase === 'aiming' && isHumanTurn() && !showHowTo) {
    performLaunch();
    actionButtonSweepHeld = true;
  } else if (state.phase === 'sliding' && isHumanTurn() && !showHowTo) {
    actionButtonSweepHeld = true;
  }
});
window.addEventListener('blur', releaseControls);
window.addEventListener('pointercancel', releaseControls);
window.addEventListener('pointerup', () => {
  actionButtonSweepHeld = false;
});

dom.btnMode.addEventListener('click', () => {
  audio.unlock();
  resetMatch({ vsAi: !state.vsAi });
});
dom.btnDiff.addEventListener('click', () => {
  audio.unlock();
  if (!state.vsAi) return;
  const nextDiff = state.aiDifficulty === 'club' ? 'pro' : 'club';
  state.aiDifficulty = nextDiff;
  if (state.aiThinking) state.aiThinking = false;
  audio.playUiTick(nextDiff === 'pro' ? 840 : 620);
  addCallout(
    state,
    nextDiff === 'pro' ? 'AI SKIP: PRO LEVEL' : 'AI SKIP: CLUB LEVEL',
    SHEET.farHogX + 95,
    SHEET.iceTop + 56,
    '#f4d386',
    1.1,
  );
  syncHud();
});
dom.btnEnds.addEventListener('click', () => {
  audio.unlock();
  resetMatch({ totalEnds: state.totalEnds === 4 ? 6 : 4 });
});
dom.btnSound.addEventListener('click', () => {
  audio.unlock();
  audio.setEnabled(!audio.enabled);
  syncHud();
});
dom.btnHowTo.addEventListener('click', () => {
  audio.unlock();
  setHowToOpen(!showHowTo);
});
dom.btnReset.addEventListener('click', () => {
  audio.unlock();
  resetMatch();
});
dom.btnOverlayPrimary.addEventListener('click', () => {
  audio.unlock();
  handlePrimaryOverlayAction();
});
dom.btnOverlaySecondary.addEventListener('click', () => {
  audio.unlock();
  resetMatch();
});
dom.btnHowtoClose.addEventListener('click', () => {
  audio.unlock();
  setHowToOpen(false);
});
dom.btnHowtoStart.addEventListener('click', () => {
  audio.unlock();
  setHowToOpen(false);
});
dom.howtoPanel.addEventListener('click', (e) => {
  if (e.target === dom.howtoPanel) {
    setHowToOpen(false);
  }
});

function stepSimulation(dt, timeSec) {
  if (showHowTo) {
    audio.updateSlideAudio(0, 0, timeSec);
    return;
  }

  if (state.phase === 'aiming') {
    if (!isHumanTurn()) {
      if (!state.aiThinking) {
        state.aiThinking = true;
        state.aiDelay = 0.72;
        state.aiPlan = chooseAiShot(state, state.rng);
        state.aimAngle = state.aiPlan.aimAngle;
        state.aimWeight = state.aiPlan.weightNorm;
        state.aimSpin = state.aiPlan.spin;
        addCallout(state, state.aiPlan.callout, SHEET.farHogX + 90, SHEET.iceTop + 56, '#ffd154', 1.1);
      } else {
        state.aiDelay -= dt;
        if (state.aiDelay <= 0) {
          state.aiThinking = false;
          performLaunch();
        }
      }
    } else {
      input.updateContinuousControls(dt);
    }
    audio.updateSlideAudio(0, 0, timeSec);
  } else if (state.phase === 'sliding') {
    const activeStone = state.stones.find((s) => s.id === state.activeStoneId);
    const wantsSweep = isHumanTurn()
      ? input.isSweepHeld() || actionButtonSweepHeld
      : shouldAiSweep(activeStone, state.aiPlan, state.sweepEnergy, state.aiDifficulty);

    recordSweepStep(state, activeStone, wantsSweep, dt);

    const collisions = stepCurlingPhysics(state.stones, dt, {
      activeStoneId: state.activeStoneId,
      sweepIntensity: state.sweepIntensity,
    });

    for (const hit of collisions) {
      audio.playGraniteHit(hit.intensity);
      addImpactEffect(state, hit.x, hit.y, hit.intensity, '#ffe7a3');
      if (hit.intensity > 0.45) {
        addCallout(state, 'CLACK!', hit.x, hit.y - 38, '#ffd154', 0.85);
      }
    }

    let maxSpd = 0;
    for (const s of state.stones) {
      if (s.inPlay) maxSpd = Math.max(maxSpd, stoneSpeed(s));
    }
    audio.updateSlideAudio(maxSpd, state.sweepIntensity, timeSec);

    if (!isAnyStoneMoving(state.stones)) {
      releaseControls();
      finishSlidingShot(state, audio);
    }
  } else {
    audio.updateSlideAudio(0, 0, timeSec);
  }

  updateTransientEffects(state, dt);
}

// Apply deterministic ?shot=... staging if requested (still rendered by the exact same renderer).
if (shotParam) {
  applyDeterministicShotStage(state, shotParam);
  if (state.activePreset) {
    const plan = computePresetShot(state.activePreset, state);
    state.aimAngle = plan.aimAngle;
    state.aimWeight = plan.weightNorm;
    state.aimSpin = plan.spin;
  }
}

// Expose minimal read-only inspection hook for automated verification without affecting play.
window.__PEBBLE_GRANITE__ = {
  getState: () => ({
    phase: state.phase,
    currentTeam: state.currentTeam,
    stonesLeft: { ...state.stonesLeft },
    sweepEnergy: state.sweepEnergy,
    end: state.currentEnd,
    hammer: state.hammer,
    aiDifficulty: state.aiDifficulty,
    activePreset: state.activePreset,
    showHowTo,
    totals: { ...state.totals },
    stoneCount: state.stones.filter((s) => s.inPlay).length,
    trailCount: state.sweepTrails.length,
    impactCount: state.impacts.length,
  }),
};

syncHud();
renderer.render(state, 0);

// Freeze automatic animation only when explicitly staging a deterministic ?shot= capture.
if (!shotParam) {
  let lastTime = performance.now();
  let accumulator = 0;

  function frame(now) {
    const rawDt = Math.min(0.05, (now - lastTime) / 1000);
    lastTime = now;
    accumulator += rawDt;

    const timeSec = now / 1000;
    while (accumulator >= PHYSICS.fixedDt) {
      stepSimulation(PHYSICS.fixedDt, timeSec);
      accumulator -= PHYSICS.fixedDt;
    }

    syncHud();
    renderer.render(state, timeSec);
    requestAnimationFrame(frame);
  }

  requestAnimationFrame(frame);
}
