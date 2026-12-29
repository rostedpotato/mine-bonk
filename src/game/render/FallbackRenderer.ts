import { BIOME_MAP } from '../data/biomes';
import { ENEMY_MAP } from '../data/enemies';
import type {
  BiomeConfig,
  BiomeId,
  BossState,
  CharacterId,
  EnemyEntity,
  HazardZone,
  InteractableEntity,
  PickupEntity,
  PlayerState,
  ProjectileEntity,
  Vec3,
  VfxEvent,
} from '../types';
import { RNG } from '../core/RNG';
import type {
  GameRenderer,
  MenuShowcaseState,
  RendererInstancedPoolsLike,
  RendererVfxLike,
  ScreenProjection,
  TerrainLike,
} from './GameRenderer';

const RETRO_SCALE = 0.55;
const BASE_FOV = 68;
const MAX_FOV = 84;
const CAMERA_DISTANCE = 10.5;
const TERRAIN_HALF_SPAN = 66;
const TERRAIN_STEP = 5.5;
const TERRAIN_STEPS = Math.floor((TERRAIN_HALF_SPAN * 2) / TERRAIN_STEP);
const TERRAIN_COLS = TERRAIN_STEPS + 1;
const TERRAIN_MAX_TRIS = TERRAIN_STEPS * TERRAIN_STEPS * 2;
const NEAR_CLIP_Z = 0.4;
const MAX_PARTICLES = 360;
const CLOUD_COUNT = 16;
const AMBIENT_MOTE_COUNT = 34;

interface RGB {
  r: number;
  g: number;
  b: number;
}

type PropKind =
  | 'tree'
  | 'ruin'
  | 'bush'
  | 'cactus'
  | 'pillar'
  | 'rock'
  | 'flower'
  | 'grass'
  | 'crystal'
  | 'tuft'
  | 'frost_pine'
  | 'ice_spire'
  | 'frost_pillar'
  | 'ice_shard';

interface FallbackProp {
  x: number;
  y: number;
  z: number;
  scale: number;
  kind: PropKind;
  phase: number;
  tint: number;
  variant: number;
}

interface CloudPuff {
  ox: number;
  oy: number;
  rx: number;
  ry: number;
}

interface SkyCloud {
  azimuth: number;
  elevation: number;
  distance: number;
  scale: number;
  speed: number;
  puffs: CloudPuff[];
}

interface AmbientMote {
  ox: number;
  oy: number;
  oz: number;
  phase: number;
  speed: number;
  size: number;
  tint: number;
}

type ParticleShape = 'square' | 'spark' | 'ember' | 'diamond';

interface FallbackParticle {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  gravity: number;
  size: number;
  age: number;
  duration: number;
  color: string;
  shape: ParticleShape;
  spin: number;
}

interface FallbackRing {
  active: boolean;
  x: number;
  y: number;
  z: number;
  startR: number;
  endR: number;
  age: number;
  duration: number;
  color: string;
  innerColor: string;
  telegraph: boolean;
  doubleRing: boolean;
}

interface FallbackBolt {
  active: boolean;
  x1: number;
  y1: number;
  z1: number;
  x2: number;
  y2: number;
  z2: number;
  age: number;
  duration: number;
  color: string;
  seed: number;
}

interface FallbackSlash {
  active: boolean;
  x: number;
  y: number;
  z: number;
  yaw: number;
  radius: number;
  age: number;
  duration: number;
  color: string;
  tilt: number;
}

interface FallbackBeam {
  active: boolean;
  x: number;
  y: number;
  z: number;
  endX: number;
  endY: number;
  endZ: number;
  width: number;
  age: number;
  duration: number;
  color: string;
}

interface TerrainTri {
  depth: number;
  count: number;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  x3: number;
  y3: number;
  color: string;
}

interface DrawCmd {
  depth: number;
  draw: (ctx: CanvasRenderingContext2D) => void;
}

function hexToRgb(hex: number): RGB {
  return {
    r: (hex >> 16) & 255,
    g: (hex >> 8) & 255,
    b: hex & 255,
  };
}

function rgbCss(r: number, g: number, b: number, a = 1): string {
  const cr = Math.max(0, Math.min(255, Math.round(r)));
  const cg = Math.max(0, Math.min(255, Math.round(g)));
  const cb = Math.max(0, Math.min(255, Math.round(b)));
  return a >= 0.999 ? `rgb(${cr},${cg},${cb})` : `rgba(${cr},${cg},${cb},${a.toFixed(3)})`;
}

