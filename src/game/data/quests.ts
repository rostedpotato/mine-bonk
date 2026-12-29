import type {
  QuestConfig,
  QuestId,
  QuestMilestone,
  QuestMilestoneBonus,
  SaveData,
} from '../types';

export const QUESTS: readonly QuestConfig[] = [
  {
    id: 'q_first_blood',
    name: 'First Blood',
    description: 'Defeat 50 enemies across all runs.',
    target: 50,
    rewardSilver: 40,
    metric: 'totalKills',
  },
  {
    id: 'q_slayer',
    name: 'Horde Slayer',
    description: 'Defeat 500 enemies across all runs.',
    target: 500,
    rewardSilver: 120,
    metric: 'totalKills',
  },
  {
    id: 'q_pot_smasher',
    name: 'Pot Smasher',
    description: 'Break 40 clay pots scattered across the arenas.',
    target: 40,
    rewardSilver: 60,
    metric: 'totalPotsBroken',
  },
  {
    id: 'q_gold_hoarder',
    name: 'Gold Hoarder',
    description: 'Earn 1,000 lifetime Gold.',
    target: 1000,
    rewardSilver: 80,
    metric: 'totalGoldEarned',
  },
  {
    id: 'q_speed_demon',
    name: 'Speed Demon',
    description: 'Reach 18 m/s horizontal speed in a run.',
    target: 18,
    rewardSilver: 75,
    metric: 'bestMaxSpeed',
  },
  {
    id: 'q_bhop_master',
    name: 'Bhop Master',
    description: 'Chain 8 consecutive bunny-hops.',
    target: 8,
    rewardSilver: 90,
    metric: 'bestBhopChain',
  },
  {
    id: 'q_microwave_chef',
    name: 'Microwave Chef',
    description: 'Use the Relic Microwave 5 times.',
    target: 5,
    rewardSilver: 85,
    metric: 'totalMicrowavesUsed',
  },
  {
    id: 'q_moai_seeker',
    name: 'Moai Seeker',
    description: 'Consult 3 ancient Moai statues.',
    target: 3,
    rewardSilver: 70,
    metric: 'totalMoaisConsulted',
  },
  {
    id: 'q_clear_highlands',
    name: 'Highlands Champion',
    description: 'Clear Emerald Highlands on any tier.',
    target: 1,
    rewardSilver: 100,
    metric: 'clearedHighlands',
  },
  {
    id: 'q_clear_dunes',
    name: 'Dunes Conqueror',
    description: 'Clear Scorched Dunes on any tier.',
    target: 1,
    rewardSilver: 140,
    metric: 'clearedDunes',
  },
  {
    id: 'q_clear_frostbite',
    name: 'Frostbite Vanquisher',
    description: 'Clear Frostbite Peaks on any tier.',
    target: 1,
    rewardSilver: 180,
    metric: 'clearedFrostbite',
  },
  {
    id: 'q_tier3_victor',
    name: 'Gauntlet Legend',
    description: 'Clear any Tier 3 stage or any Challenge run.',
    target: 1,
    rewardSilver: 200,
    metric: 'tier3OrChallengeClear',
  },
] as const;

export const QUEST_IDS: readonly QuestId[] = QUESTS.map((q) => q.id);

export const QUEST_MAP: Record<QuestId, QuestConfig> = {
  q_first_blood: QUESTS[0],
  q_slayer: QUESTS[1],
  q_pot_smasher: QUESTS[2],
  q_gold_hoarder: QUESTS[3],
  q_speed_demon: QUESTS[4],
  q_bhop_master: QUESTS[5],
  q_microwave_chef: QUESTS[6],
  q_moai_seeker: QUESTS[7],
  q_clear_highlands: QUESTS[8],
  q_clear_dunes: QUESTS[9],
  q_clear_frostbite: QUESTS[10],
  q_tier3_victor: QUESTS[11],
};

export const QUEST_MILESTONES: readonly QuestMilestone[] = [
  { threshold: 3, label: '+1 Skip', extraSkips: 1 },
  { threshold: 6, label: '+1 Banish', extraBanishes: 1 },
  { threshold: 9, label: '+1 Reroll', extraRerolls: 1 },
  { threshold: 12, label: '+25% Permanent Silver', silverMultBonus: 0.25 },
] as const;

/**
 * Returns the current numeric progress for a quest against the provided save snapshot.
 */
export function getQuestProgress(quest: QuestConfig, save: SaveData): number {
  switch (quest.metric) {
    case 'totalKills':
      return Math.max(0, save.totalKills);
    case 'totalPotsBroken':
      return Math.max(0, save.lifetimeStats.totalPotsBroken);
    case 'totalGoldEarned':
      return Math.max(0, save.lifetimeStats.totalGoldEarned);
    case 'bestMaxSpeed':
      return Math.max(0, save.lifetimeStats.bestMaxSpeed);
    case 'bestBhopChain':
      return Math.max(0, save.lifetimeStats.bestBhopChain);
    case 'totalMicrowavesUsed':
      return Math.max(0, save.lifetimeStats.totalMicrowavesUsed);
    case 'totalMoaisConsulted':
      return Math.max(0, save.lifetimeStats.totalMoaisConsulted);
    case 'clearedHighlands':
      return save.clearedMapTiers.some((entry) => entry.startsWith('highlands:')) ? 1 : 0;
    case 'clearedDunes':
      return save.clearedMapTiers.some((entry) => entry.startsWith('dunes:')) ? 1 : 0;
    case 'clearedFrostbite':
      return save.clearedMapTiers.some((entry) => entry.startsWith('frostbite:')) ? 1 : 0;
    case 'tier3OrChallengeClear':
      return save.completedChallenges.length > 0 ||
        save.clearedMapTiers.some((entry) => entry.endsWith(':3'))
        ? 1
        : 0;
  }
}

/**
 * Returns quest IDs whose target is now met and that are not yet recorded in
 * `save.completedQuests`.
 */
export function evaluateQuests(save: SaveData): QuestId[] {
  const completed = new Set<QuestId>(save.completedQuests);
  const newlyCompleted: QuestId[] = [];
  for (const quest of QUESTS) {
    if (!completed.has(quest.id) && getQuestProgress(quest, save) >= quest.target) {
      newlyCompleted.push(quest.id);
    }
  }
  return newlyCompleted;
}

/**
 * Aggregates permanent run-start bonuses unlocked by completed quest milestones.
 */
export function computeQuestMilestoneBonuses(completedCount: number): QuestMilestoneBonus {
  const count = Number.isFinite(completedCount) ? Math.max(0, Math.floor(completedCount)) : 0;
  let extraSkips = 0;
  let extraBanishes = 0;
  let extraRerolls = 0;
  let silverMultBonus = 0;

  for (const milestone of QUEST_MILESTONES) {
    if (count >= milestone.threshold) {
      extraSkips += milestone.extraSkips ?? 0;
      extraBanishes += milestone.extraBanishes ?? 0;
      extraRerolls += milestone.extraRerolls ?? 0;
      silverMultBonus += milestone.silverMultBonus ?? 0;
    }
  }

  return {
    extraSkips,
    extraBanishes,
    extraRerolls,
    silverMultBonus,
  };
}
