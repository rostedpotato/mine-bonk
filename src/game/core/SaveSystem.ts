import { CHALLENGE_MAP } from '../data/challenges';
import { CHARACTER_MAP, DEFAULT_UNLOCKED_CHARACTERS } from '../data/characters';
import {
  META_UPGRADE_IDS,
  META_UPGRADE_MAP,
  getMetaUpgradeCost,
  getMetaUpgradeTotalSpent,
} from '../data/metaUpgrades';
import { QUEST_MAP, evaluateQuests } from '../data/quests';
import type {
  BestRunRecord,
  BiomeId,
  ChallengeId,
  CharacterId,
  GameSettings,
  LifetimeStats,
  MetaUpgradeId,
  QuestId,
  SaveData,
  TierLevel,
} from '../types';

export const SAVE_STORAGE_KEY = 'megabonk_save_v1';
export const SAVE_VERSION = 2;
export const MAX_BEST_RUNS = 10;

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface UnlockResult {
  ok: boolean;
  reason?: 'already_unlocked' | 'insufficient_silver' | 'unknown';
  data: SaveData;
}

export interface BuyUpgradeResult {
  ok: boolean;
  reason?: 'max_level' | 'insufficient_silver' | 'unknown';
  cost: number;
  data: SaveData;
}

export interface RefundResult {
  refunded: number;
  data: SaveData;
}

export interface QuestEvaluationResult {
  newlyCompletedQuests: QuestId[];
  data: SaveData;
}

export interface ClaimQuestResult {
  ok: boolean;
  reward: number;
  data: SaveData;
}

export interface ClaimAllQuestsResult {
  claimedIds: QuestId[];
  totalReward: number;
  data: SaveData;
}

export type LifetimeStatsDelta = Partial<LifetimeStats> & {
  killsDelta?: number;
  clearedBiomeId?: BiomeId;
  clearedTier?: TierLevel;
  completedChallengeId?: ChallengeId | null;
};

export const DEFAULT_SETTINGS: GameSettings = {
  mouseSensitivity: 1.0,
  sfxVolume: 0.75,
  musicVolume: 0.5,
  retroPixelMode: false,
  wheelJump: true,
};

function createEmptyMetaUpgrades(): Record<MetaUpgradeId, number> {
  return {
    base_damage: 0,
    max_hp: 0,
    move_speed: 0,
    xp_gain: 0,
    silver_mult: 0,
    starting_rerolls: 0,
  };
}

function createDefaultLifetimeStats(): LifetimeStats {
  return {
    totalPotsBroken: 0,
    totalGoldEarned: 0,
    totalMicrowavesUsed: 0,
    totalMoaisConsulted: 0,
    bestMaxSpeed: 0,
    bestBhopChain: 0,
  };
}

export function createDefaultSaveData(): SaveData {
  return {
    version: SAVE_VERSION,
    silver: 0,
    unlockedCharacters: [...DEFAULT_UNLOCKED_CHARACTERS],
    metaUpgrades: createEmptyMetaUpgrades(),
    bestRuns: [],
    settings: { ...DEFAULT_SETTINGS },
    totalRuns: 0,
    totalKills: 0,
    lifetimeStats: createDefaultLifetimeStats(),
    completedQuests: [],
    claimedQuests: [],
    completedChallenges: [],
    clearedMapTiers: [],
    selectedBiomeId: 'highlands',
    selectedTier: 1,
    selectedChallengeId: null,
  };
}

function resolveDefaultStorage(): StorageLike | null {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis)) {
      return null;
    }
    const ls = globalThis.localStorage;
    if (!ls || typeof ls.getItem !== 'function' || typeof ls.setItem !== 'function') {
      return null;
    }
    return ls;
  } catch {
    return null;
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function nonNegativeInt(v: unknown, fallback = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, Math.floor(v));
}

function nonNegativeFloat(v: unknown, fallback = 0): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.max(0, v);
}

function isCharacterId(v: unknown): v is CharacterId {
  return typeof v === 'string' && v in CHARACTER_MAP;
}

function isBiomeId(v: unknown): v is BiomeId {
  return v === 'highlands' || v === 'dunes' || v === 'frostbite';
}

function isTierLevel(v: unknown): v is TierLevel {
  return v === 1 || v === 2 || v === 3;
}

function isChallengeId(v: unknown): v is ChallengeId {
  return typeof v === 'string' && v in CHALLENGE_MAP;
}

function isQuestId(v: unknown): v is QuestId {
  return typeof v === 'string' && v in QUEST_MAP;
}

