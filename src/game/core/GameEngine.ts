import { SoundManager } from '../audio/SoundManager';
import { BIOME_MAP, BIOME_ORDER } from '../data/biomes';
import { CHALLENGE_MAP } from '../data/challenges';
import { CHARACTER_MAP } from '../data/characters';
import { ENEMY_MAP } from '../data/enemies';
import { computeQuestMilestoneBonuses, QUEST_MAP } from '../data/quests';
import { RELIC_MAP } from '../data/relics';
import { TIER_MAP } from '../data/tiers';
import { computeWeaponStats } from '../data/weapons';
import { PlayerController, type PlayerStepResult } from '../physics/PlayerController';
import { FallbackRenderer } from '../render/FallbackRenderer';
import type { GameRenderer } from '../render/GameRenderer';
import { ThreeRenderer } from '../render/ThreeRenderer';
import {
  applyChestReward,
  applyDraftOption,
  applyMicrowaveDuplicate,
  applyShrineBoon,
  banishDraftOption,
  banishRelic,
  buildMicrowaveState,
  generateLevelUpOptions,
  generateMerchantOffers,
  generateMoaiOptions,
  generateShrineBoons,
  MAX_TOME_SLOTS,
  rollChestReward,
  skipDraft,
  xpForLevel,
} from '../systems/DraftSystem';
import { EnemySystem, type EnemyKillInfo, type EnemyRunModifiers } from '../systems/EnemySystem';
import { PickupSystem } from '../systems/PickupSystem';
import {
  buildWeaponBreakdown,
  computeEffectiveStats,
  createEmptyShrineBonuses,
} from '../systems/StatsCalculator';
import { WeaponSystem } from '../systems/WeaponSystem';
import {
  createEmptyFrameEvents,
  type BiomeConfig,
  type BiomeId,
  type ChallengeId,
  type CharacterId,
  type ChestReward,
  type DraftOption,
  type EffectiveStats,
  type FrameEvents,
  type GamePhase,
  type GameSettings,
  type HazardZone,
  type InteractableEntity,
  type MerchantOffer,
  type MetaUpgradeId,
  type PlayerState,
  type ProjectileEntity,
  type QuestId,
  type RelicId,
  type RunStats,
  type SaveData,
  type ShrineBoon,
  type ShrineType,
  type TierLevel,
  type Vec3,
} from '../types';
import {
  HudCanvas,
  type HudMinimapBoss,
  type HudMinimapEnemy,
  type HudMinimapInteractable,
} from '../ui/HudCanvas';
import { MenuController, type HudUpdateData, type PauseSnapshot } from '../ui/MenuController';
import { getChestGoldCost, Interactables } from '../world/Interactables';
import { Terrain } from '../world/Terrain';
import { InputManager } from './InputManager';
import { RNG } from './RNG';
import { SaveSystem } from './SaveSystem';

const FIXED_DT = 1 / 60;
const MAX_FRAME_DT = 0.05;
const MAX_SIM_STEPS_PER_FRAME = 4;
const BOSS_VICTORY_DELAY = 0.85;
const MENU_SHOWCASE_SEED = 1337;
const MENU_SHOWCASE_PITCH = -0.1;
const MERCHANT_REFRESH_COST = 25;

function createEmptyRunStats(
  characterId: CharacterId,
  biome: BiomeConfig,
  stageIndex: number,
  tier: TierLevel,
  challengeId: ChallengeId | null,
): RunStats {
  return {
    stageIndex,
    biomeId: biome.id,
    characterId,
    tier,
    challengeId,
    timeElapsed: 0,
    stageTimeElapsed: 0,
    kills: 0,
    elitesKilled: 0,
    bossesKilled: 0,
    damageDealt: 0,
    damageTaken: 0,
    potsBroken: 0,
    chestsOpened: 0,
    shrinesActivated: 0,
    silverEarned: 0,
    goldEarned: 0,
    goldSpent: 0,
    microwavesUsed: 0,
    moaisConsulted: 0,
    banishesUsed: 0,
    skipsUsed: 0,
    maxCombo: 0,
    maxSpeed: 0,
    peakLevel: 1,
    bossSummoned: false,
    bossDefeated: false,
    portalReady: false,
    finalSwarmActive: false,
    difficultyMult: 1,
    curseLevel: 0,
    score: 0,
  };
}

/**
 * Top-level game engine coordinating fixed-timestep simulation, 3D Three.js rendering,
 * 2D HUD canvas projection, DOM menu/modal orchestration, Web Audio synthesis,
 * input management, and localStorage persistence.
 */
export class GameEngine {
  private webglCanvas: HTMLCanvasElement;
  private readonly hudCanvasEl: HTMLCanvasElement;
  private readonly uiRoot: HTMLElement;

  private readonly saveSystem: SaveSystem;
  private inputManager: InputManager;
  private readonly soundManager: SoundManager;
  private renderer: GameRenderer;
  private usingFallbackRenderer = false;
  private readonly hudCanvas: HudCanvas;
  private readonly menu: MenuController;

  private readonly playerController = new PlayerController(0);
  private readonly interactables = new Interactables();
  private readonly weaponSystem = new WeaponSystem();
  private readonly enemySystem = new EnemySystem();
  private readonly pickupSystem = new PickupSystem();

  private phase: GamePhase = 'MENU';
  private saveData: SaveData;
  private selectedCharId: CharacterId = 'sir_bonk';
  private selectedBiomeId: BiomeId = 'highlands';
  private selectedTier: TierLevel = 1;
  private selectedChallengeId: ChallengeId | null = null;
  private activeTier: TierLevel = 1;
  private activeChallengeId: ChallengeId | null = null;

  private rng = new RNG(MENU_SHOWCASE_SEED);
  private runSeed = MENU_SHOWCASE_SEED;
  private stageIndex = 0;
  private isEndless = false;
  private currentBiome: BiomeConfig = BIOME_MAP.highlands;
  private terrain: Terrain;
  private player: PlayerState;
  private effectiveStats: EffectiveStats;
  private runStats: RunStats;

  // Active modal state
  private activeDraftOptions: DraftOption[] = [];
  private activeShrineBoons: ShrineBoon[] = [];
  private activeChestReward: ChestReward | null = null;
  private activeMicrowaveId: number | null = null;
  private activeMerchantId: number | null = null;
  private activeMoaiId: number | null = null;
  private pendingBonusChest = false;
  private bossVictoryDelay = 0;
  private runRecorded = false;
  private runClearedFinalStage = false;
  private lavaFeedbackTimer = 0;
  private readonly consultedMoaiIds = new Set<number>();

  // Timing & loop state
  private rafId: number | null = null;
  private lastFrameMs = 0;
  private accumulator = 0;
  private animTime = 0;
  private hitstopTimer = 0;
  private highestBhopChain = 0;
  private menuHeroYawOffset = 0;
  private menuHeroYawVel = 0;
  private menuPanelOpen = false;
  private menuEmotePulse = 0;
  private destroyed = false;

  // Reusable zero-GC render sync buffers
  private readonly combinedProjectiles: ProjectileEntity[] = [];
  private readonly combinedHazards: HazardZone[] = [];
  private readonly hudEnemies: HudMinimapEnemy[] = [];
  private readonly hudInteractables: HudMinimapInteractable[] = [];
  private readonly hudBoss: HudMinimapBoss = { x: 0, y: 0, z: 0, alive: false };
  private readonly boundProjectToScreen: (
    worldPos: Vec3,
    out: { x: number; y: number; visible: boolean },
  ) => void;

  constructor() {
    const webgl = document.getElementById('webgl-canvas') as HTMLCanvasElement | null;
    const hud = document.getElementById('hud-canvas') as HTMLCanvasElement | null;
    const ui = document.getElementById('ui-root') as HTMLElement | null;

    if (!webgl || !hud || !ui) {
      throw new Error('GameEngine: required DOM elements (#webgl-canvas, #hud-canvas, #ui-root) not found');
    }

    this.webglCanvas = webgl;
    this.hudCanvasEl = hud;
    this.uiRoot = ui;

    this.saveSystem = new SaveSystem();
    this.saveData = this.saveSystem.getData();
    this.selectedCharId = this.saveData.unlockedCharacters.includes('sir_bonk')
      ? 'sir_bonk'
      : (this.saveData.unlockedCharacters[0] ?? 'sir_bonk');
    this.selectedBiomeId = BIOME_MAP[this.saveData.selectedBiomeId]
      ? this.saveData.selectedBiomeId
      : 'highlands';
    this.selectedTier = this.saveData.selectedTier ?? 1;
    this.selectedChallengeId = this.saveData.selectedChallengeId ?? null;
    this.activeTier = this.selectedTier;
    this.activeChallengeId = this.selectedChallengeId;

    // Create renderer BEFORE InputManager so pointer-lock/drag listeners bind to the active canvas.
    // Falls back seamlessly to 3D Canvas2D when WebGL2 is unavailable (e.g. Brave Shields / no GPU).
    try {
      this.renderer = new ThreeRenderer(this.webglCanvas);
    } catch (err) {
      console.warn('[Mega Bonk] WebGL2 unavailable, falling back to 3D Canvas2D renderer:', err);
      this.webglCanvas = this.replaceWebglCanvas();
      this.renderer = new FallbackRenderer(this.webglCanvas);
      this.usingFallbackRenderer = true;
    }
    this.renderer.setRetroPixelMode(this.saveData.settings.retroPixelMode);

    this.inputManager = new InputManager(this.webglCanvas, {
      mouseSensitivity: this.saveData.settings.mouseSensitivity,
      wheelJump: this.saveData.settings.wheelJump,
    });

    this.soundManager = new SoundManager(
      this.saveData.settings.sfxVolume,
      this.saveData.settings.musicVolume,
    );

    this.hudCanvas = new HudCanvas(this.hudCanvasEl);
    this.boundProjectToScreen = (worldPos, out) => {
      this.renderer.projectToScreen(worldPos, out);
    };

    this.menu = new MenuController(this.uiRoot, {
      onPlay: (charId) => {
        this.soundManager.unlock();
        this.soundManager.playStartRun();
        this.renderer.setMenuShowcase(null);
        this.startRun(charId);
      },
      onSelectCharacter: (charId) => {
        this.soundManager.unlock();
        this.handleSelectCharacter(charId);
      },
      onUnlockCharacter: (charId) => {
        this.soundManager.unlock();
        this.handleUnlockCharacter(charId);
      },
      onSelectRunConfig: (biomeId, tier, challengeId) => {
        this.soundManager.unlock();
        this.soundManager.playClick();
        this.handleSelectRunConfig(biomeId, tier, challengeId);
      },
      onUiHover: () => {
        this.soundManager.playHover();
      },
      onMenuTabChange: (_tab, isOpen) => {
        if (this.phase !== 'MENU') return;
        this.menuPanelOpen = isOpen;
        if (isOpen) {
          this.soundManager.playPanelOpen();
        } else {
          this.soundManager.playPanelClose();
        }
        this.pushMenuShowcaseState();
      },
      onMenuHeroSpin: (deltaYaw) => {
        if (this.phase !== 'MENU') return;
        this.menuHeroYawOffset += deltaYaw;
        this.menuHeroYawVel = Math.max(-8, Math.min(8, deltaYaw * 18));
        this.pushMenuShowcaseState();
      },
      onMenuHeroEmote: () => {
        if (this.phase !== 'MENU') return;
        this.soundManager.unlock();
        this.triggerMenuHeroFlourish(false);
      },
      onClaimQuest: (questId) => {
        this.soundManager.unlock();
        this.handleClaimQuest(questId);
      },
      onClaimAllQuests: () => {
        this.soundManager.unlock();
        this.handleClaimAllQuests();
      },
      onBuyMetaUpgrade: (id) => {
        this.soundManager.unlock();
        this.handleBuyMetaUpgrade(id);
      },
      onResetMetaUpgrades: () => {
        this.soundManager.unlock();
        this.handleResetMetaUpgrades();
      },
      onUpdateSettings: (partial) => {
        this.handleUpdateSettings(partial);
      },
      onPickDraft: (index) => {
        this.soundManager.playClick();
        this.handlePickDraft(index);
      },
      onRerollDraft: () => {
        this.handleRerollDraft();
      },
      onSkipDraft: () => {
        this.handleSkipDraft();
      },
      onBanishDraft: (index) => {
        this.handleBanishDraft(index);
      },
      onPickShrineBoon: (boon) => {
        this.soundManager.playClick();
        this.handlePickShrineBoon(boon);
      },
      onCloseChest: () => {
        this.soundManager.playClick();
        this.handleCloseChest();
      },
      onMicrowaveCook: (targetRelicId, sacrificeRelicId) => {
        this.handleMicrowaveCook(targetRelicId, sacrificeRelicId);
      },
      onCloseMicrowave: () => {
        this.handleCloseMicrowave();
      },
      onBuyMerchantOffer: (offerId) => {
        this.handleBuyMerchantOffer(offerId);
      },
      onRefreshMerchant: () => {
        this.handleRefreshMerchant();
      },
      onCloseMerchant: () => {
        this.handleCloseMerchant();
      },
      onPickMoai: (index) => {
        this.handlePickMoai(index);
      },
      onSkipMoai: () => {
        this.handleSkipMoai();
      },
      onBanishMoai: (index) => {
        this.handleBanishMoai(index);
      },
      onResume: () => {
        this.soundManager.playClick();
        this.resumePlaying(true);
      },
      onRestart: () => {
        this.soundManager.unlock();
        this.soundManager.playClick();
        this.bankStageClearIfNeeded();
        this.startRun(this.selectedCharId);
      },
      onQuitToMenu: () => {
        this.soundManager.playClick();
        this.bankStageClearIfNeeded();
        this.returnToMenu();
      },
      onProceedStage: () => {
        this.soundManager.playClick();
        this.proceedToNextStage();
      },
      onEnterEndless: () => {
        this.soundManager.playClick();
        this.enterEndlessMode();
      },
      onRequestPointerLock: () => {
        this.soundManager.unlock();
        if (this.phase === 'PLAYING') {
          this.inputManager.setPointerLockEnabled(true);
          this.inputManager.requestPointerLock();
        }
      },
      onToggleMute: () => {
        this.toggleMute();
      },
    });

    // Boot initial live 3D showcase matching the player's persisted Stage selection
    const initialStageIndex = Math.max(0, BIOME_ORDER.indexOf(this.selectedBiomeId));
    this.stageIndex = initialStageIndex;
    this.currentBiome = BIOME_MAP[this.selectedBiomeId] ?? BIOME_MAP.highlands;
    this.terrain = new Terrain(this.currentBiome, MENU_SHOWCASE_SEED);
    this.player = this.createInitialPlayer(this.selectedCharId);
    this.effectiveStats = this.recomputeStats(0);
    this.runStats = createEmptyRunStats(
      this.selectedCharId,
      this.currentBiome,
      initialStageIndex,
      this.activeTier,
      this.activeChallengeId,
    );

    try {
      this.setupMenuShowcase();
      this.renderer.updatePlayer(this.player, 0, 0);
      this.renderer.updateInteractables(this.interactables.getEntities(), 0);
      this.renderer.updateCamera(this.player, this.terrain, 0);
      this.renderer.render();
    } catch (err) {
      if (this.usingFallbackRenderer) {
        throw err;
      }
      console.warn('[Mega Bonk] WebGL2 failed during initial render, switching to 3D Canvas2D fallback:', err);
      this.switchToFallbackRenderer();
      this.setupMenuShowcase();
    }

    this.menu.updateSaveData(this.saveData, this.selectedCharId);
    this.setPhase('MENU', false);
    this.soundManager.startMenuMusic();
    this.syncHud();
    if (this.usingFallbackRenderer) {
      this.menu.showToast('3D Canvas Fallback Mode — WebGL2 disabled in browser', 'info');
    }
  }

