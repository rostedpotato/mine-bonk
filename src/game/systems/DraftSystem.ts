import { getRarityWeights, RARITY_ORDER, type RNG } from '../core/RNG';
import { RELIC_IDS, RELIC_MAP } from '../data/relics';
import { TOME_IDS, TOME_MAP } from '../data/tomes';
import { computeWeaponStats, WEAPON_IDS, WEAPON_MAP } from '../data/weapons';
import type {
  ChestReward,
  DraftOption,
  EffectiveStats,
  InteractableEntity,
  MerchantOffer,
  MicrowaveOwnedRelic,
  MicrowaveState,
  MoaiOption,
  PlayerState,
  Rarity,
  RelicId,
  ShrineBoon,
  ShrineType,
  StatModifiers,
  TomeId,
  WeaponId,
} from '../types';
import { applyModifiersToShrineBonuses } from './StatsCalculator';

export const MAX_WEAPON_SLOTS = 4;
export const MAX_TOME_SLOTS = 4;
export const MAX_ITEM_LEVEL = 8;
export const SKIP_GOLD_CONSOLATION = 20;
export const MERCHANT_RARITY_PRICES: Record<Rarity, number> = {
  common: 45,
  rare: 75,
  epic: 115,
  legendary: 165,
};

export type MicrowaveDuplicateError =
  | 'insufficient_gold'
  | 'missing_target'
  | 'missing_sacrifice'
  | 'same_relic'
  | 'max_stacks';

export interface MicrowaveDuplicateResult {
  ok: boolean;
  reason?: MicrowaveDuplicateError;
  newStacks: number;
}

const RARITY_MULT: Record<Rarity, number> = {
  common: 1.0,
  rare: 1.18,
  epic: 1.4,
  legendary: 1.7,
};

const RARITY_LABEL: Record<Rarity, string> = {
  common: 'Common',
  rare: 'Rare',
  epic: 'Epic',
  legendary: 'Legendary',
};

const FALLBACK_BOONS: readonly {
  id: string;
  itemId: TomeId;
  name: string;
  shortIcon: string;
  color: number;
  description: string;
  statSummary: string;
}[] = [
  {
    id: 'boon_might',
    itemId: 'damage',
    name: 'Apex Might',
    shortIcon: 'DMG',
    color: 0xff5a52,
    description: 'Overflow power boosts all weapon damage.',
    statSummary: '+12% Damage',
  },
  {
    id: 'boon_vitality',
    itemId: 'vitality',
    name: 'Elder Vitality',
    shortIcon: 'VIT',
    color: 0x52e069,
    description: 'Fortifies your body and restores HP.',
    statSummary: '+30 Max HP & Heal 35%',
  },
  {
    id: 'boon_greed',
    itemId: 'silver_greed',
    name: 'Royal Bounty',
    shortIcon: 'SLV',
    color: 0xf4c542,
    description: 'Grants a hefty pile of Silver and Fortune.',
    statSummary: '+45 Silver & +15% Silver Mult',
  },
];

/**
 * Smooth roguelike XP curve: snappy first level-ups (~25 XP) scaling into late swarms.
 */
export function xpForLevel(level: number): number {
  const lv = Math.max(1, Math.floor(level));
  return Math.round(25 + (lv - 1) * 20 + Math.pow(lv - 1, 1.5) * 13);
}

function formatModSummary(mod: StatModifiers, scale = 1): string {
  const parts: string[] = [];
  const pct = (v: number) => `${Math.round(v * scale * 100)}%`;
  if (mod.damageMult) parts.push(`+${pct(mod.damageMult)} DMG`);
  if (mod.attackSpeedMult) parts.push(`+${pct(mod.attackSpeedMult)} ATK SPD`);
  if (mod.areaMult) parts.push(`+${pct(mod.areaMult)} Size`);
  if (mod.moveSpeedMult) parts.push(`+${pct(mod.moveSpeedMult)} Speed`);
  if (mod.jumpForceMult) parts.push(`+${pct(mod.jumpForceMult)} Jump`);
  if (mod.pickupRadius) parts.push(`+${(mod.pickupRadius * scale).toFixed(1)}m Pull`);
  if (mod.xpGainMult) parts.push(`+${pct(mod.xpGainMult)} XP`);
  if (mod.critChance) parts.push(`+${pct(mod.critChance)} Crit`);
  if (mod.critDamage) parts.push(`+${pct(mod.critDamage)} Crit DMG`);
  if (mod.maxHp) parts.push(`+${Math.round(mod.maxHp * scale)} HP`);
  if (mod.hpRegen) parts.push(`+${(mod.hpRegen * scale).toFixed(1)} Regen`);
  if (mod.armor) parts.push(`+${Math.round(mod.armor * scale)} Armor`);
  if (mod.silverMult) parts.push(`+${pct(mod.silverMult)} Silver`);
  if (mod.luck) parts.push(`+${(mod.luck * scale).toFixed(2)} Luck`);
  if (mod.extraJumps) parts.push(`+${Math.round(mod.extraJumps * scale)} Jump`);
  return parts.join(', ');
}