function isClearedMapTierKey(v: unknown): v is string {
  if (typeof v !== 'string') return false;
  const parts = v.split(':');
  if (parts.length !== 2) return false;
  return isBiomeId(parts[0]) && (parts[1] === '1' || parts[1] === '2' || parts[1] === '3');
}

function sanitizeLifetimeStats(raw: unknown): LifetimeStats {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    totalPotsBroken: nonNegativeInt(s.totalPotsBroken, 0),
    totalGoldEarned: nonNegativeInt(s.totalGoldEarned, 0),
    totalMicrowavesUsed: nonNegativeInt(s.totalMicrowavesUsed, 0),
    totalMoaisConsulted: nonNegativeInt(s.totalMoaisConsulted, 0),
    bestMaxSpeed: nonNegativeFloat(s.bestMaxSpeed, 0),
    bestBhopChain: nonNegativeInt(s.bestBhopChain, 0),
  };
}

function sanitizeBestRun(raw: unknown): BestRunRecord | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const characterId: CharacterId = isCharacterId(r.characterId) ? r.characterId : 'sir_bonk';
  const biomeId: BiomeId = isBiomeId(r.biomeId) ? r.biomeId : 'highlands';
  const record: BestRunRecord = {
    id: typeof r.id === 'string' && r.id.length > 0 ? r.id : `run_${nonNegativeInt(r.timestamp)}`,
    timestamp: nonNegativeInt(r.timestamp),
    characterId,
    biomeId,
    stageReached: Math.max(1, nonNegativeInt(r.stageReached, 1)),
    victory: Boolean(r.victory),
    timeSurvived: typeof r.timeSurvived === 'number' && Number.isFinite(r.timeSurvived)
      ? Math.max(0, r.timeSurvived)
      : 0,
    level: Math.max(1, nonNegativeInt(r.level, 1)),
    kills: nonNegativeInt(r.kills),
    silverEarned: nonNegativeInt(r.silverEarned),
    damageDealt: nonNegativeInt(r.damageDealt),
    score: nonNegativeInt(r.score),
  };
  if (isTierLevel(r.tier)) {
    record.tier = r.tier;
  }
  if (r.challengeId === null || isChallengeId(r.challengeId)) {
    record.challengeId = r.challengeId;
  }
  return record;
}

function sanitizeSettings(raw: unknown): GameSettings {
  const s = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    mouseSensitivity:
      typeof s.mouseSensitivity === 'number' && Number.isFinite(s.mouseSensitivity)
        ? clamp(s.mouseSensitivity, 0.1, 4.0)
        : DEFAULT_SETTINGS.mouseSensitivity,
    sfxVolume:
      typeof s.sfxVolume === 'number' && Number.isFinite(s.sfxVolume)
        ? clamp(s.sfxVolume, 0, 1)
        : DEFAULT_SETTINGS.sfxVolume,
    musicVolume:
      typeof s.musicVolume === 'number' && Number.isFinite(s.musicVolume)
        ? clamp(s.musicVolume, 0, 1)
        : DEFAULT_SETTINGS.musicVolume,
    retroPixelMode:
      typeof s.retroPixelMode === 'boolean' ? s.retroPixelMode : DEFAULT_SETTINGS.retroPixelMode,
    wheelJump: typeof s.wheelJump === 'boolean' ? s.wheelJump : DEFAULT_SETTINGS.wheelJump,
  };
}

