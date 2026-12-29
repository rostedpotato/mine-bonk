import * as THREE from 'three';
import { RNG } from '../core/RNG';
import { CHARACTER_MAP } from '../data/characters';
import type {
  BiomeConfig,
  BossId,
  CharacterId,
  InteractableEntity,
  Vec3,
} from '../types';
import { cloneTiledTexture, getVoxelTextures } from './VoxelTextures';

/**
 * Structural terrain contract so the 3D renderer stays decoupled from the
 * terrain physics implementation module.
 */
export interface TerrainLike {
  sampleHeight(x: number, z: number): number;
  sampleNormal?(x: number, z: number, out?: Vec3): Vec3;
  arenaRadius: number;
  wallStartRadius: number;
}

export interface CharacterRig {
  group: THREE.Group;
  body: THREE.Group;
  weaponPivot: THREE.Group;
  skateboard?: THREE.Group;
  leftLeg?: THREE.Mesh;
  rightLeg?: THREE.Mesh;
  capeOrTail?: THREE.Object3D;
  head?: THREE.Object3D;
  leftArm?: THREE.Object3D;
  rightArm?: THREE.Object3D;
  shield?: THREE.Object3D;
  plume?: THREE.Object3D;
  earLeft?: THREE.Object3D;
  earRight?: THREE.Object3D;
  staffOrb?: THREE.Object3D;
  staffOrbMat?: THREE.MeshStandardMaterial;
  staffFlameTip?: THREE.Object3D;
  boardWheels?: THREE.Object3D[];
  boardUnderglow?: THREE.Group;
  boardUnderglowMat?: THREE.MeshBasicMaterial;
  boomerang?: THREE.Object3D;
  revolverCylinder?: THREE.Object3D;
  visorEye?: THREE.Object3D;
  aegisCore?: THREE.Object3D;
  headbandLeft?: THREE.Object3D;
  headbandRight?: THREE.Object3D;
  katanaAura?: THREE.Object3D;
}

export interface BossRig {
  group: THREE.Group;
  body: THREE.Group;
  weaponPivot: THREE.Group;
  halo?: THREE.Group;
  head?: THREE.Object3D;
  leftLeg?: THREE.Object3D;
  rightLeg?: THREE.Object3D;
  leftArm?: THREE.Object3D;
  rightArm?: THREE.Object3D;
  cape?: THREE.Object3D;
  enrageAura?: THREE.Group;
  enrageAuraMats?: THREE.MeshBasicMaterial[];
  staffOrb?: THREE.Object3D;
  chestCore?: THREE.Object3D;
  orbShard?: THREE.Object3D;
}

export interface PropSwayPlacement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  phase: number;
}

export interface PropSwayLayer {
  mesh: THREE.InstancedMesh;
  placements: PropSwayPlacement[];
  localOffsetY: number;
  swayAmp: number;
  shiftAmp: number;
  freq: number;
}

export interface PropPulseMaterial {
  material: THREE.MeshStandardMaterial;
  baseIntensity: number;
  pulseAmp: number;
  speed: number;
  phaseOffset: number;
}

/**
 * Clones a shared voxel texture with independent tiling and tags it so
 * ThreeRenderer.disposeObjectTree disposes ONLY owned clones and never
 * disposes the shared singleton from getVoxelTextures().
 */
function ownedTiledTexture(
  base: THREE.Texture,
  repeatX: number,
  repeatY: number,
): THREE.Texture {
  const clone = cloneTiledTexture(base, repeatX, repeatY);
  clone.userData.__ownedVoxelClone = true;
  return clone;
}

function voxelMat(
  color: number,
  options: {
    map?: THREE.Texture;
    emissiveMap?: THREE.Texture;
    roughness?: number;
    metalness?: number;
    emissive?: number;
    emissiveIntensity?: number;
    transparent?: boolean;
    opacity?: number;
    side?: THREE.Side;
    depthWrite?: boolean;
  } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    map: options.map ?? null,
    emissiveMap: options.emissiveMap ?? null,
    flatShading: true,
    roughness: options.roughness ?? 0.82,
    metalness: options.metalness ?? 0.06,
    emissive: options.emissive ?? 0x000000,
    emissiveIntensity: options.emissiveIntensity ?? 0,
    transparent: options.transparent ?? false,
    opacity: options.opacity ?? 1,
    side: options.side ?? THREE.FrontSide,
    depthWrite: options.depthWrite ?? true,
  });
}

/**
 * Builds a BoxGeometry whose per-face UVs are scaled to world block units (`tileSize`)
 * so RepeatWrapping pixel-art textures stay crisp, square, and unstretched on every face.
 */
function makeVoxelBox(
  w: number,
  h: number,
  d: number,
  tileSize = 1,
): THREE.BoxGeometry {
  const geo = new THREE.BoxGeometry(w, h, d);
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined;
  if (uv && uv.count === 24 && tileSize > 0) {
    const faceScales: readonly (readonly [number, number])[] = [
      [d / tileSize, h / tileSize], // +X
      [d / tileSize, h / tileSize], // -X
      [w / tileSize, d / tileSize], // +Y
      [w / tileSize, d / tileSize], // -Y
      [w / tileSize, h / tileSize], // +Z
      [w / tileSize, h / tileSize], // -Z
    ];
    for (let f = 0; f < 6; f++) {
      const [su, sv] = faceScales[f];
      const base = f * 4;
      for (let k = 0; k < 4; k++) {
        uv.setXY(base + k, uv.getX(base + k) * su, uv.getY(base + k) * sv);
      }
    }
    uv.needsUpdate = true;
  }
  return geo;
}

/**
 * Returns a 6-face BoxGeometry material array placing `frontMat` on +Z (face index 4)
 * and `sideMat` on the remaining 5 faces.
 */
function makeFrontFaceMaterials(
  frontMat: THREE.MeshStandardMaterial,
  sideMat: THREE.MeshStandardMaterial,
): THREE.MeshStandardMaterial[] {
  return [sideMat, sideMat, sideMat, sideMat, frontMat, sideMat];
}

/**
 * Builds a crisp square Minecraft-style pixel frame (4 thin rectangular bars)
 * centered in the XY plane for glowing runic halos and portal rings.
 */
function makeSquarePixelFrame(
  size: number,
  thickness: number,
  depth: number,
  mat: THREE.Material,
): THREE.Group {
  const frame = new THREE.Group();
  const half = size * 0.5;
  const hGeo = new THREE.BoxGeometry(size + thickness, thickness, depth);
  const vGeo = new THREE.BoxGeometry(thickness, size - thickness, depth);

  const top = new THREE.Mesh(hGeo, mat);
  top.position.y = half;
  const bot = new THREE.Mesh(hGeo, mat);
  bot.position.y = -half;
  const left = new THREE.Mesh(vGeo, mat);
  left.position.x = -half;
  const right = new THREE.Mesh(vGeo, mat);
  right.position.x = half;

  frame.add(top, bot, left, right);
  return frame;
}

function enableShadows(obj: THREE.Object3D, cast = true, receive = false): void {
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = cast;
      child.receiveShadow = receive;
    }
  });
}

function hash2D(ix: number, iz: number): number {
  const n = Math.sin(ix * 127.1 + iz * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

/**
 * Merges multiple simple BufferGeometries into a single non-indexed flat-shaded
 * BufferGeometry preserving position, normal, AND uv so textured multi-part
 * instanced voxel props render in 1 draw call.
 */
function mergeSimpleGeometries(geometries: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  let totalVerts = 0;

  for (let i = 0; i < geometries.length; i++) {
    const src = geometries[i];
    const ni = src.index ? src.toNonIndexed() : src.clone();
    ni.computeVertexNormals();
    const pos = ni.attributes.position as THREE.BufferAttribute;
    totalVerts += pos.count;
    parts.push(ni);
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  let offset = 0;

  for (let i = 0; i < parts.length; i++) {
    const pos = parts[i].attributes.position as THREE.BufferAttribute;
    const norm = parts[i].attributes.normal as THREE.BufferAttribute;
    const uv = parts[i].attributes.uv as THREE.BufferAttribute | undefined;
    positions.set(pos.array as Float32Array, offset * 3);
    normals.set(norm.array as Float32Array, offset * 3);
    if (uv) {
      uvs.set(uv.array as Float32Array, offset * 2);
    }
    offset += pos.count;
    parts[i].dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

// ---------------------------------------------------------------------------
// 6 Blocky Minecraft Dungeons Heroes (local +Z forward, feet rest at y = 0)
// Crisp ~0.60 cube heads, boxy torsos, hip-pivoted legs, shoulder-pivoted
// leftArm & rightArm with weaponPivot attached neatly inside rightArm!
// ---------------------------------------------------------------------------

function makeHipPivotedLeg(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  hipX: number,
  hipY: number,
  hipZ = 0,
): THREE.Mesh {
  const geo = makeVoxelBox(w, h, d, 0.55);
  geo.translate(0, -h * 0.5, 0);
  const leg = new THREE.Mesh(geo, mat);
  leg.position.set(hipX, hipY, hipZ);
  return leg;
}

function buildSirBonk(): CharacterRig {
  const cfg = CHARACTER_MAP.sir_bonk.visual;
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const steelMat = voxelMat(cfg.primaryColor, {
    map: tex.ironArmor,
    roughness: 0.44,
    metalness: 0.46,
  });
  const darkSteelMat = voxelMat(0x505d6e, {
    map: tex.ironArmor,
    roughness: 0.52,
    metalness: 0.48,
  });
  const blueMat = voxelMat(cfg.secondaryColor, { roughness: 0.78, metalness: 0.08 });
  const goldMat = voxelMat(cfg.accentColor, {
    map: tex.goldTrim,
    roughness: 0.34,
    metalness: 0.65,
  });
  const woodMat = voxelMat(0x9a6b3e, { map: tex.oakBark, roughness: 0.88, metalness: 0.02 });
  const crateWoodMat = voxelMat(0xc48c52, { map: tex.dungeonWood, roughness: 0.8, metalness: 0.05 });
  const visorMat = voxelMat(0x161b24, { roughness: 0.6, metalness: 0.2 });
  const plumeMat = voxelMat(0xe03a3a, { roughness: 0.68 });
  const eyeGlowMat = new THREE.MeshBasicMaterial({ color: 0xffe46b });

  // Hip-pivoted blocky armored boots/legs (y = 0..0.58)
  const leftLeg = makeHipPivotedLeg(0.26, 0.58, 0.28, darkSteelMat, -0.15, 0.58);
  const rightLeg = makeHipPivotedLeg(0.26, 0.58, 0.28, darkSteelMat, 0.15, 0.58);
  const bootTrimGeo = new THREE.BoxGeometry(0.29, 0.1, 0.31);
  const lBootTrim = new THREE.Mesh(bootTrimGeo, goldMat);
  lBootTrim.position.set(0, -0.34, 0);
  leftLeg.add(lBootTrim);
  const rBootTrim = new THREE.Mesh(bootTrimGeo, goldMat);
  rBootTrim.position.set(0, -0.34, 0);
  rightLeg.add(rBootTrim);
  body.add(leftLeg, rightLeg);

  // Boxy knight torso + royal blue tabard + gold belt
  const torso = new THREE.Mesh(makeVoxelBox(0.62, 0.72, 0.38, 0.6), steelMat);
  torso.position.set(0, 0.94, 0);
  const tabard = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.66, 0.42), blueMat);
  tabard.position.set(0, 0.91, 0.01);
  const chestCross = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.44), goldMat);
  chestCross.position.set(0, 1.0, 0.01);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.12, 0.42), goldMat);
  belt.position.set(0, 0.64, 0);
  body.add(torso, tabard, chestCross, belt);

  // Blocky knight cape pivoted at shoulders
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 1.24, -0.2);
  const capeMain = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.76, 0.07), blueMat);
  capeMain.position.set(0, -0.36, -0.05);
  capeMain.rotation.x = 0.18;
  const capeTrim = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.1, 0.08), goldMat);
  capeTrim.position.set(0, -0.71, -0.11);
  capeTrim.rotation.x = 0.18;
  capePivot.add(capeMain, capeTrim);
  body.add(capePivot);

  // Blocky Minecraft Dungeons Bucket Iron Helm (~0.60 cube, neck-pivoted at y = 1.30)
  const head = new THREE.Group();
  head.position.set(0, 1.3, 0);
  const helmCube = new THREE.Mesh(makeVoxelBox(0.6, 0.6, 0.6, 0.6), steelMat);
  helmCube.position.set(0, 0.3, 0);
  const helmCrown = new THREE.Mesh(makeVoxelBox(0.65, 0.1, 0.65, 0.5), goldMat);
  helmCrown.position.set(0, 0.58, 0);
  const helmChin = new THREE.Mesh(new THREE.BoxGeometry(0.63, 0.1, 0.63), darkSteelMat);
  helmChin.position.set(0, 0.06, 0);
  const visorSlit = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.14, 0.08), visorMat);
  visorSlit.position.set(0, 0.32, 0.29);
  const noseGuard = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.08), goldMat);
  noseGuard.position.set(0, 0.28, 0.31);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.04), eyeGlowMat);
  eyeL.position.set(-0.14, 0.32, 0.325);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.04), eyeGlowMat);
  eyeR.position.set(0.14, 0.32, 0.325);

  // Stepped blocky red knight plume
  const plumePivot = new THREE.Group();
  plumePivot.position.set(0, 0.62, 0);
  const plumeBase = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.26), goldMat);
  plumeBase.position.set(0, 0.05, 0);
  const plumeCrest = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.22, 0.36), plumeMat);
  plumeCrest.position.set(0, 0.2, -0.04);
  const plumeTail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.26), plumeMat);
  plumeTail.position.set(0, 0.14, -0.26);
  plumePivot.add(plumeBase, plumeCrest, plumeTail);

  head.add(helmCube, helmCrown, helmChin, visorSlit, noseGuard, eyeL, eyeR, plumePivot);
  body.add(head);

  // Independently shoulder-pivoted blocky leftArm + blocky knight crest shield
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.44, 1.24, 0);
  const lPauldron = new THREE.Mesh(makeVoxelBox(0.32, 0.24, 0.32, 0.5), steelMat);
  lPauldron.position.set(0, -0.04, 0);
  const lPauldronTrim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.34), goldMat);
  lPauldronTrim.position.set(0, -0.14, 0);
  const lLimb = new THREE.Mesh(makeVoxelBox(0.24, 0.56, 0.24, 0.5), steelMat);
  lLimb.position.set(0, -0.32, 0);
  const lGauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.26), darkSteelMat);
  lGauntlet.position.set(0, -0.54, 0);

  const shieldGroup = new THREE.Group();
  shieldGroup.position.set(-0.15, -0.4, 0.18);
  shieldGroup.rotation.y = -0.35;
  const shieldRim = new THREE.Mesh(makeVoxelBox(0.56, 0.66, 0.1, 0.5), goldMat);
  const shieldFace = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.54, 0.12), blueMat);
  const shieldLower = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.14, 0.11), goldMat);
  shieldLower.position.y = -0.34;
  const shieldBoss = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), goldMat);
  shieldBoss.position.z = 0.04;
  shieldGroup.add(shieldRim, shieldFace, shieldLower, shieldBoss);

  leftArm.add(lPauldron, lPauldronTrim, lLimb, lGauntlet, shieldGroup);
  body.add(leftArm);

  // Independently shoulder-pivoted blocky rightArm + weaponPivot holding blocky Bonk Hammer
  const rightArm = new THREE.Group();
  rightArm.position.set(0.44, 1.24, 0);
  const rPauldron = new THREE.Mesh(makeVoxelBox(0.32, 0.24, 0.32, 0.5), steelMat);
  rPauldron.position.set(0, -0.04, 0);
  const rPauldronTrim = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.06, 0.34), goldMat);
  rPauldronTrim.position.set(0, -0.14, 0);
  const rLimb = new THREE.Mesh(makeVoxelBox(0.24, 0.56, 0.24, 0.5), steelMat);
  rLimb.position.set(0, -0.32, 0);
  const rGauntlet = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.16, 0.26), darkSteelMat);
  rGauntlet.position.set(0, -0.54, 0);

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0, -0.5, 0.1);
  const handle = new THREE.Mesh(makeVoxelBox(0.12, 1.38, 0.12, 0.6), woodMat);
  handle.position.set(0, 0.34, 0.44);
  handle.rotation.x = 0.85;
  const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.16), goldMat);
  pommel.position.set(0, -0.1, -0.06);

  const malletGroup = new THREE.Group();
  malletGroup.position.set(0, 0.78, 0.94);
  malletGroup.rotation.x = 0.85;
  const malletCore = new THREE.Mesh(makeVoxelBox(0.58, 0.58, 0.86, 0.6), crateWoodMat);
  const bandA = new THREE.Mesh(makeVoxelBox(0.64, 0.64, 0.16, 0.5), darkSteelMat);
  bandA.position.z = 0.27;
  const bandB = new THREE.Mesh(makeVoxelBox(0.64, 0.64, 0.16, 0.5), darkSteelMat);
  bandB.position.z = -0.27;
  const capA = new THREE.Mesh(makeVoxelBox(0.46, 0.46, 0.1, 0.5), goldMat);
  capA.position.z = 0.45;
  const capB = new THREE.Mesh(makeVoxelBox(0.46, 0.46, 0.1, 0.5), goldMat);
  capB.position.z = -0.45;
  malletGroup.add(malletCore, bandA, bandB, capA, capB);
  weaponPivot.add(handle, pommel, malletGroup);

  rightArm.add(rPauldron, rPauldronTrim, rLimb, rGauntlet, weaponPivot);
  body.add(rightArm);

  enableShadows(group, true, false);
  return {
    group,
    body,
    weaponPivot,
    leftLeg,
    rightLeg,
    capeOrTail: capePivot,
    head,
    leftArm,
    rightArm,
    shield: shieldGroup,
    plume: plumePivot,
  };
}

function buildFoxy(): CharacterRig {
  const cfg = CHARACTER_MAP.foxy.visual;
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const furMat = voxelMat(cfg.primaryColor, { roughness: 0.84, metalness: 0.02 });
  const creamMat = voxelMat(cfg.secondaryColor, { roughness: 0.88, metalness: 0.02 });
  const darkMat = voxelMat(cfg.accentColor, { roughness: 0.82, metalness: 0.05 });
  const scarfMat = voxelMat(0x22d1a8, { roughness: 0.72, metalness: 0.04 });
  const woodMat = voxelMat(0x8a5832, { map: tex.oakBark, roughness: 0.88, metalness: 0.02 });
  const goldMat = voxelMat(0xf5c84c, { map: tex.goldTrim, roughness: 0.34, metalness: 0.62 });
  const fireMat = voxelMat(0xff6b2b, {
    emissive: 0xff4d12,
    emissiveIntensity: 1.55,
    roughness: 0.2,
  });
  const flameTipMat = voxelMat(0xffe066, {
    emissive: 0xffc83b,
    emissiveIntensity: 1.85,
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0x1c120e });
  const glintMat = new THREE.MeshBasicMaterial({ color: 0xfff7dc });

  // Hip-pivoted blocky agile fox legs + dark paw boots
  const leftLeg = makeHipPivotedLeg(0.24, 0.56, 0.24, furMat, -0.14, 0.56);
  const rightLeg = makeHipPivotedLeg(0.24, 0.56, 0.24, furMat, 0.14, 0.56);
  const pawGeo = new THREE.BoxGeometry(0.255, 0.22, 0.27);
  const lPaw = new THREE.Mesh(pawGeo, darkMat);
  lPaw.position.set(0, -0.45, 0.01);
  leftLeg.add(lPaw);
  const rPaw = new THREE.Mesh(pawGeo, darkMat);
  rPaw.position.set(0, -0.45, 0.01);
  rightLeg.add(rPaw);
  body.add(leftLeg, rightLeg);

  // Boxy fox ranger torso + cream fur front + leather belt + blocky teal scarf
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.7, 0.34), furMat);
  torso.position.set(0, 0.91, 0);
  const chestFur = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.52, 0.37), creamMat);
  chestFur.position.set(0, 0.94, 0.01);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.11, 0.38), darkMat);
  belt.position.set(0, 0.64, 0);
  const beltBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.13, 0.4), goldMat);
  beltBuckle.position.set(0, 0.64, 0.01);
  const scarfCollar = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.15, 0.44), scarfMat);
  scarfCollar.position.set(0, 1.24, 0.01);
  const scarfTail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.08), scarfMat);
  scarfTail.position.set(0.14, 1.04, -0.22);
  scarfTail.rotation.x = 0.32;
  body.add(torso, chestFur, belt, beltBuckle, scarfCollar, scarfTail);

  // Blocky Minecraft Fox Head (~0.60 cube) + blocky snout + stepped voxel ears
  const head = new THREE.Group();
  head.position.set(0, 1.28, 0.02);
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.58, 0.58), furMat);
  skull.position.set(0, 0.29, 0);
  const cheekL = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.14), creamMat);
  cheekL.position.set(-0.24, 0.13, 0.25);
  const cheekR = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.14), creamMat);
  cheekR.position.set(0.24, 0.13, 0.25);
  const snoutTop = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.12, 0.26), furMat);
  snoutTop.position.set(0, 0.2, 0.38);
  const snoutJaw = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.12, 0.24), creamMat);
  snoutJaw.position.set(0, 0.1, 0.36);
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 0.08), darkMat);
  nose.position.set(0, 0.21, 0.52);

  // Crisp pixel eyes
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.04), eyeMat);
  eyeL.position.set(-0.16, 0.31, 0.295);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.11, 0.04), eyeMat);
  eyeR.position.set(0.16, 0.31, 0.295);
  const glintL = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.05), glintMat);
  glintL.position.set(-0.14, 0.34, 0.3);
  const glintR = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.045, 0.05), glintMat);
  glintR.position.set(0.18, 0.34, 0.3);

  // Stepped blocky fox ears pivoted at skull top corners
  const buildFoxEar = (side: -1 | 1): THREE.Group => {
    const ear = new THREE.Group();
    ear.position.set(side * 0.2, 0.56, 0.02);
    ear.rotation.z = -side * 0.12;
    const base = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.14), furMat);
    base.position.set(0, 0.1, 0);
    const inner = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.06), creamMat);
    inner.position.set(0, 0.1, 0.06);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.12), darkMat);
    tip.position.set(0, 0.26, 0);
    ear.add(base, inner, tip);
    return ear;
  };
  const earLeft = buildFoxEar(-1);
  const earRight = buildFoxEar(1);

  head.add(skull, cheekL, cheekR, snoutTop, snoutJaw, nose, eyeL, eyeR, glintL, glintR, earLeft, earRight);
  body.add(head);

  // Fluffy stepped blocky multi-voxel fox tail (capeOrTail)
  const tailPivot = new THREE.Group();
  tailPivot.position.set(0, 0.64, -0.18);
  const tailBase = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.26, 0.36), furMat);
  tailBase.position.set(0, 0.04, -0.18);
  const tailMid = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.32, 0.38), furMat);
  tailMid.position.set(0, 0.12, -0.46);
  const tailTip = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.24, 0.32), creamMat);
  tailTip.position.set(0, 0.18, -0.74);
  tailPivot.add(tailBase, tailMid, tailTip);
  body.add(tailPivot);

  // Independently pivoted blocky leftArm
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.4, 1.2, 0);
  const lLimb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 0.22), furMat);
  lLimb.position.set(0, -0.28, 0);
  const lCuff = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.24), darkMat);
  lCuff.position.set(0, -0.5, 0);
  leftArm.add(lLimb, lCuff);
  body.add(leftArm);

  // Independently pivoted blocky rightArm + weaponPivot holding voxel Ember Firestaff
  const rightArm = new THREE.Group();
  rightArm.position.set(0.4, 1.2, 0);
  const rLimb = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.56, 0.22), furMat);
  rLimb.position.set(0, -0.28, 0);
  const rCuff = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.16, 0.24), darkMat);
  rCuff.position.set(0, -0.5, 0);

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0, -0.48, 0.1);
  const shaft = new THREE.Mesh(makeVoxelBox(0.11, 1.62, 0.11, 0.6), woodMat);
  shaft.position.set(0, 0.24, 0.38);
  shaft.rotation.x = 0.72;

  const cradleBase = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.32), goldMat);
  cradleBase.position.set(0, 0.84, 0.88);
  cradleBase.rotation.x = 0.72;
  const prongL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.08), goldMat);
  prongL.position.set(-0.14, 0.96, 0.96);
  const prongR = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.26, 0.08), goldMat);
  prongR.position.set(0.14, 0.96, 0.96);

  // Glowing spinning voxel Fire Cube orb
  const fireCube = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.28, 0.28), fireMat);
  fireCube.position.set(0, 1.02, 0.98);
  const fireAura = new THREE.Mesh(
    new THREE.BoxGeometry(0.42, 0.42, 0.42),
    new THREE.MeshBasicMaterial({
      color: 0xff8c36,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  fireCube.add(fireAura);
  const fireFlameTip = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 0.14), flameTipMat);
  fireFlameTip.position.set(0, 1.32, 1.04);

  weaponPivot.add(shaft, cradleBase, prongL, prongR, fireCube, fireFlameTip);
  rightArm.add(rLimb, rCuff, weaponPivot);
  body.add(rightArm);

  enableShadows(group, true, false);
  fireAura.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    leftLeg,
    rightLeg,
    capeOrTail: tailPivot,
    head,
    leftArm,
    rightArm,
    earLeft,
    earRight,
    staffOrb: fireCube,
    staffOrbMat: fireMat,
    staffFlameTip: fireFlameTip,
  };
}

