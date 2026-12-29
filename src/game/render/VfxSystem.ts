import * as THREE from 'three';
import type { HazardZone, Vec3, VfxEvent } from '../types';
import { cloneTiledTexture, getVoxelTextures } from './VoxelTextures';

interface ActiveRing {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  startScale: number;
  endScale: number;
  baseOpacity: number;
  isCore: boolean;
  active: boolean;
}

interface ActiveTelegraphRing {
  group: THREE.Group;
  fillDisc: THREE.Mesh;
  outerMat: THREE.MeshBasicMaterial;
  fillMat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  targetRadius: number;
  active: boolean;
}

interface ActiveBeam {
  mesh: THREE.Mesh;
  mat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  baseWidth: number;
  isVertical: boolean;
  length: number;
  active: boolean;
}

interface ActiveSlash {
  group: THREE.Group;
  outerMat: THREE.MeshBasicMaterial;
  coreMat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  baseYaw: number;
  baseScale: number;
  active: boolean;
}

interface ActiveBolt {
  coreMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  corePos: Float32Array;
  haloPos: Float32Array;
  coreMat: THREE.MeshBasicMaterial;
  haloMat: THREE.MeshBasicMaterial;
  age: number;
  duration: number;
  active: boolean;
}

interface ParticleSlot {
  active: boolean;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  ry: number;
  rz: number;
  rvx: number;
  rvy: number;
  rvz: number;
  gravity: number;
  drag: number;
  scale: number;
  endScaleMult: number;
  age: number;
  duration: number;
  colorHex: number;
  colorEndHex: number;
  blendColor: boolean;
  fadeShrink: boolean;
}

const RING_POOL_SIZE = 72;
const TELEGRAPH_RING_POOL_SIZE = 24;
const BEAM_POOL_SIZE = 24;
const SLASH_POOL_SIZE = 40;
const BOLT_POOL_SIZE = 36;
const BOLT_SEGMENTS = 12;
const BOLT_VERTS = BOLT_SEGMENTS * 2 * 6; // 2 perpendicular crossed blocky ribbons per segment
const PARTICLE_POOL_SIZE = 640;

const HAZARD_FLAME_CAP = 96;
const HAZARD_FROST_CAP = 96;
const HAZARD_HOLY_CAP = 24;
const HAZARD_PILLAR_CAP = 24;
const HAZARD_SHOCK_CAP = 24;

interface VoxelBoxSpec {
  w: number;
  h: number;
  d: number;
  x: number;
  y: number;
  z: number;
  tint: number;
  rx?: number;
  ry?: number;
  rz?: number;
}

/**
 * Pure-Three.js voxel box merger with subtle baked per-face brightness so
 * blocky unlit VFX cubes read with crisp 3D Minecraft Dungeons depth.
 */
function mergeVoxelBoxes(boxes: readonly VoxelBoxSpec[]): THREE.BufferGeometry {
  let totalVerts = 0;
  const prepared: {
    pos: Float32Array;
    norm: Float32Array;
    uv: Float32Array;
    color: THREE.Color;
  }[] = [];

  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    const src = new THREE.BoxGeometry(b.w, b.h, b.d);
    if (b.rx) src.rotateX(b.rx);
    if (b.ry) src.rotateY(b.ry);
    if (b.rz) src.rotateZ(b.rz);
    src.translate(b.x, b.y, b.z);
    const g = src.toNonIndexed();
    g.computeVertexNormals();
    const posAttr = g.attributes.position as THREE.BufferAttribute;
    const normAttr = g.attributes.normal as THREE.BufferAttribute;
    const uvAttr = g.attributes.uv as THREE.BufferAttribute;
    totalVerts += posAttr.count;
    prepared.push({
      pos: new Float32Array(posAttr.array),
      norm: new Float32Array(normAttr.array),
      uv: new Float32Array(uvAttr.array),
      color: new THREE.Color(b.tint),
    });
    src.dispose();
    g.dispose();
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);
  const outColor = new Float32Array(totalVerts * 3);

  let offset = 0;
  for (let i = 0; i < prepared.length; i++) {
    const p = prepared[i];
    outPos.set(p.pos, offset * 3);
    outNorm.set(p.norm, offset * 3);
    outUv.set(p.uv, offset * 2);
    const vertCount = p.pos.length / 3;
    for (let v = 0; v < vertCount; v++) {
      const nIdx = v * 3;
      const ny = p.norm[nIdx + 1];
      const nz = p.norm[nIdx + 2];
      const shade = ny > 0.5 ? 1.0 : ny < -0.5 ? 0.68 : Math.abs(nz) > 0.5 ? 0.9 : 0.8;
      const oIdx = (offset + v) * 3;
      outColor[oIdx] = p.color.r * shade;
      outColor[oIdx + 1] = p.color.g * shade;
      outColor[oIdx + 2] = p.color.b * shade;
    }
    offset += vertCount;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(outColor, 3));
  geo.computeBoundingSphere();
  return geo;
}

/**
 * Crisp tumbling voxel cube (0.24^3) with baked directional face contrast for the
 * unified 640-slot Minecraft Dungeons particle pool.
 */
function buildVoxelParticleGeometry(): THREE.BufferGeometry {
  return mergeVoxelBoxes([{ w: 0.24, h: 0.24, d: 0.24, x: 0, y: 0, z: 0, tint: 0xffffff }]);
}

/**
 * Crisp square-faceted beveled shockwave / slam voxel ring built strictly from
 * chunky rectangular bar segments arranged in a chamfered 8-sided dungeon ring.
 */
function buildSquareFacetedRingGeometry(sides = 8, radius = 1.0, barWidth = 0.2, barHeight = 0.16): THREE.BufferGeometry {
  const boxes: VoxelBoxSpec[] = [];
  const step = (Math.PI * 2) / sides;
  const segLen = 2 * radius * Math.sin(step * 0.5) + barWidth * 0.45;
  const apothem = radius * Math.cos(step * 0.5);

  for (let i = 0; i < sides; i++) {
    const angle = (i + 0.5) * step;
    const cx = Math.cos(angle) * apothem;
    const cz = Math.sin(angle) * apothem;
    boxes.push({
      w: barWidth,
      h: barHeight,
      d: segLen,
      x: cx,
      y: 0,
      z: cz,
      ry: -angle,
      tint: i % 2 === 0 ? 0xffffff : 0xebeeff,
    });
  }
  return mergeVoxelBoxes(boxes);
}

/**
 * Flickering stacked voxel flame cubes for Flamewalker ground hazards.
 */
function buildVoxelFlameClusterGeometry(): THREE.BufferGeometry {
  return mergeVoxelBoxes([
    // Wide molten base ember block
    { w: 0.96, h: 0.24, d: 0.96, x: 0, y: 0.12, z: 0, tint: 0xff4616 },
    // Mid bright orange roaring flame block (rotated slightly for crisp voxel layering)
    { w: 0.68, h: 0.56, d: 0.68, x: 0, y: 0.48, z: 0, ry: 0.42, tint: 0xff9220 },
    // Hot golden-yellow upper flame cube
    { w: 0.38, h: 0.48, d: 0.38, x: 0.05, y: 0.96, z: -0.04, ry: -0.35, tint: 0xffe860 },
    // Floating pixel spark cubes licking above the flame
    { w: 0.18, h: 0.18, d: 0.18, x: -0.28, y: 0.78, z: 0.24, ry: 0.5, tint: 0xfff5a8 },
    { w: 0.15, h: 0.15, d: 0.15, x: 0.24, y: 1.16, z: -0.18, ry: -0.4, tint: 0xfff8c8 },
  ]);
}

/**
 * Faceted crystalline cyan packed-ice voxel cubes for Frostwalker ground hazards.
 */
function buildVoxelFrostClusterGeometry(): THREE.BufferGeometry {
  return mergeVoxelBoxes([
    // Square crystalline rime floor tiles
    { w: 1.48, h: 0.13, d: 1.48, x: 0, y: 0.065, z: 0, tint: 0xa0ecff },
    { w: 1.18, h: 0.12, d: 1.18, x: 0, y: 0.11, z: 0, ry: Math.PI / 4, tint: 0x72ddff },
    // Crystalline blocky ice cubes jutting up from the frost patch
    { w: 0.38, h: 0.56, d: 0.38, x: 0.06, y: 0.32, z: -0.04, rx: 0.14, ry: 0.45, rz: -0.12, tint: 0xdcfbff },
    { w: 0.26, h: 0.36, d: 0.26, x: -0.36, y: 0.22, z: 0.24, rx: -0.2, ry: 0.9, rz: 0.18, tint: 0xbaf4ff },
    { w: 0.22, h: 0.3, d: 0.22, x: 0.34, y: 0.2, z: 0.28, rx: 0.16, ry: -0.5, rz: -0.22, tint: 0xeaffff },
  ]);
}