  private replaceWebglCanvas(): HTMLCanvasElement {
    const fresh = document.createElement('canvas');
    fresh.id = 'webgl-canvas';
    fresh.className = this.webglCanvas.className;
    const parent = this.webglCanvas.parentElement;
    if (parent) {
      parent.replaceChild(fresh, this.webglCanvas);
    }
    return fresh;
  }

  private switchToFallbackRenderer(): void {
    try {
      this.renderer.dispose();
    } catch {
      // Ignore disposal errors from partially initialized WebGL renderer
    }
    this.inputManager.exitPointerLock();
    this.inputManager.destroy();
    this.webglCanvas = this.replaceWebglCanvas();
    this.renderer = new FallbackRenderer(this.webglCanvas);
    this.renderer.setRetroPixelMode(this.saveData.settings.retroPixelMode);
    this.usingFallbackRenderer = true;
    this.inputManager = new InputManager(this.webglCanvas, {
      mouseSensitivity: this.saveData.settings.mouseSensitivity,
      wheelJump: this.saveData.settings.wheelJump,
    });
  }

  /** Starts the main requestAnimationFrame game loop. */
  start(): void {
    if (this.destroyed || this.rafId !== null) return;
    this.lastFrameMs = performance.now();
    const tick = (nowMs: number) => {
      if (this.destroyed) return;
      this.rafId = window.requestAnimationFrame(tick);
      this.onAnimationFrame(nowMs);
    };
    this.rafId = window.requestAnimationFrame(tick);
  }

  /** Resizes both the 3D WebGL renderer and 2D HUD canvas. */
  resize(): void {
    if (this.destroyed) return;
    this.renderer.resize();
    this.hudCanvas.resize();
  }