function sanitizeSaveData(raw: unknown): SaveData {
  if (!raw || typeof raw !== 'object') {
    return createDefaultSaveData();
  }
  const obj = raw as Record<string, unknown>;

  const unlockedSet = new Set<CharacterId>(DEFAULT_UNLOCKED_CHARACTERS);
  if (Array.isArray(obj.unlockedCharacters)) {
    for (const id of obj.unlockedCharacters) {
      if (isCharacterId(id)) unlockedSet.add(id);
    }
  }

  const metaUpgrades = createEmptyMetaUpgrades();
  if (obj.metaUpgrades && typeof obj.metaUpgrades === 'object') {
    const rawMeta = obj.metaUpgrades as Record<string, unknown>;
    for (const id of META_UPGRADE_IDS) {
      const cfg = META_UPGRADE_MAP[id];
      metaUpgrades[id] = clamp(nonNegativeInt(rawMeta[id], 0), 0, cfg.maxLevel);
    }
  }

  const bestRuns: BestRunRecord[] = [];
  if (Array.isArray(obj.bestRuns)) {
    for (const entry of obj.bestRuns) {
      const sanitized = sanitizeBestRun(entry);
      if (sanitized) bestRuns.push(sanitized);
    }
  }
  sortAndTrimRuns(bestRuns);

  const completedQuestsSet = new Set<QuestId>();
  if (Array.isArray(obj.completedQuests)) {
    for (const id of obj.completedQuests) {
      if (isQuestId(id)) completedQuestsSet.add(id);
    }
  }

  const claimedQuestsSet = new Set<QuestId>();
  if (Array.isArray(obj.claimedQuests)) {
    for (const id of obj.claimedQuests) {
      if (isQuestId(id) && completedQuestsSet.has(id)) {
        claimedQuestsSet.add(id);
      }
    }
  }

  const completedChallengesSet = new Set<ChallengeId>();
  if (Array.isArray(obj.completedChallenges)) {
    for (const id of obj.completedChallenges) {
      if (isChallengeId(id)) completedChallengesSet.add(id);
    }
  }

  const clearedMapTiersSet = new Set<string>();
  if (Array.isArray(obj.clearedMapTiers)) {
    for (const key of obj.clearedMapTiers) {
      if (isClearedMapTierKey(key)) clearedMapTiersSet.add(key);
    }
  }

  return {
    version: SAVE_VERSION,
    silver: nonNegativeInt(obj.silver, 0),
    unlockedCharacters: Array.from(unlockedSet),
    metaUpgrades,
    bestRuns,
    settings: sanitizeSettings(obj.settings),
    totalRuns: nonNegativeInt(obj.totalRuns, 0),
    totalKills: nonNegativeInt(obj.totalKills, 0),
    lifetimeStats: sanitizeLifetimeStats(obj.lifetimeStats),
    completedQuests: Array.from(completedQuestsSet),
    claimedQuests: Array.from(claimedQuestsSet),
    completedChallenges: Array.from(completedChallengesSet),
    clearedMapTiers: Array.from(clearedMapTiersSet),
    selectedBiomeId: isBiomeId(obj.selectedBiomeId) ? obj.selectedBiomeId : 'highlands',
    selectedTier: isTierLevel(obj.selectedTier) ? obj.selectedTier : 1,
    selectedChallengeId: isChallengeId(obj.selectedChallengeId) ? obj.selectedChallengeId : null,
  };
}

function sortAndTrimRuns(runs: BestRunRecord[]): void {
  runs.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (b.timeSurvived !== a.timeSurvived) return b.timeSurvived - a.timeSurvived;
    return b.timestamp - a.timestamp;
  });
  if (runs.length > MAX_BEST_RUNS) {
    runs.length = MAX_BEST_RUNS;
  }
}

function cloneSaveData(data: SaveData): SaveData {
  return {
    version: data.version,
    silver: data.silver,
    unlockedCharacters: [...data.unlockedCharacters],
    metaUpgrades: { ...data.metaUpgrades },
    bestRuns: data.bestRuns.map((r) => ({ ...r })),
    settings: { ...data.settings },
    totalRuns: data.totalRuns,
    totalKills: data.totalKills,
    lifetimeStats: { ...data.lifetimeStats },
    completedQuests: [...data.completedQuests],
    claimedQuests: [...data.claimedQuests],
    completedChallenges: [...data.completedChallenges],
    clearedMapTiers: [...data.clearedMapTiers],
    selectedBiomeId: data.selectedBiomeId,
    selectedTier: data.selectedTier,
    selectedChallengeId: data.selectedChallengeId,
  };
}

/**
 * Persistent meta-progression and settings store backed by localStorage (or an
 * injectable storage implementation for pure Node unit tests).
 */
export class SaveSystem {
  private readonly storage: StorageLike | null;
  private readonly key: string;
  private data: SaveData;

  constructor(storage?: StorageLike | null, key = SAVE_STORAGE_KEY) {
    this.storage = storage === undefined ? resolveDefaultStorage() : storage;
    this.key = key;
    this.data = this.load();
  }

  /** Loads and sanitizes save data from storage, falling back safely to defaults. */
  load(): SaveData {
    if (!this.storage) {
      this.data = createDefaultSaveData();
      return cloneSaveData(this.data);
    }

    try {
      const raw = this.storage.getItem(this.key);
      if (!raw) {
        this.data = createDefaultSaveData();
        return cloneSaveData(this.data);
      }
      const parsed: unknown = JSON.parse(raw);
      this.data = sanitizeSaveData(parsed);
      return cloneSaveData(this.data);
    } catch {
      this.data = createDefaultSaveData();
      return cloneSaveData(this.data);
    }
  }

  /** Saves current (or supplied) save data to storage. Returns false if unavailable or write failed. */
  save(data?: SaveData): boolean {
    if (data) {
      this.data = sanitizeSaveData(data);
    }
    if (!this.storage) return false;
    try {
      this.storage.setItem(this.key, JSON.stringify(this.data));
      return true;
    } catch {
      return false;
    }
  }

