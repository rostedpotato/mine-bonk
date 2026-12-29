import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  MAX_BEST_RUNS,
  SAVE_STORAGE_KEY,
  SAVE_VERSION,
  SaveSystem,
  type StorageLike,
} from '../src/game/core/SaveSystem';
import { META_UPGRADE_MAP, getMetaUpgradeCost } from '../src/game/data/metaUpgrades';
import { QUEST_MAP, computeQuestMilestoneBonuses } from '../src/game/data/quests';

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();

  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }

  removeItem(key: string): void {
    this.store.delete(key);
  }

  setRaw(key: string, raw: string): void {
    this.store.set(key, raw);
  }
}

describe('SaveSystem', () => {
  it('persists and round-trips save data cleanly', () => {
    const storage = new MemoryStorage();
    const saveA = new SaveSystem(storage);

    expect(saveA.getData().unlockedCharacters).toEqual(['sir_bonk', 'foxy']);
    expect(saveA.getData().silver).toBe(0);

    saveA.addSilver(240);
    saveA.unlockCharacter('skelly');
    saveA.updateSettings({ mouseSensitivity: 1.5, retroPixelMode: true });

    const saveB = new SaveSystem(storage);
    const loaded = saveB.getData();
    expect(loaded.silver).toBe(90);
    expect(loaded.unlockedCharacters).toContain('skelly');
    expect(loaded.settings.mouseSensitivity).toBe(1.5);
    expect(loaded.settings.retroPixelMode).toBe(true);
    expect(loaded.settings.wheelJump).toBe(DEFAULT_SETTINGS.wheelJump);
  });

  it('recovers gracefully from corrupt JSON', () => {
    const storage = new MemoryStorage();
    storage.setRaw(SAVE_STORAGE_KEY, '{not valid json!!!');

    const save = new SaveSystem(storage);
    const data = save.getData();
    expect(data.silver).toBe(0);
    expect(data.unlockedCharacters).toEqual(['sir_bonk', 'foxy']);
    expect(data.bestRuns).toEqual([]);
    expect(data.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('operates safely when storage is missing or throws', () => {
    const noStorage = new SaveSystem(null);
    expect(noStorage.save()).toBe(false);
    expect(noStorage.addSilver(50).silver).toBe(50);

    const throwingStorage: StorageLike = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota exceeded');
      },
    };
    const fallback = new SaveSystem(throwingStorage);
    expect(fallback.getData().silver).toBe(0);
    expect(fallback.save()).toBe(false);
    expect(fallback.addSilver(25).silver).toBe(25);
  });

  it('enforces character unlock Silver cost and duplicate guards', () => {
    const storage = new MemoryStorage();
    const save = new SaveSystem(storage);

    save.addSilver(149);
    const failLow = save.unlockCharacter('skelly');
    expect(failLow.ok).toBe(false);
    expect(failLow.reason).toBe('insufficient_silver');
    expect(failLow.data.silver).toBe(149);
    expect(failLow.data.unlockedCharacters).not.toContain('skelly');

    save.addSilver(1);
    const unlocked = save.unlockCharacter('skelly');
    expect(unlocked.ok).toBe(true);
    expect(unlocked.data.silver).toBe(0);
    expect(unlocked.data.unlockedCharacters).toContain('skelly');

    const dup = save.unlockCharacter('skelly');
    expect(dup.ok).toBe(false);
    expect(dup.reason).toBe('already_unlocked');
  });

  it('unlocks cl4nk, megachad, and ninja at exact Silver costs and persists across reload', () => {
    const storage = new MemoryStorage();
    const save = new SaveSystem(storage);

    save.addSilver(179);
    const failCl4nk = save.unlockCharacter('cl4nk');
    expect(failCl4nk.ok).toBe(false);
    expect(failCl4nk.reason).toBe('insufficient_silver');
    expect(failCl4nk.data.unlockedCharacters).not.toContain('cl4nk');

    save.addSilver(1 + 220 + 260);
    const unlockCl4nk = save.unlockCharacter('cl4nk');
    expect(unlockCl4nk.ok).toBe(true);
    expect(unlockCl4nk.data.silver).toBe(480);

    const unlockMegachad = save.unlockCharacter('megachad');
    expect(unlockMegachad.ok).toBe(true);
    expect(unlockMegachad.data.silver).toBe(260);

    const unlockNinja = save.unlockCharacter('ninja');
    expect(unlockNinja.ok).toBe(true);
    expect(unlockNinja.data.silver).toBe(0);

    const reloaded = new SaveSystem(storage).getData();
    expect(reloaded.silver).toBe(0);
    expect(reloaded.unlockedCharacters).toEqual([
      'sir_bonk',
      'foxy',
      'cl4nk',
      'megachad',
      'ninja',
    ]);
  });

  it('purchases meta-upgrades, enforces max level, and refunds 100% on reset', () => {
    const storage = new MemoryStorage();
    const save = new SaveSystem(storage);

    const maxRank = META_UPGRADE_MAP.starting_rerolls.maxLevel;
    const cost0 = getMetaUpgradeCost('starting_rerolls', 0);
    const cost1 = getMetaUpgradeCost('starting_rerolls', 1);
    const cost2 = getMetaUpgradeCost('starting_rerolls', 2);
    const totalNeeded = cost0 + cost1 + cost2;

    const failPoor = save.buyMetaUpgrade('starting_rerolls');
    expect(failPoor.ok).toBe(false);
    expect(failPoor.reason).toBe('insufficient_silver');

    save.addSilver(totalNeeded + getMetaUpgradeCost('max_hp', 0));
    expect(save.buyMetaUpgrade('starting_rerolls').ok).toBe(true);
    expect(save.buyMetaUpgrade('starting_rerolls').ok).toBe(true);
    expect(save.buyMetaUpgrade('starting_rerolls').ok).toBe(true);
    expect(save.getData().metaUpgrades.starting_rerolls).toBe(maxRank);

    const failMax = save.buyMetaUpgrade('starting_rerolls');
    expect(failMax.ok).toBe(false);
    expect(failMax.reason).toBe('max_level');

    const hpCost = getMetaUpgradeCost('max_hp', 0);
    expect(save.buyMetaUpgrade('max_hp').ok).toBe(true);
    expect(save.getData().silver).toBe(0);

    const refund = save.resetMetaUpgrades();
    expect(refund.refunded).toBe(totalNeeded + hpCost);
    expect(refund.data.silver).toBe(totalNeeded + hpCost);
    expect(refund.data.metaUpgrades.starting_rerolls).toBe(0);
    expect(refund.data.metaUpgrades.max_hp).toBe(0);
  });

  it('sorts best run history descending by score and caps at MAX_BEST_RUNS', () => {
    const storage = new MemoryStorage();
    const save = new SaveSystem(storage);

    for (let i = 1; i <= MAX_BEST_RUNS + 3; i++) {
      save.recordRun({
        characterId: 'sir_bonk',
        biomeId: 'highlands',
        stageReached: 1,
        victory: false,
        timeSurvived: 60 + i,
        level: i,
        kills: i * 10,
        silverEarned: i * 5,
        damageDealt: i * 100,
        score: i === 5 ? 99999 : i * 100,
        timestamp: 1000 + i,
      });
    }

    const data = save.getData();
    expect(data.totalRuns).toBe(MAX_BEST_RUNS + 3);
    expect(data.bestRuns).toHaveLength(MAX_BEST_RUNS);
    expect(data.bestRuns[0].score).toBe(99999);
    for (let i = 1; i < data.bestRuns.length; i++) {
      expect(data.bestRuns[i - 1].score).toBeGreaterThanOrEqual(data.bestRuns[i].score);
    }
  });

  it('updates and clamps settings accurately', () => {
    const storage = new MemoryStorage();
    const save = new SaveSystem(storage);

    const updated = save.updateSettings({
      mouseSensitivity: 99,
      sfxVolume: -0.5,
      musicVolume: 1.4,
      wheelJump: false,
      retroPixelMode: true,
    });

    expect(updated.settings).toEqual({
      mouseSensitivity: 4.0,
      sfxVolume: 0,
      musicVolume: 1,
      wheelJump: false,
      retroPixelMode: true,
    });

    const reloaded = new SaveSystem(storage).getData();
    expect(reloaded.settings).toEqual(updated.settings);
  });

  it('migrates legacy v1 save data cleanly with v2 defaults', () => {
    const storage = new MemoryStorage();
    storage.setRaw(
      SAVE_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        silver: 320,
        unlockedCharacters: ['sir_bonk', 'skelly'],
        metaUpgrades: { max_hp: 2 },
        bestRuns: [
          {
            id: 'legacy_1',
            timestamp: 12345,
            characterId: 'skelly',
            biomeId: 'dunes',
            stageReached: 2,
            victory: true,
            timeSurvived: 240,
            level: 14,
            kills: 180,
            silverEarned: 95,
            damageDealt: 12000,
            score: 4200,
          },
        ],
        settings: { mouseSensitivity: 1.2 },
        totalRuns: 4,
        totalKills: 300,
      }),
    );

    const save = new SaveSystem(storage);
    const data = save.getData();
    expect(data.version).toBe(SAVE_VERSION);
    expect(data.silver).toBe(320);
    expect(data.unlockedCharacters).toContain('skelly');
    expect(data.metaUpgrades.max_hp).toBe(2);
    expect(data.totalRuns).toBe(4);
    expect(data.totalKills).toBe(300);
    expect(data.lifetimeStats).toEqual({
      totalPotsBroken: 0,
      totalGoldEarned: 0,
      totalMicrowavesUsed: 0,
      totalMoaisConsulted: 0,
      bestMaxSpeed: 0,
      bestBhopChain: 0,
    });
    expect(data.completedQuests).toEqual([]);
    expect(data.claimedQuests).toEqual([]);
    expect(data.completedChallenges).toEqual([]);
    expect(data.clearedMapTiers).toEqual([]);
    expect(data.selectedBiomeId).toBe('highlands');
    expect(data.selectedTier).toBe(1);
    expect(data.selectedChallengeId).toBeNull();
    expect(data.bestRuns[0].biomeId).toBe('dunes');
    expect(data.bestRuns[0].tier).toBeUndefined();
    expect(data.bestRuns[0].challengeId).toBeUndefined();
  });

  it('persists run selection including frostbite, tiers, and challenges', () => {
    const storage = new MemoryStorage();
    const saveA = new SaveSystem(storage);

    saveA.updateRunSelection('frostbite', 3, 'floor_is_lava');
    const reloaded = new SaveSystem(storage).getData();
    expect(reloaded.selectedBiomeId).toBe('frostbite');
    expect(reloaded.selectedTier).toBe(3);
    expect(reloaded.selectedChallengeId).toBe('floor_is_lava');

    saveA.updateRunSelection('dunes', 2, null);
    expect(new SaveSystem(storage).getData().selectedChallengeId).toBeNull();

    saveA.recordRun({
      characterId: 'foxy',
      biomeId: 'frostbite',
      tier: 3,
      challengeId: 'fragile',
      stageReached: 3,
      victory: true,
      timeSurvived: 300,
      level: 20,
      kills: 400,
      silverEarned: 250,
      damageDealt: 50000,
      score: 12000,
    });
    const best = new SaveSystem(storage).getData().bestRuns[0];
    expect(best.biomeId).toBe('frostbite');
    expect(best.tier).toBe(3);
    expect(best.challengeId).toBe('fragile');
  });

  it('evaluates quests, tracks map/tier and challenge clears, and claims rewards', () => {
    const storage = new MemoryStorage();
    const save = new SaveSystem(storage);

    const step1 = save.recordLifetimeAndEvaluateQuests({
      killsDelta: 60,
      totalPotsBroken: 40,
      totalGoldEarned: 1200,
      bestMaxSpeed: 19.5,
      bestBhopChain: 9,
      totalMicrowavesUsed: 5,
      totalMoaisConsulted: 3,
    });

    expect(step1.newlyCompletedQuests).toEqual([
      'q_first_blood',
      'q_pot_smasher',
      'q_gold_hoarder',
      'q_speed_demon',
      'q_bhop_master',
      'q_microwave_chef',
      'q_moai_seeker',
    ]);
    expect(save.getUnclaimedQuestCount()).toBe(7);

    // High-water marks do not regress
    const step2 = save.recordLifetimeAndEvaluateQuests({
      bestMaxSpeed: 10,
      bestBhopChain: 2,
      killsDelta: 10,
    });
    expect(step2.newlyCompletedQuests).toEqual([]);
    expect(step2.data.lifetimeStats.bestMaxSpeed).toBe(19.5);
    expect(step2.data.lifetimeStats.bestBhopChain).toBe(9);
    expect(step2.data.totalKills).toBe(70);

    // Single claim + duplicate guard + uncompleted guard
    const failUnmet = save.claimQuest('q_slayer');
    expect(failUnmet.ok).toBe(false);
    expect(failUnmet.reward).toBe(0);

    const claimedOne = save.claimQuest('q_first_blood');
    expect(claimedOne.ok).toBe(true);
    expect(claimedOne.reward).toBe(QUEST_MAP.q_first_blood.rewardSilver);
    expect(save.getData().silver).toBe(QUEST_MAP.q_first_blood.rewardSilver);
    expect(save.getUnclaimedQuestCount()).toBe(6);

    const dupClaim = save.claimQuest('q_first_blood');
    expect(dupClaim.ok).toBe(false);
    expect(dupClaim.reward).toBe(0);

    // Claim remaining completed quests via claimAllQuests
    const expectedRemaining =
      QUEST_MAP.q_pot_smasher.rewardSilver +
      QUEST_MAP.q_gold_hoarder.rewardSilver +
      QUEST_MAP.q_speed_demon.rewardSilver +
      QUEST_MAP.q_bhop_master.rewardSilver +
      QUEST_MAP.q_microwave_chef.rewardSilver +
      QUEST_MAP.q_moai_seeker.rewardSilver;
    const claimedAll = save.claimAllQuests();
    expect(claimedAll.claimedIds).toHaveLength(6);
    expect(claimedAll.totalReward).toBe(expectedRemaining);
    expect(save.getUnclaimedQuestCount()).toBe(0);
    expect(save.getData().silver).toBe(QUEST_MAP.q_first_blood.rewardSilver + expectedRemaining);

    // Map x Tier and Challenge clears trigger clear quests and deduplicate
    const clears = save.recordLifetimeAndEvaluateQuests({
      clearedBiomeId: 'frostbite',
      clearedTier: 3,
      completedChallengeId: 'fragile',
    });
    expect(clears.newlyCompletedQuests).toEqual(['q_clear_frostbite', 'q_tier3_victor']);
    expect(clears.data.clearedMapTiers).toEqual(['frostbite:3']);
    expect(clears.data.completedChallenges).toEqual(['fragile']);

    const dupClears = save.recordLifetimeAndEvaluateQuests({
      clearedBiomeId: 'frostbite',
      clearedTier: 3,
      completedChallengeId: 'fragile',
    });
    expect(dupClears.newlyCompletedQuests).toEqual([]);
    expect(dupClears.data.clearedMapTiers).toEqual(['frostbite:3']);
    expect(dupClears.data.completedChallenges).toEqual(['fragile']);

    // Persisted across reloads
    const reloaded = new SaveSystem(storage);
    expect(reloaded.getUnclaimedQuestCount()).toBe(2);
    expect(reloaded.getData().clearedMapTiers).toEqual(['frostbite:3']);
    expect(reloaded.getData().completedChallenges).toEqual(['fragile']);
  });

  it('sanitizes invalid v2 arrays and keeps claimedQuests subset of completedQuests', () => {
    const storage = new MemoryStorage();
    storage.setRaw(
      SAVE_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        completedQuests: ['q_first_blood', 'not_a_quest', 'q_first_blood'],
        claimedQuests: ['q_first_blood', 'q_slayer', 'bogus'],
        completedChallenges: ['fragile', 'fake_challenge', 'fragile'],
        clearedMapTiers: ['highlands:1', 'frostbite:3', 'highlands:4', 'swamp:1', 'highlands:1'],
        selectedBiomeId: 'invalid_biome',
        selectedTier: 9,
        selectedChallengeId: 'unknown',
      }),
    );

    const data = new SaveSystem(storage).getData();
    expect(data.completedQuests).toEqual(['q_first_blood']);
    expect(data.claimedQuests).toEqual(['q_first_blood']);
    expect(data.completedChallenges).toEqual(['fragile']);
    expect(data.clearedMapTiers).toEqual(['highlands:1', 'frostbite:3']);
    expect(data.selectedBiomeId).toBe('highlands');
    expect(data.selectedTier).toBe(1);
    expect(data.selectedChallengeId).toBeNull();
  });

  it('computes quest milestone bonuses cumulatively', () => {
    expect(computeQuestMilestoneBonuses(0)).toEqual({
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
    expect(computeQuestMilestoneBonuses(12)).toEqual({
      extraSkips: 1,
      extraBanishes: 1,
      extraRerolls: 1,
      silverMultBonus: 0.25,
    });
  });
});
