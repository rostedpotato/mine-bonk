import * as THREE from 'three';
import { ENEMY_ARCHETYPE_IDS } from '../data/enemies';
import type {
  EnemyArchetype,
  EnemyEntity,
  PickupEntity,
  PickupKind,
  ProjectileEntity,
  Vec3,
} from '../types';
import { getVoxelTextures } from './VoxelTextures';

const ENEMY_CAP_PER_ARCHETYPE = 280;
const XP_GEM_CAP = 720;
const SILVER_CAP = 360;
const GOLD_CAP = 360;
const HEALTH_CAP = 120;
const FIREBALL_CAP = 220;
const BOOMERANG_CAP = 140;
const ORB_CAP = 320;
const SLASH_CAP = 96;
const BOLT_CAP = 96;
const BULLET_CAP = 240;
const GRAVITY_ORB_CAP = 64;
const ORBIT_BLADE_CAP = 64;

interface GeometryPart {
  geo: THREE.BufferGeometry;
  tint: number;
  materialIndex?: number;
}

interface ArticulatedEnemyPool {
  body: THREE.InstancedMesh;
  leftArm: THREE.InstancedMesh;
  rightArm: THREE.InstancedMesh;
  leftLeg?: THREE.InstancedMesh;
  rightLeg?: THREE.InstancedMesh;
}

/**
 * Pure-Three.js geometry merger preserving position, normal, UV, vertex color,
 * and optional multi-material groups so articulated voxel parts render cleanly
 * in a single InstancedMesh draw call.
 */
function mergePartGeometries(parts: readonly GeometryPart[]): THREE.BufferGeometry {
  let hasMultiMat = false;
  for (let i = 0; i < parts.length; i++) {
    if ((parts[i].materialIndex ?? 0) > 0) {
      hasMultiMat = true;
      break;
    }
  }

  // Group parts by materialIndex when multiple materials are used so each
  // material maps to a single contiguous draw-group range.
  const ordered = hasMultiMat
    ? [...parts].sort((a, b) => (a.materialIndex ?? 0) - (b.materialIndex ?? 0))
    : parts;

  let totalVerts = 0;
  const prepared: {
    pos: Float32Array;
    norm: Float32Array;
    uv: Float32Array;
    color: THREE.Color;
    materialIndex: number;
  }[] = [];

  for (let i = 0; i < ordered.length; i++) {
    const part = ordered[i];
    const g = part.geo.index ? part.geo.toNonIndexed() : part.geo.clone();
    g.computeVertexNormals();
    const posAttr = g.attributes.position as THREE.BufferAttribute;
    const normAttr = g.attributes.normal as THREE.BufferAttribute;
    const uvAttr = g.attributes.uv as THREE.BufferAttribute | undefined;
    const pos = new Float32Array(posAttr.array);
    const norm = new Float32Array(normAttr.array);
    const uv = uvAttr
      ? new Float32Array(uvAttr.array)
      : new Float32Array(posAttr.count * 2);
    totalVerts += posAttr.count;
    prepared.push({
      pos,
      norm,
      uv,
      color: new THREE.Color(part.tint),
      materialIndex: part.materialIndex ?? 0,
    });
    g.dispose();
    part.geo.dispose();
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = new Float32Array(totalVerts * 3);
  const outUv = new Float32Array(totalVerts * 2);
  const outColor = new Float32Array(totalVerts * 3);

  const merged = new THREE.BufferGeometry();
  let offset = 0;
  let groupStart = 0;
  let currentMatIdx = prepared.length > 0 ? prepared[0].materialIndex : 0;

  for (let pIdx = 0; pIdx < prepared.length; pIdx++) {
    const p = prepared[pIdx];
    const vertCount = p.pos.length / 3;

    if (hasMultiMat && p.materialIndex !== currentMatIdx) {
      merged.addGroup(groupStart, offset - groupStart, currentMatIdx);
      groupStart = offset;
      currentMatIdx = p.materialIndex;
    }

    outPos.set(p.pos, offset * 3);
    outNorm.set(p.norm, offset * 3);
    outUv.set(p.uv, offset * 2);
    for (let i = 0; i < vertCount; i++) {
      const idx = (offset + i) * 3;
      outColor[idx] = p.color.r;
      outColor[idx + 1] = p.color.g;
      outColor[idx + 2] = p.color.b;
    }
    offset += vertCount;
  }

  if (hasMultiMat && offset > groupStart) {
    merged.addGroup(groupStart, offset - groupStart, currentMatIdx);
  }

  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  merged.setAttribute('color', new THREE.BufferAttribute(outColor, 3));
  merged.computeBoundingSphere();
  return merged;
}

function boxPart(
  w: number,
  h: number,
  d: number,
  x: number,
  y: number,
  z: number,
  tint: number,
  opts?: { rx?: number; ry?: number; rz?: number; materialIndex?: number },
): GeometryPart {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (opts?.rx) geo.rotateX(opts.rx);
  if (opts?.ry) geo.rotateY(opts.ry);
  if (opts?.rz) geo.rotateZ(opts.rz);
  geo.translate(x, y, z);
  return { geo, tint, materialIndex: opts?.materialIndex };
}

function facePlanePart(
  w: number,
  h: number,
  x: number,
  y: number,
  z: number,
  materialIndex: number,
  tint = 0xffffff,
): GeometryPart {
  const geo = new THREE.PlaneGeometry(w, h);
  geo.translate(x, y, z);
  return { geo, tint, materialIndex };
}

// ---------------------------------------------------------------------------
// 1. Armored Dungeon Zombie (`goblin`)
// ---------------------------------------------------------------------------

function buildZombieBodyGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Teal tattered dungeon tunic torso
    boxPart(0.54, 0.56, 0.32, 0, 0.72, 0, 0x2496a6),
    // Tattered lower tunic hem flaps
    boxPart(0.20, 0.12, 0.08, -0.14, 0.42, 0.14, 0x1b6d7c),
    boxPart(0.18, 0.10, 0.08, 0.15, 0.43, 0.14, 0x207f90),
    boxPart(0.28, 0.11, 0.08, -0.06, 0.42, -0.14, 0x1a6875),
    // Dungeon leather belt & iron buckle
    boxPart(0.58, 0.10, 0.36, 0, 0.49, 0, 0x523620),
    boxPart(0.14, 0.12, 0.06, 0, 0.49, 0.17, 0xb4c2d4),
    // Iron chest harness plate
    boxPart(0.56, 0.24, 0.35, 0, 0.85, 0.01, 0x90a0b4),
    boxPart(0.16, 0.32, 0.36, 0, 0.74, 0.01, 0x6f7e92),
    // Mossy neck
    boxPart(0.22, 0.10, 0.22, 0, 1.01, 0.01, 0x4d8c37),
    // Blocky mossy-green zombie head (0x5ca642)
    boxPart(0.52, 0.52, 0.52, 0, 1.26, 0.02, 0x5ca642),
    // Darker mossy pixel crown & slight brow ridge overhang
    boxPart(0.54, 0.10, 0.54, 0, 1.49, 0.02, 0x427a30),
    boxPart(0.54, 0.07, 0.10, 0, 1.43, 0.26, 0x3b6e2a),
    // Pixel zombie face texture on front +Z face
    facePlanePart(0.50, 0.50, 0, 1.26, 0.286, 1, 0xffffff),
  ]);
}

function buildZombieArmGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = shoulder joint; arm extends outstretched forward along +Z
  return mergePartGeometries([
    // Chunky iron shoulder pad seated flush into torso
    boxPart(0.26, 0.24, 0.28, 0, 0.03, 0.0, 0x98a8bc),
    boxPart(0.28, 0.07, 0.30, 0, 0.13, 0.0, 0x667488),
    // Teal tattered sleeve
    boxPart(0.20, 0.20, 0.24, 0, -0.01, 0.18, 0x2496a6),
    // Outstretched mossy-green forearm & blocky fist
    boxPart(0.18, 0.18, 0.40, 0, -0.02, 0.46, 0x5ca642),
    boxPart(0.20, 0.20, 0.12, 0, -0.02, 0.63, 0x4c8d36),
  ]);
}

function buildZombieLegGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = hip joint; extends down to y = -0.44
  return mergePartGeometries([
    boxPart(0.22, 0.36, 0.24, 0, -0.16, 0, 0x384b76),
    boxPart(0.24, 0.12, 0.28, 0, -0.38, 0.02, 0x3b3028),
  ]);
}

// ---------------------------------------------------------------------------
// 2. Skeleton Vanguard (`bone_runner`)
// ---------------------------------------------------------------------------

function buildSkeletonBodyGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Pelvis + blue-iron vanguard waist tasset
    boxPart(0.38, 0.14, 0.22, 0, 0.58, 0, 0xd8d0bc),
    boxPart(0.42, 0.12, 0.26, 0, 0.59, 0.01, 0x446e9e),
    // Blocky skeletal spine & dark hollow rib interior
    boxPart(0.14, 0.56, 0.14, 0, 0.88, -0.03, 0xd4ccb8),
    boxPart(0.30, 0.40, 0.14, 0, 0.90, 0.01, 0x20242e),
    // Crisp horizontal blocky bone ribcage bars + sternum
    boxPart(0.44, 0.075, 0.24, 0, 0.77, 0.02, 0xf2ece0),
    boxPart(0.46, 0.075, 0.25, 0, 0.90, 0.02, 0xf6f1e6),
    boxPart(0.44, 0.075, 0.24, 0, 1.03, 0.02, 0xf2ece0),
    boxPart(0.10, 0.34, 0.07, 0, 0.90, 0.13, 0xf7f2e8),
    // Clavicle/shoulder bar
    boxPart(0.50, 0.09, 0.18, 0, 1.08, 0.0, 0xeae3d2),
    // Crisp bone-white boxy skull
    boxPart(0.46, 0.46, 0.46, 0, 1.36, 0.02, 0xf0eadb),
    // Blue-iron Vanguard Helmet (crown, cheek guards, neck guard, crest)
    boxPart(0.54, 0.14, 0.54, 0, 1.61, 0.01, 0x4b7cb3),
    boxPart(0.08, 0.34, 0.48, -0.26, 1.41, -0.01, 0x446fa3),
    boxPart(0.08, 0.34, 0.48, 0.26, 1.41, -0.01, 0x446fa3),
    boxPart(0.52, 0.34, 0.09, 0, 1.41, -0.22, 0x3a6190),
    boxPart(0.52, 0.08, 0.09, 0, 1.56, 0.24, 0x679ad1),
    boxPart(0.10, 0.18, 0.50, 0, 1.73, 0.0, 0x82b8f0),
    // Crisp bone skull face with hollow eye sockets & bone grin on front +Z
    facePlanePart(0.44, 0.44, 0, 1.36, 0.256, 1, 0xffffff),
  ]);
}

function buildSkeletonLeftArmGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = left shoulder joint; hangs down with Vanguard buckler
  return mergePartGeometries([
    // Blue-iron vanguard pauldron
    boxPart(0.22, 0.18, 0.26, 0, 0.03, 0, 0x4b7cb3),
    boxPart(0.24, 0.06, 0.28, 0, 0.11, 0, 0x76aae0),
    // Thin skeletal bone arm
    boxPart(0.11, 0.54, 0.11, 0, -0.27, 0.02, 0xeee8d8),
    boxPart(0.13, 0.10, 0.13, 0, -0.50, 0.02, 0xe2dac8),
    // Compact blue-iron Vanguard buckler shield
    boxPart(0.07, 0.38, 0.32, -0.09, -0.34, 0.11, 0x4876ab),
    boxPart(0.09, 0.15, 0.15, -0.10, -0.34, 0.11, 0xa8d0f5),
  ]);
}

function buildSkeletonRightArmGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = right shoulder joint; holds blocky Vanguard glaive blade
  return mergePartGeometries([
    // Blue-iron vanguard pauldron
    boxPart(0.22, 0.18, 0.26, 0, 0.03, 0, 0x4b7cb3),
    boxPart(0.24, 0.06, 0.28, 0, 0.11, 0, 0x76aae0),
    // Thin skeletal bone arm
    boxPart(0.11, 0.54, 0.11, 0, -0.27, 0.02, 0xeee8d8),
    // Blocky iron Vanguard blade extending forward from fist
    boxPart(0.08, 0.08, 0.22, 0, -0.50, 0.04, 0x5c3e26),
    boxPart(0.20, 0.07, 0.07, 0, -0.50, 0.16, 0x679ad1),
    boxPart(0.07, 0.10, 0.52, 0, -0.50, 0.44, 0xd8e8f8),
    boxPart(0.05, 0.07, 0.12, 0, -0.50, 0.74, 0xf2f9ff),
  ]);
}

function buildSkeletonLegGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = hip joint; extends down to y = -0.56
  return mergePartGeometries([
    boxPart(0.12, 0.56, 0.12, 0, -0.26, 0, 0xeae3d2),
    boxPart(0.16, 0.22, 0.18, 0, -0.45, 0.02, 0x446fa3),
  ]);
}

// ---------------------------------------------------------------------------
// 3. Redstone Golem (`stone_golem`)
// ---------------------------------------------------------------------------

function buildRedstoneGolemBodyGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Massive hulking dark basalt chest & shoulders (mat 0: redstoneStone + redstoneEmissive)
    boxPart(1.66, 1.14, 1.06, 0, 1.54, 0.04, 0xffffff, { materialIndex: 0 }),
    // Towering stepped shoulder humps framing the inset head
    boxPart(0.56, 0.34, 0.94, -0.58, 2.20, 0.0, 0xf0f2f8, { materialIndex: 0 }),
    boxPart(0.56, 0.34, 0.94, 0.58, 2.20, 0.0, 0xf0f2f8, { materialIndex: 0 }),
    // Tapered heavy basalt waist/pelvis
    boxPart(1.06, 0.44, 0.76, 0, 0.80, 0.0, 0xd4d8e2, { materialIndex: 0 }),
    // Inset boxy basalt head set forward between shoulders
    boxPart(0.68, 0.56, 0.64, 0, 1.98, 0.34, 0xe2e6f0, { materialIndex: 0 }),
    boxPart(0.74, 0.14, 0.18, 0, 2.18, 0.60, 0xc6cad6, { materialIndex: 0 }),
    boxPart(0.56, 0.14, 0.18, 0, 1.76, 0.60, 0xc6cad6, { materialIndex: 0 }),
    // Glowing white-red eyes & blazing furnace core (mat 1: bright emissive)
    boxPart(0.20, 0.12, 0.07, -0.17, 2.02, 0.65, 0xff3826, { materialIndex: 1 }),
    boxPart(0.20, 0.12, 0.07, 0.17, 2.02, 0.65, 0xff3826, { materialIndex: 1 }),
    boxPart(0.12, 0.08, 0.09, -0.17, 2.02, 0.66, 0xfff2e8, { materialIndex: 1 }),
    boxPart(0.12, 0.08, 0.09, 0.17, 2.02, 0.66, 0xfff2e8, { materialIndex: 1 }),
    // Recessed molten redstone chest furnace core
    boxPart(0.48, 0.48, 0.14, 0, 1.50, 0.54, 0xff3a1f, { materialIndex: 1 }),
    boxPart(0.24, 0.24, 0.18, 0, 1.50, 0.56, 0xffe8b8, { materialIndex: 1 }),
    // Back redstone energy spine crystals
    boxPart(0.28, 0.52, 0.18, 0, 1.84, -0.52, 0xff3822, { materialIndex: 1 }),
    boxPart(0.20, 0.32, 0.14, 0, 1.32, -0.50, 0xff5a2c, { materialIndex: 1 }),
  ]);
}

function buildRedstoneGolemArmGeometry(side: -1 | 1): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = shoulder joint; heavy stone arm hangs down to colossal fist
  return mergePartGeometries([
    boxPart(0.54, 0.68, 0.56, 0, -0.22, 0, 0xf4f6fc, { materialIndex: 0 }),
    boxPart(0.68, 0.84, 0.72, 0, -0.98, 0.06, 0xffffff, { materialIndex: 0 }),
    // Glowing redstone knuckles & outer arm conduit
    boxPart(0.50, 0.14, 0.12, 0, -1.24, 0.42, 0xff4424, { materialIndex: 1 }),
    boxPart(0.12, 0.36, 0.14, side * 0.34, -0.96, 0.06, 0xff3820, { materialIndex: 1 }),
  ]);
}

function buildRedstoneGolemLegGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = hip joint; heavy stomping stone leg extends down to y = -0.72
  return mergePartGeometries([
    boxPart(0.52, 0.76, 0.62, 0, -0.34, 0, 0xe4e8f2, { materialIndex: 0 }),
    boxPart(0.56, 0.22, 0.72, 0, -0.61, 0.06, 0xd0d5e0, { materialIndex: 0 }),
  ]);
}

// ---------------------------------------------------------------------------
// 4. Vex (`spore_bat`)
// ---------------------------------------------------------------------------

function buildVexBodyGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Blocky pale-blue imp head (0x7cc8ff)
    boxPart(0.46, 0.46, 0.46, 0, 0.34, 0.04, 0x7cc8ff),
    // Slate-blue pixel hair cap
    boxPart(0.48, 0.10, 0.48, 0, 0.55, 0.02, 0x467cb8),
    // Fierce angled pixel brows + bright glowing eyes + scowl
    boxPart(0.18, 0.065, 0.06, -0.12, 0.41, 0.28, 0x142544, { rz: -0.26 }),
    boxPart(0.18, 0.065, 0.06, 0.12, 0.41, 0.28, 0x142544, { rz: 0.26 }),
    boxPart(0.11, 0.065, 0.06, -0.12, 0.34, 0.28, 0xebffff),
    boxPart(0.11, 0.065, 0.06, 0.12, 0.34, 0.28, 0xebffff),
    boxPart(0.14, 0.04, 0.05, 0, 0.22, 0.27, 0x1f3a63),
    // Tapered pale-blue blocky torso & wispy floating lower robe strips
    boxPart(0.34, 0.38, 0.22, 0, -0.06, 0, 0x66b8fa),
    boxPart(0.12, 0.24, 0.12, -0.09, -0.34, -0.03, 0x4d98e0),
    boxPart(0.12, 0.28, 0.12, 0.09, -0.37, -0.02, 0x4d98e0),
    boxPart(0.10, 0.30, 0.10, 0, -0.40, -0.05, 0x5caaf2),
    // Left arm tucked + right arm thrust forward holding tiny glowing iron blade
    boxPart(0.12, 0.30, 0.12, -0.23, -0.01, 0.08, 0x7cc8ff, { rx: -0.55 }),
    boxPart(0.12, 0.30, 0.12, 0.23, 0.01, 0.14, 0x7cc8ff, { rx: -1.2 }),
    // Tiny glowing iron blade
    boxPart(0.06, 0.06, 0.16, 0.25, 0.04, 0.26, 0x543a28),
    boxPart(0.18, 0.07, 0.06, 0.25, 0.04, 0.34, 0xcbe8ff),
    boxPart(0.065, 0.09, 0.48, 0.25, 0.04, 0.60, 0xeefaff),
    boxPart(0.045, 0.06, 0.12, 0.25, 0.04, 0.88, 0xffffff),
  ]);
}

function buildVexWingGeometry(side: -1 | 1): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = wing hinge flush on Vex upper back; stepped pixel wing extends along side * +X
  return mergePartGeometries([
    boxPart(0.28, 0.34, 0.05, side * 0.12, 0.04, -0.04, 0xb8e8ff),
    boxPart(0.34, 0.42, 0.045, side * 0.40, 0.12, -0.10, 0x8cd6ff),
    boxPart(0.26, 0.24, 0.04, side * 0.66, 0.24, -0.15, 0xd8f4ff),
    boxPart(0.20, 0.18, 0.04, side * 0.56, -0.04, -0.12, 0x6ab4f0),
  ]);
}

// ---------------------------------------------------------------------------
// 5. Wraith (`phantom`)
// ---------------------------------------------------------------------------

function buildWraithBodyGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Tall shadowy-indigo blocky tattered robe torso (mat 0)
    boxPart(0.58, 0.88, 0.42, 0, 0.04, 0, 0x2d2859, { materialIndex: 0 }),
    // Draped dark shoulder mantle
    boxPart(0.72, 0.24, 0.48, 0, 0.38, 0, 0x3a3470, { materialIndex: 0 }),
    // Pale cyan arcane stole rune strip down chest
    boxPart(0.16, 0.68, 0.04, 0, 0.06, 0.22, 0x3e98c8, { materialIndex: 0 }),
    // Asymmetrical dangling tattered pixel robe tail streamers
    boxPart(0.18, 0.54, 0.14, 0, -0.64, -0.04, 0x201c45, { materialIndex: 0 }),
    boxPart(0.15, 0.42, 0.14, -0.22, -0.56, 0.02, 0x262152, { materialIndex: 0 }),
    boxPart(0.15, 0.44, 0.14, 0.22, -0.58, 0.02, 0x262152, { materialIndex: 0 }),
    boxPart(0.14, 0.34, 0.12, -0.12, -0.50, -0.14, 0x1a1738, { materialIndex: 0 }),
    boxPart(0.14, 0.36, 0.12, 0.12, -0.52, -0.14, 0x2d6896, { materialIndex: 0 }),
    // Deep blocky shadowy-indigo Wraith Hood
    boxPart(0.56, 0.56, 0.56, 0, 0.78, 0.04, 0x25214a, { materialIndex: 0 }),
    boxPart(0.62, 0.14, 0.64, 0, 1.07, 0.06, 0x322d62, { materialIndex: 0 }),
    boxPart(0.42, 0.24, 0.18, 0, 0.94, -0.28, 0x2a2554, { materialIndex: 0 }),
    // Front hood face with glowing bright-cyan hollow pixel eyes (mat 1: wraithFace)
    facePlanePart(0.52, 0.52, 0, 0.78, 0.326, 1, 0xffffff),
  ]);
}