  /** Returns a defensive copy of the current in-memory save data. */
  getData(): SaveData {
    return cloneSaveData(this.data);
  }

  /** Adds earned Silver (ignores non-positive/NaN values) and persists. */
  addSilver(amount: number): SaveData {
    if (typeof amount === 'number' && Number.isFinite(amount) && amount > 0) {
      this.data.silver += Math.floor(amount);
      this.save();
    }
    return cloneSaveData(this.data);
  }

  /** Unlocks a character by deducting its unlock cost from Silver. */
  unlockCharacter(id: CharacterId): UnlockResult {
    const cfg = CHARACTER_MAP[id];
    if (!cfg) {
      return { ok: false, reason: 'unknown', data: cloneSaveData(this.data) };
    }
    if (this.data.unlockedCharacters.includes(id)) {
      return { ok: false, reason: 'already_unlocked', data: cloneSaveData(this.data) };
    }
    if (this.data.silver < cfg.unlockCost) {
      return { ok: false, reason: 'insufficient_silver', data: cloneSaveData(this.data) };
    }
    this.data.silver -= cfg.unlockCost;
    this.data.unlockedCharacters.push(id);
    this.save();
    return { ok: true, data: cloneSaveData(this.data) };
  }

  /** Returns the Silver cost for the next level of a meta-upgrade. */
  getUpgradeCost(id: MetaUpgradeId): number {
    const cfg = META_UPGRADE_MAP[id];
    if (!cfg) return Infinity;
    return getMetaUpgradeCost(id, this.data.metaUpgrades[id] ?? 0);
  }

  /** Purchases one level of a permanent Silver Shop meta-upgrade. */
  buyMetaUpgrade(id: MetaUpgradeId): BuyUpgradeResult {
    const cfg = META_UPGRADE_MAP[id];
    if (!cfg) {
      return { ok: false, reason: 'unknown', cost: 0, data: cloneSaveData(this.data) };
    }
    const level = this.data.metaUpgrades[id] ?? 0;
    if (level >= cfg.maxLevel) {
      return { ok: false, reason: 'max_level', cost: 0, data: cloneSaveData(this.data) };
    }
    const cost = getMetaUpgradeCost(id, level);
    if (this.data.silver < cost) {
      return { ok: false, reason: 'insufficient_silver', cost, data: cloneSaveData(this.data) };
    }
    this.data.silver -= cost;
    this.data.metaUpgrades[id] = level + 1;
    this.save();
    return { ok: true, cost, data: cloneSaveData(this.data) };
  }

  /** Resets all meta-upgrades to level 0 and refunds 100% of spent Silver. */
  resetMetaUpgrades(): RefundResult {
    let refunded = 0;
    for (const id of META_UPGRADE_IDS) {
      const level = this.data.metaUpgrades[id] ?? 0;
      if (level > 0) {
        refunded += getMetaUpgradeTotalSpent(id, level);
        this.data.metaUpgrades[id] = 0;
      }
    }
    this.data.silver += refunded;
    this.save();
    return { refunded, data: cloneSaveData(this.data) };
  }

  /** Records a completed run, updates cumulative totals, and retains top best runs sorted by score. */
  recordRun(
    record: Omit<BestRunRecord, 'id' | 'timestamp'> & { id?: string; timestamp?: number },
  ): SaveData {
    const timestamp = record.timestamp ?? Date.now();
    const id = record.id ?? `run_${timestamp}_${this.data.totalRuns}`;
    const entry = sanitizeBestRun({ ...record, id, timestamp });
    if (entry) {
      this.data.totalRuns += 1;
      this.data.totalKills += entry.kills;
      this.data.bestRuns.push(entry);
      sortAndTrimRuns(this.data.bestRuns);
      this.save();
    }
    return cloneSaveData(this.data);
  }

  /** Merges and persists user settings updates with range clamping. */
  updateSettings(partial: Partial<GameSettings>): SaveData {
    this.data.settings = sanitizeSettings({
      ...this.data.settings,
      ...partial,
    });
    this.save();
    return cloneSaveData(this.data);
  }

  /** Persists the currently selected biome, tier, and optional challenge for launch. */
  updateRunSelection(
    biomeId: BiomeId,
    tier: TierLevel,
    challengeId: ChallengeId | null,
  ): SaveData {
    this.data.selectedBiomeId = isBiomeId(biomeId) ? biomeId : this.data.selectedBiomeId;
    this.data.selectedTier = isTierLevel(tier) ? tier : this.data.selectedTier;
    this.data.selectedChallengeId =
      challengeId === null ? null : isChallengeId(challengeId) ? challengeId : null;
    this.save();
    return cloneSaveData(this.data);
  }

