import * as THREE from 'three';

/**
 * Complete procedural pixel-art voxel texture library inspired by Minecraft Dungeons.
 * Zero external assets; safe in both WebGL2/Canvas browsers and pure Node (DataTexture fallback).
 */
export interface VoxelTextureSet {
  // Terrain & Architecture
  grassTop: THREE.Texture;
  mossyCobble: THREE.Texture;
  sandstoneBrick: THREE.Texture;
  desertSand: THREE.Texture;
  snowBlock: THREE.Texture;
  packedIce: THREE.Texture;
  oakBark: THREE.Texture;
  spruceLeaves: THREE.Texture;
  snowLeaves: THREE.Texture;
  obsidian: THREE.Texture;
  dungeonWood: THREE.Texture;
  // Mob, Hero & FX Pixel Textures
  redstoneStone: THREE.Texture;
  redstoneEmissive: THREE.Texture;
  zombieFace: THREE.Texture;
  skeletonFace: THREE.Texture;
  wraithFace: THREE.Texture;
  ironArmor: THREE.Texture;
  goldTrim: THREE.Texture;
  enchantGlint: THREE.Texture;
}

type RGB = readonly [number, number, number];

let cachedSet: VoxelTextureSet | null = null;

/**
 * Configures crisp nearest-neighbor pixel filtering, sRGB color space, and repeat tiling.
 */
export function applyPixelFiltering(
  tex: THREE.Texture,
  repeatX = 1,
  repeatY = 1,
): THREE.Texture {
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.generateMipmaps = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Returns a lightweight texture clone with independent repeat factors without mutating
 * the cached singleton or duplicating GPU image storage.
 */
export function cloneTiledTexture(
  base: THREE.Texture,
  repeatX: number,
  repeatY: number,
): THREE.Texture {
  const clone = base.clone();
  clone.flipY = base.flipY;
  return applyPixelFiltering(clone, repeatX, repeatY);
}

/**
 * Returns the lazily generated cached singleton of all procedural voxel textures.
 */
export function getVoxelTextures(): VoxelTextureSet {
  if (cachedSet) return cachedSet;

  const redstone = buildRedstonePair();

  cachedSet = {
    grassTop: buildGrassTop(),
    mossyCobble: buildMossyCobble(),
    sandstoneBrick: buildSandstoneBrick(),
    desertSand: buildDesertSand(),
    snowBlock: buildSnowBlock(),
    packedIce: buildPackedIce(),
    oakBark: buildOakBark(),
    spruceLeaves: buildSpruceLeaves(false),
    snowLeaves: buildSpruceLeaves(true),
    obsidian: buildObsidian(),
    dungeonWood: buildDungeonWood(),
    redstoneStone: redstone.albedo,
    redstoneEmissive: redstone.emissive,
    zombieFace: buildZombieFace(),
    skeletonFace: buildSkeletonFace(),
    wraithFace: buildWraithFace(),
    ironArmor: buildIronArmor(),
    goldTrim: buildGoldTrim(),
    enchantGlint: buildEnchantGlint(),
  };

  return cachedSet;
}

/**
 * Disposes every cached texture and clears the singleton so future calls regenerate cleanly.
 */
export function disposeVoxelTextures(): void {
  if (!cachedSet) return;
  const seen = new Set<THREE.Texture>();
  for (const tex of Object.values(cachedSet)) {
    if (!seen.has(tex)) {
      seen.add(tex);
      tex.dispose();
    }
  }
  cachedSet = null;
}

// ---------------------------------------------------------------------------
// Deterministic seeded noise & tiny RGBA pixel-buffer helper
// ---------------------------------------------------------------------------

function clampByte(n: number): number {
  return n <= 0 ? 0 : n >= 255 ? 255 : Math.round(n);
}

function mod(n: number, m: number): number {
  return ((n % m) + m) % m;
}

function hash2i(x: number, y: number, seed: number): number {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

function tileHash(x: number, y: number, w: number, h: number, seed: number): number {
  return hash2i(mod(x, w), mod(y, h), seed);
}

function tileValueNoise(x: number, y: number, period: number, scale: number, seed: number): number {
  const sx = x / scale;
  const sy = y / scale;
  const cellPeriod = Math.max(1, Math.round(period / scale));
  const x0 = Math.floor(sx);
  const y0 = Math.floor(sy);
  const fx = sx - x0;
  const fy = sy - y0;
  const u = fx * fx * (3 - 2 * fx);
  const v = fy * fy * (3 - 2 * fy);

  const a = tileHash(x0, y0, cellPeriod, cellPeriod, seed);
  const b = tileHash(x0 + 1, y0, cellPeriod, cellPeriod, seed);
  const c = tileHash(x0, y0 + 1, cellPeriod, cellPeriod, seed);
  const d = tileHash(x0 + 1, y0 + 1, cellPeriod, cellPeriod, seed);

  const top = a + (b - a) * u;
  const bot = c + (d - c) * u;
  return top + (bot - top) * v;
}

function shade(rgb: RGB, factor: number): RGB {
  return [
    clampByte(rgb[0] * factor),
    clampByte(rgb[1] * factor),
    clampByte(rgb[2] * factor),
  ];
}

function mixRgb(a: RGB, b: RGB, t: number): RGB {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  return [
    clampByte(a[0] + (b[0] - a[0]) * u),
    clampByte(a[1] + (b[1] - a[1]) * u),
    clampByte(a[2] + (b[2] - a[2]) * u),
  ];
}

class PixelBuffer {
  readonly data: Uint8Array;

  constructor(
    readonly width: number,
    readonly height: number,
    fillRgb: RGB = [0, 0, 0],
    fillAlpha = 255,
  ) {
    this.data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      this.data[o] = fillRgb[0];
      this.data[o + 1] = fillRgb[1];
      this.data[o + 2] = fillRgb[2];
      this.data[o + 3] = fillAlpha;
    }
  }

  set(x: number, y: number, rgb: RGB, alpha = 255): void {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
    const o = (py * this.width + px) * 4;
    this.data[o] = clampByte(rgb[0]);
    this.data[o + 1] = clampByte(rgb[1]);
    this.data[o + 2] = clampByte(rgb[2]);
    this.data[o + 3] = clampByte(alpha);
  }

  setWrap(x: number, y: number, rgb: RGB, alpha = 255): void {
    this.set(mod(x, this.width), mod(y, this.height), rgb, alpha);
  }

  blend(x: number, y: number, rgb: RGB, weight: number): void {
    const px = Math.floor(x);
    const py = Math.floor(y);
    if (px < 0 || py < 0 || px >= this.width || py >= this.height) return;
    const o = (py * this.width + px) * 4;
    const w = weight < 0 ? 0 : weight > 1 ? 1 : weight;
    this.data[o] = clampByte(this.data[o] + (rgb[0] - this.data[o]) * w);
    this.data[o + 1] = clampByte(this.data[o + 1] + (rgb[1] - this.data[o + 1]) * w);
    this.data[o + 2] = clampByte(this.data[o + 2] + (rgb[2] - this.data[o + 2]) * w);
  }

  rect(x: number, y: number, w: number, h: number, rgb: RGB, alpha = 255): void {
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        this.set(x + dx, y + dy, rgb, alpha);
      }
    }
  }

  toTexture(tiled = true): THREE.Texture {
    let tex: THREE.Texture | null = null;

    if (typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = this.width;
      canvas.height = this.height;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const imageData = ctx.createImageData(this.width, this.height);
        imageData.data.set(this.data);
        ctx.putImageData(imageData, 0, 0);
        tex = new THREE.CanvasTexture(canvas);
      }
    }

    if (!tex) {
      const dataTex = new THREE.DataTexture(
        this.data,
        this.width,
        this.height,
        THREE.RGBAFormat,
        THREE.UnsignedByteType,
      );
      // Match CanvasTexture orientation (row 0 = top of image / V = 1).
      dataTex.flipY = true;
      tex = dataTex;
    }

    applyPixelFiltering(tex, 1, 1);
    if (!tiled) {
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.needsUpdate = true;
    }
    return tex;
  }
}