function buildWraithSleeveGeometry(): THREE.BufferGeometry {
  // Pivot (0, 0, 0) = shoulder joint; billowing raised spell-casting blocky sleeve along +Z
  return mergePartGeometries([
    boxPart(0.26, 0.26, 0.54, 0, 0.02, 0.20, 0x332d64),
    // Wide tattered hanging draped sleeve cuff
    boxPart(0.24, 0.44, 0.34, 0, -0.18, 0.32, 0x221e48),
    boxPart(0.22, 0.14, 0.26, 0, -0.44, 0.36, 0x3888b8),
    // Glowing pale spectral caster hand peeking from cuff
    boxPart(0.14, 0.14, 0.16, 0, 0.04, 0.50, 0x7eeeff),
  ]);
}

// ---------------------------------------------------------------------------
// Voxel Pickups & Projectiles (strictly blocky Minecraft Dungeons geometry)
// ---------------------------------------------------------------------------

/** Blocky pixel Emerald / XP Cube crystal built strictly from stepped BoxGeometry. */
function buildXpCubeGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.30, 0.44, 0.30, 0, 0, 0, 0xffffff),
    boxPart(0.20, 0.09, 0.20, 0, 0.25, 0, 0xe8fff0),
    boxPart(0.20, 0.09, 0.20, 0, -0.25, 0, 0xc8ebd4),
    boxPart(0.36, 0.22, 0.22, 0, 0, 0, 0xf2fff6),
    boxPart(0.22, 0.22, 0.36, 0, 0, 0, 0xf2fff6),
  ]);
}

/** Chunky octagonal-stepped Gold Dungeon Coin built from crossed BoxGeometry slabs. */
function buildGoldCoinGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.48, 0.48, 0.10, 0, 0, 0, 0xf6e6be),
    boxPart(0.48, 0.48, 0.10, 0, 0, 0, 0xf6e6be, { rz: Math.PI / 4 }),
    boxPart(0.26, 0.26, 0.14, 0, 0, 0, 0xffffff),
  ]);
}

/** Crisp beveled square Silver Dungeon Coin distinct from Gold coins. */
function buildSilverCoinGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.42, 0.42, 0.09, 0, 0, 0, 0xe6effc),
    boxPart(0.24, 0.24, 0.13, 0, 0, 0, 0xffffff, { rz: Math.PI / 4 }),
  ]);
}

/** Blocky Minecraft Dungeons pixel Heart voxel pickup. */
function buildHealthHeartGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Lower tip & mid-lower tier
    boxPart(0.18, 0.16, 0.22, 0, -0.20, 0, 0xd82848),
    boxPart(0.36, 0.16, 0.24, 0, -0.06, 0, 0xff3b5c),
    // Wide center bar
    boxPart(0.52, 0.18, 0.26, 0, 0.08, 0, 0xff4668),
    // Upper dual pixel heart lobes
    boxPart(0.22, 0.18, 0.26, -0.15, 0.22, 0, 0xff5274),
    boxPart(0.22, 0.18, 0.26, 0.15, 0.22, 0, 0xff5274),
    // Crisp bright pixel specular glint cube on upper-left lobe
    boxPart(0.09, 0.09, 0.06, -0.17, 0.24, 0.13, 0xffe4ea),
  ]);
}

/** Tumbling blazing outer cube + corner pixel embers for Voxel Fireballs. */
function buildFireballHaloGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.68, 0.68, 0.68, 0, 0, 0, 0xff8022),
    boxPart(0.22, 0.22, 0.22, 0.38, 0.32, 0.24, 0xffcc44),
    boxPart(0.20, 0.20, 0.20, -0.36, -0.28, 0.30, 0xff6a1a),
    boxPart(0.18, 0.18, 0.18, 0.24, -0.34, -0.34, 0xffaa2b),
  ]);
}

/** Chunky blocky Bone Boomerang with bone knuckle ends and rune core. */
function buildBoomerangGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.18, 0.12, 0.68, -0.18, 0, -0.16, 0xf4efe0, { ry: 0.55 }),
    boxPart(0.18, 0.12, 0.68, 0.18, 0, -0.16, 0xf4efe0, { ry: -0.55 }),
    boxPart(0.24, 0.15, 0.18, -0.38, 0, -0.44, 0xfffaf0, { ry: 0.55 }),
    boxPart(0.24, 0.15, 0.18, 0.38, 0, -0.44, 0xfffaf0, { ry: -0.55 }),
    boxPart(0.28, 0.16, 0.24, 0, 0, 0.08, 0x52f2c8),
  ]);
}

/** Blocky voxel enemy/boss magic cube projectile (nested cubes). */
function buildVoxelOrbGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.54, 0.54, 0.54, 0, 0, 0, 0xffffff),
    boxPart(0.68, 0.22, 0.68, 0, 0, 0, 0xe8d0ff, { ry: Math.PI / 4 }),
  ]);
}

/** Stepped voxel-faceted crescent slash wave lying in the XZ plane along +X. */
function buildSlashWaveGeometry(): THREE.BufferGeometry {
  const segments = 10;
  const arcStart = -Math.PI * 0.46;
  const arcEnd = Math.PI * 0.46;
  const verts = new Float32Array(segments * 6 * 3);
  const norms = new Float32Array(segments * 6 * 3);
  const colors = new Float32Array(segments * 6 * 3);

  const writeVert = (
    idx: number,
    x: number,
    y: number,
    z: number,
    shade: number,
  ): void => {
    const o = idx * 3;
    verts[o] = x;
    verts[o + 1] = y;
    verts[o + 2] = z;
    norms[o] = 0;
    norms[o + 1] = 1;
    norms[o + 2] = 0;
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
    // Crisp stepped pixel notch modulation along outer arc
    const notch = i % 2 === 0 ? 0.05 : -0.02;
    const outer0 = 1.18 - 0.14 * (1 - p0) + notch;
    const outer1 = 1.18 - 0.14 * (1 - p1) + notch;
    const inner0 = outer0 - 0.58 * Math.pow(p0, 0.72);
    const inner1 = outer1 - 0.58 * Math.pow(p1, 0.72);

    const ox0 = Math.cos(t0) * outer0;
    const oz0 = -Math.sin(t0) * outer0;
    const ix0 = Math.cos(t0) * inner0;
    const iz0 = -Math.sin(t0) * inner0;

    const ox1 = Math.cos(t1) * outer1;
    const oz1 = -Math.sin(t1) * outer1;
    const ix1 = Math.cos(t1) * inner1;
    const iz1 = -Math.sin(t1) * inner1;

    const outerShade0 = 0.68 + 0.32 * p0;
    const outerShade1 = 0.68 + 0.32 * p1;
    const innerShade0 = 0.34 + 0.28 * p0;
    const innerShade1 = 0.34 + 0.28 * p1;

    writeVert(v++, ix0, 0, iz0, innerShade0);
    writeVert(v++, ox0, 0.03 * p0, oz0, outerShade0);
    writeVert(v++, ox1, 0.03 * p1, oz1, outerShade1);

    writeVert(v++, ix0, 0, iz0, innerShade0);
    writeVert(v++, ox1, 0.03 * p1, oz1, outerShade1);
    writeVert(v++, ix1, 0, iz1, innerShade1);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(norms, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  return geo;
}

/** Stepped blocky electric bolt dart oriented along +Z. */
function buildChainBoltGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.18, 0.18, 0.42, 0, 0, 0.32, 0xffffff),
    boxPart(0.14, 0.14, 0.42, 0.07, 0.05, -0.06, 0x9ef6ff),
    boxPart(0.10, 0.10, 0.42, -0.05, -0.04, -0.44, 0x4be4ff),
  ]);
}

/** Chunky Gold Bullet Cubes / Streaks oriented along +Z for Revolver rounds. */
function buildBulletTracerGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    boxPart(0.20, 0.20, 0.32, 0, 0, 0.32, 0xfff8cf),
    boxPart(0.16, 0.16, 0.54, 0, 0, -0.10, 0xffd24a),
    boxPart(0.10, 0.10, 0.82, 0, 0, -0.76, 0xff9d2e),
  ]);
}

/** Counter-rotating hollow square voxel accretion frame for Obsidian/Ender Gravity Cubes. */
function buildGravityFrameGeometry(): THREE.BufferGeometry {
  const parts: GeometryPart[] = [];
  const addSquareFrame = (
    halfSpan: number,
    barThick: number,
    rx: number,
    ry: number,
    rz: number,
    tint: number,
  ): void => {
    const full = halfSpan * 2 + barThick;
    const bars: readonly [number, number, number, number, number, number][] = [
      [full, barThick, barThick, 0, halfSpan, 0],
      [full, barThick, barThick, 0, -halfSpan, 0],
      [barThick, full, barThick, halfSpan, 0, 0],
      [barThick, full, barThick, -halfSpan, 0, 0],
    ];
    const euler = new THREE.Euler(rx, ry, rz, 'YXZ');
    const mat = new THREE.Matrix4().makeRotationFromEuler(euler);
    for (const [w, h, d, x, y, z] of bars) {
      const geo = new THREE.BoxGeometry(w, h, d);
      geo.translate(x, y, z);
      geo.applyMatrix4(mat);
      parts.push({ geo, tint });
    }
  };

  addSquareFrame(0.84, 0.13, Math.PI * 0.36, 0.2, 0.32, 0xe066ff);
  addSquareFrame(0.68, 0.11, -Math.PI * 0.32, 0.85, -0.25, 0x7c5cff);
  // Corner ender spark voxels
  parts.push(boxPart(0.18, 0.18, 0.18, 0.68, 0.45, 0.35, 0xf6c8ff));
  parts.push(boxPart(0.18, 0.18, 0.18, -0.68, -0.45, -0.35, 0xa866ff));

  return mergePartGeometries(parts);
}

