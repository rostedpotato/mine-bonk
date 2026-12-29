/**
 * Canonical shared type contracts for Mega Bonk.
 *
 * IMPORTANT: Zero Three.js imports in this file so all simulation logic and
 * unit tests can execute in a pure Node environment without WebGL.
 */

// ---------------------------------------------------------------------------
// Primitives & Identifiers
// ---------------------------------------------------------------------------

export interface Vec2 {
  x: number;
  y: number;
}

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export type BiomeId = 'highlands' | 'dunes' | 'frostbite';

export type CharacterId = 'sir_bonk' | 'foxy' | 'skelly' | 'cl4nk' | 'megachad' | 'ninja';

export type WeaponId =
  | 'bonk_hammer'
  | 'firestaff'
  | 'bone_boomerang'
  | 'katana'
  | 'lightning_rod'
  | 'holy_aura'
  | 'flamewalker'
  | 'orbiting_blades'
  | 'revolver'
  | 'aegis_shield'
  | 'frostwalker'
  | 'black_hole';

export type TomeId =
  | 'damage'
  | 'attack_speed'
  | 'size'
  | 'agility'
  | 'xp_magnet'
  | 'crit'
  | 'vitality'
  | 'silver_greed'
  | 'quantity'
  | 'blood_pact';

export type RelicId =
  | 'spring_boots'
  | 'stomp_cleats'
  | 'vampire_fang'
  | 'chain_capacitor'
  | 'magnet_core'
  | 'kinetic_thruster'
  | 'lucky_clover'
  | 'spiked_shield'
  | 'moldy_cheese'
  | 'borgar'
  | 'za_warudo'
  | 'beefy_ring'
  | 'cursed_doll'
  | 'credit_card';

export type Rarity = 'common' | 'rare' | 'epic' | 'legendary';

export type EnemyArchetype =
  | 'goblin'
  | 'bone_runner'
  | 'stone_golem'
  | 'spore_bat'
  | 'phantom';

export type BossId = 'king_bonk' | 'pharaoh_bonecrusher' | 'frost_warden';

export type TierLevel = 1 | 2 | 3;

export type ChallengeId =
  | 'fragile'
  | 'hyper_speed'
  | 'no_tomes'
  | 'greed_rush'
  | 'tiny_arena'
  | 'floor_is_lava';

export type QuestId =
  | 'q_first_blood'
  | 'q_slayer'
  | 'q_pot_smasher'
  | 'q_gold_hoarder'
  | 'q_speed_demon'
  | 'q_bhop_master'
  | 'q_microwave_chef'
  | 'q_moai_seeker'
  | 'q_clear_highlands'
  | 'q_clear_dunes'
  | 'q_clear_frostbite'
  | 'q_tier3_victor';

export type QuestMetric =
  | 'totalKills'
  | 'totalPotsBroken'
  | 'totalGoldEarned'
  | 'bestMaxSpeed'
  | 'bestBhopChain'
  | 'totalMicrowavesUsed'
  | 'totalMoaisConsulted'
  | 'clearedHighlands'
  | 'clearedDunes'
  | 'clearedFrostbite'
  | 'tier3OrChallengeClear';

export type ShrineType = 'charge' | 'greed' | 'magnet';

export type InteractableKind =
  | 'pot'
  | 'chest'
  | 'shrine'
  | 'boss_portal'
  | 'microwave'
  | 'shady_guy'
  | 'moai';

export type PickupKind =
  | 'xp_blue'
  | 'xp_green'
  | 'xp_gold'
  | 'xp_red'
  | 'silver'
  | 'gold'
  | 'health';

export type GamePhase =
  | 'MENU'
  | 'PLAYING'
  | 'LEVEL_UP'
  | 'SHRINE'
  | 'CHEST'
  | 'MICROWAVE'
  | 'MERCHANT'
  | 'MOAI'
  | 'PAUSED'
  | 'STAGE_CLEAR'
  | 'GAME_OVER';

export type MetaUpgradeId =
  | 'base_damage'
  | 'max_hp'
  | 'move_speed'
  | 'xp_gain'
  | 'silver_mult'
  | 'starting_rerolls';