// ---------------------------------------------------------------------------
// Terrain & Architecture Textures
// ---------------------------------------------------------------------------

/**
 * Neutral-bright lush mossy Minecraft Dungeons grass (16x16 seamless).
 * High overall luminance preserves vibrant biome vertex-color tinting.
 */
function buildGrassTop(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S);
  const bright: RGB = [245, 250, 234];
  const baseA: RGB = [226, 237, 211];
  const baseB: RGB = [212, 227, 195];
  const mossTuft: RGB = [176, 203, 156];
  const deepTuft: RGB = [152, 182, 134];
  const soilA: RGB = [199, 180, 148];
  const soilB: RGB = [180, 158, 126];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const clump = tileValueNoise(x, y, S, 4, 101);
      const grain = tileHash(x, y, S, S, 107);
      let c = clump > 0.62 ? baseA : clump < 0.36 ? mossTuft : baseB;
      if (grain > 0.88) c = bright;
      else if (grain < 0.14) c = shade(c, 0.94);
      else if (grain > 0.56 && clump > 0.52) c = mixRgb(c, bright, 0.45);
      buf.set(x, y, c);
    }
  }

  // Handcrafted grass tufts (pixel V/L clusters) wrapped seamlessly.
  const tufts: readonly (readonly [number, number])[] = [
    [2, 2],
    [9, 1],
    [13, 6],
    [5, 8],
    [1, 13],
    [10, 12],
    [14, 14],
  ];
  for (const [tx, ty] of tufts) {
    buf.setWrap(tx, ty, deepTuft);
    buf.setWrap(tx + 1, ty, mossTuft);
    buf.setWrap(tx, ty - 1, bright);
    buf.setWrap(tx + 1, ty - 1, baseA);
  }

  // Subtle warm soil flecks peeking beneath tufts.
  const soil: readonly (readonly [number, number])[] = [
    [3, 3],
    [12, 7],
    [6, 9],
    [11, 13],
  ];
  for (let i = 0; i < soil.length; i++) {
    const [sx, sy] = soil[i];
    buf.setWrap(sx, sy, i % 2 === 0 ? soilA : soilB);
  }

  return buf.toTexture(true);
}

/**
 * Mortared dark slate dungeon cobblestone bricks with creeping moss (32x32 seamless).
 */
