import type { RNG } from '../core/RNG';
import {
  createEmptyFrameEvents,
  type BossId,
  type FrameEvents,
  type InteractableEntity,
  type InteractableKind,
  type PlayerState,
  type ShrineType,
  type Vec3,
} from '../types';
import type { Terrain } from './Terrain';

export interface InteractablePrompt {
  entity: InteractableEntity;
  label: string;
  keyHint: string;
  distance: number;
}

export interface InteractCallbacks {
  onPotBroken?: (pot: InteractableEntity) => void;
  onTriggerMagnet?: (shrine: InteractableEntity) => void;
  onShrineCharged?: (shrine: InteractableEntity) => void;
}

export interface InteractResult {
  success: boolean;
  kind: InteractableKind | null;
  shrineType?: ShrineType;
  triggerMagnet: boolean;
  silverAwarded: number;
  summonBoss: BossId | null;
  stageCleared: boolean;
  insufficientGold?: boolean;
  requiredGold?: number;
  goldSpent?: number;
  openMicrowaveId?: number | null;
  openMerchantId?: number | null;
  openMoaiId?: number | null;
  events: FrameEvents;
}

export interface InteractableUpdateResult {
  brokenPots: InteractableEntity[];
  chargedShrines: InteractableEntity[];
  nearestPrompt: InteractablePrompt | null;
}

export const POT_COUNT = 40;
export const CHEST_COUNT = 10;
export const SHRINE_COUNT = 6;
export const MICROWAVE_COUNT = 2;
export const SHADY_GUY_COUNT = 2;
export const MOAI_COUNT = 2;
export const MICROWAVE_MAX_USES = 3;
export const CHEST_BASE_GOLD_COST = 30;
export const CHEST_STEP_GOLD_COST = 20;
export const CHARGE_SHRINE_DURATION = 3.0;
export const EARLY_BOSS_SILVER_BONUS = 50;
export const POT_BUMP_SPEED_THRESHOLD = 12.0;

/**
 * Computes the escalating Gold cost to open the next Treasure Chest in the current run.
 */
export function getChestGoldCost(chestsOpened: number): number {
  const count = Number.isFinite(chestsOpened) ? Math.max(0, Math.floor(chestsOpened)) : 0;
  return CHEST_BASE_GOLD_COST + count * CHEST_STEP_GOLD_COST;
}

interface PlacedPoint {
  x: number;
  z: number;
  minClearance: number;
}

/**
 * Procedural POI generator and runtime interactable manager (Pots, Chests, Shrines, Boss Portal).
 * Zero Three.js imports so it runs identically in browser and Node tests.
 */
export class Interactables {
  private readonly entities: InteractableEntity[] = [];
  private nextEntityId = 1;
  private bossId: BossId = 'king_bonk';
  private bossSummoned = false;
  private exitPortalReady = false;

  constructor(terrain?: Terrain, rng?: RNG) {
    if (terrain && rng) {
      this.generate(terrain, rng);
    }
  }