function buildWeaponOption(
  id: WeaponId,
  isNew: boolean,
  currentLevel: number,
  currentRarityBonus: number,
  rarity: Rarity,
): DraftOption {
  const cfg = WEAPON_MAP[id];
  const nextLevel = isNew ? 1 : Math.min(MAX_ITEM_LEVEL, currentLevel + 1);
  const mult = cfg.rarityMultipliers[rarity] ?? RARITY_MULT[rarity];
  const projectedBonus = isNew
    ? mult
    : Number((Math.max(currentRarityBonus, mult) + (currentRarityBonus >= mult ? (mult - 1) * 0.15 : 0)).toFixed(4));

  const nextStats = computeWeaponStats(id, nextLevel, projectedBonus);
  let statSummary: string;
  if (isNew) {
    statSummary = `${Math.round(nextStats.damage)} DMG · ${nextStats.cooldown.toFixed(2)}s CD · ${nextStats.count}x`;
  } else {
    const prevStats = computeWeaponStats(id, currentLevel, currentRarityBonus);
    const changes: string[] = [];
    const dmgDelta = Math.round(nextStats.damage - prevStats.damage);
    if (dmgDelta > 0) changes.push(`+${dmgDelta} DMG`);
    const countDelta = nextStats.count - prevStats.count;
    if (countDelta > 0) changes.push(`+${countDelta} Proj`);
    const areaPct = Math.round((nextStats.area / prevStats.area - 1) * 100);
    if (areaPct > 0) changes.push(`+${areaPct}% Area`);
    const cdPct = Math.round((1 - nextStats.cooldown / prevStats.cooldown) * 100);
    if (cdPct > 0) changes.push(`-${cdPct}% CD`);
    statSummary = changes.length > 0 ? changes.join(', ') : `${RARITY_LABEL[rarity]} Boost`;
  }

  return {
    id: `weapon:${id}:${nextLevel}:${rarity}`,
    category: 'weapon',
    itemId: id,
    name: cfg.name,
    shortIcon: cfg.shortIcon,
    color: cfg.color,
    rarity,
    isNew,
    currentLevel,
    nextLevel,
    description: cfg.description,
    statSummary,
  };
}

function buildTomeOption(
  id: TomeId,
  isNew: boolean,
  currentLevel: number,
  rarity: Rarity,
): DraftOption {
  const cfg = TOME_MAP[id];
  const nextLevel = isNew ? 1 : Math.min(MAX_ITEM_LEVEL, currentLevel + 1);
  const mult = RARITY_MULT[rarity];
  return {
    id: `tome:${id}:${nextLevel}:${rarity}`,
    category: 'tome',
    itemId: id,
    name: cfg.name,
    shortIcon: cfg.shortIcon,
    color: cfg.color,
    rarity,
    isNew,
    currentLevel,
    nextLevel,
    description: cfg.description,
    statSummary: formatModSummary(cfg.perLevel, isNew ? mult : 1 + (mult - 1) * 0.5),
  };
}

interface Candidate {
  category: 'weapon' | 'tome';
  itemId: WeaponId | TomeId;
  isNew: boolean;
  currentLevel: number;
  currentRarityBonus: number;
}

/**
 * Generates level-up draft options respecting the 4-weapon / maxTomeSlots caps,
 * level 8 ceiling, uniqueness per roll, and Luck-weighted rarity distribution.
 * Falls back to overflow permanent stat boons when all owned slots are maxed.
 * Passing `maxTomeSlots = 0` (e.g. `no_tomes` Challenge) excludes all Tome cards.
 */