function buildMossyCobble(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [28, 31, 38]);
  const mortar: RGB = [26, 29, 36];
  const stonePalette: readonly RGB[] = [
    [66, 72, 84],
    [76, 83, 96],
    [84, 92, 106],
    [60, 65, 76],
  ];
  const mossDark: RGB = [42, 80, 34];
  const mossMid: RGB = [65, 118, 46];
  const mossBright: RGB = [98, 162, 58];
  const mossTip: RGB = [126, 194, 72];

  // 4 staggered courses of 8px height, widths summing to 32.
  const rows: readonly (readonly number[])[] = [
    [10, 12, 10],
    [6, 11, 9, 6],
    [13, 9, 10],
    [8, 12, 12],
  ];

  for (let r = 0; r < rows.length; r++) {
    const y0 = r * 8;
    const widths = rows[r];
    let x0 = 0;
    for (let bi = 0; bi < widths.length; bi++) {
      const bw = widths[bi];
      const base = stonePalette[Math.floor(hash2i(bi + r * 7, r, 211) * stonePalette.length)];
      const tintShift = 0.9 + hash2i(bi, r + 5, 223) * 0.2;
      const brickColor = shade(base, tintShift);

      for (let dy = 0; dy < 8; dy++) {
        for (let dx = 0; dx < bw; dx++) {
          const px = x0 + dx;
          const py = y0 + dy;
          const isMortar = dy === 0 || dx === 0;
          if (isMortar) {
            buf.set(px, py, mortar);
            continue;
          }

          let c = brickColor;
          // Bevel lighting (top/left highlight, bottom/right shadow).
          if (dy === 1 || dx === 1) c = shade(c, 1.24);
          else if (dy === 7 || dx === bw - 1) c = shade(c, 0.72);

          // Tactile stone surface variation + corner wear.
          const g = tileHash(px, py, S, S, 239);
          if (g > 0.86) c = shade(c, 1.12);
          else if (g < 0.14) c = shade(c, 0.84);
          if ((dy === 1 && dx === 1) || (dy === 7 && dx === bw - 1)) {
            c = mixRgb(c, mortar, 0.45);
          }

          // Sparse hairline crack across occasional bricks.
          if (bi === 1 && r % 2 === 0 && dy >= 2 && dy <= 5 && dx === 4 + (dy > 3 ? 1 : 0)) {
            c = shade(c, 0.56);
          }
          if (bi === 2 && r === 1 && dy >= 3 && dy <= 6 && dx === 5 - (dy > 4 ? 1 : 0)) {
            c = shade(c, 0.56);
          }

          buf.set(px, py, c);
        }
      }
      x0 += bw;
    }
  }

  // Organic moss spilling out from horizontal and vertical mortar joints.
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const mossPatch = tileValueNoise(x, y, S, 4, 263);
      const nearHorizMortar = y % 8 === 0 || y % 8 === 1 || y % 8 === 7;
      const d = tileHash(x, y, S, S, 271);
      const isMortarPx = buf.data[(y * S + x) * 4] < 34;

      if (mossPatch > 0.64 && (nearHorizMortar || isMortarPx || mossPatch > 0.76)) {
        let mc = mossMid;
        if (d > 0.78) mc = mossTip;
        else if (d > 0.45) mc = mossBright;
        else if (isMortarPx || d < 0.2) mc = mossDark;
        buf.set(x, y, mc);
      } else if (mossPatch > 0.58 && (y % 8 === 2) && d > 0.62) {
        buf.set(x, y, mossDark);
      }
    }
  }

  return buf.toTexture(true);
}

/**
 * Warm Desert Temple chiseled ochre/gold sandstone pixel bricks (32x32 seamless).
 */
function buildSandstoneBrick(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [112, 78, 36]);
  const mortar: RGB = [110, 76, 34];
  const sandDark: RGB = [166, 121, 56];
  const sandMid: RGB = [212, 166, 86];
  const sandWarm: RGB = [228, 187, 108];
  const sandHi: RGB = [248, 224, 158];
  const glyphDark: RGB = [132, 88, 38];
  const goldAccent: RGB = [235, 184, 62];

  // Top & bottom courses: ashlar sandstone blocks; middle course: carved temple frieze.
  const drawBlock = (x0: number, y0: number, w: number, h: number, seed: number): void => {
    const tone = mixRgb(sandMid, sandWarm, hash2i(x0, y0, seed));
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const px = x0 + dx;
        const py = y0 + dy;
        if (dy === 0 || dx === 0) {
          buf.set(px, py, mortar);
          continue;
        }
        let c = tone;
        if (dy === 1 || dx === 1) c = mixRgb(c, sandHi, 0.7);
        else if (dy === h - 1 || dx === w - 1) c = mixRgb(c, sandDark, 0.72);
        const strata = Math.sin(((py + hash2i(px, py, seed + 3) * 0.6) / 3.5) * Math.PI);
        c = shade(c, 0.96 + strata * 0.045);
        const grit = tileHash(px, py, S, S, seed + 17);
        if (grit > 0.9) c = sandHi;
        else if (grit < 0.1) c = sandDark;
        buf.set(px, py, c);
      }
    }
  };

  drawBlock(0, 0, 16, 10, 307);
  drawBlock(16, 0, 16, 10, 311);
  drawBlock(0, 10, 8, 12, 313);
  drawBlock(8, 10, 16, 12, 317);
  drawBlock(24, 10, 8, 12, 331);
  drawBlock(0, 22, 16, 10, 337);
  drawBlock(16, 22, 16, 10, 347);

  // Chiseled desert step-fret relief carved along the middle frieze (y = 12..19).
  for (let x = 0; x < S; x++) {
    buf.set(x, 12, glyphDark);
    buf.set(x, 19, sandHi);
    const xm = x % 8;
    if (xm === 2 || xm === 6) {
      buf.set(x, 14, glyphDark);
      buf.set(x, 15, glyphDark);
      buf.set(x, 16, glyphDark);
      buf.set(x, 17, sandHi);
    }
    if (xm >= 2 && xm <= 6) {
      buf.set(x, 14, glyphDark);
    }
    if (xm === 4) {
      buf.set(x, 16, goldAccent);
      buf.set(x, 15, goldAccent);
    }
    if (xm >= 3 && xm <= 5) {
      buf.set(x, 17, glyphDark);
    }
  }

  return buf.toTexture(true);
}

/**
 * Warm wind-rippled pixelated desert sand (16x16 seamless).
 */
function buildDesertSand(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S);
  const trough: RGB = [204, 159, 88];
  const midA: RGB = [224, 186, 112];
  const midB: RGB = [235, 202, 128];
  const crest: RGB = [247, 224, 158];
  const sparkle: RGB = [255, 245, 204];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const phase = (y / S) * Math.PI * 4 + Math.sin((x / S) * Math.PI * 2) * 0.55;
      const wave = Math.sin(phase);
      const grain = tileHash(x, y, S, S, 401);
      let c = wave > 0.58 ? crest : wave > 0.05 ? midB : wave > -0.55 ? midA : trough;
      if (grain > 0.92) c = sparkle;
      else if (grain > 0.72) c = mixRgb(c, crest, 0.45);
      else if (grain < 0.14) c = mixRgb(c, trough, 0.5);
      buf.set(x, y, c);
    }
  }

  return buf.toTexture(true);
}