  /**
   * Procedurally populates the stage with 1 Boss Portal, 6 Shrines (2 charge, 2 greed, 2 magnet),
   * 2 Microwaves, 2 Shady Guys, 2 Moai Shrines, 10 Treasure Chests, and 40 Breakable Blue Pots.
   * Registers flat pads for Boss Portal, Shrines, Microwaves, Shady Guys, and Moai Shrines before
   * sampling final Y elevations.
   */
  generate(terrain: Terrain, rng: RNG): InteractableEntity[] {
    this.entities.length = 0;
    this.nextEntityId = 1;
    this.bossId = terrain.biome.bossId;
    this.bossSummoned = false;
    this.exitPortalReady = false;

    const placed: PlacedPoint[] = [
      // Reserve spawn area around (0, 0)
      { x: 0, z: 0, minClearance: 14 },
    ];

    const maxPlayableR = Math.max(30, terrain.wallStartRadius - 8);

    // 1. Boss Portal at radius 45..75 on a dedicated flat pad
    const portalRadius = rng.range(45, Math.min(75, maxPlayableR));
    const portalAngle = rng.range(0, Math.PI * 2);
    const portalX = Math.cos(portalAngle) * portalRadius;
    const portalZ = Math.sin(portalAngle) * portalRadius;

    terrain.registerFlatPad(portalX, portalZ, 6.5, 6.0);
    placed.push({ x: portalX, z: portalZ, minClearance: 17 });

    this.entities.push({
      id: this.nextEntityId++,
      kind: 'boss_portal',
      pos: { x: portalX, y: 0, z: portalZ },
      radius: 4.0,
      cost: 0,
      used: false,
      chargeProgress: 0,
      chargeDuration: 0,
      active: true,
      pulsePhase: rng.range(0, Math.PI * 2),
    });

    // 2. Six Shrines: 2 charge, 2 greed, 2 magnet, each on its own flat pad
    const shrineTypes: ShrineType[] = rng.shuffle([
      'charge',
      'charge',
      'greed',
      'greed',
      'magnet',
      'magnet',
    ]);

    const sectorStep = (Math.PI * 2) / shrineTypes.length;
    const baseSectorOffset = rng.range(0, Math.PI * 2);

    for (let i = 0; i < shrineTypes.length; i++) {
      const shrineType = shrineTypes[i];
      const pt = this.findSectorPoint(
        rng,
        placed,
        baseSectorOffset + i * sectorStep,
        sectorStep * 0.72,
        24,
        Math.min(82, maxPlayableR),
        14,
      );

      const padInner = shrineType === 'charge' ? 5.0 : 3.8;
      const padBlend = shrineType === 'charge' ? 5.0 : 4.2;
      terrain.registerFlatPad(pt.x, pt.z, padInner, padBlend);
      placed.push({ x: pt.x, z: pt.z, minClearance: shrineType === 'charge' ? 14 : 13 });

      this.entities.push({
        id: this.nextEntityId++,
        kind: 'shrine',
        pos: { x: pt.x, y: 0, z: pt.z },
        radius: shrineType === 'charge' ? 4.5 : 3.2,
        shrineType,
        cost: 0,
        used: false,
        chargeProgress: 0,
        chargeDuration: shrineType === 'charge' ? CHARGE_SHRINE_DURATION : 0,
        active: true,
        pulsePhase: rng.range(0, Math.PI * 2),
      });
    }

    // 2b. Special POIs: 2 Microwaves, 2 Shady Guys, and 2 Moai Shrines on dedicated flat pads
    const halfSpecialOrder: Array<'microwave' | 'shady_guy' | 'moai'> = rng.shuffle([
      'microwave',
      'shady_guy',
      'moai',
    ]);
    const specialKinds: Array<'microwave' | 'shady_guy' | 'moai'> = [
      ...halfSpecialOrder.slice(0, Math.min(MICROWAVE_COUNT, SHADY_GUY_COUNT, MOAI_COUNT) > 0 ? 3 : 0),
      ...halfSpecialOrder,
    ];
    // Ensure exact configured counts if constants ever diverge
    const orderedSpecials: Array<'microwave' | 'shady_guy' | 'moai'> =
      MICROWAVE_COUNT === 2 && SHADY_GUY_COUNT === 2 && MOAI_COUNT === 2
        ? specialKinds
        : [
            ...Array.from({ length: MICROWAVE_COUNT }, () => 'microwave' as const),
            ...Array.from({ length: SHADY_GUY_COUNT }, () => 'shady_guy' as const),
            ...Array.from({ length: MOAI_COUNT }, () => 'moai' as const),
          ];

    const specialSectorStep = (Math.PI * 2) / Math.max(1, orderedSpecials.length);
    const specialBaseOffset = baseSectorOffset + sectorStep * 0.5;

    for (let i = 0; i < orderedSpecials.length; i++) {
      const kind = orderedSpecials[i];
      const pt = this.findSectorPoint(
        rng,
        placed,
        specialBaseOffset + i * specialSectorStep,
        specialSectorStep * 0.72,
        24,
        Math.min(82, maxPlayableR),
        14,
      );

      if (kind === 'microwave') {
        terrain.registerFlatPad(pt.x, pt.z, 3.6, 3.8);
        placed.push({ x: pt.x, z: pt.z, minClearance: 13 });
        this.entities.push({
          id: this.nextEntityId++,
          kind: 'microwave',
          pos: { x: pt.x, y: 0, z: pt.z },
          radius: 2.8,
          cost: 0,
          used: false,
          chargeProgress: 0,
          chargeDuration: 0,
          active: true,
          pulsePhase: rng.range(0, Math.PI * 2),
          chargesRemaining: MICROWAVE_MAX_USES,
          maxCharges: MICROWAVE_MAX_USES,
        });
      } else if (kind === 'shady_guy') {
        terrain.registerFlatPad(pt.x, pt.z, 3.8, 4.0);
        placed.push({ x: pt.x, z: pt.z, minClearance: 13 });
        this.entities.push({
          id: this.nextEntityId++,
          kind: 'shady_guy',
          pos: { x: pt.x, y: 0, z: pt.z },
          radius: 3.1,
          cost: 0,
          used: false,
          chargeProgress: 0,
          chargeDuration: 0,
          active: true,
          pulsePhase: rng.range(0, Math.PI * 2),
        });
      } else {
        terrain.registerFlatPad(pt.x, pt.z, 4.0, 4.0);
        placed.push({ x: pt.x, z: pt.z, minClearance: 13 });
        this.entities.push({
          id: this.nextEntityId++,
          kind: 'moai',
          pos: { x: pt.x, y: 0, z: pt.z },
          radius: 3.3,
          cost: 0,
          used: false,
          chargeProgress: 0,
          chargeDuration: 0,
          active: true,
          pulsePhase: rng.range(0, Math.PI * 2),
        });
      }
    }

    // 3. Ten Treasure Chests spread across the arena (preferring gentler slopes)
    for (let i = 0; i < CHEST_COUNT; i++) {
      const pt = this.findBestCandidatePoint(
        terrain,
        rng,
        placed,
        18,
        Math.min(86, maxPlayableR),
        9.5,
        (x, z) => -terrain.sampleSlope(x, z) * 10,
      );
      placed.push({ x: pt.x, z: pt.z, minClearance: 7.5 });

      this.entities.push({
        id: this.nextEntityId++,
        kind: 'chest',
        pos: { x: pt.x, y: 0, z: pt.z },
        radius: 2.6,
        cost: CHEST_BASE_GOLD_COST,
        used: false,
        chargeProgress: 0,
        chargeDuration: 0,
        active: true,
        pulsePhase: rng.range(0, Math.PI * 2),
      });
    }

    // 4. Forty Breakable Blue Pots spread across hills & ridges
    for (let i = 0; i < POT_COUNT; i++) {
      const preferHills = i % 2 === 0;
      const pt = this.findBestCandidatePoint(
        terrain,
        rng,
        placed,
        12,
        Math.min(88, maxPlayableR),
        3.6,
        preferHills ? (x, z) => terrain.sampleHeight(x, z) : () => 0,
      );
      placed.push({ x: pt.x, z: pt.z, minClearance: 3.2 });

      this.entities.push({
        id: this.nextEntityId++,
        kind: 'pot',
        pos: { x: pt.x, y: 0, z: pt.z },
        radius: 1.35,
        cost: 0,
        used: false,
        chargeProgress: 0,
        chargeDuration: 0,
        active: true,
        pulsePhase: rng.range(0, Math.PI * 2),
      });
    }

    // 5. Final height sampling AFTER all flat pads are registered
    for (let i = 0; i < this.entities.length; i++) {
      const e = this.entities[i];
      e.pos.y = terrain.sampleHeight(e.pos.x, e.pos.z);
    }

    return this.entities;
  }