export function generateLevelUpOptions(
  player: PlayerState,
  stats: Pick<EffectiveStats, 'luck'>,
  rng: RNG,
  count = 3,
  maxTomeSlots = MAX_TOME_SLOTS,
): DraftOption[] {
  const candidates: Candidate[] = [];
  const ownedWeaponIds = new Set<WeaponId>();
  const ownedTomeIds = new Set<TomeId>();
  const banishedWeapons = new Set<WeaponId>(player.banishedWeapons ?? []);
  const banishedTomes = new Set<TomeId>(player.banishedTomes ?? []);
  const effectiveMaxTomeSlots = Number.isFinite(maxTomeSlots)
    ? Math.max(0, Math.floor(maxTomeSlots))
    : MAX_TOME_SLOTS;

  for (let i = 0; i < player.weapons.length; i++) {
    const slot = player.weapons[i];
    ownedWeaponIds.add(slot.id);
    if (slot.level < MAX_ITEM_LEVEL && !banishedWeapons.has(slot.id)) {
      candidates.push({
        category: 'weapon',
        itemId: slot.id,
        isNew: false,
        currentLevel: slot.level,
        currentRarityBonus: slot.rarityBonus,
      });
    }
  }

  if (player.weapons.length < MAX_WEAPON_SLOTS) {
    for (let i = 0; i < WEAPON_IDS.length; i++) {
      const id = WEAPON_IDS[i];
      if (!ownedWeaponIds.has(id) && !banishedWeapons.has(id)) {
        candidates.push({
          category: 'weapon',
          itemId: id,
          isNew: true,
          currentLevel: 0,
          currentRarityBonus: 1.0,
        });
      }
    }
  }

  if (effectiveMaxTomeSlots > 0) {
    for (let i = 0; i < player.tomes.length; i++) {
      const slot = player.tomes[i];
      ownedTomeIds.add(slot.id);
      if (slot.level < MAX_ITEM_LEVEL && !banishedTomes.has(slot.id)) {
        candidates.push({
          category: 'tome',
          itemId: slot.id,
          isNew: false,
          currentLevel: slot.level,
          currentRarityBonus: slot.rarityBonus,
        });
      }
    }

    if (player.tomes.length < effectiveMaxTomeSlots) {
      for (let i = 0; i < TOME_IDS.length; i++) {
        const id = TOME_IDS[i];
        if (!ownedTomeIds.has(id) && !banishedTomes.has(id)) {
          candidates.push({
            category: 'tome',
            itemId: id,
            isNew: true,
            currentLevel: 0,
            currentRarityBonus: 1.0,
          });
        }
      }
    }
  }

  rng.shuffle(candidates);

  const results: DraftOption[] = [];
  const usedKeys = new Set<string>();
  const targetCount = Math.max(1, count);

  for (let i = 0; i < candidates.length && results.length < targetCount; i++) {
    const c = candidates[i];
    const uniqueKey = `${c.category}:${c.itemId}`;
    if (usedKeys.has(uniqueKey)) continue;
    usedKeys.add(uniqueKey);

    const rarity = rng.rollRarity(stats.luck);
    if (c.category === 'weapon') {
      results.push(
        buildWeaponOption(
          c.itemId as WeaponId,
          c.isNew,
          c.currentLevel,
          c.currentRarityBonus,
          rarity,
        ),
      );
    } else {
      results.push(buildTomeOption(c.itemId as TomeId, c.isNew, c.currentLevel, rarity));
    }
  }

  // Fallback stat boons if all owned weapons & tomes are already at max level.
  if (results.length < targetCount) {
    const pool = [...FALLBACK_BOONS];
    rng.shuffle(pool);
    for (let i = 0; i < pool.length && results.length < targetCount; i++) {
      const boon = pool[i];
      if (usedKeys.has(boon.id)) continue;
      usedKeys.add(boon.id);
      const rarity = rng.rollRarity(stats.luck);
      results.push({
        id: `${boon.id}:${rarity}`,
        category: 'tome',
        itemId: boon.itemId,
        name: boon.name,
        shortIcon: boon.shortIcon,
        color: boon.color,
        rarity,
        isNew: false,
        currentLevel: MAX_ITEM_LEVEL,
        nextLevel: MAX_ITEM_LEVEL + 1,
        description: boon.description,
        statSummary: boon.statSummary,
      });
    }
  }

  return results;
}

