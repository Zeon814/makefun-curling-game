// Main entry point for Pebble & Granite: fixed-timestep simulation loop,
// AI skip execution, club scoreboard & HUD binding, and URL ?shot staging.

import { chooseAiShot, shouldAiSweep } from './ai.js';
import { RinkAudio } from './audio.js';
import {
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
  applyDeterministicShotStage,
  createMatchState,
  emitIceParticles,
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
  weightBar: document.getElementById('weight-bar'),
  weightZone: document.getElementById('weight-zone'),
  weightFill: document.getElementById('weight-fill'),
  weightThumb: document.getElementById('weight-thumb'),
  btnAction: document.getElementById('btn-action'),
  sweepState: document.getElementById('sweep-state'),
  sweepFill: document.getElementById('sweep-fill'),

  btnMode: document.getElementById('btn-mode'),
  btnEnds: document.getElementById('btn-ends'),
  btnSound: document.getElementById('btn-sound'),
  btnReset: document.getElementById('btn-reset'),

  overlayPanel: document.getElementById('overlay-panel'),
  overlayKicker: document.getElementById('overlay-kicker'),
  overlayTitle: document.getElementById('overlay-title'),
  overlayDetail: document.getElementById('overlay-detail'),
  overlayScores: document.getElementById('overlay-scores'),
  btnOverlayPrimary: document.getElementById('btn-overlay-primary'),
  btnOverlaySecondary: document.getElementById('btn-overlay-secondary'),
};

const params = new URLSearchParams(window.location.search);
const shotParam = params.get('shot');
const seedParam = Number(params.get('seed')) || 20261231;

let state = createMatchState({
  totalEnds: MATCH_CONFIG.defaultEnds,
  vsAi: true,
  seed: seedParam,
});