/**
 * Crisp frosted Creeping Winter snow pixels with icy blue crevices (16x16 seamless).
 */
function buildSnowBlock(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S);
  const pure: RGB = [252, 254, 255];
  const light: RGB = [239, 246, 255];
  const mid: RGB = [220, 234, 249];
  const cool: RGB = [188, 212, 238];
  const crevice: RGB = [156, 188, 224];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const drift = tileValueNoise(x, y, S, 4, 449);
      const ripple = Math.sin((y / S) * Math.PI * 4 + Math.cos((x / S) * Math.PI * 2) * 0.7);
      const v = drift * 0.7 + (ripple * 0.5 + 0.5) * 0.3;
      const g = tileHash(x, y, S, S, 457);

      let c = v > 0.66 ? light : v > 0.46 ? mid : v > 0.32 ? cool : crevice;
      if (g > 0.9 || (v > 0.75 && g > 0.6)) c = pure;
      else if (g < 0.12) c = cool;
      buf.set(x, y, c);
    }
  }

  return buf.toTexture(true);
}

/**
 * Crystalline icy cyan-blue faceted pixel packed ice (16x16 seamless).
 */
function buildPackedIce(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S);
  const deep: RGB = [58, 124, 174];
  const mid: RGB = [96, 176, 220];
  const bright: RGB = [138, 212, 242];
  const edge: RGB = [188, 238, 252];
  const glint: RGB = [236, 252, 255];

  // Seamless angular Voronoi-style crystalline facets.
  const pts: readonly (readonly [number, number])[] = [
    [2, 3],
    [10, 2],
    [14, 9],
    [6, 10],
    [1, 14],
    [11, 14],
  ];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      let d1 = 999;
      let d2 = 999;
      let best = 0;
      for (let i = 0; i < pts.length; i++) {
        let dx = Math.abs(x - pts[i][0]);
        let dy = Math.abs(y - pts[i][1]);
        if (dx > S / 2) dx = S - dx;
        if (dy > S / 2) dy = S - dy;
        // Slight octahedral/diamond crystal metric.
        const dist = dx + dy * 0.9;
        if (dist < d1) {
          d2 = d1;
          d1 = dist;
          best = i;
        } else if (dist < d2) {
          d2 = dist;
        }
      }

      const border = d2 - d1;
      const g = tileHash(x, y, S, S, 503);
      let c = best % 3 === 0 ? mid : best % 3 === 1 ? bright : mixRgb(mid, deep, 0.45);
      if (border < 0.7) c = edge;
      else if (border < 1.35 && (x + y) % 2 === 0) c = deep;
      if (g > 0.91 && border < 2.2) c = glint;
      buf.set(x, y, c);
    }
  }

  // Crisp diagonal internal ice refraction streaks.
  const streaks: readonly (readonly [number, number])[] = [
    [3, 1],
    [4, 2],
    [11, 5],
    [12, 6],
    [7, 12],
    [8, 11],
  ];
  for (const [sx, sy] of streaks) {
    buf.setWrap(sx, sy, glint);
    buf.setWrap(sx + 1, sy, edge);
  }

  return buf.toTexture(true);
}

/**
 * Vertical dark-brown Minecraft oak wood bark pixel stripes (16x16 seamless).
 */
function buildOakBark(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S);
  const groove: RGB = [42, 28, 18];
  const dark: RGB = [62, 42, 26];
  const mid: RGB = [86, 59, 36];
  const warm: RGB = [108, 76, 46];
  const hi: RGB = [128, 92, 57];

  const colPattern: readonly number[] = [0, 2, 3, 2, 1, 0, 1, 3, 4, 2, 1, 0, 2, 3, 2, 1];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Slight vertical ridge wobble that repeats seamlessly.
      const shift = Math.round(Math.sin((y / S) * Math.PI * 2 + x * 0.4) * 0.5);
      const col = colPattern[mod(x + shift, S)];
      const n = tileHash(x, y, S, S, 547);

      let c = col === 0 ? groove : col === 1 ? dark : col === 2 ? mid : col === 3 ? warm : hi;
      if (col >= 2 && n < 0.16) c = dark;
      else if (col >= 1 && col <= 3 && n > 0.86) c = shade(c, 1.16);
      // Horizontal bark breaks every few pixels.
      if (y % 5 === Math.floor(hash2i(x, 0, 557) * 5) && col <= 2) c = groove;
      buf.set(x, y, c);
    }
  }

  // Subtle wood knot eye.
  buf.set(8, 7, groove);
  buf.set(9, 7, groove);
  buf.set(8, 8, dark);
  buf.set(7, 7, warm);
  buf.set(10, 8, warm);

  return buf.toTexture(true);
}

/**
 * Rich dark-emerald pixelated spruce leaf block, optionally frosted for Creeping Winter (16x16 seamless).
 */