function hexCss(hex: number, a = 1): string {
  const c = hexToRgb(hex);
  return rgbCss(c.r, c.g, c.b, a);
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const k = Math.max(0, Math.min(1, t));
  return {
    r: a.r + (b.r - a.r) * k,
    g: a.g + (b.g - a.g) * k,
    b: a.b + (b.b - a.b) * k,
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function wrapOffset(val: number, span: number): number {
  const half = span * 0.5;
  let r = (val + half) % span;
  if (r < 0) r += span;
  return r - half;
}

/**
 * Draws a crisp Minecraft Dungeons blocky voxel rectangle with optional
 * sunlit top highlight bevel, shaded right side face, and dark pixel outline.
 */
function voxelBox(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  frontCol: string,
  topCol?: string,
  sideCol?: string,
  strokeCol?: string,
  lw = 1.4,
): void {
  ctx.fillStyle = frontCol;
  ctx.fillRect(x, y, w, h);
  if (topCol && h > 2.2) {
    ctx.fillStyle = topCol;
    ctx.fillRect(x, y, w, Math.max(1.2, h * 0.16));
  }
  if (sideCol && w > 2.2) {
    ctx.fillStyle = sideCol;
    const sw = Math.max(1.2, w * 0.19);
    ctx.fillRect(x + w - sw, y, sw, h);
  }
  if (strokeCol) {
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = lw;
    ctx.strokeRect(x, y, w, h);
  }
}

/**
 * Draws a crisp centered Minecraft Dungeons voxel cube (square pixel block with
 * sunlit top bevel + shaded right edge + optional crisp dark ink outline).
 */
function voxelCube(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  size: number,
  frontCol: string,
  topCol?: string,
  sideCol?: string,
  strokeCol?: string,
  lw = 1.2,
): void {
  const half = size * 0.5;
  voxelBox(ctx, cx - half, cy - half, size, size, frontCol, topCol, sideCol, strokeCol, lw);
}

/**
 * Software 3D Canvas2D fallback renderer.
 * Mirrors ThreeRenderer's Minecraft Dungeons voxel world: blocky terrain,
 * square sun & flat drifting clouds, volumetric god rays, terraced voxel
 * horizons, chunky dungeon props/interactables, 6 swinging-limb voxel heroes,
 * 5 iconic Minecraft Dungeons mobs, 3 bosses, and square voxel cube VFX
 * when WebGL2 is unavailable (e.g. Brave Shields / Linux without GPU).
 */
export class FallbackRenderer implements GameRenderer {
  readonly mode = 'canvas2d' as const;
  readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;

  private terrain: TerrainLike | null = null;
  private biomeId: BiomeId = 'highlands';
  private stageSeed = 1337;
  private props: FallbackProp[] = [];
  private clouds: SkyCloud[] = [];
  private ambientMotes: AmbientMote[] = [];
  private interactables: readonly InteractableEntity[] = [];
  private readonly chestOpenAnim = new Map<number, number>();
  private enemies: readonly EnemyEntity[] = [];
  private pickups: readonly PickupEntity[] = [];
  private projectiles: readonly ProjectileEntity[] = [];
  private orbitBlades: readonly Vec3[] = [];
  private hazards: readonly HazardZone[] = [];
  private boss: BossState | null = null;

  private characterId: CharacterId = 'sir_bonk';
  private playerState: PlayerState | null = null;
  private playerFacingYaw = Math.PI;
  private playerBoardTilt = 0;

  // Hero procedural animation state (jump stretch, landing squash, stride, slide sparks)
  private prevPlayerGrounded = true;
  private prevPlayerVelY = 0;
  private playerSquashX = 1;
  private playerSquashY = 1;
  private playerStridePhase = 0;
  private playerSlideBlend = 0;
  private playerBodyLean = 0;
  private slideSparkTimer = 0;
  private playerSwingPeak = 0.24;

  private holyAuraPos: Vec3 = { x: 0, y: 0, z: 0 };
  private holyAuraRadius = 0;
  private holyAuraActive = false;

  private animTime = 0;
  private retroPixelMode = false;
  private viewportWidth = 1280;
  private viewportHeight = 720;
  private dpr = 1;
  private cameraShake = 0;

  // Camera state & basis vectors (matches Three.js right-handed lookAt)
  private fovDeg = BASE_FOV;
  private focalLen = 600;
  private camX = 0;
  private camY = 6;
  private camZ = 10.5;
  private rightX = 1;
  private rightY = 0;
  private rightZ = 0;
  private upX = 0;
  private upY = 1;
  private upZ = 0;
  private fwdX = 0;
  private fwdY = 0;
  private fwdZ = -1;

  // Start Menu interactive hero showcase state & smooth exit pose blending
  private menuShowcase: MenuShowcaseState | null = null;
  private menuLateralShift = 1.35;
  private menuCamDist = 5.4;
  private menuFov = 50;
  private menuExitBlend = 0;
  private menuLastCamX = 0;
  private menuLastCamY = 1.85;
  private menuLastCamZ = 5.4;
  private menuLastTargetX = 0;
  private menuLastTargetY = 1.25;
  private menuLastTargetZ = 0;
  private menuLastFov = 50;

  // Cached biome RGB colors
  private skyTopRgb = hexToRgb(BIOME_MAP.highlands.palette.skyTop);
  private skyHorizonRgb = hexToRgb(BIOME_MAP.highlands.palette.skyHorizon);
  private fogRgb = hexToRgb(BIOME_MAP.highlands.palette.fog);
  private sunRgb = hexToRgb(BIOME_MAP.highlands.palette.sun);
  private ambientRgb = hexToRgb(BIOME_MAP.highlands.palette.ambient);
  private groundPrimaryRgb = hexToRgb(BIOME_MAP.highlands.palette.groundPrimary);
  private groundSecondaryRgb = hexToRgb(BIOME_MAP.highlands.palette.groundSecondary);
  private slopeRgb = hexToRgb(BIOME_MAP.highlands.palette.slopeRock);
  private cliffRgb = hexToRgb(BIOME_MAP.highlands.palette.cliffWall);
  private accentRgb = hexToRgb(BIOME_MAP.highlands.palette.accent);
  private sunCss = hexCss(BIOME_MAP.highlands.palette.sun);

  // Pre-allocated terrain buffers for fast faceted 2-triangle rendering
  private readonly gridWx = new Float32Array(TERRAIN_COLS * TERRAIN_COLS);
  private readonly gridWy = new Float32Array(TERRAIN_COLS * TERRAIN_COLS);
  private readonly gridWz = new Float32Array(TERRAIN_COLS * TERRAIN_COLS);
  private readonly gridCx = new Float32Array(TERRAIN_COLS * TERRAIN_COLS);
  private readonly gridCy = new Float32Array(TERRAIN_COLS * TERRAIN_COLS);
  private readonly gridCz = new Float32Array(TERRAIN_COLS * TERRAIN_COLS);
  private readonly clipInX = new Float32Array(3);
  private readonly clipInY = new Float32Array(3);
  private readonly clipInZ = new Float32Array(3);
  private readonly terrainTriPool: TerrainTri[] = [];
  private readonly terrainVisibleTris: TerrainTri[] = [];

  // Dynamic VFX pools
  private readonly particles: FallbackParticle[] = [];
  private particleCursor = 0;
  private readonly rings: FallbackRing[] = [];
  private readonly bolts: FallbackBolt[] = [];
  private readonly slashes: FallbackSlash[] = [];
  private readonly beams: FallbackBeam[] = [];

  private readonly poolsAdapter: RendererInstancedPoolsLike;
  private readonly vfxAdapter: RendererVfxLike;

  constructor(canvasOrId: HTMLCanvasElement | string = 'webgl-canvas') {
    const resolved =
      typeof canvasOrId === 'string'
        ? (document.getElementById(canvasOrId) as HTMLCanvasElement | null)
        : canvasOrId;

    if (!resolved) {
      throw new Error(`FallbackRenderer: could not find canvas "${String(canvasOrId)}"`);
    }
    this.canvas = resolved;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) {
      throw new Error('FallbackRenderer: 2D canvas context unavailable');
    }
    this.ctx = ctx;

    for (let i = 0; i < TERRAIN_MAX_TRIS; i++) {
      this.terrainTriPool.push({
        depth: 0,
        count: 3,
        x0: 0,
        y0: 0,
        x1: 0,
        y1: 0,
        x2: 0,
        y2: 0,
        x3: 0,
        y3: 0,
        color: '#4f8c45',
      });
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        gravity: 16,
        size: 0.25,
        age: 0,
        duration: 0.4,
        color: '#ffffff',
        shape: 'square',
        spin: 0,
      });
    }

    this.generateSkyAndMotes(this.stageSeed);

    this.poolsAdapter = {
      syncEnemies: (enemies, time) => {
        this.enemies = enemies;
        if (time !== undefined) this.animTime = time;
      },
      syncPickups: (pickups, time) => {
        this.pickups = pickups;
        this.animTime = time;
      },
      syncProjectiles: (projectiles, time) => {
        this.projectiles = projectiles;
        this.animTime = time;
      },
      syncOrbitBlades: (positions, time) => {
        this.orbitBlades = positions;
        this.animTime = time;
      },
      clear: () => {
        this.enemies = [];
        this.pickups = [];
        this.projectiles = [];
        this.orbitBlades = [];
      },
      dispose: () => {
        this.enemies = [];
        this.pickups = [];
        this.projectiles = [];
        this.orbitBlades = [];
      },
    };

    this.vfxAdapter = {
      spawnEvents: (events) => this.spawnVfxEvents(events),
      syncHazards: (hazards, time) => {
        this.hazards = hazards;
        this.animTime = time;
      },
      updateHolyAura: (pos, radius, active, time) => {
        this.holyAuraPos = { x: pos.x, y: pos.y, z: pos.z };
        this.holyAuraRadius = radius;
        this.holyAuraActive = active;
        this.animTime = time;
      },
      update: (dt) => this.updateVfx(dt),
      clear: () => this.clearVfx(),
      dispose: () => this.clearVfx(),
    };

    this.updateCameraBasis(0, 1.9, 0);
    this.resize();
  }

  loadStage(
    terrain: TerrainLike,
    biome: BiomeConfig,
    seed: number,
    interactables: readonly InteractableEntity[],
  ): void {
    this.terrain = terrain;
    this.biomeId = biome.id;
    this.stageSeed = seed;
    this.interactables = interactables;
    this.chestOpenAnim.clear();
    this.boss = null;
    this.prevPlayerGrounded = true;
    this.prevPlayerVelY = 0;
    this.playerSquashX = 1;
    this.playerSquashY = 1;
    this.playerSlideBlend = 0;
    this.slideSparkTimer = 0;
    this.clearVfx();
    this.poolsAdapter.clear();

    this.skyTopRgb = hexToRgb(biome.palette.skyTop);
    this.skyHorizonRgb = hexToRgb(biome.palette.skyHorizon);
    this.fogRgb = hexToRgb(biome.palette.fog);
    this.sunRgb = hexToRgb(biome.palette.sun);
    this.ambientRgb = hexToRgb(biome.palette.ambient);
    this.groundPrimaryRgb = hexToRgb(biome.palette.groundPrimary);
    this.groundSecondaryRgb = hexToRgb(biome.palette.groundSecondary);
    this.slopeRgb = hexToRgb(biome.palette.slopeRock);
    this.cliffRgb = hexToRgb(biome.palette.cliffWall);
    this.accentRgb = hexToRgb(biome.palette.accent);
    this.sunCss = hexCss(biome.palette.sun);

    this.props = this.generateProps(terrain, biome, seed);
    this.generateSkyAndMotes(seed);
  }

  private generateSkyAndMotes(seed: number): void {
    const rng = new RNG((seed ^ 0x31415927) >>> 0);
    this.clouds = [];
    for (let i = 0; i < CLOUD_COUNT; i++) {
      const baseAz = (i / CLOUD_COUNT) * Math.PI * 2 + rng.range(-0.18, 0.18);
      const puffCount = 3 + Math.floor(rng.next() * 2);
      const puffs: CloudPuff[] = [];
      for (let k = 0; k < puffCount; k++) {
        const frac = (k / Math.max(1, puffCount - 1)) - 0.5;
        puffs.push({
          ox: frac * rng.range(1.6, 2.3),
          oy: (1 - Math.abs(frac) * 1.4) * rng.range(0.18, 0.45),
          rx: rng.range(0.75, 1.25) * (1 - Math.abs(frac) * 0.28),
          ry: rng.range(0.38, 0.65) * (1 - Math.abs(frac) * 0.22),
        });
      }
      this.clouds.push({
        azimuth: baseAz,
        elevation: rng.range(42, 92),
        distance: rng.range(175, 225),
        scale: rng.range(11, 20),
        speed: rng.range(0.008, 0.022),
        puffs,
      });
    }

    this.ambientMotes = [];
    for (let i = 0; i < AMBIENT_MOTE_COUNT; i++) {
      this.ambientMotes.push({
        ox: rng.range(-15, 15),
        oy: rng.range(0.8, 5.6),
        oz: rng.range(-15, 15),
        phase: rng.range(0, Math.PI * 2),
        speed: rng.range(0.8, 2.1),
        size: rng.range(0.12, 0.26),
        tint: rng.next(),
      });
    }
  }

  private generateProps(terrain: TerrainLike, biome: BiomeConfig, seed: number): FallbackProp[] {
    const rng = new RNG((seed ^ 0x5f3759df) >>> 0);
    const props: FallbackProp[] = [];
    const mainCount = biome.id === 'dunes' ? 92 : biome.id === 'frostbite' ? 104 : 112;
    const scatterCount = biome.id === 'dunes' ? 64 : biome.id === 'frostbite' ? 68 : 78;
    const maxR = Math.max(20, terrain.wallStartRadius - 3);
    const normal: Vec3 = { x: 0, y: 1, z: 0 };

    // Primary landmark props (trees, bushes, ruins, cacti, sandstone pillars, boulders, glacial pines/ice spires/frost pillars)
    for (let i = 0; i < mainCount * 3 && props.length < mainCount; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(rng.next()) * maxR;
      if (r < 9.5) continue;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (terrain.sampleNormal) {
        terrain.sampleNormal(x, z, normal);
        if (normal.y < 0.72) continue;
      }
      const y = terrain.sampleHeight(x, z);
      const roll = rng.next();
      let kind: PropKind;
      if (biome.id === 'dunes') {
        kind = roll < 0.44 ? 'cactus' : roll < 0.78 ? 'rock' : 'pillar';
      } else if (biome.id === 'frostbite') {
        kind = roll < 0.44 ? 'frost_pine' : roll < 0.68 ? 'ice_spire' : roll < 0.86 ? 'rock' : 'frost_pillar';
      } else {
        kind = roll < 0.56 ? 'tree' : roll < 0.78 ? 'bush' : roll < 0.9 ? 'rock' : 'ruin';
      }
      props.push({
        x,
        y,
        z,
        scale: rng.range(0.85, 1.48),
        kind,
        phase: rng.range(0, Math.PI * 2),
        tint: rng.next(),
        variant: Math.floor(rng.next() * 4),
      });
    }

    // Stylized flora / crystal scatter (wildflowers, grass tufts, desert crystals, frost ice shards)
    let addedScatter = 0;
    for (let i = 0; i < scatterCount * 3 && addedScatter < scatterCount; i++) {
      const a = rng.range(0, Math.PI * 2);
      const r = Math.sqrt(rng.next()) * (maxR - 2);
      if (r < 6.5) continue;
      const x = Math.cos(a) * r;
      const z = Math.sin(a) * r;
      if (terrain.sampleNormal) {
        terrain.sampleNormal(x, z, normal);
        if (normal.y < 0.8) continue;
      }
      const y = terrain.sampleHeight(x, z);
      const roll = rng.next();
      let kind: PropKind;
      if (biome.id === 'dunes') {
        kind = roll < 0.48 ? 'crystal' : 'tuft';
      } else if (biome.id === 'frostbite') {
        kind = 'ice_shard';
      } else {
        kind = roll < 0.58 ? 'flower' : 'grass';
      }
      props.push({
        x,
        y,
        z,
        scale: rng.range(0.72, 1.28),
        kind,
        phase: rng.range(0, Math.PI * 2),
        tint: rng.next(),
        variant: Math.floor(rng.next() * 4),
      });
      addedScatter++;
    }
    return props;
  }

  setCharacter(characterId: CharacterId): void {
    this.characterId = characterId;
  }

  setMenuShowcase(state: MenuShowcaseState | null): void {
    if (state === null) {
      if (this.menuShowcase !== null) {
        this.menuExitBlend = 1.0;
      }
      this.menuShowcase = null;
      return;
    }
    if (this.menuShowcase === null) {
      this.menuExitBlend = 0;
    }
    this.menuShowcase = { ...state };
  }

  updatePlayer(player: PlayerState, time: number, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    this.playerState = player;
    this.animTime = time;

    const speed = player.horizontalSpeed;
    const targetYaw =
      this.menuShowcase !== null
        ? 0.24 + this.menuShowcase.heroYawOffset
        : speed > 0.65
          ? Math.atan2(player.vel.x, player.vel.z)
          : player.yaw + Math.PI;
    const yawDelta = shortestAngleDiff(this.playerFacingYaw, targetYaw);
    if (this.menuShowcase !== null && dt === 0) {
      this.playerFacingYaw = targetYaw;
    } else {
      this.playerFacingYaw += yawDelta * Math.min(1, safeDt * 12);
    }

    // Jump takeoff stretch & double-jump stretch detection
    const justJumped =
      (this.prevPlayerGrounded && !player.grounded && player.vel.y > 2.2) ||
      (!this.prevPlayerGrounded && !player.grounded && player.vel.y > this.prevPlayerVelY + 4.5);
    if (justJumped) {
      this.playerSquashX = 0.78;
      this.playerSquashY = 1.28;
      this.emitParticles(
        player.pos,
        5,
        this.characterId === 'skelly'
          ? '#52f2e4'
          : this.characterId === 'cl4nk'
            ? '#38f2e6'
            : this.characterId === 'megachad'
              ? '#45e6ff'
              : this.characterId === 'ninja'
                ? '#e63956'
                : '#e6dcc2',
        1.6,
        3.8,
        8,
        0.2,
        0.3,
        'spark',
      );
    }

    // Landing impact squash-and-stretch scaled by fall velocity
    const justLanded = !this.prevPlayerGrounded && player.grounded;
    if (justLanded) {
      const impact = clamp(-this.prevPlayerVelY / 16, 0.26, 1.0);
      this.playerSquashX = 1 + 0.34 * impact;
      this.playerSquashY = 1 - 0.32 * impact;
      this.emitParticles(
        player.pos,
        Math.round(5 + impact * 6),
        this.biomeId === 'dunes' ? '#e6be7a' : this.biomeId === 'frostbite' ? '#e4f6ff' : '#d8d2bc',
        2.0,
        5.0,
        11,
        0.22,
        0.36,
        'square',
      );
    }

    // Spring-relax squash & stretch back to neutral (1, 1)
    const relax = Math.min(1, safeDt * 13);
    this.playerSquashX += (1 - this.playerSquashX) * relax;
    this.playerSquashY += (1 - this.playerSquashY) * relax;

    // Running leg stride cycle proportional to ground speed
    if (player.grounded && !player.isSliding && speed > 0.5) {
      this.playerStridePhase += safeDt * (6.2 + speed * 0.58);
    } else if (player.grounded && !player.isSliding) {
      this.playerStridePhase += safeDt * 1.4;
    }

    // Smooth slope-slide crouch & lean blend
    const targetSlide = player.isSliding ? 1 : 0;
    this.playerSlideBlend += (targetSlide - this.playerSlideBlend) * Math.min(1, safeDt * 13);

    const targetTilt = player.isSliding
      ? clamp(yawDelta * 1.15 + 0.24, -0.48, 0.48)
      : clamp(yawDelta * 0.85, -0.36, 0.36);
    this.playerBoardTilt += (targetTilt - this.playerBoardTilt) * Math.min(1, safeDt * 11);

    const targetLean = player.isSliding
      ? 0.32
      : !player.grounded
        ? clamp(-player.vel.y * 0.015, -0.18, 0.18)
        : clamp(speed / 16, 0, 1) * 0.12;
    this.playerBodyLean += (targetLean - this.playerBodyLean) * Math.min(1, safeDt * 11);

    // Track swing peak duration for smear normalization
    if (player.attackSwingTimer > this.playerSwingPeak) {
      this.playerSwingPeak = player.attackSwingTimer;
    } else if (player.attackSwingTimer <= 0.001) {
      this.playerSwingPeak = 0.24;
    }

    // Slope-slide bright sparks & dust trail (plus Skelly carving sparks on hard turns)
    const carvingSkelly =
      this.characterId === 'skelly' &&
      player.grounded &&
      speed > 7 &&
      Math.abs(yawDelta) > 0.22;
    if ((player.isSliding && speed > 4.5) || carvingSkelly) {
      this.slideSparkTimer -= safeDt;
      if (this.slideSparkTimer <= 0) {
        this.slideSparkTimer = player.isSliding ? 0.042 : 0.075;
        const backX = -Math.sin(this.playerFacingYaw);
        const backZ = -Math.cos(this.playerFacingYaw);
        const emitPos: Vec3 = {
          x: player.pos.x + backX * 0.45,
          y: player.pos.y + 0.08,
          z: player.pos.z + backZ * 0.45,
        };
        const sparkCol =
          this.characterId === 'skelly'
            ? Math.random() < 0.5
              ? '#36f5d8'
              : '#ff45c6'
            : this.characterId === 'foxy'
              ? '#ff9d3b'
              : this.characterId === 'cl4nk'
                ? Math.random() < 0.5
                  ? '#38f2e6'
                  : '#ffd24a'
                : this.characterId === 'megachad'
                  ? Math.random() < 0.5
                    ? '#45e6ff'
                    : '#3ef298'
                  : this.characterId === 'ninja'
                    ? Math.random() < 0.5
                      ? '#e63956'
                      : '#d0f0ff'
                    : '#ffe066';
        this.emitParticles(emitPos, 2, sparkCol, 2.2, 5.2, 10, 0.2, 0.28, 'spark');
        if (player.isSliding) {
          this.emitParticles(
            emitPos,
            1,
            this.biomeId === 'dunes' ? '#e5be7e' : this.biomeId === 'frostbite' ? '#dff4ff' : '#d9ceb6',
            0.9,
            2.4,
            4,
            0.26,
            0.34,
            'ember',
          );
        }
      }
    } else {
      this.slideSparkTimer = 0;
    }

    this.prevPlayerGrounded = player.grounded;
    this.prevPlayerVelY = player.vel.y;
  }

  updateInteractables(interactables: readonly InteractableEntity[], time: number): void {
    this.interactables = interactables;
    this.animTime = time;
  }

  updateBoss(boss: BossState | null, time: number): void {
    this.boss = boss;
    this.animTime = time;
  }

  addCameraShake(amount: number): void {
    this.cameraShake = Math.min(1.6, this.cameraShake + Math.max(0, amount));
  }

  updateCamera(player: PlayerState, terrain: TerrainLike, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));

    if (this.menuShowcase !== null) {
      const targetDist = this.menuShowcase.panelOpen ? 6.0 : 5.4;
      const targetFov = 50;
      const targetShift = this.menuShowcase.panelOpen ? -1.45 : 1.35;

      if (dt === 0) {
        this.menuLateralShift = targetShift;
        this.menuCamDist = targetDist;
        this.menuFov = targetFov;
      } else {
        const k = 1 - Math.exp(-7 * safeDt);
        this.menuLateralShift = lerp(this.menuLateralShift, targetShift, k);
        this.menuCamDist = lerp(this.menuCamDist, targetDist, k);
        this.menuFov = lerp(this.menuFov, targetFov, k);
      }

      const camAngle = Math.sin(this.animTime * 0.25) * 0.16;
      const rightX = Math.cos(camAngle);
      const rightZ = -Math.sin(camAngle);
      const shift = this.menuLateralShift;
      const dist = this.menuCamDist;

      // Shift both camPos and lookTarget by -right * shift so the hero at (px, py, pz)
      // lands at +right * shift in camera space (~64% X closed, ~35% X panel open).
      const camX = player.pos.x + Math.sin(camAngle) * dist - rightX * shift;
      const camZ = player.pos.z + Math.cos(camAngle) * dist - rightZ * shift;
      const targetX = player.pos.x - rightX * shift;
      const targetY = player.pos.y + 1.25;
      const targetZ = player.pos.z - rightZ * shift;
      const camY = Math.max(terrain.sampleHeight(camX, camZ) + 1.0, player.pos.y + 1.85);

      this.fovDeg = this.menuFov;
      this.camX = camX;
      this.camY = camY;
      this.camZ = camZ;
      this.updateCameraBasis(targetX, targetY, targetZ);

      this.menuLastCamX = camX;
      this.menuLastCamY = camY;
      this.menuLastCamZ = camZ;
      this.menuLastTargetX = targetX;
      this.menuLastTargetY = targetY;
      this.menuLastTargetZ = targetZ;
      this.menuLastFov = this.menuFov;
      return;
    }

    const speedRatio = clamp((player.horizontalSpeed - 10) / 22, 0, 1);
    const targetFov = BASE_FOV + (MAX_FOV - BASE_FOV) * speedRatio;
    const normalFov = this.fovDeg + (targetFov - this.fovDeg) * Math.min(1, safeDt * 7);

    const pitch = clamp(player.pitch, -0.15, 0.95);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);

    const baseTargetX = player.pos.x;
    const baseTargetY = player.pos.y + 1.9;
    const baseTargetZ = player.pos.z;

    let camX = baseTargetX + Math.sin(player.yaw) * cosPitch * CAMERA_DISTANCE;
    let camZ = baseTargetZ + Math.cos(player.yaw) * cosPitch * CAMERA_DISTANCE;
    let camY = baseTargetY + sinPitch * CAMERA_DISTANCE + 1.0;

    const camR = Math.hypot(camX, camZ);
    const maxCamR = Math.max(10, terrain.arenaRadius - 1.5);
    if (camR > maxCamR) {
      const k = maxCamR / camR;
      camX *= k;
      camZ *= k;
    }

    const groundY = terrain.sampleHeight(camX, camZ);
    if (camY < groundY + 1.2) {
      camY = groundY + 1.2;
    }

    let shakeX = 0;
    let shakeY = 0;
    let shakeZ = 0;
    if (this.cameraShake > 0.004) {
      const mag = this.cameraShake * 0.42;
      shakeX = (Math.random() - 0.5) * mag;
      shakeY = (Math.random() - 0.5) * mag;
      shakeZ = (Math.random() - 0.5) * mag;
      this.cameraShake *= Math.exp(-8.5 * safeDt);
    } else {
      this.cameraShake = 0;
    }

    let finalCamX = camX + shakeX;
    let finalCamY = camY + shakeY;
    let finalCamZ = camZ + shakeZ;
    let finalTargetX = baseTargetX;
    let finalTargetY = baseTargetY;
    let finalTargetZ = baseTargetZ;
    this.fovDeg = normalFov;

    if (this.menuExitBlend > 0) {
      if (dt === 0) {
        this.menuExitBlend = 0;
        this.fovDeg = targetFov;
      } else {
        this.menuExitBlend = Math.max(0, this.menuExitBlend - safeDt / 0.45);
        const raw = this.menuExitBlend;
        const ease = raw * raw * (3 - 2 * raw);
        finalCamX = lerp(finalCamX, this.menuLastCamX, ease);
        finalCamY = lerp(finalCamY, this.menuLastCamY, ease);
        finalCamZ = lerp(finalCamZ, this.menuLastCamZ, ease);
        finalTargetX = lerp(finalTargetX, this.menuLastTargetX, ease);
        finalTargetY = lerp(finalTargetY, this.menuLastTargetY, ease);
        finalTargetZ = lerp(finalTargetZ, this.menuLastTargetZ, ease);
        this.fovDeg = lerp(targetFov, this.menuLastFov, ease);
      }
    }

    this.camX = finalCamX;
    this.camY = finalCamY;
    this.camZ = finalCamZ;
    this.updateCameraBasis(finalTargetX, finalTargetY, finalTargetZ);
  }

  private updateCameraBasis(targetX: number, targetY: number, targetZ: number): void {
    let fx = targetX - this.camX;
    let fy = targetY - this.camY;
    let fz = targetZ - this.camZ;
    const fl = Math.hypot(fx, fy, fz) || 1;
    fx /= fl;
    fy /= fl;
    fz /= fl;

    // right = normalize(forward x worldUp(0,1,0)) = (-fz, 0, fx)
    let rx = -fz;
    const ry = 0;
    let rz = fx;
    const rl = Math.hypot(rx, ry, rz) || 1;
    rx /= rl;
    rz /= rl;

    // up = right x forward
    const ux = ry * fz - rz * fy;
    const uy = rz * fx - rx * fz;
    const uz = rx * fy - ry * fx;

    this.fwdX = fx;
    this.fwdY = fy;
    this.fwdZ = fz;
    this.rightX = rx;
    this.rightY = ry;
    this.rightZ = rz;
    this.upX = ux;
    this.upY = uy;
    this.upZ = uz;

    this.focalLen = (this.viewportHeight * 0.5) / Math.tan(((this.fovDeg * Math.PI) / 180) * 0.5);
  }

  setRetroPixelMode(enabled: boolean): void {
    this.retroPixelMode = enabled;
    this.canvas.classList.toggle('pixelated', enabled);
    this.resize();
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, parent?.clientHeight || window.innerHeight || 720);
    this.viewportWidth = w;
    this.viewportHeight = h;

    if (this.retroPixelMode) {
      this.dpr = 1;
      this.canvas.width = Math.max(160, Math.round(w * RETRO_SCALE));
      this.canvas.height = Math.max(90, Math.round(h * RETRO_SCALE));
    } else {
      this.dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      this.canvas.width = Math.max(1, Math.round(w * this.dpr));
      this.canvas.height = Math.max(1, Math.round(h * this.dpr));
    }

    this.focalLen = (this.viewportHeight * 0.5) / Math.tan(((this.fovDeg * Math.PI) / 180) * 0.5);
  }

  projectToScreen(worldPos: Vec3, out: ScreenProjection): ScreenProjection {
    const dx = worldPos.x - this.camX;
    const dy = worldPos.y - this.camY;
    const dz = worldPos.z - this.camZ;
    const zCam = dx * this.fwdX + dy * this.fwdY + dz * this.fwdZ;
    if (zCam <= 0.25) {
      out.x = -9999;
      out.y = -9999;
      out.visible = false;
      return out;
    }
    const xCam = dx * this.rightX + dy * this.rightY + dz * this.rightZ;
    const yCam = dx * this.upX + dy * this.upY + dz * this.upZ;
    const x = this.viewportWidth * 0.5 + (xCam / zCam) * this.focalLen;
    const y = this.viewportHeight * 0.5 - (yCam / zCam) * this.focalLen;
    out.x = x;
    out.y = y;
    out.visible =
      x >= -96 && x <= this.viewportWidth + 96 && y >= -96 && y <= this.viewportHeight + 96;
    return out;
  }

  private projectRaw(
    wx: number,
    wy: number,
    wz: number,
  ): { x: number; y: number; z: number } | null {
    const dx = wx - this.camX;
    const dy = wy - this.camY;
    const dz = wz - this.camZ;
    const zCam = dx * this.fwdX + dy * this.fwdY + dz * this.fwdZ;
    if (zCam <= 0.35) return null;
    const xCam = dx * this.rightX + dy * this.rightY + dz * this.rightZ;
    const yCam = dx * this.upX + dy * this.upY + dz * this.upZ;
    return {
      x: this.viewportWidth * 0.5 + (xCam / zCam) * this.focalLen,
      y: this.viewportHeight * 0.5 - (yCam / zCam) * this.focalLen,
      z: zCam,
    };
  }

  private spawnVfxEvents(events: readonly VfxEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.kind) {
        case 'shockwave':
        case 'slam_ring':
        case 'level_up':
        case 'magnet_wave':
        case 'portal_pulse': {
          const isBig = ev.kind === 'slam_ring' || ev.kind === 'level_up' || (ev.radius ?? 5) >= 6;
          this.rings.push({
            active: true,
            x: ev.pos.x,
            y: ev.pos.y + 0.14,
            z: ev.pos.z,
            startR: 0.35,
            endR: ev.radius ?? 5,
            age: 0,
            duration: ev.duration ?? 0.42,
            color: hexCss(ev.color ?? 0xffc94d),
            innerColor: ev.kind === 'portal_pulse' ? '#e9b8ff' : '#fff7cc',
            telegraph: false,
            doubleRing: true,
          });
          this.emitRadialBurst(
            ev.pos,
            ev.count ?? (isBig ? 14 : 9),
            hexCss(ev.color ?? 0xffe484),
            '#fff8d6',
            3.2,
            8.0,
            15,
            0.24,
            0.42,
            'spark',
          );
          break;
        }
        case 'telegraph_ring':
          this.rings.push({
            active: true,
            x: ev.pos.x,
            y: ev.pos.y + 0.12,
            z: ev.pos.z,
            startR: ev.radius ?? 4.5,
            endR: ev.radius ?? 4.5,
            age: 0,
            duration: ev.duration ?? 0.9,
            color: hexCss(ev.color ?? 0xff3040),
            innerColor: '#ff9070',
            telegraph: true,
            doubleRing: false,
          });
          break;
        case 'telegraph_beam': {
          const len = ev.length ?? 16;
          const dx = ev.dir ? ev.dir.x : 0;
          const dz = ev.dir ? ev.dir.z : -1;
          const dLen = Math.hypot(dx, dz) || 1;
          this.beams.push({
            active: true,
            x: ev.pos.x,
            y: ev.pos.y + 0.2,
            z: ev.pos.z,
            endX: ev.targetPos ? ev.targetPos.x : ev.pos.x + (dx / dLen) * len,
            endY: ev.targetPos ? ev.targetPos.y + 0.2 : ev.pos.y + 0.2,
            endZ: ev.targetPos ? ev.targetPos.z : ev.pos.z + (dz / dLen) * len,
            width: ev.width ?? 1.2,
            age: 0,
            duration: ev.duration ?? 0.7,
            color: hexCss(ev.color ?? 0xff3040),
          });
          break;
        }
        case 'slash': {
          const yaw = ev.dir ? Math.atan2(ev.dir.x, ev.dir.z) : this.playerFacingYaw;
          this.slashes.push({
            active: true,
            x: ev.pos.x,
            y: ev.pos.y + 0.12,
            z: ev.pos.z,
            yaw,
            radius: ev.radius ?? 3.8,
            age: 0,
            duration: ev.duration ?? 0.22,
            color: hexCss(ev.color ?? 0x7ef0ff),
            tilt: (Math.random() - 0.5) * 0.35,
          });
          this.emitRadialBurst(
            ev.pos,
            6,
            hexCss(ev.color ?? 0xd8f3ff),
            '#ffffff',
            2.4,
            6.5,
            6,
            0.18,
            0.24,
            'spark',
          );
          break;
        }
        case 'lightning': {
          const endX = ev.targetPos ? ev.targetPos.x : ev.pos.x;
          const endY = ev.targetPos ? ev.targetPos.y + 0.55 : ev.pos.y;
          const endZ = ev.targetPos ? ev.targetPos.z : ev.pos.z;
          const startY = ev.targetPos ? ev.pos.y + 0.65 : ev.pos.y + 15;
          this.bolts.push({
            active: true,
            x1: ev.pos.x,
            y1: startY,
            z1: ev.pos.z,
            x2: endX,
            y2: endY,
            z2: endZ,
            age: 0,
            duration: ev.duration ?? 0.24,
            color: hexCss(ev.color ?? 0x54d9ff),
            seed: Math.random() * 1000,
          });
          // Strike ground flash ring + electric radial sparks
          this.rings.push({
            active: true,
            x: endX,
            y: endY - 0.4,
            z: endZ,
            startR: 0.25,
            endR: 2.3,
            age: 0,
            duration: 0.22,
            color: hexCss(ev.color ?? 0x54d9ff),
            innerColor: '#ffffff',
            telegraph: false,
            doubleRing: true,
          });
          this.emitRadialBurst(
            { x: endX, y: endY, z: endZ },
            7,
            hexCss(ev.color ?? 0x7ef0ff),
            '#ffffff',
            3.0,
            7.5,
            12,
            0.18,
            0.26,
            'spark',
          );
          break;
        }
        case 'dust':
          this.emitParticles(
            ev.pos,
            ev.count ?? 4,
            hexCss(ev.color ?? 0xd6c7a9),
            1.2,
            3.2,
            5,
            0.24,
            0.36,
            'ember',
          );
          break;
        case 'shatter':
          this.emitRadialBurst(
            ev.pos,
            ev.count ?? 12,
            hexCss(ev.color ?? 0x2d7ef7),
            '#a8e0ff',
            3.2,
            7.8,
            18,
            0.26,
            0.55,
            'diamond',
          );
          break;
        case 'fire_burst':
          this.emitRadialBurst(
            ev.pos,
            ev.count ?? 12,
            hexCss(ev.color ?? 0xff6b2b),
            '#ffe36e',
            2.4,
            7.2,
            6,
            0.32,
            0.44,
            'ember',
          );
          break;
        case 'heal':
          this.emitRadialBurst(
            ev.pos,
            ev.count ?? 9,
            hexCss(ev.color ?? 0x45ff8e),
            '#d9ffe8',
            1.2,
            3.4,
            -4,
            0.24,
            0.58,
            'diamond',
          );
          break;
        case 'hit_spark':
          this.emitRadialBurst(
            ev.pos,
            ev.count ?? 5,
            hexCss(ev.color ?? 0xfff3ad),
            '#ffffff',
            2.6,
            6.5,
            12,
            0.18,
            0.24,
            'spark',
          );
          break;
        case 'coin_burst':
          this.emitRadialBurst(
            ev.pos,
            ev.count ?? 9,
            hexCss(ev.color ?? 0xffe45c),
            '#fff8c4',
            2.6,
            6.2,
            18,
            0.22,
            0.52,
            'diamond',
          );
          break;
      }
    }
  }

  private emitRadialBurst(
    pos: Vec3,
    count: number,
    colorA: string,
    colorB: string,
    spdMin: number,
    spdMax: number,
    gravity: number,
    size: number,
    duration: number,
    shape: ParticleShape,
  ): void {
    const baseAngle = Math.random() * Math.PI * 2;
    for (let i = 0; i < count; i++) {
      const slot = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      const a = baseAngle + (i / Math.max(1, count)) * Math.PI * 2 + (Math.random() - 0.5) * 0.45;
      const spd = spdMin + Math.random() * (spdMax - spdMin);
      slot.active = true;
      slot.x = pos.x;
      slot.y = pos.y + 0.35;
      slot.z = pos.z;
      slot.vx = Math.cos(a) * spd;
      slot.vy = 2.4 + Math.random() * 4.8;
      slot.vz = Math.sin(a) * spd;
      slot.gravity = gravity;
      slot.size = size * (0.78 + Math.random() * 0.5);
      slot.age = 0;
      slot.duration = duration * (0.72 + Math.random() * 0.5);
      slot.color = i % 3 === 0 ? colorB : colorA;
      slot.shape = shape;
      slot.spin = Math.random() * Math.PI * 2;
    }
  }

  private emitParticles(
    pos: Vec3,
    count: number,
    color: string,
    spdMin: number,
    spdMax: number,
    gravity: number,
    size: number,
    duration: number,
    shape: ParticleShape = 'square',
  ): void {
    for (let i = 0; i < count; i++) {
      const slot = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % MAX_PARTICLES;
      const a = Math.random() * Math.PI * 2;
      const spd = spdMin + Math.random() * (spdMax - spdMin);
      slot.active = true;
      slot.x = pos.x;
      slot.y = pos.y + 0.3;
      slot.z = pos.z;
      slot.vx = Math.cos(a) * spd;
      slot.vy = 1.8 + Math.random() * 4.2;
      slot.vz = Math.sin(a) * spd;
      slot.gravity = gravity;
      slot.size = size * (0.8 + Math.random() * 0.45);
      slot.age = 0;
      slot.duration = duration * (0.75 + Math.random() * 0.5);
      slot.color = color;
      slot.shape = shape;
      slot.spin = Math.random() * Math.PI * 2;
    }
  }

  private updateVfx(dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));
    for (const p of this.particles) {
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.duration) {
        p.active = false;
        continue;
      }
      p.vy -= p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.spin += safeDt * 7;
    }
    this.tickArray(this.rings, safeDt);
    this.tickArray(this.bolts, safeDt);
    this.tickArray(this.slashes, safeDt);
    this.tickArray(this.beams, safeDt);

    // Smooth chest lid open progress
    for (let i = 0; i < this.interactables.length; i++) {
      const it = this.interactables[i];
      if (it.kind !== 'chest') continue;
      const cur = this.chestOpenAnim.get(it.id) ?? 0;
      if (it.used && cur < 1) {
        this.chestOpenAnim.set(it.id, Math.min(1, cur + safeDt * 4.5));
      }
    }
  }

  private tickArray<T extends { active: boolean; age: number; duration: number }>(
    arr: T[],
    dt: number,
  ): void {
    let write = 0;
    for (let i = 0; i < arr.length; i++) {
      const item = arr[i];
      item.age += dt;
      if (item.age < item.duration) {
        arr[write++] = item;
      }
    }
    arr.length = write;
  }

  private clearVfx(): void {
    for (const p of this.particles) p.active = false;
    this.rings.length = 0;
    this.bolts.length = 0;
    this.slashes.length = 0;
    this.beams.length = 0;
    this.hazards = [];
    this.holyAuraActive = false;
  }

  // -------------------------------------------------------------------------
  // Main Frame Render Pipeline
  // -------------------------------------------------------------------------

  render(): void {
    const ctx = this.ctx;
    const scaleX = this.canvas.width / Math.max(1, this.viewportWidth);
    const scaleY = this.canvas.height / Math.max(1, this.viewportHeight);
    ctx.save();
    ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);

    // 1. Rich sky gradient, warm sun corona halo, drifting clouds, distant horizon silhouette,
    //    and bulletproof near-plane ground fill beneath the horizon
    this.drawSkyAndHorizon(ctx);

    // 2. Faceted 2-triangle low-poly rolling terrain with directional sunlight & fog
    if (this.terrain) {
      this.drawTerrain(ctx, this.terrain);
    }

    // 3. Ground rings, hazards, holy aura & telegraph indicators
    this.drawGroundLayers(ctx);

    // 4. Depth-sorted world objects (props, interactables, hazards plumes, pickups,
    //    enemies, boss, player, projectiles, orbit blades, particles, ambient motes)
    const cmds: DrawCmd[] = [];
    this.queueProps(cmds);
    this.queueInteractables(cmds);
    this.queueHazardPlumes(cmds);
    this.queuePickups(cmds);
    this.queueEnemies(cmds);
    if (this.boss && this.boss.alive) this.queueBoss(cmds, this.boss);
    if (this.playerState) this.queuePlayer(cmds, this.playerState);
    this.queueProjectiles(cmds);
    this.queueOrbitBlades(cmds);
    this.queueParticles(cmds);
    this.queueAmbientMotes(cmds);

    cmds.sort((a, b) => b.depth - a.depth);
    for (let i = 0; i < cmds.length; i++) {
      cmds[i].draw(ctx);
    }

    // 5. Screen-space / projected aerial VFX (beams, dual-layer bolts, curved slashes)
    this.drawAirVfx(ctx);

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 1. Sky, Square Pixel Minecraft Sun, Volumetric God Rays, Flat Clouds &
  //    Terraced Blocky Voxel Horizon Silhouettes
  // -------------------------------------------------------------------------

  private drawSkyAndHorizon(ctx: CanvasRenderingContext2D): void {
    const w = this.viewportWidth;
    const h = this.viewportHeight;
    const horizLen = Math.hypot(this.fwdX, this.fwdZ) || 0.001;
    const exactHorizonY = h * 0.5 + (this.fwdY / horizLen) * this.focalLen;
    const skyBottom = clamp(exactHorizonY + 36, h * 0.26, h);

    // Rich Minecraft Dungeons atmospheric sky gradient (deeper moody zenith -> warm/icy horizon)
    const skyZenith = {
      r: this.skyTopRgb.r * 0.78,
      g: this.skyTopRgb.g * 0.8,
      b: this.skyTopRgb.b * 0.88,
    };
    const skyMid = mixRgb(this.skyTopRgb, this.skyHorizonRgb, 0.56);
    const skyWarm = mixRgb(
      this.skyHorizonRgb,
      this.sunRgb,
      this.biomeId === 'dunes' ? 0.26 : this.biomeId === 'frostbite' ? 0.16 : 0.14,
    );
    const skyGrad = ctx.createLinearGradient(0, 0, 0, Math.max(20, skyBottom));
    skyGrad.addColorStop(0, rgbCss(skyZenith.r, skyZenith.g, skyZenith.b));
    skyGrad.addColorStop(0.32, rgbCss(this.skyTopRgb.r, this.skyTopRgb.g, this.skyTopRgb.b));
    skyGrad.addColorStop(0.68, rgbCss(skyMid.r, skyMid.g, skyMid.b));
    skyGrad.addColorStop(0.92, rgbCss(this.skyHorizonRgb.r, this.skyHorizonRgb.g, this.skyHorizonRgb.b));
    skyGrad.addColorStop(1, rgbCss(skyWarm.r, skyWarm.g, skyWarm.b));
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, w, h);

    // Square pixelated Minecraft sun with layered square bloom halo
    const sunP = this.projectRaw(this.camX + 115, this.camY + 72, this.camZ - 135);
    if (sunP && sunP.x > -240 && sunP.x < w + 240 && sunP.y > -240 && sunP.y < h + 240) {
      const sunHalf = clamp((16 / sunP.z) * this.focalLen, 14, 46);
      const isFrost = this.biomeId === 'frostbite';
      const pulse = 1 + Math.sin(this.animTime * 1.9) * 0.04;

      // 4 concentric layered square Minecraft bloom halos
      const haloLayers: [number, number][] = [
        [3.7 * pulse, 0.09],
        [2.65 * pulse, 0.16],
        [1.85 * pulse, 0.28],
        [1.32, 0.44],
      ];
      for (let i = 0; i < haloLayers.length; i++) {
        const [mult, alpha] = haloLayers[i];
        const r = sunHalf * mult;
        ctx.fillStyle = isFrost
          ? `rgba(148, 232, 255, ${alpha.toFixed(2)})`
          : rgbCss(
              this.sunRgb.r,
              Math.max(0, this.sunRgb.g - i * 8),
              Math.max(0, this.sunRgb.b - (3 - i) * 18),
              alpha,
            );
        ctx.fillRect(sunP.x - r, sunP.y - r, r * 2, r * 2);
      }

      // Crisp square Minecraft sun outer warm rim + pixel body + hot white-gold pixel core
      const rim = sunHalf * 1.06;
      ctx.fillStyle = isFrost ? '#7fe6ff' : '#ffd25a';
      ctx.fillRect(sunP.x - rim, sunP.y - rim, rim * 2, rim * 2);

      ctx.fillStyle = this.sunCss;
      ctx.fillRect(sunP.x - sunHalf, sunP.y - sunHalf, sunHalf * 2, sunHalf * 2);

      // Pixelated inner square core + crisp corner pixel highlight
      const core = sunHalf * 0.68;
      ctx.fillStyle = isFrost ? '#f0fdff' : '#fffce8';
      ctx.fillRect(sunP.x - core, sunP.y - core, core * 2, core * 2);

      const pix = sunHalf * 0.24;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(sunP.x - core, sunP.y - core, pix, pix);
    }

    // Subtle angled volumetric Minecraft Dungeons god-ray light shafts drifting across sky
    this.drawVolumetricGodRays(ctx, w, h, exactHorizonY, sunP);

    // Flat rectangular drifting Minecraft clouds across the sky dome
    this.drawSkyClouds(ctx, w, h);

    // Terraced blocky voxel horizon silhouettes (mountain steps / sandstone temple mesas / frozen castle spires)
    this.drawHorizonRidge(ctx, w, h, exactHorizonY);

    // Near-plane ground fill beneath horizon so near-camera clipped terrain triangles
    // NEVER expose sky blue (smoothly blended from horizon fog into deep terrain tone)
    const groundFillTop = clamp(exactHorizonY - 2, 0, h);
    if (groundFillTop < h) {
      const gTopRgb = mixRgb(this.fogRgb, this.groundPrimaryRgb, 0.32);
      const gBotRgb = {
        r: this.groundPrimaryRgb.r * 0.72,
        g: this.groundPrimaryRgb.g * 0.72,
        b: this.groundPrimaryRgb.b * 0.72,
      };
      const groundGrad = ctx.createLinearGradient(0, groundFillTop, 0, h);
      groundGrad.addColorStop(0, rgbCss(gTopRgb.r, gTopRgb.g, gTopRgb.b));
      groundGrad.addColorStop(0.22, rgbCss(gBotRgb.r, gBotRgb.g, gBotRgb.b));
      groundGrad.addColorStop(1, rgbCss(gBotRgb.r * 0.86, gBotRgb.g * 0.86, gBotRgb.b * 0.86));
      ctx.fillStyle = groundGrad;
      ctx.fillRect(0, groundFillTop, w, h - groundFillTop + 4);
    }
  }

  private drawVolumetricGodRays(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    exactHorizonY: number,
    sunP: { x: number; y: number; z: number } | null,
  ): void {
    const rayBottom = clamp(exactHorizonY + 48, h * 0.35, h * 0.82);
    const isFrost = this.biomeId === 'frostbite';
    const isDunes = this.biomeId === 'dunes';
    const baseAnchorX = sunP ? clamp(sunP.x, w * 0.12, w * 0.88) : w * 0.68;
    const t = this.animTime;

    ctx.save();
    for (let i = 0; i < 4; i++) {
      const drift = Math.sin(t * (0.28 + i * 0.07) + i * 1.9) * w * 0.055;
      const topX = baseAnchorX + (i - 1.5) * (w * 0.15) + drift;
      const topW = w * (0.048 + (i % 2) * 0.022);
      const slant = (i - 1.3) * 0.18 - 0.32;
      const botX = topX + rayBottom * slant;
      const botW = topW * 2.15;
      const alpha = (0.055 + Math.sin(t * 0.7 + i * 2.1) * 0.022) * (isDunes ? 1.15 : 1.0);

      const g = ctx.createLinearGradient(topX, 0, botX, rayBottom);
      if (isFrost) {
        g.addColorStop(0, `rgba(176, 244, 255, ${(alpha * 1.4).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(128, 224, 255, ${(alpha * 0.7).toFixed(3)})`);
        g.addColorStop(1, 'rgba(128, 224, 255, 0)');
      } else if (isDunes) {
        g.addColorStop(0, `rgba(255, 224, 138, ${(alpha * 1.5).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(255, 194, 96, ${(alpha * 0.75).toFixed(3)})`);
        g.addColorStop(1, 'rgba(255, 194, 96, 0)');
      } else {
        g.addColorStop(0, `rgba(255, 245, 188, ${(alpha * 1.45).toFixed(3)})`);
        g.addColorStop(0.55, `rgba(235, 242, 195, ${(alpha * 0.7).toFixed(3)})`);
        g.addColorStop(1, 'rgba(235, 242, 195, 0)');
      }
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(topX - topW * 0.5, -12);
      ctx.lineTo(topX + topW * 0.5, -12);
      ctx.lineTo(botX + botW * 0.5, rayBottom);
      ctx.lineTo(botX - botW * 0.5, rayBottom);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  private drawSkyClouds(ctx: CanvasRenderingContext2D, w: number, h: number): void {
    const cloudTop =
      this.biomeId === 'dunes'
        ? mixRgb({ r: 255, g: 240, b: 210 }, this.sunRgb, 0.3)
        : this.biomeId === 'frostbite'
          ? { r: 238, g: 249, b: 255 }
          : { r: 252, g: 254, b: 255 };
    const cloudSide =
      this.biomeId === 'dunes'
        ? mixRgb(this.skyHorizonRgb, cloudTop, 0.55)
        : this.biomeId === 'frostbite'
          ? { r: 176, g: 212, b: 238 }
          : { r: 210, g: 224, b: 238 };
    const cloudUnder =
      this.biomeId === 'frostbite'
        ? mixRgb(this.skyHorizonRgb, { r: 130, g: 175, b: 214 }, 0.58)
        : mixRgb(this.skyHorizonRgb, cloudTop, 0.32);

    const baseAlpha = this.biomeId === 'dunes' ? 0.72 : this.biomeId === 'frostbite' ? 0.9 : 0.88;
    const topCss = rgbCss(cloudTop.r, cloudTop.g, cloudTop.b, baseAlpha);
    const sideCss = rgbCss(cloudSide.r, cloudSide.g, cloudSide.b, baseAlpha * 0.92);
    const underCss = rgbCss(cloudUnder.r, cloudUnder.g, cloudUnder.b, baseAlpha * 0.85);

    for (let i = 0; i < this.clouds.length; i++) {
      const cl = this.clouds[i];
      const az = cl.azimuth + this.animTime * cl.speed;
      const wx = this.camX + Math.cos(az) * cl.distance;
      const wy = this.camY + cl.elevation;
      const wz = this.camZ + Math.sin(az) * cl.distance;
      const p = this.projectRaw(wx, wy, wz);
      if (!p || p.x < -240 || p.x > w + 240 || p.y < -140 || p.y > h * 0.78) continue;

      const s = clamp((this.focalLen / p.z) * cl.scale, 10, 96);
      const slabH = Math.max(4, s * 0.28);
      const mainW = s * 2.55;

      // Strictly flat rectangular Minecraft cloud underside slab (pixel shadow lip)
      ctx.fillStyle = underCss;
      ctx.fillRect(p.x - mainW * 0.5, p.y + slabH * 0.35, mainW, slabH * 0.42);

      // Main flat rectangular cloud slab
      ctx.fillStyle = topCss;
      ctx.fillRect(p.x - mainW * 0.5, p.y - slabH * 0.35, mainW, slabH * 0.75);
      // Shaded right edge of main slab for crisp Minecraft 3D thickness
      ctx.fillStyle = sideCss;
      ctx.fillRect(p.x + mainW * 0.5 - s * 0.22, p.y - slabH * 0.35, s * 0.22, slabH * 1.12);

      // Stacked rectangular stepped Minecraft cloud sub-slabs derived from puff seeds
      for (let k = 0; k < cl.puffs.length; k++) {
        const pf = cl.puffs[k];
        const subW = Math.max(8, pf.rx * s * 0.95);
        const subH = Math.max(3, slabH * 0.62);
        const sx = p.x + pf.ox * s * 0.52 - subW * 0.5;
        const sy = p.y - slabH * 0.35 - subH * (0.7 + (k % 2) * 0.35);
        ctx.fillStyle = topCss;
        ctx.fillRect(sx, sy, subW, subH);
        ctx.fillStyle = sideCss;
        ctx.fillRect(sx + subW - Math.max(2, subW * 0.14), sy, Math.max(2, subW * 0.14), subH);
      }
    }
  }

  private drawHorizonRidge(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    exactHorizonY: number,
  ): void {
    if (exactHorizonY < -120 || exactHorizonY > h + 120) return;

    const hl = Math.hypot(this.fwdX, this.fwdZ) || 0.001;
    const fhx = this.fwdX / hl;
    const fhz = this.fwdZ / hl;
    const steps = 42;
    const baseBottom = clamp(exactHorizonY + 38, 0, h + 44);
    const farRgb = mixRgb(this.cliffRgb, this.fogRgb, 0.58);
    const nearRgb = mixRgb(this.slopeRgb, this.fogRgb, 0.34);
    const rimRgb = mixRgb(this.groundPrimaryRgb, this.fogRgb, 0.45);
    const isFrost = this.biomeId === 'frostbite';
    const isDunes = this.biomeId === 'dunes';

    // Layer 0 (far misty voxel horizon) + Layer 1 (nearer crisp terraced voxel skyline)
    for (let layer = 0; layer < 2; layer++) {
      const dist = layer === 0 ? 195 : 155;
      const amp =
        layer === 0
          ? isDunes
            ? 22
            : isFrost
              ? 36
              : 28
          : isDunes
            ? 15
            : isFrost
              ? 25
              : 18;
      const baseLift = layer === 0 ? (isFrost ? 5.8 : 4.2) : isFrost ? 1.8 : 1.0;
      const col = layer === 0 ? farRgb : nearRgb;

      const stepLefts: number[] = [];
      const stepRights: number[] = [];
      const stepYs: number[] = [];

      ctx.fillStyle = rgbCss(col.r, col.g, col.b, layer === 0 ? 0.86 : 0.96);
      ctx.beginPath();
      ctx.moveTo(-4, baseBottom);

      for (let i = 0; i < steps; i++) {
        const sx0 = (i / steps) * w;
        const sx1 = ((i + 1) / steps) * w;
        const sxMid = (sx0 + sx1) * 0.5;
        const nx = (sxMid - w * 0.5) / this.focalLen;
        let dx = fhx + nx * this.rightX;
        let dz = fhz + nx * this.rightZ;
        const dl = Math.hypot(dx, dz) || 1;
        dx /= dl;
        dz /= dl;
        // Quantize azimuth slightly so horizon steps stay world-locked as camera rotates!
        const azRaw = Math.atan2(dx, dz);
        const azBucket = Math.floor(azRaw * 16) / 16;

        let ridgeH: number;
        if (isDunes) {
          // Stepped sandstone desert temple pyramids & terraced mesa plateaus
          const pyramid = Math.max(0, 1 - Math.abs(((azBucket * 2.8 + layer * 1.4) % 2 + 2) % 2 - 1) * 1.5);
          const mesa = Math.sin(azBucket * 5 + layer * 2.1) * 0.45 + Math.cos(azBucket * 11 - layer) * 0.25;
          const quant = Math.round(clamp(Math.max(pyramid * 0.95, mesa * 0.5 + 0.42), 0, 1) * 5) / 5;
          ridgeH = baseLift + quant * amp;
        } else if (isFrost) {
          // Towering frozen castle battlements & stepped icy fortress spires
          const spire = Math.pow(1 - Math.abs(((azBucket * 3.8 + layer * 1.3) % 2 + 2) % 2 - 1), 1.45);
          const tower = Math.sin(azBucket * 14 + layer * 2.4) > 0.72 ? 0.32 : 0;
          const quant = Math.round(clamp(spire * 0.82 + tower, 0, 1.1) * 6) / 6;
          ridgeH = baseLift + quant * amp;
        } else {
          // Creeper Woods terraced blocky voxel mountain steps + dungeon watchtower notches
          const m1 = 1 - Math.abs(((azBucket * 3.2 + layer * 1.1) % 2 + 2) % 2 - 1);
          const m2 = Math.sin(azBucket * 9.5 - layer * 2.2) * 0.5 + 0.5;
          const towerNotch = Math.sin(azBucket * 16 + layer * 3.1) > 0.84 ? 0.22 : 0;
          const quant = Math.round(clamp(m1 * 0.62 + m2 * 0.34 + towerNotch, 0, 1.1) * 6) / 6;
          ridgeH = baseLift + quant * amp;
        }

        const p = this.projectRaw(this.camX + dx * dist, this.camY + ridgeH - 4, this.camZ + dz * dist);
        const py = Math.round(p ? p.y : exactHorizonY - ridgeH * 1.2);
        // Strictly horizontal-then-vertical Minecraft voxel staircase silhouette!
        ctx.lineTo(sx0, py);
        ctx.lineTo(sx1, py);
        stepLefts.push(sx0);
        stepRights.push(sx1);
        stepYs.push(py);
      }

      ctx.lineTo(w + 4, baseBottom);
      ctx.closePath();
      ctx.fill();

      // Flat crisp voxel terrace cap highlights (snow blocks in Frostbite, sunlit sandstone rims in Dunes, mossy crests in Highlands)
      const capH = layer === 0 ? 5 : 7;
      ctx.fillStyle = isFrost
        ? layer === 0
          ? 'rgba(226, 246, 255, 0.66)'
          : 'rgba(244, 252, 255, 0.84)'
        : isDunes
          ? layer === 0
            ? 'rgba(246, 206, 134, 0.42)'
            : 'rgba(255, 218, 146, 0.56)'
          : rgbCss(rimRgb.r, rimRgb.g, rimRgb.b, layer === 0 ? 0.38 : 0.52);

      for (let i = 0; i < stepLefts.length; i++) {
        ctx.fillRect(stepLefts[i], stepYs[i], stepRights[i] - stepLefts[i] + 1, capH);
      }
    }
  }

  // -------------------------------------------------------------------------
  // 2. Blocky Minecraft Dungeons Terrain (Pixel-Block Checkerboard + Mossy
  //    Stone-Brick / Sandstone-Brick / Frozen-Basalt Cliff Shading)
  // -------------------------------------------------------------------------

  private drawTerrain(ctx: CanvasRenderingContext2D, terrain: TerrainLike): void {
    const center = this.playerState ? this.playerState.pos : { x: 0, y: 0, z: 0 };
    const baseIx = Math.floor(center.x / TERRAIN_STEP);
    const baseIz = Math.floor(center.z / TERRAIN_STEP);
    const baseX = baseIx * TERRAIN_STEP;
    const baseZ = baseIz * TERRAIN_STEP;
    const halfCells = TERRAIN_STEPS >> 1;

    // Sample world heights & transform all grid vertices into camera space once
    const camX = this.camX;
    const camY = this.camY;
    const camZ = this.camZ;
    const rx = this.rightX;
    const ry = this.rightY;
    const rz = this.rightZ;
    const ux = this.upX;
    const uy = this.upY;
    const uz = this.upZ;
    const fx = this.fwdX;
    const fy = this.fwdY;
    const fz = this.fwdZ;

    for (let gz = 0; gz < TERRAIN_COLS; gz++) {
      const wz = baseZ + (gz - halfCells) * TERRAIN_STEP;
      const rowOff = gz * TERRAIN_COLS;
      for (let gx = 0; gx < TERRAIN_COLS; gx++) {
        const wx = baseX + (gx - halfCells) * TERRAIN_STEP;
        const wy = terrain.sampleHeight(wx, wz);
        const idx = rowOff + gx;
        this.gridWx[idx] = wx;
        this.gridWy[idx] = wy;
        this.gridWz[idx] = wz;

        const dx = wx - camX;
        const dy = wy - camY;
        const dz = wz - camZ;
        this.gridCx[idx] = dx * rx + dy * ry + dz * rz;
        this.gridCy[idx] = dx * ux + dy * uy + dz * uz;
        this.gridCz[idx] = dx * fx + dy * fy + dz * fz;
      }
    }

    const visible = this.terrainVisibleTris;
    visible.length = 0;
    let poolIdx = 0;

    // Directional sunlight vector matching sky sun position
    const lightX = 0.52;
    const lightY = 0.74;
    const lightZ = -0.43;
    const w = this.viewportWidth;
    const h = this.viewportHeight;
    const halfW = w * 0.5;
    const halfH = h * 0.5;
    const fl = this.focalLen;
    const wallStart = terrain.wallStartRadius;
    const arenaRadius = terrain.arenaRadius;
    const isHighlands = this.biomeId === 'highlands';
    const isDunes = this.biomeId === 'dunes';
    const isFrost = this.biomeId === 'frostbite';

    const emitTri = (
      ia: number,
      ib: number,
      ic: number,
      worldIx: number,
      worldIz: number,
      triSub: number,
    ): void => {
      const cza = this.gridCz[ia];
      const czb = this.gridCz[ib];
      const czc = this.gridCz[ic];
      if (cza < NEAR_CLIP_Z && czb < NEAR_CLIP_Z && czc < NEAR_CLIP_Z) return;

      const ax = this.gridWx[ia];
      const ay = this.gridWy[ia];
      const az = this.gridWz[ia];
      const bx = this.gridWx[ib];
      const by = this.gridWy[ib];
      const bz = this.gridWz[ib];
      const cx = this.gridWx[ic];
      const cy = this.gridWy[ic];
      const cz = this.gridWz[ic];

      // Exact geometric triangle normal for crisp low-poly voxel faceting
      const e1x = bx - ax;
      const e1y = by - ay;
      const e1z = bz - az;
      const e2x = cx - ax;
      const e2y = cy - ay;
      const e2z = cz - az;
      let nx = e1y * e2z - e1z * e2y;
      let ny = e1z * e2x - e1x * e2z;
      let nz = e1x * e2y - e1y * e2x;
      if (ny < 0) {
        nx = -nx;
        ny = -ny;
        nz = -nz;
      }
      const nLen = Math.hypot(nx, ny, nz) || 1;
      nx /= nLen;
      ny /= nLen;
      nz /= nLen;

      const mx = (ax + bx + cx) * 0.333333;
      const my = (ay + by + cy) * 0.333333;
      const mz = (az + bz + cz) * 0.333333;

      // Scale-invariant backface cull for hidden reverse slopes of steep hills
      const toCamX = camX - mx;
      const toCamY = camY - my;
      const toCamZ = camZ - mz;
      const approxDist = Math.max(4, (Math.abs(cza) + Math.abs(czb) + Math.abs(czc)) * 0.333333);
      if (toCamX * nx + toCamY * ny + toCamZ * nz < -0.06 * approxDist) return;

      const slot = this.terrainTriPool[poolIdx];
      const cxa = this.gridCx[ia];
      const cya = this.gridCy[ia];
      const cxb = this.gridCx[ib];
      const cyb = this.gridCy[ib];
      const cxc = this.gridCx[ic];
      const cyc = this.gridCy[ic];

      let minX: number;
      let maxX: number;
      let minY: number;
      let maxY: number;
      let depth: number;

      if (cza >= NEAR_CLIP_Z && czb >= NEAR_CLIP_Z && czc >= NEAR_CLIP_Z) {
        const invA = fl / cza;
        const invB = fl / czb;
        const invC = fl / czc;
        const sx0 = halfW + cxa * invA;
        const sy0 = halfH - cya * invA;
        const sx1 = halfW + cxb * invB;
        const sy1 = halfH - cyb * invB;
        const sx2 = halfW + cxc * invC;
        const sy2 = halfH - cyc * invC;

        minX = sx0 < sx1 ? (sx0 < sx2 ? sx0 : sx2) : (sx1 < sx2 ? sx1 : sx2);
        maxX = sx0 > sx1 ? (sx0 > sx2 ? sx0 : sx2) : (sx1 > sx2 ? sx1 : sx2);
        minY = sy0 < sy1 ? (sy0 < sy2 ? sy0 : sy2) : (sy1 < sy2 ? sy1 : sy2);
        maxY = sy0 > sy1 ? (sy0 > sy2 ? sy0 : sy2) : (sy1 > sy2 ? sy1 : sy2);
        if (maxX < -40 || minX > w + 40 || maxY < -40 || minY > h + 40) return;

        slot.count = 3;
        slot.x0 = sx0;
        slot.y0 = sy0;
        slot.x1 = sx1;
        slot.y1 = sy1;
        slot.x2 = sx2;
        slot.y2 = sy2;
        depth = (cza + czb + czc) * 0.333333;
      } else {
        // Near-plane polygon clipping against z = NEAR_CLIP_Z (3 or 4 output vertices)
        const inX = this.clipInX;
        const inY = this.clipInY;
        const inZ = this.clipInZ;
        inX[0] = cxa;
        inX[1] = cxb;
        inX[2] = cxc;
        inY[0] = cya;
        inY[1] = cyb;
        inY[2] = cyc;
        inZ[0] = cza;
        inZ[1] = czb;
        inZ[2] = czc;
        let outCount = 0;
        let zSum = 0;
        minX = 1e9;
        maxX = -1e9;
        minY = 1e9;
        maxY = -1e9;

        for (let k = 0; k < 3; k++) {
          const n = (k + 1) % 3;
          const z0 = inZ[k];
          const z1 = inZ[n];
          const inside0 = z0 >= NEAR_CLIP_Z;
          const inside1 = z1 >= NEAR_CLIP_Z;

          if (inside0) {
            const inv = fl / z0;
            const px = halfW + inX[k] * inv;
            const py = halfH - inY[k] * inv;
            if (outCount === 0) {
              slot.x0 = px;
              slot.y0 = py;
            } else if (outCount === 1) {
              slot.x1 = px;
              slot.y1 = py;
            } else if (outCount === 2) {
              slot.x2 = px;
              slot.y2 = py;
            } else {
              slot.x3 = px;
              slot.y3 = py;
            }
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
            zSum += z0;
            outCount++;
          }

          if (inside0 !== inside1) {
            const t = (NEAR_CLIP_Z - z0) / (z1 - z0);
            const ix = inX[k] + (inX[n] - inX[k]) * t;
            const iy = inY[k] + (inY[n] - inY[k]) * t;
            const inv = fl / NEAR_CLIP_Z;
            const px = halfW + ix * inv;
            const py = halfH - iy * inv;
            if (outCount === 0) {
              slot.x0 = px;
              slot.y0 = py;
            } else if (outCount === 1) {
              slot.x1 = px;
              slot.y1 = py;
            } else if (outCount === 2) {
              slot.x2 = px;
              slot.y2 = py;
            } else {
              slot.x3 = px;
              slot.y3 = py;
            }
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
            zSum += NEAR_CLIP_Z;
            outCount++;
          }
        }
        if (outCount < 3 || maxX < -40 || minX > w + 40 || maxY < -40 || minY > h + 40) return;
        slot.count = outCount;
        depth = zSum / outCount;
      }

      // World-locked Minecraft Dungeons pixel-block tile checkerboard + voxel variation
      const tileChecker = ((worldIx + worldIz) & 1) === 0 ? 1 : -1;
      const cellHash = hash2D(worldIx, worldIz);
      const facetHash = hash2D(worldIx * 2 + triSub, worldIz * 2 + triSub);
      const distR = Math.hypot(mx, mz);
      const band = Math.sin(my * 0.42 + mx * 0.045 + mz * 0.03) * 0.5 + 0.5;
      // Subtle grass/sand/snow voxel block checkerboard mix so ground reads like chunky blocks
      const checkerMix = clamp(
        band * 0.48 + (tileChecker > 0 ? 0.3 : 0.06) + cellHash * 0.22,
        0,
        1,
      );
      let baseCol = mixRgb(this.groundPrimaryRgb, this.groundSecondaryRgb, checkerMix);

      // Sunlit spawn-valley dungeon courtyard highlight or high ridge warmth / glacial sheen
      if (distR < 17) {
        baseCol = mixRgb(baseCol, this.accentRgb, (1 - distR / 17) * (isFrost ? 0.1 : 0.14));
      } else if (my > 7.5 && ny > 0.85) {
        baseCol = mixRgb(
          baseCol,
          isFrost ? this.sunRgb : this.accentRgb,
          clamp((my - 7.5) / 14, 0, isFrost ? 0.24 : 0.24),
        );
      }

      // Mossy stone-brick / chiseled sandstone-brick / frozen fortress-brick cliff shading
      let brickShade = tileChecker * 0.042 + (triSub === 0 ? 0.014 : -0.014);
      const brickCourse = Math.floor(my * 0.72);
      const brickAlt = ((worldIx + worldIz + brickCourse) & 1) === 0 ? 1 : -1;
      if (ny < 0.9) {
        const slopeT = clamp((0.9 - ny) / 0.22, 0, 1);
        baseCol = mixRgb(baseCol, this.slopeRgb, slopeT);
        // Alternating stone-brick / sandstone-brick block courses on slopes
        brickShade += brickAlt * 0.075 * slopeT;
        if (isHighlands && cellHash > 0.58) {
          // Mossy green cobble patch clinging to stone dungeon bricks
          baseCol = mixRgb(baseCol, this.groundPrimaryRgb, slopeT * 0.34);
        } else if (isFrost && cellHash > 0.62) {
          // Icy cyan packed-ice vein in frozen fortress cliff bricks
          baseCol = mixRgb(baseCol, this.accentRgb, slopeT * 0.22);
        }
      }
      if (ny < 0.73) {
        const cliffT = clamp((0.73 - ny) / 0.24, 0, 1);
        baseCol = mixRgb(baseCol, this.cliffRgb, cliffT);
        brickShade += ((brickCourse & 1) === 0 ? 0.06 : -0.06) * cliffT;
      }
      if (distR > wallStart - 4) {
        const rimT = clamp((distR - (wallStart - 4)) / Math.max(1, arenaRadius - wallStart + 4), 0, 1);
        baseCol = mixRgb(baseCol, this.cliffRgb, rimT * 0.86);
        brickShade += brickAlt * 0.095 * rimT;
        if (isDunes && (brickCourse & 3) === 0) {
          // Chiseled warm gold temple course stripe along canyon wall
          baseCol = mixRgb(baseCol, this.accentRgb, rimT * 0.26);
        }
      }

      // Directional Minecraft Dungeons moody sunlight + hemisphere bounce + warm/cool tint
      const ndl = clamp(nx * lightX + ny * lightY + nz * lightZ, 0, 1);
      const hemi = 0.5 + 0.5 * ny;
      const shade = 0.42 + ndl * 0.62 + hemi * 0.14 + (facetHash - 0.5) * 0.06 + brickShade;
      let lit: RGB = {
        r: baseCol.r * shade,
        g: baseCol.g * shade,
        b: baseCol.b * shade,
      };
      if (ndl > 0.7) {
        lit = mixRgb(lit, this.sunRgb, (ndl - 0.7) * 0.34);
      } else if (ndl < 0.38) {
        lit = mixRgb(lit, this.ambientRgb, (0.38 - ndl) * 0.3);
      }

      // Smooth horizon atmospheric fog
      const fogRaw = clamp((depth - 24) / 62, 0, 0.84);
      const fogT = fogRaw * (0.55 + 0.45 * fogRaw);
      const finalRgb = mixRgb(lit, this.fogRgb, fogT);

      slot.depth = depth;
      slot.color = rgbCss(finalRgb.r, finalRgb.g, finalRgb.b);
      visible.push(slot);
      poolIdx++;
    };

    for (let gz = 0; gz < TERRAIN_STEPS; gz++) {
      const worldIz = baseIz + gz - halfCells;
      const row0 = gz * TERRAIN_COLS;
      const row1 = row0 + TERRAIN_COLS;
      for (let gx = 0; gx < TERRAIN_STEPS; gx++) {
        const worldIx = baseIx + gx - halfCells;
        const i00 = row0 + gx;
        const i10 = i00 + 1;
        const i01 = row1 + gx;
        const i11 = i01 + 1;

        // World-locked alternating triangulation for crisp faceted voxel block slopes
        if (((worldIx + worldIz) & 1) === 0) {
          emitTri(i00, i10, i11, worldIx, worldIz, 0);
          emitTri(i00, i11, i01, worldIx, worldIz, 1);
        } else {
          emitTri(i00, i10, i01, worldIx, worldIz, 0);
          emitTri(i10, i11, i01, worldIx, worldIz, 1);
        }
      }
    }

    visible.sort((a, b) => b.depth - a.depth);
    ctx.lineWidth = 0.75;
    ctx.lineJoin = 'miter';
    for (let i = 0; i < visible.length; i++) {
      const t = visible[i];
      ctx.fillStyle = t.color;
      ctx.strokeStyle = t.color;
      ctx.beginPath();
      ctx.moveTo(t.x0, t.y0);
      ctx.lineTo(t.x1, t.y1);
      ctx.lineTo(t.x2, t.y2);
      if (t.count === 4) {
        ctx.lineTo(t.x3, t.y3);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
  }

  // -------------------------------------------------------------------------
  // 3. Ground Layers (Holy Aura, Hazards, Double-Ring Shockwaves & Telegraphs)
  // -------------------------------------------------------------------------

  private drawProjectedCircle(
    ctx: CanvasRenderingContext2D,
    wx: number,
    wy: number,
    wz: number,
    radius: number,
    strokeStyle: string,
    lineWidth: number,
    fillStyle?: string,
    progress = 1,
    angleOffset = 0,
    dashed = false,
  ): void {
    const segs = 22;
    const maxStep = Math.max(2, Math.round(segs * clamp(progress, 0, 1)));
    ctx.save();
    if (dashed) {
      ctx.setLineDash([8, 6]);
    }
    ctx.beginPath();
    let started = false;
    for (let i = 0; i <= maxStep; i++) {
      const a = angleOffset + (i / segs) * Math.PI * 2;
      const p = this.projectRaw(wx + Math.cos(a) * radius, wy, wz + Math.sin(a) * radius);
      if (!p) continue;
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else {
        ctx.lineTo(p.x, p.y);
      }
    }
    if (!started) {
      ctx.restore();
      return;
    }
    if (progress >= 0.999) ctx.closePath();
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (lineWidth > 0) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawProjectedPolygon(
    ctx: CanvasRenderingContext2D,
    wx: number,
    wy: number,
    wz: number,
    radius: number,
    sides: number,
    strokeStyle: string,
    lineWidth: number,
    fillStyle?: string,
    angleOffset = 0,
  ): void {
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < sides; i++) {
      const a = angleOffset + (i / sides) * Math.PI * 2;
      const p = this.projectRaw(wx + Math.cos(a) * radius, wy, wz + Math.sin(a) * radius);
      if (!p) continue;
      if (!started) {
        ctx.moveTo(p.x, p.y);
        started = true;
      } else {
        ctx.lineTo(p.x, p.y);
      }
    }
    if (!started) return;
    ctx.closePath();
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fill();
    }
    if (lineWidth > 0) {
      ctx.strokeStyle = strokeStyle;
      ctx.lineWidth = lineWidth;
      ctx.stroke();
    }
  }

  private drawMenuPedestal(ctx: CanvasRenderingContext2D): void {
    if (!this.menuShowcase || !this.playerState) return;
    const cx = this.playerState.pos.x;
    const cy = this.playerState.pos.y + 0.05;
    const cz = this.playerState.pos.z;
    const t = this.animTime;
    const emote = clamp(this.menuShowcase.emotePulse, 0, 1.5);
    const breath = 0.5 + 0.5 * Math.sin(t * 2.8);
    const glow = clamp(0.62 + breath * 0.24 + emote * 0.42, 0, 1.35);

    ctx.save();

    // Subtle dark grounded dais shadow beneath the octagonal stone pedestal
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy - 0.02,
      cz,
      1.84,
      8,
      'rgba(0, 0, 0, 0)',
      0,
      'rgba(0, 0, 0, 0.32)',
      Math.PI / 8,
    );

    // Outer stone octagonal dais base
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy,
      cz,
      1.62,
      8,
      'rgba(96, 102, 120, 0.88)',
      2.2,
      'rgba(30, 34, 46, 0.78)',
      Math.PI / 8,
    );

    // Inner beveled stone-gold tier
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy + 0.03,
      cz,
      1.38,
      8,
      `rgba(248, 200, 74, ${clamp(0.45 + glow * 0.35, 0, 1).toFixed(3)})`,
      1.8,
      'rgba(40, 46, 62, 0.76)',
      Math.PI / 8,
    );

    // Rotating outer gold rune halo & crisp octagonal ring
    const outerR = 1.24 + emote * 0.06 + breath * 0.02;
    const outerRot = t * 0.28;
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy + 0.05,
      cz,
      outerR,
      8,
      `rgba(255, 214, 78, ${clamp(0.24 + glow * 0.22, 0, 0.65).toFixed(3)})`,
      7.2,
      undefined,
      outerRot,
    );
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy + 0.055,
      cz,
      outerR,
      8,
      `rgba(255, 224, 102, ${clamp(0.68 + glow * 0.28, 0, 1).toFixed(3)})`,
      2.4,
      undefined,
      outerRot,
    );

    // Counter-rotating inner emerald rune glyph ring
    const innerR = 0.88 + emote * 0.05;
    const innerRot = -t * 0.42;
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy + 0.06,
      cz,
      innerR,
      8,
      `rgba(56, 242, 168, ${clamp(0.2 + glow * 0.22, 0, 0.58).toFixed(3)})`,
      5.5,
      `rgba(46, 224, 148, ${clamp(0.1 + glow * 0.14, 0, 0.34).toFixed(3)})`,
      innerRot,
    );
    this.drawProjectedPolygon(
      ctx,
      cx,
      cy + 0.065,
      cz,
      innerR,
      8,
      `rgba(94, 255, 192, ${clamp(0.65 + glow * 0.3, 0, 1).toFixed(3)})`,
      2.0,
      undefined,
      innerRot,
    );

    // Orbiting gold & emerald pixel rune glyphs around the ring
    const glyphR = (outerR + innerR) * 0.5;
    const glyphAlpha = clamp(0.68 + glow * 0.32, 0, 1);
    for (let i = 0; i < 8; i++) {
      const a = outerRot + (i / 8) * Math.PI * 2 + Math.PI / 8;
      const gp = this.projectRaw(cx + Math.cos(a) * glyphR, cy + 0.07, cz + Math.sin(a) * glyphR);
      if (!gp) continue;
      const sz = clamp((0.16 / gp.z) * this.focalLen, 3, 12) * (0.9 + emote * 0.25);
      const isEmerald = i % 2 === 0;
      const frontCol = isEmerald
        ? `rgba(74, 255, 178, ${glyphAlpha.toFixed(3)})`
        : `rgba(255, 220, 96, ${glyphAlpha.toFixed(3)})`;
      const topCol = isEmerald
        ? `rgba(205, 255, 232, ${glyphAlpha.toFixed(3)})`
        : `rgba(255, 248, 200, ${glyphAlpha.toFixed(3)})`;
      voxelCube(ctx, gp.x, gp.y, sz, frontCol, topCol, undefined, '#1b1d26', 1);
    }

    // 4 subtle corner rune stone pillars on the diagonal corners of the octagonal dais
    for (let i = 0; i < 4; i++) {
      const a = Math.PI / 4 + i * (Math.PI / 2);
      const px = cx + Math.cos(a) * 1.54;
      const pz = cz + Math.sin(a) * 1.54;
      const bp = this.projectRaw(px, cy, pz);
      const tp = this.projectRaw(px, cy + 0.26, pz);
      if (!bp || !tp) continue;
      const stoneW = clamp((0.3 / bp.z) * this.focalLen, 6, 28);
      const stoneH = Math.max(4, bp.y - tp.y + stoneW * 0.48);
      voxelBox(
        ctx,
        bp.x - stoneW * 0.5,
        tp.y - stoneW * 0.24,
        stoneW,
        stoneH,
        '#4c5266',
        '#757d96',
        '#343948',
        '#181a24',
        1.2,
      );
      // Tiny glowing gold/emerald rune inlay cap pixel
      const capPulse = clamp(0.55 + 0.35 * Math.sin(t * 3.6 + i * 1.57) + emote * 0.4, 0, 1);
      const inlay = Math.max(2.5, stoneW * 0.42);
      ctx.fillStyle =
        i % 2 === 0
          ? `rgba(76, 255, 182, ${capPulse.toFixed(3)})`
          : `rgba(255, 218, 92, ${capPulse.toFixed(3)})`;
      ctx.fillRect(tp.x - inlay * 0.5, tp.y - inlay * 0.5, inlay, inlay * 0.65);
    }

    ctx.restore();
  }

  private drawGroundLayers(ctx: CanvasRenderingContext2D): void {
    // Camp Rune Pedestal Ring (Start Menu showcase only; hidden during gameplay)
    if (this.menuShowcase !== null && this.playerState) {
      this.drawMenuPedestal(ctx);
    }

    // Persistent Holy Aura with pulsing outer halo & rotating inner rune ring
    if (this.holyAuraActive && this.holyAuraRadius > 0) {
      const pulse = 1 + Math.sin(this.animTime * 4.5) * 0.04;
      const r = this.holyAuraRadius * pulse;
      this.drawProjectedCircle(
        ctx,
        this.holyAuraPos.x,
        this.holyAuraPos.y + 0.16,
        this.holyAuraPos.z,
        r,
        'rgba(255, 238, 125, 0.78)',
        3,
        'rgba(255, 235, 120, 0.13)',
      );
      this.drawProjectedCircle(
        ctx,
        this.holyAuraPos.x,
        this.holyAuraPos.y + 0.18,
        this.holyAuraPos.z,
        r * 0.72,
        'rgba(255, 250, 200, 0.65)',
        2,
        undefined,
        1,
        this.animTime * 1.4,
        true,
      );
    }

    // Active Ground Hazards (Flamewalker ember pools, holy pools, sandstorm pillars)
    for (let i = 0; i < this.hazards.length; i++) {
      const hz = this.hazards[i];
      if (!hz.alive) continue;
      const flicker = 0.88 + Math.sin(this.animTime * 16 + hz.id * 1.9) * 0.12;
      const rad = Math.max(0.75, hz.radius) * flicker;
      if (hz.kind === 'flame_trail') {
        this.drawProjectedCircle(
          ctx,
          hz.pos.x,
          hz.pos.y + 0.12,
          hz.pos.z,
          rad,
          'rgba(255, 118, 36, 0.72)',
          2.2,
          'rgba(255, 72, 18, 0.28)',
        );
        this.drawProjectedCircle(
          ctx,
          hz.pos.x,
          hz.pos.y + 0.15,
          hz.pos.z,
          rad * 0.56,
          'rgba(255, 224, 96, 0.78)',
          1.4,
          'rgba(255, 188, 56, 0.3)',
        );
      } else if (hz.kind === 'frost_trail') {
        const lifeRatio = clamp(1 - hz.lifetime / Math.max(0.01, hz.maxLifetime), 0, 1);
        const frostFade = Math.min(1, lifeRatio * 3.0);
        const frostRad = Math.max(0.8, hz.radius) * frostFade * (0.94 + Math.sin(this.animTime * 7.5 + hz.id * 2.1) * 0.06);
        this.drawProjectedCircle(
          ctx,
          hz.pos.x,
          hz.pos.y + 0.11,
          hz.pos.z,
          frostRad,
          `rgba(124, 238, 255, ${(0.84 * frostFade).toFixed(2)})`,
          2.4,
          `rgba(124, 238, 255, ${(0.3 * frostFade).toFixed(2)})`,
        );
        this.drawProjectedCircle(
          ctx,
          hz.pos.x,
          hz.pos.y + 0.14,
          hz.pos.z,
          frostRad * 0.62,
          `rgba(207, 249, 255, ${(0.88 * frostFade).toFixed(2)})`,
          1.6,
          `rgba(207, 249, 255, ${(0.24 * frostFade).toFixed(2)})`,
          1,
          this.animTime * 0.7 + hz.id,
          true,
        );
      } else if (hz.kind === 'holy_pool') {
        this.drawProjectedCircle(
          ctx,
          hz.pos.x,
          hz.pos.y + 0.14,
          hz.pos.z,
          rad,
          'rgba(255, 236, 128, 0.72)',
          2.4,
          'rgba(255, 232, 110, 0.22)',
        );
      } else {
        const isIcePillar =
          this.biomeId === 'frostbite' || (hz.color !== undefined && (hz.color & 0xff) > ((hz.color >> 16) & 0xff) + 40);
        this.drawProjectedCircle(
          ctx,
          hz.pos.x,
          hz.pos.y + 0.14,
          hz.pos.z,
          rad,
          isIcePillar ? 'rgba(84, 227, 255, 0.82)' : 'rgba(255, 152, 58, 0.75)',
          2.6,
          isIcePillar ? 'rgba(69, 212, 255, 0.26)' : 'rgba(255, 110, 40, 0.24)',
        );
      }
    }

    // Double-ring shockwaves & boss attack telegraph rings
    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      const t = clamp(r.age / Math.max(0.01, r.duration), 0, 1);
      const easeOut = 1 - (1 - t) * (1 - t);
      ctx.save();
      if (r.telegraph) {
        const pulse = 0.55 + Math.sin(t * Math.PI * 8) * 0.25;
        ctx.globalAlpha = pulse;
        this.drawProjectedCircle(
          ctx,
          r.x,
          r.y,
          r.z,
          r.endR,
          r.color,
          3.2,
          'rgba(255, 48, 64, 0.2)',
        );
        // Expanding inner timing circle shows exact telegraph charge
        ctx.globalAlpha = 0.75;
        this.drawProjectedCircle(
          ctx,
          r.x,
          r.y + 0.04,
          r.z,
          Math.max(0.3, r.endR * t),
          '#ff9a80',
          2,
          'rgba(255, 65, 55, 0.16)',
        );
      } else {
        const outerRad = r.startR + (r.endR - r.startR) * easeOut;
        ctx.globalAlpha = (1 - t) * 0.92;
        this.drawProjectedCircle(
          ctx,
          r.x,
          r.y,
          r.z,
          outerRad,
          r.color,
          Math.max(1.5, 5.2 * (1 - t * 0.6)),
        );
        if (r.doubleRing) {
          // Bright fast white-gold inner core ring
          const innerT = clamp(t * 1.25, 0, 1);
          const innerRad = r.startR * 0.6 + (r.endR * 0.78 - r.startR * 0.6) * innerT;
          ctx.globalAlpha = (1 - innerT) * 0.95;
          this.drawProjectedCircle(
            ctx,
            r.x,
            r.y + 0.08,
            r.z,
            innerRad,
            r.innerColor,
            Math.max(1.2, 3.4 * (1 - innerT * 0.5)),
          );
        }
      }
      ctx.restore();
    }
  }

  // -------------------------------------------------------------------------
  // 4. Blocky Minecraft Dungeons Voxel Props (Creeper Woods / Desert Temple / Lone Fortress)
  // -------------------------------------------------------------------------

  private queueProps(cmds: DrawCmd[]): void {
    const w = this.viewportWidth;
    const t = this.animTime;
    for (let i = 0; i < this.props.length; i++) {
      const pr = this.props[i];
      const p = this.projectRaw(pr.x, pr.y, pr.z);
      const maxDist =
        pr.kind === 'flower' ||
        pr.kind === 'grass' ||
        pr.kind === 'tuft' ||
        pr.kind === 'crystal' ||
        pr.kind === 'ice_shard'
          ? 56
          : 92;
      if (!p || p.z > maxDist) continue;
      if (p.x < -140 || p.x > w + 140) continue;

      const s = clamp((this.focalLen / p.z) * pr.scale, 1.4, 105);
      const fogA = clamp(1 - (p.z - 28) / 68, 0.3, 1);
      const sway = Math.sin(t * 2.0 + pr.phase + pr.x * 0.08) * 0.09;
      const lw = clamp(s * 0.05, 0.7, 2.0);
      const outline = '#0c1018';

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          ctx.save();
          ctx.globalAlpha = fogA;

          if (pr.kind === 'tree') {
            // Square voxel ground shadow
            ctx.fillStyle = 'rgba(0,0,0,0.24)';
            ctx.fillRect(p.x - s * 1.05, p.y - s * 0.14, s * 2.1, s * 0.34);

            const sw1 = sway * s * 0.32;
            const sw2 = sway * s * 0.68;
            const sw3 = sway * s * 1.0;

            // Blocky Oak/Spruce bark trunk with vertical bark pixel stripes
            voxelBox(
              ctx,
              p.x - s * 0.28,
              p.y - s * 1.65,
              s * 0.56,
              s * 1.65,
              '#6b4528',
              '#825735',
              '#492d18',
              outline,
              lw,
            );
            ctx.fillStyle = '#52331b';
            ctx.fillRect(p.x - s * 0.14, p.y - s * 1.5, s * 0.09, s * 1.35);
            ctx.fillRect(p.x + s * 0.06, p.y - s * 1.38, s * 0.08, s * 1.15);

            if (pr.variant < 2) {
              // Stacked blocky Minecraft Spruce Tree tiers (strict horizontal leaf blocks!)
              const tiers: [number, number, number, number, string, string, string][] = [
                [1.3, 1.0, 2.38, sw1, '#226b36', '#338d46', '#164a25'],
                [2.26, 0.96, 1.88, sw2, '#2b7f3e', '#3ea14f', '#1c592c'],
                [3.16, 0.88, 1.3, sw2 * 1.25, '#379447', '#4eb55c', '#246833'],
                [3.98, 0.72, 0.72, sw3, '#44a852', '#64c96b', '#2e7c3c'],
              ];
              for (let k = 0; k < tiers.length; k++) {
                const [yBot, bh, bw, sw, front, top, side] = tiers[k];
                const bx = p.x - s * bw * 0.5 + sw;
                const by = p.y - s * (yBot + bh);
                voxelBox(ctx, bx, by, s * bw, s * bh, front, top, side, outline, lw);
                // Crisp Minecraft leaf pixel checkerboard speckles
                ctx.fillStyle = top;
                ctx.fillRect(bx + s * bw * 0.14, by + s * bh * 0.28, s * 0.24, s * 0.22);
                ctx.fillStyle = side;
                ctx.fillRect(bx + s * bw * 0.56, by + s * bh * 0.44, s * 0.24, s * 0.22);
              }
            } else {
              // Classic blocky Minecraft Oak Tree canopy (stacked wide cube + narrower crown cube)
              const bw1 = 2.48;
              const bh1 = 1.48;
              const bx1 = p.x - s * bw1 * 0.5 + sw1;
              const by1 = p.y - s * (1.42 + bh1);
              voxelBox(ctx, bx1, by1, s * bw1, s * bh1, '#318a41', '#4ab356', '#21632f', outline, lw);
              // Leaf pixel blocks on front face
              ctx.fillStyle = '#4ab356';
              ctx.fillRect(bx1 + s * 0.28, by1 + s * 0.34, s * 0.32, s * 0.3);
              ctx.fillRect(bx1 + s * 1.22, by1 + s * 0.26, s * 0.34, s * 0.3);
              ctx.fillStyle = '#21632f';
              ctx.fillRect(bx1 + s * 0.74, by1 + s * 0.78, s * 0.34, s * 0.32);

              const bw2 = 1.66;
              const bh2 = 1.02;
              const bx2 = p.x - s * bw2 * 0.5 + sw2;
              const by2 = by1 - s * bh2 + s * 0.04;
              voxelBox(ctx, bx2, by2, s * bw2, s * bh2, '#3d9d4b', '#5cc464', '#2a7338', outline, lw);
              ctx.fillStyle = '#5cc464';
              ctx.fillRect(bx2 + s * 0.26, by2 + s * 0.24, s * 0.28, s * 0.26);
            }
          } else if (pr.kind === 'bush') {
            ctx.fillStyle = 'rgba(0,0,0,0.2)';
            ctx.fillRect(p.x - s * 0.8, p.y - s * 0.1, s * 1.6, s * 0.26);
            const bSw = sway * s * 0.24;
            voxelBox(
              ctx,
              p.x - s * 0.78 + bSw,
              p.y - s * 0.76,
              s * 1.56,
              s * 0.76,
              '#29783b',
              '#43a351',
              '#1b542a',
              outline,
              lw,
            );
            voxelBox(
              ctx,
              p.x - s * 0.46 + bSw * 1.3,
              p.y - s * 1.12,
              s * 0.92,
              s * 0.42,
              '#369445',
              '#54bf5e',
              '#236b32',
              outline,
              lw,
            );
            if (pr.variant === 0) {
              // Square pixel dungeon berries
              ctx.fillStyle = '#ff5268';
              ctx.fillRect(p.x - s * 0.42 + bSw, p.y - s * 0.54, s * 0.18, s * 0.18);
              ctx.fillRect(p.x + s * 0.22 + bSw, p.y - s * 0.46, s * 0.16, s * 0.16);
              ctx.fillRect(p.x - s * 0.06 + bSw, p.y - s * 0.92, s * 0.16, s * 0.16);
            }
          } else if (pr.kind === 'ruin') {
            // Creeper Woods: Mossy stone-brick dungeon ruin pillar topped with flickering voxel torch!
            ctx.fillStyle = 'rgba(0,0,0,0.26)';
            ctx.fillRect(p.x - s * 0.85, p.y - s * 0.12, s * 1.7, s * 0.3);

            // Stepped mossy cobblestone plinth
            voxelBox(
              ctx,
              p.x - s * 0.7,
              p.y - s * 0.46,
              s * 1.4,
              s * 0.46,
              '#646e75',
              '#7e8a91',
              '#485057',
              outline,
              lw,
            );

            // 4 stacked stone-brick courses with mortar lines & mossy green pixel patches
            const courses = 4;
            const courseH = s * 0.62;
            const colW = s * 1.04;
            for (let c = 0; c < courses; c++) {
              const cy = p.y - s * 0.46 - (c + 1) * courseH;
              const front = c % 2 === 0 ? '#747f87' : '#6a757d';
              voxelBox(ctx, p.x - colW * 0.5, cy, colW, courseH, front, '#8d99a1', '#4c545c', outline, lw);
              // Vertical brick mortar seam alternating each row
              const seamX = c % 2 === 0 ? p.x - s * 0.08 : p.x + s * 0.16;
              ctx.fillStyle = '#3c434a';
              ctx.fillRect(seamX, cy, Math.max(1, s * 0.06), courseH);
              // Mossy green cobble pixel patches
              if (((c + pr.variant) & 1) === 0) {
                ctx.fillStyle = '#4f9142';
                ctx.fillRect(p.x - colW * 0.44, cy + s * 0.08, s * 0.3, s * 0.2);
                ctx.fillStyle = '#68ad53';
                ctx.fillRect(p.x - colW * 0.36, cy + s * 0.06, s * 0.14, s * 0.12);
              }
            }

            // Mossy stone capital slab
            const capY = p.y - s * 0.46 - courses * courseH - s * 0.3;
            voxelBox(
              ctx,
              p.x - s * 0.66,
              capY,
              s * 1.32,
              s * 0.3,
              '#6d7880',
              '#599c49',
              '#485058',
              outline,
              lw,
            );

            // Flickering Minecraft Voxel Torch perched on top of the mossy ruin!
            const flick = 0.85 + Math.sin(t * 17 + pr.phase) * 0.18;
            const torchBaseY = capY;
            const flameY = torchBaseY - s * 0.68;
            // Warm square amber torchlight glow halo
            ctx.fillStyle = `rgba(255, 162, 48, ${(0.22 * flick).toFixed(2)})`;
            ctx.fillRect(p.x - s * 0.58 * flick, flameY - s * 0.52 * flick, s * 1.16 * flick, s * 1.16 * flick);
            // Square dark-oak torch stick
            voxelBox(
              ctx,
              p.x - s * 0.09,
              torchBaseY - s * 0.58,
              s * 0.18,
              s * 0.58,
              '#6e4422',
              '#8c5b32',
              '#4a2c14',
              outline,
              Math.max(0.8, lw * 0.8),
            );
            // Flickering voxel flame cube (orange outer + bright yellow core)
            const flSize = s * 0.28 * flick;
            voxelCube(ctx, p.x, flameY, flSize, '#ff6d1f', '#ffd242', '#cc3e12');
            ctx.fillStyle = '#fff9c4';
            ctx.fillRect(p.x - flSize * 0.25, flameY - flSize * 0.25, flSize * 0.5, flSize * 0.5);
          } else if (pr.kind === 'pillar') {
            // Desert Temple: Chiseled sandstone temple brick pillar + flickering fire brazier!
            ctx.fillStyle = 'rgba(0,0,0,0.24)';
            ctx.fillRect(p.x - s * 0.85, p.y - s * 0.12, s * 1.7, s * 0.3);

            // Stepped sandstone temple base
            voxelBox(
              ctx,
              p.x - s * 0.72,
              p.y - s * 0.44,
              s * 1.44,
              s * 0.44,
              '#c99658',
              '#e8be80',
              '#996a38',
              outline,
              lw,
            );

            // Stacked chiseled sandstone brick courses
            const courses = 4;
            const courseH = s * 0.62;
            const colW = s * 1.02;
            for (let c = 0; c < courses; c++) {
              const cy = p.y - s * 0.44 - (c + 1) * courseH;
              voxelBox(
                ctx,
                p.x - colW * 0.5,
                cy,
                colW,
                courseH,
                c % 2 === 0 ? '#d8a566' : '#ce9a5b',
                '#f0ca8c',
                '#a1703c',
                outline,
                lw,
              );
              // Chiseled desert temple terracotta glyph stripe on course 2
              if (c === 2) {
                ctx.fillStyle = '#b8532a';
                ctx.fillRect(p.x - colW * 0.44, cy + courseH * 0.32, colW * 0.88, courseH * 0.32);
                ctx.fillStyle = '#ffd25a';
                ctx.fillRect(p.x - s * 0.14, cy + courseH * 0.36, s * 0.28, courseH * 0.24);
              }
            }

            // Chiseled sandstone capital + iron fire brazier bowl
            const capY = p.y - s * 0.44 - courses * courseH - s * 0.28;
            voxelBox(
              ctx,
              p.x - s * 0.68,
              capY,
              s * 1.36,
              s * 0.28,
              '#e0b274',
              '#f7d69c',
              '#a8763e',
              outline,
              lw,
            );
            voxelBox(
              ctx,
              p.x - s * 0.48,
              capY - s * 0.24,
              s * 0.96,
              s * 0.24,
              '#343942',
              '#525966',
              '#1f2229',
              outline,
              lw,
            );

            // Flickering Desert Temple fire brazier voxel flames!
            const flick = 0.86 + Math.sin(t * 16 + pr.phase) * 0.18;
            const fireY = capY - s * 0.48;
            ctx.fillStyle = `rgba(255, 134, 38, ${(0.24 * flick).toFixed(2)})`;
            ctx.fillRect(p.x - s * 0.72 * flick, fireY - s * 0.6 * flick, s * 1.44 * flick, s * 1.2 * flick);
            voxelCube(ctx, p.x - s * 0.16, fireY + s * 0.06, s * 0.34 * flick, '#ff5e1f', '#ffb338', '#c43312');
            voxelCube(ctx, p.x + s * 0.16, fireY + s * 0.08, s * 0.3 * flick, '#ff7726', '#ffd242', '#cc4414');
            voxelCube(ctx, p.x, fireY - s * 0.14 * flick, s * 0.34 * flick, '#ffd242', '#fff7b2', '#ff8c24');
          } else if (pr.kind === 'cactus') {
            // Strictly blocky pixelated Minecraft Cactus with cuboid arms & pixel spines!
            ctx.fillStyle = 'rgba(0,0,0,0.22)';
            ctx.fillRect(p.x - s * 0.65, p.y - s * 0.1, s * 1.3, s * 0.24);

            // Main square vertical cactus trunk
            voxelBox(
              ctx,
              p.x - s * 0.32,
              p.y - s * 2.85,
              s * 0.64,
              s * 2.85,
              '#2f8f44',
              '#48b85a',
              '#1e632f',
              outline,
              lw,
            );
            // Vertical dark pixel ribs & tiny black pixel spines
            ctx.fillStyle = '#1f6931';
            ctx.fillRect(p.x - s * 0.14, p.y - s * 2.72, s * 0.08, s * 2.68);
            ctx.fillRect(p.x + s * 0.08, p.y - s * 2.72, s * 0.08, s * 2.68);
            ctx.fillStyle = '#122916';
            for (let sp = 0; sp < 4; sp++) {
              const sy = p.y - s * (0.55 + sp * 0.62);
              ctx.fillRect(p.x - s * 0.38, sy, s * 0.07, s * 0.07);
              ctx.fillRect(p.x + s * 0.31, sy - s * 0.22, s * 0.07, s * 0.07);
            }

            // Strictly right-angled cuboid left arm
            voxelBox(ctx, p.x - s * 0.92, p.y - s * 1.82, s * 0.62, s * 0.36, '#369e4c', '#4ec462', '#226b33', outline, lw);
            voxelBox(ctx, p.x - s * 0.92, p.y - s * 2.48, s * 0.36, s * 0.72, '#369e4c', '#4ec462', '#226b33', outline, lw);

            // Strictly right-angled cuboid right arm
            voxelBox(ctx, p.x + s * 0.3, p.y - s * 2.08, s * 0.62, s * 0.36, '#287d3c', '#3ea652', '#1a5729', outline, lw);
            voxelBox(ctx, p.x + s * 0.56, p.y - s * 2.68, s * 0.36, s * 0.66, '#287d3c', '#3ea652', '#1a5729', outline, lw);
          } else if (pr.kind === 'rock') {
            ctx.fillStyle = 'rgba(0,0,0,0.22)';
            ctx.fillRect(p.x - s * 0.85, p.y - s * 0.1, s * 1.7, s * 0.28);
            const isDunes = this.biomeId === 'dunes';
            const isFrost = this.biomeId === 'frostbite';
            const front = isDunes ? '#be824c' : isFrost ? '#52687e' : '#6c757d';
            const top = isDunes ? '#dfa368' : isFrost ? '#edf8ff' : '#8a959c';
            const side = isDunes ? '#8c572e' : isFrost ? '#384a5e' : '#4a5259';
            // Interlocking stacked Minecraft stone/mesa/basalt cubes
            voxelBox(ctx, p.x - s * 0.82, p.y - s * 0.76, s * 1.64, s * 0.76, front, top, side, outline, lw);
            voxelBox(
              ctx,
              p.x - s * 0.48,
              p.y - s * 1.18,
              s * 0.96,
              s * 0.52,
              front,
              isFrost ? '#f4fbff' : isDunes ? '#e8b276' : '#5e9e4c',
              side,
              outline,
              lw,
            );
            if (isFrost) {
              // Crisp thick flat snow block slab on top of frozen granite boulder
              ctx.fillStyle = '#f2faff';
              ctx.fillRect(p.x - s * 0.5, p.y - s * 1.24, s * 1.0, s * 0.16);
            }
          } else if (pr.kind === 'frost_pine') {
            // Lone Fortress: Snow-capped blocky Minecraft Spruce Tree!
            ctx.fillStyle = 'rgba(18, 36, 58, 0.24)';
            ctx.fillRect(p.x - s * 1.05, p.y - s * 0.14, s * 2.1, s * 0.34);

            const sw1 = sway * s * 0.32;
            const sw2 = sway * s * 0.64;
            const sw3 = sway * s * 0.96;

            // Dark frosted spruce trunk
            voxelBox(ctx, p.x - s * 0.26, p.y - s * 1.6, s * 0.52, s * 1.6, '#4c3e42', '#645458', '#33282c', outline, lw);

            const tiers: [number, number, number, number, string, string][] = [
              [1.26, 0.96, 2.34, sw1, '#1d5d6b', '#123e4a'],
              [2.2, 0.92, 1.82, sw2, '#257080', '#174f5c'],
              [3.08, 0.84, 1.26, sw2 * 1.25, '#2e8394', '#1d5e6e'],
              [3.88, 0.7, 0.72, sw3, '#3996a8', '#256c7d'],
            ];
            for (let ti = 0; ti < tiers.length; ti++) {
              const [yBot, bh, bw, sw, front, side] = tiers[ti];
              const bx = p.x - s * bw * 0.5 + sw;
              const by = p.y - s * (yBot + bh);
              voxelBox(ctx, bx, by, s * bw, s * bh, front, '#51b4c4', side, outline, lw);
              // Crisp flat white Minecraft snow-block cap slab draping top of each blocky tier!
              const snowH = Math.max(2, s * bh * 0.34);
              voxelBox(ctx, bx - s * 0.04, by - s * 0.04, s * bw + s * 0.08, snowH, '#eef9ff', '#ffffff', '#c2e2f5', outline, Math.max(0.7, lw * 0.8));
            }
          } else if (pr.kind === 'ice_spire') {
            // Lone Fortress: Glowing cyan packed-ice voxel spires (stacked stepped cube towers!)
            const pulse = 0.78 + Math.sin(t * 2.4 + pr.phase) * 0.22;
            ctx.fillStyle = `rgba(69, 240, 255, ${(0.24 * pulse).toFixed(2)})`;
            ctx.fillRect(p.x - s * 1.0, p.y - s * 0.22, s * 2.0, s * 0.44);

            // Left flanking packed-ice voxel column
            voxelBox(ctx, p.x - s * 0.82, p.y - s * 1.72, s * 0.52, s * 1.72, '#34bce3', '#9cf4ff', '#1e86b3', outline, lw);
            // Right flanking packed-ice voxel column
            voxelBox(ctx, p.x + s * 0.32, p.y - s * 2.08, s * 0.52, s * 2.08, '#2cb0db', '#94f2ff', '#1b7ba8', outline, lw);
            // Towering stepped central packed-ice voxel spire
            voxelBox(ctx, p.x - s * 0.44, p.y - s * 2.75, s * 0.88, s * 2.75, '#4ee2ff', '#c9fcff', '#289ec9', outline, lw);
            voxelBox(ctx, p.x - s * 0.28, p.y - s * 3.45, s * 0.56, s * 0.78, '#72eeff', '#e2feff', '#38b6de', outline, lw);

            // Diagonal white-cyan pixel ice glint blocks
            ctx.fillStyle = 'rgba(235, 254, 255, 0.78)';
            ctx.fillRect(p.x - s * 0.3, p.y - s * 2.25, s * 0.16, s * 0.45);
            ctx.fillRect(p.x - s * 0.1, p.y - s * 1.65, s * 0.16, s * 0.45);
            ctx.fillStyle = `rgba(240, 255, 255, ${(0.6 + pulse * 0.4).toFixed(2)})`;
            ctx.fillRect(p.x - s * 0.12, p.y - s * 3.52, s * 0.24, s * 0.24);
          } else if (pr.kind === 'frost_pillar') {
            // Lone Fortress: Frozen stone-brick pillar topped with glowing Minecraft Blue Soul Lantern!
            const pulse = 0.72 + 0.28 * Math.sin(t * 4.5 + pr.phase);
            ctx.fillStyle = 'rgba(18, 32, 48, 0.28)';
            ctx.fillRect(p.x - s * 0.9, p.y - s * 0.14, s * 1.8, s * 0.32);

            // Frosted stone-brick plinth
            voxelBox(ctx, p.x - s * 0.7, p.y - s * 0.44, s * 1.4, s * 0.44, '#475a70', '#d8f0ff', '#303f52', outline, lw);

            // 4 stacked frozen fortress stone-brick blocks
            const courses = 4;
            const courseH = s * 0.62;
            for (let c = 0; c < courses; c++) {
              const cy = p.y - s * 0.44 - (c + 1) * courseH;
              voxelBox(
                ctx,
                p.x - s * 0.5,
                cy,
                s * 1.0,
                courseH,
                c % 2 === 0 ? '#5c728a' : '#51667d',
                '#8ba6bf',
                '#394a5e',
                outline,
                lw,
              );
              // Cyan frost rune line on course 2
              if (c === 2) {
                ctx.fillStyle = `rgba(82, 244, 255, ${(0.55 + pulse * 0.4).toFixed(2)})`;
                ctx.fillRect(p.x - s * 0.42, cy + courseH * 0.36, s * 0.84, s * 0.14);
              }
            }

            // Snow-capped fortress battlement top
            const capY = p.y - s * 0.44 - courses * courseH - s * 0.3;
            voxelBox(ctx, p.x - s * 0.66, capY, s * 1.32, s * 0.3, '#586e85', '#eaf7ff', '#38495c', outline, lw);

            // Glowing Minecraft Blue Soul Lantern perched on pillar!
            const lanY = capY - s * 0.58;
            // Soft cyan soul-light square halo
            ctx.fillStyle = `rgba(68, 240, 255, ${(0.24 * pulse).toFixed(2)})`;
            ctx.fillRect(p.x - s * 0.68 * pulse, lanY - s * 0.34, s * 1.36 * pulse, s * 1.24 * pulse);
            // Iron lantern frame + cap + glowing turquoise soul fire core
            voxelBox(ctx, p.x - s * 0.28, lanY, s * 0.56, s * 0.56, '#273445', '#42556b', '#17202b', outline, lw);
            ctx.fillStyle = '#2cf0ff';
            ctx.fillRect(p.x - s * 0.18, lanY + s * 0.1, s * 0.36, s * 0.36);
            ctx.fillStyle = '#dcffff';
            ctx.fillRect(p.x - s * 0.1, lanY + s * 0.18, s * 0.2, s * 0.2);
            // Lantern iron top lid & handle ring
            voxelBox(ctx, p.x - s * 0.22, lanY - s * 0.14, s * 0.44, s * 0.14, '#364659', '#566b82', '#1d2733', outline, Math.max(0.7, lw * 0.8));
          } else if (pr.kind === 'ice_shard') {
            // Small stacked packed-ice voxel cubes
            voxelBox(ctx, p.x - s * 0.24, p.y - s * 0.58, s * 0.34, s * 0.58, '#4be3ff', '#c9fcff', '#2599c4', outline, Math.max(0.7, lw * 0.8));
            voxelBox(ctx, p.x + s * 0.06, p.y - s * 0.38, s * 0.28, s * 0.38, '#38c8ed', '#9cf5ff', '#1e82ad', outline, Math.max(0.7, lw * 0.8));
          } else if (pr.kind === 'flower') {
            // Blocky Minecraft Pixel Flower (pixel stem + 5-pixel square blossom!)
            const fSw = sway * s * 0.55;
            const stemW = Math.max(1.5, s * 0.1);
            ctx.fillStyle = '#338a3f';
            ctx.fillRect(p.x - stemW * 0.5 + fSw * 0.4, p.y - s * 0.52, stemW, s * 0.52);
            ctx.fillStyle = '#48ad50';
            ctx.fillRect(p.x - stemW * 1.4, p.y - s * 0.28, stemW * 1.1, stemW);

            const flowerPalette = ['#ff4b5c', '#ffde47', '#4fd8ff', '#fff7e0'];
            const petalCol = flowerPalette[pr.variant % flowerPalette.length];
            const bx = p.x + fSw;
            const by = p.y - s * 0.62;
            const px = Math.max(1.6, s * 0.14);
            ctx.fillStyle = petalCol;
            ctx.fillRect(bx - px * 1.5, by - px * 0.5, px * 3, px);
            ctx.fillRect(bx - px * 0.5, by - px * 1.5, px, px * 3);
            ctx.fillStyle = pr.variant === 1 ? '#e08b1f' : '#ffe45e';
            ctx.fillRect(bx - px * 0.5, by - px * 0.5, px, px);
          } else if (pr.kind === 'grass' || pr.kind === 'tuft') {
            // Blocky stepped Minecraft pixel grass / desert twigs
            const gSw = sway * s * 0.65;
            const colA = pr.kind === 'grass' ? '#49a64d' : '#c99749';
            const colB = pr.kind === 'grass' ? '#33823b' : '#9e7032';
            const bw = Math.max(1.5, s * 0.13);
            ctx.fillStyle = colB;
            ctx.fillRect(p.x - s * 0.28 + gSw * 0.5, p.y - s * 0.52, bw, s * 0.52);
            ctx.fillRect(p.x + s * 0.18 + gSw * 0.6, p.y - s * 0.46, bw, s * 0.46);
            ctx.fillStyle = colA;
            ctx.fillRect(p.x - bw * 0.5 + gSw, p.y - s * 0.72, bw, s * 0.72);
          } else if (pr.kind === 'crystal') {
            // Blocky Desert Temple amber / cyan voxel crystal cluster
            const isCyan = pr.variant === 0;
            const front = isCyan ? '#2bc6d4' : '#eb8928';
            const top = isCyan ? '#9efaff' : '#ffe37a';
            const side = isCyan ? '#1a8896' : '#ad5516';
            ctx.fillStyle = 'rgba(0,0,0,0.2)';
            ctx.fillRect(p.x - s * 0.5, p.y - s * 0.1, s * 1.0, s * 0.22);
            voxelBox(ctx, p.x - s * 0.26, p.y - s * 1.15, s * 0.46, s * 1.15, front, top, side, outline, lw);
            voxelBox(ctx, p.x + s * 0.16, p.y - s * 0.68, s * 0.34, s * 0.68, front, top, side, outline, lw);
          }

          ctx.restore();
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 5. Blocky Minecraft Dungeons Interactables (Blue Pot, Gold Fancy Chest,
  //    Enchantment Shrine, Obsidian Boss Portal, Voxel Microwave Forge,
  //    Hooded Villager Shady Guy, Carved Temple Moai)
  // -------------------------------------------------------------------------

  private queueInteractables(cmds: DrawCmd[]): void {
    for (let i = 0; i < this.interactables.length; i++) {
      const it = this.interactables[i];
      if (it.kind === 'pot' && (it.used || !it.active)) continue;
      const p = this.projectRaw(it.pos.x, it.pos.y, it.pos.z);
      if (!p || p.z > 135) continue;
      const s = clamp(this.focalLen / p.z, 1.8, 86);
      const t = this.animTime;
      const lw = Math.max(1.2, s * 0.068);
      const outline = '#090c14';

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          if (it.kind === 'pot') {
            // Decorated Blue Minecraft Dungeons Ceramic Voxel Pot
            ctx.fillStyle = 'rgba(0,0,0,0.26)';
            ctx.fillRect(p.x - s * 0.52, p.y - s * 0.1, s * 1.04, s * 0.24);

            // Square lower ceramic base block
            voxelBox(ctx, p.x - s * 0.34, p.y - s * 0.24, s * 0.68, s * 0.24, '#1854cc', '#3b82f6', '#0e368a', outline, lw);
            // Chunky blocky cobalt belly block
            voxelBox(ctx, p.x - s * 0.48, p.y - s * 0.86, s * 0.96, s * 0.64, '#1f6bff', '#5ea8ff', '#1345ad', outline, lw);
            // Gold pixel decorative geometric band around belly
            ctx.fillStyle = '#ffd44d';
            ctx.fillRect(p.x - s * 0.44, p.y - s * 0.62, s * 0.88, s * 0.12);
            ctx.fillStyle = '#1345ad';
            ctx.fillRect(p.x - s * 0.24, p.y - s * 0.62, s * 0.12, s * 0.12);
            ctx.fillRect(p.x + s * 0.12, p.y - s * 0.62, s * 0.12, s * 0.12);
            // Crisp specular pixel gleam
            ctx.fillStyle = '#8ad2ff';
            ctx.fillRect(p.x - s * 0.34, p.y - s * 0.8, s * 0.14, s * 0.2);
            // Square neck + golden rim collar
            voxelBox(ctx, p.x - s * 0.28, p.y - s * 0.98, s * 0.56, s * 0.14, '#1a5ce0', '#4d9aff', '#103b96', outline, lw);
            voxelBox(ctx, p.x - s * 0.36, p.y - s * 1.12, s * 0.72, s * 0.16, '#ffd44d', '#fff0a6', '#c28d1b', outline, lw);
          } else if (it.kind === 'chest') {
            // Iconic Minecraft Dungeons Gold Fancy Chest (oak wood planks + gold trim/clasp + blocky hinged lid)
            const openAmt = it.used ? (this.chestOpenAnim.get(it.id) ?? 1) : 0;
            const wiggle = !it.used ? Math.sin(t * 3.8 + it.pulsePhase) * 0.035 : 0;

            if (!it.used) {
              const beamPulse = 0.88 + Math.sin(t * 4.2 + it.id) * 0.12;
              const g = ctx.createLinearGradient(p.x, p.y, p.x, p.y - s * 11);
              g.addColorStop(0, 'rgba(255, 218, 78, 0.48)');
              g.addColorStop(0.5, 'rgba(255, 200, 56, 0.18)');
              g.addColorStop(1, 'rgba(255, 212, 77, 0)');
              ctx.fillStyle = g;
              ctx.fillRect(p.x - s * 0.52 * beamPulse, p.y - s * 11, s * 1.04 * beamPulse, s * 11);
            }

            ctx.fillStyle = 'rgba(0,0,0,0.34)';
            ctx.fillRect(p.x - s * 0.88, p.y - s * 0.14, s * 1.76, s * 0.34);

            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(wiggle);

            const woodCol = it.used ? '#5e452b' : '#965c29';
            const woodTop = it.used ? '#75583a' : '#b57438';
            const woodSide = it.used ? '#402e1c' : '#693d18';
            const goldCol = it.used ? '#9e8244' : '#ffd242';
            const goldLit = it.used ? '#baa05f' : '#fff099';
            const goldDark = it.used ? '#6e5729' : '#b88318';

            // Oak wood plank chest body block
            voxelBox(ctx, -s * 0.72, -s * 0.66, s * 1.44, s * 0.66, woodCol, woodTop, woodSide, outline, lw);
            // Horizontal oak plank seam lines
            ctx.fillStyle = woodSide;
            ctx.fillRect(-s * 0.7, -s * 0.44, s * 1.4, Math.max(1, s * 0.045));
            ctx.fillRect(-s * 0.7, -s * 0.22, s * 1.4, Math.max(1, s * 0.045));

            // Heavy gold fancy trim frame & vertical gold corner clasps
            ctx.fillStyle = goldCol;
            ctx.fillRect(-s * 0.72, -s * 0.66, s * 0.16, s * 0.66);
            ctx.fillRect(s * 0.56, -s * 0.66, s * 0.16, s * 0.66);
            ctx.fillRect(-s * 0.72, -s * 0.12, s * 1.44, s * 0.12);
            ctx.fillRect(-s * 0.72, -s * 0.68, s * 1.44, s * 0.11);
            // Center vertical trim bars
            ctx.fillRect(-s * 0.42, -s * 0.66, s * 0.12, s * 0.66);
            ctx.fillRect(s * 0.3, -s * 0.66, s * 0.12, s * 0.66);

            if (openAmt > 0.05) {
              // Dark chest interior with warm lingering golden treasure glow
              ctx.fillStyle = '#21140a';
              ctx.fillRect(-s * 0.64, -s * 0.74, s * 1.28, s * 0.14);
              ctx.fillStyle = `rgba(255, 224, 96, ${(0.55 * (1 - openAmt * 0.45)).toFixed(2)})`;
              ctx.fillRect(-s * 0.56, -s * 0.72, s * 1.12, s * 0.1);

              // Blocky rectangular hinged lid tilted cleanly backward
              ctx.save();
              ctx.translate(0, -s * 0.68);
              const lidH = s * (0.42 + openAmt * 0.22);
              voxelBox(ctx, -s * 0.74, -lidH, s * 1.48, lidH, '#784821', woodTop, '#523014', outline, lw);
              ctx.fillStyle = goldCol;
              ctx.fillRect(-s * 0.74, -lidH, s * 0.16, lidH);
              ctx.fillRect(s * 0.58, -lidH, s * 0.16, lidH);
              ctx.fillRect(-s * 0.74, -lidH, s * 1.48, s * 0.1);
              ctx.restore();
            } else {
              // Strictly rectangular Minecraft Dungeons chunky voxel chest lid!
              voxelBox(ctx, -s * 0.74, -s * 1.08, s * 1.48, s * 0.42, '#a8692f', '#c98440', '#73441b', outline, lw);
              // Lid gold border trim & corner bands
              ctx.fillStyle = goldCol;
              ctx.fillRect(-s * 0.74, -s * 1.08, s * 1.48, s * 0.1);
              ctx.fillRect(-s * 0.74, -s * 1.08, s * 0.16, s * 0.42);
              ctx.fillRect(s * 0.58, -s * 1.08, s * 0.16, s * 0.42);
              ctx.fillRect(-s * 0.42, -s * 1.08, s * 0.12, s * 0.42);
              ctx.fillRect(s * 0.3, -s * 1.08, s * 0.12, s * 0.42);

              // Iconic chunky centered Minecraft chest gold latch clasp!
              voxelBox(ctx, -s * 0.14, -s * 0.82, s * 0.28, s * 0.34, goldCol, goldLit, goldDark, outline, lw);
              ctx.fillStyle = '#3d2808';
              ctx.fillRect(-s * 0.04, -s * 0.66, s * 0.08, s * 0.1);
            }
            ctx.restore();

            // Rising square golden pixel sparkles around closed fancy chests
            if (!it.used) {
              for (let m = 0; m < 4; m++) {
                const cyc = (t * 0.9 + m * 0.25 + it.id * 0.37) % 1;
                const mx = p.x + Math.sin(t * 3 + m * 1.8) * s * 0.74;
                const my = p.y - s * (0.48 + cyc * 1.75);
                const ms = Math.max(2, s * 0.2 * (1 - cyc));
                ctx.fillStyle = m % 2 === 0 ? '#fff7b8' : '#ffd242';
                ctx.fillRect(mx - ms * 0.5, my - ms * 0.5, ms, ms);
              }
            }
          } else if (it.kind === 'shrine') {
            // Minecraft Dungeons Enchantment Shrine / Altar
            const col =
              it.shrineType === 'charge'
                ? '#3ef298'
                : it.shrineType === 'greed'
                  ? '#ff4558'
                  : '#38e2ff';
            const softCol =
              it.shrineType === 'charge'
                ? 'rgba(62, 242, 152, 0.2)'
                : it.shrineType === 'greed'
                  ? 'rgba(255, 69, 88, 0.2)'
                  : 'rgba(56, 226, 255, 0.2)';

            // Ground capture ring + charge progress fill
            if (it.shrineType === 'charge' && !it.used) {
              this.drawProjectedCircle(
                ctx,
                it.pos.x,
                it.pos.y + 0.12,
                it.pos.z,
                Math.max(2.2, it.radius),
                'rgba(62, 242, 152, 0.58)',
                2.2,
                'rgba(62, 242, 152, 0.08)',
              );
              if (it.chargeProgress > 0.01) {
                this.drawProjectedCircle(
                  ctx,
                  it.pos.x,
                  it.pos.y + 0.16,
                  it.pos.z,
                  Math.max(2.2, it.radius) * Math.max(0.12, it.chargeProgress),
                  col,
                  2.8,
                  softCol,
                );
              }
            } else if (!it.used) {
              this.drawProjectedCircle(
                ctx,
                it.pos.x,
                it.pos.y + 0.12,
                it.pos.z,
                Math.max(1.8, it.radius * 0.72),
                col,
                1.8,
                softCol,
              );
            }

            // Stepped mossy stone-brick altar plinth (2 stacked slabs)
            voxelBox(ctx, p.x - s * 0.88, p.y - s * 0.34, s * 1.76, s * 0.34, '#56606b', '#76828f', '#3d454f', outline, lw);
            voxelBox(ctx, p.x - s * 0.66, p.y - s * 0.62, s * 1.32, s * 0.28, '#66717d', '#5d9e50', '#48505c', outline, lw);

            // Blocky carved stone altar obelisk shaft
            voxelBox(ctx, p.x - s * 0.4, p.y - s * 2.18, s * 0.8, s * 1.56, '#707b87', '#8e9aa6', '#4d5661', outline, lw);
            // Horizontal stone-brick seam lines
            ctx.fillStyle = '#3a424c';
            ctx.fillRect(p.x - s * 0.38, p.y - s * 1.66, s * 0.76, Math.max(1, s * 0.05));
            ctx.fillRect(p.x - s * 0.38, p.y - s * 1.16, s * 0.76, Math.max(1, s * 0.05));

            // Glowing vertical pixel rune conduit on altar front
            ctx.fillStyle = it.used ? '#3a4250' : col;
            ctx.fillRect(p.x - s * 0.1, p.y - s * 1.98, s * 0.2, s * 1.2);
            if (!it.used) {
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(p.x - s * 0.04, p.y - s * 1.88, s * 0.08, s * 0.96);
            }

            // Floating rotating blocky Enchantment Rune Cube (or blocky U-Magnet) above altar!
            if (!it.used) {
              const bob = Math.sin(t * 3.6 + it.pulsePhase) * s * 0.18;
              const cy = p.y - s * 2.92 + bob;

              ctx.fillStyle = softCol;
              ctx.fillRect(p.x - s * 0.62, cy - s * 0.62, s * 1.24, s * 1.24);

              if (it.shrineType === 'magnet') {
                // Blocky voxel U-Magnet
                voxelBox(ctx, p.x - s * 0.42, cy - s * 0.28, s * 0.22, s * 0.64, col, '#b8f7ff', '#1a88a8', outline, lw);
                voxelBox(ctx, p.x + s * 0.2, cy - s * 0.28, s * 0.22, s * 0.64, col, '#b8f7ff', '#1a88a8', outline, lw);
                voxelBox(ctx, p.x - s * 0.42, cy + s * 0.18, s * 0.84, s * 0.22, col, '#b8f7ff', '#1a88a8', outline, lw);
                ctx.fillStyle = '#ffd44d';
                ctx.fillRect(p.x - s * 0.42, cy - s * 0.28, s * 0.22, s * 0.18);
                ctx.fillRect(p.x + s * 0.2, cy - s * 0.28, s * 0.22, s * 0.18);
              } else {
                // Orbiting pixel rune squares around rotating enchantment cube
                for (let k = 0; k < 4; k++) {
                  const a = t * 2.4 + (k * Math.PI) / 2;
                  const rx = p.x + Math.cos(a) * s * 0.56;
                  const ry = cy + Math.sin(a) * s * 0.22;
                  const rs = Math.max(2, s * 0.15);
                  ctx.fillStyle = k % 2 === 0 ? '#ffd44d' : col;
                  ctx.fillRect(rx - rs * 0.5, ry - rs * 0.5, rs, rs);
                }

                // Rotating voxel enchantment cube
                ctx.save();
                ctx.translate(p.x, cy);
                ctx.rotate(Math.sin(t * 2.0 + it.id) * 0.35 + Math.PI * 0.25);
                voxelCube(ctx, 0, 0, s * 0.62, col, '#ffffff', '#193545', outline, lw);
                ctx.restore();
              }
            }
          } else if (it.kind === 'boss_portal') {
            // Iconic Minecraft Dungeons Obsidian Nether-Style Boss Portal!
            const pulse = 0.95 + Math.sin(t * 4.2) * 0.05;
            const portalBeamAlpha = it.active ? 1 : 0.42;

            // Tall pulsing purple-magenta sky beacon beam
            const beamG = ctx.createLinearGradient(p.x, p.y, p.x, p.y - s * 18);
            beamG.addColorStop(0, `rgba(182, 72, 255, ${(0.58 * portalBeamAlpha).toFixed(2)})`);
            beamG.addColorStop(0.45, `rgba(128, 48, 238, ${(0.24 * portalBeamAlpha).toFixed(2)})`);
            beamG.addColorStop(1, 'rgba(164, 72, 255, 0)');
            ctx.fillStyle = beamG;
            ctx.fillRect(p.x - s * 1.2 * pulse, p.y - s * 18, s * 2.4 * pulse, s * 18);

            // Stepped obsidian temple dais
            voxelBox(ctx, p.x - s * 2.1, p.y - s * 0.34, s * 4.2, s * 0.34, '#241a36', '#41305c', '#140e21', outline, lw);

            const blockSz = s * 0.74;
            const frameLeft = p.x - blockSz * 2.2;
            const frameRight = p.x + blockSz * 1.2;
            const frameBaseY = p.y - s * 0.34;
            const innerX = frameLeft + blockSz;
            const innerW = frameRight - innerX;
            const innerH = blockSz * 4.0;
            const innerTopY = frameBaseY - innerH;

            // Swirling purple-magenta Minecraft pixel vortex filling inside the obsidian frame!
            const vCx = innerX + innerW * 0.5;
            const vCy = innerTopY + innerH * 0.5;
            const vortexG = ctx.createRadialGradient(vCx, vCy, s * 0.14, vCx, vCy, innerH * 0.65);
            vortexG.addColorStop(0, 'rgba(255, 224, 255, 0.96)');
            vortexG.addColorStop(0.32, 'rgba(218, 96, 255, 0.88)');
            vortexG.addColorStop(0.7, 'rgba(132, 34, 235, 0.86)');
            vortexG.addColorStop(1, 'rgba(58, 12, 118, 0.92)');
            ctx.fillStyle = vortexG;
            ctx.fillRect(innerX, innerTopY, innerW, innerH);

            // Counter-rotating concentric square pixel vortex frames inside portal
            ctx.save();
            ctx.beginPath();
            ctx.rect(innerX, innerTopY, innerW, innerH);
            ctx.clip();
            for (let ring = 0; ring < 4; ring++) {
              const frac = 1 - ring * 0.22;
              const rw = innerW * frac * (0.94 + Math.sin(t * 5 + ring) * 0.08);
              const rh = innerH * frac * (0.94 + Math.cos(t * 5 + ring) * 0.08);
              ctx.save();
              ctx.translate(vCx, vCy);
              ctx.rotate(t * (1.8 + ring * 0.55) * (ring % 2 === 0 ? 1 : -1));
              ctx.strokeStyle =
                ring === 0
                  ? 'rgba(186, 84, 255, 0.78)'
                  : ring === 1
                    ? 'rgba(244, 146, 255, 0.86)'
                    : ring === 2
                      ? 'rgba(98, 240, 255, 0.75)'
                      : 'rgba(255, 238, 255, 0.94)';
              ctx.lineWidth = Math.max(2, s * 0.16);
              ctx.strokeRect(-rw * 0.44, -rh * 0.44, rw * 0.88, rh * 0.88);
              ctx.restore();
            }
            // Swirling square portal sparkles drifting inward
            for (let sp = 0; sp < 8; sp++) {
              const ang = t * 2.6 + (sp / 8) * Math.PI * 2;
              const rad = ((1 - ((t * 0.65 + sp * 0.17) % 1)) * 0.42 + 0.05) * innerW;
              const sx = vCx + Math.cos(ang) * rad;
              const sy = vCy + Math.sin(ang) * rad * 1.4;
              const ps = Math.max(2, s * 0.16);
              ctx.fillStyle = sp % 2 === 0 ? '#f6b8ff' : '#80f5ff';
              ctx.fillRect(sx - ps * 0.5, sy - ps * 0.5, ps, ps);
            }
            ctx.restore();

            // Helper to draw a chunky black-purple Minecraft Obsidian block with violet glint pixels
            const drawObsidianBlock = (bx: number, by: number, seed: number) => {
              voxelBox(ctx, bx, by, blockSz, blockSz, '#1b1429', '#382954', '#100b1a', outline, lw);
              // Violet volcanic obsidian pixel glints
              ctx.fillStyle = '#5c3b8c';
              ctx.fillRect(bx + blockSz * (0.18 + (seed % 2) * 0.25), by + blockSz * 0.22, blockSz * 0.22, blockSz * 0.2);
              ctx.fillStyle = '#9c5cff';
              ctx.fillRect(bx + blockSz * (0.52 - (seed % 2) * 0.22), by + blockSz * 0.56, blockSz * 0.16, blockSz * 0.16);
            };

            // Left & Right Obsidian Pillars (4 stacked blocks each)
            for (let row = 0; row < 4; row++) {
              const by = frameBaseY - (row + 1) * blockSz;
              drawObsidianBlock(frameLeft, by, row);
              drawObsidianBlock(frameRight, by, row + 3);
            }
            // Top Obsidian Lintel (4 blocks spanning portal top)
            const topRowY = frameBaseY - 5 * blockSz;
            for (let col = 0; col < 4; col++) {
              drawObsidianBlock(frameLeft + col * blockSz, topRowY, col + 7);
            }

            // Orbiting square obsidian & glowing magenta shard cubes around portal frame
            for (let k = 0; k < 6; k++) {
              const a = (k / 6) * Math.PI * 2 + t * 0.95;
              const gx = vCx + Math.cos(a) * blockSz * 2.45;
              const gy = vCy + Math.sin(a) * blockSz * 2.65;
              const rs = Math.max(3, s * 0.26);
              voxelCube(
                ctx,
                gx,
                gy,
                rs,
                k % 2 === 0 ? '#c45cff' : '#5ef2ff',
                '#ffffff',
                '#34165c',
                outline,
                Math.max(0.8, lw * 0.7),
              );
            }
          } else if (it.kind === 'microwave') {
            // Voxel Microwave Forge (oak dungeon crate pedestal + blocky teal-iron forge box!)
            const isActive = !it.used && (it.chargesRemaining ?? 1) > 0;
            const pulse = 0.5 + 0.5 * Math.sin(t * 4.4 + it.pulsePhase);

            if (isActive) {
              const beamW = s * (0.94 + pulse * 0.14);
              const g = ctx.createLinearGradient(p.x, p.y - s * 0.9, p.x, p.y - s * 10.2);
              g.addColorStop(0, 'rgba(110, 245, 255, 0.38)');
              g.addColorStop(0.5, 'rgba(180, 252, 255, 0.16)');
              g.addColorStop(1, 'rgba(126, 248, 255, 0)');
              ctx.fillStyle = g;
              ctx.fillRect(p.x - beamW * 0.5, p.y - s * 10.2, beamW, s * 9.3);

              this.drawProjectedCircle(
                ctx,
                it.pos.x,
                it.pos.y + 0.1,
                it.pos.z,
                1.45,
                'rgba(82, 242, 255, 0.45)',
                1.6,
                'rgba(82, 242, 255, 0.08)',
              );
            }

            ctx.fillStyle = 'rgba(0,0,0,0.32)';
            ctx.fillRect(p.x - s * 0.94, p.y - s * 0.14, s * 1.88, s * 0.34);

            // Oak dungeon wood crate pedestal with plank lines & iron rivets
            voxelBox(ctx, p.x - s * 0.8, p.y - s * 0.88, s * 1.6, s * 0.88, '#8f5829', '#b5763c', '#613917', outline, lw);
            ctx.fillStyle = '#5c3618';
            ctx.fillRect(p.x - s * 0.82, p.y - s * 0.9, s * 1.64, s * 0.14);
            ctx.fillRect(p.x - s * 0.8, p.y - s * 0.88, s * 0.16, s * 0.88);
            ctx.fillRect(p.x + s * 0.64, p.y - s * 0.88, s * 0.16, s * 0.88);
            ctx.fillRect(p.x - s * 0.64, p.y - s * 0.48, s * 1.28, s * 0.08);
            // Iron corner rivets
            ctx.fillStyle = '#9aa8b5';
            ctx.fillRect(p.x - s * 0.74, p.y - s * 0.82, s * 0.08, s * 0.08);
            ctx.fillRect(p.x + s * 0.66, p.y - s * 0.82, s * 0.08, s * 0.08);

            // Strictly blocky teal-iron Voxel Microwave Forge body
            voxelBox(
              ctx,
              p.x - s * 0.78,
              p.y - s * 1.84,
              s * 1.56,
              s * 0.94,
              isActive ? '#2d8f96' : '#29494f',
              isActive ? '#75c4cc' : '#586d73',
              isActive ? '#1c5e63' : '#1b3136',
              outline,
              lw,
            );

            // Recessed dark iron door frame & glowing cyan voxel forge window
            ctx.fillStyle = '#142029';
            ctx.fillRect(p.x - s * 0.68, p.y - s * 1.66, s * 0.92, s * 0.66);
            ctx.strokeStyle = outline;
            ctx.lineWidth = lw;
            ctx.strokeRect(p.x - s * 0.68, p.y - s * 1.66, s * 0.92, s * 0.66);

            const wx = p.x - s * 0.62;
            const wy = p.y - s * 1.6;
            const ww = s * 0.8;
            const wh = s * 0.54;
            ctx.fillStyle = isActive
              ? `rgba(74, 240, 255, ${(0.72 + pulse * 0.24).toFixed(2)})`
              : '#1d3038';
            ctx.fillRect(wx, wy, ww, wh);
            if (isActive) {
              ctx.fillStyle = 'rgba(218, 255, 255, 0.55)';
              ctx.fillRect(wx + ww * 0.14, wy + wh * 0.14, ww * 0.72, wh * 0.72);
            }

            // Spinning voxel turntable slab & rotating golden relic cube inside window
            const ttCx = wx + ww * 0.5;
            const ttCy = wy + wh * 0.78;
            ctx.fillStyle = isActive ? '#e0ffff' : '#526870';
            ctx.fillRect(ttCx - ww * 0.34, ttCy - wh * 0.06, ww * 0.68, Math.max(2, wh * 0.12));

            const spinAng = isActive ? t * 2.8 + it.pulsePhase : 0.4;
            const relicX = ttCx + Math.cos(spinAng) * ww * 0.12;
            const relicY = wy + wh * 0.46;
            const relicSz = Math.max(3, s * 0.24);
            voxelCube(
              ctx,
              relicX,
              relicY,
              relicSz,
              isActive ? '#ffd442' : '#5b6870',
              isActive ? '#fff8bd' : '#78858c',
              isActive ? '#b87d14' : '#3a444a',
              outline,
              Math.max(0.8, lw * 0.7),
            );

            // Chunky iron handle + right control panel with pixel keypad + glowing emerald square LED
            voxelBox(ctx, p.x + s * 0.26, p.y - s * 1.56, s * 0.09, s * 0.48, '#d8e8ed', '#ffffff', '#8fa5ad', outline, Math.max(0.9, lw * 0.7));
            ctx.fillStyle = '#1b2830';
            ctx.fillRect(p.x + s * 0.38, p.y - s * 1.66, s * 0.32, s * 0.66);
            ctx.strokeRect(p.x + s * 0.38, p.y - s * 1.66, s * 0.32, s * 0.66);

            ctx.fillStyle = '#d9e6e4';
            for (let r = 0; r < 3; r++) {
              for (let c = 0; c < 3; c++) {
                ctx.fillRect(
                  p.x + s * (0.42 + c * 0.085),
                  p.y - s * (1.42 - r * 0.09),
                  s * 0.055,
                  s * 0.055,
                );
              }
            }
            const ledSz = Math.max(2.4, s * 0.11);
            ctx.fillStyle = isActive ? '#45ffae' : '#4a252a';
            ctx.fillRect(p.x + s * 0.56, p.y - s * 1.6, ledSz, ledSz);
          } else if (it.kind === 'shady_guy') {
            // Iconic Blocky Hooded Minecraft Villager Shady Guy (classic hanging square Villager nose!)
            const hoverBob = Math.sin(t * 2.1 + it.pulsePhase) * s * 0.05;

            // Emerald-gold floor shop ring
            this.drawProjectedCircle(
              ctx,
              it.pos.x,
              it.pos.y + 0.1,
              it.pos.z,
              1.85,
              it.used ? 'rgba(45, 232, 150, 0.35)' : 'rgba(45, 232, 150, 0.72)',
              2.2,
              'rgba(35, 196, 125, 0.1)',
            );
            // Orbiting square emerald & gold rune blocks on ring
            for (let k = 0; k < 6; k++) {
              const a = t * 1.15 + it.pulsePhase + (k / 6) * Math.PI * 2;
              const rx = p.x + Math.cos(a) * s * 1.62;
              const ry = p.y + Math.sin(a) * s * 0.46;
              const ps = Math.max(2.2, s * 0.18);
              ctx.fillStyle = k % 2 === 0 ? '#ffd24a' : '#3ef298';
              ctx.fillRect(rx - ps * 0.5, ry - ps * 0.5, ps, ps);
            }

            ctx.fillStyle = 'rgba(0,0,0,0.36)';
            ctx.fillRect(p.x - s * 0.9, p.y - s * 0.14, s * 1.8, s * 0.32);

            // Wooden merchant counter crate + blocky leather pack & peeking emerald/gold cubes
            voxelBox(ctx, p.x - s * 1.34, p.y - s * 0.74, s * 0.74, s * 0.74, '#6e4524', '#8f5d32', '#4c2e16', outline, lw);
            voxelBox(ctx, p.x - s * 1.24, p.y - s * 1.08, s * 0.54, s * 0.36, '#8c552a', '#ad6c39', '#5e3719', outline, lw);
            ctx.fillStyle = '#ffd24a';
            ctx.fillRect(p.x - s * 1.04, p.y - s * 0.96, s * 0.14, s * 0.14);
            voxelCube(ctx, p.x - s * 1.08, p.y - s * 1.18, s * 0.2, '#3ef298', '#c4ffde', '#1e9e5c', outline, Math.max(0.8, lw * 0.7));
            voxelCube(ctx, p.x - s * 0.84, p.y - s * 1.16, s * 0.18, '#ffd233', '#fff4b3', '#b88318', outline, Math.max(0.8, lw * 0.7));

            ctx.save();
            ctx.translate(p.x, p.y + hoverBob);

            // Blocky dark charcoal-violet Minecraft Villager hooded robe
            voxelBox(ctx, -s * 0.56, -s * 1.76, s * 1.12, s * 1.76, '#261e36', '#3d3054', '#181224', outline, lw);
            // Royal plum-violet robe collar & gold merchant belt
            voxelBox(ctx, -s * 0.62, -s * 1.84, s * 1.24, s * 0.32, '#3d2e57', '#584478', '#271d3a', outline, lw);
            ctx.fillStyle = '#dba93c';
            ctx.fillRect(-s * 0.56, -s * 1.02, s * 1.12, s * 0.12);
            ctx.fillStyle = '#3ef298';
            ctx.fillRect(-s * 0.12, -s * 1.05, s * 0.24, s * 0.18);

            // Classic crossed blocky Minecraft Villager sleeves across front!
            voxelBox(ctx, -s * 0.64, -s * 1.46, s * 1.28, s * 0.34, '#322747', '#4a3b66', '#1e162e', outline, lw);

            // Classic tall rectangular Minecraft Villager Head + Dark Hood!
            const headTopY = -s * 2.66;
            const headW = s * 0.84;
            const headH = s * 0.88;
            // Outer dark merchant hood block framing the Villager head
            voxelBox(ctx, -headW * 0.56, headTopY - s * 0.14, headW * 1.12, headH + s * 0.16, '#201830', '#382a52', '#130d1e', outline, lw);
            // Emerald hood trim band
            ctx.fillStyle = '#28c982';
            ctx.fillRect(-headW * 0.56, headTopY - s * 0.04, headW * 1.12, s * 0.1);
            // Shadowed Villager face inside hood (warm tan-brown shadowed skin)
            ctx.fillStyle = '#805b46';
            ctx.fillRect(-headW * 0.42, headTopY + s * 0.12, headW * 0.84, headH * 0.78);
            // Heavy shadowed hood brow cavity
            ctx.fillStyle = '#181024';
            ctx.fillRect(-headW * 0.42, headTopY + s * 0.12, headW * 0.84, s * 0.28);

            // Blinking glowing emerald-gold square Villager pixel eyes!
            const blinkCycle = ((t * 0.24 + it.pulsePhase * 0.31) % 1 + 1) % 1;
            const blinkH = blinkCycle > 0.94 ? s * 0.03 : s * 0.11;
            ctx.fillStyle = '#d9ff3b';
            ctx.fillRect(-s * 0.25, headTopY + s * 0.24, s * 0.15, blinkH);
            ctx.fillRect(s * 0.1, headTopY + s * 0.24, s * 0.15, blinkH);

            // UNMISTAKABLE CLASSIC BLOCKY HANGING MINECRAFT VILLAGER NOSE!!
            voxelBox(
              ctx,
              -s * 0.12,
              headTopY + s * 0.36,
              s * 0.24,
              s * 0.46,
              '#9c7258',
              '#ba8d70',
              '#6e4d39',
              outline,
              Math.max(1.1, lw * 0.9),
            );

            // Blocky merchant lantern staff + swinging emerald voxel lantern!
            voxelBox(ctx, s * 0.76, -s * 2.52, s * 0.14, s * 2.52, '#694121', '#8c5930', '#452913', outline, lw);
            voxelBox(ctx, s * 0.84, -s * 2.52, s * 0.42, s * 0.12, '#dba93c', '#ffe37a', '#996d1a', outline, Math.max(0.9, lw * 0.8));

            const sway = Math.sin(t * 2.3 + it.pulsePhase) * 0.22;
            const glowPulse = 0.88 + Math.sin(t * 5.4 + it.pulsePhase) * 0.16;
            ctx.save();
            ctx.translate(s * 1.18, -s * 2.44);
            ctx.rotate(sway);
            // Square emerald-gold lantern glow halo
            const haloSz = s * 0.96 * glowPulse;
            ctx.fillStyle = 'rgba(72, 255, 168, 0.28)';
            ctx.fillRect(-haloSz * 0.5, s * 0.44 - haloSz * 0.5, haloSz, haloSz);
            // Chain + blocky gold/iron lantern housing + glowing emerald core
            ctx.fillStyle = '#dba93c';
            ctx.fillRect(-s * 0.04, 0, s * 0.08, s * 0.22);
            voxelBox(ctx, -s * 0.22, s * 0.2, s * 0.44, s * 0.12, '#dba93c', '#ffe37a', '#996d1a', outline, Math.max(0.9, lw * 0.8));
            voxelBox(ctx, -s * 0.18, s * 0.32, s * 0.36, s * 0.36, '#3ef298', '#ccffe6', '#1c9659', outline, Math.max(0.9, lw * 0.8));
            voxelBox(ctx, -s * 0.22, s * 0.66, s * 0.44, s * 0.1, '#dba93c', '#ffe37a', '#996d1a', outline, Math.max(0.9, lw * 0.8));
            ctx.restore();

            ctx.restore();
          } else if (it.kind === 'moai') {
            // Blocky Carved Temple Moai Monolith (stacked voxel stone blocks + square rune eyes!)
            const isActive = !it.used;
            const pulse = 0.5 + 0.5 * Math.sin(t * 3.4 + it.pulsePhase);

            if (isActive) {
              const bw = s * (1.75 + pulse * 0.22);
              const bg = ctx.createLinearGradient(p.x, p.y - s * 0.4, p.x, p.y - s * 13.5);
              bg.addColorStop(0, 'rgba(255, 218, 126, 0.36)');
              bg.addColorStop(0.5, 'rgba(130, 236, 245, 0.14)');
              bg.addColorStop(1, 'rgba(255, 223, 153, 0)');
              ctx.fillStyle = bg;
              ctx.fillRect(p.x - bw * 0.5, p.y - s * 13.5, bw, s * 13.1);

              this.drawProjectedCircle(
                ctx,
                it.pos.x,
                it.pos.y + 0.11,
                it.pos.z,
                2.05,
                'rgba(255, 207, 102, 0.46)',
                1.8,
                'rgba(255, 215, 130, 0.08)',
              );
            }

            ctx.fillStyle = 'rgba(0,0,0,0.36)';
            ctx.fillRect(p.x - s * 1.42, p.y - s * 0.18, s * 2.84, s * 0.44);

            // Stepped mossy temple stone pedestal
            voxelBox(ctx, p.x - s * 1.38, p.y - s * 0.44, s * 2.76, s * 0.44, '#565e5c', '#548c46', '#3d4543', outline, lw);

            // Blocky rectangular carved temple ears
            voxelBox(ctx, p.x - s * 0.98, p.y - s * 2.52, s * 0.26, s * 1.14, '#656e6b', '#828c88', '#48504d', outline, lw);
            voxelBox(ctx, p.x + s * 0.72, p.y - s * 2.52, s * 0.26, s * 1.14, '#656e6b', '#828c88', '#48504d', outline, lw);

            // Main stacked carved stone monolith blocks (jaw -> mid face -> upper crown)
            voxelBox(ctx, p.x - s * 0.68, p.y - s * 1.48, s * 1.36, s * 1.04, '#767f7b', '#929c98', '#565e5b', outline, lw);
            voxelBox(ctx, p.x - s * 0.74, p.y - s * 2.94, s * 1.48, s * 1.48, '#7e8783', '#9aa39f', '#5d6662', outline, lw);
            voxelBox(ctx, p.x - s * 0.58, p.y - s * 3.36, s * 1.16, s * 0.44, '#848e8a', '#599649', '#606965', outline, lw);

            // Deep recessed dark pixel eye cavity beneath blocky overhanging brow
            ctx.fillStyle = '#242b29';
            ctx.fillRect(p.x - s * 0.64, p.y - s * 2.66, s * 1.28, s * 0.46);

            // Heavy overhanging rectangular carved stone brow block
            voxelBox(ctx, p.x - s * 0.84, p.y - s * 3.0, s * 1.68, s * 0.38, '#959e9a', '#b3bdb8', '#6b7370', outline, lw);

            // Bold projecting blocky rectangular temple Moai nose
            voxelBox(ctx, p.x - s * 0.22, p.y - s * 2.64, s * 0.44, s * 1.04, '#909995', '#adb8b3', '#666e6b', outline, lw);
            // Flared nostril block at nose base
            voxelBox(ctx, p.x - s * 0.32, p.y - s * 1.84, s * 0.64, s * 0.24, '#89928e', '#a6b0ac', '#616966', outline, Math.max(1, lw * 0.85));

            // Chiseled square stone lip block & recessed mouth slit
            voxelBox(ctx, p.x - s * 0.46, p.y - s * 1.38, s * 0.92, s * 0.18, '#8d9692', '#aab3af', '#626a67', outline, lw);
            ctx.fillStyle = '#242b29';
            ctx.fillRect(p.x - s * 0.36, p.y - s * 1.31, s * 0.72, s * 0.05);

            // Glowing amber-cyan square rune eyes
            const eyeY = p.y - s * 2.5;
            if (isActive) {
              ctx.fillStyle = `rgba(255, 181, 54, ${(0.34 + pulse * 0.32).toFixed(2)})`;
              ctx.fillRect(p.x - s * 0.56, eyeY - s * 0.08, s * 0.42, s * 0.34);
              ctx.fillRect(p.x + s * 0.14, eyeY - s * 0.08, s * 0.42, s * 0.34);

              ctx.fillStyle = '#ffb536';
              ctx.fillRect(p.x - s * 0.5, eyeY, s * 0.28, s * 0.18);
              ctx.fillRect(p.x + s * 0.22, eyeY, s * 0.28, s * 0.18);

              ctx.fillStyle = '#52f5ff';
              ctx.fillRect(p.x - s * 0.42, eyeY + s * 0.04, s * 0.12, s * 0.1);
              ctx.fillRect(p.x + s * 0.3, eyeY + s * 0.04, s * 0.12, s * 0.1);
            } else {
              ctx.fillStyle = '#3d4543';
              ctx.fillRect(p.x - s * 0.48, eyeY, s * 0.24, s * 0.16);
              ctx.fillRect(p.x + s * 0.24, eyeY, s * 0.24, s * 0.16);
            }

            // Orbiting blocky gold & cyan rune tablet halo above Moai crown when active
            if (isActive) {
              const haloY = p.y - s * 3.84 + Math.sin(t * 2.2 + it.pulsePhase) * s * 0.16;
              for (let k = 0; k < 6; k++) {
                const a = t * 1.15 + it.pulsePhase + (k / 6) * Math.PI * 2;
                const rx = p.x + Math.cos(a) * s * 1.12;
                const ry = haloY + Math.sin(a) * s * 0.28;
                const rs = Math.max(3, s * 0.24);
                voxelCube(
                  ctx,
                  rx,
                  ry,
                  rs,
                  k % 2 === 0 ? '#f0be43' : '#52f5ff',
                  '#ffffff',
                  k % 2 === 0 ? '#a67618' : '#1b8ca6',
                  outline,
                  Math.max(0.8, lw * 0.7),
                );
              }
            }
          }
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 6. Blocky Voxel Hazard Plumes (Stacked Flame Cubes, Packed-Ice Frost Crystals,
  //    Swirling Sandstone / Ice Voxel Pillars)
  // -------------------------------------------------------------------------

  private queueHazardPlumes(cmds: DrawCmd[]): void {
    const t = this.animTime;
    const outline = '#090c14';
    for (let i = 0; i < this.hazards.length; i++) {
      const hz = this.hazards[i];
      if (!hz.alive) continue;
      if (hz.kind !== 'flame_trail' && hz.kind !== 'frost_trail' && hz.kind !== 'sand_pillar') continue;
      const p = this.projectRaw(hz.pos.x, hz.pos.y, hz.pos.z);
      if (!p || p.z > 82) continue;
      const s = clamp((this.focalLen / p.z) * Math.max(0.75, hz.radius * 0.65), 4, 72);

      cmds.push({
        depth: p.z - 0.1,
        draw: (ctx) => {
          if (hz.kind === 'flame_trail') {
            // Flickering stacked Minecraft voxel flame cubes!
            for (let f = -1; f <= 1; f++) {
              const ph = t * 14 + hz.id * 2.1 + f * 1.7;
              const lift = (0.5 + 0.5 * Math.sin(ph)) * s * 0.28;
              const baseSz = s * (f === 0 ? 0.56 : 0.42);
              const ox = f * s * 0.46 + Math.sin(ph * 0.7) * s * 0.06;

              voxelCube(ctx, p.x + ox, p.y - baseSz * 0.5, baseSz, '#ff591c', '#ffb838', '#b8280d');
              voxelCube(
                ctx,
                p.x + ox + Math.cos(ph) * s * 0.08,
                p.y - baseSz * 1.1 - lift,
                baseSz * 0.68,
                '#ffd242',
                '#fffad1',
                '#e07c18',
              );
            }
          } else if (hz.kind === 'frost_trail') {
            // Chunky crystalline cyan packed-ice voxel frost crystals!
            const lifeRatio = clamp(1 - hz.lifetime / Math.max(0.01, hz.maxLifetime), 0, 1);
            const frostFade = Math.min(1, lifeRatio * 3.0);
            ctx.save();
            ctx.globalAlpha = 0.88 * frostFade;
            for (let c = -1; c <= 1; c++) {
              const ph = t * 5.2 + hz.id * 1.9 + c * 2.1;
              const glint = 0.72 + Math.sin(ph) * 0.28;
              const hShard = s * (c === 0 ? 0.68 : 0.46) * frostFade;
              const wShard = s * (c === 0 ? 0.34 : 0.26);
              const ox = c * s * 0.46;

              voxelBox(
                ctx,
                p.x + ox - wShard * 0.5,
                p.y - hShard,
                wShard,
                hShard,
                c === 0 ? '#7ceeff' : '#45d6f7',
                '#ebfdff',
                '#1f8cb8',
                'rgba(18, 86, 130, 0.8)',
                Math.max(1, s * 0.045),
              );
              if (glint > 0.84) {
                const gs = Math.max(2, s * 0.14);
                ctx.fillStyle = '#ffffff';
                ctx.fillRect(p.x + ox - gs * 0.5, p.y - hShard - gs * 0.3, gs, gs);
              }
            }
            ctx.restore();
          } else {
            // Swirling stacked sandstone / packed-ice voxel vortex blocks
            const isIcePillar =
              this.biomeId === 'frostbite' ||
              (hz.color !== undefined && (hz.color & 0xff) > ((hz.color >> 16) & 0xff) + 40);
            const colH = s * 3.8;
            ctx.save();
            ctx.globalAlpha = 0.82;
            for (let band = 0; band < 5; band++) {
              const frac = band / 4;
              const bw = s * (0.65 + frac * 0.55);
              const by = p.y - frac * colH;
              const ox = Math.sin(t * 9 + band * 1.4 + hz.id) * s * 0.24;
              const cSz = Math.max(3, s * (0.34 + frac * 0.12));
              voxelCube(
                ctx,
                p.x + ox - bw * 0.5,
                by,
                cSz,
                isIcePillar ? '#52e0ff' : '#eb993d',
                isIcePillar ? '#d4fdff' : '#ffe082',
                isIcePillar ? '#1e8ab5' : '#a85a1c',
                outline,
                1,
              );
              voxelCube(
                ctx,
                p.x + ox + bw * 0.5,
                by - cSz * 0.4,
                cSz * 0.85,
                isIcePillar ? '#82f0ff' : '#ff722b',
                '#ffffff',
                isIcePillar ? '#2694c2' : '#9c3614',
                outline,
                1,
              );
            }
            ctx.restore();
          }
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 7. Blocky Voxel Pickups (Emerald/XP Cubes, Chunky Gold & Silver Dungeon Coins,
  //    Pixelated Heart Voxels)
  // -------------------------------------------------------------------------

  private queuePickups(cmds: DrawCmd[]): void {
    const t = this.animTime;
    const outline = '#090c14';
    for (let i = 0; i < this.pickups.length; i++) {
      const pk = this.pickups[i];
      if (!pk.alive) continue;
      const spinRate = pk.magnetized ? 11 : 4.6;
      const bob = Math.sin(t * spinRate + pk.bobPhase) * 0.18;
      const p = this.projectRaw(pk.pos.x, pk.pos.y + 0.44 + bob, pk.pos.z);
      if (!p || p.z > 74) continue;
      const baseS = clamp((this.focalLen / p.z) * (pk.magnetized ? 0.4 : 0.34), 2.4, 24);
      const spinW = 0.52 + Math.abs(Math.cos(t * (pk.magnetized ? 9 : 3.5) + pk.bobPhase)) * 0.48;

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          if (pk.kind === 'health') {
            // Beating blocky pixelated Minecraft Heart!
            const beat = 1 + Math.max(0, Math.sin(t * 7 + pk.bobPhase)) * 0.2;
            const px = Math.max(1.5, baseS * 0.46 * beat);
            ctx.fillStyle = 'rgba(255, 64, 87, 0.28)';
            ctx.fillRect(p.x - px * 3, p.y - px * 2.6, px * 6, px * 5.2);

            ctx.fillStyle = '#ff3852';
            ctx.fillRect(p.x - px * 2.2, p.y - px * 1.4, px * 1.8, px * 1.6);
            ctx.fillRect(p.x + px * 0.4, p.y - px * 1.4, px * 1.8, px * 1.6);
            ctx.fillRect(p.x - px * 2.2, p.y - px * 0.4, px * 4.4, px * 1.2);
            ctx.fillRect(p.x - px * 1.4, p.y + px * 0.7, px * 2.8, px * 0.9);
            ctx.fillRect(p.x - px * 0.6, p.y + px * 1.5, px * 1.2, px * 0.7);
            // Crisp white pixel highlight
            ctx.fillStyle = '#ffd6dc';
            ctx.fillRect(p.x - px * 1.7, p.y - px * 1.0, px * 0.7, px * 0.7);
          } else if (pk.kind === 'gold') {
            // Chunky pixel Gold Dungeon Coin (warm bright gold, darker gold pixel border & glint)
            const gs = baseS * 1.2;
            const glint = Math.pow(Math.max(0, Math.sin(t * 6.8 + pk.bobPhase * 1.7)), 4);
            ctx.fillStyle = `rgba(255, 208, 48, ${(0.24 + glint * 0.3).toFixed(2)})`;
            ctx.fillRect(p.x - gs * 1.35, p.y - gs * 1.35, gs * 2.7, gs * 2.7);

            const cw = Math.max(3, gs * 1.9 * spinW);
            const ch = gs * 1.95;
            voxelBox(ctx, p.x - cw * 0.5, p.y - ch * 0.5, cw, ch, '#ffd233', '#fff7ba', '#b87a0e', '#5e3804', Math.max(1.3, gs * 0.14));
            // Embossed inner gold square emblem
            ctx.fillStyle = '#d99518';
            ctx.fillRect(p.x - cw * 0.28, p.y - ch * 0.28, cw * 0.56, ch * 0.56);
            ctx.fillStyle = '#fff9cc';
            ctx.fillRect(p.x - cw * 0.18, p.y - ch * 0.22, cw * 0.24, ch * 0.44);
            if (glint > 0.38) {
              const ss = Math.max(2, gs * 0.52);
              ctx.fillStyle = '#ffffff';
              ctx.fillRect(p.x + cw * 0.2 - ss * 0.5, p.y - ch * 0.42 - ss * 0.5, ss, ss);
            }
          } else if (pk.kind === 'silver') {
            // Chunky pixel cool pale Silver Dungeon Coin (crisp slate border & white sheen)
            const cw = Math.max(3, baseS * 1.8 * spinW);
            const ch = baseS * 1.85;
            voxelBox(ctx, p.x - cw * 0.5, p.y - ch * 0.5, cw, ch, '#d9e4f5', '#ffffff', '#8fa5c4', '#26364d', 1.3);
            ctx.fillStyle = '#a2b7d4';
            ctx.fillRect(p.x - cw * 0.26, p.y - ch * 0.26, cw * 0.52, ch * 0.52);
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(p.x - cw * 0.16, p.y - ch * 0.2, cw * 0.22, ch * 0.4);
          } else {
            // Blocky Minecraft Dungeons Emerald / XP Voxel Cubes!
            const front =
              pk.kind === 'xp_red'
                ? '#ff5552'
                : pk.kind === 'xp_gold'
                  ? '#ffd44d'
                  : pk.kind === 'xp_green'
                    ? '#3ef285'
                    : '#3cc4ff';
            const top =
              pk.kind === 'xp_red'
                ? '#ffc4c2'
                : pk.kind === 'xp_gold'
                  ? '#fff7ba'
                  : pk.kind === 'xp_green'
                    ? '#c8ffdc'
                    : '#ccf2ff';
            const side =
              pk.kind === 'xp_red'
                ? '#b32424'
                : pk.kind === 'xp_gold'
                  ? '#b58014'
                  : pk.kind === 'xp_green'
                    ? '#17994c'
                    : '#1878b5';
            if (pk.magnetized) {
              ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
              ctx.fillRect(p.x - baseS * 1.45, p.y - baseS * 1.45, baseS * 2.9, baseS * 2.9);
            }
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(Math.sin(t * 2.8 + pk.bobPhase) * 0.28 + Math.PI * 0.25);
            voxelCube(ctx, 0, 0, baseS * 1.65, front, top, side, outline, 1.3);
            ctx.restore();
          }
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 8. 5 Iconic Minecraft Dungeons Monsters (Armored Dungeon Zombie, Skeleton
  //    Vanguard, Redstone Golem, Vex, Wraith) + Enchanted Violet-Magenta Elites
  // -------------------------------------------------------------------------

  private queueEnemies(cmds: DrawCmd[]): void {
    const t = this.animTime;
    const terrain = this.terrain;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const p = this.projectRaw(e.pos.x, e.pos.y, e.pos.z);
      if (!p || p.z > 90) continue;
      const s = clamp((this.focalLen / p.z) * e.scale, 3.2, 125);

      // Compute projected ground shadow (crucial for hovering Vex & Wraith!)
      let shadowP: { x: number; y: number; z: number } | null = p;
      if (e.flying && terrain) {
        const gy = terrain.sampleHeight(e.pos.x, e.pos.z);
        shadowP = this.projectRaw(e.pos.x, gy, e.pos.z);
      }

      // Screen-space horizontal facing direction for expressive leans & knockback
      const fwx = Math.sin(e.yaw);
      const fwz = Math.cos(e.yaw);
      const screenDir = fwx * this.rightX + fwz * this.rightZ;
      const dirSign = screenDir >= -0.05 ? 1 : -1;

      const hitRatio = clamp(e.hitFlashTimer / 0.14, 0, 1);
      const kbRatio = clamp(e.knockbackTimer / 0.12, 0, 1);
      const isFlash = e.hitFlashTimer > 0.04;
      const isBurning = e.statusBurnTimer > 0;
      const isChilled = e.statusSlowTimer > 0 && !isFlash && !e.isElite;
      const baseHex = ENEMY_MAP[e.archetype].color;

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          // Blocky square ground shadow
          if (shadowP) {
            const sw = s * (e.archetype === 'stone_golem' ? 1.85 : 1.24);
            const sh = s * (e.archetype === 'stone_golem' ? 0.56 : 0.36);
            ctx.fillStyle = e.flying ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.32)';
            ctx.fillRect(shadowP.x - sw * 0.5, shadowP.y - sh * 0.5, sw, sh);
          }

          // Pulsing Minecraft Dungeons Enchanted violet-magenta aura for Elites!
          if (e.isElite && shadowP) {
            const ep = 0.9 + Math.sin(t * 7.5 + e.animPhase) * 0.14;
            ctx.strokeStyle = 'rgba(184, 77, 255, 0.92)';
            ctx.lineWidth = Math.max(2.0, s * 0.1);
            ctx.beginPath();
            ctx.ellipse(shadowP.x, shadowP.y, s * 1.12 * ep, s * 0.38 * ep, 0, 0, Math.PI * 2);
            ctx.stroke();

            ctx.strokeStyle = 'rgba(255, 102, 240, 0.88)';
            ctx.lineWidth = Math.max(1.5, s * 0.08);
            ctx.beginPath();
            ctx.ellipse(shadowP.x, shadowP.y, s * 0.86 / ep, s * 0.28 / ep, 0, 0, Math.PI * 2);
            ctx.stroke();
          }

          ctx.save();
          // Hit-flash squash punch + knockback recoil tilt
          const squashX = 1 + hitRatio * 0.32;
          const squashY = 1 - hitRatio * 0.24;
          const kbLift = kbRatio * s * 0.18;
          const kbTilt = -dirSign * kbRatio * 0.34;
          ctx.translate(p.x, p.y - kbLift);
          ctx.rotate(kbTilt);
          ctx.scale(squashX, squashY);

          // Subtle violet-magenta Enchanted body aura behind Elite mobs
          if (e.isElite && !isFlash) {
            const glintPulse = 0.22 + Math.sin(t * 8.5 + e.animPhase) * 0.1;
            const auraH = e.archetype === 'stone_golem' ? s * 2.5 : s * 1.85;
            const auraW = e.archetype === 'stone_golem' ? s * 2.1 : s * 1.3;
            ctx.fillStyle = `rgba(196, 78, 255, ${glintPulse.toFixed(2)})`;
            ctx.fillRect(-auraW * 0.5, -auraH, auraW, auraH);
          }

          if (e.archetype === 'goblin') {
            this.drawGoblin(ctx, s, t, e.animPhase, dirSign, isFlash, e.isElite, isBurning, isChilled, baseHex);
          } else if (e.archetype === 'bone_runner') {
            this.drawBoneRunner(ctx, s, t, e.animPhase, dirSign, isFlash, e.isElite, isBurning, isChilled);
          } else if (e.archetype === 'stone_golem') {
            this.drawStoneGolem(ctx, s, t, e.animPhase, dirSign, isFlash, e.isElite, isBurning, isChilled);
          } else if (e.archetype === 'spore_bat') {
            this.drawSporeBat(ctx, s, t, e.animPhase, dirSign, isFlash, e.isElite, isBurning, isChilled);
          } else {
            this.drawPhantom(ctx, s, t, e.animPhase, dirSign, isFlash, e.isElite, isBurning, isChilled);
          }

          // Frosty cyan voxel chill cubes for slowed/chilled enemies
          if (e.statusSlowTimer > 0 && !isFlash) {
            const frostPulse = 0.74 + Math.sin(t * 9 + e.id * 1.7) * 0.24;
            const frostCy = e.archetype === 'stone_golem' ? -s * 1.15 : -s * 0.8;
            ctx.fillStyle = `rgba(124, 238, 255, ${(0.22 * frostPulse).toFixed(2)})`;
            ctx.fillRect(-s * 0.65, frostCy - s * 0.65, s * 1.3, s * 1.3);

            for (let k = 0; k < 3; k++) {
              const ang = t * 2.8 + e.id + (k * Math.PI * 2) / 3;
              const cx = Math.cos(ang) * s * 0.54;
              const cy = frostCy + Math.sin(ang) * s * 0.42;
              const dr = Math.max(2.2, s * 0.18);
              voxelCube(ctx, cx, cy, dr, '#7ceeff', '#ffffff', '#299ec2');
            }
          }

          // Flickering stacked orange-yellow voxel flames if burning
          if (isBurning) {
            const flH = s * (0.34 + Math.sin(t * 20 + e.id) * 0.14);
            voxelCube(ctx, -s * 0.22, -s * 0.55 - flH * 0.4, flH, '#ff6a1f', '#ffd242', '#c43210');
            voxelCube(ctx, s * 0.2, -s * 0.48 - flH * 0.3, flH * 0.85, '#ff8826', '#fff299', '#cc4414');
          }

          // Enchanted Elite rising violet-magenta glint pixels & enchanted crown cube
          if (e.isElite) {
            const crownY =
              e.archetype === 'stone_golem'
                ? -s * 2.62
                : e.archetype === 'phantom'
                  ? -s * 1.56
                  : -s * 2.02;
            const pulse = Math.sin(t * 6.5 + e.animPhase) * s * 0.08;
            ctx.strokeStyle = '#ff66f0';
            ctx.lineWidth = Math.max(1.8, s * 0.09);
            ctx.strokeRect(-s * 0.44, crownY + pulse - s * 0.12, s * 0.88, s * 0.24);
            // Floating shimmering violet-magenta enchantment pixels
            for (let sp = 0; sp < 3; sp++) {
              const cyc = (t * 1.2 + e.animPhase * 0.3 + sp * 0.33) % 1;
              const sx = Math.sin(t * 4 + sp * 2.2 + e.id) * s * 0.62;
              const sy = -s * (0.25 + cyc * 1.85);
              const ps = Math.max(2, s * 0.16 * (1 - cyc * 0.5));
              ctx.fillStyle = sp % 2 === 0 ? '#e570ff' : '#ffd8ff';
              ctx.fillRect(sx - ps * 0.5, sy - ps * 0.5, ps, ps);
            }
          }

          ctx.restore();
        },
      });
    }
  }

  /**
   * `goblin` -> Minecraft Dungeons Armored Dungeon Zombie:
   * Mossy-green square head, teal tunic, iron shoulder trim, and blocky
   * outstretched arms thrust forward bobbing as it shambles!
   */
  private drawGoblin(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    phase: number,
    dirSign: number,
    isFlash: boolean,
    isElite: boolean,
    isBurning: boolean,
    isChilled: boolean,
    baseHex: number,
  ): void {
    const shamble = Math.sin(t * 8.5 + phase);
    const hop = Math.abs(shamble);
    const skin = isFlash
      ? '#ffffff'
      : isElite
        ? '#9d66d6'
        : isChilled
          ? '#7ceeff'
          : isBurning
            ? '#ff8238'
            : hexCss(baseHex);
    const skinTop = isFlash ? '#ffffff' : isElite ? '#c88cff' : isChilled ? '#c4f8ff' : '#79c458';
    const skinSide = isFlash ? '#ffffff' : isElite ? '#6838a3' : isChilled ? '#3d99bd' : '#3d732a';
    const tunic = isFlash ? '#ffffff' : isElite ? '#5e2c99' : isChilled ? '#2c7e9e' : '#26888c';
    const tunicTop = isFlash ? '#ffffff' : isElite ? '#8d4cd6' : isChilled ? '#54b0d1' : '#3ab2b5';
    const tunicSide = isFlash ? '#ffffff' : isElite ? '#3c1869' : isChilled ? '#1a5570' : '#18595e';
    const pants = isFlash ? '#ffffff' : isChilled ? '#224b6e' : '#2f3466';
    const iron = isFlash ? '#ffffff' : isElite ? '#d99eff' : '#8d9aa8';
    const outline = '#090c14';
    const lw = clamp(s * 0.068, 0.85, 2.4);

    ctx.save();
    ctx.translate(0, -hop * s * 0.14);
    ctx.rotate(dirSign * 0.09 + shamble * 0.08);

    // Alternating shambling blocky legs
    const drawLeg = (ox: number, swing: number) => {
      ctx.save();
      ctx.translate(ox, -s * 0.56);
      ctx.rotate(swing * 0.52);
      voxelBox(ctx, -s * 0.12, 0, s * 0.24, s * 0.56, pants, '#434a85', '#1d2045', outline, lw);
      ctx.restore();
    };
    drawLeg(-s * 0.15, shamble);
    drawLeg(s * 0.15, -shamble);

    // Back outstretched blocky green zombie arm thrust forward!
    const armBob = Math.sin(t * 9.5 + phase) * 0.12;
    ctx.save();
    ctx.translate(-dirSign * s * 0.14, -s * 1.12);
    ctx.rotate(dirSign * (-0.18 + armBob));
    voxelBox(
      ctx,
      dirSign > 0 ? 0 : -s * 0.64,
      -s * 0.1,
      s * 0.64,
      s * 0.22,
      skinSide,
      skin,
      '#284f1c',
      outline,
      lw,
    );
    ctx.restore();

    // Boxy teal tattered dungeon tunic torso + iron belt
    voxelBox(ctx, -s * 0.32, -s * 1.24, s * 0.64, s * 0.7, tunic, tunicTop, tunicSide, outline, lw);
    // Tattered tunic hem pixel notches & iron waist trim
    ctx.fillStyle = iron;
    ctx.fillRect(-s * 0.32, -s * 0.68, s * 0.64, s * 0.11);
    ctx.fillStyle = '#4e5866';
    ctx.fillRect(-s * 0.12, -s * 1.16, s * 0.24, s * 0.12);

    // Chunky iron dungeon shoulder trim blocks
    voxelBox(ctx, -s * 0.42, -s * 1.26, s * 0.24, s * 0.24, iron, '#bac6d4', '#5c6673', outline, lw);
    voxelBox(ctx, s * 0.18, -s * 1.26, s * 0.24, s * 0.24, iron, '#bac6d4', '#5c6673', outline, lw);

    // Iconic square mossy-green Minecraft Zombie Head!
    const headSz = s * 0.62;
    const hx = -headSz * 0.5 + dirSign * s * 0.04;
    const hy = -s * 1.24 - headSz;
    voxelBox(ctx, hx, hy, headSz, headSz, skin, skinTop, skinSide, outline, lw);

    // Classic Minecraft Zombie pixel face (mossy forehead flecks + hollow dark square eyes + nose)
    if (!isFlash) {
      ctx.fillStyle = skinSide;
      ctx.fillRect(hx + headSz * 0.1, hy + headSz * 0.1, headSz * 0.24, headSz * 0.14);
      ctx.fillRect(hx + headSz * 0.62, hy + headSz * 0.16, headSz * 0.22, headSz * 0.12);
      // Hollow dark square zombie eyes
      ctx.fillStyle = isElite ? '#ff70f8' : '#111a0e';
      ctx.fillRect(hx + headSz * 0.16, hy + headSz * 0.42, headSz * 0.22, headSz * 0.16);
      ctx.fillRect(hx + headSz * 0.62, hy + headSz * 0.42, headSz * 0.22, headSz * 0.16);
      // Zombie pixel nose & grim frown
      ctx.fillStyle = '#336124';
      ctx.fillRect(hx + headSz * 0.4, hy + headSz * 0.58, headSz * 0.2, headSz * 0.12);
      ctx.fillStyle = '#244719';
      ctx.fillRect(hx + headSz * 0.3, hy + headSz * 0.74, headSz * 0.4, headSz * 0.1);
    }

    // Front outstretched blocky green zombie arm thrust aggressively forward!
    ctx.save();
    ctx.translate(dirSign * s * 0.18, -s * 1.08);
    ctx.rotate(dirSign * (-0.08 - armBob));
    voxelBox(
      ctx,
      dirSign > 0 ? 0 : -s * 0.68,
      -s * 0.11,
      s * 0.68,
      s * 0.23,
      skin,
      skinTop,
      skinSide,
      outline,
      lw,
    );
    // Iron cuff on outstretched arm
    ctx.fillStyle = iron;
    ctx.fillRect(dirSign > 0 ? s * 0.08 : -s * 0.24, -s * 0.11, s * 0.16, s * 0.23);
    ctx.restore();

    ctx.restore();
  }

  /**
   * `bone_runner` -> Minecraft Dungeons Skeleton Vanguard:
   * Crisp white voxel skull w/ dark eye sockets, blue-iron Vanguard helmet,
   * blocky ribcage, and snappy alternating skeletal arms & legs stride!
   */
  private drawBoneRunner(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    phase: number,
    dirSign: number,
    isFlash: boolean,
    isElite: boolean,
    isBurning: boolean,
    isChilled: boolean,
  ): void {
    const stride = Math.sin(t * 13.5 + phase);
    const bounce = Math.abs(stride) * s * 0.14;
    const bone = isFlash
      ? '#ffffff'
      : isElite
        ? '#ebd4ff'
        : isChilled
          ? '#a6f4ff'
          : isBurning
            ? '#ff9d5c'
            : '#ece7d9';
    const boneSide = isFlash ? '#ffffff' : isChilled ? '#5cb8d4' : '#b5ae9c';
    const steelBlue = isFlash ? '#ffffff' : isElite ? '#7e3ed4' : isChilled ? '#328eb8' : '#3d6999';
    const steelLit = isFlash ? '#ffffff' : isElite ? '#be82ff' : isChilled ? '#7ad8ff' : '#6598cc';
    const steelDark = isFlash ? '#ffffff' : isElite ? '#4a1c8a' : isChilled ? '#1c5373' : '#234061';
    const outline = '#090c14';
    const lw = clamp(s * 0.065, 0.85, 2.3);

    ctx.save();
    ctx.translate(0, -bounce);
    ctx.rotate(dirSign * 0.16);

    // Alternating blocky skeletal legs
    const drawBoneLimb = (ox: number, oy: number, w: number, h: number, ang: number) => {
      ctx.save();
      ctx.translate(ox, oy);
      ctx.rotate(ang);
      voxelBox(ctx, -w * 0.5, 0, w, h, bone, '#ffffff', boneSide, outline, lw);
      ctx.restore();
    };
    drawBoneLimb(-s * 0.14, -s * 0.66, s * 0.15, s * 0.66, stride * 0.62);
    drawBoneLimb(s * 0.14, -s * 0.66, s * 0.15, s * 0.66, -stride * 0.62);

    // Back swinging skeletal arm
    drawBoneLimb(-dirSign * s * 0.34, -s * 1.24, s * 0.13, s * 0.58, -stride * 0.72);

    // Hollow dark chest + blocky ivory ribcage bars + blue-iron vanguard pauldrons
    voxelBox(ctx, -s * 0.28, -s * 1.3, s * 0.56, s * 0.64, '#1b1d26', '#2e3240', '#101218', outline, lw);
    ctx.fillStyle = bone;
    ctx.fillRect(-s * 0.06, -s * 1.28, s * 0.12, s * 0.6);
    for (let r = 0; r < 3; r++) {
      const ry = -s * (1.22 - r * 0.17);
      ctx.fillRect(-s * 0.26, ry, s * 0.52, s * 0.085);
    }
    // Blue-iron Vanguard shoulder pauldrons
    voxelBox(ctx, -s * 0.42, -s * 1.32, s * 0.22, s * 0.22, steelBlue, steelLit, steelDark, outline, lw);
    voxelBox(ctx, s * 0.2, -s * 1.32, s * 0.22, s * 0.22, steelBlue, steelLit, steelDark, outline, lw);

    // Crisp square Minecraft Skeleton skull + Blue-Iron Vanguard Helmet!
    const headSz = s * 0.58;
    const hx = -headSz * 0.5 + dirSign * s * 0.05;
    const hy = -s * 1.3 - headSz;
    voxelBox(ctx, hx, hy, headSz, headSz, bone, '#ffffff', boneSide, outline, lw);

    if (!isFlash) {
      // Hollow dark square skull eye sockets, nose cavity & voxel teeth bar
      ctx.fillStyle = isElite ? '#ff66f0' : '#13141c';
      ctx.fillRect(hx + headSz * 0.15, hy + headSz * 0.44, headSz * 0.23, headSz * 0.18);
      ctx.fillRect(hx + headSz * 0.62, hy + headSz * 0.44, headSz * 0.23, headSz * 0.18);
      ctx.fillStyle = '#2d2f3a';
      ctx.fillRect(hx + headSz * 0.43, hy + headSz * 0.62, headSz * 0.14, headSz * 0.12);
      ctx.fillStyle = '#1d1f29';
      ctx.fillRect(hx + headSz * 0.2, hy + headSz * 0.8, headSz * 0.6, headSz * 0.1);
    }

    // Iconic Blue-Iron Vanguard Helmet crowning skull (brow plate + nose bridge + cheek guards!)
    voxelBox(ctx, hx - s * 0.04, hy - s * 0.08, headSz + s * 0.08, headSz * 0.42, steelBlue, steelLit, steelDark, outline, lw);
    ctx.fillStyle = steelBlue;
    ctx.fillRect(hx + headSz * 0.42, hy + headSz * 0.3, headSz * 0.16, headSz * 0.26);
    // Steel helmet crest fin
    voxelBox(ctx, hx + headSz * 0.38, hy - s * 0.2, headSz * 0.24, s * 0.14, steelLit, '#b5d8ff', steelDark, outline, Math.max(0.8, lw * 0.8));

    // Lead swinging skeletal arm holding blocky Vanguard iron blade!
    ctx.save();
    ctx.translate(dirSign * s * 0.32, -s * 1.24);
    ctx.rotate(stride * 0.72 - dirSign * 0.32);
    voxelBox(ctx, -s * 0.065, 0, s * 0.13, s * 0.56, bone, '#ffffff', boneSide, outline, lw);
    // Chunky iron vanguard spear/blade
    voxelBox(ctx, -s * 0.05, s * 0.36, s * 0.1, s * 0.58, steelLit, '#e2f2ff', steelDark, outline, Math.max(0.8, lw * 0.8));
    ctx.restore();

    ctx.restore();
  }

  /**
   * `stone_golem` -> Minecraft Dungeons Redstone Golem:
   * Huge dark basalt/obsidian hulk w/ pulsating glowing crimson Redstone core
   * & orthogonal circuit veins, tiny glowing eyes, heavy swinging stone fists & stomps!
   */
  private drawStoneGolem(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    phase: number,
    _dirSign: number,
    isFlash: boolean,
    isElite: boolean,
    isBurning: boolean,
    isChilled: boolean,
  ): void {
    const waddle = Math.sin(t * 4.2 + phase);
    const stompLift = Math.abs(waddle) * s * 0.1;
    const pulse = 0.78 + Math.sin(t * 6.5 + phase) * 0.22;
    const basalt = isFlash
      ? '#ffffff'
      : isElite
        ? '#45265c'
        : isChilled
          ? '#4b8cb0'
          : isBurning
            ? '#663428'
            : '#323540';
    const basaltTop = isFlash ? '#ffffff' : isElite ? '#733e99' : isChilled ? '#8be8ff' : '#535869';
    const basaltDark = isFlash ? '#ffffff' : isElite ? '#271338' : isChilled ? '#285673' : '#1d1f26';
    const redstone = isFlash ? '#ffffff' : isElite ? '#ff47f0' : '#ff2438';
    const redHot = isFlash ? '#ffffff' : isElite ? '#ffd6ff' : '#ff8c42';
    const outline = '#080a10';
    const lw = clamp(s * 0.075, 1.0, 2.8);

    ctx.save();
    ctx.translate(0, -stompLift);
    ctx.rotate(waddle * 0.085);

    // Heavy blocky basalt stomp legs
    voxelBox(ctx, -s * 0.54, -s * 0.64 + waddle * s * 0.09, s * 0.42, s * 0.64, basalt, basaltTop, basaltDark, outline, lw);
    voxelBox(ctx, s * 0.12, -s * 0.64 - waddle * s * 0.09, s * 0.42, s * 0.64, basalt, basaltTop, basaltDark, outline, lw);

    // Massive broad hulking dark basalt boxy torso & towering square shoulder blocks
    voxelBox(ctx, -s * 0.78, -s * 1.98, s * 1.56, s * 1.38, basalt, basaltTop, basaltDark, outline, lw);
    // Towering blocky shoulder monoliths
    voxelBox(ctx, -s * 1.04, -s * 2.18, s * 0.54, s * 0.66, basalt, basaltTop, basaltDark, outline, lw);
    voxelBox(ctx, s * 0.5, -s * 2.18, s * 0.54, s * 0.66, basalt, basaltTop, basaltDark, outline, lw);

    // Glowing orthogonal Redstone circuit veins across shoulders & chest!
    if (!isFlash) {
      ctx.fillStyle = redstone;
      // Left & right shoulder circuit traces
      ctx.fillRect(-s * 0.92, -s * 1.96, s * 0.34, s * 0.08);
      ctx.fillRect(-s * 0.66, -s * 1.96, s * 0.08, s * 0.42);
      ctx.fillRect(s * 0.58, -s * 1.96, s * 0.34, s * 0.08);
      ctx.fillRect(s * 0.58, -s * 1.96, s * 0.08, s * 0.42);
      // Chest horizontal & vertical redstone circuit traces feeding core
      ctx.fillRect(-s * 0.62, -s * 1.32, s * 1.24, s * 0.08);
      ctx.fillRect(-s * 0.04, -s * 1.78, s * 0.08, s * 0.94);

      // Pulsating glowing crimson Redstone Furnace Core in chest!
      const coreSz = s * (0.48 + pulse * 0.1);
      ctx.fillStyle = isElite
        ? `rgba(255, 71, 240, ${(0.34 * pulse).toFixed(2)})`
        : `rgba(255, 36, 56, ${(0.36 * pulse).toFixed(2)})`;
      ctx.fillRect(-coreSz * 0.85, -s * 1.32 - coreSz * 0.85, coreSz * 1.7, coreSz * 1.7);
      voxelCube(ctx, 0, -s * 1.32, coreSz, redstone, redHot, '#990f1d', outline, lw * 0.85);
      ctx.fillStyle = '#fff5b8';
      ctx.fillRect(-coreSz * 0.22, -s * 1.32 - coreSz * 0.22, coreSz * 0.44, coreSz * 0.44);
    }

    // Colossal heavy swinging blocky basalt slam-fists with Redstone knuckle veins!
    const armSwing = waddle * 0.26;
    const drawFist = (side: number, swing: number) => {
      ctx.save();
      ctx.translate(side * s * 0.96, -s * 1.62);
      ctx.rotate(swing);
      voxelBox(ctx, -s * 0.26, 0, s * 0.52, s * 1.12, basalt, basaltTop, basaltDark, outline, lw);
      if (!isFlash) {
        ctx.fillStyle = redstone;
        ctx.fillRect(-s * 0.16, s * 0.78, s * 0.32, s * 0.12);
        ctx.fillRect(-s * 0.05, s * 0.25, s * 0.1, s * 0.55);
      }
      ctx.restore();
    };
    drawFist(-1, armSwing);
    drawFist(1, -armSwing);

    // Inset boxy dark basalt head with tiny blazing white-red pixel eyes
    voxelBox(ctx, -s * 0.36, -s * 2.38, s * 0.72, s * 0.52, basalt, basaltTop, basaltDark, outline, lw);
    if (!isFlash) {
      ctx.fillStyle = redstone;
      ctx.fillRect(-s * 0.24, -s * 2.18, s * 0.16, s * 0.1);
      ctx.fillRect(s * 0.08, -s * 2.18, s * 0.16, s * 0.1);
      ctx.fillStyle = '#fff8c9';
      ctx.fillRect(-s * 0.18, -s * 2.16, s * 0.06, s * 0.06);
      ctx.fillRect(s * 0.14, -s * 2.16, s * 0.06, s * 0.06);
    }

    ctx.restore();
  }

  /**
   * `spore_bat` -> Minecraft Dungeons Vex:
   * Blocky pale-blue translucent flying imp holding a tiny iron sword with
   * actively flapping blocky pixel wings!
   */
  private drawSporeBat(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    phase: number,
    dirSign: number,
    isFlash: boolean,
    isElite: boolean,
    isBurning: boolean,
    isChilled: boolean,
  ): void {
    const flap = Math.sin(t * 16.5 + phase);
    const hoverBob = Math.cos(t * 6.5 + phase) * s * 0.16;
    const body = isFlash
      ? '#ffffff'
      : isElite
        ? '#d18cff'
        : isChilled
          ? '#8ef4ff'
          : isBurning
            ? '#ff904d'
            : '#7cc8ff';
    const bodyTop = isFlash ? '#ffffff' : isElite ? '#f2c4ff' : '#bce4ff';
    const bodySide = isFlash ? '#ffffff' : isElite ? '#8742ba' : '#4a94cc';
    const wingCol = isFlash ? '#ffffff' : isElite ? 'rgba(240, 176, 255, 0.85)' : 'rgba(182, 234, 255, 0.84)';
    const outline = '#122238';
    const lw = clamp(s * 0.062, 0.8, 2.2);

    ctx.save();
    ctx.translate(0, -s * 0.55 + hoverBob);
    ctx.rotate(dirSign * 0.14);

    // Actively flapping blocky pixel Vex wings on back!
    const drawWing = (side: number) => {
      ctx.save();
      ctx.translate(side * s * 0.18, -s * 0.28);
      ctx.rotate(side * (-0.35 - flap * 0.62));
      voxelBox(
        ctx,
        side > 0 ? 0 : -s * 0.92,
        -s * 0.2,
        s * 0.92,
        s * 0.34,
        wingCol,
        'rgba(255,255,255,0.85)',
        'rgba(104, 178, 232, 0.72)',
        outline,
        lw,
      );
      // Stepped lower wing feather block
      voxelBox(
        ctx,
        side > 0 ? s * 0.14 : -s * 0.72,
        s * 0.12,
        s * 0.58,
        s * 0.2,
        wingCol,
        undefined,
        'rgba(104, 178, 232, 0.65)',
        outline,
        Math.max(0.7, lw * 0.8),
      );
      ctx.restore();
    };
    drawWing(-1);
    drawWing(1);

    // Small translucent blocky Vex torso & tapering floating legs
    ctx.globalAlpha = isFlash ? 1 : 0.92;
    voxelBox(ctx, -s * 0.24, -s * 0.42, s * 0.48, s * 0.54, body, bodyTop, bodySide, outline, lw);
    // Tiny dangling blocky ghost feet
    voxelBox(ctx, -s * 0.18, s * 0.1, s * 0.16, s * 0.22, bodySide, body, '#3471a3', outline, Math.max(0.7, lw * 0.8));
    voxelBox(ctx, s * 0.04, s * 0.12, s * 0.16, s * 0.2, bodySide, body, '#3471a3', outline, Math.max(0.7, lw * 0.8));

    // Square Vex imp head with fierce pixel eyebrows!
    const headSz = s * 0.52;
    voxelBox(ctx, -headSz * 0.5, -s * 0.42 - headSz, headSz, headSz, body, bodyTop, bodySide, outline, lw);
    if (!isFlash) {
      // Fierce angled pixel brows + bright white glowing imp eyes
      ctx.fillStyle = '#1b3d63';
      ctx.fillRect(-headSz * 0.36, -s * 0.42 - headSz * 0.66, headSz * 0.28, headSz * 0.12);
      ctx.fillRect(headSz * 0.08, -s * 0.42 - headSz * 0.66, headSz * 0.28, headSz * 0.12);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-headSz * 0.32, -s * 0.42 - headSz * 0.52, headSz * 0.2, headSz * 0.16);
      ctx.fillRect(headSz * 0.12, -s * 0.42 - headSz * 0.52, headSz * 0.2, headSz * 0.16);
      // Crimson charge flash pupils
      ctx.fillStyle = isElite ? '#ff4ff0' : '#ff3b52';
      ctx.fillRect(-headSz * 0.24, -s * 0.42 - headSz * 0.46, headSz * 0.09, headSz * 0.09);
      ctx.fillRect(headSz * 0.16, -s * 0.42 - headSz * 0.46, headSz * 0.09, headSz * 0.09);
    }

    // Tiny blocky iron sword thrust forward in Vex hand!
    ctx.save();
    ctx.translate(dirSign * s * 0.34, -s * 0.2);
    ctx.rotate(dirSign * (0.45 + Math.sin(t * 10 + phase) * 0.18));
    voxelBox(ctx, -s * 0.08, -s * 0.06, s * 0.16, s * 0.32, body, bodyTop, bodySide, outline, Math.max(0.7, lw * 0.8));
    // Sword crossguard & chunky pixel iron blade
    ctx.fillStyle = '#5c3c22';
    ctx.fillRect(-s * 0.14, -s * 0.14, s * 0.28, s * 0.08);
    voxelBox(ctx, -s * 0.06, -s * 0.68, s * 0.12, s * 0.56, '#d0e2f2', '#ffffff', '#7a94ad', outline, Math.max(0.7, lw * 0.8));
    ctx.restore();

    ctx.restore();
  }

  /**
   * `phantom` -> Minecraft Dungeons Wraith:
   * Floating shadowy-indigo tattered pixel robe, glowing cyan hollow pixel eyes,
   * and raised blocky spell-casting sleeves!
   */
  private drawPhantom(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    phase: number,
    dirSign: number,
    isFlash: boolean,
    isElite: boolean,
    isBurning: boolean,
    isChilled: boolean,
  ): void {
    const hover = Math.sin(t * 4.2 + phase) * s * 0.22;
    const sway = Math.sin(t * 2.9 + phase) * 0.08;
    const pulse = 0.65 + 0.35 * Math.sin(t * 5.2 + phase);
    const robe = isFlash
      ? '#ffffff'
      : isElite
        ? '#451c78'
        : isChilled
          ? '#246894'
          : isBurning
            ? '#7a3324'
            : '#241b42';
    const robeTop = isFlash ? '#ffffff' : isElite ? '#7b3bc4' : isChilled ? '#54b4e0' : '#3d2e6e';
    const robeDark = isFlash ? '#ffffff' : isElite ? '#250c45' : isChilled ? '#143f5e' : '#130d24';
    const cyan = isFlash ? '#ffffff' : isElite ? '#ff66f0' : '#52f2ff';
    const outline = '#090714';
    const lw = clamp(s * 0.065, 0.85, 2.3);

    ctx.save();
    ctx.translate(0, hover);
    ctx.rotate(dirSign * 0.1 + sway);

    // Eerie cyan-indigo square spectral aura behind Wraith
    if (!isFlash) {
      ctx.fillStyle = isElite
        ? `rgba(205, 84, 255, ${(0.22 * pulse).toFixed(2)})`
        : `rgba(82, 242, 255, ${(0.2 * pulse).toFixed(2)})`;
      ctx.fillRect(-s * 0.92, -s * 1.48, s * 1.84, s * 2.15);
    }

    // Raised blocky spell-casting Wraith sleeves!
    const sleeveLift = Math.sin(t * 5.8 + phase) * 0.16;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * s * 0.42, -s * 0.64);
      ctx.rotate(side * (-0.75 + sleeveLift * side));
      voxelBox(ctx, -s * 0.16, -s * 0.62, s * 0.32, s * 0.68, robe, robeTop, robeDark, outline, lw);
      // Glowing cyan spell-fire pixel cube hovering at raised sleeve cuff
      if (!isFlash) {
        voxelCube(ctx, 0, -s * 0.72, s * 0.2 * pulse, cyan, '#ffffff', '#1988a8');
      }
      ctx.restore();
    }

    // Shadowy-indigo blocky Wraith robe torso
    voxelBox(ctx, -s * 0.46, -s * 0.76, s * 0.92, s * 1.12, robe, robeTop, robeDark, outline, lw);
    // Glowing cyan vertical rune trim down robe center
    if (!isFlash) {
      ctx.fillStyle = cyan;
      ctx.fillRect(-s * 0.06, -s * 0.66, s * 0.12, s * 0.82);
    }

    // Tattered stepped blocky pixel robe hem swaying eerily below
    const tWave1 = Math.sin(t * 6.8 + phase) * s * 0.12;
    const tWave2 = Math.cos(t * 6.2 + phase + 1.1) * s * 0.14;
    voxelBox(ctx, -s * 0.46 + tWave1 * 0.4, s * 0.34, s * 0.24, s * 0.36, robeDark, robe, '#0b0717', outline, Math.max(0.8, lw * 0.8));
    voxelBox(ctx, -s * 0.14 + tWave2 * 0.5, s * 0.34, s * 0.28, s * 0.52, robe, robeTop, robeDark, outline, Math.max(0.8, lw * 0.8));
    voxelBox(ctx, s * 0.22 + tWave1 * 0.4, s * 0.34, s * 0.24, s * 0.34, robeDark, robe, '#0b0717', outline, Math.max(0.8, lw * 0.8));

    // Deep blocky shadowy hood framing pitch-black void + glowing cyan hollow pixel eyes!
    const hoodSz = s * 0.68;
    voxelBox(ctx, -hoodSz * 0.5, -s * 0.74 - hoodSz, hoodSz, hoodSz, robe, robeTop, robeDark, outline, lw);
    // Stepped jagged hood crest
    voxelBox(ctx, -hoodSz * 0.32, -s * 0.74 - hoodSz - s * 0.16, hoodSz * 0.64, s * 0.18, robeTop, '#594599', robeDark, outline, Math.max(0.8, lw * 0.8));

    if (!isFlash) {
      // Pitch-black shadow void face
      ctx.fillStyle = '#090612';
      ctx.fillRect(-hoodSz * 0.34, -s * 0.74 - hoodSz * 0.74, hoodSz * 0.68, hoodSz * 0.58);
      // Hollow glowing bright-cyan square pixel eyes
      ctx.fillStyle = `rgba(82, 242, 255, ${(0.38 * pulse).toFixed(2)})`;
      ctx.fillRect(-hoodSz * 0.3, -s * 0.74 - hoodSz * 0.62, hoodSz * 0.26, hoodSz * 0.24);
      ctx.fillRect(hoodSz * 0.04, -s * 0.74 - hoodSz * 0.62, hoodSz * 0.26, hoodSz * 0.24);
      ctx.fillStyle = cyan;
      ctx.fillRect(-hoodSz * 0.24, -s * 0.74 - hoodSz * 0.56, hoodSz * 0.16, hoodSz * 0.14);
      ctx.fillRect(hoodSz * 0.08, -s * 0.74 - hoodSz * 0.56, hoodSz * 0.16, hoodSz * 0.14);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-hoodSz * 0.2, -s * 0.74 - hoodSz * 0.52, hoodSz * 0.07, hoodSz * 0.07);
      ctx.fillRect(hoodSz * 0.12, -s * 0.74 - hoodSz * 0.52, hoodSz * 0.07, hoodSz * 0.07);
    }

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 9. 3 Iconic Minecraft Dungeons Bosses (Redstone Monstrosity, The Nameless
  //    One, The Wretched Wraith)
  // -------------------------------------------------------------------------

  private queueBoss(cmds: DrawCmd[], boss: BossState): void {
    const p = this.projectRaw(boss.pos.x, boss.pos.y, boss.pos.z);
    if (!p) return;
    const s = clamp((this.focalLen / p.z) * 2.35, 10, 175);
    const t = this.animTime;
    const isFlash = boss.hitFlashTimer > 0.035;
    const hitRatio = clamp(boss.hitFlashTimer / 0.12, 0, 1);
    const isWindup = boss.activeTelegraphs.length > 0;
    const isPhase2 = boss.phase === 2;

    cmds.push({
      depth: p.z,
      draw: (ctx) => {
        // Boss square ground shadow
        ctx.fillStyle = 'rgba(0,0,0,0.42)';
        ctx.fillRect(p.x - s * 1.15, p.y - s * 0.24, s * 2.3, s * 0.56);

        // Phase-2 blazing / emerald / violet-cyan boss aura ground ring
        if (isPhase2) {
          const ap = 0.92 + Math.sin(t * 9) * 0.1;
          ctx.strokeStyle =
            boss.id === 'frost_warden'
              ? 'rgba(176, 84, 255, 0.94)'
              : boss.id === 'pharaoh_bonecrusher'
                ? 'rgba(62, 242, 133, 0.92)'
                : 'rgba(255, 42, 56, 0.94)';
          ctx.lineWidth = Math.max(2.6, s * 0.09);
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, s * 1.5 * ap, s * 0.48 * ap, 0, 0, Math.PI * 2);
          ctx.stroke();

          ctx.strokeStyle =
            boss.id === 'frost_warden'
              ? 'rgba(84, 240, 255, 0.86)'
              : boss.id === 'pharaoh_bonecrusher'
                ? 'rgba(255, 212, 72, 0.84)'
                : 'rgba(255, 196, 66, 0.82)';
          ctx.lineWidth = Math.max(1.8, s * 0.06);
          ctx.beginPath();
          ctx.ellipse(p.x, p.y, s * 1.18 / ap, s * 0.36 / ap, 0, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.scale(1 + hitRatio * 0.18, 1 - hitRatio * 0.14);

        if (boss.id === 'king_bonk') {
          this.drawKingBonk(ctx, s, t, isFlash, isWindup, isPhase2, boss.chargeTimer > 0);
        } else if (boss.id === 'pharaoh_bonecrusher') {
          this.drawPharaohBonecrusher(ctx, s, t, isFlash, isWindup, isPhase2);
        } else {
          this.drawFrostWarden(ctx, s, t, isFlash, isWindup, isPhase2);
        }

        ctx.restore();
      },
    });
  }

  /**
   * `king_bonk` -> Minecraft Dungeons REDSTONE MONSTROSITY:
   * Massive obsidian hulk, stepped bull horns, blazing furnace jaw/core,
   * glowing molten Redstone back spikes, and colossal blocky slam fists!
   */
  private drawKingBonk(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    isFlash: boolean,
    isWindup: boolean,
    isPhase2: boolean,
    isCharging: boolean,
  ): void {
    const stomp = Math.sin(t * (isCharging ? 11 : 4.8));
    const corePulse = 0.82 + Math.sin(t * (isPhase2 ? 12 : 6.5)) * 0.18;
    const obs = isFlash ? '#ffffff' : isPhase2 ? '#291724' : '#1f1b29';
    const obsTop = isFlash ? '#ffffff' : isPhase2 ? '#4d2838' : '#3a334a';
    const obsDark = isFlash ? '#ffffff' : '#100d17';
    const redstone = isFlash ? '#ffffff' : '#ff2438';
    const molten = isFlash ? '#ffffff' : '#ff9124';
    const hot = isFlash ? '#ffffff' : '#fff5a6';
    const outline = '#07060c';
    const lw = Math.max(2, s * 0.052);

    ctx.save();
    ctx.translate(0, -Math.abs(stomp) * s * 0.1);
    ctx.rotate(stomp * 0.055);

    // Glowing molten Redstone crystal spikes bursting up from shoulders & back!
    const spikes: [number, number, number, number][] = [
      [-0.84, -2.02, 0.28, 0.72],
      [-0.52, -2.14, 0.3, 0.92],
      [0.22, -2.14, 0.3, 0.92],
      [0.56, -2.02, 0.28, 0.72],
    ];
    for (let i = 0; i < spikes.length; i++) {
      const [sx, sy, sw, sh] = spikes[i];
      const spLift = (isPhase2 ? 1.15 : 1.0) * (0.94 + Math.sin(t * 7 + i) * 0.08);
      voxelBox(ctx, s * sx, s * (sy - sh * spLift), s * sw, s * sh * spLift, redstone, molten, '#990e1c', outline, lw);
      if (!isFlash) {
        ctx.fillStyle = hot;
        ctx.fillRect(s * (sx + sw * 0.25), s * (sy - sh * spLift + 0.06), s * sw * 0.45, s * 0.16);
      }
    }

    // Colossal blocky obsidian legs stomping heavily
    voxelBox(ctx, -s * 0.64, -s * 0.62 + stomp * s * 0.09, s * 0.48, s * 0.62, obs, obsTop, obsDark, outline, lw);
    voxelBox(ctx, s * 0.16, -s * 0.62 - stomp * s * 0.09, s * 0.48, s * 0.62, obs, obsTop, obsDark, outline, lw);

    // Massive hulking obsidian furnace chest & broad shoulders
    voxelBox(ctx, -s * 0.98, -s * 2.04, s * 1.96, s * 1.48, obs, obsTop, obsDark, outline, lw);
    voxelBox(ctx, -s * 1.24, -s * 2.16, s * 0.54, s * 0.76, obs, obsTop, obsDark, outline, lw);
    voxelBox(ctx, s * 0.7, -s * 2.16, s * 0.54, s * 0.76, obs, obsTop, obsDark, outline, lw);

    // Glowing Redstone circuit veins + Blazing Molten Furnace Core inside rib grill!
    if (!isFlash) {
      ctx.fillStyle = redstone;
      ctx.fillRect(-s * 1.1, -s * 1.9, s * 0.34, s * 0.09);
      ctx.fillRect(s * 0.76, -s * 1.9, s * 0.34, s * 0.09);
      ctx.fillRect(-s * 0.82, -s * 1.28, s * 1.64, s * 0.09);

      // Blazing furnace chest cavity
      const fw = s * 0.82 * corePulse;
      const fh = s * 0.66 * corePulse;
      ctx.fillStyle = `rgba(255, 86, 24, ${(0.36 * corePulse).toFixed(2)})`;
      ctx.fillRect(-fw * 0.72, -s * 1.32 - fh * 0.72, fw * 1.44, fh * 1.44);
      voxelBox(ctx, -fw * 0.5, -s * 1.32 - fh * 0.5, fw, fh, molten, hot, redstone, outline, lw * 0.8);
      ctx.fillStyle = hot;
      ctx.fillRect(-fw * 0.3, -s * 1.32 - fh * 0.28, fw * 0.6, fh * 0.56);
      // Obsidian furnace grate bars across chest core
      ctx.fillStyle = obsDark;
      ctx.fillRect(-fw * 0.52, -s * 1.42, fw * 1.04, s * 0.09);
      ctx.fillRect(-fw * 0.52, -s * 1.18, fw * 1.04, s * 0.09);
    }

    // Colossal blocky stone slam-fists (both raise overhead on slam windup!)
    const drawMegaFist = (side: number) => {
      ctx.save();
      ctx.translate(side * s * 1.14, -s * 1.62);
      const ang = isWindup
        ? side * (-2.35 + Math.sin(t * 16) * 0.12)
        : side * (0.14 + stomp * 0.24 * side);
      ctx.rotate(ang);
      voxelBox(ctx, -s * 0.32, 0, s * 0.64, s * 1.28, obs, obsTop, obsDark, outline, lw);
      // Oversized glowing Redstone slam knuckle block
      voxelBox(ctx, -s * 0.38, s * 0.92, s * 0.76, s * 0.54, obsTop, '#564c6b', obsDark, outline, lw);
      if (!isFlash) {
        ctx.fillStyle = redstone;
        ctx.fillRect(-s * 0.3, s * 1.08, s * 0.6, s * 0.14);
        ctx.fillStyle = molten;
        ctx.fillRect(-s * 0.2, s * 1.26, s * 0.4, s * 0.1);
      }
      ctx.restore();
    };
    drawMegaFist(-1);
    drawMegaFist(1);

    // Massive blocky horned Bull-Head + Blazing Furnace Eyes & Jaw!
    voxelBox(ctx, -s * 0.56, -s * 2.52, s * 1.12, s * 0.84, obs, obsTop, obsDark, outline, lw);
    // Stepped curved obsidian Bull Horns jutting from both sides of head!
    for (const side of [-1, 1]) {
      const baseX = side > 0 ? s * 0.52 : -s * 0.94;
      voxelBox(ctx, baseX, -s * 2.44, s * 0.42, s * 0.24, '#3e384d', '#5c5570', obsDark, outline, lw);
      const tipX = side > 0 ? s * 0.74 : -s * 0.98;
      voxelBox(ctx, tipX, -s * 2.94, s * 0.24, s * 0.56, '#504961', '#776e8c', obsDark, outline, lw);
    }

    if (!isFlash) {
      // Blazing molten orange-yellow furnace eyes
      ctx.fillStyle = molten;
      ctx.fillRect(-s * 0.38, -s * 2.28, s * 0.24, s * 0.14);
      ctx.fillRect(s * 0.14, -s * 2.28, s * 0.24, s * 0.14);
      ctx.fillStyle = hot;
      ctx.fillRect(-s * 0.3, -s * 2.24, s * 0.1, s * 0.08);
      ctx.fillRect(s * 0.2, -s * 2.24, s * 0.1, s * 0.08);

      // Blazing glowing molten furnace jaw & iron teeth blocks!
      const jawOpen = isWindup ? s * 0.24 : s * 0.16;
      ctx.fillStyle = molten;
      ctx.fillRect(-s * 0.42, -s * 1.96, s * 0.84, jawOpen);
      ctx.fillStyle = hot;
      ctx.fillRect(-s * 0.32, -s * 1.93, s * 0.64, jawOpen * 0.58);
      ctx.fillStyle = obsDark;
      ctx.fillRect(-s * 0.26, -s * 1.96, s * 0.1, jawOpen * 0.45);
      ctx.fillRect(s * 0.16, -s * 1.96, s * 0.1, jawOpen * 0.45);
    }

    ctx.restore();
  }

  /**
   * `pharaoh_bonecrusher` -> Minecraft Dungeons THE NAMELESS ONE:
   * Golden Nemes crown skull, royal purple-gold tattered blocky robes,
   * glowing emerald pixel eyes, giant emerald Staff & orbiting necromantic rune blocks!
   */
  private drawPharaohBonecrusher(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    isFlash: boolean,
    isWindup: boolean,
    isPhase2: boolean,
  ): void {
    const hover = Math.sin(t * 3.0) * s * 0.16;
    const bone = isFlash ? '#ffffff' : '#f0e6c8';
    const boneSide = isFlash ? '#ffffff' : '#bfb291';
    const gold = isFlash ? '#ffffff' : '#ffcb3d';
    const goldLit = isFlash ? '#ffffff' : '#fff2a6';
    const goldDark = isFlash ? '#ffffff' : '#b88216';
    const purple = isFlash ? '#ffffff' : '#432069';
    const purpleLit = isFlash ? '#ffffff' : '#6c38a3';
    const purpleDark = isFlash ? '#ffffff' : '#261040';
    const emerald = isFlash ? '#ffffff' : '#3ef285';
    const outline = '#090712';
    const lw = Math.max(2, s * 0.052);

    ctx.save();
    ctx.translate(0, -s * 0.22 + hover);

    // Phase-2 necromantic emerald-gold pixel flame aura behind The Nameless One
    if (isPhase2 && !isFlash) {
      for (let f = -2; f <= 2; f++) {
        const fh = s * (1.45 + Math.sin(t * 13 + f * 1.6) * 0.34);
        const fx = f * s * 0.44;
        ctx.fillStyle = f % 2 === 0 ? 'rgba(62, 242, 133, 0.34)' : 'rgba(255, 206, 66, 0.28)';
        ctx.fillRect(fx - s * 0.22, -s * 0.2 - fh, s * 0.44, fh);
      }
    }

    // Orbiting blocky emerald & gold necromantic rune cubes behind crown!
    const haloY = -s * 2.08;
    const haloR = s * 1.24;
    for (let k = 0; k < 8; k++) {
      const a = t * (isPhase2 ? 2.5 : 1.45) + (k / 8) * Math.PI * 2;
      const hx = Math.cos(a) * haloR;
      const hy = haloY + Math.sin(a) * haloR * 0.85;
      const rs = s * (k % 2 === 0 ? 0.28 : 0.22);
      voxelCube(
        ctx,
        hx,
        hy,
        rs,
        k % 2 === 0 ? emerald : gold,
        '#ffffff',
        k % 2 === 0 ? '#188a48' : goldDark,
        outline,
        lw * 0.75,
      );
    }

    // Floating royal purple-gold tattered blocky robes
    voxelBox(ctx, -s * 0.64, -s * 1.66, s * 1.28, s * 1.46, purple, purpleLit, purpleDark, outline, lw);
    // Tattered stepped hem blocks
    const rWave = Math.sin(t * 5.2) * s * 0.08;
    voxelBox(ctx, -s * 0.64 + rWave * 0.5, -s * 0.22, s * 0.36, s * 0.28, purpleDark, purple, '#150826', outline, lw * 0.8);
    voxelBox(ctx, -s * 0.18 - rWave * 0.4, -s * 0.22, s * 0.36, s * 0.38, gold, goldLit, goldDark, outline, lw * 0.8);
    voxelBox(ctx, s * 0.28 + rWave * 0.5, -s * 0.22, s * 0.36, s * 0.28, purpleDark, purple, '#150826', outline, lw * 0.8);

    // Gilded royal sash & exposed blocky bone ribcage
    voxelBox(ctx, -s * 0.26, -s * 1.56, s * 0.52, s * 1.32, '#1a1126', '#2c1e40', '#0f0917', outline, lw);
    ctx.fillStyle = bone;
    for (let r = 0; r < 3; r++) {
      ctx.fillRect(-s * 0.34, -s * (1.42 - r * 0.19), s * 0.68, s * 0.09);
    }
    // Broad gilded gold pharaoh collar blocks
    voxelBox(ctx, -s * 0.86, -s * 1.78, s * 1.72, s * 0.28, gold, goldLit, goldDark, outline, lw);
    ctx.fillStyle = emerald;
    ctx.fillRect(-s * 0.14, -s * 1.72, s * 0.28, s * 0.16);

    // Wide blocky Golden & Royal-Purple striped Nemes Headdress Wings!
    for (const side of [-1, 1]) {
      const wx = side > 0 ? s * 0.36 : -s * 0.94;
      voxelBox(ctx, wx, -s * 2.48, s * 0.58, s * 0.92, gold, goldLit, goldDark, outline, lw);
      if (!isFlash) {
        ctx.fillStyle = purple;
        ctx.fillRect(wx + s * 0.04, -s * 2.3, s * 0.5, s * 0.12);
        ctx.fillRect(wx + s * 0.04, -s * 2.02, s * 0.5, s * 0.12);
        ctx.fillRect(wx + s * 0.04, -s * 1.76, s * 0.5, s * 0.12);
      }
    }
    // Towering blocky Nemes Crown Top + Emerald Uraeus Crest
    voxelBox(ctx, -s * 0.66, -s * 2.66, s * 1.32, s * 0.26, gold, goldLit, goldDark, outline, lw);
    voxelBox(ctx, -s * 0.14, -s * 2.98, s * 0.28, s * 0.36, gold, goldLit, goldDark, outline, lw);
    if (!isFlash) {
      ctx.fillStyle = emerald;
      ctx.fillRect(-s * 0.08, -s * 2.88, s * 0.16, s * 0.16);
    }

    // Crisp square Skeletal Lich Skull + Blazing Glowing Emerald Pixel Eyes!
    const skullSz = s * 0.78;
    voxelBox(ctx, -skullSz * 0.5, -s * 2.42, skullSz, skullSz, bone, '#ffffff', boneSide, outline, lw);
    if (!isFlash) {
      ctx.fillStyle = '#120d1c';
      ctx.fillRect(-s * 0.28, -s * 2.18, s * 0.2, s * 0.18);
      ctx.fillRect(s * 0.08, -s * 2.18, s * 0.2, s * 0.18);
      ctx.fillStyle = emerald;
      ctx.fillRect(-s * 0.24, -s * 2.14, s * 0.14, s * 0.12);
      ctx.fillRect(s * 0.1, -s * 2.14, s * 0.14, s * 0.12);
      ctx.fillStyle = '#e0ffec';
      ctx.fillRect(-s * 0.2, -s * 2.12, s * 0.06, s * 0.06);
      ctx.fillRect(s * 0.14, -s * 2.12, s * 0.06, s * 0.06);
      // Skeletal jaw teeth grid
      ctx.fillStyle = '#1d1629';
      ctx.fillRect(-s * 0.22, -s * 1.82, s * 0.44, s * 0.09);
    }

    // Giant blocky Golden Staff of the Nameless One with rotating glowing Emerald Cube Orb!
    ctx.save();
    ctx.translate(s * 0.92, -s * 1.44);
    ctx.rotate(isWindup ? -0.58 + Math.sin(t * 14) * 0.1 : 0.12 + Math.sin(t * 2.6) * 0.06);
    voxelBox(ctx, -s * 0.08, -s * 1.38, s * 0.16, s * 2.28, gold, goldLit, goldDark, outline, lw);
    // Blocky golden staff prongs framing emerald orb
    voxelBox(ctx, -s * 0.34, -s * 1.88, s * 0.14, s * 0.56, gold, goldLit, goldDark, outline, lw * 0.85);
    voxelBox(ctx, s * 0.2, -s * 1.88, s * 0.14, s * 0.56, gold, goldLit, goldDark, outline, lw * 0.85);
    voxelBox(ctx, -s * 0.34, -s * 1.46, s * 0.68, s * 0.14, gold, goldLit, goldDark, outline, lw * 0.85);

    if (!isFlash) {
      const orbPulse = 0.9 + Math.sin(t * 7.5) * 0.14;
      ctx.fillStyle = 'rgba(62, 242, 133, 0.34)';
      ctx.fillRect(-s * 0.42 * orbPulse, -s * 1.72 - s * 0.42 * orbPulse, s * 0.84 * orbPulse, s * 0.84 * orbPulse);
      ctx.save();
      ctx.translate(0, -s * 1.72);
      ctx.rotate(t * 2.4);
      voxelCube(ctx, 0, 0, s * 0.38 * orbPulse, emerald, '#d4ffe4', '#168c46', outline, lw * 0.8);
      ctx.restore();
    }
    ctx.restore();

    ctx.restore();
  }

  /**
   * `frost_warden` -> Minecraft Dungeons THE WRETCHED WRAITH:
   * Cobalt tattered blocky cloak, packed-ice shoulder blocks, glowing violet-cyan
   * Orb of Dominance shard, wide frost-nova sleeves & orbiting ice blocks!
   */
  private drawFrostWarden(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    isFlash: boolean,
    isWindup: boolean,
    isPhase2: boolean,
  ): void {
    const hover = Math.sin(t * (isPhase2 ? 3.5 : 2.4)) * s * 0.16;
    const cobalt = isFlash ? '#ffffff' : '#1b356b';
    const cobaltLit = isFlash ? '#ffffff' : '#3159a8';
    const cobaltDark = isFlash ? '#ffffff' : '#0f1e40';
    const ice = isFlash ? '#ffffff' : '#52deff';
    const iceLit = isFlash ? '#ffffff' : '#ccfaff';
    const iceDark = isFlash ? '#ffffff' : '#2590bd';
    const orbViolet = isFlash ? '#ffffff' : '#c854ff';
    const orbCore = isFlash ? '#ffffff' : '#7ef8ff';
    const outline = '#080c18';
    const lw = Math.max(2, s * 0.052);

    ctx.save();
    ctx.translate(0, -s * 0.24 + hover);

    // Phase-2 violet-cyan Dominance energy pillars behind Wretched Wraith
    if (isPhase2 && !isFlash) {
      for (let f = -2; f <= 2; f++) {
        const fh = s * (1.7 + Math.sin(t * 13 + f * 1.5) * 0.36);
        const fx = f * s * 0.44;
        ctx.fillStyle = f % 2 === 0 ? 'rgba(182, 74, 255, 0.38)' : 'rgba(82, 236, 255, 0.32)';
        ctx.fillRect(fx - s * 0.2, -s * 0.16 - fh, s * 0.4, fh);
      }
    }

    // Orbiting packed-ice & violet dominance voxel blocks around Wretched Wraith!
    const haloY = -s * 1.98;
    const haloR = s * 1.32;
    const haloSpin = isPhase2 ? 2.8 : 1.45;
    for (let k = 0; k < 8; k++) {
      const a = t * haloSpin + (k / 8) * Math.PI * 2;
      const hx = Math.cos(a) * haloR;
      const hy = haloY + Math.sin(a) * haloR * 0.82;
      const bs = s * (k % 2 === 0 ? 0.3 : 0.24);
      voxelCube(
        ctx,
        hx,
        hy,
        bs,
        k % 3 === 0 ? orbViolet : ice,
        iceLit,
        k % 3 === 0 ? '#5c1a99' : iceDark,
        outline,
        lw * 0.75,
      );
    }

    // Wide hovering frosty blocky sleeves (spread dramatically wide during frost-nova windups!)
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * s * 0.74, -s * 1.66);
      const sleeveAng = isWindup
        ? side * (-1.35 + Math.sin(t * 15) * 0.1)
        : side * (-0.38 + Math.sin(t * 3.2 + side) * 0.12);
      ctx.rotate(sleeveAng);
      voxelBox(ctx, -s * 0.24, 0, s * 0.48, s * 1.12, cobalt, cobaltLit, cobaltDark, outline, lw);
      // Frosty cyan cuff & swirling frost-orb at sleeve tip
      voxelBox(ctx, -s * 0.26, s * 0.88, s * 0.52, s * 0.26, ice, iceLit, iceDark, outline, lw * 0.85);
      if (!isFlash) {
        voxelCube(ctx, 0, s * 1.24, s * 0.24, isWindup ? orbViolet : orbCore, '#ffffff', iceDark);
      }
      ctx.restore();
    }

    // Tall tattered cobalt-indigo blocky Lich cloak
    voxelBox(ctx, -s * 0.68, -s * 1.84, s * 1.36, s * 1.64, cobalt, cobaltLit, cobaltDark, outline, lw);
    // Jagged stepped tattered robe hem blocks swaying below
    const cWave = Math.sin(t * 5.0) * s * 0.1;
    voxelBox(ctx, -s * 0.68 + cWave * 0.5, -s * 0.22, s * 0.34, s * 0.34, cobaltDark, cobalt, '#081229', outline, lw * 0.8);
    voxelBox(ctx, -s * 0.22 - cWave * 0.4, -s * 0.22, s * 0.44, s * 0.46, cobalt, cobaltLit, cobaltDark, outline, lw * 0.8);
    voxelBox(ctx, s * 0.34 + cWave * 0.5, -s * 0.22, s * 0.34, s * 0.34, cobaltDark, cobalt, '#081229', outline, lw * 0.8);

    // Jagged stacked glowing cyan Packed-Ice shoulder blocks!
    for (const side of [-1, 1]) {
      const sx = side > 0 ? s * 0.58 : -s * 1.18;
      voxelBox(ctx, sx, -s * 2.12, s * 0.6, s * 0.54, ice, iceLit, iceDark, outline, lw);
      const spX = side > 0 ? s * 0.84 : -s * 1.12;
      voxelBox(ctx, spX, -s * 2.52, s * 0.28, s * 0.46, iceLit, '#ffffff', ice, outline, lw * 0.85);
    }

    // Glowing Violet-Cyan Orb of Dominance Shard blazing in chest!
    const shardPulse = 0.88 + Math.sin(t * (isPhase2 ? 11 : 5.8)) * 0.14;
    if (!isFlash) {
      ctx.fillStyle = `rgba(196, 84, 255, ${(0.38 * shardPulse).toFixed(2)})`;
      ctx.fillRect(-s * 0.56 * shardPulse, -s * 1.44 - s * 0.56 * shardPulse, s * 1.12 * shardPulse, s * 1.12 * shardPulse);
      ctx.save();
      ctx.translate(0, -s * 1.44);
      ctx.rotate(Math.PI * 0.25);
      voxelCube(ctx, 0, 0, s * 0.52 * shardPulse, orbViolet, '#ffd9ff', '#5c1899', outline, lw * 0.85);
      voxelCube(ctx, 0, 0, s * 0.26 * shardPulse, orbCore, '#ffffff', '#2998b8');
      ctx.restore();
    }

    // Tall ominous hooded cobalt voxel head + jagged packed-ice crown + Dominance crest!
    const hoodSz = s * 0.86;
    voxelBox(ctx, -hoodSz * 0.5, -s * 2.66, hoodSz, hoodSz, cobalt, cobaltLit, cobaltDark, outline, lw);
    // Towering blocky packed-ice crown spires
    voxelBox(ctx, -s * 0.48, -s * 2.98, s * 0.22, s * 0.36, ice, iceLit, iceDark, outline, lw * 0.85);
    voxelBox(ctx, -s * 0.14, -s * 3.16, s * 0.28, s * 0.54, iceLit, '#ffffff', ice, outline, lw * 0.85);
    voxelBox(ctx, s * 0.26, -s * 2.98, s * 0.22, s * 0.36, ice, iceLit, iceDark, outline, lw * 0.85);

    if (!isFlash) {
      // Deep shadowed hood face void + blazing violet-cyan hollow pixel eyes
      ctx.fillStyle = '#09071a';
      ctx.fillRect(-s * 0.32, -s * 2.48, s * 0.64, s * 0.52);
      ctx.fillStyle = isPhase2 ? orbViolet : orbCore;
      ctx.fillRect(-s * 0.24, -s * 2.3, s * 0.16, s * 0.14);
      ctx.fillRect(s * 0.08, -s * 2.3, s * 0.16, s * 0.14);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(-s * 0.2, -s * 2.27, s * 0.07, s * 0.07);
      ctx.fillRect(s * 0.12, -s * 2.27, s * 0.07, s * 0.07);
      // Glowing violet Orb of Dominance crest jewel on crown center
      voxelCube(ctx, 0, -s * 2.86, s * 0.2, orbViolet, '#ffffff', '#52158c');
    }

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 10. 6 Blocky Minecraft Dungeons Voxel Heroes with Swinging Arms & Legs
  //     (Sir Bonk, Foxy, Skelly, CL4NK, Megachad, Kage/Ninja)
  // -------------------------------------------------------------------------

  private queuePlayer(cmds: DrawCmd[], player: PlayerState): void {
    const p = this.projectRaw(player.pos.x, player.pos.y, player.pos.z);
    if (!p) return;
    const s = clamp(this.focalLen / p.z, 14, 128);
    const t = this.animTime;
    const speed = player.horizontalSpeed;
    const moveFactor = clamp(speed / 12, 0, 1.35);

    const stride =
      player.grounded && !player.isSliding
        ? Math.sin(this.playerStridePhase) * moveFactor
        : player.isSliding
          ? 0.35
          : 0.25;
    const runBob =
      player.grounded && !player.isSliding && speed > 0.8
        ? Math.abs(Math.sin(this.playerStridePhase)) * 0.14 * Math.min(1, moveFactor)
        : 0;

    // Facing relative to camera for subtle 3D parallax on shield, weapon, tail & cape
    const fwx = Math.sin(this.playerFacingYaw);
    const fwz = Math.cos(this.playerFacingYaw);
    const facingX = clamp(fwx * this.rightX + fwz * this.rightZ, -1, 1);

    const hurtFlash = player.hurtFlashTimer > 0.02;
    const crouchScaleY = lerp(1, 0.74, this.playerSlideBlend);
    const crouchScaleX = lerp(1, 1.14, this.playerSlideBlend);
    const totalScaleX = this.playerSquashX * crouchScaleX;
    const totalScaleY = this.playerSquashY * crouchScaleY;

    // Normalized weapon swing progress (0 at swing start -> 1 at end)
    const isSwinging = player.attackSwingTimer > 0.008;
    const swingProgress = isSwinging
      ? clamp(1 - player.attackSwingTimer / Math.max(0.12, this.playerSwingPeak), 0, 1)
      : 0;

    cmds.push({
      depth: p.z,
      draw: (ctx) => {
        // Crisp square voxel ground shadow (shrinks subtly during high jumps)
        const shadowScale = player.grounded ? 1 : clamp(1 - Math.abs(player.vel.y) * 0.02, 0.65, 0.95);
        const sw = s * 1.28 * shadowScale;
        const sh = s * 0.4 * shadowScale;
        ctx.fillStyle = 'rgba(0,0,0,0.34)';
        ctx.fillRect(p.x - sw * 0.5, p.y - sh * 0.5, sw, sh);

        // Bright ground sparks square halo when sliding fast
        if (player.isSliding && speed > 6) {
          ctx.fillStyle =
            this.characterId === 'skelly' || this.characterId === 'cl4nk'
              ? 'rgba(54, 245, 216, 0.28)'
              : this.characterId === 'megachad'
                ? 'rgba(69, 230, 255, 0.28)'
                : this.characterId === 'ninja'
                  ? 'rgba(230, 57, 86, 0.28)'
                  : 'rgba(255, 224, 102, 0.26)';
          ctx.fillRect(p.x - s * 0.9, p.y - s * 0.26, s * 1.8, s * 0.52);
        }

        ctx.save();
        ctx.translate(p.x, p.y - s * runBob);
        // Lean into slide / carve turns
        ctx.rotate(this.playerBoardTilt * 0.24 + facingX * this.playerBodyLean * 0.45);
        ctx.scale(totalScaleX, totalScaleY);

        if (this.characterId === 'sir_bonk') {
          this.drawSirBonk(ctx, s, t, stride, moveFactor, facingX, hurtFlash, isSwinging, swingProgress, player.vel.y);
        } else if (this.characterId === 'foxy') {
          this.drawFoxy(ctx, s, t, stride, moveFactor, facingX, hurtFlash, isSwinging, swingProgress, player.vel.y);
        } else if (this.characterId === 'skelly') {
          this.drawSkelly(ctx, s, t, moveFactor, facingX, hurtFlash, isSwinging, swingProgress, player.isSliding);
        } else if (this.characterId === 'cl4nk') {
          this.drawCl4nk(ctx, s, t, stride, moveFactor, facingX, hurtFlash, isSwinging, swingProgress, player.vel.y);
        } else if (this.characterId === 'megachad') {
          this.drawMegachad(ctx, s, t, stride, moveFactor, facingX, hurtFlash, isSwinging, swingProgress);
        } else {
          this.drawNinja(ctx, s, t, stride, moveFactor, facingX, hurtFlash, isSwinging, swingProgress, player.vel.y);
        }

        ctx.restore();
      },
    });
  }

  private drawSirBonk(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    stride: number,
    moveFactor: number,
    facingX: number,
    hurtFlash: boolean,
    isSwinging: boolean,
    swingProg: number,
    velY: number,
  ): void {
    const steel = hurtFlash ? '#ff6a5e' : '#96a8bc';
    const steelLit = hurtFlash ? '#ffa89e' : '#c4d5e8';
    const steelDark = hurtFlash ? '#b33430' : '#505e70';
    const blue = hurtFlash ? '#ff857a' : '#2f65a8';
    const blueDark = hurtFlash ? '#992b27' : '#1d4275';
    const gold = hurtFlash ? '#ffe0d4' : '#f4c64e';
    const goldDark = hurtFlash ? '#b8685c' : '#b38118';
    const outline = '#090c14';
    const lw = Math.max(1.5, s * 0.06);

    // 1. Fluttering blocky royal-blue cape behind armor
    const capeBillow = Math.sin(t * (7 + moveFactor * 5)) * s * (0.08 + moveFactor * 0.07);
    const capeLift = clamp(-velY * 0.02, -0.18, 0.3) * s;
    voxelBox(
      ctx,
      -s * 0.44 - facingX * s * 0.08 + capeBillow * 0.5,
      -s * 1.18,
      s * 0.88,
      s * 0.88 - capeLift,
      blueDark,
      blue,
      '#122b4f',
      outline,
      lw,
    );

    // 2. Swinging blocky armored steel legs
    const drawLeg = (ox: number, swing: number) => {
      ctx.save();
      ctx.translate(ox, -s * 0.5);
      ctx.rotate(swing * 0.56);
      voxelBox(ctx, -s * 0.13, 0, s * 0.26, s * 0.5, steelDark, steel, '#323c4a', outline, lw);
      ctx.fillStyle = gold;
      ctx.fillRect(-s * 0.13, s * 0.18, s * 0.26, s * 0.08);
      ctx.restore();
    };
    drawLeg(-s * 0.17, stride);
    drawLeg(s * 0.17, -stride);

    // 3. Boxy steel breastplate + royal blue tabard + gold belt
    voxelBox(ctx, -s * 0.36, -s * 1.2, s * 0.72, s * 0.72, steel, steelLit, steelDark, outline, lw);
    voxelBox(ctx, -s * 0.2, -s * 1.18, s * 0.4, s * 0.78, blue, '#4c86cf', blueDark, outline, Math.max(1, lw * 0.85));
    // Gold heraldic cross & belt
    ctx.fillStyle = gold;
    ctx.fillRect(-s * 0.05, -s * 1.06, s * 0.1, s * 0.32);
    ctx.fillRect(-s * 0.14, -s * 0.96, s * 0.28, s * 0.09);
    voxelBox(ctx, -s * 0.38, -s * 0.62, s * 0.76, s * 0.13, gold, '#fff0a6', goldDark, outline, Math.max(1, lw * 0.8));

    // 4. Swinging blocky left steel arm + square gold-rimmed Crest Shield!
    ctx.save();
    ctx.translate(-s * 0.46, -s * 1.12);
    ctx.rotate(-stride * 0.52 - 0.12);
    voxelBox(ctx, -s * 0.12, 0, s * 0.24, s * 0.56, steel, steelLit, steelDark, outline, lw);
    // Square chunky Minecraft Knight Shield mounted on left forearm
    voxelBox(ctx, -s * 0.24 + facingX * s * 0.06, s * 0.08, s * 0.48, s * 0.58, gold, '#fff0a6', goldDark, outline, lw);
    voxelBox(ctx, -s * 0.16 + facingX * s * 0.06, s * 0.16, s * 0.32, s * 0.42, blue, '#4d87d4', blueDark);
    ctx.fillStyle = gold;
    ctx.fillRect(-s * 0.06 + facingX * s * 0.06, s * 0.3, s * 0.12, s * 0.14);
    ctx.restore();

    // 5. Crisp Square Minecraft Steel Bucket Helm + Golden Visor + Bobbing Blocky Red Plume!
    const headSz = s * 0.62;
    const hx = -headSz * 0.5;
    const hy = -s * 1.2 - headSz;

    // Bobbing blocky crimson plume crest
    const plumeBob = Math.sin(t * (9 + moveFactor * 4)) * 0.14 - clamp(velY * 0.025, -0.3, 0.3);
    ctx.save();
    ctx.translate(0, hy);
    ctx.rotate(plumeBob - facingX * 0.15);
    voxelBox(ctx, -s * 0.1, -s * 0.34, s * 0.2, s * 0.34, hurtFlash ? '#ff857a' : '#e0353b', '#ff6e74', '#94181e', outline, lw);
    voxelBox(ctx, -s * 0.18, -s * 0.38, s * 0.18, s * 0.16, hurtFlash ? '#ff857a' : '#c9262e', '#ff6e74', '#871318', outline, Math.max(1, lw * 0.8));
    ctx.restore();

    voxelBox(ctx, hx, hy, headSz, headSz, steel, steelLit, steelDark, outline, lw);
    // Gold crown rim band
    voxelBox(ctx, hx - s * 0.03, hy - s * 0.04, headSz + s * 0.06, s * 0.12, gold, '#fff0a6', goldDark, outline, Math.max(1, lw * 0.8));
    // Dark recessed pixel visor slit + glowing golden pixel eyes
    const vx = facingX * s * 0.05;
    ctx.fillStyle = '#141821';
    ctx.fillRect(vx - s * 0.23, hy + headSz * 0.44, s * 0.46, s * 0.15);
    ctx.fillStyle = '#ffe259';
    ctx.fillRect(vx - s * 0.18, hy + headSz * 0.49, s * 0.13, s * 0.07);
    ctx.fillRect(vx + s * 0.05, hy + headSz * 0.49, s * 0.13, s * 0.07);

    // 6. Swinging blocky right steel arm + Oversized Blocky Bonk Hammer!
    ctx.save();
    ctx.translate(s * 0.46, -s * 1.12);
    const armAng = isSwinging
      ? -1.25 + Math.sin(swingProg * Math.PI * 0.85) * 2.5
      : stride * 0.52 - 0.18;

    if (isSwinging) {
      ctx.save();
      ctx.globalAlpha = (1 - swingProg) * 0.86;
      ctx.strokeStyle = '#ffcf48';
      ctx.lineWidth = Math.max(5, s * 0.36 * (1 - swingProg * 0.4));
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.arc(0, 0, s * 0.96, armAng - 1.5 - Math.PI * 0.5, armAng - Math.PI * 0.5);
      ctx.stroke();
      ctx.strokeStyle = '#fff9d6';
      ctx.lineWidth = Math.max(2.5, s * 0.15);
      ctx.beginPath();
      ctx.arc(0, 0, s * 1.02, armAng - 1.1 - Math.PI * 0.5, armAng - Math.PI * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    ctx.rotate(armAng);
    voxelBox(ctx, -s * 0.12, 0, s * 0.24, s * 0.54, steel, steelLit, steelDark, outline, lw);
    // Chunky blocky Bonk Hammer held in fist
    ctx.translate(0, s * 0.44);
    ctx.rotate(-0.42);
    voxelBox(ctx, -s * 0.07, -s * 0.92, s * 0.14, s * 1.08, '#7a4b24', '#9e6536', '#4d2d14', outline, lw);
    voxelBox(ctx, -s * 0.4, -s * 1.24, s * 0.8, s * 0.46, '#8f592c', '#b5743c', '#5c3618', outline, lw);
    ctx.fillStyle = steelDark;
    ctx.fillRect(-s * 0.28, -s * 1.26, s * 0.12, s * 0.5);
    ctx.fillRect(s * 0.16, -s * 1.26, s * 0.12, s * 0.5);
    ctx.fillStyle = gold;
    ctx.fillRect(-s * 0.44, -s * 1.2, s * 0.09, s * 0.38);
    ctx.fillRect(s * 0.35, -s * 1.2, s * 0.09, s * 0.38);
    ctx.restore();
  }

  private drawFoxy(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    stride: number,
    moveFactor: number,
    facingX: number,
    hurtFlash: boolean,
    isSwinging: boolean,
    swingProg: number,
    velY: number,
  ): void {
    const fur = hurtFlash ? '#ff6a5e' : '#ef7426';
    const furLit = hurtFlash ? '#ff9d8f' : '#ff984a';
    const furDark = hurtFlash ? '#b33430' : '#b84f14';
    const cream = hurtFlash ? '#ffe0d4' : '#f9ead0';
    const dark = hurtFlash ? '#8f2924' : '#3a2a24';
    const teal = hurtFlash ? '#ff9e94' : '#20d6ab';
    const tealDark = hurtFlash ? '#b84e48' : '#148f72';
    const outline = '#090c14';
    const lw = Math.max(1.4, s * 0.058);

    // 1. Wagging stacked-block bushy orange + cream-tipped voxel Fox Tail!
    const tailWag = Math.sin(t * (5.5 + moveFactor * 4.5)) * 0.26 - facingX * 0.28;
    const tailLift = clamp(-velY * 0.02, -0.22, 0.24);
    ctx.save();
    ctx.translate(-s * 0.18 - facingX * s * 0.1, -s * 0.58);
    ctx.rotate(-0.52 + tailWag + tailLift);
    voxelBox(ctx, -s * 0.54, -s * 0.14, s * 0.56, s * 0.28, fur, furLit, furDark, outline, lw);
    voxelBox(ctx, -s * 0.88, -s * 0.17, s * 0.38, s * 0.34, cream, '#ffffff', '#cbb89c', outline, lw);
    ctx.restore();

    // 2. Nimble swinging blocky dark-pawed legs
    const drawLeg = (ox: number, swing: number) => {
      ctx.save();
      ctx.translate(ox, -s * 0.48);
      ctx.rotate(swing * 0.64);
      voxelBox(ctx, -s * 0.11, 0, s * 0.22, s * 0.48, fur, furLit, furDark, outline, lw);
      ctx.fillStyle = dark;
      ctx.fillRect(-s * 0.11, s * 0.3, s * 0.22, s * 0.18);
      ctx.restore();
    };
    drawLeg(-s * 0.15, stride);
    drawLeg(s * 0.15, -stride);

    // 3. Boxy orange fox torso + cream chest tuft + dark belt
    voxelBox(ctx, -s * 0.3, -s * 1.18, s * 0.6, s * 0.72, fur, furLit, furDark, outline, lw);
    ctx.fillStyle = cream;
    ctx.fillRect(-s * 0.14, -s * 1.1, s * 0.28, s * 0.44);
    ctx.fillStyle = dark;
    ctx.fillRect(-s * 0.32, -s * 0.64, s * 0.64, s * 0.11);

    // 4. Fluttering blocky Teal Scarf collar + streaming ribbon block
    const scarfWave = Math.sin(t * (9 + moveFactor * 5)) * s * 0.12;
    voxelBox(
      ctx,
      -s * 0.62 - facingX * s * 0.16,
      -s * 1.12 + scarfWave,
      s * 0.38,
      s * 0.24,
      teal,
      '#6effdb',
      tealDark,
      outline,
      lw,
    );
    voxelBox(ctx, -s * 0.34, -s * 1.24, s * 0.68, s * 0.17, teal, '#6effdb', tealDark, outline, lw);

    // 5. Swinging blocky left fox arm
    ctx.save();
    ctx.translate(-s * 0.4, -s * 1.1);
    ctx.rotate(-stride * 0.6 + 0.12);
    voxelBox(ctx, -s * 0.1, 0, s * 0.2, s * 0.48, fur, furLit, furDark, outline, lw);
    ctx.fillStyle = dark;
    ctx.fillRect(-s * 0.1, s * 0.34, s * 0.2, s * 0.14);
    ctx.restore();

    // 6. Crisp Square Minecraft Fox Head + Twitching Blocky Ears + Protruding Square Snout!
    const headSz = s * 0.58;
    const hx = -headSz * 0.5;
    const hy = -s * 1.22 - headSz;
    const twitchPulse = Math.pow(Math.max(0, Math.sin(t * 2.3)), 16) * Math.sin(t * 36) * 0.26;

    const drawEar = (side: number, twitch: number) => {
      ctx.save();
      ctx.translate(side * s * 0.2, hy);
      ctx.rotate(side * 0.12 + twitch);
      voxelBox(ctx, -s * 0.1, -s * 0.28, s * 0.2, s * 0.28, fur, furLit, furDark, outline, lw);
      ctx.fillStyle = dark;
      ctx.fillRect(-s * 0.1, -s * 0.28, s * 0.2, s * 0.11);
      ctx.restore();
    };
    drawEar(-1, -twitchPulse);
    drawEar(1, twitchPulse * 0.45);

    voxelBox(ctx, hx, hy, headSz, headSz, fur, furLit, furDark, outline, lw);
    // Blocky cream cheek tufts
    ctx.fillStyle = cream;
    ctx.fillRect(hx, hy + headSz * 0.62, headSz, headSz * 0.36);

    // Protruding square Minecraft fox snout + dark pixel nose + bright pixel eyes!
    const snoutX = facingX * s * 0.1;
    voxelBox(ctx, snoutX - s * 0.14, hy + headSz * 0.58, s * 0.28, s * 0.22, cream, '#ffffff', '#cbb89c', outline, Math.max(1, lw * 0.8));
    ctx.fillStyle = dark;
    ctx.fillRect(snoutX - s * 0.06, hy + headSz * 0.64, s * 0.12, s * 0.09);
    // Crisp square fox pixel eyes
    ctx.fillStyle = '#1b1410';
    ctx.fillRect(snoutX - s * 0.22, hy + headSz * 0.36, s * 0.12, s * 0.12);
    ctx.fillRect(snoutX + s * 0.1, hy + headSz * 0.36, s * 0.12, s * 0.12);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(snoutX - s * 0.2, hy + headSz * 0.38, s * 0.05, s * 0.05);
    ctx.fillRect(snoutX + s * 0.12, hy + headSz * 0.38, s * 0.05, s * 0.05);

    // 7. Swinging right arm + Chunky Voxel Firestaff with Rotating Fire Cube Orb!
    ctx.save();
    ctx.translate(s * 0.4, -s * 1.08);
    const staffAng = isSwinging
      ? -0.78 + Math.sin(swingProg * Math.PI) * 1.55
      : stride * 0.52 + 0.12;

    if (isSwinging) {
      ctx.save();
      ctx.globalAlpha = (1 - swingProg) * 0.84;
      ctx.strokeStyle = '#ff6b26';
      ctx.lineWidth = Math.max(4, s * 0.26);
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.arc(0, 0, s * 1.05, staffAng - 1.1 - Math.PI * 0.5, staffAng - Math.PI * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    ctx.rotate(staffAng);
    voxelBox(ctx, -s * 0.1, 0, s * 0.2, s * 0.46, fur, furLit, furDark, outline, lw);
    // Blocky Firestaff shaft & gold cradle
    voxelBox(ctx, -s * 0.05, -s * 1.02, s * 0.1, s * 1.46, '#6e4326', '#945d38', '#452814', outline, lw);
    voxelBox(ctx, -s * 0.18, -s * 1.08, s * 0.36, s * 0.1, '#f5c84c', '#fff4b3', '#b38216', outline, Math.max(1, lw * 0.8));

    // Rotating blazing orange-yellow fire voxel cube orb!
    const orbPulse = 0.88 + Math.sin(t * 17) * 0.15;
    const orbY = -s * 1.28;
    ctx.fillStyle = 'rgba(255, 118, 32, 0.36)';
    ctx.fillRect(-s * 0.34 * orbPulse, orbY - s * 0.34 * orbPulse, s * 0.68 * orbPulse, s * 0.68 * orbPulse);
    ctx.save();
    ctx.translate(0, orbY);
    ctx.rotate(t * 4.2);
    voxelCube(ctx, 0, 0, s * 0.34 * orbPulse, '#ff5a1f', '#fff299', '#b82a0e', outline, Math.max(0.9, lw * 0.8));
    ctx.restore();
    ctx.restore();
  }

  private drawSkelly(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    moveFactor: number,
    facingX: number,
    hurtFlash: boolean,
    isSwinging: boolean,
    swingProg: number,
    isSliding: boolean,
  ): void {
    const bone = hurtFlash ? '#ff6a5e' : '#f0ece1';
    const boneSide = hurtFlash ? '#b33430' : '#bdb6a4';
    const dark = hurtFlash ? '#78221e' : '#222633';
    const cyan = hurtFlash ? '#ff9e94' : '#36f5d8';
    const magenta = hurtFlash ? '#ff7a70' : '#ff38b8';
    const outline = '#090c14';
    const lw = Math.max(1.4, s * 0.058);

    // 1. Blocky Neon Cyan-Magenta Voxel Skateboard with glowing underglow!
    ctx.save();
    ctx.translate(0, -s * 0.14);
    ctx.rotate(this.playerBoardTilt * 0.55);

    ctx.fillStyle = 'rgba(54, 245, 216, 0.36)';
    ctx.fillRect(-s * 0.78, s * 0.04, s * 1.56, s * 0.2);

    // Chunky square voxel skateboard wheels
    for (const wx of [-s * 0.42, s * 0.42]) {
      voxelBox(ctx, wx - s * 0.1, 0, s * 0.2, s * 0.18, dark, '#424961', '#11141c', outline, lw);
      ctx.fillStyle = magenta;
      ctx.fillRect(wx - s * 0.05, s * 0.05, s * 0.1, s * 0.08);
    }

    // Flat rectangular voxel deck with kicked nose & tail blocks
    voxelBox(ctx, -s * 0.68, -s * 0.14, s * 1.36, s * 0.14, cyan, '#b8fff3', '#159985', outline, lw);
    ctx.fillStyle = magenta;
    ctx.fillRect(-s * 0.68, -s * 0.04, s * 1.36, s * 0.06);
    ctx.restore();

    // 2. Skater-stance blocky skeleton legs + mismatched magenta & cyan voxel sneakers
    const stanceShift = isSliding ? 0.16 : 0;
    voxelBox(ctx, -s * 0.28, -s * 0.68, s * 0.16, s * 0.48, bone, '#ffffff', boneSide, outline, lw);
    voxelBox(ctx, s * 0.12, -s * 0.68, s * 0.16, s * 0.48, bone, '#ffffff', boneSide, outline, lw);
    voxelBox(ctx, -s * 0.36, -s * 0.28, s * 0.26, s * 0.13, magenta, '#ff85d4', '#a81876', outline, lw);
    voxelBox(ctx, s * 0.1, -s * 0.28, s * 0.26, s * 0.13, cyan, '#a8ffef', '#149985', outline, lw);

    // 3. Fluttering blocky neon-magenta scarf ribbon
    const scarfWave = Math.sin(t * (10 + moveFactor * 5)) * s * 0.12;
    voxelBox(
      ctx,
      -s * 0.68 - facingX * s * 0.16,
      -s * 1.18 + scarfWave,
      s * 0.42,
      s * 0.2,
      magenta,
      '#ff85d4',
      '#a81876',
      outline,
      lw,
    );

    // 4. Boxy dark skeleton torso with horizontal blocky ivory ribcage bars!
    voxelBox(ctx, -s * 0.28, -s * 1.24, s * 0.56, s * 0.58, dark, '#3a4054', '#12151f', outline, lw);
    ctx.fillStyle = bone;
    ctx.fillRect(-s * 0.06, -s * 1.22, s * 0.12, s * 0.54);
    for (let r = 0; r < 3; r++) {
      ctx.fillRect(-s * 0.26, -s * (1.16 - r * 0.15), s * 0.52, s * 0.085);
    }

    // Balance swinging left blocky skeletal arm
    ctx.save();
    ctx.translate(-s * 0.34, -s * 1.16);
    ctx.rotate(0.55 + stanceShift + Math.sin(t * 5.2) * 0.12);
    voxelBox(ctx, -s * 0.07, 0, s * 0.14, s * 0.48, bone, '#ffffff', boneSide, outline, lw);
    ctx.restore();

    // 5. Crisp Square Minecraft Skeleton Skull + Blocky Skater Helmet + Neon Cyan Pixel Shades!
    const headSz = s * 0.58;
    const hx = -headSz * 0.5;
    const hy = -s * 1.24 - headSz;
    voxelBox(ctx, hx, hy, headSz, headSz, bone, '#ffffff', boneSide, outline, lw);
    // Blocky voxel jaw teeth notch
    ctx.fillStyle = dark;
    ctx.fillRect(hx + headSz * 0.18, hy + headSz * 0.78, headSz * 0.64, headSz * 0.12);

    // Blocky dark skater helmet cap + magenta racing stripe
    voxelBox(ctx, hx - s * 0.04, hy - s * 0.08, headSz + s * 0.08, headSz * 0.4, dark, '#3d4459', '#11141c', outline, lw);
    ctx.fillStyle = magenta;
    ctx.fillRect(-s * 0.07, hy - s * 0.08, s * 0.14, headSz * 0.4);

    // Neon cyan pixel shades with bright lens gleam
    const shX = facingX * s * 0.06;
    ctx.fillStyle = cyan;
    ctx.fillRect(shX - s * 0.27, hy + headSz * 0.42, s * 0.24, s * 0.16);
    ctx.fillRect(shX + s * 0.03, hy + headSz * 0.42, s * 0.24, s * 0.16);
    ctx.fillRect(shX - s * 0.04, hy + headSz * 0.45, s * 0.08, s * 0.06);
    ctx.fillStyle = '#0e1320';
    ctx.fillRect(shX - s * 0.23, hy + headSz * 0.45, s * 0.16, s * 0.1);
    ctx.fillRect(shX + s * 0.07, hy + headSz * 0.45, s * 0.16, s * 0.1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(shX - s * 0.2, hy + headSz * 0.46, s * 0.06, s * 0.04);
    ctx.fillRect(shX + s * 0.1, hy + headSz * 0.46, s * 0.06, s * 0.04);

    // 6. Right skeletal arm + Spinning Blocky Bone Boomerang!
    ctx.save();
    ctx.translate(s * 0.44 + facingX * s * 0.05, -s * 1.06);
    const spinRate = isSwinging ? 28 : 5.5;
    if (isSwinging) {
      ctx.save();
      ctx.globalAlpha = (1 - swingProg) * 0.85;
      ctx.strokeStyle = cyan;
      ctx.lineWidth = Math.max(3, s * 0.16);
      ctx.strokeRect(-s * 0.42, -s * 0.42, s * 0.84, s * 0.84);
      ctx.restore();
    }
    ctx.rotate(t * spinRate);
    // Strictly blocky V-shaped voxel Bone Boomerang
    voxelBox(ctx, -s * 0.36, -s * 0.12, s * 0.42, s * 0.16, bone, '#ffffff', boneSide, outline, lw);
    voxelBox(ctx, -s * 0.06, -s * 0.12, s * 0.16, s * 0.42, bone, '#ffffff', boneSide, outline, lw);
    ctx.fillStyle = cyan;
    ctx.fillRect(-s * 0.08, -s * 0.1, s * 0.16, s * 0.16);
    ctx.restore();
  }

  private drawCl4nk(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    stride: number,
    moveFactor: number,
    facingX: number,
    hurtFlash: boolean,
    isSwinging: boolean,
    swingProg: number,
    velY: number,
  ): void {
    const brass = hurtFlash ? '#ff6a5e' : '#dfb054';
    const brassLit = hurtFlash ? '#ff9f94' : '#f7d586';
    const brassDark = hurtFlash ? '#a6342c' : '#8f6624';
    const gunmetal = hurtFlash ? '#6e221e' : '#2d323e';
    const crimson = hurtFlash ? '#ff7d70' : '#9c2d2d';
    const crimsonLit = hurtFlash ? '#ffa89e' : '#c94242';
    const leather = hurtFlash ? '#7a2c24' : '#5e351c';
    const gold = hurtFlash ? '#ffe0d4' : '#f7ca52';
    const teal = '#38f2e6';
    const outline = '#090c14';
    const lw = Math.max(1.4, s * 0.058);

    // 1. Billowing blocky crimson cowboy poncho behind chassis
    const ponchoBillow = Math.sin(t * (7.5 + moveFactor * 5)) * s * (0.08 + moveFactor * 0.07);
    const ponchoLift = clamp(-velY * 0.02, -0.18, 0.28) * s;
    voxelBox(
      ctx,
      -s * 0.52 - facingX * s * 0.08 + ponchoBillow * 0.5,
      -s * 1.18,
      s * 1.04,
      s * 0.72 - ponchoLift,
      crimson,
      crimsonLit,
      '#661a1a',
      outline,
      lw,
    );
    ctx.fillStyle = gold;
    ctx.fillRect(-s * 0.5 - facingX * s * 0.08 + ponchoBillow * 0.5, -s * 0.56 - ponchoLift, s * 1.0, s * 0.08);

    // 2. Swinging blocky brass robot legs + western leather spurred boots
    const drawLeg = (ox: number, swing: number) => {
      ctx.save();
      ctx.translate(ox, -s * 0.5);
      ctx.rotate(swing * 0.58);
      voxelBox(ctx, -s * 0.11, 0, s * 0.22, s * 0.26, brass, brassLit, brassDark, outline, lw);
      voxelBox(ctx, -s * 0.12, s * 0.24, s * 0.24, s * 0.26, leather, '#824b28', '#3b2010', outline, lw);
      ctx.fillStyle = gold;
      ctx.fillRect(-s * 0.17, s * 0.36, s * 0.07, s * 0.07);
      ctx.restore();
    };
    drawLeg(-s * 0.17, stride);
    drawLeg(s * 0.17, -stride);

    // 3. Boxy riveted brass torso + gunbelt + front crimson serape block
    voxelBox(ctx, -s * 0.34, -s * 1.18, s * 0.68, s * 0.7, brass, brassLit, brassDark, outline, lw);
    voxelBox(ctx, -s * 0.38, -s * 0.64, s * 0.76, s * 0.13, leather, '#824b28', '#3b2010', outline, Math.max(1, lw * 0.8));
    voxelBox(ctx, -s * 0.1, -s * 0.66, s * 0.2, s * 0.17, gold, '#fff4b3', brassDark, outline, Math.max(1, lw * 0.8));
    // Front crimson poncho serape collar
    voxelBox(ctx, -s * 0.42, -s * 1.2, s * 0.84, s * 0.38, crimson, crimsonLit, '#661a1a', outline, lw);
    ctx.fillStyle = gold;
    ctx.fillRect(-s * 0.4, -s * 0.9, s * 0.8, s * 0.07);

    // 4. Swinging blocky brass left robot arm
    ctx.save();
    ctx.translate(-s * 0.44, -s * 1.08);
    ctx.rotate(-stride * 0.54 + 0.14);
    voxelBox(ctx, -s * 0.1, 0, s * 0.2, s * 0.46, brass, brassLit, brassDark, outline, lw);
    ctx.fillStyle = gunmetal;
    ctx.fillRect(-s * 0.1, s * 0.36, s * 0.2, s * 0.12);
    ctx.restore();

    // 5. Crisp Square Brass Robot Head + Glowing Teal Square Cyclops Visor + Blocky Stetson Hat!
    const headSz = s * 0.56;
    const hx = -headSz * 0.5;
    const hy = -s * 1.18 - headSz;
    voxelBox(ctx, hx, hy, headSz, headSz, brass, brassLit, brassDark, outline, lw);
    // Side iron ear bolts
    voxelBox(ctx, hx - s * 0.09, hy + headSz * 0.36, s * 0.09, s * 0.14, gunmetal, '#4c5469', '#161921', outline, Math.max(0.9, lw * 0.8));
    voxelBox(ctx, hx + headSz, hy + headSz * 0.36, s * 0.09, s * 0.14, gunmetal, '#4c5469', '#161921', outline, Math.max(0.9, lw * 0.8));

    // Recessed visor band & pulsing glowing square teal cyclops eye
    const eyeX = facingX * s * 0.07;
    ctx.fillStyle = gunmetal;
    ctx.fillRect(eyeX - s * 0.22, hy + headSz * 0.36, s * 0.44, s * 0.2);
    const eyePulse = 0.92 + Math.sin(t * 7.5) * 0.1;
    const eyeSz = s * 0.16 * eyePulse;
    ctx.fillStyle = 'rgba(56, 242, 230, 0.36)';
    ctx.fillRect(eyeX - eyeSz, hy + headSz * 0.46 - eyeSz, eyeSz * 2, eyeSz * 2);
    ctx.fillStyle = teal;
    ctx.fillRect(eyeX - eyeSz * 0.6, hy + headSz * 0.46 - eyeSz * 0.6, eyeSz * 1.2, eyeSz * 1.2);
    ctx.fillStyle = '#eaffff';
    ctx.fillRect(eyeX - eyeSz * 0.25, hy + headSz * 0.46 - eyeSz * 0.25, eyeSz * 0.5, eyeSz * 0.5);

    // Blocky wide-brimmed Minecraft Stetson Cowboy Hat!
    voxelBox(ctx, -s * 0.62, hy - s * 0.1, s * 1.24, s * 0.12, leather, '#824b28', '#3b2010', outline, lw);
    voxelBox(ctx, -s * 0.3, hy - s * 0.44, s * 0.6, s * 0.36, leather, '#824b28', '#3b2010', outline, lw);
    ctx.fillStyle = gold;
    ctx.fillRect(-s * 0.3, hy - s * 0.18, s * 0.6, s * 0.08);

    // 6. Right brass arm + Chunky Blocky Brass Six-Shooter Revolver with Square Gold Muzzle Flash!
    ctx.save();
    ctx.translate(s * 0.46 + facingX * s * 0.06, -s * 1.02);
    const recoil = isSwinging ? Math.sin(Math.min(1, swingProg * 1.9) * Math.PI) : 0;
    const aimAngle = -0.14 - recoil * 0.65 + stride * 0.28;
    ctx.rotate(aimAngle);

    voxelBox(ctx, -s * 0.1, -s * 0.06, s * 0.2, s * 0.34, brass, brassLit, brassDark, outline, lw);
    // Blocky Revolver grip, cylinder & gleaming brass barrel
    voxelBox(ctx, -s * 0.06, s * 0.06, s * 0.14, s * 0.24, leather, '#824b28', '#3b2010', outline, Math.max(0.9, lw * 0.8));
    voxelBox(ctx, s * 0.04, -s * 0.12, s * 0.18, s * 0.18, gunmetal, '#4d566b', '#171a24', outline, Math.max(0.9, lw * 0.8));
    voxelBox(ctx, s * 0.18, -s * 0.12, s * 0.46, s * 0.12, gold, '#fff4b3', brassDark, outline, Math.max(0.9, lw * 0.8));

    if (isSwinging && swingProg < 0.45) {
      const fSz = (1 - swingProg / 0.45) * s * 0.36;
      ctx.fillStyle = '#ffd24a';
      ctx.fillRect(s * 0.64, -s * 0.06 - fSz * 0.5, fSz * 1.1, fSz);
      ctx.fillStyle = '#fffce0';
      ctx.fillRect(s * 0.66, -s * 0.06 - fSz * 0.25, fSz * 0.6, fSz * 0.5);
    }
    ctx.restore();
  }

  private drawMegachad(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    stride: number,
    moveFactor: number,
    facingX: number,
    hurtFlash: boolean,
    isSwinging: boolean,
    swingProg: number,
  ): void {
    const bronze = hurtFlash ? '#ff6a5e' : '#eaab6e';
    const bronzeLit = hurtFlash ? '#ff9f94' : '#ffc991';
    const bronzeDeep = hurtFlash ? '#b33830' : '#b8763c';
    const gold = hurtFlash ? '#ffe0d4' : '#ffd240';
    const goldDark = hurtFlash ? '#a65448' : '#b38114';
    const trunks = hurtFlash ? '#6e221e' : '#23293a';
    const hair = hurtFlash ? '#ffd6b0' : '#f7ca44';
    const emerald = '#3ef298';
    const aegisCyan = '#45e6ff';
    const outline = '#090c14';
    const lw = Math.max(1.5, s * 0.064);

    const stompSway = Math.sin(t * (5.6 + moveFactor * 3)) * 0.05 * Math.min(1, moveFactor + 0.25);
    ctx.save();
    ctx.rotate(stompSway);

    // 1. Heavy swinging muscular bronze voxel legs + gold-trimmed boots
    const drawHeavyLeg = (ox: number, swing: number) => {
      ctx.save();
      ctx.translate(ox, -s * 0.54);
      ctx.rotate(swing * 0.46);
      voxelBox(ctx, -s * 0.16, 0, s * 0.32, s * 0.28, bronze, bronzeLit, bronzeDeep, outline, lw);
      voxelBox(ctx, -s * 0.17, s * 0.24, s * 0.34, s * 0.3, trunks, '#3b4561', '#141721', outline, lw);
      ctx.fillStyle = gold;
      ctx.fillRect(-s * 0.17, s * 0.22, s * 0.34, s * 0.08);
      ctx.restore();
    };
    drawHeavyLeg(-s * 0.22, stride);
    drawHeavyLeg(s * 0.22, -stride);

    // 2. Massive extra-broad boxy muscular bronze voxel torso + trunks + Gold Championship Belt!
    voxelBox(ctx, -s * 0.42, -s * 0.74, s * 0.84, s * 0.24, trunks, '#3b4561', '#141721', outline, lw);
    voxelBox(ctx, -s * 0.54, -s * 1.44, s * 1.08, s * 0.74, bronze, bronzeLit, bronzeDeep, outline, lw);
    // Blocky pixel pecs & abs contours
    ctx.fillStyle = bronzeDeep;
    ctx.fillRect(-s * 0.42, -s * 1.12, s * 0.36, s * 0.07);
    ctx.fillRect(s * 0.06, -s * 1.12, s * 0.36, s * 0.07);
    ctx.fillRect(-s * 0.04, -s * 1.24, s * 0.08, s * 0.42);
    ctx.fillRect(-s * 0.22, -s * 0.96, s * 0.44, s * 0.06);

    // Championship belt & oversized square emerald medallion
    voxelBox(ctx, -s * 0.46, -s * 0.8, s * 0.92, s * 0.16, gold, '#fff4b3', goldDark, outline, lw);
    voxelBox(ctx, -s * 0.16, -s * 0.84, s * 0.32, s * 0.24, gold, '#fff4b3', goldDark, outline, lw);
    ctx.fillStyle = emerald;
    ctx.fillRect(-s * 0.08, -s * 0.78, s * 0.16, s * 0.12);

    // 3. Huge square deltoid shoulder blocks + swinging muscular left arm with gold wristband!
    voxelBox(ctx, -s * 0.78, -s * 1.46, s * 0.28, s * 0.32, bronze, bronzeLit, bronzeDeep, outline, lw);
    voxelBox(ctx, s * 0.5, -s * 1.46, s * 0.28, s * 0.32, bronze, bronzeLit, bronzeDeep, outline, lw);

    ctx.save();
    ctx.translate(-s * 0.68, -s * 1.22);
    ctx.rotate(-stride * 0.45 + 0.18 + Math.sin(t * 4.8) * 0.08);
    voxelBox(ctx, -s * 0.14, 0, s * 0.28, s * 0.52, bronze, bronzeLit, bronzeDeep, outline, lw);
    voxelBox(ctx, -s * 0.15, s * 0.32, s * 0.3, s * 0.11, gold, '#fff4b3', goldDark, outline, Math.max(1, lw * 0.8));
    ctx.restore();

    // 4. Crisp Square Chiseled-Jaw Bronze Head + Golden Pixel Pompadour + Neon-Emerald Shades!
    const headSz = s * 0.58;
    const hx = -headSz * 0.5;
    const hy = -s * 1.44 - headSz;
    voxelBox(ctx, hx, hy, headSz, headSz, bronze, bronzeLit, bronzeDeep, outline, lw);
    // Blocky golden pompadour hair block
    voxelBox(ctx, hx - s * 0.04, hy - s * 0.22, headSz + s * 0.14, s * 0.24, hair, '#fff4a6', goldDark, outline, lw);

    const shX = facingX * s * 0.06;
    ctx.fillStyle = '#121622';
    ctx.fillRect(shX - s * 0.29, hy + headSz * 0.32, s * 0.58, s * 0.18);
    ctx.fillStyle = emerald;
    ctx.fillRect(shX - s * 0.25, hy + headSz * 0.35, s * 0.21, s * 0.11);
    ctx.fillRect(shX + s * 0.04, hy + headSz * 0.35, s * 0.21, s * 0.11);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(shX - s * 0.22, hy + headSz * 0.37, s * 0.07, s * 0.04);
    ctx.fillRect(shX + s * 0.07, hy + headSz * 0.37, s * 0.07, s * 0.04);

    // 5. Right muscular arm bracing Glowing Blocky Cyan-Gold Aegis Shield!
    ctx.save();
    const braceShift = isSwinging ? Math.sin(swingProg * Math.PI) : 0;
    ctx.translate(
      s * (0.68 - braceShift * 0.2) + facingX * s * 0.07,
      -s * (1.02 + braceShift * 0.08),
    );
    ctx.rotate(stride * 0.32 - 0.1 - braceShift * 0.25);

    const aegisPulse = 0.94 + Math.sin(t * 6.5) * 0.08 + braceShift * 0.16;
    const shW = s * 0.74 * aegisPulse;
    const shH = s * 0.86 * aegisPulse;
    ctx.fillStyle = `rgba(69, 230, 255, ${(0.3 + braceShift * 0.3).toFixed(2)})`;
    ctx.fillRect(-shW * 0.65, -shH * 0.65, shW * 1.3, shH * 1.3);

    // Gold voxel shield border + glowing cyan inner core + central gold boss cube
    voxelBox(ctx, -shW * 0.5, -shH * 0.5, shW, shH, gold, '#fff4b3', goldDark, outline, lw);
    voxelBox(ctx, -shW * 0.36, -shH * 0.36, shW * 0.72, shH * 0.72, aegisCyan, '#ccfaff', '#1c97b8');
    voxelBox(ctx, -s * 0.11, -s * 0.11, s * 0.22, s * 0.22, gold, '#fff4b3', goldDark, outline, Math.max(0.9, lw * 0.8));

    ctx.restore();
    ctx.restore();
  }

  private drawNinja(
    ctx: CanvasRenderingContext2D,
    s: number,
    t: number,
    stride: number,
    moveFactor: number,
    facingX: number,
    hurtFlash: boolean,
    isSwinging: boolean,
    swingProg: number,
    velY: number,
  ): void {
    const indigo = hurtFlash ? '#ff6a5e' : '#262d42';
    const indigoLit = hurtFlash ? '#ff9f94' : '#3d4869';
    const darkCloth = hurtFlash ? '#8f2924' : '#141826';
    const armor = hurtFlash ? '#c9524c' : '#4a5a7d';
    const crimson = hurtFlash ? '#ff948a' : '#e63956';
    const crimsonDark = hurtFlash ? '#992232' : '#9c1b33';
    const gold = hurtFlash ? '#ffe0d4' : '#f2c64b';
    const katanaGlow = '#d0f0ff';
    const outline = '#090c14';
    const lw = Math.max(1.4, s * 0.058);

    ctx.save();
    ctx.rotate(facingX * 0.12 * moveFactor);

    const headSz = s * 0.58;
    const hy = -s * 1.18 - headSz;

    // 1. Twin fluttering blocky crimson headband pixel ribbons streaming behind head!
    const wave1 = Math.sin(t * (10 + moveFactor * 6)) * s * (0.12 + moveFactor * 0.07);
    const wave2 = Math.cos(t * (9.2 + moveFactor * 5.5) + 1.4) * s * (0.13 + moveFactor * 0.08);
    const tailLift = clamp(-velY * 0.02, -0.18, 0.26) * s;
    const tailDir = facingX >= 0 ? -1 : 1;

    const drawRibbon = (yOff: number, wv: number, len: number) => {
      const rx1 = tailDir > 0 ? s * 0.22 : -s * (0.22 + len * 0.5);
      const rx2 = tailDir > 0 ? s * (0.22 + len * 0.45) : -s * (0.22 + len);
      voxelBox(ctx, rx1, hy + yOff + wv * 0.4 - tailLift * 0.5, s * len * 0.52, s * 0.13, crimson, '#ff738a', crimsonDark, outline, Math.max(0.9, lw * 0.8));
      voxelBox(ctx, rx2, hy + yOff + wv - tailLift, s * len * 0.56, s * 0.11, crimson, '#ff738a', crimsonDark, outline, Math.max(0.9, lw * 0.8));
    };
    drawRibbon(headSz * 0.18, wave1, 0.72);
    drawRibbon(headSz * 0.34, wave2, 0.84);

    // 2. Nimble swinging blocky dark-indigo shinobi legs with crimson shin wraps
    const drawLeg = (ox: number, swing: number) => {
      ctx.save();
      ctx.translate(ox, -s * 0.48);
      ctx.rotate(swing * 0.66);
      voxelBox(ctx, -s * 0.1, 0, s * 0.2, s * 0.48, indigo, indigoLit, darkCloth, outline, lw);
      ctx.fillStyle = crimson;
      ctx.fillRect(-s * 0.1, s * 0.18, s * 0.2, s * 0.11);
      ctx.fillStyle = darkCloth;
      ctx.fillRect(-s * 0.1, s * 0.36, s * 0.2, s * 0.12);
      ctx.restore();
    };
    drawLeg(-s * 0.16, stride);
    drawLeg(s * 0.16, -stride);

    // 3. Boxy dark-indigo shinobi tunic + crimson sash & blocky steel shoulder plates
    voxelBox(ctx, -s * 0.32, -s * 1.18, s * 0.64, s * 0.72, indigo, indigoLit, darkCloth, outline, lw);
    // Crimson sash belt & diagonal cross strap
    ctx.fillStyle = crimson;
    ctx.fillRect(-s * 0.32, -s * 0.66, s * 0.64, s * 0.12);
    ctx.fillRect(-s * 0.22, -s * 1.14, s * 0.14, s * 0.22);
    ctx.fillRect(-s * 0.08, -s * 0.96, s * 0.16, s * 0.22);
    ctx.fillRect(s * 0.08, -s * 0.8, s * 0.14, s * 0.16);
    // Blocky steel shinobi shoulder guards
    voxelBox(ctx, -s * 0.44, -s * 1.2, s * 0.2, s * 0.2, armor, '#7c92bd', '#2a334a', outline, lw);
    voxelBox(ctx, s * 0.24, -s * 1.2, s * 0.2, s * 0.2, armor, '#7c92bd', '#2a334a', outline, lw);

    // 4. Swinging blocky left shinobi arm with crimson wrist wrap
    ctx.save();
    ctx.translate(-s * 0.4, -s * 1.06);
    ctx.rotate(-stride * 0.62 + 0.28 + moveFactor * 0.25);
    voxelBox(ctx, -s * 0.09, 0, s * 0.18, s * 0.46, indigo, indigoLit, darkCloth, outline, lw);
    ctx.fillStyle = crimson;
    ctx.fillRect(-s * 0.09, s * 0.26, s * 0.18, s * 0.11);
    ctx.restore();

    // 5. Crisp Square Hooded Shinobi Head + Dark Mask + Crimson Headband + Glowing White Pixel Eyes!
    const hx = -headSz * 0.5;
    voxelBox(ctx, hx, hy, headSz, headSz, indigo, indigoLit, darkCloth, outline, lw);
    // Dark lower cloth shinobi mask
    ctx.fillStyle = darkCloth;
    ctx.fillRect(hx + s * 0.02, hy + headSz * 0.56, headSz - s * 0.04, headSz * 0.42);
    // Crimson pixel forehead headband + steel brow plate
    ctx.fillStyle = crimson;
    ctx.fillRect(hx, hy + headSz * 0.16, headSz, headSz * 0.18);
    ctx.fillStyle = armor;
    ctx.fillRect(-s * 0.12 + facingX * s * 0.04, hy + headSz * 0.16, s * 0.24, headSz * 0.18);
    // Glowing fierce white square pixel eyes
    const eyeX = facingX * s * 0.06;
    ctx.fillStyle = '#090c14';
    ctx.fillRect(eyeX - s * 0.22, hy + headSz * 0.38, s * 0.44, s * 0.12);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(eyeX - s * 0.18, hy + headSz * 0.41, s * 0.12, s * 0.07);
    ctx.fillRect(eyeX + s * 0.06, hy + headSz * 0.41, s * 0.12, s * 0.07);

    // 6. Swinging right shinobi arm + Chunky Glowing Voxel Katana + Razor Crescent Slash Smear!
    ctx.save();
    ctx.translate(s * 0.42 + facingX * s * 0.05, -s * 1.04);
    const idleAng = stride * 0.54 + 0.2;
    const katanaAng = isSwinging
      ? -1.45 + Math.sin(swingProg * Math.PI * 0.92) * 2.85
      : idleAng;

    if (isSwinging) {
      ctx.save();
      ctx.globalAlpha = (1 - swingProg) * 0.9;
      ctx.strokeStyle = '#7ceeff';
      ctx.lineWidth = Math.max(4, s * 0.28 * (1 - swingProg * 0.35));
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ctx.arc(0, 0, s * 1.12, katanaAng - 1.55 - Math.PI * 0.5, katanaAng - Math.PI * 0.5);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(2, s * 0.12);
      ctx.beginPath();
      ctx.arc(0, 0, s * 1.16, katanaAng - 1.15 - Math.PI * 0.5, katanaAng - Math.PI * 0.5);
      ctx.stroke();
      ctx.restore();
    }

    ctx.rotate(katanaAng);
    voxelBox(ctx, -s * 0.09, 0, s * 0.18, s * 0.42, indigo, indigoLit, darkCloth, outline, lw);
    ctx.translate(0, s * 0.34);
    ctx.rotate(-0.35);
    // Crimson hilt + gold square tsuba guard
    voxelBox(ctx, -s * 0.045, -s * 0.06, s * 0.09, s * 0.28, crimson, '#ff738a', crimsonDark, outline, Math.max(0.9, lw * 0.8));
    voxelBox(ctx, -s * 0.12, -s * 0.12, s * 0.24, s * 0.07, gold, '#fff4b3', '#a67b14', outline, Math.max(0.9, lw * 0.8));
    // Luminous Katana glow aura + blocky stepped glowing pixel blade
    ctx.fillStyle = 'rgba(138, 232, 255, 0.42)';
    ctx.fillRect(-s * 0.11, -s * 1.38, s * 0.22, s * 1.28);
    voxelBox(ctx, -s * 0.055, -s * 1.34, s * 0.11, s * 1.22, katanaGlow, '#ffffff', '#7ccbe6', outline, Math.max(0.9, lw * 0.8));
    ctx.restore();

    ctx.restore();
  }

  // -------------------------------------------------------------------------
  // 11. Blocky Voxel Projectiles, Enchanted Orbit Blades, Square Voxel Cube
  //     Particles & Square Pixel Ambient Motes
  // -------------------------------------------------------------------------

  private queueProjectiles(cmds: DrawCmd[]): void {
    const t = this.animTime;
    const outline = '#090c14';
    for (let i = 0; i < this.projectiles.length; i++) {
      const pr = this.projectiles[i];
      if (!pr.alive) continue;
      const p = this.projectRaw(pr.pos.x, pr.pos.y, pr.pos.z);
      if (!p || p.z > 88) continue;
      const s = clamp((this.focalLen / p.z) * Math.max(0.32, pr.radius * 0.85), 3, 32);
      const col = hexCss(pr.color || 0xff702b);

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          if (pr.kind === 'fireball') {
            // Tumbling Minecraft Voxel Fireball Cube + trailing pixel ember cubes!
            const tailP = this.projectRaw(
              pr.pos.x - pr.vel.x * 0.055,
              pr.pos.y - pr.vel.y * 0.055,
              pr.pos.z - pr.vel.z * 0.055,
            );
            if (tailP) {
              const midX = (p.x + tailP.x) * 0.5;
              const midY = (p.y + tailP.y) * 0.5;
              ctx.fillStyle = 'rgba(255, 110, 24, 0.62)';
              ctx.fillRect(midX - s * 0.65, midY - s * 0.65, s * 1.3, s * 1.3);
              ctx.fillStyle = 'rgba(255, 196, 56, 0.45)';
              ctx.fillRect(tailP.x - s * 0.45, tailP.y - s * 0.45, s * 0.9, s * 0.9);
            }
            ctx.fillStyle = 'rgba(255, 108, 24, 0.34)';
            ctx.fillRect(p.x - s * 1.45, p.y - s * 1.45, s * 2.9, s * 2.9);

            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(t * 9 + pr.id);
            voxelCube(ctx, 0, 0, s * 1.85, col, '#ffd242', '#9e230a', '#1b0803', 1.3);
            ctx.fillStyle = '#fff9c4';
            ctx.fillRect(-s * 0.42, -s * 0.42, s * 0.84, s * 0.84);
            ctx.restore();
          } else if (pr.kind === 'boomerang') {
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.strokeStyle = 'rgba(82, 242, 228, 0.56)';
            ctx.lineWidth = Math.max(2, s * 0.3);
            ctx.strokeRect(-s * 0.96, -s * 0.96, s * 1.92, s * 1.92);

            ctx.rotate(t * 22 + pr.spinAngle);
            voxelBox(ctx, -s * 1.0, -s * 0.34, s * 1.15, s * 0.44, '#f5f0e1', '#ffffff', '#bdb6a4', outline, 1.3);
            voxelBox(ctx, -s * 0.16, -s * 0.34, s * 0.44, s * 1.15, '#f5f0e1', '#ffffff', '#bdb6a4', outline, 1.3);
            ctx.fillStyle = '#36f5d8';
            ctx.fillRect(-s * 0.22, -s * 0.24, s * 0.44, s * 0.44);
            ctx.restore();
          } else if (pr.kind === 'slash_wave') {
            const ang = Math.atan2(pr.vel.x * this.rightX + pr.vel.z * this.rightZ, -1);
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(ang);
            ctx.strokeStyle = col;
            ctx.lineWidth = Math.max(3, s * 0.48);
            ctx.lineCap = 'butt';
            ctx.beginPath();
            ctx.arc(0, 0, s * 1.4, -1.1, 1.1);
            ctx.stroke();
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = Math.max(1.5, s * 0.2);
            ctx.beginPath();
            ctx.arc(0, 0, s * 1.45, -0.9, 0.9);
            ctx.stroke();
            ctx.restore();
          } else if (pr.kind === 'bullet') {
            // Chunky Gold Pixel Bullet Cube + Crisp Gold Tracer Streak!
            const tailP = this.projectRaw(
              pr.pos.x - pr.vel.x * 0.042,
              pr.pos.y - pr.vel.y * 0.042,
              pr.pos.z - pr.vel.z * 0.042,
            );
            ctx.save();
            ctx.lineCap = 'butt';
            if (tailP) {
              ctx.strokeStyle = 'rgba(255, 196, 48, 0.56)';
              ctx.lineWidth = Math.max(3.5, s * 0.92);
              ctx.beginPath();
              ctx.moveTo(tailP.x, tailP.y);
              ctx.lineTo(p.x, p.y);
              ctx.stroke();

              ctx.strokeStyle = '#ffd24a';
              ctx.lineWidth = Math.max(2, s * 0.46);
              ctx.beginPath();
              ctx.moveTo(tailP.x, tailP.y);
              ctx.lineTo(p.x, p.y);
              ctx.stroke();
            }
            const bSz = Math.max(4, s * 0.85);
            voxelCube(ctx, p.x, p.y, bSz, '#ffd24a', '#fffce0', '#b87d14', '#5c3804', 1);
            ctx.restore();
          } else if (pr.kind === 'gravity_orb') {
            // Pulsing Obsidian/Ender Gravity Cube with counter-rotating square pixel accretion frames!
            const pulse = 0.92 + Math.sin(t * 11 + pr.id * 1.7) * 0.14;
            const orbSz = Math.max(10, s * 2.1) * pulse;
            ctx.save();
            ctx.translate(p.x, p.y);

            // Outer violet-magenta square singularity aura
            ctx.fillStyle = 'rgba(176, 68, 255, 0.28)';
            ctx.fillRect(-orbSz * 1.15, -orbSz * 1.15, orbSz * 2.3, orbSz * 2.3);

            // Counter-rotating outer & mid square magenta/indigo accretion frames
            ctx.save();
            ctx.rotate(t * 5.2 + pr.id);
            ctx.strokeStyle = '#e066ff';
            ctx.lineWidth = Math.max(2.2, orbSz * 0.13);
            ctx.strokeRect(-orbSz * 0.82, -orbSz * 0.82, orbSz * 1.64, orbSz * 1.64);
            ctx.restore();

            ctx.save();
            ctx.rotate(-t * 4.1 + pr.id);
            ctx.strokeStyle = '#6c5cff';
            ctx.lineWidth = Math.max(1.8, orbSz * 0.11);
            ctx.strokeRect(-orbSz * 0.66, -orbSz * 0.66, orbSz * 1.32, orbSz * 1.32);
            ctx.restore();

            // Pulsing dark obsidian cube core with violet glint pixels
            ctx.rotate(t * 2.4 + pr.id);
            voxelCube(ctx, 0, 0, orbSz * 0.9, '#190833', '#522296', '#0c031a', '#c45cff', Math.max(1.6, orbSz * 0.09));
            ctx.fillStyle = '#e8a8ff';
            ctx.fillRect(-orbSz * 0.2, -orbSz * 0.2, orbSz * 0.24, orbSz * 0.24);
            ctx.restore();
          } else {
            // Enemy / boss voxel energy cubes or electric chain bolts
            const pulse = 0.9 + Math.sin(t * 14 + pr.id) * 0.12;
            const sz = s * 1.85 * pulse;
            ctx.fillStyle = pr.fromPlayer ? 'rgba(84, 217, 255, 0.32)' : 'rgba(255, 48, 64, 0.34)';
            ctx.fillRect(p.x - sz * 0.85, p.y - sz * 0.85, sz * 1.7, sz * 1.7);

            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(t * 6 + pr.id);
            voxelCube(ctx, 0, 0, sz, col, pr.fromPlayer ? '#ffffff' : '#ffe082', '#260812', outline, 1.3);
            ctx.restore();
          }
        },
      });
    }
  }

  private queueOrbitBlades(cmds: DrawCmd[]): void {
    const t = this.animTime;
    for (let i = 0; i < this.orbitBlades.length; i++) {
      const b = this.orbitBlades[i];
      const waveY = Math.sin(t * 6.5 + i * 1.7) * 0.22;
      const p = this.projectRaw(b.x, b.y + waveY, b.z);
      if (!p) continue;
      const s = clamp((this.focalLen / p.z) * 0.54, 3.5, 32);
      const isViolet = i % 2 === 0;

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          ctx.save();
          ctx.translate(p.x, p.y);
          // Square enchanted pixel glow behind blade
          ctx.fillStyle = isViolet ? 'rgba(182, 118, 255, 0.34)' : 'rgba(82, 242, 228, 0.34)';
          ctx.fillRect(-s * 0.85, -s * 0.85, s * 1.7, s * 1.7);

          ctx.rotate(t * 13 + i * 1.2);
          // Blocky Enchanted Voxel Blade
          voxelBox(
            ctx,
            -s * 0.24,
            -s * 1.15,
            s * 0.48,
            s * 2.3,
            isViolet ? '#b580ff' : '#52f2e4',
            '#ffffff',
            isViolet ? '#5e2ca3' : '#1b8c85',
            '#090c14',
            1.4,
          );
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(-s * 0.08, -s * 0.85, s * 0.16, s * 1.7);
          ctx.restore();
        },
      });
    }
  }

  private queueParticles(cmds: DrawCmd[]): void {
    // Strictly crisp square/tumbling Minecraft Dungeons voxel cube particles!
    for (let i = 0; i < this.particles.length; i++) {
      const pt = this.particles[i];
      if (!pt.active) continue;
      const p = this.projectRaw(pt.x, pt.y, pt.z);
      if (!p) continue;
      const life = 1 - clamp(pt.age / pt.duration, 0, 1);
      const s = clamp((this.focalLen / p.z) * pt.size * (0.45 + life * 0.78), 2.0, 18);

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          ctx.save();
          ctx.globalAlpha = life;
          if (pt.shape === 'spark') {
            const pPrev = this.projectRaw(pt.x - pt.vx * 0.032, pt.y - pt.vy * 0.032, pt.z - pt.vz * 0.032);
            if (pPrev) {
              ctx.strokeStyle = pt.color;
              ctx.lineWidth = Math.max(1.8, s * 0.56);
              ctx.lineCap = 'butt';
              ctx.beginPath();
              ctx.moveTo(p.x, p.y);
              ctx.lineTo(pPrev.x, pPrev.y);
              ctx.stroke();
            }
            ctx.fillStyle = pt.color;
            ctx.fillRect(p.x - s * 0.45, p.y - s * 0.45, s * 0.9, s * 0.9);
          } else {
            // Tumbling crisp square voxel cube with sunlit top highlight pixel
            ctx.translate(p.x, p.y);
            ctx.rotate(pt.spin);
            ctx.fillStyle = pt.color;
            ctx.fillRect(-s * 0.52, -s * 0.52, s * 1.04, s * 1.04);
            if (s >= 3.5) {
              ctx.fillStyle = 'rgba(255, 255, 255, 0.34)';
              ctx.fillRect(-s * 0.52, -s * 0.52, s * 1.04, s * 0.24);
              ctx.fillStyle = 'rgba(0, 0, 0, 0.24)';
              ctx.fillRect(s * 0.28, -s * 0.52, s * 0.24, s * 1.04);
            }
          }
          ctx.restore();
        },
      });
    }
  }

  private queueAmbientMotes(cmds: DrawCmd[]): void {
    // Strictly square Minecraft Dungeons pixel ambient motes:
    // golden firefly pixels (highlands), ember pixels (dunes), falling square snowflakes (frostbite)!
    const anchor = this.playerState ? this.playerState.pos : { x: 0, y: 0, z: 0 };
    const t = this.animTime;
    const span = 30;
    const isDunes = this.biomeId === 'dunes';
    const isFrostbite = this.biomeId === 'frostbite';

    for (let i = 0; i < this.ambientMotes.length; i++) {
      const m = this.ambientMotes[i];
      let wx: number;
      let wy: number;
      let wz: number;

      if (isDunes) {
        // Drifting glowing Desert Temple ember pixels
        const driftX = m.ox + t * (2.4 + m.speed);
        const driftZ = m.oz + t * 0.9 + Math.sin(t * 1.5 + m.phase) * 0.9;
        wx = anchor.x + wrapOffset(driftX - anchor.x, span);
        wz = anchor.z + wrapOffset(driftZ - anchor.z, span);
        const groundY = this.terrain ? this.terrain.sampleHeight(wx, wz) : anchor.y;
        wy = groundY + m.oy + Math.sin(t * 2.4 + m.phase) * 0.5;
      } else if (isFrostbite) {
        // Falling square pixel snowflakes wrapping vertically around player
        const driftX = m.ox + t * (1.1 + m.speed * 0.4) + Math.sin(t * 1.35 + m.phase) * 2.2;
        const driftZ = m.oz + t * 0.65 + Math.cos(t * 1.2 + m.phase * 1.25) * 2.2;
        wx = anchor.x + wrapOffset(driftX - anchor.x, span);
        wz = anchor.z + wrapOffset(driftZ - anchor.z, span);
        const spanY = 10.5;
        const fallRaw = m.oy - t * (1.35 + m.speed * 0.85);
        const wrappedY = ((fallRaw % spanY) + spanY) % spanY;
        const groundY = this.terrain ? this.terrain.sampleHeight(wx, wz) : anchor.y;
        wy = Math.max(groundY + 0.25, anchor.y - 1.2 + wrappedY);
      } else {
        // Floating glowing golden firefly pixel cubes bobbing in Creeper Woods
        const driftX = m.ox + Math.sin(t * 0.65 * m.speed + m.phase) * 2.2;
        const driftZ = m.oz + Math.cos(t * 0.55 * m.speed + m.phase * 1.3) * 2.2;
        wx = anchor.x + wrapOffset(driftX - anchor.x, span);
        wz = anchor.z + wrapOffset(driftZ - anchor.z, span);
        const groundY = this.terrain ? this.terrain.sampleHeight(wx, wz) : anchor.y;
        wy = groundY + m.oy + Math.sin(t * 1.9 + m.phase) * 0.6;
      }

      const p = this.projectRaw(wx, wy, wz);
      if (!p || p.z > 34) continue;
      const distFade = clamp(1 - p.z / 34, 0.18, 0.95);
      const s = clamp((this.focalLen / p.z) * m.size * 1.15, 2.0, 9);
      const pulse = 0.55 + Math.sin(t * (isDunes ? 3.8 : isFrostbite ? 3.4 : 4.8) + m.phase) * 0.45;

      cmds.push({
        depth: p.z,
        draw: (ctx) => {
          ctx.save();
          ctx.globalAlpha = distFade * pulse;
          if (isDunes) {
            // Glowing square desert ember pixel + soft square ember halo
            ctx.fillStyle = 'rgba(255, 134, 38, 0.34)';
            ctx.fillRect(p.x - s * 1.25, p.y - s * 1.25, s * 2.5, s * 2.5);
            ctx.fillStyle = m.tint < 0.4 ? '#ffe066' : '#ff7b24';
            ctx.fillRect(p.x - s * 0.55, p.y - s * 0.55, s * 1.1, s * 1.1);
          } else if (isFrostbite) {
            // Crisp falling square pixel snowflake
            ctx.fillStyle = 'rgba(165, 238, 255, 0.32)';
            ctx.fillRect(p.x - s * 1.1, p.y - s * 1.1, s * 2.2, s * 2.2);
            ctx.fillStyle = m.tint < 0.55 ? '#ffffff' : '#c8f6ff';
            ctx.fillRect(p.x - s * 0.55, p.y - s * 0.55, s * 1.1, s * 1.1);
          } else {
            // Golden firefly pixel cube + square warm glow halo
            ctx.fillStyle = m.tint < 0.6 ? 'rgba(255, 224, 92, 0.34)' : 'rgba(130, 255, 186, 0.3)';
            ctx.fillRect(p.x - s * 1.35, p.y - s * 1.35, s * 2.7, s * 2.7);
            ctx.fillStyle = m.tint < 0.6 ? '#ffe86b' : '#b8ffcf';
            ctx.fillRect(p.x - s * 0.55, p.y - s * 0.55, s * 1.1, s * 1.1);
          }
          ctx.restore();
        },
      });
    }
  }

  // -------------------------------------------------------------------------
  // 12. Aerial VFX (Telegraph Beams, Dual-Layer Lightning Bolts, Curved Katana Slashes)
  // -------------------------------------------------------------------------

  private drawAirVfx(ctx: CanvasRenderingContext2D): void {
    // Boss telegraph danger beams
    for (let i = 0; i < this.beams.length; i++) {
      const b = this.beams[i];
      const p1 = this.projectRaw(b.x, b.y, b.z);
      const p2 = this.projectRaw(b.endX, b.endY, b.endZ);
      if (!p1 || !p2) continue;
      const t = clamp(b.age / Math.max(0.01, b.duration), 0, 1);
      const pulse = 0.55 + Math.sin(t * Math.PI * 10) * 0.3;
      const lw = clamp(b.width * 10, 5, 26);

      ctx.save();
      ctx.lineCap = 'round';
      ctx.globalAlpha = pulse * (1 - t * 0.35);
      ctx.strokeStyle = b.color;
      ctx.lineWidth = lw;
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();

      ctx.globalAlpha = 0.85 * (1 - t * 0.3);
      ctx.strokeStyle = '#ffd2c2';
      ctx.lineWidth = Math.max(2, lw * 0.32);
      ctx.beginPath();
      ctx.moveTo(p1.x, p1.y);
      ctx.lineTo(p2.x, p2.y);
      ctx.stroke();
      ctx.restore();
    }

    // Dual-layer glowing lightning bolts (wide translucent outer halo + crisp white core + micro-branch)
    for (let i = 0; i < this.bolts.length; i++) {
      const bt = this.bolts[i];
      const t = clamp(bt.age / Math.max(0.01, bt.duration), 0, 1);
      const segs = 7;
      const flickerBucket = Math.floor(bt.age * 26);
      const pts: { x: number; y: number }[] = [];

      for (let s = 0; s <= segs; s++) {
        const frac = s / segs;
        let wx = lerp(bt.x1, bt.x2, frac);
        let wy = lerp(bt.y1, bt.y2, frac);
        let wz = lerp(bt.z1, bt.z2, frac);
        if (s > 0 && s < segs) {
          const jAmp = Math.sin(frac * Math.PI) * 0.85;
          const h1 = hash2D(bt.seed + s * 13 + flickerBucket * 7, s * 31) - 0.5;
          const h2 = hash2D(bt.seed + s * 29, flickerBucket * 19 + s * 11) - 0.5;
          wx += h1 * jAmp * 1.9;
          wz += h2 * jAmp * 1.9;
          wy += (h1 + h2) * jAmp * 0.4;
        }
        const p = this.projectRaw(wx, wy, wz);
        if (p) pts.push({ x: p.x, y: p.y });
      }

      if (pts.length < 2) continue;
      const alpha = 1 - t * t;
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      // Layer 1: Wide glowing outer cyan aura
      ctx.globalAlpha = alpha * 0.45;
      ctx.strokeStyle = bt.color;
      ctx.lineWidth = 12 * (1 - t * 0.4);
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k].x, pts[k].y);
      ctx.stroke();

      // Layer 2: Mid colored crackle
      ctx.globalAlpha = alpha * 0.85;
      ctx.strokeStyle = bt.color;
      ctx.lineWidth = 5 * (1 - t * 0.35);
      ctx.stroke();

      // Layer 3: Pure white hot inner core
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 2.2 * (1 - t * 0.3);
      ctx.stroke();

      // Mini electric fork branch off mid-segment
      if (pts.length >= 4) {
        const mid = pts[Math.floor(pts.length * 0.5)];
        const nxt = pts[Math.min(pts.length - 1, Math.floor(pts.length * 0.5) + 1)];
        const bx = mid.x + (nxt.x - mid.x) * 0.7 + (hash2D(bt.seed, flickerBucket) - 0.5) * 42;
        const by = mid.y + (nxt.y - mid.y) * 0.8 + 18;
        ctx.globalAlpha = alpha * 0.72;
        ctx.strokeStyle = bt.color;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(mid.x, mid.y);
        ctx.lineTo(bx, by);
        ctx.stroke();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.1;
        ctx.stroke();
      }

      // Crisp square voxel impact strike flash at destination
      const last = pts[pts.length - 1];
      const fSz = 18 * (1 - t * 0.5);
      ctx.globalAlpha = alpha * 0.5;
      ctx.fillStyle = bt.color;
      ctx.fillRect(last.x - fSz * 0.85, last.y - fSz * 0.85, fSz * 1.7, fSz * 1.7);
      ctx.globalAlpha = alpha * 0.9;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(last.x - fSz * 0.45, last.y - fSz * 0.45, fSz * 0.9, fSz * 0.9);

      ctx.restore();
    }

    // Curved glowing 3D Katana slash smears oriented in world space along sl.yaw
    for (let i = 0; i < this.slashes.length; i++) {
      const sl = this.slashes[i];
      const t = clamp(sl.age / Math.max(0.01, sl.duration), 0, 1);
      const ease = 1 - (1 - t) * (1 - t);

      // Anchor slightly behind slashCenter so the arc curves naturally through the target zone
      const fwdX = Math.sin(sl.yaw);
      const fwdZ = Math.cos(sl.yaw);
      const anchorX = sl.x - fwdX * sl.radius * 0.45;
      const anchorZ = sl.z - fwdZ * sl.radius * 0.45;
      const segs = 12;
      const arcHalf = 1.32;
      const sweepLead = lerp(-arcHalf * 0.4, arcHalf, ease);
      const sweepTail = lerp(-arcHalf, arcHalf * 0.45, ease * ease);

      const outerPts: { x: number; y: number }[] = [];
      const innerPts: { x: number; y: number }[] = [];
      const rOuter = sl.radius * (0.94 + ease * 0.16);
      const rInner = rOuter * (0.58 + ease * 0.2);

      for (let k = 0; k <= segs; k++) {
        const frac = k / segs;
        const relA = lerp(sweepTail, sweepLead, frac);
        const worldA = sl.yaw + relA;
        const dirX = Math.sin(worldA);
        const dirZ = Math.cos(worldA);
        const taper = Math.sin(frac * Math.PI);
        const yOff = Math.sin(relA) * sl.tilt * sl.radius * 0.4;

        const pOut = this.projectRaw(anchorX + dirX * rOuter, sl.y + yOff, anchorZ + dirZ * rOuter);
        const rIn = lerp(rOuter * 0.96, rInner, taper);
        const pIn = this.projectRaw(anchorX + dirX * rIn, sl.y + yOff * 0.85, anchorZ + dirZ * rIn);
        if (pOut && pIn) {
          outerPts.push({ x: pOut.x, y: pOut.y });
          innerPts.push({ x: pIn.x, y: pIn.y });
        }
      }

      if (outerPts.length < 3) continue;
      const alpha = (1 - t) * 0.95;

      ctx.save();
      // Outer glowing crescent ribbon polygon
      ctx.globalAlpha = alpha * 0.58;
      ctx.fillStyle = sl.color;
      ctx.beginPath();
      ctx.moveTo(outerPts[0].x, outerPts[0].y);
      for (let k = 1; k < outerPts.length; k++) ctx.lineTo(outerPts[k].x, outerPts[k].y);
      for (let k = innerPts.length - 1; k >= 0; k--) ctx.lineTo(innerPts[k].x, innerPts[k].y);
      ctx.closePath();
      ctx.fill();

      // Colored crescent rim glow
      ctx.globalAlpha = alpha * 0.88;
      ctx.strokeStyle = sl.color;
      ctx.lineWidth = Math.max(3, 8 * (1 - t * 0.5));
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(outerPts[0].x, outerPts[0].y);
      for (let k = 1; k < outerPts.length; k++) ctx.lineTo(outerPts[k].x, outerPts[k].y);
      ctx.stroke();

      // Razor-sharp pure-white hot leading edge
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = Math.max(1.6, 3.4 * (1 - t * 0.45));
      ctx.beginPath();
      ctx.moveTo(outerPts[0].x, outerPts[0].y);
      for (let k = 1; k < outerPts.length; k++) ctx.lineTo(outerPts[k].x, outerPts[k].y);
      ctx.stroke();
      ctx.restore();
    }
  }

  getInstancedPools(): RendererInstancedPoolsLike {
    return this.poolsAdapter;
  }

  getVfxSystem(): RendererVfxLike {
    return this.vfxAdapter;
  }

  dispose(): void {
    this.clearVfx();
    this.props = [];
    this.clouds = [];
    this.ambientMotes = [];
    this.chestOpenAnim.clear();
    this.interactables = [];
    this.enemies = [];
    this.pickups = [];
    this.projectiles = [];
    this.orbitBlades = [];
  }
}