  private findSectorPoint(
    rng: RNG,
    placed: readonly PlacedPoint[],
    centerAngle: number,
    angleSpread: number,
    minRadius: number,
    maxRadius: number,
    minClearance: number,
  ): { x: number; z: number } {
    for (let attempt = 0; attempt < 64; attempt++) {
      const angle =
        attempt < 32
          ? centerAngle + rng.range(-angleSpread * 0.5, angleSpread * 0.5)
          : rng.range(0, Math.PI * 2);
      const radius = Math.sqrt(rng.range(minRadius * minRadius, maxRadius * maxRadius));
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      if (this.hasClearance(x, z, minClearance, placed)) {
        return { x, z };
      }
    }

    for (let attempt = 0; attempt < 32; attempt++) {
      const angle = rng.range(0, Math.PI * 2);
      const radius = Math.sqrt(rng.range(minRadius * minRadius, maxRadius * maxRadius));
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;
      if (this.hasClearance(x, z, minClearance * 0.7, placed)) {
        return { x, z };
      }
    }

    // Fallback: relax clearance slightly so placement always succeeds deterministically
    const angle = centerAngle;
    const radius = (minRadius + maxRadius) * 0.5;
    return { x: Math.cos(angle) * radius, z: Math.sin(angle) * radius };
  }

