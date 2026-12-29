import { describe, expect, it } from 'vitest';
import { RNG } from '../src/game/core/RNG';
import { BIOME_MAP } from '../src/game/data/biomes';
import { CHALLENGE_MAP, CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR } from '../src/game/data/challenges';
import { CHARACTER_MAP } from '../src/game/data/characters';
import {
  computeQuestMilestoneBonuses,
  evaluateQuests,
  getQuestProgress,
  QUEST_MAP,
  QUESTS,
} from '../src/game/data/quests';
import { TIER_MAP } from '../src/game/data/tiers';
import { TOME_IDS } from '../src/game/data/tomes';
import { WEAPON_IDS } from '../src/game/data/weapons';
import {
  applyArmor,
  buildWeaponBreakdown,
  computeEffectiveStats,
  createEmptyShrineBonuses,
  rollCrit,
} from '../src/game/systems/StatsCalculator';
import {
  applyChestReward,
  applyDraftOption,
  applyMicrowaveDuplicate,
  applyShrineBoon,
  banishDraftOption,
  banishRelic,
  buildMicrowaveState,
  generateLevelUpOptions,
  generateMerchantOffers,
  generateMoaiOptions,
  generateShrineBoons,
  getMicrowaveCosts,
  MAX_ITEM_LEVEL,
  MAX_TOME_SLOTS,
  MAX_WEAPON_SLOTS,
  MERCHANT_RARITY_PRICES,
  rollChestReward,
  SKIP_GOLD_CONSOLATION,
  skipDraft,
  xpForLevel,
} from '../src/game/systems/DraftSystem';
import { RELIC_IDS, RELIC_MAP } from '../src/game/data/relics';
import {
  ARSENAL_SEAL_DURATION,
  EnemySystem,
  MAX_ACTIVE_ENEMIES,
} from '../src/game/systems/EnemySystem';
import { PickupSystem } from '../src/game/systems/PickupSystem';
import { WeaponSystem } from '../src/game/systems/WeaponSystem';
import {
  createEmptyFrameEvents,
  type InteractableEntity,
  type PlayerState,
  type SaveData,
  type WeaponId,
} from '../src/game/types';

const FLAT_TERRAIN = {
  sampleHeight: () => 0,
  arenaRadius: 110,
  wallStartRadius: 98,
  clampToArena: (pos: { x: number; y: number; z: number }, padding = 0) => {
    const maxR = 98 - padding;
    const dSq = pos.x * pos.x + pos.z * pos.z;
    if (dSq > maxR * maxR) {
      const inv = maxR / Math.sqrt(dSq);
      pos.x *= inv;
      pos.z *= inv;
      return true;
    }
    return false;
  },
};

function makePlayer(overrides: Partial<PlayerState> = {}): PlayerState {
  const char = CHARACTER_MAP.sir_bonk;
  return {
    characterId: char.id,
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0,
    radius: 0.65,
    height: 1.8,
    grounded: true,
    coyoteTimer: 0,
    jumpBufferTimer: 0,
    jumpsRemaining: 1,
    isSliding: false,
    slideTimer: 0,
    slideDir: { x: 0, y: 0 },
    horizontalSpeed: 0,
    airbornePeakY: 0,
    hp: char.baseStats.maxHp,
    maxHp: char.baseStats.maxHp,
    invulnTimer: 0,
    hurtFlashTimer: 0,
    level: 1,
    xp: 0,
    xpToNext: xpForLevel(1),
    pendingLevelUps: 0,
    silver: 0,
    gold: 0,
    rerolls: 0,
    skips: 0,
    banishes: 0,
    weapons: [
      {
        id: 'bonk_hammer',
        level: 1,
        cooldownTimer: 0,
        rarityBonus: 1.0,
        orbitPhase: 0,
        damageDealt: 0,
      },
    ],
    tomes: [],
    relics: {},
    banishedWeapons: [],
    banishedTomes: [],
    banishedRelics: [],
    shrineBonuses: createEmptyShrineBonuses(),
    trailDistance: 0,
    attackSwingTimer: 0,
    slamCooldown: 0,
    shieldPulseTimer: 0,
    speedDamageBonus: 0,
    magnetBurstTimer: 0,
    sealedWeaponsTimer: 0,
    chronoChargesUsed: 0,
    alive: true,
    ...overrides,
  };
}

function makeSaveSnapshot(overrides: Partial<SaveData> = {}): SaveData {
  return {
    version: 2,
    silver: 0,
    unlockedCharacters: ['sir_bonk'],
    metaUpgrades: {
      base_damage: 0,
      max_hp: 0,
      move_speed: 0,
      xp_gain: 0,
      silver_mult: 0,
      starting_rerolls: 0,
    },
    bestRuns: [],
    settings: {
      mouseSensitivity: 1.0,
      sfxVolume: 0.7,
      musicVolume: 0.45,
      retroPixelMode: false,
      wheelJump: false,
    },
    totalRuns: 0,
    totalKills: 0,
    lifetimeStats: {
      totalPotsBroken: 0,
      totalGoldEarned: 0,
      totalMicrowavesUsed: 0,
      totalMoaisConsulted: 0,
      bestMaxSpeed: 0,
      bestBhopChain: 0,
    },
    completedQuests: [],
    claimedQuests: [],
    completedChallenges: [],
    clearedMapTiers: [],
    selectedBiomeId: 'highlands',
    selectedTier: 1,
    selectedChallengeId: null,
    ...overrides,
  };
}

