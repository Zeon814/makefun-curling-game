// v3
// Top-down curling rink renderer for Pebble & Granite:
// Layered pebbled-ice glass surface, walnut & brass rink rails, pre-rendered speckled granite stones,
// organic melted-ice sweep trails, animated sweeping brooms, live curl + deflection aim guide,
// shot-rock compass & scoring badges, collision shockwaves, and floating callouts.

import { SHEET, STONE, TEAMS, weightNormToSpeed } from './constants.js';
import { simulateGhostTrajectory } from './physics.js';
import { evaluateHouse } from './scoring.js';

export class SheetRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.staticSheet = this._buildStaticSheetLayer();
    this.stoneSprites = {
      red: this._buildStoneSprite('red'),
      yellow: this._buildStoneSprite('yellow'),
    };
  }

  _buildStaticSheetLayer() {
    const off = document.createElement('canvas');
    off.width = SHEET.width;
    off.height = SHEET.height;
    const c = off.getContext('2d');

    let seed = 42019;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // 1. Rich walnut timber rink sideboards & beveled brass trim.
    const drawRail = (y0, h, isTop) => {
      const woodGrad = c.createLinearGradient(0, y0, 0, y0 + h);
      woodGrad.addColorStop(0, isTop ? '#382212' : '#58381f');
      woodGrad.addColorStop(0.45, '#6d4729');
      woodGrad.addColorStop(0.85, '#4b2f19');
      woodGrad.addColorStop(1, isTop ? '#2a180c' : '#2f1b0d');
      c.fillStyle = woodGrad;
      c.fillRect(0, y0, SHEET.width, h);

      // Subtle wood grain fibers.
      c.save();
      c.strokeStyle = 'rgba(26, 14, 6, 0.22)';
      c.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const gy = y0 + 2 + rand() * (h - 4);
        c.beginPath();
        c.moveTo(0, gy);
        c.bezierCurveTo(
          SHEET.width * 0.33,
          gy + (rand() - 0.5) * 4,
          SHEET.width * 0.66,
          gy + (rand() - 0.5) * 4,
          SHEET.width,
          gy,
        );
        c.stroke();
      }
      c.restore();

      // Beveled brass inner rail trim strip.
      const trimY = isTop ? y0 + h - 6 : y0 + 4;
      const brassGrad = c.createLinearGradient(0, trimY, 0, trimY + 2);
      brassGrad.addColorStop(0, '#f3d489');
      brassGrad.addColorStop(1, '#9d6e22');
      c.fillStyle = brassGrad;
      c.fillRect(SHEET.iceLeft, trimY, SHEET.iceRight - SHEET.iceLeft, 2);
    };

    // Fill outer frame & draw top/bottom timber rails.
    c.fillStyle = '#25170d';
    c.fillRect(0, 0, SHEET.width, SHEET.height);
    drawRail(0, SHEET.iceTop, true);
    drawRail(SHEET.iceBottom, SHEET.height - SHEET.iceBottom, false);

    // Dark rubber inner bumper strips.
    c.fillStyle = '#18212b';
    c.fillRect(0, SHEET.iceTop - 4, SHEET.width, 4);
    c.fillRect(0, SHEET.iceBottom, SHEET.width, 4);

    // Brass rail rivets with subtle specular glint.
    for (let x = 70; x < SHEET.width - 40; x += 155) {
      if (Math.abs(x - SHEET.width * 0.5) < 55) continue;
      for (const y of [13, SHEET.height - 13]) {
        c.beginPath();
        c.arc(x, y, 3.6, 0, Math.PI * 2);
        c.fillStyle = '#2a1a0c';
        c.fill();
        const pinGrad = c.createRadialGradient(x - 1, y - 1, 0.5, x, y, 3);
        pinGrad.addColorStop(0, '#fff0c2');
        pinGrad.addColorStop(0.65, '#d9a74a');
        pinGrad.addColorStop(1, '#825a18');
        c.beginPath();
        c.arc(x, y, 2.8, 0, Math.PI * 2);
        c.fillStyle = pinGrad;
        c.fill();
      }
    }

    // Center brass "SHEET 4" club plaque on the top timber rail.
    c.save();
    const px = SHEET.width * 0.5;
    c.fillStyle = '#1e1309';
    c.strokeStyle = '#d9a74a';
    c.lineWidth = 1.2;
    c.beginPath();
    c.roundRect(px - 44, 5, 88, 17, 4);
    c.fill();
    c.stroke();
    c.font = '800 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    c.fillStyle = '#f3d489';
    c.textAlign = 'center';
    c.fillText('SHEET  4', px, 17);
    c.restore();

    // 2. Pebbled ice surface base gradient.
    const iceW = SHEET.iceRight - SHEET.iceLeft;
    const iceH = SHEET.iceBottom - SHEET.iceTop;
    const iceGrad = c.createLinearGradient(0, SHEET.iceTop, 0, SHEET.iceBottom);
    iceGrad.addColorStop(0, '#d2e6f3');
    iceGrad.addColorStop(0.12, '#e6f3fb');
    iceGrad.addColorStop(0.5, '#f5fbff');
    iceGrad.addColorStop(0.88, '#e6f3fb');
    iceGrad.addColorStop(1, '#cfe3f1');
    c.fillStyle = iceGrad;
    c.fillRect(SHEET.iceLeft, SHEET.iceTop, iceW, iceH);

    // Subtle longitudinal ice-resurfacer scrape lanes.
    for (let lane = 0; lane < 7; lane++) {
      const ly = SHEET.iceTop + (lane / 7) * iceH;
      const lh = iceH / 7;
      c.fillStyle = lane % 2 === 0 ? 'rgba(255, 255, 255, 0.22)' : 'rgba(145, 188, 218, 0.06)';
      c.fillRect(SHEET.iceLeft, ly, iceW, lh);
    }

    // Back rubber bumpers & hack gutters with subtle bevel.
    const leftGutter = c.createLinearGradient(0, 0, SHEET.iceLeft, 0);
    leftGutter.addColorStop(0, '#131b24');
    leftGutter.addColorStop(1, '#253342');
    c.fillStyle = leftGutter;
    c.fillRect(0, SHEET.iceTop, SHEET.iceLeft, iceH);

    const rightGutter = c.createLinearGradient(SHEET.iceRight, 0, SHEET.width, 0);
    rightGutter.addColorStop(0, '#253342');
    rightGutter.addColorStop(1, '#121a22');
    c.fillStyle = rightGutter;
    c.fillRect(SHEET.iceRight, SHEET.iceTop, SHEET.width - SHEET.iceRight, iceH);

    // 3. Sheet watermark painted beneath the ice.
    c.save();
    c.font = '800 28px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    c.fillStyle = 'rgba(30, 78, 122, 0.068)';
    c.textAlign = 'center';
    c.fillText('PEBBLE & GRANITE · CURLING CLUB', 446, SHEET.centerY - 178);
    c.fillText('PEBBLE & GRANITE · CURLING CLUB', 446, SHEET.centerY + 196);
    c.restore();

    // 4. Free Guard Zone subtle icy tint between far hog and house front.
    const fgzW = SHEET.teeX - SHEET.houseR12 - SHEET.farHogX;
    const fgzGrad = c.createLinearGradient(SHEET.farHogX, 0, SHEET.farHogX + fgzW, 0);
    fgzGrad.addColorStop(0, 'rgba(72, 184, 232, 0.085)');
    fgzGrad.addColorStop(1, 'rgba(72, 184, 232, 0.035)');
    c.fillStyle = fgzGrad;
    c.fillRect(SHEET.farHogX, SHEET.iceTop, fgzW, iceH);

    // Subtle vertical FGZ marker label.
    c.save();
    c.font = '800 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    c.fillStyle = 'rgba(28, 92, 134, 0.34)';
    c.textAlign = 'center';
    c.fillText('FREE GUARD ZONE', SHEET.farHogX + fgzW * 0.5, SHEET.iceBottom - 10);
    c.restore();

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

    drawRing(SHEET.houseR12, '#1f5fa8', '#15447a', 2.2);
    drawRing(SHEET.houseR8, '#eff8fd', '#b2cfe6', 1.6);
    drawRing(SHEET.houseR4, '#c42f34', '#8f1d21', 2.0);
    drawRing(SHEET.buttonR, '#f9fdff', '#274868', 1.6);

    // Brass button pin with slight metallic shading.
    const pinBtn = c.createRadialGradient(SHEET.teeX - 1.5, SHEET.centerY - 1.5, 0.5, SHEET.teeX, SHEET.centerY, 5);
    pinBtn.addColorStop(0, '#fff2c7');
    pinBtn.addColorStop(0.6, '#d9a13b');
    pinBtn.addColorStop(1, '#7a5414');
    c.beginPath();
    c.arc(SHEET.teeX, SHEET.centerY, 4.5, 0, Math.PI * 2);
    c.fillStyle = pinBtn;
    c.fill();

    // 6. Ice Lines (Hog Lines, Tee Line, Back Line, Center Line).
    c.fillStyle = 'rgba(186, 40, 42, 0.72)';
    c.fillRect(SHEET.nearHogX - 4, SHEET.iceTop, 8, iceH);
    c.fillRect(SHEET.farHogX - 5, SHEET.iceTop, 10, iceH);

    // Subtle dark edge lines flanking hog bands.
    c.fillStyle = 'rgba(92, 18, 22, 0.25)';
    c.fillRect(SHEET.nearHogX - 4, SHEET.iceTop, 1, iceH);
    c.fillRect(SHEET.nearHogX + 3, SHEET.iceTop, 1, iceH);
    c.fillRect(SHEET.farHogX - 5, SHEET.iceTop, 1, iceH);
    c.fillRect(SHEET.farHogX + 4, SHEET.iceTop, 1, iceH);

    // Tee Line & Back Line.
    c.strokeStyle = 'rgba(22, 52, 82, 0.56)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(SHEET.teeX, SHEET.iceTop);
    c.lineTo(SHEET.teeX, SHEET.iceBottom);
    c.moveTo(SHEET.backLineX, SHEET.iceTop);
    c.lineTo(SHEET.backLineX, SHEET.iceBottom);
    c.stroke();

    // Center Line.
    c.strokeStyle = 'rgba(22, 52, 82, 0.44)';
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(SHEET.hackX, SHEET.centerY);
    c.lineTo(SHEET.backLineX + 26, SHEET.centerY);
    c.stroke();

    // Crisp painted ice labels (sub-ice).
    c.save();
    c.font = '800 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    c.fillStyle = 'rgba(26, 54, 82, 0.52)';
    c.textAlign = 'center';
    c.fillText('RELEASE', SHEET.nearHogX, SHEET.iceTop + 16);
    c.fillText('HOG LINE', SHEET.farHogX, SHEET.iceTop + 16);
    c.fillText('TEE', SHEET.teeX, SHEET.iceTop + 16);
    c.fillText('BACK', SHEET.backLineX, SHEET.iceTop + 16);
    c.fillStyle = 'rgba(240, 250, 255, 0.72)';
    c.fillText('12 FT', SHEET.teeX - SHEET.houseR12 + 27, SHEET.centerY - 7);
    c.fillText('4 FT', SHEET.teeX - SHEET.houseR4 + 19, SHEET.centerY - 7);
    c.fillStyle = 'rgba(28, 66, 102, 0.55)';
    c.fillText('8 FT', SHEET.teeX - SHEET.houseR8 + 24, SHEET.centerY - 7);
    c.restore();

    // 7. Glass-ice surface glaze & overhead arena light sheen OVER painted rings & lines
    // so the house truly looks embedded beneath clear pebbled ice!
    for (const lx of [190, 460, 740, 995]) {
      const sheen = c.createRadialGradient(lx, SHEET.centerY - 18, 10, lx, SHEET.centerY, 245);
      sheen.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
      sheen.addColorStop(0.55, 'rgba(235, 248, 255, 0.08)');
      sheen.addColorStop(1, 'rgba(255, 255, 255, 0)');
      c.fillStyle = sheen;
      c.fillRect(SHEET.iceLeft, SHEET.iceTop, iceW, iceH);
    }

    // Diagonal overhead glass reflection streak across the house.
    c.save();
    c.beginPath();
    c.rect(SHEET.iceLeft, SHEET.iceTop, iceW, iceH);
    c.clip();
    const glaze = c.createLinearGradient(SHEET.teeX - 180, SHEET.iceTop, SHEET.teeX + 140, SHEET.iceBottom);
    glaze.addColorStop(0, 'rgba(255,255,255,0)');
    glaze.addColorStop(0.46, 'rgba(255,255,255,0.09)');
    glaze.addColorStop(0.52, 'rgba(255,255,255,0.16)');
    glaze.addColorStop(0.58, 'rgba(255,255,255,0.04)');
    glaze.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = glaze;
    c.fillRect(SHEET.iceLeft, SHEET.iceTop, iceW, iceH);

    // Rich deterministic ice pebble micro-texture (4,600 layered specular peaks & cool pits).
    for (let i = 0; i < 4600; i++) {
      const px = SHEET.iceLeft + rand() * iceW;
      const py = SHEET.iceTop + rand() * iceH;
      const r = 0.65 + rand() * 1.35;
      const tone = rand();
      if (tone > 0.56) {
        c.fillStyle = `rgba(255, 255, 255, ${(0.28 + rand() * 0.34).toFixed(2)})`;
      } else if (tone > 0.16) {
        c.fillStyle = `rgba(118, 168, 202, ${(0.09 + rand() * 0.11).toFixed(2)})`;
      } else {
        c.fillStyle = 'rgba(204, 238, 255, 0.25)';
      }
      c.fillRect(px, py, r, r);
    }
    c.restore();

    // 8. Delivery Hack blocks (left) and Far Hack (right) with rubber grip treads.
    const drawHackBlock = (x, y, w, h) => {
      c.fillStyle = '#192532';
      c.strokeStyle = '#485d72';
      c.lineWidth = 1;
      c.beginPath();
      c.roundRect(x, y, w, h, 2.5);
      c.fill();
      c.stroke();
      c.fillStyle = 'rgba(255,255,255,0.14)';
      c.fillRect(x + 2, y + 2, w - 4, 2);
      c.fillRect(x + 2, y + h - 4, w - 4, 2);
    };
    drawHackBlock(SHEET.hackX - 9, SHEET.centerY - 23, 15, 16);
    drawHackBlock(SHEET.hackX - 9, SHEET.centerY + 7, 15, 16);
    drawHackBlock(SHEET.backLineX + 18, SHEET.centerY - 15, 11, 30);

    // 9. Inner sideboard depth shadows & subtle frosted snow edge.
    const topShadow = c.createLinearGradient(0, SHEET.iceTop, 0, SHEET.iceTop + 18);
    topShadow.addColorStop(0, 'rgba(9, 22, 38, 0.28)');
    topShadow.addColorStop(0.5, 'rgba(18, 42, 68, 0.08)');
    topShadow.addColorStop(1, 'rgba(10, 25, 42, 0)');
    c.fillStyle = topShadow;
    c.fillRect(SHEET.iceLeft, SHEET.iceTop, iceW, 18);

    const botShadow = c.createLinearGradient(0, SHEET.iceBottom - 18, 0, SHEET.iceBottom);
    botShadow.addColorStop(0, 'rgba(10, 25, 42, 0)');
    botShadow.addColorStop(0.5, 'rgba(18, 42, 68, 0.08)');
    botShadow.addColorStop(1, 'rgba(9, 22, 38, 0.28)');
    c.fillStyle = botShadow;
    c.fillRect(SHEET.iceLeft, SHEET.iceBottom - 18, iceW, 18);

    const leftShadow = c.createLinearGradient(SHEET.iceLeft, 0, SHEET.iceLeft + 12, 0);
    leftShadow.addColorStop(0, 'rgba(9, 22, 38, 0.22)');
    leftShadow.addColorStop(1, 'rgba(9, 22, 38, 0)');
    c.fillStyle = leftShadow;
    c.fillRect(SHEET.iceLeft, SHEET.iceTop, 12, iceH);

    const rightShadow = c.createLinearGradient(SHEET.iceRight - 12, 0, SHEET.iceRight, 0);
    rightShadow.addColorStop(0, 'rgba(9, 22, 38, 0)');
    rightShadow.addColorStop(1, 'rgba(9, 22, 38, 0.22)');
    c.fillStyle = rightShadow;
    c.fillRect(SHEET.iceRight - 12, SHEET.iceTop, 12, iceH);

    return off;
  }

  // Pre-renders a photorealistic 2x resolution top-down granite stone body (fixed arena lighting).
  _buildStoneSprite(team) {
    const scale = 2;
    const pad = 6;
    const r = STONE.radius;
    const size = (r + pad) * 2;
    const off = document.createElement('canvas');
    off.width = size * scale;
    off.height = size * scale;
    const c = off.getContext('2d');
    c.scale(scale, scale);

    const cx = size / 2;
    const cy = size / 2;
    const palette = TEAMS[team];

    let seed = team === 'red' ? 9137 : 17423;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    // 1. Outer polished Scottish granite dome.
    const bodyGrad = c.createRadialGradient(cx - r * 0.32, cy - r * 0.34, 1.5, cx, cy, r);
    bodyGrad.addColorStop(0, '#f4f7fa');
    bodyGrad.addColorStop(0.45, '#abb5c0');
    bodyGrad.addColorStop(0.76, '#626d7a');
    bodyGrad.addColorStop(0.92, '#3a434e');
    bodyGrad.addColorStop(1, '#20262e');
    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.fillStyle = bodyGrad;
    c.fill();

    // 2. Subtle granite mineral speckle clipped to outer stone ring.
    c.save();
    c.beginPath();
    c.arc(cx, cy, r - 0.8, 0, Math.PI * 2);
    c.clip();
    for (let i = 0; i < 85; i++) {
      const a = rand() * Math.PI * 2;
      const d = r * (0.58 + rand() * 0.4);
      const sx = cx + Math.cos(a) * d;
      const sy = cy + Math.sin(a) * d;
      c.fillStyle = rand() > 0.48 ? 'rgba(255,255,255,0.34)' : 'rgba(22,28,36,0.35)';
      c.fillRect(sx, sy, 1.1, 1.1);
    }
    c.restore();

    // 3. Textured striking band rim & outer dark bevel.
    c.beginPath();
    c.arc(cx, cy, r * 0.81, 0, Math.PI * 2);
    c.strokeStyle = 'rgba(255, 255, 255, 0.34)';
    c.lineWidth = 1.6;
    c.stroke();

    c.beginPath();
    c.arc(cx, cy, r, 0, Math.PI * 2);
    c.strokeStyle = '#1b222a';
    c.lineWidth = 1.3;
    c.stroke();

    // 4. Recessed bezel around team cap.
    c.beginPath();
    c.arc(cx, cy, r * 0.65, 0, Math.PI * 2);
    c.fillStyle = '#222a33';
    c.fill();

    // 5. Vivid team-colored cap ring with glossy top-left highlight.
    const capGrad = c.createRadialGradient(cx - 3.5, cy - 3.5, 1, cx, cy, r * 0.61);
    capGrad.addColorStop(0, palette.handleHighlight);
    capGrad.addColorStop(0.58, palette.handleFill);
    capGrad.addColorStop(1, palette.handleDark);
    c.beginPath();
    c.arc(cx, cy, r * 0.60, 0, Math.PI * 2);
    c.fillStyle = capGrad;
    c.fill();

    // 6. Arena top-left glass specular crescent on granite shoulder.
    c.beginPath();
    c.arc(cx, cy, r * 0.86, -Math.PI * 0.88, -Math.PI * 0.28);
    c.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    c.lineWidth = 1.8;
    c.lineCap = 'round';
    c.stroke();

    return { canvas: off, halfSize: size / 2 };
  }

  render(state, timeSec) {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, SHEET.width, SHEET.height);

    ctx.save();
    if (state.screenShake && (state.screenShake.x !== 0 || state.screenShake.y !== 0)) {
      ctx.translate(state.screenShake.x, state.screenShake.y);
    }

    // 1. Static pebbled sheet + house.
    ctx.drawImage(this.staticSheet, 0, 0);

    // 2. Organic melted-ice brush / sweep trails from current & active shot.
    this._drawSweepTrails(ctx, state.sweepTrails);

    // 3. Subtle ice glide wakes behind moving stones.
    this._drawStoneWakes(ctx, state.wakes);

    // 4. House shot-stone measurement compass ring.
    const houseEval = evaluateHouse(state.stones);
    if (houseEval.leader) {
      this._drawShotHighlight(ctx, houseEval, timeSec);
    }

    // 5. Aiming trajectory preview, collision deflection vectors & skip's target broom.
    if (state.phase === 'aiming' && !state.aiThinking) {
      this._drawAimGuide(ctx, state, timeSec);
    }

    // 6. All in-play curling stones (shadows, speckled granite, rotating handles).
    const scoringRankById = new Map();
    houseEval.scoringStones.forEach((item, idx) => {
      scoringRankById.set(item.stone.id, idx + 1);
    });

    for (const stone of state.stones) {
      if (stone.inPlay) {
        const isShotStone = scoringRankById.get(stone.id) === 1;
        this._drawStone(ctx, stone, isShotStone);
      }
    }

    // 6b. Counting-stone rank badges (#1, #2, ...) drawn above all stones so none are ever occluded.
    for (const stone of state.stones) {
      if (stone.inPlay) {
        const rank = scoringRankById.get(stone.id) || 0;
        if (rank > 0) {
          this._drawRankBadge(ctx, stone, rank);
        }
      }
    }

    // 7. Active stone waiting in the hack during aiming + clear curl-turn indicator.
    if (state.phase === 'aiming') {
      this._drawHackStone(ctx, state);
    }

    // 8. Animated sweeping brooms & frost spray when sweeping.
    if (state.phase === 'sliding' && state.activeStoneId !== null) {
      const activeStone = state.stones.find((s) => s.id === state.activeStoneId && s.inPlay);
      if (activeStone && state.sweepIntensity > 0.05) {
        this._drawSweepingBrooms(ctx, activeStone, state.sweepIntensity, timeSec);
      }
    }

    // 9. Collision shockwave rings & granite contact flashes.
    this._drawImpacts(ctx, state.impacts);

    // 10. Ice crystal & collision spark particles.
    this._drawParticles(ctx, state.particles);

    // 11. Floating curling callouts ("HURRY HARD!", "SHOT ROCK!", "TAKE-OUT!").
    this._drawCallouts(ctx, state.callouts);

    ctx.restore();
  }

  _drawStoneWakes(ctx, wakes) {
    if (!wakes) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const key of Object.keys(wakes)) {
      const pts = wakes[key];
      if (!pts || pts.length < 2) continue;
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const t = i / pts.length;
        const a = Math.max(0, p1.alpha) * t * 0.28;
        if (a < 0.01) continue;
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y);
        ctx.lineTo(p1.x, p1.y);
        ctx.strokeStyle = `rgba(255, 255, 255, ${a.toFixed(3)})`;
        ctx.lineWidth = 10 + t * 14;
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  // Organic melted-ice & frosted-bristle sweep trail (replaces mechanical sawtooth).
  _drawSweepTrails(ctx, trails) {
    if (!trails || trails.length === 0) return;

    for (const trail of trails) {
      const pts = trail.points;
      if (pts.length < 2) continue;
      const a = trail.alpha;
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Layer 1: Wide soft frosted-melt halo.
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.strokeStyle = `rgba(76, 206, 248, ${(0.2 * a).toFixed(3)})`;
      ctx.lineWidth = 40;
      ctx.stroke();

      // Layer 2: Wet glossy melted-pebble ice lane (reflects overhead light).
      ctx.strokeStyle = `rgba(240, 252, 255, ${(0.64 * a).toFixed(3)})`;
      ctx.lineWidth = 24;
      ctx.stroke();

      // Layer 3: Inner watery ice-sheen ribbon.
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.55 * a).toFixed(3)})`;
      ctx.lineWidth = 11;
      ctx.stroke();

      // Layer 4: Organic overlapping diagonal bristle brush-strokes across the lane.
      for (let i = 1; i < pts.length; i++) {
        const p0 = pts[i - 1];
        const p1 = pts[i];
        const dx = p1.x - p0.x;
        const dy = p1.y - p0.y;
        const len = Math.hypot(dx, dy);
        if (len < 0.5) continue;
        const ux = dx / len;
        const uy = dy / len;
        const nx = -uy;
        const ny = ux;

        // Deterministic micro-variation per segment so trail stays completely stable.
        const hash = (((i * 2654435761) >>> 0) % 1000) / 1000;
        const side = i % 2 === 0 ? 1 : -1;
        const span = 10 + hash * 6;
        const slant = (5 + hash * 5) * side;
        const taper = Math.min(1, i / 5) * Math.min(1, (pts.length - i + 2) / 6);

        // Soft feathered diagonal broom bristle swipe.
        const sx = p1.x - nx * span * side - ux * slant;
        const sy = p1.y - ny * span * side - uy * slant;
        const ex = p1.x + nx * span * side + ux * slant;
        const ey = p1.y + ny * span * side + uy * slant;
        const cx = p1.x + ux * (side * 3);
        const cy = p1.y + uy * (side * 3);

        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.quadraticCurveTo(cx, cy, ex, ey);
        ctx.strokeStyle = `rgba(68, 192, 238, ${(0.17 * a * taper).toFixed(3)})`;
        ctx.lineWidth = 3.4;
        ctx.stroke();

        // Fine secondary icy-white melted sheen stroke.
        ctx.beginPath();
        ctx.moveTo(sx + ux * 2.5, sy + uy * 2.5);
        ctx.lineTo(ex + ux * 2.5, ey + uy * 2.5);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.32 * a * taper).toFixed(3)})`;
        ctx.lineWidth = 1.2;
        ctx.stroke();

        // Displaced frost powder flecks along outer track edge.
        if (i % 2 === 0) {
          const edgeOffset = (15 + hash * 5) * side;
          ctx.fillStyle = `rgba(128, 224, 255, ${(0.42 * a * taper).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p1.x + nx * edgeOffset, p1.y + ny * edgeOffset, 1.3 + hash * 1.1, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      ctx.restore();
    }
  }

  _drawAimGuide(ctx, state, timeSec) {
    const speed = weightNormToSpeed(state.aimWeight);
    const key = [state.aimAngle, speed, state.aimSpin, ...state.stones.filter(s => s.inPlay)
      .map(s => [s.id, s.x, s.y])].join('|');
    if (this.preview?.key !== key) {
      const opts = { aimAngle: state.aimAngle, speed, spin: state.aimSpin, existingStones: state.stones };
      this.preview = {
        key,
        sim: simulateGhostTrajectory(opts),
        sweptSim: simulateGhostTrajectory({ ...opts, sweepIntensity: 1 }),
      };
    }
    const { sim, sweptSim } = this.preview;

    const isRed = state.currentTeam === 'red';
    const teamStroke = isRed ? 'rgba(218, 52, 52, 0.9)' : 'rgba(214, 146, 12, 0.94)';
    const teamSoft = isRed ? 'rgba(218, 52, 52, 0.24)' : 'rgba(228, 168, 24, 0.26)';
    const teamDot = isRed ? '#e03e3e' : '#e0a214';

    ctx.save();

    // 1. Swept-line comparison arc (shows how sweeping holds the line & extends glide).
    if (sweptSim.points.length > 2) {
      ctx.beginPath();
      ctx.moveTo(sweptSim.points[0].x, sweptSim.points[0].y);
      for (let i = 1; i < sweptSim.points.length; i++) {
        ctx.lineTo(sweptSim.points[i].x, sweptSim.points[i].y);
      }
      ctx.strokeStyle = 'rgba(38, 178, 232, 0.48)';
      ctx.lineWidth = 2.2;
      ctx.setLineDash([4, 6]);
      ctx.stroke();
      ctx.setLineDash([]);

      const sepDist = Math.hypot(sweptSim.endX - sim.endX, sweptSim.endY - sim.endY);
      if (sepDist > 26 && sweptSim.inPlay) {
        ctx.beginPath();
        ctx.arc(sweptSim.endX, sweptSim.endY, STONE.radius * 0.85, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(38, 178, 232, 0.58)';
        ctx.lineWidth = 1.6;
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        // Clean micro-tag indicating swept reach, placed cleanly right of the swept endpoint.
        ctx.font = '800 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
        ctx.textAlign = 'center';
        const tagX = Math.min(SHEET.iceRight - 30, sweptSim.endX + STONE.radius + 26);
        const tagY = Math.max(SHEET.iceTop + 20, Math.min(SHEET.iceBottom - 16, sweptSim.endY + 3));
        ctx.fillStyle = 'rgba(13, 32, 48, 0.84)';
        ctx.strokeStyle = 'rgba(104, 224, 255, 0.65)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(tagX - 24, tagY - 10, 48, 15, 4);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = '#8ce8ff';
        ctx.fillText('SWEPT', tagX, tagY + 1);
      }
    }

    // 2. Main natural curl trajectory spine + animated bead dots showing deceleration.
    if (sim.points.length > 2) {
      ctx.beginPath();
      ctx.moveTo(sim.points[0].x, sim.points[0].y);
      for (let i = 1; i < sim.points.length; i++) {
        ctx.lineTo(sim.points[i].x, sim.points[i].y);
      }
      ctx.strokeStyle = 'rgba(15, 34, 54, 0.22)';
      ctx.lineWidth = 4.6;
      ctx.stroke();

      ctx.strokeStyle = teamStroke;
      ctx.lineWidth = 2.4;
      ctx.setLineDash([7, 7]);
      ctx.lineDashOffset = -timeSec * 30;
      ctx.stroke();
      ctx.setLineDash([]);

      // Distance/time-spaced luminous bead dots along the curl path.
      const stepIdx = Math.max(3, Math.floor(sim.points.length / 18));
      const phaseOffset = Math.floor((timeSec * 9) % stepIdx);
      for (let i = 3 + phaseOffset; i < sim.points.length - 1; i += stepIdx) {
        const pt = sim.points[i];
        const frac = i / sim.points.length;
        const rDot = 2.5 + (1 - frac) * 1.4;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, rDot + 1.1, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(16, 32, 48, 0.35)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, rDot, 0, Math.PI * 2);
        ctx.fillStyle = frac > 0.72 ? '#ffffff' : teamDot;
        ctx.fill();
      }
    }

    // 3. Ghost landing stone footprint at predicted rest or impact point.
    const gx = sim.endX;
    const gy = sim.endY;
    ctx.beginPath();
    ctx.arc(gx, gy, STONE.radius, 0, Math.PI * 2);
    ctx.fillStyle = sim.hitStone ? 'rgba(255, 92, 66, 0.22)' : teamSoft;
    ctx.fill();
    ctx.strokeStyle = sim.hitStone ? '#e6422c' : teamStroke;
    ctx.lineWidth = 2.2;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Inner ghost cap ring.
    ctx.beginPath();
    ctx.arc(gx, gy, STONE.radius * 0.52, 0, Math.PI * 2);
    ctx.strokeStyle = sim.hitStone ? 'rgba(255, 110, 82, 0.6)' : 'rgba(255, 255, 255, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // 4. Collision & Deflection Vector Preview when trajectory hits a stone!
    if (sim.hitStone && sim.hitImpact) {
      const target = sim.hitStone;
      const imp = sim.hitImpact;

      // Target lock ring around struck stone.
      ctx.beginPath();
      ctx.arc(target.x, target.y, STONE.radius + 5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255, 94, 62, 0.85)';
      ctx.lineWidth = 2.4;
      ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.setLineDash([]);

      // Draw deflection arrow helper.
      const drawArrow = (x0, y0, vx, vy, spd, maxLen, color, dashed = false) => {
        if (spd < 15) return;
        const len = Math.min(maxLen, Math.max(26, spd * 0.16));
        const ux = vx / spd;
        const uy = vy / spd;
        const x1 = x0 + ux * len;
        const y1 = y0 + uy * len;

        ctx.save();
        ctx.strokeStyle = color;
        ctx.fillStyle = color;
        ctx.lineWidth = 2.6;
        if (dashed) ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(x0, y0);
        ctx.lineTo(x1, y1);
        ctx.stroke();
        ctx.setLineDash([]);

        // Arrowhead.
        const head = 8;
        const ang = Math.atan2(uy, ux);
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - head * Math.cos(ang - 0.45), y1 - head * Math.sin(ang - 0.45));
        ctx.lineTo(x1 - head * Math.cos(ang + 0.45), y1 - head * Math.sin(ang + 0.45));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      // Struck stone exit arrow (bright orange-gold).
      drawArrow(target.x, target.y, imp.targetVx, imp.targetVy, imp.targetSpd, 96, '#ff6b3d', false);
      // Shooter stone roll arrow (crisp dark navy/gold).
      drawArrow(gx, gy, imp.shooterVx, imp.shooterVy, imp.shooterSpd, 64, '#1b436e', true);
    }

    // 5. Skip's Target Broom positioned along the initial aim line at the house.
    const broomX = Math.min(SHEET.teeX + 34, Math.max(SHEET.farHogX + 54, gx));
    const broomY = SHEET.centerY + Math.tan(state.aimAngle) * (broomX - SHEET.launchX);
    const clampedBroomY = Math.max(SHEET.iceTop + 26, Math.min(SHEET.iceBottom - 26, broomY));

    ctx.save();
    ctx.translate(broomX, clampedBroomY);
    // Soft shadow beneath skip's broom.
    ctx.fillStyle = 'rgba(12, 26, 42, 0.24)';
    ctx.beginPath();
    ctx.roundRect(-5, -16, 14, 36, 4);
    ctx.fill();
    // Broom head.
    ctx.fillStyle = '#182430';
    ctx.strokeStyle = '#e8b95a';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.roundRect(-7, -18, 14, 36, 4);
    ctx.fill();
    ctx.stroke();
    // Target sight pip on broom head.
    ctx.fillStyle = '#ffd154';
    ctx.beginPath();
    ctx.arc(0, 0, 2.6, 0, Math.PI * 2);
    ctx.fill();
    // Carbon handle stick angled back.
    ctx.strokeStyle = '#2d4459';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(25, -19);
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  _drawShotHighlight(ctx, houseEval, timeSec) {
    const shot = houseEval.ordered[0];
    ctx.save();
    // Delicate compass measure ring from button through the closest stone.
    ctx.beginPath();
    ctx.arc(SHEET.teeX, SHEET.centerY, shot.dist, 0, Math.PI * 2);
    ctx.strokeStyle = shot.stone.team === 'red' ? 'rgba(217, 56, 56, 0.45)' : 'rgba(216, 152, 14, 0.58)';
    ctx.lineWidth = 1.8;
    ctx.setLineDash([5, 5]);
    ctx.stroke();
    ctx.setLineDash([]);

    // Subtle radial line from button center to shot rock.
    ctx.beginPath();
    ctx.moveTo(SHEET.teeX, SHEET.centerY);
    ctx.lineTo(shot.stone.x, shot.stone.y);
    ctx.strokeStyle = 'rgba(255, 209, 84, 0.32)';
    ctx.lineWidth = 1.2;
    ctx.stroke();

    // Soft breathing highlight ring behind shot rock.
    const pulse = 0.5 + 0.5 * Math.sin(timeSec * 4.5);
    ctx.beginPath();
    ctx.arc(shot.stone.x, shot.stone.y, STONE.radius + 7 + pulse * 2.5, 0, Math.PI * 2);
    ctx.strokeStyle = `rgba(255, 209, 84, ${(0.24 + pulse * 0.2).toFixed(2)})`;
    ctx.lineWidth = 2;
    ctx.stroke();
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

    // Clear curved spin arrow WITH arrowhead + micro-pill around hack stone.
    const isInTurn = state.aimSpin > 0;
    const arcColor = isInTurn ? '#1766b0' : '#c24d1a';
    const rArc = STONE.radius + 10;

    ctx.save();
    ctx.translate(previewStone.x, previewStone.y);
    ctx.strokeStyle = arcColor;
    ctx.fillStyle = arcColor;
    ctx.lineWidth = 2.8;
    ctx.lineCap = 'round';

    ctx.beginPath();
    if (isInTurn) {
      // Clockwise arc (curls downward / +y).
      ctx.arc(0, 0, rArc, -Math.PI * 0.72, Math.PI * 0.22, false);
    } else {
      // Counter-clockwise arc (curls upward / -y).
      ctx.arc(0, 0, rArc, Math.PI * 0.72, -Math.PI * 0.22, true);
    }
    ctx.stroke();

    // Crisp arrowhead at end of curved arc.
    const endAngle = isInTurn ? Math.PI * 0.22 : -Math.PI * 0.22;
    const ax = Math.cos(endAngle) * rArc;
    const ay = Math.sin(endAngle) * rArc;
    const tangent = endAngle + (isInTurn ? Math.PI * 0.5 : -Math.PI * 0.5);
    const headLen = 7.5;
    ctx.beginPath();
    ctx.moveTo(ax, ay);
    ctx.lineTo(ax - headLen * Math.cos(tangent - 0.55), ay - headLen * Math.sin(tangent - 0.55));
    ctx.lineTo(ax - headLen * Math.cos(tangent + 0.55), ay - headLen * Math.sin(tangent + 0.55));
    ctx.closePath();
    ctx.fill();

    // Micro curl label pill below/above hack stone.
    const pillY = isInTurn ? STONE.radius + 26 : -(STONE.radius + 26);
    const pillText = isInTurn ? 'IN-TURN ↻' : 'OUT-TURN ↺';
    ctx.font = '800 9px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(13, 24, 37, 0.84)';
    ctx.strokeStyle = isInTurn ? '#57b9ff' : '#ff9261';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(-34, pillY - 8, 68, 16, 4);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#edf6ff';
    ctx.fillText(pillText, 0, pillY + 3);
    ctx.restore();
  }

  _drawStone(ctx, stone, isShotStone) {
    const palette = TEAMS[stone.team];
    const sprite = this.stoneSprites[stone.team];
    const r = STONE.radius;

    ctx.save();
    ctx.translate(stone.x, stone.y);

    // 1. Soft directional drop shadow + closer dark ambient occlusion contact shadow.
    ctx.beginPath();
    ctx.arc(3.5, 4.8, r + 0.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 24, 42, 0.22)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(1.2, 1.8, r + 0.4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(8, 18, 32, 0.26)';
    ctx.fill();

    // 2. Shot-stone crisp golden ring.
    if (isShotStone) {
      ctx.beginPath();
      ctx.arc(0, 0, r + 4, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffd154';
      ctx.lineWidth = 2.8;
      ctx.stroke();
    }

    // 3. Pre-rendered speckled Scottish granite body (arena-fixed lighting).
    ctx.drawImage(
      sprite.canvas,
      -sprite.halfSize,
      -sprite.halfSize,
      sprite.halfSize * 2,
      sprite.halfSize * 2,
    );

    // 4. Rotating sculpted gooseneck curling handle (vividly shows stone spin!).
    ctx.save();
    ctx.rotate(stone.angle);
    // Subtle handle drop shadow on top of cap.
    ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
    ctx.beginPath();
    ctx.roundRect(-2.4, -r * 0.44 + 1.4, 6.4, r * 0.92, 3);
    ctx.fill();

    // Dark handle base & grip bar.
    ctx.fillStyle = '#182028';
    ctx.beginPath();
    ctx.roundRect(-3.4, -r * 0.48, 6.8, r * 0.94, 3.2);
    ctx.fill();

    // Colored gooseneck top spine (directional nose indicates forward end of handle).
    ctx.fillStyle = palette.handleHighlight;
    ctx.beginPath();
    ctx.roundRect(-2.1, -r * 0.44, 4.2, r * 0.66, 2);
    ctx.fill();

    // Tiny bright nose tip so rotation is readable even at low spin.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(0, -r * 0.34, 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Center brass/steel bolt.
    ctx.beginPath();
    ctx.arc(0, 0.5, 2.5, 0, Math.PI * 2);
    ctx.fillStyle = '#dce7f2';
    ctx.fill();
    ctx.strokeStyle = '#25313e';
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  _drawRankBadge(ctx, stone, scoringRank) {
    const r = STONE.radius;
    const isShotStone = scoringRank === 1;
    const bx = stone.x + r * 0.78;
    const by = stone.y - r * 0.78;
    ctx.save();
    ctx.beginPath();
    ctx.arc(bx, by, 8.6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 18, 28, 0.6)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(bx, by, 7.8, 0, Math.PI * 2);
    ctx.fillStyle = stone.team === 'red' ? '#c22828' : '#c48a0c';
    ctx.fill();
    ctx.strokeStyle = isShotStone ? '#ffe07d' : '#eef6ff';
    ctx.lineWidth = isShotStone ? 2 : 1.4;
    ctx.stroke();

    ctx.font = '900 10px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(String(scoringRank), bx, by + 3.5);
    ctx.restore();
  }

  _drawSweepingBrooms(ctx, stone, intensity, timeSec) {
    const spd = Math.hypot(stone.vx, stone.vy);
    const dirX = spd > 1 ? stone.vx / spd : 1;
    const dirY = spd > 1 ? stone.vy / spd : 0;
    const perpX = -dirY;
    const perpY = dirX;

    // Two brooms scrubbing rhythmically just ahead of the moving granite stone.
    const scrubA = Math.sin(timeSec * 30) * 13 * intensity;
    const scrubB = -Math.sin(timeSec * 30 + 0.65) * 13 * intensity;
    const brooms = [
      { ahead: STONE.radius + 17, offset: scrubA, side: -1 },
      { ahead: STONE.radius + 38, offset: scrubB, side: 1 },
    ];

    for (const b of brooms) {
      const bx = stone.x + dirX * b.ahead + perpX * b.offset;
      const by = stone.y + dirY * b.ahead + perpY * b.offset;

      ctx.save();
      ctx.translate(bx, by);
      ctx.rotate(Math.atan2(dirY, dirX));

      // Melted-ice glow & rapid brush-stroke motion blur beneath pad.
      const glow = ctx.createRadialGradient(0, 0, 2, 0, 0, 22);
      glow.addColorStop(0, `rgba(128, 236, 255, ${(0.52 * intensity).toFixed(2)})`);
      glow.addColorStop(1, 'rgba(128, 236, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.ellipse(0, 0, 14, 24, 0, 0, Math.PI * 2);
      ctx.fill();

      // Curved motion-blur scrub streaks.
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.55 * intensity).toFixed(2)})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-3, -22);
      ctx.lineTo(-3, 22);
      ctx.moveTo(3, -18);
      ctx.lineTo(3, 18);
      ctx.stroke();

      // Broom pad with cyan frost highlight.
      ctx.fillStyle = '#121e29';
      ctx.strokeStyle = '#7ce8ff';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.roundRect(-5.5, -16, 11, 32, 3.5);
      ctx.fill();
      ctx.stroke();

      // Carbon-fiber broom shaft angled out to sweeper's side.
      ctx.strokeStyle = b.side < 0 ? '#f0c869' : '#e2eff9';
      ctx.lineWidth = 3.4;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(-12, b.side * 44);
      ctx.stroke();

      ctx.restore();
    }
  }

  _drawImpacts(ctx, impacts) {
    if (!impacts || impacts.length === 0) return;
    ctx.save();
    for (const imp of impacts) {
      const progress = 1 - Math.max(0, imp.life / imp.maxLife);
      const alpha = Math.pow(1 - progress, 1.3);
      const maxR = 32 + imp.intensity * 52;
      const r1 = 10 + progress * maxR;
      const r2 = 5 + progress * maxR * 0.64;

      // Bright brief granite-contact flash core & radial burst lines.
      if (progress < 0.5) {
        const flashAlpha = (1 - progress / 0.5) * 0.9 * imp.intensity;
        const flashR = 20 + imp.intensity * 18;
        const flashGrad = ctx.createRadialGradient(imp.x, imp.y, 1, imp.x, imp.y, flashR);
        flashGrad.addColorStop(0, `rgba(255, 254, 238, ${flashAlpha.toFixed(2)})`);
        flashGrad.addColorStop(0.5, `rgba(255, 214, 102, ${(flashAlpha * 0.65).toFixed(2)})`);
        flashGrad.addColorStop(1, 'rgba(255, 214, 102, 0)');
        ctx.fillStyle = flashGrad;
        ctx.beginPath();
        ctx.arc(imp.x, imp.y, flashR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp radial contact starburst streaks.
        ctx.strokeStyle = `rgba(255, 245, 200, ${(flashAlpha * 0.85).toFixed(2)})`;
        ctx.lineWidth = 1.8;
        for (let k = 0; k < 6; k++) {
          const ang = (k / 6) * Math.PI * 2 + 0.35;
          const inner = 7 + progress * 10;
          const outer = 16 + progress * 26 * imp.intensity;
          ctx.beginPath();
          ctx.moveTo(imp.x + Math.cos(ang) * inner, imp.y + Math.sin(ang) * inner);
          ctx.lineTo(imp.x + Math.cos(ang) * outer, imp.y + Math.sin(ang) * outer);
          ctx.stroke();
        }
      }

      // Outer shockwave ring.
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, r1, 0, Math.PI * 2);
      ctx.strokeStyle = imp.color || '#ffe599';
      ctx.globalAlpha = alpha * 0.95;
      ctx.lineWidth = Math.max(1.5, (1 - progress) * 4.8);
      ctx.stroke();

      // Inner crisp ice-white ripple ring.
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, r2, 0, Math.PI * 2);
      ctx.strokeStyle = '#ffffff';
      ctx.globalAlpha = alpha * 0.78;
      ctx.lineWidth = Math.max(1.1, (1 - progress) * 2.6);
      ctx.stroke();
    }
    ctx.restore();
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
      ctx.font = '900 17px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
      const padX = 14;
      const metrics = ctx.measureText(c.text);
      const w = metrics.width + padX * 2;
      const h = 30;
      const x = Math.max(w / 2 + 12, Math.min(SHEET.width - w / 2 - 12, c.x));
      const y = Math.max(SHEET.iceTop + 34, Math.min(SHEET.iceBottom - 20, c.y));

      ctx.fillStyle = 'rgba(12, 23, 36, 0.9)';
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