function buildSpruceLeaves(frosted: boolean): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S);
  const deep: RGB = frosted ? [13, 39, 28] : [13, 38, 22];
  const dark: RGB = frosted ? [23, 61, 41] : [20, 56, 32];
  const mid: RGB = frosted ? [36, 88, 59] : [32, 84, 46];
  const bright: RGB = frosted ? [54, 118, 78] : [52, 126, 68];
  const tip: RGB = frosted ? [78, 146, 102] : [88, 174, 86];
  const frostCool: RGB = [184, 214, 240];
  const frostMid: RGB = [222, 240, 252];
  const frostTop: RGB = [248, 252, 255];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const clump = tileValueNoise(x, y, S, 4, 601);
      const g = tileHash(x, y, S, S, frosted ? 617 : 613);
      const diag = (x + y * 2) % 4 === 0 ? 0.1 : -0.06;
      const v = clump + diag + (g - 0.5) * 0.25;

      let c = v < 0.28 ? deep : v < 0.48 ? dark : v < 0.68 ? mid : v < 0.84 ? bright : tip;
      if (g < 0.08) c = deep;
      buf.set(x, y, c);
    }
  }

  // Distinct pine needle cross clusters.
  const clusters: readonly (readonly [number, number])[] = [
    [2, 2],
    [8, 3],
    [13, 1],
    [5, 8],
    [11, 9],
    [1, 13],
    [8, 13],
    [14, 13],
  ];
  for (const [cx, cy] of clusters) {
    buf.setWrap(cx, cy, tip);
    buf.setWrap(cx - 1, cy + 1, bright);
    buf.setWrap(cx + 1, cy + 1, mid);
    buf.setWrap(cx, cy + 2, deep);

    if (frosted) {
      buf.setWrap(cx, cy - 1, frostTop);
      buf.setWrap(cx - 1, cy, frostMid);
      buf.setWrap(cx + 1, cy, frostCool);
      if ((cx + cy) % 2 === 0) buf.setWrap(cx, cy, frostTop);
    }
  }

  return buf.toTexture(true);
}

/**
 * Deep purple-black volcanic Minecraft obsidian blocks with violet glint pixels (32x32 seamless).
 */
function buildObsidian(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [10, 7, 18]);
  const voidBlack: RGB = [7, 5, 13];
  const baseDark: RGB = [15, 10, 26];
  const plum: RGB = [26, 17, 46];
  const indigo: RGB = [42, 24, 74];
  const violet: RGB = [72, 38, 128];
  const glintA: RGB = [138, 72, 214];
  const glintB: RGB = [204, 124, 255];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const f = tileValueNoise(x, y, S, 8, 701);
      const streak = tileValueNoise(x + y, y, S, 4, 709);
      const g = tileHash(x, y, S, S, 719);
      const v = f * 0.65 + streak * 0.35;

      let c = v < 0.32 ? voidBlack : v < 0.5 ? baseDark : v < 0.68 ? plum : v < 0.82 ? indigo : violet;
      if (g > 0.965 && v > 0.56) c = glintB;
      else if (g > 0.9 && v > 0.6) c = glintA;
      else if (g < 0.08) c = voidBlack;
      buf.set(x, y, c);
    }
  }

  // Sharp angular crystal fractures carrying violet specular edges.
  const shards: readonly (readonly [number, number])[] = [
    [4, 5],
    [5, 6],
    [6, 7],
    [18, 10],
    [19, 11],
    [20, 12],
    [11, 22],
    [12, 23],
    [13, 24],
    [26, 20],
    [27, 21],
  ];
  for (const [sx, sy] of shards) {
    buf.setWrap(sx, sy, violet);
    buf.setWrap(sx + 1, sy, glintA);
    buf.setWrap(sx, sy + 1, voidBlack);
  }
  buf.setWrap(5, 6, glintB);
  buf.setWrap(19, 11, glintB);
  buf.setWrap(12, 23, glintB);

  return buf.toTexture(true);
}

/**
 * Warm oak dungeon plank pixels with recessed seam lines & hammered iron rivets (32x32 seamless).
 */
function buildDungeonWood(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [58, 36, 20]);
  const seam: RGB = [42, 25, 14];
  const plankDark: RGB = [98, 63, 35];
  const plankMid: RGB = [132, 86, 46];
  const plankWarm: RGB = [154, 104, 56];
  const plankHi: RGB = [178, 124, 68];
  const rivetRing: RGB = [52, 56, 64];
  const rivetBody: RGB = [118, 126, 138];
  const rivetSpec: RGB = [196, 204, 216];

  const jointX = [0, 16, 8, 24];

  for (let p = 0; p < 4; p++) {
    const y0 = p * 8;
    const jx = jointX[p];
    const base = mixRgb(plankMid, plankWarm, hash2i(p, 3, 809));

    for (let dy = 0; dy < 8; dy++) {
      for (let x = 0; x < S; x++) {
        const py = y0 + dy;
        const isButtJoint = x === jx;
        if (dy === 0 || isButtJoint) {
          buf.set(x, py, seam);
          continue;
        }

        const grainWave = Math.sin((x / S) * Math.PI * 2 + dy * 1.1 + p * 1.7);
        const h = tileHash(x, py, S, S, 821 + p * 13);
        let c = grainWave > 0.35 ? mixRgb(base, plankWarm, 0.5) : mixRgb(base, plankDark, 0.32);
        if (dy === 1) c = mixRgb(c, plankHi, 0.72);
        else if (dy === 7) c = mixRgb(c, plankDark, 0.76);
        else if (x === mod(jx + 1, S)) c = mixRgb(c, plankHi, 0.38);
        else if (x === mod(jx - 1, S)) c = mixRgb(c, plankDark, 0.55);

        if (h > 0.88) c = shade(c, 1.1);
        else if (h < 0.14) c = shade(c, 0.86);
        buf.set(x, py, c);
      }
    }

    // Iron rivets flanking each plank butt joint.
    const drawRivet = (rx: number, ry: number): void => {
      buf.setWrap(rx, ry, rivetBody);
      buf.setWrap(rx, ry + 1, rivetRing);
      buf.setWrap(rx + 1, ry, rivetSpec);
      buf.setWrap(rx + 1, ry + 1, rivetRing);
    };
    drawRivet(mod(jx + 2, S), y0 + 2);
    drawRivet(mod(jx + 2, S), y0 + 5);
    drawRivet(mod(jx - 3, S), y0 + 2);
    drawRivet(mod(jx - 3, S), y0 + 5);
  }

  return buf.toTexture(true);
}

// ---------------------------------------------------------------------------
// Mob, Hero & FX Pixel Textures
// ---------------------------------------------------------------------------

/**
 * Generates pixel-aligned dark basalt + glowing crimson Redstone circuits AND matching emissiveMap.
 */
