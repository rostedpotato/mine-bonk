import type { RNG } from '../core/RNG';
import { computeWeaponStats, WEAPON_MAP } from '../data/weapons';
import type {
  EffectiveStats,
  EnemyEntity,
  FrameEvents,
  HazardZone,
  PlayerState,
  ProjectileEntity,
  Vec3,
  WeaponId,
  WeaponSlot,
} from '../types';
import type { EnemySystem, OnEnemyKillCallback, TerrainLike } from './EnemySystem';
import { rollCrit } from './StatsCalculator';

export type OnDamageAreaCallback = (x: number, z: number, radius: number, damage: number) => void;

export interface OrbitBladeInfo {
  x: number;
  y: number;
  z: number;
  angle: number;
  radius: number;
}

const MAX_PROJECTILES = 120;
const MAX_HAZARDS = 90;
const BASE_VAMPIRE_CRIT_COOLDOWN = 0.28;
const CURSED_DOLL_INTERVAL = 4.0;
const CURSED_DOLL_RANGE = 22.0;

interface GravityWellMeta {
  pullRadius: number;
  pullForce: number;
  tickTimer: number;
}

/**
 * Executes all 12 auto-weapons on cooldown timers, simulates projectiles & ground hazards
 * with SpatialHash broadphase hit detection, handles crits, Vampire Fang heal-on-crit +
 * lifestealOnKill, Chain Capacitor lightning procs, Moldy Cheese toxic burn procs,
 * Cursed Doll periodic necrotic curses, Stomp Cleats landing bonks, and pot shattering.
 */
export class WeaponSystem {
  private readonly projectiles: ProjectileEntity[] = [];
  private readonly hazards: HazardZone[] = [];
  private readonly orbitBladePositions: OrbitBladeInfo[] = [];
  private readonly queryOut: number[] = [];
  private readonly orbitHitCooldowns = new Map<number, number>();
  private readonly aegisHitCooldowns = new Map<number, number>();
  private readonly gravityWellMeta = new Map<number, GravityWellMeta>();

  private nextId = 1;
  private vampireCritCooldown = 0;
  private cursedDollTimer = 0;

  getProjectiles(): readonly ProjectileEntity[] {
    return this.projectiles;
  }

  getHazards(): readonly HazardZone[] {
    return this.hazards;
  }

  getOrbitBladePositions(): readonly OrbitBladeInfo[] {
    return this.orbitBladePositions;
  }

  reset(): void {
    this.projectiles.length = 0;
    this.hazards.length = 0;
    this.orbitBladePositions.length = 0;
    this.queryOut.length = 0;
    this.orbitHitCooldowns.clear();
    this.aegisHitCooldowns.clear();
    this.gravityWellMeta.clear();
    this.nextId = 1;
    this.vampireCritCooldown = 0;
    this.cursedDollTimer = 0;
  }

  private getEffectiveCritDamage(stats: EffectiveStats, weaponCritMult: number): number {
    // Baseline weapon critMult is ~1.85; Katana (2.35) adds +0.5x above player's critDamage!
    return stats.critDamage + Math.max(0, weaponCritMult - 1.85);
  }

  private findNearestEnemies(
    x: number,
    z: number,
    maxRange: number,
    count: number,
    enemySystem: EnemySystem,
    excludeIds?: Set<number>,
  ): Array<{ kind: 'enemy'; enemy: EnemyEntity; distSq: number } | { kind: 'boss'; distSq: number }> {
    const hash = enemySystem.getSpatialHash();
    hash.queryRadius(x, z, maxRange, this.queryOut);
    const list: Array<{ kind: 'enemy'; enemy: EnemyEntity; distSq: number } | { kind: 'boss'; distSq: number }> = [];

    for (let i = 0; i < this.queryOut.length; i++) {
      const id = this.queryOut[i];
      if (excludeIds && excludeIds.has(id)) continue;
      const e = enemySystem.getEnemyById(id);
      if (!e || !e.alive) continue;
      const dx = e.pos.x - x;
      const dz = e.pos.z - z;
      list.push({ kind: 'enemy', enemy: e, distSq: dx * dx + dz * dz });
    }

    const boss = enemySystem.getBoss();
    if (boss && boss.alive && (!excludeIds || !excludeIds.has(boss.entityId))) {
      const dx = boss.pos.x - x;
      const dz = boss.pos.z - z;
      const dSq = dx * dx + dz * dz;
      if (dSq <= (maxRange + boss.radius) * (maxRange + boss.radius)) {
        list.push({ kind: 'boss', distSq: dSq });
      }
    }

    list.sort((a, b) => a.distSq - b.distSq);
    return count > 0 ? list.slice(0, count) : list;
  }

  private applyHitToEnemy(
    enemy: EnemyEntity,
    rawDamage: number,
    weaponCritMult: number,
    knockbackDir: Vec3 | null,
    knockbackForce: number,
    weaponSlot: WeaponSlot | null,
    weaponId: WeaponId | null,
    stats: EffectiveStats,
    player: PlayerState,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onEnemyKilled?: OnEnemyKillCallback,
    allowChainProc = true,
  ): void {
    const crit = rollCrit(stats.critChance, this.getEffectiveCritDamage(stats, weaponCritMult), rng);
    const finalDamage = rawDamage * crit.mult;

    // Vampire Fang heal-on-crit (rate-limited so multi-hit AoE stays balanced)
    if (crit.isCrit && (player.relics.vampire_fang ?? 0) > 0 && this.vampireCritCooldown <= 0) {
      const stacks = player.relics.vampire_fang ?? 0;
      const heal = Math.max(1, stacks);
      if (player.hp < player.maxHp) {
        player.hp = Math.min(player.maxHp, player.hp + heal);
      }
      this.vampireCritCooldown = BASE_VAMPIRE_CRIT_COOLDOWN;
    }

    const res = enemySystem.damageEnemy(
      enemy.id,
      finalDamage,
      crit.isCrit,
      knockbackDir,
      knockbackForce,
      events,
      weaponId,
      onEnemyKilled,
    );

    if (weaponSlot && res.hit) {
      weaponSlot.damageDealt += res.damageApplied;
    }

    // Moldy Cheese toxic burn DoT proc
    if (res.hit && enemy.alive && stats.poisonChance > 0 && rng.chance(stats.poisonChance)) {
      enemy.statusBurnTimer = Math.max(enemy.statusBurnTimer, 3.5);
      enemy.statusBurnDps = Math.max(enemy.statusBurnDps, Math.max(8, finalDamage * 0.22));
    }

    if (res.killed && stats.lifestealOnKill > 0 && player.hp < player.maxHp) {
      player.hp = Math.min(player.maxHp, player.hp + stats.lifestealOnKill);
    }

    // Chain Capacitor bonus lightning proc
    if (allowChainProc && res.hit && stats.chainChance > 0 && stats.chainCount > 0 && rng.chance(stats.chainChance)) {
      this.triggerChainArc(
        enemy.pos,
        enemy.id,
        finalDamage * 0.65,
        stats.chainCount,
        7.5,
        stats,
        player,
        enemySystem,
        events,
        rng,
        onEnemyKilled,
        weaponSlot,
        weaponId ?? 'lightning_rod',
      );
    }
  }

