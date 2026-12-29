import type { RNG } from '../core/RNG';
import { SpatialHash } from '../core/SpatialHash';
import { CHALLENGE_MAP } from '../data/challenges';
import { BOSS_MAP, ELITE_MULTIPLIERS, ENEMY_ARCHETYPE_IDS, ENEMY_MAP } from '../data/enemies';
import { TIER_MAP } from '../data/tiers';
import type {
  BiomeConfig,
  BossAttackKind,
  BossAttackTelegraph,
  BossId,
  BossState,
  ChallengeId,
  EffectiveStats,
  EnemyArchetype,
  EnemyEntity,
  FrameEvents,
  HazardZone,
  PlayerState,
  ProjectileEntity,
  TierLevel,
  Vec3,
  WeaponId,
} from '../types';
import { applyArmor } from './StatsCalculator';

export interface EnemyRunModifiers {
  tier?: TierLevel;
  challengeId?: ChallengeId | null;
  finalSwarmActive?: boolean;
}

interface ResolvedRunScaling {
  tier: TierLevel;
  hpMult: number;
  damageMult: number;
  speedMult: number;
  spawnRateMult: number;
  stageDurationOverride?: number;
  bossArsenalSeal: boolean;
}

export interface TerrainLike {
  sampleHeight(x: number, z: number): number;
  arenaRadius?: number;
  wallStartRadius?: number;
  clampToArena?(pos: Vec3, padding?: number): boolean;
}

export interface EnemyKillInfo {
  id: number;
  archetype: EnemyArchetype | 'boss';
  bossId?: BossId;
  isElite: boolean;
  pos: Vec3;
  xpValue: number;
  silverValue: number;
  scoreValue: number;
}

export type OnEnemyKillCallback = (info: EnemyKillInfo) => void;

export interface DamageResult {
  hit: boolean;
  killed: boolean;
  damageApplied: number;
}

export const MAX_ACTIVE_ENEMIES = 280;
export const RECYCLE_DISTANCE = 65;
export const PLAYER_IFRAME_DURATION = 0.45;
export const ELITE_MILESTONE_TIMES: readonly number[] = [60, 120, 180];
export const ARSENAL_SEAL_THRESHOLDS: readonly number[] = [0.66, 0.33];
export const ARSENAL_SEAL_DURATION = 10;

const SEPARATION_RADIUS_PADDING = 0.25;
const SHOCK_RING_JUMP_CLEARANCE = 1.05;
const SHOCK_RING_THICKNESS = 2.0;
const FROST_CYAN_COLOR = 0x54e3ff;
const ARSENAL_SEAL_VFX_COLOR = 0x9c54ff;
const ARSENAL_SEAL_POPUP_COLOR = 0xb86cff;

/**
 * Simulates enemy waves (240s stage ramp + Endless Swarm + Final Swarm Phantom scaling),
 * Tier/Challenge difficulty modifiers, active pool cap & forward straggler recycling,
 * Elite milestones, SpatialHash broadphase separation, player contact damage / i-frames /
 * thorns, and all three stage Boss AIs (`king_bonk`, `pharaoh_bonecrusher`, `frost_warden`)
 * with telegraphed attacks, projectiles/hazards, and Tier 3 Boss Arsenal Seal.
 */
export class EnemySystem {
  private readonly enemies: EnemyEntity[] = [];
  private readonly enemyById = new Map<number, EnemyEntity>();
  private readonly spatialHash = new SpatialHash(6);
  private readonly neighborIds: number[] = [];
  private readonly enemyProjectiles: ProjectileEntity[] = [];
  private readonly bossHazards: HazardZone[] = [];

  private boss: BossState | null = null;
  private bossTier: TierLevel = 1;
  private bossRunMod?: EnemyRunModifiers;
  private readonly arsenalSealThresholds: readonly number[] = ARSENAL_SEAL_THRESHOLDS;
  private readonly triggeredArsenalSeals = new Set<number>();
  private nextEntityId = 1;
  private nextTelegraphId = 1;
  private spawnAccumulator = 0;
  private phantomSpawnAccumulator = 0;
  private triggeredMilestones = new Set<number>();
  private bossLeapTimer = 0;
  private bossLeapDuration = 0;
  private bossLeapStart: Vec3 = { x: 0, y: 0, z: 0 };
  private bossLeapTarget: Vec3 = { x: 0, y: 0, z: 0 };

  getEnemies(): readonly EnemyEntity[] {
    return this.enemies;
  }

  getEnemyById(id: number): EnemyEntity | undefined {
    return this.enemyById.get(id);
  }

  getBoss(): BossState | null {
    return this.boss;
  }

  getEnemyProjectiles(): readonly ProjectileEntity[] {
    return this.enemyProjectiles;
  }

  getBossHazards(): readonly HazardZone[] {
    return this.bossHazards;
  }

  getSpatialHash(): SpatialHash {
    return this.spatialHash;
  }

  reset(): void {
    this.enemies.length = 0;
    this.enemyById.clear();
    this.spatialHash.clear();
    this.neighborIds.length = 0;
    this.enemyProjectiles.length = 0;
    this.bossHazards.length = 0;
    this.boss = null;
    this.bossTier = 1;
    this.bossRunMod = undefined;
    this.triggeredArsenalSeals.clear();
    this.nextEntityId = 1;
    this.nextTelegraphId = 1;
    this.spawnAccumulator = 0;
    this.phantomSpawnAccumulator = 0;
    this.triggeredMilestones.clear();
    this.bossLeapTimer = 0;
    this.bossLeapDuration = 0;
  }

  private resolveRunScaling(runMod?: EnemyRunModifiers): ResolvedRunScaling {
    const tier: TierLevel = runMod?.tier && TIER_MAP[runMod.tier] ? runMod.tier : 1;
    const tierCfg = TIER_MAP[tier];
    const challengeCfg = runMod?.challengeId ? CHALLENGE_MAP[runMod.challengeId] : undefined;

    const difficultyBoost = 1 + (challengeCfg?.enemyDifficultyAdd ?? 0);
    const speedBoost = 1 + (challengeCfg?.enemySpeedBonus ?? 0);
    const spawnBoost = 1 + (challengeCfg?.spawnRateBonus ?? 0);

    return {
      tier,
      hpMult: tierCfg.enemyHpMult * difficultyBoost,
      damageMult: tierCfg.enemyDamageMult * difficultyBoost,
      speedMult: tierCfg.enemySpeedMult * speedBoost,
      spawnRateMult: tierCfg.spawnRateMult * spawnBoost,
      stageDurationOverride: challengeCfg?.stageDurationOverride,
      bossArsenalSeal: tierCfg.bossArsenalSeal,
    };
  }