// ---------------------------------------------------------------------------
// Shared Stat Modifiers
// ---------------------------------------------------------------------------

/**
 * Reusable additive modifier bundle applied by Tomes, Relics, Shrine Boons,
 * Character passives, and Meta Upgrades.
 *
 * Percentage fields use decimal fractions (e.g. `0.15` means +15%).
 */
export interface StatModifiers {
  damageMult?: number;
  attackSpeedMult?: number;
  areaMult?: number;
  moveSpeedMult?: number;
  xpGainMult?: number;
  silverMult?: number;
  pickupRadius?: number;
  pickupRadiusMult?: number;
  critChance?: number;
  critDamage?: number;
  maxHp?: number;
  maxHpMult?: number;
  hpRegen?: number;
  armor?: number;
  luck?: number;
  extraJumps?: number;
  jumpForceMult?: number;
  slideAccelBonus?: number;
  slideBoostMult?: number;
  slamDamageMult?: number;
  lifestealOnKill?: number;
  chainChance?: number;
  chainCount?: number;
  speedToDamagePct?: number;
  thornDamage?: number;
  projectileCount?: number;
  rerolls?: number;
  poisonChance?: number;
  discountPct?: number;
  goldMult?: number;
  hpToDamagePer10?: number;
  chronoCharges?: number;
  healthDropChance?: number;
}

// ---------------------------------------------------------------------------
// Static Data Configuration Interfaces
// ---------------------------------------------------------------------------

export interface BiomePalette {
  skyTop: number;
  skyHorizon: number;
  fog: number;
  sun: number;
  ambient: number;
  groundPrimary: number;
  groundSecondary: number;
  slopeRock: number;
  cliffWall: number;
  accent: number;
  portalGlow: number;
}

export interface BiomeTerrainParams {
  amplitude: number;
  frequency: number;
  octaves: number;
  ridgeFactor: number;
  valleyRadius: number;
  plateauHeight: number;
  wallHeight: number;
}

export interface BiomeConfig {
  id: BiomeId;
  stageIndex: number;
  name: string;
  subtitle: string;
  bossId: BossId;
  palette: BiomePalette;
  fogNear: number;
  fogFar: number;
  terrain: BiomeTerrainParams;
  propDensity: number;
  stageDuration: number;
  arenaRadius: number;
  wallStartRadius: number;
  enemyWeights: Record<EnemyArchetype, number>;
  enemyHpScale: number;
  enemyDamageScale: number;
  enemySpeedScale: number;
}

export interface CharacterBaseStats {
  maxHp: number;
  moveSpeed: number;
  jumpForce: number;
  extraJumps: number;
  armor: number;
  critChance: number;
  critDamage: number;
  pickupRadius: number;
  damageMult: number;
  attackSpeedMult: number;
  areaMult: number;
  xpGainMult: number;
  silverMult: number;
  luck: number;
  hpRegen: number;
  speedToDamagePct: number;
  slideAccelBonus: number;
}

export interface CharacterVisualConfig {
  primaryColor: number;
  secondaryColor: number;
  accentColor: number;
  silhouette: 'knight' | 'fox' | 'skeleton' | 'robot_cowboy' | 'colossus' | 'ninja';
}

export interface CharacterConfig {
  id: CharacterId;
  name: string;
  title: string;
  description: string;
  passiveName: string;
  passiveDescription: string;
  startingWeapon: WeaponId;
  unlockCost: number;
  unlockedByDefault: boolean;
  baseStats: CharacterBaseStats;
  visual: CharacterVisualConfig;
}

export type WeaponPattern =
  | 'melee_slam'
  | 'homing_projectile'
  | 'boomerang'
  | 'arc_slash'
  | 'lightning_strike'
  | 'aura_pulse'
  | 'ground_trail'
  | 'orbital'
  | 'burst_bullet'
  | 'aegis_orbit'
  | 'frost_trail'
  | 'gravity_well';

export interface WeaponLevelBonus {
  level: number;
  damagePct: number;
  cooldownPct: number;
  rangePct: number;
  areaPct: number;
  countAdd: number;
  durationPct: number;
  knockbackPct: number;
}

