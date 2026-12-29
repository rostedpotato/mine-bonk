import type { DamagePopupEvent, InteractableKind, ShrineType, Vec3 } from '../types';

export interface HudMinimapInteractable {
  x: number;
  z: number;
  kind: InteractableKind;
  used?: boolean;
  active?: boolean;
  shrineType?: ShrineType;
}

export interface HudMinimapEnemy {
  x: number;
  z: number;
  isElite?: boolean;
}

export interface HudMinimapBoss {
  x: number;
  y: number;
  z: number;
  alive: boolean;
}

export interface HudRenderState {
  active: boolean;
  time: number;
  playerPos: Vec3;
  playerYaw: number;
  playerHp: number;
  playerMaxHp: number;
  horizontalSpeed: number;
  baseMoveSpeed: number;
  isSliding: boolean;
  bhopChain: number;
  isPointerLocked: boolean;
  arenaRadius: number;
  enemies: readonly HudMinimapEnemy[];
  interactables: readonly HudMinimapInteractable[];
  boss: HudMinimapBoss | null;
  projectToScreen: (
    worldPos: Vec3,
    out: { x: number; y: number; visible: boolean },
  ) => void;
}

interface PopupSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  driftX: number;
  gravity: number;
  age: number;
  maxAge: number;
  text: string;
  isCrit: boolean;
  isHeal: boolean;
  isPlayerDamage: boolean;
  isLabel: boolean;
  color: string;
  rot: number;
  starPhase: number;
}

interface SpeedLineSeed {
  angle: number;
  baseInnerFrac: number;
  lengthFrac: number;
  width: number;
  phase: number;
  freq: number;
  warm: boolean;
}

interface SpeedMoteSeed {
  angle: number;
  baseFrac: number;
  travelSpeed: number;
  size: number;
  trailLen: number;
  phase: number;
  warm: boolean;
}

const MAX_POPUPS = 96;
const MINIMAP_WORLD_RADIUS = 72;
const SPEED_LINE_COUNT = 44;
const SPEED_MOTE_COUNT = 24;
const CRIT_SPARK_COUNT = 8;

function numToHex(color?: number): string | null {
  if (color === undefined || !Number.isFinite(color)) return null;
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}

function springPop(t: number): number {
  // t goes 0 -> 1 over pop duration; returns scale centered around 1.0 with crisp overshoot
  if (t <= 0 || t >= 1) return 1;
  const decay = Math.exp(-t * 5.2);
  return 1 + Math.sin(t * Math.PI * 3.1) * 0.34 * decay;
}

/**
 * 2D DPR-scaled HUD canvas overlay handling floating damage popups, radial
 * anime speed lines, circular minimap with radar sweep, off-screen Boss/Portal
 * compass indicator, segmented speedometer + B-Hop/Slide badges, vignettes,
 * and pointer-lock crosshair dot.
 */
export class HudCanvas {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D | null;
  private width = 1280;
  private height = 720;
  private dpr = 1;

  // Pre-allocated zero-GC popup pool
  private readonly popups: PopupSlot[];
  private popupCursor = 0;

  // Pre-allocated deterministic speed-line & pixel speed-mote seeds (zero per-frame GC)
  private readonly speedLines: SpeedLineSeed[];
  private readonly speedMotes: SpeedMoteSeed[];

  // Reusable projection buffer
  private readonly screenPt = { x: 0, y: 0, visible: false };
  private readonly tempVec: Vec3 = { x: 0, y: 0, z: 0 };

  // Animated state
  private hitFlash = 0;
  private displayedSpeed = 0;
  private peakSpeed = 0;
  private peakSpeedHoldTimer = 0;
  private speedLineAlpha = 0;
  private lastBhopChain = 0;
  private bhopPopTimer = 0;
  private lastIsSliding = false;
  private slidePopTimer = 0;
  private resizeBound: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.popups = new Array<PopupSlot>(MAX_POPUPS);
    for (let i = 0; i < MAX_POPUPS; i++) {
      this.popups[i] = {
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 3.0,
        vz: 0,
        driftX: 0,
        gravity: 8.8,
        age: 0,
        maxAge: 0.75,
        text: '',
        isCrit: false,
        isHeal: false,
        isPlayerDamage: false,
        isLabel: false,
        color: '#ffffff',
        rot: 0,
        starPhase: 0,
      };
    }

    this.speedLines = new Array<SpeedLineSeed>(SPEED_LINE_COUNT);
    for (let i = 0; i < SPEED_LINE_COUNT; i++) {
      // Golden-ratio distribution around the full perimeter with subtle variance
      const angle = ((i / SPEED_LINE_COUNT) * Math.PI * 2) + Math.sin(i * 12.9898) * 0.08;
      const hash = Math.abs(Math.sin((i + 1) * 78.233) * 43758.5453) % 1;
      const hash2 = Math.abs(Math.sin((i + 1) * 39.425) * 19234.7123) % 1;
      this.speedLines[i] = {
        angle,
        baseInnerFrac: 0.6 + hash * 0.24,
        lengthFrac: 0.24 + hash2 * 0.22,
        width: 1.5 + hash * 3.0,
        phase: hash * Math.PI * 2 + hash2 * 6.0,
        freq: 18 + hash2 * 18,
        warm: i % 3 === 0,
      };
    }

    this.speedMotes = new Array<SpeedMoteSeed>(SPEED_MOTE_COUNT);
    for (let i = 0; i < SPEED_MOTE_COUNT; i++) {
      const h1 = Math.abs(Math.sin((i + 1) * 91.345) * 29431.7123) % 1;
      const h2 = Math.abs(Math.sin((i + 1) * 47.719) * 17329.5117) % 1;
      this.speedMotes[i] = {
        angle: ((i + 0.37) / SPEED_MOTE_COUNT) * Math.PI * 2 + (h1 - 0.5) * 0.14,
        baseFrac: 0.44 + h1 * 0.18,
        travelSpeed: 1.35 + h2 * 1.15,
        size: 3.0 + (h1 > 0.62 ? 2.0 : h2 > 0.5 ? 1.0 : 0),
        trailLen: 12 + h2 * 18,
        phase: h1 + h2,
        warm: i % 3 !== 1,
      };
    }

    this.resize();
    if (typeof window !== 'undefined') {
      this.resizeBound = () => this.resize();
      window.addEventListener('resize', this.resizeBound);
    }
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = parent ? parent.clientWidth : typeof window !== 'undefined' ? window.innerWidth : 1280;
    const h = parent ? parent.clientHeight : typeof window !== 'undefined' ? window.innerHeight : 720;
    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;