/**
 * Applies a selected DraftOption to the player state, enforcing slot caps and
 * preserving non-decreasing rarity multiplier bonuses across upgrades.
 */
export function applyDraftOption(player: PlayerState, option: DraftOption): void {
  const rarityMult = RARITY_MULT[option.rarity] ?? 1.0;

  // Handle overflow fallback stat boons when all slots are maxed.
  if (option.id.startsWith('boon_might')) {
    player.shrineBonuses.damageMult += 0.12 * rarityMult;
    return;
  }
  if (option.id.startsWith('boon_vitality')) {
    const bonusHp = Math.round(30 * rarityMult);
    player.shrineBonuses.maxHp += bonusHp;
    player.maxHp += bonusHp;
    player.hp = Math.min(player.maxHp, player.hp + Math.round(player.maxHp * 0.35));
    return;
  }
  if (option.id.startsWith('boon_greed')) {
    player.silver += Math.round(45 * rarityMult);
    player.shrineBonuses.silverMult += 0.15 * rarityMult;
    return;
  }

  if (option.category === 'weapon') {
    const weaponId = option.itemId as WeaponId;
    const existing = player.weapons.find((w) => w.id === weaponId);
    const mult = WEAPON_MAP[weaponId]?.rarityMultipliers[option.rarity] ?? rarityMult;
    if (existing) {
      existing.level = Math.min(MAX_ITEM_LEVEL, existing.level + 1);
      existing.rarityBonus = Number(
        (Math.max(existing.rarityBonus, mult) + (existing.rarityBonus >= mult ? (mult - 1) * 0.15 : 0)).toFixed(4),
      );
    } else if (player.weapons.length < MAX_WEAPON_SLOTS) {
      player.weapons.push({
        id: weaponId,
        level: 1,
        cooldownTimer: 0.1,
        rarityBonus: mult,
        orbitPhase: 0,
        damageDealt: 0,
      });
    }
    return;
  }

  const tomeId = option.itemId as TomeId;
  const existing = player.tomes.find((t) => t.id === tomeId);
  if (existing) {
    existing.level = Math.min(MAX_ITEM_LEVEL, existing.level + 1);
    existing.rarityBonus = Number(
      (Math.max(existing.rarityBonus, rarityMult) + (existing.rarityBonus >= rarityMult ? (rarityMult - 1) * 0.15 : 0)).toFixed(4),
    );
  } else if (player.tomes.length < MAX_TOME_SLOTS) {
    player.tomes.push({
      id: tomeId,
      level: 1,
      rarityBonus: rarityMult,
    });
  }
}

interface ChargeBoonTemplate {
  id: string;
  name: string;
  description: string;
  modifiers: StatModifiers;
  healPct?: number;
}

const CHARGE_BOON_POOL: readonly ChargeBoonTemplate[] = [
  {
    id: 'charge_might',
    name: 'Titan Blessing',
    description: 'Permanently boosts all weapon damage.',
    modifiers: { damageMult: 0.16 },
  },
  {
    id: 'charge_haste',
    name: 'Storm Cadence',
    description: 'Permanently increases attack speed.',
    modifiers: { attackSpeedMult: 0.15 },
  },
  {
    id: 'charge_reach',
    name: 'Colossus Reach',
    description: 'Expands attack radius, slashes, and shockwaves.',
    modifiers: { areaMult: 0.16 },
  },
  {
    id: 'charge_gale',
    name: 'Gale Stride',
    description: 'Boosts move speed and jump height.',
    modifiers: { moveSpeedMult: 0.12, jumpForceMult: 0.08 },
  },
  {
    id: 'charge_crit',
    name: 'Keen Edge',
    description: 'Sharpens critical hit rate and power.',
    modifiers: { critChance: 0.1, critDamage: 0.2 },
  },
  {
    id: 'charge_vitality',
    name: 'Verdant Pulse',
    description: 'Increases max HP, regen, and heals 35%.',
    modifiers: { maxHp: 35, hpRegen: 1.0 },
    healPct: 0.35,
  },
  {
    id: 'charge_bastion',
    name: 'Stone Bastion',
    description: 'Hardens armor and boosts max HP.',
    modifiers: { armor: 6, maxHp: 20 },
  },
  {
    id: 'charge_fortune',
    name: 'Gilded Star',
    description: 'Increases Luck and Silver earned.',
    modifiers: { luck: 0.85, silverMult: 0.2 },
  },
  {
    id: 'charge_magnet',
    name: 'Lodestone Surge',
    description: 'Extends pickup pull range and XP gain.',
    modifiers: { pickupRadius: 3.5, xpGainMult: 0.14 },
  },
  {
    id: 'charge_leap',
    name: 'Skybound Sigil',
    description: 'Grants an extra mid-air jump.',
    modifiers: { extraJumps: 1, jumpForceMult: 0.06 },
  },
];

