import type { ChallengeConfig, ChallengeId } from '../types';

export const CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR = 0.02;

export const CHALLENGES: readonly ChallengeConfig[] = [
  {
    id: 'fragile',
    name: 'Glass Cannon',
    shortTag: 'FRAGILE',
    description: 'Max HP capped at 1, but deal +35% damage.',
    silverMult: 2.0,
    color: 0xff4558,
    maxHpCap: 1,
    damageBonus: 0.35,
  },
  {
    id: 'hyper_speed',
    name: 'Hyper Turbo',
    shortTag: 'TURBO',
    description: '+35% player & enemy speed, +40% spawn rate, 150s stage.',
    silverMult: 1.5,
    color: 0x38e2ff,
    moveSpeedBonus: 0.35,
    enemySpeedBonus: 0.35,
    spawnRateBonus: 0.4,
    stageDurationOverride: 150,
  },
  {
    id: 'no_tomes',
    name: 'Pure Arsenal',
    shortTag: 'NO TOMES',
    description: 'Tome slots disabled — rely strictly on weapons & relics.',
    silverMult: 1.6,
    color: 0xc468ff,
    maxTomeSlotsOverride: 0,
  },
  {
    id: 'greed_rush',
    name: 'Inflation Madness',
    shortTag: 'GREED',
    description: '2x Gold drops, +50% prices, and +35% enemy difficulty.',
    silverMult: 1.5,
    color: 0xffbe2e,
    goldDropMult: 2.0,
    priceMult: 1.5,
    enemyDifficultyAdd: 0.35,
  },
  {
    id: 'tiny_arena',
    name: 'Boss Rush',
    shortTag: 'BOSS RUSH',
    description: 'Stage boss spawns at 45s with +25% enemy spawn rate.',
    silverMult: 1.8,
    color: 0xff7a2b,
    bossEarlySpawnSec: 45,
    spawnRateBonus: 0.25,
  },
  {
    id: 'floor_is_lava',
    name: 'Momentum Junkie',
    shortTag: 'LAVA',
    description: 'Take 8 DPS below 7 m/s; above 14 m/s gain +40% DMG & 2 HP/s.',
    silverMult: 1.75,
    color: 0xff5a36,
    lavaMinSpeed: 7,
    lavaDrainDps: 8,
    lavaFastSpeed: 14,
    lavaFastDamageBonus: 0.4,
    lavaFastRegen: 2.0,
  },
] as const;

export const CHALLENGE_IDS: readonly ChallengeId[] = [
  'fragile',
  'hyper_speed',
  'no_tomes',
  'greed_rush',
  'tiny_arena',
  'floor_is_lava',
];

export const CHALLENGE_MAP: Record<ChallengeId, ChallengeConfig> = {
  fragile: CHALLENGES[0],
  hyper_speed: CHALLENGES[1],
  no_tomes: CHALLENGES[2],
  greed_rush: CHALLENGES[3],
  tiny_arena: CHALLENGES[4],
  floor_is_lava: CHALLENGES[5],
};