  private findBestCandidatePoint(
    _terrain: Terrain,
    rng: RNG,
    placed: readonly PlacedPoint[],
    minRadius: number,
    maxRadius: number,
    minClearance: number,
    scoreFn: (x: number, z: number) => number,
  ): { x: number; z: number } {
    let bestX = 0;
    let bestZ = 0;
    let bestScore = -Infinity;
    let found = false;

    const samplesPerItem = 4;
    for (let attempt = 0; attempt < 40; attempt++) {
      const angle = rng.range(0, Math.PI * 2);
      const radius = Math.sqrt(rng.range(minRadius * minRadius, maxRadius * maxRadius));
      const x = Math.cos(angle) * radius;
      const z = Math.sin(angle) * radius;

      if (!this.hasClearance(x, z, minClearance, placed)) continue;

      const score = scoreFn(x, z);
      if (!found || score > bestScore) {
        bestX = x;
        bestZ = z;
        bestScore = score;
        found = true;
      }

      if (found && attempt >= samplesPerItem) {
        break;
      }
    }

    if (found) {
      return { x: bestX, z: bestZ };
    }

    const fallbackAngle = rng.range(0, Math.PI * 2);
    const fallbackRadius = rng.range(minRadius, maxRadius);
    return {
      x: Math.cos(fallbackAngle) * fallbackRadius,
      z: Math.sin(fallbackAngle) * fallbackRadius,
    };
  }

  private hasClearance(
    x: number,
    z: number,
    requiredClearance: number,
    placed: readonly PlacedPoint[],
  ): boolean {
    for (let i = 0; i < placed.length; i++) {
      const p = placed[i];
      const minDist = Math.max(requiredClearance, p.minClearance);
      const dx = x - p.x;
      const dz = z - p.z;
      if (dx * dx + dz * dz < minDist * minDist) {
        return false;
      }
    }
    return true;
  }

  /** Returns all interactable entities for the current stage. */
  getEntities(): InteractableEntity[] {
    return this.entities;
  }

  /** Returns an interactable entity by ID, or undefined if not found. */
  getById(entityId: number): InteractableEntity | undefined {
    for (let i = 0; i < this.entities.length; i++) {
      if (this.entities[i].id === entityId) return this.entities[i];
    }
    return undefined;
  }

  /** Returns the stage Boss Portal entity if generated. */
  getBossPortal(): InteractableEntity | undefined {
    for (let i = 0; i < this.entities.length; i++) {
      if (this.entities[i].kind === 'boss_portal') return this.entities[i];
    }
    return undefined;
  }

  /** Marks that the stage boss has been summoned (e.g., when stage timer hits 0). */
  markBossSummoned(): void {
    this.bossSummoned = true;
    const portal = this.getBossPortal();
    if (portal && !this.exitPortalReady) {
      portal.used = true;
      portal.active = false;
    }
  }

  /** Re-activates the Boss Portal as a Stage Clear exit after the boss is defeated. */
  enableExitPortal(): void {
    this.bossSummoned = true;
    this.exitPortalReady = true;
    const portal = this.getBossPortal();
    if (portal) {
      portal.used = false;
      portal.active = true;
    }
  }

  /** Returns whether the Boss Portal is currently ready for stage clear exit. */
  isExitPortalReady(): boolean {
    return this.exitPortalReady;
  }

  /**
   * Consumes one charge on a Microwave interactable, marking it used once charges hit 0.
   * Returns remaining uses (0 if depleted or not found).
   */
  consumeMicrowaveUse(entityId: number): number {
    const entity = this.getById(entityId);
    if (!entity || entity.kind !== 'microwave') return 0;
    const current = entity.chargesRemaining ?? 0;
    const remaining = Math.max(0, current - 1);
    entity.chargesRemaining = remaining;
    if (remaining <= 0) {
      entity.used = true;
      entity.active = false;
    }
    return remaining;
  }

  /** Marks a Moai Shrine as consulted/used so it cannot be triggered again. */
  markMoaiUsed(entityId: number): void {
    const entity = this.getById(entityId);
    if (!entity || entity.kind !== 'moai') return;
    entity.used = true;
    entity.active = false;
  }