  private evictFarthestNonPhantom(playerPos: Vec3): boolean {
    let bestIdx = -1;
    let bestDistSq = -1;
    let fallbackEliteIdx = -1;
    let fallbackEliteDistSq = -1;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive || e.archetype === 'phantom') continue;
      const dx = e.pos.x - playerPos.x;
      const dz = e.pos.z - playerPos.z;
      const dSq = dx * dx + dz * dz;
      if (!e.isElite) {
        if (dSq > bestDistSq) {
          bestDistSq = dSq;
          bestIdx = i;
        }
      } else if (dSq > fallbackEliteDistSq) {
        fallbackEliteDistSq = dSq;
        fallbackEliteIdx = i;
      }
    }

    const evictIdx = bestIdx !== -1 ? bestIdx : fallbackEliteIdx;
    if (evictIdx === -1) return false;

    const [removed] = this.enemies.splice(evictIdx, 1);
    this.enemyById.delete(removed.id);
    return true;
  }

  private getDifficultyMult(
    stageIndex: number,
    stageTime: number,
    endless: boolean,
    curseMult: number,
    stageDuration = 240,
  ): number {
    const safeDuration = Math.max(1, stageDuration);
    const timeRamp = 1 + (stageTime / safeDuration) * 1.15;
    const stageRamp = 1 + stageIndex * 0.42;
    const endlessExtra = endless ? 1 + Math.max(0, stageTime - safeDuration) / 180 : 1;
    return timeRamp * stageRamp * endlessExtra * (1 + curseMult);
  }

  private pickArchetype(
    biome: BiomeConfig,
    stageTime: number,
    stageIndex: number,
    endless: boolean,
    rng: RNG,
  ): EnemyArchetype {
    const unlockedTime = endless || stageIndex >= 1 ? stageTime + 60 : stageTime;
    let totalWeight = 0;
    const candidates: { id: EnemyArchetype; weight: number }[] = [];
    for (let i = 0; i < ENEMY_ARCHETYPE_IDS.length; i++) {
      const id = ENEMY_ARCHETYPE_IDS[i];
      const cfg = ENEMY_MAP[id];
      if (unlockedTime < cfg.unlockTime) continue;
      const w = biome.enemyWeights[id] ?? 0.1;
      if (w <= 0) continue;
      candidates.push({ id, weight: w });
      totalWeight += w;
    }
    if (candidates.length === 0) return 'goblin';

    let roll = rng.next() * totalWeight;
    for (let i = 0; i < candidates.length; i++) {
      roll -= candidates[i].weight;
      if (roll < 0) return candidates[i].id;
    }
    return candidates[candidates.length - 1].id;
  }

  private pickSpawnPosition(
    playerPos: Vec3,
    playerYaw: number,
    minDist: number,
    maxDist: number,
    forwardBias: boolean,
    terrain: TerrainLike,
    rng: RNG,
  ): Vec3 {
    // Forward angle derived from yaw (matches -sin(yaw), -cos(yaw) convention).
    const fwdAngle = Math.atan2(-Math.cos(playerYaw), -Math.sin(playerYaw));
    const angle = forwardBias
      ? fwdAngle + rng.range(-Math.PI * 0.58, Math.PI * 0.58)
      : rng.range(0, Math.PI * 2);
    const dist = rng.range(minDist, maxDist);
    const pos: Vec3 = {
      x: playerPos.x + Math.cos(angle) * dist,
      y: 0,
      z: playerPos.z + Math.sin(angle) * dist,
    };
    if (terrain.clampToArena) {
      terrain.clampToArena(pos, 3.0);
    } else if (terrain.wallStartRadius) {
      const rSq = pos.x * pos.x + pos.z * pos.z;
      const maxR = terrain.wallStartRadius - 3.0;
      if (rSq > maxR * maxR) {
        const inv = maxR / Math.sqrt(rSq);
        pos.x *= inv;
        pos.z *= inv;
      }
    }
    pos.y = terrain.sampleHeight(pos.x, pos.z);
    return pos;
  }

  /**
   * Spawns a single enemy entity at the given position (respects `MAX_ACTIVE_ENEMIES` unless `force`).
   */
  spawnEnemy(
    archetype: EnemyArchetype,
    pos: Vec3,
    terrain: TerrainLike,
    biome: BiomeConfig,
    difficultyMult = 1.0,
    isElite = false,
    force = false,
    runMod?: EnemyRunModifiers,
  ): EnemyEntity | null {
    if (!force && this.enemies.length >= MAX_ACTIVE_ENEMIES) {
      return null;
    }

    const cfg = ENEMY_MAP[archetype];
    const scaling = this.resolveRunScaling(runMod);
    const eliteHp = isElite ? ELITE_MULTIPLIERS.hpMult : 1;
    const eliteDmg = isElite ? ELITE_MULTIPLIERS.damageMult : 1;
    const eliteSpd = isElite ? ELITE_MULTIPLIERS.speedMult : 1;
    const scale = isElite ? ELITE_MULTIPLIERS.scaleMult : 1;

    const maxHp = Math.max(
      1,
      Math.round(cfg.baseHp * biome.enemyHpScale * difficultyMult * eliteHp * scaling.hpMult),
    );
    const groundY = terrain.sampleHeight(pos.x, pos.z);

    const entity: EnemyEntity = {
      id: this.nextEntityId++,
      archetype,
      pos: {
        x: pos.x,
        y: cfg.flying ? groundY + cfg.hoverHeight : groundY,
        z: pos.z,
      },
      vel: { x: 0, y: 0, z: 0 },
      yaw: 0,
      radius: cfg.radius * scale,
      height: cfg.height * scale,
      hp: maxHp,
      maxHp,
      damage: Math.max(
        1,
        Math.round(
          cfg.baseDamage *
            biome.enemyDamageScale *
            (0.75 + 0.25 * difficultyMult) *
            eliteDmg *
            scaling.damageMult,
        ),
      ),
      speed:
        cfg.baseSpeed *
        biome.enemySpeedScale *
        Math.min(1.45, 0.92 + 0.08 * difficultyMult) *
        eliteSpd *
        scaling.speedMult,
      isElite,
      scale,
      flying: cfg.flying,
      hoverHeight: cfg.hoverHeight,
      hitFlashTimer: 0,
      knockbackTimer: 0,
      attackCooldown: 0,
      animPhase: (this.nextEntityId * 1.13) % (Math.PI * 2),
      statusBurnTimer: 0,
      statusBurnDps: 0,
      statusSlowTimer: 0,
      xpValue: Math.round(cfg.xpValue * (isElite ? ELITE_MULTIPLIERS.xpMult : 1)),
      xpDropKind: isElite ? 'xp_red' : cfg.xpDropKind,
      silverValue: Math.round(cfg.silverValue * (isElite ? ELITE_MULTIPLIERS.silverMult : 1)),
      scoreValue: Math.round(cfg.scoreValue * (isElite ? 4 : 1)),
      alive: true,
    };

    this.enemies.push(entity);
    this.enemyById.set(entity.id, entity);
    this.spatialHash.insert(entity.id, entity.pos.x, entity.pos.z);
    return entity;
  }

  /**
   * Spawns a pack of glowing Elite foes around the player (used by milestones and Greed Shrines).
   */
  spawnElitePack(
    playerPos: Vec3,
    count: number,
    terrain: TerrainLike,
    rng: RNG,
    biome?: BiomeConfig,
    difficultyMult = 1.25,
    runMod?: EnemyRunModifiers,
  ): EnemyEntity[] {
    const spawned: EnemyEntity[] = [];
    const safeBiome: BiomeConfig = biome ?? {
      id: 'highlands',
      stageIndex: 0,
      name: 'Emerald Highlands',
      subtitle: '',
      bossId: 'king_bonk',
      palette: {
        skyTop: 0,
        skyHorizon: 0,
        fog: 0,
        sun: 0,
        ambient: 0,
        groundPrimary: 0,
        groundSecondary: 0,
        slopeRock: 0,
        cliffWall: 0,
        accent: 0,
        portalGlow: 0,
      },
      fogNear: 50,
      fogFar: 180,
      terrain: {
        amplitude: 10,
        frequency: 0.02,
        octaves: 4,
        ridgeFactor: 0.35,
        valleyRadius: 20,
        plateauHeight: 2,
        wallHeight: 25,
      },
      propDensity: 0.7,
      stageDuration: 240,
      arenaRadius: 110,
      wallStartRadius: 98,
      enemyWeights: { goblin: 0.3, bone_runner: 0.3, stone_golem: 0.25, spore_bat: 0.15, phantom: 0 },
      enemyHpScale: 1,
      enemyDamageScale: 1,
      enemySpeedScale: 1,
    };

    const elitePool: EnemyArchetype[] = ['stone_golem', 'bone_runner', 'goblin', 'spore_bat'];
    for (let i = 0; i < count; i++) {
      const angle = (i / Math.max(1, count)) * Math.PI * 2 + rng.range(-0.25, 0.25);
      const dist = rng.range(16, 26);
      const pos: Vec3 = {
        x: playerPos.x + Math.cos(angle) * dist,
        y: 0,
        z: playerPos.z + Math.sin(angle) * dist,
      };
      if (terrain.clampToArena) terrain.clampToArena(pos, 3.0);
      const archetype = rng.pick(elitePool);
      const entity = this.spawnEnemy(archetype, pos, terrain, safeBiome, difficultyMult, true, true, runMod);
      if (entity) spawned.push(entity);
    }
    return spawned;
  }

  /**
   * Spawns the stage Boss (`king_bonk`, `pharaoh_bonecrusher`, or `frost_warden`).
   */
  spawnBoss(
    bossId: BossId,
    pos: Vec3,
    stageIndex: number,
    terrain: TerrainLike,
    difficultyMult = 1.0,
    runMod?: EnemyRunModifiers,
  ): BossState {
    const cfg = BOSS_MAP[bossId];
    const scaling = this.resolveRunScaling(runMod);
    const scale = (1 + stageIndex * 0.45) * Math.max(0.8, difficultyMult) * scaling.hpMult;
    const maxHp = Math.round(cfg.baseHp * scale);
    const groundY = terrain.sampleHeight(pos.x, pos.z);

    this.boss = {
      id: bossId,
      entityId: this.nextEntityId++,
      name: cfg.name,
      title: cfg.title,
      pos: { x: pos.x, y: groundY, z: pos.z },
      vel: { x: 0, y: 0, z: 0 },
      yaw: 0,
      radius: cfg.radius,
      height: cfg.height,
      hp: maxHp,
      maxHp,
      damage: Math.max(1, Math.round(cfg.baseDamage * (0.85 + stageIndex * 0.25) * scaling.damageMult)),
      speed: cfg.baseSpeed * (1 + stageIndex * 0.08) * scaling.speedMult,
      phase: 1,
      attackCooldown: 1.8,
      chargeTimer: 0,
      chargeDir: { x: 0, y: 0 },
      activeTelegraphs: [],
      hitFlashTimer: 0,
      animPhase: 0,
      alive: true,
    };

    this.bossTier = scaling.tier;
    this.bossRunMod = runMod ? { ...runMod } : undefined;
    this.triggeredArsenalSeals.clear();
    this.bossLeapTimer = 0;
    this.bossLeapDuration = 0;
    return this.boss;
  }

  /**
   * Applies damage & knockback to a specific enemy ID, triggering death cleanup & callbacks.
   */
  damageEnemy(
    id: number,
    rawDamage: number,
    isCrit: boolean,
    knockbackDir: Vec3 | null,
    knockbackForce: number,
    events: FrameEvents,
    _sourceWeaponId?: WeaponId | null,
    onKill?: OnEnemyKillCallback,
  ): DamageResult {
    const enemy = this.enemyById.get(id);
    if (!enemy || !enemy.alive) {
      return { hit: false, killed: false, damageApplied: 0 };
    }

    const dmg = Math.max(1, Math.round(rawDamage));
    enemy.hp -= dmg;
    enemy.hitFlashTimer = 0.14;

    if (knockbackDir && knockbackForce > 0) {
      const resist = ENEMY_MAP[enemy.archetype].knockbackResist;
      const push = knockbackForce * (1 - resist) * (enemy.isElite ? 0.45 : 1.0);
      const len = Math.hypot(knockbackDir.x, knockbackDir.z) || 1;
      enemy.vel.x += (knockbackDir.x / len) * push;
      enemy.vel.z += (knockbackDir.z / len) * push;
      enemy.knockbackTimer = Math.max(enemy.knockbackTimer, 0.12);
    }

    events.popups.push({
      pos: { x: enemy.pos.x, y: enemy.pos.y + enemy.height + 0.35, z: enemy.pos.z },
      amount: dmg,
      isCrit,
    });
    events.vfx.push({
      kind: 'hit_spark',
      pos: { x: enemy.pos.x, y: enemy.pos.y + enemy.height * 0.5, z: enemy.pos.z },
      color: isCrit ? 0xffe042 : 0xffffff,
      radius: isCrit ? 1.1 : 0.7,
      duration: 0.18,
    });
    events.audio.push({
      kind: isCrit ? 'crit_hit' : 'hit_enemy',
      pitch: isCrit ? 1.15 : 0.95 + (id % 5) * 0.04,
      volume: isCrit ? 0.75 : 0.45,
    });

    if (enemy.hp <= 0) {
      enemy.alive = false;
      events.killCountDelta += 1;
      events.audio.push({ kind: 'enemy_die', pitch: enemy.isElite ? 0.75 : 1.0, volume: enemy.isElite ? 0.9 : 0.5 });
      if (enemy.isElite) {
        events.cameraShake = Math.max(events.cameraShake, 0.4);
        events.vfx.push({
          kind: 'shockwave',
          pos: { ...enemy.pos },
          color: 0xffc83b,
          radius: 4.5,
          duration: 0.45,
        });
      }
      if (onKill) {
        onKill({
          id: enemy.id,
          archetype: enemy.archetype,
          isElite: enemy.isElite,
          pos: { ...enemy.pos },
          xpValue: enemy.xpValue,
          silverValue: enemy.silverValue,
          scoreValue: enemy.scoreValue,
        });
      }
      return { hit: true, killed: true, damageApplied: dmg };
    }

    return { hit: true, killed: false, damageApplied: dmg };
  }

  /**
   * Applies damage to the active stage Boss, triggering phase 2 transition and death victory events.
   */
  damageBoss(
    rawDamage: number,
    isCrit: boolean,
    events: FrameEvents,
    _sourceWeaponId?: WeaponId | null,
    onKill?: OnEnemyKillCallback,
  ): DamageResult {
    const boss = this.boss;
    if (!boss || !boss.alive) {
      return { hit: false, killed: false, damageApplied: 0 };
    }

    const dmg = Math.max(1, Math.round(rawDamage));
    boss.hp -= dmg;
    boss.hitFlashTimer = 0.12;

    const isFrostWarden = boss.id === 'frost_warden';
    events.popups.push({
      pos: { x: boss.pos.x, y: boss.pos.y + boss.height + 0.5, z: boss.pos.z },
      amount: dmg,
      isCrit,
    });
    events.vfx.push({
      kind: 'hit_spark',
      pos: { x: boss.pos.x, y: boss.pos.y + boss.height * 0.55, z: boss.pos.z },
      color: isCrit ? 0xffe042 : isFrostWarden ? 0x88e6ff : 0xffaa66,
      radius: isCrit ? 1.5 : 0.9,
      duration: 0.2,
    });
    events.audio.push({
      kind: isCrit ? 'crit_hit' : 'hit_enemy',
      pitch: isCrit ? 1.05 : 0.85,
      volume: isCrit ? 0.8 : 0.5,
    });

    const cfg = BOSS_MAP[boss.id];
    if (boss.phase === 1 && boss.hp > 0 && boss.hp / boss.maxHp <= cfg.phase2HpRatio) {
      boss.phase = 2;
      boss.attackCooldown = Math.min(boss.attackCooldown, 0.7);
      events.cameraShake = Math.max(events.cameraShake, 0.75);
      events.audio.push({ kind: 'boss_spawn', pitch: 1.15, volume: 1.0 });
      events.vfx.push({
        kind: 'shockwave',
        pos: { ...boss.pos },
        color: isFrostWarden ? FROST_CYAN_COLOR : cfg.accentColor,
        radius: 12,
        duration: 0.65,
      });
    }

    if (boss.hp <= 0) {
      boss.hp = 0;
      boss.alive = false;
      boss.activeTelegraphs.length = 0;
      events.killCountDelta += 1;
      events.cameraShake = Math.max(events.cameraShake, 1.0);
      events.hitstop = Math.max(events.hitstop, 0.08);
      events.audio.push({ kind: 'boss_die', pitch: 1.0, volume: 1.0 });
      events.vfx.push({
        kind: 'fire_burst',
        pos: { x: boss.pos.x, y: boss.pos.y + boss.height * 0.5, z: boss.pos.z },
        color: isFrostWarden ? FROST_CYAN_COLOR : cfg.accentColor,
        radius: 14,
        duration: 0.9,
      });
      if (onKill) {
        onKill({
          id: boss.entityId,
          archetype: 'boss',
          bossId: boss.id,
          isElite: true,
          pos: { ...boss.pos },
          xpValue: cfg.xpValue,
          silverValue: cfg.silverValue,
          scoreValue: cfg.scoreValue,
        });
      }
      return { hit: true, killed: true, damageApplied: dmg };
    }

    return { hit: true, killed: false, damageApplied: dmg };
  }

  /**
   * Immediately eliminates all non-boss enemies within `radius` on XZ plane.
   */
  killEnemiesInRadius(
    x: number,
    z: number,
    radius: number,
    events: FrameEvents,
    onKill?: OnEnemyKillCallback,
  ): number {
    const rSq = radius * radius;
    let killed = 0;
    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      const dx = e.pos.x - x;
      const dz = e.pos.z - z;
      if (dx * dx + dz * dz <= rSq) {
        const res = this.damageEnemy(e.id, e.hp + 10, true, null, 0, events, null, onKill);
        if (res.killed) killed++;
      }
    }
    return killed;
  }

  private damagePlayer(
    player: PlayerState,
    stats: EffectiveStats,
    rawDamage: number,
    events: FrameEvents,
    attackerEnemy: EnemyEntity | null,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    if (!player.alive || player.invulnTimer > 0) return;

    const mitigated = Math.round(applyArmor(rawDamage, stats.armor));
    player.hp = Math.max(0, player.hp - mitigated);
    player.invulnTimer = PLAYER_IFRAME_DURATION;
    player.hurtFlashTimer = 0.25;
    events.playerHurt = true;
    events.cameraShake = Math.max(events.cameraShake, 0.55);
    events.audio.push({ kind: 'player_hurt', pitch: 1.0, volume: 0.9 });
    events.popups.push({
      pos: { x: player.pos.x, y: player.pos.y + player.height + 0.5, z: player.pos.z },
      amount: mitigated,
      isCrit: false,
      isPlayerDamage: true,
      color: 0xff4b4b,
    });

    // Spiked Shield thorns damage + knockback
    if (stats.thornDamage > 0) {
      player.shieldPulseTimer = 0.3;
      if (attackerEnemy && attackerEnemy.alive) {
        const kbDir = {
          x: attackerEnemy.pos.x - player.pos.x,
          y: 0,
          z: attackerEnemy.pos.z - player.pos.z,
        };
        this.damageEnemy(
          attackerEnemy.id,
          stats.thornDamage,
          false,
          kbDir,
          14,
          events,
          null,
          onEnemyKilled,
        );
      } else if (this.boss && this.boss.alive) {
        this.damageBoss(stats.thornDamage, false, events, null, onEnemyKilled);
      }
    }

    if (player.hp <= 0) {
      if (stats.chronoCharges > player.chronoChargesUsed) {
        player.chronoChargesUsed += 1;
        player.hp = Math.max(1, Math.round(player.maxHp * 0.3));
        player.alive = true;
        player.invulnTimer = 2.5;

        const freezeRadiusSq = 32 * 32;
        for (let i = 0; i < this.enemies.length; i++) {
          const e = this.enemies[i];
          if (!e.alive) continue;
          const dx = e.pos.x - player.pos.x;
          const dz = e.pos.z - player.pos.z;
          if (dx * dx + dz * dz <= freezeRadiusSq) {
            e.statusSlowTimer = Math.max(e.statusSlowTimer, 4.0);
          }
        }

        events.vfx.push({
          kind: 'shockwave',
          pos: { x: player.pos.x, y: player.pos.y + 0.35, z: player.pos.z },
          radius: 16,
          color: 0xffe14d,
          duration: 0.75,
        });
        events.vfx.push({
          kind: 'level_up',
          pos: { x: player.pos.x, y: player.pos.y + 0.5, z: player.pos.z },
          radius: 8,
          color: 0xffe14d,
          duration: 0.85,
        });
        events.audio.push({ kind: 'shrine_activate', pitch: 0.85, volume: 1.0 });
        events.cameraShake = Math.max(events.cameraShake, 0.75);
        events.hitstop = Math.max(events.hitstop, 0.08);
        events.popups.push({
          pos: { x: player.pos.x, y: player.pos.y + player.height + 0.9, z: player.pos.z },
          amount: 0,
          isCrit: true,
          label: 'TIME STOP!',
          color: 0xffe14d,
        });
      } else {
        player.alive = false;
        events.gameOver = true;
        events.audio.push({ kind: 'game_over', pitch: 1.0, volume: 1.0 });
      }
    }
  }

  private scheduleBossAttack(
    boss: BossState,
    player: PlayerState,
    terrain: TerrainLike,
    rng: RNG,
    events: FrameEvents,
  ): void {
    const cfg = BOSS_MAP[boss.id];
    const isFrostWarden = boss.id === 'frost_warden';
    const kind: BossAttackKind = rng.pick(cfg.attackPool);
    const dx = player.pos.x - boss.pos.x;
    const dz = player.pos.z - boss.pos.z;
    const dist = Math.hypot(dx, dz) || 1;
    const dirX = dx / dist;
    const dirZ = dz / dist;

    if (kind === 'shockwave_slam') {
      // Leaps toward the player and creates an expanding jumpable shockwave ring.
      const targetPos: Vec3 = {
        x: boss.pos.x + dirX * Math.min(dist, 16),
        y: 0,
        z: boss.pos.z + dirZ * Math.min(dist, 16),
      };
      if (terrain.clampToArena) terrain.clampToArena(targetPos, 4);
      targetPos.y = terrain.sampleHeight(targetPos.x, targetPos.z);

      const telegraph: BossAttackTelegraph = {
        id: this.nextTelegraphId++,
        kind: 'shockwave_slam',
        shape: 'ring',
        pos: { ...targetPos },
        targetPos: { ...targetPos },
        radius: boss.phase === 2 ? 12 : 9.5,
        width: 2.0,
        length: 0,
        elapsed: 0,
        duration: boss.phase === 2 ? 0.95 : 1.1,
        damage: Math.round(boss.damage * 1.25),
        resolved: false,
      };
      boss.activeTelegraphs.push(telegraph);
      this.bossLeapStart = { ...boss.pos };
      this.bossLeapTarget = { ...targetPos };
      this.bossLeapDuration = telegraph.duration;
      this.bossLeapTimer = telegraph.duration;

      events.vfx.push({
        kind: 'telegraph_ring',
        pos: { ...targetPos },
        radius: telegraph.radius,
        color: isFrostWarden ? FROST_CYAN_COLOR : 0xff5533,
        duration: telegraph.duration,
      });
    } else if (kind === 'charge_dash') {
      const len = boss.phase === 2 ? 26 : 22;
      const targetPos: Vec3 = {
        x: boss.pos.x + dirX * len,
        y: terrain.sampleHeight(boss.pos.x + dirX * len, boss.pos.z + dirZ * len),
        z: boss.pos.z + dirZ * len,
      };
      const telegraph: BossAttackTelegraph = {
        id: this.nextTelegraphId++,
        kind: 'charge_dash',
        shape: 'line',
        pos: { ...boss.pos },
        targetPos,
        radius: boss.radius * 1.2,
        width: boss.radius * 2.1,
        length: len,
        elapsed: 0,
        duration: boss.phase === 2 ? 0.65 : 0.85,
        damage: Math.round(boss.damage * 1.15),
        resolved: false,
      };
      boss.activeTelegraphs.push(telegraph);
      boss.chargeDir.x = dirX;
      boss.chargeDir.y = dirZ;
      events.vfx.push({
        kind: 'telegraph_beam',
        pos: { ...boss.pos },
        targetPos: { ...targetPos },
        width: telegraph.width,
        color: isFrostWarden ? FROST_CYAN_COLOR : 0xff4040,
        duration: telegraph.duration,
      });
    } else if (kind === 'radial_orb_barrage') {
      // Boulder / frost orb volley with brief circle telegraph on boss.
      const telegraph: BossAttackTelegraph = {
        id: this.nextTelegraphId++,
        kind: 'radial_orb_barrage',
        shape: 'circle',
        pos: { ...boss.pos },
        targetPos: { ...player.pos },
        radius: 6.0,
        width: 0,
        length: 0,
        elapsed: 0,
        duration: 0.65,
        damage: Math.round(boss.damage * 0.85),
        resolved: false,
      };
      boss.activeTelegraphs.push(telegraph);
      events.vfx.push({
        kind: 'telegraph_ring',
        pos: { ...boss.pos },
        radius: 6.0,
        color: isFrostWarden ? FROST_CYAN_COLOR : cfg.accentColor,
        duration: telegraph.duration,
      });
    } else if (kind === 'sandstorm_pillars') {
      // Pharaoh sweeping sand pillars (gold/amber) OR Frost Warden glacial spires (icy cyan 0x54e3ff) + minion summon.
      const sweepEnd: Vec3 = {
        x: player.pos.x + dirX * 14,
        y: terrain.sampleHeight(player.pos.x, player.pos.z),
        z: player.pos.z + dirZ * 14,
      };
      const telegraph: BossAttackTelegraph = {
        id: this.nextTelegraphId++,
        kind: 'sandstorm_pillars',
        shape: 'line',
        pos: { ...boss.pos },
        targetPos: sweepEnd,
        radius: 3.4,
        width: 3.8,
        length: Math.hypot(sweepEnd.x - boss.pos.x, sweepEnd.z - boss.pos.z),
        elapsed: 0,
        duration: 0.9,
        damage: Math.round(boss.damage * 1.1),
        resolved: false,
      };
      boss.activeTelegraphs.push(telegraph);
      events.vfx.push({
        kind: 'telegraph_beam',
        pos: { ...boss.pos },
        targetPos: { ...sweepEnd },
        width: telegraph.width,
        color: isFrostWarden ? FROST_CYAN_COLOR : 0xffa629,
        duration: telegraph.duration,
      });
    } else if (kind === 'meteor_ring') {
      // Targeted solar / glacial meteor strikes around player.
      const count = boss.phase === 2 ? 5 : 3;
      for (let i = 0; i < count; i++) {
        const ang = (i / count) * Math.PI * 2 + rng.range(-0.3, 0.3);
        const rad = i === 0 ? 0 : rng.range(4.5, 9.5);
        const p: Vec3 = {
          x: player.pos.x + Math.cos(ang) * rad,
          y: 0,
          z: player.pos.z + Math.sin(ang) * rad,
        };
        if (terrain.clampToArena) terrain.clampToArena(p, 3);
        p.y = terrain.sampleHeight(p.x, p.z);
        const t: BossAttackTelegraph = {
          id: this.nextTelegraphId++,
          kind: 'meteor_ring',
          shape: 'circle',
          pos: p,
          targetPos: p,
          radius: 3.8,
          width: 0,
          length: 0,
          elapsed: 0,
          duration: 0.95 + i * 0.08,
          damage: Math.round(boss.damage * 1.05),
          resolved: false,
        };
        boss.activeTelegraphs.push(t);
        events.vfx.push({
          kind: 'telegraph_ring',
          pos: { ...p },
          radius: t.radius,
          color: isFrostWarden ? FROST_CYAN_COLOR : 0xff6229,
          duration: t.duration,
        });
      }
    }
  }

  private resolveBossTelegraph(
    boss: BossState,
    t: BossAttackTelegraph,
    player: PlayerState,
    stats: EffectiveStats,
    biome: BiomeConfig,
    terrain: TerrainLike,
    rng: RNG,
    events: FrameEvents,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    const cfg = BOSS_MAP[boss.id];
    const isFrostWarden = boss.id === 'frost_warden';

    if (t.kind === 'shockwave_slam') {
      boss.pos.x = t.targetPos.x;
      boss.pos.z = t.targetPos.z;
      boss.pos.y = terrain.sampleHeight(boss.pos.x, boss.pos.z);
      events.cameraShake = Math.max(events.cameraShake, 0.85);
      events.audio.push({ kind: 'boss_slam', pitch: isFrostWarden ? 1.08 : 0.9, volume: 1.0 });
      events.vfx.push({
        kind: 'shockwave',
        pos: { ...boss.pos },
        radius: t.radius,
        color: isFrostWarden ? FROST_CYAN_COLOR : cfg.accentColor,
        duration: 0.55,
      });

      // Expanding jumpable shockwave ring hazard
      this.bossHazards.push({
        id: this.nextEntityId++,
        kind: 'shock_ring',
        fromPlayer: false,
        weaponId: null,
        pos: { ...boss.pos },
        radius: 2.5,
        damage: t.damage,
        tickInterval: 0.25,
        tickTimer: 0,
        lifetime: 0,
        maxLifetime: 1.65,
        color: isFrostWarden ? FROST_CYAN_COLOR : 0xff5a2a,
        alive: true,
      });

      const dx = player.pos.x - boss.pos.x;
      const dz = player.pos.z - boss.pos.z;
      const dist = Math.hypot(dx, dz);
      const groundY = terrain.sampleHeight(player.pos.x, player.pos.z);
      if (dist <= boss.radius + 3.2 && player.pos.y - groundY < SHOCK_RING_JUMP_CLEARANCE) {
        this.damagePlayer(player, stats, t.damage, events, null, onEnemyKilled);
      }
    } else if (t.kind === 'charge_dash') {
      boss.chargeTimer = 0.58;
      events.audio.push({ kind: 'boss_slam', pitch: 1.2, volume: 0.75 });
    } else if (t.kind === 'radial_orb_barrage') {
      const count = isFrostWarden ? (boss.phase === 2 ? 14 : 10) : boss.phase === 2 ? 12 : 8;
      const baseAngle = Math.atan2(player.pos.z - boss.pos.z, player.pos.x - boss.pos.x);
      const orbColor = isFrostWarden ? FROST_CYAN_COLOR : cfg.accentColor;
      for (let i = 0; i < count; i++) {
        const ang = baseAngle + (i / count) * Math.PI * 2;
        const speed = boss.phase === 2 ? 17 : 14;
        this.enemyProjectiles.push({
          id: this.nextEntityId++,
          kind: 'boss_orb',
          weaponId: null,
          fromPlayer: false,
          pos: { x: boss.pos.x, y: boss.pos.y + 1.6, z: boss.pos.z },
          vel: { x: Math.cos(ang) * speed, y: 0, z: Math.sin(ang) * speed },
          radius: 0.85,
          damage: t.damage,
          critChance: 0,
          critMult: 1,
          knockback: 4,
          pierceRemaining: 0,
          hitIds: [],
          lifetime: 0,
          maxLifetime: 4.0,
          returning: false,
          homing: false,
          color: orbColor,
          spinAngle: 0,
          alive: true,
        });
      }
      events.audio.push({ kind: 'fire_cast', pitch: isFrostWarden ? 1.15 : 0.75, volume: 0.85 });
      events.vfx.push({
        kind: 'fire_burst',
        pos: { x: boss.pos.x, y: boss.pos.y + 1.8, z: boss.pos.z },
        color: orbColor,
        radius: 5.5,
        duration: 0.4,
      });
    } else if (t.kind === 'sandstorm_pillars') {
      // Sweeping line of sand/ice pillars + minion summon (Pharaoh: bone_runner; Frost Warden: spore_bat & bone_runner).
      const steps = boss.phase === 2 ? 5 : 4;
      const pillarColor = isFrostWarden ? FROST_CYAN_COLOR : 0xffa629;
      for (let i = 1; i <= steps; i++) {
        const u = i / steps;
        const px = t.pos.x + (t.targetPos.x - t.pos.x) * u;
        const pz = t.pos.z + (t.targetPos.z - t.pos.z) * u;
        const py = terrain.sampleHeight(px, pz);
        this.bossHazards.push({
          id: this.nextEntityId++,
          kind: 'sand_pillar',
          fromPlayer: false,
          weaponId: null,
          pos: { x: px, y: py, z: pz },
          radius: t.radius,
          damage: t.damage,
          tickInterval: 0.55,
          tickTimer: 0,
          lifetime: 0,
          maxLifetime: 2.2,
          color: pillarColor,
          alive: true,
        });
      }
      events.vfx.push({
        kind: 'fire_burst',
        pos: { ...t.targetPos },
        color: isFrostWarden ? FROST_CYAN_COLOR : 0xffb347,
        radius: 6,
        duration: 0.5,
      });
      events.audio.push({ kind: 'boss_slam', pitch: isFrostWarden ? 1.18 : 1.05, volume: 0.9 });

      const summonCount = Math.min(cfg.summonAddsCount, boss.phase === 2 ? 4 : 2);
      for (let i = 0; i < summonCount; i++) {
        const ang = rng.range(0, Math.PI * 2);
        const p: Vec3 = {
          x: boss.pos.x + Math.cos(ang) * rng.range(5, 9),
          y: 0,
          z: boss.pos.z + Math.sin(ang) * rng.range(5, 9),
        };
        if (terrain.clampToArena) terrain.clampToArena(p, 3.0);
        const summonArch: EnemyArchetype = isFrostWarden
          ? i % 2 === 0
            ? 'spore_bat'
            : 'bone_runner'
          : 'bone_runner';
        this.spawnEnemy(summonArch, p, terrain, biome, 1.15, false, true, this.bossRunMod);
      }
    } else if (t.kind === 'meteor_ring') {
      // Impact circle + radial sparks (icy cyan for Frost Warden, fiery orange for Pharaoh)
      events.vfx.push({
        kind: 'fire_burst',
        pos: { ...t.pos },
        color: isFrostWarden ? FROST_CYAN_COLOR : 0xff5a22,
        radius: t.radius,
        duration: 0.45,
      });
      events.audio.push({ kind: 'boss_slam', pitch: isFrostWarden ? 1.25 : 1.15, volume: 0.65 });
      const dx = player.pos.x - t.pos.x;
      const dz = player.pos.z - t.pos.z;
      if (dx * dx + dz * dz <= t.radius * t.radius) {
        this.damagePlayer(player, stats, t.damage, events, null, onEnemyKilled);
      }
      const orbCount = boss.phase === 2 ? 6 : 4;
      for (let i = 0; i < orbCount; i++) {
        const ang = (i / orbCount) * Math.PI * 2;
        this.enemyProjectiles.push({
          id: this.nextEntityId++,
          kind: 'boss_orb',
          weaponId: null,
          fromPlayer: false,
          pos: { x: t.pos.x, y: t.pos.y + 1.1, z: t.pos.z },
          vel: { x: Math.cos(ang) * 13, y: 0, z: Math.sin(ang) * 13 },
          radius: 0.72,
          damage: Math.round(boss.damage * 0.65),
          critChance: 0,
          critMult: 1,
          knockback: 2,
          pierceRemaining: 0,
          hitIds: [],
          lifetime: 0,
          maxLifetime: 2.8,
          returning: false,
          homing: false,
          color: isFrostWarden ? FROST_CYAN_COLOR : 0xff7733,
          spinAngle: 0,
          alive: true,
        });
      }
    }
  }

  private updateBoss(
    dt: number,
    player: PlayerState,
    stats: EffectiveStats,
    biome: BiomeConfig,
    terrain: TerrainLike,
    rng: RNG,
    events: FrameEvents,
    onEnemyKilled?: OnEnemyKillCallback,
    runMod?: EnemyRunModifiers,
  ): void {
    const boss = this.boss;
    if (!boss || !boss.alive) return;

    const cfg = BOSS_MAP[boss.id];
    boss.animPhase += dt * (boss.phase === 2 ? 5.2 : 3.6);
    if (boss.hitFlashTimer > 0) boss.hitFlashTimer = Math.max(0, boss.hitFlashTimer - dt);

    // Tier 3 Boss Arsenal Seal: crossing <= 66% or <= 33% HP locks secondary weapons for 10s
    const effectiveTier: TierLevel = runMod?.tier ?? this.bossTier;
    if (
      boss.hp > 0 &&
      TIER_MAP[effectiveTier]?.bossArsenalSeal &&
      player.weapons.length > 1
    ) {
      const hpRatio = boss.hp / Math.max(1, boss.maxHp);
      let triggeredSeal = false;
      for (let i = 0; i < this.arsenalSealThresholds.length; i++) {
        const threshold = this.arsenalSealThresholds[i];
        if (hpRatio <= threshold && !this.triggeredArsenalSeals.has(threshold)) {
          this.triggeredArsenalSeals.add(threshold);
          triggeredSeal = true;
        }
      }
      if (triggeredSeal) {
        player.sealedWeaponsTimer = ARSENAL_SEAL_DURATION;
        events.vfx.push({
          kind: 'portal_pulse',
          pos: { x: boss.pos.x, y: boss.pos.y + boss.height * 0.5, z: boss.pos.z },
          radius: 10,
          color: ARSENAL_SEAL_VFX_COLOR,
          duration: 0.75,
        });
        events.vfx.push({
          kind: 'shockwave',
          pos: { x: player.pos.x, y: player.pos.y + 0.3, z: player.pos.z },
          radius: 8,
          color: ARSENAL_SEAL_VFX_COLOR,
          duration: 0.6,
        });
        events.audio.push({ kind: 'boss_slam', pitch: 0.78, volume: 1.0 });
        events.cameraShake = Math.max(events.cameraShake, 0.65);
        events.popups.push({
          pos: { x: player.pos.x, y: player.pos.y + player.height + 0.9, z: player.pos.z },
          amount: 0,
          isCrit: true,
          label: 'ARSENAL SEALED! (10s)',
          color: ARSENAL_SEAL_POPUP_COLOR,
        });
      }
    }

    const dx = player.pos.x - boss.pos.x;
    const dz = player.pos.z - boss.pos.z;
    const dist = Math.hypot(dx, dz) || 0.001;
    boss.yaw = Math.atan2(dx, dz);

    // Handle active Leap Slam arc motion
    if (this.bossLeapTimer > 0 && this.bossLeapDuration > 0) {
      this.bossLeapTimer = Math.max(0, this.bossLeapTimer - dt);
      const u = 1 - this.bossLeapTimer / this.bossLeapDuration;
      boss.pos.x = this.bossLeapStart.x + (this.bossLeapTarget.x - this.bossLeapStart.x) * u;
      boss.pos.z = this.bossLeapStart.z + (this.bossLeapTarget.z - this.bossLeapStart.z) * u;
      const gY = terrain.sampleHeight(boss.pos.x, boss.pos.z);
      boss.pos.y = gY + Math.sin(u * Math.PI) * 9.5;
    } else if (boss.chargeTimer > 0) {
      // Rapid charge dash
      boss.chargeTimer = Math.max(0, boss.chargeTimer - dt);
      const chargeSpeed = boss.phase === 2 ? 32 : 26;
      boss.pos.x += boss.chargeDir.x * chargeSpeed * dt;
      boss.pos.z += boss.chargeDir.y * chargeSpeed * dt;
      if (terrain.clampToArena) terrain.clampToArena(boss.pos, boss.radius + 1);
      boss.pos.y = terrain.sampleHeight(boss.pos.x, boss.pos.z);
    } else {
      // Chase player smoothly
      const speedMult = boss.phase === 2 ? 1.24 : 1.0;
      const move = boss.speed * speedMult * dt;
      boss.pos.x += (dx / dist) * move;
      boss.pos.z += (dz / dist) * move;
      if (terrain.clampToArena) terrain.clampToArena(boss.pos, boss.radius + 1);
      boss.pos.y = terrain.sampleHeight(boss.pos.x, boss.pos.z);
    }

    // Contact damage with player
    const hitRange = boss.radius + player.radius + 0.35;
    if (dist <= hitRange && Math.abs(player.pos.y - boss.pos.y) < boss.height) {
      this.damagePlayer(player, stats, boss.damage, events, null, onEnemyKilled);
    }

    // Update telegraphs
    for (let i = boss.activeTelegraphs.length - 1; i >= 0; i--) {
      const t = boss.activeTelegraphs[i];
      t.elapsed += dt;
      if (!t.resolved && t.elapsed >= t.duration) {
        t.resolved = true;
        this.resolveBossTelegraph(boss, t, player, stats, biome, terrain, rng, events, onEnemyKilled);
        boss.activeTelegraphs.splice(i, 1);
      }
    }

    // Trigger next attack on cadence
    boss.attackCooldown -= dt;
    if (boss.attackCooldown <= 0 && boss.chargeTimer <= 0 && this.bossLeapTimer <= 0) {
      this.scheduleBossAttack(boss, player, terrain, rng, events);
      boss.attackCooldown = boss.phase === 2 ? cfg.phase2AttackInterval : cfg.attackInterval;
    }
  }

  private updateEnemyProjectilesAndHazards(
    dt: number,
    player: PlayerState,
    stats: EffectiveStats,
    terrain: TerrainLike,
    events: FrameEvents,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    // Enemy/Boss projectiles
    for (let i = this.enemyProjectiles.length - 1; i >= 0; i--) {
      const p = this.enemyProjectiles[i];
      p.lifetime += dt;
      if (!p.alive || p.lifetime >= p.maxLifetime) {
        this.enemyProjectiles.splice(i, 1);
        continue;
      }

      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      p.pos.y = terrain.sampleHeight(p.pos.x, p.pos.z) + 1.1;
      p.spinAngle += dt * 7;

      const dx = player.pos.x - p.pos.x;
      const dy = player.pos.y + player.height * 0.5 - p.pos.y;
      const dz = player.pos.z - p.pos.z;
      const hitR = p.radius + player.radius;
      if (dx * dx + dz * dz <= hitR * hitR && Math.abs(dy) < 1.8) {
        p.alive = false;
        this.damagePlayer(player, stats, p.damage, events, null, onEnemyKilled);
        this.enemyProjectiles.splice(i, 1);
      }
    }

    // Boss hazards (expanding jumpable shock_ring + sand_pillar)
    for (let i = this.bossHazards.length - 1; i >= 0; i--) {
      const h = this.bossHazards[i];
      h.lifetime += dt;
      if (!h.alive || h.lifetime >= h.maxLifetime) {
        this.bossHazards.splice(i, 1);
        continue;
      }

      if (h.kind === 'shock_ring') {
        h.radius += 15.5 * dt;
        const dist = Math.hypot(player.pos.x - h.pos.x, player.pos.z - h.pos.z);
        const groundY = terrain.sampleHeight(player.pos.x, player.pos.z);
        const clearance = player.pos.y - groundY;
        // Player can cleanly jump over the shockwave ring!
        if (
          Math.abs(dist - h.radius) <= SHOCK_RING_THICKNESS * 0.5 + player.radius &&
          clearance < SHOCK_RING_JUMP_CLEARANCE
        ) {
          this.damagePlayer(player, stats, h.damage, events, null, onEnemyKilled);
        }
      } else if (h.kind === 'sand_pillar') {
        h.tickTimer -= dt;
        if (h.tickTimer <= 0) {
          h.tickTimer = h.tickInterval;
          const dx = player.pos.x - h.pos.x;
          const dz = player.pos.z - h.pos.z;
          if (dx * dx + dz * dz <= h.radius * h.radius) {
            this.damagePlayer(player, stats, h.damage, events, null, onEnemyKilled);
          }
        }
      }
    }
  }

  /**
   * Advances wave director, Final Swarm Phantom wave, straggler recycling,
   * enemy AI + SpatialHash separation, contact damage, and Boss AI.
   */
  update(
    dt: number,
    player: PlayerState,
    stats: EffectiveStats,
    biome: BiomeConfig,
    stageTime: number,
    endless: boolean,
    terrain: TerrainLike,
    rng: RNG,
    events: FrameEvents,
    onEnemyKilled?: OnEnemyKillCallback,
    runMod?: EnemyRunModifiers,
  ): void {
    if (dt <= 0) return;

    const scaling = this.resolveRunScaling(runMod);
    const effectiveStageDuration = scaling.stageDurationOverride ?? biome.stageDuration;
    const difficultyMult = this.getDifficultyMult(
      biome.stageIndex,
      stageTime,
      endless,
      player.shrineBonuses.curseDifficultyMult,
      effectiveStageDuration,
    );

    // 1. Elite milestones at 60s, 120s, 180s
    for (let i = 0; i < ELITE_MILESTONE_TIMES.length; i++) {
      const m = ELITE_MILESTONE_TIMES[i];
      if (stageTime >= m && !this.triggeredMilestones.has(m)) {
        this.triggeredMilestones.add(m);
        const packCount = m >= 180 ? 3 : m >= 120 ? 2 : 1;
        this.spawnElitePack(player.pos, packCount, terrain, rng, biome, difficultyMult, runMod);
        events.audio.push({ kind: 'boss_spawn', pitch: 1.3, volume: 0.75 });
      }
    }

    // 2. Wave Director spawning (accelerates toward stageDuration and beyond in Endless)
    const baseDesiredPerSec = endless
      ? Math.min(22, 6.5 + stageTime / 28)
      : Math.min(14, 2.2 + (stageTime / Math.max(1, effectiveStageDuration)) * 9.5 + biome.stageIndex * 2.0);
    const desiredPerSec = Math.min(30, baseDesiredPerSec * scaling.spawnRateMult);
    this.spawnAccumulator += desiredPerSec * dt;

    let spawnAttempts = 0;
    while (this.spawnAccumulator >= 1 && spawnAttempts < 14) {
      this.spawnAccumulator -= 1;
      spawnAttempts++;
      if (this.enemies.length >= MAX_ACTIVE_ENEMIES) break;
      const arch = this.pickArchetype(biome, stageTime, biome.stageIndex, endless, rng);
      const pos = this.pickSpawnPosition(player.pos, player.yaw, 28, 46, true, terrain, rng);
      this.spawnEnemy(arch, pos, terrain, biome, difficultyMult, false, false, runMod);
    }

    // 2b. Final Swarm Ghost Wave: relentless fast glowing 'phantom' wraiths scaling over overtime
    const bossDefeated = this.boss !== null && !this.boss.alive;
    if (runMod?.finalSwarmActive && !bossDefeated) {
      const overtimeSec = Math.max(0, stageTime - effectiveStageDuration);
      const phantomPerSec = Math.min(18, (2.8 + overtimeSec * 0.14) * scaling.spawnRateMult);
      this.phantomSpawnAccumulator += phantomPerSec * dt;

      let phantomAttempts = 0;
      const overtimeDiffMult = 1 + overtimeSec / 45;
      const overtimeSpeedMult = Math.min(1.45, 1 + overtimeSec / 120);

      while (this.phantomSpawnAccumulator >= 1 && phantomAttempts < 10) {
        this.phantomSpawnAccumulator -= 1;
        phantomAttempts++;

        if (this.enemies.length >= MAX_ACTIVE_ENEMIES) {
          if (!this.evictFarthestNonPhantom(player.pos)) {
            break;
          }
        }

        const pos = this.pickSpawnPosition(player.pos, player.yaw, 22, 38, false, terrain, rng);
        const phantom = this.spawnEnemy(
          'phantom',
          pos,
          terrain,
          biome,
          difficultyMult * overtimeDiffMult,
          false,
          false,
          runMod,
        );
        if (phantom) {
          phantom.speed *= overtimeSpeedMult;
        }
      }
    } else {
      this.phantomSpawnAccumulator = 0;
    }

    // 3. Remove dead enemies & rebuild SpatialHash
    this.spatialHash.clear();
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.alive) {
        this.enemyById.delete(e.id);
        this.enemies.splice(i, 1);
        continue;
      }
      this.spatialHash.insert(e.id, e.pos.x, e.pos.z);
    }

    // 4. Move enemies, recycle stragglers > 65u away, apply separation, contact damage
    const recycleSq = RECYCLE_DISTANCE * RECYCLE_DISTANCE;
    const px = player.pos.x;
    const pz = player.pos.z;

    for (let i = 0; i < this.enemies.length; i++) {
      const e = this.enemies[i];
      if (!e.alive) continue;

      if (e.hitFlashTimer > 0) e.hitFlashTimer = Math.max(0, e.hitFlashTimer - dt);
      if (e.knockbackTimer > 0) e.knockbackTimer = Math.max(0, e.knockbackTimer - dt);
      if (e.attackCooldown > 0) e.attackCooldown = Math.max(0, e.attackCooldown - dt);
      const isSlowed = e.statusSlowTimer > 0;
      if (isSlowed) e.statusSlowTimer = Math.max(0, e.statusSlowTimer - dt);

      if (e.statusBurnTimer > 0) {
        e.statusBurnTimer = Math.max(0, e.statusBurnTimer - dt);
        if (Math.floor((e.statusBurnTimer + dt) * 2) !== Math.floor(e.statusBurnTimer * 2)) {
          this.damageEnemy(e.id, e.statusBurnDps * 0.5, false, null, 0, events, 'flamewalker', onEnemyKilled);
          if (!e.alive) continue;
        }
      }

      const toPx = px - e.pos.x;
      const toPz = pz - e.pos.z;
      const distSq = toPx * toPx + toPz * toPz;

      // Recycle distant stragglers forward around the player so swarms remain dense
      if (distSq > recycleSq) {
        const nextPos = this.pickSpawnPosition(player.pos, player.yaw, 28, 44, true, terrain, rng);
        e.pos.x = nextPos.x;
        e.pos.z = nextPos.z;
        e.pos.y = e.flying ? nextPos.y + e.hoverHeight : nextPos.y;
        e.vel.x = 0;
        e.vel.z = 0;
      }

      const dx = px - e.pos.x;
      const dz = pz - e.pos.z;
      const dist = Math.hypot(dx, dz) || 0.001;
      const dirX = dx / dist;
      const dirZ = dz / dist;
      e.yaw = Math.atan2(dirX, dirZ);

      // Broadphase separation force via SpatialHash
      let sepX = 0;
      let sepZ = 0;
      const queryR = e.radius * 2 + SEPARATION_RADIUS_PADDING;
      this.spatialHash.queryRadius(e.pos.x, e.pos.z, queryR, this.neighborIds);
      for (let j = 0; j < this.neighborIds.length; j++) {
        const otherId = this.neighborIds[j];
        if (otherId === e.id) continue;
        const other = this.enemyById.get(otherId);
        if (!other || !other.alive) continue;
        const sdx = e.pos.x - other.pos.x;
        const sdz = e.pos.z - other.pos.z;
        const minDist = e.radius + other.radius + 0.1;
        const sDistSq = sdx * sdx + sdz * sdz;
        if (sDistSq > 0.0001 && sDistSq < minDist * minDist) {
          const sDist = Math.sqrt(sDistSq);
          const strength = (minDist - sDist) / minDist;
          sepX += (sdx / sDist) * strength * 6.5;
          sepZ += (sdz / sDist) * strength * 6.5;
        }
      }

      const slowFactor = isSlowed ? 0.55 : 1.0;
      const targetVx = dirX * e.speed * slowFactor + sepX;
      const targetVz = dirZ * e.speed * slowFactor + sepZ;
      const accel = e.knockbackTimer > 0 ? 3.5 : 8.5;
      const blend = Math.min(1, accel * dt);

      e.vel.x += (targetVx - e.vel.x) * blend;
      e.vel.z += (targetVz - e.vel.z) * blend;
      e.pos.x += e.vel.x * dt;
      e.pos.z += e.vel.z * dt;

      if (terrain.clampToArena) {
        terrain.clampToArena(e.pos, e.radius + 0.5);
      }

      const groundY = terrain.sampleHeight(e.pos.x, e.pos.z);
      e.animPhase += dt * (e.flying ? 7.5 : 4.2 + e.speed * 0.45);
      if (e.flying) {
        const targetY = groundY + e.hoverHeight + Math.sin(e.animPhase) * 0.35;
        e.pos.y += (targetY - e.pos.y) * Math.min(1, 7 * dt);
      } else {
        e.pos.y += (groundY - e.pos.y) * Math.min(1, 18 * dt);
      }

      // Player contact damage check
      const contactR = e.radius + player.radius + 0.15;
      const vDist = Math.abs(player.pos.y - e.pos.y);
      if (dist <= contactR && vDist < (e.flying ? 2.4 : e.height + 0.6)) {
        if (e.attackCooldown <= 0) {
          this.damagePlayer(player, stats, e.damage, events, e, onEnemyKilled);
          e.attackCooldown = ENEMY_MAP[e.archetype].attackCooldown;
        }
      }
    }

    // 5. Update Boss + Boss projectiles/hazards
    this.updateBoss(dt, player, stats, biome, terrain, rng, events, onEnemyKilled, runMod);
    this.updateEnemyProjectilesAndHazards(dt, player, stats, terrain, events, onEnemyKilled);
  }
}
