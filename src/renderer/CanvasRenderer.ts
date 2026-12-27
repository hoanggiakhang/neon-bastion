import {
  ARENA_RADIUS,
  FORTRESS_RADIUS,
  ORB_ORBIT_RADIUS,
  ORB_RADIUS,
  SATELLITE_ORBIT_RADIUS,
  TURRET_DEFS,
} from '../data/config';
import type { GameEngine } from '../engine/GameEngine';
import type { EnemyEntity, TurretSlot } from '../types';

const WORLD_SPAN = 350;

export class CanvasRenderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private width = 360;
  private height = 360;
  private centerX = 180;
  private centerY = 180;
  private scale = 0.5;
  public selectedSlotIndex: number | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const context = canvas.getContext('2d');
    if (!context) {
      throw new Error('Could not acquire 2D canvas context');
    }
    this.ctx = context;
    this.resize();
  }

  public setSelectedSlot(index: number | null): void {
    this.selectedSlotIndex = index;
  }

  public resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(100, rect.width || this.canvas.clientWidth || 360);
    const cssH = Math.max(100, rect.height || this.canvas.clientHeight || 360);
    const dpr = Math.min(2, typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1);

    this.width = cssW;
    this.height = cssH;
    this.canvas.width = Math.round(cssW * dpr);
    this.canvas.height = Math.round(cssH * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.centerX = cssW / 2;
    this.centerY = cssH / 2;
    this.scale = Math.min(cssW, cssH) / (WORLD_SPAN * 2);
  }

  public screenToWorld(clientX: number, clientY: number): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const sx = clientX - rect.left;
    const sy = clientY - rect.top;
    return {
      x: (sx - this.centerX) / this.scale,
      y: (sy - this.centerY) / this.scale,
    };
  }

  public render(engine: GameEngine, timeSec = 0): void {
    const ctx = this.ctx;

    // Deep-space radial background
    const bg = ctx.createRadialGradient(
      this.centerX,
      this.centerY,
      12,
      this.centerX,
      this.centerY,
      Math.max(this.width, this.height) * 0.72,
    );
    bg.addColorStop(0, '#0b1938');
    bg.addColorStop(0.5, '#070e22');
    bg.addColorStop(1, '#04060f');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.width, this.height);

    ctx.save();
    ctx.translate(this.centerX, this.centerY);
    ctx.scale(this.scale, this.scale);

    this.drawArenaGrid(ctx, engine, timeSec);
    this.drawOrbitalBeams(ctx, engine);
    this.drawSelectedTurretRange(ctx, engine);
    this.drawTurretConduitsAndPads(ctx, engine, timeSec);
    this.drawOrbs(ctx, engine);
    this.drawFortress(ctx, engine, timeSec);
    this.drawEnemies(ctx, engine, timeSec);
    this.drawFocusReticle(ctx, engine, timeSec);
    this.drawLasers(ctx, engine);
    this.drawLightnings(ctx, engine);
    this.drawProjectiles(ctx, engine);
    this.drawShockwaves(ctx, engine);
    this.drawParticles(ctx, engine);
    this.drawFloatingTexts(ctx, engine);

    ctx.restore();
  }

  private drawArenaGrid(ctx: CanvasRenderingContext2D, engine: GameEngine, timeSec: number): void {
    // Subtle tactical grid crosshairs
    ctx.save();
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i < 6; i += 1) {
      const ang = (i * Math.PI) / 6;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * -ARENA_RADIUS, Math.sin(ang) * -ARENA_RADIUS);
      ctx.lineTo(Math.cos(ang) * ARENA_RADIUS, Math.sin(ang) * ARENA_RADIUS);
      ctx.stroke();
    }

    // Concentric radar rings
    const ringRadii = [SATELLITE_ORBIT_RADIUS, ORB_ORBIT_RADIUS, 220, ARENA_RADIUS];
    for (const r of ringRadii) {
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.strokeStyle =
        r === ARENA_RADIUS ? 'rgba(0, 229, 255, 0.28)' : 'rgba(56, 249, 215, 0.09)';
      ctx.lineWidth = r === ARENA_RADIUS ? 2 : 1;
      ctx.stroke();
    }

    // Boss alert outer pulse ring
    if (engine.bossAlertTimer > 0) {
      const pulse = 0.5 + 0.5 * Math.sin(timeSec * 12);
      ctx.beginPath();
      ctx.arc(0, 0, ARENA_RADIUS + 4, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 0, 110, ${0.35 + pulse * 0.5})`;
      ctx.lineWidth = 4;
      ctx.stroke();
    }

    // Subtle radar sweep
    const sweepAng = timeSec * 0.7;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, ARENA_RADIUS, sweepAng - 0.35, sweepAng);
    ctx.closePath();
    ctx.fillStyle = 'rgba(0, 229, 255, 0.035)';
    ctx.fill();

    // Fortress range indicator
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.arc(0, 0, Math.min(ARENA_RADIUS, engine.fortressStats.range), 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.22)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawOrbitalBeams(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    if (engine.skills.beam.activeRemaining <= 0) return;
    const ang = engine.beamAngle;
    const x1 = Math.cos(ang) * (ARENA_RADIUS + 20);
    const y1 = Math.sin(ang) * (ARENA_RADIUS + 20);
    const x2 = -x1;
    const y2 = -y1;

    ctx.save();
    ctx.lineCap = 'round';

    ctx.strokeStyle = 'rgba(255, 46, 196, 0.28)';
    ctx.lineWidth = 34;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 92, 214, 0.78)';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
    ctx.restore();
  }

  private drawSelectedTurretRange(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    if (this.selectedSlotIndex === null) return;
    const slot = engine.slots[this.selectedSlotIndex];
    if (!slot || !slot.turretType || slot.level <= 0) return;
    const def = TURRET_DEFS[slot.turretType];
    const stats = def.levels[Math.min(def.levels.length - 1, slot.level - 1)];

    ctx.save();
    ctx.beginPath();
    ctx.arc(slot.x, slot.y, stats.range, 0, Math.PI * 2);
    ctx.fillStyle = `${def.color}12`;
    ctx.fill();
    ctx.setLineDash([5, 5]);
    ctx.strokeStyle = `${def.color}88`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawTurretConduitsAndPads(
    ctx: CanvasRenderingContext2D,
    engine: GameEngine,
    timeSec: number,
  ): void {
    for (const slot of engine.slots) {
      const isSelected = this.selectedSlotIndex === slot.index;
      const built = slot.turretType !== null;
      const color = built ? TURRET_DEFS[slot.turretType!].color : '#38f9d7';

      // Conduit line from fortress
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(slot.x, slot.y);
      ctx.strokeStyle = built ? `${color}38` : 'rgba(56, 249, 215, 0.14)';
      ctx.lineWidth = built ? 2 : 1;
      ctx.stroke();

      // Pad base
      ctx.beginPath();
      ctx.arc(slot.x, slot.y, isSelected ? 21 : 17, 0, Math.PI * 2);
      ctx.fillStyle = built ? '#0a162c' : 'rgba(10, 22, 44, 0.65)';
      ctx.fill();
      ctx.strokeStyle = isSelected ? '#ffd166' : built ? color : 'rgba(0, 229, 255, 0.42)';
      ctx.lineWidth = isSelected ? 2.8 : built ? 2 : 1.4;
      if (!built && !isSelected) ctx.setLineDash([4, 4]);
      ctx.stroke();
      ctx.setLineDash([]);

      if (isSelected) {
        const pulse = 1 + Math.sin(timeSec * 8) * 0.1;
        ctx.beginPath();
        ctx.arc(slot.x, slot.y, 24 * pulse, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255, 209, 102, 0.5)';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      if (!built) {
        // Subtle plus sign on empty slot
        ctx.strokeStyle = isSelected ? '#ffd166' : 'rgba(0, 229, 255, 0.55)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(slot.x - 5.5, slot.y);
        ctx.lineTo(slot.x + 5.5, slot.y);
        ctx.moveTo(slot.x, slot.y - 5.5);
        ctx.lineTo(slot.x, slot.y + 5.5);
        ctx.stroke();
      } else {
        this.drawTurretGlyph(ctx, slot, engine);
      }

      ctx.restore();
    }
  }

  private drawTurretGlyph(ctx: CanvasRenderingContext2D, slot: TurretSlot, engine: GameEngine): void {
    const type = slot.turretType!;
    const color = TURRET_DEFS[type].color;

    let aimAngle = slot.angle;
    if (slot.targetId !== null) {
      const target = engine.enemies.find((e) => e.id === slot.targetId);
      if (target) aimAngle = Math.atan2(target.y - slot.y, target.x - slot.x);
    }

    ctx.save();
    ctx.translate(slot.x, slot.y);
    ctx.rotate(aimAngle);
    ctx.strokeStyle = color;
    ctx.fillStyle = `${color}38`;
    ctx.lineWidth = 2;

    if (type === 'pulse') {
      // Twin rapid barrels
      ctx.beginPath();
      ctx.rect(-7, -7, 14, 14);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fillRect(5, -5, 10, 3);
      ctx.fillRect(5, 2, 10, 3);
    } else if (type === 'laser') {
      // Prism triangle emitter
      ctx.beginPath();
      ctx.moveTo(13, 0);
      ctx.lineTo(-8, -9);
      ctx.lineTo(-5, 0);
      ctx.lineTo(-8, 9);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    } else if (type === 'missile') {
      // Heavy rocket pod
      ctx.beginPath();
      ctx.rect(-9, -8, 16, 16);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd166';
      ctx.beginPath();
      ctx.moveTo(14, -4);
      ctx.lineTo(7, -7);
      ctx.lineTo(7, -1);
      ctx.closePath();
      ctx.moveTo(14, 4);
      ctx.lineTo(7, 1);
      ctx.lineTo(7, 7);
      ctx.closePath();
      ctx.fill();
    } else if (type === 'cryo') {
      // Frost hex dish
      this.tracePolygon(ctx, 6, 10);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 3; i += 1) {
        const a = (i * Math.PI) / 3;
        ctx.moveTo(Math.cos(a) * -7, Math.sin(a) * -7);
        ctx.lineTo(Math.cos(a) * 7, Math.sin(a) * 7);
      }
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      // Tesla coil spire
      ctx.beginPath();
      ctx.arc(0, 0, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, 4, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
    }

    ctx.restore();

    // Level pips (1..5)
    const pipCount = slot.level;
    const spacing = 5.5;
    const startX = slot.x - ((pipCount - 1) * spacing) / 2;
    const pipY = slot.y + 22;
    for (let i = 0; i < pipCount; i += 1) {
      ctx.beginPath();
      ctx.arc(startX + i * spacing, pipY, 2, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
    }
  }

  private drawOrbs(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (let i = 0; i < engine.orbAngles.length; i += 1) {
      const ang = engine.orbAngles[i];
      const color = i % 2 === 0 ? '#00f5d4' : '#ff2ec4';

      // Glowing trail arc
      ctx.save();
      ctx.beginPath();
      ctx.arc(0, 0, ORB_ORBIT_RADIUS, ang - 0.36, ang);
      ctx.strokeStyle = i % 2 === 0 ? 'rgba(0, 245, 212, 0.38)' : 'rgba(255, 46, 196, 0.38)';
      ctx.lineWidth = 4;
      ctx.lineCap = 'round';
      ctx.stroke();

      const ox = Math.cos(ang) * ORB_ORBIT_RADIUS;
      const oy = Math.sin(ang) * ORB_ORBIT_RADIUS;
      const grad = ctx.createRadialGradient(ox, oy, 1, ox, oy, ORB_RADIUS * 2.1);
      grad.addColorStop(0, '#ffffff');
      grad.addColorStop(0.35, color);
      grad.addColorStop(1, 'rgba(0, 245, 212, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(ox, oy, ORB_RADIUS * 2.1, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFortress(ctx: CanvasRenderingContext2D, engine: GameEngine, timeSec: number): void {
    const overdrive = engine.skills.overdrive.activeRemaining > 0;
    const hpRatio = Math.max(0, Math.min(1, engine.hp / Math.max(1, engine.maxHp)));
    const hpColor = hpRatio > 0.55 ? '#00f5d4' : hpRatio > 0.25 ? '#ffd166' : '#ff4d6d';

    ctx.save();

    // Overdrive golden reactor glow
    if (overdrive) {
      const pulse = 1 + Math.sin(timeSec * 14) * 0.1;
      const aura = ctx.createRadialGradient(0, 0, FORTRESS_RADIUS * 0.4, 0, 0, FORTRESS_RADIUS * 2.6 * pulse);
      aura.addColorStop(0, 'rgba(255, 209, 102, 0.5)');
      aura.addColorStop(0.6, 'rgba(255, 140, 46, 0.18)');
      aura.addColorStop(1, 'rgba(255, 140, 46, 0)');
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(0, 0, FORTRESS_RADIUS * 2.6 * pulse, 0, Math.PI * 2);
      ctx.fill();
    }

    // Outer HP arc gauge
    ctx.beginPath();
    ctx.arc(0, 0, FORTRESS_RADIUS + 10, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.lineWidth = 4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, FORTRESS_RADIUS + 10, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
    ctx.strokeStyle = hpColor;
    ctx.lineWidth = 4;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Outer hexagonal bastion shell
    ctx.rotate(engine.fortressRotation * 0.25);
    this.tracePolygon(ctx, 6, FORTRESS_RADIUS);
    ctx.fillStyle = '#091a33';
    ctx.fill();
    ctx.strokeStyle = overdrive ? '#ffd166' : '#00e5ff';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Rotating inner energy core
    ctx.rotate(-engine.fortressRotation * 1.45);
    this.tracePolygon(ctx, 6, FORTRESS_RADIUS * 0.56);
    ctx.fillStyle = overdrive ? 'rgba(255, 209, 102, 0.25)' : 'rgba(0, 229, 255, 0.22)';
    ctx.fill();
    ctx.strokeStyle = overdrive ? '#fff3b0' : '#38f9d7';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 6.5, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();

    ctx.restore();
  }

  private drawEnemies(ctx: CanvasRenderingContext2D, engine: GameEngine, timeSec: number): void {
    for (const enemy of engine.enemies) {
      this.drawEnemy(ctx, enemy, timeSec);
    }
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, enemy: EnemyEntity, timeSec: number): void {
    const faceAngle = Math.atan2(-enemy.y, -enemy.x);
    const fillCol = enemy.hitFlash > 0 ? '#ffffff' : `${enemy.color}36`;
    const strokeCol = enemy.hitFlash > 0 ? '#ffffff' : enemy.color;

    ctx.save();
    ctx.translate(enemy.x, enemy.y);

    // Slow frost aura
    if (enemy.slowTimer > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius + 5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(92, 225, 255, 0.72)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    }

    // Stun indicator
    if (enemy.stunTimer > 0) {
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius + 8, timeSec * 8, timeSec * 8 + Math.PI * 1.1);
      ctx.strokeStyle = '#38f9d7';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Outer energy shield ring
    if (enemy.shield > 0 && enemy.maxShield > 0) {
      const shRatio = enemy.shield / enemy.maxShield;
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius + 5.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(58, 134, 255, 0.25)';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius + 5.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * shRatio);
      ctx.strokeStyle = '#4cc9f0';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    ctx.save();
    ctx.fillStyle = fillCol;
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = enemy.type === 'boss' ? 3 : 2;

    if (enemy.type === 'basic' || enemy.type === 'mini_shard') {
      ctx.rotate(faceAngle);
      ctx.beginPath();
      ctx.moveTo(enemy.radius, 0);
      ctx.lineTo(-enemy.radius * 0.8, -enemy.radius * 0.78);
      ctx.lineTo(-enemy.radius * 0.8, enemy.radius * 0.78);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (enemy.type === 'fast') {
      ctx.rotate(faceAngle);
      ctx.beginPath();
      ctx.moveTo(enemy.radius * 1.2, 0);
      ctx.lineTo(0, -enemy.radius * 0.72);
      ctx.lineTo(-enemy.radius, 0);
      ctx.lineTo(0, enemy.radius * 0.72);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    } else if (enemy.type === 'tank') {
      ctx.rotate(timeSec * 0.6 + enemy.id);
      ctx.beginPath();
      ctx.rect(-enemy.radius * 0.82, -enemy.radius * 0.82, enemy.radius * 1.64, enemy.radius * 1.64);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.rect(-enemy.radius * 0.42, -enemy.radius * 0.42, enemy.radius * 0.84, enemy.radius * 0.84);
      ctx.stroke();
    } else if (enemy.type === 'ranged') {
      ctx.rotate(faceAngle);
      this.tracePolygon(ctx, 6, enemy.radius);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius * 0.35, 0, Math.PI * 2);
      ctx.fillStyle = strokeCol;
      ctx.fill();
    } else if (enemy.type === 'splitter') {
      ctx.rotate(-timeSec * 0.9 + enemy.id);
      this.tracePolygon(ctx, 5, enemy.radius);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      for (let i = 0; i < 3; i += 1) {
        const a = (i * Math.PI * 2) / 3;
        ctx.moveTo(0, 0);
        ctx.lineTo(Math.cos(a) * enemy.radius * 0.85, Math.sin(a) * enemy.radius * 0.85);
      }
      ctx.stroke();
    } else if (enemy.type === 'shielded') {
      this.tracePolygon(ctx, 6, enemy.radius);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius * 0.45, 0, Math.PI * 2);
      ctx.strokeStyle = '#90e0ef';
      ctx.stroke();
    } else if (enemy.type === 'boss') {
      // Multi-ring Octagon Dreadnought
      ctx.rotate(timeSec * 0.45);
      this.tracePolygon(ctx, 8, enemy.radius);
      ctx.fill();
      ctx.stroke();
      ctx.rotate(-timeSec * 1.1);
      this.tracePolygon(ctx, 8, enemy.radius * 0.64);
      ctx.strokeStyle = '#ffd166';
      ctx.lineWidth = 2.2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, enemy.radius * 0.28, 0, Math.PI * 2);
      ctx.fillStyle = '#ff006e';
      ctx.fill();
    }
    ctx.restore();

    // HP bar (always visible for boss, visible when damaged for others)
    if (enemy.type === 'boss' || enemy.hp < enemy.maxHp) {
      const barW = enemy.type === 'boss' ? 46 : Math.max(16, enemy.radius * 1.8);
      const barH = enemy.type === 'boss' ? 5 : 3;
      const yOff = -enemy.radius - (enemy.shield > 0 ? 11 : 7);
      const ratio = Math.max(0, Math.min(1, enemy.hp / Math.max(1, enemy.maxHp)));

      ctx.fillStyle = 'rgba(0, 0, 0, 0.65)';
      ctx.fillRect(-barW / 2, yOff, barW, barH);
      ctx.fillStyle = enemy.type === 'boss' ? '#ff006e' : ratio > 0.5 ? '#52f29c' : '#ffbe0b';
      ctx.fillRect(-barW / 2, yOff, barW * ratio, barH);
    }

    ctx.restore();
  }

  private drawFocusReticle(ctx: CanvasRenderingContext2D, engine: GameEngine, timeSec: number): void {
    if (engine.focusEnemyId === null) return;
    const target = engine.enemies.find((e) => e.id === engine.focusEnemyId);
    if (!target) return;

    const r = target.radius + 9 + Math.sin(timeSec * 10) * 1.8;
    ctx.save();
    ctx.translate(target.x, target.y);
    ctx.rotate(timeSec * 2.2);
    ctx.strokeStyle = '#ffd166';
    ctx.lineWidth = 2.2;

    for (let i = 0; i < 4; i += 1) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.arc(0, 0, r, a + 0.25, a + 1.0);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawLasers(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const l of engine.lasers) {
      const alpha = Math.max(0, l.life / l.maxLife);
      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = l.color;
      ctx.lineWidth = l.width * 2.6;
      ctx.beginPath();
      ctx.moveTo(l.x1, l.y1);
      ctx.lineTo(l.x2, l.y2);
      ctx.stroke();

      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.2, l.width * 0.65);
      ctx.beginPath();
      ctx.moveTo(l.x1, l.y1);
      ctx.lineTo(l.x2, l.y2);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawLightnings(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const arc of engine.lightnings) {
      if (arc.points.length < 2) continue;
      const alpha = Math.max(0, arc.life / arc.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      ctx.strokeStyle = arc.color;
      ctx.lineWidth = 4.2;
      this.traceJaggedPath(ctx, arc.points);
      ctx.stroke();

      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      this.traceJaggedPath(ctx, arc.points);
      ctx.stroke();
      ctx.restore();
    }
  }

  private traceJaggedPath(
    ctx: CanvasRenderingContext2D,
    points: Array<{ x: number; y: number }>,
  ): void {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i += 1) {
      const prev = points[i - 1];
      const curr = points[i];
      const midX = (prev.x + curr.x) / 2 + (Math.random() - 0.5) * 14;
      const midY = (prev.y + curr.y) / 2 + (Math.random() - 0.5) * 14;
      ctx.lineTo(midX, midY);
      ctx.lineTo(curr.x, curr.y);
    }
  }

  private drawProjectiles(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const p of engine.projectiles) {
      ctx.save();
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = p.fromEnemy ? '#ffb3c6' : '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();

      if (p.homingTargetId !== null) {
        const ang = Math.atan2(p.vy, p.vx);
        ctx.strokeStyle = '#ffd166';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - Math.cos(ang) * 11, p.y - Math.sin(ang) * 11);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  private drawShockwaves(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const s of engine.shockwaves) {
      const alpha = Math.max(0, s.life / s.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha * 0.85;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.radius, 0, Math.PI * 2);
      ctx.strokeStyle = s.color;
      ctx.lineWidth = s.lineWidth;
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const p of engine.particles) {
      const alpha = Math.max(0, p.life / p.maxLife);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const ft of engine.floatingTexts) {
      const alpha = Math.max(0, ft.life / ft.maxLife);
      ctx.globalAlpha = alpha;
      ctx.font = ft.isCrit
        ? '700 13px "Segoe UI", system-ui, sans-serif'
        : '600 10.5px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = ft.color;
      ctx.fillText(ft.text, ft.x, ft.y);
    }
    ctx.restore();
  }

  private tracePolygon(ctx: CanvasRenderingContext2D, sides: number, radius: number): void {
    ctx.beginPath();
    for (let i = 0; i < sides; i += 1) {
      const ang = -Math.PI / 2 + (i * Math.PI * 2) / sides;
      const x = Math.cos(ang) * radius;
      const y = Math.sin(ang) * radius;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
}