  private applyHitToBoss(
    rawDamage: number,
    weaponCritMult: number,
    weaponSlot: WeaponSlot | null,
    weaponId: WeaponId | null,
    stats: EffectiveStats,
    player: PlayerState,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    const boss = enemySystem.getBoss();
    if (!boss || !boss.alive) return;
    const crit = rollCrit(stats.critChance, this.getEffectiveCritDamage(stats, weaponCritMult), rng);
    const finalDamage = rawDamage * crit.mult;

    if (crit.isCrit && (player.relics.vampire_fang ?? 0) > 0 && this.vampireCritCooldown <= 0) {
      const stacks = player.relics.vampire_fang ?? 0;
      if (player.hp < player.maxHp) {
        player.hp = Math.min(player.maxHp, player.hp + Math.max(1, stacks));
      }
      this.vampireCritCooldown = BASE_VAMPIRE_CRIT_COOLDOWN;
    }

    const res = enemySystem.damageBoss(finalDamage, crit.isCrit, events, weaponId, onEnemyKilled);
    if (weaponSlot && res.hit) {
      weaponSlot.damageDealt += res.damageApplied;
    }
    if (res.killed && stats.lifestealOnKill > 0 && player.hp < player.maxHp) {
      player.hp = Math.min(player.maxHp, player.hp + stats.lifestealOnKill);
    }
  }

  private triggerChainArc(
    origin: Vec3,
    initialEnemyId: number,
    chainDamage: number,
    maxJumps: number,
    jumpRadius: number,
    stats: EffectiveStats,
    player: PlayerState,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onEnemyKilled?: OnEnemyKillCallback,
    weaponSlot: WeaponSlot | null = null,
    sourceWeaponId: WeaponId = 'lightning_rod',
  ): void {
    const visited = new Set<number>([initialEnemyId]);
    let currPos: Vec3 = { x: origin.x, y: origin.y + 1.0, z: origin.z };

    for (let jump = 0; jump < maxJumps; jump++) {
      const next = this.findNearestEnemies(currPos.x, currPos.z, jumpRadius, 1, enemySystem, visited)[0];
      if (!next) break;
      if (next.kind === 'enemy') {
        visited.add(next.enemy.id);
        const targetPos: Vec3 = {
          x: next.enemy.pos.x,
          y: next.enemy.pos.y + next.enemy.height * 0.6,
          z: next.enemy.pos.z,
        };
        events.vfx.push({
          kind: 'lightning',
          pos: { ...currPos },
          targetPos,
          color: 0x54d9ff,
          duration: 0.2,
        });
        this.applyHitToEnemy(
          next.enemy,
          chainDamage,
          1.85,
          null,
          2,
          weaponSlot,
          sourceWeaponId,
          stats,
          player,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
          false,
        );
        currPos = targetPos;
      } else {
        const boss = enemySystem.getBoss();
        if (!boss || !boss.alive) break;
        visited.add(boss.entityId);
        const targetPos: Vec3 = { x: boss.pos.x, y: boss.pos.y + boss.height * 0.6, z: boss.pos.z };
        events.vfx.push({
          kind: 'lightning',
          pos: { ...currPos },
          targetPos,
          color: 0x54d9ff,
          duration: 0.2,
        });
        this.applyHitToBoss(
          chainDamage,
          1.85,
          weaponSlot,
          sourceWeaponId,
          stats,
          player,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
        );
        currPos = targetPos;
      }
    }
  }

  private damageArea(
    x: number,
    z: number,
    radius: number,
    rawDamage: number,
    weaponCritMult: number,
    knockbackForce: number,
    weaponSlot: WeaponSlot | null,
    weaponId: WeaponId | null,
    stats: EffectiveStats,
    player: PlayerState,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
    onEnemyHit?: (enemy: EnemyEntity) => void,
  ): number {
    if (onDamageAt) {
      onDamageAt(x, z, radius, rawDamage);
    }

    let hitCount = 0;
    const hash = enemySystem.getSpatialHash();
    hash.queryRadius(x, z, radius, this.queryOut);
    for (let i = 0; i < this.queryOut.length; i++) {
      const e = enemySystem.getEnemyById(this.queryOut[i]);
      if (!e || !e.alive) continue;
      hitCount++;
      this.applyHitToEnemy(
        e,
        rawDamage,
        weaponCritMult,
        { x: e.pos.x - x, y: 0, z: e.pos.z - z },
        knockbackForce,
        weaponSlot,
        weaponId,
        stats,
        player,
        enemySystem,
        events,
        rng,
        onEnemyKilled,
      );
      if (onEnemyHit && e.alive) {
        onEnemyHit(e);
      }
    }

    const boss = enemySystem.getBoss();
    if (boss && boss.alive) {
      const dx = boss.pos.x - x;
      const dz = boss.pos.z - z;
      const r = radius + boss.radius;
      if (dx * dx + dz * dz <= r * r) {
        hitCount++;
        this.applyHitToBoss(
          rawDamage,
          weaponCritMult,
          weaponSlot,
          weaponId,
          stats,
          player,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
        );
      }
    }

    return hitCount;
  }

  /**
   * Triggers a Stomp Cleats / high-altitude landing shockwave bonk at `(x, y, z)`.
   */
  triggerStomp(
    x: number,
    y: number,
    z: number,
    impactSpeed: number,
    stats: EffectiveStats,
    player: PlayerState,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): boolean {
    const cleatsStacks = player.relics.stomp_cleats ?? 0;
    const minSpeed = cleatsStacks > 0 ? 7.5 : 13.5;
    if (impactSpeed < minSpeed) return false;

    const baseDamage = 22 + impactSpeed * 2.4;
    const damage = baseDamage * stats.damageMult * stats.slamDamageMult;
    const radius = (4.2 + cleatsStacks * 0.9 + Math.min(3.5, (impactSpeed - minSpeed) * 0.18)) * Math.sqrt(stats.areaMult);

    events.vfx.push({
      kind: 'slam_ring',
      pos: { x, y: y + 0.1, z },
      radius,
      color: cleatsStacks > 0 ? 0xffa43b : 0xe0d6c2,
      duration: 0.42,
    });
    events.vfx.push({
      kind: 'dust',
      pos: { x, y: y + 0.15, z },
      radius: radius * 0.7,
      color: 0xcabca4,
      count: 10,
      duration: 0.45,
    });
    events.audio.push({ kind: 'slam', pitch: 0.95, volume: Math.min(1, 0.55 + impactSpeed * 0.025) });
    events.cameraShake = Math.max(events.cameraShake, Math.min(0.8, 0.25 + impactSpeed * 0.02));

    this.damageArea(
      x,
      z,
      radius,
      damage,
      1.95,
      16 + impactSpeed * 0.4,
      null,
      'bonk_hammer',
      stats,
      player,
      enemySystem,
      events,
      rng,
      onDamageAt,
      onEnemyKilled,
    );

    return true;
  }

  private fireWeapon(
    slot: WeaponSlot,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    terrain: TerrainLike,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    const wep = computeWeaponStats(slot.id, slot.level, slot.rarityBonus);
    const cfg = WEAPON_MAP[slot.id];
    const dmg = wep.damage * stats.damageMult;
    const area = wep.area * stats.areaMult;
    const range = wep.range * (0.75 + 0.25 * stats.areaMult);
    const count = wep.count + stats.projectileCountBonus;

    // Facing unit vector derived from player yaw
    const fwdX = -Math.sin(player.yaw);
    const fwdZ = -Math.cos(player.yaw);

    if (slot.id === 'bonk_hammer') {
      const target = this.findNearestEnemies(player.pos.x, player.pos.z, range + area, 1, enemySystem)[0];
      let dirX = fwdX;
      let dirZ = fwdZ;
      if (target) {
        const tx = target.kind === 'enemy' ? target.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? player.pos.x);
        const tz = target.kind === 'enemy' ? target.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? player.pos.z);
        const d = Math.hypot(tx - player.pos.x, tz - player.pos.z);
        if (d > 0.1) {
          dirX = (tx - player.pos.x) / d;
          dirZ = (tz - player.pos.z) / d;
        }
      }
      const impactX = player.pos.x + dirX * Math.min(range * 0.65, 3.2);
      const impactZ = player.pos.z + dirZ * Math.min(range * 0.65, 3.2);
      const impactY = terrain.sampleHeight(impactX, impactZ);

