import { CHALLENGE_MAP, CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR } from '../data/challenges';
import { META_UPGRADE_MAP } from '../data/metaUpgrades';
import { RELIC_MAP } from '../data/relics';
import { TOME_MAP } from '../data/tomes';
import { WEAPON_MAP } from '../data/weapons';
import type { RNG } from '../core/RNG';
import type {
  ChallengeId,
  CharacterConfig,
  EffectiveStats,
  MetaUpgradeId,
  RelicId,
  ShrineBonusTotals,
  StatModifiers,
  TomeSlot,
  WeaponBreakdownEntry,
  WeaponSlot,
} from '../types';

export interface EffectiveStatsOptions {
  challengeId?: ChallengeId | null;
  completedChallengeCount?: number;
  questMilestoneSilverBonus?: number;
}

export function createEmptyShrineBonuses(): ShrineBonusTotals {
  return {
    damageMult: 0,
    attackSpeedMult: 0,
    areaMult: 0,
    moveSpeedMult: 0,
    xpGainMult: 0,
    silverMult: 0,
    pickupRadius: 0,
    critChance: 0,
    critDamage: 0,
    maxHp: 0,
    hpRegen: 0,
    armor: 0,
    luck: 0,
    extraJumps: 0,
    jumpForceMult: 0,
    curseDifficultyMult: 0,
  };
}

interface StatAccumulator {
  damageMultAdd: number;
  attackSpeedMultAdd: number;
  areaMultAdd: number;
  moveSpeedMultAdd: number;
  xpGainMultAdd: number;
  silverMultAdd: number;
  pickupRadiusAdd: number;
  pickupRadiusMultAdd: number;
  critChanceAdd: number;
  critDamageAdd: number;
  maxHpAdd: number;
  maxHpMultAdd: number;
  hpRegenAdd: number;
  armorAdd: number;
  luckAdd: number;
  extraJumpsAdd: number;
  jumpForceMultAdd: number;
  slideAccelBonusAdd: number;
  slideBoostMultAdd: number;
  slamDamageMultAdd: number;
  lifestealOnKillAdd: number;
  chainChanceAdd: number;
  chainCountAdd: number;
  speedToDamagePctAdd: number;
  thornDamageAdd: number;
  projectileCountBonusAdd: number;
  poisonChanceAdd: number;
  discountPctAdd: number;
  goldMultAdd: number;
  hpToDamagePer10Add: number;
  chronoChargesAdd: number;
  healthDropChanceAdd: number;
}