export interface WeaponConfig {
  id: WeaponId;
  name: string;
  shortIcon: string;
  color: number;
  pattern: WeaponPattern;
  description: string;
  maxLevel: number;
  baseDamage: number;
  baseCooldown: number;
  baseRange: number;
  baseArea: number;
  baseCount: number;
  projectileSpeed: number;
  duration: number;
  critMult: number;
  knockback: number;
  pierce: number;
  rarityMultipliers: Record<Rarity, number>;
  levelScaling: WeaponLevelBonus[];
}

export interface TomeConfig {
  id: TomeId;
  name: string;
  shortIcon: string;
  color: number;
  description: string;
  maxLevel: number;
  perLevel: StatModifiers;
}

export interface RelicConfig {
  id: RelicId;
  name: string;
  shortIcon: string;
  color: number;
  rarity: Rarity;
  description: string;
  maxStacks: number;
  perStack: StatModifiers;
}

export interface EnemyArchetypeConfig {
  id: EnemyArchetype;
  name: string;
  color: number;
  accentColor: number;
  baseHp: number;
  baseDamage: number;
  baseSpeed: number;
  radius: number;
  height: number;
  xpValue: number;
  xpDropKind: PickupKind;
  silverChance: number;
  silverValue: number;
  flying: boolean;
  hoverHeight: number;
  knockbackResist: number;
  attackCooldown: number;
  scoreValue: number;
  unlockTime: number;
}

export interface EliteMultipliers {
  hpMult: number;
  damageMult: number;
  speedMult: number;
  scaleMult: number;
  xpMult: number;
  silverMult: number;
  chestDropChance: number;
}

export type BossAttackKind =
  | 'shockwave_slam'
  | 'charge_dash'
  | 'radial_orb_barrage'
  | 'sandstorm_pillars'
  | 'meteor_ring';

export interface BossConfig {
  id: BossId;
  name: string;
  title: string;
  biomeId: BiomeId;
  color: number;
  accentColor: number;
  baseHp: number;
  baseDamage: number;
  baseSpeed: number;
  radius: number;
  height: number;
  xpValue: number;
  silverValue: number;
  scoreValue: number;
  phase2HpRatio: number;
  attackInterval: number;
  phase2AttackInterval: number;
  attackPool: BossAttackKind[];
  summonAddsCount: number;
}

export interface MetaUpgradeConfig {
  id: MetaUpgradeId;
  name: string;
  shortIcon: string;
  description: string;
  maxLevel: number;
  baseCost: number;
  costStep: number;
  costGrowth: number;
  perLevel: StatModifiers;
}

export interface TierConfig {
  level: TierLevel;
  name: string;
  subtitle: string;
  enemyHpMult: number;
  enemyDamageMult: number;
  enemySpeedMult: number;
  spawnRateMult: number;
  silverMult: number;
  bossArsenalSeal: boolean;
  color: number;
}

export interface ChallengeConfig {
  id: ChallengeId;
  name: string;
  shortTag: string;
  description: string;
  silverMult: number;
  color: number;
  maxHpCap?: number;
  damageBonus?: number;
  moveSpeedBonus?: number;
  enemySpeedBonus?: number;
  spawnRateBonus?: number;
  stageDurationOverride?: number;
  bossEarlySpawnSec?: number;
  maxTomeSlotsOverride?: number;
  goldDropMult?: number;
  priceMult?: number;
  enemyDifficultyAdd?: number;
  lavaMinSpeed?: number;
  lavaDrainDps?: number;
  lavaFastSpeed?: number;
  lavaFastDamageBonus?: number;
  lavaFastRegen?: number;
}

export interface QuestConfig {
  id: QuestId;
  name: string;
  description: string;
  target: number;
  rewardSilver: number;
  metric: QuestMetric;
}

export interface QuestMilestone {
  threshold: number;
  label: string;
  extraSkips?: number;
  extraBanishes?: number;
  extraRerolls?: number;
  silverMultBonus?: number;
}

export interface QuestMilestoneBonus {
  extraSkips: number;
  extraBanishes: number;
  extraRerolls: number;
  silverMultBonus: number;
}