  /**
   * Shatters any intact Breakable Blue Pots overlapping the circle `(x, z, radius)`.
   * Designed to plug directly into WeaponSystem AoE / projectile / melee hits.
   */
  hitPotAt(
    x: number,
    z: number,
    radius: number,
    events?: FrameEvents,
    onPotBroken?: (pot: InteractableEntity) => void,
  ): InteractableEntity[] {
    const broken: InteractableEntity[] = [];
    const safeRadius = Math.max(0, radius);

    for (let i = 0; i < this.entities.length; i++) {
      const entity = this.entities[i];
      if (entity.kind !== 'pot' || entity.used) continue;

      const hitDist = entity.radius + safeRadius;
      const dx = entity.pos.x - x;
      const dz = entity.pos.z - z;
      if (dx * dx + dz * dz <= hitDist * hitDist) {
        this.shatterPot(entity, events, onPotBroken);
        broken.push(entity);
      }
    }

    return broken;
  }

  private shatterPot(
    pot: InteractableEntity,
    events?: FrameEvents,
    onPotBroken?: (pot: InteractableEntity) => void,
  ): void {
    pot.used = true;
    pot.active = false;

    if (events) {
      events.vfx.push({
        kind: 'shatter',
        pos: { x: pot.pos.x, y: pot.pos.y + 0.6, z: pot.pos.z },
        color: 0x3b8cff,
        radius: 1.5,
        count: 10,
        duration: 0.45,
      });
      events.audio.push({
        kind: 'pot_break',
        pitch: 0.92 + ((pot.id * 37) % 17) * 0.012,
        volume: 0.85,
      });
      events.cameraShake = Math.max(events.cameraShake, 0.07);
    }

    if (onPotBroken) {
      onPotBroken(pot);
    }
  }

  /**
   * Updates pulse phases, high-speed player pot bumping (`speed > 12`), and Charge Shrine
   * `3.0s` hold progress when the player stands inside the ring.
   */
  update(
    dt: number,
    player: PlayerState,
    events: FrameEvents,
    callbacks?: InteractCallbacks,
    chestCost: number = CHEST_BASE_GOLD_COST,
  ): InteractableUpdateResult {
    const safeDt = Math.max(0, Math.min(dt, 0.1));
    const brokenPots: InteractableEntity[] = [];
    const chargedShrines: InteractableEntity[] = [];

    for (let i = 0; i < this.entities.length; i++) {
      const entity = this.entities[i];
      if (!entity.used || entity.active) {
        entity.pulsePhase += safeDt * 2.4;
      }

      if (entity.used) continue;

      // High-speed player bump shatters blue pots
      if (entity.kind === 'pot') {
        if (player.horizontalSpeed > POT_BUMP_SPEED_THRESHOLD) {
          const dx = player.pos.x - entity.pos.x;
          const dz = player.pos.z - entity.pos.z;
          const dy = Math.abs(player.pos.y - entity.pos.y);
          const hitDist = entity.radius + player.radius + 0.35;
          if (dy <= 2.6 && dx * dx + dz * dz <= hitDist * hitDist) {
            this.shatterPot(entity, events, callbacks?.onPotBroken);
            brokenPots.push(entity);
          }
        }
        continue;
      }

      // Charge Shrine 3.0s hold progress inside ring
      if (entity.kind === 'shrine' && entity.shrineType === 'charge') {
        const dx = player.pos.x - entity.pos.x;
        const dz = player.pos.z - entity.pos.z;
        const dy = Math.abs(player.pos.y - entity.pos.y);
        const insideRing = dy <= 4.5 && dx * dx + dz * dz <= entity.radius * entity.radius;

        if (insideRing && entity.chargeDuration > 0) {
          entity.chargeProgress = Math.min(1, entity.chargeProgress + safeDt / entity.chargeDuration);

          if (entity.chargeProgress >= 1) {
            entity.chargeProgress = 1;
            entity.used = true;
            entity.active = false;
            events.openShrine = 'charge';
            events.vfx.push({
              kind: 'portal_pulse',
              pos: { x: entity.pos.x, y: entity.pos.y + 0.4, z: entity.pos.z },
              radius: entity.radius,
              color: 0x38f2c8,
              duration: 0.65,
            });
            events.audio.push({
              kind: 'shrine_activate',
              pitch: 1.0,
              volume: 0.95,
            });
            events.popups.push({
              pos: { x: entity.pos.x, y: entity.pos.y + 2.4, z: entity.pos.z },
              amount: 0,
              isCrit: false,
              label: 'SHRINE CHARGED!',
              color: 0x38f2c8,
            });
            chargedShrines.push(entity);
            callbacks?.onShrineCharged?.(entity);
          }
        }
      }
    }

    const nearestPrompt = this.getNearestPrompt(player.pos, chestCost);
    return { brokenPots, chargedShrines, nearestPrompt };
  }

