import * as THREE from 'three';
import { BIOME_MAP } from '../data/biomes';
import type {
  BiomeConfig,
  BossId,
  BossState,
  CharacterId,
  InteractableEntity,
  PlayerState,
  Vec3,
} from '../types';
import { InstancedPools } from './InstancedPools';
import type { GameRenderer, MenuShowcaseState, ScreenProjection } from './GameRenderer';
import {
  buildBiomeProps,
  buildTerrainMesh,
  createBossMesh,
  createCharacterMesh,
  createInteractableMesh,
  type BossRig,
  type CharacterRig,
  type PropPulseMaterial,
  type PropSwayLayer,
  type TerrainLike,
} from './MeshFactory';
import { VfxSystem } from './VfxSystem';
import { cloneTiledTexture, disposeVoxelTextures, getVoxelTextures } from './VoxelTextures';

export type { TerrainLike } from './MeshFactory';
export type { GameRenderer, MenuShowcaseState, ScreenProjection } from './GameRenderer';

function shortestAngleDiff(from: number, to: number): number {
  let diff = (to - from) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function disposeObjectTree(obj: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const ownedTex = new Set<THREE.Texture>();

  const collectOwnedTextures = (mat: THREE.Material): void => {
    const m = mat as THREE.MeshStandardMaterial & THREE.MeshBasicMaterial;
    const candidates = [m.map, m.emissiveMap, m.alphaMap];
    for (let i = 0; i < candidates.length; i++) {
      const t = candidates[i];
      if (t && t.userData?.__ownedVoxelClone === true) {
        ownedTex.add(t);
      }
    }
  };

  obj.traverse((child) => {
    const extraTex = child.userData?.vortexTextures as THREE.Texture[] | undefined;
    if (extraTex) {
      for (let i = 0; i < extraTex.length; i++) {
        if (extraTex[i]?.userData?.__ownedVoxelClone === true) {
          ownedTex.add(extraTex[i]);
        }
      }
    }
    if (child instanceof THREE.Mesh || child instanceof THREE.Line || child instanceof THREE.Points) {
      if (child.geometry) geos.add(child.geometry);
      if (Array.isArray(child.material)) {
        for (const m of child.material) {
          mats.add(m);
          collectOwnedTextures(m);
        }
      } else if (child.material) {
        mats.add(child.material);
        collectOwnedTextures(child.material);
      }
    }
  });
  for (const g of geos) g.dispose();
  for (const t of ownedTex) t.dispose();
  for (const m of mats) m.dispose();
}

function forEachStandardMaterial(
  root: THREE.Object3D,
  fn: (mat: THREE.MeshStandardMaterial) => void,
): void {
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    if (Array.isArray(child.material)) {
      for (let i = 0; i < child.material.length; i++) {
        const m = child.material[i];
        if (m instanceof THREE.MeshStandardMaterial) fn(m);
      }
    } else if (child.material instanceof THREE.MeshStandardMaterial) {
      fn(child.material);
    }
  });
}

function posMod(v: number, span: number): number {
  const m = v % span;
  return m < 0 ? m + span : m;
}

interface CloudClusterMeta {
  group: THREE.Group;
  baseY: number;
  phase: number;
  baseScaleX: number;
  baseScaleY: number;
  baseScaleZ: number;
}

interface GodRayShaftMeta {
  mesh: THREE.Mesh;
  baseX: number;
  baseY: number;
  baseZ: number;
  phase: number;
  baseOpacity: number;
}

interface WorldMoteSeed {
  x: number;
  y: number;
  z: number;
  driftX: number;
  driftY: number;
  driftZ: number;
  phase: number;
  baseScale: number;
  twinkleSpeed: number;
  spinSpeed: number;
}

interface PortalShardOrbit {
  radius: number;
  tiltX: number;
  tiltZ: number;
  speed: number;
  phase: number;
}

const RETRO_SCALE = 0.55;
const BASE_FOV = 68;
const MAX_FOV = 84;
const CAMERA_DISTANCE = 10.5;
const MENU_FOV = 50;
const MENU_DIST_CLOSED = 5.4;
const MENU_DIST_OPEN = 6.0;
const MENU_SHIFT_CLOSED = 1.35;
const MENU_SHIFT_OPEN = -1.45;
const MENU_EXIT_DURATION = 0.45;
const WORLD_MOTE_COUNT = 128;
const MOTE_SPAN_XZ = 56;
const MOTE_SPAN_Y = 16;

export class ThreeRenderer implements GameRenderer {
  readonly mode = 'webgl' as const;
  readonly canvas: HTMLCanvasElement;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly onContextLost: (e: Event) => void;
  private readonly scene: THREE.Scene;
  private readonly camera: THREE.PerspectiveCamera;
  private readonly fog: THREE.FogExp2;

  private readonly hemiLight: THREE.HemisphereLight;
  private readonly sunLight: THREE.DirectionalLight;
  private readonly fillLight: THREE.DirectionalLight;
  private readonly playerAuraLight: THREE.PointLight;
  private playerAuraBaseIntensity = 2.4;
  private playerAuraBaseColorHex = 0xff9636;

  private readonly skyDome: THREE.Mesh;
  private readonly sunGroup: THREE.Group;
  private readonly sunDisc: THREE.Mesh;
  private readonly sunHaloInner: THREE.Mesh;
  private readonly sunHaloOuter: THREE.Mesh;
  private readonly sunCoronaRays: THREE.Group;
  private readonly sunCoronaRayMat: THREE.MeshBasicMaterial;
  private readonly cloudGroup: THREE.Group;
  private readonly cloudClusters: CloudClusterMeta[] = [];
  private readonly cloudTopMat: THREE.MeshBasicMaterial;
  private readonly cloudBottomMat: THREE.MeshBasicMaterial;
  private readonly godRaysGroup: THREE.Group;
  private readonly godRayShafts: GodRayShaftMeta[] = [];
  private readonly motesMesh: THREE.InstancedMesh;
  private readonly motesMat: THREE.MeshBasicMaterial;
  private readonly moteSeeds: WorldMoteSeed[] = [];
  private motesInitialized = false;

  private readonly stageGroup = new THREE.Group();
  private readonly interactablesGroup = new THREE.Group();
  private readonly interactableMeshes = new Map<number, THREE.Group>();
  private readonly menuPedestalGroup: THREE.Group;
  private menuPedestalSpinGroup: THREE.Group | null = null;
  private menuPedestalSpinAngle = 0;
  private menuPedestalRuneMats: THREE.MeshStandardMaterial[] = [];
  private menuPedestalGlowMat: THREE.MeshBasicMaterial | null = null;
  private menuPedestalOuterGlowMat: THREE.MeshBasicMaterial | null = null;
  private menuPedestalCornerGems: THREE.Mesh[] = [];

  private menuShowcase: MenuShowcaseState | null = null;
  private menuLateralShift = MENU_SHIFT_CLOSED;
  private menuCamDist = MENU_DIST_CLOSED;
  private menuFov = MENU_FOV;
  private menuExitBlend = 0;
  private menuLastFov = MENU_FOV;
  private readonly menuLastCamPos = new THREE.Vector3(-MENU_SHIFT_CLOSED, 1.85, MENU_DIST_CLOSED);
  private readonly menuLastLookTarget = new THREE.Vector3(-MENU_SHIFT_CLOSED, 1.25, 0);

  private terrain: TerrainLike | null = null;
  private currentBiomeId: BiomeConfig['id'] = 'highlands';
  private terrainMesh: THREE.Mesh | null = null;
  private propsGroup: THREE.Group | null = null;

  private playerRig: CharacterRig | null = null;
  private playerCharacterId: CharacterId | null = null;
  private playerFacingYaw = Math.PI;
  private playerBoardTilt = 0;
  private playerBoardYaw = 0;
  private playerSlopePitch = 0;
  private playerSlopeRoll = 0;
  private squashY = 1;
  private squashVel = 0;
  private prevPlayerGrounded = true;
  private prevPlayerVelY = 0;
  private lastTouchdownTime = -10;
  private bhopAnimCount = 0;
  private wheelSpinAngle = 0;
  private lastPlayerAnimTime = 0;
  private lastInteractableAnimTime = 0;

  private bossRig: BossRig | null = null;
  private activeBossId: BossId | null = null;
  private prevBossTelegraphCount = 0;
  private bossSlamRecoil = 0;
  private lastBossAnimTime = 0;

  private readonly instancedPools: InstancedPools;
  private readonly vfxSystem: VfxSystem;

  private retroPixelMode = false;
  private viewportWidth = 1280;
  private viewportHeight = 720;
  private cameraShake = 0;
  private lastShadowSnapX = 99999;
  private lastShadowSnapZ = 99999;
  private readonly _projVec = new THREE.Vector3();
  private readonly _lookTarget = new THREE.Vector3();
  private readonly _slopeNormal: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly _scratchPos = new THREE.Vector3();
  private readonly _scratchScale = new THREE.Vector3();
  private readonly _scratchQuat = new THREE.Quaternion();
  private readonly _scratchEuler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly _scratchMat4 = new THREE.Matrix4();
  private readonly _scratchColor = new THREE.Color();
  private readonly _scratchColorB = new THREE.Color();