      player.attackSwingTimer = 0.24;
      events.vfx.push({
        kind: 'shockwave',
        pos: { x: impactX, y: impactY + 0.15, z: impactZ },
        radius: area,
        color: cfg.color,
        duration: 0.34,
      });
      events.vfx.push({
        kind: 'dust',
        pos: { x: impactX, y: impactY + 0.1, z: impactZ },
        radius: area * 0.6,
        color: 0xd9cbb0,
        count: 6,
        duration: 0.35,
      });
      events.audio.push({ kind: 'bonk', pitch: rng.range(0.92, 1.08), volume: 0.78 });
      events.cameraShake = Math.max(events.cameraShake, 0.22);

      this.damageArea(
        impactX,
        impactZ,
        area,
        dmg,
        wep.critMult,
        wep.knockback,
        slot,
        slot.id,
        stats,
        player,
        enemySystem,
        events,
        rng,
        onDamageAt,
        onEnemyKilled,
      );
      return;
    }

    if (slot.id === 'firestaff') {
      const targets = this.findNearestEnemies(player.pos.x, player.pos.z, range, count, enemySystem);
      const shotCount = Math.min(count, 8);
      for (let i = 0; i < shotCount; i++) {
        if (this.projectiles.length >= MAX_PROJECTILES) break;
        let dx = fwdX;
        let dz = fwdZ;
        const tgt = targets[i % Math.max(1, targets.length)];
        if (tgt) {
          const tx = tgt.kind === 'enemy' ? tgt.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? player.pos.x);
          const tz = tgt.kind === 'enemy' ? tgt.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? player.pos.z);
          const len = Math.hypot(tx - player.pos.x, tz - player.pos.z) || 1;
          dx = (tx - player.pos.x) / len;
          dz = (tz - player.pos.z) / len;
        } else {
          const spread = (i - (shotCount - 1) * 0.5) * 0.22;
          const baseAng = Math.atan2(fwdZ, fwdX) + spread;
          dx = Math.cos(baseAng);
          dz = Math.sin(baseAng);
        }

        this.projectiles.push({
          id: this.nextId++,
          kind: 'fireball',
          weaponId: 'firestaff',
          fromPlayer: true,
          pos: { x: player.pos.x + dx * 0.8, y: player.pos.y + 1.15, z: player.pos.z + dz * 0.8 },
          vel: { x: dx * wep.projectileSpeed, y: 0, z: dz * wep.projectileSpeed },
          radius: Math.max(0.55, area * 0.3),
          damage: dmg,
          critChance: stats.critChance,
          critMult: wep.critMult,
          knockback: wep.knockback,
          pierceRemaining: 0,
          hitIds: [],
          lifetime: 0,
          maxLifetime: wep.duration,
          returning: false,
          homing: true,
          color: cfg.color,
          spinAngle: 0,
          alive: true,
        });
      }
      events.audio.push({ kind: 'fire_cast', pitch: rng.range(0.95, 1.12), volume: 0.55 });
      return;
    }

    if (slot.id === 'bone_boomerang') {
      const targets = this.findNearestEnemies(player.pos.x, player.pos.z, range, count, enemySystem);
      const shotCount = Math.min(count, 6);
      for (let i = 0; i < shotCount; i++) {
        if (this.projectiles.length >= MAX_PROJECTILES) break;
        let baseAngle = Math.atan2(fwdZ, fwdX);
        const tgt = targets[i % Math.max(1, targets.length)];
        if (tgt) {
          const tx = tgt.kind === 'enemy' ? tgt.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? player.pos.x);
          const tz = tgt.kind === 'enemy' ? tgt.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? player.pos.z);
          baseAngle = Math.atan2(tz - player.pos.z, tx - player.pos.x);
        } else {
          baseAngle += (i - (shotCount - 1) * 0.5) * 0.28;
        }
        const dx = Math.cos(baseAngle);
        const dz = Math.sin(baseAngle);

        this.projectiles.push({
          id: this.nextId++,
          kind: 'boomerang',
          weaponId: 'bone_boomerang',
          fromPlayer: true,
          pos: { x: player.pos.x + dx * 0.6, y: player.pos.y + 1.0, z: player.pos.z + dz * 0.6 },
          vel: { x: dx * wep.projectileSpeed, y: 0, z: dz * wep.projectileSpeed },
          radius: Math.max(0.85, area * 0.62),
          damage: dmg,
          critChance: stats.critChance,
          critMult: wep.critMult,
          knockback: wep.knockback,
          pierceRemaining: wep.pierce,
          hitIds: [],
          lifetime: 0,
          maxLifetime: wep.duration,
          returning: false,
          homing: false,
          color: cfg.color,
          spinAngle: 0,
          alive: true,
        });
      }
      events.audio.push({ kind: 'boomerang', pitch: rng.range(0.95, 1.15), volume: 0.5 });
      return;
    }

    if (slot.id === 'katana') {
      const target = this.findNearestEnemies(player.pos.x, player.pos.z, range + 2, 1, enemySystem)[0];
      let baseYaw = player.yaw;
      if (target) {
        const tx = target.kind === 'enemy' ? target.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? player.pos.x);
        const tz = target.kind === 'enemy' ? target.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? player.pos.z);
        baseYaw = Math.atan2(-(tx - player.pos.x), -(tz - player.pos.z));
      }
      const dx = -Math.sin(baseYaw);
      const dz = -Math.cos(baseYaw);
      const slashCenter = {
        x: player.pos.x + dx * (range * 0.45),
        y: player.pos.y + 1.05,
        z: player.pos.z + dz * (range * 0.45),
      };

      player.attackSwingTimer = 0.2;
      events.vfx.push({
        kind: 'slash',
        pos: slashCenter,
        dir: { x: dx, y: 0, z: dz },
        radius: Math.max(area, range * 0.65),
        color: cfg.color,
        duration: 0.22,
      });
      events.audio.push({ kind: 'slash', pitch: rng.range(0.95, 1.2), volume: 0.62 });

      // Wide crescent arc hit detection around player facing direction
      const arcRadius = range * Math.max(0.9, stats.areaMult * 0.85);
      const minDot = -0.15; // ~197° wide front crescent
      if (onDamageAt) {
        onDamageAt(slashCenter.x, slashCenter.z, area, dmg);
      }

      const hash = enemySystem.getSpatialHash();
      hash.queryRadius(player.pos.x, player.pos.z, arcRadius, this.queryOut);
      for (let i = 0; i < this.queryOut.length; i++) {
        const e = enemySystem.getEnemyById(this.queryOut[i]);
        if (!e || !e.alive) continue;
        const ex = e.pos.x - player.pos.x;
        const ez = e.pos.z - player.pos.z;
        const elen = Math.hypot(ex, ez) || 1;
        const dot = (ex / elen) * dx + (ez / elen) * dz;
        if (dot >= minDot || elen <= 2.2) {
          this.applyHitToEnemy(
            e,
            dmg,
            Math.max(wep.critMult, 2.5),
            { x: ex, y: 0, z: ez },
            wep.knockback,
            slot,
            slot.id,
            stats,
            player,
            enemySystem,
            events,
            rng,
            onEnemyKilled,
          );
        }
      }

      const boss = enemySystem.getBoss();
      if (boss && boss.alive) {
        const bx = boss.pos.x - player.pos.x;
        const bz = boss.pos.z - player.pos.z;
        const blen = Math.hypot(bx, bz) || 1;
        if (blen <= arcRadius + boss.radius && ((bx / blen) * dx + (bz / blen) * dz >= minDot || blen <= 3.5)) {
          this.applyHitToBoss(dmg, Math.max(wep.critMult, 2.5), slot, slot.id, stats, player, enemySystem, events, rng, onEnemyKilled);
        }
      }
      return;
    }

    if (slot.id === 'lightning_rod') {
      const strikeTargets = this.findNearestEnemies(player.pos.x, player.pos.z, range, Math.min(count, 6), enemySystem);
      if (strikeTargets.length === 0) return;
      events.audio.push({ kind: 'lightning', pitch: rng.range(0.95, 1.18), volume: 0.72 });

      for (let i = 0; i < strikeTargets.length; i++) {
        const tgt = strikeTargets[i];
        if (tgt.kind === 'enemy') {
          const e = tgt.enemy;
          events.vfx.push({
            kind: 'lightning',
            pos: { x: e.pos.x, y: e.pos.y + 18, z: e.pos.z },
            targetPos: { x: e.pos.x, y: e.pos.y + 0.5, z: e.pos.z },
            color: cfg.color,
            duration: 0.24,
          });
          this.applyHitToEnemy(
            e,
            dmg,
            wep.critMult,
            null,
            wep.knockback,
            slot,
            slot.id,
            stats,
            player,
            enemySystem,
            events,
            rng,
            onEnemyKilled,
          );
          if (wep.pierce > 0) {
            this.triggerChainArc(
              e.pos,
              e.id,
              dmg * 0.72,
              wep.pierce,
              area * 2.8,
              stats,
              player,
              enemySystem,
              events,
              rng,
              onEnemyKilled,
              slot,
              slot.id,
            );
          }
        } else {
          const boss = enemySystem.getBoss();
          if (!boss || !boss.alive) continue;
          events.vfx.push({
            kind: 'lightning',
            pos: { x: boss.pos.x, y: boss.pos.y + 20, z: boss.pos.z },
            targetPos: { x: boss.pos.x, y: boss.pos.y + 1.0, z: boss.pos.z },
            color: cfg.color,
            duration: 0.26,
          });
          this.applyHitToBoss(dmg, wep.critMult, slot, slot.id, stats, player, enemySystem, events, rng, onEnemyKilled);
        }
      }
      return;
    }

    if (slot.id === 'holy_aura') {
      events.vfx.push({
        kind: 'shockwave',
        pos: { x: player.pos.x, y: player.pos.y + 0.25, z: player.pos.z },
        radius: area,
        color: cfg.color,
        duration: 0.35,
      });
      events.audio.push({ kind: 'aura_pulse', pitch: 1.0, volume: 0.38 });

      this.damageArea(
        player.pos.x,
        player.pos.z,
        area,
        dmg,
        wep.critMult,
        wep.knockback,
        slot,
        slot.id,
        stats,
        player,
        enemySystem,
        events,
        rng,
        onDamageAt,
        onEnemyKilled,
      );
      return;
    }

    if (slot.id === 'flamewalker') {
      if (this.hazards.length >= MAX_HAZARDS) {
        this.hazards.shift();
      }
      const groundY = terrain.sampleHeight(player.pos.x, player.pos.z);
      this.hazards.push({
        id: this.nextId++,
        kind: 'flame_trail',
        fromPlayer: true,
        weaponId: 'flamewalker',
        pos: { x: player.pos.x, y: groundY + 0.08, z: player.pos.z },
        radius: area,
        damage: dmg,
        tickInterval: 0.45,
        tickTimer: 0.05,
        lifetime: 0,
        maxLifetime: wep.duration,
        color: cfg.color,
        alive: true,
      });
      return;
    }

    if (slot.id === 'revolver') {
      const shotCount = Math.min(count, 10);
      const targets = this.findNearestEnemies(player.pos.x, player.pos.z, range, shotCount, enemySystem);
      let muzzleDx = fwdX;
      let muzzleDz = fwdZ;

      for (let i = 0; i < shotCount; i++) {
        if (this.projectiles.length >= MAX_PROJECTILES) break;
        let baseAngle = Math.atan2(fwdZ, fwdX);
        if (targets.length > 0) {
          const tgt = targets[i % targets.length];
          const tx = tgt.kind === 'enemy' ? tgt.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? player.pos.x);
          const tz = tgt.kind === 'enemy' ? tgt.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? player.pos.z);
          baseAngle = Math.atan2(tz - player.pos.z, tx - player.pos.x);
          if (targets.length === 1 && shotCount > 1) {
            baseAngle += (i - (shotCount - 1) * 0.5) * 0.055;
          } else if (i >= targets.length) {
            const dupRound = Math.floor(i / targets.length);
            baseAngle += (dupRound % 2 === 0 ? 1 : -1) * 0.05 * Math.ceil(dupRound * 0.5);
          }
        } else if (shotCount > 1) {
          baseAngle += (i - (shotCount - 1) * 0.5) * 0.09;
        }

        const dx = Math.cos(baseAngle);
        const dz = Math.sin(baseAngle);
        if (i === 0) {
          muzzleDx = dx;
          muzzleDz = dz;
        }
        const spawnOffset = 0.55 + Math.min(0.75, i * 0.2);

        this.projectiles.push({
          id: this.nextId++,
          kind: 'bullet',
          weaponId: 'revolver',
          fromPlayer: true,
          pos: {
            x: player.pos.x + dx * spawnOffset,
            y: player.pos.y + 1.15,
            z: player.pos.z + dz * spawnOffset,
          },
          vel: { x: dx * wep.projectileSpeed, y: 0, z: dz * wep.projectileSpeed },
          radius: Math.max(0.42, area * 0.38),
          damage: dmg,
          critChance: stats.critChance,
          critMult: wep.critMult,
          knockback: wep.knockback,
          pierceRemaining: wep.pierce,
          hitIds: [],
          lifetime: 0,
          maxLifetime: wep.duration,
          returning: false,
          homing: false,
          color: cfg.color,
          spinAngle: 0,
          alive: true,
        });
      }

      player.attackSwingTimer = 0.16;
      events.vfx.push({
        kind: 'hit_spark',
        pos: { x: player.pos.x + muzzleDx * 1.0, y: player.pos.y + 1.2, z: player.pos.z + muzzleDz * 1.0 },
        color: 0xffe478,
        radius: 0.95,
        duration: 0.13,
      });
      events.audio.push({ kind: 'bonk', pitch: rng.range(1.65, 1.95), volume: 0.56 });
      return;
    }

    if (slot.id === 'frostwalker') {
      const patchCount = Math.min(count, 3);
      const sideX = -fwdZ;
      const sideZ = fwdX;
      for (let i = 0; i < patchCount; i++) {
        if (this.hazards.length >= MAX_HAZARDS) {
          this.hazards.shift();
        }
        const offsetSign = i === 0 ? 0 : i === 1 ? 1 : -1;
        const px = player.pos.x + sideX * offsetSign * (area * 0.65);
        const pz = player.pos.z + sideZ * offsetSign * (area * 0.65);
        const groundY = terrain.sampleHeight(px, pz);
        this.hazards.push({
          id: this.nextId++,
          kind: 'frost_trail',
          fromPlayer: true,
          weaponId: 'frostwalker',
          pos: { x: px, y: groundY + 0.08, z: pz },
          radius: area,
          damage: dmg,
          tickInterval: 0.45,
          tickTimer: 0.05,
          lifetime: 0,
          maxLifetime: wep.duration,
          color: cfg.color,
          alive: true,
        });
      }
      return;
    }

    if (slot.id === 'black_hole') {
      const shotCount = Math.min(count, 4);
      const targets = this.findNearestEnemies(player.pos.x, player.pos.z, range, shotCount, enemySystem);
      const orbVisualRadius = Math.max(1.1, Math.min(2.6, area * 0.24));
      const pullForce = Math.max(10, Math.abs(wep.knockback));

      for (let i = 0; i < shotCount; i++) {
        if (this.projectiles.length >= MAX_PROJECTILES) break;
        let baseAngle = Math.atan2(fwdZ, fwdX);
        const tgt = targets[i % Math.max(1, targets.length)];
        if (tgt) {
          const tx = tgt.kind === 'enemy' ? tgt.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? player.pos.x);
          const tz = tgt.kind === 'enemy' ? tgt.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? player.pos.z);
          baseAngle = Math.atan2(tz - player.pos.z, tx - player.pos.x);
          if (i >= targets.length) {
            baseAngle += (i - (shotCount - 1) * 0.5) * 0.35;
          }
        } else if (shotCount > 1) {
          baseAngle += (i - (shotCount - 1) * 0.5) * 0.4;
        }
        const dx = Math.cos(baseAngle);
        const dz = Math.sin(baseAngle);
        const id = this.nextId++;
        const spawnPos: Vec3 = {
          x: player.pos.x + dx * 1.1,
          y: player.pos.y + 1.25,
          z: player.pos.z + dz * 1.1,
        };

        this.projectiles.push({
          id,
          kind: 'gravity_orb',
          weaponId: 'black_hole',
          fromPlayer: true,
          pos: spawnPos,
          vel: { x: dx * wep.projectileSpeed, y: 0, z: dz * wep.projectileSpeed },
          radius: orbVisualRadius,
          damage: dmg,
          critChance: stats.critChance,
          critMult: wep.critMult,
          knockback: wep.knockback,
          pierceRemaining: wep.pierce,
          hitIds: [],
          lifetime: 0,
          maxLifetime: wep.duration,
          returning: false,
          homing: false,
          color: cfg.color,
          spinAngle: 0,
          alive: true,
        });
        this.gravityWellMeta.set(id, {
          pullRadius: area,
          pullForce,
          tickTimer: 0.35,
        });

        events.vfx.push({
          kind: 'portal_pulse',
          pos: { ...spawnPos },
          radius: 2.2,
          color: cfg.color,
          duration: 0.3,
        });
      }
      events.audio.push({ kind: 'aura_pulse', pitch: 0.65, volume: 0.62 });
      return;
    }
  }

  private updateAegisOrbit(
    dt: number,
    slot: WeaponSlot,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    const wep = computeWeaponStats('aegis_shield', slot.level, slot.rarityBonus);
    const cfg = WEAPON_MAP.aegis_shield;
    const shieldCount = Math.min(8, wep.count + stats.projectileCountBonus);
    const orbitRadius = wep.range * Math.max(0.65, Math.min(2.2, Math.sqrt(stats.areaMult)));
    const hitRadius = Math.max(1.8, wep.area * 0.42) * Math.sqrt(stats.areaMult);
    const shockRadius = Math.max(2.6, wep.area * 0.55) * Math.sqrt(stats.areaMult);
    const spinSpeed = wep.projectileSpeed * (0.85 + 0.15 * stats.attackSpeedMult);
    const dmg = wep.damage * stats.damageMult;
    const knockbackForce = Math.max(16, wep.knockback);

    slot.orbitPhase = (slot.orbitPhase + spinSpeed * dt) % (Math.PI * 2);

    const hash = enemySystem.getSpatialHash();
    let bashAudioPlayed = false;

    for (let i = 0; i < shieldCount; i++) {
      const ang = slot.orbitPhase + (i / shieldCount) * Math.PI * 2;
      const bx = player.pos.x + Math.cos(ang) * orbitRadius;
      const bz = player.pos.z + Math.sin(ang) * orbitRadius;
      const by = player.pos.y + 1.15;

      this.orbitBladePositions.push({ x: bx, y: by, z: bz, angle: ang, radius: hitRadius });

      if (onDamageAt) {
        onDamageAt(bx, bz, hitRadius, dmg);
      }

      hash.queryRadius(bx, bz, hitRadius, this.queryOut);
      for (let j = 0; j < this.queryOut.length; j++) {
        const e = enemySystem.getEnemyById(this.queryOut[j]);
        if (!e || !e.alive || this.aegisHitCooldowns.has(e.id)) continue;
        this.aegisHitCooldowns.set(e.id, wep.cooldown / Math.max(0.5, stats.attackSpeedMult));
        this.applyHitToEnemy(
          e,
          dmg,
          wep.critMult,
          { x: e.pos.x - player.pos.x, y: 0, z: e.pos.z - player.pos.z },
          knockbackForce,
          slot,
          'aegis_shield',
          stats,
          player,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
        );
        events.vfx.push({
          kind: 'shockwave',
          pos: { x: bx, y: by - 0.6, z: bz },
          radius: shockRadius,
          color: cfg.color,
          duration: 0.32,
        });
        if (!bashAudioPlayed) {
          bashAudioPlayed = true;
          events.audio.push({ kind: 'bonk', pitch: rng.range(1.15, 1.32), volume: 0.52 });
        }
      }

      const boss = enemySystem.getBoss();
      if (boss && boss.alive && !this.aegisHitCooldowns.has(boss.entityId)) {
        const dx = boss.pos.x - bx;
        const dz = boss.pos.z - bz;
        const r = hitRadius + boss.radius;
        if (dx * dx + dz * dz <= r * r) {
          this.aegisHitCooldowns.set(boss.entityId, wep.cooldown / Math.max(0.5, stats.attackSpeedMult));
          this.applyHitToBoss(dmg, wep.critMult, slot, 'aegis_shield', stats, player, enemySystem, events, rng, onEnemyKilled);
          events.vfx.push({
            kind: 'shockwave',
            pos: { x: bx, y: by - 0.6, z: bz },
            radius: shockRadius,
            color: cfg.color,
            duration: 0.34,
          });
          if (!bashAudioPlayed) {
            bashAudioPlayed = true;
            events.audio.push({ kind: 'bonk', pitch: rng.range(1.1, 1.25), volume: 0.58 });
          }
        }
      }
    }
  }

  private triggerCursedDoll(
    stacks: number,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onEnemyKilled?: OnEnemyKillCallback,
  ): boolean {
    const candidates = this.findNearestEnemies(
      player.pos.x,
      player.pos.z,
      CURSED_DOLL_RANGE,
      0,
      enemySystem,
    );
    if (candidates.length === 0) return false;

    const chosen = rng.pick(candidates);
    const curseDamage = stacks * 42 * stats.damageMult;

    if (chosen.kind === 'enemy') {
      const e = chosen.enemy;
      const res = enemySystem.damageEnemy(e.id, curseDamage, true, null, 0, events, null, onEnemyKilled);
      if (res.killed && stats.lifestealOnKill > 0 && player.hp < player.maxHp) {
        player.hp = Math.min(player.maxHp, player.hp + stats.lifestealOnKill);
      }
      events.vfx.push({
        kind: 'portal_pulse',
        pos: { x: e.pos.x, y: e.pos.y + e.height * 0.5, z: e.pos.z },
        radius: 3.4,
        color: 0xc752ff,
        duration: 0.45,
      });
      events.popups.push({
        pos: { x: e.pos.x, y: e.pos.y + e.height + 0.85, z: e.pos.z },
        amount: 0,
        isCrit: true,
        label: 'CURSED!',
        color: 0xc752ff,
      });
      events.audio.push({ kind: 'aura_pulse', pitch: 0.68, volume: 0.55 });
      return true;
    }

    const boss = enemySystem.getBoss();
    if (!boss || !boss.alive) return false;
    const res = enemySystem.damageBoss(curseDamage, true, events, null, onEnemyKilled);
    if (res.killed && stats.lifestealOnKill > 0 && player.hp < player.maxHp) {
      player.hp = Math.min(player.maxHp, player.hp + stats.lifestealOnKill);
    }
    events.vfx.push({
      kind: 'portal_pulse',
      pos: { x: boss.pos.x, y: boss.pos.y + boss.height * 0.5, z: boss.pos.z },
      radius: 4.5,
      color: 0xc752ff,
      duration: 0.5,
    });
    events.popups.push({
      pos: { x: boss.pos.x, y: boss.pos.y + boss.height + 0.95, z: boss.pos.z },
      amount: 0,
      isCrit: true,
      label: 'CURSED!',
      color: 0xc752ff,
    });
    events.audio.push({ kind: 'aura_pulse', pitch: 0.64, volume: 0.6 });
    return true;
  }

  private updateOrbitingBlades(
    dt: number,
    slot: WeaponSlot,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    const wep = computeWeaponStats('orbiting_blades', slot.level, slot.rarityBonus);
    const bladeCount = Math.min(8, wep.count + Math.floor(stats.projectileCountBonus * 0.5));
    const orbitRadius = wep.range * Math.max(0.65, Math.min(2.5, stats.areaMult));
    const hitRadius = wep.area * Math.sqrt(stats.areaMult);
    const spinSpeed = wep.projectileSpeed * (0.85 + 0.15 * stats.attackSpeedMult);
    const dmg = wep.damage * stats.damageMult;

    slot.orbitPhase = (slot.orbitPhase + spinSpeed * dt) % (Math.PI * 2);

    // Decay per-enemy blade hit cooldowns
    for (const [enemyId, cd] of this.orbitHitCooldowns.entries()) {
      const next = cd - dt;
      if (next <= 0) this.orbitHitCooldowns.delete(enemyId);
      else this.orbitHitCooldowns.set(enemyId, next);
    }

    const hash = enemySystem.getSpatialHash();
    for (let i = 0; i < bladeCount; i++) {
      const ang = slot.orbitPhase + (i / bladeCount) * Math.PI * 2;
      const bx = player.pos.x + Math.cos(ang) * orbitRadius;
      const bz = player.pos.z + Math.sin(ang) * orbitRadius;
      const by = player.pos.y + 1.1;

      this.orbitBladePositions.push({ x: bx, y: by, z: bz, angle: ang, radius: hitRadius });

      if (onDamageAt) {
        onDamageAt(bx, bz, hitRadius, dmg);
      }

      hash.queryRadius(bx, bz, hitRadius, this.queryOut);
      for (let j = 0; j < this.queryOut.length; j++) {
        const e = enemySystem.getEnemyById(this.queryOut[j]);
        if (!e || !e.alive || this.orbitHitCooldowns.has(e.id)) continue;
        this.orbitHitCooldowns.set(e.id, wep.cooldown / Math.max(0.5, stats.attackSpeedMult));
        this.applyHitToEnemy(
          e,
          dmg,
          wep.critMult,
          { x: e.pos.x - player.pos.x, y: 0, z: e.pos.z - player.pos.z },
          wep.knockback,
          slot,
          'orbiting_blades',
          stats,
          player,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
        );
      }

      const boss = enemySystem.getBoss();
      if (boss && boss.alive && !this.orbitHitCooldowns.has(boss.entityId)) {
        const dx = boss.pos.x - bx;
        const dz = boss.pos.z - bz;
        const r = hitRadius + boss.radius;
        if (dx * dx + dz * dz <= r * r) {
          this.orbitHitCooldowns.set(boss.entityId, wep.cooldown / Math.max(0.5, stats.attackSpeedMult));
          this.applyHitToBoss(dmg, wep.critMult, slot, 'orbiting_blades', stats, player, enemySystem, events, rng, onEnemyKilled);
        }
      }
    }
  }

  private updateProjectiles(
    dt: number,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    terrain: TerrainLike,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    const hash = enemySystem.getSpatialHash();

    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.lifetime += dt;
      const weaponSlot = p.weaponId ? (player.weapons.find((w) => w.id === p.weaponId) ?? null) : null;

      if (!p.alive || p.lifetime >= p.maxLifetime) {
        if (p.alive && p.kind === 'gravity_orb') {
          const meta = this.gravityWellMeta.get(p.id);
          const implodeRadius = meta?.pullRadius ?? Math.max(5.5, p.radius * 4.2);
          if (onDamageAt) {
            onDamageAt(p.pos.x, p.pos.z, implodeRadius, p.damage);
          }
          const allEnemies = enemySystem.getEnemies();
          for (let j = 0; j < allEnemies.length; j++) {
            const e = allEnemies[j];
            if (!e.alive) continue;
            const dx = e.pos.x - p.pos.x;
            const dz = e.pos.z - p.pos.z;
            const hitR = implodeRadius + e.radius;
            if (dx * dx + dz * dz <= hitR * hitR) {
              this.applyHitToEnemy(
                e,
                p.damage,
                p.critMult,
                null,
                0,
                weaponSlot,
                p.weaponId,
                stats,
                player,
                enemySystem,
                events,
                rng,
                onEnemyKilled,
              );
            }
          }
          const boss = enemySystem.getBoss();
          if (boss && boss.alive) {
            const dx = boss.pos.x - p.pos.x;
            const dz = boss.pos.z - p.pos.z;
            const hitR = implodeRadius + boss.radius;
            if (dx * dx + dz * dz <= hitR * hitR) {
              this.applyHitToBoss(
                p.damage,
                p.critMult,
                weaponSlot,
                p.weaponId,
                stats,
                player,
                enemySystem,
                events,
                rng,
                onEnemyKilled,
              );
            }
          }
          events.vfx.push({
            kind: 'shockwave',
            pos: { x: p.pos.x, y: p.pos.y - 0.6, z: p.pos.z },
            radius: implodeRadius,
            color: p.color,
            duration: 0.48,
          });
          events.vfx.push({
            kind: 'portal_pulse',
            pos: { ...p.pos },
            radius: implodeRadius * 0.85,
            color: 0xd088ff,
            duration: 0.5,
          });
          events.audio.push({ kind: 'bonk', pitch: 0.62, volume: 0.75 });
          events.cameraShake = Math.max(events.cameraShake, 0.28);
        }
        this.gravityWellMeta.delete(p.id);
        this.projectiles.splice(i, 1);
        continue;
      }

      if (p.kind === 'gravity_orb') {
        const meta = this.gravityWellMeta.get(p.id);
        const pullRadius = meta?.pullRadius ?? Math.max(5.5, p.radius * 4.2);
        const pullForce = meta?.pullForce ?? Math.max(10, Math.abs(p.knockback));

        p.pos.x += p.vel.x * dt;
        p.pos.z += p.vel.z * dt;
        p.pos.y = terrain.sampleHeight(p.pos.x, p.pos.z) + 1.25;
        p.spinAngle += dt * 5.0;

        if (onDamageAt) {
          onDamageAt(p.pos.x, p.pos.z, p.radius + 0.6, p.damage * 0.25);
        }

        // Continuously pull nearby alive enemies inward toward the singularity center (ignoring knockback >= 0)
        let pulledAny = false;
        const allEnemies = enemySystem.getEnemies();
        for (let j = 0; j < allEnemies.length; j++) {
          const e = allEnemies[j];
          if (!e.alive) continue;
          const toX = p.pos.x - e.pos.x;
          const toZ = p.pos.z - e.pos.z;
          const dist = Math.hypot(toX, toZ);
          if (dist <= pullRadius + e.radius) {
            pulledAny = true;
            if (dist > 0.35) {
              const resist = e.isElite ? 0.45 : 1.0;
              const strength = (0.55 + 0.45 * (1 - dist / (pullRadius + e.radius))) * pullForce * resist;
              const nx = toX / dist;
              const nz = toZ / dist;
              const stepPull = Math.min(dist - 0.3, strength * 0.55 * dt);
              e.pos.x += nx * stepPull;
              e.pos.z += nz * stepPull;
              if (terrain.clampToArena) {
                terrain.clampToArena(e.pos, e.radius + 0.5);
              }
              e.vel.x += nx * strength * dt * 2.2;
              e.vel.z += nz * strength * dt * 2.2;
            }
          }
        }

        // Anchor singularity near captured packs while cruising smoothly otherwise
        const drag = Math.exp(-(pulledAny ? 2.6 : 1.55) * dt);
        p.vel.x *= drag;
        p.vel.z *= drag;

        // Periodic vortex crush ticks before final implosion
        if (meta) {
          meta.tickTimer -= dt;
          if (meta.tickTimer <= 0) {
            meta.tickTimer = 0.45;
            const crushRadius = pullRadius * 0.72;
            for (let j = 0; j < allEnemies.length; j++) {
              const e = allEnemies[j];
              if (!e.alive) continue;
              const dx = e.pos.x - p.pos.x;
              const dz = e.pos.z - p.pos.z;
              const hitR = crushRadius + e.radius;
              if (dx * dx + dz * dz <= hitR * hitR) {
                this.applyHitToEnemy(
                  e,
                  p.damage * 0.22,
                  p.critMult,
                  null,
                  0,
                  weaponSlot,
                  p.weaponId,
                  stats,
                  player,
                  enemySystem,
                  events,
                  rng,
                  onEnemyKilled,
                );
              }
            }
            const boss = enemySystem.getBoss();
            if (boss && boss.alive) {
              const dx = boss.pos.x - p.pos.x;
              const dz = boss.pos.z - p.pos.z;
              const hitR = crushRadius + boss.radius;
              if (dx * dx + dz * dz <= hitR * hitR) {
                this.applyHitToBoss(
                  p.damage * 0.22,
                  p.critMult,
                  weaponSlot,
                  p.weaponId,
                  stats,
                  player,
                  enemySystem,
                  events,
                  rng,
                  onEnemyKilled,
                );
              }
            }
          }
        }
        continue;
      }

      if (p.kind === 'fireball' && p.homing) {
        const target = this.findNearestEnemies(p.pos.x, p.pos.z, 18, 1, enemySystem)[0];
        if (target) {
          const tx = target.kind === 'enemy' ? target.enemy.pos.x : (enemySystem.getBoss()?.pos.x ?? p.pos.x);
          const tz = target.kind === 'enemy' ? target.enemy.pos.z : (enemySystem.getBoss()?.pos.z ?? p.pos.z);
          const speed = Math.hypot(p.vel.x, p.vel.z) || 26;
          const desiredAng = Math.atan2(tz - p.pos.z, tx - p.pos.x);
          const currAng = Math.atan2(p.vel.z, p.vel.x);
          let diff = desiredAng - currAng;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const nextAng = currAng + Math.max(-5.5 * dt, Math.min(5.5 * dt, diff));
          p.vel.x = Math.cos(nextAng) * speed;
          p.vel.z = Math.sin(nextAng) * speed;
        }
      } else if (p.kind === 'boomerang') {
        p.spinAngle += dt * 16;
        if (!p.returning && p.lifetime >= p.maxLifetime * 0.42) {
          p.returning = true;
          p.hitIds.length = 0; // Returning pass pierces enemies again!
        }
        if (p.returning) {
          const dx = player.pos.x - p.pos.x;
          const dz = player.pos.z - p.pos.z;
          const dist = Math.hypot(dx, dz) || 1;
          const returnSpeed = 34;
          p.vel.x += ((dx / dist) * returnSpeed - p.vel.x) * Math.min(1, 10 * dt);
          p.vel.z += ((dz / dist) * returnSpeed - p.vel.z) * Math.min(1, 10 * dt);
          if (dist <= 1.8 && p.lifetime >= p.maxLifetime * 0.55) {
            p.alive = false;
            this.projectiles.splice(i, 1);
            continue;
          }
        }
      }

      const prevX = p.pos.x;
      const prevZ = p.pos.z;
      p.pos.x += p.vel.x * dt;
      p.pos.z += p.vel.z * dt;
      const gY = terrain.sampleHeight(p.pos.x, p.pos.z);
      p.pos.y = gY + 1.05;

      // Hit pots along flight path
      if (onDamageAt) {
        onDamageAt(p.pos.x, p.pos.z, p.radius + 0.5, p.damage);
      }

      const isBullet = p.kind === 'bullet';
      const segX = p.pos.x - prevX;
      const segZ = p.pos.z - prevZ;
      const segLenSq = segX * segX + segZ * segZ;
      const queryX = isBullet ? (prevX + p.pos.x) * 0.5 : p.pos.x;
      const queryZ = isBullet ? (prevZ + p.pos.z) * 0.5 : p.pos.z;
      const queryR = isBullet ? p.radius + 1.2 + Math.sqrt(segLenSq) * 0.5 : p.radius + 1.0;

      hash.queryRadius(queryX, queryZ, queryR, this.queryOut);
      let consumed = false;

      for (let j = 0; j < this.queryOut.length; j++) {
        const e = enemySystem.getEnemyById(this.queryOut[j]);
        if (!e || !e.alive) continue;
        if (p.hitIds.includes(e.id)) continue;

        let dx = e.pos.x - p.pos.x;
        let dz = e.pos.z - p.pos.z;
        if (isBullet && segLenSq > 1e-6) {
          const t = Math.max(0, Math.min(1, ((e.pos.x - prevX) * segX + (e.pos.z - prevZ) * segZ) / segLenSq));
          dx = e.pos.x - (prevX + segX * t);
          dz = e.pos.z - (prevZ + segZ * t);
        }
        const r = p.radius + e.radius;
        if (dx * dx + dz * dz > r * r) continue;

        if (p.kind === 'fireball') {
          const splashR = Math.max(2.6, p.radius * 3.4) * stats.areaMult;
          events.vfx.push({
            kind: 'fire_burst',
            pos: { ...p.pos },
            radius: splashR,
            color: p.color,
            duration: 0.34,
          });
          events.audio.push({ kind: 'hit_enemy', pitch: 0.8, volume: 0.55 });
          this.damageArea(
            p.pos.x,
            p.pos.z,
            splashR,
            p.damage,
            p.critMult,
            p.knockback,
            weaponSlot,
            p.weaponId,
            stats,
            player,
            enemySystem,
            events,
            rng,
            onDamageAt,
            onEnemyKilled,
          );
          consumed = true;
          break;
        }

        p.hitIds.push(e.id);
        this.applyHitToEnemy(
          e,
          p.damage,
          p.critMult,
          { x: p.vel.x, y: 0, z: p.vel.z },
          p.knockback,
          weaponSlot,
          p.weaponId,
          stats,
          player,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
        );
        if (isBullet) {
          events.vfx.push({
            kind: 'hit_spark',
            pos: { x: e.pos.x, y: e.pos.y + e.height * 0.55, z: e.pos.z },
            color: p.color,
            radius: 0.85,
            duration: 0.14,
          });
        }

        if (p.pierceRemaining <= 0) {
          consumed = true;
          break;
        }
        p.pierceRemaining--;
      }

      if (!consumed) {
        const boss = enemySystem.getBoss();
        if (boss && boss.alive && !p.hitIds.includes(boss.entityId)) {
          let dx = boss.pos.x - p.pos.x;
          let dz = boss.pos.z - p.pos.z;
          if (isBullet && segLenSq > 1e-6) {
            const t = Math.max(
              0,
              Math.min(1, ((boss.pos.x - prevX) * segX + (boss.pos.z - prevZ) * segZ) / segLenSq),
            );
            dx = boss.pos.x - (prevX + segX * t);
            dz = boss.pos.z - (prevZ + segZ * t);
          }
          const r = p.radius + boss.radius;
          if (dx * dx + dz * dz <= r * r) {
            if (p.kind === 'fireball') {
              const splashR = Math.max(2.6, p.radius * 3.4) * stats.areaMult;
              events.vfx.push({
                kind: 'fire_burst',
                pos: { ...p.pos },
                radius: splashR,
                color: p.color,
                duration: 0.34,
              });
              this.damageArea(
                p.pos.x,
                p.pos.z,
                splashR,
                p.damage,
                p.critMult,
                p.knockback,
                weaponSlot,
                p.weaponId,
                stats,
                player,
                enemySystem,
                events,
                rng,
                onDamageAt,
                onEnemyKilled,
              );
              consumed = true;
            } else {
              p.hitIds.push(boss.entityId);
              this.applyHitToBoss(p.damage, p.critMult, weaponSlot, p.weaponId, stats, player, enemySystem, events, rng, onEnemyKilled);
              if (p.pierceRemaining <= 0) consumed = true;
              else p.pierceRemaining--;
            }
          }
        }
      }

      if (consumed) {
        p.alive = false;
        this.projectiles.splice(i, 1);
      }
    }
  }

  private updateHazards(
    dt: number,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    events: FrameEvents,
    rng: RNG,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    for (let i = this.hazards.length - 1; i >= 0; i--) {
      const h = this.hazards[i];
      h.lifetime += dt;
      if (!h.alive || h.lifetime >= h.maxLifetime) {
        this.hazards.splice(i, 1);
        continue;
      }

      h.tickTimer -= dt;
      if (h.tickTimer <= 0) {
        h.tickTimer = h.tickInterval;
        const slot = h.weaponId ? (player.weapons.find((w) => w.id === h.weaponId) ?? null) : null;
        const isFrostTrail = h.kind === 'frost_trail';
        this.damageArea(
          h.pos.x,
          h.pos.z,
          h.radius,
          h.damage,
          1.6,
          isFrostTrail ? 2.0 : 1.5,
          slot,
          h.weaponId,
          stats,
          player,
          enemySystem,
          events,
          rng,
          onDamageAt,
          onEnemyKilled,
          isFrostTrail
            ? (e) => {
                e.statusSlowTimer = Math.max(e.statusSlowTimer, 2.0);
              }
            : undefined,
        );
      }
    }
  }

  update(
    dt: number,
    player: PlayerState,
    stats: EffectiveStats,
    enemySystem: EnemySystem,
    terrain: TerrainLike,
    rng: RNG,
    events: FrameEvents,
    onDamageAt?: OnDamageAreaCallback,
    onEnemyKilled?: OnEnemyKillCallback,
  ): void {
    if (dt <= 0) return;

    if (this.vampireCritCooldown > 0) {
      this.vampireCritCooldown = Math.max(0, this.vampireCritCooldown - dt);
    }

    // Decay Aegis Shield per-enemy collision cooldowns every step
    for (const [enemyId, cd] of this.aegisHitCooldowns.entries()) {
      const next = cd - dt;
      if (next <= 0) this.aegisHitCooldowns.delete(enemyId);
      else this.aegisHitCooldowns.set(enemyId, next);
    }

    this.orbitBladePositions.length = 0;
    const isArsenalSealed = player.sealedWeaponsTimer > 0;
    const frameTrailDist = player.trailDistance;
    let consumedTrailDist = false;

    // 1. Update player weapons
    for (let i = 0; i < player.weapons.length; i++) {
      // Tier 3 Boss Arsenal Seal: pause all secondary weapons (slotIndex > 0)
      // while keeping starter weapon (slotIndex === 0) active.
      if (isArsenalSealed && i > 0) {
        continue;
      }

      const slot = player.weapons[i];
      if (slot.id === 'orbiting_blades') {
        this.updateOrbitingBlades(dt, slot, player, stats, enemySystem, events, rng, onDamageAt, onEnemyKilled);
        continue;
      }

      if (slot.id === 'aegis_shield') {
        this.updateAegisOrbit(dt, slot, player, stats, enemySystem, events, rng, onDamageAt, onEnemyKilled);
        continue;
      }

      const wep = computeWeaponStats(slot.id, slot.level, slot.rarityBonus);
      slot.cooldownTimer -= dt;

      if (slot.id === 'flamewalker' || slot.id === 'frostwalker') {
        // Drops trail patches along player movement/slide path!
        const spacing = player.isSliding ? 1.55 : 2.3;
        if (frameTrailDist >= spacing || (slot.cooldownTimer <= 0 && player.horizontalSpeed > 2.5)) {
          consumedTrailDist = true;
          slot.cooldownTimer = wep.cooldown / Math.max(0.25, stats.attackSpeedMult);
          this.fireWeapon(slot, player, stats, enemySystem, terrain, events, rng, onDamageAt, onEnemyKilled);
        }
        continue;
      }

      if (slot.cooldownTimer <= 0) {
        slot.cooldownTimer = wep.cooldown / Math.max(0.25, stats.attackSpeedMult);
        this.fireWeapon(slot, player, stats, enemySystem, terrain, events, rng, onDamageAt, onEnemyKilled);
      }
    }

    if (consumedTrailDist) {
      player.trailDistance = 0;
    }

    // 2. Cursed Doll periodic necrotic burst
    const cursedStacks = player.relics.cursed_doll ?? 0;
    if (cursedStacks > 0) {
      this.cursedDollTimer += dt;
      if (this.cursedDollTimer >= CURSED_DOLL_INTERVAL) {
        const fired = this.triggerCursedDoll(
          cursedStacks,
          player,
          stats,
          enemySystem,
          events,
          rng,
          onEnemyKilled,
        );
        this.cursedDollTimer = fired ? 0 : CURSED_DOLL_INTERVAL - 0.5;
      }
    } else {
      this.cursedDollTimer = 0;
    }

    // 3. Simulate active projectiles & ground hazards
    this.updateProjectiles(dt, player, stats, enemySystem, terrain, events, rng, onDamageAt, onEnemyKilled);
    this.updateHazards(dt, player, stats, enemySystem, events, rng, onDamageAt, onEnemyKilled);
  }
}