function buildRedstonePair(): { albedo: THREE.Texture; emissive: THREE.Texture } {
  const S = 32;
  const albedo = new PixelBuffer(S, S, [28, 30, 37]);
  const emissive = new PixelBuffer(S, S, [0, 0, 0]);

  const mortar: RGB = [15, 16, 21];
  const basaltA: RGB = [34, 37, 46];
  const basaltB: RGB = [44, 48, 58];
  const basaltHi: RGB = [62, 67, 80];

  const glowEdge: RGB = [96, 12, 20];
  const glowMid: RGB = [208, 24, 34];
  const glowBright: RGB = [255, 52, 46];
  const glowHot: RGB = [255, 134, 82];
  const glowCore: RGB = [255, 224, 172];

  // Carved basalt grid (2x2 masonry panels inside 32x32).
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const bx = x % 16;
      const by = y % 16;
      if (bx === 0 || by === 0) {
        albedo.set(x, y, mortar);
        continue;
      }
      const g = tileHash(x, y, S, S, 907);
      let c = g > 0.55 ? basaltB : basaltA;
      if (bx === 1 || by === 1) c = basaltHi;
      else if (bx === 15 || by === 15) c = shade(basaltA, 0.72);
      else if (g > 0.9) c = basaltHi;
      else if (g < 0.12) c = shade(basaltA, 0.78);
      albedo.set(x, y, c);
    }
  }

  // Build crisp orthogonal circuit mask seamlessly wrapping edges.
  const circuit = new Uint8Array(S * S); // 0=none, 1=halo, 2=vein, 3=node
  const mark = (x: number, y: number, level: number): void => {
    const px = mod(x, S);
    const py = mod(y, S);
    const idx = py * S + px;
    if (level > circuit[idx]) circuit[idx] = level;
  };

  const traceH = (y: number, x0: number, x1: number): void => {
    for (let x = x0; x <= x1; x++) {
      mark(x, y - 1, 1);
      mark(x, y + 1, 1);
      mark(x, y, 2);
    }
  };
  const traceV = (x: number, y0: number, y1: number): void => {
    for (let y = y0; y <= y1; y++) {
      mark(x - 1, y, 1);
      mark(x + 1, y, 1);
      mark(x, y, 2);
    }
  };
  const node = (cx: number, cy: number): void => {
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const man = Math.abs(dx) + Math.abs(dy);
        if (man <= 1) mark(cx + dx, cy + dy, 3);
        else if (man === 2) mark(cx + dx, cy + dy, 2);
        else if (Math.abs(dx) <= 2 && Math.abs(dy) <= 2) mark(cx + dx, cy + dy, 1);
      }
    }
  };

  // Seamless crisscrossing Redstone energy traces.
  traceH(8, 0, 31);
  traceV(8, 0, 31);
  traceH(24, 0, 15);
  traceH(24, 21, 31);
  traceV(24, 0, 14);
  traceV(24, 20, 31);
  traceH(16, 8, 24);
  traceV(16, 8, 16);
  node(8, 8);
  node(24, 8);
  node(16, 16);
  node(8, 24);
  node(24, 24);

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const lv = circuit[y * S + x];
      if (lv === 0) continue;
      const g = tileHash(x, y, S, S, 929);

      if (lv === 1) {
        albedo.blend(x, y, glowEdge, 0.72);
        emissive.set(x, y, [72, 8, 14]);
      } else if (lv === 2) {
        const ac = g > 0.75 ? glowHot : g > 0.25 ? glowBright : glowMid;
        albedo.set(x, y, ac);
        emissive.set(x, y, ac);
      } else {
        const isCenter =
          (x === 8 && (y === 8 || y === 24)) ||
          (x === 24 && (y === 8 || y === 24)) ||
          (x === 16 && y === 16);
        const ac = isCenter ? glowCore : glowHot;
        albedo.set(x, y, ac);
        emissive.set(x, y, ac);
      }
    }
  }

  return {
    albedo: albedo.toTexture(true),
    emissive: emissive.toTexture(true),
  };
}

/**
 * Crisp blocky Minecraft Dungeons zombie face (16x16 clamped).
 */
function buildZombieFace(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S, [104, 152, 74]);
  const darkMoss: RGB = [66, 104, 46];
  const brow: RGB = [44, 72, 34];
  const baseA: RGB = [96, 146, 68];
  const baseB: RGB = [112, 162, 80];
  const cheekHi: RGB = [128, 178, 92];
  const socket: RGB = [16, 24, 16];
  const socketRim: RGB = [32, 46, 28];
  const noseShade: RGB = [74, 114, 52];
  const mouthDark: RGB = [38, 60, 30];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const g = hash2i(x, y, 1009);
      let c = y < 4 ? mixRgb(baseA, darkMoss, g * 0.65) : g > 0.55 ? baseB : baseA;
      if (y === 0 || y === 15 || x === 0 || x === 15) c = shade(c, 0.82);
      if (y >= 10 && y <= 13 && (x === 3 || x === 12)) c = cheekHi;
      if (g > 0.9) c = cheekHi;
      else if (g < 0.14) c = darkMoss;
      buf.set(x, y, c);
    }
  }

  // Heavy scowling brow overhang.
  buf.rect(2, 5, 4, 1, brow);
  buf.rect(10, 5, 4, 1, brow);
  buf.rect(6, 6, 4, 1, darkMoss);

  // Recessed hollow Minecraft zombie eyes.
  buf.rect(2, 6, 4, 1, socketRim);
  buf.rect(10, 6, 4, 1, socketRim);
  buf.rect(2, 7, 4, 2, socket);
  buf.rect(10, 7, 4, 2, socket);
  // Subtle mossy sclera depth corner.
  buf.set(5, 7, socketRim);
  buf.set(10, 7, socketRim);

  // Blocky nose & crooked snarling mouth.
  buf.rect(7, 8, 2, 2, noseShade);
  buf.rect(6, 10, 4, 1, darkMoss);
  buf.rect(5, 11, 6, 1, mouthDark);
  buf.rect(6, 12, 4, 1, socket);
  buf.set(6, 12, darkMoss);
  buf.set(10, 12, socketRim);
  buf.rect(5, 13, 6, 1, darkMoss);

  return buf.toTexture(false);
}