function buildSkelly(): CharacterRig {
  const cfg = CHARACTER_MAP.skelly.visual;
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const boneMat = voxelMat(cfg.primaryColor, { roughness: 0.72, metalness: 0.05 });
  const skullFrontMat = voxelMat(0xffffff, {
    map: tex.skeletonFace,
    roughness: 0.72,
    metalness: 0.04,
  });
  const darkMat = voxelMat(cfg.secondaryColor, { roughness: 0.6, metalness: 0.22 });
  const cyanNeonMat = voxelMat(0x36f5d8, {
    emissive: 0x1ee6c7,
    emissiveIntensity: 1.15,
    roughness: 0.28,
  });
  const magentaNeonMat = voxelMat(0xff38b8, {
    emissive: 0xff22a8,
    emissiveIntensity: 1.2,
    roughness: 0.28,
  });
  const lensMat = voxelMat(0x0d111c, { roughness: 0.16, metalness: 0.85 });

  // Chunky Neon Voxel Skateboard (wheels touch y = 0, deck at y = 0.16)
  const skateboard = new THREE.Group();
  skateboard.position.set(0, 0.16, 0);

  const deckCore = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.08, 1.48), cyanNeonMat);
  const deckTrim = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.05, 1.32), magentaNeonMat);
  deckTrim.position.y = -0.03;
  const deckGrip = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.02, 1.3), darkMat);
  deckGrip.position.y = 0.045;
  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 0.26), cyanNeonMat);
  nose.position.set(0, 0.05, 0.82);
  nose.rotation.x = -0.32;
  const tailKick = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.08, 0.26), cyanNeonMat);
  tailKick.position.set(0, 0.05, -0.82);
  tailKick.rotation.x = 0.32;

  // Blocky spinning voxel wheels
  const wheelBoxGeo = new THREE.BoxGeometry(0.12, 0.18, 0.18);
  const wheelHubGeo = new THREE.BoxGeometry(0.14, 0.09, 0.09);
  const wheelCoords: [number, number][] = [
    [-0.26, 0.48],
    [0.26, 0.48],
    [-0.26, -0.48],
    [0.26, -0.48],
  ];
  const boardWheels: THREE.Object3D[] = [];
  for (const [wx, wz] of wheelCoords) {
    const wheelPivot = new THREE.Group();
    wheelPivot.position.set(wx, -0.07, wz);
    const wheel = new THREE.Mesh(wheelBoxGeo, darkMat);
    const hub = new THREE.Mesh(wheelHubGeo, magentaNeonMat);
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.145, 0.16, 0.04), cyanNeonMat);
    wheelPivot.add(wheel, hub, spoke);
    skateboard.add(wheelPivot);
    boardWheels.push(wheelPivot);
  }
  const truckGeo = new THREE.BoxGeometry(0.48, 0.07, 0.1);
  const frontTruck = new THREE.Mesh(truckGeo, darkMat);
  frontTruck.position.set(0, -0.06, 0.48);
  const backTruck = new THREE.Mesh(truckGeo, darkMat);
  backTruck.position.set(0, -0.06, -0.48);

  // Neon voxel underglow aura
  const boardUnderglow = new THREE.Group();
  const boardUnderglowMat = new THREE.MeshBasicMaterial({
    color: 0x36f5d8,
    transparent: true,
    opacity: 0.44,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const outerGlowPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.18, 2.08), boardUnderglowMat);
  outerGlowPlane.rotation.x = -Math.PI / 2;
  outerGlowPlane.position.y = -0.13;
  const innerGlowMat = new THREE.MeshBasicMaterial({
    color: 0xff38b8,
    transparent: true,
    opacity: 0.34,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const innerGlowPlane = new THREE.Mesh(new THREE.PlaneGeometry(0.68, 1.56), innerGlowMat);
  innerGlowPlane.rotation.x = -Math.PI / 2;
  innerGlowPlane.position.y = -0.125;
  const underRailL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 1.32), cyanNeonMat);
  underRailL.position.set(-0.28, -0.05, 0);
  const underRailR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.04, 1.32), magentaNeonMat);
  underRailR.position.set(0.28, -0.05, 0);
  boardUnderglow.add(outerGlowPlane, innerGlowPlane, underRailL, underRailR);

  skateboard.add(deckCore, deckTrim, deckGrip, nose, tailKick, frontTruck, backTruck, boardUnderglow);
  group.add(skateboard);

  // Blocky skeleton legs in skater stance atop the board (hips at y = 0.76)
  const leftLeg = makeHipPivotedLeg(0.16, 0.56, 0.16, boneMat, -0.14, 0.76, 0.22);
  leftLeg.rotation.x = -0.14;
  const rightLeg = makeHipPivotedLeg(0.16, 0.56, 0.16, boneMat, 0.14, 0.76, -0.22);
  rightLeg.rotation.x = 0.14;
  const shoeGeo = new THREE.BoxGeometry(0.22, 0.14, 0.3);
  const leftShoe = new THREE.Mesh(shoeGeo, magentaNeonMat);
  leftShoe.position.set(0, -0.49, 0.04);
  leftLeg.add(leftShoe);
  const rightShoe = new THREE.Mesh(shoeGeo, cyanNeonMat);
  rightShoe.position.set(0, -0.49, 0.04);
  rightLeg.add(rightShoe);
  body.add(leftLeg, rightLeg);

  // Blocky Minecraft skeleton pelvis, spine & square ribcage slats
  const pelvis = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.14, 0.28), boneMat);
  pelvis.position.set(0, 0.82, 0);
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.62, 0.16), boneMat);
  spine.position.set(0, 1.12, -0.02);
  const clavicle = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.11, 0.24), boneMat);
  clavicle.position.set(0, 1.38, 0);
  body.add(pelvis, spine, clavicle);

  for (let i = 0; i < 3; i++) {
    const ry = 0.98 + i * 0.14;
    const ribFront = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.07, 0.07), boneMat);
    ribFront.position.set(0, ry, 0.12);
    const ribL = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.28), boneMat);
    ribL.position.set(-0.22, ry, 0);
    const ribR = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.28), boneMat);
    ribR.position.set(0.22, ry, 0);
    body.add(ribFront, ribL, ribR);
  }

  // Blocky skater neon scarf tail
  const scarfPivot = new THREE.Group();
  scarfPivot.position.set(0, 1.44, -0.14);
  const collar = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.12, 0.38), magentaNeonMat);
  collar.position.set(0, 0, 0.14);
  const tailRibbon = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.5, 0.06), magentaNeonMat);
  tailRibbon.position.set(0, -0.18, -0.2);
  tailRibbon.rotation.x = 0.65;
  scarfPivot.add(collar, tailRibbon);
  body.add(scarfPivot);

  // Crisp pixel-textured Skeleton Skull (~0.58 cube) + blocky skater helmet + pixel shades
  const head = new THREE.Group();
  head.position.set(0, 1.44, 0.02);
  const skull = new THREE.Mesh(
    new THREE.BoxGeometry(0.58, 0.58, 0.58),
    makeFrontFaceMaterials(skullFrontMat, boneMat),
  );
  skull.position.set(0, 0.29, 0);

  // Blocky skater helmet with magenta racing stripe
  const helmTop = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.22, 0.64), darkMat);
  helmTop.position.set(0, 0.54, -0.01);
  const helmBack = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.32, 0.2), darkMat);
  helmBack.position.set(0, 0.36, -0.24);
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.26, 0.68), magentaNeonMat);
  stripe.position.set(0, 0.55, -0.01);

  // Chunky pixel neon sunglasses
  const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.06), cyanNeonMat);
  frameL.position.set(-0.14, 0.31, 0.31);
  const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.06), cyanNeonMat);
  frameR.position.set(0.14, 0.31, 0.31);
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.05, 0.06), cyanNeonMat);
  bridge.position.set(0, 0.34, 0.31);
  const lensL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.07), lensMat);
  lensL.position.set(-0.14, 0.31, 0.315);
  const lensR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.09, 0.07), lensMat);
  lensR.position.set(0.14, 0.31, 0.315);
  head.add(skull, helmTop, helmBack, stripe, frameL, frameR, bridge, lensL, lensR);
  body.add(head);

  // Shoulder-pivoted blocky bone leftArm for skater balance
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.38, 1.38, 0);
  const lBoneArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.14), boneMat);
  lBoneArm.position.set(0, -0.28, 0);
  const lWrist = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.17), cyanNeonMat);
  lWrist.position.set(0, -0.46, 0);
  leftArm.add(lBoneArm, lWrist);
  leftArm.rotation.z = 0.82;
  body.add(leftArm);

  // Shoulder-pivoted blocky bone rightArm + weaponPivot holding blocky Bone Boomerang
  const rightArm = new THREE.Group();
  rightArm.position.set(0.38, 1.38, 0);
  const rBoneArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.56, 0.14), boneMat);
  rBoneArm.position.set(0, -0.28, 0);
  const rWrist = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.1, 0.17), magentaNeonMat);
  rWrist.position.set(0, -0.46, 0);

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0, -0.48, 0.12);

  const boomerang = new THREE.Group();
  boomerang.position.set(0.06, 0.06, 0.32);
  boomerang.rotation.set(0.25, 0.25, -0.5);
  const arm1 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.12), boneMat);
  arm1.position.set(-0.12, 0.16, 0);
  arm1.rotation.z = 0.42;
  const arm2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.52, 0.12), boneMat);
  arm2.position.set(0.18, 0.12, 0);
  arm2.rotation.z = -0.78;
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.18, 0.15), cyanNeonMat);
  grip.position.set(0.02, -0.05, 0);
  const knobGeo = new THREE.BoxGeometry(0.18, 0.16, 0.16);
  const knob1 = new THREE.Mesh(knobGeo, boneMat);
  knob1.position.set(-0.22, 0.39, 0);
  const knob2 = new THREE.Mesh(knobGeo, boneMat);
  knob2.position.set(0.38, 0.28, 0);
  boomerang.add(arm1, arm2, grip, knob1, knob2);

  weaponPivot.add(boomerang);
  rightArm.add(rBoneArm, rWrist, weaponPivot);
  body.add(rightArm);

  enableShadows(group, true, false);
  outerGlowPlane.castShadow = false;
  innerGlowPlane.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    skateboard,
    leftLeg,
    rightLeg,
    capeOrTail: scarfPivot,
    head,
    leftArm,
    rightArm,
    boardWheels,
    boardUnderglow,
    boardUnderglowMat,
    boomerang,
  };
}

function buildCl4nk(): CharacterRig {
  const cfg = CHARACTER_MAP.cl4nk.visual;
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const brassMat = voxelMat(cfg.primaryColor, {
    map: tex.ironArmor,
    roughness: 0.34,
    metalness: 0.66,
  });
  const darkBrassMat = voxelMat(0x7c5824, {
    map: tex.ironArmor,
    roughness: 0.46,
    metalness: 0.6,
  });
  const gunmetalMat = voxelMat(0x2b303c, { roughness: 0.4, metalness: 0.72 });
  const leatherMat = voxelMat(0x5c341a, { roughness: 0.88, metalness: 0.04 });
  const hatDarkMat = voxelMat(0x422310, { roughness: 0.9, metalness: 0.02 });
  const ponchoMat = voxelMat(cfg.secondaryColor, { roughness: 0.84, metalness: 0.04 });
  const goldTrimMat = voxelMat(0xf4c64e, {
    map: tex.goldTrim,
    roughness: 0.34,
    metalness: 0.68,
  });
  const tealGlowMat = new THREE.MeshBasicMaterial({ color: cfg.accentColor });
  const tealWhiteMat = new THREE.MeshBasicMaterial({ color: 0xe6ffff });
  const tealHaloMat = new THREE.MeshBasicMaterial({
    color: cfg.accentColor,
    transparent: true,
    opacity: 0.38,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  // Hip-pivoted blocky brass legs + western spurred boots
  const leftLeg = makeHipPivotedLeg(0.24, 0.58, 0.24, brassMat, -0.15, 0.58);
  const rightLeg = makeHipPivotedLeg(0.24, 0.58, 0.24, brassMat, 0.15, 0.58);
  const bootGeo = new THREE.BoxGeometry(0.27, 0.24, 0.32);
  const kneeGeo = new THREE.BoxGeometry(0.27, 0.1, 0.27);
  const spurGeo = new THREE.BoxGeometry(0.08, 0.08, 0.1);

  for (const leg of [leftLeg, rightLeg]) {
    const knee = new THREE.Mesh(kneeGeo, gunmetalMat);
    knee.position.set(0, -0.22, 0.01);
    const boot = new THREE.Mesh(bootGeo, leatherMat);
    boot.position.set(0, -0.46, 0.03);
    const spur = new THREE.Mesh(spurGeo, goldTrimMat);
    spur.position.set(0, -0.5, -0.16);
    leg.add(knee, boot, spur);
  }
  body.add(leftLeg, rightLeg);

  // Riveted brass boxy torso + gunbelt + crimson voxel poncho
  const torso = new THREE.Mesh(makeVoxelBox(0.6, 0.72, 0.38, 0.55), brassMat);
  torso.position.set(0, 0.94, 0);
  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.4, 0.08), darkBrassMat);
  chestPlate.position.set(0, 0.96, 0.2);
  const coreGauge = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.08, 0.05), tealGlowMat);
  coreGauge.position.set(0, 0.98, 0.24);
  const belt = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.13, 0.44), leatherMat);
  belt.position.set(0, 0.64, 0);
  const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.15, 0.08), goldTrimMat);
  buckle.position.set(0, 0.64, 0.23);
  const holster = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.2), leatherMat);
  holster.position.set(-0.36, 0.56, 0.04);

  // Blocky crimson serape poncho shoulders + front + back drape (capeOrTail)
  const ponchoMantle = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.2, 0.5), ponchoMat);
  ponchoMantle.position.set(0, 1.2, 0);
  const ponchoFront = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.36, 0.08), ponchoMat);
  ponchoFront.position.set(0, 0.94, 0.24);
  const frontTrim = new THREE.Mesh(new THREE.BoxGeometry(0.54, 0.07, 0.09), goldTrimMat);
  frontTrim.position.set(0, 0.78, 0.245);
  body.add(torso, chestPlate, coreGauge, belt, buckle, holster, ponchoMantle, ponchoFront, frontTrim);

  const ponchoBackPivot = new THREE.Group();
  ponchoBackPivot.position.set(0, 1.24, -0.22);
  const backDrape = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.74, 0.08), ponchoMat);
  backDrape.position.set(0, -0.35, -0.05);
  backDrape.rotation.x = 0.22;
  const backStripe = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.09, 0.09), goldTrimMat);
  backStripe.position.set(0, -0.62, -0.11);
  backStripe.rotation.x = 0.22;
  ponchoBackPivot.add(backDrape, backStripe);
  body.add(ponchoBackPivot);

  // Blocky Brass Robot Head (~0.58 cube) + glowing teal cyclops visor + Stetson cube hat
  const head = new THREE.Group();
  head.position.set(0, 1.3, 0);
  const cranium = new THREE.Mesh(makeVoxelBox(0.56, 0.54, 0.56, 0.55), brassMat);
  cranium.position.set(0, 0.27, 0);
  const earBolts = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.14, 0.14), gunmetalMat);
  earBolts.position.set(0, 0.28, 0);
  const facePlate = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.24, 0.09), gunmetalMat);
  facePlate.position.set(0, 0.28, 0.27);

  // Glowing blocky teal cyclops visor eye
  const visorEye = new THREE.Group();
  visorEye.position.set(0, 0.28, 0.32);
  const eyeFrame = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.2, 0.05), goldTrimMat);
  const eyeLens = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.065), tealGlowMat);
  const eyePupil = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.075), tealWhiteMat);
  const eyeHalo = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.24, 0.1), tealHaloMat);
  eyeHalo.position.z = 0.03;
  visorEye.add(eyeFrame, eyeLens, eyePupil, eyeHalo);

  // Iconic Blocky Stetson Cowboy Cube Hat
  const hatGroup = new THREE.Group();
  hatGroup.position.set(0, 0.54, -0.01);
  hatGroup.rotation.x = -0.05;
  const brim = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.07, 1.02), leatherMat);
  const brimCurlL = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.94), leatherMat);
  brimCurlL.position.set(-0.54, 0.06, 0);
  const brimCurlR = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.94), leatherMat);
  brimCurlR.position.set(0.54, 0.06, 0);
  const crown = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.34, 0.58), leatherMat);
  crown.position.set(0, 0.2, 0);
  const crownCrease = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.6), hatDarkMat);
  crownCrease.position.set(0, 0.36, 0);
  const hatBand = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.09, 0.62), goldTrimMat);
  hatBand.position.set(0, 0.08, 0);
  hatGroup.add(brim, brimCurlL, brimCurlR, crown, crownCrease, hatBand);

  head.add(cranium, earBolts, facePlate, visorEye, hatGroup);
  body.add(head);

  // Shoulder-pivoted blocky brass leftArm
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.42, 1.2, 0);
  const lShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.28), darkBrassMat);
  lShoulder.position.set(0, -0.04, 0);
  const lLimb = new THREE.Mesh(makeVoxelBox(0.2, 0.54, 0.2, 0.5), brassMat);
  lLimb.position.set(0, -0.3, 0);
  const lCuff = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.24), gunmetalMat);
  lCuff.position.set(0, -0.52, 0);
  leftArm.add(lShoulder, lLimb, lCuff);
  body.add(leftArm);

  // Shoulder-pivoted blocky brass rightArm + weaponPivot holding blocky Six-Shooter Revolver
  const rightArm = new THREE.Group();
  rightArm.position.set(0.42, 1.2, 0);
  const rShoulder = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.28), darkBrassMat);
  rShoulder.position.set(0, -0.04, 0);
  const rLimb = new THREE.Mesh(makeVoxelBox(0.2, 0.54, 0.2, 0.5), brassMat);
  rLimb.position.set(0, -0.3, 0);
  const rCuff = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.14, 0.24), gunmetalMat);
  rCuff.position.set(0, -0.52, 0);

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0, -0.5, 0.12);
  const revolver = new THREE.Group();
  revolver.position.set(0, 0.04, 0.18);
  const grip = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.24, 0.13), leatherMat);
  grip.position.set(0, -0.1, -0.04);
  grip.rotation.x = 0.32;
  const frame = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.16, 0.36), brassMat);
  frame.position.set(0, 0.03, 0.1);
  const revolverCylinder = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.18, 0.18), gunmetalMat);
  revolverCylinder.position.set(0, 0.08, 0.15);
  const barrel = new THREE.Mesh(makeVoxelBox(0.11, 0.11, 0.62, 0.5), goldTrimMat);
  barrel.position.set(0, 0.1, 0.52);
  const underLug = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.44), darkBrassMat);
  underLug.position.set(0, 0.03, 0.46);
  const frontSight = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.08, 0.06), gunmetalMat);
  frontSight.position.set(0, 0.17, 0.78);
  const muzzleAccent = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.05), tealGlowMat);
  muzzleAccent.position.set(0, 0.1, 0.84);
  revolver.add(grip, frame, revolverCylinder, barrel, underLug, frontSight, muzzleAccent);

  weaponPivot.add(revolver);
  rightArm.add(rShoulder, rLimb, rCuff, weaponPivot);
  body.add(rightArm);

  enableShadows(group, true, false);
  eyeHalo.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    leftLeg,
    rightLeg,
    capeOrTail: ponchoBackPivot,
    head,
    leftArm,
    rightArm,
    revolverCylinder,
    visorEye,
  };
}