/** Blocky Enchanted Orbit Blade / Aegis Shield voxel sword built strictly from BoxGeometry. */
function buildOrbitBladeGeometry(): THREE.BufferGeometry {
  return mergePartGeometries([
    // Chunky stepped diamond/enchanted voxel blade
    boxPart(0.18, 0.08, 0.92, 0, 0, 0.22, 0xe6f6ff),
    boxPart(0.12, 0.08, 0.22, 0, 0, 0.78, 0xffffff),
    boxPart(0.07, 0.07, 0.14, 0, 0, 0.95, 0xffffff),
    // Twin Aegis rune-wing flank blocks
    boxPart(0.12, 0.09, 0.36, -0.20, 0, -0.02, 0x80dcff),
    boxPart(0.12, 0.09, 0.36, 0.20, 0, -0.02, 0x80dcff),
    // Golden pixel crossguard, enchanted indigo hilt & glowing cyan pommel cube
    boxPart(0.52, 0.10, 0.14, 0, 0, -0.28, 0xffe066),
    boxPart(0.12, 0.09, 0.30, 0, 0, -0.48, 0x8a5cff),
    boxPart(0.16, 0.14, 0.16, 0, 0, -0.66, 0x52fff0),
  ]);
}

function initPoolMesh(
  geo: THREE.BufferGeometry,
  mat: THREE.Material | THREE.Material[],
  capacity: number,
  castShadow = false,
): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(geo, mat, capacity);
  mesh.count = 0;
  mesh.frustumCulled = false;
  mesh.castShadow = castShadow;
  mesh.receiveShadow = false;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

  // Pre-seed instanceColor so Three.js always allocates the color buffer safely.
  const white = new THREE.Color(0xffffff);
  for (let i = 0; i < capacity; i++) {
    mesh.setColorAt(i, white);
  }
  if (mesh.instanceColor) {
    mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    mesh.instanceColor.needsUpdate = true;
  }
  return mesh;
}

function getPickupColorHex(kind: PickupKind): number {
  switch (kind) {
    case 'xp_blue':
      return 0x3ec5ff;
    case 'xp_green':
      return 0x4bff7f;
    case 'xp_gold':
      return 0xffcf3d;
    case 'xp_red':
      return 0xff4659;
    case 'silver':
      return 0xd6e4ff;
    case 'gold':
      return 0xffcf2e;
    case 'health':
      return 0xff3b5c;
  }
}

export class InstancedPools {
  private readonly scene: THREE.Scene;
  private readonly enemyPools: Record<EnemyArchetype, ArticulatedEnemyPool>;
  private readonly redstoneMat: THREE.MeshStandardMaterial;
  private readonly xpPool: THREE.InstancedMesh;
  private readonly silverPool: THREE.InstancedMesh;
  private readonly goldPool: THREE.InstancedMesh;
  private readonly healthPool: THREE.InstancedMesh;
  private readonly fireballPool: THREE.InstancedMesh;
  private readonly fireballHaloPool: THREE.InstancedMesh;
  private readonly boomerangPool: THREE.InstancedMesh;
  private readonly orbPool: THREE.InstancedMesh;
  private readonly slashPool: THREE.InstancedMesh;
  private readonly boltPool: THREE.InstancedMesh;
  private readonly bulletPool: THREE.InstancedMesh;
  private readonly gravityOrbPool: THREE.InstancedMesh;
  private readonly gravityOrbHaloPool: THREE.InstancedMesh;
  private readonly orbitBladePool: THREE.InstancedMesh;

  private readonly allMeshes: THREE.InstancedMesh[];

  // Reusable zero-GC scratch math objects
  private readonly _enemyCounts: Record<EnemyArchetype, number> = {
    goblin: 0,
    bone_runner: 0,
    stone_golem: 0,
    spore_bat: 0,
    phantom: 0,
  };
  private readonly _mat4 = new THREE.Matrix4();
  private readonly _pos = new THREE.Vector3();
  private readonly _quat = new THREE.Quaternion();
  private readonly _scale = new THREE.Vector3();
  private readonly _euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _limbPos = new THREE.Vector3();
  private readonly _limbEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _limbLocalQuat = new THREE.Quaternion();
  private readonly _limbQuat = new THREE.Quaternion();
  private readonly _limbScale = new THREE.Vector3();
  private readonly _color = new THREE.Color();
  private readonly _colorB = new THREE.Color();
  private readonly _eliteColorA = new THREE.Color(0xb84dff);
  private readonly _eliteColorB = new THREE.Color(0xff66f0);
  private readonly _burnColorA = new THREE.Color(0xff4f1a);
  private readonly _burnColorB = new THREE.Color(0xffc83b);
  private readonly _chillColor = new THREE.Color(0x6ce6ff);
  private readonly _chillGlintColor = new THREE.Color(0xcff9ff);
  private readonly _white = new THREE.Color(0xffffff);
  private readonly _vexColorA = new THREE.Color(0xebf7ff);
  private readonly _vexColorB = new THREE.Color(0xb4e2ff);
  private readonly _wraithColorA = new THREE.Color(0xd8ecff);
  private readonly _wraithColorB = new THREE.Color(0xb4baff);
  private readonly _fireCoreColor = new THREE.Color(0xfff1a6);
  private readonly _fireOuterColor = new THREE.Color(0xff4b14);
  private readonly _gravityCoreA = new THREE.Color(0x9b66ff);
  private readonly _gravityCoreB = new THREE.Color(0xd99cff);
  private readonly _gravityHaloA = new THREE.Color(0xd94dff);
  private readonly _gravityHaloB = new THREE.Color(0x5b3bff);
  private readonly _boomReturnTint = new THREE.Color(0x70ffe8);
  private readonly _bladeColorA = new THREE.Color(0xb84dff);
  private readonly _bladeColorB = new THREE.Color(0x52f2ff);
  private readonly _healthPulseTint = new THREE.Color(0xffd6de);
  private readonly _goldGlintTint = new THREE.Color(0xfff6c4);

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    const tex = getVoxelTextures();