export interface LifetimeStats {
  totalPotsBroken: number;
  totalGoldEarned: number;
  totalMicrowavesUsed: number;
  totalMoaisConsulted: number;
  bestMaxSpeed: number;
  bestBhopChain: number;
}

export interface RunLaunchConfig {
  characterId: CharacterId;
  biomeId: BiomeId;
  tier: TierLevel;
  challengeId: ChallengeId | null;
}

// ---------------------------------------------------------------------------
// Runtime Entity & Simulation State Interfaces
// ---------------------------------------------------------------------------

export interface WeaponSlot {
  id: WeaponId;
  level: number;
  cooldownTimer: number;
  /** Accumulated rarity upgrade multiplier bonus from level-up picks (1.0 = baseline). */
  rarityBonus: number;
  /** Optional persistent angle for orbital weapons. */
  orbitPhase: number;
  /** Optional accumulated damage dealt by this weapon for run stats. */
  damageDealt: number;
}

export interface TomeSlot {
  id: TomeId;
  level: number;
  /** Accumulated rarity multiplier scaling for stacked tome picks (1.0 = baseline). */
  rarityBonus: number;
}

export interface ShrineBonusTotals {
  damageMult: number;
  attackSpeedMult: number;
  areaMult: number;
  moveSpeedMult: number;
  xpGainMult: number;
  silverMult: number;
  pickupRadius: number;
  critChance: number;
  critDamage: number;
  maxHp: number;
  hpRegen: number;
  armor: number;
  luck: number;
  extraJumps: number;
  jumpForceMult: number;
  curseDifficultyMult: number;
}

export interface EffectiveStats {
  maxHp: number;
  hpRegen: number;
  armor: number;
  moveSpeed: number;
  jumpForce: number;
  extraJumps: number;
  slideAccelBonus: number;
  slideBoostMult: number;
  slamDamageMult: number;
  damageMult: number;
  attackSpeedMult: number;
  areaMult: number;
  critChance: number;
  critDamage: number;
  pickupRadius: number;
  xpGainMult: number;
  silverMult: number;
  luck: number;
  lifestealOnKill: number;
  chainChance: number;
  chainCount: number;
  speedToDamagePct: number;
  thornDamage: number;
  projectileCountBonus: number;
  poisonChance: number;
  discountPct: number;
  goldMult: number;
  hpToDamagePer10: number;
  chronoCharges: number;
  healthDropChance: number;
}

export interface PlayerState {
  characterId: CharacterId;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  pitch: number;
  radius: number;
  height: number;
  grounded: boolean;
  coyoteTimer: number;
  jumpBufferTimer: number;
  jumpsRemaining: number;
  isSliding: boolean;
  slideTimer: number;
  slideDir: Vec2;
  /** Horizontal speed in m/s used by speed-to-damage passives and HUD. */
  horizontalSpeed: number;
  /** True while plummeting from a high jump for slam damage detection. */
  airbornePeakY: number;
  hp: number;
  maxHp: number;
  invulnTimer: number;
  hurtFlashTimer: number;
  level: number;
  xp: number;
  xpToNext: number;
  pendingLevelUps: number;
  silver: number;
  gold: number;
  rerolls: number;
  skips: number;
  banishes: number;
  weapons: WeaponSlot[];
  tomes: TomeSlot[];
  relics: Partial<Record<RelicId, number>>;
  banishedWeapons: WeaponId[];
  banishedTomes: TomeId[];
  banishedRelics: RelicId[];
  shrineBonuses: ShrineBonusTotals;
  /** Distance accumulator for Flamewalker trail drops. */
  trailDistance: number;
  /** Active hitflash/attack swing timers for animation. */
  attackSwingTimer: number;
  slamCooldown: number;
  shieldPulseTimer: number;
  /** Effective speed ratio bonus computed each frame. */
  speedDamageBonus: number;
  magnetBurstTimer: number;
  sealedWeaponsTimer: number;
  chronoChargesUsed: number;
  alive: boolean;
}