/**
 * Crisp bone-white Minecraft Dungeons skull face with hollow sockets & teeth (16x16 clamped).
 */
function buildSkeletonFace(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S, [232, 227, 211]);
  const boneHi: RGB = [248, 245, 234];
  const boneMid: RGB = [230, 225, 208];
  const boneShade: RGB = [194, 188, 170];
  const boneDeep: RGB = [152, 146, 130];
  const hollow: RGB = [22, 22, 28];
  const hollowRim: RGB = [52, 50, 56];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const g = hash2i(x, y, 1051);
      let c = y < 5 ? (g > 0.45 ? boneHi : boneMid) : g > 0.65 ? boneMid : boneShade;
      if (y === 0 || y === 1) c = mixRgb(c, boneHi, 0.7);
      if (y >= 13 || x === 0 || x === 15) c = mixRgb(c, boneDeep, 0.6);
      if (g < 0.08 && y < 12) c = boneShade;
      buf.set(x, y, c);
    }
  }

  // Hollow rectangular eye sockets.
  buf.rect(2, 6, 4, 3, hollow);
  buf.rect(10, 6, 4, 3, hollow);
  buf.set(2, 6, hollowRim);
  buf.set(13, 6, hollowRim);
  buf.set(5, 8, hollowRim);
  buf.set(10, 8, hollowRim);

  // Subtle cheekbone relief under eyes.
  buf.rect(2, 9, 3, 1, boneHi);
  buf.rect(11, 9, 3, 1, boneHi);

  // Nose cavity.
  buf.rect(7, 9, 2, 2, hollow);
  buf.set(6, 10, boneDeep);
  buf.set(9, 10, boneDeep);

  // Iconic blocky jaw grin & individual bone teeth.
  buf.rect(4, 12, 8, 2, hollow);
  for (let x = 4; x < 12; x += 2) {
    buf.set(x, 12, boneHi);
    buf.set(x + 1, 13, boneMid);
  }
  buf.rect(3, 11, 1, 4, boneDeep);
  buf.rect(12, 11, 1, 4, boneDeep);
  buf.rect(4, 14, 8, 1, boneShade);

  return buf.toTexture(false);
}

/**
 * Deep shadowy-indigo Wraith hood void with glowing bright-cyan hollow pixel eyes (16x16 clamped).
 */
function buildWraithFace(): THREE.Texture {
  const S = 16;
  const buf = new PixelBuffer(S, S, [8, 7, 18]);
  const voidCore: RGB = [5, 4, 13];
  const voidShade: RGB = [12, 10, 26];
  const hoodDark: RGB = [24, 22, 48];
  const hoodMid: RGB = [38, 35, 70];
  const hoodTrim: RGB = [58, 53, 98];
  const eyeHalo: RGB = [16, 72, 106];
  const eyeOuter: RGB = [28, 168, 214];
  const eyeBright: RGB = [86, 238, 255];
  const eyeCore: RGB = [224, 254, 255];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const g = hash2i(x, y, 1097);
      const isHood =
        y <= 2 ||
        x <= 1 ||
        x >= 14 ||
        (y <= 3 && (x <= 3 || x >= 12)) ||
        (y >= 13 && (x <= 2 || x >= 13));
      if (isHood) {
        let hc = g > 0.68 ? hoodMid : hoodDark;
        if (y === 0 || x === 0 || x === 15) hc = hoodTrim;
        else if (y === 2 || x === 1 || x === 14) hc = g > 0.5 ? hoodMid : hoodDark;
        buf.set(x, y, hc);
      } else {
        buf.set(x, y, g > 0.72 ? voidShade : voidCore);
      }
    }
  }

  // Hood inner brow bevel framing the abyss.
  buf.rect(3, 3, 10, 1, hoodDark);
  buf.rect(2, 4, 1, 9, hoodDark);
  buf.rect(13, 4, 1, 9, hoodDark);

  // Soft cyan spectral glow halos around both hollow eyes.
  const drawEye = (ex: number, ey: number): void => {
    for (let dy = -1; dy <= 2; dy++) {
      for (let dx = -1; dx <= 3; dx++) {
        buf.blend(ex + dx, ey + dy, eyeHalo, 0.72);
      }
    }
    buf.rect(ex, ey, 3, 2, eyeOuter);
    buf.rect(ex, ey, 3, 1, eyeBright);
    buf.set(ex + 1, ey, eyeCore);
    buf.set(ex + 1, ey + 1, eyeBright);
  };
  drawEye(3, 7);
  drawEye(10, 7);

  // Subtle tattered cyan spectral mist flecks drifting near lower hood.
  buf.blend(6, 12, eyeHalo, 0.55);
  buf.blend(9, 13, eyeHalo, 0.45);
  buf.blend(7, 14, eyeOuter, 0.3);

  return buf.toTexture(false);
}

/**
 * Neutral-bright brushed pixelated iron plate detail that multiplies cleanly
 * over vertex or instance colors (32x32 seamless).
 */
