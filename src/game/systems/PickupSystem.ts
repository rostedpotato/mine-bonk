import type { RNG } from '../core/RNG';
import type {
  EffectiveStats,
  FrameEvents,
  PickupEntity,
  PickupKind,
  PlayerState,
  Vec3,
} from '../types';
import { xpForLevel } from './DraftSystem';

export interface TerrainLike {
  sampleHeight(x: number, z: number): number;
  arenaRadius?: number;
  wallStartRadius?: number;
  clampToArena?(pos: Vec3, padding?: number): boolean;
}

export interface PickupCollectSummary {
  xpCollected: number;
  silverCollected: number;
  goldCollected: number;
  healthCollected: number;
  levelsGained: number;
  streak: number;
}

const DEFAULT_PICKUP_VALUES: Record<PickupKind, number> = {
  xp_blue: 1,
  xp_green: 5,
  xp_gold: 20,
  xp_red: 50,
  silver: 1,
  gold: 5,
  health: 22,
};

const MAX_POOL_SIZE = 420;
const GRAVITY = -26;
const COLLECT_RADIUS = 1.65;
const STREAK_RESET_TIME = 1.25;

/**
 * Pooled pickup simulation supporting XP gems, Silver coins, and Health orbs
 * with terrain bounce physics, magnetic attraction, global Magnet Shrine vortex,
 * ascending XP streak chime pitch, and automatic level-up triggering.
 */
export class PickupSystem {
  private readonly pool: PickupEntity[] = [];
  private nextId = 1;
  private xpStreak = 0;
  private xpStreakTimer = 0;
  private magnetVortexTimer = 0;

  getPickups(): readonly PickupEntity[] {
    return this.pool;
  }

  getStreak(): number {
    return this.xpStreak;
  }

  reset(): void {
    this.pool.length = 0;
    this.nextId = 1;
    this.xpStreak = 0;
    this.xpStreakTimer = 0;
    this.magnetVortexTimer = 0;
  }