function addModifiers(acc: StatAccumulator, mod: StatModifiers, scale: number): void {
  if (scale === 0) return;
  if (mod.damageMult) acc.damageMultAdd += mod.damageMult * scale;
  if (mod.attackSpeedMult) acc.attackSpeedMultAdd += mod.attackSpeedMult * scale;
  if (mod.areaMult) acc.areaMultAdd += mod.areaMult * scale;
  if (mod.moveSpeedMult) acc.moveSpeedMultAdd += mod.moveSpeedMult * scale;
  if (mod.xpGainMult) acc.xpGainMultAdd += mod.xpGainMult * scale;
  if (mod.silverMult) acc.silverMultAdd += mod.silverMult * scale;
  if (mod.pickupRadius) acc.pickupRadiusAdd += mod.pickupRadius * scale;
  if (mod.pickupRadiusMult) acc.pickupRadiusMultAdd += mod.pickupRadiusMult * scale;
  if (mod.critChance) acc.critChanceAdd += mod.critChance * scale;
  if (mod.critDamage) acc.critDamageAdd += mod.critDamage * scale;
  if (mod.maxHp) acc.maxHpAdd += mod.maxHp * scale;
  if (mod.maxHpMult) acc.maxHpMultAdd += mod.maxHpMult * scale;
  if (mod.hpRegen) acc.hpRegenAdd += mod.hpRegen * scale;
  if (mod.armor) acc.armorAdd += mod.armor * scale;
  if (mod.luck) acc.luckAdd += mod.luck * scale;
  if (mod.extraJumps) acc.extraJumpsAdd += mod.extraJumps * scale;
  if (mod.jumpForceMult) acc.jumpForceMultAdd += mod.jumpForceMult * scale;
  if (mod.slideAccelBonus) acc.slideAccelBonusAdd += mod.slideAccelBonus * scale;
  if (mod.slideBoostMult) acc.slideBoostMultAdd += mod.slideBoostMult * scale;
  if (mod.slamDamageMult) acc.slamDamageMultAdd += mod.slamDamageMult * scale;
  if (mod.lifestealOnKill) acc.lifestealOnKillAdd += mod.lifestealOnKill * scale;
  if (mod.chainChance) acc.chainChanceAdd += mod.chainChance * scale;
  if (mod.chainCount) acc.chainCountAdd += mod.chainCount * scale;
  if (mod.speedToDamagePct) acc.speedToDamagePctAdd += mod.speedToDamagePct * scale;
  if (mod.thornDamage) acc.thornDamageAdd += mod.thornDamage * scale;
  if (mod.projectileCount) acc.projectileCountBonusAdd += mod.projectileCount * scale;
  if (mod.poisonChance) acc.poisonChanceAdd += mod.poisonChance * scale;
  if (mod.discountPct) acc.discountPctAdd += mod.discountPct * scale;
  if (mod.goldMult) acc.goldMultAdd += mod.goldMult * scale;
  if (mod.hpToDamagePer10) acc.hpToDamagePer10Add += mod.hpToDamagePer10 * scale;
  if (mod.chronoCharges) acc.chronoChargesAdd += mod.chronoCharges * scale;
  if (mod.healthDropChance) acc.healthDropChanceAdd += mod.healthDropChance * scale;
}

/**
 * Pure effective stat aggregator.
 * Combines character base stats & passive stats (including Skelly's speedToDamagePct),
 * persistent meta-upgrades, active tome levels, stacked relics, shrine bonuses,
 * Challenge modifiers, and permanent Silver bonuses from cleared Challenges & Quest milestones.
 */