function buildMegachad(): CharacterRig {
  const cfg = CHARACTER_MAP.megachad.visual;
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const bronzeMat = voxelMat(cfg.primaryColor, { roughness: 0.48, metalness: 0.22 });
  const deepBronzeMat = voxelMat(0xba7a44, { roughness: 0.56, metalness: 0.18 });
  const goldMat = voxelMat(cfg.secondaryColor, {
    map: tex.goldTrim,
    roughness: 0.28,
    metalness: 0.76,
    emissive: 0x3b2600,
    emissiveIntensity: 0.22,
  });
  const trunksMat = voxelMat(0x222838, { roughness: 0.78, metalness: 0.1 });
  const hairMat = voxelMat(0xf5c842, { roughness: 0.42, metalness: 0.34 });
  const shadesFrameMat = voxelMat(0x141822, { roughness: 0.24, metalness: 0.8 });
  const emeraldGlowMat = new THREE.MeshBasicMaterial({ color: cfg.accentColor });
  const aegisCyanMat = voxelMat(0x45e6ff, {
    map: tex.packedIce,
    roughness: 0.18,
    metalness: 0.32,
    emissive: 0x22d6ff,
    emissiveIntensity: 1.35,
  });
  const aegisRimMat = voxelMat(0x1c4c6e, { map: tex.ironArmor, roughness: 0.36, metalness: 0.62 });
  const aegisFieldMat = new THREE.MeshBasicMaterial({
    color: 0x62f2ff,
    transparent: true,
    opacity: 0.32,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Hulking hip-pivoted muscular bronze voxel legs + championship boots
  const leftLeg = makeHipPivotedLeg(0.32, 0.6, 0.34, bronzeMat, -0.22, 0.6);
  const rightLeg = makeHipPivotedLeg(0.32, 0.6, 0.34, bronzeMat, 0.22, 0.6);
  const bootGeo = new THREE.BoxGeometry(0.35, 0.26, 0.38);
  const bootTrimGeo = new THREE.BoxGeometry(0.36, 0.1, 0.39);
  for (const leg of [leftLeg, rightLeg]) {
    const boot = new THREE.Mesh(bootGeo, trunksMat);
    boot.position.set(0, -0.47, 0.02);
    const trim = new THREE.Mesh(bootTrimGeo, goldMat);
    trim.position.set(0, -0.32, 0.01);
    leg.add(boot, trim);
  }
  body.add(leftLeg, rightLeg);

  // Giant muscular blocky colossus torso + championship belt
  const trunks = new THREE.Mesh(new THREE.BoxGeometry(0.82, 0.26, 0.48), trunksMat);
  trunks.position.set(0, 0.72, 0);
  const absCore = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.32, 0.44), deepBronzeMat);
  absCore.position.set(0, 0.98, 0);
  const upperChest = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.52, 0.56), bronzeMat);
  upperChest.position.set(0, 1.32, 0);
  const pecL = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.28, 0.14), bronzeMat);
  pecL.position.set(-0.24, 1.34, 0.29);
  const pecR = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.28, 0.14), bronzeMat);
  pecR.position.set(0.24, 1.34, 0.29);

  // Golden Championship Belt + emerald voxel gem
  const beltStrap = new THREE.Mesh(makeVoxelBox(0.88, 0.16, 0.54, 0.5), goldMat);
  beltStrap.position.set(0, 0.78, 0);
  const beltPlate = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.26, 0.09), goldMat);
  beltPlate.position.set(0, 0.78, 0.28);
  const beltGem = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.11), emeraldGlowMat);
  beltGem.position.set(0, 0.78, 0.31);
  body.add(trunks, absCore, upperChest, pecL, pecR, beltStrap, beltPlate, beltGem);

  // Chiseled square head cube (~0.60) + blocky golden pompadour + neon emerald pixel shades
  const head = new THREE.Group();
  head.position.set(0, 1.58, 0.02);
  const cranium = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.56), bronzeMat);
  cranium.position.set(0, 0.29, 0);
  const chin = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.16, 0.14), deepBronzeMat);
  chin.position.set(0, 0.09, 0.26);
  const hairBase = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.18, 0.62), hairMat);
  hairBase.position.set(0, 0.62, 0.02);
  const hairCrest = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.18, 0.38), hairMat);
  hairCrest.position.set(0, 0.74, 0.18);

  const shadesFrame = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.17, 0.1), shadesFrameMat);
  shadesFrame.position.set(0, 0.34, 0.28);
  const lensL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.05), emeraldGlowMat);
  lensL.position.set(-0.15, 0.34, 0.33);
  const lensR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.11, 0.05), emeraldGlowMat);
  lensR.position.set(0.15, 0.34, 0.33);
  head.add(cranium, chin, hairBase, hairCrest, shadesFrame, lensL, lensR);
  body.add(head);

  // Massive blocky flexing bronze leftArm
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.68, 1.44, 0);
  const lDelt = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.38), bronzeMat);
  lDelt.position.set(0, -0.04, 0);
  const lLimb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.64, 0.32), bronzeMat);
  lLimb.position.set(0, -0.38, 0);
  const lWrist = new THREE.Mesh(makeVoxelBox(0.35, 0.14, 0.35, 0.5), goldMat);
  lWrist.position.set(0, -0.58, 0);
  leftArm.add(lDelt, lLimb, lWrist);
  body.add(leftArm);

  // Massive blocky bronze rightArm + weaponPivot holding voxel Aegis Shield
  const rightArm = new THREE.Group();
  rightArm.position.set(0.68, 1.44, 0);
  const rDelt = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.34, 0.38), bronzeMat);
  rDelt.position.set(0, -0.04, 0);
  const rLimb = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.64, 0.32), bronzeMat);
  rLimb.position.set(0, -0.38, 0);
  const rWrist = new THREE.Mesh(makeVoxelBox(0.35, 0.14, 0.35, 0.5), goldMat);
  rWrist.position.set(0, -0.58, 0);

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0.06, -0.54, 0.2);

  const aegisGroup = new THREE.Group();
  aegisGroup.position.set(0.08, 0.08, 0.3);
  aegisGroup.rotation.y = 0.25;
  // Blocky stepped voxel-hex Aegis Shield
  const rimOuter = new THREE.Mesh(makeVoxelBox(0.96, 0.96, 0.1, 0.5), goldMat);
  const rimWide = new THREE.Mesh(makeVoxelBox(1.12, 0.58, 0.1, 0.5), goldMat);
  const backPlate = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.84, 0.12), aegisRimMat);
  const aegisCore = new THREE.Group();
  const faceCore = new THREE.Mesh(makeVoxelBox(0.7, 0.7, 0.14, 0.5), aegisCyanMat);
  const faceWide = new THREE.Mesh(makeVoxelBox(0.86, 0.42, 0.14, 0.5), aegisCyanMat);
  const boss = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.2), goldMat);
  boss.position.z = 0.06;
  const fieldFrame = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.18, 0.05), aegisFieldMat);
  fieldFrame.position.z = 0.04;
  aegisCore.add(faceCore, faceWide, boss, fieldFrame);
  aegisGroup.add(rimOuter, rimWide, backPlate, aegisCore);

  weaponPivot.add(aegisGroup);
  rightArm.add(rDelt, rLimb, rWrist, weaponPivot);
  body.add(rightArm);

  enableShadows(group, true, false);
  fieldFrame.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    leftLeg,
    rightLeg,
    head,
    leftArm,
    rightArm,
    aegisCore,
  };
}

function buildNinja(): CharacterRig {
  const cfg = CHARACTER_MAP.ninja.visual;
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const indigoMat = voxelMat(cfg.primaryColor, { roughness: 0.76, metalness: 0.14 });
  const darkClothMat = voxelMat(0x141826, { roughness: 0.86, metalness: 0.08 });
  const armorMat = voxelMat(0x3f4c6b, { map: tex.ironArmor, roughness: 0.36, metalness: 0.56 });
  const crimsonMat = voxelMat(cfg.secondaryColor, { roughness: 0.68, metalness: 0.08 });
  const goldMat = voxelMat(0xf2c64b, { map: tex.goldTrim, roughness: 0.32, metalness: 0.7 });
  const eyeWhiteMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const katanaBladeMat = voxelMat(cfg.accentColor, {
    roughness: 0.14,
    metalness: 0.75,
    emissive: 0x8ae8ff,
    emissiveIntensity: 1.45,
  });
  const katanaAuraMat = new THREE.MeshBasicMaterial({
    color: 0xa4f0ff,
    transparent: true,
    opacity: 0.34,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  // Hip-pivoted agile blocky shinobi legs + crimson shin wraps + tabi boots
  const leftLeg = makeHipPivotedLeg(0.24, 0.58, 0.24, indigoMat, -0.14, 0.58);
  const rightLeg = makeHipPivotedLeg(0.24, 0.58, 0.24, indigoMat, 0.14, 0.58);
  const wrapGeo = new THREE.BoxGeometry(0.26, 0.16, 0.26);
  const footGeo = new THREE.BoxGeometry(0.25, 0.14, 0.3);
  for (const leg of [leftLeg, rightLeg]) {
    const wrap = new THREE.Mesh(wrapGeo, crimsonMat);
    wrap.position.set(0, -0.36, 0);
    const foot = new THREE.Mesh(footGeo, darkClothMat);
    foot.position.set(0, -0.51, 0.03);
    leg.add(wrap, foot);
  }
  body.add(leftLeg, rightLeg);

  // Boxy shinobi tunic + dark vest + crimson sash + blocky shoulder armor plates + back scabbard
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.34), indigoMat);
  torso.position.set(0, 0.94, 0);
  const chestVest = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.48, 0.38), darkClothMat);
  chestVest.position.set(0, 1.0, 0.01);
  const crossStrap = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.62, 0.41), crimsonMat);
  crossStrap.position.set(0, 0.98, 0.01);
  crossStrap.rotation.z = -0.56;
  const sash = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.13, 0.39), crimsonMat);
  sash.position.set(0, 0.64, 0);
  const sashKnot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.24, 0.08), crimsonMat);
  sashKnot.position.set(-0.2, 0.5, 0.19);

  // Back katana scabbard
  const scabbard = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.12, 0.12), darkClothMat);
  scabbard.position.set(-0.06, 1.0, -0.24);
  scabbard.rotation.z = 0.54;
  const scabbardTip = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.14), goldMat);
  scabbardTip.position.set(-0.34, 0.54, -0.24);
  scabbardTip.rotation.z = 0.54;
  body.add(torso, chestVest, crossStrap, sash, sashKnot, scabbard, scabbardTip);

  // Blocky shinobi hood cube (~0.58) + face mask + glowing white pixel eyes + crimson headband
  const head = new THREE.Group();
  head.position.set(0, 1.3, 0.01);
  const hood = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.58, 0.58), indigoMat);
  hood.position.set(0, 0.29, 0);
  const faceMask = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.26, 0.32), darkClothMat);
  faceMask.position.set(0, 0.16, 0.16);
  const eyeRecess = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.13, 0.08), voxelMat(0x090c14));
  eyeRecess.position.set(0, 0.33, 0.28);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.04), eyeWhiteMat);
  eyeL.position.set(-0.13, 0.33, 0.325);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.06, 0.04), eyeWhiteMat);
  eyeR.position.set(0.13, 0.33, 0.325);
  const headbandWrap = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.11, 0.62), crimsonMat);
  headbandWrap.position.set(0, 0.45, 0);
  const browPlate = new THREE.Mesh(makeVoxelBox(0.28, 0.1, 0.06, 0.4), armorMat);
  browPlate.position.set(0, 0.45, 0.31);
  head.add(hood, faceMask, eyeRecess, eyeL, eyeR, headbandWrap, browPlate);
  body.add(head);

  // Twin blocky fluttering crimson headband tails (capeOrTail)
  const headbandPivot = new THREE.Group();
  headbandPivot.position.set(0, 1.72, -0.3);
  const knot = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.12), crimsonMat);
  headbandPivot.add(knot);

  const headbandLeft = new THREE.Group();
  headbandLeft.position.set(-0.06, -0.02, -0.05);
  const tailL1 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.48, 0.05), crimsonMat);
  tailL1.position.set(-0.05, -0.18, -0.22);
  tailL1.rotation.x = 0.85;
  const tailL2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.32, 0.04), crimsonMat);
  tailL2.position.set(-0.09, -0.32, -0.52);
  tailL2.rotation.x = 1.05;
  headbandLeft.add(tailL1, tailL2);

  const headbandRight = new THREE.Group();
  headbandRight.position.set(0.06, -0.02, -0.05);
  const tailR1 = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.56, 0.05), crimsonMat);
  tailR1.position.set(0.06, -0.18, -0.26);
  tailR1.rotation.x = 0.94;
  const tailR2 = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.36, 0.04), crimsonMat);
  tailR2.position.set(0.1, -0.34, -0.62);
  tailR2.rotation.x = 1.12;
  headbandRight.add(tailR1, tailR2);

  headbandPivot.add(headbandLeft, headbandRight);
  body.add(headbandPivot);

  // Shoulder-pivoted blocky leftArm with sode plate & crimson bracer
  const leftArm = new THREE.Group();
  leftArm.position.set(-0.4, 1.22, 0);
  const lPlate = new THREE.Mesh(makeVoxelBox(0.28, 0.14, 0.3, 0.45), armorMat);
  lPlate.position.set(-0.03, -0.02, 0);
  lPlate.rotation.z = 0.25;
  const lLimb = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.2), indigoMat);
  lLimb.position.set(0, -0.28, 0);
  const lBracer = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), crimsonMat);
  lBracer.position.set(0, -0.44, 0);
  leftArm.add(lPlate, lLimb, lBracer);
  body.add(leftArm);

  // Shoulder-pivoted blocky rightArm + weaponPivot holding luminous blocky Katana
  const rightArm = new THREE.Group();
  rightArm.position.set(0.4, 1.22, 0);
  const rPlate = new THREE.Mesh(makeVoxelBox(0.28, 0.14, 0.3, 0.45), armorMat);
  rPlate.position.set(0.03, -0.02, 0);
  rPlate.rotation.z = -0.25;
  const rLimb = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.56, 0.2), indigoMat);
  rLimb.position.set(0, -0.28, 0);
  const rBracer = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.18, 0.22), crimsonMat);
  rBracer.position.set(0, -0.44, 0);

  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(0, -0.48, 0.12);

  const katanaGroup = new THREE.Group();
  katanaGroup.position.set(0.02, 0.02, 0.2);
  katanaGroup.rotation.x = 0.96;
  katanaGroup.rotation.z = -0.1;
  const hilt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.09), crimsonMat);
  hilt.position.set(0, -0.08, 0);
  const pommel = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.07, 0.11), goldMat);
  pommel.position.set(0, -0.26, 0);
  const tsuba = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.05, 0.2), goldMat);
  tsuba.position.set(0, 0.11, 0);
  const blade = new THREE.Mesh(new THREE.BoxGeometry(0.055, 1.26, 0.11), katanaBladeMat);
  blade.position.set(0, 0.76, 0.01);
  const bladeTip = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.22, 0.08), katanaBladeMat);
  bladeTip.position.set(0, 1.48, 0.02);
  const katanaAura = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.44, 0.18), katanaAuraMat);
  katanaAura.position.set(0, 0.84, 0.01);
  katanaGroup.add(hilt, pommel, tsuba, blade, bladeTip, katanaAura);

  weaponPivot.add(katanaGroup);
  rightArm.add(rPlate, rLimb, rBracer, weaponPivot);
  body.add(rightArm);

  enableShadows(group, true, false);
  katanaAura.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    leftLeg,
    rightLeg,
    capeOrTail: headbandPivot,
    head,
    leftArm,
    rightArm,
    headbandLeft,
    headbandRight,
    katanaAura,
  };
}

export function createCharacterMesh(characterId: CharacterId): CharacterRig {
  switch (characterId) {
    case 'sir_bonk':
      return buildSirBonk();
    case 'foxy':
      return buildFoxy();
    case 'skelly':
      return buildSkelly();
    case 'cl4nk':
      return buildCl4nk();
    case 'megachad':
      return buildMegachad();
    case 'ninja':
      return buildNinja();
  }
}

// ---------------------------------------------------------------------------
// Voxel-Textured Terrain Mesh Builder (128×128 faceted + tiled VoxelTextures)
// ---------------------------------------------------------------------------

export function buildTerrainMesh(terrain: TerrainLike, biome: BiomeConfig): THREE.Mesh {
  const tex = getVoxelTextures();
  const segments = 128;
  const size = terrain.arenaRadius * 2;
  const indexed = new THREE.PlaneGeometry(size, size, segments, segments);
  indexed.rotateX(-Math.PI / 2);

  const posAttr = indexed.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    posAttr.setY(i, terrain.sampleHeight(x, z));
  }

  // Non-indexed conversion gives crisp per-triangle flat colors & normals.
  const geo = indexed.toNonIndexed();
  indexed.dispose();
  geo.computeVertexNormals();

  const nonPos = geo.attributes.position as THREE.BufferAttribute;
  const nonNorm = geo.attributes.normal as THREE.BufferAttribute;
  const vertCount = nonPos.count;

  // Guarantee clean world-aligned planar UVs on every non-indexed triangle.
  const uvs = new Float32Array(vertCount * 2);
  const invSize = size > 0 ? 1 / size : 1;
  for (let i = 0; i < vertCount; i++) {
    uvs[i * 2] = nonPos.getX(i) * invSize + 0.5;
    uvs[i * 2 + 1] = nonPos.getZ(i) * invSize + 0.5;
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));

  const colors = new Float32Array(vertCount * 3);

  // Tune vertex colors to multiply cleanly with each biome's tiled VoxelTexture:
  // - highlands multiplies over bright neutral-green grassTop (meanLum ~0.85)
  // - dunes compensates for desertSand's warm golden albedo so sand stays luminous
  // - frostbite keeps snowBlock crisp white-cyan while cliffs go dark glacial basalt
  const cPrimary =
    biome.id === 'dunes'
      ? new THREE.Color(0xfff0d2)
      : biome.id === 'frostbite'
        ? new THREE.Color(0xf4fbff)
        : new THREE.Color(biome.palette.groundPrimary).multiplyScalar(1.16);
  const cSecondary =
    biome.id === 'dunes'
      ? new THREE.Color(0xecd19c)
      : biome.id === 'frostbite'
        ? new THREE.Color(0xd2ebff)
        : new THREE.Color(biome.palette.groundSecondary).multiplyScalar(1.14);
  const cSlope =
    biome.id === 'dunes'
      ? new THREE.Color(0xb87344) // chiseled sandstone slope
      : biome.id === 'frostbite'
        ? new THREE.Color(0x4f6680) // glacial basalt
        : new THREE.Color(0x636e60); // mossy stone-brick slate
  const cCliff =
    biome.id === 'dunes'
      ? new THREE.Color(0x7c4526) // deep canyon sandstone
      : biome.id === 'frostbite'
        ? new THREE.Color(0x2d3e54) // deep glacial basalt
        : new THREE.Color(0x424a44); // dark mossy dungeon stone
  const cAccent =
    biome.id === 'dunes'
      ? new THREE.Color(0xffe7a8)
      : biome.id === 'frostbite'
        ? new THREE.Color(0xbff6ff)
        : new THREE.Color(biome.palette.accent);
  const triColor = new THREE.Color();

  const wallStart = terrain.wallStartRadius;
  const arenaR = terrain.arenaRadius;

  for (let i = 0; i < vertCount; i += 3) {
    const cx = (nonPos.getX(i) + nonPos.getX(i + 1) + nonPos.getX(i + 2)) / 3;
    const cy = (nonPos.getY(i) + nonPos.getY(i + 1) + nonPos.getY(i + 2)) / 3;
    const cz = (nonPos.getZ(i) + nonPos.getZ(i + 1) + nonPos.getZ(i + 2)) / 3;
    const ny = (nonNorm.getY(i) + nonNorm.getY(i + 1) + nonNorm.getY(i + 2)) / 3;

    const r = Math.hypot(cx, cz);
    const blockHash = hash2D(Math.floor(cx * 0.55), Math.floor(cz * 0.55));
    const jitter = hash2D(Math.floor(cx * 0.8), Math.floor(cz * 0.8));

    // Blend primary / secondary terrain contours by gentle height bands + blocky checker tint
    const band = Math.sin(cy * 0.45 + cx * 0.04) * 0.5 + 0.5;
    triColor.copy(cPrimary).lerp(cSecondary, band * 0.72 + blockHash * 0.28);

    // Subtle sunlit spawn clearing highlight
    if (r < 17) {
      const spawnBlend = (1 - r / 17) * 0.12;
      triColor.lerp(cAccent, spawnBlend);
    }

    // Steep slopes tinted like mossy stone-brick / chiseled sandstone / glacial basalt
    if (ny < 0.9) {
      const t = THREE.MathUtils.clamp((0.9 - ny) / 0.22, 0, 1);
      triColor.lerp(cSlope, t);
    }
    if (ny < 0.74) {
      const t = THREE.MathUtils.clamp((0.74 - ny) / 0.24, 0, 1);
      triColor.lerp(cCliff, t);
    }

    // Rim canyon cliff stepped stone-brick / sandstone / basalt strata
    if (r > wallStart - 4) {
      const wallT = THREE.MathUtils.clamp((r - (wallStart - 4)) / (arenaR - wallStart + 4), 0, 1);
      triColor.lerp(cCliff, wallT * 0.88);
      const course = ((Math.floor(cy * 0.85) & 1) === 0 ? 0.055 : -0.055);
      triColor.offsetHSL(0, 0, course);
    }

    // Subtle voxel tile lightness variation
    const facetVar = (jitter - 0.5) * 0.075;
    triColor.offsetHSL(0, 0, facetVar);

    for (let k = 0; k < 3; k++) {
      const idx = (i + k) * 3;
      colors[idx] = triColor.r;
      colors[idx + 1] = triColor.g;
      colors[idx + 2] = triColor.b;
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

  const tileRepeat = Math.max(20, Math.round(size / 9.5)); // ~23×23 on 220m arena
  const baseGroundTex =
    biome.id === 'dunes'
      ? tex.desertSand
      : biome.id === 'frostbite'
        ? tex.snowBlock
        : tex.grassTop;
  const tiledTex = ownedTiledTexture(baseGroundTex, tileRepeat, tileRepeat);

  const mat = new THREE.MeshStandardMaterial({
    map: tiledTex,
    vertexColors: true,
    flatShading: true,
    roughness: biome.id === 'dunes' ? 0.92 : biome.id === 'frostbite' ? 0.74 : 0.88,
    metalness: biome.id === 'frostbite' ? 0.06 : 0.02,
  });

  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.name = `terrain_${biome.id}`;
  return mesh;
}

// ---------------------------------------------------------------------------
// Minecraft Dungeons Instanced Biome Voxel Props Builder
// ---------------------------------------------------------------------------

interface Placement {
  x: number;
  y: number;
  z: number;
  scale: number;
  rotY: number;
  tint: number;
}

function makeInstanced(
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  placements: readonly Placement[],
  colors: readonly number[],
  castShadow = true,
  receiveShadow = true,
  localOffsetY = 0,
): THREE.InstancedMesh {
  const count = placements.length;
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
  mesh.count = count;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = receiveShadow;
  mesh.frustumCulled = false;

  const mat4 = new THREE.Matrix4();
  const pos = new THREE.Vector3();
  const quat = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const col = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const p = placements[i];
    pos.set(p.x, p.y + localOffsetY * p.scale, p.z);
    quat.setFromAxisAngle(up, p.rotY);
    scale.set(p.scale, p.scale, p.scale);
    mat4.compose(pos, quat, scale);
    mesh.setMatrixAt(i, mat4);

    col.setHex(colors[i % colors.length]);
    col.offsetHSL(0, 0, (p.tint - 0.5) * 0.1);
    mesh.setColorAt(i, col);
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

function scatterPositions(
  rng: RNG,
  terrain: TerrainLike,
  count: number,
  minR: number,
  maxR: number,
  minNormalY: number,
  minScale: number,
  maxScale: number,
  existing: readonly Placement[] = [],
  minSpacing = 2.8,
): Placement[] {
  const out: Placement[] = [];
  const norm: Vec3 = { x: 0, y: 1, z: 0 };
  const maxAttempts = count * 12;
  const minSpSq = minSpacing * minSpacing;

  for (let attempt = 0; attempt < maxAttempts && out.length < count; attempt++) {
    const angle = rng.range(0, Math.PI * 2);
    const radius = Math.sqrt(rng.range(minR * minR, maxR * maxR));
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;

    if (terrain.sampleNormal) {
      terrain.sampleNormal(x, z, norm);
      if (norm.y < minNormalY) continue;
    }

    let tooClose = false;
    for (let i = 0; i < out.length; i++) {
      const dx = out[i].x - x;
      const dz = out[i].z - z;
      if (dx * dx + dz * dz < minSpSq) {
        tooClose = true;
        break;
      }
    }
    if (!tooClose) {
      for (let i = 0; i < existing.length; i++) {
        const dx = existing[i].x - x;
        const dz = existing[i].z - z;
        if (dx * dx + dz * dz < minSpSq * 0.85) {
          tooClose = true;
          break;
        }
      }
    }
    if (tooClose) continue;

    out.push({
      x,
      y: terrain.sampleHeight(x, z),
      z,
      scale: rng.range(minScale, maxScale),
      rotY: rng.range(0, Math.PI * 2),
      tint: rng.next(),
    });
  }
  return out;
}

function toSwayPlacements(placements: readonly Placement[]): PropSwayPlacement[] {
  const out: PropSwayPlacement[] = new Array(placements.length);
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i];
    out[i] = {
      x: p.x,
      y: p.y,
      z: p.z,
      scale: p.scale,
      rotY: p.rotY,
      phase: p.x * 0.085 + p.z * 0.065 + p.tint * 1.4,
    };
  }
  return out;
}

// --- Voxel Prop Geometry Helpers ---

function buildVoxelSpruceTierGeo(w1: number, h1: number, w2: number, h2: number): THREE.BufferGeometry {
  const a = makeVoxelBox(w1, h1, w1, 1.0);
  const b = makeVoxelBox(w2, h2, w2, 1.0);
  b.translate(0, (h1 + h2) * 0.5, 0);
  const merged = mergeSimpleGeometries([a, b]);
  a.dispose();
  b.dispose();
  return merged;
}

function buildVoxelOakCanopyGeo(): THREE.BufferGeometry {
  const base = makeVoxelBox(3.1, 1.25, 3.1, 1.0);
  const mid = makeVoxelBox(2.2, 1.0, 2.2, 1.0);
  mid.translate(0, 1.1, 0);
  const top = makeVoxelBox(1.3, 0.65, 1.3, 1.0);
  top.translate(0, 1.85, 0);
  const earA = makeVoxelBox(0.95, 0.85, 0.95, 1.0);
  earA.translate(1.25, 0.15, 0.7);
  const earB = makeVoxelBox(0.9, 0.8, 0.9, 1.0);
  earB.translate(-1.2, 0.25, -0.8);
  const merged = mergeSimpleGeometries([base, mid, top, earA, earB]);
  base.dispose();
  mid.dispose();
  top.dispose();
  earA.dispose();
  earB.dispose();
  return merged;
}