function scaleModifiers(mod: StatModifiers, scale: number): StatModifiers {
  const out: StatModifiers = {};
  for (const key of Object.keys(mod) as (keyof StatModifiers)[]) {
    const v = mod[key];
    if (typeof v === 'number') {
      out[key] = key === 'extraJumps' || key === 'chainCount' ? v : Number((v * scale).toFixed(4));
    }
  }
  return out;
}

/**
 * Generates permanent stat boons for Charge Shrines, risk/reward bargains for Greed Shrines,
 * or magnet surge utility boons for Magnet Shrines.
 */
export function generateShrineBoons(
  shrineType: ShrineType,
  rng: RNG,
  luck = 0,
): ShrineBoon[] {
  if (shrineType === 'magnet') {
    return [
      {
        id: 'magnet_vortex',
        shrineType: 'magnet',
        name: 'Polar Vortex',
        rarity: 'rare',
        description: 'Pulls every XP gem and Silver coin on the map directly to you.',
        modifiers: { pickupRadius: 2.0 },
        triggerMagnetBurst: true,
      },
    ];
  }

  if (shrineType === 'greed') {
    return [
      {
        id: 'greed_blood_tithe',
        shrineType: 'greed',
        name: 'Blood Tithe',
        rarity: 'epic',
        description: 'Sacrifice 25% HP for +65 Gold, +120 Silver, and a bonus Relic.',
        modifiers: { damageMult: 0.16, luck: 0.6 },
        healPct: -0.25,
        instantSilver: 120,
        instantGold: 65,
      },
      {
        id: 'greed_elite_pack',
        shrineType: 'greed',
        name: 'Challenge the Horde',
        rarity: 'legendary',
        description: 'Summon an Elite Pack right now for +80 Gold, +140 Silver, and a bonus Relic.',
        modifiers: { silverMult: 0.25, critChance: 0.1 },
        instantSilver: 140,
        instantGold: 80,
        curseDifficultyAdd: 0.22,
      },
      {
        id: 'greed_cursed_harvest',
        shrineType: 'greed',
        name: 'Cursed Harvest',
        rarity: 'rare',
        description: 'Raise enemy ferocity (+20%) for +50 Gold and massive XP & Silver multipliers.',
        modifiers: { xpGainMult: 0.32, silverMult: 0.32, luck: 0.9 },
        instantGold: 50,
        curseDifficultyAdd: 0.2,
      },
    ];
  }

  const pool = [...CHARGE_BOON_POOL];
  rng.shuffle(pool);
  return pool.slice(0, 3).map((tpl) => {
    const rarity = rng.rollRarity(luck);
    const scale = RARITY_MULT[rarity];
    return {
      id: `${tpl.id}:${rarity}`,
      shrineType: 'charge',
      name: tpl.name,
      rarity,
      description: tpl.description,
      modifiers: scaleModifiers(tpl.modifiers, scale),
      healPct: tpl.healPct,
    };
  });
}

/**
 * Helper to apply a selected ShrineBoon's stat modifiers, healing/HP cost, silver, and curse.
 * Callers handle side effects like `triggerMagnetBurst`, spawning Elite Packs (`greed_elite_pack`),
 * or granting a bonus chest Relic (`greed_blood_tithe` / `greed_elite_pack`).
 */