function buildIronArmor(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [226, 231, 238]);
  const plateBase: RGB = [224, 229, 236];
  const brushedHi: RGB = [248, 250, 254];
  const brushedMid: RGB = [235, 239, 245];
  const brushedLow: RGB = [206, 212, 222];
  const seamDark: RGB = [156, 165, 178];
  const seamHi: RGB = [252, 253, 255];
  const rivetDark: RGB = [142, 150, 164];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const diag = Math.sin(((x + y) / S) * Math.PI * 4);
      const brush = tileHash(Math.floor((x + y * 0.5) / 2), y, S, S, 1151);
      const fine = tileHash(x, y, S, S, 1163);
      let c = plateBase;
      if (diag > 0.52) c = brushedHi;
      else if (diag > 0.05) c = brushedMid;
      else if (diag < -0.58) c = brushedLow;
      if (brush > 0.78) c = mixRgb(c, brushedHi, 0.55);
      else if (fine < 0.1) c = mixRgb(c, brushedLow, 0.5);
      buf.set(x, y, c);
    }
  }

  // Subtle overlapping armor plate seams (2 staggered 16px rows).
  for (let i = 0; i < S; i++) {
    buf.set(i, 0, seamDark);
    buf.set(i, 1, seamHi);
    buf.set(i, 15, brushedLow);
    buf.set(i, 16, seamDark);
    buf.set(i, 17, seamHi);
    buf.set(i, 31, brushedLow);
  }
  for (let y = 0; y < 16; y++) {
    buf.set(0, y, seamDark);
    buf.set(1, y, seamHi);
    buf.set(16, y, seamDark);
    buf.set(17, y, seamHi);
  }
  for (let y = 16; y < 32; y++) {
    buf.set(8, y, seamDark);
    buf.set(9, y, seamHi);
    buf.set(24, y, seamDark);
    buf.set(25, y, seamHi);
  }

  // Crisp tiny rivets near plate corners.
  const rivets: readonly (readonly [number, number])[] = [
    [3, 3],
    [13, 3],
    [3, 13],
    [13, 13],
    [19, 3],
    [29, 3],
    [11, 19],
    [21, 19],
    [11, 29],
    [21, 29],
  ];
  for (const [rx, ry] of rivets) {
    buf.set(rx, ry, rivetDark);
    buf.set(rx - 1, ry - 1, seamHi);
  }

  return buf.toTexture(true);
}

/**
 * Warm gilded hammered pixel metal sheen for crowns, clasps, and fancy chests (32x32 seamless).
 */
function buildGoldTrim(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [224, 170, 50]);
  const deepBronze: RGB = [132, 82, 18];
  const darkGold: RGB = [176, 118, 28];
  const midGold: RGB = [226, 172, 48];
  const brightGold: RGB = [248, 206, 82];
  const specGold: RGB = [255, 240, 162];
  const specWhite: RGB = [255, 250, 214];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Diagonal metallic sheen sweep + hammered dimple noise.
      const sheen = Math.sin(((x + y * 0.85) / S) * Math.PI * 2);
      const hammer = tileValueNoise(x, y, S, 4, 1201);
      const g = tileHash(x, y, S, S, 1217);
      const v = sheen * 0.35 + hammer * 0.55 + (g - 0.5) * 0.18;

      let c = v > 0.72 ? specGold : v > 0.45 ? brightGold : v > 0.2 ? midGold : v > 0 ? darkGold : deepBronze;
      if (sheen > 0.84 && g > 0.72) c = specWhite;
      buf.set(x, y, c);
    }
  }

  // Ornamental trim borders & studs.
  for (let i = 0; i < S; i++) {
    buf.set(i, 0, deepBronze);
    buf.set(i, 1, specGold);
    buf.set(i, 2, brightGold);
    buf.set(i, 29, darkGold);
    buf.set(i, 30, darkGold);
    buf.set(i, 31, deepBronze);
  }
  for (let x = 4; x < S; x += 8) {
    buf.set(x, 15, specWhite);
    buf.set(x + 1, 15, brightGold);
    buf.set(x, 16, deepBronze);
    buf.set(x + 1, 16, darkGold);
  }

  return buf.toTexture(true);
}

/**
 * Repeating violet-magenta diagonal pixel sheen for Enchanted Elites & Obsidian Portal (32x32 seamless).
 * Scroll tex.offset.x / tex.offset.y over time for classic Minecraft enchantment shimmer.
 */
function buildEnchantGlint(): THREE.Texture {
  const S = 32;
  const buf = new PixelBuffer(S, S, [20, 6, 36], 34);
  const darkBase: RGB = [20, 6, 36];
  const violetMid: RGB = [124, 48, 255];
  const magentaBright: RGB = [214, 84, 255];
  const sparkle: RGB = [252, 224, 255];

  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Seamless diagonal wavy shimmer bands (mod-wrapped in both X and Y).
      const warp = Math.sin(((x - y) / S) * Math.PI * 2) * 1.6;
      const bandA = Math.pow(Math.max(0, Math.sin(((x + y + warp) / S) * Math.PI * 4)), 3);
      const bandB = Math.pow(Math.max(0, Math.sin(((x * 2 - y + 6) / S) * Math.PI * 2)), 4) * 0.55;
      const intensity = Math.min(1, bandA + bandB);
      const g = tileHash(x, y, S, S, 1301);

      if (intensity < 0.16) {
        buf.set(x, y, darkBase, 30);
      } else if (intensity < 0.48) {
        buf.set(x, y, mixRgb(darkBase, violetMid, intensity * 1.55), 110 + intensity * 90);
      } else if (intensity < 0.82) {
        buf.set(x, y, mixRgb(violetMid, magentaBright, (intensity - 0.48) / 0.34), 175 + intensity * 60);
      } else {
        buf.set(x, y, g > 0.45 ? sparkle : magentaBright, 235 + (g > 0.45 ? 20 : 0));
      }
    }
  }

  // Crisp 1-pixel drifting arcane sparkle glints.
  const sparkles: readonly (readonly [number, number])[] = [
    [5, 4],
    [17, 12],
    [27, 7],
    [11, 24],
    [23, 27],
  ];
  for (const [sx, sy] of sparkles) {
    buf.setWrap(sx, sy, sparkle, 255);
    buf.setWrap(sx - 1, sy, magentaBright, 195);
    buf.setWrap(sx + 1, sy, magentaBright, 195);
    buf.setWrap(sx, sy - 1, violetMid, 175);
    buf.setWrap(sx, sy + 1, violetMid, 175);
  }

  return buf.toTexture(true);
}