    this.width = Math.max(1, w);
    this.height = Math.max(1, h);
    this.dpr = dpr;

    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
  }

  clear(): void {
    for (let i = 0; i < MAX_POPUPS; i++) {
      this.popups[i].active = false;
    }
    this.hitFlash = 0;
    this.displayedSpeed = 0;
    this.peakSpeed = 0;
    this.peakSpeedHoldTimer = 0;
    this.speedLineAlpha = 0;
    this.lastBhopChain = 0;
    this.bhopPopTimer = 0;
    this.lastIsSliding = false;
    this.slidePopTimer = 0;
    if (this.ctx) {
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
  }

  triggerHitFlash(intensity = 1.0): void {
    this.hitFlash = Math.min(1.0, Math.max(this.hitFlash, intensity));
  }

  pushPopups(events: readonly DamagePopupEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const slot = this.popups[this.popupCursor];
      this.popupCursor = (this.popupCursor + 1) % MAX_POPUPS;

      const isHeal = Boolean(ev.isHeal);
      const isPlayerDamage = Boolean(ev.isPlayerDamage);
      const isLabel = Boolean(ev.label);
      const spread = isLabel ? 0.25 : 0.72;
      const sideSign = Math.random() < 0.5 ? -1 : 1;

      slot.active = true;
      slot.x = ev.pos.x + (Math.random() - 0.5) * spread;
      slot.y = ev.pos.y + (isHeal ? 0.85 : 0.65);
      slot.z = ev.pos.z + (Math.random() - 0.5) * spread;

      if (isHeal) {
        slot.vx = (Math.random() - 0.5) * 0.4;
        slot.vy = 2.6 + Math.random() * 0.4;
        slot.vz = (Math.random() - 0.5) * 0.4;
        slot.driftX = (Math.random() - 0.5) * 18;
        slot.gravity = 1.8;
        slot.rot = 0;
      } else if (isPlayerDamage) {
        slot.vx = sideSign * (0.9 + Math.random() * 0.7);
        slot.vy = 3.6 + Math.random() * 0.5;
        slot.vz = (Math.random() - 0.5) * 0.6;
        slot.driftX = sideSign * (24 + Math.random() * 18);
        slot.gravity = 11.2;
        slot.rot = sideSign * (0.08 + Math.random() * 0.08);
      } else if (ev.isCrit) {
        slot.vx = (Math.random() - 0.5) * 1.6;
        slot.vy = 4.65 + Math.random() * 0.65;
        slot.vz = (Math.random() - 0.5) * 1.6;
        slot.driftX = sideSign * (26 + Math.random() * 34);
        slot.gravity = 9.4;
        slot.rot = sideSign * (0.06 + Math.random() * 0.08);
      } else if (isLabel) {
        slot.vx = 0;
        slot.vy = 2.35;
        slot.vz = 0;
        slot.driftX = 0;
        slot.gravity = 1.4;
        slot.rot = 0;
      } else {
        slot.vx = (Math.random() - 0.5) * 1.2;
        slot.vy = 3.2 + Math.random() * 0.65;
        slot.vz = (Math.random() - 0.5) * 1.2;
        slot.driftX = sideSign * (18 + Math.random() * 28);
        slot.gravity = 8.9;
        slot.rot = (Math.random() - 0.5) * 0.09;
      }

      slot.age = 0;
      slot.maxAge = ev.isCrit ? 0.96 : isLabel ? 1.12 : isHeal ? 0.88 : isPlayerDamage ? 0.86 : 0.76;
      slot.isCrit = ev.isCrit;
      slot.isHeal = isHeal;
      slot.isPlayerDamage = isPlayerDamage;
      slot.isLabel = isLabel;
      slot.starPhase = Math.random() * Math.PI * 2;

      if (ev.label) {
        slot.text = ev.label;
      } else if (ev.isHeal) {
        slot.text = '+' + Math.round(ev.amount);
      } else if (ev.isPlayerDamage) {
        slot.text = '-' + Math.round(ev.amount);
      } else if (ev.isCrit) {
        slot.text = Math.round(ev.amount) + '!';
      } else {
        slot.text = String(Math.round(ev.amount));
      }

      const explicitColor = numToHex(ev.color);
      if (explicitColor) {
        slot.color = explicitColor;
      } else if (slot.isHeal) {
        slot.color = '#4aff95';
      } else if (slot.isPlayerDamage) {
        slot.color = '#ff4b5c';
      } else if (slot.isCrit) {
        slot.color = '#ffcf33';
      } else {
        slot.color = '#ffffff';
      }
    }
  }

  render(state: HudRenderState, dt: number): void {
    const ctx = this.ctx;
    if (!ctx) return;

    const safeDt = Number.isFinite(dt) ? Math.min(0.1, Math.max(0, dt)) : 0;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.width, this.height);

    if (this.hitFlash > 0) {
      this.hitFlash = Math.max(0, this.hitFlash - safeDt * 2.8);
    }

    if (!state.active) return;

    // Update b-hop pop timer
    if (state.bhopChain > this.lastBhopChain && state.bhopChain >= 1) {
      this.bhopPopTimer = 0.42;
    }
    this.lastBhopChain = state.bhopChain;
    if (this.bhopPopTimer > 0) {
      this.bhopPopTimer = Math.max(0, this.bhopPopTimer - safeDt);
    }

    // Update slide pop timer
    if (state.isSliding && !this.lastIsSliding) {
      this.slidePopTimer = 0.34;
    }
    this.lastIsSliding = state.isSliding;
    if (this.slidePopTimer > 0) {
      this.slidePopTimer = Math.max(0, this.slidePopTimer - safeDt);
    }

    // 1. Radial anime speed lines (behind popups & HUD widgets for maximum readability)
    this.renderSpeedLines(ctx, state, safeDt);

    // 2. Floating world-space popups with parabolic arcs
    this.renderPopups(ctx, state, safeDt);

    // 3. Vignettes (low HP & hit flash)
    this.renderVignettes(ctx, state);

    // 4. Pointer lock subtle crosshair dot
    if (state.isPointerLocked) {
      this.renderCrosshair(ctx);
    }

    // 5. Off-screen directional compass arrow (Boss or Boss Portal)
    this.renderCompassArrow(ctx, state);

    // 6. Top-right circular Minimap with radar sweep
    this.renderMinimap(ctx, state);

    // 7. Bottom-right segmented Speedometer + B-Hop & Slide indicators
    this.renderSpeedometer(ctx, state, safeDt);
  }

  private renderSpeedLines(ctx: CanvasRenderingContext2D, state: HudRenderState, dt: number): void {
    const base = Math.max(1, state.baseMoveSpeed);
    const speedRatio = state.horizontalSpeed / base;
    const isSurging = speedRatio > 1.32 || state.isSliding;

    let targetAlpha = 0;
    if (isSurging) {
      const over = Math.max(0, (speedRatio - 1.18) / 1.35);
      const slideFloor = state.isSliding ? 0.38 : 0;
      targetAlpha = Math.min(1, Math.max(slideFloor, over));
      if (state.bhopChain >= 3) {
        targetAlpha = Math.min(1, targetAlpha + 0.14);
      }
    }

    const lerpRate = targetAlpha > this.speedLineAlpha ? 9.0 : 6.0;
    this.speedLineAlpha += (targetAlpha - this.speedLineAlpha) * Math.min(1, dt * lerpRate);
    if (this.speedLineAlpha <= 0.015) return;

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const rx = this.width * 0.5;
    const ry = this.height * 0.5;
    const diag = Math.hypot(rx, ry);
    const intensity = this.speedLineAlpha;
    const activeCount = Math.min(SPEED_LINE_COUNT, Math.max(12, Math.round(14 + intensity * (SPEED_LINE_COUNT - 14))));
    const highSpeed = speedRatio > 1.85 || state.bhopChain >= 3;

    ctx.save();
    for (let i = 0; i < activeCount; i++) {
      const s = this.speedLines[i];
      const wave = 0.5 + 0.5 * Math.sin(state.time * s.freq + s.phase);
      // Slight angular flicker so lines feel dynamic & animated
      const angle = s.angle + Math.sin(state.time * 13 + s.phase) * 0.018;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);

      const innerPull = (s.baseInnerFrac - intensity * 0.18 + wave * 0.09);
      const outerDist = diag * 1.15;
      const innerDist = Math.max(Math.min(rx, ry) * 0.52, diag * innerPull * 0.96);
      const tipLen = outerDist - innerDist;
      if (tipLen <= 12) continue;

      const xOuter = cx + cos * outerDist;
      const yOuter = cy + sin * outerDist;
      const xInner = cx + cos * (innerDist + (1 - s.lengthFrac) * tipLen * 0.18);
      const yInner = cy + sin * (innerDist + (1 - s.lengthFrac) * tipLen * 0.18);

      const perpX = -sin;
      const perpY = cos;
      const halfW = s.width * (0.55 + intensity * 0.95) * (0.7 + wave * 0.55);

      const alpha = (0.14 + 0.34 * intensity) * (0.45 + 0.55 * wave);
      if (highSpeed && s.warm) {
        ctx.fillStyle = state.bhopChain >= 5
          ? `hsla(${Math.round((state.time * 220 + i * 24) % 360)}, 95%, 72%, ${alpha.toFixed(3)})`
          : `rgba(255, 214, 92, ${alpha.toFixed(3)})`;
      } else if (state.isSliding && i % 2 === 0) {
        ctx.fillStyle = `rgba(92, 236, 255, ${alpha.toFixed(3)})`;
      } else {
        ctx.fillStyle = `rgba(244, 249, 255, ${alpha.toFixed(3)})`;
      }

      ctx.beginPath();
      ctx.moveTo(xOuter + perpX * halfW, yOuter + perpY * halfW);
      ctx.lineTo(xInner, yInner);
      ctx.lineTo(xOuter - perpX * halfW, yOuter - perpY * halfW);
      ctx.closePath();
      ctx.fill();
    }

    // Subtle square pixel speed-mote streaks flying outward during fast slides / B-hops
    if (intensity > 0.08) {
      const moteCount = Math.min(SPEED_MOTE_COUNT, Math.max(8, Math.round(8 + intensity * (SPEED_MOTE_COUNT - 8))));
      const minHalf = Math.min(rx, ry);
      for (let i = 0; i < moteCount; i++) {
        const m = this.speedMotes[i];
        const progress = (state.time * m.travelSpeed + m.phase) % 1;
        const fade = progress < 0.16 ? progress / 0.16 : progress > 0.78 ? (1 - progress) / 0.22 : 1;
        const moteAlpha = fade * (0.22 + 0.34 * intensity);
        if (moteAlpha <= 0.02) continue;

        const cos = Math.cos(m.angle);
        const sin = Math.sin(m.angle);
        const dist = minHalf * m.baseFrac + progress * (diag * 1.06 - minHalf * m.baseFrac);
        const mx = cx + cos * dist;
        const my = cy + sin * dist;

        let colorRgb: string;
        if (state.bhopChain >= 5 && m.warm) {
          const hue = Math.round((state.time * 220 + i * 32) % 360);
          colorRgb = `hsl(${hue}, 96%, 74%)`;
        } else if (highSpeed && m.warm) {
          colorRgb = i % 2 === 0 ? '#ffd85c' : '#fff0a8';
        } else if (state.isSliding && i % 2 === 0) {
          colorRgb = '#66f2ff';
        } else {
          colorRgb = '#f7f1de';
        }

        // Stepped crisp pixel trail squares behind head
        const trailDist = m.trailLen * (0.65 + intensity * 0.75);
        for (let step = 2; step >= 1; step--) {
          const back = step * (trailDist * 0.42);
          const ts = Math.max(2, Math.round(m.size * (1 - step * 0.22)));
          ctx.globalAlpha = moteAlpha * (step === 1 ? 0.52 : 0.26);
          ctx.fillStyle = colorRgb;
          ctx.fillRect(Math.round(mx - cos * back - ts * 0.5), Math.round(my - sin * back - ts * 0.5), ts, ts);
        }

        // Crisp square / diamond pixel mote head
        const hs = Math.round(m.size);
        ctx.save();
        ctx.globalAlpha = moteAlpha;
        ctx.translate(mx, my);
        ctx.rotate(i % 2 === 0 ? Math.PI * 0.25 : 0);
        ctx.fillStyle = '#09080d';
        ctx.fillRect(-hs * 0.5 - 1, -hs * 0.5 - 1, hs + 2, hs + 2);
        ctx.fillStyle = colorRgb;
        ctx.fillRect(-hs * 0.5, -hs * 0.5, hs, hs);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    // Subtle crisp peripheral speed vignette tint
    const edgeGrad = ctx.createRadialGradient(cx, cy, diag * 0.54, cx, cy, diag * 1.02);
    edgeGrad.addColorStop(0, 'rgba(56, 226, 255, 0)');
    edgeGrad.addColorStop(
      1,
      highSpeed
        ? `rgba(255, 194, 62, ${(intensity * 0.12).toFixed(3)})`
        : `rgba(56, 226, 255, ${(intensity * 0.1).toFixed(3)})`,
    );
    ctx.fillStyle = edgeGrad;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.restore();
  }

  private renderPopups(ctx: CanvasRenderingContext2D, state: HudRenderState, dt: number): void {
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const temp = this.tempVec;
    const pt = this.screenPt;

    for (let i = 0; i < MAX_POPUPS; i++) {
      const p = this.popups[i];
      if (!p.active) continue;

      p.age += dt;
      if (p.age >= p.maxAge) {
        p.active = false;
        continue;
      }

      // World-space parabolic trajectory
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.y += p.vy * dt;
      p.vy -= p.gravity * dt;

      temp.x = p.x;
      temp.y = p.y;
      temp.z = p.z;
      state.projectToScreen(temp, pt);
      if (!pt.visible) continue;

      const t = p.age / p.maxAge;
      const sxArc = p.driftX * (t * 0.92 + Math.sin(t * Math.PI * 0.5) * 0.18);
      const syArc = p.isHeal
        ? -Math.sin(t * Math.PI * 0.5) * 26
        : (t * t * 34 - t * 30);
      const shakeX = p.isPlayerDamage && t < 0.22 ? Math.sin(p.age * 95) * (1 - t / 0.22) * 5.5 : 0;
      const sx = pt.x + sxArc + shakeX;
      const sy = pt.y + syArc;
      if (sx < -80 || sx > this.width + 80 || sy < -80 || sy > this.height + 80) continue;

      const alpha = t < 0.62 ? 1 : Math.max(0, 1 - (t - 0.62) / 0.38);

      // Punchy overshoot scale-in pop
      let popScale: number;
      if (p.isCrit) {
        popScale =
          t < 0.1
            ? 0.45 + (t / 0.1) * 1.08
            : t < 0.24
              ? 1.53 - ((t - 0.1) / 0.14) * 0.45
              : t < 0.42
                ? 1.08 - ((t - 0.24) / 0.18) * 0.08
                : 1.0 - (t - 0.42) * 0.14;
      } else if (p.isPlayerDamage) {
        popScale =
          t < 0.11
            ? 0.55 + (t / 0.11) * 0.85
            : t < 0.26
              ? 1.4 - ((t - 0.11) / 0.15) * 0.38
              : 1.02 - (t - 0.26) * 0.12;
      } else if (p.isHeal) {
        popScale = t < 0.16 ? 0.65 + (t / 0.16) * 0.58 : t < 0.32 ? 1.23 - ((t - 0.16) / 0.16) * 0.23 : 1.0;
      } else {
        popScale = t < 0.12 ? 0.6 + (t / 0.12) * 0.72 : t < 0.26 ? 1.32 - ((t - 0.12) / 0.14) * 0.32 : 1.0 - (t - 0.26) * 0.12;
      }

      ctx.globalAlpha = alpha;
      ctx.save();
      ctx.translate(sx, sy);
      ctx.rotate(p.rot * (1 - t * 0.4));
      ctx.scale(popScale, popScale);

      if (p.isCrit) {
        // Blocky twin-diamond pixel starburst halo behind CRIT!
        if (t < 0.52) {
          const burstT = t / 0.52;
          const burstAlpha = (1 - burstT) * 0.72;
          const sqSize = 16 + burstT * 18;
          ctx.save();
          ctx.globalAlpha = alpha * burstAlpha;
          ctx.rotate(p.starPhase * 0.35 + t * 0.55);
          ctx.fillStyle = '#ff9c1a';
          ctx.strokeStyle = '#1b0b00';
          ctx.lineWidth = 2;
          ctx.fillRect(-sqSize * 0.5, -sqSize * 0.5, sqSize, sqSize);
          ctx.strokeRect(-sqSize * 0.5, -sqSize * 0.5, sqSize, sqSize);

          ctx.rotate(Math.PI * 0.25);
          const innerSq = sqSize * 0.92;
          ctx.fillStyle = '#ffe05c';
          ctx.strokeStyle = '#fff6bd';
          ctx.lineWidth = 1.6;
          ctx.fillRect(-innerSq * 0.5, -innerSq * 0.5, innerSq, innerSq);
          ctx.strokeRect(-innerSq * 0.5, -innerSq * 0.5, innerSq, innerSq);
          ctx.restore();
        }

        // Crisp square golden pixel-spark burst squares radiating outward
        if (t < 0.78) {
          const sparkT = t / 0.78;
          const easeOut = 1 - (1 - sparkT) * (1 - sparkT);
          const sparkAlpha = sparkT < 0.45 ? 1 : Math.max(0, 1 - (sparkT - 0.45) / 0.55);
          for (let k = 0; k < CRIT_SPARK_COUNT; k++) {
            const isMajor = k % 2 === 0;
            const angle = (k / CRIT_SPARK_COUNT) * Math.PI * 2 + p.starPhase * 0.22;
            const reach = (isMajor ? 42 : 31) * easeOut + 9;
            const sxSpark = Math.cos(angle) * reach;
            const sySpark = Math.sin(angle) * reach - 4 * sparkT;
            const pxSize = (isMajor ? 7.5 : 5.5) * (1 - sparkT * 0.55);
            if (pxSize < 1.5) continue;

            ctx.save();
            ctx.globalAlpha = alpha * sparkAlpha;
            ctx.translate(sxSpark, sySpark);
            ctx.rotate(isMajor ? Math.PI * 0.25 + sparkT * 0.7 : sparkT * 0.5);
            ctx.fillStyle = '#1b0b00';
            ctx.fillRect(-pxSize * 0.5 - 1.2, -pxSize * 0.5 - 1.2, pxSize + 2.4, pxSize + 2.4);
            ctx.fillStyle = isMajor ? (k % 4 === 0 ? '#fff6b8' : '#ffd84d') : '#ff981c';
            ctx.fillRect(-pxSize * 0.5, -pxSize * 0.5, pxSize, pxSize);
            ctx.restore();
          }
        }

        // Crisp diamond impact flash frame on first frames
        if (t < 0.24) {
          const ringT = t / 0.24;
          const frameSz = 14 + ringT * 30;
          ctx.save();
          ctx.globalAlpha = alpha * (1 - ringT) * 0.78;
          ctx.rotate(Math.PI * 0.25);
          ctx.strokeStyle = '#fff5b8';
          ctx.lineWidth = 2.6 * (1 - ringT * 0.45);
          ctx.strokeRect(-frameSz * 0.5, -frameSz * 0.5, frameSz, frameSz);
          ctx.restore();
        }

        ctx.font = '900 11px "Trebuchet MS", "Arial Black", sans-serif';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#1b0b00';
        ctx.strokeText('CRIT!', 0, -18);
        ctx.fillStyle = '#ff8b1c';
        ctx.fillText('CRIT!', 0, -18);

        ctx.font = '900 24px ui-monospace, Menlo, Consolas, monospace';
        ctx.lineWidth = 5.5;
        ctx.strokeStyle = '#1b0b00';
        ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);
      } else if (p.isHeal) {
        ctx.shadowColor = 'rgba(74, 255, 149, 0.75)';
        ctx.shadowBlur = 10;
        ctx.font = '900 17px ui-monospace, Menlo, Consolas, monospace';
        ctx.lineWidth = 4.2;
        ctx.strokeStyle = '#042111';
        ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);
      } else if (p.isPlayerDamage) {
        ctx.shadowColor = 'rgba(255, 45, 70, 0.72)';
        ctx.shadowBlur = 10;
        ctx.font = '900 21px ui-monospace, Menlo, Consolas, monospace';
        ctx.lineWidth = 4.8;
        ctx.strokeStyle = '#240308';
        ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);
      } else {
        ctx.font = p.isLabel
          ? '900 15px "Trebuchet MS", "Arial Black", sans-serif'
          : '900 16px ui-monospace, Menlo, Consolas, monospace';
        ctx.lineWidth = 4;
        ctx.strokeStyle = '#090c14';
        ctx.strokeText(p.text, 0, 0);
        ctx.fillStyle = p.color;
        ctx.fillText(p.text, 0, 0);
      }

      ctx.restore();
    }

    ctx.restore();
  }

  private renderVignettes(ctx: CanvasRenderingContext2D, state: HudRenderState): void {
    const hpRatio = state.playerMaxHp > 0 ? state.playerHp / state.playerMaxHp : 1;
    const lowIntensity = hpRatio < 0.35 ? (1 - hpRatio / 0.35) * (0.35 + 0.2 * Math.sin(state.time * 7.5)) : 0;
    const flashIntensity = this.hitFlash * 0.45;
    const total = Math.min(0.75, lowIntensity + flashIntensity);
    if (total <= 0.01) return;

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const innerR = Math.min(this.width, this.height) * 0.28;
    const outerR = Math.hypot(cx, cy);
    const grad = ctx.createRadialGradient(cx, cy, innerR, cx, cy, outerR);
    grad.addColorStop(0, 'rgba(255, 25, 45, 0)');
    grad.addColorStop(1, `rgba(220, 18, 38, ${total.toFixed(3)})`);

    ctx.save();
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, this.width, this.height);
    ctx.restore();
  }

  private renderCrosshair(ctx: CanvasRenderingContext2D): void {
    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, 4.5, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.lineWidth = 3;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
    ctx.fill();
    ctx.restore();
  }

  private renderCompassArrow(ctx: CanvasRenderingContext2D, state: HudRenderState): void {
    let targetX = 0;
    let targetY = 0;
    let targetZ = 0;
    let isBoss = false;
    let hasTarget = false;

    if (state.boss && state.boss.alive) {
      targetX = state.boss.x;
      targetY = state.boss.y + 3.0;
      targetZ = state.boss.z;
      isBoss = true;
      hasTarget = true;
    } else {
      for (let i = 0; i < state.interactables.length; i++) {
        const it = state.interactables[i];
        if (it.kind === 'boss_portal' && !it.used) {
          targetX = it.x;
          targetY = state.playerPos.y + 2.5;
          targetZ = it.z;
          hasTarget = true;
          break;
        }
      }
    }
    if (!hasTarget) return;

    this.tempVec.x = targetX;
    this.tempVec.y = targetY;
    this.tempVec.z = targetZ;
    state.projectToScreen(this.tempVec, this.screenPt);

    const pad = 68;
    const onScreen =
      this.screenPt.visible &&
      this.screenPt.x > pad &&
      this.screenPt.x < this.width - pad &&
      this.screenPt.y > pad &&
      this.screenPt.y < this.height - pad;
    if (onScreen) return;

    // Direction angle in screen-relative frame (forward = -sin(yaw), -cos(yaw); right = cos(yaw), -sin(yaw))
    const dx = targetX - state.playerPos.x;
    const dz = targetZ - state.playerPos.z;
    const dist = Math.hypot(dx, dz);
    if (dist < 1) return;

    const fwdX = -Math.sin(state.playerYaw);
    const fwdZ = -Math.cos(state.playerYaw);
    const rightX = Math.cos(state.playerYaw);
    const rightZ = -Math.sin(state.playerYaw);

    const relRight = dx * rightX + dz * rightZ;
    const relFwd = dx * fwdX + dz * fwdZ;
    const angle = Math.atan2(-relFwd, relRight);

    const cx = this.width * 0.5;
    const cy = this.height * 0.5;
    const rx = Math.max(120, Math.min(this.width * 0.42, 340));
    const ry = Math.max(90, Math.min(this.height * 0.36, 220));
    const ax = cx + Math.cos(angle) * rx;
    const ay = cy + Math.sin(angle) * ry;

    const mainColor = isBoss ? '#ff3d52' : '#c468ff';
    const label = isBoss ? `BOSS ${Math.round(dist)}m` : `PORTAL ${Math.round(dist)}m`;

    ctx.save();
    ctx.translate(ax, ay);
    ctx.save();
    ctx.rotate(angle);
    ctx.beginPath();
    ctx.moveTo(16, 0);
    ctx.lineTo(-10, -10);
    ctx.lineTo(-5, 0);
    ctx.lineTo(-10, 10);
    ctx.closePath();
    ctx.fillStyle = mainColor;
    ctx.strokeStyle = '#070a12';
    ctx.lineWidth = 3;
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.font = '900 10px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#070a12';
    ctx.strokeText(label, 0, 15);
    ctx.fillStyle = isBoss ? '#ffabb3' : '#e6c2ff';
    ctx.fillText(label, 0, 15);
    ctx.restore();
  }

  private renderMinimap(ctx: CanvasRenderingContext2D, state: HudRenderState): void {
    const r = this.width < 720 ? 52 : 68;
    const cx = this.width - r - 18;
    const cy = r + 32;
    const worldScale = r / MINIMAP_WORLD_RADIUS;

    ctx.save();

    // Outer shadow + dark-slate dungeon radar backing
    ctx.beginPath();
    ctx.arc(cx, cy + 4, r + 4, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.62)';
    ctx.fill();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(14, 14, 21, 0.9)';
    ctx.fill();
    ctx.clip();

    // Subtle concentric grid rings & crosshairs (warm stone-slate tint)
    ctx.strokeStyle = 'rgba(164, 148, 126, 0.2)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.48, 0, Math.PI * 2);
    ctx.arc(cx, cy, r * 0.76, 0, Math.PI * 2);
    ctx.moveTo(cx - r, cy);
    ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Subtle rotating radar sweep cone (layered trailing wedge + crisp leading ray)
    const sweepAngle = state.time * 1.45;
    const sweepTrail = 0.85;
    const sweepSteps = 5;
    for (let s = 0; s < sweepSteps; s++) {
      const f0 = s / sweepSteps;
      const f1 = (s + 1) / sweepSteps;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.arc(cx, cy, r, sweepAngle - sweepTrail * (1 - f0), sweepAngle - sweepTrail * (1 - f1));
      ctx.closePath();
      ctx.fillStyle = `rgba(255, 206, 98, ${(0.014 + f1 * 0.03).toFixed(3)})`;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(sweepAngle) * r, cy + Math.sin(sweepAngle) * r);
    ctx.strokeStyle = 'rgba(255, 220, 124, 0.3)';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // Arena rim ring relative to player position
    ctx.beginPath();
    ctx.arc(
      cx - state.playerPos.x * worldScale,
      cy - state.playerPos.z * worldScale,
      state.arenaRadius * worldScale,
      0,
      Math.PI * 2,
    );
    ctx.strokeStyle = 'rgba(255, 198, 92, 0.35)';
    ctx.lineWidth = 2;
    ctx.stroke();

    // Player camera FOV cone (north-up map: forward = -sin(yaw), -cos(yaw))
    const fwdX = -Math.sin(state.playerYaw);
    const fwdZ = -Math.cos(state.playerYaw);
    const headingAngle = Math.atan2(fwdZ, fwdX);

    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, r * 0.55, headingAngle - 0.52, headingAngle + 0.52);
    ctx.closePath();
    ctx.fillStyle = 'rgba(255, 224, 110, 0.12)';
    ctx.fill();

    const maxDrawDist = r - 6;

    // 1. Interactables (Pots, Shrines, Chests, Microwave, Shady Guy, Moai)
    for (let i = 0; i < state.interactables.length; i++) {
      const it = state.interactables[i];
      if (it.used && it.kind !== 'microwave' && it.kind !== 'moai') continue;

      const dx = (it.x - state.playerPos.x) * worldScale;
      const dy = (it.z - state.playerPos.z) * worldScale;
      const d = Math.hypot(dx, dy);

      if (it.kind === 'boss_portal') continue; // drawn after enemies on perimeter
      if (d > maxDrawDist) continue;

      const px = cx + dx;
      const py = cy + dy;

      if (it.kind === 'pot') {
        ctx.fillStyle = '#4aa8ff';
        ctx.fillRect(px - 1.5, py - 1.5, 3, 3);
      } else if (it.kind === 'chest') {
        ctx.fillStyle = '#ffd13b';
        ctx.strokeStyle = '#070a12';
        ctx.lineWidth = 1.5;
        ctx.fillRect(px - 3.5, py - 3.5, 7, 7);
        ctx.strokeRect(px - 3.5, py - 3.5, 7, 7);
      } else if (it.kind === 'shrine') {
        ctx.fillStyle = it.shrineType === 'greed' ? '#ff5468' : it.shrineType === 'magnet' ? '#4a98ff' : '#3bf2d2';
        ctx.strokeStyle = '#070a12';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(px, py, 3.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (it.kind === 'microwave') {
        ctx.fillStyle = it.used ? '#476466' : '#2df2d6';
        ctx.strokeStyle = '#070a12';
        ctx.lineWidth = 1.5;
        ctx.fillRect(px - 3.8, py - 3.8, 7.6, 7.6);
        ctx.strokeRect(px - 3.8, py - 3.8, 7.6, 7.6);
        if (!it.used) {
          ctx.fillStyle = '#072421';
          ctx.fillRect(px - 2.2, py - 1.5, 3.2, 3);
        }
      } else if (it.kind === 'shady_guy') {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(Math.PI * 0.25);
        ctx.fillStyle = '#a8ff4a';
        ctx.strokeStyle = '#070a12';
        ctx.lineWidth = 1.6;
        ctx.fillRect(-3.8, -3.8, 7.6, 7.6);
        ctx.strokeRect(-3.8, -3.8, 7.6, 7.6);
        ctx.restore();
      } else if (it.kind === 'moai') {
        ctx.beginPath();
        ctx.arc(px, py, 4.8, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(7, 10, 18, 0.8)';
        ctx.fill();
        ctx.strokeStyle = it.used ? '#6e6352' : '#f5c57a';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(px, py, 2.3, 0, Math.PI * 2);
        ctx.fillStyle = it.used ? '#544c40' : '#f5c57a';
        ctx.fill();
      }
    }

    // 2. Enemies (normal red dots, elites larger magenta/gold)
    for (let i = 0; i < state.enemies.length; i++) {
      const e = state.enemies[i];
      const dx = (e.x - state.playerPos.x) * worldScale;
      const dy = (e.z - state.playerPos.z) * worldScale;
      if (dx * dx + dy * dy > maxDrawDist * maxDrawDist) continue;

      if (e.isElite) {
        ctx.fillStyle = '#e04cff';
        ctx.strokeStyle = '#ffda4d';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, 3.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else {
        ctx.fillStyle = '#ff4949';
        ctx.beginPath();
        ctx.arc(cx + dx, cy + dy, 2.0, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Boss Portal diamond (clamped to rim) — glowing pulsing beacon
    for (let i = 0; i < state.interactables.length; i++) {
      const it = state.interactables[i];
      if (it.kind !== 'boss_portal' || it.used) continue;
      let dx = (it.x - state.playerPos.x) * worldScale;
      let dy = (it.z - state.playerPos.z) * worldScale;
      const d = Math.hypot(dx, dy);
      if (d > maxDrawDist) {
        dx = (dx / d) * maxDrawDist;
        dy = (dy / d) * maxDrawDist;
      }
      const px = cx + dx;
      const py = cy + dy;
      const ping = (state.time * 1.4) % 1;
      const pulseScale = 1 + Math.sin(state.time * 6.5) * 0.14;

      // Expanding portal beacon ring
      ctx.save();
      ctx.beginPath();
      ctx.arc(px, py, 5 + ping * 12, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(202, 108, 255, ${((1 - ping) * 0.78).toFixed(3)})`;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      ctx.translate(px, py);
      ctx.rotate(Math.PI * 0.25);
      ctx.scale(pulseScale, pulseScale);
      ctx.shadowColor = 'rgba(200, 96, 255, 0.92)';
      ctx.shadowBlur = 11;
      ctx.fillStyle = '#c866ff';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.6;
      ctx.fillRect(-5, -5, 10, 10);
      ctx.strokeRect(-5, -5, 10, 10);

      // Inner bright core diamond
      ctx.shadowBlur = 0;
      ctx.fillStyle = '#f6e0ff';
      ctx.fillRect(-2.2, -2.2, 4.4, 4.4);
      ctx.restore();
    }

    // 4. Active Boss icon (clamped to rim, pulsing crimson ring + ping wave)
    if (state.boss && state.boss.alive) {
      let dx = (state.boss.x - state.playerPos.x) * worldScale;
      let dy = (state.boss.z - state.playerPos.z) * worldScale;
      const d = Math.hypot(dx, dy);
      if (d > maxDrawDist) {
        dx = (dx / d) * maxDrawDist;
        dy = (dy / d) * maxDrawDist;
      }
      const px = cx + dx;
      const py = cy + dy;
      const ping = (state.time * 1.6) % 1;
      ctx.beginPath();
      ctx.arc(px, py, 6 + ping * 14, 0, Math.PI * 2);
      ctx.strokeStyle = `rgba(255, 58, 78, ${((1 - ping) * 0.72).toFixed(3)})`;
      ctx.lineWidth = 1.8;
      ctx.stroke();

      const pulse = 6.5 + Math.sin(state.time * 8) * 1.4;
      ctx.save();
      ctx.shadowColor = 'rgba(255, 42, 68, 0.85)';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(px, py, pulse, 0, Math.PI * 2);
      ctx.fillStyle = '#ff2640';
      ctx.strokeStyle = '#ffde59';
      ctx.lineWidth = 2;
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 5. Player heading arrow
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(headingAngle);
    ctx.beginPath();
    ctx.moveTo(7.5, 0);
    ctx.lineTo(-5, -4.5);
    ctx.lineTo(-2.5, 0);
    ctx.lineTo(-5, 4.5);
    ctx.closePath();
    ctx.fillStyle = '#fff9d6';
    ctx.strokeStyle = '#070a12';
    ctx.lineWidth = 2;
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    ctx.restore();

    // Crisp gilded dungeon bezel: dark iron outer ring, stepped torchlight-gold bevel, cardinal notches & N crest
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r + 2, 0, Math.PI * 2);
    ctx.strokeStyle = '#07060a';
    ctx.lineWidth = 8.5;
    ctx.stroke();

    // Beveled dark-slate backing ring
    ctx.beginPath();
    ctx.arc(cx, cy, r + 1.4, 0, Math.PI * 2);
    ctx.strokeStyle = '#2d2834';
    ctx.lineWidth = 5;
    ctx.stroke();

    // Torchlight-gold metallic main rim gradient
    const bezelGrad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
    bezelGrad.addColorStop(0, '#f7d372');
    bezelGrad.addColorStop(0.32, '#c78f2e');
    bezelGrad.addColorStop(0.68, '#8a5d1c');
    bezelGrad.addColorStop(1, '#d9a441');
    ctx.beginPath();
    ctx.arc(cx, cy, r + 0.6, 0, Math.PI * 2);
    ctx.strokeStyle = bezelGrad;
    ctx.lineWidth = 2.8;
    ctx.stroke();

    // Recessed inner groove + subtle warm gold inner edge highlight
    ctx.beginPath();
    ctx.arc(cx, cy, r - 1.2, 0, Math.PI * 2);
    ctx.strokeStyle = '#09080c';
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, r - 2.3, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255, 222, 128, 0.34)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // 12 bezel marks: chunky gilded cardinal bevel notches (E/S/W) + crisp minor brass ticks
    for (let i = 0; i < 12; i++) {
      if (i === 9) continue; // top covered by N crest
      const a = (i / 12) * Math.PI * 2;
      const isCardinal = i % 3 === 0;
      if (isCardinal) {
        ctx.save();
        ctx.translate(cx + Math.cos(a) * (r + 0.4), cy + Math.sin(a) * (r + 0.4));
        ctx.rotate(a);
        ctx.fillStyle = '#07060a';
        ctx.fillRect(-5.5, -4, 9.5, 8);
        ctx.fillStyle = '#d49a34';
        ctx.fillRect(-4.3, -2.8, 7.1, 5.6);
        ctx.fillStyle = '#ffe899';
        ctx.fillRect(-3.4, -2.0, 2.6, 4.0);
        ctx.restore();
      } else {
        const inner = r - 3.6;
        const outer = r + 1.4;
        ctx.beginPath();
        ctx.moveTo(cx + Math.cos(a) * inner, cy + Math.sin(a) * inner);
        ctx.lineTo(cx + Math.cos(a) * outer, cy + Math.sin(a) * outer);
        ctx.strokeStyle = 'rgba(224, 178, 86, 0.56)';
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
    }

    // 4 tiny gilded square corner rivets on the diagonal bezel (45° / 135° / 225° / 315°)
    for (let k = 0; k < 4; k++) {
      const a = Math.PI * 0.25 + k * Math.PI * 0.5;
      ctx.save();
      ctx.translate(cx + Math.cos(a) * (r + 0.8), cy + Math.sin(a) * (r + 0.8));
      ctx.rotate(Math.PI * 0.25);
      ctx.fillStyle = '#07060a';
      ctx.fillRect(-3, -3, 6, 6);
      ctx.fillStyle = '#ffd86b';
      ctx.fillRect(-1.8, -1.8, 3.6, 3.6);
      ctx.restore();
    }

    // Gilded dark-stone N compass crest (clears 22px top XP bar cleanly)
    ctx.font = '900 10px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#07060a';
    this.roundRect(ctx, cx - 10, cy - r - 8.5, 20, 15, 3.5);
    ctx.fill();
    ctx.fillStyle = '#1b1822';
    this.roundRect(ctx, cx - 8.5, cy - r - 7.2, 17, 12.4, 2.5);
    ctx.fill();
    ctx.strokeStyle = '#e6b249';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = '#ffe680';
    ctx.fillText('N', cx, cy - r - 0.8);
    ctx.restore();
  }

  private renderSpeedometer(ctx: CanvasRenderingContext2D, state: HudRenderState, dt: number): void {
    const smooth = Math.min(1, dt * 12);
    this.displayedSpeed += (state.horizontalSpeed - this.displayedSpeed) * smooth;

    // Update peak-speed marker tick (holds peak 1.8s then decays slowly)
    if (state.horizontalSpeed >= this.peakSpeed) {
      this.peakSpeed = state.horizontalSpeed;
      this.peakSpeedHoldTimer = 1.8;
    } else if (this.peakSpeedHoldTimer > 0) {
      this.peakSpeedHoldTimer = Math.max(0, this.peakSpeedHoldTimer - dt);
    } else {
      this.peakSpeed = Math.max(this.displayedSpeed, this.peakSpeed - dt * 5.2);
    }

    const barW = this.width < 720 ? 156 : 204;
    const barH = 16;
    const right = this.width - 18;
    const bottom = this.height - 20;
    const left = right - barW;
    const top = bottom - barH;

    const base = Math.max(1, state.baseMoveSpeed);
    const maxSpeed = base * 2.85;
    const ratio = Math.max(0, Math.min(1, this.displayedSpeed / maxSpeed));
    const peakRatio = Math.max(0, Math.min(1, this.peakSpeed / maxSpeed));
    const speedText = this.displayedSpeed.toFixed(1) + ' m/s';
    const isSurging = this.displayedSpeed > base * 1.32 || state.isSliding;

    ctx.save();

    // Dynamic badges above speedometer
    let badgeY = top - 30;
    if (state.bhopChain >= 1) {
      const popT = this.bhopPopTimer > 0 ? 1 - this.bhopPopTimer / 0.42 : 1;
      const idleBreath = state.bhopChain >= 3 ? 1 + Math.sin(state.time * 10) * 0.045 : 1;
      const pop = (this.bhopPopTimer > 0 ? springPop(popT) : 1) * idleBreath;
      const isRainbow = state.bhopChain >= 5;
      const isGoldAura = state.bhopChain >= 3;

      ctx.save();
      ctx.translate(right - 72, badgeY - 12);
      ctx.scale(pop, pop);
      if (isGoldAura) {
        ctx.rotate(Math.sin(state.time * 14) * (isRainbow ? 0.045 : 0.02));
      }

      const label = `B-HOP x${state.bhopChain}!`;
      ctx.font = '900 15px "Trebuchet MS", "Arial Black", sans-serif';
      const tw = ctx.measureText(label).width;
      const pw = tw + 24;

      // Golden / rainbow aura halo for x3+ chains
      if (isGoldAura) {
        const hue = isRainbow ? (state.time * 220) % 360 : 44;
        const auraGrad = ctx.createLinearGradient(-pw * 0.6, 0, pw * 0.6, 0);
        if (isRainbow) {
          auraGrad.addColorStop(0, `hsla(${hue.toFixed(0)}, 100%, 60%, 0.55)`);
          auraGrad.addColorStop(0.5, `hsla(${((hue + 110) % 360).toFixed(0)}, 100%, 65%, 0.55)`);
          auraGrad.addColorStop(1, `hsla(${((hue + 220) % 360).toFixed(0)}, 100%, 60%, 0.55)`);
        } else {
          auraGrad.addColorStop(0, 'rgba(255, 198, 42, 0.35)');
          auraGrad.addColorStop(0.5, 'rgba(255, 240, 128, 0.62)');
          auraGrad.addColorStop(1, 'rgba(255, 128, 28, 0.35)');
        }
        ctx.fillStyle = auraGrad;
        this.roundRect(ctx, -pw * 0.5 - 5, -18, pw + 10, 35, 11);
        ctx.fill();
      }

      const badgeFill = ctx.createLinearGradient(-pw * 0.5, -13, pw * 0.5, 12);
      if (isRainbow) {
        const h0 = (state.time * 220) % 360;
        badgeFill.addColorStop(0, `hsl(${h0.toFixed(0)}, 98%, 62%)`);
        badgeFill.addColorStop(0.5, `hsl(${((h0 + 95) % 360).toFixed(0)}, 98%, 65%)`);
        badgeFill.addColorStop(1, `hsl(${((h0 + 190) % 360).toFixed(0)}, 98%, 62%)`);
        ctx.shadowColor = `hsl(${((h0 + 40) % 360).toFixed(0)}, 100%, 60%)`;
        ctx.shadowBlur = 18;
      } else if (isGoldAura) {
        badgeFill.addColorStop(0, '#ffe86b');
        badgeFill.addColorStop(0.55, '#ffba26');
        badgeFill.addColorStop(1, '#ff731c');
        ctx.shadowColor = 'rgba(255, 200, 48, 0.92)';
        ctx.shadowBlur = 16;
      } else {
        badgeFill.addColorStop(0, '#ffd84d');
        badgeFill.addColorStop(1, '#ffa824');
        ctx.shadowColor = 'rgba(255, 198, 42, 0.58)';
        ctx.shadowBlur = 12;
      }

      ctx.fillStyle = badgeFill;
      ctx.strokeStyle = isGoldAura ? '#fff5c2' : '#070a12';
      ctx.lineWidth = isGoldAura ? 2.6 : 3;
      this.roundRect(ctx, -pw * 0.5, -13, pw, 25, 7);
      ctx.fill();
      ctx.stroke();

      // Dark outer comic ink rim
      if (isGoldAura) {
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#070a12';
        ctx.lineWidth = 2.2;
        this.roundRect(ctx, -pw * 0.5 - 1.5, -14.5, pw + 3, 28, 8);
        ctx.stroke();
      }

      ctx.shadowBlur = 0;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#190c00';
      ctx.fillText(label, 0, 0.5);
      ctx.restore();
      badgeY -= 36;
    }

    if (state.isSliding) {
      const slideT = this.slidePopTimer > 0 ? 1 - this.slidePopTimer / 0.34 : 1;
      const slideScale = this.slidePopTimer > 0 ? springPop(slideT) : 1 + Math.sin(state.time * 16) * 0.025;
      ctx.save();
      ctx.translate(right - 52, badgeY - 9);
      ctx.scale(slideScale, slideScale);
      ctx.transform(1, 0, -0.24, 1, 0, 0);

      ctx.shadowColor = 'rgba(56, 226, 255, 0.85)';
      ctx.shadowBlur = 14;
      const slideGrad = ctx.createLinearGradient(-46, -11, 46, 11);
      slideGrad.addColorStop(0, '#1ad4ff');
      slideGrad.addColorStop(0.55, '#68f4ff');
      slideGrad.addColorStop(1, '#36f5b8');
      ctx.fillStyle = slideGrad;
      ctx.strokeStyle = '#070a12';
      ctx.lineWidth = 3;
      this.roundRect(ctx, -46, -11, 92, 22, 6);
      ctx.fill();
      ctx.stroke();

      ctx.shadowBlur = 0;
      ctx.font = '900 12px "Trebuchet MS", "Arial Black", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#041a24';
      ctx.fillText('» SLIDE!', 0, 0.5);
      ctx.restore();
    }

    // Header label
    ctx.font = '900 11px "Trebuchet MS", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#070a12';
    ctx.strokeText('SPEED', left, top - 5);
    ctx.fillStyle = isSurging ? '#ffdc6b' : '#9db0d4';
    ctx.fillText('SPEED', left, top - 5);

    ctx.font = '900 15px ui-monospace, Menlo, Consolas, monospace';
    ctx.textAlign = 'right';
    ctx.strokeText(speedText, right, top - 4);
    ctx.fillStyle = ratio > 0.72 ? '#ffae33' : ratio > 0.48 ? '#6ef7a0' : '#f4f8ff';
    ctx.fillText(speedText, right, top - 4);

    // Surge glow behind bar track
    ctx.save();
    if (isSurging) {
      const surgeColor =
        state.bhopChain >= 5
          ? `hsla(${((state.time * 220) % 360).toFixed(0)}, 95%, 60%, 0.78)`
          : ratio > 0.72
            ? 'rgba(255, 168, 38, 0.72)'
            : 'rgba(56, 226, 255, 0.65)';
      ctx.shadowColor = surgeColor;
      ctx.shadowBlur = 14 + Math.sin(state.time * 12) * 4;
    }

    // Bar background
    ctx.fillStyle = 'rgba(10, 15, 27, 0.9)';
    ctx.strokeStyle = isSurging ? '#18243a' : '#070a12';
    ctx.lineWidth = 3.5;
    this.roundRect(ctx, left, top, barW, barH, 6);
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // Animated segmented fill bar
    const segments = 12;
    const innerX = left + 3;
    const innerY = top + 3;
    const innerW = barW - 6;
    const innerH = barH - 6;
    const gap = 2.5;
    const segW = (innerW - gap * (segments - 1)) / segments;

    const grad = ctx.createLinearGradient(innerX, 0, innerX + innerW, 0);
    grad.addColorStop(0, '#38e2ff');
    grad.addColorStop(0.42, '#42f593');
    grad.addColorStop(0.72, '#ffcf33');
    grad.addColorStop(1, '#ff4d2e');

    ctx.save();
    this.roundRect(ctx, innerX, innerY, innerW, innerH, 3.5);
    ctx.clip();

    const wavePos = ((state.time * 2.4) % 1.4) - 0.2;
    for (let i = 0; i < segments; i++) {
      const segStart = i / segments;
      const segEnd = (i + 1) / segments;
      const sx = innerX + i * (segW + gap);

      // Dim empty slot backing
      ctx.fillStyle = 'rgba(255, 255, 255, 0.06)';
      ctx.fillRect(sx, innerY, segW, innerH);

      if (ratio <= segStart) continue;
      const fillFrac = Math.min(1, (ratio - segStart) / (segEnd - segStart));
      ctx.fillStyle = grad;
      ctx.fillRect(sx, innerY, segW * fillFrac, innerH);

      // Specular top gloss
      ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.fillRect(sx, innerY, segW * fillFrac, innerH * 0.34);

      // Moving energy sheen pulse across lit segments when surging
      if (isSurging) {
        const dist = Math.abs(segStart + 0.5 / segments - wavePos);
        if (dist < 0.16) {
          const boost = (1 - dist / 0.16) * 0.52;
          ctx.fillStyle = `rgba(255, 255, 255, ${boost.toFixed(3)})`;
          ctx.fillRect(sx, innerY, segW * fillFrac, innerH);
        }
      }
    }
    ctx.restore();

    // Crisp outer border pass over rounded track
    ctx.strokeStyle = '#070a12';
    ctx.lineWidth = 3;
    this.roundRect(ctx, left, top, barW, barH, 6);
    ctx.stroke();

    // Subtle 1x base speed marker tick
    const baseTickX = left + (base / maxSpeed) * barW;
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(baseTickX, top - 1);
    ctx.lineTo(baseTickX, top + barH + 1);
    ctx.stroke();

    // Peak-speed marker tick (glowing diamond-capped tick when peak > base * 1.1)
    if (this.peakSpeed > base * 1.08 && peakRatio > ratio + 0.02) {
      const peakX = left + Math.max(4, Math.min(barW - 4, peakRatio * barW));
      ctx.save();
      ctx.shadowColor = 'rgba(255, 214, 72, 0.9)';
      ctx.shadowBlur = 7;
      ctx.strokeStyle = '#ffdf5e';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(peakX, top - 2);
      ctx.lineTo(peakX, top + barH + 2);
      ctx.stroke();

      ctx.fillStyle = '#fff5b8';
      ctx.beginPath();
      ctx.moveTo(peakX, top - 6);
      ctx.lineTo(peakX + 3.5, top - 2.5);
      ctx.lineTo(peakX, top + 1);
      ctx.lineTo(peakX - 3.5, top - 2.5);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  private roundRect(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    w: number,
    h: number,
    r: number,
  ): void {
    const cr = Math.min(r, w * 0.5, h * 0.5);
    ctx.beginPath();
    ctx.moveTo(x + cr, y);
    ctx.lineTo(x + w - cr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + cr);
    ctx.lineTo(x + w, y + h - cr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - cr, y + h);
    ctx.lineTo(x + cr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - cr);
    ctx.lineTo(x, y + cr);
    ctx.quadraticCurveTo(x, y, x + cr, y);
    ctx.closePath();
  }

  destroy(): void {
    if (this.resizeBound && typeof window !== 'undefined') {
      window.removeEventListener('resize', this.resizeBound);
      this.resizeBound = null;
    }
    this.clear();
  }
}