export function applyShrineBoon(player: PlayerState, boon: ShrineBoon): void {
  applyModifiersToShrineBonuses(player.shrineBonuses, boon.modifiers);
  if (boon.curseDifficultyAdd) {
    player.shrineBonuses.curseDifficultyMult += boon.curseDifficultyAdd;
  }
  if (boon.instantSilver) {
    player.silver += Math.round(boon.instantSilver);
  }
  if (boon.instantGold) {
    player.gold += Math.round(boon.instantGold);
  }
  if (boon.healPct) {
    if (boon.healPct > 0) {
      player.hp = Math.min(player.maxHp, player.hp + Math.round(player.maxHp * boon.healPct));
    } else {
      const cost = Math.round(player.hp * Math.abs(boon.healPct));
      player.hp = Math.max(1, player.hp - cost);
    }
  }
}

/**
 * Rolls a Treasure Chest relic weighted by Luck and awards a Silver bonus.
 * Respects `player.banishedRelics` with a safe fallback to the full relic pool if every relic is banished.
 */
export function rollChestReward(
  player: PlayerState,
  rng: RNG,
  luck = 0,
): ChestReward {
  const weightsByRarity = getRarityWeights(luck);
  const banishedRelics = new Set<RelicId>(player.banishedRelics ?? []);
  const unbanished = RELIC_IDS.filter((id) => !banishedRelics.has(id));
  const eligibleBase = unbanished.length > 0 ? unbanished : [...RELIC_IDS];

  const available = eligibleBase.filter((id) => {
    const current = player.relics[id] ?? 0;
    return current < RELIC_MAP[id].maxStacks;
  });

  const pool = available.length > 0 ? available : eligibleBase;
  let totalWeight = 0;
  const itemWeights: number[] = [];
  for (let i = 0; i < pool.length; i++) {
    const cfg = RELIC_MAP[pool[i]];
    const w = weightsByRarity[cfg.rarity] ?? 10;
    itemWeights.push(w);
    totalWeight += w;
  }

  let roll = rng.next() * totalWeight;
  let pickedId: RelicId = pool[pool.length - 1];
  for (let i = 0; i < pool.length; i++) {
    roll -= itemWeights[i];
    if (roll < 0) {
      pickedId = pool[i];
      break;
    }
  }

  const cfg = RELIC_MAP[pickedId];
  const prevStacks = player.relics[pickedId] ?? 0;
  const stacksAfter = prevStacks >= cfg.maxStacks ? prevStacks : Math.min(cfg.maxStacks, prevStacks + 1);
  const rarityIdx = RARITY_ORDER.indexOf(cfg.rarity);
  const overflowSilver = prevStacks >= cfg.maxStacks ? 60 : 0;
  const silverBonus = 25 + rarityIdx * 15 + rng.int(8, 28) + overflowSilver;

  return {
    relicId: pickedId,
    name: cfg.name,
    shortIcon: cfg.shortIcon,
    color: cfg.color,
    rarity: cfg.rarity,
    stacksAfter,
    description: cfg.description,
    silverBonus,
  };
}

/**
 * Applies a rolled ChestReward to the player's relics and Silver balance.
 * Preserves Microwave-overclocked stacks above `cfg.maxStacks`.
 */
export function applyChestReward(player: PlayerState, reward: ChestReward): void {
  const cfg = RELIC_MAP[reward.relicId];
  const current = player.relics[reward.relicId] ?? 0;
  if (current < cfg.maxStacks) {
    player.relics[reward.relicId] = Math.min(cfg.maxStacks, current + 1);
  }
  player.silver += Math.round(reward.silverBonus);
}

/**
 * Consumes 1 Skip charge to dismiss a draft or Moai screen and award consolation Gold.
 */
export function skipDraft(player: PlayerState): { ok: boolean; goldAwarded: number } {
  if (player.skips <= 0) {
    return { ok: false, goldAwarded: 0 };
  }
  player.skips -= 1;
  player.gold += SKIP_GOLD_CONSOLATION;
  return { ok: true, goldAwarded: SKIP_GOLD_CONSOLATION };
}

/**
 * Consumes 1 Banish charge to permanently exclude a Weapon or Tome from the current run's drafts.
 * Gracefully declines overflow `boon_*` fallback cards without consuming a charge.
 */
