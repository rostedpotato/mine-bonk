import type {
  BiomeConfig,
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
import type { TerrainLike } from './MeshFactory';

export type { TerrainLike } from './MeshFactory';

export interface ScreenProjection {
  x: number;
  y: number;
  visible: boolean;
}

export interface MenuShowcaseState {
  heroYawOffset: number;
  panelOpen: boolean;
  emotePulse: number;
}

export interface RendererInstancedPoolsLike {
  syncEnemies(enemies: readonly EnemyEntity[], time?: number): void;
  syncPickups(pickups: readonly PickupEntity[], time: number): void;
  syncProjectiles(projectiles: readonly ProjectileEntity[], time: number): void;
  syncOrbitBlades(positions: readonly Vec3[], time: number): void;
  clear(): void;
  dispose(): void;
}

export interface RendererVfxLike {
  spawnEvents(events: readonly VfxEvent[]): void;
  syncHazards(hazards: readonly HazardZone[], time: number): void;
  updateHolyAura(pos: Vec3, radius: number, active: boolean, time: number): void;
  update(dt: number): void;
  clear(): void;
  dispose(): void;
}

/**
 * Shared contract implemented by both ThreeRenderer (WebGL2) and
 * FallbackRenderer (pure software 3D Canvas2D) so Mega Bonk stays
 * fully playable when WebGL2 is unavailable or blocked.
 */
export interface GameRenderer {
  readonly mode: 'webgl' | 'canvas2d';
  readonly canvas: HTMLCanvasElement;
  loadStage(
    terrain: TerrainLike,
    biome: BiomeConfig,
    seed: number,
    interactables: readonly InteractableEntity[],
  ): void;
  setCharacter(characterId: CharacterId): void;
  updatePlayer(player: PlayerState, time: number, dt: number): void;
  updateInteractables(interactables: readonly InteractableEntity[], time: number): void;
  updateBoss(boss: BossState | null, time: number): void;
  updateCamera(player: PlayerState, terrain: TerrainLike, dt: number): void;
  setMenuShowcase(state: MenuShowcaseState | null): void;
  addCameraShake(amount: number): void;
  setRetroPixelMode(enabled: boolean): void;
  projectToScreen(worldPos: Vec3, out: ScreenProjection): ScreenProjection;
  render(): void;
  resize(): void;
  getInstancedPools(): RendererInstancedPoolsLike;
  getVfxSystem(): RendererVfxLike;
  dispose(): void;
}