describe('StatsCalculator', () => {
  it('aggregates base + meta + tome + relic + shrine bonuses cleanly', () => {
    const shrines = createEmptyShrineBonuses();
    shrines.damageMult = 0.1;
    shrines.luck = 0.5;
    shrines.armor = 5;

    const stats = computeEffectiveStats(
      CHARACTER_MAP.sir_bonk,
      { base_damage: 2, max_hp: 1, move_speed: 2, xp_gain: 1, silver_mult: 1 },
      [
        { id: 'damage', level: 2, rarityBonus: 1.0 },
        { id: 'vitality', level: 1, rarityBonus: 1.0 },
      ],
      { spring_boots: 2, spiked_shield: 1, magnet_core: 1 },
      0,
      shrines,
    );

    // Sir Bonk base damageMult 1.05 + meta (0.16) + tome (0.28) + shrine (0.10) = 1.59
    expect(stats.damageMult).toBeCloseTo(1.59, 4);
    // Max HP: 135 + meta 18 + tome 24 + relic 30 = 207
    expect(stats.maxHp).toBe(207);
    // Armor: 5 base + 4 shield + 5 shrine = 14
    expect(stats.armor).toBe(14);
    // Extra jumps: 0 base + 2 spring_boots
    expect(stats.extraJumps).toBe(2);
    // Pickup radius: (6.0 + 4.5) * 1.25 = 13.125
    expect(stats.pickupRadius).toBeCloseTo(13.125, 4);
    expect(stats.thornDamage).toBe(28);
    expect(stats.luck).toBeCloseTo(0.5, 4);
  });

  it('scales Skelly damageMult by +1.2% per 1 u/s current horizontal speed', () => {
    const stationary = computeEffectiveStats(CHARACTER_MAP.skelly, {}, [], {}, 0);
    const fast = computeEffectiveStats(CHARACTER_MAP.skelly, {}, [], {}, 25);

    expect(stationary.speedToDamagePct).toBeCloseTo(0.012, 5);
    expect(fast.damageMult).toBeCloseTo(stationary.damageMult * (1 + 25 * 0.012), 5);
    expect(fast.damageMult).toBeCloseTo(stationary.damageMult * 1.3, 5);
  });

  it('rollCrit and applyArmor obey bounds and diminishing mitigation', () => {
    const rng = new RNG(42);
    expect(rollCrit(0, 2.5, rng)).toEqual({ isCrit: false, mult: 1 });
    expect(rollCrit(1, 2.5, rng)).toEqual({ isCrit: true, mult: 2.5 });

    expect(applyArmor(0, 10)).toBe(0);
    expect(applyArmor(40, 0)).toBe(40);
    // armor 25 => 25 / (25 + 25) = 0.5x damage
    expect(applyArmor(40, 25)).toBeCloseTo(20, 4);
    // Minimum 1 damage on positive rawDamage
    expect(applyArmor(1, 9999)).toBe(1);
  });

  it('applies fragile, hyper_speed, floor_is_lava Challenge modifiers and permanent Silver bonuses', () => {
    const shrines = createEmptyShrineBonuses();
    shrines.maxHp = 50;
    const baseline = computeEffectiveStats(
      CHARACTER_MAP.sir_bonk,
      { max_hp: 3 },
      [{ id: 'vitality', level: 2, rarityBonus: 1 }],
      { spiked_shield: 2 },
      0,
      shrines,
    );

    // 1. fragile: clamps maxHp = 1 regardless of HP upgrades, adds +0.35 damageMult
    const fragile = computeEffectiveStats(
      CHARACTER_MAP.sir_bonk,
      { max_hp: 3 },
      [{ id: 'vitality', level: 2, rarityBonus: 1 }],
      { spiked_shield: 2 },
      0,
      shrines,
      { challengeId: 'fragile' },
    );
    expect(baseline.maxHp).toBeGreaterThan(200);
    expect(fragile.maxHp).toBe(1);
    expect(fragile.damageMult).toBeCloseTo(baseline.damageMult + (CHALLENGE_MAP.fragile.damageBonus ?? 0.35), 4);

    // 2. hyper_speed: adds +0.35 to moveSpeedMult
    const baseRun = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {}, 0);
    const hyper = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {}, 0, undefined, {
      challengeId: 'hyper_speed',
    });
    expect(hyper.moveSpeed).toBeCloseTo(
      baseRun.moveSpeed * (1 + (CHALLENGE_MAP.hyper_speed.moveSpeedBonus ?? 0.35)),
      4,
    );

    // 3. floor_is_lava: bonus activates at >= 14 m/s (+0.40 damageMult, +2.0 hpRegen) and not below
    const lavaSlow = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {}, 10, undefined, {
      challengeId: 'floor_is_lava',
    });
    expect(lavaSlow.damageMult).toBeCloseTo(baseRun.damageMult, 4);
    expect(lavaSlow.hpRegen).toBeCloseTo(baseRun.hpRegen, 4);

    const lavaFast = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {}, 14, undefined, {
      challengeId: 'floor_is_lava',
    });
    expect(lavaFast.damageMult).toBeCloseTo(
      baseRun.damageMult + (CHALLENGE_MAP.floor_is_lava.lavaFastDamageBonus ?? 0.4),
      4,
    );
    expect(lavaFast.hpRegen).toBeCloseTo(
      baseRun.hpRegen + (CHALLENGE_MAP.floor_is_lava.lavaFastRegen ?? 2.0),
      4,
    );

    // 4. Permanent Silver mult bonus from cleared Challenges + Quest Milestones
    const permSilver = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {}, 0, undefined, {
      completedChallengeCount: 4,
      questMilestoneSilverBonus: 0.25,
    });
    expect(permSilver.silverMult).toBeCloseTo(
      baseRun.silverMult + 4 * CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR + 0.25,
      5,
    );
  });

  it('applies CL4NK/Megachad passives, Quantity & Blood Pact tomes, Beefy Ring, Credit Card cap, and new stat fields', () => {
    // 1. Hero passives: CL4NK (+1 projectileCountBonus), Megachad (+20 thornDamage)
    const cl4nkStats = computeEffectiveStats(CHARACTER_MAP.cl4nk, {}, [], {});
    const megachadStats = computeEffectiveStats(CHARACTER_MAP.megachad, {}, [], {});
    const sirBonkStats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});

    expect(cl4nkStats.projectileCountBonus).toBe(1);
    expect(cl4nkStats.thornDamage).toBe(0);
    expect(megachadStats.thornDamage).toBe(20);
    expect(megachadStats.projectileCountBonus).toBe(0);
    expect(sirBonkStats.projectileCountBonus).toBe(0);
    expect(sirBonkStats.thornDamage).toBe(0);

    // 2. Quantity (+1 projectileCount/lv) & Blood Pact (+1.5 lifestealOnKill, +8 thorns/lv) tomes
    const tomeStats = computeEffectiveStats(
      CHARACTER_MAP.cl4nk,
      {},
      [
        { id: 'quantity', level: 3, rarityBonus: 1.0 },
        { id: 'blood_pact', level: 2, rarityBonus: 1.0 },
      ],
      {},
    );
    expect(tomeStats.projectileCountBonus).toBe(4); // 1 (cl4nk passive) + 3 (quantity Lv3)
    expect(tomeStats.lifestealOnKill).toBeCloseTo(3.0, 5);
    expect(tomeStats.thornDamage).toBe(16);

    // 3. Beefy Ring: +15 Max HP & +(maxHp / 10) * hpToDamagePer10 added to damageMult
    const baseSirBonk = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});
    const beefyStats = computeEffectiveStats(
      CHARACTER_MAP.sir_bonk,
      {},
      [],
      { beefy_ring: 2 },
    );
    // Sir Bonk base maxHp 135 + 2*15 = 165; hpToDamagePer10 = 0.02; bonus = (165 / 10) * 0.02 = 0.33
    expect(beefyStats.maxHp).toBe(165);
    expect(beefyStats.hpToDamagePer10).toBeCloseTo(0.02, 5);
    expect(beefyStats.damageMult).toBeCloseTo(baseSirBonk.damageMult + 0.33, 5);

    // Under fragile challenge (maxHp capped at 1), Beefy Ring scales cleanly off maxHp = 1
    const fragileBeefy = computeEffectiveStats(
      CHARACTER_MAP.sir_bonk,
      {},
      [],
      { beefy_ring: 2 },
      0,
      undefined,
      { challengeId: 'fragile' },
    );
    expect(fragileBeefy.maxHp).toBe(1);
    expect(fragileBeefy.damageMult).toBeCloseTo(
      baseSirBonk.damageMult + (CHALLENGE_MAP.fragile.damageBonus ?? 0.35) + (1 / 10) * 0.02,
      5,
    );

    // 4. Credit Card discountPct cap (<= 0.55) & goldMult, plus Moldy Cheese, Borgar, Chrono Watch
    const relicStats = computeEffectiveStats(
      CHARACTER_MAP.sir_bonk,
      {},
      [],
      {
        credit_card: 4, // 4 * 0.14 = 0.56 -> clamped to 0.55; goldMult = 1 + 4 * 0.15 = 1.60
        moldy_cheese: 5, // 5 * 0.28 = 1.40 -> clamped to 1.0
        borgar: 5, // 5 * 0.06 = 0.30 (clamped <= 0.6)
        za_warudo: 2, // 2 chronoCharges
      },
    );
    expect(relicStats.discountPct).toBeCloseTo(0.55, 5);
    expect(relicStats.goldMult).toBeCloseTo(1.6, 5);
    expect(relicStats.poisonChance).toBe(1);
    expect(relicStats.healthDropChance).toBeCloseTo(0.3, 5);
    expect(relicStats.chronoCharges).toBe(2);
  });

  it('buildWeaponBreakdown sorts descending by damageDealt, computes DPS and sharePct cleanly', () => {
    const breakdown = buildWeaponBreakdown(
      [
        { id: 'frostwalker', level: 2, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 250 },
        { id: 'revolver', level: 4, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 1000 },
        { id: 'black_hole', level: 3, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 750 },
      ],
      50,
    );

    expect(breakdown.map((b) => b.weaponId)).toEqual(['revolver', 'black_hole', 'frostwalker']);
    expect(breakdown[0]).toMatchObject({
      weaponId: 'revolver',
      name: 'Six-Shooter',
      shortIcon: 'REV',
      level: 4,
      damageDealt: 1000,
    });
    expect(breakdown[0].dps).toBeCloseTo(20, 4);
    expect(breakdown[0].sharePct).toBeCloseTo(50, 4);
    expect(breakdown[1].dps).toBeCloseTo(15, 4);
    expect(breakdown[1].sharePct).toBeCloseTo(37.5, 4);
    expect(breakdown[2].dps).toBeCloseTo(5, 4);
    expect(breakdown[2].sharePct).toBeCloseTo(12.5, 4);
    expect(breakdown.reduce((acc, b) => acc + b.sharePct, 0)).toBeCloseTo(100, 4);

    // Zero-damage & short-duration guard (< 1s clamped to 1s, sharePct = 0)
    const emptyDmg = buildWeaponBreakdown(
      [{ id: 'aegis_shield', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 }],
      0.2,
    );
    expect(emptyDmg[0].dps).toBe(0);
    expect(emptyDmg[0].sharePct).toBe(0);
  });
});