  private allocateSlot(): PickupEntity {
    for (let i = 0; i < this.pool.length; i++) {
      if (!this.pool[i].alive) {
        return this.pool[i];
      }
    }

    if (this.pool.length < MAX_POOL_SIZE) {
      const entity: PickupEntity = {
        id: 0,
        kind: 'xp_blue',
        pos: { x: 0, y: 0, z: 0 },
        vel: { x: 0, y: 0, z: 0 },
        value: 1,
        magnetized: false,
        lifetime: 0,
        bobPhase: 0,
        alive: false,
      };
      this.pool.push(entity);
      return entity;
    }

    // Pool full: merge value into oldest unmagnetized low-tier XP gem or reclaim oldest slot.
    let reclaim = this.pool[0];
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.magnetized && p.kind === 'xp_blue') {
        reclaim = p;
        break;
      }
      if (p.lifetime > reclaim.lifetime) {
        reclaim = p;
      }
    }
    return reclaim;
  }

  /**
   * Spawns a single pickup with an optional bouncy arc impulse.
   */
  spawnPickup(
    kind: PickupKind,
    x: number,
    y: number,
    z: number,
    value?: number,
    rng?: RNG,
  ): PickupEntity {
    const slot = this.allocateSlot();
    const angle = rng ? rng.range(0, Math.PI * 2) : (this.nextId * 2.39996) % (Math.PI * 2);
    const speed = rng ? rng.range(1.6, 4.4) : 2.2;
    const up = rng ? rng.range(4.2, 6.8) : 4.8;

    slot.id = this.nextId++;
    slot.kind = kind;
    slot.pos.x = x;
    slot.pos.y = y + 0.45;
    slot.pos.z = z;
    slot.vel.x = Math.cos(angle) * speed;
    slot.vel.y = up;
    slot.vel.z = Math.sin(angle) * speed;
    slot.value = value !== undefined ? value : DEFAULT_PICKUP_VALUES[kind];
    slot.magnetized = this.magnetVortexTimer > 0 && kind !== 'health';
    slot.lifetime = 0;
    slot.bobPhase = rng ? rng.range(0, Math.PI * 2) : 0;
    slot.alive = true;
    return slot;
  }

  /**
   * Spawns enemy loot decomposed into XP gems, Silver coins, optional Gold coins, and optional Health orb.
   */
  spawnLoot(
    x: number,
    y: number,
    z: number,
    xpValue: number,
    silverAmount: number,
    healthChance: number,
    rng: RNG,
    goldAmount = 0,
  ): void {
    let remainingXp = Math.max(0, Math.round(xpValue));
    if (remainingXp > 0) {
      if (remainingXp <= 16) {
        const kind: PickupKind = remainingXp >= 5 ? 'xp_green' : 'xp_blue';
        this.spawnPickup(kind, x, y, z, remainingXp, rng);
      } else {
        const maxOrbs = 6;
        let spawned = 0;
        while (remainingXp > 0 && spawned < maxOrbs) {
          spawned++;
          const isLast = spawned === maxOrbs;
          if (remainingXp >= 50) {
            const val = isLast ? remainingXp : 50;
            this.spawnPickup('xp_red', x, y, z, val, rng);
            remainingXp -= val;
          } else if (remainingXp >= 20) {
            const val = isLast ? remainingXp : 20;
            this.spawnPickup('xp_gold', x, y, z, val, rng);
            remainingXp -= val;
          } else if (remainingXp >= 5) {
            const val = isLast ? remainingXp : 5;
            this.spawnPickup('xp_green', x, y, z, val, rng);
            remainingXp -= val;
          } else {
            this.spawnPickup('xp_blue', x, y, z, remainingXp, rng);
            remainingXp = 0;
          }
        }
      }
    }

    const totalSilver = Math.max(0, Math.round(silverAmount));
    if (totalSilver > 0) {
      const coinCount = totalSilver >= 20 ? 3 : totalSilver >= 8 ? 2 : 1;
      const base = Math.floor(totalSilver / coinCount);
      let rem = totalSilver - base * coinCount;
      for (let i = 0; i < coinCount; i++) {
        const val = base + (rem > 0 ? 1 : 0);
        rem = Math.max(0, rem - 1);
        this.spawnPickup('silver', x, y, z, val, rng);
      }
    }

    let remainingGold = Math.max(0, Math.round(goldAmount));
    if (remainingGold > 0) {
      const maxGoldCoins = 8;
      let spawnedGold = 0;
      while (remainingGold > 0 && spawnedGold < maxGoldCoins) {
        spawnedGold++;
        const isLast = spawnedGold === maxGoldCoins;
        if (isLast) {
          this.spawnPickup('gold', x, y, z, remainingGold, rng);
          remainingGold = 0;
        } else if (remainingGold >= 10) {
          this.spawnPickup('gold', x, y, z, 10, rng);
          remainingGold -= 10;
        } else if (remainingGold >= 5) {
          this.spawnPickup('gold', x, y, z, 5, rng);
          remainingGold -= 5;
        } else {
          this.spawnPickup('gold', x, y, z, remainingGold, rng);
          remainingGold = 0;
        }
      }
    }

    if (healthChance > 0 && rng.chance(healthChance)) {
      this.spawnPickup('health', x, y, z, DEFAULT_PICKUP_VALUES.health, rng);
    }
  }

  /**
   * Triggers a global Magnet Shrine vortex pulling all active XP & Silver pickups to the player.
   */
  triggerMagnetAll(): number {
    let count = 0;
    this.magnetVortexTimer = 1.6;
    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.alive || p.kind === 'health') continue;
      p.magnetized = true;
      count++;
    }
    return count;
  }

  update(
    dt: number,
    player: PlayerState,
    stats: Pick<EffectiveStats, 'pickupRadius' | 'xpGainMult' | 'silverMult'>,
    terrain: TerrainLike,
    events: FrameEvents,
  ): PickupCollectSummary {
    const summary: PickupCollectSummary = {
      xpCollected: 0,
      silverCollected: 0,
      goldCollected: 0,
      healthCollected: 0,
      levelsGained: 0,
      streak: this.xpStreak,
    };

    if (dt <= 0) return summary;

    if (this.xpStreakTimer > 0) {
      this.xpStreakTimer -= dt;
      if (this.xpStreakTimer <= 0) {
        this.xpStreak = 0;
      }
    }

    if (this.magnetVortexTimer > 0) {
      this.magnetVortexTimer = Math.max(0, this.magnetVortexTimer - dt);
    }

    const px = player.pos.x;
    const py = player.pos.y + player.height * 0.5;
    const pz = player.pos.z;
    const radiusSq = stats.pickupRadius * stats.pickupRadius;
    const collectSq = COLLECT_RADIUS * COLLECT_RADIUS;

    for (let i = 0; i < this.pool.length; i++) {
      const p = this.pool[i];
      if (!p.alive) continue;

      p.lifetime += dt;
      p.bobPhase += dt * 3.8;

      const dx = px - p.pos.x;
      const dy = py - p.pos.y;
      const dz = pz - p.pos.z;
      const distSqXZ = dx * dx + dz * dz;

      if (!p.magnetized && (distSqXZ <= radiusSq || (this.magnetVortexTimer > 0 && p.kind !== 'health'))) {
        // Only pull health orbs when player is missing HP (or within tight range).
        if (p.kind !== 'health' || player.hp < player.maxHp) {
          p.magnetized = true;
        }
      }

      if (p.magnetized) {
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.001;
        const nx = dx / dist;
        const ny = dy / dist;
        const nz = dz / dist;
        // Smooth magnetic acceleration ramping up with proximity and vortex state.
        const targetSpeed = this.magnetVortexTimer > 0 ? 44 : 18 + Math.max(0, 14 - dist) * 1.4;
        const accel = this.magnetVortexTimer > 0 ? 18 : 10;
        const blend = Math.min(1, accel * dt);
        p.vel.x += (nx * targetSpeed - p.vel.x) * blend;
        p.vel.y += (ny * targetSpeed - p.vel.y) * blend;
        p.vel.z += (nz * targetSpeed - p.vel.z) * blend;

        p.pos.x += p.vel.x * dt;
        p.pos.y += p.vel.y * dt;
        p.pos.z += p.vel.z * dt;
      } else {
        // Bouncy gravity physics resting cleanly above sampled terrain.
        p.vel.y += GRAVITY * dt;
        p.pos.x += p.vel.x * dt;
        p.pos.y += p.vel.y * dt;
        p.pos.z += p.vel.z * dt;

        const drag = Math.exp(-5.5 * dt);
        p.vel.x *= drag;
        p.vel.z *= drag;

        const groundY = terrain.sampleHeight(p.pos.x, p.pos.z) + 0.35;
        if (p.pos.y < groundY) {
          p.pos.y = groundY;
          if (p.vel.y < -1.5) {
            p.vel.y = -p.vel.y * 0.42;
            p.vel.x *= 0.65;
            p.vel.z *= 0.65;
          } else {
            p.vel.y = 0;
          }
        }
      }

      if (terrain.clampToArena) {
        terrain.clampToArena(p.pos, 1.0);
      }

      // Check collection distance
      const cdx = px - p.pos.x;
      const cdy = py - p.pos.y;
      const cdz = pz - p.pos.z;
      if (cdx * cdx + cdy * cdy + cdz * cdz <= collectSq) {
        p.alive = false;
        if (p.kind === 'silver') {
          const amount = Math.max(1, Math.round(p.value * stats.silverMult));
          player.silver += amount;
          summary.silverCollected += amount;
          events.audio.push({ kind: 'pickup_silver', pitch: 1.0 + (p.value >= 10 ? 0.15 : 0), volume: 0.7 });
        } else if (p.kind === 'gold') {
          const amount = Math.max(1, Math.round(p.value));
          player.gold += amount;
          summary.goldCollected += amount;
          events.audio.push({ kind: 'pickup_gold', pitch: 1.0 + (amount >= 10 ? 0.12 : 0), volume: 0.78 });
        } else if (p.kind === 'health') {
          const heal = Math.round(p.value);
          player.hp = Math.min(player.maxHp, player.hp + heal);
          summary.healthCollected += heal;
          events.audio.push({ kind: 'pickup_health', pitch: 1.0, volume: 0.85 });
          events.vfx.push({ kind: 'heal', pos: { ...player.pos }, color: 0x52f27a, radius: 1.8, duration: 0.4 });
          events.popups.push({
            pos: { x: player.pos.x, y: player.pos.y + player.height + 0.4, z: player.pos.z },
            amount: heal,
            isCrit: false,
            isHeal: true,
          });
        } else {
          const xp = Math.max(1, Math.round(p.value * stats.xpGainMult));
          player.xp += xp;
          summary.xpCollected += xp;
          this.xpStreak = Math.min(24, this.xpStreak + 1);
          this.xpStreakTimer = STREAK_RESET_TIME;
          const pitch = Math.min(2.0, 0.95 + this.xpStreak * 0.045);
          events.audio.push({ kind: 'pickup_xp', pitch, volume: 0.55 });
        }
      }
    }

    // Handle level-up threshold crossing(s)
    if (player.xpToNext <= 0) {
      player.xpToNext = xpForLevel(player.level);
    }
    while (player.xp >= player.xpToNext) {
      player.xp -= player.xpToNext;
      player.level += 1;
      player.pendingLevelUps += 1;
      player.xpToNext = xpForLevel(player.level);
      summary.levelsGained += 1;
      events.levelUpTriggered = true;
      events.audio.push({ kind: 'level_up', pitch: 1.0, volume: 0.95 });
      events.vfx.push({
        kind: 'level_up',
        pos: { ...player.pos },
        color: 0xffdc55,
        radius: 4.5,
        duration: 0.65,
      });
    }

    summary.streak = this.xpStreak;
    return summary;
  }
}