export function computeEffectiveStats(
  character: CharacterConfig,
  metaUpgrades: Partial<Record<MetaUpgradeId, number>>,
  tomes: readonly TomeSlot[],
  relics: Partial<Record<RelicId, number>>,
  currentHorizontalSpeed = 0,
  shrineBonuses?: Partial<ShrineBonusTotals>,
  options?: EffectiveStatsOptions,
): EffectiveStats {
  const base = character.baseStats;
  const acc: StatAccumulator = {
    damageMultAdd: 0,
    attackSpeedMultAdd: 0,
    areaMultAdd: 0,
    moveSpeedMultAdd: 0,
    xpGainMultAdd: 0,
    silverMultAdd: 0,
    pickupRadiusAdd: 0,
    pickupRadiusMultAdd: 0,
    critChanceAdd: 0,
    critDamageAdd: 0,
    maxHpAdd: 0,
    maxHpMultAdd: 0,
    hpRegenAdd: 0,
    armorAdd: 0,
    luckAdd: 0,
    extraJumpsAdd: 0,
    jumpForceMultAdd: 0,
    slideAccelBonusAdd: 0,
    slideBoostMultAdd: 0,
    slamDamageMultAdd: 0,
    lifestealOnKillAdd: 0,
    chainChanceAdd: 0,
    chainCountAdd: 0,
    speedToDamagePctAdd: 0,
    thornDamageAdd: 0,
    projectileCountBonusAdd: 0,
    poisonChanceAdd: 0,
    discountPctAdd: 0,
    goldMultAdd: 0,
    hpToDamagePer10Add: 0,
    chronoChargesAdd: 0,
    healthDropChanceAdd: 0,
  };

  // 0. Hero-specific passives outside CharacterBaseStats
  if (character.id === 'cl4nk') {
    acc.projectileCountBonusAdd += 1;
  } else if (character.id === 'megachad') {
    acc.thornDamageAdd += 20;
  }

  // 1. Meta-upgrades (permanent Silver shop ranks)
  for (const id of Object.keys(metaUpgrades) as MetaUpgradeId[]) {
    const rank = metaUpgrades[id];
    const cfg = META_UPGRADE_MAP[id];
    if (!cfg || !rank || rank <= 0) continue;
    const clampedRank = Math.min(cfg.maxLevel, Math.floor(rank));
    addModifiers(acc, cfg.perLevel, clampedRank);
  }

  // 2. Active Tomes (scaled by level and accumulated rarityBonus)
  for (let i = 0; i < tomes.length; i++) {
    const slot = tomes[i];
    const cfg = TOME_MAP[slot.id];
    if (!cfg || slot.level <= 0) continue;
    const rarityScale = Number.isFinite(slot.rarityBonus) && slot.rarityBonus > 0 ? slot.rarityBonus : 1.0;
    addModifiers(acc, cfg.perLevel, slot.level * rarityScale);
  }

  // 3. Stacked Relics from Treasure Chests
  for (const id of Object.keys(relics) as RelicId[]) {
    const stacks = relics[id];
    const cfg = RELIC_MAP[id];
    if (!cfg || !stacks || stacks <= 0) continue;
    const clampedStacks = Math.min(cfg.maxStacks, Math.floor(stacks));
    addModifiers(acc, cfg.perStack, clampedStacks);
  }

  // 4. Shrine Bonuses (Charge / Greed / Fallback level-up boons)
  if (shrineBonuses) {
    if (shrineBonuses.damageMult) acc.damageMultAdd += shrineBonuses.damageMult;
    if (shrineBonuses.attackSpeedMult) acc.attackSpeedMultAdd += shrineBonuses.attackSpeedMult;
    if (shrineBonuses.areaMult) acc.areaMultAdd += shrineBonuses.areaMult;
    if (shrineBonuses.moveSpeedMult) acc.moveSpeedMultAdd += shrineBonuses.moveSpeedMult;
    if (shrineBonuses.xpGainMult) acc.xpGainMultAdd += shrineBonuses.xpGainMult;
    if (shrineBonuses.silverMult) acc.silverMultAdd += shrineBonuses.silverMult;
    if (shrineBonuses.pickupRadius) acc.pickupRadiusAdd += shrineBonuses.pickupRadius;
    if (shrineBonuses.critChance) acc.critChanceAdd += shrineBonuses.critChance;
    if (shrineBonuses.critDamage) acc.critDamageAdd += shrineBonuses.critDamage;
    if (shrineBonuses.maxHp) acc.maxHpAdd += shrineBonuses.maxHp;
    if (shrineBonuses.hpRegen) acc.hpRegenAdd += shrineBonuses.hpRegen;
    if (shrineBonuses.armor) acc.armorAdd += shrineBonuses.armor;
    if (shrineBonuses.luck) acc.luckAdd += shrineBonuses.luck;
    if (shrineBonuses.extraJumps) acc.extraJumpsAdd += shrineBonuses.extraJumps;
    if (shrineBonuses.jumpForceMult) acc.jumpForceMultAdd += shrineBonuses.jumpForceMult;
  }

  const speedToDamagePct = Math.max(0, base.speedToDamagePct + acc.speedToDamagePctAdd);
  const safeSpeed = Number.isFinite(currentHorizontalSpeed) ? Math.max(0, currentHorizontalSpeed) : 0;
  const speedDamageMult = 1 + safeSpeed * speedToDamagePct;

  // 5. Challenge modifiers (fragile, hyper_speed, floor_is_lava, etc.)
  const challengeCfg = options?.challengeId ? CHALLENGE_MAP[options.challengeId] : undefined;
  if (challengeCfg) {
    if (challengeCfg.damageBonus) {
      acc.damageMultAdd += challengeCfg.damageBonus;
    }
    if (challengeCfg.moveSpeedBonus) {
      acc.moveSpeedMultAdd += challengeCfg.moveSpeedBonus;
    }
    if (challengeCfg.id === 'floor_is_lava' || challengeCfg.lavaFastSpeed !== undefined) {
      const fastThreshold = challengeCfg.lavaFastSpeed ?? 14;
      if (safeSpeed >= fastThreshold) {
        if (challengeCfg.lavaFastDamageBonus) {
          acc.damageMultAdd += challengeCfg.lavaFastDamageBonus;
        }
        if (challengeCfg.lavaFastRegen) {
          acc.hpRegenAdd += challengeCfg.lavaFastRegen;
        }
      }
    }
  }

  // 6. Permanent Silver mult bonuses from cleared Challenges & Quest Milestones
  const completedChallenges =
    options?.completedChallengeCount && Number.isFinite(options.completedChallengeCount)
      ? Math.max(0, Math.floor(options.completedChallengeCount))
      : 0;
  const questSilverBonus =
    options?.questMilestoneSilverBonus && Number.isFinite(options.questMilestoneSilverBonus)
      ? Math.max(0, options.questMilestoneSilverBonus)
      : 0;
  acc.silverMultAdd +=
    completedChallenges * CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR + questSilverBonus;

  let maxHp = Math.max(1, Math.round((base.maxHp + acc.maxHpAdd) * Math.max(0.1, 1 + acc.maxHpMultAdd)));
  if (challengeCfg?.maxHpCap !== undefined) {
    maxHp = Math.max(1, Math.min(maxHp, Math.round(challengeCfg.maxHpCap)));
  }

  // Beefy Ring: scale damageMult from finalized maxHp (respects fragile maxHp = 1 cap)
  const hpToDamagePer10 = Math.max(0, acc.hpToDamagePer10Add);
  if (hpToDamagePer10 > 0) {
    acc.damageMultAdd += (maxHp / 10) * hpToDamagePer10;
  }

  const baseDamageMult = Math.max(0.1, base.damageMult + acc.damageMultAdd);

  return {
    maxHp,
    hpRegen: Math.max(0, base.hpRegen + acc.hpRegenAdd),
    armor: base.armor + acc.armorAdd,
    moveSpeed: Math.max(1, base.moveSpeed * Math.max(0.25, 1 + acc.moveSpeedMultAdd)),
    jumpForce: Math.max(1, base.jumpForce * Math.max(0.35, 1 + acc.jumpForceMultAdd)),
    extraJumps: Math.max(0, Math.floor(base.extraJumps + acc.extraJumpsAdd)),
    slideAccelBonus: Math.max(0, base.slideAccelBonus + acc.slideAccelBonusAdd),
    slideBoostMult: Math.max(0.5, 1 + acc.slideBoostMultAdd),
    slamDamageMult: Math.max(0.5, 1 + acc.slamDamageMultAdd),
    damageMult: baseDamageMult * speedDamageMult,
    attackSpeedMult: Math.max(0.2, base.attackSpeedMult + acc.attackSpeedMultAdd),
    areaMult: Math.max(0.4, base.areaMult + acc.areaMultAdd),
    critChance: Math.min(1, Math.max(0, base.critChance + acc.critChanceAdd)),
    critDamage: Math.max(1, base.critDamage + acc.critDamageAdd),
    pickupRadius: Math.max(1, (base.pickupRadius + acc.pickupRadiusAdd) * Math.max(0.25, 1 + acc.pickupRadiusMultAdd)),
    xpGainMult: Math.max(0.1, base.xpGainMult + acc.xpGainMultAdd),
    silverMult: Math.max(0.1, base.silverMult + acc.silverMultAdd),
    luck: Math.max(0, base.luck + acc.luckAdd),
    lifestealOnKill: Math.max(0, acc.lifestealOnKillAdd),
    chainChance: Math.min(1, Math.max(0, acc.chainChanceAdd)),
    chainCount: Math.max(0, Math.floor(acc.chainCountAdd)),
    speedToDamagePct,
    thornDamage: Math.max(0, acc.thornDamageAdd),
    projectileCountBonus: Math.max(0, Math.floor(acc.projectileCountBonusAdd)),
    poisonChance: Math.min(1, Math.max(0, acc.poisonChanceAdd)),
    discountPct: Math.min(0.55, Math.max(0, acc.discountPctAdd)),
    goldMult: Math.max(1, 1 + acc.goldMultAdd),
    hpToDamagePer10,
    chronoCharges: Math.max(0, Math.floor(acc.chronoChargesAdd)),
    healthDropChance: Math.min(0.6, Math.max(0, acc.healthDropChanceAdd)),
  };
}