  /**
   * Detects the closest interactable prompt within proximity of `playerPos`.
   * Prioritizes `[E]` interactables over passive Charge Shrine ring status when both are in range.
   */
  getNearestPrompt(
    playerPos: Vec3,
    chestCost: number = CHEST_BASE_GOLD_COST,
  ): InteractablePrompt | null {
    let bestActionable: InteractablePrompt | null = null;
    let bestPassive: InteractablePrompt | null = null;

    for (let i = 0; i < this.entities.length; i++) {
      const entity = this.entities[i];
      if (entity.kind === 'pot') continue;
      if (entity.kind !== 'shady_guy' && (entity.used || !entity.active)) continue;
      if (entity.kind === 'microwave' && (entity.chargesRemaining ?? 0) <= 0) continue;

      const dx = playerPos.x - entity.pos.x;
      const dz = playerPos.z - entity.pos.z;
      const dy = Math.abs(playerPos.y - entity.pos.y);
      if (dy > 5.0) continue;

      const dist = Math.hypot(dx, dz);
      const interactRange = this.getInteractRange(entity);
      if (dist > interactRange) continue;

      if (entity.kind === 'shrine' && entity.shrineType === 'charge') {
        const pct = Math.round(entity.chargeProgress * 100);
        const prompt: InteractablePrompt = {
          entity,
          label: pct > 0 ? `Charging Shrine (${pct}%)` : 'Stand Inside Charge Shrine',
          keyHint: 'HOLD',
          distance: dist,
        };
        if (!bestPassive || dist < bestPassive.distance) {
          bestPassive = prompt;
        }
        continue;
      }

      const prompt = this.buildActionPrompt(entity, dist, chestCost);
      if (!prompt) continue;

      if (!bestActionable || dist < bestActionable.distance) {
        bestActionable = prompt;
      }
    }

    return bestActionable ?? bestPassive;
  }

  private getInteractRange(entity: InteractableEntity): number {
    switch (entity.kind) {
      case 'chest':
        return entity.radius + 1.8;
      case 'shrine':
        return entity.radius + 1.6;
      case 'boss_portal':
        return entity.radius + 2.2;
      case 'microwave':
        return entity.radius + 1.8;
      case 'shady_guy':
        return entity.radius + 1.8;
      case 'moai':
        return entity.radius + 1.8;
      case 'pot':
        return entity.radius;
    }
  }

  private buildActionPrompt(
    entity: InteractableEntity,
    distance: number,
    chestCost: number,
  ): InteractablePrompt | null {
    switch (entity.kind) {
      case 'chest':
        entity.cost = chestCost;
        return {
          entity,
          label: `Open Chest (${chestCost}G)`,
          keyHint: 'E',
          distance,
        };
      case 'microwave': {
        const remaining = entity.chargesRemaining ?? 0;
        const max = entity.maxCharges ?? MICROWAVE_MAX_USES;
        if (entity.used || remaining <= 0) return null;
        return {
          entity,
          label: `Use Microwave (${remaining}/${max})`,
          keyHint: 'E',
          distance,
        };
      }
      case 'shady_guy':
        return {
          entity,
          label: 'Trade with Shady Guy',
          keyHint: 'E',
          distance,
        };
      case 'moai':
        if (entity.used) return null;
        return {
          entity,
          label: 'Consult Moai Shrine',
          keyHint: 'E',
          distance,
        };
      case 'shrine':
        if (entity.shrineType === 'greed') {
          return {
            entity,
            label: 'Activate Greed Shrine',
            keyHint: 'E',
            distance,
          };
        }
        if (entity.shrineType === 'magnet') {
          return {
            entity,
            label: 'Activate Magnet Shrine',
            keyHint: 'E',
            distance,
          };
        }
        return null;
      case 'boss_portal':
        if (this.exitPortalReady) {
          return {
            entity,
            label: 'Enter Stage Portal',
            keyHint: 'E',
            distance,
          };
        }
        if (!this.bossSummoned) {
          return {
            entity,
            label: `Summon Boss Early (+${EARLY_BOSS_SILVER_BONUS} Silver)`,
            keyHint: 'E',
            distance,
          };
        }
        return null;
      case 'pot':
        return null;
    }
  }