/**
 * Stacked blocky sandstone/ember vortex tiers for Boss sandstorm pillars.
 */
function buildVoxelPillarGeometry(): THREE.BufferGeometry {
  return mergeVoxelBoxes([
    { w: 1.45, h: 4.0, d: 1.45, x: 0, y: 2.0, z: 0, tint: 0xff9a33 },
    { w: 1.24, h: 4.0, d: 1.24, x: 0, y: 6.0, z: 0, ry: Math.PI / 4, tint: 0xffb84d },
    { w: 1.02, h: 4.0, d: 1.02, x: 0, y: 10.0, z: 0, tint: 0xffda78 },
  ]);
}

/**
 * Stepped blocky crescent slash wave for Katana & melee strikes.
 */
function buildTaperedSlashGeometry(): THREE.BufferGeometry {
  const segments = 10;
  const arcStart = -Math.PI * 0.48;
  const arcEnd = Math.PI * 0.48;
  const verts = new Float32Array(segments * 6 * 3);
  const colors = new Float32Array(segments * 6 * 3);

  const write = (idx: number, x: number, y: number, z: number, shade: number): void => {
    const o = idx * 3;
    verts[o] = x;
    verts[o + 1] = y;
    verts[o + 2] = z;
    colors[o] = shade;
    colors[o + 1] = shade;
    colors[o + 2] = shade;
  };

  let v = 0;
  for (let i = 0; i < segments; i++) {
    const u0 = i / segments;
    const u1 = (i + 1) / segments;
    const t0 = arcStart + u0 * (arcEnd - arcStart);
    const t1 = arcStart + u1 * (arcEnd - arcStart);
    const p0 = Math.sin(u0 * Math.PI);
    const p1 = Math.sin(u1 * Math.PI);
    const pixelStep = i % 2 === 0 ? 0.055 : -0.025;
    const oR0 = 1.18 - 0.14 * (1 - p0) + pixelStep;
    const oR1 = 1.18 - 0.14 * (1 - p1) + pixelStep;
    const iR0 = oR0 - 0.62 * Math.pow(p0, 0.72);
    const iR1 = oR1 - 0.62 * Math.pow(p1, 0.72);

    const ox0 = Math.cos(t0) * oR0;
    const oz0 = -Math.sin(t0) * oR0;
    const ix0 = Math.cos(t0) * iR0;
    const iz0 = -Math.sin(t0) * iR0;

    const ox1 = Math.cos(t1) * oR1;
    const oz1 = -Math.sin(t1) * oR1;
    const ix1 = Math.cos(t1) * iR1;
    const iz1 = -Math.sin(t1) * iR1;

    const os0 = 0.6 + 0.4 * p0;
    const os1 = 0.6 + 0.4 * p1;
    const is0 = 0.28 + 0.28 * p0;
    const is1 = 0.28 + 0.28 * p1;

    write(v++, ix0, 0, iz0, is0);
    write(v++, ox0, 0.04 * p0, oz0, os0);
    write(v++, ox1, 0.04 * p1, oz1, os1);

    write(v++, ix0, 0, iz0, is0);
    write(v++, ox1, 0.04 * p1, oz1, os1);
    write(v++, ix1, 0, iz1, is1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/**
 * Chunky rectangular Enchantment Altar pixel-dash ring for Holy Aura.
 */
function buildAuraDashRingGeometry(dashCount = 8, innerR = 0.76, outerR = 0.87): THREE.BufferGeometry {
  const step = (Math.PI * 2) / dashCount;
  const arcSpan = step * 0.58;
  const verts = new Float32Array(dashCount * 6 * 3);
  let v = 0;

  const push = (x: number, z: number): void => {
    verts[v++] = x;
    verts[v++] = 0.025;
    verts[v++] = z;
  };

  for (let d = 0; d < dashCount; d++) {
    const a0 = d * step;
    const a1 = a0 + arcSpan;
    const ix0 = Math.cos(a0) * innerR;
    const iz0 = Math.sin(a0) * innerR;
    const ox0 = Math.cos(a0) * outerR;
    const oz0 = Math.sin(a0) * outerR;
    const ix1 = Math.cos(a1) * innerR;
    const iz1 = Math.sin(a1) * innerR;
    const ox1 = Math.cos(a1) * outerR;
    const oz1 = Math.sin(a1) * outerR;

    push(ix0, iz0);
    push(ox0, oz0);
    push(ox1, oz1);

    push(ix0, iz0);
    push(ox1, oz1);
    push(ix1, iz1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  return geo;
}

/**
 * Crisp blocky pixel-rune square glyphs arranged around the Enchantment Altar Holy Aura.
 */
function buildAuraRuneGlyphGeometry(glyphCount = 8, ringR = 0.56, halfSize = 0.09): THREE.BufferGeometry {
  const boxes: VoxelBoxSpec[] = [];
  for (let i = 0; i < glyphCount; i++) {
    const a = (i / glyphCount) * Math.PI * 2;
    const cx = Math.cos(a) * ringR;
    const cz = Math.sin(a) * ringR;
    boxes.push({
      w: halfSize * 2,
      h: 0.05,
      d: halfSize * 2,
      x: cx,
      y: 0.04,
      z: cz,
      ry: -a + Math.PI / 4,
      tint: i % 2 === 0 ? 0xffdf78 : 0xd478ff,
    });
  }
  return mergeVoxelBoxes(boxes);
}

/**
 * Square-faceted gold-to-violet Enchantment Altar radial floor glow disc with UVs
 * for scrolling Minecraft `enchantGlint` texture overlay.
 */
function buildAuraGlowDiscGeometry(): THREE.BufferGeometry {
  const segs = 8;
  const radii = [0.0, 0.44, 0.8, 0.98];
  // Warm gold center transitioning into radiant violet-gold enchantment rim
  const rgb: readonly (readonly [number, number, number])[] = [
    [0.34, 0.28, 0.14],
    [0.52, 0.42, 0.22],
    [0.88, 0.54, 0.98],
    [0.0, 0.0, 0.0],
  ];
  const rings = radii.length - 1;
  const verts = new Float32Array(rings * segs * 6 * 3);
  const colors = new Float32Array(rings * segs * 6 * 3);
  const uvs = new Float32Array(rings * segs * 6 * 2);
  let v = 0;

  const push = (r: number, angle: number, c: readonly [number, number, number]): void => {
    const x = Math.cos(angle) * r;
    const z = Math.sin(angle) * r;
    const o = v * 3;
    verts[o] = x;
    verts[o + 1] = -0.015;
    verts[o + 2] = z;
    colors[o] = c[0];
    colors[o + 1] = c[1];
    colors[o + 2] = c[2];
    const u = v * 2;
    uvs[u] = x * 0.5 + 0.5;
    uvs[u + 1] = z * 0.5 + 0.5;
    v++;
  };

  for (let ri = 0; ri < rings; ri++) {
    const r0 = radii[ri];
    const r1 = radii[ri + 1];
    const c0 = rgb[ri];
    const c1 = rgb[ri + 1];
    for (let s = 0; s < segs; s++) {
      const a0 = (s / segs) * Math.PI * 2 + Math.PI / 8;
      const a1 = ((s + 1) / segs) * Math.PI * 2 + Math.PI / 8;
      push(r0, a0, c0);
      push(r1, a0, c1);
      push(r1, a1, c1);

      push(r0, a0, c0);
      push(r1, a1, c1);
      push(r0, a1, c0);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  return geo;
}

export class VfxSystem {
  private readonly scene: THREE.Scene;
  private readonly root = new THREE.Group();

  private readonly rings: ActiveRing[] = [];
  private readonly telegraphRings: ActiveTelegraphRing[] = [];
  private readonly beams: ActiveBeam[] = [];
  private readonly slashes: ActiveSlash[] = [];
  private readonly bolts: ActiveBolt[] = [];

  private ringCursor = 0;
  private telegraphCursor = 0;
  private beamCursor = 0;
  private slashCursor = 0;
  private boltCursor = 0;

  private readonly particleMesh: THREE.InstancedMesh;
  private readonly particles: ParticleSlot[] = [];
  private particleCursor = 0;

  // Hazard zone instanced pools
  private readonly flamePool: THREE.InstancedMesh;
  private readonly frostPool: THREE.InstancedMesh;
  private readonly holyPool: THREE.InstancedMesh;
  private readonly pillarPool: THREE.InstancedMesh;
  private readonly shockPool: THREE.InstancedMesh;

  // Shared geometries & owned cloned textures disposed cleanly on dispose()
  private readonly ringGeo: THREE.BufferGeometry;
  private readonly outerRingGeo: THREE.BufferGeometry;
  private readonly fillDiscGeo: THREE.BufferGeometry;
  private readonly beamGeo: THREE.BufferGeometry;
  private readonly slashGeo: THREE.BufferGeometry;
  private readonly slashCoreGeo: THREE.BufferGeometry;
  private readonly auraDashGeo: THREE.BufferGeometry;
  private readonly auraRuneGeo: THREE.BufferGeometry;
  private readonly auraGlowGeo: THREE.BufferGeometry;
  private readonly auraGlintTex: THREE.Texture;

  // Persistent Enchantment Altar Holy Aura around the player
  private readonly holyAuraGroup = new THREE.Group();
  private readonly auraDashMesh: THREE.Mesh;
  private readonly auraRuneMesh: THREE.Mesh;
  private readonly holyAuraOuterMat: THREE.MeshBasicMaterial;
  private readonly holyAuraDashMat: THREE.MeshBasicMaterial;
  private readonly holyAuraRuneMat: THREE.MeshBasicMaterial;
  private readonly holyAuraInnerMat: THREE.MeshBasicMaterial;

  // Zero-GC scratch objects
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler();
  private readonly _color = new THREE.Color();
  private readonly _colorB = new THREE.Color();
  private readonly _dirVec = new THREE.Vector3();
  private readonly _upVec = new THREE.Vector3(0, 1, 0);
  private readonly _boltPts = new Float32Array((BOLT_SEGMENTS + 1) * 3);
  private readonly _sparkPos: Vec3 = { x: 0, y: 0, z: 0 };

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.root.name = 'vfx_root';
    this.scene.add(this.root);

    const tex = getVoxelTextures();
    // Owned cloned texture for scrolling Enchantment Altar glint (disposed in dispose())
    this.auraGlintTex = cloneTiledTexture(tex.enchantGlint, 2, 2);

    // Crisp square-faceted shockwave/slam ring
    this.ringGeo = buildSquareFacetedRingGeometry(8, 1.0, 0.2, 0.16);

    // Square-faceted 8-sided telegraph border & fill
    this.outerRingGeo = new THREE.RingGeometry(0.86, 1.0, 8);
    this.outerRingGeo.rotateX(-Math.PI / 2);
    this.outerRingGeo.rotateY(Math.PI / 8);

    this.fillDiscGeo = new THREE.CircleGeometry(0.88, 8);
    this.fillDiscGeo.rotateX(-Math.PI / 2);
    this.fillDiscGeo.rotateY(Math.PI / 8);

    // Crisp 4-sided square voxel dungeon beacon/telegraph beam
    this.beamGeo = new THREE.CylinderGeometry(0.5, 0.62, 1, 4, 1, true);
    this.beamGeo.rotateY(Math.PI / 4);

    this.slashGeo = buildTaperedSlashGeometry();
    this.slashCoreGeo = buildTaperedSlashGeometry();
    this.slashCoreGeo.scale(1.03, 1.15, 1.03);

    this.auraDashGeo = buildAuraDashRingGeometry(8, 0.76, 0.87);
    this.auraRuneGeo = buildAuraRuneGlyphGeometry(8, 0.56, 0.085);
    this.auraGlowGeo = buildAuraGlowDiscGeometry();

    for (let i = 0; i < RING_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        opacity: 0.9,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(this.ringGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      this.rings.push({
        mesh,
        mat,
        age: 0,
        duration: 0.4,
        startScale: 0.5,
        endScale: 4,
        baseOpacity: 0.9,
        isCore: false,
        active: false,
      });
    }

    for (let i = 0; i < TELEGRAPH_RING_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0xff2b3a,
        transparent: true,
        opacity: 0.85,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xff2b3a,
        transparent: true,
        opacity: 0.28,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const outer = new THREE.Mesh(this.outerRingGeo, outerMat);
      const fillDisc = new THREE.Mesh(this.fillDiscGeo, fillMat);
      fillDisc.position.y = -0.01;
      group.add(outer, fillDisc);
      this.root.add(group);
      this.telegraphRings.push({
        group,
        fillDisc,
        outerMat,
        fillMat,
        age: 0,
        duration: 1.0,
        targetRadius: 4.0,
        active: false,
      });
    }

    for (let i = 0; i < BEAM_POOL_SIZE; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xff4538,
        transparent: true,
        opacity: 0.72,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const mesh = new THREE.Mesh(this.beamGeo, mat);
      mesh.visible = false;
      this.root.add(mesh);
      this.beams.push({
        mesh,
        mat,
        age: 0,
        duration: 0.5,
        baseWidth: 1,
        isVertical: true,
        length: 18,
        active: false,
      });
    }

    for (let i = 0; i < SLASH_POOL_SIZE; i++) {
      const group = new THREE.Group();
      group.visible = false;
      const outerMat = new THREE.MeshBasicMaterial({
        color: 0x8de8ff,
        vertexColors: true,
        transparent: true,
        opacity: 0.92,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        vertexColors: true,
        transparent: true,
        opacity: 0.95,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const outerMesh = new THREE.Mesh(this.slashGeo, outerMat);
      const coreMesh = new THREE.Mesh(this.slashCoreGeo, coreMat);
      coreMesh.position.y = 0.04;
      coreMesh.scale.set(1.02, 1, 1.02);
      group.add(outerMesh, coreMesh);
      this.root.add(group);
      this.slashes.push({
        group,
        outerMat,
        coreMat,
        age: 0,
        duration: 0.24,
        baseYaw: 0,
        baseScale: 2.5,
        active: false,
      });
    }

    // Dual-layer stepped blocky electric cyan lightning ribbons
    for (let i = 0; i < BOLT_POOL_SIZE; i++) {
      const corePos = new Float32Array(BOLT_VERTS * 3);
      const coreGeo = new THREE.BufferGeometry();
      coreGeo.setAttribute('position', new THREE.BufferAttribute(corePos, 3));
      const coreMat = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 1,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const coreMesh = new THREE.Mesh(coreGeo, coreMat);
      coreMesh.visible = false;
      coreMesh.frustumCulled = false;

      const haloPos = new Float32Array(BOLT_VERTS * 3);
      const haloGeo = new THREE.BufferGeometry();
      haloGeo.setAttribute('position', new THREE.BufferAttribute(haloPos, 3));
      const haloMat = new THREE.MeshBasicMaterial({
        color: 0x4beeff,
        transparent: true,
        opacity: 0.68,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const haloMesh = new THREE.Mesh(haloGeo, haloMat);
      haloMesh.visible = false;
      haloMesh.frustumCulled = false;

      this.root.add(haloMesh, coreMesh);
      this.bolts.push({
        coreMesh,
        haloMesh,
        corePos,
        haloPos,
        coreMat,
        haloMat,
        age: 0,
        duration: 0.24,
        active: false,
      });
    }

    // Unified 640-slot tumbling voxel cube particle pool (BoxGeometry 0.24^3)
    const particleGeo = buildVoxelParticleGeometry();
    const particleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
    });
    this.particleMesh = new THREE.InstancedMesh(particleGeo, particleMat, PARTICLE_POOL_SIZE);
    this.particleMesh.count = 0;
    this.particleMesh.frustumCulled = false;
    this.particleMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      this.particleMesh.setColorAt(i, white);
      this.particles.push({
        active: false,
        x: 0,
        y: 0,
        z: 0,
        vx: 0,
        vy: 0,
        vz: 0,
        rx: 0,
        ry: 0,
        rz: 0,
        rvx: 0,
        rvy: 0,
        rvz: 0,
        gravity: 0,
        drag: 0,
        scale: 1,
        endScaleMult: 0.15,
        age: 0,
        duration: 0.4,
        colorHex: 0xffffff,
        colorEndHex: 0xffffff,
        blendColor: false,
        fadeShrink: true,
      });
    }
    if (this.particleMesh.instanceColor) {
      this.particleMesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      this.particleMesh.instanceColor.needsUpdate = true;
    }
    this.root.add(this.particleMesh);

    // HazardZone voxel pools
    const flameGeo = buildVoxelFlameClusterGeometry();
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.flamePool = this.createHazardPool(flameGeo, flameMat, HAZARD_FLAME_CAP);

    const frostGeo = buildVoxelFrostClusterGeometry();
    const frostMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      map: tex.packedIce,
      vertexColors: true,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
    });
    this.frostPool = this.createHazardPool(frostGeo, frostMat, HAZARD_FROST_CAP);

    const holyGeo = new THREE.CircleGeometry(1, 8);
    holyGeo.rotateX(-Math.PI / 2);
    holyGeo.rotateY(Math.PI / 8);
    const holyMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.36,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.holyPool = this.createHazardPool(holyGeo, holyMat, HAZARD_HOLY_CAP);

    const pillarGeo = buildVoxelPillarGeometry();
    const pillarMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.pillarPool = this.createHazardPool(pillarGeo, pillarMat, HAZARD_PILLAR_CAP);

    const shockGeo = buildSquareFacetedRingGeometry(8, 1.0, 0.24, 0.2);
    const shockMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.shockPool = this.createHazardPool(shockGeo, shockMat, HAZARD_SHOCK_CAP);

    // Glowing gold / violet Minecraft Dungeons Enchantment Altar Holy Aura
    this.holyAuraOuterMat = new THREE.MeshBasicMaterial({
      color: 0xffdf6b,
      vertexColors: true,
      transparent: true,
      opacity: 0.64,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.holyAuraDashMat = new THREE.MeshBasicMaterial({
      color: 0xd06bff,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.holyAuraRuneMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.holyAuraInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffe8a8,
      map: this.auraGlintTex,
      vertexColors: true,
      transparent: true,
      opacity: 0.48,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const auraRing = new THREE.Mesh(this.ringGeo, this.holyAuraOuterMat);
    auraRing.scale.set(1, 0.55, 1);
    this.auraDashMesh = new THREE.Mesh(this.auraDashGeo, this.holyAuraDashMat);
    this.auraRuneMesh = new THREE.Mesh(this.auraRuneGeo, this.holyAuraRuneMat);
    const auraGlowDisc = new THREE.Mesh(this.auraGlowGeo, this.holyAuraInnerMat);
    this.holyAuraGroup.add(auraRing, this.auraDashMesh, this.auraRuneMesh, auraGlowDisc);
    this.holyAuraGroup.visible = false;
    this.root.add(this.holyAuraGroup);
  }

  private createHazardPool(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    capacity: number,
  ): THREE.InstancedMesh {
    const mesh = new THREE.InstancedMesh(geo, mat, capacity);
    mesh.count = 0;
    mesh.frustumCulled = false;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    const white = new THREE.Color(0xffffff);
    for (let i = 0; i < capacity; i++) mesh.setColorAt(i, white);
    if (mesh.instanceColor) {
      mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      mesh.instanceColor.needsUpdate = true;
    }
    this.root.add(mesh);
    return mesh;
  }

  private acquireRing(): ActiveRing {
    for (let i = 0; i < this.rings.length; i++) {
      const idx = (this.ringCursor + i) % this.rings.length;
      if (!this.rings[idx].active) {
        this.ringCursor = (idx + 1) % this.rings.length;
        return this.rings[idx];
      }
    }
    const slot = this.rings[this.ringCursor];
    this.ringCursor = (this.ringCursor + 1) % this.rings.length;
    return slot;
  }

  private acquireTelegraphRing(): ActiveTelegraphRing {
    for (let i = 0; i < this.telegraphRings.length; i++) {
      const idx = (this.telegraphCursor + i) % this.telegraphRings.length;
      if (!this.telegraphRings[idx].active) {
        this.telegraphCursor = (idx + 1) % this.telegraphRings.length;
        return this.telegraphRings[idx];
      }
    }
    const slot = this.telegraphRings[this.telegraphCursor];
    this.telegraphCursor = (this.telegraphCursor + 1) % this.telegraphRings.length;
    return slot;
  }

  private acquireBeam(): ActiveBeam {
    for (let i = 0; i < this.beams.length; i++) {
      const idx = (this.beamCursor + i) % this.beams.length;
      if (!this.beams[idx].active) {
        this.beamCursor = (idx + 1) % this.beams.length;
        return this.beams[idx];
      }
    }
    const slot = this.beams[this.beamCursor];
    this.beamCursor = (this.beamCursor + 1) % this.beams.length;
    return slot;
  }

  private acquireSlash(): ActiveSlash {
    for (let i = 0; i < this.slashes.length; i++) {
      const idx = (this.slashCursor + i) % this.slashes.length;
      if (!this.slashes[idx].active) {
        this.slashCursor = (idx + 1) % this.slashes.length;
        return this.slashes[idx];
      }
    }
    const slot = this.slashes[this.slashCursor];
    this.slashCursor = (this.slashCursor + 1) % this.slashes.length;
    return slot;
  }

  private acquireBolt(): ActiveBolt {
    for (let i = 0; i < this.bolts.length; i++) {
      const idx = (this.boltCursor + i) % this.bolts.length;
      if (!this.bolts[idx].active) {
        this.boltCursor = (idx + 1) % this.bolts.length;
        return this.bolts[idx];
      }
    }
    const slot = this.bolts[this.boltCursor];
    this.boltCursor = (this.boltCursor + 1) % this.bolts.length;
    return slot;
  }

  private spawnRing(
    pos: Vec3,
    radius: number,
    color: number,
    duration: number,
    startScale = 0.25,
    yOffset = 0.18,
    baseOpacity = 0.9,
    isCore = false,
  ): void {
    const slot = this.acquireRing();
    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.1, duration);
    slot.startScale = startScale;
    slot.endScale = Math.max(0.6, radius);
    slot.baseOpacity = baseOpacity;
    slot.isCore = isCore;
    slot.mat.color.setHex(color);
    slot.mat.opacity = baseOpacity;
    slot.mesh.position.set(pos.x, pos.y + yOffset, pos.z);
    slot.mesh.rotation.y = isCore ? Math.PI / 8 : 0;
    slot.mesh.scale.set(startScale, isCore ? 0.65 : 1, startScale);
    slot.mesh.visible = true;
  }

  private spawnDoubleImpact(
    pos: Vec3,
    radius: number,
    outerColor: number,
    coreColor: number,
    duration: number,
    startScale: number,
  ): void {
    this.spawnRing(pos, radius, outerColor, duration, startScale, 0.18, 0.88, false);
    this.spawnRing(
      pos,
      radius * 0.78,
      coreColor,
      duration * 0.6,
      startScale * 0.65,
      0.28,
      1.0,
      true,
    );
  }

  private spawnTelegraphRing(pos: Vec3, radius: number, color: number, duration: number): void {
    const slot = this.acquireTelegraphRing();
    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.2, duration);
    slot.targetRadius = Math.max(0.8, radius);
    slot.outerMat.color.setHex(color || 0xff2b3a);
    slot.fillMat.color.setHex(color || 0xff2b3a);
    slot.outerMat.opacity = 0.92;
    slot.fillMat.opacity = 0.28;
    slot.group.position.set(pos.x, pos.y + 0.14, pos.z);
    slot.group.scale.set(slot.targetRadius, 1, slot.targetRadius);
    slot.fillDisc.scale.set(0.05, 0.05, 1);
    slot.group.visible = true;
  }

  private spawnBeam(ev: VfxEvent): void {
    const slot = this.acquireBeam();
    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.18, ev.duration ?? 0.55);
    slot.baseWidth = Math.max(0.35, ev.width ?? ev.radius ?? 1.2);
    slot.mat.color.setHex(ev.color || 0xff5a36);
    slot.mat.opacity = 0.78;

    if (ev.targetPos) {
      const dx = ev.targetPos.x - ev.pos.x;
      const dy = ev.targetPos.y - ev.pos.y;
      const dz = ev.targetPos.z - ev.pos.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > 0.25 && Math.hypot(dx, dz) > 0.35) {
        slot.isVertical = false;
        slot.length = dist;
        slot.mesh.position.set(
          (ev.pos.x + ev.targetPos.x) * 0.5,
          (ev.pos.y + ev.targetPos.y) * 0.5 + 0.16,
          (ev.pos.z + ev.targetPos.z) * 0.5,
        );
        this._dirVec.set(dx / dist, dy / dist, dz / dist);
        slot.mesh.quaternion.setFromUnitVectors(this._upVec, this._dirVec);
        slot.mesh.scale.set(slot.baseWidth, dist, slot.baseWidth);
        slot.mesh.visible = true;
        return;
      }
    }

    slot.isVertical = true;
    slot.length = ev.length ?? 22;
    slot.mesh.quaternion.identity();
    slot.mesh.position.set(ev.pos.x, ev.pos.y + slot.length * 0.5, ev.pos.z);
    slot.mesh.scale.set(slot.baseWidth, slot.length, slot.baseWidth);
    slot.mesh.visible = true;
  }

  private spawnSlash(ev: VfxEvent): void {
    const slot = this.acquireSlash();
    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.14, ev.duration ?? 0.24);
    slot.baseScale = Math.max(1.5, ev.radius ?? 3.6);
    const dirX = ev.dir?.x ?? 0;
    const dirZ = ev.dir?.z ?? 1;
    slot.baseYaw = Math.atan2(dirX, dirZ) - Math.PI / 2;
    const slashColor = ev.color || 0x8de8ff;
    slot.outerMat.color.setHex(slashColor);
    slot.outerMat.opacity = 0.94;
    slot.coreMat.color.setHex(0xffffff);
    slot.coreMat.opacity = 1.0;
    slot.group.position.set(ev.pos.x, ev.pos.y + 1.05, ev.pos.z);
    slot.group.rotation.set(0, slot.baseYaw - 0.72, 0.08);
    slot.group.scale.set(slot.baseScale * 0.78, 1, slot.baseScale * 0.78);
    slot.group.visible = true;

    // Emit trailing voxel spark cubes curving along the sweeping crescent arc
    const moteCount = 8;
    for (let i = 0; i < moteCount; i++) {
      const f = i / (moteCount - 1);
      const yaw = slot.baseYaw - 0.85 + f * 1.7;
      const r = slot.baseScale * (0.82 + Math.random() * 0.26);
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      this._sparkPos.x = ev.pos.x + cosY * r;
      this._sparkPos.y = ev.pos.y + 0.95 + (Math.random() - 0.5) * 0.35;
      this._sparkPos.z = ev.pos.z - sinY * r;

      const p = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
      const tangentSpd = 3.5 + Math.random() * 4.5;
      p.active = true;
      p.x = this._sparkPos.x;
      p.y = this._sparkPos.y;
      p.z = this._sparkPos.z;
      p.vx = -sinY * tangentSpd + cosY * 2.2;
      p.vy = 1.0 + Math.random() * 2.8;
      p.vz = -cosY * tangentSpd - sinY * 2.2;
      p.rx = Math.random() * Math.PI;
      p.ry = Math.random() * Math.PI;
      p.rz = Math.random() * Math.PI;
      p.rvx = (Math.random() - 0.5) * 16;
      p.rvy = (Math.random() - 0.5) * 16;
      p.rvz = (Math.random() - 0.5) * 16;
      p.gravity = 7.5;
      p.drag = 2.0;
      p.scale = 0.62 + Math.random() * 0.38;
      p.endScaleMult = 0.08;
      p.age = 0;
      p.duration = 0.18 + Math.random() * 0.16;
      p.colorHex = 0xffffff;
      p.colorEndHex = slashColor;
      p.blendColor = true;
      p.fadeShrink = true;
    }
  }

  private fillBoltRibbon(out: Float32Array, halfWidth: number): void {
    let v = 0;
    for (let i = 0; i < BOLT_SEGMENTS; i++) {
      const i0 = i * 3;
      const i1 = (i + 1) * 3;
      const x0 = this._boltPts[i0];
      const y0 = this._boltPts[i0 + 1];
      const z0 = this._boltPts[i0 + 2];
      const x1 = this._boltPts[i1];
      const y1 = this._boltPts[i1 + 1];
      const z1 = this._boltPts[i1 + 2];

      let dx = x1 - x0;
      let dy = y1 - y0;
      let dz = z1 - z0;
      const len = Math.hypot(dx, dy, dz) || 1;
      dx /= len;
      dy /= len;
      dz /= len;

      // Cross with fallback reference axis to build perpendicular ribbon A
      let ax = 0;
      let ay = 1;
      let az = 0;
      if (Math.abs(dy) > 0.92) {
        ax = 1;
        ay = 0;
      }
      let pAx = dy * az - dz * ay;
      let pAy = dz * ax - dx * az;
      let pAz = dx * ay - dy * ax;
      const lenA = Math.hypot(pAx, pAy, pAz) || 1;
      pAx /= lenA;
      pAy /= lenA;
      pAz /= lenA;

      // Ribbon B perpendicular to both dir and ribbon A
      let pBx = dy * pAz - dz * pAy;
      let pBy = dz * pAx - dx * pAz;
      let pBz = dx * pAy - dy * pAx;
      const lenB = Math.hypot(pBx, pBy, pBz) || 1;
      pBx /= lenB;
      pBy /= lenB;
      pBz /= lenB;

      // Uniform crisp blocky voxel width per stepped lightning segment
      const segW = halfWidth * (i % 2 === 0 ? 1.05 : 0.86);

      // Ribbon A quad
      out[v++] = x0 - pAx * segW;
      out[v++] = y0 - pAy * segW;
      out[v++] = z0 - pAz * segW;
      out[v++] = x0 + pAx * segW;
      out[v++] = y0 + pAy * segW;
      out[v++] = z0 + pAz * segW;
      out[v++] = x1 + pAx * segW;
      out[v++] = y1 + pAy * segW;
      out[v++] = z1 + pAz * segW;

      out[v++] = x0 - pAx * segW;
      out[v++] = y0 - pAy * segW;
      out[v++] = z0 - pAz * segW;
      out[v++] = x1 + pAx * segW;
      out[v++] = y1 + pAy * segW;
      out[v++] = z1 + pAz * segW;
      out[v++] = x1 - pAx * segW;
      out[v++] = y1 - pAy * segW;
      out[v++] = z1 - pAz * segW;

      // Ribbon B quad
      out[v++] = x0 - pBx * segW;
      out[v++] = y0 - pBy * segW;
      out[v++] = z0 - pBz * segW;
      out[v++] = x0 + pBx * segW;
      out[v++] = y0 + pBy * segW;
      out[v++] = z0 + pBz * segW;
      out[v++] = x1 + pBx * segW;
      out[v++] = y1 + pBy * segW;
      out[v++] = z1 + pBz * segW;

      out[v++] = x0 - pBx * segW;
      out[v++] = y0 - pBy * segW;
      out[v++] = z0 - pBz * segW;
      out[v++] = x1 + pBx * segW;
      out[v++] = y1 + pBy * segW;
      out[v++] = z1 + pBz * segW;
      out[v++] = x1 - pBx * segW;
      out[v++] = y1 - pBy * segW;
      out[v++] = z1 - pBz * segW;
    }
  }

  private spawnLightning(ev: VfxEvent): void {
    const slot = this.acquireBolt();
    slot.active = true;
    slot.age = 0;
    slot.duration = Math.max(0.14, ev.duration ?? 0.26);
    const haloHex = ev.color || 0x4beeff;
    slot.coreMat.color.setHex(0xffffff);
    slot.haloMat.color.setHex(haloHex);
    slot.coreMat.opacity = 1.0;
    slot.haloMat.opacity = 0.76;

    const startX = ev.pos.x;
    const startY = ev.targetPos ? ev.pos.y : ev.pos.y + 21;
    const startZ = ev.pos.z;
    const endX = ev.targetPos ? ev.targetPos.x : ev.pos.x;
    const endY = ev.targetPos ? ev.targetPos.y : ev.pos.y + 0.35;
    const endZ = ev.targetPos ? ev.targetPos.z : ev.pos.z;

    // Stepped angular voxel lightning jogs (alternating quantized horizontal steps)
    let curOffX = 0;
    let curOffZ = 0;
    for (let i = 0; i <= BOLT_SEGMENTS; i++) {
      const t = i / BOLT_SEGMENTS;
      const bx = startX + (endX - startX) * t;
      const by = startY + (endY - startY) * t;
      const bz = startZ + (endZ - startZ) * t;

      if (i === 0 || i === BOLT_SEGMENTS) {
        curOffX = 0;
        curOffZ = 0;
      } else if (i % 2 === 1) {
        // Sharp quantized voxel step kink on odd waypoints; hold horizontal plateau on even waypoints
        const envelope = Math.sin(t * Math.PI);
        const stepUnit = 0.38;
        const jx = Math.round(((Math.random() - 0.5) * 2.8 * envelope) / stepUnit) * stepUnit;
        const jz = Math.round(((Math.random() - 0.5) * 2.8 * envelope) / stepUnit) * stepUnit;
        curOffX = jx === 0 ? (Math.random() < 0.5 ? -stepUnit : stepUnit) : jx;
        curOffZ = jz;
      }

      this._boltPts[i * 3] = bx + curOffX;
      this._boltPts[i * 3 + 1] = by;
      this._boltPts[i * 3 + 2] = bz + curOffZ;
    }

    this.fillBoltRibbon(slot.corePos, 0.1);
    this.fillBoltRibbon(slot.haloPos, 0.3);
    (slot.coreMesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (slot.haloMesh.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    slot.coreMesh.visible = true;
    slot.haloMesh.visible = true;

    // Ground strike flash ring & electric voxel spark cubes at target impact point
    const strikePos = ev.targetPos ?? ev.pos;
    this.spawnDoubleImpact(strikePos, 2.35, haloHex, 0xffffff, 0.26, 0.22);
    this.emitParticles(
      strikePos,
      10,
      0xffffff,
      haloHex,
      3.5,
      9.0,
      2.5,
      8.5,
      12,
      1.6,
      0.72,
      0.28,
      0.08,
    );
  }

  private emitParticles(
    pos: Vec3,
    count: number,
    colorHex: number,
    colorEndHex: number,
    speedMin: number,
    speedMax: number,
    upMin: number,
    upMax: number,
    gravity: number,
    drag: number,
    scale: number,
    duration: number,
    endScaleMult = 0.12,
    spread = 0.42,
    fadeShrink = true,
  ): void {
    const blend = colorEndHex !== colorHex;
    for (let i = 0; i < count; i++) {
      const slot = this.particles[this.particleCursor];
      this.particleCursor = (this.particleCursor + 1) % PARTICLE_POOL_SIZE;
      const angle = Math.random() * Math.PI * 2;
      const spd = speedMin + Math.random() * (speedMax - speedMin);
      slot.active = true;
      slot.x = pos.x + (Math.random() - 0.5) * spread;
      slot.y = pos.y + Math.random() * 0.48;
      slot.z = pos.z + (Math.random() - 0.5) * spread;
      slot.vx = Math.cos(angle) * spd;
      slot.vy = upMin + Math.random() * (upMax - upMin);
      slot.vz = Math.sin(angle) * spd;
      slot.rx = Math.random() * Math.PI * 2;
      slot.ry = Math.random() * Math.PI * 2;
      slot.rz = Math.random() * Math.PI * 2;
      slot.rvx = (Math.random() - 0.5) * 14;
      slot.rvy = (Math.random() - 0.5) * 14;
      slot.rvz = (Math.random() - 0.5) * 14;
      slot.gravity = gravity;
      slot.drag = drag;
      slot.scale = scale * (0.72 + Math.random() * 0.62);
      slot.endScaleMult = endScaleMult;
      slot.age = 0;
      slot.duration = duration * (0.72 + Math.random() * 0.58);
      slot.colorHex = colorHex;
      slot.colorEndHex = colorEndHex;
      slot.blendColor = blend;
      slot.fadeShrink = fadeShrink;
    }
  }

  spawnEvents(events: readonly VfxEvent[]): void {
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      switch (ev.kind) {
        case 'shockwave': {
          const outer = ev.color || 0xf4b942;
          this.spawnDoubleImpact(ev.pos, ev.radius ?? 4.5, outer, 0xfff8d6, ev.duration ?? 0.4, 0.3);
          const n = ev.count ?? 10;
          this.emitParticles(ev.pos, Math.ceil(n * 0.6), 0xfff4c2, outer, 3.8, 9.2, 3.2, 7.8, 17, 1.4, 0.85, 0.38);
          this.emitParticles(ev.pos, Math.ceil(n * 0.5), 0x8e867c, 0x524c44, 2.8, 7.2, 4.2, 9.0, 24, 0.6, 0.95, 0.5);
          break;
        }
        case 'slam_ring': {
          const outer = ev.color || 0xff9f2e;
          this.spawnDoubleImpact(ev.pos, ev.radius ?? 5.5, outer, 0xffffff, ev.duration ?? 0.46, 0.38);
          const n = ev.count ?? 14;
          // Fiery redstone ember cubes + chunky stone debris voxels
          this.emitParticles(ev.pos, Math.ceil(n * 0.65), 0xfff0aa, outer, 4.5, 11.2, 4.2, 9.8, 21, 1.1, 1.05, 0.44);
          this.emitParticles(ev.pos, Math.ceil(n * 0.55), 0x767c8a, 0x3b3f4a, 3.4, 9.2, 5.2, 11.8, 26, 0.4, 1.18, 0.58);
          break;
        }
        case 'level_up': {
          const col = ev.color || 0xffe454;
          this.spawnDoubleImpact(ev.pos, ev.radius ?? 7.5, col, 0xffffff, ev.duration ?? 0.72, 0.42);
          this.spawnBeam({
            kind: 'telegraph_beam',
            pos: ev.pos,
            width: 1.65,
            length: 22,
            color: col,
            duration: 0.68,
          });
          // Rising gold & enchanted purple voxel sparkles
          this.emitParticles(ev.pos, 16, 0xffffff, col, 2.8, 7.4, 6.5, 14.5, 9, 0.8, 1.05, 0.78);
          this.emitParticles(ev.pos, 10, 0xf2caff, 0xb84dff, 1.8, 5.4, 5.2, 12.2, 6, 1.0, 0.84, 0.72);
          break;
        }
        case 'magnet_wave': {
          const col = ev.color || 0x45c8ff;
          this.spawnDoubleImpact(ev.pos, ev.radius ?? 14.0, col, 0xe0faff, ev.duration ?? 0.68, 0.75);
          this.emitParticles(ev.pos, 12, 0xffffff, col, 4.5, 10.5, 1.8, 5.2, 4, 2.4, 0.78, 0.48);
          break;
        }
        case 'portal_pulse': {
          const col = ev.color || 0xb84dff;
          this.spawnDoubleImpact(ev.pos, ev.radius ?? 7.5, col, 0xff8af4, ev.duration ?? 0.72, 0.58);
          // Enchanted purple-magenta voxel sparkle cubes
          this.emitParticles(ev.pos, 12, 0xf6d0ff, 0x8a2cff, 1.6, 5.0, 4.8, 10.8, 2.4, 0.9, 0.95, 0.68);
          break;
        }
        case 'slash':
          this.spawnSlash(ev);
          break;
        case 'lightning':
          this.spawnLightning(ev);
          break;
        case 'telegraph_ring':
          this.spawnTelegraphRing(ev.pos, ev.radius ?? 4.5, ev.color || 0xff2b3a, ev.duration ?? 1.0);
          break;
        case 'telegraph_beam':
          this.spawnBeam(ev);
          break;
        case 'dust': {
          const col = ev.color || 0xd4c8b2;
          const n = ev.count ?? 4;
          this.emitParticles(ev.pos, n, 0xf0e7d6, col, 1.1, 3.8, 1.1, 3.4, 2.6, 2.4, 0.84, 0.5, 0.22, 0.52, true);
          break;
        }
        case 'shatter': {
          // Crisp blue ceramic dungeon pot voxel shards
          const col = ev.color || 0x2d7ef7;
          const n = ev.count ?? 16;
          this.emitParticles(ev.pos, Math.ceil(n * 0.65), col, 0x1a3052, 3.8, 9.8, 5.5, 11.8, 24, 0.45, 1.12, 0.68, 0.28);
          this.emitParticles(ev.pos, Math.ceil(n * 0.35), 0xd8f0ff, col, 4.2, 10.5, 4.5, 9.8, 20, 0.9, 0.78, 0.45, 0.08);
          break;
        }
        case 'fire_burst': {
          // Fiery orange bursts + glowing crimson redstone embers
          const col = ev.color || 0xff6b2b;
          const n = ev.count ?? 14;
          this.emitParticles(ev.pos, Math.ceil(n * 0.55), 0xfff08a, col, 2.6, 8.2, 3.5, 9.2, 3.2, 1.8, 1.14, 0.46, 0.16);
          this.emitParticles(ev.pos, Math.ceil(n * 0.5), 0xff3b22, 0x6e1408, 1.8, 6.2, 2.8, 7.6, -1.2, 1.2, 1.0, 0.58, 0.24);
          break;
        }
        case 'heal': {
          // Rising green emerald voxel heal cubes
          const col = ev.color || 0x3eff84;
          const n = ev.count ?? 12;
          this.emitParticles(ev.pos, Math.ceil(n * 0.65), 0xc8ffda, col, 1.2, 3.8, 4.2, 8.8, -3.2, 1.3, 0.94, 0.72, 0.16, 0.62);
          this.emitParticles(ev.pos, Math.ceil(n * 0.35), 0xffffff, 0x1ee078, 0.8, 2.8, 5.2, 9.8, -4.0, 1.1, 0.68, 0.62, 0.08, 0.55);
          break;
        }
        case 'hit_spark': {
          const col = ev.color || 0xffe670;
          const n = ev.count ?? 6;
          this.emitParticles(ev.pos, n, 0xffffff, col, 3.2, 8.2, 2.2, 6.8, 14, 1.6, 0.74, 0.26, 0.08);
          break;
        }
        case 'coin_burst': {
          const col = ev.color || 0xffe45c;
          const n = ev.count ?? 10;
          this.emitParticles(ev.pos, Math.ceil(n * 0.7), 0xfff8bf, col, 3.0, 7.8, 5.2, 10.2, 22, 0.6, 0.9, 0.58, 0.18);
          this.emitParticles(ev.pos, Math.ceil(n * 0.3), 0xffffff, 0xffaa29, 2.5, 6.8, 4.0, 8.8, 18, 0.9, 0.66, 0.42, 0.08);
          break;
        }
      }
    }
  }

  syncHazards(hazards: readonly HazardZone[], time: number): void {
    let flameCount = 0;
    let frostCount = 0;
    let holyCount = 0;
    let pillarCount = 0;
    let shockCount = 0;

    for (let i = 0; i < hazards.length; i++) {
      const h = hazards[i];
      if (!h.alive) continue;
      const lifeRatio = Math.max(0, 1 - h.lifetime / Math.max(0.01, h.maxLifetime));
      const fade = Math.min(1, lifeRatio * 3.0);

      if (h.kind === 'flame_trail') {
        if (flameCount >= HAZARD_FLAME_CAP) continue;
        // Crisp stepped flickering stacked voxel flame cubes
        const flicker = 0.84 + Math.sin(time * 24 + h.id * 3.1) * 0.26;
        const r = Math.max(0.78, h.radius * 0.66) * fade;
        this._pos.set(h.pos.x, h.pos.y + 0.06, h.pos.z);
        this._euler.set(0, time * 2.4 + h.id * 1.3, 0);
        this._quat.setFromEuler(this._euler);
        this._scale.set(r, flicker * fade * 1.05, r);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.flamePool.setMatrixAt(flameCount, this._mat4);
        const blaze = 0.5 + 0.5 * Math.sin(time * 20 + h.id * 2.3);
        this._color.setHex(0xff5a1a).lerp(this._colorB.setHex(0xffd04a), blaze * 0.65);
        this.flamePool.setColorAt(flameCount, this._color);
        flameCount++;
      } else if (h.kind === 'frost_trail') {
        if (frostCount >= HAZARD_FROST_CAP) continue;
        // Faceted crystalline cyan ice cubes
        const shimmer = 0.5 + 0.5 * Math.sin(time * 8.5 + h.id * 2.7);
        const r = Math.max(0.82, h.radius * 0.78) * fade * (0.95 + shimmer * 0.07);
        this._pos.set(h.pos.x, h.pos.y + 0.06, h.pos.z);
        this._euler.set(0, h.id * 1.17 + time * 0.12, 0);
        this._quat.setFromEuler(this._euler);
        this._scale.set(r, (0.92 + shimmer * 0.28) * fade, r);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.frostPool.setMatrixAt(frostCount, this._mat4);
        this._color.setHex(0x88eeff).lerp(this._colorB.setHex(0xe4fcff), shimmer * 0.6);
        this.frostPool.setColorAt(frostCount, this._color);
        frostCount++;
      } else if (h.kind === 'holy_pool') {
        if (holyCount >= HAZARD_HOLY_CAP) continue;
        const r = Math.max(1.0, h.radius) * (0.94 + Math.sin(time * 8 + h.id) * 0.06);
        this._pos.set(h.pos.x, h.pos.y + 0.11, h.pos.z);
        this._euler.set(0, time * 0.45 + h.id, 0);
        this._quat.setFromEuler(this._euler);
        this._scale.set(r, 1, r);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.holyPool.setMatrixAt(holyCount, this._mat4);
        this._color.setHex(h.color || 0xffe97d);
        this.holyPool.setColorAt(holyCount, this._color);
        holyCount++;
      } else if (h.kind === 'sand_pillar') {
        if (pillarCount >= HAZARD_PILLAR_CAP) continue;
        const r = Math.max(0.8, h.radius * 0.85) * fade;
        this._pos.set(h.pos.x, h.pos.y, h.pos.z);
        this._euler.set(0, time * 9 + h.id, 0);
        this._quat.setFromEuler(this._euler);
        this._scale.set(r, 1.0 + Math.sin(time * 12 + h.id) * 0.12, r);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.pillarPool.setMatrixAt(pillarCount, this._mat4);
        this._color.setHex(h.color || 0xff9a33);
        this.pillarPool.setColorAt(pillarCount, this._color);
        pillarCount++;
      } else {
        if (shockCount >= HAZARD_SHOCK_CAP) continue;
        const r = Math.max(1.0, h.radius);
        this._pos.set(h.pos.x, h.pos.y + 0.25, h.pos.z);
        this._quat.identity();
        this._scale.set(r, 1, r);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.shockPool.setMatrixAt(shockCount, this._mat4);
        this._color.setHex(h.color || 0xff5a2b);
        this.shockPool.setColorAt(shockCount, this._color);
        shockCount++;
      }
    }

    this.flamePool.count = flameCount;
    this.flamePool.instanceMatrix.needsUpdate = true;
    if (this.flamePool.instanceColor) this.flamePool.instanceColor.needsUpdate = true;

    this.frostPool.count = frostCount;
    this.frostPool.instanceMatrix.needsUpdate = true;
    if (this.frostPool.instanceColor) this.frostPool.instanceColor.needsUpdate = true;

    this.holyPool.count = holyCount;
    this.holyPool.instanceMatrix.needsUpdate = true;
    if (this.holyPool.instanceColor) this.holyPool.instanceColor.needsUpdate = true;

    this.pillarPool.count = pillarCount;
    this.pillarPool.instanceMatrix.needsUpdate = true;
    if (this.pillarPool.instanceColor) this.pillarPool.instanceColor.needsUpdate = true;

    this.shockPool.count = shockCount;
    this.shockPool.instanceMatrix.needsUpdate = true;
    if (this.shockPool.instanceColor) this.shockPool.instanceColor.needsUpdate = true;
  }

  updateHolyAura(pos: Vec3, radius: number, active: boolean, time: number): void {
    this.holyAuraGroup.visible = active && radius > 0;
    if (!this.holyAuraGroup.visible) return;
    const pulse = 0.96 + Math.sin(time * 5.6) * 0.04;
    const r = radius * pulse;
    const glowWave = Math.sin(time * 4.4) * 0.5 + 0.5;
    this.holyAuraGroup.position.set(pos.x, pos.y + 0.16, pos.z);
    this.holyAuraGroup.scale.set(r, 1, r);
    this.auraDashMesh.rotation.y = time * 0.85;
    this.auraRuneMesh.rotation.y = -time * 1.15;
    this.auraGlintTex.offset.set(time * 0.24, time * 0.18);
    this.holyAuraOuterMat.opacity = 0.48 + glowWave * 0.22;
    this.holyAuraDashMat.opacity = 0.56 + Math.sin(time * 6.5) * 0.2;
    this.holyAuraRuneMat.opacity = 0.56 + Math.cos(time * 5.0) * 0.22;
    this.holyAuraInnerMat.opacity = 0.36 + glowWave * 0.18;
  }

  update(dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));

    for (let i = 0; i < this.rings.length; i++) {
      const r = this.rings[i];
      if (!r.active) continue;
      r.age += safeDt;
      if (r.age >= r.duration) {
        r.active = false;
        r.mesh.visible = false;
        continue;
      }
      const t = r.age / r.duration;
      const eased = r.isCore ? 1 - Math.pow(1 - t, 3) : 1 - (1 - t) * (1 - t);
      const s = r.startScale + (r.endScale - r.startScale) * eased;
      const yThick = r.isCore ? Math.max(0.18, 0.72 * (1 - t)) : Math.max(0.24, 1 - t * 0.65);
      r.mesh.scale.set(s, yThick, s);
      r.mat.opacity = r.baseOpacity * (r.isCore ? (1 - t) * (1 - t) : 1 - t);
    }

    for (let i = 0; i < this.telegraphRings.length; i++) {
      const tr = this.telegraphRings[i];
      if (!tr.active) continue;
      tr.age += safeDt;
      if (tr.age >= tr.duration) {
        tr.active = false;
        tr.group.visible = false;
        continue;
      }
      const t = tr.age / tr.duration;
      const pulse = 0.72 + Math.sin(t * 28) * 0.25;
      tr.fillDisc.scale.set(Math.max(0.05, t), Math.max(0.05, t), 1);
      tr.outerMat.opacity = pulse;
      tr.fillMat.opacity = 0.18 + t * 0.32;
    }

    for (let i = 0; i < this.beams.length; i++) {
      const b = this.beams[i];
      if (!b.active) continue;
      b.age += safeDt;
      if (b.age >= b.duration) {
        b.active = false;
        b.mesh.visible = false;
        continue;
      }
      const t = b.age / b.duration;
      const width = b.baseWidth * (1 - t * 0.55);
      b.mesh.scale.set(Math.max(0.1, width), b.length, Math.max(0.1, width));
      b.mat.opacity = 0.78 * (1 - t);
    }

    for (let i = 0; i < this.slashes.length; i++) {
      const s = this.slashes[i];
      if (!s.active) continue;
      s.age += safeDt;
      if (s.age >= s.duration) {
        s.active = false;
        s.group.visible = false;
        continue;
      }
      const t = s.age / s.duration;
      const snap = 1 - Math.pow(1 - t, 3);
      s.group.rotation.y = s.baseYaw - 0.72 + snap * 1.44;
      const sc = s.baseScale * (0.78 + snap * 0.48);
      s.group.scale.set(sc, 1 + (1 - t) * 0.25, sc);
      s.outerMat.opacity = 0.94 * (1 - t * t);
      s.coreMat.opacity = 1.0 * Math.pow(1 - t, 1.5);
    }

    for (let i = 0; i < this.bolts.length; i++) {
      const b = this.bolts[i];
      if (!b.active) continue;
      b.age += safeDt;
      if (b.age >= b.duration) {
        b.active = false;
        b.coreMesh.visible = false;
        b.haloMesh.visible = false;
        continue;
      }
      const t = b.age / b.duration;
      const crackle = 0.78 + Math.sin(b.age * 95) * 0.22;
      b.coreMat.opacity = Math.max(0, (1 - t) * crackle);
      b.haloMat.opacity = Math.max(0, 0.76 * (1 - t * t));
    }

    // Compact active voxel cube particle buffer with drag, 3-axis tumble, and color grading
    let visibleCount = 0;
    for (let i = 0; i < PARTICLE_POOL_SIZE; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += safeDt;
      if (p.age >= p.duration) {
        p.active = false;
        continue;
      }
      if (p.drag > 0) {
        const damp = Math.max(0, 1 - p.drag * safeDt);
        p.vx *= damp;
        p.vz *= damp;
      }
      p.vy -= p.gravity * safeDt;
      p.x += p.vx * safeDt;
      p.y += p.vy * safeDt;
      p.z += p.vz * safeDt;
      p.rx += p.rvx * safeDt;
      p.ry += p.rvy * safeDt;
      p.rz += p.rvz * safeDt;

      const t = p.age / p.duration;
      const sc = p.fadeShrink ? p.scale * (1 + (p.endScaleMult - 1) * t) : p.scale;
      this._pos.set(p.x, p.y, p.z);
      this._euler.set(p.rx, p.ry, p.rz);
      this._quat.setFromEuler(this._euler);
      this._scale.set(sc, sc, sc);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.particleMesh.setMatrixAt(visibleCount, this._mat4);
      this._color.setHex(p.colorHex);
      if (p.blendColor) {
        this._colorB.setHex(p.colorEndHex);
        this._color.lerp(this._colorB, t);
      }
      this.particleMesh.setColorAt(visibleCount, this._color);
      visibleCount++;
    }
    this.particleMesh.count = visibleCount;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    if (this.particleMesh.instanceColor) this.particleMesh.instanceColor.needsUpdate = true;
  }

  clear(): void {
    for (const r of this.rings) {
      r.active = false;
      r.mesh.visible = false;
    }
    for (const tr of this.telegraphRings) {
      tr.active = false;
      tr.group.visible = false;
    }
    for (const b of this.beams) {
      b.active = false;
      b.mesh.visible = false;
    }
    for (const s of this.slashes) {
      s.active = false;
      s.group.visible = false;
    }
    for (const b of this.bolts) {
      b.active = false;
      b.coreMesh.visible = false;
      b.haloMesh.visible = false;
    }
    for (const p of this.particles) {
      p.active = false;
    }
    this.particleMesh.count = 0;
    this.particleMesh.instanceMatrix.needsUpdate = true;
    this.flamePool.count = 0;
    this.frostPool.count = 0;
    this.holyPool.count = 0;
    this.pillarPool.count = 0;
    this.shockPool.count = 0;
    this.flamePool.instanceMatrix.needsUpdate = true;
    this.frostPool.instanceMatrix.needsUpdate = true;
    this.holyPool.instanceMatrix.needsUpdate = true;
    this.pillarPool.instanceMatrix.needsUpdate = true;
    this.shockPool.instanceMatrix.needsUpdate = true;
    this.holyAuraGroup.visible = false;
  }

  dispose(): void {
    this.clear();
    this.scene.remove(this.root);

    this.ringGeo.dispose();
    this.outerRingGeo.dispose();
    this.fillDiscGeo.dispose();
    this.beamGeo.dispose();
    this.slashGeo.dispose();
    this.slashCoreGeo.dispose();
    this.auraDashGeo.dispose();
    this.auraRuneGeo.dispose();
    this.auraGlowGeo.dispose();
    this.auraGlintTex.dispose();
    for (const r of this.rings) r.mat.dispose();
    for (const tr of this.telegraphRings) {
      tr.outerMat.dispose();
      tr.fillMat.dispose();
    }
    for (const b of this.beams) b.mat.dispose();
    for (const s of this.slashes) {
      s.outerMat.dispose();
      s.coreMat.dispose();
    }
    for (const b of this.bolts) {
      b.coreMesh.geometry.dispose();
      b.haloMesh.geometry.dispose();
      b.coreMat.dispose();
      b.haloMat.dispose();
    }
    this.particleMesh.geometry.dispose();
    (this.particleMesh.material as THREE.Material).dispose();
    for (const mesh of [
      this.flamePool,
      this.frostPool,
      this.holyPool,
      this.pillarPool,
      this.shockPool,
    ]) {
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    this.holyAuraOuterMat.dispose();
    this.holyAuraDashMat.dispose();
    this.holyAuraRuneMat.dispose();
    this.holyAuraInnerMat.dispose();
  }
}
