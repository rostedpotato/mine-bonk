import type { BiomeConfig, Vec3 } from '../types';

export interface FlatPad {
  x: number;
  z: number;
  innerRadius: number;
  /** Smooth transition width beyond `innerRadius`. */
  blendRadius: number;
  /** Total outer radius (`innerRadius + blendRadius`). */
  outerRadius: number;
  targetHeight: number;
}

export interface TerrainOptions {
  /** Whether to automatically register a spawn flat pad at (0, 0). Defaults to true. */
  registerSpawnPad?: boolean;
  /** Inner radius of the automatic spawn flat pad. Defaults to 7. */
  spawnPadRadius?: number;
  /** Blend transition width of the automatic spawn flat pad. Defaults to 8. */
  spawnPadBlend?: number;
}

function clamp01(t: number): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t;
}

/** Smooth C1 cubic Hermite smoothstep on [0, 1]. */
function smoothstep01(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

/** C2 quintic fade curve for smooth value-noise interpolation. */
function quinticFade(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

/**
 * Deterministic 2D integer lattice hash returning a float in [0, 1].
 * Uses 32-bit integer mixing so output is identical across all JS runtimes.
 */
function hash2D(ix: number, iz: number, seed: number): number {
  let h = Math.imul(ix | 0, 374761393) ^ Math.imul(iz | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967295;
}

/**
 * Pure TypeScript 3D heightfield terrain parameterized by BiomeConfig.
 * Zero Three.js imports so simulation and unit tests run directly in Node.
 */
export class Terrain {
  public readonly biome: BiomeConfig;
  public readonly seed: number;
  public readonly arenaRadius: number;
  public readonly wallStartRadius: number;

  private readonly flatPads: FlatPad[] = [];
  private readonly octaveOffsetsX: number[] = [];
  private readonly octaveOffsetsZ: number[] = [];
  private readonly octaveSeeds: number[] = [];

  constructor(biome: BiomeConfig, seed: number = 1337, options?: TerrainOptions) {
    this.biome = biome;
    this.seed = seed >>> 0;
    this.arenaRadius = biome.arenaRadius;
    this.wallStartRadius = biome.wallStartRadius;

    // Derive deterministic per-octave offsets and seeds so octaves never align at origin.
    const octaveCount = Math.max(1, Math.floor(biome.terrain.octaves));
    let s = (this.seed ^ 0x9e3779b9) >>> 0;
    for (let i = 0; i < octaveCount + 2; i++) {
      s = Math.imul(s ^ (s >>> 15), 0x85ebca6b) >>> 0;
      s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35) >>> 0;
      s = (s ^ (s >>> 16)) >>> 0;
      this.octaveSeeds.push(s);

      const ox = ((s & 0xffff) / 65535 - 0.5) * 400;
      const oz = (((s >>> 16) & 0xffff) / 65535 - 0.5) * 400;
      this.octaveOffsetsX.push(ox);
      this.octaveOffsetsZ.push(oz);
    }

    const autoSpawn = options?.registerSpawnPad ?? true;
    if (autoSpawn) {
      const inner = options?.spawnPadRadius ?? 7;
      const blend = options?.spawnPadBlend ?? 8;
      this.registerFlatPad(0, 0, inner, blend, 0);
    }
  }

  /**
   * Registers a smoothstep-blended flat pad so spawn, Boss Portal, and Shrines sit level.
   *
   * @param x World X center
   * @param z World Z center
   * @param innerRadius Radius within which terrain height is strictly `targetHeight`
   * @param blendRadius Smooth transition width beyond `innerRadius` (defaults to `Math.max(4, innerRadius)`)
   * @param targetHeight Desired flat elevation (defaults to current sampled height at `(x, z)`)
   */
  registerFlatPad(
    x: number,
    z: number,
    innerRadius: number,
    blendRadius?: number,
    targetHeight?: number,
  ): FlatPad {
    const safeInner = Math.max(0.5, innerRadius);
    const safeBlend = Math.max(0.5, blendRadius ?? Math.max(4, safeInner));
    const resolvedHeight =
      targetHeight !== undefined && Number.isFinite(targetHeight)
        ? targetHeight
        : this.sampleHeight(x, z);

    const pad: FlatPad = {
      x,
      z,
      innerRadius: safeInner,
      blendRadius: safeBlend,
      outerRadius: safeInner + safeBlend,
      targetHeight: resolvedHeight,
    };
    this.flatPads.push(pad);
    return pad;
  }

  /** Returns all registered flat pads (useful for renderer props/decals). */
  getFlatPads(): readonly FlatPad[] {
    return this.flatPads;
  }

  /** Removes all registered flat pads. */
  clearFlatPads(): void {
    this.flatPads.length = 0;
  }

  /** Single-octave 2D value noise in [0, 1] with quintic C2 interpolation. */
  private valueNoise2D(x: number, z: number, seed: number): number {
    const ix = Math.floor(x);
    const iz = Math.floor(z);
    const fx = x - ix;
    const fz = z - iz;

    const u = quinticFade(fx);
    const v = quinticFade(fz);

    const n00 = hash2D(ix, iz, seed);
    const n10 = hash2D(ix + 1, iz, seed);
    const n01 = hash2D(ix, iz + 1, seed);
    const n11 = hash2D(ix + 1, iz + 1, seed);

    const nx0 = n00 + (n10 - n00) * u;
    const nx1 = n01 + (n11 - n01) * u;
    return nx0 + (nx1 - nx0) * v;
  }

  /**
   * Samples the base procedural heightfield (hills, ridges, plateaus, and canyon rim)
   * BEFORE applying flat pads.
   */
  sampleRawHeight(x: number, z: number): number {
    const params = this.biome.terrain;
    const octaves = Math.max(1, Math.floor(params.octaves));

    let fbmSum = 0;
    let ridgeSum = 0;
    let amp = 1.0;
    let freq = params.frequency;
    let weightSum = 0;

    for (let i = 0; i < octaves; i++) {
      const sx = x * freq + this.octaveOffsetsX[i];
      const sz = z * freq + this.octaveOffsetsZ[i];
      const n = this.valueNoise2D(sx, sz, this.octaveSeeds[i]); // [0, 1]
      const signed = n * 2 - 1; // [-1, 1]
      const ridged = (1 - Math.abs(signed)) * 2 - 1; // [-1, 1], sharp crests

      fbmSum += signed * amp;
      ridgeSum += ridged * amp;
      weightSum += amp;

      amp *= 0.5;
      freq *= 2.0;
    }

    const invWeight = weightSum > 0 ? 1 / weightSum : 1;
    const fbm = fbmSum * invWeight;
    const ridge = ridgeSum * invWeight;

    const ridgeFactor = clamp01(params.ridgeFactor);
    const combined = fbm + (ridge - fbm) * ridgeFactor;

    // Gently soften extreme slopes inside the central spawn valley.
    const dist = Math.hypot(x, z);
    const valleyAtten =
      params.valleyRadius > 0
        ? 0.35 + 0.65 * smoothstep01((dist - params.valleyRadius * 0.25) / (params.valleyRadius * 1.15))
        : 1.0;

    const plateauLift = smoothstep01((combined - 0.1) / 0.7) * params.plateauHeight;
    let height = (combined * params.amplitude + plateauLift) * valleyAtten;

    // Smooth steep raised canyon boundary rim from wallStartRadius out to arenaRadius (and beyond).
    if (dist > this.wallStartRadius) {
      const span = Math.max(1, this.arenaRadius - this.wallStartRadius);
      const t = (dist - this.wallStartRadius) / span;
      const rimBlend = smoothstep01(t);

      // High-frequency rocky crags along the canyon rim for visual silhouette.
      const cragSeed = this.octaveSeeds[this.octaveSeeds.length - 1];
      const cragNoise = this.valueNoise2D(x * 0.045 + 19.3, z * 0.045 - 11.7, cragSeed);
      const rimTarget =
        params.amplitude * 0.45 + params.plateauHeight + params.wallHeight + cragNoise * 4.5;

      // Slight additional outer elevation beyond arenaRadius so square mesh corners stay high.
      const outerRise = dist > this.arenaRadius ? Math.min(8, (dist - this.arenaRadius) * 0.16) : 0;
      height = height + (rimTarget - height) * rimBlend + outerRise;
    }

    return height;
  }

  /** Samples the final terrain elevation at world coordinates `(x, z)`. */
  sampleHeight(x: number, z: number): number {
    let h = this.sampleRawHeight(x, z);

    for (let i = 0; i < this.flatPads.length; i++) {
      const pad = this.flatPads[i];
      const dx = x - pad.x;
      const dz = z - pad.z;
      const distSq = dx * dx + dz * dz;
      const outerSq = pad.outerRadius * pad.outerRadius;
      if (distSq >= outerSq) continue;

      const innerSq = pad.innerRadius * pad.innerRadius;
      if (distSq <= innerSq) {
        h = pad.targetHeight;
      } else {
        const dist = Math.sqrt(distSq);
        const t = (dist - pad.innerRadius) / pad.blendRadius;
        const s = smoothstep01(t);
        h = pad.targetHeight + (h - pad.targetHeight) * s;
      }
    }

    return h;
  }

  /**
   * Computes the unit surface normal at `(x, z)` via central finite differences.
   * Guaranteed unit length with `out.y > 0`.
   */
  sampleNormal(x: number, z: number, out?: Vec3): Vec3 {
    const eps = 0.25;
    const hL = this.sampleHeight(x - eps, z);
    const hR = this.sampleHeight(x + eps, z);
    const hD = this.sampleHeight(x, z - eps);
    const hU = this.sampleHeight(x, z + eps);

    const dhdx = (hR - hL) / (2 * eps);
    const dhdz = (hU - hD) / (2 * eps);

    const nx = -dhdx;
    const ny = 1.0;
    const nz = -dhdz;
    const invLen = 1 / Math.hypot(nx, ny, nz);

    const target = out ?? { x: 0, y: 1, z: 0 };
    target.x = nx * invLen;
    target.y = ny * invLen;
    target.z = nz * invLen;
    return target;
  }

  /**
   * Returns slope steepness in [0, 1) where 0 is perfectly flat and larger values are steeper.
   */
  sampleSlope(x: number, z: number): number {
    const n = this.sampleNormal(x, z);
    return 1 - n.y;
  }

  /**
   * Clamps `pos.x` and `pos.z` inside the playable canyon bowl (`wallStartRadius - padding`).
   * Returns `true` if the position was clamped.
   */
  clampToArena(pos: Vec3, padding: number = 1.0): boolean {
    const safePadding = Number.isFinite(padding) ? Math.max(0, padding) : 1.0;
    const maxRadius = Math.max(1, this.wallStartRadius - safePadding);
    const distSq = pos.x * pos.x + pos.z * pos.z;

    if (distSq <= maxRadius * maxRadius) {
      return false;
    }

    const dist = Math.sqrt(distSq);
    const scale = maxRadius / dist;
    pos.x *= scale;
    pos.z *= scale;
    return true;
  }
}