  /**
   * Executes player interaction on `entityId` (Chest, Greed Shrine, Magnet Shrine, Boss Portal,
   * Microwave, Shady Guy, Moai Shrine). Emits VFX, audio, popups, and frame trigger flags into `events`.
   */
  interact(
    entityId: number,
    player: PlayerState,
    events?: FrameEvents,
    callbacks?: InteractCallbacks,
    chestCost: number = CHEST_BASE_GOLD_COST,
  ): InteractResult {
    const outEvents = events ?? createEmptyFrameEvents();
    const fail: InteractResult = {
      success: false,
      kind: null,
      triggerMagnet: false,
      silverAwarded: 0,
      summonBoss: null,
      stageCleared: false,
      events: outEvents,
    };

    const entity = this.getById(entityId);
    if (!entity) {
      return fail;
    }
    if (entity.kind !== 'shady_guy' && (entity.used || !entity.active)) {
      return fail;
    }

    switch (entity.kind) {
      case 'chest': {
        entity.cost = chestCost;
        if (player.gold < chestCost) {
          outEvents.audio.push({ kind: 'ui_deny', volume: 0.9 });
          outEvents.popups.push({
            pos: { x: entity.pos.x, y: entity.pos.y + 2.0, z: entity.pos.z },
            amount: chestCost,
            isCrit: false,
            label: `NEED ${chestCost}G`,
            color: 0xff5a5a,
          });
          return {
            success: false,
            kind: 'chest',
            triggerMagnet: false,
            silverAwarded: 0,
            summonBoss: null,
            stageCleared: false,
            insufficientGold: true,
            requiredGold: chestCost,
            goldSpent: 0,
            events: outEvents,
          };
        }

        player.gold -= chestCost;
        entity.used = true;
        entity.active = false;
        outEvents.openChest = true;
        outEvents.audio.push({ kind: 'chest_open', volume: 0.95 });
        outEvents.vfx.push({
          kind: 'coin_burst',
          pos: { x: entity.pos.x, y: entity.pos.y + 0.85, z: entity.pos.z },
          color: 0xffd04a,
          radius: 2.2,
          count: 14,
          duration: 0.65,
        });
        outEvents.popups.push({
          pos: { x: entity.pos.x, y: entity.pos.y + 2.0, z: entity.pos.z },
          amount: 0,
          isCrit: false,
          label: 'CHEST!',
          color: 0xffd04a,
        });
        return {
          success: true,
          kind: 'chest',
          triggerMagnet: false,
          silverAwarded: 0,
          summonBoss: null,
          stageCleared: false,
          goldSpent: chestCost,
          events: outEvents,
        };
      }

      case 'microwave': {
        if (entity.used || (entity.chargesRemaining ?? 0) <= 0) {
          return fail;
        }
        outEvents.openMicrowaveId = entity.id;
        outEvents.audio.push({ kind: 'ui_click', pitch: 1.05, volume: 0.7 });
        return {
          success: true,
          kind: 'microwave',
          triggerMagnet: false,
          silverAwarded: 0,
          summonBoss: null,
          stageCleared: false,
          openMicrowaveId: entity.id,
          events: outEvents,
        };
      }

      case 'shady_guy': {
        outEvents.openMerchantId = entity.id;
        outEvents.audio.push({ kind: 'ui_click', pitch: 0.9, volume: 0.75 });
        return {
          success: true,
          kind: 'shady_guy',
          triggerMagnet: false,
          silverAwarded: 0,
          summonBoss: null,
          stageCleared: false,
          openMerchantId: entity.id,
          events: outEvents,
        };
      }

      case 'moai': {
        if (entity.used) {
          return fail;
        }
        outEvents.openMoaiId = entity.id;
        outEvents.audio.push({ kind: 'moai_speak', volume: 0.95 });
        outEvents.vfx.push({
          kind: 'portal_pulse',
          pos: { x: entity.pos.x, y: entity.pos.y + 0.8, z: entity.pos.z },
          color: 0xf5c57a,
          radius: 3.8,
          duration: 0.65,
        });
        return {
          success: true,
          kind: 'moai',
          triggerMagnet: false,
          silverAwarded: 0,
          summonBoss: null,
          stageCleared: false,
          openMoaiId: entity.id,
          events: outEvents,
        };
      }

      case 'shrine': {
        if (entity.shrineType === 'greed') {
          entity.used = true;
          entity.active = false;
          outEvents.openShrine = 'greed';
          outEvents.audio.push({ kind: 'shrine_activate', pitch: 0.85, volume: 0.95 });
          outEvents.vfx.push({
            kind: 'portal_pulse',
            pos: { x: entity.pos.x, y: entity.pos.y + 0.5, z: entity.pos.z },
            color: 0xe63946,
            radius: 4.2,
            duration: 0.7,
          });
          outEvents.popups.push({
            pos: { x: entity.pos.x, y: entity.pos.y + 2.4, z: entity.pos.z },
            amount: 0,
            isCrit: false,
            label: 'GREED SHRINE',
            color: 0xff5555,
          });
          return {
            success: true,
            kind: 'shrine',
            shrineType: 'greed',
            triggerMagnet: false,
            silverAwarded: 0,
            summonBoss: null,
            stageCleared: false,
            events: outEvents,
          };
        }

        if (entity.shrineType === 'magnet') {
          entity.used = true;
          entity.active = false;
          player.magnetBurstTimer = Math.max(player.magnetBurstTimer, 4.0);
          outEvents.audio.push({ kind: 'shrine_activate', pitch: 1.25, volume: 0.95 });
          outEvents.vfx.push({
            kind: 'magnet_wave',
            pos: { x: entity.pos.x, y: entity.pos.y + 0.7, z: entity.pos.z },
            color: 0x45a8ff,
            radius: 20,
            duration: 0.85,
          });
          outEvents.popups.push({
            pos: { x: entity.pos.x, y: entity.pos.y + 2.4, z: entity.pos.z },
            amount: 0,
            isCrit: false,
            label: 'XP VACUUM!',
            color: 0x45d8ff,
          });
          callbacks?.onTriggerMagnet?.(entity);
          return {
            success: true,
            kind: 'shrine',
            shrineType: 'magnet',
            triggerMagnet: true,
            silverAwarded: 0,
            summonBoss: null,
            stageCleared: false,
            events: outEvents,
          };
        }

        // Charge shrines activate via 3.0s hold in update(), not instant E-press.
        return fail;
      }

      case 'boss_portal': {
        if (this.exitPortalReady) {
          entity.used = true;
          entity.active = false;
          outEvents.stageCleared = true;
          outEvents.audio.push({ kind: 'stage_clear', volume: 1.0 });
          outEvents.vfx.push({
            kind: 'portal_pulse',
            pos: { x: entity.pos.x, y: entity.pos.y + 1.0, z: entity.pos.z },
            color: 0x44ffcc,
            radius: 8.5,
            duration: 1.0,
          });
          return {
            success: true,
            kind: 'boss_portal',
            triggerMagnet: false,
            silverAwarded: 0,
            summonBoss: null,
            stageCleared: true,
            events: outEvents,
          };
        }

        if (!this.bossSummoned) {
          this.bossSummoned = true;
          entity.used = true;
          entity.active = false;
          player.silver += EARLY_BOSS_SILVER_BONUS;
          outEvents.summonBoss = this.bossId;
          outEvents.cameraShake = Math.max(outEvents.cameraShake, 0.45);
          outEvents.audio.push({ kind: 'portal_open', volume: 1.0 });
          outEvents.vfx.push({
            kind: 'portal_pulse',
            pos: { x: entity.pos.x, y: entity.pos.y + 1.0, z: entity.pos.z },
            color: 0xa855f7,
            radius: 7.5,
            duration: 0.9,
          });
          outEvents.popups.push({
            pos: { x: entity.pos.x, y: entity.pos.y + 3.2, z: entity.pos.z },
            amount: EARLY_BOSS_SILVER_BONUS,
            isCrit: false,
            label: `+${EARLY_BOSS_SILVER_BONUS} SILVER (EARLY BOSS!)`,
            color: 0xffe066,
          });
          return {
            success: true,
            kind: 'boss_portal',
            triggerMagnet: false,
            silverAwarded: EARLY_BOSS_SILVER_BONUS,
            summonBoss: this.bossId,
            stageCleared: false,
            events: outEvents,
          };
        }

        return fail;
      }

      case 'pot':
        return fail;
    }
  }

  /** Clears all runtime interactables. */
  reset(): void {
    this.entities.length = 0;
    this.nextEntityId = 1;
    this.bossSummoned = false;
    this.exitPortalReady = false;
  }
}
