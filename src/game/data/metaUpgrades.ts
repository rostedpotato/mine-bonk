import type { MetaUpgradeConfig, MetaUpgradeId } from '../types';

export const META_UPGRADES: readonly MetaUpgradeConfig[] = [
  {
    id: 'base_damage',
    name: 'Might Mastery',
    shortIcon: 'DMG',
    description: '+8% Base Damage per rank.',
    maxLevel: 5,
    baseCost: 25,
    costStep: 20,
    costGrowth: 1.35,
    perLevel: {
      damageMult: 0.08,
    },
  },
  {
    id: 'max_hp',
    name: 'Iron Constitution',
    shortIcon: 'HP',
    description: '+18 Max HP per rank.',
    maxLevel: 5,
    baseCost: 20,
    costStep: 15,
    costGrowth: 1.32,
    perLevel: {
      maxHp: 18,
    },
  },
  {
    id: 'move_speed',
    name: 'Fleet Footwork',
    shortIcon: 'SPD',
    description: '+5% Move Speed per rank.',
    maxLevel: 5,
    baseCost: 25,
    costStep: 20,
    costGrowth: 1.35,
    perLevel: {
      moveSpeedMult: 0.05,
    },
  },
  {
    id: 'xp_gain',
    name: 'Scholar Seal',
    shortIcon: 'XP',
    description: '+10% XP Gain per rank.',
    maxLevel: 5,
    baseCost: 30,
    costStep: 25,
    costGrowth: 1.36,
    perLevel: {
      xpGainMult: 0.1,
    },
  },
  {
    id: 'silver_mult',
    name: 'Gilded Satchel',
    shortIcon: 'SLV',
    description: '+15% Silver Earned per rank.',
    maxLevel: 5,
    baseCost: 35,
    costStep: 25,
    costGrowth: 1.38,
    perLevel: {
      silverMult: 0.15,
    },
  },
  {
    id: 'starting_rerolls',
    name: 'Loaded Dice',
    shortIcon: 'RRL',
    description: '+1 Starting Draft Reroll per rank.',
    maxLevel: 3,
    baseCost: 50,
    costStep: 50,
    costGrowth: 1.45,
    perLevel: {
      rerolls: 1,
    },
  },
] as const;

export const META_UPGRADE_IDS: readonly MetaUpgradeId[] = META_UPGRADES.map((m) => m.id);

export const META_UPGRADE_MAP: Record<MetaUpgradeId, MetaUpgradeConfig> = {
  base_damage: META_UPGRADES[0],
  max_hp: META_UPGRADES[1],
  move_speed: META_UPGRADES[2],
  xp_gain: META_UPGRADES[3],
  silver_mult: META_UPGRADES[4],
  starting_rerolls: META_UPGRADES[5],
};

/** Returns the Silver cost to purchase the next rank from `currentLevel` -> `currentLevel + 1`. */
export function getMetaUpgradeCost(id: MetaUpgradeId, currentLevel: number): number {
  const cfg = META_UPGRADE_MAP[id];
  const level = Math.max(0, Math.floor(currentLevel));
  if (level >= cfg.maxLevel) return 0;
  return Math.round((cfg.baseCost + level * cfg.costStep) * Math.pow(cfg.costGrowth, level));
}

/** Returns the exact cumulative Silver spent to reach `level` from 0 (used for 100% refunds). */
export function getMetaUpgradeTotalSpent(id: MetaUpgradeId, level: number): number {
  const cfg = META_UPGRADE_MAP[id];
  const clamped = Math.min(cfg.maxLevel, Math.max(0, Math.floor(level)));
  let total = 0;
  for (let lv = 0; lv < clamped; lv++) {
    total += getMetaUpgradeCost(id, lv);
  }
  return total;
}