function isHumanTurn() {
  return !state.vsAi || state.currentTeam !== state.aiTeam;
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

function syncHud() {
  rebuildScoreboardColumns();
  dom.totalRed.textContent = String(state.totals.red);
  dom.totalYellow.textContent = String(state.totals.yellow);

  dom.hammerRed.classList.toggle('hidden', state.hammer !== 'red');
  dom.hammerYellow.classList.toggle('hidden', state.hammer !== 'yellow');

  const endLabel = state.isExtraEnd ? `EE (${state.currentEnd})` : `${state.currentEnd} / ${state.totalEnds}`;
  dom.endReadout.textContent = endLabel;

  dom.turnReadout.textContent = state.currentTeam === 'red' ? 'CRIMSON' : state.vsAi ? 'AMBER (AI)' : 'AMBER';
  dom.turnReadout.className = state.currentTeam === 'red' ? 'turn-red' : 'turn-yellow';

  const houseEval = evaluateHouse(state.stones);
  dom.houseReadout.textContent = formatHouseSummary(houseEval);

  const fgzActive = state.stonesThrownThisEnd < MATCH_CONFIG.fgzStoneLimit;
  dom.fgzBadge.textContent = fgzActive ? `FGZ ACTIVE (${MATCH_CONFIG.fgzStoneLimit - state.stonesThrownThisEnd})` : 'FGZ OPEN';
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
    dom.sweepState.textContent = sweepingNow ? 'SWEEPING!' : 'HOLD SPACE';
    dom.btnAction.textContent = sweepingNow ? 'HURRY HARD! (SWEEPING)' : 'HOLD TO SWEEP [SPACE]';
    dom.btnAction.classList.toggle('sweeping', sweepingNow);
    dom.btnAction.disabled = !isHumanTurn();
  } else if (state.phase === 'aiming') {
    dom.sweepState.textContent = 'READY';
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
  dom.btnMode.textContent = state.vsAi ? 'vs AI SKIP' : '2P LOCAL';
  dom.btnEnds.textContent = `${state.totalEnds} ENDS`;
  dom.btnSound.textContent = audio.enabled ? 'SFX: ON' : 'SFX: OFF';

  // End summary / Match over modal.
  const showOverlay = state.phase === 'end-summary' || state.phase === 'match-over';
  dom.overlayPanel.classList.toggle('hidden', !showOverlay);
  if (showOverlay && state.lastEndSummary) {
    dom.overlayKicker.textContent = state.lastEndSummary.kicker;
    dom.overlayTitle.textContent = state.lastEndSummary.title;
    dom.overlayDetail.textContent = state.lastEndSummary.detail;
    dom.overlayScores.innerHTML = `<span class="turn-red">CRIMSON: ${state.totals.red}</span><span class="turn-yellow">AMBER: ${state.totals.yellow}</span>`;
    dom.btnOverlayPrimary.textContent = state.lastEndSummary.matchOver ? 'Play Again [Enter]' : 'Next End [Enter]';
  }
}

function resetMatch(overrides = {}) {
  state = createMatchState({
    totalEnds: overrides.totalEnds ?? state.totalEnds,
    vsAi: overrides.vsAi ?? state.vsAi,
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
    isSliding: () => state.phase === 'sliding' && isHumanTurn(),
    setAim: (angle) => {
      if (state.phase === 'aiming' && isHumanTurn()) state.aimAngle = angle;
    },
    adjustAim: (delta) => {
      if (state.phase === 'aiming' && isHumanTurn()) {
        state.aimAngle = Math.max(-PHYSICS.maxAimRadians, Math.min(PHYSICS.maxAimRadians, state.aimAngle + delta));
      }
    },
    setWeight: (w) => {
      if (state.phase === 'aiming' && isHumanTurn()) state.aimWeight = w;
    },
    adjustWeight: (delta) => {
      if (state.phase === 'aiming' && isHumanTurn()) {
        state.aimWeight = Math.max(0.2, Math.min(1, state.aimWeight + delta));
      }
    },
    setSpin: (spin) => {
      if (state.phase === 'aiming' && isHumanTurn()) state.aimSpin = spin;
    },
    onSpacePress: () => {
      if (state.phase === 'aiming' && isHumanTurn()) {
        launchCurrentStone(state);
      }
    },
    onEnterPress: () => {
      if (state.phase === 'aiming' && isHumanTurn()) {
        launchCurrentStone(state);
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
  if (state.phase === 'aiming' && isHumanTurn()) state.aimSpin = -1;
});
dom.btnInturn.addEventListener('click', () => {
  audio.unlock();
  if (state.phase === 'aiming' && isHumanTurn()) state.aimSpin = 1;
});

dom.btnAction.addEventListener('pointerdown', () => {
  audio.unlock();
  if (state.phase === 'aiming' && isHumanTurn()) {
    launchCurrentStone(state);
  } else if (state.phase === 'sliding' && isHumanTurn()) {
    actionButtonSweepHeld = true;
  }
});
window.addEventListener('pointerup', () => {
  actionButtonSweepHeld = false;
});

dom.btnMode.addEventListener('click', () => {
  audio.unlock();
  resetMatch({ vsAi: !state.vsAi });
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

function stepSimulation(dt, timeSec) {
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
          launchCurrentStone(state);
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
      : shouldAiSweep(activeStone, state.aiPlan, state.sweepEnergy);

    recordSweepStep(state, activeStone, wantsSweep, dt);

    const collisions = stepCurlingPhysics(state.stones, dt, {
      activeStoneId: state.activeStoneId,
      sweepIntensity: state.sweepIntensity,
    });

    for (const hit of collisions) {
      audio.playGraniteHit(hit.intensity);
      emitIceParticles(state, hit.x, hit.y, 12, '#ffe7a3', 95 * hit.intensity + 35);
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
}

// Expose minimal read-only inspection hook for automated verification without affecting play.
window.__PEBBLE_GRANITE__ = {
  getState: () => ({
    phase: state.phase,
    end: state.currentEnd,
    hammer: state.hammer,
    totals: { ...state.totals },
    stoneCount: state.stones.filter((s) => s.inPlay).length,
    trailCount: state.sweepTrails.length,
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