/**
 * Builds a sorted weapon damage & DPS breakdown for Pause, Stage Clear, and Game Over UIs.
 */
export function buildWeaponBreakdown(
  weapons: readonly WeaponSlot[],
  timeElapsed: number,
): WeaponBreakdownEntry[] {
  const safeElapsed = Number.isFinite(timeElapsed) ? Math.max(1, timeElapsed) : 1;
  let totalDamage = 0;

  for (let i = 0; i < weapons.length; i++) {
    const slot = weapons[i];
    if (!WEAPON_MAP[slot.id]) continue;
    const dmg = Number.isFinite(slot.damageDealt) && slot.damageDealt > 0 ? slot.damageDealt : 0;
    totalDamage += dmg;
  }

  const entries: WeaponBreakdownEntry[] = [];
  for (let i = 0; i < weapons.length; i++) {
    const slot = weapons[i];
    const cfg = WEAPON_MAP[slot.id];
    if (!cfg) continue;
    const damageDealt = Number.isFinite(slot.damageDealt) && slot.damageDealt > 0 ? slot.damageDealt : 0;
    entries.push({
      weaponId: slot.id,
      name: cfg.name,
      shortIcon: cfg.shortIcon,
      color: cfg.color,
      level: slot.level,
      damageDealt,
      dps: damageDealt / safeElapsed,
      sharePct: totalDamage > 0 ? (damageDealt / totalDamage) * 100 : 0,
    });
  }

  entries.sort((a, b) => b.damageDealt - a.damageDealt);
  return entries;
}