    // Shared Minecraft Dungeons pixel-textured mob materials (never dispose singleton textures here)
    const voxelMobMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.ironArmor,
      vertexColors: true,
      flatShading: true,
      roughness: 0.72,
      metalness: 0.14,
    });

    const zombieFaceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.zombieFace,
      vertexColors: true,
      flatShading: true,
      roughness: 0.78,
      metalness: 0.04,
    });

    const skeletonFaceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.skeletonFace,
      vertexColors: true,
      flatShading: true,
      roughness: 0.68,
      metalness: 0.06,
    });

    this.redstoneMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.redstoneStone,
      emissive: 0xffffff,
      emissiveMap: tex.redstoneEmissive,
      emissiveIntensity: 1.4,
      vertexColors: true,
      flatShading: true,
      roughness: 0.74,
      metalness: 0.22,
    });

    const redstoneGlowMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
    });

    const vexBodyMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.ironArmor,
      vertexColors: true,
      flatShading: true,
      roughness: 0.26,
      metalness: 0.12,
      emissive: 0x2674c4,
      emissiveIntensity: 0.68,
      transparent: true,
      opacity: 0.86,
    });

    const vexWingMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      flatShading: true,
      roughness: 0.2,
      metalness: 0.08,
      emissive: 0x52b8ff,
      emissiveIntensity: 0.82,
      transparent: true,
      opacity: 0.72,
      side: THREE.DoubleSide,
    });

    const wraithRobeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.ironArmor,
      vertexColors: true,
      flatShading: true,
      roughness: 0.58,
      metalness: 0.1,
      emissive: 0x16123a,
      emissiveIntensity: 0.55,
      transparent: true,
      opacity: 0.9,
    });

    const wraithFaceMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.wraithFace,
      emissive: 0x99f6ff,
      emissiveMap: tex.wraithFace,
      emissiveIntensity: 1.15,
      vertexColors: true,
      flatShading: true,
      roughness: 0.32,
      metalness: 0.08,
      transparent: true,
      opacity: 0.96,
    });

    const golemMats: THREE.Material[] = [this.redstoneMat, redstoneGlowMat];

    this.enemyPools = {
      goblin: {
        body: initPoolMesh(
          buildZombieBodyGeometry(),
          [voxelMobMat, zombieFaceMat],
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        leftArm: initPoolMesh(buildZombieArmGeometry(), voxelMobMat, ENEMY_CAP_PER_ARCHETYPE, true),
        rightArm: initPoolMesh(buildZombieArmGeometry(), voxelMobMat, ENEMY_CAP_PER_ARCHETYPE, true),
        leftLeg: initPoolMesh(buildZombieLegGeometry(), voxelMobMat, ENEMY_CAP_PER_ARCHETYPE, true),
        rightLeg: initPoolMesh(buildZombieLegGeometry(), voxelMobMat, ENEMY_CAP_PER_ARCHETYPE, true),
      },
      bone_runner: {
        body: initPoolMesh(
          buildSkeletonBodyGeometry(),
          [voxelMobMat, skeletonFaceMat],
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        leftArm: initPoolMesh(
          buildSkeletonLeftArmGeometry(),
          voxelMobMat,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        rightArm: initPoolMesh(
          buildSkeletonRightArmGeometry(),
          voxelMobMat,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        leftLeg: initPoolMesh(buildSkeletonLegGeometry(), voxelMobMat, ENEMY_CAP_PER_ARCHETYPE, true),
        rightLeg: initPoolMesh(buildSkeletonLegGeometry(), voxelMobMat, ENEMY_CAP_PER_ARCHETYPE, true),
      },
      stone_golem: {
        body: initPoolMesh(
          buildRedstoneGolemBodyGeometry(),
          golemMats,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        leftArm: initPoolMesh(
          buildRedstoneGolemArmGeometry(-1),
          golemMats,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        rightArm: initPoolMesh(
          buildRedstoneGolemArmGeometry(1),
          golemMats,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        leftLeg: initPoolMesh(
          buildRedstoneGolemLegGeometry(),
          this.redstoneMat,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
        rightLeg: initPoolMesh(
          buildRedstoneGolemLegGeometry(),
          this.redstoneMat,
          ENEMY_CAP_PER_ARCHETYPE,
          true,
        ),
      },
      spore_bat: {
        body: initPoolMesh(buildVexBodyGeometry(), vexBodyMat, ENEMY_CAP_PER_ARCHETYPE, true),
        leftArm: initPoolMesh(buildVexWingGeometry(-1), vexWingMat, ENEMY_CAP_PER_ARCHETYPE, false),
        rightArm: initPoolMesh(buildVexWingGeometry(1), vexWingMat, ENEMY_CAP_PER_ARCHETYPE, false),
      },
      phantom: {
        body: initPoolMesh(
          buildWraithBodyGeometry(),
          [wraithRobeMat, wraithFaceMat],
          ENEMY_CAP_PER_ARCHETYPE,
          false,
        ),
        leftArm: initPoolMesh(buildWraithSleeveGeometry(), wraithRobeMat, ENEMY_CAP_PER_ARCHETYPE, false),
        rightArm: initPoolMesh(buildWraithSleeveGeometry(), wraithRobeMat, ENEMY_CAP_PER_ARCHETYPE, false),
      },
    };

    // Voxel Emerald / XP Cubes
    const gemGeo = buildXpCubeGeometry();
    const gemMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.ironArmor,
      vertexColors: true,
      flatShading: true,
      roughness: 0.18,
      metalness: 0.24,
      emissive: 0x262626,
      emissiveIntensity: 0.78,
    });
    this.xpPool = initPoolMesh(gemGeo, gemMat, XP_GEM_CAP, false);

    // Chunky square Silver Dungeon Coins
    const silverGeo = buildSilverCoinGeometry();
    const silverMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.ironArmor,
      vertexColors: true,
      flatShading: true,
      roughness: 0.2,
      metalness: 0.86,
      emissive: 0x1e304d,
      emissiveIntensity: 0.42,
    });
    this.silverPool = initPoolMesh(silverGeo, silverMat, SILVER_CAP, false);

    // Chunky octagonal Gold Dungeon Coins
    const goldGeo = buildGoldCoinGeometry();
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.goldTrim,
      vertexColors: true,
      flatShading: true,
      roughness: 0.18,
      metalness: 0.88,
      emissive: 0x6b4300,
      emissiveIntensity: 0.56,
    });
    this.goldPool = initPoolMesh(goldGeo, goldMat, GOLD_CAP, false);

    // Blocky voxel Health Heart pickup
    const healthGeo = buildHealthHeartGeometry();
    const healthMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      vertexColors: true,
      flatShading: true,
      roughness: 0.22,
      metalness: 0.12,
      emissive: 0xb8122b,
      emissiveIntensity: 0.92,
    });
    this.healthPool = initPoolMesh(healthGeo, healthMat, HEALTH_CAP, false);

    // Blazing Voxel Fireball = tumbling incandescent core cube + outer blaze cube
    const fireballGeo = new THREE.BoxGeometry(0.42, 0.42, 0.42);
    const fireballMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.fireballPool = initPoolMesh(fireballGeo, fireballMat, FIREBALL_CAP, false);

    const fireballHaloGeo = buildFireballHaloGeometry();
    const fireballHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.68,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.fireballHaloPool = initPoolMesh(fireballHaloGeo, fireballHaloMat, FIREBALL_CAP, false);

    const boomGeo = buildBoomerangGeometry();
    const boomMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.ironArmor,
      vertexColors: true,
      flatShading: true,
      roughness: 0.42,
      metalness: 0.15,
      emissive: 0x1e2c2c,
      emissiveIntensity: 0.45,
    });
    this.boomerangPool = initPoolMesh(boomGeo, boomMat, BOOMERANG_CAP, false);

    const orbGeo = buildVoxelOrbGeometry();
    const orbMat = new THREE.MeshBasicMaterial({ color: 0xffffff, vertexColors: true });
    this.orbPool = initPoolMesh(orbGeo, orbMat, ORB_CAP, false);

    const slashGeo = buildSlashWaveGeometry();
    const slashMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.slashPool = initPoolMesh(slashGeo, slashMat, SLASH_CAP, false);

    const boltGeo = buildChainBoltGeometry();
    const boltMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.boltPool = initPoolMesh(boltGeo, boltMat, BOLT_CAP, false);

    // Chunky Gold Bullet Cubes / Streaks
    const bulletGeo = buildBulletTracerGeometry();
    const bulletMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
    });
    this.bulletPool = initPoolMesh(bulletGeo, bulletMat, BULLET_CAP, false);

    // Pulsing Obsidian / Ender Gravity Cubes + counter-rotating square accretion frame
    const gravityCoreGeo = new THREE.BoxGeometry(0.74, 0.74, 0.74);
    const gravityCoreMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex.obsidian,
      emissive: 0x4b1894,
      emissiveIntensity: 0.95,
      roughness: 0.35,
      metalness: 0.35,
      flatShading: true,
    });
    this.gravityOrbPool = initPoolMesh(gravityCoreGeo, gravityCoreMat, GRAVITY_ORB_CAP, false);

    const gravityHaloGeo = buildGravityFrameGeometry();
    const gravityHaloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.gravityOrbHaloPool = initPoolMesh(gravityHaloGeo, gravityHaloMat, GRAVITY_ORB_CAP, false);

    // Blocky Enchanted Orbit Blades / Aegis Shields
    const bladeGeo = buildOrbitBladeGeometry();
    const bladeMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      vertexColors: true,
      transparent: true,
      opacity: 0.94,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.orbitBladePool = initPoolMesh(bladeGeo, bladeMat, ORBIT_BLADE_CAP, false);

    this.allMeshes = [
      this.enemyPools.goblin.body,
      this.enemyPools.goblin.leftArm,
      this.enemyPools.goblin.rightArm,
      this.enemyPools.goblin.leftLeg!,
      this.enemyPools.goblin.rightLeg!,
      this.enemyPools.bone_runner.body,
      this.enemyPools.bone_runner.leftArm,
      this.enemyPools.bone_runner.rightArm,
      this.enemyPools.bone_runner.leftLeg!,
      this.enemyPools.bone_runner.rightLeg!,
      this.enemyPools.stone_golem.body,
      this.enemyPools.stone_golem.leftArm,
      this.enemyPools.stone_golem.rightArm,
      this.enemyPools.stone_golem.leftLeg!,
      this.enemyPools.stone_golem.rightLeg!,
      this.enemyPools.spore_bat.body,
      this.enemyPools.spore_bat.leftArm,
      this.enemyPools.spore_bat.rightArm,
      this.enemyPools.phantom.body,
      this.enemyPools.phantom.leftArm,
      this.enemyPools.phantom.rightArm,
      this.xpPool,
      this.silverPool,
      this.goldPool,
      this.healthPool,
      this.fireballPool,
      this.fireballHaloPool,
      this.boomerangPool,
      this.orbPool,
      this.slashPool,
      this.boltPool,
      this.bulletPool,
      this.gravityOrbPool,
      this.gravityOrbHaloPool,
      this.orbitBladePool,
    ];

    for (const mesh of this.allMeshes) {
      this.scene.add(mesh);
    }
  }

  /**
   * Attaches a limb/wing flush to the current parent body transform (`this._pos`,
   * `this._quat`, `this._scale`) at body-local offset `(ox, oy, oz)` with local
   * swing rotation `(lrx, lry, lrz)` and writes both matrix & synced color.
   */
  private setAttachedLimb(
    pool: THREE.InstancedMesh,
    idx: number,
    ox: number,
    oy: number,
    oz: number,
    lrx: number,
    lry: number,
    lrz: number,
  ): void {
    this._limbPos
      .set(ox * this._scale.x, oy * this._scale.y, oz * this._scale.z)
      .applyQuaternion(this._quat)
      .add(this._pos);
    this._limbEuler.set(lrx, lry, lrz, 'YXZ');
    this._limbLocalQuat.setFromEuler(this._limbEuler);
    this._limbQuat.copy(this._quat).multiply(this._limbLocalQuat);
    this._limbScale.copy(this._scale);
    this._mat4.compose(this._limbPos, this._limbQuat, this._limbScale);
    pool.setMatrixAt(idx, this._mat4);
    pool.setColorAt(idx, this._color);
  }

  syncEnemies(enemies: readonly EnemyEntity[], time = 0): void {
    const counts = this._enemyCounts;
    counts.goblin = 0;
    counts.bone_runner = 0;
    counts.stone_golem = 0;
    counts.spore_bat = 0;
    counts.phantom = 0;

    // Subtle global molten redstone circuit pulse for all Redstone Golems
    this.redstoneMat.emissiveIntensity = 1.3 + Math.sin(time * 3.8) * 0.35;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      const rig = this.enemyPools[e.archetype];
      const idx = counts[e.archetype];
      if (idx >= ENEMY_CAP_PER_ARCHETYPE) continue;

      const baseScale = e.scale > 0 ? e.scale : 1;
      const elitePulse = e.isElite ? Math.sin(time * 6.8 + e.id * 1.7) * 0.5 + 0.5 : 0;
      const s = e.isElite ? baseScale * (1.06 + elitePulse * 0.08) : baseScale;

      const hSpeed = Math.hypot(e.vel.x, e.vel.z);
      const moveFactor = Math.min(1, hSpeed / 2.2);

      let hop = 0;
      let sx = s;
      let sy = s;
      let sz = s;
      let pitch = 0;
      let yawOffset = 0;
      let roll = 0;

      // Per-archetype body locomotion + articulated limb/wing swing parameters
      let lArmRx = 0;
      let lArmRy = 0;
      let lArmRz = 0;
      let rArmRx = 0;
      let rArmRy = 0;
      let rArmRz = 0;
      let lLegRx = 0;
      let rLegRx = 0;

      if (e.archetype === 'goblin') {
        // Armored Dungeon Zombie: aggressive side-to-side shamble & lunging outstretched arms
        const phase = time * 9.6 + e.animPhase;
        const swing = Math.sin(phase);
        const bounce = Math.abs(swing);
        const stride = 0.35 + 0.65 * moveFactor;
        hop = bounce * 0.16 * s * stride;
        const squash = (0.5 - bounce) * 0.11 * stride;
        sx = s * (1 + squash * 0.75);
        sz = s * (1 + squash * 0.75);
        sy = s * (1 - squash * 1.0);
        pitch = 0.12 + 0.12 * moveFactor + bounce * 0.05;
        roll = swing * 0.16 * stride;
        yawOffset = swing * 0.09 * stride;

        lArmRx = -0.14 + swing * 0.28 * stride;
        lArmRy = -0.06;
        lArmRz = 0.06 + Math.cos(phase) * 0.07 * stride;
        rArmRx = -0.14 - swing * 0.28 * stride;
        rArmRy = 0.06;
        rArmRz = -0.06 - Math.cos(phase) * 0.07 * stride;
        lLegRx = swing * 0.66 * stride;
        rLegRx = -swing * 0.66 * stride;
      } else if (e.archetype === 'bone_runner') {
        // Skeleton Vanguard: snappy high-tempo alternating skeletal arms & legs stride
        const phase = time * 13.8 + e.animPhase;
        const swing = Math.sin(phase);
        const bounce = Math.abs(swing);
        const stride = 0.4 + 0.6 * moveFactor;
        hop = bounce * 0.14 * s * stride;
        sx = s * (1 - bounce * 0.05 * stride);
        sy = s * (1 + bounce * 0.08 * stride);
        sz = s * (1 + bounce * 0.04 * stride);
        pitch = 0.18 + 0.18 * moveFactor;
        roll = swing * 0.14 * stride;
        yawOffset = swing * 0.12 * stride;

        lLegRx = swing * 0.92 * stride;
        rLegRx = -swing * 0.92 * stride;
        lArmRx = -0.35 - swing * 0.76 * stride;
        lArmRz = 0.1;
        rArmRx = -0.48 + swing * 0.86 * stride;
        rArmRz = -0.08;
      } else if (e.archetype === 'stone_golem') {
        // Redstone Golem: heavy mechanical swinging stone fists & lumbering weight-shift stomps
        const phase = time * 4.2 + e.animPhase;
        const swing = Math.sin(phase);
        const step = Math.abs(swing);
        const stompImpact = step < 0.3 ? (0.3 - step) / 0.3 : 0;
        const stride = 0.35 + 0.65 * moveFactor;
        hop = step * 0.14 * s * stride;
        const breath = Math.sin(time * 2.6 + e.animPhase) * 0.03;
        sx = s * (1 + stompImpact * 0.11 * stride + breath);
        sz = s * (1 + stompImpact * 0.09 * stride + breath);
        sy = s * (1 - stompImpact * 0.11 * stride - breath * 0.6);
        pitch = 0.07 + 0.09 * moveFactor;
        roll = swing * 0.14 * stride;
        yawOffset = swing * 0.08 * stride;

        lLegRx = -swing * 0.46 * stride;
        rLegRx = swing * 0.46 * stride;
        lArmRx = -0.18 + swing * 0.78 * stride;
        lArmRz = 0.08 + step * 0.06;
        rArmRx = -0.18 - swing * 0.78 * stride;
        rArmRz = -(0.08 + step * 0.06);
      } else if (e.archetype === 'spore_bat') {
        // Vex: darting flying imp with fiercely flapping blocky pixel wings
        const flapPhase = time * 18.5 + e.animPhase;
        const flap = Math.sin(flapPhase);
        hop = Math.sin(time * 5.2 + e.animPhase) * 0.28 + Math.cos(flapPhase) * 0.1;
        const lateralSpeed = e.vel.x * Math.cos(e.yaw) - e.vel.z * Math.sin(e.yaw);
        const bank = Math.max(-0.34, Math.min(0.34, lateralSpeed * 0.048));
        pitch = 0.2 + 0.2 * moveFactor - Math.cos(flapPhase) * 0.06;
        roll = Math.sin(time * 3.8 + e.animPhase) * 0.2 + bank;

        // Left wing (-X) flaps UP on negative Z rot & sweeps back on negative Y rot
        lArmRx = 0.14;
        lArmRy = -0.34 - flap * 0.24;
        lArmRz = -flap * 0.86;
        // Right wing (+X) mirrored
        rArmRx = 0.14;
        rArmRy = 0.34 + flap * 0.24;
        rArmRz = flap * 0.86;
      } else {
        // Wraith (`phantom`): eerie gliding float with billowing raised spell-casting sleeves
        const hoverPhase = time * 4.4 + e.animPhase;
        hop = Math.sin(hoverPhase) * 0.34 + Math.cos(time * 2.5 + e.id * 1.1) * 0.12;
        const ripple = Math.sin(time * 5.8 + e.animPhase);
        sx = s * (1 + ripple * 0.06);
        sy = s * (1 + Math.cos(hoverPhase) * 0.08);
        sz = s * (1 - ripple * 0.05);
        const lateralSpeed = e.vel.x * Math.cos(e.yaw) - e.vel.z * Math.sin(e.yaw);
        const bank = Math.max(-0.28, Math.min(0.28, lateralSpeed * 0.04));
        pitch = 0.14 + 0.16 * moveFactor + Math.sin(hoverPhase * 0.75) * 0.05;
        roll = Math.sin(time * 3.2 + e.animPhase) * 0.16 + bank;
        yawOffset = Math.sin(time * 2.8 + e.animPhase) * 0.1;

        const castL = Math.sin(time * 4.6 + e.animPhase);
        const castR = Math.sin(time * 4.6 + e.animPhase + 1.15);
        const swayY = Math.cos(time * 3.1 + e.animPhase) * 0.1;
        lArmRx = -0.48 + castL * 0.28;
        lArmRy = 0.16 + swayY;
        lArmRz = 0.18 + castL * 0.12;
        rArmRx = -0.48 + castR * 0.28;
        rArmRy = -(0.16 + swayY);
        rArmRz = -(0.18 + castR * 0.12);
      }

      // Snappy knockback lean-back
      if (e.knockbackTimer > 0) {
        const kb = Math.min(1, e.knockbackTimer * 5.0);
        pitch -= kb * 0.44;
      }

      // Crisp hit-flash squash-recoil pop
      if (e.hitFlashTimer > 0) {
        const punch = Math.min(1, e.hitFlashTimer * 8.5);
        sx *= 1 + punch * 0.28;
        sz *= 1 + punch * 0.28;
        sy *= 1 - punch * 0.24;
        hop += punch * 0.09 * s;
      }

      // Compute shared status/enchantment instance color applied cleanly to body & all limbs
      const isDarkBasalt = e.archetype === 'stone_golem';
      if (e.hitFlashTimer > 0) {
        const hdr = isDarkBasalt ? 5.2 : 3.8;
        this._color.setRGB(hdr, hdr * 0.97, hdr * 0.92);
      } else if (e.isElite) {
        // Vivid Minecraft Dungeons Enchanted violet-magenta shimmer (0xb84dff <-> 0xff66f0)
        this._color.copy(this._eliteColorA).lerp(this._eliteColorB, elitePulse);
        if (e.statusSlowTimer > 0) {
          this._color.lerp(this._chillColor, 0.28);
        }
        if (e.statusBurnTimer > 0) {
          const burnFlicker = Math.sin(time * 30 + e.id * 4.7) * 0.5 + 0.5;
          this._color.lerp(this._burnColorA, 0.22 + burnFlicker * 0.18);
        }
        this._color.multiplyScalar(
          isDarkBasalt ? 1.85 + elitePulse * 0.45 : 1.38 + elitePulse * 0.34,
        );
      } else if (e.statusSlowTimer > 0) {
        // Icy cyan-blue frost tint
        const chillShimmer = 0.5 + 0.5 * Math.sin(time * 10.5 + e.id * 2.3);
        this._color.copy(this._chillColor).lerp(this._chillGlintColor, chillShimmer * 0.38);
        if (e.statusBurnTimer > 0) {
          const burnFlicker = Math.sin(time * 24 + e.id * 4.7) * 0.5 + 0.5;
          this._color.lerp(this._burnColorA, 0.2 + burnFlicker * 0.14);
        }
        this._color.multiplyScalar(
          isDarkBasalt ? 1.55 + chillShimmer * 0.22 : 1.16 + chillShimmer * 0.18,
        );
      } else if (e.statusBurnTimer > 0) {
        // Fiery orange flicker
        const flicker = Math.max(
          0,
          Math.min(
            1,
            Math.sin(time * 28 + e.id * 5.3) * 0.45 +
              Math.sin(time * 43 + e.animPhase) * 0.25 +
              0.5,
          ),
        );
        this._color.copy(this._burnColorA).lerp(this._burnColorB, flicker);
        this._color.multiplyScalar(
          isDarkBasalt ? 1.65 + flicker * 0.35 : 1.15 + flicker * 0.3,
        );
      } else if (e.archetype === 'spore_bat') {
        const vexPulse = 0.5 + 0.5 * Math.sin(time * 6.0 + e.animPhase);
        this._color.copy(this._vexColorA).lerp(this._vexColorB, vexPulse);
        this._color.multiplyScalar(1.06 + vexPulse * 0.14);
      } else if (e.archetype === 'phantom') {
        const spectralPulse = 0.5 + 0.5 * Math.sin(time * 4.2 + e.animPhase + e.id * 0.9);
        this._color.copy(this._wraithColorA).lerp(this._wraithColorB, spectralPulse);
        this._color.multiplyScalar(1.08 + spectralPulse * 0.18);
      } else {
        this._color.copy(this._white);
      }

      // Compose parent body transform
      this._pos.set(e.pos.x, e.pos.y + hop, e.pos.z);
      this._euler.set(pitch, e.yaw + yawOffset, roll, 'YXZ');
      this._quat.setFromEuler(this._euler);
      this._scale.set(sx, sy, sz);
      this._mat4.compose(this._pos, this._quat, this._scale);
      rig.body.setMatrixAt(idx, this._mat4);
      rig.body.setColorAt(idx, this._color);

      // Attach articulated limbs / wings flush to parent body transform
      if (e.archetype === 'goblin') {
        this.setAttachedLimb(rig.leftArm, idx, -0.35, 0.9, 0.02, lArmRx, lArmRy, lArmRz);
        this.setAttachedLimb(rig.rightArm, idx, 0.35, 0.9, 0.02, rArmRx, rArmRy, rArmRz);
        this.setAttachedLimb(rig.leftLeg!, idx, -0.14, 0.44, 0, lLegRx, 0, 0);
        this.setAttachedLimb(rig.rightLeg!, idx, 0.14, 0.44, 0, rLegRx, 0, 0);
      } else if (e.archetype === 'bone_runner') {
        this.setAttachedLimb(rig.leftArm, idx, -0.31, 1.06, 0, lArmRx, 0, lArmRz);
        this.setAttachedLimb(rig.rightArm, idx, 0.31, 1.06, 0, rArmRx, 0, rArmRz);
        this.setAttachedLimb(rig.leftLeg!, idx, -0.13, 0.56, 0, lLegRx, 0, 0);
        this.setAttachedLimb(rig.rightLeg!, idx, 0.13, 0.56, 0, rLegRx, 0, 0);
      } else if (e.archetype === 'stone_golem') {
        this.setAttachedLimb(rig.leftArm, idx, -0.98, 1.74, 0.06, lArmRx, 0, lArmRz);
        this.setAttachedLimb(rig.rightArm, idx, 0.98, 1.74, 0.06, rArmRx, 0, rArmRz);
        this.setAttachedLimb(rig.leftLeg!, idx, -0.4, 0.72, 0, lLegRx, 0, 0);
        this.setAttachedLimb(rig.rightLeg!, idx, 0.4, 0.72, 0, rLegRx, 0, 0);
      } else if (e.archetype === 'spore_bat') {
        this.setAttachedLimb(rig.leftArm, idx, -0.12, 0.08, -0.11, lArmRx, lArmRy, lArmRz);
        this.setAttachedLimb(rig.rightArm, idx, 0.12, 0.08, -0.11, rArmRx, rArmRy, rArmRz);
      } else {
        this.setAttachedLimb(rig.leftArm, idx, -0.38, 0.36, 0.02, lArmRx, lArmRy, lArmRz);
        this.setAttachedLimb(rig.rightArm, idx, 0.38, 0.36, 0.02, rArmRx, rArmRy, rArmRz);
      }

      counts[e.archetype] = idx + 1;
    }

    for (let i = 0; i < ENEMY_ARCHETYPE_IDS.length; i++) {
      const arch = ENEMY_ARCHETYPE_IDS[i];
      const rig = this.enemyPools[arch];
      const c = counts[arch];
      rig.body.count = c;
      rig.body.instanceMatrix.needsUpdate = true;
      if (rig.body.instanceColor) rig.body.instanceColor.needsUpdate = true;

      rig.leftArm.count = c;
      rig.leftArm.instanceMatrix.needsUpdate = true;
      if (rig.leftArm.instanceColor) rig.leftArm.instanceColor.needsUpdate = true;

      rig.rightArm.count = c;
      rig.rightArm.instanceMatrix.needsUpdate = true;
      if (rig.rightArm.instanceColor) rig.rightArm.instanceColor.needsUpdate = true;

      if (rig.leftLeg) {
        rig.leftLeg.count = c;
        rig.leftLeg.instanceMatrix.needsUpdate = true;
        if (rig.leftLeg.instanceColor) rig.leftLeg.instanceColor.needsUpdate = true;
      }
      if (rig.rightLeg) {
        rig.rightLeg.count = c;
        rig.rightLeg.instanceMatrix.needsUpdate = true;
        if (rig.rightLeg.instanceColor) rig.rightLeg.instanceColor.needsUpdate = true;
      }
    }
  }

  syncPickups(pickups: readonly PickupEntity[], time: number): void {
    let xpCount = 0;
    let silverCount = 0;
    let goldCount = 0;
    let healthCount = 0;

    for (let i = 0; i < pickups.length; i++) {
      const p = pickups[i];
      if (!p.alive) continue;

      const bob = Math.sin(time * 4.4 + p.bobPhase) * 0.18;
      const baseSpin = time * (p.magnetized ? 13.5 : 3.2) + p.bobPhase;

      if (p.kind === 'gold') {
        if (goldCount >= GOLD_CAP) continue;
        const coinTilt = Math.sin(time * 5.2 + p.bobPhase) * 0.28;
        const glint = Math.pow(Math.max(0, Math.sin(time * 6.8 + p.bobPhase * 1.7)), 5);
        const gs = 1.06 + (p.magnetized ? 0.14 : 0) + glint * 0.18;
        this._pos.set(p.pos.x, p.pos.y + 0.44 + bob + (p.magnetized ? 0.14 : 0), p.pos.z);
        this._euler.set(coinTilt * 0.45, baseSpin * 1.48, coinTilt, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(gs, gs, gs);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.goldPool.setMatrixAt(goldCount, this._mat4);
        this._color.setHex(getPickupColorHex('gold')).lerp(this._goldGlintTint, glint * 0.65);
        this._color.multiplyScalar(1.06 + glint * 0.72);
        this.goldPool.setColorAt(goldCount, this._color);
        goldCount++;
      } else if (p.kind === 'silver') {
        if (silverCount >= SILVER_CAP) continue;
        const coinTilt = Math.sin(time * 5.8 + p.bobPhase) * 0.32;
        const glint = Math.pow(Math.max(0, Math.sin(time * 7.2 + p.bobPhase * 1.9)), 6);
        const cs = 1.02 + (p.magnetized ? 0.12 : 0) + glint * 0.15;
        this._pos.set(p.pos.x, p.pos.y + 0.4 + bob + (p.magnetized ? 0.12 : 0), p.pos.z);
        this._euler.set(coinTilt * 0.55, baseSpin * 1.38, coinTilt, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(cs, cs, cs);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.silverPool.setMatrixAt(silverCount, this._mat4);
        this._color.setHex(getPickupColorHex('silver')).lerp(this._white, glint * 0.62);
        this._color.multiplyScalar(1 + glint * 0.58);
        this.silverPool.setColorAt(silverCount, this._color);
        silverCount++;
      } else if (p.kind === 'health') {
        if (healthCount >= HEALTH_CAP) continue;
        // Double-pulse heartbeat ("lub-dub")
        const beatCycle = (time * 1.85 + p.bobPhase * 0.3) % 1;
        const d1 = beatCycle - 0.1;
        const d2 = beatCycle - 0.3;
        const lub = Math.exp(-d1 * d1 * 240);
        const dub = Math.exp(-d2 * d2 * 300) * 0.65;
        const beat = lub + dub;
        const hx = 1.08 + beat * 0.28;
        const hy = 1.08 + beat * 0.24;
        this._pos.set(p.pos.x, p.pos.y + 0.54 + bob + beat * 0.08, p.pos.z);
        this._euler.set(
          Math.sin(time * 3.4 + p.bobPhase) * 0.14,
          baseSpin * 0.9,
          Math.sin(time * 4.2 + p.bobPhase) * 0.18,
          'YXZ',
        );
        this._quat.setFromEuler(this._euler);
        this._scale.set(hx, hy, hx);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.healthPool.setMatrixAt(healthCount, this._mat4);
        this._color.copy(this._white).lerp(this._healthPulseTint, beat * 0.45);
        this._color.multiplyScalar(1.02 + beat * 0.48);
        this.healthPool.setColorAt(healthCount, this._color);
        healthCount++;
      } else {
        if (xpCount >= XP_GEM_CAP) continue;
        const tierScale =
          p.kind === 'xp_red' ? 1.4 : p.kind === 'xp_gold' ? 1.24 : p.kind === 'xp_green' ? 1.08 : 0.96;
        const magShimmer = p.magnetized ? Math.sin(time * 22 + p.bobPhase) * 0.5 + 0.5 : 0;
        const gs = tierScale * (p.magnetized ? 1.08 + magShimmer * 0.18 : 1);
        const tiltX = Math.sin(time * (p.magnetized ? 9.5 : 2.7) + p.bobPhase) * 0.28;
        const tiltZ = Math.cos(time * (p.magnetized ? 8.2 : 2.3) + p.bobPhase) * 0.24;
        this._pos.set(p.pos.x, p.pos.y + 0.38 + bob + (p.magnetized ? 0.18 : 0), p.pos.z);
        this._euler.set(tiltX, baseSpin, tiltZ, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(gs, gs, gs);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.xpPool.setMatrixAt(xpCount, this._mat4);
        this._color.setHex(getPickupColorHex(p.kind));
        if (p.magnetized) {
          this._color.lerp(this._white, 0.2 + magShimmer * 0.28);
          this._color.multiplyScalar(1.35 + magShimmer * 0.32);
        } else if (p.kind === 'xp_red' || p.kind === 'xp_gold') {
          const gemGlow = Math.sin(time * 5.6 + p.bobPhase) * 0.5 + 0.5;
          this._color.multiplyScalar(1.0 + gemGlow * 0.3);
        }
        this.xpPool.setColorAt(xpCount, this._color);
        xpCount++;
      }
    }

    this.xpPool.count = xpCount;
    this.xpPool.instanceMatrix.needsUpdate = true;
    if (this.xpPool.instanceColor) this.xpPool.instanceColor.needsUpdate = true;

    this.silverPool.count = silverCount;
    this.silverPool.instanceMatrix.needsUpdate = true;
    if (this.silverPool.instanceColor) this.silverPool.instanceColor.needsUpdate = true;

    this.goldPool.count = goldCount;
    this.goldPool.instanceMatrix.needsUpdate = true;
    if (this.goldPool.instanceColor) this.goldPool.instanceColor.needsUpdate = true;

    this.healthPool.count = healthCount;
    this.healthPool.instanceMatrix.needsUpdate = true;
    if (this.healthPool.instanceColor) this.healthPool.instanceColor.needsUpdate = true;
  }

  syncProjectiles(projectiles: readonly ProjectileEntity[], time: number): void {
    let fireCount = 0;
    let boomCount = 0;
    let orbCount = 0;
    let slashCount = 0;
    let boltCount = 0;
    let bulletCount = 0;
    let gravityCount = 0;

    for (let i = 0; i < projectiles.length; i++) {
      const pr = projectiles[i];
      if (!pr.alive) continue;

      const s = Math.max(0.45, pr.radius * 1.45);
      this._pos.set(pr.pos.x, pr.pos.y, pr.pos.z);

      if (pr.kind === 'fireball') {
        if (fireCount >= FIREBALL_CAP) continue;
        const blaze = Math.sin(time * 24 + pr.id * 1.9) * 0.5 + 0.5;
        const corePulse = s * (0.86 + blaze * 0.24 + Math.sin(time * 37 + pr.id) * 0.06);
        this._euler.set(time * 10 + pr.id, time * 13 + pr.id * 0.7, time * 7, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(corePulse, corePulse, corePulse);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.fireballPool.setMatrixAt(fireCount, this._mat4);
        this._color.setHex(pr.color || 0xff702b).lerp(this._fireCoreColor, 0.48 + blaze * 0.36);
        this._color.multiplyScalar(1.35 + blaze * 0.35);
        this.fireballPool.setColorAt(fireCount, this._color);

        // Counter-tumbling outer blazing voxel cube
        const haloPulse = s * (1.02 + (1 - blaze) * 0.32);
        this._euler.set(-time * 8 + pr.id, -time * 12, time * 9 + pr.id * 0.5, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(haloPulse, haloPulse, haloPulse);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.fireballHaloPool.setMatrixAt(fireCount, this._mat4);
        this._color
          .copy(this._fireOuterColor)
          .lerp(this._colorB.setHex(pr.color || 0xff8c2b), blaze * 0.55);
        this.fireballHaloPool.setColorAt(fireCount, this._color);
        fireCount++;
      } else if (pr.kind === 'boomerang') {
        if (boomCount >= BOOMERANG_CAP) continue;
        const flare = Math.sin(time * 22 + pr.id) * 0.09;
        const retBoost = pr.returning ? 0.14 : 0;
        const bs = Math.max(0.9, pr.radius * 1.15) * (1 + flare + retBoost);
        this._euler.set(
          Math.sin(time * 16 + pr.id) * 0.16,
          pr.spinAngle || time * 22 + pr.id,
          Math.cos(time * 14 + pr.id) * 0.2,
          'YXZ',
        );
        this._quat.setFromEuler(this._euler);
        this._scale.set(bs, bs, bs);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.boomerangPool.setMatrixAt(boomCount, this._mat4);
        if (pr.returning) {
          this._color.copy(this._white).lerp(this._boomReturnTint, 0.45);
          this._color.multiplyScalar(1.22);
        } else {
          this._color.copy(this._white);
        }
        this.boomerangPool.setColorAt(boomCount, this._color);
        boomCount++;
      } else if (pr.kind === 'slash_wave') {
        if (slashCount >= SLASH_CAP) continue;
        const yaw = Math.atan2(pr.vel.x, pr.vel.z) - Math.PI / 2;
        const lifeT = Math.min(1, Math.max(0, pr.lifetime / Math.max(0.01, pr.maxLifetime)));
        const bank = Math.sin(pr.id * 2.1) * 0.14;
        this._euler.set(0, yaw, bank, 'YXZ');
        this._quat.setFromEuler(this._euler);
        const ws = Math.max(1.2, pr.radius * 1.08) * (0.94 + lifeT * 0.34);
        this._scale.set(ws, 1 + (1 - lifeT) * 0.35, ws * (1.06 + lifeT * 0.18));
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.slashPool.setMatrixAt(slashCount, this._mat4);
        this._color.setHex(pr.color || 0xd0f0ff).lerp(this._white, (1 - lifeT) * 0.45);
        this._color.multiplyScalar((1.35 + (1 - lifeT) * 0.4) * (1 - lifeT * 0.55));
        this.slashPool.setColorAt(slashCount, this._color);
        slashCount++;
      } else if (pr.kind === 'chain_bolt') {
        if (boltCount >= BOLT_CAP) continue;
        const yaw = Math.atan2(pr.vel.x, pr.vel.z);
        const jitter = 0.85 + Math.sin(time * 42 + pr.id * 5.7) * 0.25;
        this._euler.set(0, yaw, time * 18 + pr.id, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(s * 0.72 * jitter, s * 0.72 * jitter, s * 1.65);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.boltPool.setMatrixAt(boltCount, this._mat4);
        this._color.setHex(pr.color || 0x54d9ff).lerp(this._white, 0.35);
        this._color.multiplyScalar(1.4);
        this.boltPool.setColorAt(boltCount, this._color);
        boltCount++;
      } else if (pr.kind === 'bullet') {
        if (bulletCount >= BULLET_CAP) continue;
        const hSpd = Math.hypot(pr.vel.x, pr.vel.z);
        const yaw = Math.atan2(pr.vel.x, pr.vel.z);
        const pitch =
          hSpd > 0.001 || Math.abs(pr.vel.y) > 0.001
            ? -Math.atan2(pr.vel.y, Math.max(0.001, hSpd))
            : 0;
        const bs = Math.max(0.75, pr.radius * 1.25);
        this._euler.set(pitch, yaw, time * 24 + pr.id, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(bs * 0.85, bs * 0.85, bs * 1.65);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.bulletPool.setMatrixAt(bulletCount, this._mat4);
        const shimmer = 0.5 + 0.5 * Math.sin(time * 34 + pr.id * 3.1);
        this._color.setHex(pr.color || 0xffd24a).lerp(this._white, 0.35 + shimmer * 0.28);
        this._color.multiplyScalar(1.38 + shimmer * 0.25);
        this.bulletPool.setColorAt(bulletCount, this._color);
        bulletCount++;
      } else if (pr.kind === 'gravity_orb') {
        if (gravityCount >= GRAVITY_ORB_CAP) continue;
        const pulseWave = 0.5 + 0.5 * Math.sin(time * 10.5 + pr.id * 1.9);
        const baseR = Math.max(0.95, pr.radius * 1.2);
        const coreScale = baseR * (0.86 + pulseWave * 0.22);
        this._euler.set(time * 4.2 + pr.id, time * 6.5, time * 3.1, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(coreScale, coreScale, coreScale);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.gravityOrbPool.setMatrixAt(gravityCount, this._mat4);
        this._color.copy(this._gravityCoreA).lerp(this._gravityCoreB, pulseWave * 0.85);
        this.gravityOrbPool.setColorAt(gravityCount, this._color);

        // Counter-rotating square voxel accretion frame
        const haloScale = baseR * (1.16 + (1 - pulseWave) * 0.26);
        this._euler.set(
          Math.sin(time * 3.2 + pr.id) * 0.55,
          -time * 7.8 + pr.id,
          time * 5.6 + pr.id * 0.7,
          'YXZ',
        );
        this._quat.setFromEuler(this._euler);
        this._scale.set(haloScale, haloScale, haloScale);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.gravityOrbHaloPool.setMatrixAt(gravityCount, this._mat4);
        this._color.copy(this._gravityHaloA).lerp(this._gravityHaloB, pulseWave);
        this._color.multiplyScalar(1.28 + pulseWave * 0.35);
        this.gravityOrbHaloPool.setColorAt(gravityCount, this._color);
        gravityCount++;
      } else {
        // enemy_orb / boss_orb
        if (orbCount >= ORB_CAP) continue;
        const isBoss = pr.kind === 'boss_orb';
        const pulse = 1 + Math.sin(time * (isBoss ? 14 : 10) + pr.id * 1.7) * 0.14;
        const os = Math.max(isBoss ? 1.15 : 0.75, pr.radius * (isBoss ? 1.85 : 1.55)) * pulse;
        this._euler.set(time * 5.5 + pr.id, time * 7.2, time * 3.1, 'YXZ');
        this._quat.setFromEuler(this._euler);
        this._scale.set(os, os, os);
        this._mat4.compose(this._pos, this._quat, this._scale);
        this.orbPool.setMatrixAt(orbCount, this._mat4);
        this._color.setHex(pr.color || (isBoss ? 0xff462b : 0xd64aff));
        this._color.multiplyScalar(1.18 + Math.sin(time * 16 + pr.id) * 0.18);
        this.orbPool.setColorAt(orbCount, this._color);
        orbCount++;
      }
    }

    this.fireballPool.count = fireCount;
    this.fireballPool.instanceMatrix.needsUpdate = true;
    if (this.fireballPool.instanceColor) this.fireballPool.instanceColor.needsUpdate = true;

    this.fireballHaloPool.count = fireCount;
    this.fireballHaloPool.instanceMatrix.needsUpdate = true;
    if (this.fireballHaloPool.instanceColor) this.fireballHaloPool.instanceColor.needsUpdate = true;

    this.boomerangPool.count = boomCount;
    this.boomerangPool.instanceMatrix.needsUpdate = true;
    if (this.boomerangPool.instanceColor) this.boomerangPool.instanceColor.needsUpdate = true;

    this.orbPool.count = orbCount;
    this.orbPool.instanceMatrix.needsUpdate = true;
    if (this.orbPool.instanceColor) this.orbPool.instanceColor.needsUpdate = true;

    this.slashPool.count = slashCount;
    this.slashPool.instanceMatrix.needsUpdate = true;
    if (this.slashPool.instanceColor) this.slashPool.instanceColor.needsUpdate = true;

    this.boltPool.count = boltCount;
    this.boltPool.instanceMatrix.needsUpdate = true;
    if (this.boltPool.instanceColor) this.boltPool.instanceColor.needsUpdate = true;

    this.bulletPool.count = bulletCount;
    this.bulletPool.instanceMatrix.needsUpdate = true;
    if (this.bulletPool.instanceColor) this.bulletPool.instanceColor.needsUpdate = true;

    this.gravityOrbPool.count = gravityCount;
    this.gravityOrbPool.instanceMatrix.needsUpdate = true;
    if (this.gravityOrbPool.instanceColor) this.gravityOrbPool.instanceColor.needsUpdate = true;

    this.gravityOrbHaloPool.count = gravityCount;
    this.gravityOrbHaloPool.instanceMatrix.needsUpdate = true;
    if (this.gravityOrbHaloPool.instanceColor) {
      this.gravityOrbHaloPool.instanceColor.needsUpdate = true;
    }
  }

  syncOrbitBlades(positions: readonly Vec3[], time: number): void {
    const count = Math.min(positions.length, ORBIT_BLADE_CAP);
    const phaseStep = count > 0 ? (Math.PI * 4) / count : 0;
    for (let i = 0; i < count; i++) {
      const p = positions[i];
      const waveY = Math.sin(time * 5.2 + i * phaseStep) * 0.24;
      const shimmer = Math.sin(time * 11.5 + i * 1.9) * 0.5 + 0.5;
      const sc = 1.08 + shimmer * 0.16;
      this._pos.set(p.x, p.y + waveY, p.z);
      this._euler.set(
        Math.cos(time * 6.2 + i * 0.9) * 0.2,
        time * 12.5 + i * 0.95,
        Math.sin(time * 7.5 + i * 1.1) * 0.3,
        'YXZ',
      );
      this._quat.setFromEuler(this._euler);
      this._scale.set(sc, sc * 1.05, sc * 1.15);
      this._mat4.compose(this._pos, this._quat, this._scale);
      this.orbitBladePool.setMatrixAt(i, this._mat4);
      const baseA = i % 2 === 0 ? this._bladeColorA : this._bladeColorB;
      const baseB = i % 2 === 0 ? this._bladeColorB : this._bladeColorA;
      this._color.copy(baseA).lerp(baseB, shimmer * 0.65).lerp(this._white, shimmer * 0.28);
      this._color.multiplyScalar(1.28);
      this.orbitBladePool.setColorAt(i, this._color);
    }
    this.orbitBladePool.count = count;
    this.orbitBladePool.instanceMatrix.needsUpdate = true;
    if (this.orbitBladePool.instanceColor) this.orbitBladePool.instanceColor.needsUpdate = true;
  }

  clear(): void {
    for (const mesh of this.allMeshes) {
      mesh.count = 0;
      mesh.instanceMatrix.needsUpdate = true;
    }
  }

  dispose(): void {
    const disposedMats = new Set<THREE.Material>();
    for (const mesh of this.allMeshes) {
      this.scene.remove(mesh);
      mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) {
        for (const m of mat) disposedMats.add(m);
      } else {
        disposedMats.add(mat);
      }
    }
    for (const m of disposedMats) {
      m.dispose();
    }
  }
}