function buildVoxelBushGeo(): THREE.BufferGeometry {
  const a = makeVoxelBox(1.25, 0.85, 1.25, 0.9);
  a.translate(0, 0.42, 0);
  const b = makeVoxelBox(0.8, 0.55, 0.8, 0.9);
  b.translate(0.18, 0.95, -0.1);
  const merged = mergeSimpleGeometries([a, b]);
  a.dispose();
  b.dispose();
  return merged;
}

function buildVoxelBoulderGeo(): THREE.BufferGeometry {
  const a = makeVoxelBox(1.45, 0.85, 1.25, 1.1);
  a.translate(0, 0.36, 0);
  const b = makeVoxelBox(0.88, 0.62, 0.92, 1.1);
  b.translate(0.28, 0.92, 0.12);
  const c = makeVoxelBox(0.68, 0.46, 0.64, 1.1);
  c.translate(-0.46, 0.65, -0.22);
  const merged = mergeSimpleGeometries([a, b, c]);
  a.dispose();
  b.dispose();
  c.dispose();
  return merged;
}

function buildVoxelGrassTuftGeo(): THREE.BufferGeometry {
  const b1 = new THREE.BoxGeometry(0.12, 0.64, 0.12);
  b1.translate(-0.14, 0.32, 0.08);
  const b2 = new THREE.BoxGeometry(0.12, 0.84, 0.12);
  b2.translate(0.08, 0.42, 0.1);
  const b3 = new THREE.BoxGeometry(0.12, 0.56, 0.12);
  b3.translate(0.12, 0.28, -0.12);
  const b4 = new THREE.BoxGeometry(0.1, 0.46, 0.1);
  b4.translate(-0.1, 0.23, -0.14);
  const merged = mergeSimpleGeometries([b1, b2, b3, b4]);
  b1.dispose();
  b2.dispose();
  b3.dispose();
  b4.dispose();
  return merged;
}

function buildVoxelFlowerHeadGeo(): THREE.BufferGeometry {
  // Iconic pixelated Minecraft flower cross petals + center bud
  const center = new THREE.BoxGeometry(0.14, 0.14, 0.14);
  center.translate(0, 0.46, 0);
  const barX = new THREE.BoxGeometry(0.36, 0.1, 0.12);
  barX.translate(0, 0.46, 0);
  const barZ = new THREE.BoxGeometry(0.12, 0.1, 0.36);
  barZ.translate(0, 0.46, 0);
  const merged = mergeSimpleGeometries([center, barX, barZ]);
  center.dispose();
  barX.dispose();
  barZ.dispose();
  return merged;
}

function buildVoxelCactusGeo(): THREE.BufferGeometry {
  // Strict orthogonal Minecraft cuboid cactus with stepped 90-degree cuboid arms
  const stem = makeVoxelBox(0.74, 3.25, 0.74, 0.8);
  stem.translate(0, 1.62, 0);

  const armRConn = makeVoxelBox(0.72, 0.54, 0.54, 0.8);
  armRConn.translate(0.68, 1.78, 0);
  const armRUp = makeVoxelBox(0.54, 1.35, 0.54, 0.8);
  armRUp.translate(0.95, 2.38, 0);

  const armLConn = makeVoxelBox(0.66, 0.5, 0.5, 0.8);
  armLConn.translate(-0.64, 1.32, 0);
  const armLUp = makeVoxelBox(0.5, 1.15, 0.5, 0.8);
  armLUp.translate(-0.88, 1.82, 0);

  const merged = mergeSimpleGeometries([stem, armRConn, armRUp, armLConn, armLUp]);
  stem.dispose();
  armRConn.dispose();
  armRUp.dispose();
  armLConn.dispose();
  armLUp.dispose();
  return merged;
}

function buildVoxelTempleArchGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Stepped temple plinths
  const baseL = makeVoxelBox(1.85, 0.6, 1.85, 1.4);
  baseL.translate(-2.2, 0.25, 0);
  const baseR = makeVoxelBox(1.85, 0.6, 1.85, 1.4);
  baseR.translate(2.2, 0.25, 0);
  // Square sandstone brick columns
  const colL = makeVoxelBox(1.3, 4.9, 1.3, 1.4);
  colL.translate(-2.2, 2.95, 0);
  const colR = makeVoxelBox(1.3, 4.9, 1.3, 1.4);
  colR.translate(2.2, 2.95, 0);
  // Stepped temple lintel beam + upper frieze + crenellations
  const lintel = makeVoxelBox(6.4, 1.05, 1.6, 1.4);
  lintel.translate(0, 5.75, 0);
  const upperStep = makeVoxelBox(5.2, 0.65, 1.35, 1.4);
  upperStep.translate(0, 6.58, 0);
  for (let i = -2; i <= 2; i += 2) {
    const merlon = makeVoxelBox(0.85, 0.55, 0.85, 1.0);
    merlon.translate(i * 1.1, 7.15, 0);
    parts.push(merlon);
  }
  parts.push(baseL, baseR, colL, colR, lintel, upperStep);
  const merged = mergeSimpleGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

function buildVoxelTerracottaStackGeo(): THREE.BufferGeometry {
  const a = makeVoxelBox(1.15, 1.05, 1.15, 1.1);
  a.translate(0, 0.52, 0);
  const b = makeVoxelBox(0.95, 0.95, 0.95, 1.1);
  b.translate(0.92, 0.46, 0.34);
  const c = makeVoxelBox(0.85, 0.85, 0.85, 1.1);
  c.translate(0.14, 1.46, 0.08);
  const merged = mergeSimpleGeometries([a, b, c]);
  a.dispose();
  b.dispose();
  c.dispose();
  return merged;
}

function buildVoxelPackedIceSpireGeo(): THREE.BufferGeometry {
  const base = makeVoxelBox(1.25, 1.2, 1.25, 1.1);
  base.translate(0, 0.55, 0);
  const mid = makeVoxelBox(0.86, 1.85, 0.86, 1.1);
  mid.translate(0, 2.0, 0);
  const tip = makeVoxelBox(0.46, 1.35, 0.46, 1.1);
  tip.translate(0, 3.55, 0);
  const sideA = makeVoxelBox(0.64, 1.75, 0.64, 1.1);
  sideA.translate(0.62, 0.82, 0.24);
  const sideB = makeVoxelBox(0.54, 1.3, 0.54, 1.1);
  sideB.translate(-0.56, 0.6, -0.26);
  const merged = mergeSimpleGeometries([base, mid, tip, sideA, sideB]);
  base.dispose();
  mid.dispose();
  tip.dispose();
  sideA.dispose();
  sideB.dispose();
  return merged;
}

function buildVoxelFortressBattlementGeo(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const plinth = makeVoxelBox(2.2, 0.65, 2.2, 1.3);
  plinth.translate(0, 0.3, 0);
  const tower = makeVoxelBox(1.6, 4.4, 1.6, 1.3);
  tower.translate(0, 2.75, 0);
  const cornice = makeVoxelBox(2.05, 0.48, 2.05, 1.3);
  cornice.translate(0, 5.15, 0);
  // 4 classic notched corner fortress merlons
  const offsets: [number, number][] = [
    [-0.72, -0.72],
    [0.72, -0.72],
    [-0.72, 0.72],
    [0.72, 0.72],
  ];
  for (const [ox, oz] of offsets) {
    const merlon = makeVoxelBox(0.58, 0.62, 0.58, 1.0);
    merlon.translate(ox, 5.68, oz);
    parts.push(merlon);
  }
  parts.push(plinth, tower, cornice);
  const merged = mergeSimpleGeometries(parts);
  for (const p of parts) p.dispose();
  return merged;
}

export function buildBiomeProps(
  terrain: TerrainLike,
  biome: BiomeConfig,
  seed: number,
): THREE.Group {
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  group.name = `props_${biome.id}`;
  const rng = new RNG((seed ^ (biome.stageIndex * 0x9e3779b1)) >>> 0);
  const density = biome.propDensity;
  const playableMaxR = terrain.wallStartRadius - 4;

  const swayLayers: PropSwayLayer[] = [];
  const pulseMaterials: PropPulseMaterial[] = [];

  const texturedMat = (map: THREE.Texture, roughness = 0.88, metalness = 0.04) =>
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map,
      flatShading: true,
      roughness,
      metalness,
    });

  const plainMat = (roughness = 0.86, metalness = 0.04) =>
    new THREE.MeshStandardMaterial({
      color: 0xffffff,
      flatShading: true,
      roughness,
      metalness,
    });

  if (biome.id === 'highlands') {
    // --- Creeper Woods: Blocky Minecraft Spruce & Oak Trees (NO smooth cones!) ---
    const allTrees = scatterPositions(
      rng,
      terrain,
      Math.round(112 * density),
      16,
      playableMaxR,
      0.83,
      0.86,
      1.55,
      [],
      5.2,
    );
    const spruceTrees: Placement[] = [];
    const oakTrees: Placement[] = [];
    for (let i = 0; i < allTrees.length; i++) {
      if (i % 5 < 3) spruceTrees.push(allTrees[i]);
      else oakTrees.push(allTrees[i]);
    }

    if (spruceTrees.length > 0) {
      const trunkGeo = makeVoxelBox(0.76, 2.8, 0.76, 1.0);
      const t1Geo = buildVoxelSpruceTierGeo(3.2, 1.12, 2.45, 0.84);
      const t2Geo = buildVoxelSpruceTierGeo(2.25, 1.02, 1.6, 0.76);
      const t3Geo = buildVoxelSpruceTierGeo(1.3, 0.82, 0.68, 0.68);

      const trunkMesh = makeInstanced(
        trunkGeo,
        texturedMat(tex.oakBark, 0.92),
        spruceTrees,
        [0xe8d8c5, 0xd4c2ae],
        true,
        true,
        1.25,
      );
      const t1Mesh = makeInstanced(
        t1Geo,
        texturedMat(tex.spruceLeaves, 0.88),
        spruceTrees,
        [0xd8f5dc, 0xc8ebd0, 0xe4fae4],
        true,
        true,
        2.6,
      );
      const t2Mesh = makeInstanced(
        t2Geo,
        texturedMat(tex.spruceLeaves, 0.88),
        spruceTrees,
        [0xe2fce4, 0xd2f2d8, 0xeefee8],
        true,
        true,
        4.35,
      );
      const t3Mesh = makeInstanced(
        t3Geo,
        texturedMat(tex.spruceLeaves, 0.86),
        spruceTrees,
        [0xecffec, 0xdcf7e0, 0xf5fff2],
        true,
        true,
        5.9,
      );
      group.add(trunkMesh, t1Mesh, t2Mesh, t3Mesh);

      const spruceSway = toSwayPlacements(spruceTrees);
      swayLayers.push(
        { mesh: t1Mesh, placements: spruceSway, localOffsetY: 2.6, swayAmp: 0.022, shiftAmp: 0.045, freq: 1.45 },
        { mesh: t2Mesh, placements: spruceSway, localOffsetY: 4.35, swayAmp: 0.036, shiftAmp: 0.09, freq: 1.45 },
        { mesh: t3Mesh, placements: spruceSway, localOffsetY: 5.9, swayAmp: 0.052, shiftAmp: 0.14, freq: 1.45 },
      );
    }

    if (oakTrees.length > 0) {
      const trunkGeo = makeVoxelBox(0.84, 2.7, 0.84, 1.0);
      const canopyGeo = buildVoxelOakCanopyGeo();
      const trunkMesh = makeInstanced(
        trunkGeo,
        texturedMat(tex.oakBark, 0.92),
        oakTrees,
        [0xf5e6d2, 0xe2d0ba],
        true,
        true,
        1.2,
      );
      const canopyMesh = makeInstanced(
        canopyGeo,
        texturedMat(tex.spruceLeaves, 0.86),
        oakTrees,
        [0xaaff88, 0x99eb78, 0xc2ff82],
        true,
        true,
        2.85,
      );
      group.add(trunkMesh, canopyMesh);
      swayLayers.push({
        mesh: canopyMesh,
        placements: toSwayPlacements(oakTrees),
        localOffsetY: 2.85,
        swayAmp: 0.03,
        shiftAmp: 0.075,
        freq: 1.38,
      });
    }

    // Blocky mossy leaf bushes
    const bushes = scatterPositions(
      rng,
      terrain,
      Math.round(86 * density),
      13,
      playableMaxR,
      0.8,
      0.7,
      1.25,
      allTrees,
      2.8,
    );
    if (bushes.length > 0) {
      const bushGeo = buildVoxelBushGeo();
      const bushMesh = makeInstanced(
        bushGeo,
        texturedMat(tex.spruceLeaves, 0.88),
        bushes,
        [0xbcf79e, 0xd8ffc2, 0x9ce388],
        true,
        true,
        0,
      );
      group.add(bushMesh);
      swayLayers.push({
        mesh: bushMesh,
        placements: toSwayPlacements(bushes),
        localOffsetY: 0,
        swayAmp: 0.032,
        shiftAmp: 0.02,
        freq: 1.85,
      });
    }

    // Blocky mossy cobblestone boulders
    const rocks = scatterPositions(
      rng,
      terrain,
      Math.round(60 * density),
      15,
      terrain.arenaRadius - 5,
      0.55,
      0.75,
      2.0,
      allTrees,
      4.2,
    );
    if (rocks.length > 0) {
      const rockGeo = buildVoxelBoulderGeo();
      group.add(
        makeInstanced(
          rockGeo,
          texturedMat(tex.mossyCobble, 0.92),
          rocks,
          [0xe2e8e2, 0xcfd8cf, 0xf0f4ee],
          true,
          true,
          0,
        ),
      );
    }

    // Mossy stone-brick dungeon ruins topped with flickering voxel torches!
    const ruins = scatterPositions(
      rng,
      terrain,
      Math.round(24 * density),
      20,
      playableMaxR - 4,
      0.86,
      0.92,
      1.42,
      allTrees,
      8.8,
    );
    if (ruins.length > 0) {
      const plinth = makeVoxelBox(1.9, 0.65, 1.9, 1.2);
      plinth.translate(0, 0.28, 0);
      const col = makeVoxelBox(1.18, 4.1, 1.18, 1.2);
      col.translate(0, 2.55, 0);
      const cap = makeVoxelBox(1.56, 0.52, 1.56, 1.2);
      cap.translate(0, 4.78, 0);
      const ruinGeo = mergeSimpleGeometries([plinth, col, cap]);
      plinth.dispose();
      col.dispose();
      cap.dispose();

      // Square wooden torch stick mounted atop the ruin
      const torchStickGeo = makeVoxelBox(0.22, 0.85, 0.22, 0.6);
      torchStickGeo.translate(0, 5.42, 0);

      // Flickering amber-gold voxel flame cube!
      const flameOuter = new THREE.BoxGeometry(0.38, 0.42, 0.38);
      flameOuter.translate(0, 5.95, 0);
      const flameTop = new THREE.BoxGeometry(0.22, 0.24, 0.22);
      flameTop.translate(0, 6.24, 0);
      const flameGeo = mergeSimpleGeometries([flameOuter, flameTop]);
      flameOuter.dispose();
      flameTop.dispose();

      const torchFlameMat = new THREE.MeshStandardMaterial({
        color: 0xffc84a,
        emissive: 0xff6e14,
        emissiveIntensity: 1.75,
        flatShading: true,
        roughness: 0.2,
        metalness: 0.05,
      });
      pulseMaterials.push({
        material: torchFlameMat,
        baseIntensity: 1.75,
        pulseAmp: 0.65,
        speed: 7.4,
        phaseOffset: 0.3,
      });

      group.add(
        makeInstanced(
          ruinGeo,
          texturedMat(tex.mossyCobble, 0.9),
          ruins,
          [0xe6ece4, 0xd4dcd2, 0xf2f5ee],
          true,
          true,
          0,
        ),
        makeInstanced(
          torchStickGeo,
          texturedMat(tex.oakBark, 0.9),
          ruins,
          [0xd9b896, 0xc7a380],
          true,
          false,
          0,
        ),
        makeInstanced(
          flameGeo,
          torchFlameMat,
          ruins,
          [0xffd65c, 0xff9b32, 0xffe484],
          false,
          false,
          0,
        ),
      );
    }

    // Blocky Minecraft grass tufts
    const grassTufts = scatterPositions(
      rng,
      terrain,
      Math.round(205 * density),
      10.5,
      playableMaxR - 2,
      0.84,
      0.7,
      1.32,
      [],
      1.7,
    );
    if (grassTufts.length > 0) {
      const tuftGeo = buildVoxelGrassTuftGeo();
      const tuftMesh = makeInstanced(
        tuftGeo,
        plainMat(0.88),
        grassTufts,
        [0x59b848, 0x72cc50, 0x469e42, 0x8ad954],
        false,
        true,
        0,
      );
      group.add(tuftMesh);
      swayLayers.push({
        mesh: tuftMesh,
        placements: toSwayPlacements(grassTufts),
        localOffsetY: 0,
        swayAmp: 0.1,
        shiftAmp: 0,
        freq: 2.35,
      });
    }

    // Pixelated red & yellow Minecraft flowers (poppies & dandelions!)
    const flowers = scatterPositions(
      rng,
      terrain,
      140,
      11,
      playableMaxR - 2,
      0.88,
      0.85,
      1.38,
      [],
      1.5,
    );
    if (flowers.length > 0) {
      const stemGeo = new THREE.BoxGeometry(0.08, 0.4, 0.08);
      stemGeo.translate(0, 0.2, 0);
      const bloomGeo = buildVoxelFlowerHeadGeo();
      const stemMesh = makeInstanced(
        stemGeo,
        plainMat(0.86),
        flowers,
        [0x44963c, 0x55ab44],
        false,
        false,
        0,
      );
      const bloomMesh = makeInstanced(
        bloomGeo,
        new THREE.MeshBasicMaterial({ color: 0xffffff }),
        flowers,
        [0xef3535, 0xffd93b, 0xff4c4c, 0xffe55c, 0xfff5db],
        false,
        false,
        0,
      );
      group.add(stemMesh, bloomMesh);

      const flowerSway = toSwayPlacements(flowers);
      swayLayers.push(
        { mesh: stemMesh, placements: flowerSway, localOffsetY: 0, swayAmp: 0.11, shiftAmp: 0, freq: 2.55 },
        { mesh: bloomMesh, placements: flowerSway, localOffsetY: 0, swayAmp: 0.11, shiftAmp: 0, freq: 2.55 },
      );
    }
  } else if (biome.id === 'dunes') {
    // --- Desert Temple: Blocky Minecraft Cacti, Chiseled Sandstone Arches/Columns,
    //     Flickering Fire Braziers, and Terracotta Block Clusters ---
    const cacti = scatterPositions(
      rng,
      terrain,
      Math.round(92 * density),
      15,
      playableMaxR,
      0.82,
      0.85,
      1.48,
      [],
      5.0,
    );
    if (cacti.length > 0) {
      const cactusGeo = buildVoxelCactusGeo();
      const cactusMesh = makeInstanced(
        cactusGeo,
        texturedMat(tex.spruceLeaves, 0.88),
        cacti,
        [0x72c856, 0x5eb348, 0x86d660],
        true,
        true,
        0,
      );
      group.add(cactusMesh);
      swayLayers.push({
        mesh: cactusMesh,
        placements: toSwayPlacements(cacti),
        localOffsetY: 0,
        swayAmp: 0.018,
        shiftAmp: 0,
        freq: 1.2,
      });
    }

    // Chiseled sandstone stepped temple arches
    const arches = scatterPositions(
      rng,
      terrain,
      Math.round(18 * density),
      23,
      playableMaxR - 5,
      0.84,
      0.92,
      1.45,
      cacti,
      11.0,
    );
    if (arches.length > 0) {
      const archGeo = buildVoxelTempleArchGeo();
      const goldBandL = makeVoxelBox(1.42, 0.34, 1.42, 1.0);
      goldBandL.translate(-2.2, 3.2, 0);
      const goldBandR = makeVoxelBox(1.42, 0.34, 1.42, 1.0);
      goldBandR.translate(2.2, 3.2, 0);
      const keystone = makeVoxelBox(0.76, 0.76, 1.72, 0.8);
      keystone.translate(0, 5.75, 0);
      const trimGeo = mergeSimpleGeometries([goldBandL, goldBandR, keystone]);
      goldBandL.dispose();
      goldBandR.dispose();
      keystone.dispose();

      const archGoldMat = new THREE.MeshStandardMaterial({
        color: 0xffdc78,
        map: tex.goldTrim,
        emissive: 0xff921c,
        emissiveIntensity: 0.72,
        flatShading: true,
        roughness: 0.32,
        metalness: 0.62,
      });
      pulseMaterials.push({
        material: archGoldMat,
        baseIntensity: 0.72,
        pulseAmp: 0.38,
        speed: 2.2,
        phaseOffset: 0.8,
      });

      group.add(
        makeInstanced(
          archGeo,
          texturedMat(tex.sandstoneBrick, 0.88),
          arches,
          [0xfdf0da, 0xf2dfc0, 0xfff5e4],
          true,
          true,
          0,
        ),
        makeInstanced(trimGeo, archGoldMat, arches, [0xffe082, 0xffca4a], false, false, 0),
      );
    }

    // Chiseled sandstone columns & flickering dungeon fire braziers
    const braziers = scatterPositions(
      rng,
      terrain,
      Math.round(22 * density),
      20,
      playableMaxR - 5,
      0.85,
      0.9,
      1.35,
      arches,
      9.2,
    );
    if (braziers.length > 0) {
      const pedBase = makeVoxelBox(1.8, 0.65, 1.8, 1.2);
      pedBase.translate(0, 0.3, 0);
      const pedShaft = makeVoxelBox(1.18, 3.1, 1.18, 1.2);
      pedShaft.translate(0, 2.1, 0);
      const pedBowl = makeVoxelBox(1.65, 0.55, 1.65, 1.2);
      pedBowl.translate(0, 3.85, 0);
      const brazierGeo = mergeSimpleGeometries([pedBase, pedShaft, pedBowl]);
      pedBase.dispose();
      pedShaft.dispose();
      pedBowl.dispose();

      const rimGeo = makeVoxelBox(1.76, 0.24, 1.76, 1.0);
      rimGeo.translate(0, 4.18, 0);

      const fireLow = new THREE.BoxGeometry(0.95, 0.62, 0.95);
      fireLow.translate(0, 4.46, 0);
      const fireMid = new THREE.BoxGeometry(0.62, 0.58, 0.62);
      fireMid.translate(0, 4.95, 0);
      const fireTip = new THREE.BoxGeometry(0.32, 0.38, 0.32);
      fireTip.translate(0, 5.36, 0);
      const fireGeo = mergeSimpleGeometries([fireLow, fireMid, fireTip]);
      fireLow.dispose();
      fireMid.dispose();
      fireTip.dispose();

      const brazierFireMat = new THREE.MeshStandardMaterial({
        color: 0xffb840,
        emissive: 0xff5a12,
        emissiveIntensity: 1.85,
        flatShading: true,
        roughness: 0.18,
        metalness: 0.05,
      });
      pulseMaterials.push({
        material: brazierFireMat,
        baseIntensity: 1.85,
        pulseAmp: 0.72,
        speed: 8.2,
        phaseOffset: 1.4,
      });

      group.add(
        makeInstanced(
          brazierGeo,
          texturedMat(tex.sandstoneBrick, 0.88),
          braziers,
          [0xfbeed6, 0xecd7b5],
          true,
          true,
          0,
        ),
        makeInstanced(
          rimGeo,
          texturedMat(tex.obsidian, 0.72, 0.22),
          braziers,
          [0xc8c0d4, 0xb8b0c4],
          true,
          true,
          0,
        ),
        makeInstanced(
          fireGeo,
          brazierFireMat,
          braziers,
          [0xffc64a, 0xff8a24, 0xffe278],
          false,
          false,
          0,
        ),
      );
    }

    // Terracotta block clusters (classic Minecraft Desert Temple orange/ochre/turquoise blocks)
    const terracotta = scatterPositions(
      rng,
      terrain,
      Math.round(58 * density),
      14,
      playableMaxR - 3,
      0.76,
      0.72,
      1.42,
      cacti,
      4.2,
    );
    if (terracotta.length > 0) {
      const terraGeo = buildVoxelTerracottaStackGeo();
      group.add(
        makeInstanced(
          terraGeo,
          texturedMat(tex.sandstoneBrick, 0.86),
          terracotta,
          [0xd96b38, 0xc2542b, 0xe89a4a, 0x3da8a4, 0xb8462c],
          true,
          true,
          0,
        ),
      );
    }

    // Blocky sandstone rubble boulders
    const rocks = scatterPositions(
      rng,
      terrain,
      Math.round(64 * density),
      14,
      terrain.arenaRadius - 4,
      0.52,
      0.8,
      2.1,
      cacti,
      4.0,
    );
    if (rocks.length > 0) {
      const rockGeo = buildVoxelBoulderGeo();
      group.add(
        makeInstanced(
          rockGeo,
          texturedMat(tex.sandstoneBrick, 0.92),
          rocks,
          [0xe2b484, 0xd49c68, 0xf0c998],
          true,
          true,
          0,
        ),
      );
    }

    // Blocky desert dry twigs / dead bushes
    const shrubs = scatterPositions(
      rng,
      terrain,
      90,
      12,
      playableMaxR - 2,
      0.85,
      0.65,
      1.15,
      [],
      2.2,
    );
    if (shrubs.length > 0) {
      const twigGeo = buildVoxelGrassTuftGeo();
      const shrubMesh = makeInstanced(
        twigGeo,
        plainMat(0.92),
        shrubs,
        [0x9e7840, 0x876332, 0xb28b4c],
        false,
        true,
        0,
      );
      group.add(shrubMesh);
      swayLayers.push({
        mesh: shrubMesh,
        placements: toSwayPlacements(shrubs),
        localOffsetY: 0,
        swayAmp: 0.05,
        shiftAmp: 0,
        freq: 1.95,
      });
    }
  } else if (biome.id === 'frostbite') {
    // --- Lone Fortress / Creeping Winter: Snow-Capped Blocky Spruce Trees,
    //     Glowing Packed-Ice Voxel Spires, Frozen Stone-Brick Fortress Battlements
    //     with Glowing Blue Soul Lanterns ---
    const pines = scatterPositions(
      rng,
      terrain,
      Math.round(104 * density),
      16,
      playableMaxR,
      0.82,
      0.86,
      1.54,
      [],
      5.1,
    );
    if (pines.length > 0) {
      const trunkGeo = makeVoxelBox(0.76, 2.8, 0.76, 1.0);
      const t1Geo = buildVoxelSpruceTierGeo(3.15, 1.1, 2.4, 0.82);
      const t2Geo = buildVoxelSpruceTierGeo(2.2, 1.0, 1.56, 0.74);
      const t3Geo = buildVoxelSpruceTierGeo(1.26, 0.8, 0.66, 0.66);

      // Thick snowy voxel slabs sitting squarely atop each blocky tier
      const s1Geo = makeVoxelBox(2.55, 0.24, 2.55, 1.2);
      s1Geo.translate(0, 1.48, 0);
      const s2Geo = makeVoxelBox(1.72, 0.24, 1.72, 1.2);
      s2Geo.translate(0, 1.32, 0);
      const s3Geo = makeVoxelBox(0.76, 0.24, 0.76, 1.0);
      s3Geo.translate(0, 1.16, 0);

      const snowMat = texturedMat(tex.snowBlock, 0.76, 0.04);
      const snowPalette = [0xf6fbff, 0xe8f5ff, 0xdcf0ff];

      const trunkMesh = makeInstanced(
        trunkGeo,
        texturedMat(tex.oakBark, 0.92),
        pines,
        [0xa29ca6, 0x8e8894],
        true,
        true,
        1.25,
      );
      const t1Mesh = makeInstanced(
        t1Geo,
        texturedMat(tex.snowLeaves, 0.86),
        pines,
        [0xd8f0f6, 0xcce8f2, 0xe4f7fc],
        true,
        true,
        2.6,
      );
      const t2Mesh = makeInstanced(
        t2Geo,
        texturedMat(tex.snowLeaves, 0.86),
        pines,
        [0xe2f6fb, 0xd6eef6, 0xecfbff],
        true,
        true,
        4.35,
      );
      const t3Mesh = makeInstanced(
        t3Geo,
        texturedMat(tex.snowLeaves, 0.84),
        pines,
        [0xecfaff, 0xe0f5fc, 0xf4fdff],
        true,
        true,
        5.9,
      );
      const s1Mesh = makeInstanced(s1Geo, snowMat, pines, snowPalette, false, true, 2.6);
      const s2Mesh = makeInstanced(s2Geo, snowMat, pines, snowPalette, false, true, 4.35);
      const s3Mesh = makeInstanced(s3Geo, snowMat, pines, snowPalette, false, true, 5.9);
      group.add(trunkMesh, t1Mesh, t2Mesh, t3Mesh, s1Mesh, s2Mesh, s3Mesh);

      const pineSway = toSwayPlacements(pines);
      swayLayers.push(
        { mesh: t1Mesh, placements: pineSway, localOffsetY: 2.6, swayAmp: 0.02, shiftAmp: 0.042, freq: 1.55 },
        { mesh: s1Mesh, placements: pineSway, localOffsetY: 2.6, swayAmp: 0.02, shiftAmp: 0.042, freq: 1.55 },
        { mesh: t2Mesh, placements: pineSway, localOffsetY: 4.35, swayAmp: 0.034, shiftAmp: 0.085, freq: 1.55 },
        { mesh: s2Mesh, placements: pineSway, localOffsetY: 4.35, swayAmp: 0.034, shiftAmp: 0.085, freq: 1.55 },
        { mesh: t3Mesh, placements: pineSway, localOffsetY: 5.9, swayAmp: 0.048, shiftAmp: 0.13, freq: 1.55 },
        { mesh: s3Mesh, placements: pineSway, localOffsetY: 5.9, swayAmp: 0.048, shiftAmp: 0.13, freq: 1.55 },
      );
    }

    // Glowing cyan packed-ice voxel spires
    const spires = scatterPositions(
      rng,
      terrain,
      Math.round(62 * density),
      15,
      playableMaxR - 2,
      0.72,
      0.8,
      1.5,
      pines,
      4.4,
    );
    if (spires.length > 0) {
      const spireGeo = buildVoxelPackedIceSpireGeo();
      const spireMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex.packedIce,
        emissive: 0x1fd4ff,
        emissiveIntensity: 0.62,
        flatShading: true,
        roughness: 0.18,
        metalness: 0.2,
      });
      pulseMaterials.push({
        material: spireMat,
        baseIntensity: 0.62,
        pulseAmp: 0.34,
        speed: 1.9,
        phaseOffset: 0.5,
      });
      group.add(
        makeInstanced(
          spireGeo,
          spireMat,
          spires,
          [0xd8faff, 0xb8f4ff, 0x9ceeff, 0xecfdff],
          true,
          false,
          0,
        ),
      );
    }

    // Frozen stone-brick fortress battlements with glowing blue Soul Lanterns!
    const battlements = scatterPositions(
      rng,
      terrain,
      Math.round(22 * density),
      21,
      playableMaxR - 5,
      0.85,
      0.9,
      1.38,
      pines,
      9.4,
    );
    if (battlements.length > 0) {
      const towerGeo = buildVoxelFortressBattlementGeo();

      // Iron soul-lantern cage perched atop battlement center
      const lanternBase = new THREE.BoxGeometry(0.62, 0.16, 0.62);
      lanternBase.translate(0, 5.45, 0);
      const lanternCap = new THREE.BoxGeometry(0.66, 0.16, 0.66);
      lanternCap.translate(0, 6.22, 0);
      const lanternTop = new THREE.BoxGeometry(0.32, 0.18, 0.32);
      lanternTop.translate(0, 6.38, 0);
      const lanternFrameGeo = mergeSimpleGeometries([lanternBase, lanternCap, lanternTop]);
      lanternBase.dispose();
      lanternCap.dispose();
      lanternTop.dispose();

      const soulCoreGeo = new THREE.BoxGeometry(0.46, 0.62, 0.46);
      soulCoreGeo.translate(0, 5.84, 0);

      const soulFlameMat = new THREE.MeshStandardMaterial({
        color: 0x7efaff,
        emissive: 0x1ee6ff,
        emissiveIntensity: 1.85,
        flatShading: true,
        roughness: 0.15,
        metalness: 0.08,
      });
      pulseMaterials.push({
        material: soulFlameMat,
        baseIntensity: 1.85,
        pulseAmp: 0.68,
        speed: 4.8,
        phaseOffset: 1.6,
      });

      group.add(
        makeInstanced(
          towerGeo,
          texturedMat(tex.mossyCobble, 0.88),
          battlements,
          [0xa8c2dc, 0x94b0cc, 0xbad2ea],
          true,
          true,
          0,
        ),
        makeInstanced(
          lanternFrameGeo,
          texturedMat(tex.ironArmor, 0.42, 0.65),
          battlements,
          [0x3a4654, 0x2c3642],
          true,
          false,
          0,
        ),
        makeInstanced(
          soulCoreGeo,
          soulFlameMat,
          battlements,
          [0x72f8ff, 0x9efbff, 0x4ae8ff],
          false,
          false,
          0,
        ),
      );
    }

    // Blocky frozen granite boulders with snow-block caps
    const boulders = scatterPositions(
      rng,
      terrain,
      Math.round(70 * density),
      14,
      terrain.arenaRadius - 4,
      0.52,
      0.8,
      2.05,
      pines,
      4.0,
    );
    if (boulders.length > 0) {
      const rockGeo = buildVoxelBoulderGeo();
      const snowCapGeo = makeVoxelBox(1.38, 0.24, 1.18, 1.1);
      snowCapGeo.translate(0, 0.86, 0);
      group.add(
        makeInstanced(
          rockGeo,
          texturedMat(tex.mossyCobble, 0.9),
          boulders,
          [0x9ab2ca, 0x88a2bc, 0xadc4da],
          true,
          true,
          0,
        ),
        makeInstanced(
          snowCapGeo,
          texturedMat(tex.snowBlock, 0.78),
          boulders,
          [0xf0f9ff, 0xe0f2ff],
          false,
          true,
          0,
        ),
      );
    }

    // Low blocky packed-ice frost clusters
    const shards = scatterPositions(
      rng,
      terrain,
      Math.round(105 * density),
      11,
      playableMaxR - 2,
      0.8,
      0.7,
      1.32,
      [],
      2.1,
    );
    if (shards.length > 0) {
      const s1 = makeVoxelBox(0.32, 0.88, 0.32, 0.6);
      s1.translate(0, 0.44, 0);
      const s2 = makeVoxelBox(0.24, 0.56, 0.24, 0.6);
      s2.translate(0.24, 0.28, 0.1);
      const s3 = makeVoxelBox(0.22, 0.46, 0.22, 0.6);
      s3.translate(-0.2, 0.23, -0.12);
      const shardGeo = mergeSimpleGeometries([s1, s2, s3]);
      s1.dispose();
      s2.dispose();
      s3.dispose();

      const shardMat = new THREE.MeshStandardMaterial({
        color: 0xffffff,
        map: tex.packedIce,
        emissive: 0x36d8ff,
        emissiveIntensity: 0.45,
        flatShading: true,
        roughness: 0.2,
        metalness: 0.18,
      });
      pulseMaterials.push({
        material: shardMat,
        baseIntensity: 0.45,
        pulseAmp: 0.24,
        speed: 2.2,
        phaseOffset: 2.4,
      });
      group.add(
        makeInstanced(
          shardGeo,
          shardMat,
          shards,
          [0xbcf8ff, 0xdcfcff, 0x8aeaff],
          false,
          true,
          0,
        ),
      );
    }
  }

  group.userData.swayLayers = swayLayers;
  group.userData.pulseMaterials = pulseMaterials;
  return group;
}