export interface EnemyEntity {
  id: number;
  archetype: EnemyArchetype;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  radius: number;
  height: number;
  hp: number;
  maxHp: number;
  damage: number;
  speed: number;
  isElite: boolean;
  scale: number;
  flying: boolean;
  hoverHeight: number;
  hitFlashTimer: number;
  knockbackTimer: number;
  attackCooldown: number;
  animPhase: number;
  statusBurnTimer: number;
  statusBurnDps: number;
  statusSlowTimer: number;
  xpValue: number;
  xpDropKind: PickupKind;
  silverValue: number;
  scoreValue: number;
  alive: boolean;
}

export type TelegraphShape = 'ring' | 'line' | 'circle';

export interface BossAttackTelegraph {
  id: number;
  kind: BossAttackKind;
  shape: TelegraphShape;
  pos: Vec3;
  targetPos: Vec3;
  radius: number;
  width: number;
  length: number;
  elapsed: number;
  duration: number;
  damage: number;
  resolved: boolean;
}

export interface BossState {
  id: BossId;
  entityId: number;
  name: string;
  title: string;
  pos: Vec3;
  vel: Vec3;
  yaw: number;
  radius: number;
  height: number;
  hp: number;
  maxHp: number;
  damage: number;
  speed: number;
  phase: 1 | 2;
  attackCooldown: number;
  chargeTimer: number;
  chargeDir: Vec2;
  activeTelegraphs: BossAttackTelegraph[];
  hitFlashTimer: number;
  animPhase: number;
  alive: boolean;
}

export type ProjectileKind =
  | 'fireball'
  | 'boomerang'
  | 'enemy_orb'
  | 'boss_orb'
  | 'slash_wave'
  | 'chain_bolt'
  | 'bullet'
  | 'gravity_orb';

export interface ProjectileEntity {
  id: number;
  kind: ProjectileKind;
  weaponId: WeaponId | null;
  fromPlayer: boolean;
  pos: Vec3;
  vel: Vec3;
  radius: number;
  damage: number;
  critChance: number;
  critMult: number;
  knockback: number;
  pierceRemaining: number;
  hitIds: number[];
  lifetime: number;
  maxLifetime: number;
  returning: boolean;
  homing: boolean;
  color: number;
  spinAngle: number;
  alive: boolean;
}

export type HazardKind = 'flame_trail' | 'frost_trail' | 'holy_pool' | 'sand_pillar' | 'shock_ring';

export interface HazardZone {
  id: number;
  kind: HazardKind;
  fromPlayer: boolean;
  weaponId: WeaponId | null;
  pos: Vec3;
  radius: number;
  damage: number;
  tickInterval: number;
  tickTimer: number;
  lifetime: number;
  maxLifetime: number;
  color: number;
  alive: boolean;
}

export interface PickupEntity {
  id: number;
  kind: PickupKind;
  pos: Vec3;
  vel: Vec3;
  value: number;
  magnetized: boolean;
  lifetime: number;
  bobPhase: number;
  alive: boolean;
}

export interface InteractableEntity {
  id: number;
  kind: InteractableKind;
  pos: Vec3;
  radius: number;
  shrineType?: ShrineType;
  cost: number;
  used: boolean;
  /** Progress 0..1 while player stays inside shrine charge zone. */
  chargeProgress: number;
  chargeDuration: number;
  /** Optional boss portal activation state. */
  active: boolean;
  pulsePhase: number;
  chargesRemaining?: number;
  maxCharges?: number;
  shopOffers?: MerchantOffer[];
  moaiOptions?: MoaiOption[];
}

// ---------------------------------------------------------------------------
// Drafts, Boons & Rewards
// ---------------------------------------------------------------------------

export type DraftCategory = 'weapon' | 'tome';

export interface DraftOption {
  id: string;
  category: DraftCategory;
  itemId: WeaponId | TomeId;
  name: string;
  shortIcon: string;
  color: number;
  rarity: Rarity;
  isNew: boolean;
  currentLevel: number;
  nextLevel: number;
  description: string;
  statSummary: string;
}

