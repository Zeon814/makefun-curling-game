// Pebble & Granite — v3
// Unified keyboard and mouse input controller for Pebble & Granite.
// Supports mouse aiming on ice, weight slider dragging, spin toggle, and hold-to-sweep.

import { PHYSICS, SHEET } from './constants.js';

export class InputController {
  constructor({ canvas, weightBar, callbacks }) {
    this.canvas = canvas;
    this.weightBar = weightBar;
    this.callbacks = callbacks;

    this.keys = new Set();
    this.pointerSweeping = false;
    this.draggingWeight = false;
    this.draggingAim = false;

    this._bindEvents();
  }

  releaseControls() {
    this.keys.clear();
    this.draggingAim = this.draggingWeight = this.pointerSweeping = false;
  }

  isSweepHeld() {
    return this.pointerSweeping || this.keys.has('Space');
  }

  updateContinuousControls(dt) {
    let aimDelta = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) aimDelta -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) aimDelta += 1;
    if (aimDelta !== 0) {
      this.callbacks.adjustAim(aimDelta * 0.24 * dt);
    }

    let weightDelta = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) weightDelta += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) weightDelta -= 1;
    if (weightDelta !== 0) {
      this.callbacks.adjustWeight(weightDelta * 0.42 * dt);
    }
  }

  _canvasPoint(event) {
    const rect = this.canvas.getBoundingClientRect();
    const scaleX = SHEET.width / rect.width;
    const scaleY = SHEET.height / rect.height;
    return {
      x: (event.clientX - rect.left) * scaleX,
      y: (event.clientY - rect.top) * scaleY,
    };
  }

  _aimFromPointer(event) {
    const pt = this._canvasPoint(event);
    const dx = Math.max(90, pt.x - SHEET.launchX);
    const dy = pt.y - SHEET.centerY;
    const angle = Math.max(-PHYSICS.maxAimRadians, Math.min(PHYSICS.maxAimRadians, Math.atan2(dy, dx)));
    this.callbacks.setAim(angle);
  }

  _weightFromPointer(event) {
    const rect = this.weightBar.getBoundingClientRect();
    const norm = (event.clientX - rect.left) / rect.width;
    this.callbacks.setWeight(Math.max(0.1, Math.min(1, norm)));
  }

  _bindEvents() {
    window.addEventListener('keydown', (e) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      this.callbacks.onUserInteract();
      if (['Enter', 'Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.code)) {
        e.preventDefault();
      }

      if (e.repeat) return;
      if (e.code === 'Escape') {
        if (this.callbacks.closeHowTo) this.callbacks.closeHowTo();
        return;
      }
      if (e.code === 'KeyH') {
        if (this.callbacks.toggleHowTo) this.callbacks.toggleHowTo();
        return;
      }
      if (this.callbacks.isModalOpen && this.callbacks.isModalOpen()) {
        if (e.code === 'Enter' || e.code === 'Space') {
          if (this.callbacks.closeHowTo) this.callbacks.closeHowTo();
        }
        return;
      }
      this.keys.add(e.code);
      if (e.code === 'Digit1') this.callbacks.applyPreset && this.callbacks.applyPreset('draw');
      if (e.code === 'Digit2') this.callbacks.applyPreset && this.callbacks.applyPreset('guard');
      if (e.code === 'Digit3') this.callbacks.applyPreset && this.callbacks.applyPreset('takeout');
      if (e.code === 'Digit4') this.callbacks.applyPreset && this.callbacks.applyPreset('freeze');
      if (e.code === 'KeyQ') this.callbacks.setSpin(-1);
      if (e.code === 'KeyE') this.callbacks.setSpin(1);
      if (e.code === 'Space') this.callbacks.onSpacePress();
      if (e.code === 'Enter') this.callbacks.onEnterPress();
      if (e.code === 'KeyM') this.callbacks.toggleMute();
      if (e.code === 'KeyR') this.callbacks.resetMatch();
    });

    window.addEventListener('blur', () => this.releaseControls());
    window.addEventListener('pointercancel', () => this.releaseControls());
    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    this.canvas.addEventListener('pointerdown', (e) => {
      this.callbacks.onUserInteract();
      if (e.button !== 0) return;
      if (this.callbacks.isSliding()) {
        this.pointerSweeping = true;
      } else {
        this.draggingAim = true;
        this._aimFromPointer(e);
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (this.draggingAim) {
        this._aimFromPointer(e);
      } else if (this.draggingWeight) {
        this._weightFromPointer(e);
      }
    });

    window.addEventListener('pointerup', () => {
      this.draggingAim = false;
      this.draggingWeight = false;
      this.pointerSweeping = false;
    });

    this.canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.callbacks.onUserInteract();
        this.callbacks.adjustWeight(e.deltaY < 0 ? 0.03 : -0.03);
      },
      { passive: false },
    );

    this.weightBar.addEventListener('pointerdown', (e) => {
      this.callbacks.onUserInteract();
      this.draggingWeight = true;
      this._weightFromPointer(e);
    });
  }
}