export function banishDraftOption(player: PlayerState, option: DraftOption): boolean {
  if (player.banishes <= 0) return false;
  if (option.id.startsWith('boon_')) return false;

  if (option.category === 'weapon') {
    const weaponId = option.itemId as WeaponId;
    if (!WEAPON_MAP[weaponId]) return false;
    player.banishes -= 1;
    if (!player.banishedWeapons.includes(weaponId)) {
      player.banishedWeapons.push(weaponId);
    }
    return true;
  }

  if (option.category === 'tome') {
    const tomeId = option.itemId as TomeId;
    if (!TOME_MAP[tomeId]) return false;
    player.banishes -= 1;
    if (!player.banishedTomes.includes(tomeId)) {
      player.banishedTomes.push(tomeId);
    }
    return true;
  }

  return false;
}

/**
 * Consumes 1 Banish charge to permanently exclude a Relic from Chests, Moai Shrines, and Shady Guy offers.
 */
export function banishRelic(player: PlayerState, relicId: RelicId): boolean {
  if (player.banishes <= 0) return false;
  if (!RELIC_MAP[relicId]) return false;
  player.banishes -= 1;
  if (!player.banishedRelics.includes(relicId)) {
    player.banishedRelics.push(relicId);
  }
  return true;
}

function pickUniqueWeightedRelics(
  player: PlayerState,
  rng: RNG,
  luck: number,
  count: number,
): RelicId[] {
  const targetCount = Math.max(1, Math.floor(count));
  const weightsByRarity = getRarityWeights(luck);
  const banishedRelics = new Set<RelicId>(player.banishedRelics ?? []);
  const unbanished = RELIC_IDS.filter((id) => !banishedRelics.has(id));
  const eligibleBase = unbanished.length > 0 ? unbanished : [...RELIC_IDS];

  const primaryPool = eligibleBase.filter((id) => (player.relics[id] ?? 0) < RELIC_MAP[id].maxStacks);
  const secondaryPool = eligibleBase.filter((id) => (player.relics[id] ?? 0) >= RELIC_MAP[id].maxStacks);

  const picked: RelicId[] = [];
  const sampleFromPool = (pool: RelicId[]) => {
    const remaining = [...pool];
    while (remaining.length > 0 && picked.length < targetCount) {
      let totalWeight = 0;
      const weights: number[] = [];
      for (let i = 0; i < remaining.length; i++) {
        const w = weightsByRarity[RELIC_MAP[remaining[i]].rarity] ?? 10;
        weights.push(w);
        totalWeight += w;
      }

      let roll = rng.next() * totalWeight;
      let chosenIdx = remaining.length - 1;
      for (let i = 0; i < remaining.length; i++) {
        roll -= weights[i];
        if (roll < 0) {
          chosenIdx = i;
          break;
        }
      }

      picked.push(remaining[chosenIdx]);
      remaining.splice(chosenIdx, 1);
    }
  };

  sampleFromPool(primaryPool);
  if (picked.length < targetCount && secondaryPool.length > 0) {
    sampleFromPool(secondaryPool);
  }

  return picked;
}

/**
 * Generates unique unbanished Moai Shrine relic choices weighted by Luck.
 */
export function generateMoaiOptions(
  player: PlayerState,
  rng: RNG,
  luck = 0,
  count = 3,
): MoaiOption[] {
  const picked = pickUniqueWeightedRelics(player, rng, luck, count);
  return picked.map((relicId, idx) => {
    const cfg = RELIC_MAP[relicId];
    return {
      id: `moai:${relicId}:${idx}`,
      relicId,
      name: cfg.name,
      shortIcon: cfg.shortIcon,
      color: cfg.color,
      rarity: cfg.rarity,
      description: cfg.description,
      stacksOwned: player.relics[relicId] ?? 0,
    };
  });
}

/**
 * Generates unique unbanished Shady Guy merchant relic offers priced by rarity.
 * Optional `priceMult` scales prices via `Math.round(base * priceMult)` (e.g. `1.5` for `greed_rush`).
 */
export function generateMerchantOffers(
  player: PlayerState,
  rng: RNG,
  luck = 0,
  count = 3,
  priceMult = 1,
): MerchantOffer[] {
  const safeMult = Number.isFinite(priceMult) && priceMult > 0 ? priceMult : 1;
  const picked = pickUniqueWeightedRelics(player, rng, luck, count);
  return picked.map((relicId, idx) => {
    const cfg = RELIC_MAP[relicId];
    return {
      id: `merchant:${relicId}:${idx}`,
      relicId,
      name: cfg.name,
      shortIcon: cfg.shortIcon,
      color: cfg.color,
      rarity: cfg.rarity,
      description: cfg.description,
      priceGold: Math.max(1, Math.round(MERCHANT_RARITY_PRICES[cfg.rarity] * safeMult)),
      sold: false,
      stacksOwned: player.relics[relicId] ?? 0,
    };
  });
}