  constructor(canvasOrId: HTMLCanvasElement | string = 'webgl-canvas') {
    const resolved =
      typeof canvasOrId === 'string'
        ? (document.getElementById(canvasOrId) as HTMLCanvasElement | null)
        : canvasOrId;

    if (!resolved) {
      throw new Error(`ThreeRenderer: could not find canvas "${String(canvasOrId)}"`);
    }
    this.canvas = resolved;

    const contextAttempts: WebGLContextAttributes[] = [
      { antialias: true, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: false },
      { antialias: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
      {
        antialias: false,
        alpha: false,
        depth: true,
        stencil: false,
        failIfMajorPerformanceCaveat: false,
      },
    ];

    let gl: WebGL2RenderingContext | null = null;
    let usedAntialias = false;
    for (const attrs of contextAttempts) {
      try {
        const candidate = this.canvas.getContext('webgl2', attrs);
        if (candidate && typeof candidate.getParameter === 'function') {
          gl = candidate;
          usedAntialias = Boolean(attrs.antialias);
          break;
        }
      } catch {
        // Continue to more conservative context attributes
      }
    }

    if (!gl) {
      throw new Error('WebGL2 context unavailable in this browser');
    }

    this.onContextLost = (e: Event) => {
      e.preventDefault();
    };
    this.canvas.addEventListener('webglcontextlost', this.onContextLost, false);

    let maxTexSize = 1024;
    try {
      const rawMax = gl.getParameter(gl.MAX_TEXTURE_SIZE);
      if (typeof rawMax === 'number' && Number.isFinite(rawMax) && rawMax > 0) {
        maxTexSize = rawMax;
      }
    } catch {
      maxTexSize = 1024;
    }

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      context: gl,
      antialias: usedAntialias,
    });
    const shadowsSupported = maxTexSize >= 1024;
    const shadowSize = Math.min(2048, maxTexSize);
    this.renderer.shadowMap.enabled = shadowsSupported;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.04;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    const initialBiome = BIOME_MAP.highlands;
    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(initialBiome.palette.skyHorizon);
    this.fog = new THREE.FogExp2(initialBiome.palette.fog, 0.0072);
    this.scene.fog = this.fog;

    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 16 / 9, 0.25, 450);

    // Stylized gradient Sky Dome
    this.skyDome = this.buildSkyDome(initialBiome.palette.skyTop, initialBiome.palette.skyHorizon);
    this.scene.add(this.skyDome);

    // Square pixelated Minecraft Sun with soft square-layered warm bloom corona
    this.sunGroup = new THREE.Group();
    this.sunGroup.position.set(110, 145, -135);
    this.sunGroup.lookAt(0, 0, 0);

    this.sunDisc = new THREE.Mesh(
      new THREE.BoxGeometry(26, 26, 2.4),
      new THREE.MeshBasicMaterial({ color: initialBiome.palette.sun, fog: false, depthWrite: false }),
    );
    const sunCoreInner = new THREE.Mesh(
      new THREE.PlaneGeometry(18, 18),
      new THREE.MeshBasicMaterial({ color: 0xfffce6, fog: false, depthWrite: false }),
    );
    sunCoreInner.position.z = 1.3;
    this.sunDisc.add(sunCoreInner);

    this.sunHaloInner = this.buildSquareBloomMesh(14, 46, initialBiome.palette.sun, 0.72);
    this.sunHaloInner.position.z = -0.8;
    this.sunHaloOuter = this.buildSquareBloomMesh(18, 86, initialBiome.palette.accent, 0.34);
    this.sunHaloOuter.position.z = -1.6;

    // Subtle square pixel-cross corona rays
    this.sunCoronaRays = new THREE.Group();
    this.sunCoronaRays.position.z = -1.1;
    this.sunCoronaRayMat = new THREE.MeshBasicMaterial({
      color: initialBiome.palette.sun,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });
    const rayBarH = new THREE.Mesh(new THREE.PlaneGeometry(78, 10), this.sunCoronaRayMat);
    const rayBarV = new THREE.Mesh(new THREE.PlaneGeometry(10, 78), this.sunCoronaRayMat);
    const rayDiagA = new THREE.Mesh(new THREE.PlaneGeometry(60, 7), this.sunCoronaRayMat);
    rayDiagA.rotation.z = Math.PI / 4;
    const rayDiagB = new THREE.Mesh(new THREE.PlaneGeometry(60, 7), this.sunCoronaRayMat);
    rayDiagB.rotation.z = -Math.PI / 4;
    this.sunCoronaRays.add(rayBarH, rayBarV, rayDiagA, rayDiagB);

    this.sunGroup.add(this.sunHaloOuter, this.sunCoronaRays, this.sunHaloInner, this.sunDisc);
    this.scene.add(this.sunGroup);

    // Square flat drifting Minecraft clouds (crisp stacked rectangular slabs high overhead)
    this.cloudTopMat = new THREE.MeshBasicMaterial({
      color: 0xfbf7ee,
      transparent: true,
      opacity: 0.9,
      fog: false,
      depthWrite: false,
    });
    this.cloudBottomMat = new THREE.MeshBasicMaterial({
      color: 0xc2d5e3,
      transparent: true,
      opacity: 0.82,
      fog: false,
      depthWrite: false,
    });
    this.cloudGroup = this.buildMinecraftCloudRing();
    this.scene.add(this.cloudGroup);

    // Subtle angled volumetric god-ray light shafts drifting near the player view
    this.godRaysGroup = this.buildVolumetricGodRays(initialBiome);
    this.scene.add(this.godRaysGroup);

    // Square voxel cube ambient motes (golden fireflies / blazing embers / falling pixel snowflakes)
    this.motesMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.88,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.motesMesh = this.buildWorldMotes(initialBiome);
    this.scene.add(this.motesMesh);

    // Deeper Minecraft Dungeons moody 3-point + dynamic torch/soul aura lighting
    this.hemiLight = new THREE.HemisphereLight(
      initialBiome.palette.skyHorizon,
      0x233828,
      0.74,
    );
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(initialBiome.palette.sun, 2.1);
    this.sunLight.position.set(38, 56, -28);
    this.sunLight.castShadow = shadowsSupported;
    this.sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    this.sunLight.shadow.camera.near = 6;
    this.sunLight.shadow.camera.far = 165;
    const shadowHalf = 42;
    this.sunLight.shadow.camera.left = -shadowHalf;
    this.sunLight.shadow.camera.right = shadowHalf;
    this.sunLight.shadow.camera.top = shadowHalf;
    this.sunLight.shadow.camera.bottom = -shadowHalf;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.04;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    this.fillLight = new THREE.DirectionalLight(initialBiome.palette.ambient, 0.34);
    this.fillLight.position.set(-35, 22, 40);
    this.scene.add(this.fillLight);

    // Dynamic flickering warm torch/dungeon aura PointLight near player (icy cyan soul-light in frostbite)
    this.playerAuraLight = new THREE.PointLight(0xff9636, 2.4, 24, 1.55);
    this.playerAuraLight.position.set(0, 2.9, 0);
    this.playerAuraLight.castShadow = false;
    this.scene.add(this.playerAuraLight);

    this.stageGroup.name = 'stage_group';
    this.interactablesGroup.name = 'interactables_group';
    this.scene.add(this.stageGroup);
    this.scene.add(this.interactablesGroup);

    this.menuPedestalGroup = this.buildMenuPedestal();
    this.menuPedestalGroup.visible = false;
    this.scene.add(this.menuPedestalGroup);

    this.instancedPools = new InstancedPools(this.scene);
    this.vfxSystem = new VfxSystem(this.scene);

    this.setCharacter('sir_bonk');
    this.resize();
  }

  /**
   * Builds a crisp square-layered additive bloom frame whose inner edge glows brightly
   * and outer square edge fades smoothly to zero, preserving a pixelated Minecraft sun corona.
   */
  private buildSquareBloomMesh(
    innerHalf: number,
    outerHalf: number,
    colorHex: number,
    intensity: number,
  ): THREE.Mesh {
    const geo = new THREE.BufferGeometry();
    // 4 sides × 2 triangles × 3 vertices = 24 vertices
    const positions = new Float32Array(24 * 3);
    const colors = new Float32Array(24 * 3);
    const innerCol = new THREE.Color(colorHex).multiplyScalar(intensity);

    const ic: readonly (readonly [number, number])[] = [
      [-innerHalf, -innerHalf],
      [innerHalf, -innerHalf],
      [innerHalf, innerHalf],
      [-innerHalf, innerHalf],
    ];
    const oc: readonly (readonly [number, number])[] = [
      [-outerHalf, -outerHalf],
      [outerHalf, -outerHalf],
      [outerHalf, outerHalf],
      [-outerHalf, outerHalf],
    ];

    for (let side = 0; side < 4; side++) {
      const next = (side + 1) % 4;
      const base = side * 18;
      // Tri 1: inner[side] -> outer[side] -> outer[next]
      positions[base] = ic[side][0];
      positions[base + 1] = ic[side][1];
      positions[base + 3] = oc[side][0];
      positions[base + 4] = oc[side][1];
      positions[base + 6] = oc[next][0];
      positions[base + 7] = oc[next][1];
      // Tri 2: inner[side] -> outer[next] -> inner[next]
      positions[base + 9] = ic[side][0];
      positions[base + 10] = ic[side][1];
      positions[base + 12] = oc[next][0];
      positions[base + 13] = oc[next][1];
      positions[base + 15] = ic[next][0];
      positions[base + 16] = ic[next][1];

      // Inner vertices carry bright glow; outer vertices stay black (0 additive)
      colors[base] = innerCol.r;
      colors[base + 1] = innerCol.g;
      colors[base + 2] = innerCol.b;
      colors[base + 9] = innerCol.r;
      colors[base + 10] = innerCol.g;
      colors[base + 11] = innerCol.b;
      colors[base + 15] = innerCol.r;
      colors[base + 16] = innerCol.g;
      colors[base + 17] = innerCol.b;
    }

    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
      side: THREE.DoubleSide,
    });
    return new THREE.Mesh(geo, mat);
  }

  private updateSquareBloomColor(mesh: THREE.Mesh, colorHex: number, intensity: number): void {
    const colAttr = mesh.geometry.attributes.color as THREE.BufferAttribute | undefined;
    if (!colAttr) return;
    this._scratchColor.setHex(colorHex).multiplyScalar(intensity);
    const count = colAttr.count;
    for (let i = 0; i < count; i += 6) {
      colAttr.setXYZ(i, this._scratchColor.r, this._scratchColor.g, this._scratchColor.b);
      colAttr.setXYZ(i + 3, this._scratchColor.r, this._scratchColor.g, this._scratchColor.b);
      colAttr.setXYZ(i + 5, this._scratchColor.r, this._scratchColor.g, this._scratchColor.b);
    }
    colAttr.needsUpdate = true;
  }

  /**
   * Builds crisp stacked flat rectangular Minecraft cloud clusters high overhead.
   */
  private buildMinecraftCloudRing(): THREE.Group {
    const ring = new THREE.Group();
    const slabGeo = new THREE.BoxGeometry(1, 1, 1);
    const clusterCount = 18;

    for (let i = 0; i < clusterCount; i++) {
      const cluster = new THREE.Group();
      const angle = (i / clusterCount) * Math.PI * 2 + (i % 3) * 0.11;
      const dist = 148 + ((i * 37) % 66);
      const baseY = 58 + ((i * 29) % 42);
      cluster.position.set(Math.cos(angle) * dist, baseY, Math.sin(angle) * dist);
      cluster.rotation.y = -angle + Math.PI / 2;

      const mainW = 24 + (i % 4) * 7;
      const mainD = 12 + (i % 3) * 4;
      const slabH = 3.2;

      // Primary flat rectangular Minecraft cloud slab
      const mainTop = new THREE.Mesh(slabGeo, this.cloudTopMat);
      mainTop.scale.set(mainW, slabH, mainD);
      cluster.add(mainTop);

      // Subtle shaded rectangular underside slab
      const mainBelly = new THREE.Mesh(slabGeo, this.cloudBottomMat);
      mainBelly.position.set(0, -slabH * 0.65, 0);
      mainBelly.scale.set(mainW * 0.96, slabH * 0.48, mainD * 0.96);
      cluster.add(mainBelly);

      // Stepped secondary rectangular wing slab
      const wingW = mainW * 0.56;
      const wingD = mainD * 0.72;
      const wingX = (i % 2 === 0 ? 1 : -1) * (mainW * 0.28);
      const wingZ = ((i % 3) - 1) * (mainD * 0.34);
      const wingTop = new THREE.Mesh(slabGeo, this.cloudTopMat);
      wingTop.position.set(wingX, 0.3, wingZ);
      wingTop.scale.set(wingW, slabH * 0.92, wingD);
      cluster.add(wingTop);

      // Optional crisp upper rectangular step block
      if (i % 2 === 0) {
        const cap = new THREE.Mesh(slabGeo, this.cloudTopMat);
        cap.position.set(-wingX * 0.35, slabH * 0.75, 0);
        cap.scale.set(mainW * 0.44, slabH * 0.62, mainD * 0.58);
        cluster.add(cap);
      }

      const sx = 0.9 + ((i * 19) % 10) * 0.04;
      const sy = 0.88 + ((i * 13) % 6) * 0.04;
      const sz = 0.9 + ((i * 23) % 8) * 0.04;
      cluster.scale.set(sx, sy, sz);
      ring.add(cluster);
      this.cloudClusters.push({
        group: cluster,
        baseY,
        phase: i * 1.37,
        baseScaleX: sx,
        baseScaleY: sy,
        baseScaleZ: sz,
      });
    }

    return ring;
  }

  /**
   * Builds 4 soft translucent additive angled volumetric god-ray light shaft quads
   * with vertex-color edge falloff so beams blend seamlessly into the dungeon sky.
   */
  private buildVolumetricGodRays(biome: BiomeConfig): THREE.Group {
    const group = new THREE.Group();
    const rayHex =
      biome.id === 'dunes' ? 0xffd07a : biome.id === 'frostbite' ? 0x8ceeff : 0xffe8a3;

    const specs: readonly (readonly [number, number, number, number, number, number])[] = [
      // [x, y, z, width, height, baseOpacity]
      [14, 15, -18, 9.5, 42, 0.085],
      [-16, 17, -14, 8.2, 44, 0.07],
      [6, 16, 14, 10.5, 40, 0.065],
      [-10, 14, 16, 7.6, 38, 0.06],
    ];

    for (let i = 0; i < specs.length; i++) {
      const [bx, by, bz, w, h, baseOp] = specs[i];
      // 3×3 segmented quad so center core is luminous and all 4 edges fade to 0
      const geo = new THREE.PlaneGeometry(w, h, 2, 2);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const cols = new Float32Array(pos.count * 3);
      const col = new THREE.Color(rayHex);

      for (let v = 0; v < pos.count; v++) {
        const u = Math.abs(pos.getX(v)) / (w * 0.5);
        const vy = pos.getY(v) / (h * 0.5); // -1 bottom, +1 top
        const horizFade = Math.max(0, 1 - u);
        const vertFade = vy >= 0 ? Math.max(0, 1 - vy * 0.85) : Math.max(0, 1 + vy);
        const weight = horizFade * vertFade;
        cols[v * 3] = col.r * weight;
        cols[v * 3 + 1] = col.g * weight;
        cols[v * 3 + 2] = col.b * weight;
      }
      geo.setAttribute('color', new THREE.BufferAttribute(cols, 3));

      const mat = new THREE.MeshBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: baseOp,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        side: THREE.DoubleSide,
      });

      const shaft = new THREE.Mesh(geo, mat);
      shaft.position.set(bx, by, bz);
      // Tilt diagonally along directional sun vector
      shaft.rotation.set(0.24, 0.55 + i * 0.72, -0.34);
      shaft.castShadow = false;
      shaft.receiveShadow = false;
      group.add(shaft);
      this.godRayShafts.push({
        mesh: shaft,
        baseX: bx,
        baseY: by,
        baseZ: bz,
        phase: i * 1.55,
        baseOpacity: baseOp,
      });
    }

    return group;
  }

  private updateGodRayPalette(biome: BiomeConfig): void {
    const rayHex =
      biome.id === 'dunes' ? 0xffc86b : biome.id === 'frostbite' ? 0x80e8ff : 0xffe89e;
    const baseMult = biome.id === 'dunes' ? 1.15 : biome.id === 'frostbite' ? 1.05 : 1.0;
    this._scratchColor.setHex(rayHex);

    for (let i = 0; i < this.godRayShafts.length; i++) {
      const s = this.godRayShafts[i];
      const geo = s.mesh.geometry;
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const colAttr = geo.attributes.color as THREE.BufferAttribute;
      let maxX = 1;
      let maxY = 1;
      for (let v = 0; v < pos.count; v++) {
        maxX = Math.max(maxX, Math.abs(pos.getX(v)));
        maxY = Math.max(maxY, Math.abs(pos.getY(v)));
      }
      for (let v = 0; v < pos.count; v++) {
        const u = Math.abs(pos.getX(v)) / maxX;
        const vy = pos.getY(v) / maxY;
        const horizFade = Math.max(0, 1 - u);
        const vertFade = vy >= 0 ? Math.max(0, 1 - vy * 0.85) : Math.max(0, 1 + vy);
        const weight = horizFade * vertFade * baseMult;
        colAttr.setXYZ(
          v,
          this._scratchColor.r * weight,
          this._scratchColor.g * weight,
          this._scratchColor.b * weight,
        );
      }
      colAttr.needsUpdate = true;
    }
  }

  private buildWorldMotes(biome: BiomeConfig): THREE.InstancedMesh {
    // Square voxel cube ambient motes (Minecraft Dungeons fireflies / embers / pixel snowflakes!)
    const geo = new THREE.BoxGeometry(0.14, 0.14, 0.14);
    const mesh = new THREE.InstancedMesh(geo, this.motesMat, WORLD_MOTE_COUNT);
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;

    for (let i = 0; i < WORLD_MOTE_COUNT; i++) {
      const h1 = ((Math.sin(i * 12.9898 + 78.233) * 43758.5453) % 1 + 1) % 1;
      const h2 = ((Math.sin(i * 93.9898 + 67.345) * 24634.6345) % 1 + 1) % 1;
      const h3 = ((Math.sin(i * 45.3321 + 11.135) * 19191.1919) % 1 + 1) % 1;
      const h4 = ((Math.sin(i * 71.1123 + 33.771) * 31337.7331) % 1 + 1) % 1;
      this.moteSeeds.push({
        x: h1 * MOTE_SPAN_XZ,
        y: h2 * MOTE_SPAN_Y,
        z: h3 * MOTE_SPAN_XZ,
        driftX: (h4 - 0.5) * 1.4,
        driftY: 0.28 + h2 * 0.65,
        driftZ: (h1 - 0.5) * 1.4,
        phase: h3 * Math.PI * 2,
        baseScale: 0.65 + h4 * 0.9,
        twinkleSpeed: 1.8 + h1 * 2.6,
        spinSpeed: 1.2 + h2 * 2.5,
      });
    }

    this.applyWorldMotePalette(biome, mesh);
    return mesh;
  }

  private applyWorldMotePalette(biome: BiomeConfig, mesh: THREE.InstancedMesh): void {
    const palette =
      biome.id === 'dunes'
        ? [0xff6a1a, 0xffa834, 0xffe066, 0xff4518] // blazing ember cubes
        : biome.id === 'frostbite'
          ? [0xffffff, 0xdbf6ff, 0x9beeff, 0xc7ecff] // square pixel snowflakes
          : [0xffe866, 0xffc83b, 0xb8ff66, 0xfff4a3]; // golden firefly cubes
    for (let i = 0; i < WORLD_MOTE_COUNT; i++) {
      this._scratchColor.setHex(palette[i % palette.length]);
      mesh.setColorAt(i, this._scratchColor);
    }
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    this.motesMat.opacity = biome.id === 'frostbite' ? 0.92 : biome.id === 'dunes' ? 0.84 : 0.9;
  }

  private buildMenuPedestal(): THREE.Group {
    const group = new THREE.Group();
    group.name = 'menu_pedestal_group';

    const tex = getVoxelTextures();
    const stoneTex = cloneTiledTexture(tex.mossyCobble, 2, 2);
    stoneTex.userData.__ownedVoxelClone = true;
    const goldTex = cloneTiledTexture(tex.goldTrim, 1, 1);
    goldTex.userData.__ownedVoxelClone = true;

    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0xd8d8d0,
      map: stoneTex,
      roughness: 0.9,
      metalness: 0.08,
      flatShading: true,
    });
    const darkStoneMat = new THREE.MeshStandardMaterial({
      color: 0x8f949a,
      map: stoneTex,
      roughness: 0.92,
      metalness: 0.1,
      flatShading: true,
    });
    const goldMat = new THREE.MeshStandardMaterial({
      color: 0xffd25a,
      map: goldTex,
      emissive: 0xd98a18,
      emissiveIntensity: 0.45,
      roughness: 0.4,
      metalness: 0.55,
      flatShading: true,
    });
    const runeGoldMat = new THREE.MeshStandardMaterial({
      color: 0xffe478,
      emissive: 0xffb824,
      emissiveIntensity: 1.05,
      roughness: 0.3,
      metalness: 0.25,
      flatShading: true,
    });
    const runeEmeraldMat = new THREE.MeshStandardMaterial({
      color: 0x6dffcf,
      emissive: 0x1ee6a8,
      emissiveIntensity: 1.0,
      roughness: 0.25,
      metalness: 0.2,
      flatShading: true,
    });
    this.menuPedestalRuneMats = [runeGoldMat, runeEmeraldMat];

    // Stepped octagonal Minecraft Dungeons dais plinth
    const daisBottom = new THREE.Mesh(new THREE.CylinderGeometry(1.88, 2.04, 0.16, 8), darkStoneMat);
    daisBottom.position.y = -0.1;
    daisBottom.receiveShadow = true;
    daisBottom.castShadow = false;
    group.add(daisBottom);

    const daisTop = new THREE.Mesh(new THREE.CylinderGeometry(1.56, 1.72, 0.12, 8), stoneMat);
    daisTop.position.y = 0.0;
    daisTop.receiveShadow = true;
    daisTop.castShadow = false;
    group.add(daisTop);

    // 8 blocky stone/gold border curb segments around the dais
    const curbGeo = new THREE.BoxGeometry(0.92, 0.16, 0.26);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const curb = new THREE.Mesh(curbGeo, i % 2 === 0 ? goldMat : darkStoneMat);
      curb.position.set(Math.sin(angle) * 1.66, 0.01, Math.cos(angle) * 1.66);
      curb.rotation.y = angle;
      curb.receiveShadow = true;
      curb.castShadow = false;
      group.add(curb);
    }

    // Glowing additive octagonal rune floor rings
    const innerRingGeo = new THREE.RingGeometry(1.16, 1.44, 8);
    this.menuPedestalGlowMat = new THREE.MeshBasicMaterial({
      color: 0xffd25a,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const innerRing = new THREE.Mesh(innerRingGeo, this.menuPedestalGlowMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.075;
    group.add(innerRing);

    const outerRingGeo = new THREE.RingGeometry(1.78, 1.92, 8);
    this.menuPedestalOuterGlowMat = new THREE.MeshBasicMaterial({
      color: 0x3ef0be,
      transparent: true,
      opacity: 0.24,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const outerRing = new THREE.Mesh(outerRingGeo, this.menuPedestalOuterGlowMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.03;
    group.add(outerRing);

    // Slowly rotating rune tiles & corner glowing rune markers
    const spinGroup = new THREE.Group();
    spinGroup.position.y = 0.085;
    const runeTileGeo = new THREE.BoxGeometry(0.24, 0.04, 0.14);
    for (let i = 0; i < 8; i++) {
      const angle = (i / 8) * Math.PI * 2;
      const tile = new THREE.Mesh(runeTileGeo, i % 2 === 0 ? runeGoldMat : runeEmeraldMat);
      tile.position.set(Math.sin(angle) * 1.3, 0, Math.cos(angle) * 1.3);
      tile.rotation.y = angle;
      spinGroup.add(tile);
    }
    this.menuPedestalSpinGroup = spinGroup;
    group.add(spinGroup);

    // 4 chunky corner rune stones framing the hero silhouette cleanly
    const pillarBaseGeo = new THREE.BoxGeometry(0.46, 0.28, 0.46);
    const pillarCapGeo = new THREE.BoxGeometry(0.36, 0.14, 0.36);
    const gemGeo = new THREE.BoxGeometry(0.16, 0.22, 0.16);
    this.menuPedestalCornerGems = [];
    for (let i = 0; i < 4; i++) {
      const angle = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const px = Math.sin(angle) * 2.04;
      const pz = Math.cos(angle) * 2.04;

      const pillar = new THREE.Mesh(pillarBaseGeo, darkStoneMat);
      pillar.position.set(px, 0.06, pz);
      pillar.rotation.y = angle;
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      group.add(pillar);

      const cap = new THREE.Mesh(pillarCapGeo, goldMat);
      cap.position.set(px, 0.27, pz);
      cap.rotation.y = angle;
      cap.castShadow = false;
      cap.receiveShadow = true;
      group.add(cap);

      const gem = new THREE.Mesh(gemGeo, i % 2 === 0 ? runeGoldMat : runeEmeraldMat);
      gem.position.set(px, 0.56, pz);
      gem.rotation.y = angle;
      gem.userData.baseY = 0.56;
      gem.userData.phase = i * 1.57;
      group.add(gem);
      this.menuPedestalCornerGems.push(gem);
    }

    return group;
  }

  setMenuShowcase(state: MenuShowcaseState | null): void {
    const wasActive = this.menuShowcase !== null;
    const willBeActive = state !== null;

    if (wasActive && !willBeActive) {
      this.menuExitBlend = 1.0;
    } else if (!wasActive && willBeActive) {
      this.menuExitBlend = 0;
    }

    this.menuShowcase = state
      ? {
          heroYawOffset: state.heroYawOffset,
          panelOpen: state.panelOpen,
          emotePulse: state.emotePulse,
        }
      : null;

    this.menuPedestalGroup.visible = willBeActive;
    if (willBeActive && this.terrain) {
      this.menuPedestalGroup.position.set(0, this.terrain.sampleHeight(0, 0) + 0.05, 0);
    }
  }

  private updateWorldAtmosphere(playerPos: Vec3, time: number, animDt: number): void {
    // Keep sky dome, square Minecraft sun & cloud ring centered around player
    this.skyDome.position.set(playerPos.x, playerPos.y, playerPos.z);
    this.sunGroup.position.set(playerPos.x + 110, playerPos.y + 145, playerPos.z - 135);
    this.sunGroup.lookAt(playerPos.x, playerPos.y, playerPos.z);

    this.sunCoronaRays.rotation.z = time * 0.08;
    const coronaBreath = 1 + Math.sin(time * 1.45) * 0.045;
    this.sunCoronaRays.scale.set(coronaBreath, coronaBreath, 1);
    const haloBreath = 1 + Math.sin(time * 1.1 + 0.7) * 0.035;
    this.sunHaloInner.scale.set(haloBreath, haloBreath, 1);

    // Drifting square Minecraft clouds overhead
    this.cloudGroup.position.set(playerPos.x, playerPos.y, playerPos.z);
    this.cloudGroup.rotation.y =
      time *
      (this.currentBiomeId === 'dunes' ? 0.018 : this.currentBiomeId === 'frostbite' ? 0.015 : 0.011);
    for (let i = 0; i < this.cloudClusters.length; i++) {
      const c = this.cloudClusters[i];
      c.group.position.y = c.baseY + Math.sin(time * 0.32 + c.phase) * 1.25;
    }

    // Subtle angled volumetric god-ray light shafts drifting near the player view
    this.godRaysGroup.position.set(playerPos.x, playerPos.y, playerPos.z);
    for (let i = 0; i < this.godRayShafts.length; i++) {
      const s = this.godRayShafts[i];
      s.mesh.position.set(
        s.baseX + Math.sin(time * 0.24 + s.phase) * 2.4,
        s.baseY + Math.cos(time * 0.2 + s.phase) * 0.8,
        s.baseZ + Math.cos(time * 0.22 + s.phase) * 2.2,
      );
      const mat = s.mesh.material as THREE.MeshBasicMaterial;
      mat.opacity = s.baseOpacity * (0.78 + 0.28 * Math.sin(time * 0.65 + s.phase));
    }

    // Dynamic flickering warm torch / icy soul-light PointLight near the player
    const flicker =
      Math.sin(time * 11.5) * 0.14 +
      Math.sin(time * 21.3 + 0.9) * 0.09 +
      Math.cos(time * 5.2) * 0.08;
    if (this.menuShowcase !== null) {
      const emoteBoost = Math.max(0, this.menuShowcase.emotePulse);
      this.playerAuraLight.color.setHex(0xffb45c);
      this.playerAuraLight.position.set(
        playerPos.x + 1.1,
        playerPos.y + 2.3,
        playerPos.z + 2.4,
      );
      this.playerAuraLight.intensity = Math.max(1.8, 2.9 + flicker * 0.8 + emoteBoost * 1.4);

      if (this.menuPedestalGroup.visible) {
        if (this.menuPedestalSpinGroup) {
          this.menuPedestalSpinAngle += animDt * (0.32 + emoteBoost * 0.9);
          this.menuPedestalSpinGroup.rotation.y = this.menuPedestalSpinAngle;
        }
        const runeIntensity = 0.95 + Math.sin(time * 2.8) * 0.28 + emoteBoost * 1.15;
        for (let i = 0; i < this.menuPedestalRuneMats.length; i++) {
          this.menuPedestalRuneMats[i].emissiveIntensity = runeIntensity;
        }
        if (this.menuPedestalGlowMat) {
          this.menuPedestalGlowMat.opacity = THREE.MathUtils.clamp(
            0.34 + Math.sin(time * 2.6) * 0.1 + emoteBoost * 0.34,
            0,
            0.9,
          );
        }
        if (this.menuPedestalOuterGlowMat) {
          this.menuPedestalOuterGlowMat.opacity = THREE.MathUtils.clamp(
            0.22 + Math.cos(time * 2.2) * 0.08 + emoteBoost * 0.28,
            0,
            0.8,
          );
        }
        for (let i = 0; i < this.menuPedestalCornerGems.length; i++) {
          const gem = this.menuPedestalCornerGems[i];
          const baseY = (gem.userData.baseY as number | undefined) ?? 0.56;
          const phase = (gem.userData.phase as number | undefined) ?? 0;
          gem.position.y = baseY + Math.sin(time * 2.4 + phase) * 0.07 + emoteBoost * 0.12;
          gem.rotation.y = time * 1.1 + phase;
        }
      }
    } else {
      this.playerAuraLight.color.setHex(this.playerAuraBaseColorHex);
      this.playerAuraLight.position.set(
        playerPos.x + Math.sin(this.playerFacingYaw) * 0.55,
        playerPos.y + 2.85 + Math.sin(time * 4.5) * 0.08,
        playerPos.z + Math.cos(this.playerFacingYaw) * 0.55,
      );
      this.playerAuraLight.intensity = Math.max(1.2, this.playerAuraBaseIntensity + flicker);
    }

    // Update square voxel cube ambient motes centered around player
    if (animDt > 0 || !this.motesInitialized) {
      this.motesInitialized = true;
      const isDunes = this.currentBiomeId === 'dunes';
      const isFrostbite = this.currentBiomeId === 'frostbite';
      const halfXZ = MOTE_SPAN_XZ * 0.5;
      const minY = playerPos.y - 1.5;

      for (let i = 0; i < WORLD_MOTE_COUNT; i++) {
        const m = this.moteSeeds[i];
        let wx: number;
        let wy: number;
        let wz: number;
        let s: number;

        if (isDunes) {
          // Blazing ember cubes rising on desert breeze
          const rawX = m.x + time * (2.4 + m.driftX * 0.7) + Math.sin(time * 0.85 + m.phase) * 1.1;
          const rawZ = m.z + time * (1.4 + m.driftZ * 0.6) + Math.cos(time * 0.7 + m.phase) * 0.9;
          const rawY = m.y + time * (0.65 + m.driftY * 0.75) + Math.sin(time * 1.6 + m.phase) * 0.45;
          wx = playerPos.x + posMod(rawX - playerPos.x, MOTE_SPAN_XZ) - halfXZ;
          wz = playerPos.z + posMod(rawZ - playerPos.z, MOTE_SPAN_XZ) - halfXZ;
          wy = minY + posMod(rawY - minY, MOTE_SPAN_Y);
          const emberPulse = 0.55 + 0.55 * (0.5 + 0.5 * Math.sin(time * m.twinkleSpeed + m.phase));
          s = m.baseScale * emberPulse;
        } else if (isFrostbite) {
          // Falling square pixel snowflakes fluttering downward
          const rawX = m.x + time * (0.85 + m.driftX * 0.9) + Math.sin(time * 1.15 + m.phase) * 2.1;
          const rawZ = m.z + time * (0.55 + m.driftZ * 0.9) + Math.cos(time * 1.05 + m.phase * 1.25) * 2.1;
          const rawY = m.y - time * (1.35 + m.driftY * 1.45);
          wx = playerPos.x + posMod(rawX - playerPos.x, MOTE_SPAN_XZ) - halfXZ;
          wz = playerPos.z + posMod(rawZ - playerPos.z, MOTE_SPAN_XZ) - halfXZ;
          wy = minY + posMod(rawY - minY, MOTE_SPAN_Y);
          const frostShimmer =
            0.66 + 0.46 * (0.5 + 0.5 * Math.sin(time * m.twinkleSpeed * 1.1 + m.phase));
          s = m.baseScale * frostShimmer;
        } else {
          // Golden Creeper Woods firefly cubes winking lazily
          const rawX = m.x + time * m.driftX * 0.65 + Math.sin(time * 0.75 + m.phase) * 1.6;
          const rawZ = m.z + time * m.driftZ * 0.65 + Math.cos(time * 0.68 + m.phase * 1.3) * 1.6;
          const rawY = m.y + time * m.driftY * 0.42 + Math.sin(time * 1.35 + m.phase) * 0.65;
          wx = playerPos.x + posMod(rawX - playerPos.x, MOTE_SPAN_XZ) - halfXZ;
          wz = playerPos.z + posMod(rawZ - playerPos.z, MOTE_SPAN_XZ) - halfXZ;
          wy = minY + posMod(rawY - minY, MOTE_SPAN_Y);
          const wink = 0.28 + 1.02 * Math.pow(0.5 + 0.5 * Math.sin(time * m.twinkleSpeed + m.phase), 1.5);
          s = m.baseScale * wink;
        }

        this._scratchPos.set(wx, wy, wz);
        this._scratchEuler.set(
          time * m.spinSpeed + m.phase,
          time * m.spinSpeed * 1.2 + m.phase,
          isFrostbite ? time * m.spinSpeed * 0.7 : 0,
          'YXZ',
        );
        this._scratchQuat.setFromEuler(this._scratchEuler);
        this._scratchScale.set(
          s * (isFrostbite ? 1.15 : 1),
          s * (isFrostbite ? 0.55 : 1),
          s * (isFrostbite ? 1.15 : 1),
        );
        this._scratchMat4.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
        this.motesMesh.setMatrixAt(i, this._scratchMat4);
      }
      this.motesMesh.instanceMatrix.needsUpdate = true;
    }

    // Animate wind sway on voxel trees/foliage and flickering voxel torches/braziers/soul lanterns
    if (this.propsGroup && animDt > 0) {
      const pulseMaterials = this.propsGroup.userData.pulseMaterials as PropPulseMaterial[] | undefined;
      if (pulseMaterials) {
        for (let i = 0; i < pulseMaterials.length; i++) {
          const pm = pulseMaterials[i];
          pm.material.emissiveIntensity =
            pm.baseIntensity +
            pm.pulseAmp *
              (0.75 * Math.sin(time * pm.speed + pm.phaseOffset) +
                0.25 * Math.sin(time * pm.speed * 2.17 + pm.phaseOffset * 1.9));
        }
      }

      const swayLayers = this.propsGroup.userData.swayLayers as PropSwayLayer[] | undefined;
      if (swayLayers) {
        for (let l = 0; l < swayLayers.length; l++) {
          const layer = swayLayers[l];
          const placements = layer.placements;
          const count = placements.length;
          const mesh = layer.mesh;
          const freq = layer.freq;
          const swayAmp = layer.swayAmp;
          const shiftAmp = layer.shiftAmp;
          const offsetY = layer.localOffsetY;

          for (let i = 0; i < count; i++) {
            const p = placements[i];
            const wave =
              Math.sin(time * freq + p.phase) +
              0.32 * Math.sin(time * freq * 2.13 + p.phase * 1.7);
            const crossWave = Math.cos(time * freq * 0.78 + p.phase * 1.15);

            const tiltZ = wave * swayAmp;
            const tiltX = crossWave * swayAmp * 0.55;
            const dx = wave * shiftAmp * p.scale;
            const dz = crossWave * shiftAmp * 0.55 * p.scale;

            this._scratchPos.set(p.x + dx, p.y + offsetY * p.scale, p.z + dz);
            this._scratchEuler.set(tiltX, p.rotY, tiltZ, 'YXZ');
            this._scratchQuat.setFromEuler(this._scratchEuler);
            this._scratchScale.set(p.scale, p.scale, p.scale);
            this._scratchMat4.compose(this._scratchPos, this._scratchQuat, this._scratchScale);
            mesh.setMatrixAt(i, this._scratchMat4);
          }
          mesh.instanceMatrix.needsUpdate = true;
        }
      }
    }
  }

  private buildSkyDome(topHex: number, horizonHex: number): THREE.Mesh {
    const geo = new THREE.SphereGeometry(280, 20, 14);
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(pos.count * 3);
    const topCol = new THREE.Color(topHex);
    const horizonCol = new THREE.Color(horizonHex);
    const c = new THREE.Color();

    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 280;
      const t = THREE.MathUtils.clamp(y * 1.15, 0, 1);
      c.copy(horizonCol).lerp(topCol, t * t);
      colors[i * 3] = c.r;
      colors[i * 3 + 1] = c.g;
      colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));

    const mat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    return new THREE.Mesh(geo, mat);
  }

  private updateSkyPalette(biome: BiomeConfig): void {
    this.currentBiomeId = biome.id;
    const isDunes = biome.id === 'dunes';
    const isFrostbite = biome.id === 'frostbite';

    // Deeper Minecraft Dungeons moody atmospheric tinting
    const skyTopHex = isDunes ? 0x9e4c24 : isFrostbite ? 0x13244c : 0x264b7c;
    const skyHorizonHex = isDunes ? 0xebb16c : isFrostbite ? 0x84bee0 : 0x9fc4d4;
    const fogHex = isDunes ? 0xd99e5e : isFrostbite ? 0x73aad0 : 0x86aec2;

    this.scene.background = new THREE.Color(skyHorizonHex);
    this.fog.color.setHex(fogHex);
    this.fog.density = isDunes ? 0.0076 : isFrostbite ? 0.0072 : 0.007;

    const pos = this.skyDome.geometry.attributes.position as THREE.BufferAttribute;
    const colAttr = this.skyDome.geometry.attributes.color as THREE.BufferAttribute;
    const topCol = new THREE.Color(skyTopHex);
    const horizonCol = new THREE.Color(skyHorizonHex);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i) / 280;
      const t = THREE.MathUtils.clamp(y * 1.15, 0, 1);
      c.copy(horizonCol).lerp(topCol, t * t);
      colAttr.setXYZ(i, c.r, c.g, c.b);
    }
    colAttr.needsUpdate = true;

    (this.sunDisc.material as THREE.MeshBasicMaterial).color.setHex(biome.palette.sun);
    if (isFrostbite) {
      this.updateSquareBloomColor(this.sunHaloInner, 0xd8f7ff, 0.8);
      this.updateSquareBloomColor(this.sunHaloOuter, 0x52ccff, 0.42);
      this.sunCoronaRayMat.color.setHex(0xb8eeff);
      this.sunCoronaRayMat.opacity = 0.28;
    } else {
      this.updateSquareBloomColor(this.sunHaloInner, biome.palette.sun, isDunes ? 0.84 : 0.72);
      this.updateSquareBloomColor(
        this.sunHaloOuter,
        isDunes ? 0xff9b3d : biome.palette.accent,
        isDunes ? 0.42 : 0.34,
      );
      this.sunCoronaRayMat.color.setHex(biome.palette.sun);
      this.sunCoronaRayMat.opacity = isDunes ? 0.3 : 0.22;
    }

    // Biome-tinted flat square Minecraft clouds
    if (isDunes) {
      this.cloudTopMat.color.setHex(0xffe1b8);
      this.cloudTopMat.opacity = 0.76;
      this.cloudBottomMat.color.setHex(0xd9925c);
      this.cloudBottomMat.opacity = 0.62;
      for (let i = 0; i < this.cloudClusters.length; i++) {
        const cl = this.cloudClusters[i];
        cl.group.scale.set(cl.baseScaleX * 1.35, cl.baseScaleY * 0.75, cl.baseScaleZ * 0.9);
      }
    } else if (isFrostbite) {
      this.cloudTopMat.color.setHex(0xeaf7ff);
      this.cloudTopMat.opacity = 0.9;
      this.cloudBottomMat.color.setHex(0x8bb2d4);
      this.cloudBottomMat.opacity = 0.82;
      for (let i = 0; i < this.cloudClusters.length; i++) {
        const cl = this.cloudClusters[i];
        cl.group.scale.set(cl.baseScaleX * 1.15, cl.baseScaleY * 0.95, cl.baseScaleZ * 1.05);
      }
    } else {
      this.cloudTopMat.color.setHex(0xfbf7ee);
      this.cloudTopMat.opacity = 0.88;
      this.cloudBottomMat.color.setHex(0xb8ccd9);
      this.cloudBottomMat.opacity = 0.8;
      for (let i = 0; i < this.cloudClusters.length; i++) {
        const cl = this.cloudClusters[i];
        cl.group.scale.set(cl.baseScaleX, cl.baseScaleY, cl.baseScaleZ);
      }
    }

    this.updateGodRayPalette(biome);
    this.applyWorldMotePalette(biome, this.motesMesh);

    // Deeper moody dungeon lighting contrast + biome-matched player aura PointLight
    this.hemiLight.color.setHex(skyHorizonHex);
    this.hemiLight.groundColor.setHex(isDunes ? 0x5c361d : isFrostbite ? 0x223854 : 0x233828);
    this.hemiLight.intensity = isDunes ? 0.78 : isFrostbite ? 0.76 : 0.72;

    this.sunLight.color.setHex(biome.palette.sun);
    this.sunLight.intensity = isFrostbite ? 1.98 : 2.12;
    this.fillLight.color.setHex(biome.palette.ambient);
    this.fillLight.intensity = 0.34;

    if (isFrostbite) {
      // Icy cyan soul-lantern aura in Creeping Winter / Lone Fortress
      this.playerAuraBaseColorHex = 0x46e8ff;
      this.playerAuraBaseIntensity = 2.4;
    } else if (isDunes) {
      // Blazing brazier amber aura in Desert Temple
      this.playerAuraBaseColorHex = 0xff8426;
      this.playerAuraBaseIntensity = 2.65;
    } else {
      // Warm dungeon torchlight aura in Creeper Woods
      this.playerAuraBaseColorHex = 0xff9636;
      this.playerAuraBaseIntensity = 2.45;
    }
    if (this.menuShowcase === null) {
      this.playerAuraLight.color.setHex(this.playerAuraBaseColorHex);
    }
  }

  loadStage(
    terrain: TerrainLike,
    biome: BiomeConfig,
    seed: number,
    interactables: readonly InteractableEntity[],
  ): void {
    this.terrain = terrain;

    // Clear old stage meshes cleanly (disposing owned tiled texture clones, NOT shared singleton!)
    if (this.terrainMesh) {
      this.stageGroup.remove(this.terrainMesh);
      disposeObjectTree(this.terrainMesh);
      this.terrainMesh = null;
    }
    if (this.propsGroup) {
      this.stageGroup.remove(this.propsGroup);
      disposeObjectTree(this.propsGroup);
      this.propsGroup = null;
    }
    for (const mesh of this.interactableMeshes.values()) {
      this.interactablesGroup.remove(mesh);
      disposeObjectTree(mesh);
    }
    this.interactableMeshes.clear();

    this.instancedPools.clear();
    this.vfxSystem.clear();
    this.updateBoss(null, 0);
    this.updateSkyPalette(biome);

    this.terrainMesh = buildTerrainMesh(terrain, biome);
    this.stageGroup.add(this.terrainMesh);

    this.propsGroup = buildBiomeProps(terrain, biome, seed);
    this.stageGroup.add(this.propsGroup);

    this.menuPedestalGroup.position.set(0, terrain.sampleHeight(0, 0) + 0.05, 0);
    this.menuPedestalGroup.visible = this.menuShowcase !== null;

    this.resetPlayerAnimState();
    this.motesInitialized = false;

    this.updateInteractables(interactables, 0);
    this.lastShadowSnapX = 99999;
    this.lastShadowSnapZ = 99999;
  }

  private resetPlayerAnimState(): void {
    this.playerBoardTilt = 0;
    this.playerBoardYaw = 0;
    this.playerSlopePitch = 0;
    this.playerSlopeRoll = 0;
    this.squashY = 1;
    this.squashVel = 0;
    this.prevPlayerGrounded = true;
    this.prevPlayerVelY = 0;
    this.lastTouchdownTime = -10;
    this.bhopAnimCount = 0;
  }

  setCharacter(characterId: CharacterId): void {
    if (this.playerCharacterId === characterId && this.playerRig) return;
    if (this.playerRig) {
      this.scene.remove(this.playerRig.group);
      disposeObjectTree(this.playerRig.group);
      this.playerRig = null;
    }
    this.playerCharacterId = characterId;
    this.playerRig = createCharacterMesh(characterId);
    this.playerRig.group.rotation.order = 'YXZ';
    this.resetPlayerAnimState();
    this.scene.add(this.playerRig.group);
  }

  updatePlayer(player: PlayerState, time: number, dt: number): void {
    if (player.characterId !== this.playerCharacterId || !this.playerRig) {
      this.setCharacter(player.characterId);
    }
    const rig = this.playerRig!;
    const safeDt = Math.min(0.1, Math.max(0, dt));
    const animDt =
      time < this.lastPlayerAnimTime
        ? safeDt
        : Math.min(0.1, Math.max(0, time - this.lastPlayerAnimTime));
    this.lastPlayerAnimTime = time;

    rig.group.position.set(player.pos.x, player.pos.y, player.pos.z);

    // Orient character toward movement velocity when moving, otherwise behind camera forward.
    // In Start Menu showcase mode, face front (+Z) toward the showcase camera with drag offset.
    const speed = player.horizontalSpeed;
    const targetFacing =
      this.menuShowcase !== null
        ? 0.24 + this.menuShowcase.heroYawOffset
        : speed > 0.65
          ? Math.atan2(player.vel.x, player.vel.z)
          : player.yaw + Math.PI;
    const yawDiff = shortestAngleDiff(this.playerFacingYaw, targetFacing);
    if (dt === 0 && this.menuShowcase !== null) {
      this.playerFacingYaw = targetFacing;
    } else {
      this.playerFacingYaw += yawDiff * Math.min(1, safeDt * 12);
    }

    // Terrain slope alignment (smoothly match pitch & roll to terrain normal while grounded/sliding)
    let targetSlopePitch = 0;
    let targetSlopeRoll = 0;
    if (this.menuShowcase === null && (player.grounded || player.isSliding) && this.terrain?.sampleNormal) {
      const n = this.terrain.sampleNormal(player.pos.x, player.pos.z, this._slopeNormal);
      const sinYaw = Math.sin(this.playerFacingYaw);
      const cosYaw = Math.cos(this.playerFacingYaw);
      const nForward = n.x * sinYaw + n.z * cosYaw;
      const nRight = n.x * cosYaw - n.z * sinYaw;
      const ny = Math.max(0.25, n.y);
      targetSlopePitch = THREE.MathUtils.clamp(Math.atan2(nForward, ny), -0.52, 0.52);
      targetSlopeRoll = THREE.MathUtils.clamp(-Math.atan2(nRight, ny), -0.52, 0.52);
    }
    const slopeRate = player.isSliding ? 14 : player.grounded ? 11 : 6;
    this.playerSlopePitch = THREE.MathUtils.lerp(
      this.playerSlopePitch,
      targetSlopePitch,
      Math.min(1, safeDt * slopeRate),
    );
    this.playerSlopeRoll = THREE.MathUtils.lerp(
      this.playerSlopeRoll,
      targetSlopeRoll,
      Math.min(1, safeDt * slopeRate),
    );
    rig.group.rotation.order = 'YXZ';
    rig.group.rotation.set(this.playerSlopePitch, this.playerFacingYaw, this.playerSlopeRoll);

    // Spring squash-and-stretch triggers for jump takeoff, landing impact & B-hop cadence
    if (animDt > 0) {
      const jumpedOffGround = this.prevPlayerGrounded && !player.grounded && player.vel.y > 2.0;
      const airJumped =
        !this.prevPlayerGrounded && !player.grounded && player.vel.y > this.prevPlayerVelY + 4.0;
      const landed = !this.prevPlayerGrounded && player.grounded;

      if (jumpedOffGround) {
        const isBhop = time - this.lastTouchdownTime <= 0.25;
        if (isBhop) {
          this.bhopAnimCount += 1;
          this.squashY = Math.max(this.squashY, 1.25);
          this.squashVel = 3.1;
        } else {
          this.bhopAnimCount = 0;
          this.squashY = Math.max(this.squashY, 1.18);
          this.squashVel = 2.1;
        }
      } else if (airJumped) {
        this.squashY = Math.max(this.squashY, 1.22);
        this.squashVel = 2.5;
      } else if (landed) {
        this.lastTouchdownTime = time;
        const impact = THREE.MathUtils.clamp(Math.abs(this.prevPlayerVelY) / 18, 0.25, 1.0);
        this.squashY = Math.min(this.squashY, 1 - 0.14 - impact * 0.17);
        this.squashVel = -(1.5 + impact * 2.4);
      }

      if (player.grounded && time - this.lastTouchdownTime > 0.45) {
        this.bhopAnimCount = 0;
      }

      const springForce = (1 - this.squashY) * 210 - this.squashVel * 15;
      this.squashVel += springForce * animDt;
      this.squashY = THREE.MathUtils.clamp(this.squashY + this.squashVel * animDt, 0.64, 1.38);

      this.prevPlayerGrounded = player.grounded;
      this.prevPlayerVelY = player.vel.y;
    }

    const sqY = this.squashY;
    const sqXZ = 1 / Math.sqrt(Math.max(0.55, sqY));

    // Lively Minecraft Dungeons idle breathing + brisk walk/sprint + jump pose + slide tuck
    const movingFactor = THREE.MathUtils.clamp(speed / 11.5, 0, 1.45);
    const idleFactor = THREE.MathUtils.clamp(1 - speed / 2.2, 0, 1);
    const breath = Math.sin(time * 2.75);
    const breathScaleXZ = 1 + breath * 0.02 * idleFactor;
    const breathScaleY = 1 - breath * 0.015 * idleFactor;
    const breathLift = Math.max(0, breath) * 0.03 * idleFactor;

    const isSkelly = player.characterId === 'skelly';
    const isCl4nk = player.characterId === 'cl4nk';
    const isMegachad = player.characterId === 'megachad';
    const isNinja = player.characterId === 'ninja';

    const strideFreq = isMegachad
      ? 6.4 + speed * 0.34
      : isNinja
        ? 9.0 + speed * 0.44
        : 7.8 + speed * 0.4;
    const strideSin = Math.sin(time * strideFreq);
    const strideBob = Math.abs(strideSin) * (isMegachad ? 0.12 : 0.095) * movingFactor;

    if (player.isSliding) {
      const carveSign = Math.abs(yawDiff) > 0.03 ? Math.sign(yawDiff) : 1;
      const targetBodyY = isSkelly ? -0.24 : -0.22;
      const targetRotX = isSkelly ? -0.24 : -0.36;
      const targetRotZ = isSkelly
        ? THREE.MathUtils.clamp(yawDiff * 0.95 + carveSign * 0.22, -0.44, 0.44)
        : THREE.MathUtils.clamp(yawDiff * 0.65, -0.3, 0.3);
      rig.body.position.y = THREE.MathUtils.lerp(
        rig.body.position.y,
        targetBodyY,
        Math.min(1, safeDt * 14),
      );
      rig.body.rotation.x = THREE.MathUtils.lerp(
        rig.body.rotation.x,
        targetRotX,
        Math.min(1, safeDt * 14),
      );
      rig.body.rotation.y = THREE.MathUtils.lerp(
        rig.body.rotation.y,
        isSkelly ? carveSign * 0.42 : 0,
        Math.min(1, safeDt * 12),
      );
      rig.body.rotation.z = THREE.MathUtils.lerp(
        rig.body.rotation.z,
        targetRotZ,
        Math.min(1, safeDt * 12),
      );
      rig.body.scale.set(1.06 * sqXZ, 0.88 * sqY, 1.06 * sqXZ);
    } else if (!player.grounded) {
      const bhopTwist =
        this.bhopAnimCount > 0 ? (this.bhopAnimCount % 2 === 0 ? 1 : -1) * 0.14 : 0;
      rig.body.position.y = THREE.MathUtils.lerp(rig.body.position.y, 0.06, Math.min(1, safeDt * 12));
      rig.body.rotation.x = THREE.MathUtils.lerp(
        rig.body.rotation.x,
        THREE.MathUtils.clamp(-player.vel.y * 0.022, -0.26, 0.26),
        Math.min(1, safeDt * 10),
      );
      rig.body.rotation.y = THREE.MathUtils.lerp(rig.body.rotation.y, bhopTwist, Math.min(1, safeDt * 10));
      rig.body.rotation.z = THREE.MathUtils.lerp(
        rig.body.rotation.z,
        THREE.MathUtils.clamp(-yawDiff * 0.25 + bhopTwist * 0.5, -0.24, 0.24),
        Math.min(1, safeDt * 10),
      );
      rig.body.scale.set(0.96 * sqXZ, 1.06 * sqY, 0.96 * sqXZ);
    } else {
      const forwardLean = isNinja
        ? 0.22 * movingFactor
        : isMegachad
          ? 0.06 * movingFactor
          : 0.11 * movingFactor;
      const swaggerRoll = isMegachad
        ? strideSin * 0.075 * movingFactor
        : strideSin * 0.032 * movingFactor;
      rig.body.position.y = THREE.MathUtils.lerp(
        rig.body.position.y,
        strideBob + breathLift,
        Math.min(1, safeDt * 18),
      );
      rig.body.rotation.x = THREE.MathUtils.lerp(
        rig.body.rotation.x,
        forwardLean + breath * 0.018 * idleFactor,
        Math.min(1, safeDt * 12),
      );
      rig.body.rotation.y = THREE.MathUtils.lerp(
        rig.body.rotation.y,
        isSkelly
          ? Math.sin(time * 2.2) * 0.08 * movingFactor
          : isMegachad
            ? strideSin * 0.07 * movingFactor
            : strideSin * 0.035 * movingFactor,
        Math.min(1, safeDt * 10),
      );
      rig.body.rotation.z = THREE.MathUtils.lerp(
        rig.body.rotation.z,
        THREE.MathUtils.clamp(-yawDiff * 0.35 + swaggerRoll, -0.28, 0.28),
        Math.min(1, safeDt * 10),
      );
      rig.body.scale.set(sqXZ * breathScaleXZ, sqY * breathScaleY, sqXZ * breathScaleXZ);
    }

    // Crisp head bob + look-into-turn rotation
    if (rig.head) {
      const headBobPitch =
        player.grounded && !player.isSliding
          ? Math.abs(strideSin) * 0.055 * movingFactor - 0.04 * movingFactor
          : 0;
      rig.head.rotation.x = THREE.MathUtils.lerp(
        rig.head.rotation.x,
        breath * 0.04 * idleFactor + headBobPitch,
        Math.min(1, safeDt * 11),
      );
      rig.head.rotation.y = THREE.MathUtils.lerp(
        rig.head.rotation.y,
        Math.sin(time * 1.15) * 0.09 * idleFactor +
          THREE.MathUtils.clamp(yawDiff * 0.38, -0.28, 0.28),
        Math.min(1, safeDt * 9),
      );
      rig.head.rotation.z = THREE.MathUtils.lerp(
        rig.head.rotation.z,
        strideSin * 0.03 * movingFactor,
        Math.min(1, safeDt * 10),
      );
    }

    // 4-Limb Minecraft Dungeons Walk / Sprint / Jump / Slide Leg & Arm Cycle
    // Note: in +Z forward coordinates, rotation.x < 0 swings a hanging limb FORWARD (+Z).
    const legSwing = THREE.MathUtils.clamp(strideSin * 0.72 * movingFactor, -0.98, 0.98);
    if (rig.leftLeg && rig.rightLeg && !rig.skateboard) {
      const targetLeftLeg =
        player.grounded && !player.isSliding
          ? legSwing
          : player.isSliding
            ? -0.52
            : -0.38;
      const targetRightLeg =
        player.grounded && !player.isSliding
          ? -legSwing
          : player.isSliding
            ? 0.42
            : 0.32;
      const legRate = Math.min(1, safeDt * 18);
      rig.leftLeg.rotation.x = THREE.MathUtils.lerp(rig.leftLeg.rotation.x, targetLeftLeg, legRate);
      rig.rightLeg.rotation.x = THREE.MathUtils.lerp(rig.rightLeg.rotation.x, targetRightLeg, legRate);
    }

    const swinging = player.attackSwingTimer > 0;
    const swingT = swinging ? 1 - Math.min(1, player.attackSwingTimer / 0.25) : 0;
    const swingArc = swinging ? Math.sin(swingT * Math.PI) : 0;

    // Left arm: brisk opposite swing to leftLeg, plus hero-specific poses & shield brace
    if (rig.leftArm) {
      const armRate = Math.min(1, safeDt * (swinging ? 18 : 14));
      if (isSkelly) {
        rig.leftArm.rotation.z = THREE.MathUtils.lerp(
          rig.leftArm.rotation.z,
          player.isSliding ? 1.28 : 0.82 + Math.sin(time * 3.0) * 0.14,
          armRate,
        );
        rig.leftArm.rotation.x = THREE.MathUtils.lerp(
          rig.leftArm.rotation.x,
          player.isSliding ? -0.35 : Math.sin(time * 3.0) * 0.1,
          armRate,
        );
      } else if (rig.shield) {
        // Sir Bonk: swings opposite leftLeg while marching, raises shield forward on bonk swings
        const targetX = swinging
          ? -1.12 * swingArc - 0.32
          : player.isSliding
            ? -0.62
            : !player.grounded
              ? -0.72
              : -0.32 - legSwing * 0.62 + breath * 0.04 * idleFactor;
        const targetZ = !player.grounded ? 0.26 : swinging ? -0.18 * swingArc : 0.06;
        rig.leftArm.rotation.x = THREE.MathUtils.lerp(rig.leftArm.rotation.x, targetX, armRate);
        rig.leftArm.rotation.z = THREE.MathUtils.lerp(rig.leftArm.rotation.z, targetZ, armRate);
      } else if (isMegachad) {
        const targetX =
          player.grounded && !player.isSliding
            ? -0.28 - legSwing * 0.65
            : player.isSliding
              ? -0.55
              : -0.68;
        const targetZ = !player.grounded ? 0.34 : 0.1 + Math.sin(time * 2.9) * 0.08 * idleFactor;
        rig.leftArm.rotation.x = THREE.MathUtils.lerp(rig.leftArm.rotation.x, targetX, armRate);
        rig.leftArm.rotation.z = THREE.MathUtils.lerp(rig.leftArm.rotation.z, targetZ, armRate);
      } else if (isNinja) {
        const targetX =
          player.grounded && !player.isSliding
            ? 0.45 * movingFactor - legSwing * 0.52
            : player.isSliding
              ? 0.68
              : 0.55;
        const targetZ = !player.grounded ? 0.32 : 0.12 * movingFactor;
        rig.leftArm.rotation.x = THREE.MathUtils.lerp(rig.leftArm.rotation.x, targetX, armRate);
        rig.leftArm.rotation.z = THREE.MathUtils.lerp(rig.leftArm.rotation.z, targetZ, armRate);
      } else {
        // Classic Minecraft Dungeons brisk opposite arm swing (Foxy, CL4NK)
        const targetX =
          player.grounded && !player.isSliding
            ? -legSwing * 0.8 + breath * 0.05 * idleFactor
            : player.isSliding
              ? 0.48
              : -0.62;
        const targetZ = !player.grounded ? 0.32 : player.isSliding ? 0.24 : 0.06;
        rig.leftArm.rotation.x = THREE.MathUtils.lerp(rig.leftArm.rotation.x, targetX, armRate);
        rig.leftArm.rotation.z = THREE.MathUtils.lerp(rig.leftArm.rotation.z, targetZ, armRate);
      }
    }

    // Sir Bonk shield tilt brace (shield is attached cleanly inside leftArm)
    if (rig.shield) {
      const braceRate = Math.min(1, safeDt * (swinging ? 20 : 10));
      rig.shield.rotation.y = THREE.MathUtils.lerp(
        rig.shield.rotation.y,
        swinging ? 0.25 * swingArc : -0.35 + Math.sin(time * 2.4) * 0.04,
        braceRate,
      );
      rig.shield.rotation.x = THREE.MathUtils.lerp(
        rig.shield.rotation.x,
        swinging ? -0.22 * swingArc : 0,
        braceRate,
      );
    }

    // Right arm (independent shoulder pivot carrying weaponPivot!):
    // Swings opposite rightLeg while running, drives weighty weapon swings during attacks!
    if (rig.rightArm) {
      const rRate = Math.min(1, safeDt * (swinging ? 22 : 14));
      if (swinging) {
        if (isCl4nk) {
          const recoil = Math.sin(Math.min(1, swingT * 1.85) * Math.PI);
          rig.rightArm.rotation.x = -1.25 - recoil * 0.48;
          rig.rightArm.rotation.z = -0.06;
        } else if (isMegachad) {
          rig.rightArm.rotation.x = -0.95 - swingArc * 0.45;
          rig.rightArm.rotation.z = -0.18 * swingArc;
        } else if (isNinja) {
          rig.rightArm.rotation.x = -0.55 - swingArc * 1.15;
          rig.rightArm.rotation.z = -0.35 + swingT * 0.7;
        } else {
          // Weighty overhead hammer / firestaff / boomerang throw swing
          const overhead = Math.sin(swingT * Math.PI * 1.05);
          rig.rightArm.rotation.x = -0.45 - overhead * 1.45;
          rig.rightArm.rotation.z = -0.12 * overhead;
        }
      } else {
        const baseCarryX = isCl4nk
          ? -1.05
          : isMegachad
            ? -0.78
            : isSkelly
              ? -0.68
              : -0.34;
        const walkRightArm =
          player.grounded && !player.isSliding
            ? baseCarryX + (isCl4nk ? legSwing * 0.28 : legSwing * 0.68) + breath * 0.04 * idleFactor
            : player.isSliding
              ? baseCarryX - 0.22
              : baseCarryX - 0.34;
        const targetZ = !player.grounded ? -0.28 : player.isSliding ? -0.22 : -0.05;
        rig.rightArm.rotation.x = THREE.MathUtils.lerp(rig.rightArm.rotation.x, walkRightArm, rRate);
        rig.rightArm.rotation.z = THREE.MathUtils.lerp(rig.rightArm.rotation.z, targetZ, rRate);
      }
    }

    // Sir Bonk: helmet plume springy bob
    if (rig.plume) {
      const plumeBob =
        Math.sin(time * (9 + speed * 0.45)) * (0.08 + 0.14 * movingFactor) +
        (1 - sqY) * 0.75 +
        (player.isSliding ? -0.35 : 0) +
        Math.sin(time * 3.1) * 0.04 * idleFactor;
      rig.plume.rotation.x = THREE.MathUtils.lerp(
        rig.plume.rotation.x,
        -0.14 * movingFactor + plumeBob,
        Math.min(1, safeDt * 14),
      );
      rig.plume.rotation.z = THREE.MathUtils.lerp(
        rig.plume.rotation.z,
        THREE.MathUtils.clamp(-yawDiff * 0.5, -0.3, 0.3),
        Math.min(1, safeDt * 12),
      );
    }

    // Foxy: periodic blocky ear twitch + Firestaff glowing cube orb flicker
    if (rig.earLeft && rig.earRight) {
      const twitchCycleL = Math.pow(Math.max(0, Math.sin(time * 1.45) * Math.sin(time * 7.8)), 6);
      const twitchCycleR = Math.pow(
        Math.max(0, Math.sin(time * 1.15 + 2.2) * Math.sin(time * 8.4 + 1.1)),
        6,
      );
      const aeroBack = (player.isSliding ? -0.45 : -0.16 * movingFactor) + Math.sin(time * 4.2) * 0.03;
      rig.earLeft.rotation.z = 0.12 + twitchCycleL * 0.38 + (1 - sqY) * 0.18;
      rig.earRight.rotation.z = -0.12 - twitchCycleR * 0.38 - (1 - sqY) * 0.18;
      rig.earLeft.rotation.x = aeroBack - twitchCycleL * 0.22;
      rig.earRight.rotation.x = aeroBack - twitchCycleR * 0.22;
    }

    if (rig.staffOrb) {
      const flicker =
        Math.sin(time * 14.5) * 0.1 +
        Math.sin(time * 25.3 + 1.1) * 0.06 +
        (swinging ? 0.24 * swingArc : 0);
      const orbScale = 1 + flicker;
      rig.staffOrb.scale.set(orbScale, orbScale, orbScale);
      rig.staffOrb.rotation.y = time * 3.4;
      rig.staffOrb.rotation.x = Math.sin(time * 4.6) * 0.45;
    }
    if (rig.staffFlameTip) {
      rig.staffFlameTip.position.y = 1.32 + Math.sin(time * 9.5) * 0.065;
      rig.staffFlameTip.rotation.y = -time * 5.2;
      const tipScale = 0.88 + Math.sin(time * 18.0) * 0.22 + (swinging ? 0.35 * swingArc : 0);
      rig.staffFlameTip.scale.set(tipScale, tipScale * 1.2, tipScale);
    }

    // Skelly: spinning voxel wheels, neon underglow & carving lean on slides
    if (rig.skateboard) {
      const carveSign = Math.abs(yawDiff) > 0.03 ? Math.sign(yawDiff) : 1;
      const desiredTilt = player.isSliding
        ? THREE.MathUtils.clamp(yawDiff * 1.35 + carveSign * 0.36, -0.52, 0.52)
        : THREE.MathUtils.clamp(yawDiff * 0.95, -0.36, 0.36);
      this.playerBoardTilt = THREE.MathUtils.lerp(
        this.playerBoardTilt,
        desiredTilt,
        Math.min(1, safeDt * 14),
      );
      const desiredBoardYaw = player.isSliding
        ? carveSign * 0.56
        : Math.sin(time * 2.5) * 0.05 * movingFactor;
      this.playerBoardYaw = THREE.MathUtils.lerp(
        this.playerBoardYaw,
        desiredBoardYaw,
        Math.min(1, safeDt * 12),
      );
      rig.skateboard.rotation.z = this.playerBoardTilt;
      rig.skateboard.rotation.x = player.isSliding
        ? -0.18
        : THREE.MathUtils.clamp(-player.vel.y * 0.018, -0.28, 0.28);
      rig.skateboard.rotation.y = this.playerBoardYaw;

      if (rig.boardWheels && animDt > 0) {
        const wheelRate = player.grounded ? speed * 7.2 : Math.max(2.0, speed * 3.0);
        this.wheelSpinAngle = (this.wheelSpinAngle + wheelRate * animDt) % (Math.PI * 2);
        for (let i = 0; i < rig.boardWheels.length; i++) {
          rig.boardWheels[i].rotation.x = this.wheelSpinAngle;
        }
      }

      if (rig.boardUnderglow && rig.boardUnderglowMat) {
        const speedGlow = THREE.MathUtils.clamp(speed / 18, 0, 1);
        const pulse =
          0.32 + speedGlow * 0.34 + (player.isSliding ? 0.24 : 0) + Math.sin(time * 9.5) * 0.08;
        rig.boardUnderglowMat.opacity = Math.min(0.9, pulse);
        const glowScale = 1 + speedGlow * 0.22 + (player.isSliding ? 0.24 : 0);
        rig.boardUnderglow.scale.set(glowScale, 1, glowScale);
      }
    }

    // Cape / fox tail / neon scarf / crimson poncho / ninja twin headband flutter
    if (rig.capeOrTail) {
      const flutter = Math.sin(time * (6 + speed * 0.6)) * (0.12 + 0.16 * movingFactor);
      rig.capeOrTail.rotation.x = 0.24 * movingFactor + flutter * 0.6 + (player.isSliding ? 0.35 : 0);
      rig.capeOrTail.rotation.y = flutter * 0.85 + Math.sin(time * 2.4) * 0.08 * idleFactor;
    }

    if (rig.headbandLeft && rig.headbandRight) {
      const whipFreq = 9.5 + speed * 0.68;
      const whipAmp = 0.18 + 0.26 * movingFactor + (player.isSliding ? 0.18 : 0);
      rig.headbandLeft.rotation.x = Math.sin(time * whipFreq) * whipAmp * 0.65 + 0.18 * movingFactor;
      rig.headbandLeft.rotation.y = Math.cos(time * whipFreq * 0.85) * whipAmp;
      rig.headbandRight.rotation.x =
        Math.sin(time * whipFreq + 1.55) * whipAmp * 0.72 + 0.22 * movingFactor;
      rig.headbandRight.rotation.y = Math.cos(time * whipFreq * 0.85 + 1.4) * whipAmp;
    }

    // CL4NK visor eye pulse & revolver cylinder spin
    if (rig.visorEye) {
      const visorScale = 1 + Math.sin(time * 7.2) * 0.06 + (swinging ? 0.18 * swingArc : 0);
      rig.visorEye.scale.setScalar(visorScale);
    }
    if (rig.revolverCylinder) {
      rig.revolverCylinder.rotation.z = swinging ? time * 26 : time * 1.6;
    }

    // Megachad voxel Aegis Shield pulse & rotation
    if (rig.aegisCore) {
      const aegisPulse = 1 + Math.sin(time * 6.0) * 0.06 + (swinging ? 0.22 * swingArc : 0);
      rig.aegisCore.scale.setScalar(aegisPulse);
      rig.aegisCore.rotation.z = time * (swinging ? 4.2 : 0.85);
    }

    // Ninja luminous katana aura shimmer
    if (rig.katanaAura) {
      const auraPulse = 0.92 + Math.sin(time * 12) * 0.12 + (swinging ? 0.45 * swingArc : 0);
      rig.katanaAura.scale.set(auraPulse, 1, auraPulse);
    }

    // Weapon wrist snap & follow-through inside rightArm
    if (swinging) {
      if (isCl4nk) {
        const recoil = Math.sin(Math.min(1, swingT * 1.85) * Math.PI);
        rig.weaponPivot.rotation.x = -recoil * 0.48;
        rig.weaponPivot.rotation.y = recoil * 0.12;
        rig.weaponPivot.rotation.z = -recoil * 0.1;
      } else if (isMegachad) {
        rig.weaponPivot.rotation.x = -0.24 * swingArc;
        rig.weaponPivot.rotation.y = -0.58 * swingArc;
        rig.weaponPivot.rotation.z = 0.18 * swingArc;
      } else if (isNinja) {
        rig.weaponPivot.rotation.x = -0.22 + swingArc * 0.65;
        rig.weaponPivot.rotation.y = -0.85 + swingT * 2.15;
        rig.weaponPivot.rotation.z = 0.38 * swingArc;
      } else {
        rig.weaponPivot.rotation.x = -0.35 + swingT * 1.35;
        rig.weaponPivot.rotation.y = swingArc * 0.42;
        rig.weaponPivot.rotation.z = 0;
        if (rig.boomerang) {
          rig.boomerang.rotation.z = -0.5 + swingT * Math.PI * 2.4;
        }
      }
    } else {
      const readyX = isCl4nk
        ? 0.04 + Math.sin(time * 3.8) * 0.03
        : isMegachad
          ? -0.04 + breath * 0.025 * idleFactor
          : isNinja
            ? 0.1 + 0.12 * movingFactor
            : Math.sin(time * 3.2) * 0.05 + breath * 0.025 * idleFactor;
      const readyY = isMegachad ? -0.1 : isNinja ? 0.12 * movingFactor : 0;
      const wRate = Math.min(1, safeDt * 12);
      rig.weaponPivot.rotation.x = THREE.MathUtils.lerp(rig.weaponPivot.rotation.x, readyX, wRate);
      rig.weaponPivot.rotation.y = THREE.MathUtils.lerp(rig.weaponPivot.rotation.y, readyY, wRate);
      rig.weaponPivot.rotation.z = THREE.MathUtils.lerp(rig.weaponPivot.rotation.z, 0, wRate);
      if (rig.boomerang) {
        rig.boomerang.rotation.z = THREE.MathUtils.lerp(rig.boomerang.rotation.z, -0.5, wRate);
      }
    }

    // Hurt flash emissive pulse (handles both single material and 6-face material arrays cleanly)
    const hurtFlash = player.hurtFlashTimer > 0;
    forEachStandardMaterial(rig.body, (mat) => {
      if (hurtFlash) {
        mat.userData.__origEmissive ??= mat.emissive.getHex();
        mat.userData.__origEmissiveInt ??= mat.emissiveIntensity;
        mat.emissive.setHex(0xff2e3b);
        mat.emissiveIntensity = 1.6;
      } else if (mat.userData.__origEmissive !== undefined) {
        mat.emissive.setHex(mat.userData.__origEmissive as number);
        mat.emissiveIntensity = (mat.userData.__origEmissiveInt as number) ?? 0;
        delete mat.userData.__origEmissive;
        delete mat.userData.__origEmissiveInt;
      }
    });

    // Apply Foxy glowing firestaff emissive flicker when not hurt-flashing
    if (!hurtFlash && rig.staffOrbMat) {
      rig.staffOrbMat.emissiveIntensity =
        1.45 +
        Math.sin(time * 13.5) * 0.35 +
        Math.sin(time * 24.0) * 0.2 +
        (swinging ? 0.9 * swingArc : 0);
    }

    // Follow player smoothly with directional shadow camera (snapped to avoid texel swimming)
    const snap = 2.0;
    const sx = Math.round(player.pos.x / snap) * snap;
    const sz = Math.round(player.pos.z / snap) * snap;
    if (sx !== this.lastShadowSnapX || sz !== this.lastShadowSnapZ) {
      this.lastShadowSnapX = sx;
      this.lastShadowSnapZ = sz;
      this.sunLight.position.set(sx + 38, player.pos.y + 56, sz - 28);
      this.sunLight.target.position.set(sx, player.pos.y, sz);
      this.sunLight.target.updateMatrixWorld();
    }

    // Animate square sun, Minecraft clouds, god rays, torch aura PointLight, voxel motes, sway & flickering torches
    this.updateWorldAtmosphere(player.pos, time, animDt);
  }

  updateInteractables(interactables: readonly InteractableEntity[], time: number): void {
    const aliveIds = new Set<number>();
    const animDt =
      time < this.lastInteractableAnimTime
        ? 0
        : Math.min(0.1, Math.max(0, time - this.lastInteractableAnimTime));
    this.lastInteractableAnimTime = time;

    for (let i = 0; i < interactables.length; i++) {
      const e = interactables[i];
      aliveIds.add(e.id);

      let mesh = this.interactableMeshes.get(e.id);
      if (!mesh) {
        mesh = createInteractableMesh(e);
        this.interactableMeshes.set(e.id, mesh);
        this.interactablesGroup.add(mesh);
      }

      mesh.position.set(e.pos.x, e.pos.y, e.pos.z);

      if (e.kind === 'pot') {
        mesh.visible = !e.used;
      } else if (e.kind === 'chest') {
        const lid = mesh.userData.lid as THREE.Object3D | undefined;
        const beam = mesh.userData.beam as THREE.Mesh | undefined;
        const crystal = mesh.userData.crystal as THREE.Object3D | undefined;
        const innerGlow = mesh.userData.innerGlow as THREE.Mesh | undefined;
        const sparkles = mesh.userData.sparkles as THREE.Group | undefined;
        const sparklePhases = mesh.userData.sparklePhases as number[] | undefined;

        const wasUsed = Boolean(mesh.userData.wasUsed);
        if (e.used && !wasUsed) {
          mesh.userData.wasUsed = true;
          mesh.userData.lidVel = -12.5;
          mesh.userData.openBurst = 1.0;
        } else if (!e.used && wasUsed) {
          mesh.userData.wasUsed = false;
          mesh.userData.lidAngle = 0;
          mesh.userData.lidVel = 0;
          mesh.userData.openBurst = 0;
        }

        if (lid) {
          let lidAngle = (mesh.userData.lidAngle as number) ?? (e.used ? -1.82 : 0);
          let lidVel = (mesh.userData.lidVel as number) ?? 0;
          if (e.used) {
            if (animDt > 0) {
              const target = -1.82;
              const accel = (target - lidAngle) * 95 - lidVel * 8.5;
              lidVel += accel * animDt;
              lidAngle = THREE.MathUtils.clamp(lidAngle + lidVel * animDt, -2.35, 0);
              mesh.userData.lidAngle = lidAngle;
              mesh.userData.lidVel = lidVel;
            }
            lid.rotation.x = lidAngle;
          } else {
            const rattle = Math.max(0, Math.sin(time * 3.1 + e.pulsePhase) - 0.78) * -0.55;
            lid.rotation.x = rattle;
            mesh.userData.lidAngle = rattle;
          }
        }

        let openBurst = (mesh.userData.openBurst as number) ?? 0;
        if (openBurst > 0 && animDt > 0) {
          openBurst = Math.max(0, openBurst - animDt * 1.15);
          mesh.userData.openBurst = openBurst;
        }

        if (innerGlow) {
          innerGlow.visible = e.used;
          if (e.used) {
            const gMat = innerGlow.material as THREE.MeshBasicMaterial;
            gMat.opacity = 0.25 + openBurst * 0.65 + Math.sin(time * 5 + e.pulsePhase) * 0.08;
          }
        }

        if (beam) {
          beam.visible = !e.used || openBurst > 0.05;
          const bMat = beam.material as THREE.MeshBasicMaterial;
          bMat.opacity = e.used
            ? openBurst * 0.45
            : 0.17 + Math.sin(time * 3.5 + e.pulsePhase) * 0.08;
        }

        if (crystal) {
          crystal.visible = !e.used;
          crystal.position.y = 1.68 + Math.sin(time * 4 + e.pulsePhase) * 0.2;
          crystal.rotation.y = time * 2.6 + e.pulsePhase;
          crystal.rotation.x = Math.sin(time * 2.1 + e.pulsePhase) * 0.35;
        }

        if (sparkles && sparklePhases) {
          const showSparkles = !e.used || openBurst > 0.02;
          sparkles.visible = showSparkles;
          if (showSparkles) {
            for (let s = 0; s < sparkles.children.length; s++) {
              const mote = sparkles.children[s];
              const ph = sparklePhases[s] ?? 0;
              const cycle = posMod(time * 0.9 + ph * 0.4, 1);
              const orbitAngle = time * (e.used ? 4.2 : 1.9) + ph;
              const radius = e.used
                ? 0.55 + (1 - openBurst) * 1.65
                : 0.85 + Math.sin(time * 2.2 + ph) * 0.22;
              const y = e.used
                ? 0.85 + (1 - openBurst) * 2.6 + Math.sin(ph * 3) * 0.25
                : 0.55 + cycle * 1.95;
              mote.position.set(Math.cos(orbitAngle) * radius, y, Math.sin(orbitAngle) * radius);
              mote.rotation.set(time * 3 + ph, time * 4 + ph, 0);
              const sc = e.used
                ? openBurst * 1.35
                : Math.sin(cycle * Math.PI) * (0.75 + 0.35 * Math.sin(time * 7 + ph));
              mote.scale.setScalar(Math.max(0.01, sc));
            }
          }
        }
      } else if (e.kind === 'shrine') {
        const crystal = mesh.userData.crystal as THREE.Object3D | undefined;
        const haloRingA = mesh.userData.haloRingA as THREE.Object3D | undefined;
        const haloRingB = mesh.userData.haloRingB as THREE.Object3D | undefined;
        const beacon = mesh.userData.beacon as THREE.Mesh | undefined;
        const ring = mesh.userData.ring as THREE.Mesh | undefined;
        const outerPulseRing = mesh.userData.outerPulseRing as THREE.Mesh | undefined;
        const progressRing = mesh.userData.progressRing as THREE.Mesh | undefined;
        const trimMat = mesh.userData.trimMat as THREE.MeshStandardMaterial | undefined;
        const charge = THREE.MathUtils.clamp(e.chargeProgress, 0, 1);

        if (crystal) {
          crystal.visible = !e.used;
          if (!e.used) {
            const bobY =
              3.82 + Math.sin(time * (3.1 + charge * 4.5) + e.pulsePhase) * (0.24 + charge * 0.08);
            crystal.position.y = bobY;
            crystal.rotation.y = time * (2.0 + charge * 5.2) + e.pulsePhase;
            crystal.rotation.z = Math.sin(time * 2.2 + e.pulsePhase) * (0.08 + charge * 0.12);
          }
        }
        if (haloRingA) {
          haloRingA.visible = !e.used;
          if (!e.used) {
            haloRingA.position.y = crystal ? crystal.position.y : 3.82;
            haloRingA.rotation.z = time * (1.8 + charge * 4.0) + e.pulsePhase;
            haloRingA.rotation.y = time * 1.1 + e.pulsePhase;
            const rs = 1 + charge * 0.2 + Math.sin(time * 4 + e.pulsePhase) * 0.06;
            haloRingA.scale.setScalar(rs);
          }
        }
        if (haloRingB) {
          haloRingB.visible = !e.used;
          if (!e.used) {
            haloRingB.position.y = crystal ? crystal.position.y : 3.82;
            haloRingB.rotation.z = -time * (1.4 + charge * 3.5) + e.pulsePhase;
            haloRingB.rotation.x = -Math.PI * 0.32 + Math.sin(time * 1.7 + e.pulsePhase) * 0.25;
            const rs = 1 - charge * 0.1 + Math.cos(time * 3.5 + e.pulsePhase) * 0.07;
            haloRingB.scale.setScalar(rs);
          }
        }
        if (beacon) {
          beacon.visible = !e.used;
          if (!e.used) {
            const bMat = beacon.material as THREE.MeshBasicMaterial;
            bMat.opacity = 0.13 + charge * 0.28 + Math.sin(time * 3.2 + e.pulsePhase) * 0.05;
            const bs = 1 + charge * 0.45;
            beacon.scale.set(bs, 1, bs);
          }
        }
        if (trimMat) {
          trimMat.emissiveIntensity = e.used
            ? 0.08
            : 0.65 + charge * 1.2 + Math.sin(time * 3.6 + e.pulsePhase) * 0.22;
        }
        if (ring) {
          ring.visible = !e.used;
          if (!e.used) {
            const rMat = ring.material as THREE.MeshBasicMaterial;
            const baseOp = e.shrineType === 'charge' ? 0.58 : 0.32;
            rMat.opacity = baseOp + charge * 0.32 + Math.sin(time * 4.0 + e.pulsePhase) * 0.1;
          }
        }
        if (outerPulseRing) {
          outerPulseRing.visible = !e.used;
          if (!e.used) {
            const wave = posMod(time * (0.65 + charge * 0.9) + e.pulsePhase * 0.2, 1);
            const ps = 0.72 + wave * 0.42;
            outerPulseRing.scale.set(ps, ps, 1);
            const pMat = outerPulseRing.material as THREE.MeshBasicMaterial;
            pMat.opacity = (1 - wave) * (0.42 + charge * 0.35);
          }
        }
        if (progressRing) {
          progressRing.visible = !e.used && charge > 0.01;
          progressRing.scale.set(Math.max(0.02, charge), Math.max(0.02, charge), 1);
        }
      } else if (e.kind === 'boss_portal') {
        const swirl = mesh.userData.swirl as THREE.Group | undefined;
        const innerRuneRing = mesh.userData.innerRuneRing as THREE.Group | undefined;
        const energyShards = mesh.userData.energyShards as THREE.Group | undefined;
        const shardOrbitData = mesh.userData.shardOrbitData as PortalShardOrbit[] | undefined;
        const groundRing = mesh.userData.groundRing as THREE.Mesh | undefined;
        const beacon = mesh.userData.beacon as THREE.Mesh | undefined;
        const beaconCore = mesh.userData.beaconCore as THREE.Mesh | undefined;
        const runeMats = mesh.userData.runeMats as THREE.MeshStandardMaterial[] | undefined;
        const vortexTextures = mesh.userData.vortexTextures as THREE.Texture[] | undefined;
        const activeMult = e.active ? 2.4 : 0.9;

        // Scroll enchantGlint pixel textures continuously across the Obsidian Nether portal!
        if (vortexTextures) {
          const speedMult = e.active ? 1.85 : 0.72;
          if (vortexTextures[0]) {
            vortexTextures[0].offset.set(
              posMod(time * 0.22 * speedMult, 1),
              posMod(time * 0.48 * speedMult, 1),
            );
          }
          if (vortexTextures[1]) {
            vortexTextures[1].offset.set(
              posMod(-time * 0.34 * speedMult, 1),
              posMod(time * 0.28 * speedMult, 1),
            );
          }
        }

        if (swirl) {
          swirl.rotation.z = time * activeMult;
          const s = e.active ? 1.07 + Math.sin(time * 6.2) * 0.08 : 0.93 + Math.sin(time * 2.4) * 0.03;
          swirl.scale.set(s, s, 1);
          if (swirl.children[1]) {
            swirl.children[1].rotation.z = -time * (e.active ? 4.2 : 1.5);
          }
          if (swirl.children[2]) {
            const corePulse = 0.92 + Math.sin(time * (e.active ? 8.5 : 3.2)) * 0.14;
            swirl.children[2].scale.set(corePulse, corePulse, 1);
          }
        }
        if (innerRuneRing) {
          innerRuneRing.rotation.z = -time * (e.active ? 1.85 : 0.65);
          innerRuneRing.rotation.y = Math.sin(time * 1.3) * 0.18;
        }
        if (energyShards && shardOrbitData) {
          for (let s = 0; s < energyShards.children.length; s++) {
            const shard = energyShards.children[s];
            const od = shardOrbitData[s];
            if (!od) continue;
            const a = time * od.speed * (e.active ? 1.8 : 0.85) + od.phase;
            const rx = Math.cos(a) * od.radius;
            const ry = Math.sin(a) * od.radius * Math.cos(od.tiltX);
            const rz = Math.sin(a) * od.radius * Math.sin(od.tiltX) + Math.cos(a) * od.tiltZ * 1.6;
            shard.position.set(rx, ry, rz);
            shard.rotation.set(a * 1.4, a * 0.9, a * 1.7);
            const sc = e.active ? 1.15 + Math.sin(time * 7 + od.phase) * 0.2 : 0.85;
            shard.scale.setScalar(sc);
          }
        }
        if (groundRing) {
          groundRing.rotation.z = time * (e.active ? 1.1 : 0.4);
          const gMat = groundRing.material as THREE.MeshBasicMaterial;
          gMat.opacity = e.active
            ? 0.56 + Math.sin(time * 5.2) * 0.18
            : 0.26 + Math.sin(time * 2.2) * 0.08;
        }
        if (runeMats) {
          for (let r = 0; r < runeMats.length; r++) {
            runeMats[r].emissiveIntensity = e.active
              ? 1.75 + Math.sin(time * 6.5 + r * Math.PI) * 0.55
              : 1.05 + Math.sin(time * 2.5 + r * Math.PI) * 0.3;
          }
        }
        if (beacon) {
          const bMat = beacon.material as THREE.MeshBasicMaterial;
          bMat.opacity = e.active
            ? 0.3 + Math.sin(time * 4.5) * 0.1
            : 0.15 + Math.sin(time * 2.2) * 0.05;
        }
        if (beaconCore) {
          const cMat = beaconCore.material as THREE.MeshBasicMaterial;
          cMat.opacity = e.active
            ? 0.28 + Math.sin(time * 6.8 + 1.1) * 0.1
            : 0.09 + Math.sin(time * 2.8) * 0.04;
          const cs = e.active ? 1.15 + Math.sin(time * 5) * 0.15 : 0.85;
          beaconCore.scale.set(cs, 1, cs);
        }
      } else if (e.kind === 'microwave') {
        const isActive = !e.used && (e.chargesRemaining ?? 1) > 0;
        const turntable = mesh.userData.turntable as THREE.Object3D | undefined;
        const ledMat = mesh.userData.ledMat as THREE.MeshStandardMaterial | undefined;
        const windowMat = mesh.userData.windowMat as THREE.MeshStandardMaterial | undefined;
        const displayMat = mesh.userData.displayMat as THREE.MeshStandardMaterial | undefined;
        const relicMat = mesh.userData.relicMat as THREE.MeshStandardMaterial | undefined;
        const relicCore = mesh.userData.relicCore as THREE.Object3D | undefined;
        const beam = mesh.userData.beam as THREE.Mesh | undefined;
        const ring = mesh.userData.ring as THREE.Mesh | undefined;
        const pulse = 0.5 + 0.5 * Math.sin(time * 4.4 + e.pulsePhase);

        if (turntable && isActive) {
          turntable.rotation.y = time * 2.5 + e.pulsePhase;
        }
        if (windowMat) {
          if (isActive) {
            windowMat.color.setHex(0x4bf0ff);
            windowMat.emissive.setHex(0x26d8f5);
            windowMat.emissiveIntensity = 0.78 + pulse * 0.45;
            windowMat.opacity = 0.36 + pulse * 0.1;
          } else {
            windowMat.color.setHex(0x293b42);
            windowMat.emissive.setHex(0x0b161a);
            windowMat.emissiveIntensity = 0.05;
            windowMat.opacity = 0.28;
          }
        }
        if (ledMat) {
          if (isActive) {
            const ledPulse = 0.5 + 0.5 * Math.sin(time * 6.5 + e.pulsePhase);
            ledMat.color.setHex(0x45ffae);
            ledMat.emissive.setHex(0x2eff9a);
            ledMat.emissiveIntensity = 1.25 + ledPulse * 0.95;
          } else {
            ledMat.color.setHex(0x4a2a2e);
            ledMat.emissive.setHex(0x240c0f);
            ledMat.emissiveIntensity = 0.08;
          }
        }
        if (displayMat) {
          displayMat.emissiveIntensity = isActive ? 1.05 + pulse * 0.4 : 0.06;
        }
        if (relicMat) {
          relicMat.emissiveIntensity = isActive ? 1.15 + pulse * 0.65 : 0.08;
        }
        if (relicCore) {
          relicCore.visible = isActive;
          if (isActive) {
            relicCore.rotation.y = -time * 3.8;
            relicCore.scale.setScalar(0.92 + pulse * 0.18);
          }
        }
        if (beam) {
          beam.visible = isActive;
          if (isActive) {
            (beam.material as THREE.MeshBasicMaterial).opacity = 0.12 + pulse * 0.08;
          }
        }
        if (ring) {
          ring.visible = isActive;
          if (isActive) {
            (ring.material as THREE.MeshBasicMaterial).opacity = 0.24 + pulse * 0.16;
          }
        }
      } else if (e.kind === 'shady_guy') {
        const body = mesh.userData.body as THREE.Object3D | undefined;
        const eyes = mesh.userData.eyes as THREE.Object3D | undefined;
        const eyeMat = mesh.userData.eyeMat as THREE.MeshStandardMaterial | undefined;
        const lantern = mesh.userData.lantern as THREE.Object3D | undefined;
        const lanternCoreMat = mesh.userData.lanternCoreMat as THREE.MeshStandardMaterial | undefined;
        const lanternGlow = mesh.userData.lanternGlow as THREE.Object3D | undefined;
        const ring = mesh.userData.ring as THREE.Group | undefined;
        const ringOuterMat = mesh.userData.ringOuterMat as THREE.MeshBasicMaterial | undefined;
        const ringInnerMat = mesh.userData.ringInnerMat as THREE.MeshBasicMaterial | undefined;

        if (body) {
          const breathWave = Math.sin(time * 2.1 + e.pulsePhase);
          body.position.y = breathWave * 0.06;
          body.scale.set(1, 1 + breathWave * 0.02, 1);
        }
        if (eyes) {
          const blinkCycle = posMod(time * 0.24 + e.pulsePhase * 0.31, 1);
          if (blinkCycle > 0.94) {
            const b = Math.sin(((blinkCycle - 0.94) / 0.06) * Math.PI);
            eyes.scale.y = Math.max(0.08, 1 - b * 0.92);
          } else {
            eyes.scale.y = 1;
          }
        }
        if (eyeMat) {
          eyeMat.emissiveIntensity = 1.65 + Math.sin(time * 4.8 + e.pulsePhase) * 0.5;
        }
        if (lantern) {
          lantern.rotation.z =
            Math.sin(time * 2.3 + e.pulsePhase) * 0.17 + Math.sin(time * 4.6 + e.pulsePhase) * 0.03;
          lantern.rotation.x = Math.cos(time * 1.85 + e.pulsePhase * 1.3) * 0.09;
        }
        if (lanternCoreMat) {
          lanternCoreMat.emissiveIntensity = 1.6 + Math.sin(time * 5.4 + e.pulsePhase) * 0.45;
        }
        if (lanternGlow) {
          lanternGlow.scale.setScalar(0.94 + Math.sin(time * 5.4 + e.pulsePhase) * 0.14);
        }
        if (ring) {
          ring.rotation.y = time * 1.15 + e.pulsePhase;
          const innerSwirl = ring.userData.innerSwirl as THREE.Object3D | undefined;
          if (innerSwirl) {
            innerSwirl.rotation.y = -time * 2.2;
          }
        }
        if (ringOuterMat) {
          ringOuterMat.opacity = (e.used ? 0.24 : 0.48) + Math.sin(time * 3.2 + e.pulsePhase) * 0.1;
        }
        if (ringInnerMat) {
          ringInnerMat.opacity = (e.used ? 0.28 : 0.6) + Math.cos(time * 3.8 + e.pulsePhase) * 0.12;
        }
      } else if (e.kind === 'moai') {
        const isActive = !e.used;
        const halo = mesh.userData.halo as THREE.Object3D | undefined;
        const haloBaseY = (mesh.userData.haloBaseY as number | undefined) ?? 3.86;
        const eyeAmberMat = mesh.userData.eyeAmberMat as THREE.MeshStandardMaterial | undefined;
        const eyeCyanMat = mesh.userData.eyeCyanMat as THREE.MeshStandardMaterial | undefined;
        const runeGoldMat = mesh.userData.runeGoldMat as THREE.MeshStandardMaterial | undefined;
        const beam = mesh.userData.beam as THREE.Mesh | undefined;
        const groundRing = mesh.userData.groundRing as THREE.Mesh | undefined;
        const pulse = 0.5 + 0.5 * Math.sin(time * 3.4 + e.pulsePhase);

        if (halo) {
          halo.visible = isActive;
          if (isActive) {
            halo.position.y = haloBaseY + Math.sin(time * 2.2 + e.pulsePhase) * 0.22;
            halo.rotation.y = time * 1.05 + e.pulsePhase;
            halo.rotation.z = Math.sin(time * 1.4 + e.pulsePhase) * 0.08;
          }
        }
        if (eyeAmberMat) {
          if (isActive) {
            eyeAmberMat.color.setHex(0xffb536);
            eyeAmberMat.emissive.setHex(0xff9b1a);
            eyeAmberMat.emissiveIntensity = 1.25 + pulse * 0.85;
          } else {
            eyeAmberMat.color.setHex(0x434846);
            eyeAmberMat.emissive.setHex(0x141817);
            eyeAmberMat.emissiveIntensity = 0.05;
          }
        }
        if (eyeCyanMat) {
          if (isActive) {
            eyeCyanMat.color.setHex(0x4df5ff);
            eyeCyanMat.emissive.setHex(0x2ee8ff);
            eyeCyanMat.emissiveIntensity = 1.55 + (1 - pulse) * 0.85;
          } else {
            eyeCyanMat.color.setHex(0x3a4446);
            eyeCyanMat.emissive.setHex(0x10181a);
            eyeCyanMat.emissiveIntensity = 0.05;
          }
        }
        if (runeGoldMat) {
          runeGoldMat.emissiveIntensity = isActive ? 0.45 + pulse * 0.45 : 0.05;
        }
        if (beam) {
          beam.visible = isActive;
          if (isActive) {
            (beam.material as THREE.MeshBasicMaterial).opacity = 0.13 + pulse * 0.07;
          }
        }
        if (groundRing) {
          groundRing.visible = isActive;
          if (isActive) {
            (groundRing.material as THREE.MeshBasicMaterial).opacity = 0.24 + pulse * 0.14;
          }
        }
      }
    }

    // Remove stale meshes if stage swapped or entity pruned
    for (const [id, mesh] of this.interactableMeshes) {
      if (!aliveIds.has(id)) {
        this.interactablesGroup.remove(mesh);
        disposeObjectTree(mesh);
        this.interactableMeshes.delete(id);
      }
    }
  }

  updateBoss(boss: BossState | null, time: number): void {
    if (!boss || !boss.alive) {
      if (this.bossRig) {
        this.bossRig.group.visible = false;
      }
      this.prevBossTelegraphCount = 0;
      this.bossSlamRecoil = 0;
      return;
    }

    if (this.activeBossId !== boss.id || !this.bossRig) {
      if (this.bossRig) {
        this.scene.remove(this.bossRig.group);
        disposeObjectTree(this.bossRig.group);
      }
      this.activeBossId = boss.id;
      this.bossRig = createBossMesh(boss.id);
      this.prevBossTelegraphCount = 0;
      this.bossSlamRecoil = 0;
      this.lastBossAnimTime = time;
      this.scene.add(this.bossRig.group);
    }

    const bossDt =
      time < this.lastBossAnimTime
        ? 0
        : Math.min(0.1, Math.max(0, time - this.lastBossAnimTime));
    this.lastBossAnimTime = time;

    const rig = this.bossRig;
    rig.group.visible = true;
    rig.group.position.set(boss.pos.x, boss.pos.y, boss.pos.z);
    rig.group.rotation.y = boss.yaw;

    const isPhase2 = boss.phase === 2;
    const isNamelessOne = boss.id === 'pharaoh_bonecrusher';
    const isWretchedWraith = boss.id === 'frost_warden';
    const horizSpeed = Math.hypot(boss.vel.x, boss.vel.z);
    const moveFactor = THREE.MathUtils.clamp(horizSpeed / 8, 0, 1.35);
    const isCharging = boss.chargeTimer > 0;

    // Track telegraph wind-up peak progress & slam/cast follow-through recoil
    const telegraphCount = boss.activeTelegraphs.length;
    if (this.prevBossTelegraphCount > 0 && telegraphCount === 0) {
      this.bossSlamRecoil = 1.0;
    }
    this.prevBossTelegraphCount = telegraphCount;
    if (this.bossSlamRecoil > 0 && bossDt > 0) {
      this.bossSlamRecoil = Math.max(0, this.bossSlamRecoil - bossDt * 2.8);
    }

    let windupProg = 0;
    for (let i = 0; i < telegraphCount; i++) {
      const t = boss.activeTelegraphs[i];
      const p = t.duration > 0 ? THREE.MathUtils.clamp(t.elapsed / t.duration, 0, 1) : 1;
      if (p > windupProg) windupProg = p;
    }
    const recoil = this.bossSlamRecoil;
    const recoilSq = recoil * recoil;

    if (isWretchedWraith) {
      // === THE WRETCHED WRAITH: sinister float + wide arm-spread frost-nova windups ===
      const hoverSpeed = isPhase2 ? 3.5 : 2.35;
      const hoverY =
        0.56 +
        Math.sin(time * hoverSpeed + boss.animPhase) * (isPhase2 ? 0.36 : 0.28) +
        windupProg * 0.62 -
        recoilSq * 0.36;
      rig.body.position.y = hoverY;
      rig.body.rotation.z =
        Math.sin(time * (isPhase2 ? 2.5 : 1.65) + boss.animPhase) * (isPhase2 ? 0.14 : 0.08);
      rig.body.rotation.x =
        -windupProg * 0.26 + recoilSq * 0.32 + (isCharging ? 0.26 : 0.06 * moveFactor);

      const scaleY = 1 + windupProg * 0.09 - recoilSq * 0.12;
      const scaleXZ = 1 / Math.sqrt(Math.max(0.7, scaleY));
      rig.body.scale.set(scaleXZ, scaleY, scaleXZ);

      // Wide arm-spread frost-nova windup!
      const tremor = telegraphCount > 0 ? Math.sin(time * 32) * 0.06 * windupProg : 0;
      if (rig.leftArm) {
        if (telegraphCount > 0) {
          rig.leftArm.rotation.z = -0.3 - windupProg * 1.15 + tremor;
          rig.leftArm.rotation.x = -0.35 - windupProg * 0.72;
        } else if (recoil > 0.01) {
          rig.leftArm.rotation.z = THREE.MathUtils.lerp(-0.15, 0.35, recoilSq);
          rig.leftArm.rotation.x = THREE.MathUtils.lerp(-0.2, -1.15, recoilSq);
        } else {
          rig.leftArm.rotation.z = -0.18 - Math.sin(time * 2.4) * 0.12;
          rig.leftArm.rotation.x = -0.22 + Math.cos(time * 2.2) * 0.14;
        }
      }
      if (telegraphCount > 0) {
        rig.weaponPivot.rotation.z = 0.3 + windupProg * 1.15 - tremor;
        rig.weaponPivot.rotation.x = -0.42 - windupProg * 0.85;
      } else if (recoil > 0.01) {
        rig.weaponPivot.rotation.z = THREE.MathUtils.lerp(0.15, -0.32, recoilSq);
        rig.weaponPivot.rotation.x = THREE.MathUtils.lerp(-0.1, 0.65, recoilSq);
      } else {
        rig.weaponPivot.rotation.z = 0.16 + Math.sin(time * 2.4) * 0.1;
        rig.weaponPivot.rotation.x = Math.sin(time * (isPhase2 ? 4.0 : 2.3)) * 0.15;
      }

      if (rig.cape) {
        rig.cape.rotation.x =
          0.18 +
          0.26 * moveFactor +
          windupProg * 0.38 +
          Math.sin(time * (isPhase2 ? 8.8 : 4.8)) * 0.14 +
          recoilSq * 0.28;
      }
    } else if (isNamelessOne) {
      // === THE NAMELESS ONE: hovering glide + sweeping Staff of the Nameless One casts ===
      const hoverSpeed = isPhase2 ? 3.8 : 2.6;
      const hoverY =
        0.54 +
        Math.sin(time * hoverSpeed + boss.animPhase) * (isPhase2 ? 0.34 : 0.26) +
        windupProg * 0.48 -
        recoilSq * 0.36;
      rig.body.position.y = hoverY;
      rig.body.rotation.z =
        Math.sin(time * (isPhase2 ? 2.4 : 1.6) + boss.animPhase) * (isPhase2 ? 0.12 : 0.08);
      rig.body.rotation.x =
        -windupProg * 0.22 + recoilSq * 0.26 + (isCharging ? 0.24 : Math.cos(time * 1.9) * 0.05);

      const scaleY = 1 + windupProg * 0.08 - recoilSq * 0.11;
      const scaleXZ = 1 / Math.sqrt(Math.max(0.7, scaleY));
      rig.body.scale.set(scaleXZ, scaleY, scaleXZ);

      if (rig.leftArm) {
        rig.leftArm.rotation.x =
          -0.28 - windupProg * 1.15 + recoilSq * 0.48 + Math.sin(time * 2.5) * 0.1;
        rig.leftArm.rotation.z = -0.15 - windupProg * 0.45;
      }

      // Sweeping staff cast arc
      if (telegraphCount > 0) {
        const sweep = Math.sin(windupProg * Math.PI);
        rig.weaponPivot.rotation.x = -0.55 - windupProg * 1.05;
        rig.weaponPivot.rotation.y = -0.45 + sweep * 0.85;
        rig.weaponPivot.rotation.z = 0.2 + Math.sin(time * 24) * 0.07 * windupProg;
      } else if (recoil > 0.01) {
        rig.weaponPivot.rotation.x = THREE.MathUtils.lerp(0, 0.72, recoilSq);
        rig.weaponPivot.rotation.y = THREE.MathUtils.lerp(0, 0.65, recoilSq);
        rig.weaponPivot.rotation.z = 0;
      } else {
        rig.weaponPivot.rotation.x = Math.sin(time * (isPhase2 ? 4.2 : 2.5)) * 0.14;
        rig.weaponPivot.rotation.y = Math.cos(time * 1.8) * 0.12;
        rig.weaponPivot.rotation.z = 0;
      }

      if (rig.cape) {
        rig.cape.rotation.x =
          0.18 +
          0.26 * moveFactor +
          windupProg * 0.34 +
          Math.sin(time * (isPhase2 ? 8.8 : 4.8)) * 0.14 +
          recoilSq * 0.28;
      }
    } else {
      // === REDSTONE MONSTROSITY (king_bonk): lumbering heavy stomp + dramatic double-arm overhead slam ===
      const strideRate = isCharging ? 9.6 : isPhase2 ? 5.2 : 3.9;
      const stridePhase = time * strideRate + boss.animPhase;
      const stompSin = Math.sin(stridePhase);
      const stompLift = Math.abs(stompSin) * (0.24 * moveFactor + 0.06);
      const breath = Math.sin(time * 2.6) * 0.045;

      rig.body.position.y = stompLift + breath + windupProg * 0.28 - recoilSq * 0.32;
      rig.body.rotation.z = stompSin * (0.11 * moveFactor + (isCharging ? 0.06 : 0));
      rig.body.rotation.x =
        (isCharging ? 0.34 : 0.1 * moveFactor) - windupProg * 0.32 + recoilSq * 0.38;

      const stompImpact = (1 - Math.abs(stompSin)) * 0.055 * moveFactor;
      const scaleY = 1 - stompImpact + windupProg * 0.08 - recoilSq * 0.18;
      const scaleXZ = 1 / Math.sqrt(Math.max(0.65, scaleY));
      rig.body.scale.set(scaleXZ, scaleY, scaleXZ);

      if (rig.leftLeg && rig.rightLeg) {
        const legSwing = stompSin * (0.58 * moveFactor + (isCharging ? 0.25 : 0));
        rig.leftLeg.rotation.x = legSwing;
        rig.rightLeg.rotation.x = -legSwing;
      }

      // Dramatic DOUBLE-ARM overhead slam windup & twin-fist smash recoil!
      if (telegraphCount > 0) {
        const tremor = Math.sin(time * 36) * 0.075 * windupProg;
        const overheadX = -0.75 - windupProg * 1.95 + tremor;
        const flareZ = 0.22 * windupProg;
        rig.weaponPivot.rotation.x = overheadX;
        rig.weaponPivot.rotation.z = flareZ;
        if (rig.leftArm) {
          rig.leftArm.rotation.x = overheadX;
          rig.leftArm.rotation.z = -flareZ;
        }
      } else if (recoil > 0.01) {
        const smashX = THREE.MathUtils.lerp(0, -0.95, recoilSq);
        rig.weaponPivot.rotation.x = smashX;
        rig.weaponPivot.rotation.z = 0;
        if (rig.leftArm) {
          rig.leftArm.rotation.x = smashX;
          rig.leftArm.rotation.z = 0;
        }
      } else if (isCharging) {
        rig.weaponPivot.rotation.x = -0.65 + Math.sin(time * 14) * 0.22;
        rig.weaponPivot.rotation.z = 0.14;
        if (rig.leftArm) {
          rig.leftArm.rotation.x = -0.65 - Math.sin(time * 14) * 0.22;
          rig.leftArm.rotation.z = -0.14;
        }
      } else {
        const armSwing = stompSin * 0.42 * moveFactor;
        rig.weaponPivot.rotation.x = -0.18 + armSwing;
        rig.weaponPivot.rotation.z = 0.08;
        if (rig.leftArm) {
          rig.leftArm.rotation.x = -0.18 - armSwing;
          rig.leftArm.rotation.z = -0.08;
        }
      }
    }

    if (rig.head) {
      rig.head.rotation.x = -windupProg * 0.28 + recoilSq * 0.24 + Math.sin(time * 3.1) * 0.04;
      rig.head.rotation.z =
        Math.sin(time * (isPhase2 ? 12 : 4)) * (windupProg * 0.08 + (isPhase2 ? 0.03 : 0));
    }

    // Orbiting blocky rune / packed-ice halo
    if (rig.halo) {
      const haloSpeed = isWretchedWraith ? (isPhase2 ? 4.4 : 1.35) : isPhase2 ? 3.8 : 1.15;
      rig.halo.rotation.z = time * (haloSpeed + windupProg * 2.4);
      rig.halo.rotation.y = Math.sin(time * (isPhase2 ? 2.6 : 1.4)) * (isPhase2 ? 0.42 : 0.28);
      rig.halo.rotation.x = Math.cos(time * 1.9) * (isPhase2 ? 0.22 : 0.1);
      const haloScale = isPhase2
        ? 1.07 + Math.sin(time * 8.5) * 0.09 + windupProg * 0.12
        : 1.0 + windupProg * 0.08;
      rig.halo.scale.setScalar(haloScale);
      const innerRing = rig.halo.userData.innerRing as THREE.Object3D | undefined;
      if (innerRing) {
        innerRing.rotation.z = -time * (isPhase2 ? 6.8 : 2.3);
        innerRing.rotation.y = time * 1.5;
      }
    }

    // Glowing furnace chest core (Redstone Monstrosity) / Orb of Dominance shard (Wretched Wraith)
    if (rig.chestCore) {
      if (isWretchedWraith) {
        rig.chestCore.rotation.z = time * (isPhase2 ? 4.6 : 2.0);
      }
      const corePulse = 1 + Math.sin(time * (isPhase2 ? 11 : 6.0)) * 0.12 + windupProg * 0.24;
      rig.chestCore.scale.setScalar(corePulse);
    }

    if (rig.orbShard) {
      rig.orbShard.rotation.y = time * (isPhase2 ? 5.2 : 2.6);
      const s = 1 + Math.sin(time * 8.5) * 0.12 + windupProg * 0.22;
      rig.orbShard.scale.setScalar(s);
    }

    if (rig.staffOrb) {
      rig.staffOrb.rotation.y = time * (isPhase2 ? 5.5 : 2.6);
      rig.staffOrb.rotation.x = time * 1.8;
      const os = 1 + Math.sin(time * 12) * 0.12 + windupProg * 0.3 + (isPhase2 ? 0.15 : 0);
      rig.staffOrb.scale.setScalar(os);
    }

    // Glowing Phase-2 enraged voxel aura
    if (rig.enrageAura) {
      rig.enrageAura.visible = isPhase2;
      if (isPhase2) {
        const pulse = 0.5 + 0.5 * Math.sin(time * 7.5);
        const auraScale = 1.0 + pulse * 0.14 + windupProg * 0.16;
        rig.enrageAura.scale.set(auraScale, 1 + pulse * 0.18, auraScale);
        const flameGroup = rig.enrageAura.userData.flameGroup as THREE.Group | undefined;
        if (flameGroup) {
          flameGroup.rotation.y = time * 2.8;
          for (let i = 0; i < flameGroup.children.length; i++) {
            const shard = flameGroup.children[i];
            const sy = 0.78 + 0.45 * (0.5 + 0.5 * Math.sin(time * 9.5 + i * 1.1));
            shard.scale.set(1, sy, 1);
          }
        }
        const torus = rig.enrageAura.userData.energyTorus as THREE.Object3D | undefined;
        if (torus) {
          torus.rotation.z = -time * 3.4;
          torus.position.y = 0.46 + Math.sin(time * 6.5) * 0.22;
        }
        if (rig.enrageAuraMats) {
          if (rig.enrageAuraMats[0]) rig.enrageAuraMats[0].opacity = 0.42 + pulse * 0.34;
          if (rig.enrageAuraMats[1]) rig.enrageAuraMats[1].opacity = 0.32 + pulse * 0.32;
        }
      }
    }

    // Hit-flash HDR white + Phase-2 enraged emissive pulse (supports 6-face material arrays too!)
    const flash = boss.hitFlashTimer > 0;
    const enragePulse = isPhase2 ? 0.34 + 0.44 * (0.5 + 0.5 * Math.sin(time * 7.5)) : 0;
    const enrageHex = isWretchedWraith ? 0xa84dff : isNamelessOne ? 0x24ff78 : 0xff3414;

    forEachStandardMaterial(rig.body, (mat) => {
      if (mat.userData.__bossBaseEmissive === undefined) {
        mat.userData.__bossBaseEmissive = mat.emissive.getHex();
        mat.userData.__bossBaseEmissiveInt = mat.emissiveIntensity;
      }
      const baseHex = mat.userData.__bossBaseEmissive as number;
      const baseInt = mat.userData.__bossBaseEmissiveInt as number;

      if (flash) {
        mat.emissive.setHex(0xffffff);
        mat.emissiveIntensity = 2.1;
      } else if (isPhase2) {
        this._scratchColor.setHex(baseHex);
        this._scratchColorB.setHex(enrageHex);
        this._scratchColor.lerp(this._scratchColorB, baseInt > 0.5 ? 0.45 : 0.85);
        mat.emissive.copy(this._scratchColor);
        mat.emissiveIntensity =
          Math.max(baseInt, enragePulse) + (baseInt > 0.5 ? enragePulse * 0.7 : 0);
      } else {
        mat.emissive.setHex(baseHex);
        mat.emissiveIntensity = baseInt;
      }
    });
  }

  addCameraShake(amount: number): void {
    this.cameraShake = Math.min(1.6, this.cameraShake + Math.max(0, amount));
  }

  updateCamera(player: PlayerState, terrain: TerrainLike, dt: number): void {
    const safeDt = Math.min(0.1, Math.max(0, dt));

    if (this.menuShowcase !== null) {
      const targetDist = this.menuShowcase.panelOpen ? MENU_DIST_OPEN : MENU_DIST_CLOSED;
      const targetShift = this.menuShowcase.panelOpen ? MENU_SHIFT_OPEN : MENU_SHIFT_CLOSED;
      const targetFov = MENU_FOV;

      if (dt === 0) {
        this.menuCamDist = targetDist;
        this.menuLateralShift = targetShift;
        this.menuFov = targetFov;
      } else {
        const k = 1 - Math.exp(-7 * safeDt);
        this.menuCamDist = THREE.MathUtils.lerp(this.menuCamDist, targetDist, k);
        this.menuLateralShift = THREE.MathUtils.lerp(this.menuLateralShift, targetShift, k);
        this.menuFov = THREE.MathUtils.lerp(this.menuFov, targetFov, k);
      }

      // Gentle breathing orbit angle keeping camera in front (+Z) hemisphere
      const camAngle = Math.sin(this.lastPlayerAnimTime * 0.25) * 0.16;
      const rightX = Math.cos(camAngle);
      const rightZ = -Math.sin(camAngle);

      const shiftX = rightX * this.menuLateralShift;
      const shiftZ = rightZ * this.menuLateralShift;

      const lookX = player.pos.x - shiftX;
      const lookY = player.pos.y + 1.25;
      const lookZ = player.pos.z - shiftZ;

      const camX = player.pos.x + Math.sin(camAngle) * this.menuCamDist - shiftX;
      const camZ = player.pos.z + Math.cos(camAngle) * this.menuCamDist - shiftZ;
      const groundY = terrain.sampleHeight(camX, camZ);
      const camY = Math.max(groundY + 1.0, player.pos.y + 1.85);

      this.camera.fov = this.menuFov;
      this.camera.updateProjectionMatrix();
      this.camera.position.set(camX, camY, camZ);
      this._lookTarget.set(lookX, lookY, lookZ);
      this.camera.lookAt(this._lookTarget);
      this.camera.updateMatrixWorld();

      this.menuLastCamPos.set(camX, camY, camZ);
      this.menuLastLookTarget.set(lookX, lookY, lookZ);
      this.menuLastFov = this.menuFov;
      return;
    }

    // Smooth speed-based FOV kick (68° → 84°)
    const speedRatio = THREE.MathUtils.clamp((player.horizontalSpeed - 10) / 22, 0, 1);
    const gameplayFov = THREE.MathUtils.lerp(BASE_FOV, MAX_FOV, speedRatio);
    let nextFov = THREE.MathUtils.lerp(this.camera.fov, gameplayFov, Math.min(1, safeDt * 7));

    // Spring-arm camera behind player using Three.js yaw/pitch convention
    const pitch = THREE.MathUtils.clamp(player.pitch, -0.15, 0.95);
    const cosPitch = Math.cos(pitch);
    const sinPitch = Math.sin(pitch);

    const targetX = player.pos.x;
    const targetY = player.pos.y + 1.9;
    const targetZ = player.pos.z;

    let camX = targetX + Math.sin(player.yaw) * cosPitch * CAMERA_DISTANCE;
    let camZ = targetZ + Math.cos(player.yaw) * cosPitch * CAMERA_DISTANCE;
    let camY = targetY + sinPitch * CAMERA_DISTANCE + 1.0;

    // Gentle arena rim pull-in so camera never clips outside the canyon bowl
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

    // Decaying camera shake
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
    let finalLookX = targetX;
    let finalLookY = targetY;
    let finalLookZ = targetZ;

    // Smoothly swoop out of the Start Menu showcase pose into gameplay camera over 0.45s
    if (this.menuExitBlend > 0) {
      if (dt === 0) {
        this.menuExitBlend = 0;
      } else {
        this.menuExitBlend = Math.max(0, this.menuExitBlend - safeDt / MENU_EXIT_DURATION);
        const t = this.menuExitBlend;
        const ease = t * t * (3 - 2 * t);
        finalCamX = THREE.MathUtils.lerp(finalCamX, this.menuLastCamPos.x, ease);
        finalCamY = THREE.MathUtils.lerp(finalCamY, this.menuLastCamPos.y, ease);
        finalCamZ = THREE.MathUtils.lerp(finalCamZ, this.menuLastCamPos.z, ease);
        finalLookX = THREE.MathUtils.lerp(finalLookX, this.menuLastLookTarget.x, ease);
        finalLookY = THREE.MathUtils.lerp(finalLookY, this.menuLastLookTarget.y, ease);
        finalLookZ = THREE.MathUtils.lerp(finalLookZ, this.menuLastLookTarget.z, ease);
        nextFov = THREE.MathUtils.lerp(gameplayFov, this.menuLastFov, ease);
      }
    }

    this.camera.fov = nextFov;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(finalCamX, finalCamY, finalCamZ);
    this._lookTarget.set(finalLookX, finalLookY, finalLookZ);
    this.camera.lookAt(this._lookTarget);
    this.camera.updateMatrixWorld();
  }

  setRetroPixelMode(enabled: boolean): void {
    this.retroPixelMode = enabled;
    this.canvas.classList.toggle('pixelated', enabled);
    this.resize();
  }

  projectToScreen(worldPos: Vec3, out: ScreenProjection): ScreenProjection {
    this._projVec.set(worldPos.x, worldPos.y, worldPos.z);
    this._projVec.project(this.camera);

    const x = (this._projVec.x * 0.5 + 0.5) * this.viewportWidth;
    const y = (-this._projVec.y * 0.5 + 0.5) * this.viewportHeight;
    const visible =
      this._projVec.z >= -1 &&
      this._projVec.z <= 1 &&
      x >= -96 &&
      x <= this.viewportWidth + 96 &&
      y >= -96 &&
      y <= this.viewportHeight + 96;

    out.x = x;
    out.y = y;
    out.visible = visible;
    return out;
  }

  render(): void {
    this.renderer.render(this.scene, this.camera);
  }

  resize(): void {
    const parent = this.canvas.parentElement;
    const w = Math.max(1, parent?.clientWidth || window.innerWidth || 1280);
    const h = Math.max(1, parent?.clientHeight || window.innerHeight || 720);
    this.viewportWidth = w;
    this.viewportHeight = h;

    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();

    if (this.retroPixelMode) {
      this.renderer.setPixelRatio(1);
      this.renderer.setSize(
        Math.max(160, Math.round(w * RETRO_SCALE)),
        Math.max(90, Math.round(h * RETRO_SCALE)),
        false,
      );
    } else {
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      this.renderer.setSize(w, h, false);
    }
  }

  getInstancedPools(): InstancedPools {
    return this.instancedPools;
  }

  getVfxSystem(): VfxSystem {
    return this.vfxSystem;
  }

  dispose(): void {
    if (this.terrainMesh) {
      this.stageGroup.remove(this.terrainMesh);
      disposeObjectTree(this.terrainMesh);
      this.terrainMesh = null;
    }
    if (this.propsGroup) {
      this.stageGroup.remove(this.propsGroup);
      disposeObjectTree(this.propsGroup);
      this.propsGroup = null;
    }
    for (const mesh of this.interactableMeshes.values()) {
      this.interactablesGroup.remove(mesh);
      disposeObjectTree(mesh);
    }
    this.interactableMeshes.clear();

    if (this.playerRig) {
      this.scene.remove(this.playerRig.group);
      disposeObjectTree(this.playerRig.group);
      this.playerRig = null;
    }
    if (this.bossRig) {
      this.scene.remove(this.bossRig.group);
      disposeObjectTree(this.bossRig.group);
      this.bossRig = null;
    }

    this.terrain = null;
    this.scene.remove(this.menuPedestalGroup);
    disposeObjectTree(this.menuPedestalGroup);
    this.menuPedestalSpinGroup = null;
    this.menuPedestalRuneMats = [];
    this.menuPedestalGlowMat = null;
    this.menuPedestalOuterGlowMat = null;
    this.menuPedestalCornerGems = [];
    disposeObjectTree(this.skyDome);
    disposeObjectTree(this.sunGroup);
    disposeObjectTree(this.cloudGroup);
    disposeObjectTree(this.godRaysGroup);
    disposeObjectTree(this.motesMesh);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost, false);
    this.instancedPools.dispose();
    this.vfxSystem.dispose();
    disposeVoxelTextures();
    this.renderer.dispose();
  }
}