  /**
   * Updates lifetime statistics, stage/tier/challenge clears, and evaluates newly completed quests.
   *
   * Note: Pass `killsDelta` only when kills were not already added via `recordRun`.
   */
  recordLifetimeAndEvaluateQuests(delta: LifetimeStatsDelta): QuestEvaluationResult {
    const ls = this.data.lifetimeStats;

    if (delta.totalPotsBroken !== undefined) {
      ls.totalPotsBroken += nonNegativeInt(delta.totalPotsBroken, 0);
    }
    if (delta.totalGoldEarned !== undefined) {
      ls.totalGoldEarned += nonNegativeInt(delta.totalGoldEarned, 0);
    }
    if (delta.totalMicrowavesUsed !== undefined) {
      ls.totalMicrowavesUsed += nonNegativeInt(delta.totalMicrowavesUsed, 0);
    }
    if (delta.totalMoaisConsulted !== undefined) {
      ls.totalMoaisConsulted += nonNegativeInt(delta.totalMoaisConsulted, 0);
    }
    if (delta.bestMaxSpeed !== undefined) {
      const speed = nonNegativeFloat(delta.bestMaxSpeed, 0);
      if (speed > ls.bestMaxSpeed) ls.bestMaxSpeed = speed;
    }
    if (delta.bestBhopChain !== undefined) {
      const chain = nonNegativeInt(delta.bestBhopChain, 0);
      if (chain > ls.bestBhopChain) ls.bestBhopChain = chain;
    }
    if (delta.killsDelta !== undefined) {
      this.data.totalKills += nonNegativeInt(delta.killsDelta, 0);
    }

    if (delta.clearedBiomeId && isBiomeId(delta.clearedBiomeId)) {
      const tier: TierLevel = isTierLevel(delta.clearedTier) ? delta.clearedTier : 1;
      const key = `${delta.clearedBiomeId}:${tier}`;
      if (!this.data.clearedMapTiers.includes(key)) {
        this.data.clearedMapTiers.push(key);
      }
    }

    if (delta.completedChallengeId && isChallengeId(delta.completedChallengeId)) {
      if (!this.data.completedChallenges.includes(delta.completedChallengeId)) {
        this.data.completedChallenges.push(delta.completedChallengeId);
      }
    }

    const newlyCompletedQuests = evaluateQuests(this.data);
    if (newlyCompletedQuests.length > 0) {
      this.data.completedQuests.push(...newlyCompletedQuests);
    }

    this.save();
    return {
      newlyCompletedQuests,
      data: cloneSaveData(this.data),
    };
  }

  /** Claims the Silver reward for a single completed quest. */
  claimQuest(id: QuestId): ClaimQuestResult {
    if (
      !isQuestId(id) ||
      !this.data.completedQuests.includes(id) ||
      this.data.claimedQuests.includes(id)
    ) {
      return { ok: false, reward: 0, data: cloneSaveData(this.data) };
    }
    const reward = QUEST_MAP[id].rewardSilver;
    this.data.claimedQuests.push(id);
    this.data.silver += reward;
    this.save();
    return { ok: true, reward, data: cloneSaveData(this.data) };
  }

  /** Claims Silver rewards for all completed quests that have not yet been claimed. */
  claimAllQuests(): ClaimAllQuestsResult {
    const claimedSet = new Set<QuestId>(this.data.claimedQuests);
    const claimedIds: QuestId[] = [];
    let totalReward = 0;

    for (const id of this.data.completedQuests) {
      if (!claimedSet.has(id) && isQuestId(id)) {
        claimedSet.add(id);
        claimedIds.push(id);
        totalReward += QUEST_MAP[id].rewardSilver;
      }
    }

    if (claimedIds.length > 0) {
      this.data.claimedQuests.push(...claimedIds);
      this.data.silver += totalReward;
      this.save();
    }

    return {
      claimedIds,
      totalReward,
      data: cloneSaveData(this.data),
    };
  }

  /** Returns the number of completed quests whose Silver rewards are still unclaimed. */
  getUnclaimedQuestCount(): number {
    const claimedSet = new Set<QuestId>(this.data.claimedQuests);
    let count = 0;
    for (const id of this.data.completedQuests) {
      if (!claimedSet.has(id)) count += 1;
    }
    return count;
  }

  /** Resets all persisted data back to factory defaults. */
  resetAll(): SaveData {
    this.data = createDefaultSaveData();
    this.save();
    return cloneSaveData(this.data);
  }
}