// ---------------------------------------------------------------------------
// 7 Minecraft Dungeons Voxel Interactables
// ---------------------------------------------------------------------------

export function createInteractableMesh(entity: InteractableEntity): THREE.Group {
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  group.position.set(entity.pos.x, entity.pos.y, entity.pos.z);
  group.userData.kind = entity.kind;

  if (entity.kind === 'pot') {
    // Decorated Ceramic Dungeon Pot (chunky blocky terracotta-blue voxel urn + square neck rim)
    const blueCeramicMat = voxelMat(0x2c6ed6, { roughness: 0.42, metalness: 0.12 });
    const terracottaMat = voxelMat(0xb8623c, { roughness: 0.65, metalness: 0.06 });
    const goldMat = voxelMat(0xf5c94c, { map: tex.goldTrim, roughness: 0.34, metalness: 0.56 });
    const insideMat = voxelMat(0x13223e, { roughness: 0.92 });

    const base = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.18, 0.58), terracottaMat);
    base.position.y = 0.09;
    const belly = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.56, 0.84), blueCeramicMat);
    belly.position.y = 0.46;
    const stripeLow = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.1, 0.88), terracottaMat);
    stripeLow.position.y = 0.3;
    const stripeMid = new THREE.Mesh(new THREE.BoxGeometry(0.89, 0.1, 0.89), goldMat);
    stripeMid.position.y = 0.56;
    const shoulder = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.14, 0.66), terracottaMat);
    shoulder.position.y = 0.8;
    const neck = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.18, 0.46), blueCeramicMat);
    neck.position.y = 0.94;
    const rim = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.11, 0.58), goldMat);
    rim.position.y = 1.05;
    const hole = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.04, 0.36), insideMat);
    hole.position.y = 1.1;

    group.add(base, belly, stripeLow, stripeMid, shoulder, neck, rim, hole);
    enableShadows(group, true, true);
    return group;
  }

  if (entity.kind === 'chest') {
    // Iconic Minecraft Dungeons Gold Fancy Chest (dungeonWood + goldTrim + chunky hinged voxel lid!)
    const woodMat = voxelMat(0xe2b27c, { map: tex.dungeonWood, roughness: 0.78, metalness: 0.06 });
    const goldMat = voxelMat(0xffd24a, {
      map: tex.goldTrim,
      roughness: 0.28,
      metalness: 0.72,
      emissive: 0xa86c00,
      emissiveIntensity: 0.32,
    });
    const gemMat = voxelMat(0x42ffae, {
      emissive: 0x1ee88c,
      emissiveIntensity: 1.5,
      roughness: 0.2,
    });
    const glowMat = new THREE.MeshBasicMaterial({
      color: 0xffe46b,
      transparent: true,
      opacity: 0.22,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    const body = new THREE.Mesh(makeVoxelBox(1.48, 0.7, 0.98, 0.8), woodMat);
    body.position.y = 0.35;
    const baseTrim = new THREE.Mesh(makeVoxelBox(1.58, 0.14, 1.08, 0.8), goldMat);
    baseTrim.position.y = 0.08;
    const midTrim = new THREE.Mesh(makeVoxelBox(1.56, 0.12, 1.06, 0.8), goldMat);
    midTrim.position.y = 0.66;

    // 4 chunky gilded corner brackets
    const cornerGeo = new THREE.BoxGeometry(0.16, 0.72, 0.16);
    for (const [cx, cz] of [
      [-0.71, -0.46],
      [0.71, -0.46],
      [-0.71, 0.46],
      [0.71, 0.46],
    ] as [number, number][]) {
      const corner = new THREE.Mesh(cornerGeo, goldMat);
      corner.position.set(cx, 0.36, cz);
      group.add(corner);
    }

    // Iconic front golden latch/clasp + emerald pixel lock
    const clasp = new THREE.Mesh(makeVoxelBox(0.28, 0.34, 0.16, 0.5), goldMat);
    clasp.position.set(0, 0.58, 0.52);
    const lockGem = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.14, 0.06), gemMat);
    lockGem.position.set(0, 0.58, 0.59);

    // Chunky hinged voxel lid pivoted cleanly at back edge
    const lidPivot = new THREE.Group();
    lidPivot.position.set(0, 0.7, -0.49);
    const lidLower = new THREE.Mesh(makeVoxelBox(1.52, 0.24, 1.02, 0.8), woodMat);
    lidLower.position.set(0, 0.12, 0.49);
    const lidCrown = new THREE.Mesh(makeVoxelBox(1.44, 0.14, 0.76, 0.8), woodMat);
    lidCrown.position.set(0, 0.3, 0.49);
    const lidRim = new THREE.Mesh(makeVoxelBox(1.58, 0.1, 1.08, 0.8), goldMat);
    lidRim.position.set(0, 0.04, 0.49);
    const lidBandL = new THREE.Mesh(makeVoxelBox(0.18, 0.39, 1.08, 0.6), goldMat);
    lidBandL.position.set(-0.56, 0.2, 0.49);
    const lidBandR = new THREE.Mesh(makeVoxelBox(0.18, 0.39, 1.08, 0.6), goldMat);
    lidBandR.position.set(0.56, 0.2, 0.49);
    const lidTopBar = new THREE.Mesh(makeVoxelBox(1.52, 0.08, 0.22, 0.6), goldMat);
    lidTopBar.position.set(0, 0.38, 0.49);
    lidPivot.add(lidLower, lidCrown, lidRim, lidBandL, lidBandR, lidTopBar);

    // Square pixel beacon beam + floating golden voxel cube
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.82, 18, 4, 1, true), glowMat);
    beam.position.y = 9.0;
    beam.rotation.y = Math.PI / 4;
    const gem = new THREE.Mesh(
      new THREE.BoxGeometry(0.32, 0.32, 0.32),
      new THREE.MeshBasicMaterial({ color: 0xfff3a3 }),
    );
    gem.position.y = 1.65;

    // Warm inner treasure glow revealed on spring-open
    const innerGlow = new THREE.Mesh(
      new THREE.PlaneGeometry(1.26, 0.78),
      new THREE.MeshBasicMaterial({
        color: 0xffef8a,
        transparent: true,
        opacity: 0.78,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    innerGlow.rotation.x = -Math.PI / 2;
    innerGlow.position.y = 0.7;

    // Square pixel sparkle cubes spiraling around the Fancy Chest
    const sparklesGroup = new THREE.Group();
    const sparkleGeo = new THREE.BoxGeometry(0.12, 0.12, 0.12);
    const sparkleMat = new THREE.MeshBasicMaterial({
      color: 0xfff5b8,
      transparent: true,
      opacity: 0.92,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const sparklePhases: number[] = [];
    for (let i = 0; i < 6; i++) {
      const mote = new THREE.Mesh(sparkleGeo, sparkleMat);
      sparklesGroup.add(mote);
      sparklePhases.push((i / 6) * Math.PI * 2);
    }

    group.add(body, baseTrim, midTrim, clasp, lockGem, innerGlow, lidPivot, beam, gem, sparklesGroup);
    group.userData.lid = lidPivot;
    group.userData.beam = beam;
    group.userData.crystal = gem;
    group.userData.innerGlow = innerGlow;
    group.userData.sparkles = sparklesGroup;
    group.userData.sparklePhases = sparklePhases;
    group.userData.lidAngle = entity.used ? -1.85 : 0;
    group.userData.lidVel = 0;
    group.userData.wasUsed = entity.used;
    group.userData.openBurst = 0;
    enableShadows(body, true, true);
    enableShadows(lidPivot, true, false);
    return group;
  }

  if (entity.kind === 'shrine') {
    // Enchantment Altar / Beacon Shrine (stepped mossyCobble block plinth + glowing rune crystal + pixel rings)
    const sType = entity.shrineType ?? 'charge';
    const primaryHex =
      sType === 'charge' ? 0x2bf0a8 : sType === 'greed' ? 0xff3b52 : 0x3b9cff;
    const secondaryHex =
      sType === 'charge' ? 0x8effdc : sType === 'greed' ? 0xffc83b : 0x7ef0ff;

    const stoneMat = voxelMat(0xdce2da, { map: tex.mossyCobble, roughness: 0.88, metalness: 0.06 });
    const trimMat = voxelMat(secondaryHex, {
      map: tex.goldTrim,
      roughness: 0.32,
      metalness: 0.55,
      emissive: primaryHex,
      emissiveIntensity: 0.65,
    });
    const crystalMat = voxelMat(primaryHex, {
      roughness: 0.18,
      metalness: 0.2,
      emissive: primaryHex,
      emissiveIntensity: 1.55,
    });

    // Stepped square mossyCobble Enchantment Altar plinth
    const baseStep = new THREE.Mesh(makeVoxelBox(2.5, 0.44, 2.5, 1.2), stoneMat);
    baseStep.position.y = 0.22;
    const midStep = new THREE.Mesh(makeVoxelBox(1.85, 0.38, 1.85, 1.1), stoneMat);
    midStep.position.y = 0.62;
    const pillar = new THREE.Mesh(makeVoxelBox(1.06, 2.1, 1.06, 1.1), stoneMat);
    pillar.position.y = 1.84;
    const altarCap = new THREE.Mesh(makeVoxelBox(1.48, 0.36, 1.48, 1.0), stoneMat);
    altarCap.position.y = 2.95;
    const runeStrip = new THREE.Mesh(new THREE.BoxGeometry(1.14, 0.24, 1.14), trimMat);
    runeStrip.position.y = 1.86;
    const collar = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.12, 1.56), trimMat);
    collar.position.y = 3.14;

    const crystalGroup = new THREE.Group();
    crystalGroup.position.y = 3.82;
    if (sType === 'magnet') {
      // Blocky voxel U-magnet floating above Enchantment Altar
      const baseBar = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.24, 0.28), crystalMat);
      baseBar.position.y = -0.26;
      const armL = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.62, 0.28), crystalMat);
      armL.position.set(-0.34, 0.08, 0);
      const armR = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.62, 0.28), crystalMat);
      armR.position.set(0.34, 0.08, 0);
      const tipL = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.3), trimMat);
      tipL.position.set(-0.34, 0.44, 0);
      const tipR = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.22, 0.3), trimMat);
      tipR.position.set(0.34, 0.44, 0);
      crystalGroup.add(baseBar, armL, armR, tipL, tipR);
    } else {
      // Blocky floating Minecraft Beacon Crystal Cube + inner rune core
      const gem = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.68), crystalMat);
      gem.rotation.set(Math.PI / 4, Math.PI / 4, 0);
      const crown = makeSquarePixelFrame(1.12, 0.09, 0.09, trimMat);
      crown.rotation.x = Math.PI / 2;
      crystalGroup.add(gem, crown);
    }

    // Counter-rotating square pixel energy rings
    const energyRingMat = new THREE.MeshBasicMaterial({
      color: secondaryHex,
      transparent: true,
      opacity: 0.68,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const haloRingA = makeSquarePixelFrame(1.75, 0.08, 0.08, energyRingMat);
    haloRingA.position.y = 3.82;
    haloRingA.rotation.x = Math.PI * 0.35;
    const haloRingB = makeSquarePixelFrame(2.15, 0.07, 0.07, energyRingMat);
    haloRingB.position.y = 3.82;
    haloRingB.rotation.x = -Math.PI * 0.32;

    // Square Minecraft Beacon sky beam!
    const beaconMat = new THREE.MeshBasicMaterial({
      color: primaryHex,
      transparent: true,
      opacity: 0.17,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const shrineBeacon = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.52, 26, 4, 1, true), beaconMat);
    shrineBeacon.position.y = 13.0;
    shrineBeacon.rotation.y = Math.PI / 4;

    group.add(
      baseStep,
      midStep,
      pillar,
      altarCap,
      runeStrip,
      collar,
      crystalGroup,
      haloRingA,
      haloRingB,
      shrineBeacon,
    );
    group.userData.crystal = crystalGroup;
    group.userData.haloRingA = haloRingA;
    group.userData.haloRingB = haloRingB;
    group.userData.beacon = shrineBeacon;
    group.userData.trimMat = trimMat;
    group.userData.shrineType = sType;

    // Ground zone ring (Charge Shrine capture perimeter)
    const ringRadius = Math.max(2.2, entity.radius > 1 ? entity.radius : 4.2);
    const outerRingMat = new THREE.MeshBasicMaterial({
      color: primaryHex,
      transparent: true,
      opacity: sType === 'charge' ? 0.62 : 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const outerRing = new THREE.Mesh(new THREE.RingGeometry(ringRadius - 0.24, ringRadius, 8), outerRingMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.12;
    group.add(outerRing);
    group.userData.ring = outerRing;

    const pulseRingMat = new THREE.MeshBasicMaterial({
      color: secondaryHex,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const outerPulseRing = new THREE.Mesh(
      new THREE.RingGeometry(ringRadius - 0.55, ringRadius - 0.4, 8),
      pulseRingMat,
    );
    outerPulseRing.rotation.x = -Math.PI / 2;
    outerPulseRing.position.y = 0.13;
    group.add(outerPulseRing);
    group.userData.outerPulseRing = outerPulseRing;

    if (sType === 'charge') {
      const progressMat = new THREE.MeshBasicMaterial({
        color: secondaryHex,
        transparent: true,
        opacity: 0.36,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      const progressDisc = new THREE.Mesh(new THREE.CircleGeometry(ringRadius - 0.2, 8), progressMat);
      progressDisc.rotation.x = -Math.PI / 2;
      progressDisc.position.y = 0.1;
      progressDisc.scale.set(0.01, 0.01, 1);
      group.add(progressDisc);
      group.userData.progressRing = progressDisc;
    }

    enableShadows(baseStep, true, true);
    enableShadows(midStep, true, true);
    enableShadows(pillar, true, true);
    enableShadows(altarCap, true, true);
    return group;
  }

  if (entity.kind === 'microwave') {
    // Voxel Microwave Forge (blocky teal-iron forge box on dungeonWood crate + glowing cyan window + spinning voxel turntable + relic cube)
    const crateWoodMat = voxelMat(0xdca870, { map: tex.dungeonWood, roughness: 0.84, metalness: 0.04 });
    const crateFrameMat = voxelMat(0x6b4120, { map: tex.oakBark, roughness: 0.88, metalness: 0.04 });
    const steelMat = voxelMat(0xc4d6da, { map: tex.ironArmor, roughness: 0.34, metalness: 0.62 });
    const tealShellMat = voxelMat(0x30989c, { map: tex.ironArmor, roughness: 0.4, metalness: 0.42 });
    const darkInteriorMat = voxelMat(0x16242c, { roughness: 0.78, metalness: 0.15 });
    const panelMat = voxelMat(0x1e2b33, { roughness: 0.55, metalness: 0.3 });
    const chromeMat = voxelMat(0xe2eef2, { roughness: 0.22, metalness: 0.82 });
    const buttonMat = voxelMat(0xdce8e6, { roughness: 0.45, metalness: 0.1 });
    const startBtnMat = voxelMat(0xffa73b, {
      roughness: 0.35,
      metalness: 0.2,
      emissive: 0xd96b00,
      emissiveIntensity: 0.45,
    });
    const displayMat = voxelMat(0x52f2ff, {
      roughness: 0.2,
      metalness: 0.1,
      emissive: 0x26d8f5,
      emissiveIntensity: 1.25,
    });
    const windowMat = voxelMat(0x4bf0ff, {
      roughness: 0.12,
      metalness: 0.18,
      emissive: 0x26d8f5,
      emissiveIntensity: 0.95,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const glassPlateMat = voxelMat(0x9ff6ff, {
      roughness: 0.15,
      metalness: 0.1,
      emissive: 0x1ba3bd,
      emissiveIntensity: 0.38,
      transparent: true,
      opacity: 0.75,
    });
    const relicMat = voxelMat(0xffe169, {
      map: tex.goldTrim,
      roughness: 0.22,
      metalness: 0.52,
      emissive: 0xffa62b,
      emissiveIntensity: 1.35,
    });
    const relicCoreMat = new THREE.MeshBasicMaterial({
      color: 0x8efaff,
      transparent: true,
      opacity: 0.68,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ledMat = voxelMat(0x45ffae, {
      roughness: 0.2,
      metalness: 0.1,
      emissive: 0x2eff9a,
      emissiveIntensity: 1.8,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0x84f6ff,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    // DungeonWood Crate Pedestal
    const crateGroup = new THREE.Group();
    const crateCore = new THREE.Mesh(makeVoxelBox(1.56, 0.82, 1.18, 0.8), crateWoodMat);
    crateCore.position.y = 0.41;
    crateGroup.add(crateCore);
    const postGeo = new THREE.BoxGeometry(0.16, 0.86, 0.16);
    for (const [px, pz] of [
      [-0.72, -0.53],
      [0.72, -0.53],
      [-0.72, 0.53],
      [0.72, 0.53],
    ] as [number, number][]) {
      const post = new THREE.Mesh(postGeo, crateFrameMat);
      post.position.set(px, 0.43, pz);
      crateGroup.add(post);
    }
    const crateTop = new THREE.Mesh(makeVoxelBox(1.7, 0.1, 1.3, 0.9), crateFrameMat);
    crateTop.position.y = 0.86;
    crateGroup.add(crateTop);
    group.add(crateGroup);

    // Blocky Teal-Iron Microwave Forge Box
    const bodyGroup = new THREE.Group();
    const footGeo = new THREE.BoxGeometry(0.16, 0.08, 0.16);
    for (const [fx, fz] of [
      [-0.58, -0.36],
      [0.58, -0.36],
      [-0.58, 0.36],
      [0.58, 0.36],
    ] as [number, number][]) {
      const foot = new THREE.Mesh(footGeo, panelMat);
      foot.position.set(fx, 0.94, fz);
      bodyGroup.add(foot);
    }

    const backWall = new THREE.Mesh(makeVoxelBox(1.48, 0.84, 0.16, 0.8), tealShellMat);
    backWall.position.set(0, 1.38, -0.4);
    const leftWall = new THREE.Mesh(makeVoxelBox(0.14, 0.84, 0.96, 0.8), tealShellMat);
    leftWall.position.set(-0.67, 1.38, 0);
    const topHood = new THREE.Mesh(makeVoxelBox(1.48, 0.12, 0.96, 0.8), steelMat);
    topHood.position.set(0, 1.76, 0);
    const bottomDeck = new THREE.Mesh(makeVoxelBox(1.48, 0.12, 0.96, 0.8), steelMat);
    bottomDeck.position.set(0, 1.0, 0);
    const rightControlBlock = new THREE.Mesh(makeVoxelBox(0.42, 0.72, 0.94, 0.8), tealShellMat);
    rightControlBlock.position.set(0.53, 1.38, 0.01);

    const chamberBack = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.64, 0.06), darkInteriorMat);
    chamberBack.position.set(-0.18, 1.38, -0.3);
    const chamberFloor = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.04, 0.72), darkInteriorMat);
    chamberFloor.position.set(-0.18, 1.06, 0.06);

    // Blocky iron door frame & square handle
    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.09, 0.08), steelMat);
    frameTop.position.set(-0.18, 1.69, 0.47);
    const frameBot = new THREE.Mesh(new THREE.BoxGeometry(0.94, 0.09, 0.08), steelMat);
    frameBot.position.set(-0.18, 1.07, 0.47);
    const frameLeft = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.68, 0.08), steelMat);
    frameLeft.position.set(-0.61, 1.38, 0.47);
    const frameRight = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.68, 0.08), steelMat);
    frameRight.position.set(0.24, 1.38, 0.47);
    const handleBar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.46, 0.07), chromeMat);
    handleBar.position.set(0.24, 1.38, 0.58);
    const bracketTop = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.1), chromeMat);
    bracketTop.position.set(0.24, 1.56, 0.53);
    const bracketBot = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 0.1), chromeMat);
    bracketBot.position.set(0.24, 1.2, 0.53);

    const panelBezel = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.7, 0.05), panelMat);
    panelBezel.position.set(0.54, 1.38, 0.48);
    const timerDisplay = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.1, 0.03), displayMat);
    timerDisplay.position.set(0.5, 1.61, 0.505);

    const btnGeo = new THREE.BoxGeometry(0.055, 0.052, 0.035);
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const btn = new THREE.Mesh(btnGeo, buttonMat);
        btn.position.set(0.45 + col * 0.085, 1.47 - row * 0.08, 0.51);
        bodyGroup.add(btn);
      }
    }
    const startBtn = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.075, 0.04), startBtnMat);
    startBtn.position.set(0.54, 1.18, 0.51);

    bodyGroup.add(
      backWall,
      leftWall,
      topHood,
      bottomDeck,
      rightControlBlock,
      chamberBack,
      chamberFloor,
      frameTop,
      frameBot,
      frameLeft,
      frameRight,
      handleBar,
      bracketTop,
      bracketBot,
      panelBezel,
      timerDisplay,
      startBtn,
    );
    group.add(bodyGroup);

    // Spinning voxel turntable platter + glowing pixel relic cube
    const turntable = new THREE.Group();
    turntable.position.set(-0.18, 1.11, 0.08);
    const plate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.05, 0.56), glassPlateMat);
    const relicCube = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.24), relicMat);
    relicCube.position.set(0, 0.22, 0);
    relicCube.rotation.set(0.45, 0.65, 0.25);
    const relicCore = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 0.32), relicCoreMat);
    relicCore.position.set(0, 0.22, 0);
    turntable.add(plate, relicCube, relicCore);
    group.add(turntable);

    const windowPane = new THREE.Mesh(new THREE.PlaneGeometry(0.76, 0.54), windowMat);
    windowPane.position.set(-0.18, 1.38, 0.505);
    group.add(windowPane);

    const led = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.06), ledMat);
    led.position.set(0.65, 1.61, 0.52);
    group.add(led);

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.72, 16, 4, 1, true), beamMat);
    beam.position.y = 8.9;
    beam.rotation.y = Math.PI / 4;
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x52f2ff,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const groundRing = new THREE.Mesh(new THREE.RingGeometry(1.22, 1.44, 8), ringMat);
    groundRing.rotation.x = -Math.PI / 2;
    groundRing.position.y = 0.1;
    group.add(beam, groundRing);

    group.userData.turntable = turntable;
    group.userData.led = led;
    group.userData.ledMat = ledMat;
    group.userData.window = windowPane;
    group.userData.windowMat = windowMat;
    group.userData.displayMat = displayMat;
    group.userData.relicMat = relicMat;
    group.userData.relicCore = relicCore;
    group.userData.beam = beam;
    group.userData.ring = groundRing;

    enableShadows(crateGroup, true, true);
    enableShadows(bodyGroup, true, true);
    return group;
  }

  if (entity.kind === 'shady_guy') {
    // Blocky Hooded Villager Merchant (classic Minecraft Villager boxy head + ICONIC HANGING BLOCKY NOSE!)
    const coatMat = voxelMat(0x251f33, { roughness: 0.86, metalness: 0.08 });
    const lapelMat = voxelMat(0x3a2d52, { roughness: 0.78, metalness: 0.12 });
    const villagerSkinMat = voxelMat(0x9a6d52, { roughness: 0.86, metalness: 0.02 });
    const villagerShadeMat = voxelMat(0x7c533b, { roughness: 0.88, metalness: 0.02 });
    const hatBandMat = voxelMat(0x28c982, {
      roughness: 0.42,
      metalness: 0.25,
      emissive: 0x0d5c38,
      emissiveIntensity: 0.48,
    });
    const brassMat = voxelMat(0xe5b842, { map: tex.goldTrim, roughness: 0.32, metalness: 0.72 });
    const woodMat = voxelMat(0x9c6b3e, { map: tex.oakBark, roughness: 0.88, metalness: 0.04 });
    const crateMat = voxelMat(0xcfa06a, { map: tex.dungeonWood, roughness: 0.82, metalness: 0.04 });
    const eyeMat = voxelMat(0xd9ff3b, {
      roughness: 0.15,
      metalness: 0.0,
      emissive: 0x8eff2b,
      emissiveIntensity: 1.95,
    });
    const lanternCoreMat = voxelMat(0x45ff9e, {
      roughness: 0.18,
      metalness: 0.05,
      emissive: 0x2ef58a,
      emissiveIntensity: 1.85,
    });
    const lanternGlowMat = new THREE.MeshBasicMaterial({
      color: 0x52ffb0,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const ringOuterMat = new THREE.MeshBasicMaterial({
      color: 0x2de896,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const ringInnerMat = new THREE.MeshBasicMaterial({
      color: 0xffd24a,
      transparent: true,
      opacity: 0.62,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    // Emerald-gold floor ring
    const ringGroup = new THREE.Group();
    ringGroup.position.y = 0.11;
    const outerShopRing = new THREE.Mesh(new THREE.RingGeometry(1.68, 1.92, 8), ringOuterMat);
    outerShopRing.rotation.x = -Math.PI / 2;
    const innerSwirl = new THREE.Group();
    const innerGoldRing = new THREE.Mesh(new THREE.RingGeometry(1.3, 1.44, 8), ringInnerMat);
    innerGoldRing.rotation.x = -Math.PI / 2;
    innerSwirl.add(innerGoldRing);
    const pipGeo = new THREE.BoxGeometry(0.16, 0.08, 0.16);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const pip = new THREE.Mesh(pipGeo, k % 2 === 0 ? ringInnerMat : ringOuterMat);
      pip.position.set(Math.cos(a) * 1.62, 0.05, Math.sin(a) * 1.62);
      ringGroup.add(pip);
    }
    const floorGlow = new THREE.Mesh(
      new THREE.CircleGeometry(1.65, 8),
      new THREE.MeshBasicMaterial({
        color: 0x23c47d,
        transparent: true,
        opacity: 0.11,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    floorGlow.rotation.x = -Math.PI / 2;
    floorGlow.position.y = -0.01;
    ringGroup.add(outerShopRing, innerSwirl, floorGlow);
    ringGroup.userData.innerSwirl = innerSwirl;
    group.add(ringGroup);

    // Blocky Hooded Villager Merchant Body
    const bodyGroup = new THREE.Group();
    const robeLower = new THREE.Mesh(new THREE.BoxGeometry(0.86, 1.05, 0.62), coatMat);
    robeLower.position.y = 0.54;
    const robeUpper = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.88, 0.66), coatMat);
    robeUpper.position.y = 1.46;
    const mantle = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.28, 0.76), lapelMat);
    mantle.position.y = 1.84;
    const robeStripe = new THREE.Mesh(new THREE.BoxGeometry(0.26, 1.72, 0.68), lapelMat);
    robeStripe.position.set(0, 0.96, 0.01);
    const coatBelt = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.14, 0.7), lapelMat);
    coatBelt.position.y = 1.12;
    const beltBuckle = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.08), brassMat);
    beltBuckle.position.set(0, 1.12, 0.36);

    // Classic Minecraft Villager folded blocky arms across chest (left side) + lantern-holding arm (right side)
    const foldedSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.28, 0.28), coatMat);
    foldedSleeve.position.set(-0.08, 1.42, 0.42);
    const sleeveCuff = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.1, 0.3), hatBandMat);
    sleeveCuff.position.set(-0.08, 1.32, 0.42);
    bodyGroup.add(robeLower, robeUpper, mantle, robeStripe, coatBelt, beltBuckle, foldedSleeve, sleeveCuff);

    // Iconic tall boxy Minecraft Villager Head + Dark Hood + Hanging Blocky Nose!
    const villagerHead = new THREE.Mesh(new THREE.BoxGeometry(0.58, 0.74, 0.56), villagerSkinMat);
    villagerHead.position.set(0, 2.26, 0.04);
    const unibrow = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.09, 0.08), coatMat);
    unibrow.position.set(0, 2.38, 0.33);

    // ICONIC HANGING BLOCKY VILLAGER NOSE!
    const villagerNose = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.32, 0.22), villagerShadeMat);
    villagerNose.position.set(0, 2.13, 0.39);
    const noseTip = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.1, 0.23), villagerSkinMat);
    noseTip.position.set(0, 2.02, 0.4);

    // Dark hooded cowl framing the Villager head + wide blocky merchant hat
    const hoodBack = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.82, 0.44), coatMat);
    hoodBack.position.set(0, 2.28, -0.14);
    const hoodSideL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.8, 0.66), coatMat);
    hoodSideL.position.set(-0.34, 2.28, 0.04);
    const hoodSideR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.8, 0.66), coatMat);
    hoodSideR.position.set(0.34, 2.28, 0.04);
    const hoodTop = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.16, 0.76), coatMat);
    hoodTop.position.set(0, 2.66, 0.04);
    const hatBrim = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.09, 1.18), coatMat);
    hatBrim.position.set(0, 2.74, 0.06);
    const hatBand = new THREE.Mesh(new THREE.BoxGeometry(0.78, 0.12, 0.78), hatBandMat);
    hatBand.position.set(0, 2.82, 0.04);
    const hatCrown = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.34, 0.68), coatMat);
    hatCrown.position.set(0, 3.02, 0.02);
    bodyGroup.add(
      villagerHead,
      unibrow,
      villagerNose,
      noseTip,
      hoodBack,
      hoodSideL,
      hoodSideR,
      hoodTop,
      hatBrim,
      hatBand,
      hatCrown,
    );

    // Glowing emerald-gold Villager pixel eyes
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 2.29, 0.335);
    const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.04), eyeMat);
    eyeL.position.set(-0.15, 0, 0);
    const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.04), eyeMat);
    eyeR.position.set(0.15, 0, 0);
    eyesGroup.add(eyeL, eyeR);
    bodyGroup.add(eyesGroup);

    // Right arm holding blocky wooden lantern staff
    const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.72, 0.28), coatMat);
    rightArm.position.set(0.62, 1.56, 0.2);
    rightArm.rotation.z = -0.35;
    rightArm.rotation.x = -0.35;
    const staffShaft = new THREE.Mesh(makeVoxelBox(0.12, 2.66, 0.12, 0.8), woodMat);
    staffShaft.position.set(0.84, 1.33, 0.26);
    const hookTop = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.1, 0.1), brassMat);
    hookTop.position.set(1.0, 2.62, 0.32);
    bodyGroup.add(rightArm, staffShaft, hookTop);

    // Swinging Voxel Lantern
    const lanternPivot = new THREE.Group();
    lanternPivot.position.set(1.16, 2.58, 0.34);
    const chain = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.24, 0.05), brassMat);
    chain.position.y = -0.12;
    const cap = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.12, 0.36), brassMat);
    cap.position.y = -0.26;
    const baseTray = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.34), brassMat);
    baseTray.position.y = -0.66;
    const lanternCore = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.24), lanternCoreMat);
    lanternCore.position.y = -0.46;
    const lanternGlow = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.52, 0.46), lanternGlowMat);
    lanternGlow.position.y = -0.46;
    lanternPivot.add(chain, cap, baseTray, lanternCore, lanternGlow);
    bodyGroup.add(lanternPivot);
    group.add(bodyGroup);

    // Blocky DungeonWood Merchant Crate + voxel gems beside him
    const counterGroup = new THREE.Group();
    counterGroup.position.set(-0.96, 0, 0.34);
    counterGroup.rotation.y = 0.24;
    const counterBox = new THREE.Mesh(makeVoxelBox(0.88, 0.78, 0.64, 0.8), crateMat);
    counterBox.position.y = 0.39;
    const gemA = new THREE.Mesh(
      new THREE.BoxGeometry(0.18, 0.22, 0.18),
      voxelMat(0x28ff88, { emissive: 0x16e868, emissiveIntensity: 1.3 }),
    );
    gemA.position.set(-0.18, 0.9, 0.04);
    const gemB = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.18, 0.2),
      voxelMat(0xffcf2e, { map: tex.goldTrim, emissive: 0xc28a00, emissiveIntensity: 0.7, metalness: 0.7 }),
    );
    gemB.position.set(0.16, 0.88, -0.02);
    counterGroup.add(counterBox, gemA, gemB);
    group.add(counterGroup);

    group.userData.body = bodyGroup;
    group.userData.eyes = eyesGroup;
    group.userData.eyeMat = eyeMat;
    group.userData.lantern = lanternPivot;
    group.userData.lanternCoreMat = lanternCoreMat;
    group.userData.lanternGlow = lanternGlow;
    group.userData.ring = ringGroup;
    group.userData.ringOuterMat = ringOuterMat;
    group.userData.ringInnerMat = ringInnerMat;

    enableShadows(bodyGroup, true, true);
    enableShadows(counterGroup, true, true);
    lanternGlow.castShadow = false;
    return group;
  }

  if (entity.kind === 'moai') {
    // Blocky Carved Temple Moai Monolith (stepped stone blocks forming heavy brow/nose/jaw + glowing rune eyes + orbiting voxel halo)
    const slabStoneMat = voxelMat(0xbac4bc, { map: tex.mossyCobble, roughness: 0.9, metalness: 0.05 });
    const mossMat = voxelMat(0xa8ea88, { map: tex.spruceLeaves, roughness: 0.9, metalness: 0.02 });
    const moaiStoneMat = voxelMat(0xd4dcd6, { map: tex.mossyCobble, roughness: 0.86, metalness: 0.05 });
    const moaiHighlightMat = voxelMat(0xe8eee8, { map: tex.mossyCobble, roughness: 0.82, metalness: 0.06 });
    const moaiShadowMat = voxelMat(0x2c3432, { roughness: 0.92, metalness: 0.04 });
    const runeGoldMat = voxelMat(0xf0be43, {
      map: tex.goldTrim,
      roughness: 0.32,
      metalness: 0.68,
      emissive: 0x996408,
      emissiveIntensity: 0.55,
    });
    const eyeAmberMat = voxelMat(0xffb536, {
      roughness: 0.18,
      metalness: 0.1,
      emissive: 0xff9b1a,
      emissiveIntensity: 1.55,
    });
    const eyeCyanMat = voxelMat(0x4df5ff, {
      roughness: 0.15,
      metalness: 0.1,
      emissive: 0x2ee8ff,
      emissiveIntensity: 1.85,
    });
    const beamMat = new THREE.MeshBasicMaterial({
      color: 0xffdf99,
      transparent: true,
      opacity: 0.16,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const groundRingMat = new THREE.MeshBasicMaterial({
      color: 0xffcf66,
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });

    // Stepped blocky mossy stone slab plinth
    const baseGroup = new THREE.Group();
    const slabBase = new THREE.Mesh(makeVoxelBox(2.9, 0.42, 2.7, 1.3), slabStoneMat);
    slabBase.position.y = 0.21;
    const slabUpper = new THREE.Mesh(makeVoxelBox(2.15, 0.26, 1.95, 1.2), slabStoneMat);
    slabUpper.position.y = 0.52;
    const mossA = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.18, 0.64), mossMat);
    mossA.position.set(-1.05, 0.48, 0.72);
    const mossB = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.16, 0.58), mossMat);
    mossB.position.set(1.02, 0.46, -0.68);
    baseGroup.add(slabBase, slabUpper, mossA, mossB);
    group.add(baseGroup);

    // Blocky Carved Temple Moai Head
    const headGroup = new THREE.Group();
    headGroup.position.set(0, 0.62, 0);
    headGroup.rotation.x = -0.04;

    const neck = new THREE.Mesh(makeVoxelBox(1.18, 0.42, 0.98, 1.0), moaiStoneMat);
    neck.position.set(0, 0.2, -0.04);
    const mainHead = new THREE.Mesh(makeVoxelBox(1.42, 2.48, 1.18, 1.1), moaiStoneMat);
    mainHead.position.set(0, 1.54, -0.08);
    const crownCap = new THREE.Mesh(makeVoxelBox(1.18, 0.42, 0.98, 1.0), moaiStoneMat);
    crownCap.position.set(0, 2.94, -0.08);
    const crownMoss = new THREE.Mesh(new THREE.BoxGeometry(0.74, 0.16, 0.62), mossMat);
    crownMoss.position.set(-0.24, 3.18, -0.1);

    const jaw = new THREE.Mesh(makeVoxelBox(1.28, 0.66, 1.12, 1.0), moaiHighlightMat);
    jaw.position.set(0, 0.72, 0.22);
    const chinShelf = new THREE.Mesh(makeVoxelBox(0.96, 0.24, 0.34, 0.8), moaiHighlightMat);
    chinShelf.position.set(0, 0.5, 0.68);
    const lips = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.14, 0.22), moaiHighlightMat);
    lips.position.set(0, 0.98, 0.7);
    const mouthLine = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.06, 0.08), moaiShadowMat);
    mouthLine.position.set(0, 0.98, 0.79);

    // Heavy stepped blocky brow ridge + deep orbital shadow shelf + long blocky temple nose
    const browRidge = new THREE.Mesh(makeVoxelBox(1.62, 0.42, 0.64, 1.0), moaiHighlightMat);
    browRidge.position.set(0, 2.34, 0.46);
    const foreheadRune = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.11, 0.08), runeGoldMat);
    foreheadRune.position.set(0, 2.35, 0.79);
    const eyeRecess = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.46, 0.28), moaiShadowMat);
    eyeRecess.position.set(0, 1.98, 0.42);

    const noseBridge = new THREE.Mesh(makeVoxelBox(0.36, 1.02, 0.5, 0.8), moaiHighlightMat);
    noseBridge.position.set(0, 1.7, 0.68);
    const nostrils = new THREE.Mesh(makeVoxelBox(0.6, 0.26, 0.46, 0.8), moaiHighlightMat);
    nostrils.position.set(0, 1.28, 0.74);
    const earL = new THREE.Mesh(makeVoxelBox(0.22, 1.18, 0.36, 0.9), moaiStoneMat);
    earL.position.set(-0.8, 1.66, -0.04);
    const earR = new THREE.Mesh(makeVoxelBox(0.22, 1.18, 0.36, 0.9), moaiStoneMat);
    earR.position.set(0.8, 1.66, -0.04);

    // Glowing blocky rune eyes
    const eyesGroup = new THREE.Group();
    eyesGroup.position.set(0, 1.98, 0.57);
    const eyeAmberL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.08), eyeAmberMat);
    eyeAmberL.position.set(-0.36, 0, 0);
    const eyeAmberR = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.18, 0.08), eyeAmberMat);
    eyeAmberR.position.set(0.36, 0, 0);
    const eyeCyanL = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.09), eyeCyanMat);
    eyeCyanL.position.set(-0.36, 0, 0.03);
    const eyeCyanR = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 0.09), eyeCyanMat);
    eyeCyanR.position.set(0.36, 0, 0.03);
    eyesGroup.add(eyeAmberL, eyeAmberR, eyeCyanL, eyeCyanR);

    headGroup.add(
      neck,
      mainHead,
      crownCap,
      crownMoss,
      jaw,
      chinShelf,
      lips,
      mouthLine,
      browRidge,
      foreheadRune,
      eyeRecess,
      noseBridge,
      nostrils,
      earL,
      earR,
      eyesGroup,
    );
    group.add(headGroup);

    // Orbiting blocky voxel rune halo
    const haloGroup = new THREE.Group();
    haloGroup.position.set(0, 3.86, -0.08);
    const haloTilt = new THREE.Group();
    haloTilt.rotation.set(0.3, 0, -0.18);
    const goldSquare = makeSquarePixelFrame(2.05, 0.1, 0.1, runeGoldMat);
    goldSquare.rotation.x = Math.PI / 2;
    haloTilt.add(goldSquare);
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      const tablet = new THREE.Mesh(
        new THREE.BoxGeometry(0.22, 0.28, 0.16),
        k % 2 === 0 ? runeGoldMat : eyeCyanMat,
      );
      tablet.position.set(Math.cos(a) * 1.28, 0, Math.sin(a) * 1.28);
      tablet.rotation.y = -a;
      haloTilt.add(tablet);
    }
    haloGroup.add(haloTilt);
    group.add(haloGroup);

    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 1.15, 22, 4, 1, true), beamMat);
    beam.position.y = 11.4;
    beam.rotation.y = Math.PI / 4;
    const groundRing = new THREE.Mesh(new THREE.RingGeometry(1.88, 2.2, 8), groundRingMat);
    groundRing.rotation.x = -Math.PI / 2;
    groundRing.position.y = 0.11;
    group.add(beam, groundRing);

    group.userData.eyes = eyesGroup;
    group.userData.eyeAmberMat = eyeAmberMat;
    group.userData.eyeCyanMat = eyeCyanMat;
    group.userData.runeGoldMat = runeGoldMat;
    group.userData.halo = haloGroup;
    group.userData.haloBaseY = 3.86;
    group.userData.beam = beam;
    group.userData.groundRing = groundRing;

    enableShadows(baseGroup, true, true);
    enableShadows(headGroup, true, true);
    return group;
  }

  // --- BOSS PORTAL: Iconic Obsidian Nether-Style Block Frame + Swirling enchantGlint Pixel Vortex ---
  const obsidianMat = voxelMat(0xdcd0f0, {
    map: tex.obsidian,
    roughness: 0.68,
    metalness: 0.24,
  });
  const runePurpleMat = voxelMat(0xc458ff, {
    emissive: 0xa428ff,
    emissiveIntensity: 1.55,
    roughness: 0.22,
  });
  const runeCyanMat = voxelMat(0x52f2e4, {
    emissive: 0x35e0d4,
    emissiveIntensity: 1.3,
    roughness: 0.22,
  });

  // Stepped chunky Obsidian block dais
  const daisLow = new THREE.Mesh(makeVoxelBox(8.6, 0.44, 5.2, 1.4), obsidianMat);
  daisLow.position.y = 0.22;
  const daisTop = new THREE.Mesh(makeVoxelBox(7.2, 0.34, 3.8, 1.4), obsidianMat);
  daisTop.position.y = 0.56;
  group.add(daisLow, daisTop);

  // Glowing ground square/octagonal rune border around dais
  const groundRingMat = new THREE.MeshBasicMaterial({
    color: 0xb84dff,
    transparent: true,
    opacity: 0.46,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const groundRing = new THREE.Mesh(new THREE.RingGeometry(4.7, 5.2, 8), groundRingMat);
  groundRing.rotation.x = -Math.PI / 2;
  groundRing.position.y = 0.12;
  group.add(groundRing);

  // Iconic stacked Obsidian Nether-style portal frame (rectangular block gate!)
  const frameGroup = new THREE.Group();
  const blockSize = 1.12;
  const obsBlockGeo = makeVoxelBox(blockSize, blockSize, blockSize * 1.15, 1.12);
  // Left & Right vertical obsidian columns (5 blocks tall each)
  for (let row = 0; row < 5; row++) {
    const y = 1.12 + row * blockSize;
    const bL = new THREE.Mesh(obsBlockGeo, obsidianMat);
    bL.position.set(-2.6, y, 0);
    const bR = new THREE.Mesh(obsBlockGeo, obsidianMat);
    bR.position.set(2.6, y, 0);
    frameGroup.add(bL, bR);

    // Glowing rune inlay blocks on alternate obsidian bricks
    if (row % 2 === 1) {
      const rL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 1.36), runePurpleMat);
      rL.position.set(-2.6, y, 0);
      const rR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.32, 1.36), runeCyanMat);
      rR.position.set(2.6, y, 0);
      frameGroup.add(rL, rR);
    }
  }
  // Top obsidian lintel (5 blocks wide) + stepped corner crown blocks
  for (let col = -2; col <= 2; col++) {
    const topBlock = new THREE.Mesh(obsBlockGeo, obsidianMat);
    topBlock.position.set(col * 1.24, 6.72, 0);
    frameGroup.add(topBlock);
  }
  const keystone = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.76, 1.4), runePurpleMat);
  keystone.position.set(0, 6.74, 0);
  const crownStepL = new THREE.Mesh(makeVoxelBox(0.92, 0.68, 1.12, 1.0), obsidianMat);
  crownStepL.position.set(-2.2, 7.52, 0);
  const crownStepR = new THREE.Mesh(makeVoxelBox(0.92, 0.68, 1.12, 1.0), obsidianMat);
  crownStepR.position.set(2.2, 7.52, 0);
  frameGroup.add(keystone, crownStepL, crownStepR);
  group.add(frameGroup);

  // Swirling purple-magenta enchantGlint pixel vortex filling the Nether portal opening!
  const glintTexA = ownedTiledTexture(tex.enchantGlint, 2, 3);
  const glintTexB = ownedTiledTexture(tex.enchantGlint, 3, 2);

  const portalMembraneMat = new THREE.MeshBasicMaterial({
    color: 0xd06bff,
    map: glintTexA,
    transparent: true,
    opacity: 0.82,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const portalMembrane = new THREE.Mesh(new THREE.PlaneGeometry(4.2, 5.4), portalMembraneMat);
  portalMembrane.position.set(0, 3.65, 0);

  const portalOverlayMat = new THREE.MeshBasicMaterial({
    color: 0x7ef8ff,
    map: glintTexB,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const portalOverlay = new THREE.Mesh(new THREE.PlaneGeometry(3.9, 5.1), portalOverlayMat);
  portalOverlay.position.set(0, 3.65, 0.06);

  const portalBackFill = new THREE.Mesh(
    new THREE.PlaneGeometry(4.2, 5.4),
    new THREE.MeshBasicMaterial({
      color: 0x5c18a8,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  portalBackFill.position.set(0, 3.65, -0.05);
  group.add(portalBackFill, portalMembrane, portalOverlay);

  // Rotating central pixel vortex accents (swirl group)
  const swirlGroup = new THREE.Group();
  swirlGroup.position.set(0, 3.65, 0.1);
  const vortexFrameOuter = makeSquarePixelFrame(2.9, 0.14, 0.08, new THREE.MeshBasicMaterial({
    color: 0xc24dff,
    transparent: true,
    opacity: 0.65,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  const vortexFrameInner = makeSquarePixelFrame(1.9, 0.12, 0.08, new THREE.MeshBasicMaterial({
    color: 0x58f5e8,
    transparent: true,
    opacity: 0.72,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
  const vortexCore = new THREE.Mesh(
    new THREE.BoxGeometry(0.92, 0.92, 0.12),
    new THREE.MeshBasicMaterial({
      color: 0xf4c8ff,
      transparent: true,
      opacity: 0.56,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  swirlGroup.add(vortexFrameOuter, vortexFrameInner, vortexCore);
  group.add(swirlGroup);

  // Counter-rotating inner runic voxel ring
  const innerRuneRing = new THREE.Group();
  innerRuneRing.position.set(0, 3.65, 0);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const glyph = new THREE.Mesh(
      new THREE.BoxGeometry(0.28, 0.28, 0.28),
      i % 2 === 0 ? runeCyanMat : runePurpleMat,
    );
    glyph.position.set(Math.cos(a) * 2.15, Math.sin(a) * 2.15, 0.16);
    innerRuneRing.add(glyph);
  }
  group.add(innerRuneRing);

  // Orbiting 3D voxel shards circling the Obsidian Portal
  const energyShardsGroup = new THREE.Group();
  energyShardsGroup.position.y = 3.65;
  const shardGeo = new THREE.BoxGeometry(0.28, 0.56, 0.28);
  const shardOrbitData: { radius: number; tiltX: number; tiltZ: number; speed: number; phase: number }[] = [];
  for (let i = 0; i < 8; i++) {
    const shard = new THREE.Mesh(shardGeo, i % 2 === 0 ? runeCyanMat : runePurpleMat);
    energyShardsGroup.add(shard);
    shardOrbitData.push({
      radius: 3.85 + (i % 3) * 0.42,
      tiltX: (i % 2 === 0 ? 1 : -1) * (0.45 + (i % 3) * 0.2),
      tiltZ: (i - 3.5) * 0.16,
      speed: 1.0 + (i % 3) * 0.35,
      phase: (i / 8) * Math.PI * 2,
    });
  }
  group.add(energyShardsGroup);

  // Tall square Minecraft beacon sky beam visible across the entire world
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xb84dff,
    transparent: true,
    opacity: 0.24,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beacon = new THREE.Mesh(new THREE.CylinderGeometry(0.7, 1.85, 88, 4, 1, true), beaconMat);
  beacon.position.y = 44.5;
  beacon.rotation.y = Math.PI / 4;
  const beaconCoreMat = new THREE.MeshBasicMaterial({
    color: 0x62f5e6,
    transparent: true,
    opacity: 0.18,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const beaconCore = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.72, 88, 4, 1, true), beaconCoreMat);
  beaconCore.position.y = 44.5;
  beaconCore.rotation.y = Math.PI / 4;
  group.add(beacon, beaconCore);

  group.userData.swirl = swirlGroup;
  group.userData.beacon = beacon;
  group.userData.beaconCore = beaconCore;
  group.userData.ring = frameGroup;
  group.userData.innerRuneRing = innerRuneRing;
  group.userData.energyShards = energyShardsGroup;
  group.userData.shardOrbitData = shardOrbitData;
  group.userData.groundRing = groundRing;
  group.userData.runeMats = [runePurpleMat, runeCyanMat];
  group.userData.vortexTextures = [glintTexA, glintTexB];
  enableShadows(daisLow, true, true);
  enableShadows(daisTop, true, true);
  enableShadows(frameGroup, true, true);
  return group;
}

// ---------------------------------------------------------------------------
// 3 Iconic Minecraft Dungeons Boss Rigs
// 1. king_bonk           -> Redstone Monstrosity
// 2. pharaoh_bonecrusher -> The Nameless One
// 3. frost_warden        -> The Wretched Wraith
// ---------------------------------------------------------------------------

function buildBossEnrageAura(
  primaryHex: number,
  secondaryHex: number,
  radius: number,
  height: number,
): { group: THREE.Group; mats: THREE.MeshBasicMaterial[] } {
  const aura = new THREE.Group();
  aura.visible = false;

  const ringMat = new THREE.MeshBasicMaterial({
    color: primaryHex,
    transparent: true,
    opacity: 0.58,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const flameMat = new THREE.MeshBasicMaterial({
    color: secondaryHex,
    transparent: true,
    opacity: 0.45,
    side: THREE.DoubleSide,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });

  const groundRing = new THREE.Mesh(new THREE.RingGeometry(radius * 0.8, radius * 1.28, 8), ringMat);
  groundRing.rotation.x = -Math.PI / 2;
  groundRing.position.y = 0.14;

  const energyFrame = makeSquarePixelFrame(radius * 2.05, 0.18, 0.18, flameMat);
  energyFrame.rotation.x = Math.PI / 2;
  energyFrame.position.y = 0.46;

  // Rising blocky voxel energy pillars
  const flameGroup = new THREE.Group();
  const pillarGeo = new THREE.BoxGeometry(0.42, height * 0.45, 0.42);
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const shard = new THREE.Mesh(pillarGeo, i % 2 === 0 ? ringMat : flameMat);
    shard.position.set(
      Math.cos(a) * radius * 0.96,
      height * 0.26 + (i % 2) * 0.4,
      Math.sin(a) * radius * 0.96,
    );
    flameGroup.add(shard);
  }

  aura.add(groundRing, energyFrame, flameGroup);
  aura.userData.flameGroup = flameGroup;
  aura.userData.energyTorus = energyFrame;
  return { group: aura, mats: [ringMat, flameMat] };
}

function buildKingBonk(): BossRig {
  // === REDSTONE MONSTROSITY (Minecraft Dungeons) ===
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const obsidianMat = voxelMat(0xcac2d8, {
    map: tex.obsidian,
    roughness: 0.72,
    metalness: 0.26,
  });
  const redstoneBodyMat = voxelMat(0xd4d0dc, {
    map: tex.redstoneStone,
    emissive: 0xff2c1a,
    emissiveMap: tex.redstoneEmissive,
    emissiveIntensity: 1.5,
    roughness: 0.62,
    metalness: 0.22,
  });
  const hornMat = voxelMat(0x282032, { map: tex.obsidian, roughness: 0.55, metalness: 0.34 });
  const moltenMat = voxelMat(0xff4c1a, {
    emissive: 0xff2a0a,
    emissiveIntensity: 2.0,
    roughness: 0.2,
    metalness: 0.12,
  });
  const furnaceCoreMat = voxelMat(0xffdf66, {
    emissive: 0xff8c1a,
    emissiveIntensity: 2.3,
    roughness: 0.15,
  });
  const eyeHotMat = new THREE.MeshBasicMaterial({ color: 0xfff078 });
  const ironGrateMat = voxelMat(0x3a404c, { map: tex.ironArmor, roughness: 0.45, metalness: 0.6 });

  // Heavy stumpy hip-pivoted obsidian pillar legs for lumbering stomps
  const legGeo = makeVoxelBox(1.16, 1.48, 1.24, 1.2);
  const legLPivot = new THREE.Group();
  legLPivot.position.set(-0.98, 1.48, 0);
  const legL = new THREE.Mesh(legGeo, obsidianMat);
  legL.position.set(0, -0.74, 0);
  const kneeL = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.34, 0.18), moltenMat);
  kneeL.position.set(0, -0.52, 0.62);
  legLPivot.add(legL, kneeL);

  const legRPivot = new THREE.Group();
  legRPivot.position.set(0.98, 1.48, 0);
  const legR = new THREE.Mesh(legGeo, obsidianMat);
  legR.position.set(0, -0.74, 0);
  const kneeR = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.34, 0.18), moltenMat);
  kneeR.position.set(0, -0.52, 0.62);
  legRPivot.add(legR, kneeR);
  body.add(legLPivot, legRPivot);

  // Massive hunched Redstone-veined basalt/obsidian torso
  const pelvis = new THREE.Mesh(makeVoxelBox(2.6, 0.86, 1.95, 1.4), obsidianMat);
  pelvis.position.set(0, 1.66, 0);
  const torsoMain = new THREE.Mesh(makeVoxelBox(3.5, 2.35, 2.35, 1.5), redstoneBodyMat);
  torsoMain.position.set(0, 3.05, 0.05);
  const upperHunch = new THREE.Mesh(makeVoxelBox(4.05, 1.15, 2.55, 1.5), obsidianMat);
  upperHunch.position.set(0, 4.3, -0.14);
  body.add(pelvis, torsoMain, upperHunch);

  // Blazing Furnace Chest Core recessed behind blocky iron furnace bars
  const chestCore = new THREE.Group();
  chestCore.position.set(0, 2.98, 1.2);
  const furnaceCube = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.05, 0.36), furnaceCoreMat);
  const furnaceAura = new THREE.Mesh(
    new THREE.BoxGeometry(1.52, 1.38, 0.56),
    new THREE.MeshBasicMaterial({
      color: 0xff5a14,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  chestCore.add(furnaceCube, furnaceAura);
  body.add(chestCore);

  // Furnace grille ribs across chest
  for (let i = -1; i <= 1; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.22, 0.16), ironGrateMat);
    rib.position.set(i * 0.42, 2.98, 1.38);
    body.add(rib);
  }
  const grateTop = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.22, 0.22), ironGrateMat);
  grateTop.position.set(0, 3.58, 1.34);
  const grateBot = new THREE.Mesh(new THREE.BoxGeometry(1.48, 0.22, 0.22), ironGrateMat);
  grateBot.position.set(0, 2.38, 1.34);
  body.add(grateTop, grateBot);

  // Glowing molten Redstone crystal spikes bursting from shoulders & hunched back!
  const spikeSpecs: [number, number, number, number, number, number, number][] = [
    // [x, y, z, w, h, rotZ, rotX]
    [-1.78, 5.15, -0.05, 0.56, 1.55, 0.32, -0.12],
    [1.78, 5.15, -0.05, 0.56, 1.55, -0.32, -0.12],
    [-1.25, 5.25, -0.72, 0.48, 1.35, 0.18, -0.45],
    [1.25, 5.25, -0.72, 0.48, 1.35, -0.18, -0.45],
    [0, 5.38, -0.92, 0.64, 1.72, 0, -0.52],
    [-0.78, 4.18, -1.45, 0.46, 1.28, 0.22, -0.88],
    [0.78, 4.18, -1.45, 0.46, 1.28, -0.22, -0.88],
    [0, 3.35, -1.48, 0.54, 1.22, 0, -1.08],
  ];
  for (const [sx, sy, sz, sw, sh, rz, rx] of spikeSpecs) {
    const spike = new THREE.Mesh(new THREE.BoxGeometry(sw, sh, sw), moltenMat);
    spike.position.set(sx, sy, sz);
    spike.rotation.set(rx, 0, rz);
    const tip = new THREE.Mesh(new THREE.BoxGeometry(sw * 0.55, sh * 0.35, sw * 0.55), furnaceCoreMat);
    tip.position.y = sh * 0.52;
    spike.add(tip);
    body.add(spike);
  }

  // Horned blocky Bull-Head with blazing furnace eyes & blazing furnace jaw!
  const head = new THREE.Group();
  head.position.set(0, 4.22, 0.96);
  const bullSkull = new THREE.Mesh(makeVoxelBox(1.88, 1.46, 1.62, 1.2), redstoneBodyMat);
  const brow = new THREE.Mesh(makeVoxelBox(2.04, 0.34, 0.6, 1.0), obsidianMat);
  brow.position.set(0, 0.42, 0.72);
  const eyeSocket = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.32, 0.16), hornMat);
  eyeSocket.position.set(0, 0.14, 0.8);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.1), eyeHotMat);
  eyeL.position.set(-0.44, 0.14, 0.88);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.1), eyeHotMat);
  eyeR.position.set(0.44, 0.14, 0.88);

  // Blazing furnace jaw with blocky volcanic teeth
  const furnaceMouth = new THREE.Mesh(new THREE.BoxGeometry(1.26, 0.38, 0.34), furnaceCoreMat);
  furnaceMouth.position.set(0, -0.36, 0.72);
  const lowerJaw = new THREE.Mesh(makeVoxelBox(1.66, 0.36, 1.18, 1.0), obsidianMat);
  lowerJaw.position.set(0, -0.66, 0.34);
  for (let t = -1; t <= 1; t++) {
    const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.22, 0.16), obsidianMat);
    tooth.position.set(t * 0.38, -0.44, 0.86);
    head.add(tooth);
  }

  // Stepped blocky curved Obsidian Bull Horns jutting sideways & forward!
  for (const side of [-1, 1] as const) {
    const hornBase = new THREE.Mesh(makeVoxelBox(0.76, 0.46, 0.46, 0.8), hornMat);
    hornBase.position.set(side * 1.24, 0.46, 0.18);
    const hornMid = new THREE.Mesh(makeVoxelBox(0.46, 0.52, 0.72, 0.8), hornMat);
    hornMid.position.set(side * 1.62, 0.68, 0.52);
    const hornTip = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.58), moltenMat);
    hornTip.position.set(side * 1.62, 0.96, 0.92);
    head.add(hornBase, hornMid, hornTip);
  }

  head.add(bullSkull, brow, eyeSocket, eyeL, eyeR, furnaceMouth, lowerJaw);
  body.add(head);

  // Colossal symmetrical blocky stone slam-arms (leftArm + weaponPivot/rightArm)
  const buildSlamArm = (side: -1 | 1): THREE.Group => {
    const armPivot = new THREE.Group();
    armPivot.position.set(side * 2.48, 3.88, 0.16);
    const shoulder = new THREE.Mesh(makeVoxelBox(1.38, 1.32, 1.48, 1.2), redstoneBodyMat);
    shoulder.position.set(0, 0.08, 0);
    const upperArm = new THREE.Mesh(makeVoxelBox(1.06, 1.56, 1.12, 1.2), obsidianMat);
    upperArm.position.set(side * 0.1, -1.16, 0.08);
    const slamFist = new THREE.Mesh(makeVoxelBox(1.38, 1.52, 1.42, 1.2), redstoneBodyMat);
    slamFist.position.set(side * 0.12, -2.52, 0.24);
    const knuckleGlow = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.42, 0.24), moltenMat);
    knuckleGlow.position.set(side * 0.12, -2.76, 0.92);
    const wristBand = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.24, 1.44), ironGrateMat);
    wristBand.position.set(side * 0.12, -1.84, 0.22);
    armPivot.add(shoulder, upperArm, slamFist, knuckleGlow, wristBand);
    return armPivot;
  };

  const leftArm = buildSlamArm(-1);
  const weaponPivot = buildSlamArm(1);
  body.add(leftArm, weaponPivot);

  const enrage = buildBossEnrageAura(0xff3418, 0xffb830, 2.9, 5.2);
  group.add(enrage.group);

  enableShadows(body, true, true);
  furnaceAura.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    head,
    leftLeg: legLPivot,
    rightLeg: legRPivot,
    leftArm,
    rightArm: weaponPivot,
    chestCore,
    enrageAura: enrage.group,
    enrageAuraMats: enrage.mats,
  };
}