export interface ShrineBoon {
  id: string;
  shrineType: ShrineType;
  name: string;
  rarity: Rarity;
  description: string;
  modifiers: StatModifiers;
  healPct?: number;
  instantSilver?: number;
  instantGold?: number;
  triggerMagnetBurst?: boolean;
  curseDifficultyAdd?: number;
}

export interface ChestReward {
  relicId: RelicId;
  name: string;
  shortIcon: string;
  color: number;
  rarity: Rarity;
  stacksAfter: number;
  description: string;
  silverBonus: number;
}

export interface MerchantOffer {
  id: string;
  relicId: RelicId;
  name: string;
  shortIcon: string;
  color: number;
  rarity: Rarity;
  description: string;
  priceGold: number;
  sold: boolean;
  stacksOwned: number;
}

export interface MoaiOption {
  id: string;
  relicId: RelicId;
  name: string;
  shortIcon: string;
  color: number;
  rarity: Rarity;
  description: string;
  stacksOwned: number;
}

export interface MicrowaveOwnedRelic {
  relicId: RelicId;
  name: string;
  shortIcon: string;
  color: number;
  rarity: Rarity;
  stacks: number;
  description: string;
}

export interface MicrowaveState {
  entityId: number;
  usesRemaining: number;
  maxUses: number;
  sacrificeCostGold: number;
  overclockCostGold: number;
  ownedRelics: MicrowaveOwnedRelic[];
}

// ---------------------------------------------------------------------------
// Run Statistics, Persistence & Settings
// ---------------------------------------------------------------------------

export interface RunStats {
  stageIndex: number;
  biomeId: BiomeId;
  characterId: CharacterId;
  tier: TierLevel;
  challengeId: ChallengeId | null;
  timeElapsed: number;
  stageTimeElapsed: number;
  kills: number;
  elitesKilled: number;
  bossesKilled: number;
  damageDealt: number;
  damageTaken: number;
  potsBroken: number;
  chestsOpened: number;
  shrinesActivated: number;
  silverEarned: number;
  goldEarned: number;
  goldSpent: number;
  microwavesUsed: number;
  moaisConsulted: number;
  banishesUsed: number;
  skipsUsed: number;
  maxCombo: number;
  maxSpeed: number;
  peakLevel: number;
  bossSummoned: boolean;
  bossDefeated: boolean;
  portalReady: boolean;
  finalSwarmActive: boolean;
  difficultyMult: number;
  curseLevel: number;
  score: number;
}

export interface WeaponBreakdownEntry {
  weaponId: WeaponId;
  name: string;
  shortIcon: string;
  color: number;
  level: number;
  damageDealt: number;
  dps: number;
  sharePct: number;
}

export interface BestRunRecord {
  id: string;
  timestamp: number;
  characterId: CharacterId;
  biomeId: BiomeId;
  tier?: TierLevel;
  challengeId?: ChallengeId | null;
  stageReached: number;
  victory: boolean;
  timeSurvived: number;
  level: number;
  kills: number;
  silverEarned: number;
  damageDealt: number;
  score: number;
}

export interface GameSettings {
  mouseSensitivity: number;
  sfxVolume: number;
  musicVolume: number;
  retroPixelMode: boolean;
  wheelJump: boolean;
}

export interface SaveData {
  version: number;
  silver: number;
  unlockedCharacters: CharacterId[];
  metaUpgrades: Record<MetaUpgradeId, number>;
  bestRuns: BestRunRecord[];
  settings: GameSettings;
  totalRuns: number;
  totalKills: number;
  lifetimeStats: LifetimeStats;
  completedQuests: QuestId[];
  claimedQuests: QuestId[];
  completedChallenges: ChallengeId[];
  clearedMapTiers: string[];
  selectedBiomeId: BiomeId;
  selectedTier: TierLevel;
  selectedChallengeId: ChallengeId | null;
}

// ---------------------------------------------------------------------------
// Input & Frame Events
// ---------------------------------------------------------------------------

