import type { TierConfig, TierLevel } from '../types';

export const TIERS: readonly TierConfig[] = [
  {
    level: 1,
    name: 'Standard',
    subtitle: 'Classic arena pacing with balanced hordes',
    enemyHpMult: 1.0,
    enemyDamageMult: 1.0,
    enemySpeedMult: 1.0,
    spawnRateMult: 1.0,
    silverMult: 1.0,
    bossArsenalSeal: false,
    color: 0x3ef298,
  },
  {
    level: 2,
    name: 'Hardcore',
    subtitle: 'Stronger, faster swarms with +50% Silver',
    enemyHpMult: 1.65,
    enemyDamageMult: 1.35,
    enemySpeedMult: 1.12,
    spawnRateMult: 1.35,
    silverMult: 1.5,
    bossArsenalSeal: false,
    color: 0xffbe2e,
  },
  {
    level: 3,
    name: 'Megabonk Gauntlet',
    subtitle: 'Relentless hordes & bosses seal your arsenal',
    enemyHpMult: 2.45,
    enemyDamageMult: 1.75,
    enemySpeedMult: 1.22,
    spawnRateMult: 1.6,
    silverMult: 2.25,
    bossArsenalSeal: true,
    color: 0xff4558,
  },
] as const;

export const TIER_LEVELS: readonly TierLevel[] = [1, 2, 3];

export const TIER_MAP: Record<TierLevel, TierConfig> = {
  1: TIERS[0],
  2: TIERS[1],
  3: TIERS[2],
};