/**
 * Rolls whether an attack crits using the given RNG and returns its multiplier.
 */
export function rollCrit(
  critChance: number,
  critDamage: number,
  rng: RNG,
): { isCrit: boolean; mult: number } {
  const safeChance = Math.min(1, Math.max(0, critChance));
  const isCrit = rng.chance(safeChance);
  return {
    isCrit,
    mult: isCrit ? Math.max(1, critDamage) : 1,
  };
}

/**
 * Applies smooth diminishing-returns armor mitigation.
 * Positive armor reduces damage via `25 / (25 + armor)` (minimum 1 damage when rawDamage > 0).
 */
export function applyArmor(rawDamage: number, armor: number): number {
  if (!Number.isFinite(rawDamage) || rawDamage <= 0) return 0;
  const safeArmor = Number.isFinite(armor) ? armor : 0;
  if (safeArmor >= 0) {
    const mitigation = 25 / (25 + safeArmor);
    return Math.max(1, rawDamage * mitigation);
  }
  const amp = 1 + Math.min(1, -safeArmor / 25);
  return Math.max(1, rawDamage * amp);
}

/**
 * Applies a StatModifiers bundle directly onto a player's persistent ShrineBonusTotals.
 */
export function applyModifiersToShrineBonuses(
  totals: ShrineBonusTotals,
  mod: StatModifiers,
): void {
  if (mod.damageMult) totals.damageMult += mod.damageMult;
  if (mod.attackSpeedMult) totals.attackSpeedMult += mod.attackSpeedMult;
  if (mod.areaMult) totals.areaMult += mod.areaMult;
  if (mod.moveSpeedMult) totals.moveSpeedMult += mod.moveSpeedMult;
  if (mod.xpGainMult) totals.xpGainMult += mod.xpGainMult;
  if (mod.silverMult) totals.silverMult += mod.silverMult;
  if (mod.pickupRadius) totals.pickupRadius += mod.pickupRadius;
  if (mod.critChance) totals.critChance += mod.critChance;
  if (mod.critDamage) totals.critDamage += mod.critDamage;
  if (mod.maxHp) totals.maxHp += mod.maxHp;
  if (mod.hpRegen) totals.hpRegen += mod.hpRegen;
  if (mod.armor) totals.armor += mod.armor;
  if (mod.luck) totals.luck += mod.luck;
  if (mod.extraJumps) totals.extraJumps += mod.extraJumps;
  if (mod.jumpForceMult) totals.jumpForceMult += mod.jumpForceMult;
}