describe('DraftSystem', () => {
  it('computes a strictly increasing XP curve', () => {
    for (let lv = 1; lv < 20; lv++) {
      expect(xpForLevel(lv + 1)).toBeGreaterThan(xpForLevel(lv));
    }
  });

  it('enforces 4-weapon and 4-tome slot caps and emits no duplicates', () => {
    const player = makePlayer({
      weapons: WEAPON_IDS.slice(0, MAX_WEAPON_SLOTS).map((id) => ({
        id,
        level: 2,
        cooldownTimer: 0,
        rarityBonus: 1,
        orbitPhase: 0,
        damageDealt: 0,
      })),
      tomes: TOME_IDS.slice(0, MAX_TOME_SLOTS).map((id) => ({
        id,
        level: 3,
        rarityBonus: 1,
      })),
    });

    const ownedWep = new Set(player.weapons.map((w) => w.id));
    const ownedTome = new Set(player.tomes.map((t) => t.id));
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, player.tomes, {});
    const rng = new RNG(1337);

    for (let trial = 0; trial < 40; trial++) {
      const options = generateLevelUpOptions(player, stats, rng, 3);
      expect(options).toHaveLength(3);

      const seenKeys = new Set<string>();
      for (const opt of options) {
        const key = `${opt.category}:${opt.itemId}`;
        expect(seenKeys.has(key)).toBe(false);
        seenKeys.add(key);

        // Must never offer a 5th new weapon or tome
        expect(opt.isNew).toBe(false);
        if (opt.category === 'weapon') {
          expect(ownedWep.has(opt.itemId as WeaponId)).toBe(true);
        } else {
          expect(ownedTome.has(opt.itemId as (typeof TOME_IDS)[number])).toBe(true);
        }
      }
    }
  });

  it('provides fallback stat boons when all 4 weapon & 4 tome slots are maxed at Lv8', () => {
    const player = makePlayer({
      weapons: WEAPON_IDS.slice(0, MAX_WEAPON_SLOTS).map((id) => ({
        id,
        level: MAX_ITEM_LEVEL,
        cooldownTimer: 0,
        rarityBonus: 1,
        orbitPhase: 0,
        damageDealt: 0,
      })),
      tomes: TOME_IDS.slice(0, MAX_TOME_SLOTS).map((id) => ({
        id,
        level: MAX_ITEM_LEVEL,
        rarityBonus: 1,
      })),
    });

    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, player.tomes, {});
    const options = generateLevelUpOptions(player, stats, new RNG(7), 3);
    expect(options).toHaveLength(3);
    for (const opt of options) {
      expect(opt.id.startsWith('boon_')).toBe(true);
    }

    const beforeDmgBonus = player.shrineBonuses.damageMult;
    const beforeSilver = player.silver;
    const beforeMaxHp = player.maxHp;
    for (const opt of options) {
      applyDraftOption(player, opt);
    }
    expect(
      player.shrineBonuses.damageMult > beforeDmgBonus ||
        player.silver > beforeSilver ||
        player.maxHp > beforeMaxHp,
    ).toBe(true);
    expect(player.weapons.length).toBe(MAX_WEAPON_SLOTS);
    expect(player.tomes.length).toBe(MAX_TOME_SLOTS);
  });

  it('increases high-rarity probability with higher Luck over many rolls', () => {
    const player = makePlayer();
    const lowLuckStats = { luck: 0 };
    const highLuckStats = { luck: 3.5 };
    const rngLow = new RNG(101);
    const rngHigh = new RNG(101);

    const trials = 1200;
    let lowHighTier = 0;
    let highHighTier = 0;

    for (let i = 0; i < trials; i++) {
      for (const opt of generateLevelUpOptions(player, lowLuckStats, rngLow, 3)) {
        if (opt.rarity === 'epic' || opt.rarity === 'legendary') lowHighTier++;
      }
      for (const opt of generateLevelUpOptions(player, highLuckStats, rngHigh, 3)) {
        if (opt.rarity === 'epic' || opt.rarity === 'legendary') highHighTier++;
      }
    }

    expect(highHighTier).toBeGreaterThan(lowHighTier * 1.6);
  });

  it('preserves non-decreasing rarity bonus on weapon upgrades and supports shrines & chests', () => {
    const player = makePlayer({ silver: 0, hp: 100, maxHp: 135 });
    const legOption = {
      id: 'weapon:bonk_hammer:2:legendary',
      category: 'weapon' as const,
      itemId: 'bonk_hammer' as const,
      name: 'Bonk Hammer',
      shortIcon: 'BNK',
      color: 0xf4b942,
      rarity: 'legendary' as const,
      isNew: false,
      currentLevel: 1,
      nextLevel: 2,
      description: '',
      statSummary: '',
    };
    applyDraftOption(player, legOption);
    expect(player.weapons[0].level).toBe(2);
    expect(player.weapons[0].rarityBonus).toBeCloseTo(1.7, 3);

    applyDraftOption(player, { ...legOption, rarity: 'common', nextLevel: 3 });
    expect(player.weapons[0].level).toBe(3);
    expect(player.weapons[0].rarityBonus).toBeGreaterThanOrEqual(1.7);

    const chargeBoons = generateShrineBoons('charge', new RNG(55), 0);
    expect(chargeBoons).toHaveLength(3);
    const greedBoons = generateShrineBoons('greed', new RNG(55), 0);
    expect(greedBoons.length).toBeGreaterThanOrEqual(2);
    const blood = greedBoons.find((b) => b.id === 'greed_blood_tithe')!;
    const horde = greedBoons.find((b) => b.id === 'greed_elite_pack')!;
    const harvest = greedBoons.find((b) => b.id === 'greed_cursed_harvest')!;
    expect(blood.healPct).toBe(-0.25);
    expect(blood.instantGold).toBe(65);
    expect(horde.instantGold).toBe(80);
    expect(harvest.instantGold).toBe(50);

    applyShrineBoon(player, blood);
    expect(player.hp).toBe(75);
    expect(player.silver).toBe(120);
    expect(player.gold).toBe(65);

    const chest = rollChestReward(player, new RNG(99), 2);
    applyChestReward(player, chest);
    expect(player.relics[chest.relicId]).toBe(1);
    expect(player.silver).toBeGreaterThan(120);
  });

  it('awards consolation Gold on skipDraft and guards when skips are exhausted', () => {
    const player = makePlayer({ gold: 10, skips: 1 });

    const okRes = skipDraft(player);
    expect(okRes).toEqual({ ok: true, goldAwarded: SKIP_GOLD_CONSOLATION });
    expect(player.skips).toBe(0);
    expect(player.gold).toBe(10 + SKIP_GOLD_CONSOLATION);

    const failRes = skipDraft(player);
    expect(failRes).toEqual({ ok: false, goldAwarded: 0 });
    expect(player.skips).toBe(0);
    expect(player.gold).toBe(10 + SKIP_GOLD_CONSOLATION);
  });

  it('excludes banished weapons, tomes, and relics across drafts, chests, moai, and merchant (with safe fallback)', () => {
    const player = makePlayer({ banishes: 6 });

    // Banish a weapon and a tome via DraftOption
    const wepOpt = {
      id: 'weapon:firestaff:1:common',
      category: 'weapon' as const,
      itemId: 'firestaff' as const,
      name: 'Firestaff',
      shortIcon: 'FIR',
      color: 0xff5500,
      rarity: 'common' as const,
      isNew: true,
      currentLevel: 0,
      nextLevel: 1,
      description: '',
      statSummary: '',
    };
    const tomeOpt = {
      id: 'tome:agility:1:rare',
      category: 'tome' as const,
      itemId: 'agility' as const,
      name: 'Agility Tome',
      shortIcon: 'AGI',
      color: 0x00ffaa,
      rarity: 'rare' as const,
      isNew: true,
      currentLevel: 0,
      nextLevel: 1,
      description: '',
      statSummary: '',
    };
    const boonOpt = {
      id: 'boon_might:epic',
      category: 'tome' as const,
      itemId: 'damage' as const,
      name: 'Apex Might',
      shortIcon: 'DMG',
      color: 0xff5a52,
      rarity: 'epic' as const,
      isNew: false,
      currentLevel: MAX_ITEM_LEVEL,
      nextLevel: MAX_ITEM_LEVEL + 1,
      description: '',
      statSummary: '',
    };

    expect(banishDraftOption(player, wepOpt)).toBe(true);
    expect(banishDraftOption(player, tomeOpt)).toBe(true);
    // Overflow boon_* options must be declined gracefully without spending a banish
    expect(banishDraftOption(player, boonOpt)).toBe(false);
    expect(player.banishes).toBe(4);
    expect(player.banishedWeapons).toEqual(['firestaff']);
    expect(player.banishedTomes).toEqual(['agility']);

    // Also banish owned starter weapon bonk_hammer so its upgrades are excluded too
    expect(
      banishDraftOption(player, {
        ...wepOpt,
        id: 'weapon:bonk_hammer:2:common',
        itemId: 'bonk_hammer',
        isNew: false,
      }),
    ).toBe(true);
    expect(player.banishes).toBe(3);

    const rng = new RNG(2026);
    for (let trial = 0; trial < 50; trial++) {
      const opts = generateLevelUpOptions(player, { luck: 1 }, rng, 3);
      expect(opts).toHaveLength(3);
      for (const o of opts) {
        if (o.category === 'weapon') {
          expect(o.itemId).not.toBe('firestaff');
          expect(o.itemId).not.toBe('bonk_hammer');
        } else if (!o.id.startsWith('boon_')) {
          expect(o.itemId).not.toBe('agility');
        }
      }
    }

    // Banish 3 relics and verify exclusion across chests, Moai, and Merchant
    expect(banishRelic(player, 'spring_boots')).toBe(true);
    expect(banishRelic(player, 'vampire_fang')).toBe(true);
    expect(banishRelic(player, 'spiked_shield')).toBe(true);
    expect(player.banishes).toBe(0);
    // Exhausted banishes rejected cleanly
    expect(banishRelic(player, 'lucky_clover')).toBe(false);
    expect(player.banishedRelics).toEqual(['spring_boots', 'vampire_fang', 'spiked_shield']);

    const bannedSet = new Set(player.banishedRelics);
    for (let trial = 0; trial < 40; trial++) {
      const chest = rollChestReward(player, rng, 1.5);
      expect(bannedSet.has(chest.relicId)).toBe(false);

      const moai = generateMoaiOptions(player, rng, 1.5, 3);
      expect(moai).toHaveLength(3);
      expect(new Set(moai.map((m) => m.relicId)).size).toBe(3);
      for (const m of moai) {
        expect(bannedSet.has(m.relicId)).toBe(false);
      }

      const merchant = generateMerchantOffers(player, rng, 1.5, 3);
      expect(merchant).toHaveLength(3);
      expect(new Set(merchant.map((m) => m.relicId)).size).toBe(3);
      for (const m of merchant) {
        expect(bannedSet.has(m.relicId)).toBe(false);
        expect(m.priceGold).toBe(MERCHANT_RARITY_PRICES[m.rarity]);
        expect(m.sold).toBe(false);
      }
    }

    // Safe fallback when every single relic is banished
    player.banishedRelics = [...RELIC_IDS];
    const fallbackChest = rollChestReward(player, rng, 0);
    expect(RELIC_MAP[fallbackChest.relicId]).toBeDefined();
    expect(generateMoaiOptions(player, rng, 0, 3)).toHaveLength(3);
    expect(generateMerchantOffers(player, rng, 0, 3)).toHaveLength(3);
  });

  it('generates Moai options and Merchant offers with accurate stacksOwned and rarity pricing', () => {
    const player = makePlayer({
      relics: {
        spring_boots: 2,
        stomp_cleats: 1,
        magnet_core: 3,
      },
    });
    const rng = new RNG(31415);

    const moai = generateMoaiOptions(player, rng, 0.5, 3);
    expect(moai).toHaveLength(3);
    expect(new Set(moai.map((m) => m.relicId)).size).toBe(3);
    for (const opt of moai) {
      expect(opt.stacksOwned).toBe(player.relics[opt.relicId] ?? 0);
      expect(opt.name).toBe(RELIC_MAP[opt.relicId].name);
    }

    const offers = generateMerchantOffers(player, rng, 0.5, 3);
    expect(offers).toHaveLength(3);
    expect(new Set(offers.map((o) => o.relicId)).size).toBe(3);
    for (const offer of offers) {
      expect(offer.sold).toBe(false);
      expect(offer.stacksOwned).toBe(player.relics[offer.relicId] ?? 0);
      expect(offer.priceGold).toBe(MERCHANT_RARITY_PRICES[offer.rarity]);
    }
  });

  it('handles Microwave costs, state snapshot, sacrifice & overclock duplication, and error guards', () => {
    expect(getMicrowaveCosts(0)).toEqual({ sacrificeCostGold: 40, overclockCostGold: 85 });
    expect(getMicrowaveCosts(1)).toEqual({ sacrificeCostGold: 60, overclockCostGold: 120 });
    expect(getMicrowaveCosts(2)).toEqual({ sacrificeCostGold: 80, overclockCostGold: 155 });

    const mwEntity: InteractableEntity = {
      id: 42,
      kind: 'microwave',
      pos: { x: 10, y: 0, z: 10 },
      radius: 2.8,
      cost: 0,
      used: false,
      chargeProgress: 0,
      chargeDuration: 0,
      active: true,
      pulsePhase: 0,
      chargesRemaining: 2,
      maxCharges: 3,
    };

    const player = makePlayer({
      gold: 200,
      relics: {
        spring_boots: 1,
        stomp_cleats: 1,
        chain_capacitor: 4, // maxStacks = 4
      },
    });

    const state = buildMicrowaveState(mwEntity, player);
    expect(state.entityId).toBe(42);
    expect(state.usesRemaining).toBe(2);
    expect(state.maxUses).toBe(3);
    expect(state.sacrificeCostGold).toBe(60); // 1 use already consumed
    expect(state.overclockCostGold).toBe(120);
    expect(state.ownedRelics.map((r) => r.relicId)).toEqual([
      'spring_boots',
      'stomp_cleats',
      'chain_capacitor',
    ]);

    // Error guards leave player untouched
    expect(applyMicrowaveDuplicate(player, 'vampire_fang', 'stomp_cleats', 40)).toEqual({
      ok: false,
      reason: 'missing_target',
      newStacks: 0,
    });
    expect(applyMicrowaveDuplicate(player, 'spring_boots', 'spring_boots', 40)).toEqual({
      ok: false,
      reason: 'same_relic',
      newStacks: 1,
    });
    expect(applyMicrowaveDuplicate(player, 'spring_boots', 'vampire_fang', 40)).toEqual({
      ok: false,
      reason: 'missing_sacrifice',
      newStacks: 1,
    });
    expect(applyMicrowaveDuplicate(player, 'spring_boots', 'stomp_cleats', 999)).toEqual({
      ok: false,
      reason: 'insufficient_gold',
      newStacks: 1,
    });
    expect(player.gold).toBe(200);
    expect(player.relics).toEqual({
      spring_boots: 1,
      stomp_cleats: 1,
      chain_capacitor: 4,
    });

    // Sacrifice mode: clones spring_boots (+1), consumes stomp_cleats (1 -> deleted), spends 40G
    const sacRes = applyMicrowaveDuplicate(player, 'spring_boots', 'stomp_cleats', 40);
    expect(sacRes).toEqual({ ok: true, newStacks: 2 });
    expect(player.gold).toBe(160);
    expect(player.relics.spring_boots).toBe(2);
    expect('stomp_cleats' in player.relics).toBe(false);

    // Gold-only overclock mode: chain_capacitor maxStacks is 4 -> can overclock to 5 and 6 (maxStacks + 2)
    const oc1 = applyMicrowaveDuplicate(player, 'chain_capacitor', null, 80);
    expect(oc1).toEqual({ ok: true, newStacks: 5 });
    expect(player.gold).toBe(80);
    expect(player.relics.chain_capacitor).toBe(5);

    const oc2 = applyMicrowaveDuplicate(player, 'chain_capacitor', null, 80);
    expect(oc2).toEqual({ ok: true, newStacks: 6 });
    expect(player.gold).toBe(0);
    expect(player.relics.chain_capacitor).toBe(6);

    // Exceeding cfg.maxStacks + 2 is rejected with 'max_stacks'
    player.gold = 500;
    const oc3 = applyMicrowaveDuplicate(player, 'chain_capacitor', null, 80);
    expect(oc3).toEqual({ ok: false, reason: 'max_stacks', newStacks: 6 });
    expect(player.gold).toBe(500);
    expect(player.relics.chain_capacitor).toBe(6);
  });

  it('excludes all Tome cards under no_tomes (maxTomeSlots = 0) and scales Merchant prices under greed_rush (1.5x)', () => {
    const rng = new RNG(4040);

    // 1. no_tomes (maxTomeSlots = 0): only weapon cards offered while weapon upgrades/slots exist
    const freshPlayer = makePlayer();
    for (let trial = 0; trial < 30; trial++) {
      const opts = generateLevelUpOptions(freshPlayer, { luck: 1 }, rng, 3, 0);
      expect(opts).toHaveLength(3);
      for (const opt of opts) {
        expect(opt.category).toBe('weapon');
      }
    }

    // Even if all 4 weapon slots are maxed at Lv8, maxTomeSlots = 0 falls back strictly to overflow boon_* cards
    const maxedWeaponsPlayer = makePlayer({
      weapons: WEAPON_IDS.slice(0, MAX_WEAPON_SLOTS).map((id) => ({
        id,
        level: MAX_ITEM_LEVEL,
        cooldownTimer: 0,
        rarityBonus: 1,
        orbitPhase: 0,
        damageDealt: 0,
      })),
      tomes: [{ id: 'damage', level: 1, rarityBonus: 1 }],
    });
    const fallbackOpts = generateLevelUpOptions(maxedWeaponsPlayer, { luck: 0 }, rng, 3, 0);
    expect(fallbackOpts).toHaveLength(3);
    for (const opt of fallbackOpts) {
      expect(opt.id.startsWith('boon_')).toBe(true);
    }

    // 2. greed_rush (priceMult = 1.5): scales Merchant prices via Math.round(base * 1.5)
    const greedPriceMult = CHALLENGE_MAP.greed_rush.priceMult ?? 1.5;
    for (let trial = 0; trial < 20; trial++) {
      const offers = generateMerchantOffers(freshPlayer, rng, 1.5, 3, greedPriceMult);
      expect(offers).toHaveLength(3);
      for (const offer of offers) {
        expect(offer.priceGold).toBe(Math.round(MERCHANT_RARITY_PRICES[offer.rarity] * greedPriceMult));
      }
    }
  });
});