/**
 * Computes escalating Gold costs for Microwave relic duplication (sacrifice mode vs Gold-only overclock).
 */
export function getMicrowaveCosts(usesSoFar: number): {
  sacrificeCostGold: number;
  overclockCostGold: number;
} {
  const uses = Number.isFinite(usesSoFar) ? Math.max(0, Math.floor(usesSoFar)) : 0;
  return {
    sacrificeCostGold: 40 + uses * 20,
    overclockCostGold: 85 + uses * 35,
  };
}

/**
 * Builds the UI snapshot for a Microwave interactable including owned relics, remaining charges, and costs.
 */
export function buildMicrowaveState(
  entity: InteractableEntity,
  player: PlayerState,
): MicrowaveState {
  const maxUses = entity.maxCharges ?? 3;
  const usesRemaining = Math.max(0, entity.chargesRemaining ?? 0);
  const usesSoFar = Math.max(0, maxUses - usesRemaining);
  const { sacrificeCostGold, overclockCostGold } = getMicrowaveCosts(usesSoFar);

  const ownedRelics: MicrowaveOwnedRelic[] = [];
  for (let i = 0; i < RELIC_IDS.length; i++) {
    const relicId = RELIC_IDS[i];
    const stacks = player.relics[relicId] ?? 0;
    if (stacks <= 0) continue;
    const cfg = RELIC_MAP[relicId];
    ownedRelics.push({
      relicId,
      name: cfg.name,
      shortIcon: cfg.shortIcon,
      color: cfg.color,
      rarity: cfg.rarity,
      stacks,
      description: cfg.description,
    });
  }

  return {
    entityId: entity.id,
    usesRemaining,
    maxUses,
    sacrificeCostGold,
    overclockCostGold,
    ownedRelics,
  };
}

/**
 * Duplicates a player-owned Relic inside the Microwave, either sacrificing 1 stack of another Relic
 * or running Gold-only overclock (`sacrificeRelicId = null`). Supports overclocking up to `cfg.maxStacks + 2`.
 */
export function applyMicrowaveDuplicate(
  player: PlayerState,
  targetRelicId: RelicId,
  sacrificeRelicId: RelicId | null,
  costGold: number,
): MicrowaveDuplicateResult {
  const targetCfg = RELIC_MAP[targetRelicId];
  const targetStacks = player.relics[targetRelicId] ?? 0;
  if (!targetCfg || targetStacks <= 0) {
    return { ok: false, reason: 'missing_target', newStacks: targetStacks };
  }

  if (sacrificeRelicId !== null && sacrificeRelicId === targetRelicId) {
    return { ok: false, reason: 'same_relic', newStacks: targetStacks };
  }

  if (sacrificeRelicId !== null) {
    const sacStacks = player.relics[sacrificeRelicId] ?? 0;
    if (!RELIC_MAP[sacrificeRelicId] || sacStacks <= 0) {
      return { ok: false, reason: 'missing_sacrifice', newStacks: targetStacks };
    }
  }

  const overclockCap = targetCfg.maxStacks + 2;
  if (targetStacks >= overclockCap) {
    return { ok: false, reason: 'max_stacks', newStacks: targetStacks };
  }

  const safeCost = Math.max(0, Math.round(costGold));
  if (player.gold < safeCost) {
    return { ok: false, reason: 'insufficient_gold', newStacks: targetStacks };
  }

  player.gold -= safeCost;
  if (sacrificeRelicId !== null) {
    const nextSac = (player.relics[sacrificeRelicId] ?? 0) - 1;
    if (nextSac <= 0) {
      delete player.relics[sacrificeRelicId];
    } else {
      player.relics[sacrificeRelicId] = nextSac;
    }
  }

  const newStacks = targetStacks + 1;
  player.relics[targetRelicId] = newStacks;
  return { ok: true, newStacks };
}
