import type { Rarity } from '../types';

export const RARITY_ORDER: readonly Rarity[] = ['common', 'rare', 'epic', 'legendary'];

export const BASE_RARITY_WEIGHTS: Record<Rarity, number> = {
  common: 60,
  rare: 27,
  epic: 10,
  legendary: 3,
};

/**
 * Computes rarity roll weights adjusted upward by luck (0 = baseline 60/27/10/3).
 * Higher luck shifts weight out of common into rare, epic, and legendary.
 */
export function getRarityWeights(luck = 0): Record<Rarity, number> {
  const safeLuck = Number.isFinite(luck) ? Math.max(0, luck) : 0;
  // Common tapers smoothly with luck down to a floor of 10 weight.
  const common = Math.max(10, BASE_RARITY_WEIGHTS.common - safeLuck * 14);
  const rare = BASE_RARITY_WEIGHTS.rare + safeLuck * 7;
  const epic = BASE_RARITY_WEIGHTS.epic + safeLuck * 4.5;
  const legendary = BASE_RARITY_WEIGHTS.legendary + safeLuck * 2.5;
  return { common, rare, epic, legendary };
}

/**
 * Deterministic seeded PRNG using the Mulberry32 algorithm.
 */
export class RNG {
  private state: number;

  constructor(seed: number = Date.now()) {
    this.state = seed >>> 0;
  }

  /** Returns the current internal uint32 state. */
  getSeed(): number {
    return this.state >>> 0;
  }

  /** Resets the generator to a new seed. */
  setSeed(seed: number): void {
    this.state = seed >>> 0;
  }

  /** Returns a float uniformly distributed in [0, 1). */
  next(): number {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** Returns a float uniformly distributed in [min, max). */
  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  /** Returns an integer uniformly distributed in [min, maxInclusive]. */
  int(min: number, maxInclusive: number): number {
    const lo = Math.ceil(min);
    const hi = Math.floor(maxInclusive);
    if (hi <= lo) return lo;
    return lo + Math.floor(this.next() * (hi - lo + 1));
  }

  /** Returns true with probability p (clamped to [0, 1]). */
  chance(p: number): boolean {
    if (p <= 0) return false;
    if (p >= 1) return true;
    return this.next() < p;
  }

  /** Picks a random element from a non-empty array. */
  pick<T>(arr: readonly T[]): T {
    if (arr.length === 0) {
      throw new Error('RNG.pick called on an empty array');
    }
    return arr[Math.floor(this.next() * arr.length)];
  }

  /** Shuffles an array in place using Fisher-Yates and returns it. */
  shuffle<T>(arr: T[]): T[] {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /**
   * Rolls a rarity tier using weights scaled by luck.
   * At luck = 0: Common 60%, Rare 27%, Epic 10%, Legendary 3%.
   */
  rollRarity(luck = 0): Rarity {
    const w = getRarityWeights(luck);
    const total = w.common + w.rare + w.epic + w.legendary;
    let roll = this.next() * total;
    if ((roll -= w.common) < 0) return 'common';
    if ((roll -= w.rare) < 0) return 'rare';
    if ((roll -= w.epic) < 0) return 'epic';
    return 'legendary';
  }
}