describe('WeaponSystem & EnemySystem', () => {
  it('triggers Stomp Cleats shockwave damage, VFX, audio, and pot callback', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(12);
    const events = createEmptyFrameEvents();
    const player = makePlayer({ relics: { stomp_cleats: 2 } });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], player.relics);

    const target = enemySystem.spawnEnemy(
      'goblin',
      { x: 2, y: 0, z: 0 },
      FLAT_TERRAIN,
      BIOME_MAP.highlands,
      1.0,
    )!;
    const initialHp = target.hp;

    let potCallbackCalled = false;
    const triggered = weaponSystem.triggerStomp(
      0,
      0,
      0,
      12,
      stats,
      player,
      enemySystem,
      events,
      rng,
      () => {
        potCallbackCalled = true;
      },
    );

    expect(triggered).toBe(true);
    expect(potCallbackCalled).toBe(true);
    expect(target.hp).toBeLessThan(initialHp);
    expect(events.vfx.some((v) => v.kind === 'slam_ring')).toBe(true);
    expect(events.audio.some((a) => a.kind === 'slam')).toBe(true);
    expect(events.popups.length).toBeGreaterThan(0);
    expect(events.cameraShake).toBeGreaterThan(0);
  });

  it('fires auto-weapons, populates orbiting blades, and handles thorns + boss phase 2', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(77);
    const events = createEmptyFrameEvents();

    const player = makePlayer({
      weapons: [
        { id: 'bonk_hammer', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
        { id: 'orbiting_blades', level: 2, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
        { id: 'flamewalker', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
      relics: { spiked_shield: 1 },
      trailDistance: 3.0,
      horizontalSpeed: 10,
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], player.relics);

    const enemy = enemySystem.spawnEnemy(
      'stone_golem',
      { x: 0, y: 0, z: -2.0 },
      FLAT_TERRAIN,
      BIOME_MAP.highlands,
      1.0,
    )!;
    const hpBefore = enemy.hp;

    weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, events);

    expect(enemy.hp).toBeLessThan(hpBefore);
    expect(weaponSystem.getOrbitBladePositions().length).toBeGreaterThanOrEqual(2);
    expect(weaponSystem.getHazards().some((h) => h.kind === 'flame_trail')).toBe(true);
    expect(events.vfx.some((v) => v.kind === 'shockwave')).toBe(true);
    expect(events.audio.some((a) => a.kind === 'bonk')).toBe(true);

    // Contact damage with thorns & i-frames
    const hpBeforeContact = player.hp;
    const golemHpBeforeThorns = enemy.hp;
    enemy.pos.x = 0.2;
    enemy.pos.z = 0.2;
    enemySystem.update(0.016, player, stats, BIOME_MAP.highlands, 10, false, FLAT_TERRAIN, rng, events);
    expect(player.hp).toBeLessThan(hpBeforeContact);
    expect(player.invulnTimer).toBeCloseTo(0.45, 2);
    expect(enemy.hp).toBeLessThan(golemHpBeforeThorns);

    // Boss phase 2 transition
    const boss = enemySystem.spawnBoss('king_bonk', { x: 20, y: 0, z: 0 }, 0, FLAT_TERRAIN);
    expect(boss.phase).toBe(1);
    enemySystem.damageBoss(boss.maxHp * 0.6, true, events);
    expect(boss.phase).toBe(2);
  });

  it('triggers Tier 3 Boss Arsenal Seal at 66% and 33% HP, pausing secondary weapons while keeping starter active', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(303);

    const player = makePlayer({
      weapons: [
        { id: 'bonk_hammer', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
        { id: 'orbiting_blades', level: 2, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
        { id: 'flamewalker', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
      trailDistance: 4.0,
      horizontalSpeed: 10,
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});

    // Tier 3 Boss spawns with Tier 3 HP/damage scaling (2.45x HP, 1.75x damage vs Tier 1)
    const t1System = new EnemySystem();
    const t1Boss = t1System.spawnBoss('frost_warden', { x: 25, y: 0, z: 0 }, 2, FLAT_TERRAIN, 1.0, { tier: 1 });
    const t3Boss = enemySystem.spawnBoss('frost_warden', { x: 25, y: 0, z: 0 }, 2, FLAT_TERRAIN, 1.0, { tier: 3 });
    expect(t3Boss.maxHp).toBeGreaterThan(t1Boss.maxHp * 2.3);
    expect(t3Boss.damage).toBeGreaterThan(t1Boss.damage * 1.6);

    // Above 66% HP -> no seal yet
    const ev0 = createEmptyFrameEvents();
    enemySystem.damageBoss(t3Boss.maxHp * 0.2, false, ev0);
    enemySystem.update(0.016, player, stats, BIOME_MAP.frostbite, 60, false, FLAT_TERRAIN, rng, ev0, undefined, {
      tier: 3,
    });
    expect(player.sealedWeaponsTimer).toBe(0);

    // Crossing <= 66% HP -> triggers Arsenal Seal (10s) with purple VFX, boss_slam audio & popup
    const ev1 = createEmptyFrameEvents();
    enemySystem.damageBoss(t3Boss.maxHp * 0.2, false, ev1); // now ~60% HP
    enemySystem.update(0.016, player, stats, BIOME_MAP.frostbite, 61, false, FLAT_TERRAIN, rng, ev1, undefined, {
      tier: 3,
    });
    expect(player.sealedWeaponsTimer).toBe(ARSENAL_SEAL_DURATION);
    expect(ev1.vfx.some((v) => v.kind === 'portal_pulse' && v.color === 0x9c54ff)).toBe(true);
    expect(ev1.vfx.some((v) => v.kind === 'shockwave' && v.color === 0x9c54ff)).toBe(true);
    expect(ev1.audio.some((a) => a.kind === 'boss_slam')).toBe(true);
    expect(
      ev1.popups.some(
        (p) =>
          p.label === 'ARSENAL SEALED! (10s)' &&
          p.amount === 0 &&
          p.isCrit === true &&
          p.color === 0xb86cff,
      ),
    ).toBe(true);

    // While sealed: starter weapon (slot 0 bonk_hammer) STILL fires, secondary orbiting_blades & flamewalker stay paused
    const target = enemySystem.spawnEnemy(
      'stone_golem',
      { x: 0, y: 0, z: -2.0 },
      FLAT_TERRAIN,
      BIOME_MAP.frostbite,
      1.0,
    )!;
    const golemHpBefore = target.hp;
    const wepEventsSealed = createEmptyFrameEvents();
    weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, wepEventsSealed);

    expect(target.hp).toBeLessThan(golemHpBefore);
    expect(wepEventsSealed.audio.some((a) => a.kind === 'bonk')).toBe(true);
    expect(weaponSystem.getOrbitBladePositions()).toHaveLength(0);
    expect(weaponSystem.getHazards().some((h) => h.kind === 'flame_trail')).toBe(false);

    // Once seal expires, secondary weapons resume immediately
    player.sealedWeaponsTimer = 0;
    const wepEventsUnsealed = createEmptyFrameEvents();
    weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, wepEventsUnsealed);
    expect(weaponSystem.getOrbitBladePositions().length).toBeGreaterThanOrEqual(2);
    expect(weaponSystem.getHazards().some((h) => h.kind === 'flame_trail')).toBe(true);

    // Crossing <= 33% HP triggers second seal, and does not spam on subsequent ticks
    const ev2 = createEmptyFrameEvents();
    enemySystem.damageBoss(t3Boss.maxHp * 0.35, false, ev2); // now ~25% HP
    enemySystem.update(0.016, player, stats, BIOME_MAP.frostbite, 62, false, FLAT_TERRAIN, rng, ev2, undefined, {
      tier: 3,
    });
    expect(player.sealedWeaponsTimer).toBe(ARSENAL_SEAL_DURATION);

    player.sealedWeaponsTimer = 0;
    const ev3 = createEmptyFrameEvents();
    enemySystem.update(0.016, player, stats, BIOME_MAP.frostbite, 63, false, FLAT_TERRAIN, rng, ev3, undefined, {
      tier: 3,
    });
    expect(player.sealedWeaponsTimer).toBe(0);

    // Tier 1 boss never seals even below 33% HP
    const evT1 = createEmptyFrameEvents();
    t1System.damageBoss(t1Boss.maxHp * 0.75, false, evT1);
    t1System.update(0.016, player, stats, BIOME_MAP.frostbite, 60, false, FLAT_TERRAIN, rng, evT1, undefined, {
      tier: 1,
    });
    expect(player.sealedWeaponsTimer).toBe(0);

    // Tier 3 boss does NOT seal when player only has their starter weapon (weapons.length === 1)
    const soloPlayer = makePlayer({
      weapons: [{ id: 'bonk_hammer', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 }],
    });
    const soloSystem = new EnemySystem();
    const soloBoss = soloSystem.spawnBoss('frost_warden', { x: 25, y: 0, z: 0 }, 2, FLAT_TERRAIN, 1.0, { tier: 3 });
    const evSolo = createEmptyFrameEvents();
    soloSystem.damageBoss(soloBoss.maxHp * 0.5, false, evSolo);
    soloSystem.update(0.016, soloPlayer, stats, BIOME_MAP.frostbite, 60, false, FLAT_TERRAIN, rng, evSolo, undefined, {
      tier: 3,
    });
    expect(soloPlayer.sealedWeaponsTimer).toBe(0);
  });

  it('spawns Final Swarm phantom wraiths bypassing unlockTime and respecting MAX_ACTIVE_ENEMIES cap', () => {
    const enemySystem = new EnemySystem();
    const rng = new RNG(808);
    const player = makePlayer({ invulnTimer: 999 });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});
    const events = createEmptyFrameEvents();

    // Without finalSwarmActive, phantoms never spawn even past stageDuration
    for (let i = 0; i < 20; i++) {
      enemySystem.update(0.1, player, stats, BIOME_MAP.highlands, 260, false, FLAT_TERRAIN, rng, events, undefined, {
        tier: 1,
        finalSwarmActive: false,
      });
    }
    expect(enemySystem.getEnemies().some((e) => e.archetype === 'phantom')).toBe(false);

    // With finalSwarmActive: true, fast flying 'phantom' wraiths spawn continuously
    for (let i = 0; i < 20; i++) {
      enemySystem.update(0.1, player, stats, BIOME_MAP.highlands, 265, false, FLAT_TERRAIN, rng, events, undefined, {
        tier: 1,
        finalSwarmActive: true,
      });
    }
    const phantomsEarly = enemySystem.getEnemies().filter((e) => e.archetype === 'phantom');
    expect(phantomsEarly.length).toBeGreaterThan(0);
    expect(phantomsEarly[0].flying).toBe(true);

    // Overtime scaling increases phantom speed & HP further
    const lateSystem = new EnemySystem();
    for (let i = 0; i < 15; i++) {
      lateSystem.update(0.1, player, stats, BIOME_MAP.highlands, 340, false, FLAT_TERRAIN, rng, events, undefined, {
        tier: 1,
        finalSwarmActive: true,
      });
    }
    const phantomsLate = lateSystem.getEnemies().filter((e) => e.archetype === 'phantom');
    expect(phantomsLate.length).toBeGreaterThan(0);
    expect(phantomsLate[0].maxHp).toBeGreaterThan(phantomsEarly[0].maxHp);
    expect(phantomsLate[0].speed).toBeGreaterThan(phantomsEarly[0].speed);

    // Cap enforcement: even when arena is full with MAX_ACTIVE_ENEMIES non-phantoms,
    // Final Swarm recycles farthest stragglers so phantoms still spawn without exceeding cap!
    const fullSystem = new EnemySystem();
    for (let i = 0; i < MAX_ACTIVE_ENEMIES; i++) {
      fullSystem.spawnEnemy('goblin', { x: 15 + (i % 40), y: 0, z: 10 + Math.floor(i / 40) }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0);
    }
    expect(fullSystem.getEnemies().length).toBe(MAX_ACTIVE_ENEMIES);

    for (let i = 0; i < 10; i++) {
      fullSystem.update(0.1, player, stats, BIOME_MAP.highlands, 270, false, FLAT_TERRAIN, rng, events, undefined, {
        tier: 1,
        finalSwarmActive: true,
      });
    }
    expect(fullSystem.getEnemies().length).toBeLessThanOrEqual(MAX_ACTIVE_ENEMIES);
    expect(fullSystem.getEnemies().some((e) => e.archetype === 'phantom')).toBe(true);

    // Once the stage Boss is defeated, Final Swarm stops spawning additional phantoms
    const bossDoneSystem = new EnemySystem();
    const boss = bossDoneSystem.spawnBoss('king_bonk', { x: 20, y: 0, z: 0 }, 0, FLAT_TERRAIN);
    bossDoneSystem.damageBoss(boss.maxHp + 100, true, events);
    expect(boss.alive).toBe(false);
    for (let i = 0; i < 20; i++) {
      bossDoneSystem.update(0.1, player, stats, BIOME_MAP.highlands, 280, false, FLAT_TERRAIN, rng, events, undefined, {
        tier: 1,
        finalSwarmActive: true,
      });
    }
    expect(bossDoneSystem.getEnemies().some((e) => e.archetype === 'phantom')).toBe(false);
  });

  it('runs Frost Warden icy cyan attacks and applies Tier & Challenge enemy scaling', () => {
    const enemySystem = new EnemySystem();
    const rng = new RNG(919);
    const player = makePlayer({ invulnTimer: 999 });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});

    // Verify enemy HP/damage/speed scaling under Tier 2 + greed_rush / hyper_speed
    const baseGob = enemySystem.spawnEnemy('goblin', { x: 10, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    const greedGob = enemySystem.spawnEnemy(
      'goblin',
      { x: 12, y: 0, z: 0 },
      FLAT_TERRAIN,
      BIOME_MAP.highlands,
      1.0,
      false,
      false,
      { tier: 2, challengeId: 'greed_rush' },
    )!;
    const turboGob = enemySystem.spawnEnemy(
      'goblin',
      { x: 14, y: 0, z: 0 },
      FLAT_TERRAIN,
      BIOME_MAP.highlands,
      1.0,
      false,
      false,
      { tier: 1, challengeId: 'hyper_speed' },
    )!;

    expect(greedGob.maxHp).toBeCloseTo(
      Math.round(baseGob.maxHp * TIER_MAP[2].enemyHpMult * (1 + (CHALLENGE_MAP.greed_rush.enemyDifficultyAdd ?? 0.35))),
      -1,
    );
    expect(greedGob.damage).toBeGreaterThan(baseGob.damage);
    expect(turboGob.speed).toBeCloseTo(baseGob.speed * (1 + (CHALLENGE_MAP.hyper_speed.enemySpeedBonus ?? 0.35)), 2);

    // Spawn Frost Warden and simulate several attack cycles to verify icy cyan (0x54e3ff) attacks
    enemySystem.reset();
    enemySystem.spawnBoss('frost_warden', { x: 18, y: 0, z: 0 }, 2, FLAT_TERRAIN, 1.0, { tier: 1 });
    const frostEvents = createEmptyFrameEvents();
    let sawIcyVfx = false;
    let sawIcyHazardOrOrb = false;

    for (let step = 0; step < 260; step++) {
      enemySystem.update(0.05, player, stats, BIOME_MAP.frostbite, 10, false, FLAT_TERRAIN, rng, frostEvents);
      if (frostEvents.vfx.some((v) => v.color === 0x54e3ff)) sawIcyVfx = true;
      if (
        enemySystem.getBossHazards().some((h) => h.color === 0x54e3ff) ||
        enemySystem.getEnemyProjectiles().some((p) => p.color === 0x54e3ff)
      ) {
        sawIcyHazardOrOrb = true;
      }
    }

    expect(sawIcyVfx).toBe(true);
    expect(sawIcyHazardOrOrb).toBe(true);
  });

  it('fires revolver (burst_bullet) with piercing bullets, CL4NK extra shot, and tracks Boss damage', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(1101);
    const events = createEmptyFrameEvents();

    const player = makePlayer({
      characterId: 'cl4nk',
      weapons: [
        { id: 'revolver', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.cl4nk, {}, [], {});
    // Revolver baseCount 2 + CL4NK passive +1 = 3 bullets
    const e1 = enemySystem.spawnEnemy('stone_golem', { x: 0, y: 0, z: -6 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    const e2 = enemySystem.spawnEnemy('stone_golem', { x: 0, y: 0, z: -11 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    const e1Start = e1.hp;
    const e2Start = e2.hp;

    weaponSystem.update(0.02, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    const bullets = weaponSystem.getProjectiles().filter((p) => p.kind === 'bullet');
    expect(bullets.length).toBe(3);

    // Step until bullets pierce through both aligned golems
    for (let i = 0; i < 15; i++) {
      weaponSystem.update(0.02, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    }
    expect(e1.hp).toBeLessThan(e1Start);
    expect(e2.hp).toBeLessThan(e2Start);
    expect(player.weapons[0].damageDealt).toBeGreaterThan(0);

    // Boss damage is also recorded in weaponSlot.damageDealt
    enemySystem.reset();
    weaponSystem.reset();
    player.weapons[0].cooldownTimer = 0;
    player.weapons[0].damageDealt = 0;
    const boss = enemySystem.spawnBoss('king_bonk', { x: 0, y: 0, z: -8 }, 0, FLAT_TERRAIN);
    const bossStartHp = boss.hp;
    for (let i = 0; i < 15; i++) {
      weaponSystem.update(0.02, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    }
    expect(boss.hp).toBeLessThan(bossStartHp);
    expect(player.weapons[0].damageDealt).toBe(bossStartHp - boss.hp);
  });

  it('orbits aegis_shield in orbitBladePositions with heavy knockback and cyan shockwave VFX', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(1102);
    const events = createEmptyFrameEvents();

    const player = makePlayer({
      characterId: 'megachad',
      weapons: [
        { id: 'aegis_shield', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.megachad, {}, [], {});
    const target = enemySystem.spawnEnemy('goblin', { x: 5.5, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    target.hp = 500;
    target.maxHp = 500;

    weaponSystem.update(0.016, player, stats, enemySystem, FLAT_TERRAIN, rng, events);

    expect(weaponSystem.getOrbitBladePositions().length).toBe(2);
    expect(target.hp).toBeLessThan(500);
    expect(target.vel.x).toBeGreaterThanOrEqual(14);
    expect(events.vfx.some((v) => v.kind === 'shockwave' && v.color === 0x45e6ff)).toBe(true);
    expect(player.weapons[0].damageDealt).toBeGreaterThan(0);
  });

  it('drops frostwalker frost_trail hazards that damage, apply statusSlowTimer, and reduce enemy speed by 0.55x', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(1103);
    const events = createEmptyFrameEvents();

    const player = makePlayer({
      weapons: [
        { id: 'frostwalker', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
      trailDistance: 3.0,
      horizontalSpeed: 10,
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});

    const chilled = enemySystem.spawnEnemy('stone_golem', { x: 0.8, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    const hpBefore = chilled.hp;

    // Step enough for frost_trail hazard to drop and tick (tickTimer starts at 0.05)
    weaponSystem.update(0.06, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    expect(weaponSystem.getHazards().some((h) => h.kind === 'frost_trail')).toBe(true);
    expect(chilled.hp).toBeLessThan(hpBefore);
    expect(chilled.statusSlowTimer).toBeGreaterThanOrEqual(2.0);

    // Compare movement speed of slowed vs un-slowed enemy in EnemySystem (0.55x)
    const fastSys = new EnemySystem();
    const slowSys = new EnemySystem();
    const pRemote = makePlayer({ pos: { x: 0, y: 0, z: 0 }, invulnTimer: 999 });
    const eFast = fastSys.spawnEnemy('goblin', { x: 25, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    const eSlow = slowSys.spawnEnemy('goblin', { x: 25, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    eSlow.statusSlowTimer = 2.0;

    for (let i = 0; i < 30; i++) {
      fastSys.update(0.02, pRemote, stats, BIOME_MAP.highlands, 0, false, FLAT_TERRAIN, new RNG(5), createEmptyFrameEvents());
      slowSys.update(0.02, pRemote, stats, BIOME_MAP.highlands, 0, false, FLAT_TERRAIN, new RNG(5), createEmptyFrameEvents());
    }
    const fastMoved = 25 - eFast.pos.x;
    const slowMoved = 25 - eSlow.pos.x;
    expect(slowMoved).toBeGreaterThan(0);
    expect(slowMoved / fastMoved).toBeCloseTo(0.55, 1);
    expect(eSlow.statusSlowTimer).toBeCloseTo(1.4, 2);
  });

  it('launches black_hole gravity_orb that pulls enemies inward and implodes on expiry with purple VFX', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(1104);
    const events = createEmptyFrameEvents();

    const player = makePlayer({
      weapons: [
        { id: 'black_hole', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], {});

    const golem = enemySystem.spawnEnemy('stone_golem', { x: 0, y: 0, z: -6.0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    golem.hp = 1000;
    golem.maxHp = 1000;

    // Launch singularity toward golem
    weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    const orb = weaponSystem.getProjectiles().find((p) => p.kind === 'gravity_orb');
    expect(orb).toBeDefined();

    // Advance partway so orb cruises near golem and continuously pulls it inward
    for (let i = 0; i < 6; i++) {
      weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    }
    // Place golem offset within pullRadius of the orb and verify continuous inward pull
    golem.pos.x = orb!.pos.x + 4.0;
    golem.pos.z = orb!.pos.z;
    const offsetDistStart = Math.hypot(golem.pos.x - orb!.pos.x, golem.pos.z - orb!.pos.z);

    weaponSystem.update(0.1, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    const offsetDistAfter = Math.hypot(golem.pos.x - orb!.pos.x, golem.pos.z - orb!.pos.z);
    expect(offsetDistAfter).toBeLessThan(offsetDistStart);

    // Advance through expiry (duration 2.4s) to trigger radial implosion
    const hpBeforeImplosion = golem.hp;
    const implodeEvents = createEmptyFrameEvents();
    for (let i = 0; i < 50; i++) {
      weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, implodeEvents);
      if (!weaponSystem.getProjectiles().some((p) => p.kind === 'gravity_orb')) break;
    }

    expect(weaponSystem.getProjectiles().some((p) => p.kind === 'gravity_orb')).toBe(false);
    expect(golem.hp).toBeLessThan(hpBeforeImplosion);
    expect(implodeEvents.vfx.some((v) => v.kind === 'shockwave' && v.color === 0xa45eff)).toBe(true);
    expect(implodeEvents.vfx.some((v) => v.kind === 'portal_pulse')).toBe(true);
    expect(player.weapons[0].damageDealt).toBeGreaterThan(0);
  });

  it('applies moldy_cheese toxic burn proc on weapon hit and cursed_doll periodic burst every 4.0s', () => {
    const enemySystem = new EnemySystem();
    const weaponSystem = new WeaponSystem();
    const rng = new RNG(1105);
    const events = createEmptyFrameEvents();

    // 4 stacks moldy_cheese => poisonChance clamped to 1.0 (100% deterministic proc)
    const player = makePlayer({
      weapons: [
        { id: 'bonk_hammer', level: 1, cooldownTimer: 0, rarityBonus: 1, orbitPhase: 0, damageDealt: 0 },
      ],
      relics: { moldy_cheese: 4, cursed_doll: 2 },
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], player.relics);

    const target = enemySystem.spawnEnemy('stone_golem', { x: 0, y: 0, z: -2.0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    target.hp = 800;
    target.maxHp = 800;

    weaponSystem.update(0.05, player, stats, enemySystem, FLAT_TERRAIN, rng, events);
    expect(target.statusBurnTimer).toBeGreaterThanOrEqual(3.5);
    expect(target.statusBurnDps).toBeGreaterThanOrEqual(8);

    // Pause bonk_hammer and advance 4.0s to verify Cursed Doll necrotic burst on a distant (15m) foe
    player.weapons[0].cooldownTimer = 99;
    const cursedTarget = enemySystem.spawnEnemy('stone_golem', { x: 15, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    cursedTarget.hp = 800;
    cursedTarget.maxHp = 800;
    // Move original target out of 22m range so cursedTarget is uniquely selected
    target.pos.x = 50;
    enemySystem.getSpatialHash().clear();
    enemySystem.getSpatialHash().insert(cursedTarget.id, cursedTarget.pos.x, cursedTarget.pos.z);
    enemySystem.getSpatialHash().insert(target.id, target.pos.x, target.pos.z);

    const curseEvents = createEmptyFrameEvents();
    const hpBeforeCurse = cursedTarget.hp;
    for (let i = 0; i < 40; i++) {
      weaponSystem.update(0.1, player, stats, enemySystem, FLAT_TERRAIN, rng, curseEvents);
    }
    const expectedMinCurse = Math.round(2 * 42 * stats.damageMult) - 1;
    expect(hpBeforeCurse - cursedTarget.hp).toBeGreaterThanOrEqual(expectedMinCurse);
    expect(curseEvents.vfx.some((v) => v.kind === 'portal_pulse' && v.color === 0xc752ff)).toBe(true);
    expect(curseEvents.popups.some((p) => p.label === 'CURSED!' && p.color === 0xc752ff)).toBe(true);
  });

  it('triggers za_warudo Chrono Watch lethal-save, restores 30% HP, freezes nearby foes, and exhausts charges', () => {
    const enemySystem = new EnemySystem();
    const rng = new RNG(1106);

    const player = makePlayer({
      hp: 5,
      maxHp: 120,
      invulnTimer: 0,
      chronoChargesUsed: 0,
      relics: { za_warudo: 1 },
    });
    const stats = computeEffectiveStats(CHARACTER_MAP.sir_bonk, {}, [], player.relics);
    expect(stats.chronoCharges).toBe(1);

    const attacker = enemySystem.spawnEnemy('stone_golem', { x: 0.2, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    attacker.damage = 200;
    const nearby = enemySystem.spawnEnemy('goblin', { x: 20, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;
    const far = enemySystem.spawnEnemy('goblin', { x: 45, y: 0, z: 0 }, FLAT_TERRAIN, BIOME_MAP.highlands, 1.0)!;

    const events1 = createEmptyFrameEvents();
    enemySystem.update(0.016, player, stats, BIOME_MAP.highlands, 5, false, FLAT_TERRAIN, rng, events1);

    // Chrono Watch saved player from lethal contact damage!
    expect(player.alive).toBe(true);
    expect(events1.gameOver).toBe(false);
    expect(player.chronoChargesUsed).toBe(1);
    expect(player.hp).toBe(Math.round(player.maxHp * 0.3));
    expect(player.invulnTimer).toBeCloseTo(2.5, 2);
    expect(attacker.statusSlowTimer).toBeGreaterThanOrEqual(3.9);
    expect(nearby.statusSlowTimer).toBeGreaterThanOrEqual(3.9);
    expect(far.statusSlowTimer).toBe(0);
    expect(events1.vfx.some((v) => v.kind === 'shockwave' && v.color === 0xffe14d)).toBe(true);
    expect(events1.vfx.some((v) => v.kind === 'level_up' && v.color === 0xffe14d)).toBe(true);
    expect(events1.audio.some((a) => a.kind === 'shrine_activate')).toBe(true);
    expect(
      events1.popups.some(
        (p) => p.label === 'TIME STOP!' && p.amount === 0 && p.isCrit === true && p.color === 0xffe14d,
      ),
    ).toBe(true);

    // Second lethal hit with 0 charges remaining results in normal gameOver
    player.hp = 5;
    player.invulnTimer = 0;
    attacker.attackCooldown = 0;
    attacker.pos.x = 0.2;
    attacker.pos.z = 0;
    const events2 = createEmptyFrameEvents();
    enemySystem.update(0.016, player, stats, BIOME_MAP.highlands, 10, false, FLAT_TERRAIN, rng, events2);
    expect(player.alive).toBe(false);
    expect(events2.gameOver).toBe(true);
    expect(player.chronoChargesUsed).toBe(1);
  });
});

describe('Quests & Milestone Bonuses', () => {
  it('evaluates quest progress, returns newly qualified IDs idempotently, and aggregates milestone bonuses', () => {
    const emptySave = makeSaveSnapshot();
    expect(evaluateQuests(emptySave)).toEqual([]);
    expect(computeQuestMilestoneBonuses(0)).toEqual({
      extraSkips: 0,
      extraBanishes: 0,
      extraRerolls: 0,
      silverMultBonus: 0,
    });

    const midSave = makeSaveSnapshot({
      totalKills: 75,
      lifetimeStats: {
        totalPotsBroken: 42,
        totalGoldEarned: 1200,
        totalMicrowavesUsed: 2,
        totalMoaisConsulted: 3,
        bestMaxSpeed: 19.5,
        bestBhopChain: 8,
      },
      clearedMapTiers: ['highlands:1', 'frostbite:3'],
      completedQuests: ['q_first_blood'],
    });

    expect(getQuestProgress(QUEST_MAP.q_first_blood, midSave)).toBe(75);
    expect(getQuestProgress(QUEST_MAP.q_clear_frostbite, midSave)).toBe(1);
    expect(getQuestProgress(QUEST_MAP.q_clear_dunes, midSave)).toBe(0);
    expect(getQuestProgress(QUEST_MAP.q_tier3_victor, midSave)).toBe(1);

    const newlyCompleted = evaluateQuests(midSave);
    // Already-completed q_first_blood is NOT re-emitted
    expect(newlyCompleted).not.toContain('q_first_blood');
    expect(newlyCompleted).toEqual(
      expect.arrayContaining([
        'q_pot_smasher',
        'q_gold_hoarder',
        'q_speed_demon',
        'q_bhop_master',
        'q_moai_seeker',
        'q_clear_highlands',
        'q_clear_frostbite',
        'q_tier3_victor',
      ]),
    );
    expect(newlyCompleted).not.toContain('q_slayer');
    expect(newlyCompleted).not.toContain('q_microwave_chef');
    expect(newlyCompleted).not.toContain('q_clear_dunes');

    // Milestone bonuses scale at 3, 6, 9, and 12 completed quests
    expect(computeQuestMilestoneBonuses(2)).toEqual({
      extraSkips: 0,
      extraBanishes: 0,
      extraRerolls: 0,
      silverMultBonus: 0,
    });
    expect(computeQuestMilestoneBonuses(3)).toEqual({
      extraSkips: 1,
      extraBanishes: 0,
      extraRerolls: 0,
      silverMultBonus: 0,
    });
    expect(computeQuestMilestoneBonuses(6)).toEqual({
      extraSkips: 1,
      extraBanishes: 1,
      extraRerolls: 0,
      silverMultBonus: 0,
    });
    expect(computeQuestMilestoneBonuses(9)).toEqual({
      extraSkips: 1,
      extraBanishes: 1,
      extraRerolls: 1,
      silverMultBonus: 0,
    });
    expect(computeQuestMilestoneBonuses(QUESTS.length)).toEqual({
      extraSkips: 1,
      extraBanishes: 1,
      extraRerolls: 1,
      silverMultBonus: 0.25,
    });
  });
});

describe('PickupSystem', () => {
  it('pulls pickups within pickupRadius, triggers level-up, and pulls map-wide on vortex', () => {
    const pickups = new PickupSystem();
    const player = makePlayer({ pos: { x: 0, y: 0, z: 0 } });
    const stats = { pickupRadius: 8, xpGainMult: 1, silverMult: 1.5 };
    const events = createEmptyFrameEvents();

    const near = pickups.spawnPickup('xp_gold', 5, 0, 0, 30);
    const far = pickups.spawnPickup('xp_blue', 40, 0, 0, 1);

    // Step briefly: near magnetizes, far does not
    pickups.update(0.1, player, stats, FLAT_TERRAIN, events);
    expect(near.magnetized).toBe(true);
    expect(far.magnetized).toBe(false);

    // Continue pulling near pickup until collected & triggers level-up (lv1 xpToNext = 25)
    for (let i = 0; i < 30; i++) {
      pickups.update(0.05, player, stats, FLAT_TERRAIN, events);
    }
    expect(near.alive).toBe(false);
    expect(player.level).toBe(2);
    expect(player.pendingLevelUps).toBe(1);
    expect(events.levelUpTriggered).toBe(true);
    expect(events.audio.some((a) => a.kind === 'pickup_xp')).toBe(true);

    // Trigger global vortex for far pickup
    const pulled = pickups.triggerMagnetAll();
    expect(pulled).toBe(1);
    expect(far.magnetized).toBe(true);

    const startFarX = far.pos.x;
    pickups.update(0.1, player, stats, FLAT_TERRAIN, events);
    expect(far.pos.x).toBeLessThan(startFarX);
  });

  it('magnetizes and collects Gold pickups cleanly and decomposes spawnLoot goldAmount without flooding', () => {
    const pickups = new PickupSystem();
    const player = makePlayer({ pos: { x: 0, y: 0, z: 0 }, gold: 0 });
    const stats = { pickupRadius: 8, xpGainMult: 1, silverMult: 2.5 };
    const events = createEmptyFrameEvents();

    // Default value for 'gold' is 5; gold should NOT be distorted by silverMult
    const nearGold = pickups.spawnPickup('gold', 6, 0, 0);
    const farGold = pickups.spawnPickup('gold', 35, 0, 0, 10);
    expect(nearGold.value).toBe(5);

    let totalGoldCollected = 0;
    totalGoldCollected += pickups.update(0.05, player, stats, FLAT_TERRAIN, events).goldCollected;
    expect(nearGold.magnetized).toBe(true);
    expect(farGold.magnetized).toBe(false);

    for (let i = 0; i < 30; i++) {
      const sum = pickups.update(0.05, player, stats, FLAT_TERRAIN, events);
      totalGoldCollected += sum.goldCollected;
    }
    expect(nearGold.alive).toBe(false);
    expect(player.gold).toBe(5);
    expect(totalGoldCollected).toBe(5);
    expect(events.audio.some((a) => a.kind === 'pickup_gold')).toBe(true);

    // Vortex pulls farGold too
    expect(pickups.triggerMagnetAll()).toBe(1);
    expect(farGold.magnetized).toBe(true);

    // Verify spawnLoot gold decomposition preserves exact totals and caps coin count
    pickups.reset();
    const rng = new RNG(9001);
    pickups.spawnLoot(0, 0, 0, 0, 0, 0, rng, 18);
    const smallGold = pickups.getPickups().filter((p) => p.alive && p.kind === 'gold');
    expect(smallGold.map((c) => c.value).sort((a, b) => b - a)).toEqual([10, 5, 3]);
    expect(smallGold.reduce((acc, c) => acc + c.value, 0)).toBe(18);

    // Huge boss gold drop is capped sensibly while preserving exact sum
    pickups.reset();
    pickups.spawnLoot(0, 0, 0, 0, 0, 0, rng, 150);
    const bossGold = pickups.getPickups().filter((p) => p.alive && p.kind === 'gold');
    expect(bossGold.length).toBeLessThanOrEqual(8);
    expect(bossGold.reduce((acc, c) => acc + c.value, 0)).toBe(150);

    // Backward-compatible 7-arg call spawns 0 gold coins
    pickups.reset();
    pickups.spawnLoot(0, 0, 0, 10, 5, 0, rng);
    expect(pickups.getPickups().filter((p) => p.alive && p.kind === 'gold')).toHaveLength(0);
  });
});