export interface InputState {
  /** +1 forward (W/Up), -1 backward (S/Down). */
  moveForward: number;
  /** +1 right (D/Right), -1 left (A/Left). */
  moveRight: number;
  /** Accumulated horizontal look delta scaled by mouseSensitivity. */
  lookDeltaX: number;
  /** Accumulated vertical look delta scaled by mouseSensitivity. */
  lookDeltaY: number;
  jumpHeld: boolean;
  /** One-shot edge flag for jump (Space or optional Mouse Wheel). */
  jumpPressed: boolean;
  slideHeld: boolean;
  /** One-shot edge flag for slide start. */
  slidePressed: boolean;
  /** One-shot edge flag for interact (E). */
  interactPressed: boolean;
  /** One-shot edge flag for pause toggle (Esc / P). */
  pausePressed: boolean;
  /** One-shot edge flag for mute toggle (M). */
  mutePressed: boolean;
  /** One-shot edge flag for draft reroll (R). */
  rerollPressed: boolean;
  /** One-shot edge flag for draft skip (X). */
  skipPressed: boolean;
  /** One-shot edge flag for draft banish (B). */
  banishPressed: boolean;
  /** One-shot draft card pick via keys 1, 2, 3 (0-indexed). */
  draftChoice: 0 | 1 | 2 | null;
  isPointerLocked: boolean;
  isRightDragging: boolean;
}

export type VfxEventKind =
  | 'shockwave'
  | 'slash'
  | 'lightning'
  | 'dust'
  | 'shatter'
  | 'fire_burst'
  | 'heal'
  | 'telegraph_ring'
  | 'telegraph_beam'
  | 'portal_pulse'
  | 'hit_spark'
  | 'level_up'
  | 'magnet_wave'
  | 'coin_burst'
  | 'slam_ring';

export interface VfxEvent {
  kind: VfxEventKind;
  pos: Vec3;
  targetPos?: Vec3;
  dir?: Vec3;
  radius?: number;
  length?: number;
  width?: number;
  color: number;
  duration?: number;
  intensity?: number;
  count?: number;
}

export interface DamagePopupEvent {
  pos: Vec3;
  amount: number;
  isCrit: boolean;
  isHeal?: boolean;
  isPlayerDamage?: boolean;
  label?: string;
  color?: number;
}

export type AudioEventKind =
  | 'bonk'
  | 'slash'
  | 'fire_cast'
  | 'boomerang'
  | 'lightning'
  | 'aura_pulse'
  | 'hit_enemy'
  | 'crit_hit'
  | 'enemy_die'
  | 'player_hurt'
  | 'jump'
  | 'slide'
  | 'slam'
  | 'pickup_xp'
  | 'pickup_silver'
  | 'pickup_gold'
  | 'pickup_health'
  | 'pot_break'
  | 'level_up'
  | 'chest_open'
  | 'shrine_activate'
  | 'microwave_cook'
  | 'merchant_buy'
  | 'moai_speak'
  | 'draft_banish'
  | 'draft_skip'
  | 'boss_spawn'
  | 'boss_slam'
  | 'boss_die'
  | 'portal_open'
  | 'stage_clear'
  | 'game_over'
  | 'ui_click'
  | 'ui_reroll'
  | 'ui_deny';

export interface AudioEvent {
  kind: AudioEventKind;
  pitch?: number;
  volume?: number;
}

export interface FrameEvents {
  vfx: VfxEvent[];
  popups: DamagePopupEvent[];
  audio: AudioEvent[];
  cameraShake: number;
  hitstop: number;
  openChest: boolean;
  openShrine: ShrineType | null;
  openMicrowaveId: number | null;
  openMerchantId: number | null;
  openMoaiId: number | null;
  summonBoss: BossId | null;
  playerHurt: boolean;
  stageCleared: boolean;
  gameOver: boolean;
  levelUpTriggered: boolean;
  killCountDelta: number;
}

export function createEmptyFrameEvents(): FrameEvents {
  return {
    vfx: [],
    popups: [],
    audio: [],
    cameraShake: 0,
    hitstop: 0,
    openChest: false,
    openShrine: null,
    openMicrowaveId: null,
    openMerchantId: null,
    openMoaiId: null,
    summonBoss: null,
    playerHurt: false,
    stageCleared: false,
    gameOver: false,
    levelUpTriggered: false,
    killCountDelta: 0,
  };
}