function buildPharaohBonecrusher(): BossRig {
  // === THE NAMELESS ONE (Minecraft Dungeons Desert Temple Skeletal Lich) ===
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const boneMat = voxelMat(0xebe3cd, { roughness: 0.68, metalness: 0.06 });
  const skullFrontMat = voxelMat(0xffffff, { map: tex.skeletonFace, roughness: 0.68 });
  const goldMat = voxelMat(0xffd24a, {
    map: tex.goldTrim,
    roughness: 0.26,
    metalness: 0.78,
    emissive: 0x7c4e00,
    emissiveIntensity: 0.25,
  });
  const royalPurpleMat = voxelMat(0x3f1b68, { roughness: 0.84, metalness: 0.08 });
  const deepPurpleMat = voxelMat(0x261042, { roughness: 0.88, metalness: 0.06 });
  const emeraldMat = voxelMat(0x28ff7c, {
    emissive: 0x12e664,
    emissiveIntensity: 1.95,
    roughness: 0.16,
    metalness: 0.15,
  });

  // Floating blocky tattered royal purple-gold Lich robes
  const robeLower = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.2, 1.55), deepPurpleMat);
  robeLower.position.set(0, 1.78, 0);
  const robeFront = new THREE.Mesh(new THREE.BoxGeometry(1.08, 2.45, 1.66), royalPurpleMat);
  robeFront.position.set(0, 2.02, 0.05);
  const robeGoldTrim = new THREE.Mesh(makeVoxelBox(1.22, 0.34, 1.74, 0.9), goldMat);
  robeGoldTrim.position.set(0, 2.86, 0.05);
  const robeHemTrim = new THREE.Mesh(makeVoxelBox(1.22, 0.24, 1.72, 0.9), goldMat);
  robeHemTrim.position.set(0, 0.88, 0.05);
  body.add(robeLower, robeFront, robeGoldTrim, robeHemTrim);

  // Tattered blocky floating robe strips hanging below hem
  for (let i = -2; i <= 2; i++) {
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, 0.65 + (Math.abs(i) % 2) * 0.32, 0.22),
      i % 2 === 0 ? royalPurpleMat : deepPurpleMat,
    );
    strip.position.set(i * 0.44, 0.48, 0.64);
    body.add(strip);
  }

  // Blocky skeletal torso, spine & gilded Pharaoh pectoral collar
  const spine = new THREE.Mesh(new THREE.BoxGeometry(0.42, 1.6, 0.42), boneMat);
  spine.position.set(0, 3.25, -0.05);
  for (let i = 0; i < 3; i++) {
    const rib = new THREE.Mesh(new THREE.BoxGeometry(1.48 - i * 0.08, 0.22, 0.96), boneMat);
    rib.position.set(0, 2.65 + i * 0.38, 0.16);
    body.add(rib);
  }
  const collar = new THREE.Mesh(makeVoxelBox(2.68, 0.56, 1.68, 1.1), goldMat);
  collar.position.set(0, 3.68, 0);
  const collarEmerald = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.46, 0.26), emeraldMat);
  collarEmerald.position.set(0, 3.68, 0.84);
  body.add(spine, collar, collarEmerald);

  // Billowing royal purple-gold cape pivoted at shoulders
  const capePivot = new THREE.Group();
  capePivot.position.set(0, 3.85, -0.82);
  const capeBody = new THREE.Mesh(new THREE.BoxGeometry(2.35, 3.05, 0.16), royalPurpleMat);
  capeBody.position.set(0, -1.45, -0.14);
  capeBody.rotation.x = 0.18;
  const capeTrim = new THREE.Mesh(makeVoxelBox(2.42, 0.28, 0.2, 0.9), goldMat);
  capeTrim.position.set(0, -2.88, -0.4);
  capeTrim.rotation.x = 0.18;
  capePivot.add(capeBody, capeTrim);
  body.add(capePivot);

  // Towering Skeletal Pharaoh Lich Head + Blocky Golden Nemes Headdress + Glowing Emerald Eyes!
  const head = new THREE.Group();
  head.position.set(0, 4.58, 0.12);
  const skull = new THREE.Mesh(
    new THREE.BoxGeometry(1.22, 1.24, 1.18),
    makeFrontFaceMaterials(skullFrontMat, boneMat),
  );
  // Piercing glowing emerald Lich eyes inlaid into sockets
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.1), emeraldMat);
  eyeL.position.set(-0.28, 0.04, 0.58);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.1), emeraldMat);
  eyeR.position.set(0.28, 0.04, 0.58);
  const jaw = new THREE.Mesh(new THREE.BoxGeometry(0.88, 0.28, 0.64), boneMat);
  jaw.position.set(0, -0.68, 0.22);

  // Iconic Blocky Golden & Royal Purple Nemes Pharaoh Headdress
  const nemesCrown = new THREE.Mesh(makeVoxelBox(1.56, 0.64, 1.38, 0.9), goldMat);
  nemesCrown.position.set(0, 0.78, -0.06);
  const nemesCrest = new THREE.Mesh(new THREE.BoxGeometry(1.06, 0.56, 1.06), royalPurpleMat);
  nemesCrest.position.set(0, 1.26, -0.08);
  const nemesBand = new THREE.Mesh(makeVoxelBox(2.38, 0.34, 1.32, 0.9), goldMat);
  nemesBand.position.set(0, 0.58, -0.08);
  const uraeus = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.58, 0.24), emeraldMat);
  uraeus.position.set(0, 0.92, 0.66);

  for (const side of [-1, 1] as const) {
    const wingUpper = new THREE.Mesh(makeVoxelBox(0.74, 0.64, 0.84, 0.8), goldMat);
    wingUpper.position.set(side * 1.12, 0.26, -0.06);
    const wingStripe = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.34, 0.86), royalPurpleMat);
    wingStripe.position.set(side * 1.18, -0.18, -0.04);
    const wingLower = new THREE.Mesh(makeVoxelBox(0.68, 0.88, 0.72, 0.8), goldMat);
    wingLower.position.set(side * 1.16, -0.74, -0.02);
    head.add(wingUpper, wingStripe, wingLower);
  }
  head.add(skull, eyeL, eyeR, jaw, nemesCrown, nemesCrest, nemesBand, uraeus);
  body.add(head);

  // Orbiting Blocky Emerald-Gold Necromantic Runes Halo!
  const halo = new THREE.Group();
  halo.position.set(0, 4.65, -0.35);
  const outerFrame = makeSquarePixelFrame(4.3, 0.16, 0.16, goldMat);
  const innerFrame = makeSquarePixelFrame(3.1, 0.12, 0.12, emeraldMat);
  halo.add(outerFrame, innerFrame);
  halo.userData.innerRing = innerFrame;

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const runeBlock = new THREE.Mesh(
      new THREE.BoxGeometry(0.46, 0.62, 0.24),
      i % 2 === 0 ? emeraldMat : goldMat,
    );
    runeBlock.position.set(Math.cos(a) * 2.55, Math.sin(a) * 2.55, 0);
    runeBlock.rotation.z = a;
    halo.add(runeBlock);
  }
  body.add(halo);

  // Left skeletal casting arm draped in royal purple-gold tattered sleeve
  const leftArm = new THREE.Group();
  leftArm.position.set(-1.68, 3.55, 0.22);
  const lPauldron = new THREE.Mesh(makeVoxelBox(0.84, 0.56, 0.84, 0.8), goldMat);
  const lBoneArm = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.5, 0.32), boneMat);
  lBoneArm.position.set(0, -0.82, 0.26);
  lBoneArm.rotation.x = -0.35;
  const lSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.92, 0.58), royalPurpleMat);
  lSleeve.position.set(0, -0.7, 0.14);
  const lHandGlow = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.36, 0.36), emeraldMat);
  lHandGlow.position.set(0, -1.56, 0.56);
  leftArm.add(lPauldron, lBoneArm, lSleeve, lHandGlow);
  body.add(leftArm);

  // Right skeletal arm + Giant Blocky Golden STAFF OF THE NAMELESS ONE with Emerald Cube Orb!
  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(1.72, 3.55, 0.26);
  const rPauldron = new THREE.Mesh(makeVoxelBox(0.84, 0.56, 0.84, 0.8), goldMat);
  const rBoneArm = new THREE.Mesh(new THREE.BoxGeometry(0.32, 1.45, 0.32), boneMat);
  rBoneArm.position.set(0, -0.45, 0.45);
  rBoneArm.rotation.x = -0.95;

  const staffShaft = new THREE.Mesh(makeVoxelBox(0.24, 5.1, 0.24, 0.8), goldMat);
  staffShaft.position.set(0.08, 0.72, 1.05);
  staffShaft.rotation.x = 0.2;
  const staffFinialFrame = makeSquarePixelFrame(1.38, 0.2, 0.26, goldMat);
  staffFinialFrame.position.set(0.08, 3.45, 1.56);
  staffFinialFrame.rotation.z = Math.PI / 4;
  const staffTopHornL = new THREE.Mesh(makeVoxelBox(0.22, 0.85, 0.22, 0.6), goldMat);
  staffTopHornL.position.set(-0.56, 3.92, 1.62);
  const staffTopHornR = new THREE.Mesh(makeVoxelBox(0.22, 0.85, 0.22, 0.6), goldMat);
  staffTopHornR.position.set(0.72, 3.92, 1.62);

  // Spinning glowing Emerald Cube Orb inside the Staff of the Nameless One
  const emeraldOrb = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.68, 0.68), emeraldMat);
  emeraldOrb.position.set(0.08, 3.45, 1.56);
  const orbGlow = new THREE.Mesh(
    new THREE.BoxGeometry(1.06, 1.06, 1.06),
    new THREE.MeshBasicMaterial({
      color: 0x36ff8c,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  emeraldOrb.add(orbGlow);

  weaponPivot.add(
    rPauldron,
    rBoneArm,
    staffShaft,
    staffFinialFrame,
    staffTopHornL,
    staffTopHornR,
    emeraldOrb,
  );
  body.add(weaponPivot);

  const enrage = buildBossEnrageAura(0x28ff7c, 0xffd24a, 2.85, 5.4);
  group.add(enrage.group);

  enableShadows(body, true, true);
  orbGlow.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    halo,
    head,
    leftArm,
    rightArm: weaponPivot,
    cape: capePivot,
    staffOrb: emeraldOrb,
    enrageAura: enrage.group,
    enrageAuraMats: enrage.mats,
  };
}

function buildFrostWarden(): BossRig {
  // === THE WRETCHED WRAITH (Minecraft Dungeons Creeping Winter Boss) ===
  const tex = getVoxelTextures();
  const group = new THREE.Group();
  const body = new THREE.Group();
  group.add(body);

  const cobaltRobeMat = voxelMat(0x1b295c, { roughness: 0.86, metalness: 0.08 });
  const indigoRobeMat = voxelMat(0x283b7a, { roughness: 0.82, metalness: 0.1 });
  const abyssMat = voxelMat(0x0b1026, { roughness: 0.94, metalness: 0.04 });
  const wraithFrontMat = voxelMat(0xffffff, {
    map: tex.wraithFace,
    emissive: 0x22d8ff,
    emissiveIntensity: 0.45,
    roughness: 0.72,
  });
  const packedIceMat = voxelMat(0xd4f6ff, {
    map: tex.packedIce,
    roughness: 0.2,
    metalness: 0.24,
    emissive: 0x1aa4e8,
    emissiveIntensity: 0.38,
  });
  const frostCoreMat = voxelMat(0x62f7ff, {
    roughness: 0.14,
    metalness: 0.12,
    emissive: 0x26e4ff,
    emissiveIntensity: 1.9,
  });
  const orbDominanceMat = voxelMat(0xb652ff, {
    roughness: 0.16,
    metalness: 0.22,
    emissive: 0x922cff,
    emissiveIntensity: 1.9,
  });

  // Tall floating blocky tattered cobalt-indigo robe silhouette
  const lowerRobe = new THREE.Mesh(new THREE.BoxGeometry(2.05, 2.25, 1.48), cobaltRobeMat);
  lowerRobe.position.set(0, 1.88, 0);
  const frontTabard = new THREE.Mesh(new THREE.BoxGeometry(1.12, 2.48, 1.62), indigoRobeMat);
  frontTabard.position.set(0, 2.1, 0.04);
  const waistIceTrim = new THREE.Mesh(makeVoxelBox(2.2, 0.32, 1.66, 1.0), packedIceMat);
  waistIceTrim.position.set(0, 2.66, 0);
  body.add(lowerRobe, frontTabard, waistIceTrim);

  // Tattered hanging blocky robe & icicle hem strips
  for (let i = -2; i <= 2; i++) {
    const stripH = 0.75 + (Math.abs(i) % 2) * 0.4;
    const strip = new THREE.Mesh(
      new THREE.BoxGeometry(0.36, stripH, 0.26),
      i % 2 === 0 ? cobaltRobeMat : packedIceMat,
    );
    strip.position.set(i * 0.44, 0.56 - (Math.abs(i) % 2) * 0.12, 0.54);
    body.add(strip);
  }

  // Towering gaunt icy torso housing the Glowing Violet-Cyan ORB OF DOMINANCE SHARD!
  const upperTorso = new THREE.Mesh(new THREE.BoxGeometry(2.42, 1.72, 1.56), indigoRobeMat);
  upperTorso.position.set(0, 3.55, 0);
  const chestVoid = new THREE.Mesh(new THREE.BoxGeometry(1.26, 1.24, 0.52), abyssMat);
  chestVoid.position.set(0, 3.52, 0.64);
  const ribL = new THREE.Mesh(makeVoxelBox(0.32, 1.32, 0.34, 0.8), packedIceMat);
  ribL.position.set(-0.74, 3.52, 0.78);
  const ribR = new THREE.Mesh(makeVoxelBox(0.32, 1.32, 0.34, 0.8), packedIceMat);
  ribR.position.set(0.74, 3.52, 0.78);
  body.add(upperTorso, chestVoid, ribL, ribR);

  // Glowing Violet-Cyan Orb of Dominance Shard pulsing in chest!
  const chestCore = new THREE.Group();
  chestCore.position.set(0, 3.52, 0.94);
  const orbCube = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), orbDominanceMat);
  orbCube.rotation.set(Math.PI / 4, Math.PI / 4, 0);
  const orbCyanShell = new THREE.Mesh(
    new THREE.BoxGeometry(0.86, 0.86, 0.86),
    new THREE.MeshBasicMaterial({
      color: 0x5ef6ff,
      transparent: true,
      opacity: 0.34,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  const orbVioletRing = makeSquarePixelFrame(1.18, 0.1, 0.1, frostCoreMat);
  chestCore.add(orbCube, orbCyanShell, orbVioletRing);
  body.add(chestCore);

  // Jagged Packed-Ice Voxel Shoulder Blocks!
  for (const side of [-1, 1] as const) {
    const pMain = new THREE.Mesh(makeVoxelBox(1.12, 1.02, 1.24, 1.0), packedIceMat);
    pMain.position.set(side * 1.66, 4.18, 0);
    const pSpireTall = new THREE.Mesh(makeVoxelBox(0.52, 1.48, 0.52, 0.9), packedIceMat);
    pSpireTall.position.set(side * 1.88, 5.02, -0.06);
    pSpireTall.rotation.z = -side * 0.24;
    const pSpireOut = new THREE.Mesh(makeVoxelBox(0.46, 0.98, 0.46, 0.8), frostCoreMat);
    pSpireOut.position.set(side * 2.28, 4.52, 0.14);
    pSpireOut.rotation.z = -side * 0.72;
    body.add(pMain, pSpireTall, pSpireOut);
  }

  // Tattered frozen cobalt cloak pivoted at shoulders
  const cloakPivot = new THREE.Group();
  cloakPivot.position.set(0, 4.25, -0.82);
  const cloakMain = new THREE.Mesh(new THREE.BoxGeometry(2.38, 2.86, 0.18), cobaltRobeMat);
  cloakMain.position.set(0, -1.36, -0.14);
  cloakMain.rotation.x = 0.18;
  for (let i = -1; i <= 1; i++) {
    const tail = new THREE.Mesh(
      new THREE.BoxGeometry(0.62, 1.15 + (i === 0 ? 0.35 : 0), 0.16),
      i === 0 ? indigoRobeMat : cobaltRobeMat,
    );
    tail.position.set(i * 0.82, -3.15, -0.44);
    tail.rotation.x = 0.22;
    cloakPivot.add(tail);
  }
  cloakPivot.add(cloakMain);
  body.add(cloakPivot);

  // Ominous Shadowed Wraith Hood Head (wraithFace + hollow cyan eyes + Packed-Ice & Orb Crown!)
  const head = new THREE.Group();
  head.position.set(0, 4.98, 0.14);
  const hoodBlock = new THREE.Mesh(
    new THREE.BoxGeometry(1.36, 1.42, 1.32),
    makeFrontFaceMaterials(wraithFrontMat, cobaltRobeMat),
  );
  const hoodOverhang = new THREE.Mesh(new THREE.BoxGeometry(1.52, 0.28, 1.54), indigoRobeMat);
  hoodOverhang.position.set(0, 0.66, 0.08);
  const eyeGlowL = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.08), frostCoreMat);
  eyeGlowL.position.set(-0.3, 0.04, 0.68);
  const eyeGlowR = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.08), frostCoreMat);
  eyeGlowR.position.set(0.3, 0.04, 0.68);

  // Jagged packed-ice crown + glowing Violet Orb of Dominance Crown Shard!
  const crownBase = new THREE.Mesh(makeVoxelBox(1.48, 0.28, 1.44, 0.9), packedIceMat);
  crownBase.position.y = 0.84;
  const crownOrbShard = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.72, 0.46), orbDominanceMat);
  crownOrbShard.position.set(0, 1.34, 0.22);
  crownOrbShard.rotation.y = Math.PI / 4;
  const crownSpikeL = new THREE.Mesh(makeVoxelBox(0.32, 0.98, 0.32, 0.8), packedIceMat);
  crownSpikeL.position.set(-0.62, 1.32, 0.08);
  crownSpikeL.rotation.z = 0.2;
  const crownSpikeR = new THREE.Mesh(makeVoxelBox(0.32, 0.98, 0.32, 0.8), packedIceMat);
  crownSpikeR.position.set(0.62, 1.32, 0.08);
  crownSpikeR.rotation.z = -0.2;
  head.add(
    hoodBlock,
    hoodOverhang,
    eyeGlowL,
    eyeGlowR,
    crownBase,
    crownOrbShard,
    crownSpikeL,
    crownSpikeR,
  );
  body.add(head);

  // Orbiting Blocky Packed-Ice & Violet Dominance Shards Halo!
  const halo = new THREE.Group();
  halo.position.set(0, 4.78, -0.34);
  const outerHaloFrame = makeSquarePixelFrame(4.6, 0.14, 0.14, frostCoreMat);
  const innerHaloFrame = makeSquarePixelFrame(3.4, 0.12, 0.12, orbDominanceMat);
  halo.add(outerHaloFrame, innerHaloFrame);
  halo.userData.innerRing = innerHaloFrame;

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const shard = new THREE.Mesh(
      makeVoxelBox(0.36, 0.94, 0.36, 0.8),
      i % 2 === 0 ? packedIceMat : i % 4 === 1 ? frostCoreMat : orbDominanceMat,
    );
    shard.position.set(Math.cos(a) * 2.86, Math.sin(a) * 2.86, 0);
    shard.rotation.z = a - Math.PI / 2;
    halo.add(shard);
  }
  body.add(halo);

  // Hovering Frosty Voxel Arms (wide spread during frost-nova windups!)
  const leftArm = new THREE.Group();
  leftArm.position.set(-2.15, 3.62, 0.24);
  const lSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.48, 0.62), cobaltRobeMat);
  lSleeve.position.set(0, -0.7, 0.22);
  lSleeve.rotation.x = -0.35;
  const lCuff = new THREE.Mesh(makeVoxelBox(0.7, 0.28, 0.7, 0.8), packedIceMat);
  lCuff.position.set(0, -1.32, 0.44);
  const lClaw = new THREE.Mesh(makeVoxelBox(0.46, 0.68, 0.46, 0.8), frostCoreMat);
  lClaw.position.set(0, -1.78, 0.62);
  leftArm.add(lSleeve, lCuff, lClaw);
  body.add(leftArm);

  // Right hovering frosty voxel arm + Blocky Packed-Ice & Orb-Shard Frost Scepter
  const weaponPivot = new THREE.Group();
  weaponPivot.position.set(2.15, 3.62, 0.28);
  const rSleeve = new THREE.Mesh(new THREE.BoxGeometry(0.62, 1.44, 0.62), cobaltRobeMat);
  rSleeve.position.set(0, -0.64, 0.32);
  rSleeve.rotation.x = -0.58;
  const rCuff = new THREE.Mesh(makeVoxelBox(0.7, 0.28, 0.7, 0.8), packedIceMat);
  rCuff.position.set(0, -1.16, 0.62);

  const scepterShaft = new THREE.Mesh(makeVoxelBox(0.24, 4.9, 0.24, 0.9), packedIceMat);
  scepterShaft.position.set(0.08, 0.55, 0.98);
  scepterShaft.rotation.x = 0.22;
  const scepterProngL = new THREE.Mesh(makeVoxelBox(0.22, 1.15, 0.28, 0.8), packedIceMat);
  scepterProngL.position.set(-0.46, 3.05, 1.52);
  scepterProngL.rotation.z = 0.22;
  const scepterProngR = new THREE.Mesh(makeVoxelBox(0.22, 1.15, 0.28, 0.8), packedIceMat);
  scepterProngR.position.set(0.62, 3.05, 1.52);
  scepterProngR.rotation.z = -0.22;
  const scepterTip = new THREE.Mesh(makeVoxelBox(0.32, 0.92, 0.32, 0.8), frostCoreMat);
  scepterTip.position.set(0.08, 3.92, 1.72);

  const staffOrb = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.62, 0.62), orbDominanceMat);
  staffOrb.position.set(0.08, 3.05, 1.54);
  staffOrb.rotation.set(Math.PI / 4, Math.PI / 4, 0);
  const orbGlow = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.96, 0.96),
    new THREE.MeshBasicMaterial({
      color: 0x54f0ff,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  staffOrb.add(orbGlow);

  weaponPivot.add(
    rSleeve,
    rCuff,
    scepterShaft,
    scepterProngL,
    scepterProngR,
    scepterTip,
    staffOrb,
  );
  body.add(weaponPivot);

  const enrage = buildBossEnrageAura(0xa84dff, 0x4ef4ff, 2.95, 5.6);
  group.add(enrage.group);

  enableShadows(body, true, true);
  orbCyanShell.castShadow = false;
  orbGlow.castShadow = false;
  return {
    group,
    body,
    weaponPivot,
    halo,
    head,
    leftArm,
    rightArm: weaponPivot,
    cape: cloakPivot,
    staffOrb,
    chestCore,
    orbShard: crownOrbShard,
    enrageAura: enrage.group,
    enrageAuraMats: enrage.mats,
  };
}

export function createBossMesh(bossId: BossId): BossRig {
  switch (bossId) {
    case 'king_bonk':
      return buildKingBonk();
    case 'pharaoh_bonecrusher':
      return buildPharaohBonecrusher();
    case 'frost_warden':
      return buildFrostWarden();
  }
}