  /** Cleanly disposes all WebGL resources, audio nodes, timers, and DOM listeners. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.inputManager.exitPointerLock();
    this.inputManager.destroy();
    this.soundManager.dispose();
    this.hudCanvas.destroy();
    this.menu.destroy();
    this.renderer.dispose();
  }

  // ---------------------------------------------------------------------------
  // Lifecycle & Phase Transitions
  // ---------------------------------------------------------------------------

  private createInitialPlayer(characterId: CharacterId): PlayerState {
    const cfg = CHARACTER_MAP[characterId] ?? CHARACTER_MAP.sir_bonk;
    const milestones = computeQuestMilestoneBonuses(this.saveData.completedQuests.length);
    const baseRerolls =
      1 + (this.saveData.metaUpgrades.starting_rerolls ?? 0) + milestones.extraRerolls;
    const baseSkips = 3 + milestones.extraSkips;
    const baseBanishes = 3 + milestones.extraBanishes;
    const shrineBonuses = createEmptyShrineBonuses();
    const initialStats = computeEffectiveStats(
      cfg,
      this.saveData.metaUpgrades,
      [],
      {},
      0,
      shrineBonuses,
      this.getEffectiveStatsOptions(),
    );

    const spawnY = this.terrain ? this.terrain.sampleHeight(0, 0) : 0;

    return {
      characterId: cfg.id,
      pos: { x: 0, y: spawnY, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      yaw: 0,
      pitch: 0.34,
      radius: 0.65,
      height: 1.85,
      grounded: true,
      coyoteTimer: 0.12,
      jumpBufferTimer: 0,
      jumpsRemaining: 1 + initialStats.extraJumps,
      isSliding: false,
      slideTimer: 0,
      slideDir: { x: 0, y: -1 },
      horizontalSpeed: 0,
      airbornePeakY: spawnY,
      hp: initialStats.maxHp,
      maxHp: initialStats.maxHp,
      invulnTimer: 0,
      hurtFlashTimer: 0,
      level: 1,
      xp: 0,
      xpToNext: xpForLevel(1),
      pendingLevelUps: 0,
      silver: 0,
      gold: 0,
      rerolls: baseRerolls,
      skips: baseSkips,
      banishes: baseBanishes,
      weapons: [
        {
          id: cfg.startingWeapon,
          level: 1,
          cooldownTimer: 0.25,
          rarityBonus: 1.0,
          orbitPhase: 0,
          damageDealt: 0,
        },
      ],
      tomes: [],
      relics: {},
      banishedWeapons: [],
      banishedTomes: [],
      banishedRelics: [],
      shrineBonuses,
      trailDistance: 0,
      attackSwingTimer: 0,
      slamCooldown: 0,
      shieldPulseTimer: 0,
      speedDamageBonus: 0,
      magnetBurstTimer: 0,
      sealedWeaponsTimer: 0,
      chronoChargesUsed: 0,
      alive: true,
    };
  }

  private pushMenuShowcaseState(): void {
    this.renderer.setMenuShowcase({
      heroYawOffset: this.menuHeroYawOffset,
      panelOpen: this.menuPanelOpen,
      emotePulse: this.menuEmotePulse,
    });
  }

  private triggerMenuHeroFlourish(celebratory: boolean): void {
    this.player.attackSwingTimer = 0.44;
    this.menuEmotePulse = 1.0;
    if (celebratory) {
      this.menuHeroYawOffset = 0;
      this.menuHeroYawVel = 0;
    }
    this.soundManager.playHeroSwitch();
    const heroColor = CHARACTER_MAP[this.player.characterId]?.visual.primaryColor ?? 0xffd95e;
    this.renderer.getVfxSystem().spawnEvents([
      {
        kind: 'portal_pulse',
        pos: { x: this.player.pos.x, y: this.player.pos.y + 0.15, z: this.player.pos.z },
        color: celebratory ? 0xffd95e : heroColor,
        radius: celebratory ? 2.8 : 2.2,
        duration: 0.45,
      },
      celebratory
        ? {
            kind: 'coin_burst',
            pos: { x: this.player.pos.x, y: this.player.pos.y + 1.05, z: this.player.pos.z },
            color: 0xffd95e,
            radius: 1.9,
            count: 10,
            duration: 0.45,
          }
        : {
            kind: 'hit_spark',
            pos: { x: this.player.pos.x, y: this.player.pos.y + 1.15, z: this.player.pos.z },
            color: heroColor,
            radius: 1.6,
            count: 8,
            duration: 0.38,
          },
    ]);
    this.pushMenuShowcaseState();
  }

  private setupMenuShowcase(resetPanelOpen = true): void {
    this.currentBiome = BIOME_MAP[this.selectedBiomeId] ?? BIOME_MAP.highlands;
    this.stageIndex = Math.max(0, BIOME_ORDER.indexOf(this.currentBiome.id));
    this.activeTier = this.selectedTier;
    this.activeChallengeId = this.selectedChallengeId;
    this.menuHeroYawOffset = 0;
    this.menuHeroYawVel = 0;
    if (resetPanelOpen) {
      this.menuPanelOpen = false;
    }
    this.menuEmotePulse = 0;
    this.rng = new RNG(MENU_SHOWCASE_SEED);
    this.terrain = new Terrain(this.currentBiome, MENU_SHOWCASE_SEED);
    this.interactables.generate(this.terrain, this.rng);
    this.weaponSystem.reset();
    this.enemySystem.reset();
    this.pickupSystem.reset();
    this.playerController.reset(0);
    this.hudCanvas.clear();

    this.player = this.createInitialPlayer(this.selectedCharId);
    this.player.pos.y = this.terrain.sampleHeight(0, 0);
    this.player.pitch = MENU_SHOWCASE_PITCH;
    this.effectiveStats = this.recomputeStats(0);

    this.renderer.loadStage(
      this.terrain,
      this.currentBiome,
      MENU_SHOWCASE_SEED,
      this.interactables.getEntities(),
    );
    this.renderer.setCharacter(this.selectedCharId);
    this.pushMenuShowcaseState();
    this.renderer.getVfxSystem().updateHolyAura(this.player.pos, 0, false, 0);
  }

  private setPhase(nextPhase: GamePhase, requestLock = false): void {
    const prevPhase = this.phase;
    this.phase = nextPhase;
    const isPlaying = nextPhase === 'PLAYING';
    this.inputManager.setPointerLockEnabled(isPlaying);
    if (isPlaying) {
      if (prevPhase !== 'PLAYING') {
        // Flush stale modal key edges (e.g. Space/Enter/1/2/3) before resuming simulation
        this.inputManager.consumeFrameInput();
      }
      if (requestLock) {
        this.inputManager.requestPointerLock();
      }
    } else {
      this.inputManager.exitPointerLock();
    }
    if (nextPhase === 'PAUSED') {
      const activeChallengeCfg = this.getActiveChallengeConfig();
      const snapshot: PauseSnapshot = {
        characterId: this.player.characterId,
        stageName: this.currentBiome.name,
        stageIndex: this.stageIndex,
        tier: this.activeTier,
        challengeTag: activeChallengeCfg ? activeChallengeCfg.shortTag : null,
        isEndless: this.isEndless,
        timeElapsed: this.runStats.timeElapsed,
        level: this.player.level,
        kills: this.runStats.kills,
        gold: Math.round(this.player.gold),
        silver: Math.round(this.player.silver),
        weapons: this.player.weapons,
        tomes: this.player.tomes,
        relics: this.player.relics,
        breakdown: buildWeaponBreakdown(this.player.weapons, this.runStats.timeElapsed),
      };
      this.menu.setPauseSnapshot(snapshot);
    }
    this.menu.setPhase(nextPhase);
  }

  private startRun(characterId: CharacterId): void {
    const exitingMenu = this.phase === 'MENU';
    this.menuHeroYawVel = 0;
    this.menuPanelOpen = false;
    this.menuEmotePulse = 0;
    this.renderer.setMenuShowcase(null);

    this.selectedCharId = this.saveData.unlockedCharacters.includes(characterId)
      ? characterId
      : this.selectedCharId;

    this.activeTier = this.selectedTier;
    this.activeChallengeId = this.selectedChallengeId;
    const startStageIndex = Math.max(0, BIOME_ORDER.indexOf(this.selectedBiomeId));

    this.runSeed = ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 2026;
    this.rng = new RNG(this.runSeed);
    this.stageIndex = startStageIndex;
    this.isEndless = false;
    this.runRecorded = false;
    this.runClearedFinalStage = false;
    this.bossVictoryDelay = 0;
    this.hitstopTimer = 0;
    this.lavaFeedbackTimer = 0;
    this.consultedMoaiIds.clear();
    this.accumulator = 0;
    this.highestBhopChain = 0;
    this.activeDraftOptions = [];
    this.activeShrineBoons = [];
    this.activeChestReward = null;
    this.activeMicrowaveId = null;
    this.activeMerchantId = null;
    this.activeMoaiId = null;
    this.pendingBonusChest = false;

    this.currentBiome = BIOME_MAP[BIOME_ORDER[startStageIndex]] ?? BIOME_MAP.highlands;
    this.terrain = new Terrain(this.currentBiome, this.runSeed);
    this.player = this.createInitialPlayer(this.selectedCharId);
    this.effectiveStats = this.recomputeStats(0);
    this.runStats = createEmptyRunStats(
      this.selectedCharId,
      this.currentBiome,
      startStageIndex,
      this.activeTier,
      this.activeChallengeId,
    );

    this.loadStageWorld(startStageIndex, this.runSeed, false, exitingMenu);
    this.soundManager.startMusic();
    this.setPhase('PLAYING', true);
    this.syncHud();
    const tierSuffix = this.activeTier > 1 ? ` • Tier ${this.activeTier}` : '';
    const chalCfg = this.getActiveChallengeConfig();
    const chalSuffix = chalCfg ? ` • ${chalCfg.shortTag}` : '';
    this.menu.showToast(
      `Stage ${startStageIndex + 1}: ${this.currentBiome.name}${tierSuffix}${chalSuffix} — Survive or summon the Boss early!`,
      'gold',
    );
  }

  private loadStageWorld(
    stageIdx: number,
    stageSeed: number,
    endlessMode: boolean,
    preserveCameraTransition = false,
  ): void {
    const biomeId = BIOME_ORDER[Math.min(stageIdx, BIOME_ORDER.length - 1)];
    this.currentBiome = BIOME_MAP[biomeId];
    this.stageIndex = stageIdx;
    this.isEndless = endlessMode;

    this.rng = new RNG(stageSeed);
    this.terrain = new Terrain(this.currentBiome, stageSeed);
    this.interactables.generate(this.terrain, this.rng);

    this.weaponSystem.reset();
    this.enemySystem.reset();
    this.pickupSystem.reset();
    this.playerController.reset(0);
    this.hudCanvas.clear();
    this.consultedMoaiIds.clear();

    const spawnY = this.terrain.sampleHeight(0, 0);
    this.player.pos.x = 0;
    this.player.pos.y = spawnY;
    this.player.pos.z = 0;
    this.player.vel.x = 0;
    this.player.vel.y = 0;
    this.player.vel.z = 0;
    this.player.yaw = 0;
    this.player.pitch = 0.34;
    this.player.grounded = true;
    this.player.isSliding = false;
    this.player.slideTimer = 0;
    this.player.horizontalSpeed = 0;
    this.player.airbornePeakY = spawnY;
    this.player.coyoteTimer = 0.12;
    this.player.jumpBufferTimer = 0;
    this.player.invulnTimer = 0.8;
    this.player.sealedWeaponsTimer = 0;
    this.player.chronoChargesUsed = 0;

    this.runStats.stageIndex = stageIdx;
    this.runStats.biomeId = this.currentBiome.id;
    this.runStats.stageTimeElapsed = 0;
    this.runStats.bossSummoned = false;
    this.runStats.bossDefeated = false;
    this.runStats.portalReady = false;
    this.runStats.finalSwarmActive = false;
    this.bossVictoryDelay = 0;
    this.hitstopTimer = 0;
    this.lavaFeedbackTimer = 0;
    this.activeMicrowaveId = null;
    this.activeMerchantId = null;
    this.activeMoaiId = null;

    this.renderer.loadStage(
      this.terrain,
      this.currentBiome,
      stageSeed,
      this.interactables.getEntities(),
    );
    this.renderer.setCharacter(this.player.characterId);
    this.renderer.updatePlayer(this.player, this.animTime, 0);
    if (!preserveCameraTransition) {
      this.renderer.updateCamera(this.player, this.terrain, 0);
    }
  }

  private proceedToNextStage(): void {
    const nextStageIdx = Math.min(BIOME_ORDER.length - 1, this.stageIndex + 1);
    const nextSeed = ((this.runSeed ^ ((nextStageIdx + 1) * 0x9e3779b9)) >>> 0) || 4040;

    // Preserve player weapons, tomes, relics, level, XP, and shrine bonuses; heal 40% max HP
    this.effectiveStats = this.recomputeStats(0);
    this.syncMaxHp(this.effectiveStats.maxHp);
    const healAmt = Math.round(this.player.maxHp * 0.4);
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + healAmt);

    this.loadStageWorld(nextStageIdx, nextSeed, false);
    this.setPhase('PLAYING', true);
    this.syncHud();
    this.menu.showToast(
      `Stage ${nextStageIdx + 1}: ${this.currentBiome.name} (+${healAmt} HP restored!)`,
      'success',
    );
  }

  private enterEndlessMode(): void {
    const endlessSeed = ((this.runSeed ^ 0x517cc1b7) >>> 0) || 8888;
    this.effectiveStats = this.recomputeStats(0);
    this.syncMaxHp(this.effectiveStats.maxHp);
    const healAmt = Math.round(this.player.maxHp * 0.4);
    this.player.hp = Math.min(this.player.maxHp, this.player.hp + healAmt);

    this.loadStageWorld(this.stageIndex, endlessSeed, true);
    this.setPhase('PLAYING', true);
    this.syncHud();
    this.menu.showToast('ENDLESS SWARM ENGAGED — Survive as long as you can!', 'danger');
  }

  private returnToMenu(): void {
    this.activeMicrowaveId = null;
    this.activeMerchantId = null;
    this.activeMoaiId = null;
    this.setupMenuShowcase();
    this.soundManager.startMenuMusic();
    this.saveData = this.saveSystem.getData();
    this.menu.updateSaveData(this.saveData, this.selectedCharId);
    this.setPhase('MENU', false);
    this.soundManager.startMenuMusic();
    this.syncHud();
  }

  private resumePlaying(requestLock: boolean): void {
    if (this.pendingBonusChest) {
      this.pendingBonusChest = false;
      this.openChestModal();
      return;
    }
    if (this.player.pendingLevelUps > 0 && this.player.alive) {
      this.openNextLevelUpDraft();
      return;
    }
    this.setPhase('PLAYING', requestLock);
    this.syncHud();
  }

  // ---------------------------------------------------------------------------
  // Menu, Shop & Settings Callbacks
  // ---------------------------------------------------------------------------

  private handleSelectCharacter(charId: CharacterId): void {
    if (!this.saveData.unlockedCharacters.includes(charId)) return;
    this.selectedCharId = charId;
    this.player.characterId = charId;
    this.renderer.setCharacter(charId);
    if (this.phase === 'MENU') {
      this.triggerMenuHeroFlourish(true);
    }
    this.menu.updateSaveData(this.saveData, this.selectedCharId);
  }

  private handleUnlockCharacter(charId: CharacterId): void {
    const res = this.saveSystem.unlockCharacter(charId);
    if (res.ok) {
      this.saveData = res.data;
      this.selectedCharId = charId;
      this.player.characterId = charId;
      this.renderer.setCharacter(charId);
      this.soundManager.playChestOpen();
      if (this.phase === 'MENU') {
        this.triggerMenuHeroFlourish(true);
      }
      this.menu.updateSaveData(this.saveData, this.selectedCharId);
      this.menu.showToast(`Unlocked ${CHARACTER_MAP[charId].name}!`, 'gold');
    } else {
      this.soundManager.playClick();
      this.menu.showToast('Not enough Silver to unlock!', 'danger');
    }
  }

  private handleSelectRunConfig(
    biomeId: BiomeId,
    tier: TierLevel,
    challengeId: ChallengeId | null,
  ): void {
    const prevBiomeId = this.selectedBiomeId;
    this.saveData = this.saveSystem.updateRunSelection(biomeId, tier, challengeId);
    this.selectedBiomeId = this.saveData.selectedBiomeId;
    this.selectedTier = this.saveData.selectedTier;
    this.selectedChallengeId = this.saveData.selectedChallengeId;

    if (this.phase === 'MENU') {
      this.activeTier = this.selectedTier;
      this.activeChallengeId = this.selectedChallengeId;
      if (this.selectedBiomeId !== prevBiomeId) {
        this.setupMenuShowcase(false);
      }
      this.effectiveStats = this.recomputeStats(0);
    }

    this.menu.updateSaveData(this.saveData, this.selectedCharId);
  }

  private handleClaimQuest(questId: QuestId): void {
    const res = this.saveSystem.claimQuest(questId);
    if (res.ok) {
      this.saveData = res.data;
      this.soundManager.playGold();
      this.menu.showToast(`Claimed +${res.reward} Silver!`, 'gold');
      this.menu.updateSaveData(this.saveData, this.selectedCharId);
    } else {
      this.soundManager.playDeny();
    }
  }

  private handleClaimAllQuests(): void {
    const res = this.saveSystem.claimAllQuests();
    if (res.claimedIds.length > 0) {
      this.saveData = res.data;
      this.soundManager.playLevelUp();
      this.menu.showToast(`Claimed +${res.totalReward} Silver!`, 'gold');
      this.menu.updateSaveData(this.saveData, this.selectedCharId);
    } else {
      this.soundManager.playDeny();
    }
  }

  private notifyCompletedQuests(ids: readonly QuestId[]): void {
    for (let i = 0; i < ids.length; i++) {
      const quest = QUEST_MAP[ids[i]];
      if (quest) {
        this.menu.showToast(`Quest Complete: ${quest.name}!`, 'gold');
      }
    }
  }

  private handleBuyMetaUpgrade(id: MetaUpgradeId): void {
    const res = this.saveSystem.buyMetaUpgrade(id);
    if (res.ok) {
      this.saveData = res.data;
      this.soundManager.playSilver();
      this.menu.updateSaveData(this.saveData, this.selectedCharId);
    } else {
      this.soundManager.playClick();
    }
  }

  private handleResetMetaUpgrades(): void {
    const res = this.saveSystem.resetMetaUpgrades();
    this.saveData = res.data;
    this.soundManager.playClick();
    this.menu.updateSaveData(this.saveData, this.selectedCharId);
    if (res.refunded > 0) {
      this.menu.showToast(`Refunded ${res.refunded} Silver!`, 'gold');
    }
  }

  private handleUpdateSettings(partial: Partial<GameSettings>): void {
    this.saveData = this.saveSystem.updateSettings(partial);
    const s = this.saveData.settings;
    this.inputManager.setMouseSensitivity(s.mouseSensitivity);
    this.inputManager.setWheelJump(s.wheelJump);
    this.soundManager.setSfxVolume(s.sfxVolume);
    this.soundManager.setMusicVolume(s.musicVolume);
    this.renderer.setRetroPixelMode(s.retroPixelMode);
    this.menu.updateSaveData(this.saveData, this.selectedCharId);
  }

  private toggleMute(): void {
    this.soundManager.unlock();
    const muted = this.soundManager.toggleMute();
    this.syncHud();
    if (!muted) {
      this.soundManager.playClick();
    }
  }

  // ---------------------------------------------------------------------------
  // Draft, Shrine & Chest Modal Handlers
  // ---------------------------------------------------------------------------

  private openNextLevelUpDraft(): void {
    if (this.player.pendingLevelUps <= 0) return;
    this.player.pendingLevelUps -= 1;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.activeDraftOptions = generateLevelUpOptions(
      this.player,
      this.effectiveStats,
      this.rng,
      3,
      this.getMaxTomeSlots(),
    );
    this.setPhase('LEVEL_UP', false);
    this.menu.showDraft(
      this.activeDraftOptions,
      this.player.rerolls,
      this.player.level,
      this.player.skips,
      this.player.banishes,
    );
  }

  private handlePickDraft(index: number): void {
    if (this.phase !== 'LEVEL_UP') return;
    const option = this.activeDraftOptions[index];
    if (!option) return;

    const prevMaxHp = this.player.maxHp;
    applyDraftOption(this.player, option);
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp, prevMaxHp);
    this.activeDraftOptions = [];
    this.resumePlaying(true);
  }

  private handleRerollDraft(): void {
    if (this.phase !== 'LEVEL_UP' || this.player.rerolls <= 0) return;
    this.player.rerolls -= 1;
    this.soundManager.playEvents([{ kind: 'ui_reroll' }]);
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.activeDraftOptions = generateLevelUpOptions(
      this.player,
      this.effectiveStats,
      this.rng,
      3,
      this.getMaxTomeSlots(),
    );
    this.menu.showDraft(
      this.activeDraftOptions,
      this.player.rerolls,
      this.player.level,
      this.player.skips,
      this.player.banishes,
    );
  }

  private handleSkipDraft(): void {
    if (this.phase !== 'LEVEL_UP') return;
    const res = skipDraft(this.player);
    if (!res.ok) {
      this.soundManager.playDeny();
      this.menu.showToast('No Skips remaining!', 'danger');
      return;
    }
    this.runStats.goldEarned += res.goldAwarded;
    this.runStats.skipsUsed += 1;
    this.soundManager.playSkip();
    this.menu.showToast(`+${res.goldAwarded}G (Draft Skipped)`, 'gold');
    this.activeDraftOptions = [];
    this.resumePlaying(true);
  }

  private handleBanishDraft(index: number): void {
    if (this.phase !== 'LEVEL_UP') return;
    const opt = this.activeDraftOptions[index];
    if (!opt) return;
    const ok = banishDraftOption(this.player, opt);
    if (!ok) {
      this.soundManager.playDeny();
      this.menu.showToast(
        this.player.banishes <= 0 ? 'No Banishes remaining!' : 'Cannot banish this item',
        'danger',
      );
      return;
    }
    this.runStats.banishesUsed += 1;
    this.soundManager.playBanish();
    this.menu.showToast(`Banished ${opt.name} for this run!`, 'info');
    this.activeDraftOptions = [];
    this.resumePlaying(true);
  }

  private openMicrowaveModal(entityId: number): void {
    const entity = this.interactables.getById(entityId);
    if (!entity || entity.kind !== 'microwave') return;
    this.activeMicrowaveId = entityId;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    const state = this.buildDiscountedMicrowaveState(entity);
    this.setPhase('MICROWAVE', false);
    this.menu.showMicrowave(state, Math.floor(this.player.gold));
  }

  private handleMicrowaveCook(targetRelicId: RelicId, sacrificeRelicId: RelicId | null): void {
    if (this.phase !== 'MICROWAVE' || this.activeMicrowaveId === null) return;
    const entity = this.interactables.getById(this.activeMicrowaveId);
    if (!entity || entity.kind !== 'microwave' || entity.used || (entity.chargesRemaining ?? 0) <= 0) {
      this.soundManager.playDeny();
      this.handleCloseMicrowave();
      return;
    }

    const state = this.buildDiscountedMicrowaveState(entity);
    const costGold = sacrificeRelicId !== null ? state.sacrificeCostGold : state.overclockCostGold;
    const prevMaxHp = this.player.maxHp;
    const res = applyMicrowaveDuplicate(this.player, targetRelicId, sacrificeRelicId, costGold);

    if (!res.ok) {
      this.soundManager.playDeny();
      const reasonMsg: Record<NonNullable<typeof res.reason>, string> = {
        insufficient_gold: `Need ${costGold}G to cook!`,
        missing_target: 'You do not own that target Relic!',
        missing_sacrifice: 'You do not own that sacrifice Relic!',
        same_relic: 'Cannot sacrifice the same Relic you are cloning!',
        max_stacks: 'Relic reached maximum Overclock stacks!',
      };
      this.menu.showToast(res.reason ? reasonMsg[res.reason] : 'Microwave cook failed!', 'danger');
      return;
    }

    const remaining = this.interactables.consumeMicrowaveUse(entity.id);
    this.runStats.goldSpent += costGold;
    this.runStats.microwavesUsed += 1;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp, prevMaxHp);
    this.soundManager.playMicrowaveCook();

    const targetCfg = RELIC_MAP[targetRelicId];
    const targetName = targetCfg?.name ?? targetRelicId;
    this.renderer.getVfxSystem().spawnEvents([
      {
        kind: 'portal_pulse',
        pos: { x: this.player.pos.x, y: this.player.pos.y + 0.6, z: this.player.pos.z },
        color: targetCfg?.color ?? 0x2df2d6,
        radius: 3.4,
        duration: 0.55,
      },
      {
        kind: 'coin_burst',
        pos: { x: this.player.pos.x, y: this.player.pos.y + 1.1, z: this.player.pos.z },
        color: 0x2df2d6,
        radius: 2.2,
        count: 12,
        duration: 0.5,
      },
    ]);
    this.menu.showToast(`Cloned ${targetName}! (x${res.newStacks})`, 'gold');

    if (remaining > 0) {
      const nextState = this.buildDiscountedMicrowaveState(entity);
      this.menu.showMicrowave(nextState, Math.floor(this.player.gold));
      this.syncHud();
    } else {
      this.activeMicrowaveId = null;
      this.resumePlaying(true);
    }
  }

  private handleCloseMicrowave(): void {
    if (this.phase !== 'MICROWAVE') return;
    this.activeMicrowaveId = null;
    this.soundManager.playClick();
    this.resumePlaying(true);
  }

  private syncMerchantOfferStacks(offers: MerchantOffer[]): void {
    for (let i = 0; i < offers.length; i++) {
      offers[i].stacksOwned = this.player.relics[offers[i].relicId] ?? 0;
    }
  }

  private openMerchantModal(entityId: number): void {
    const entity = this.interactables.getById(entityId);
    if (!entity || entity.kind !== 'shady_guy') return;
    this.activeMerchantId = entityId;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    if (!entity.shopOffers) {
      entity.shopOffers = generateMerchantOffers(
        this.player,
        this.rng,
        this.effectiveStats.luck,
        3,
        this.getShopPriceMult(),
      );
    } else {
      this.syncMerchantOfferStacks(entity.shopOffers);
    }
    this.setPhase('MERCHANT', false);
    this.menu.showMerchant(
      entity.shopOffers,
      Math.floor(this.player.gold),
      this.getEffectiveMerchantRefreshCost(),
    );
  }

  private handleBuyMerchantOffer(offerId: string): void {
    if (this.phase !== 'MERCHANT' || this.activeMerchantId === null) return;
    const entity = this.interactables.getById(this.activeMerchantId);
    if (!entity || !entity.shopOffers) return;
    const offer = entity.shopOffers.find((o) => o.id === offerId);
    if (!offer || offer.sold) return;

    if (this.player.gold < offer.priceGold) {
      this.soundManager.playDeny();
      this.menu.showToast(`Need ${offer.priceGold}G for ${offer.name}!`, 'danger');
      return;
    }

    const prevMaxHp = this.player.maxHp;
    this.player.gold -= offer.priceGold;
    this.runStats.goldSpent += offer.priceGold;
    offer.sold = true;

    const cfg = RELIC_MAP[offer.relicId];
    const current = this.player.relics[offer.relicId] ?? 0;
    const overclockCap = cfg ? cfg.maxStacks + 2 : 7;
    const nextStacks = current < (cfg?.maxStacks ?? 5) ? current + 1 : Math.min(overclockCap, current + 1);
    this.player.relics[offer.relicId] = nextStacks;

    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp, prevMaxHp);
    this.syncMerchantOfferStacks(entity.shopOffers);

    this.soundManager.playMerchantBuy();
    this.menu.showToast(`Bought ${offer.name}! (x${nextStacks})`, 'gold');
    this.menu.showMerchant(
      entity.shopOffers,
      Math.floor(this.player.gold),
      this.getEffectiveMerchantRefreshCost(),
    );
    this.syncHud();
  }

  private handleRefreshMerchant(): void {
    if (this.phase !== 'MERCHANT' || this.activeMerchantId === null) return;
    const entity = this.interactables.getById(this.activeMerchantId);
    if (!entity || entity.kind !== 'shady_guy') return;

    const refreshCost = this.getEffectiveMerchantRefreshCost();
    if (this.player.gold < refreshCost) {
      this.soundManager.playDeny();
      this.menu.showToast(`Need ${refreshCost}G to refresh stock!`, 'danger');
      return;
    }

    this.player.gold -= refreshCost;
    this.runStats.goldSpent += refreshCost;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    entity.shopOffers = generateMerchantOffers(
      this.player,
      this.rng,
      this.effectiveStats.luck,
      3,
      this.getShopPriceMult(),
    );
    this.soundManager.playMerchantBuy();
    this.menu.showToast('Shady Guy restocked fresh contraband!', 'info');
    this.menu.showMerchant(entity.shopOffers, Math.floor(this.player.gold), refreshCost);
    this.syncHud();
  }

  private handleCloseMerchant(): void {
    if (this.phase !== 'MERCHANT') return;
    this.activeMerchantId = null;
    this.soundManager.playClick();
    this.resumePlaying(true);
  }

  private openMoaiModal(entityId: number, playAudio = true): void {
    const entity = this.interactables.getById(entityId);
    if (!entity || entity.kind !== 'moai' || entity.used) return;
    this.activeMoaiId = entityId;
    if (!this.consultedMoaiIds.has(entity.id)) {
      this.consultedMoaiIds.add(entity.id);
      this.runStats.moaisConsulted += 1;
    }
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    if (!entity.moaiOptions) {
      entity.moaiOptions = generateMoaiOptions(this.player, this.rng, this.effectiveStats.luck, 3);
    } else {
      for (let i = 0; i < entity.moaiOptions.length; i++) {
        entity.moaiOptions[i].stacksOwned = this.player.relics[entity.moaiOptions[i].relicId] ?? 0;
      }
    }
    if (playAudio) {
      this.soundManager.playMoaiSpeak();
    }
    this.setPhase('MOAI', false);
    this.menu.showMoai(entity.moaiOptions, this.player.skips, this.player.banishes);
  }

  private handlePickMoai(index: number): void {
    if (this.phase !== 'MOAI' || this.activeMoaiId === null) return;
    const entity = this.interactables.getById(this.activeMoaiId);
    if (!entity || !entity.moaiOptions) return;
    const opt = entity.moaiOptions[index];
    if (!opt) return;

    const prevMaxHp = this.player.maxHp;
    const cfg = RELIC_MAP[opt.relicId];
    const current = this.player.relics[opt.relicId] ?? 0;
    const overclockCap = cfg ? cfg.maxStacks + 2 : 7;
    const nextStacks = current < (cfg?.maxStacks ?? 5) ? current + 1 : Math.min(overclockCap, current + 1);
    this.player.relics[opt.relicId] = nextStacks;

    this.interactables.markMoaiUsed(entity.id);
    this.activeMoaiId = null;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp, prevMaxHp);
    this.soundManager.playChestOpen();
    this.menu.showToast(`Moai gifted ${opt.name}!`, 'gold');
    this.resumePlaying(true);
  }

  private handleSkipMoai(): void {
    if (this.phase !== 'MOAI' || this.activeMoaiId === null) return;
    const res = skipDraft(this.player);
    if (!res.ok) {
      this.soundManager.playDeny();
      this.menu.showToast('No Skips remaining!', 'danger');
      return;
    }
    this.interactables.markMoaiUsed(this.activeMoaiId);
    this.activeMoaiId = null;
    this.runStats.goldEarned += res.goldAwarded;
    this.runStats.skipsUsed += 1;
    this.soundManager.playSkip();
    this.menu.showToast(`+${res.goldAwarded}G (Moai Skipped)`, 'gold');
    this.resumePlaying(true);
  }

  private handleBanishMoai(index: number): void {
    if (this.phase !== 'MOAI' || this.activeMoaiId === null) return;
    const entity = this.interactables.getById(this.activeMoaiId);
    if (!entity || !entity.moaiOptions) return;
    const opt = entity.moaiOptions[index];
    if (!opt) return;

    const ok = banishRelic(this.player, opt.relicId);
    if (!ok) {
      this.soundManager.playDeny();
      this.menu.showToast('No Banishes remaining!', 'danger');
      return;
    }

    this.runStats.banishesUsed += 1;
    this.soundManager.playBanish();
    this.menu.showToast(`Banished ${opt.name}!`, 'info');
    entity.moaiOptions.splice(index, 1);

    if (entity.moaiOptions.length > 0) {
      this.menu.showMoai(entity.moaiOptions, this.player.skips, this.player.banishes);
      this.syncHud();
    } else {
      this.interactables.markMoaiUsed(entity.id);
      this.activeMoaiId = null;
      this.resumePlaying(true);
    }
  }

  private openShrineModal(shrineType: ShrineType): void {
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.activeShrineBoons = generateShrineBoons(shrineType, this.rng, this.effectiveStats.luck);
    this.setPhase('SHRINE', false);
    this.menu.showShrine(shrineType, this.activeShrineBoons, this.player.hp, this.player.maxHp);
  }

  private handlePickShrineBoon(boon: ShrineBoon): void {
    if (this.phase !== 'SHRINE') return;
    const prevMaxHp = this.player.maxHp;
    applyShrineBoon(this.player, boon);
    this.runStats.shrinesActivated += 1;
    if (boon.instantGold && boon.instantGold > 0) {
      this.runStats.goldEarned += Math.round(boon.instantGold);
    }

    if (boon.curseDifficultyAdd && boon.curseDifficultyAdd > 0) {
      this.runStats.curseLevel += 1;
    }
    if (boon.triggerMagnetBurst) {
      this.pickupSystem.triggerMagnetAll();
    }

    // Greed Shrine special side effects (Elite Pack + Bonus Relics)
    if (boon.id.startsWith('greed_elite_pack')) {
      const diff = this.getCurrentDifficultyMult();
      this.enemySystem.spawnElitePack(
        this.player.pos,
        3,
        this.terrain,
        this.rng,
        this.currentBiome,
        diff,
        this.getEnemyRunModifiers(),
      );
      this.soundManager.playBossWarning();
      this.renderer.addCameraShake(0.6);
      this.menu.showToast('ELITE PACK SUMMONED — Bonus Relic Incoming!', 'danger');
      this.pendingBonusChest = true;
    } else if (boon.id.startsWith('greed_blood_tithe')) {
      this.menu.showToast('Blood Tithe Accepted — Bonus Relic Incoming!', 'gold');
      this.pendingBonusChest = true;
    } else {
      this.menu.showToast(`Claimed ${boon.name}!`, 'success');
    }

    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp, prevMaxHp);
    this.activeShrineBoons = [];
    this.resumePlaying(true);
  }

  private openChestModal(): void {
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.activeChestReward = rollChestReward(this.player, this.rng, this.effectiveStats.luck);
    this.setPhase('CHEST', false);
    this.menu.showChest(this.activeChestReward);
  }

  private handleCloseChest(): void {
    if (this.phase !== 'CHEST' || !this.activeChestReward) return;
    const reward = this.activeChestReward;
    const prevMaxHp = this.player.maxHp;

    applyChestReward(this.player, reward);
    this.runStats.chestsOpened += 1;
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp, prevMaxHp);

    this.activeChestReward = null;
    this.menu.showToast(`Equipped ${reward.name} (x${reward.stacksAfter})!`, 'gold');
    this.resumePlaying(true);
  }

  // ---------------------------------------------------------------------------
  // Boss, Stage Clear & Game Over Flows
  // ---------------------------------------------------------------------------

  private summonStageBoss(earlyBonusTriggered: boolean): void {
    if (this.runStats.bossSummoned) return;
    this.runStats.bossSummoned = true;
    this.interactables.markBossSummoned();

    const portal = this.interactables.getBossPortal();
    const spawnPos: Vec3 = portal
      ? { x: portal.pos.x, y: portal.pos.y, z: portal.pos.z }
      : {
          x: this.player.pos.x - Math.sin(this.player.yaw) * 22,
          y: 0,
          z: this.player.pos.z - Math.cos(this.player.yaw) * 22,
        };
    this.terrain.clampToArena(spawnPos, 4.0);
    spawnPos.y = this.terrain.sampleHeight(spawnPos.x, spawnPos.z);

    const boss = this.enemySystem.spawnBoss(
      this.currentBiome.bossId,
      spawnPos,
      this.stageIndex,
      this.terrain,
      this.getCurrentDifficultyMult(),
      this.getEnemyRunModifiers(),
    );

    this.soundManager.playBossWarning();
    this.renderer.addCameraShake(0.8);
    this.renderer.getVfxSystem().spawnEvents([
      {
        kind: 'portal_pulse',
        pos: { ...spawnPos },
        radius: 10,
        color: this.currentBiome.palette.portalGlow,
        duration: 0.9,
      },
    ]);

    const suffix = earlyBonusTriggered ? ' (+50 Silver Early Bonus!)' : '!';
    this.menu.showToast(`${boss.name} HAS AWOKEN${suffix}`, 'danger');
  }

  private triggerStageClear(): void {
    this.runStats.silverEarned = Math.max(
      0,
      Math.round(this.player.silver * this.getRunSilverMultiplier()),
    );
    this.updateRunScore();
    const isFinalStage = this.stageIndex >= BIOME_ORDER.length - 1;
    const nextBiome = !isFinalStage ? BIOME_MAP[BIOME_ORDER[this.stageIndex + 1]] : null;

    this.soundManager.playStageClear();
    const breakdown = buildWeaponBreakdown(this.player.weapons, this.runStats.timeElapsed);
    this.setPhase('STAGE_CLEAR', false);
    this.menu.showStageClear(
      this.currentBiome.name,
      nextBiome ? nextBiome.name : null,
      this.runStats,
      isFinalStage,
      breakdown,
    );
  }

  private triggerGameOver(): void {
    this.soundManager.stopMusic();
    this.soundManager.playGameOver();

    const breakdown = buildWeaponBreakdown(this.player.weapons, this.runStats.timeElapsed);
    const { silverEarned, isNewBest } = this.finalizeAndRecordRun(this.runClearedFinalStage);
    this.setPhase('GAME_OVER', false);
    this.menu.showGameOver(this.runStats, silverEarned, isNewBest, this.saveData, breakdown);
  }

  private bankStageClearIfNeeded(): void {
    if (this.phase === 'STAGE_CLEAR' && !this.runRecorded) {
      this.finalizeAndRecordRun(
        this.runClearedFinalStage || this.stageIndex >= BIOME_ORDER.length - 1,
      );
    }
  }

  private finalizeAndRecordRun(victory: boolean): { silverEarned: number; isNewBest: boolean } {
    if (this.runRecorded) {
      return { silverEarned: this.runStats.silverEarned, isNewBest: false };
    }
    this.runRecorded = true;
    this.updateRunScore();

    const prevTopScore = this.saveData.bestRuns[0]?.score ?? 0;
    const silverEarned = Math.max(
      0,
      Math.round(this.player.silver * this.getRunSilverMultiplier()),
    );
    this.runStats.silverEarned = silverEarned;

    if (silverEarned > 0) {
      this.saveData = this.saveSystem.addSilver(silverEarned);
    }

    this.saveData = this.saveSystem.recordRun({
      characterId: this.player.characterId,
      biomeId: this.currentBiome.id,
      tier: this.activeTier,
      challengeId: this.activeChallengeId,
      stageReached: this.stageIndex + 1,
      victory,
      timeSurvived: this.runStats.timeElapsed,
      level: this.runStats.peakLevel,
      kills: this.runStats.kills,
      silverEarned,
      damageDealt: Math.round(this.runStats.damageDealt),
      score: Math.round(this.runStats.score),
    });

    // Omit killsDelta because recordRun above already incremented totalKills.
    const questEval = this.saveSystem.recordLifetimeAndEvaluateQuests({
      totalPotsBroken: this.runStats.potsBroken,
      totalGoldEarned: Math.round(this.runStats.goldEarned),
      totalMicrowavesUsed: this.runStats.microwavesUsed,
      totalMoaisConsulted: this.runStats.moaisConsulted,
      bestMaxSpeed: this.runStats.maxSpeed,
      bestBhopChain: this.highestBhopChain,
    });
    this.saveData = questEval.data;
    this.notifyCompletedQuests(questEval.newlyCompletedQuests);

    const isNewBest = this.runStats.score > prevTopScore && this.runStats.score > 0;
    return { silverEarned, isNewBest };
  }

  // ---------------------------------------------------------------------------
  // Main Frame & Fixed-Timestep Simulation Loop
  // ---------------------------------------------------------------------------

  private onAnimationFrame(nowMs: number): void {
    const rawDt = (nowMs - this.lastFrameMs) / 1000;
    this.lastFrameMs = nowMs;
    const frameDt = Math.min(MAX_FRAME_DT, Math.max(0, Number.isFinite(rawDt) ? rawDt : FIXED_DT));

    const input = this.inputManager.consumeFrameInput();

    // Global mute shortcut works in every phase
    if (input.mutePressed) {
      this.toggleMute();
    }

    // Handle Menu animated 3D hero showcase
    if (this.phase === 'MENU') {
      this.animTime += frameDt;
      this.player.pitch = MENU_SHOWCASE_PITCH;
      this.player.attackSwingTimer = Math.max(0, this.player.attackSwingTimer - frameDt);
      this.menuEmotePulse = Math.max(0, this.menuEmotePulse - frameDt * 2.2);
      if (Math.abs(this.menuHeroYawVel) > 0.001) {
        this.menuHeroYawOffset += this.menuHeroYawVel * frameDt;
        this.menuHeroYawVel *= Math.exp(-6 * frameDt);
      } else {
        this.menuHeroYawVel = 0;
      }
      this.pushMenuShowcaseState();
      this.renderer.getVfxSystem().update(frameDt);
      this.renderer.updatePlayer(this.player, this.animTime, frameDt);
      this.renderer.updateInteractables(this.interactables.getEntities(), this.animTime);
      this.renderer.updateCamera(this.player, this.terrain, frameDt);
      this.renderer.render();
      this.renderHudCanvas(frameDt, false);
      return;
    }

    // Pause toggle during PLAYING / PAUSED; Esc closes Microwave & Merchant cleanly
    if (input.pausePressed) {
      if (this.phase === 'PLAYING') {
        this.soundManager.playClick();
        this.setPhase('PAUSED', false);
      } else if (this.phase === 'PAUSED') {
        this.soundManager.playClick();
        this.resumePlaying(true);
      } else if (this.phase === 'MICROWAVE') {
        this.handleCloseMicrowave();
      } else if (this.phase === 'MERCHANT') {
        this.handleCloseMerchant();
      }
    }

    // Modal keyboard shortcuts (1/2/3 cards, R reroll, X skip, B banish)
    if (this.phase === 'LEVEL_UP') {
      if (input.rerollPressed) {
        this.handleRerollDraft();
      } else if (input.skipPressed) {
        this.handleSkipDraft();
      } else if (input.banishPressed) {
        if (this.player.banishes > 0) {
          this.menu.toggleBanishMode();
          this.soundManager.playClick();
        } else {
          this.soundManager.playDeny();
        }
      } else if (input.draftChoice !== null && input.draftChoice < this.activeDraftOptions.length) {
        if (this.menu.isBanishMode()) {
          this.handleBanishDraft(input.draftChoice);
        } else {
          this.soundManager.playClick();
          this.handlePickDraft(input.draftChoice);
        }
      }
    } else if (this.phase === 'MOAI') {
      const moaiEntity =
        this.activeMoaiId !== null ? this.interactables.getById(this.activeMoaiId) : undefined;
      const moaiOptions = moaiEntity?.moaiOptions ?? [];
      if (input.skipPressed) {
        this.handleSkipMoai();
      } else if (input.banishPressed) {
        if (this.player.banishes > 0) {
          this.menu.toggleBanishMode();
          this.soundManager.playClick();
        } else {
          this.soundManager.playDeny();
        }
      } else if (input.draftChoice !== null && input.draftChoice < moaiOptions.length) {
        if (this.menu.isBanishMode()) {
          this.handleBanishMoai(input.draftChoice);
        } else {
          this.handlePickMoai(input.draftChoice);
        }
      }
    } else if (this.phase === 'SHRINE') {
      if (input.draftChoice !== null && input.draftChoice < this.activeShrineBoons.length) {
        this.soundManager.playClick();
        this.handlePickShrineBoon(this.activeShrineBoons[input.draftChoice]);
      }
    }

    // Fixed-timestep simulation ONLY while PLAYING
    if (this.phase === 'PLAYING') {
      if (this.hitstopTimer > 0) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - frameDt);
      } else {
        this.accumulator += frameDt;
        let steps = 0;
        let stepInput = input;

        while (this.accumulator >= FIXED_DT && steps < MAX_SIM_STEPS_PER_FRAME) {
          this.stepSimulation(FIXED_DT, stepInput);
          this.accumulator -= FIXED_DT;
          steps++;

          // Consume one-shot edges and look deltas on first substep only
          if (steps === 1) {
            stepInput = {
              ...stepInput,
              lookDeltaX: 0,
              lookDeltaY: 0,
              jumpPressed: false,
              slidePressed: false,
              interactPressed: false,
              pausePressed: false,
              mutePressed: false,
              rerollPressed: false,
              skipPressed: false,
              banishPressed: false,
              draftChoice: null,
            };
          }

          if (this.phase !== 'PLAYING') {
            this.accumulator = 0;
            break;
          }
        }
      }

      this.animTime += frameDt;
      this.renderer.getVfxSystem().update(frameDt);
    }

    // Sync 3D scene & render every frame (keeps paused/modal frames crisp on resize)
    this.syncRenderer(frameDt);
    this.renderer.render();
    this.syncHud();
    this.renderHudCanvas(frameDt, this.phase === 'PLAYING');
  }

  private stepSimulation(dt: number, input: ReturnType<InputManager['consumeFrameInput']>): void {
    const events: FrameEvents = createEmptyFrameEvents();

    this.runStats.timeElapsed += dt;
    this.runStats.stageTimeElapsed += dt;
    this.runStats.difficultyMult = this.getCurrentDifficultyMult();

    // 1. Tick player combat/status timers & passive HP regen
    if (this.player.invulnTimer > 0) {
      this.player.invulnTimer = Math.max(0, this.player.invulnTimer - dt);
    }
    if (this.player.hurtFlashTimer > 0) {
      this.player.hurtFlashTimer = Math.max(0, this.player.hurtFlashTimer - dt);
    }
    if (this.player.attackSwingTimer > 0) {
      this.player.attackSwingTimer = Math.max(0, this.player.attackSwingTimer - dt);
    }
    if (this.player.slamCooldown > 0) {
      this.player.slamCooldown = Math.max(0, this.player.slamCooldown - dt);
    }
    if (this.player.shieldPulseTimer > 0) {
      this.player.shieldPulseTimer = Math.max(0, this.player.shieldPulseTimer - dt);
    }
    if (this.player.magnetBurstTimer > 0) {
      this.player.magnetBurstTimer = Math.max(0, this.player.magnetBurstTimer - dt);
    }
    if (this.player.sealedWeaponsTimer > 0) {
      this.player.sealedWeaponsTimer = Math.max(0, this.player.sealedWeaponsTimer - dt);
    }

    // 2. Recompute effective stats using current horizontal speed (Skelly / Kinetic Thruster / Challenges!)
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp);

    if (this.player.alive && this.effectiveStats.hpRegen > 0 && this.player.hp < this.player.maxHp) {
      this.player.hp = Math.min(
        this.player.maxHp,
        this.player.hp + this.effectiveStats.hpRegen * dt,
      );
    }

    // 3. Player momentum physics
    const step: PlayerStepResult = this.playerController.update(
      this.player,
      input,
      this.effectiveStats,
      this.terrain,
      dt,
      events,
    );

    if (step.wasBhop) {
      this.soundManager.playBhop(step.bhopChain);
    }
    if (step.maxSpeedReached > this.runStats.maxSpeed) {
      this.runStats.maxSpeed = step.maxSpeedReached;
    }
    if (step.highestBhopChain > this.highestBhopChain) {
      this.highestBhopChain = step.highestBhopChain;
    }
    if (step.highestBhopChain > this.runStats.maxCombo) {
      this.runStats.maxCombo = step.highestBhopChain;
    }

    // Recompute speed-to-damage & floor_is_lava stats immediately after velocity update
    this.effectiveStats = this.recomputeStats(this.player.horizontalSpeed);
    this.syncMaxHp(this.effectiveStats.maxHp);

    // Challenge: floor_is_lava HP drain when moving below minimum speed threshold
    const activeChallenge = this.getActiveChallengeConfig();
    if (
      activeChallenge &&
      activeChallenge.lavaMinSpeed !== undefined &&
      activeChallenge.lavaDrainDps !== undefined &&
      this.player.alive
    ) {
      const minSpeed = activeChallenge.lavaMinSpeed ?? 7;
      const drainDps = activeChallenge.lavaDrainDps ?? 8;
      if (this.player.horizontalSpeed < minSpeed) {
        const drain = drainDps * dt;
        this.player.hp = Math.max(0, this.player.hp - drain);
        this.runStats.damageTaken += drain;
        this.lavaFeedbackTimer -= dt;
        if (this.lavaFeedbackTimer <= 0) {
          this.lavaFeedbackTimer = 0.5;
          this.player.hurtFlashTimer = Math.max(this.player.hurtFlashTimer, 0.14);
          events.playerHurt = true;
          events.popups.push({
            pos: {
              x: this.player.pos.x,
              y: this.player.pos.y + this.player.height + 0.5,
              z: this.player.pos.z,
            },
            amount: Math.max(1, Math.round(drainDps * 0.5)),
            isCrit: false,
            isPlayerDamage: true,
            label: 'LAVA!',
            color: 0xff5a36,
          });
        }
        if (this.player.hp <= 0) {
          if (this.effectiveStats.chronoCharges > this.player.chronoChargesUsed) {
            this.player.chronoChargesUsed += 1;
            this.player.hp = Math.max(1, Math.round(this.player.maxHp * 0.3));
            this.player.alive = true;
            this.player.invulnTimer = 2.5;
            const enemies = this.enemySystem.getEnemies();
            const freezeRadiusSq = 32 * 32;
            for (let i = 0; i < enemies.length; i++) {
              const e = enemies[i];
              if (!e.alive) continue;
              const dx = e.pos.x - this.player.pos.x;
              const dz = e.pos.z - this.player.pos.z;
              if (dx * dx + dz * dz <= freezeRadiusSq) {
                e.statusSlowTimer = Math.max(e.statusSlowTimer, 4.0);
              }
            }
            events.vfx.push({
              kind: 'shockwave',
              pos: { x: this.player.pos.x, y: this.player.pos.y + 0.35, z: this.player.pos.z },
              radius: 16,
              color: 0xffe14d,
              duration: 0.75,
            });
            events.vfx.push({
              kind: 'level_up',
              pos: { x: this.player.pos.x, y: this.player.pos.y + 0.5, z: this.player.pos.z },
              radius: 8,
              color: 0xffe14d,
              duration: 0.85,
            });
            events.audio.push({ kind: 'shrine_activate', pitch: 0.85, volume: 1.0 });
            events.cameraShake = Math.max(events.cameraShake, 0.75);
            events.hitstop = Math.max(events.hitstop, 0.08);
            events.popups.push({
              pos: {
                x: this.player.pos.x,
                y: this.player.pos.y + this.player.height + 0.9,
                z: this.player.pos.z,
              },
              amount: 0,
              isCrit: true,
              label: 'TIME STOP!',
              color: 0xffe14d,
            });
          } else {
            this.player.alive = false;
            events.gameOver = true;
            events.audio.push({ kind: 'game_over', pitch: 1.0, volume: 1.0 });
          }
        }
      } else {
        this.lavaFeedbackTimer = Math.min(this.lavaFeedbackTimer, 0.1);
      }
    }

    const onPotBroken = (pot: InteractableEntity) => this.handlePotBroken(pot);
    const onDamageAt = (x: number, z: number, radius: number, _damage: number) => {
      this.interactables.hitPotAt(x, z, radius, events, onPotBroken);
    };
    const onEnemyKilled = (info: EnemyKillInfo) => this.handleEnemyKilled(info);

    // 4. Stomp Cleats / high-altitude landing shockwave hook
    if (step.landingImpactSpeed > 0 && this.player.slamCooldown <= 0) {
      const stomped = this.weaponSystem.triggerStomp(
        this.player.pos.x,
        this.player.pos.y,
        this.player.pos.z,
        step.landingImpactSpeed,
        this.effectiveStats,
        this.player,
        this.enemySystem,
        events,
        this.rng,
        onDamageAt,
        onEnemyKilled,
      );
      if (stomped) {
        this.player.slamCooldown = 0.35;
      }
    }

    // 5. Interactables update (high-speed pot bump > 12 m/s, Charge Shrine 3.0s hold)
    const chestCost = this.getEffectiveChestGoldCost();
    const interactUpdate = this.interactables.update(
      dt,
      this.player,
      events,
      {
        onPotBroken,
        onShrineCharged: () => {
          this.menu.showToast('Charge Shrine Complete!', 'success');
        },
      },
      chestCost,
    );

    // Handle [E] proximity interaction
    if (input.interactPressed && interactUpdate.nearestPrompt) {
      const prompt = interactUpdate.nearestPrompt;
      if (prompt.keyHint === 'E') {
        const res = this.interactables.interact(
          prompt.entity.id,
          this.player,
          events,
          {
            onTriggerMagnet: () => {
              this.pickupSystem.triggerMagnetAll();
              this.runStats.shrinesActivated += 1;
              this.menu.showToast('Magnet Shrine — Vacuuming all XP, Gold & Silver!', 'info');
            },
          },
          chestCost,
        );
        if (res.insufficientGold) {
          const needed = res.requiredGold ?? chestCost;
          this.menu.showToast(
            `Need ${needed} Gold to open Chest! (Have ${Math.floor(this.player.gold)}G)`,
            'danger',
          );
        } else if (res.success) {
          if (res.goldSpent && res.goldSpent > 0) {
            this.runStats.goldSpent += res.goldSpent;
          }
          if (res.summonBoss) {
            this.summonStageBoss(true);
          }
        }
      }
    }

    // 6. Auto-summon Stage Boss & trigger Final Swarm Phantom Wave
    if (!this.isEndless) {
      const stageDuration = this.getEffectiveStageDuration();
      const bossTriggerTime = this.getBossTriggerTime();

      if (!this.runStats.bossSummoned) {
        const remainingToBoss = bossTriggerTime - this.runStats.stageTimeElapsed;
        this.runStats.portalReady = remainingToBoss <= 45;
        if (remainingToBoss <= 0) {
          this.summonStageBoss(false);
        }
      }

      if (
        !this.runStats.bossDefeated &&
        !this.runStats.finalSwarmActive &&
        this.runStats.stageTimeElapsed >= stageDuration
      ) {
        this.runStats.finalSwarmActive = true;
        events.audio.push({ kind: 'boss_slam', pitch: 0.72, volume: 1.0 });
        events.cameraShake = Math.max(events.cameraShake, 0.75);
        this.menu.showToast('⚠ FINAL SWARM — PHANTOMS!', 'danger');
      }
    }

    // 7. Auto-weapons simulation
    this.weaponSystem.update(
      dt,
      this.player,
      this.effectiveStats,
      this.enemySystem,
      this.terrain,
      this.rng,
      events,
      onDamageAt,
      onEnemyKilled,
    );

    // 8. Enemy wave director, Final Swarm phantoms, separation, contact damage & Boss AI
    const wasSealedBeforeUpdate = this.player.sealedWeaponsTimer > 0;
    this.enemySystem.update(
      dt,
      this.player,
      this.effectiveStats,
      this.currentBiome,
      this.runStats.stageTimeElapsed,
      this.isEndless,
      this.terrain,
      this.rng,
      events,
      onEnemyKilled,
      this.getEnemyRunModifiers(),
    );
    if (!wasSealedBeforeUpdate && this.player.sealedWeaponsTimer > 0) {
      this.menu.showToast('ARSENAL SEALED! Starter weapon only (10s)', 'danger');
    }

    // 9. Pickups (gravity bounce, magnetic pull, XP streak, Gold, auto level-up)
    const pickupSummary = this.pickupSystem.update(
      dt,
      this.player,
      this.effectiveStats,
      this.terrain,
      events,
    );
    if (pickupSummary.goldCollected > 0) {
      this.runStats.goldEarned += pickupSummary.goldCollected;
    }
    if (pickupSummary.streak > this.runStats.maxCombo) {
      this.runStats.maxCombo = pickupSummary.streak;
    }
    if (this.player.level > this.runStats.peakLevel) {
      this.runStats.peakLevel = this.player.level;
    }

    // 10. Process FrameEvents (VFX, audio, popups, damage stats, shake, hitstop)
    this.processFrameEvents(events);

    // 11. Boss victory beat -> Stage Clear modal
    if (this.bossVictoryDelay > 0) {
      this.bossVictoryDelay -= dt;
      if (this.bossVictoryDelay <= 0 && this.player.alive) {
        this.bossVictoryDelay = 0;
        this.triggerStageClear();
        return;
      }
    }

    // 12. Phase transitions triggered by this tick (priority: Game Over > Stage Clear > Chest/Special POIs > Shrine > Level Up)
    if (events.gameOver || !this.player.alive) {
      this.triggerGameOver();
      return;
    }

    if (events.stageCleared) {
      this.triggerStageClear();
      return;
    }

    if (events.openChest) {
      this.openChestModal();
      return;
    }

    if (events.openMicrowaveId !== null) {
      this.openMicrowaveModal(events.openMicrowaveId);
      return;
    }

    if (events.openMerchantId !== null) {
      this.openMerchantModal(events.openMerchantId);
      return;
    }

    if (events.openMoaiId !== null) {
      const alreadySpoke = events.audio.some((a) => a.kind === 'moai_speak');
      this.openMoaiModal(events.openMoaiId, !alreadySpoke);
      return;
    }

    if (events.openShrine) {
      this.openShrineModal(events.openShrine);
      return;
    }

    if (this.player.pendingLevelUps > 0) {
      this.openNextLevelUpDraft();
      return;
    }
  }

  private handlePotBroken(pot: InteractableEntity): void {
    this.runStats.potsBroken += 1;
    const silver = this.rng.int(4, 10);
    const gold = Math.round(this.rng.int(12, 24) * this.getGoldDropMult());
    this.pickupSystem.spawnLoot(pot.pos.x, pot.pos.y + 0.25, pot.pos.z, 3, silver, 0.12, this.rng, gold);
  }

  private handleEnemyKilled(info: EnemyKillInfo): void {
    this.runStats.kills += 1;
    const goldMult = this.getGoldDropMult();

    if (info.archetype === 'boss') {
      this.runStats.bossesKilled += 1;
      this.runStats.bossDefeated = true;
      this.runStats.finalSwarmActive = false;
      this.player.sealedWeaponsTimer = 0;

      const isFinalStageClear = this.currentBiome.id === 'frostbite';
      if (isFinalStageClear) {
        this.runClearedFinalStage = true;
      }
      const clearEval = this.saveSystem.recordLifetimeAndEvaluateQuests({
        clearedBiomeId: this.currentBiome.id,
        clearedTier: this.activeTier,
        completedChallengeId: isFinalStageClear ? this.activeChallengeId : null,
      });
      this.saveData = clearEval.data;
      this.notifyCompletedQuests(clearEval.newlyCompletedQuests);

      const bossGold = Math.round(this.rng.int(120, 160) * goldMult);
      this.pickupSystem.spawnLoot(
        info.pos.x,
        info.pos.y + 0.5,
        info.pos.z,
        info.xpValue,
        info.silverValue,
        1.0,
        this.rng,
        bossGold,
      );
      this.pickupSystem.triggerMagnetAll();
      this.bossVictoryDelay = BOSS_VICTORY_DELAY;
      this.menu.showToast('BOSS DEFEATED!', 'gold');
      return;
    }

    if (info.isElite) {
      this.runStats.elitesKilled += 1;
      const eliteGold = Math.round(this.rng.int(35, 55) * goldMult);
      const eliteHealthChance = Math.min(1, 0.45 + this.effectiveStats.healthDropChance);
      this.pickupSystem.spawnLoot(
        info.pos.x,
        info.pos.y + 0.3,
        info.pos.z,
        info.xpValue,
        info.silverValue,
        eliteHealthChance,
        this.rng,
        eliteGold,
      );
      return;
    }

    const cfg = ENEMY_MAP[info.archetype];
    const silverDrop = this.rng.chance(cfg.silverChance) ? info.silverValue : 0;
    const goldDrop = this.rng.chance(0.55) ? Math.round(this.rng.int(4, 9) * goldMult) : 0;
    const regularHealthChance = Math.min(1, 0.045 + this.effectiveStats.healthDropChance);
    this.pickupSystem.spawnLoot(
      info.pos.x,
      info.pos.y + 0.25,
      info.pos.z,
      info.xpValue,
      silverDrop,
      regularHealthChance,
      this.rng,
      goldDrop,
    );
  }

  private processFrameEvents(events: FrameEvents): void {
    if (events.vfx.length > 0) {
      this.renderer.getVfxSystem().spawnEvents(events.vfx);
    }
    if (events.audio.length > 0) {
      this.soundManager.playEvents(events.audio);
    }
    if (events.popups.length > 0) {
      this.hudCanvas.pushPopups(events.popups);
      for (let i = 0; i < events.popups.length; i++) {
        const p = events.popups[i];
        if (p.amount > 0 && !p.isHeal && !p.label) {
          if (p.isPlayerDamage) {
            this.runStats.damageTaken += p.amount;
          } else {
            this.runStats.damageDealt += p.amount;
          }
        }
      }
    }
    if (events.playerHurt) {
      this.hudCanvas.triggerHitFlash(0.95);
    }
    if (events.cameraShake > 0) {
      this.renderer.addCameraShake(events.cameraShake);
    }
    if (events.hitstop > 0) {
      this.hitstopTimer = Math.max(this.hitstopTimer, events.hitstop);
    }

    this.runStats.silverEarned = Math.max(
      0,
      Math.round(this.player.silver * this.getRunSilverMultiplier()),
    );
    this.updateRunScore();
  }

  // ---------------------------------------------------------------------------
  // Renderer, HUD & Stats Sync Helpers
  // ---------------------------------------------------------------------------

  private syncRenderer(dt: number): void {
    const pools = this.renderer.getInstancedPools();
    const vfx = this.renderer.getVfxSystem();

    this.renderer.updatePlayer(this.player, this.animTime, dt);
    this.renderer.updateInteractables(this.interactables.getEntities(), this.animTime);
    this.renderer.updateBoss(this.enemySystem.getBoss(), this.animTime);
    this.renderer.updateCamera(this.player, this.terrain, dt);

    pools.syncEnemies(this.enemySystem.getEnemies(), this.animTime);
    pools.syncPickups(this.pickupSystem.getPickups(), this.animTime);

    // Combine player weapon projectiles + enemy/boss projectiles without allocations
    this.combinedProjectiles.length = 0;
    const wepProj = this.weaponSystem.getProjectiles();
    for (let i = 0; i < wepProj.length; i++) this.combinedProjectiles.push(wepProj[i]);
    const enemyProj = this.enemySystem.getEnemyProjectiles();
    for (let i = 0; i < enemyProj.length; i++) this.combinedProjectiles.push(enemyProj[i]);
    pools.syncProjectiles(this.combinedProjectiles, this.animTime);

    pools.syncOrbitBlades(this.weaponSystem.getOrbitBladePositions(), this.animTime);

    // Combine weapon ground hazards + boss hazards without allocations
    this.combinedHazards.length = 0;
    const wepHaz = this.weaponSystem.getHazards();
    for (let i = 0; i < wepHaz.length; i++) this.combinedHazards.push(wepHaz[i]);
    const bossHaz = this.enemySystem.getBossHazards();
    for (let i = 0; i < bossHaz.length; i++) this.combinedHazards.push(bossHaz[i]);
    vfx.syncHazards(this.combinedHazards, this.animTime);

    // Sync persistent Holy Aura ring around player
    const holySlot = this.player.weapons.find((w) => w.id === 'holy_aura');
    if (holySlot) {
      const wep = computeWeaponStats('holy_aura', holySlot.level, holySlot.rarityBonus);
      vfx.updateHolyAura(this.player.pos, wep.area * this.effectiveStats.areaMult, true, this.animTime);
    } else {
      vfx.updateHolyAura(this.player.pos, 0, false, this.animTime);
    }
  }

  private syncHud(): void {
    const boss = this.enemySystem.getBoss();
    const chestCost = this.getEffectiveChestGoldCost();
    const nearest =
      this.phase === 'PLAYING'
        ? this.interactables.getNearestPrompt(this.player.pos, chestCost)
        : null;

    // Detect active Charge Shrine progress bar if player is near/inside one
    let chargeShrineProgress: { label: string; progress: number } | null = null;
    if (this.phase === 'PLAYING') {
      const allInteractables = this.interactables.getEntities();
      for (let i = 0; i < allInteractables.length; i++) {
        const e = allInteractables[i];
        if (e.kind !== 'shrine' || e.shrineType !== 'charge' || e.used) continue;
        const dx = this.player.pos.x - e.pos.x;
        const dz = this.player.pos.z - e.pos.z;
        const maxDist = e.radius + 1.5;
        if (dx * dx + dz * dz <= maxDist * maxDist) {
          chargeShrineProgress = {
            label: 'Charging Shrine',
            progress: e.chargeProgress,
          };
          break;
        }
      }
    }

    const interactPrompt =
      nearest && nearest.keyHint === 'E'
        ? {
            label: nearest.label,
            keyHint: nearest.keyHint,
          }
        : nearest && !chargeShrineProgress
          ? {
              label: nearest.label,
              keyHint: nearest.keyHint,
            }
          : null;

    const activeChallengeCfg = this.getActiveChallengeConfig();
    const hudData: HudUpdateData = {
      stageIndex: this.stageIndex,
      stageName: this.currentBiome.name,
      tier: this.activeTier,
      challengeTag: activeChallengeCfg ? activeChallengeCfg.shortTag : null,
      finalSwarmActive: this.runStats.finalSwarmActive,
      sealedWeaponsTimer: this.player.sealedWeaponsTimer,
      isEndless: this.isEndless,
      stageTimeRemaining: Math.max(
        0,
        this.getEffectiveStageDuration() - this.runStats.stageTimeElapsed,
      ),
      timeElapsed: this.runStats.timeElapsed,
      level: this.player.level,
      xp: this.player.xp,
      xpToNext: this.player.xpToNext,
      hp: this.player.hp,
      maxHp: this.player.maxHp,
      armor: this.effectiveStats.armor,
      kills: this.runStats.kills,
      silver: Math.round(this.player.silver),
      gold: Math.round(this.player.gold),
      skips: this.player.skips,
      banishes: this.player.banishes,
      curseLevel: this.runStats.curseLevel,
      rerolls: this.player.rerolls,
      muted: this.soundManager.isMuted(),
      isPointerLocked: this.inputManager.isPointerLocked(),
      weapons: this.player.weapons,
      tomes: this.player.tomes,
      relics: this.player.relics,
      boss:
        boss && boss.alive
          ? {
              name: boss.name,
              title: boss.title,
              hp: boss.hp,
              maxHp: boss.maxHp,
              phase: boss.phase,
            }
          : null,
      interactPrompt,
      chargeShrineProgress,
      portalReady: this.runStats.portalReady && !this.runStats.bossSummoned,
      speedDamageBonusPct:
        this.effectiveStats.speedToDamagePct > 0 ? this.player.speedDamageBonus * 100 : 0,
    };

    this.menu.updateHud(hudData);
  }

  private renderHudCanvas(dt: number, active: boolean): void {
    if (!active) {
      this.hudCanvas.render(
        {
          active: false,
          time: this.animTime,
          playerPos: this.player.pos,
          playerYaw: this.player.yaw,
          playerHp: this.player.hp,
          playerMaxHp: this.player.maxHp,
          horizontalSpeed: 0,
          baseMoveSpeed: this.effectiveStats.moveSpeed,
          isSliding: false,
          bhopChain: 0,
          isPointerLocked: false,
          arenaRadius: this.terrain.arenaRadius,
          enemies: this.hudEnemies,
          interactables: this.hudInteractables,
          boss: null,
          projectToScreen: this.boundProjectToScreen,
        },
        dt,
      );
      return;
    }

    // Update reusable minimap enemy buffer
    const enemies = this.enemySystem.getEnemies();
    this.hudEnemies.length = enemies.length;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      const slot = this.hudEnemies[i];
      if (slot) {
        slot.x = e.pos.x;
        slot.z = e.pos.z;
        slot.isElite = e.isElite;
      } else {
        this.hudEnemies[i] = { x: e.pos.x, z: e.pos.z, isElite: e.isElite };
      }
    }

    // Update reusable minimap interactable buffer
    const items = this.interactables.getEntities();
    this.hudInteractables.length = items.length;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const slot = this.hudInteractables[i];
      if (slot) {
        slot.x = it.pos.x;
        slot.z = it.pos.z;
        slot.kind = it.kind;
        slot.used = it.used;
        slot.active = it.active;
        slot.shrineType = it.shrineType;
      } else {
        this.hudInteractables[i] = {
          x: it.pos.x,
          z: it.pos.z,
          kind: it.kind,
          used: it.used,
          active: it.active,
          shrineType: it.shrineType,
        };
      }
    }

    const boss = this.enemySystem.getBoss();
    if (boss && boss.alive) {
      this.hudBoss.x = boss.pos.x;
      this.hudBoss.y = boss.pos.y;
      this.hudBoss.z = boss.pos.z;
      this.hudBoss.alive = true;
    } else {
      this.hudBoss.alive = false;
    }

    this.hudCanvas.render(
      {
        active: true,
        time: this.animTime,
        playerPos: this.player.pos,
        playerYaw: this.player.yaw,
        playerHp: this.player.hp,
        playerMaxHp: this.player.maxHp,
        horizontalSpeed: this.player.horizontalSpeed,
        baseMoveSpeed: this.effectiveStats.moveSpeed,
        isSliding: this.player.isSliding,
        bhopChain: this.playerController.getBhopChain(),
        isPointerLocked: this.inputManager.isPointerLocked(),
        arenaRadius: this.terrain.arenaRadius,
        enemies: this.hudEnemies,
        interactables: this.hudInteractables,
        boss: this.hudBoss.alive ? this.hudBoss : null,
        projectToScreen: this.boundProjectToScreen,
      },
      dt,
    );
  }

  private getActiveChallengeConfig() {
    return this.activeChallengeId ? CHALLENGE_MAP[this.activeChallengeId] : undefined;
  }

  private getEffectiveStageDuration(): number {
    return this.getActiveChallengeConfig()?.stageDurationOverride ?? this.currentBiome.stageDuration;
  }

  private getBossTriggerTime(): number {
    const stageDuration = this.getEffectiveStageDuration();
    return this.getActiveChallengeConfig()?.bossEarlySpawnSec ?? stageDuration;
  }

  private getMaxTomeSlots(): number {
    return this.getActiveChallengeConfig()?.maxTomeSlotsOverride ?? MAX_TOME_SLOTS;
  }

  private getShopPriceMult(): number {
    const challengePriceMult = this.getActiveChallengeConfig()?.priceMult ?? 1;
    const discountMult = Math.max(0.45, 1 - (this.effectiveStats?.discountPct ?? 0));
    return challengePriceMult * discountMult;
  }

  private getGoldDropMult(): number {
    const challengeGoldMult = this.getActiveChallengeConfig()?.goldDropMult ?? 1;
    const relicGoldMult = this.effectiveStats?.goldMult ?? 1;
    return challengeGoldMult * relicGoldMult;
  }

  private buildDiscountedMicrowaveState(entity: InteractableEntity) {
    const state = buildMicrowaveState(entity, this.player);
    const discountMult = Math.max(0.45, 1 - (this.effectiveStats?.discountPct ?? 0));
    state.sacrificeCostGold = Math.max(10, Math.round(state.sacrificeCostGold * discountMult));
    state.overclockCostGold = Math.max(10, Math.round(state.overclockCostGold * discountMult));
    return state;
  }

  private getEffectiveChestGoldCost(): number {
    return Math.max(
      10,
      Math.round(getChestGoldCost(this.runStats.chestsOpened) * this.getShopPriceMult()),
    );
  }

  private getEffectiveMerchantRefreshCost(): number {
    return Math.max(10, Math.round(MERCHANT_REFRESH_COST * this.getShopPriceMult()));
  }

  private getRunSilverMultiplier(): number {
    const tierMult = TIER_MAP[this.activeTier]?.silverMult ?? 1;
    const challengeMult = this.getActiveChallengeConfig()?.silverMult ?? 1;
    return tierMult * challengeMult;
  }

  private getEffectiveStatsOptions() {
    const milestones = computeQuestMilestoneBonuses(this.saveData.completedQuests.length);
    return {
      challengeId: this.activeChallengeId,
      completedChallengeCount: this.saveData.completedChallenges.length,
      questMilestoneSilverBonus: milestones.silverMultBonus,
    };
  }

  private getEnemyRunModifiers(): EnemyRunModifiers {
    return {
      tier: this.activeTier,
      challengeId: this.activeChallengeId,
      finalSwarmActive: this.runStats.finalSwarmActive,
    };
  }

  private recomputeStats(horizontalSpeed: number): EffectiveStats {
    const cfg = CHARACTER_MAP[this.player.characterId] ?? CHARACTER_MAP.sir_bonk;
    return computeEffectiveStats(
      cfg,
      this.saveData.metaUpgrades,
      this.player.tomes,
      this.player.relics,
      horizontalSpeed,
      this.player.shrineBonuses,
      this.getEffectiveStatsOptions(),
    );
  }

  private syncMaxHp(newMaxHp: number, prevMaxHp?: number): void {
    const oldMax = prevMaxHp ?? this.player.maxHp;
    this.player.maxHp = Math.max(1, Math.round(newMaxHp));
    if (this.player.maxHp > oldMax) {
      this.player.hp = Math.min(this.player.maxHp, this.player.hp + (this.player.maxHp - oldMax));
    } else if (this.player.hp > this.player.maxHp) {
      this.player.hp = this.player.maxHp;
    }
  }

  private getCurrentDifficultyMult(): number {
    const stageDuration = Math.max(1, this.getEffectiveStageDuration());
    const timeRamp = 1 + (this.runStats.stageTimeElapsed / stageDuration) * 1.15;
    const stageRamp = 1 + this.stageIndex * 0.42;
    const endlessExtra = this.isEndless
      ? 1 + Math.max(0, this.runStats.stageTimeElapsed - stageDuration) / 180
      : 1;
    return timeRamp * stageRamp * endlessExtra * (1 + this.player.shrineBonuses.curseDifficultyMult);
  }

  private updateRunScore(): void {
    this.runStats.score = Math.round(
      this.runStats.kills * 25 +
        this.runStats.elitesKilled * 150 +
        this.runStats.bossesKilled * 1500 +
        this.runStats.potsBroken * 15 +
        this.runStats.chestsOpened * 120 +
        this.runStats.shrinesActivated * 100 +
        this.runStats.timeElapsed * 5 +
        this.runStats.maxSpeed * 10 +
        this.highestBhopChain * 50,
    );
  }
}
