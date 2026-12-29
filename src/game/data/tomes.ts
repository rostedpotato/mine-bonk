import type { TomeConfig, TomeId } from '../types';

export const TOMES: readonly TomeConfig[] = [
  {
    id: 'damage',
    name: 'Tome of Might',
    shortIcon: 'DMG',
    color: 0xff5a52,
    description: '+14% weapon and slam damage per level.',
    maxLevel: 8,
    perLevel: {
      damageMult: 0.14,
    },
  },
  {
    id: 'attack_speed',
    name: 'Tome of Haste',
    shortIcon: 'SPD',
    color: 0xffbe3b,
    description: '+12% attack speed per level.',
    maxLevel: 8,
    perLevel: {
      attackSpeedMult: 0.12,
    },
  },
  {
    id: 'size',
    name: 'Tome of Reach',
    shortIcon: 'SIZ',
    color: 0xb975ff,
    description: '+12% weapon area, blast radius, and slash size per level.',
    maxLevel: 8,
    perLevel: {
      areaMult: 0.12,
    },
  },
  {
    id: 'agility',
    name: 'Tome of Wind',
    shortIcon: 'AGL',
    color: 0x4ae3c5,
    description: '+9% move speed and +6% jump force per level.',
    maxLevel: 8,
    perLevel: {
      moveSpeedMult: 0.09,
      jumpForceMult: 0.06,
    },
  },
  {
    id: 'xp_magnet',
    name: 'Tome of Pull',
    shortIcon: 'MAG',
    color: 0x5ca8ff,
    description: '+2.4m pickup radius and +10% XP gain per level.',
    maxLevel: 8,
    perLevel: {
      pickupRadius: 2.4,
      xpGainMult: 0.1,
    },
  },
  {
    id: 'crit',
    name: 'Tome of Edge',
    shortIcon: 'CRT',
    color: 0xff8a2b,
    description: '+7% crit chance and +15% crit damage per level.',
    maxLevel: 8,
    perLevel: {
      critChance: 0.07,
      critDamage: 0.15,
    },
  },
  {
    id: 'vitality',
    name: 'Tome of Life',
    shortIcon: 'VIT',
    color: 0x52e069,
    description: '+24 max HP and +0.6 HP/sec regen per level.',
    maxLevel: 8,
    perLevel: {
      maxHp: 24,
      hpRegen: 0.6,
    },
  },
  {
    id: 'silver_greed',
    name: 'Tome of Greed',
    shortIcon: 'SLV',
    color: 0xe6eaf2,
    description: '+18% Silver drops and +0.35 Luck per level.',
    maxLevel: 8,
    perLevel: {
      silverMult: 0.18,
      luck: 0.35,
    },
  },
  {
    id: 'quantity',
    name: 'Tome of Echoes',
    shortIcon: 'QTY',
    color: 0x52f2ff,
    description: '+1 extra projectile or attack count per level.',
    maxLevel: 4,
    perLevel: {
      projectileCount: 1,
    },
  },
  {
    id: 'blood_pact',
    name: 'Tome of Leech',
    shortIcon: 'LCH',
    color: 0xe63956,
    description: '+1.5 HP healed on kill and +8 thorns damage per level.',
    maxLevel: 8,
    perLevel: {
      lifestealOnKill: 1.5,
      thornDamage: 8,
    },
  },
] as const;

export const TOME_IDS: readonly TomeId[] = TOMES.map((t) => t.id);

export const TOME_MAP: Record<TomeId, TomeConfig> = {
  damage: TOMES[0],
  attack_speed: TOMES[1],
  size: TOMES[2],
  agility: TOMES[3],
  xp_magnet: TOMES[4],
  crit: TOMES[5],
  vitality: TOMES[6],
  silver_greed: TOMES[7],
  quantity: TOMES[8],
  blood_pact: TOMES[9],
};
