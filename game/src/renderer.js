// Top-down curling rink renderer for Pebble & Granite:
// Cached pebbled-ice surface, house rings, timber rails, persistent frosted brush trails,
// animated sweeping brooms, granite stones with spinning handles, skip aim broom, and callouts.

import { SHEET, STONE, TEAMS, weightNormToSpeed } from './constants.js';
import { simulateGhostTrajectory } from './physics.js';
import { evaluateHouse } from './scoring.js';

export class SheetRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.staticSheet = this._buildStaticSheetLayer();
  }

  _buildStaticSheetLayer() {
    const off = document.createElement('canvas');
    off.width = SHEET.width;
    off.height = SHEET.height;
    const c = off.getContext('2d');

    // 1. Timber rink sideboards & dark rubber bumpers.
    const woodGrad = c.createLinearGradient(0, 0, 0, SHEET.railHeight);
    woodGrad.addColorStop(0, '#4f331d');
    woodGrad.addColorStop(0.5, '#6a4629');
    woodGrad.addColorStop(1, '#3b2413');
    c.fillStyle = woodGrad;
    c.fillRect(0, 0, SHEET.width, SHEET.height);

    // Subtle timber planks & brass rink rail pins.
    c.fillStyle = '#24170c';
    c.fillRect(0, SHEET.iceTop - 4, SHEET.width, 4);
    c.fillRect(0, SHEET.iceBottom, SHEET.width, 4);
    for (let x = 70; x < SHEET.width; x += 155) {
      for (const y of [14, SHEET.height - 14]) {
        c.beginPath();
        c.arc(x, y, 3, 0, Math.PI * 2);
        c.fillStyle = '#d9a74a';
        c.fill();
      }
    }

    // 2. Pebbled ice surface base gradient.
    const iceGrad = c.createLinearGradient(0, SHEET.iceTop, 0, SHEET.iceBottom);
    iceGrad.addColorStop(0, '#d9ebf5');
    iceGrad.addColorStop(0.14, '#eaf5fb');
    iceGrad.addColorStop(0.5, '#f4fbff');
    iceGrad.addColorStop(0.86, '#eaf5fb');
    iceGrad.addColorStop(1, '#d7e9f4');
    c.fillStyle = iceGrad;
    c.fillRect(SHEET.iceLeft, SHEET.iceTop, SHEET.iceRight - SHEET.iceLeft, SHEET.iceBottom - SHEET.iceTop);

    // Back rubber bumper & hack gutter.
    c.fillStyle = '#1d2733';
    c.fillRect(0, SHEET.iceTop, SHEET.iceLeft, SHEET.iceBottom - SHEET.iceTop);
    c.fillRect(SHEET.iceRight, SHEET.iceTop, SHEET.width - SHEET.iceRight, SHEET.iceBottom - SHEET.iceTop);

    // Subtle overhead arena light sheen bands.
    for (const lx of [220, 520, 820, 1060]) {
      const sheen = c.createRadialGradient(lx, SHEET.centerY, 12, lx, SHEET.centerY, 210);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.34)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
      c.fillStyle = sheen;
      c.fillRect(SHEET.iceLeft, SHEET.iceTop, SHEET.iceRight - SHEET.iceLeft, SHEET.iceBottom - SHEET.iceTop);
    }

    // Procedural ice pebble micro-texture (deterministic LCG).
    let seed = 42019;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < 2400; i++) {
      const px = SHEET.iceLeft + rand() * (SHEET.iceRight - SHEET.iceLeft);
      const py = SHEET.iceTop + rand() * (SHEET.iceBottom - SHEET.iceTop);
      const r = 0.7 + rand() * 1.4;
      c.fillStyle = rand() > 0.48 ? 'rgba(255, 255, 255, 0.55)' : 'rgba(130, 174, 204, 0.16)';
      c.fillRect(px, py, r, r);
    }

    // 3. Sheet watermark painted beneath the ice.
    c.save();
    c.font = '800 30px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    c.fillStyle = 'rgba(34, 82, 128, 0.08)';
    c.textAlign = 'center';
    c.fillText('PEBBLE & GRANITE · SHEET 4', 445, SHEET.centerY - 175);
    c.fillText('PEBBLE & GRANITE · SHEET 4', 445, SHEET.centerY + 195);
    c.restore();

    // 4. Free Guard Zone subtle frost tint between far hog and house front.
    c.fillStyle = 'rgba(87, 190, 235, 0.06)';
    c.fillRect(SHEET.farHogX, SHEET.iceTop, SHEET.teeX - SHEET.houseR12 - SHEET.farHogX, SHEET.iceBottom - SHEET.iceTop);

    // 5. Concentric House Rings (12-ft Blue, 8-ft White, 4-ft Crimson, Button).
    const drawRing = (radius, fill, stroke = null, lineWidth = 1.5) => {
      c.beginPath();
      c.arc(SHEET.teeX, SHEET.centerY, radius, 0, Math.PI * 2);
      c.fillStyle = fill;
      c.fill();
      if (stroke) {
        c.strokeStyle = stroke;
        c.lineWidth = lineWidth;
        c.stroke();
      }
    };

    drawRing(SHEET.houseR12, '#2563a8', '#1b4a80', 2);
    drawRing(SHEET.houseR8, '#eef7fc', '#b6d2e8', 1.5);
    drawRing(SHEET.houseR4, '#c73535', '#962222', 2);
    drawRing(SHEET.buttonR, '#f7fbff', '#2b4968', 1.6);

    // Brass button pin.
    c.beginPath();
    c.arc(SHEET.teeX, SHEET.centerY, 4, 0, Math.PI * 2);
    c.fillStyle = '#c8922f';
    c.fill();

    // 6. Ice Lines (Hog Lines, Tee Line, Back Line, Center Line).
    // Near & Far Hog lines (classic wide red curling bands).
    c.fillStyle = 'rgba(186, 42, 42, 0.72)';
    c.fillRect(SHEET.nearHogX - 4, SHEET.iceTop, 8, SHEET.iceBottom - SHEET.iceTop);
    c.fillRect(SHEET.farHogX - 5, SHEET.iceTop, 10, SHEET.iceBottom - SHEET.iceTop);

    // Tee Line & Back Line.
    c.strokeStyle = 'rgba(26, 56, 86, 0.58)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(SHEET.teeX, SHEET.iceTop);
    c.lineTo(SHEET.teeX, SHEET.iceBottom);
    c.moveTo(SHEET.backLineX, SHEET.iceTop);
    c.lineTo(SHEET.backLineX, SHEET.iceBottom);
    c.stroke();

    // Center Line.
    c.strokeStyle = 'rgba(26, 56, 86, 0.45)';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(SHEET.hackX, SHEET.centerY);
    c.lineTo(SHEET.backLineX + 26, SHEET.centerY);
    c.stroke();

    // Delivery Hack blocks (left) and Far Hack (right).
    c.fillStyle = '#1e2c3a';
    c.fillRect(SHEET.hackX - 8, SHEET.centerY - 22, 14, 15);
    c.fillRect(SHEET.hackX - 8, SHEET.centerY + 7, 14, 15);
    c.fillRect(SHEET.backLineX + 18, SHEET.centerY - 14, 10, 28);

    // Crisp painted ice labels.
    c.save();
    c.font = '700 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    c.fillStyle = 'rgba(28, 56, 84, 0.55)';
    c.textAlign = 'center';
    c.fillText('RELEASE', SHEET.nearHogX, SHEET.iceTop + 16);
    c.fillText('HOG LINE', SHEET.farHogX, SHEET.iceTop + 16);
    c.fillText('TEE', SHEET.teeX, SHEET.iceTop + 16);
    c.fillText('BACK', SHEET.backLineX, SHEET.iceTop + 16);
    c.fillText('12 FT', SHEET.teeX - SHEET.houseR12 + 24, SHEET.centerY - 6);
    c.fillText('4 FT', SHEET.teeX - SHEET.houseR4 + 18, SHEET.centerY - 6);
    c.restore();

    // Subtle inner shadow along sideboards.
    const topShadow = c.createLinearGradient(0, SHEET.iceTop, 0, SHEET.iceTop + 14);
    topShadow.addColorStop(0, 'rgba(10, 25, 42, 0.22)');
    topShadow.addColorStop(1, 'rgba(10, 25, 42, 0)');
    c.fillStyle = topShadow;
    c.fillRect(SHEET.iceLeft, SHEET.iceTop, SHEET.iceRight - SHEET.iceLeft, 14);

    const botShadow = c.createLinearGradient(0, SHEET.iceBottom - 14, 0, SHEET.iceBottom);
    botShadow.addColorStop(0, 'rgba(10, 25, 42, 0)');
    botShadow.addColorStop(1, 'rgba(10, 25, 42, 0.22)');
    c.fillStyle = botShadow;
    c.fillRect(SHEET.iceLeft, SHEET.iceBottom - 14, SHEET.iceRight - SHEET.iceLeft, 14);

    return off;
  }

  render(state, timeSec) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, SHEET.width, SHEET.height);

    // 1. Static pebbled sheet + house.
    ctx.drawImage(this.staticSheet, 0, 0);

    // 2. Persistent frosted brush / sweep trails from current & active shot.
    this._drawSweepTrails(ctx, state.sweepTrails);

    // 3. Aiming trajectory preview & skip's target broom during aiming phase.
    if (state.phase === 'aiming' && !state.aiThinking) {
      this._drawAimGuide(ctx, state, timeSec);
    }

    // 4. House shot-stone measurement ring.
    const houseEval = evaluateHouse(state.stones);
    if (houseEval.ordered.length > 0) {
      this._drawShotHighlight(ctx, houseEval);
    }

    // 5. All in-play curling stones (granite body, striking band, spinning handle).
    for (const stone of state.stones) {
      if (stone.inPlay) {
        const isShotStone = houseEval.ordered.length > 0 && houseEval.ordered[0].stone.id === stone.id;
        this._drawStone(ctx, stone, isShotStone);
      }
    }

    // 6. Active stone waiting in the hack during aiming.
    if (state.phase === 'aiming') {
      this._drawHackStone(ctx, state);
    }

    // 7. Animated sweeping brooms & frost spray when sweeping.
    if (state.phase === 'sliding' && state.activeStoneId !== null) {
      const activeStone = state.stones.find((s) => s.id === state.activeStoneId && s.inPlay);
      if (activeStone && state.sweepIntensity > 0.05) {
        this._drawSweepingBrooms(ctx, activeStone, state.sweepIntensity, timeSec);
      }
    }

    // 8. Ice crystal & collision spark particles.
    this._drawParticles(ctx, state.particles);

    // 9. Floating curling callouts ("HURRY HARD!", "SHOT ROCK!", "TAKE-OUT!").
    this._drawCallouts(ctx, state.callouts);
  }

  _drawSweepTrails(ctx, trails) {
    if (!trails || trails.length === 0) return;

    for (const trail of trails) {
      if (trail.points.length < 2) continue;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Soft outer polished-ice frost halo.
      ctx.beginPath();
      ctx.moveTo(trail.points[0].x, trail.points[0].y);
      for (let i = 1; i < trail.points.length; i++) {
        ctx.lineTo(trail.points[i].x, trail.points[i].y);
      }
      ctx.strokeStyle = `rgba(74, 198, 245, ${0.28 * trail.alpha})`;
      ctx.lineWidth = 38;
      ctx.stroke();

      // Core glossy melted-pebble lane.
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.78 * trail.alpha})`;
      ctx.lineWidth = 22;
      ctx.stroke();

      // Organic criss-cross broom bristle zigzag showing rapid side-to-side sweeping.
      ctx.beginPath();
      for (let i = 1; i < trail.points.length; i++) {
        const p0 = trail.points[i - 1];
        const p1 = trail.points[i];
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.5) continue;
        const nx = -dy / len;
        const ny = dx / len;
        const side = i % 2 === 0 ? 1 : -1;
        const span = 12 + (i % 3) * 2;
        const sx = p1.x + nx * span * side;
        const sy = p1.y + ny * span * side;
        if (i === 1) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.strokeStyle = `rgba(54, 174, 224, ${0.58 * trail.alpha})`;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      // Fine frost edge flecks along the brushed track.
      ctx.fillStyle = `rgba(116, 221, 255, ${0.55 * trail.alpha})`;
      for (let i = 2; i < trail.points.length; i += 2) {
        const p = trail.points[i];
        const jitter = ((i * 37) % 15) - 7;
        ctx.beginPath();
        ctx.arc(p.x + jitter * 0.6, p.y + (i % 4 === 0 ? 13 : -13) + jitter * 0.3, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawAimGuide(ctx, state, timeSec) {
    const speed = weightNormToSpeed(state.aimWeight);
    const sim = simulateGhostTrajectory({
      aimAngle: state.aimAngle,
      speed,
      spin: state.aimSpin,
      sweepIntensity: 0,
      existingStones: state.stones,
    });
    const sweptSim = simulateGhostTrajectory({
      aimAngle: state.aimAngle,
      speed,
      spin: state.aimSpin,
      sweepIntensity: 0.9,
      existingStones: state.stones,
    });

    ctx.save();

    // Faint swept-line comparison arc (shows how sweeping holds the line & extends glide).
    if (sweptSim.points.length > 2) {
      ctx.beginPath();
      ctx.moveTo(sweptSim.points[0].x, sweptSim.points[0].y);
      for (let i = 1; i < sweptSim.points.length; i++) {
        ctx.lineTo(sweptSim.points[i].x, sweptSim.points[i].y);
      }
      ctx.strokeStyle = 'rgba(87, 214, 255, 0.42)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 7]);
      ctx.stroke();
    }

    // Main natural curl trajectory line.
    if (sim.points.length > 2) {
      ctx.beginPath();
      ctx.moveTo(sim.points[0].x, sim.points[0].y);
      for (let i = 1; i < sim.points.length; i++) {
        ctx.lineTo(sim.points[i].x, sim.points[i].y);
      }
      const teamColor = state.currentTeam === 'red' ? 'rgba(217, 56, 56, 0.85)' : 'rgba(212, 148, 12, 0.9)';
      ctx.strokeStyle = teamColor;
      ctx.lineWidth = 3;
      ctx.setLineDash([9, 7]);
      ctx.lineDashOffset = -timeSec * 28;
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Ghost landing ring + Skip's Target Broom head at predicted rest/impact point.
    const gx = sim.endX;
    const gy = sim.endY;
    ctx.beginPath();
    ctx.arc(gx, gy, STONE.radius, 0, Math.PI * 2);
    ctx.fillStyle = sim.hitStone ? 'rgba(255, 92, 66, 0.22)' : 'rgba(255, 255, 255, 0.26)';
    ctx.fill();
    ctx.strokeStyle = sim.hitStone ? '#e6422c' : '#18344f';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // Skip's broom marker on the ice along the initial aim line at the house.
    const broomX = Math.min(SHEET.teeX + 30, Math.max(SHEET.farHogX + 50, gx));
    const broomY = SHEET.centerY + Math.tan(state.aimAngle) * (broomX - SHEET.launchX);
    const clampedBroomY = Math.max(SHEET.iceTop + 26, Math.min(SHEET.iceBottom - 26, broomY));

    ctx.save();
    ctx.translate(broomX, clampedBroomY);
    ctx.fillStyle = '#182430';
    ctx.strokeStyle = '#d9a74a';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-7, -18, 14, 36, 4);
    ctx.fill();
    ctx.stroke();
    // Broom handle stick angled slightly back.
    ctx.strokeStyle = '#33495e';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(24, -18);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  _drawShotHighlight(ctx, houseEval) {
    const shot = houseEval.ordered[0];
    ctx.save();
    // Delicate compass measure ring from button through the closest stone.
    ctx.beginPath();
    ctx.arc(SHEET.teeX, SHEET.centerY, shot.dist, 0, Math.PI * 2);
    ctx.strokeStyle = shot.stone.team === 'red' ? 'rgba(217, 56, 56, 0.45)' : 'rgba(216, 152, 14, 0.55)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  _drawHackStone(ctx, state) {
    const previewStone = {
      x: SHEET.launchX,
      y: SHEET.centerY,
      team: state.currentTeam,
      angle: state.aimAngle + (state.aimSpin > 0 ? 0.35 : -0.35),
      spin: state.aimSpin,
    };
    this._drawStone(ctx, previewStone, false);

    // Clear curved spin arrow around the hack stone so curl direction is unmistakable.
    ctx.save();
    ctx.translate(previewStone.x, previewStone.y);
    ctx.strokeStyle = state.aimSpin > 0 ? '#1b64a8' : '#b84b1e';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    if (state.aimSpin > 0) {
      ctx.arc(0, 0, STONE.radius + 9, -Math.PI * 0.75, Math.PI * 0.15, false);
    } else {
      ctx.arc(0, 0, STONE.radius + 9, Math.PI * 0.75, -Math.PI * 0.15, true);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawStone(ctx, stone, isShotStone) {
    const palette = TEAMS[stone.team];
    const r = STONE.radius;

    ctx.save();
    ctx.translate(stone.x, stone.y);

    // Contact shadow on pebbled ice.
    ctx.beginPath();
    ctx.arc(2.5, 3.5, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(13, 28, 46, 0.28)';
    ctx.fill();

    // Shot-stone golden halo ring.
    if (isShotStone) {
      ctx.beginPath();
      ctx.arc(0, 0, r + 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd154';
      ctx.lineWidth = 2.8;
      ctx.stroke();
    }

    // Outer polished granite body.
    const bodyGrad = ctx.createRadialGradient(-r * 0.3, -r * 0.3, 2, 0, 0, r);
    bodyGrad.addColorStop(0, '#eef3f7');
    bodyGrad.addColorStop(0.55, '#99a5b2');
    bodyGrad.addColorStop(0.82, '#5a6572');
    bodyGrad.addColorStop(1, '#343c46');
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = bodyGrad;
    ctx.fill();
    ctx.strokeStyle = '#222830';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Classic speckled granite striking band.
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.76, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.stroke();

    // Team-colored cap ring.
    const capGrad = ctx.createRadialGradient(-3, -3, 1, 0, 0, r * 0.62);
    capGrad.addColorStop(0, palette.handleHighlight);
    capGrad.addColorStop(0.7, palette.handleFill);
    capGrad.addColorStop(1, palette.handleDark);
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.62, 0, Math.PI * 2);
    ctx.fillStyle = capGrad;
    ctx.fill();

    // Rotating gooseneck curling handle (shows real stone rotation & curl!).
    ctx.rotate(stone.angle);
    ctx.fillStyle = '#1c242d';
    ctx.beginPath();
    ctx.roundRect(-3.2, -r * 0.48, 6.4, r * 0.92, 3);
    ctx.fill();
    ctx.fillStyle = palette.handleHighlight;
    ctx.beginPath();
    ctx.roundRect(-2, -r * 0.44, 4, r * 0.64, 2);
    ctx.fill();
    // Center bolt.
    ctx.beginPath();
    ctx.arc(0, 0, 2.3, 0, Math.PI * 2);
    ctx.fillStyle = '#e2ebf3';
    ctx.fill();

    ctx.restore();
  }

  _drawSweepingBrooms(ctx, stone, intensity, timeSec) {
    const spd = Math.hypot(stone.vx, stone.vy);
    const dirX = spd > 1 ? stone.vx / spd : 1;
    const dirY = spd > 1 ? stone.vy / spd : 0;
    const perpX = -dirY;
    const perpY = dirX;

    // Two brooms scrubbing rhythmically just ahead of the moving granite stone.
    const scrubA = Math.sin(timeSec * 28) * 12 * intensity;
    const scrubB = -Math.sin(timeSec * 28 + 0.6) * 12 * intensity;
    const brooms = [
      { ahead: STONE.radius + 17, offset: scrubA, side: -1 },
      { ahead: STONE.radius + 37, offset: scrubB, side: 1 },
    ];

    for (const b of brooms) {
      const bx = stone.x + dirX * b.ahead + perpX * b.offset;
      const by = stone.y + dirY * b.ahead + perpY * b.offset;

      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(Math.atan2(dirY, dirX));

      // Frost polish shimmer beneath broom pad.
      ctx.beginPath();
      ctx.ellipse(0, 0, 10, 18, 0, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(92, 224, 255, ${0.42 * intensity})`;
      ctx.fill();

      // Broom pad.
      ctx.fillStyle = '#14202c';
      ctx.strokeStyle = '#6fe2ff';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.roundRect(-5, -15, 10, 30, 3);
      ctx.fill();
      ctx.stroke();

      // Carbon-fiber broom shaft angled out to the sweeper's side.
      ctx.strokeStyle = b.side < 0 ? '#f0c869' : '#e0eef8';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-10, b.side * 42);
      ctx.stroke();

      ctx.restore();
    }
  }

  _drawParticles(ctx, particles) {
    if (!particles || particles.length === 0) return;
    ctx.save();
    for (const p of particles) {
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawCallouts(ctx, callouts) {
    if (!callouts || callouts.length === 0) return;
    ctx.save();
    ctx.textAlign = 'center';
    for (const c of callouts) {
      const alpha = Math.min(1, c.life / 0.45);
      ctx.globalAlpha = alpha;
      ctx.font = '900 18px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const padX = 14;
      const metrics = ctx.measureText(c.text);
      const w = metrics.width + padX * 2;
      const h = 30;
      const x = Math.max(w / 2 + 12, Math.min(SHEET.width - w / 2 - 12, c.x));
      const y = Math.max(SHEET.iceTop + 34, Math.min(SHEET.iceBottom - 20, c.y));

      ctx.fillStyle = 'rgba(13, 24, 37, 0.88)';
      ctx.strokeStyle = c.color || '#f1cf87';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(x - w / 2, y - h / 2, w, h, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = c.color || '#ffffff';
      ctx.fillText(c.text, x, y + 6);
    }
    ctx.restore();
  }
}
