import { CHARACTERS, CHARACTER_MAP } from '../data/characters';
import { BIOMES, BIOME_MAP, BIOME_ORDER } from '../data/biomes';
import { CHALLENGES, CHALLENGE_MAP, CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR } from '../data/challenges';
import { BOSS_MAP } from '../data/enemies';
import { META_UPGRADES, getMetaUpgradeCost } from '../data/metaUpgrades';
import { QUESTS, QUEST_MILESTONES, getQuestProgress } from '../data/quests';
import { RELICS, RELIC_MAP } from '../data/relics';
import { TIERS, TIER_MAP } from '../data/tiers';
import { TOME_MAP } from '../data/tomes';
import { WEAPON_MAP } from '../data/weapons';
import type {
  BiomeId,
  ChallengeId,
  CharacterConfig,
  CharacterId,
  ChestReward,
  DraftOption,
  GamePhase,
  GameSettings,
  MerchantOffer,
  MetaUpgradeId,
  MicrowaveState,
  MoaiOption,
  QuestId,
  RelicId,
  RunStats,
  SaveData,
  ShrineBoon,
  ShrineType,
  TierLevel,
  TomeSlot,
  WeaponBreakdownEntry,
  WeaponSlot,
} from '../types';

export interface PauseSnapshot {
  characterId: CharacterId;
  stageName: string;
  stageIndex: number;
  tier: TierLevel;
  challengeTag: string | null;
  isEndless: boolean;
  timeElapsed: number;
  level: number;
  kills: number;
  gold: number;
  silver: number;
  weapons: readonly WeaponSlot[];
  tomes: readonly TomeSlot[];
  relics: Partial<Record<RelicId, number>>;
  breakdown: readonly WeaponBreakdownEntry[];
}

export interface MenuCallbacks {
  onPlay(characterId: CharacterId): void;
  onSelectCharacter(characterId: CharacterId): void;
  onUnlockCharacter(characterId: CharacterId): void;
  onSelectRunConfig(biomeId: BiomeId, tier: TierLevel, challengeId: ChallengeId | null): void;
  onClaimQuest(questId: QuestId): void;
  onClaimAllQuests(): void;
  onBuyMetaUpgrade(id: MetaUpgradeId): void;
  onResetMetaUpgrades(): void;
  onUpdateSettings(partial: Partial<GameSettings>): void;
  onPickDraft(index: number): void;
  onRerollDraft(): void;
  onSkipDraft(): void;
  onBanishDraft(index: number): void;
  onPickShrineBoon(boon: ShrineBoon): void;
  onCloseChest(): void;
  onMicrowaveCook(targetRelicId: RelicId, sacrificeRelicId: RelicId | null): void;
  onCloseMicrowave(): void;
  onBuyMerchantOffer(offerId: string): void;
  onRefreshMerchant(): void;
  onCloseMerchant(): void;
  onPickMoai(index: number): void;
  onSkipMoai(): void;
  onBanishMoai(index: number): void;
  onResume(): void;
  onRestart(): void;
  onQuitToMenu(): void;
  onProceedStage(): void;
  onEnterEndless(): void;
  onRequestPointerLock(): void;
  onToggleMute(): void;
  onUiHover(): void;
  onMenuTabChange(tab: string, isOpen: boolean): void;
  onMenuHeroSpin(deltaYaw: number): void;
  onMenuHeroEmote(): void;
}

export interface HudUpdateData {
  stageIndex: number;
  stageName: string;
  tier: TierLevel;
  challengeTag: string | null;
  finalSwarmActive: boolean;
  sealedWeaponsTimer: number;
  isEndless: boolean;
  stageTimeRemaining: number;
  timeElapsed: number;
  level: number;
  xp: number;
  xpToNext: number;
  hp: number;
  maxHp: number;
  armor: number;
  kills: number;
  silver: number;
  gold: number;
  skips: number;
  banishes: number;
  curseLevel: number;
  rerolls: number;
  muted: boolean;
  isPointerLocked: boolean;
  weapons: readonly WeaponSlot[];
  tomes: readonly TomeSlot[];
  relics: Partial<Record<RelicId, number>>;
  boss: { name: string; title: string; hp: number; maxHp: number; phase: 1 | 2 } | null;
  interactPrompt: { label: string; keyHint: string; cost?: number } | null;
  chargeShrineProgress: { label: string; progress: number } | null;
  portalReady: boolean;
  speedDamageBonusPct?: number;
}

type MenuPanelTab =
  | 'none'
  | 'stages'
  | 'quests'
  | 'characters'
  | 'shop'
  | 'settings'
  | 'bestruns'
  | 'controls';

type NavRailTab = 'characters' | 'stages' | 'shop' | 'quests' | 'bestruns' | 'settings';
type PauseTab = 'overview' | 'settings' | 'controls';

const SVG_NS = 'http://www.w3.org/2000/svg';

interface SvgShapeSpec {
  tag: 'path' | 'circle' | 'rect' | 'polygon' | 'line' | 'polyline' | 'ellipse' | 'g';
  attrs?: Record<string, string | number>;
  children?: readonly SvgShapeSpec[];
}

function createSvg(
  viewBox: string,
  shapes: readonly SvgShapeSpec[],
  className?: string,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', 'none');
  svg.setAttribute('aria-hidden', 'true');
  if (className) svg.setAttribute('class', className);

  const appendSpecs = (parent: Element, specs: readonly SvgShapeSpec[]) => {
    for (const spec of specs) {
      const el = document.createElementNS(SVG_NS, spec.tag);
      if (spec.attrs) {
        for (const [key, value] of Object.entries(spec.attrs)) {
          el.setAttribute(key, String(value));
        }
      }
      if (spec.children) appendSpecs(el, spec.children);
      parent.appendChild(el);
    }
  };

  appendSpecs(svg, shapes);
  return svg;
}

function createLogoEmblemSvg(): SVGSVGElement {
  return createSvg(
    '0 0 44 44',
    [
      // Forged stone shield backing
      {
        tag: 'polygon',
        attrs: {
          points: '22,3 39,10 36,30 22,41 8,30 5,10',
          fill: '#231f2d',
          stroke: '#f5b32e',
          'stroke-width': 2.4,
          'stroke-linejoin': 'round',
        },
      },
      // Crossed hammer handles
      {
        tag: 'line',
        attrs: {
          x1: 12,
          y1: 31,
          x2: 31,
          y2: 12,
          stroke: '#b6783c',
          'stroke-width': 3.4,
          'stroke-linecap': 'round',
        },
      },
      {
        tag: 'line',
        attrs: {
          x1: 32,
          y1: 31,
          x2: 13,
          y2: 12,
          stroke: '#9c622e',
          'stroke-width': 3.4,
          'stroke-linecap': 'round',
        },
      },
      // Left hammer head
      {
        tag: 'polygon',
        attrs: {
          points: '10,13 18,7 22,12 14,18',
          fill: '#ffd95e',
          stroke: '#07060a',
          'stroke-width': 1.6,
          'stroke-linejoin': 'round',
        },
      },
      // Right hammer head
      {
        tag: 'polygon',
        attrs: {
          points: '34,13 26,7 22,12 30,18',
          fill: '#ff7a2b',
          stroke: '#07060a',
          'stroke-width': 1.6,
          'stroke-linejoin': 'round',
        },
      },
      // Center golden rivet star
      {
        tag: 'polygon',
        attrs: {
          points: '22,17 25.5,21.5 22,26 18.5,21.5',
          fill: '#fff0a6',
          stroke: '#07060a',
          'stroke-width': 1.3,
        },
      },
    ],
    'mb-logo-emblem-svg',
  );
}

function createRealmCrestSvg(): SVGSVGElement {
  return createSvg(
    '0 0 20 20',
    [
      {
        tag: 'path',
        attrs: {
          d: 'M10 2 L17 6 L15.5 14.5 L10 18 L4.5 14.5 L3 6 Z',
          fill: 'rgba(245, 179, 46, 0.2)',
          stroke: '#ffd95e',
          'stroke-width': 1.7,
          'stroke-linejoin': 'round',
        },
      },
      {
        tag: 'path',
        attrs: {
          d: 'M10 5.5 C12 7.8 12.6 9.5 12 11.4 C11.5 12.8 10.6 13.5 10 14 C9.4 13.5 8.5 12.8 8 11.4 C7.4 9.5 8 7.8 10 5.5 Z',
          fill: '#ff8a2b',
        },
      },
      {
        tag: 'circle',
        attrs: { cx: 10, cy: 11, r: 1.4, fill: '#fff1a8' },
      },
    ],
    'mb-svg-icon mb-crest-icon',
  );
}

function createSilverCoinSvg(): SVGSVGElement {
  return createSvg(
    '0 0 20 20',
    [
      {
        tag: 'circle',
        attrs: {
          cx: 10,
          cy: 10,
          r: 8,
          fill: '#b9c6db',
          stroke: '#090b12',
          'stroke-width': 1.8,
        },
      },
      {
        tag: 'circle',
        attrs: {
          cx: 10,
          cy: 10,
          r: 5.5,
          fill: '#dde6f5',
          stroke: '#6c7c99',
          'stroke-width': 1.1,
        },
      },
      {
        tag: 'polygon',
        attrs: {
          points: '10,5.5 12.8,10 10,14.5 7.2,10',
          fill: '#ffffff',
        },
      },
    ],
    'mb-svg-icon mb-coin-icon',
  );
}

function createAudioIconSvg(muted: boolean): SVGSVGElement {
  if (muted) {
    return createSvg(
      '0 0 20 20',
      [
        {
          tag: 'polygon',
          attrs: {
            points: '3,7.5 6.8,7.5 11.2,4 11.2,16 6.8,12.5 3,12.5',
            fill: 'currentColor',
          },
        },
        {
          tag: 'line',
          attrs: {
            x1: 13.8,
            y1: 7.2,
            x2: 18,
            y2: 12.8,
            stroke: 'currentColor',
            'stroke-width': 2.1,
            'stroke-linecap': 'round',
          },
        },
        {
          tag: 'line',
          attrs: {
            x1: 18,
            y1: 7.2,
            x2: 13.8,
            y2: 12.8,
            stroke: 'currentColor',
            'stroke-width': 2.1,
            'stroke-linecap': 'round',
          },
        },
      ],
      'mb-svg-icon',
    );
  }
  return createSvg(
    '0 0 20 20',
    [
      {
        tag: 'polygon',
        attrs: {
          points: '3,7.5 6.8,7.5 11.2,4 11.2,16 6.8,12.5 3,12.5',
          fill: 'currentColor',
        },
      },
      {
        tag: 'path',
        attrs: {
          d: 'M13.5 7.2 C15 8.5 15 11.5 13.5 12.8',
          stroke: 'currentColor',
          'stroke-width': 1.9,
          'stroke-linecap': 'round',
        },
      },
      {
        tag: 'path',
        attrs: {
          d: 'M15.8 5 C18.2 7.4 18.2 12.6 15.8 15',
          stroke: 'currentColor',
          'stroke-width': 1.9,
          'stroke-linecap': 'round',
        },
      },
    ],
    'mb-svg-icon',
  );
}

function createPlayEmblemSvg(): SVGSVGElement {
  return createSvg(
    '0 0 26 26',
    [
      {
        tag: 'polygon',
        attrs: {
          points: '5,4 22,13 5,22 8.2,13',
          fill: '#1f1103',
          stroke: '#fff2be',
          'stroke-width': 1.4,
          'stroke-linejoin': 'round',
        },
      },
    ],
    'mb-play-emblem-svg',
  );
}

function createNavIconSvg(kind: NavRailTab | 'controls'): SVGSVGElement {
  switch (kind) {
    case 'characters':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M10 2.5 L16 5.2 V10.2 C16 14 13.4 16.6 10 18 C6.6 16.6 4 14 4 10.2 V5.2 Z',
              stroke: 'currentColor',
              'stroke-width': 1.8,
              fill: 'rgba(255, 217, 94, 0.14)',
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M6.8 8.6 H13.2 M10 8.6 V14',
              stroke: 'currentColor',
              'stroke-width': 1.8,
              'stroke-linecap': 'round',
            },
          },
        ],
        'mb-svg-icon',
      );
    case 'stages':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'polygon',
            attrs: {
              points: '2.5,5 7.5,3 12.5,5 17.5,3 17.5,15 12.5,17 7.5,15 2.5,17',
              stroke: 'currentColor',
              'stroke-width': 1.7,
              fill: 'rgba(56, 226, 255, 0.12)',
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'line',
            attrs: { x1: 7.5, y1: 3.3, x2: 7.5, y2: 14.8, stroke: 'currentColor', 'stroke-width': 1.4 },
          },
          {
            tag: 'line',
            attrs: { x1: 12.5, y1: 5.2, x2: 12.5, y2: 16.7, stroke: 'currentColor', 'stroke-width': 1.4 },
          },
        ],
        'mb-svg-icon',
      );
    case 'shop':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M3 7.5 H17 L14.5 11.5 H6.5 L4.5 10 Z',
              fill: 'rgba(52, 232, 136, 0.2)',
              stroke: 'currentColor',
              'stroke-width': 1.7,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M7 11.5 L5.5 16.5 H14.5 L13 11.5',
              stroke: 'currentColor',
              'stroke-width': 1.7,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M10 3 V5.5 M7.5 4.2 L10 3 L12.5 4.2',
              stroke: 'currentColor',
              'stroke-width': 1.6,
              'stroke-linecap': 'round',
            },
          },
        ],
        'mb-svg-icon',
      );
    case 'quests':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'rect',
            attrs: {
              x: 4,
              y: 3,
              width: 12,
              height: 14,
              rx: 2,
              fill: 'rgba(245, 179, 46, 0.14)',
              stroke: 'currentColor',
              'stroke-width': 1.7,
            },
          },
          {
            tag: 'line',
            attrs: { x1: 7, y1: 7, x2: 13, y2: 7, stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' },
          },
          {
            tag: 'line',
            attrs: { x1: 7, y1: 10.5, x2: 13, y2: 10.5, stroke: 'currentColor', 'stroke-width': 1.7, 'stroke-linecap': 'round' },
          },
          {
            tag: 'circle',
            attrs: { cx: 12.2, cy: 13.8, r: 1.6, fill: '#ff6b2b' },
          },
        ],
        'mb-svg-icon',
      );
    case 'bestruns':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M3 14.5 L4.5 6.5 L8.2 10 L10 4.5 L11.8 10 L15.5 6.5 L17 14.5 Z',
              fill: 'rgba(255, 217, 94, 0.22)',
              stroke: 'currentColor',
              'stroke-width': 1.7,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'line',
            attrs: { x1: 4, y1: 17, x2: 16, y2: 17, stroke: 'currentColor', 'stroke-width': 1.9, 'stroke-linecap': 'round' },
          },
        ],
        'mb-svg-icon',
      );
    case 'settings':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'circle',
            attrs: { cx: 10, cy: 10, r: 3.1, stroke: 'currentColor', 'stroke-width': 1.8 },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M10 2.6 V4.8 M10 15.2 V17.4 M2.6 10 H4.8 M15.2 10 H17.4 M4.8 4.8 L6.4 6.4 M13.6 13.6 L15.2 15.2 M15.2 4.8 L13.6 6.4 M6.4 13.6 L4.8 15.2',
              stroke: 'currentColor',
              'stroke-width': 2.1,
              'stroke-linecap': 'round',
            },
          },
        ],
        'mb-svg-icon',
      );
    case 'controls':
      return createSvg(
        '0 0 20 20',
        [
          {
            tag: 'rect',
            attrs: {
              x: 2.5,
              y: 5,
              width: 15,
              height: 10,
              rx: 2.4,
              fill: 'rgba(255, 217, 94, 0.14)',
              stroke: 'currentColor',
              'stroke-width': 1.7,
            },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M5.5 8.5 H7.2 M9.1 8.5 H10.8 M12.7 8.5 H14.4 M6.5 11.8 H13.5',
              stroke: 'currentColor',
              'stroke-width': 1.7,
              'stroke-linecap': 'round',
            },
          },
        ],
        'mb-svg-icon',
      );
  }
}

function createHeroClassSvg(charId: CharacterId, className = 'mb-hero-class-svg'): SVGSVGElement {
  switch (charId) {
    case 'sir_bonk':
      return createSvg(
        '0 0 32 32',
        [
          {
            tag: 'line',
            attrs: { x1: 8, y1: 25, x2: 20, y2: 13, stroke: 'currentColor', 'stroke-width': 3.4, 'stroke-linecap': 'round' },
          },
          {
            tag: 'polygon',
            attrs: {
              points: '13,9 21,4 28,11 20,17',
              fill: 'currentColor',
              stroke: '#07060a',
              'stroke-width': 1.8,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'circle',
            attrs: { cx: 20.5, cy: 10.5, r: 1.7, fill: '#ffe066' },
          },
        ],
        className,
      );
    case 'foxy':
      return createSvg(
        '0 0 32 32',
        [
          {
            tag: 'line',
            attrs: { x1: 8, y1: 26, x2: 19, y2: 15, stroke: 'currentColor', 'stroke-width': 3.2, 'stroke-linecap': 'round' },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M21 5 C25 8.5 26 12.6 23.2 15.8 C21.2 18 17.6 17.4 16.5 14.8 C15.4 12.2 17.2 8.2 21 5 Z',
              fill: '#ffef7a',
              stroke: '#07060a',
              'stroke-width': 1.7,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M21 9.5 C22.8 11.4 22.8 13.6 21 14.8 C19.4 13.8 19.4 11.4 21 9.5 Z',
              fill: '#ff521b',
            },
          },
        ],
        className,
      );
    case 'skelly':
      return createSvg(
        '0 0 32 32',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M8 23 C8 12 14 7 25 8 C19 12 16 16 14 24 Z',
              fill: 'currentColor',
              stroke: '#07060a',
              'stroke-width': 1.8,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'circle',
            attrs: { cx: 24.5, cy: 8.5, r: 2.3, fill: 'currentColor', stroke: '#07060a', 'stroke-width': 1.4 },
          },
          {
            tag: 'circle',
            attrs: { cx: 9.5, cy: 23.5, r: 2.3, fill: 'currentColor', stroke: '#07060a', 'stroke-width': 1.4 },
          },
        ],
        className,
      );
    case 'cl4nk':
      return createSvg(
        '0 0 32 32',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M6 12 H25 V16 H17 L15 20 H11 L9 25 H5.5 L7.8 17.5 L6 16 Z',
              fill: 'currentColor',
              stroke: '#07060a',
              'stroke-width': 1.7,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'circle',
            attrs: { cx: 14.2, cy: 14.8, r: 2.4, fill: '#38f2e6', stroke: '#07060a', 'stroke-width': 1.3 },
          },
          {
            tag: 'line',
            attrs: { x1: 24, y1: 10, x2: 27, y2: 10, stroke: '#ffe066', 'stroke-width': 1.8, 'stroke-linecap': 'round' },
          },
        ],
        className,
      );
    case 'megachad':
      return createSvg(
        '0 0 32 32',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M16 4 L26 8.5 V16.2 C26 22.2 21.5 26 16 28.2 C10.5 26 6 22.2 6 16.2 V8.5 Z',
              fill: 'currentColor',
              stroke: '#07060a',
              'stroke-width': 1.9,
              'stroke-linejoin': 'round',
            },
          },
          {
            tag: 'polygon',
            attrs: {
              points: '16,9.5 20.5,15.5 16,22 11.5,15.5',
              fill: '#3ef298',
              stroke: '#07060a',
              'stroke-width': 1.4,
            },
          },
        ],
        className,
      );
    case 'ninja':
      return createSvg(
        '0 0 32 32',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M7 25 L12 20 M10.5 18.5 L14 22',
              stroke: '#ff5270',
              'stroke-width': 2.8,
              'stroke-linecap': 'round',
            },
          },
          {
            tag: 'path',
            attrs: {
              d: 'M12.5 19.5 C16.5 15 21 10.5 26.5 5.5 C25.2 12 20.6 17.4 14.5 21.4 Z',
              fill: '#e2f7ff',
              stroke: '#07060a',
              'stroke-width': 1.6,
              'stroke-linejoin': 'round',
            },
          },
        ],
        className,
      );
  }
}

function createBiomeBannerSvg(biomeId: BiomeId): SVGSVGElement {
  if (biomeId === 'highlands') {
    return createSvg(
      '0 0 180 54',
      [
        { tag: 'rect', attrs: { x: 0, y: 0, width: 180, height: 54, fill: '#28588f' } },
        { tag: 'rect', attrs: { x: 0, y: 24, width: 180, height: 30, fill: '#4e87b8', opacity: 0.45 } },
        { tag: 'circle', attrs: { cx: 146, cy: 14, r: 9, fill: '#fff1b8', opacity: 0.92 } },
        { tag: 'circle', attrs: { cx: 146, cy: 14, r: 14, fill: '#ffe388', opacity: 0.2 } },
        { tag: 'polygon', attrs: { points: '0,44 36,16 74,40 112,12 152,36 180,22 180,54 0,54', fill: '#2a4d3f' } },
        { tag: 'polygon', attrs: { points: '0,48 48,30 98,44 148,32 180,44 180,54 0,54', fill: '#3f7d41' } },
        // Blocky spruce trees
        { tag: 'polygon', attrs: { points: '18,46 25,29 32,46', fill: '#193b25' } },
        { tag: 'polygon', attrs: { points: '34,48 40,34 46,48', fill: '#1f4a2e' } },
        { tag: 'polygon', attrs: { points: '124,47 131,30 138,47', fill: '#183824' } },
        { tag: 'polygon', attrs: { points: '152,48 159,31 166,48', fill: '#235132' } },
        // Golden ruins torch spark
        { tag: 'rect', attrs: { x: 84, y: 31, width: 10, height: 14, fill: '#5d636e' } },
        { tag: 'rect', attrs: { x: 87, y: 26, width: 4, height: 5, fill: '#ffd44a' } },
      ],
      'mb-biome-banner-svg',
    );
  }
  if (biomeId === 'dunes') {
    return createSvg(
      '0 0 180 54',
      [
        { tag: 'rect', attrs: { x: 0, y: 0, width: 180, height: 54, fill: '#8c3b1f' } },
        { tag: 'rect', attrs: { x: 0, y: 22, width: 180, height: 32, fill: '#d9853b', opacity: 0.55 } },
        { tag: 'circle', attrs: { cx: 144, cy: 15, r: 10, fill: '#ffe07d' } },
        { tag: 'circle', attrs: { cx: 144, cy: 15, r: 16, fill: '#ffae3b', opacity: 0.24 } },
        // Stepped sandstone pyramid
        { tag: 'polygon', attrs: { points: '44,44 86,12 128,44', fill: '#a65e2d' } },
        { tag: 'polygon', attrs: { points: '86,12 128,44 96,44', fill: '#753d1d' } },
        // Obelisk
        { tag: 'polygon', attrs: { points: '24,44 27,20 31,44', fill: '#6e371a' } },
        // Rolling dunes
        { tag: 'path', attrs: { d: 'M0 42 Q42 32 90 42 T180 38 V54 H0 Z', fill: '#d4944e' } },
        { tag: 'path', attrs: { d: 'M0 48 Q56 40 116 48 T180 46 V54 H0 Z', fill: '#b87232' } },
      ],
      'mb-biome-banner-svg',
    );
  }
  return createSvg(
    '0 0 180 54',
    [
      { tag: 'rect', attrs: { x: 0, y: 0, width: 180, height: 54, fill: '#15254a' } },
      { tag: 'rect', attrs: { x: 0, y: 22, width: 180, height: 32, fill: '#2c5b8c', opacity: 0.5 } },
      // Crescent moon & stars
      { tag: 'circle', attrs: { cx: 148, cy: 14, r: 8.5, fill: '#dff7ff' } },
      { tag: 'circle', attrs: { cx: 152, cy: 12, r: 7.2, fill: '#15254a' } },
      { tag: 'rect', attrs: { x: 24, y: 9, width: 2.5, height: 2.5, fill: '#b8f0ff' } },
      { tag: 'rect', attrs: { x: 64, y: 7, width: 2.5, height: 2.5, fill: '#ffffff' } },
      { tag: 'rect', attrs: { x: 112, y: 11, width: 2.5, height: 2.5, fill: '#7ceeff' } },
      // Glacial spires & frost citadel
      { tag: 'polygon', attrs: { points: '0,44 26,18 50,38 78,10 104,36 132,16 158,36 180,24 180,54 0,54', fill: '#2b476e' } },
      { tag: 'polygon', attrs: { points: '78,10 92,36 78,36', fill: '#5796c9', opacity: 0.7 } },
      // Citadel battlement
      { tag: 'rect', attrs: { x: 80, y: 24, width: 24, height: 22, fill: '#213452' } },
      { tag: 'rect', attrs: { x: 80, y: 20, width: 5, height: 4, fill: '#213452' } },
      { tag: 'rect', attrs: { x: 89.5, y: 20, width: 5, height: 4, fill: '#213452' } },
      { tag: 'rect', attrs: { x: 99, y: 20, width: 5, height: 4, fill: '#213452' } },
      { tag: 'rect', attrs: { x: 89.5, y: 31, width: 5, height: 7, fill: '#45f0ff' } },
      { tag: 'polygon', attrs: { points: '0,48 54,39 124,46 180,40 180,54 0,54', fill: '#a9d8f5' } },
    ],
    'mb-biome-banner-svg',
  );
}

function createThreatPipSvg(): SVGSVGElement {
  return createSvg(
    '0 0 14 14',
    [
      {
        tag: 'path',
        attrs: {
          d: 'M7 1.5 C10 1.5 12 3.6 12 6.4 C12 8.2 11 9.5 9.8 10.2 V12 H4.2 V10.2 C3 9.5 2 8.2 2 6.4 C2 3.6 4 1.5 7 1.5 Z',
          fill: 'currentColor',
          stroke: '#07060a',
          'stroke-width': 1.2,
        },
      },
      { tag: 'circle', attrs: { cx: 5.3, cy: 6.4, r: 1.1, fill: '#07060a' } },
      { tag: 'circle', attrs: { cx: 8.7, cy: 6.4, r: 1.1, fill: '#07060a' } },
    ],
    'mb-threat-pip-svg',
  );
}

function createChallengeSigilSvg(id: ChallengeId | 'none'): SVGSVGElement {
  switch (id) {
    case 'none':
      return createSvg(
        '0 0 16 16',
        [
          { tag: 'circle', attrs: { cx: 8, cy: 8, r: 5.5, stroke: 'currentColor', 'stroke-width': 1.6 } },
          { tag: 'circle', attrs: { cx: 8, cy: 8, r: 2, fill: 'currentColor' } },
        ],
        'mb-sigil-svg',
      );
    case 'fragile':
      return createSvg(
        '0 0 16 16',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M8 13.8 L3 8.8 C1.6 7.3 1.8 4.8 3.6 3.7 C5.1 2.8 6.9 3.4 8 4.8 C9.1 3.4 10.9 2.8 12.4 3.7 C14.2 4.8 14.4 7.3 13 8.8 Z',
              fill: 'currentColor',
            },
          },
          { tag: 'polyline', attrs: { points: '8,4.6 6.8,7.6 9.1,9 7.6,12.2', stroke: '#0b0a10', 'stroke-width': 1.5 } },
        ],
        'mb-sigil-svg',
      );
    case 'hyper_speed':
      return createSvg(
        '0 0 16 16',
        [
          { tag: 'polygon', attrs: { points: '9.5,1.5 3.5,9 7.8,9 6.5,14.5 12.5,7 8.2,7', fill: 'currentColor' } },
        ],
        'mb-sigil-svg',
      );
    case 'no_tomes':
      return createSvg(
        '0 0 16 16',
        [
          { tag: 'rect', attrs: { x: 3.2, y: 2.5, width: 9.6, height: 11, rx: 1.5, stroke: 'currentColor', 'stroke-width': 1.6 } },
          { tag: 'line', attrs: { x1: 2.5, y1: 13.5, x2: 13.5, y2: 2.5, stroke: 'currentColor', 'stroke-width': 1.9 } },
        ],
        'mb-sigil-svg',
      );
    case 'greed_rush':
      return createSvg(
        '0 0 16 16',
        [
          { tag: 'circle', attrs: { cx: 8, cy: 9.2, r: 4.8, fill: 'currentColor' } },
          { tag: 'polygon', attrs: { points: '5.5,4.2 10.5,4.2 9.4,2.2 6.6,2.2', fill: 'currentColor' } },
        ],
        'mb-sigil-svg',
      );
    case 'tiny_arena':
      return createSvg(
        '0 0 16 16',
        [
          { tag: 'path', attrs: { d: 'M3 4 L5.5 6.5 M13 4 L10.5 6.5', stroke: 'currentColor', 'stroke-width': 1.8, 'stroke-linecap': 'round' } },
          { tag: 'circle', attrs: { cx: 8, cy: 9.2, r: 4.4, fill: 'currentColor' } },
          { tag: 'circle', attrs: { cx: 6.5, cy: 8.8, r: 0.9, fill: '#0b0a10' } },
          { tag: 'circle', attrs: { cx: 9.5, cy: 8.8, r: 0.9, fill: '#0b0a10' } },
        ],
        'mb-sigil-svg',
      );
    case 'floor_is_lava':
      return createSvg(
        '0 0 16 16',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M8.5 1.8 C11.4 4.8 12.6 7.4 11.8 10.4 C11.2 12.5 9.7 14 8 14.2 C5.4 14 3.8 11.8 4.4 9.1 C4.8 7.2 6 6 6.4 4.6 C7 5.6 7.5 6 7.8 6 C7.4 4.2 7.8 2.8 8.5 1.8 Z',
              fill: 'currentColor',
            },
          },
        ],
        'mb-sigil-svg',
      );
  }
}

function createMetaUpgradeSvg(id: MetaUpgradeId): SVGSVGElement {
  switch (id) {
    case 'base_damage':
      return createSvg(
        '0 0 24 24',
        [
          { tag: 'path', attrs: { d: 'M5 19 L17 7 L19 5 L15 5 L14 6 L4 16 Z', fill: '#ff7b54', stroke: '#07060a', 'stroke-width': 1.5 } },
          { tag: 'line', attrs: { x1: 6, y1: 14, x2: 10, y2: 18, stroke: '#ffd95e', 'stroke-width': 2.2, 'stroke-linecap': 'round' } },
        ],
        'mb-shop-svg',
      );
    case 'max_hp':
      return createSvg(
        '0 0 24 24',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M12 20.5 L4.8 13.4 C2.6 11.2 2.8 7.4 5.5 5.8 C7.7 4.5 10.4 5.2 12 7.4 C13.6 5.2 16.3 4.5 18.5 5.8 C21.2 7.4 21.4 11.2 19.2 13.4 Z',
              fill: '#ff5268',
              stroke: '#07060a',
              'stroke-width': 1.6,
            },
          },
        ],
        'mb-shop-svg',
      );
    case 'move_speed':
      return createSvg(
        '0 0 24 24',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M6 17 H19 V14 L14.5 12.2 L12.5 6 H8 V13.5 L6 14.5 Z',
              fill: '#38e2ff',
              stroke: '#07060a',
              'stroke-width': 1.6,
              'stroke-linejoin': 'round',
            },
          },
          { tag: 'path', attrs: { d: 'M3 9 H7 M2.5 12 H6', stroke: '#ffd95e', 'stroke-width': 1.8, 'stroke-linecap': 'round' } },
        ],
        'mb-shop-svg',
      );
    case 'xp_gain':
      return createSvg(
        '0 0 24 24',
        [
          {
            tag: 'polygon',
            attrs: {
              points: '12,3 19,11 12,21 5,11',
              fill: '#34e888',
              stroke: '#07060a',
              'stroke-width': 1.6,
              'stroke-linejoin': 'round',
            },
          },
          { tag: 'polygon', attrs: { points: '12,6.5 15.2,11 12,16.2 8.8,11', fill: '#b8ffd6' } },
        ],
        'mb-shop-svg',
      );
    case 'silver_mult':
      return createSvg(
        '0 0 24 24',
        [
          { tag: 'circle', attrs: { cx: 12, cy: 13.5, r: 6.8, fill: '#dce5f5', stroke: '#07060a', 'stroke-width': 1.6 } },
          { tag: 'polygon', attrs: { points: '8.5,6.8 15.5,6.8 14,3.8 10,3.8', fill: '#ffd95e', stroke: '#07060a', 'stroke-width': 1.4 } },
          { tag: 'polygon', attrs: { points: '12,9.8 14.4,13.5 12,17.2 9.6,13.5', fill: '#ffffff' } },
        ],
        'mb-shop-svg',
      );
    case 'starting_rerolls':
      return createSvg(
        '0 0 24 24',
        [
          {
            tag: 'rect',
            attrs: {
              x: 4.5,
              y: 4.5,
              width: 15,
              height: 15,
              rx: 3,
              fill: '#d988ff',
              stroke: '#07060a',
              'stroke-width': 1.6,
            },
          },
          { tag: 'circle', attrs: { cx: 9, cy: 9, r: 1.5, fill: '#12081c' } },
          { tag: 'circle', attrs: { cx: 15, cy: 9, r: 1.5, fill: '#12081c' } },
          { tag: 'circle', attrs: { cx: 12, cy: 12, r: 1.5, fill: '#12081c' } },
          { tag: 'circle', attrs: { cx: 9, cy: 15, r: 1.5, fill: '#12081c' } },
          { tag: 'circle', attrs: { cx: 15, cy: 15, r: 1.5, fill: '#12081c' } },
        ],
        'mb-shop-svg',
      );
  }
}

function createRankMedallionSvg(rank: 1 | 2 | 3): SVGSVGElement {
  const palette =
    rank === 1
      ? { outer: '#ffd94a', inner: '#fff3a8', ribbon: '#d94826' }
      : rank === 2
        ? { outer: '#d3dfee', inner: '#ffffff', ribbon: '#3b6ea8' }
        : { outer: '#df9154', inner: '#ffd1a8', ribbon: '#7a3e24' };
  return createSvg(
    '0 0 22 22',
    [
      { tag: 'polygon', attrs: { points: '7,13 5,21 9.5,18.5 11,21 11,13', fill: palette.ribbon } },
      { tag: 'polygon', attrs: { points: '15,13 17,21 12.5,18.5 11,21 11,13', fill: palette.ribbon } },
      { tag: 'circle', attrs: { cx: 11, cy: 9, r: 7, fill: palette.outer, stroke: '#07060a', 'stroke-width': 1.6 } },
      { tag: 'circle', attrs: { cx: 11, cy: 9, r: 4.3, fill: palette.inner } },
    ],
    'mb-rank-medal-svg',
  );
}

function createPauseIconSvg(
  kind: 'resume' | 'restart' | 'overview' | 'settings' | 'controls' | 'quit',
): SVGSVGElement {
  switch (kind) {
    case 'resume':
      return createSvg(
        '0 0 18 18',
        [{ tag: 'polygon', attrs: { points: '5,3 15,9 5,15', fill: 'currentColor' } }],
        'mb-svg-icon',
      );
    case 'restart':
      return createSvg(
        '0 0 18 18',
        [
          {
            tag: 'path',
            attrs: {
              d: 'M14 9 A5 5 0 1 1 12.5 5.4',
              stroke: 'currentColor',
              'stroke-width': 2,
              'stroke-linecap': 'round',
            },
          },
          { tag: 'polygon', attrs: { points: '14.5,2.5 15,7.2 10.5,6.5', fill: 'currentColor' } },
        ],
        'mb-svg-icon',
      );
    case 'overview':
      return createSvg(
        '0 0 18 18',
        [
          { tag: 'rect', attrs: { x: 2.5, y: 10, width: 3.4, height: 5.5, rx: 0.8, fill: 'currentColor' } },
          { tag: 'rect', attrs: { x: 7.3, y: 6.2, width: 3.4, height: 9.3, rx: 0.8, fill: 'currentColor' } },
          { tag: 'rect', attrs: { x: 12.1, y: 2.8, width: 3.4, height: 12.7, rx: 0.8, fill: 'currentColor' } },
        ],
        'mb-svg-icon',
      );
    case 'settings':
      return createNavIconSvg('settings');
    case 'controls':
      return createNavIconSvg('controls');
    case 'quit':
      return createSvg(
        '0 0 18 18',
        [
          { tag: 'line', attrs: { x1: 4.5, y1: 4.5, x2: 13.5, y2: 13.5, stroke: 'currentColor', 'stroke-width': 2.3, 'stroke-linecap': 'round' } },
          { tag: 'line', attrs: { x1: 13.5, y1: 4.5, x2: 4.5, y2: 13.5, stroke: 'currentColor', 'stroke-width': 2.3, 'stroke-linecap': 'round' } },
        ],
        'mb-svg-icon',
      );
  }
}

function formatSilverMult(mult: number, maxDecimals = 2): string {
  const rounded = Number(mult.toFixed(maxDecimals));
  if (Math.abs(rounded - Math.round(rounded)) < 0.001) {
    return `${Math.round(rounded)}.0×`;
  }
  return `${rounded}×`;
}

function getUnclaimedQuestCountFromSave(save: SaveData | null): number {
  if (!save) return 0;
  const claimed = new Set<QuestId>(save.claimedQuests);
  let count = 0;
  for (const id of save.completedQuests) {
    if (!claimed.has(id)) count += 1;
  }
  return count;
}

function formatMilestoneChip(threshold: number, label: string): string {
  const compact = label.replace('Permanent Silver', 'SLV');
  return `${threshold}: ${compact}`;
}

const HERO_BADGE_ICONS: Record<CharacterId, string> = {
  sir_bonk: 'BNK',
  foxy: 'FIR',
  skelly: 'BNG',
  cl4nk: 'REV',
  megachad: 'AEG',
  ninja: 'KTN',
};

function getHeroBadgeIcon(charId: CharacterId): string {
  const mapped = HERO_BADGE_ICONS[charId];
  if (mapped) return mapped;
  const cfg = CHARACTER_MAP[charId];
  return cfg ? WEAPON_MAP[cfg.startingWeapon].shortIcon : 'BNK';
}

function hexColor(color: number): string {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}

function isDarkColor(color: number): boolean {
  const r = (color >> 16) & 0xff;
  const g = (color >> 8) & 0xff;
  const b = color & 0xff;
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255 < 0.45;
}

function contrastInkColor(color: number): string {
  return isDarkColor(color) ? '#f6f8ff' : '#0b0e17';
}

function formatCompactDamage(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1)}K`;
  }
  return String(Math.round(value));
}

function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(s / 60);
  const secs = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function createEl<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function clearNode(node: HTMLElement): void {
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

interface StatBarMetric {
  label: string;
  valueText: string;
  pct: number;
  tone: 'hp' | 'spd' | 'crit' | 'arm';
}

function computeHeroStatBars(cfg: CharacterConfig): StatBarMetric[] {
  const hpPct = Math.min(100, Math.max(12, Math.round((cfg.baseStats.maxHp / 180) * 100)));
  const spdPct = Math.min(
    100,
    Math.max(18, Math.round(((cfg.baseStats.moveSpeed - 8.5) / 4.5) * 100)),
  );
  const critPct = Math.min(100, Math.max(12, Math.round((cfg.baseStats.critChance / 0.26) * 100)));
  const armPct = Math.min(100, Math.max(0, Math.round((cfg.baseStats.armor / 9) * 100)));

  return [
    { label: 'HP', valueText: String(cfg.baseStats.maxHp), pct: hpPct, tone: 'hp' },
    { label: 'SPD', valueText: cfg.baseStats.moveSpeed.toFixed(1), pct: spdPct, tone: 'spd' },
    {
      label: 'CRIT',
      valueText: `${Math.round(cfg.baseStats.critChance * 100)}%`,
      pct: critPct,
      tone: 'crit',
    },
    { label: 'ARM', valueText: String(cfg.baseStats.armor), pct: armPct, tone: 'arm' },
  ];
}

function buildHeroStatBarsEl(cfg: CharacterConfig, compact = false): HTMLDivElement {
  const wrap = createEl('div', compact ? 'mb-statbars compact' : 'mb-statbars');
  for (const stat of computeHeroStatBars(cfg)) {
    const row = createEl('div', 'mb-statbar-row');
    row.appendChild(createEl('span', 'mb-statbar-lbl', stat.label));
    const track = createEl('div', 'mb-statbar-track');
    const fill = createEl('div', `mb-statbar-fill tone-${stat.tone}`);
    fill.style.width = `${stat.pct}%`;
    track.appendChild(fill);
    row.append(track, createEl('span', 'mb-statbar-val', stat.valueText));
    wrap.appendChild(row);
  }
  return wrap;
}

/**
 * Pure DOM UI controller mounting Main Menu, Character Select, Meta-Shop,
 * Settings, Controls Guide, Best Runs, Live HUD, and all gameplay modals inside `#ui-root`.
 * Zero imports of GameEngine or Three.js.
 */
export class MenuController {
  private readonly root: HTMLElement;
  private readonly cb: MenuCallbacks;

  private phase: GamePhase = 'MENU';
  private activeMenuTab: MenuPanelTab = 'none';
  private activePauseTab: PauseTab = 'overview';
  private saveData: SaveData | null = null;
  private selectedCharId: CharacterId = 'sir_bonk';

  // Top-level Start Menu elements
  private readonly menuScreen: HTMLDivElement;
  private readonly realmCrestBiome: HTMLSpanElement;
  private readonly menuSilverVal: HTMLSpanElement;
  private readonly topQuestChip: HTMLButtonElement;
  private readonly topQuestChipVal: HTMLSpanElement;
  private readonly controlsTopBtn: HTMLButtonElement;
  private readonly menuMuteBtn: HTMLButtonElement;
  private readonly menuMuteIconWrap: HTMLSpanElement;
  private readonly menuMuteLabel: HTMLSpanElement;

  // Left Vertical Game Navigation Rail elements
  private readonly playBtn: HTMLButtonElement;
  private readonly playMissionTag: HTMLSpanElement;
  private readonly runConfigStrip: HTMLButtonElement;
  private readonly navButtons = new Map<NavRailTab, HTMLButtonElement>();
  private readonly navStatusTags = new Map<NavRailTab, HTMLSpanElement>();
  private readonly questsBadge: HTMLSpanElement;
  private readonly railFocusOrder: HTMLButtonElement[] = [];

  // Right Stage: Hero Spotlight Plinth & Drawer Slot
  private readonly heroPlinth: HTMLElement;
  private readonly heroPrevBtn: HTMLButtonElement;
  private readonly heroNextBtn: HTMLButtonElement;
  private readonly heroPlinthEmblem: HTMLDivElement;
  private readonly heroPlinthName: HTMLDivElement;
  private readonly heroPlinthTitle: HTMLDivElement;
  private readonly heroPlinthWpn: HTMLSpanElement;
  private readonly heroPlinthStatsHost: HTMLDivElement;
  private readonly heroPlinthPassive: HTMLDivElement;
  private readonly menuPanelSlot: HTMLDivElement;

  // Live HUD elements
  private readonly hudRoot: HTMLDivElement;
  private readonly xpWrap: HTMLDivElement;
  private readonly xpFill: HTMLDivElement;
  private readonly xpLabel: HTMLDivElement;
  private readonly stageBadge: HTMLDivElement;
  private readonly hudMuteBtn: HTMLButtonElement;
  private readonly timerEl: HTMLDivElement;
  private readonly killsEl: HTMLSpanElement;
  private readonly silverEl: HTMLSpanElement;
  private readonly goldEl: HTMLSpanElement;
  private readonly curseEl: HTMLSpanElement;
  private readonly swarmBanner: HTMLDivElement;
  private readonly portalBanner: HTMLDivElement;
  private readonly bossBar: HTMLDivElement;
  private readonly bossNameEl: HTMLDivElement;
  private readonly bossHpText: HTMLDivElement;
  private readonly bossFill: HTMLDivElement;
  private readonly lvlBadge: HTMLDivElement;
  private readonly hpTrack: HTMLDivElement;
  private readonly hpFill: HTMLDivElement;
  private readonly hpText: HTMLDivElement;
  private readonly weaponsRow: HTMLDivElement;
  private readonly tomesRow: HTMLDivElement;
  private readonly relicStrip: HTMLDivElement;
  private readonly interactPromptEl: HTMLDivElement;
  private readonly interactKeyEl: HTMLSpanElement;
  private readonly interactLabelEl: HTMLSpanElement;
  private readonly chargeWrapEl: HTMLDivElement;
  private readonly chargeLabelEl: HTMLDivElement;
  private readonly chargeFillEl: HTMLDivElement;
  private readonly lockBannerBtn: HTMLButtonElement;

  private readonly toastStack: HTMLDivElement;
  private readonly modalBackdrop: HTMLDivElement;

  // Cached DOM signatures to keep 60fps HUD updates ultra cheap
  private lastWeaponsSig = '__init__';
  private lastWeaponsListSig = '__init__';
  private lastTomesSig = '__init__';
  private lastRelicsSig = '__init__';
  private lastMutedState = false;
  private lastHudLevel = -1;
  private lastRenderedMenuTab: MenuPanelTab = 'none';
  private levelFlashTimer: number | null = null;

  // Chest roulette timer state
  private chestSpinTimer: number | null = null;
  private chestKeyListener: ((ev: KeyboardEvent) => void) | null = null;
  private menuKeyListener: ((ev: KeyboardEvent) => void) | null = null;
  private chestFinished = false;
  private activeChestReward: ChestReward | null = null;

  // Interactive 3D Hero Stage drag state
  private stageDragActive = false;
  private stageDragPointerId: number | null = null;
  private stageDragStartX = 0;
  private stageDragStartY = 0;
  private stageDragLastX = 0;
  private stageDragMoved = 0;
  private readonly boundStagePointerMove: (ev: PointerEvent) => void;
  private readonly boundStagePointerUp: (ev: PointerEvent) => void;

  // Hover audio anti-spam state
  private lastUiRenderMs = 0;
  private lastHoverEmitMs = 0;

  // Draft / Moai banish mode state
  private banishMode = false;
  private banishModalKind: 'draft' | 'moai' | null = null;
  private activeBanishesLeft = 0;
  private activeBanishModalEl: HTMLDivElement | null = null;
  private activeBanishBtnEl: HTMLButtonElement | null = null;
  private lastHudSkips = 0;
  private lastHudBanishes = 0;

  // Toast timers
  private readonly toastTimers = new Set<number>();

  // Latest Pause snapshot & weapon breakdown
  private latestPauseSnapshot: PauseSnapshot | null = null;
  private latestPauseBreakdown: readonly WeaponBreakdownEntry[] = [];

  constructor(root: HTMLElement, callbacks: MenuCallbacks) {
    this.root = root;
    this.cb = callbacks;
    clearNode(this.root);

    // ------------------------------------------------------------------
    // Build Main Menu Shell (Minecraft Dungeons / Action-Roguelike Menu)
    // ------------------------------------------------------------------
    this.menuScreen = createEl('div', 'mb-menu-screen');
    this.menuScreen.id = 'screen-menu';

    // Layer 0: Lightweight CSS torchlight embers + moody vignette
    const ambientLayer = createEl('div', 'mb-menu-ambient');
    ambientLayer.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 9; i++) {
      const ember = createEl('span', `mb-ember mb-ember-${i + 1}`);
      ambientLayer.appendChild(ember);
    }

    // Layer 1: Top Bar
    const topBar = createEl('div', 'mb-menu-topbar');
    const topLeft = createEl('div', 'mb-menu-topbar-left');

    const realmCrest = createEl('div', 'mb-realm-crest');
    realmCrest.appendChild(createRealmCrestSvg());
    realmCrest.appendChild(createEl('span', 'mb-realm-tag', 'CAMP'));
    realmCrest.appendChild(createEl('span', 'mb-realm-dot', '•'));
    this.realmCrestBiome = createEl('span', 'mb-realm-biome', 'Emerald Highlands');
    realmCrest.appendChild(this.realmCrestBiome);
    topLeft.appendChild(realmCrest);

    const topRight = createEl('div', 'mb-menu-topbar-right');
    const silverPill = createEl('div', 'mb-pill mb-silver-pill');
    silverPill.appendChild(createSilverCoinSvg());
    this.menuSilverVal = createEl('span', '', '0 Silver');
    this.menuSilverVal.id = 'menu-silver-value';
    silverPill.appendChild(this.menuSilverVal);

    this.topQuestChip = createEl('button', 'mb-top-quest-chip');
    this.topQuestChip.type = 'button';
    this.topQuestChip.title = 'Open Quest Board';
    this.topQuestChip.appendChild(createNavIconSvg('quests'));
    this.topQuestChipVal = createEl('span', 'mb-top-quest-val', `0/${QUESTS.length}`);
    this.topQuestChip.appendChild(this.topQuestChipVal);
    this.attachHoverSfx(this.topQuestChip);
    this.topQuestChip.addEventListener('click', () => {
      this.setMenuTab(this.activeMenuTab === 'quests' ? 'none' : 'quests', true);
    });

    this.controlsTopBtn = createEl('button', 'mb-btn mb-btn-sm mb-icon-btn');
    this.controlsTopBtn.id = 'btn-menu-controls';
    this.controlsTopBtn.type = 'button';
    this.controlsTopBtn.title = 'Controls Guide [?]';
    this.controlsTopBtn.appendChild(createEl('span', 'mb-ctrl-qmark', '?'));
    this.controlsTopBtn.appendChild(createEl('span', 'mb-ctrl-label', 'Controls'));
    this.attachHoverSfx(this.controlsTopBtn);
    this.controlsTopBtn.addEventListener('click', () => {
      this.setMenuTab(this.activeMenuTab === 'controls' ? 'none' : 'controls', true);
    });

    this.menuMuteBtn = createEl('button', 'mb-btn mb-btn-sm mb-audio-btn');
    this.menuMuteBtn.id = 'btn-menu-mute';
    this.menuMuteBtn.type = 'button';
    this.menuMuteIconWrap = createEl('span', 'mb-audio-icon-wrap');
    this.menuMuteLabel = createEl('span', 'mb-audio-label', 'Audio On');
    this.menuMuteBtn.append(this.menuMuteIconWrap, this.menuMuteLabel);
    this.syncMenuMuteButton(false);
    this.attachHoverSfx(this.menuMuteBtn);
    this.menuMuteBtn.addEventListener('click', () => this.cb.onToggleMute());

    topRight.append(silverPill, this.topQuestChip, this.controlsTopBtn, this.menuMuteBtn);
    topBar.append(topLeft, topRight);

    // Layer 2: Main Body (Left Vertical Game Rail + Right 3D Stage & Drawer Column)
    const body = createEl('div', 'mb-menu-body');
    const rail = createEl('div', 'mb-menu-rail');

    // Sculpted MEGA BONK Crest Logo
    const logoWrap = createEl('div', 'mb-logo-crest');
    const logoHead = createEl('div', 'mb-logo-crest-head');
    logoHead.appendChild(createLogoEmblemSvg());
    const h1 = createEl('h1', 'mb-logo-title');
    h1.appendChild(createEl('span', 'mb-logo-word-top', 'MEGA'));
    h1.appendChild(createEl('span', 'mb-logo-word-bot', 'BONK'));
    logoHead.appendChild(h1);
    const ribbon = createEl('div', 'mb-logo-ribbon', 'DUNGEON HORDE ROGUELIKE');
    logoWrap.append(logoHead, ribbon);

    // Heroic PLAY Banner CTA + Mission Config Strip
    const playBlock = createEl('div', 'mb-play-block');
    this.playBtn = createEl('button', 'mb-btn mb-btn-primary mb-play-cta');
    this.playBtn.id = 'btn-play';
    this.playBtn.type = 'button';
    this.playBtn.appendChild(createPlayEmblemSvg());
    const playTextWrap = createEl('span', 'mb-play-cta-text');
    playTextWrap.appendChild(createEl('span', 'mb-play-cta-title', 'PLAY'));
    this.playMissionTag = createEl('span', 'mb-play-cta-sub', 'Emerald Highlands • Tier 1');
    playTextWrap.appendChild(this.playMissionTag);
    this.playBtn.appendChild(playTextWrap);
    this.attachHoverSfx(this.playBtn);
    this.playBtn.addEventListener('click', () => this.cb.onPlay(this.selectedCharId));

    this.runConfigStrip = createEl('button', 'mb-run-config-strip');
    this.runConfigStrip.id = 'menu-run-config-strip';
    this.runConfigStrip.type = 'button';
    this.runConfigStrip.title = 'Click to configure Stage, Tier, or Challenge';
    this.attachHoverSfx(this.runConfigStrip);
    this.runConfigStrip.addEventListener('click', () => {
      this.setMenuTab(this.activeMenuTab === 'stages' ? 'none' : 'stages', true);
    });
    playBlock.append(this.playBtn, this.runConfigStrip);

    // Vertical Game Menu List (6 stacked action-RPG nav items)
    const navList = createEl('nav', 'mb-nav-list');
    navList.setAttribute('aria-label', 'Main Menu Navigation');

    const charsBtn = this.makeNavRailItem('btn-nav-characters', 'HEROES', 'characters');
    const stagesBtn = this.makeNavRailItem('btn-nav-stages', 'MISSION MAP', 'stages');
    const shopBtn = this.makeNavRailItem('btn-nav-shop', 'ARMORY', 'shop');
    const questsBtn = this.makeNavRailItem('btn-nav-quests', 'QUEST BOARD', 'quests');
    questsBtn.classList.add('mb-btn-quests');
    this.questsBadge = createEl('span', 'mb-quests-badge mb-hidden', '0');
    this.questsBadge.id = 'quests-badge';
    questsBtn.appendChild(this.questsBadge);
    const runsBtn = this.makeNavRailItem('btn-nav-bestruns', 'HALL OF FAME', 'bestruns');
    const settingsBtn = this.makeNavRailItem('btn-nav-settings', 'OPTIONS', 'settings');

    navList.append(charsBtn, stagesBtn, shopBtn, questsBtn, runsBtn, settingsBtn);
    this.railFocusOrder.push(
      this.playBtn,
      charsBtn,
      stagesBtn,
      shopBtn,
      questsBtn,
      runsBtn,
      settingsBtn,
    );

    rail.append(logoWrap, playBlock, navList);

    // Right Stage & Drawer Column
    const stageCol = createEl('div', 'mb-menu-stage-col');

    // Floating Hero Spotlight Plinth (bottom-right, smoothly hidden when drawer open)
    this.heroPlinth = createEl('section', 'mb-hero-plinth');
    this.heroPlinth.id = 'menu-hero-plinth';
    this.heroPlinth.setAttribute('aria-label', 'Selected Hero Spotlight');

    const plinthHead = createEl('div', 'mb-plinth-head');
    this.heroPrevBtn = createEl('button', 'mb-plinth-arrow', '◀');
    this.heroPrevBtn.id = 'menu-hero-prev';
    this.heroPrevBtn.type = 'button';
    this.heroPrevBtn.title = 'Previous Unlocked Hero [←]';
    this.attachHoverSfx(this.heroPrevBtn);
    this.heroPrevBtn.addEventListener('click', () => this.cycleUnlockedHero(-1));

    const plinthIdentity = createEl('div', 'mb-plinth-identity');
    this.heroPlinthEmblem = createEl('div', 'mb-char-badge mb-plinth-emblem');
    const plinthNames = createEl('div', 'mb-plinth-names');
    this.heroPlinthName = createEl('div', 'mb-plinth-name', 'Sir Bonk');
    this.heroPlinthTitle = createEl('div', 'mb-plinth-title', 'Iron Vanguard');
    this.heroPlinthWpn = createEl('span', 'mb-plinth-wpn', 'Bonk Hammer');
    plinthNames.append(this.heroPlinthName, this.heroPlinthTitle, this.heroPlinthWpn);
    plinthIdentity.append(this.heroPlinthEmblem, plinthNames);

    this.heroNextBtn = createEl('button', 'mb-plinth-arrow', '▶');
    this.heroNextBtn.id = 'menu-hero-next';
    this.heroNextBtn.type = 'button';
    this.heroNextBtn.title = 'Next Unlocked Hero [→]';
    this.attachHoverSfx(this.heroNextBtn);
    this.heroNextBtn.addEventListener('click', () => this.cycleUnlockedHero(1));

    plinthHead.append(this.heroPrevBtn, plinthIdentity, this.heroNextBtn);

    this.heroPlinthStatsHost = createEl('div', 'mb-plinth-stats');
    this.heroPlinthPassive = createEl('div', 'mb-plinth-passive');
    const plinthHint = createEl(
      'div',
      'mb-plinth-hint',
      'Drag to spin • Click hero to emote',
    );
    this.heroPlinth.append(
      plinthHead,
      this.heroPlinthStatsHost,
      this.heroPlinthPassive,
      plinthHint,
    );

    this.menuPanelSlot = createEl('div', 'mb-menu-panel-slot');
    stageCol.append(this.heroPlinth, this.menuPanelSlot);
    body.append(rail, stageCol);

    // Layer 3: Bottom Minimal Console/PC Prompt Bar
    const footer = createEl('div', 'mb-menu-footer');
    const promptBar = createEl('div', 'mb-prompt-bar');
    const prompts: Array<{ key: string; label: string; onClick?: () => void }> = [
      { key: '↑↓', label: 'Menu' },
      { key: '←→', label: 'Hero' },
      { key: 'ENTER', label: 'Play' },
      { key: 'ESC', label: 'Back' },
      { key: 'M', label: 'Audio', onClick: () => this.cb.onToggleMute() },
      {
        key: '?',
        label: 'Controls',
        onClick: () => this.setMenuTab(this.activeMenuTab === 'controls' ? 'none' : 'controls', true),
      },
    ];
    for (const p of prompts) {
      if (p.onClick) {
        const btn = createEl('button', 'mb-prompt-item interactive');
        btn.type = 'button';
        btn.appendChild(createEl('kbd', '', p.key));
        btn.appendChild(createEl('span', '', p.label));
        this.attachHoverSfx(btn);
        btn.addEventListener('click', p.onClick);
        promptBar.appendChild(btn);
      } else {
        const chip = createEl('span', 'mb-prompt-item');
        chip.appendChild(createEl('kbd', '', p.key));
        chip.appendChild(createEl('span', '', p.label));
        promptBar.appendChild(chip);
      }
    }
    footer.appendChild(promptBar);

    this.menuScreen.append(ambientLayer, topBar, body, footer);

    // Populate initial hero plinth & config strip
    this.syncRunConfigStrip();
    this.syncHeroPlinth();
    this.syncNavStatusTags();

    // Interactive 3D Hero Stage pointer drag & emote click
    this.menuScreen.addEventListener('pointerdown', (ev: PointerEvent) =>
      this.handleStagePointerDown(ev),
    );
    this.boundStagePointerMove = (ev: PointerEvent) => this.handleStagePointerMove(ev);
    this.boundStagePointerUp = (ev: PointerEvent) => this.handleStagePointerUp(ev);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.boundStagePointerMove);
      window.addEventListener('pointerup', this.boundStagePointerUp);
      window.addEventListener('pointercancel', this.boundStagePointerUp);
    }

    // ------------------------------------------------------------------
    // Build Live In-Game HUD
    // ------------------------------------------------------------------
    this.hudRoot = createEl('div', 'mb-hud-root mb-hidden');
    this.hudRoot.id = 'hud-overlay';

    const xpWrap = createEl('div', 'mb-xp-bar-wrap');
    this.xpWrap = xpWrap;
    this.xpFill = createEl('div', 'mb-xp-bar-fill');
    this.xpLabel = createEl('div', 'mb-xp-bar-label', 'LV 1  •  0 / 100 XP');
    xpWrap.append(this.xpFill, this.xpLabel);

    const hudTopLeft = createEl('div', 'mb-hud-topleft');
    this.stageBadge = createEl('div', 'mb-pill', 'Stage 1 • Highlands');
    this.hudMuteBtn = createEl('button', 'mb-mute-btn', 'SFX ON [M]');
    this.hudMuteBtn.id = 'btn-hud-mute';
    this.hudMuteBtn.type = 'button';
    this.hudMuteBtn.addEventListener('click', () => this.cb.onToggleMute());
    hudTopLeft.append(this.stageBadge, this.hudMuteBtn);

    const hudTopCenter = createEl('div', 'mb-hud-topcenter');
    const statBar = createEl('div', 'mb-hud-statbar');
    this.timerEl = createEl('div', 'mb-hud-timer', '04:00');
    this.killsEl = createEl('span', 'mb-hud-chip kills', '0 KILLS');
    this.silverEl = createEl('span', 'mb-hud-chip silver', '0 SLV');
    this.goldEl = createEl('span', 'mb-hud-chip gold', '0 G');
    this.goldEl.id = 'hud-gold-chip';
    this.curseEl = createEl('span', 'mb-hud-chip curse mb-hidden', 'CURSE 0');
    statBar.append(this.timerEl, this.killsEl, this.silverEl, this.goldEl, this.curseEl);

    this.swarmBanner = createEl(
      'div',
      'mb-swarm-banner mb-hidden',
      '⚠ FINAL SWARM — PHANTOMS!',
    );
    this.swarmBanner.id = 'hud-swarm-banner';

    this.portalBanner = createEl(
      'div',
      'mb-portal-banner mb-hidden',
      'Boss Portal Ready — Follow Compass',
    );

    this.bossBar = createEl('div', 'mb-boss-bar mb-hidden');
    this.bossBar.id = 'hud-boss-bar';
    const bossHead = createEl('div', 'mb-boss-head');
    this.bossNameEl = createEl('div', 'mb-boss-name', 'King Bonk');
    this.bossHpText = createEl('div', 'mb-boss-hp-text', '2200 / 2200');
    bossHead.append(this.bossNameEl, this.bossHpText);
    const bossTrack = createEl('div', 'mb-boss-track');
    this.bossFill = createEl('div', 'mb-boss-fill');
    bossTrack.appendChild(this.bossFill);
    this.bossBar.append(bossHead, bossTrack);

    hudTopCenter.append(statBar, this.swarmBanner, this.portalBanner, this.bossBar);

    const bottomLeft = createEl('div', 'mb-hud-bottomleft');
    const hpCard = createEl('div', 'mb-hp-card');
    this.lvlBadge = createEl('div', 'mb-lvl-badge', 'LV 1');
    const hpTrack = createEl('div', 'mb-hp-track');
    this.hpTrack = hpTrack;
    this.hpFill = createEl('div', 'mb-hp-fill');
    this.hpText = createEl('div', 'mb-hp-text', '100 / 100');
    hpTrack.append(this.hpFill, this.hpText);
    hpCard.append(this.lvlBadge, hpTrack);

    this.weaponsRow = createEl('div', 'mb-slots-row');
    this.weaponsRow.id = 'hud-weapons-row';
    this.tomesRow = createEl('div', 'mb-slots-row');
    this.tomesRow.id = 'hud-tomes-row';
    this.relicStrip = createEl('div', 'mb-relic-strip');
    this.relicStrip.id = 'hud-relic-strip';

    bottomLeft.append(hpCard, this.weaponsRow, this.tomesRow, this.relicStrip);

    this.interactPromptEl = createEl('div', 'mb-interact-prompt mb-hidden');
    this.interactPromptEl.id = 'hud-interact-prompt';
    this.interactKeyEl = createEl('span', 'mb-interact-key', 'E');
    this.interactLabelEl = createEl('span', '', 'Open Chest');
    this.interactPromptEl.append(this.interactKeyEl, this.interactLabelEl);

    this.chargeWrapEl = createEl('div', 'mb-charge-bar-wrap mb-hidden');
    this.chargeLabelEl = createEl('div', 'mb-charge-label', 'Charging Shrine 0%');
    const chargeTrack = createEl('div', 'mb-charge-track');
    this.chargeFillEl = createEl('div', 'mb-charge-fill');
    chargeTrack.appendChild(this.chargeFillEl);
    this.chargeWrapEl.append(this.chargeLabelEl, chargeTrack);

    this.lockBannerBtn = createEl(
      'button',
      'mb-lock-banner mb-hidden',
      'Click to Lock Mouse Camera (Right-Drag Also Works)',
    );
    this.lockBannerBtn.id = 'btn-pointer-lock';
    this.lockBannerBtn.type = 'button';
    this.lockBannerBtn.addEventListener('click', () => this.cb.onRequestPointerLock());

    this.hudRoot.append(
      xpWrap,
      hudTopLeft,
      hudTopCenter,
      bottomLeft,
      this.interactPromptEl,
      this.chargeWrapEl,
      this.lockBannerBtn,
    );

    // ------------------------------------------------------------------
    // Toast Stack & Modal Container
    // ------------------------------------------------------------------
    this.toastStack = createEl('div', 'mb-toast-stack');
    this.modalBackdrop = createEl('div', 'mb-modal-backdrop mb-hidden');
    this.modalBackdrop.id = 'modal-backdrop';

    this.root.append(this.menuScreen, this.hudRoot, this.toastStack, this.modalBackdrop);

    // Full Start Menu keyboard navigation
    this.menuKeyListener = (ev: KeyboardEvent) => this.handleMenuKeyDown(ev);
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.menuKeyListener);
    }
  }

  private makeNavRailItem(id: string, label: string, tab: NavRailTab): HTMLButtonElement {
    const btn = createEl('button', 'mb-nav-item');
    btn.id = id;
    btn.type = 'button';

    const chevron = createEl('span', 'mb-nav-chevron', '▶');
    const iconWrap = createEl('span', 'mb-nav-icon');
    iconWrap.appendChild(createNavIconSvg(tab));
    const title = createEl('span', 'mb-nav-label', label);
    const status = createEl('span', 'mb-nav-status');

    btn.append(chevron, iconWrap, title, status);
    this.navButtons.set(tab, btn);
    this.navStatusTags.set(tab, status);

    this.attachHoverSfx(btn);
    btn.addEventListener('click', () => {
      this.setMenuTab(this.activeMenuTab === tab ? 'none' : tab, true);
    });
    return btn;
  }

  private attachHoverSfx(el: HTMLElement): void {
    el.addEventListener('mouseenter', () => {
      if ((el as HTMLButtonElement).disabled) return;
      this.emitUiHover();
    });
  }

  private emitUiHover(): void {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.lastUiRenderMs < 130) return;
    if (now - this.lastHoverEmitMs < 40) return;
    this.lastHoverEmitMs = now;
    this.cb.onUiHover();
  }

  private setMenuTab(nextTab: MenuPanelTab, notify: boolean): void {
    const prevTab = this.activeMenuTab;
    this.activeMenuTab = nextTab;
    this.renderMenuPanel();
    if (notify && nextTab !== prevTab) {
      this.cb.onMenuTabChange(nextTab, nextTab !== 'none');
    }
  }

  private syncNavButtonState(): void {
    for (const [tab, btn] of this.navButtons) {
      btn.classList.toggle('nav-active', this.activeMenuTab === tab);
    }
    this.controlsTopBtn.classList.toggle('nav-active', this.activeMenuTab === 'controls');
    const drawerOpen = this.activeMenuTab !== 'none';
    this.menuScreen.classList.toggle('has-drawer', drawerOpen);
    this.heroPlinth.classList.toggle('plinth-hidden', drawerOpen);
    this.heroPlinth.setAttribute('aria-hidden', String(drawerOpen));
  }

  private syncMenuMuteButton(muted: boolean): void {
    clearNode(this.menuMuteIconWrap);
    this.menuMuteIconWrap.appendChild(createAudioIconSvg(muted));
    this.menuMuteLabel.textContent = muted ? 'Audio Off' : 'Audio On';
    this.menuMuteBtn.classList.toggle('mb-btn-danger', muted);
  }

  private getUnlockedCharacters(): CharacterId[] {
    const unlockedSet = new Set<CharacterId>(
      this.saveData?.unlockedCharacters ??
        CHARACTERS.filter((c) => c.unlockedByDefault).map((c) => c.id),
    );
    return CHARACTERS.filter((c) => unlockedSet.has(c.id)).map((c) => c.id);
  }

  private cycleUnlockedHero(delta: -1 | 1): void {
    const unlocked = this.getUnlockedCharacters();
    if (unlocked.length <= 1) return;
    const curIdx = unlocked.indexOf(this.selectedCharId);
    const startIdx = curIdx >= 0 ? curIdx : 0;
    const nextIdx = (startIdx + delta + unlocked.length) % unlocked.length;
    this.cb.onSelectCharacter(unlocked[nextIdx]);
  }

  private hasAffordableMetaUpgrade(save: SaveData | null): boolean {
    if (!save) return false;
    for (const cfg of META_UPGRADES) {
      const lv = save.metaUpgrades[cfg.id] ?? 0;
      if (lv < cfg.maxLevel && save.silver >= getMetaUpgradeCost(cfg.id, lv)) {
        return true;
      }
    }
    return false;
  }

  private handleStagePointerDown(ev: PointerEvent): void {
    if (this.phase !== 'MENU') return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    const target = ev.target as HTMLElement | null;
    if (!target) return;
    if (
      target.closest(
        'button, a, input, select, textarea, .mb-menu-topbar, .mb-menu-rail, .mb-menu-panel, .mb-hero-plinth, .mb-menu-footer',
      )
    ) {
      return;
    }
    this.stageDragActive = true;
    this.stageDragPointerId = ev.pointerId;
    this.stageDragStartX = ev.clientX;
    this.stageDragStartY = ev.clientY;
    this.stageDragLastX = ev.clientX;
    this.stageDragMoved = 0;
    this.menuScreen.classList.add('is-grabbing');
  }

  private handleStagePointerMove(ev: PointerEvent): void {
    if (!this.stageDragActive) return;
    if (this.stageDragPointerId !== null && ev.pointerId !== this.stageDragPointerId) return;
    const dx = ev.clientX - this.stageDragLastX;
    this.stageDragLastX = ev.clientX;
    const dist = Math.hypot(ev.clientX - this.stageDragStartX, ev.clientY - this.stageDragStartY);
    if (dist > this.stageDragMoved) this.stageDragMoved = dist;
    if (dx !== 0) {
      this.cb.onMenuHeroSpin(dx * 0.012);
    }
  }

  private handleStagePointerUp(ev: PointerEvent): void {
    if (!this.stageDragActive) return;
    if (this.stageDragPointerId !== null && ev.pointerId !== this.stageDragPointerId) return;
    const moved = this.stageDragMoved;
    this.resetStageDrag();
    if (ev.type === 'pointerup' && this.phase === 'MENU' && moved <= 4) {
      this.cb.onMenuHeroEmote();
    }
  }

  private resetStageDrag(): void {
    this.stageDragActive = false;
    this.stageDragPointerId = null;
    this.stageDragMoved = 0;
    this.menuScreen.classList.remove('is-grabbing');
  }

  private handleMenuKeyDown(ev: KeyboardEvent): void {
    if (this.phase !== 'MENU') return;

    const targetEl = ev.target as HTMLElement | null;
    const isInputFocused = Boolean(
      targetEl &&
        (targetEl.tagName === 'INPUT' ||
          targetEl.tagName === 'TEXTAREA' ||
          targetEl.tagName === 'SELECT' ||
          targetEl.isContentEditable),
    );

    if (ev.key === 'Escape') {
      if (this.activeMenuTab !== 'none') {
        ev.preventDefault();
        this.setMenuTab('none', true);
      }
      return;
    }

    if (isInputFocused) return;

    if (ev.key === '?') {
      ev.preventDefault();
      this.setMenuTab(this.activeMenuTab === 'controls' ? 'none' : 'controls', true);
      return;
    }

    const isDown =
      ev.key === 'ArrowDown' ||
      ((ev.key === 's' || ev.key === 'S') && this.activeMenuTab === 'none');
    const isUp =
      ev.key === 'ArrowUp' ||
      ((ev.key === 'w' || ev.key === 'W') && this.activeMenuTab === 'none');

    if (isDown || isUp) {
      ev.preventDefault();
      const active = document.activeElement as HTMLButtonElement | null;
      const curIdx = active ? this.railFocusOrder.indexOf(active) : -1;
      const len = this.railFocusOrder.length;
      if (len === 0) return;
      const nextIdx =
        curIdx < 0
          ? isDown
            ? 0
            : len - 1
          : (curIdx + (isDown ? 1 : -1) + len) % len;
      this.railFocusOrder[nextIdx].focus();
      this.emitUiHover();
      return;
    }

    if (this.activeMenuTab === 'none' && (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight')) {
      ev.preventDefault();
      this.cycleUnlockedHero(ev.key === 'ArrowLeft' ? -1 : 1);
      return;
    }

    if (ev.key === 'Enter' && this.activeMenuTab === 'none') {
      const active = document.activeElement as HTMLElement | null;
      const hasInteractiveFocus = Boolean(
        active &&
          active !== document.body &&
          active !== this.menuScreen &&
          (active.tagName === 'BUTTON' || active.tagName === 'A' || active.tabIndex >= 0),
      );
      if (!hasInteractiveFocus) {
        ev.preventDefault();
        this.cb.onPlay(this.selectedCharId);
      }
    }
  }

  // ---------------------------------------------------------------------------
  // Public API
  // ---------------------------------------------------------------------------

  setPhase(phase: GamePhase): void {
    this.phase = phase;
    this.clearChestListeners();
    this.resetStageDrag();

    const inMenu = phase === 'MENU';
    this.menuScreen.classList.toggle('mb-hidden', !inMenu);
    this.hudRoot.classList.toggle('mb-hidden', inMenu);

    if (inMenu) {
      this.lastHudLevel = -1;
      this.latestPauseSnapshot = null;
      this.latestPauseBreakdown = [];
      this.activePauseTab = 'overview';
      this.clearLevelFlash();
      this.hideModal();
      this.renderMenuPanel();
    } else {
      // Silent teardown: never emit onMenuTabChange during phase transition
      this.activeMenuTab = 'none';
      this.lastRenderedMenuTab = 'none';
      this.syncNavButtonState();
      clearNode(this.menuPanelSlot);
      if (phase === 'PLAYING') {
        this.hideModal();
      } else if (phase === 'PAUSED') {
        this.activePauseTab = 'overview';
        this.renderPauseModal();
      }
    }
  }

  updateSaveData(save: SaveData, selectedCharId: CharacterId): void {
    this.saveData = save;
    this.selectedCharId = selectedCharId;

    this.menuSilverVal.textContent = `${save.silver} Silver`;

    const unclaimed = getUnclaimedQuestCountFromSave(save);
    this.questsBadge.textContent = String(unclaimed);
    this.questsBadge.classList.toggle('mb-hidden', unclaimed <= 0);

    const completedCount = new Set<QuestId>(save.completedQuests).size;
    this.topQuestChipVal.textContent = `${completedCount}/${QUESTS.length}`;
    this.topQuestChip.classList.toggle('has-claimable', unclaimed > 0);

    this.syncRunConfigStrip();
    this.syncHeroPlinth();
    this.syncNavStatusTags();

    if (
      this.phase === 'MENU' &&
      (this.activeMenuTab === 'stages' ||
        this.activeMenuTab === 'quests' ||
        this.activeMenuTab === 'characters' ||
        this.activeMenuTab === 'shop' ||
        this.activeMenuTab === 'bestruns')
    ) {
      this.renderMenuPanel();
    }
  }

  updateHud(data: HudUpdateData): void {
    const xpPct = data.xpToNext > 0 ? Math.min(100, Math.max(0, (data.xp / data.xpToNext) * 100)) : 0;
    this.xpFill.style.width = `${xpPct.toFixed(1)}%`;
    this.xpLabel.textContent = `LV ${data.level}  •  ${Math.floor(data.xp)} / ${Math.floor(data.xpToNext)} XP`;

    const stageSuffix = ` • T${data.tier}${data.challengeTag ? ` • ${data.challengeTag}` : ''}`;
    this.stageBadge.textContent = data.isEndless
      ? `Endless • ${data.stageName}${stageSuffix}`
      : `Stage ${data.stageIndex + 1} • ${data.stageName}${stageSuffix}`;

    if (data.muted !== this.lastMutedState) {
      this.lastMutedState = data.muted;
      this.hudMuteBtn.textContent = data.muted ? 'MUTED [M]' : 'SFX ON [M]';
      this.hudMuteBtn.classList.toggle('muted', data.muted);
      this.syncMenuMuteButton(data.muted);
    }

    if (data.isEndless || data.stageTimeRemaining <= 0) {
      this.timerEl.textContent = formatClock(data.timeElapsed);
      this.timerEl.classList.toggle('urgent', Boolean(data.boss));
    } else {
      this.timerEl.textContent = formatClock(data.stageTimeRemaining);
      this.timerEl.classList.toggle('urgent', data.stageTimeRemaining <= 30);
    }

    this.killsEl.textContent = `${data.kills} KILLS`;
    this.silverEl.textContent = `${data.silver} SLV`;
    this.goldEl.textContent = `${data.gold} G`;
    this.lastHudSkips = data.skips;
    this.lastHudBanishes = data.banishes;
    if (this.lastHudSkips > 0 || this.lastHudBanishes > 0) {
      this.goldEl.title = `Gold: ${data.gold} • Skips: ${data.skips} • Banishes: ${data.banishes}`;
    } else {
      this.goldEl.title = `Gold: ${data.gold}`;
    }
    if (data.curseLevel > 0) {
      this.curseEl.textContent = `CURSE ${data.curseLevel}`;
      this.curseEl.classList.remove('mb-hidden');
    } else {
      this.curseEl.classList.add('mb-hidden');
    }

    this.swarmBanner.classList.toggle('mb-hidden', !data.finalSwarmActive);
    this.portalBanner.classList.toggle('mb-hidden', !data.portalReady || Boolean(data.boss));

    if (data.boss) {
      const bPct = data.boss.maxHp > 0 ? Math.max(0, Math.min(100, (data.boss.hp / data.boss.maxHp) * 100)) : 0;
      this.bossBar.classList.remove('mb-hidden');
      this.bossBar.classList.toggle('phase2', data.boss.phase === 2);
      this.bossNameEl.textContent =
        data.boss.phase === 2 ? `${data.boss.name} — ENRAGED` : `${data.boss.name} • ${data.boss.title}`;
      this.bossHpText.textContent = `${Math.max(0, Math.ceil(data.boss.hp))} / ${Math.ceil(data.boss.maxHp)}`;
      this.bossFill.style.width = `${bPct.toFixed(1)}%`;
    } else {
      this.bossBar.classList.add('mb-hidden');
    }

    this.lvlBadge.textContent = `LV ${data.level}`;
    if (this.lastHudLevel >= 1 && data.level > this.lastHudLevel) {
      this.triggerLevelUpPulse();
    }
    this.lastHudLevel = data.level;
    const hpPct = data.maxHp > 0 ? Math.max(0, Math.min(100, (data.hp / data.maxHp) * 100)) : 0;
    this.hpFill.style.width = `${hpPct.toFixed(1)}%`;
    this.hpFill.classList.toggle('low', hpPct <= 30);
    this.hpTrack.classList.toggle('low', hpPct <= 30);
    const bonusText =
      data.speedDamageBonusPct && data.speedDamageBonusPct > 0
        ? ` • +${Math.round(data.speedDamageBonusPct)}% SPD DMG`
        : '';
    this.hpText.textContent = `${Math.max(0, Math.ceil(data.hp))} / ${Math.ceil(data.maxHp)}${bonusText}`;

    // Rebuild Weapon slots only when changed or seal countdown integer ticks
    const sealedSecs = data.sealedWeaponsTimer > 0 ? Math.ceil(data.sealedWeaponsTimer) : 0;
    const wListSig = data.weapons.map((w) => `${w.id}:${w.level}`).join(',');
    const wSig = `${wListSig}|seal:${sealedSecs}`;
    if (wSig !== this.lastWeaponsSig) {
      const animatePop =
        this.lastWeaponsListSig !== '__init__' && wListSig !== this.lastWeaponsListSig;
      this.lastWeaponsSig = wSig;
      this.lastWeaponsListSig = wListSig;
      clearNode(this.weaponsRow);
      for (let i = 0; i < 4; i++) {
        const slotData = data.weapons[i];
        if (!slotData) {
          const empty = createEl('div', 'mb-slot empty');
          empty.appendChild(createEl('span', 'mb-slot-kind', 'WPN'));
          this.weaponsRow.appendChild(empty);
        } else {
          const cfg = WEAPON_MAP[slotData.id];
          const isSealed = sealedSecs > 0 && i > 0;
          const classes = ['mb-slot'];
          if (animatePop) classes.push('mb-slot-pop');
          if (isSealed) classes.push('sealed');
          const box = createEl('div', classes.join(' '));
          box.style.borderColor = hexColor(cfg.color);
          const code = createEl('span', 'mb-slot-code', cfg.shortIcon);
          code.style.color = hexColor(cfg.color);
          box.appendChild(code);
          box.appendChild(createEl('span', 'mb-slot-kind', 'WPN'));
          box.appendChild(createEl('span', 'mb-slot-lvl', String(slotData.level)));
          if (isSealed) {
            box.appendChild(createEl('div', 'mb-slot-seal-overlay', `🔒 ${sealedSecs}s`));
          }
          this.weaponsRow.appendChild(box);
        }
      }
    }

    // Rebuild Tome slots only when changed
    const tSig = data.tomes.map((t) => `${t.id}:${t.level}`).join(',');
    if (tSig !== this.lastTomesSig) {
      const animatePop = this.lastTomesSig !== '__init__';
      this.lastTomesSig = tSig;
      clearNode(this.tomesRow);
      for (let i = 0; i < 4; i++) {
        const slotData = data.tomes[i];
        if (!slotData) {
          const empty = createEl('div', 'mb-slot empty');
          empty.appendChild(createEl('span', 'mb-slot-kind', 'TOME'));
          this.tomesRow.appendChild(empty);
        } else {
          const cfg = TOME_MAP[slotData.id];
          const box = createEl('div', animatePop ? 'mb-slot mb-slot-pop' : 'mb-slot');
          box.style.borderColor = hexColor(cfg.color);
          const code = createEl('span', 'mb-slot-code', cfg.shortIcon);
          code.style.color = hexColor(cfg.color);
          box.appendChild(code);
          box.appendChild(createEl('span', 'mb-slot-kind', 'TOME'));
          box.appendChild(createEl('span', 'mb-slot-lvl', String(slotData.level)));
          this.tomesRow.appendChild(box);
        }
      }
    }

    // Rebuild Relic strip only when changed
    const rEntries = Object.entries(data.relics).filter(([, count]) => (count ?? 0) > 0) as Array<
      [RelicId, number]
    >;
    const rSig = rEntries.map(([id, c]) => `${id}:${c}`).join(',');
    if (rSig !== this.lastRelicsSig) {
      this.lastRelicsSig = rSig;
      clearNode(this.relicStrip);
      for (const [id, count] of rEntries) {
        const cfg = RELIC_MAP[id];
        const chip = createEl('span', 'mb-relic-chip');
        chip.title = `${cfg.name}: ${cfg.description}`;
        const code = createEl('span', '', cfg.shortIcon);
        code.style.color = hexColor(cfg.color);
        chip.appendChild(code);
        if (count > 1) {
          chip.appendChild(createEl('span', 'count', `x${count}`));
        }
        this.relicStrip.appendChild(chip);
      }
    }

    // Interact prompt
    if (data.interactPrompt && this.phase === 'PLAYING') {
      this.interactKeyEl.textContent = data.interactPrompt.keyHint;
      this.interactLabelEl.textContent =
        data.interactPrompt.cost && data.interactPrompt.cost > 0
          ? `${data.interactPrompt.label} (${data.interactPrompt.cost} SLV)`
          : data.interactPrompt.label;
      this.interactPromptEl.classList.remove('mb-hidden');
    } else {
      this.interactPromptEl.classList.add('mb-hidden');
    }

    // Charge shrine bar
    if (data.chargeShrineProgress && this.phase === 'PLAYING') {
      const pct = Math.max(0, Math.min(100, Math.round(data.chargeShrineProgress.progress * 100)));
      this.chargeLabelEl.textContent = `${data.chargeShrineProgress.label} ${pct}%`;
      this.chargeFillEl.style.width = `${pct}%`;
      this.chargeWrapEl.classList.remove('mb-hidden');
    } else {
      this.chargeWrapEl.classList.add('mb-hidden');
    }

    // Pointer lock resume banner
    this.lockBannerBtn.classList.toggle('mb-hidden', this.phase !== 'PLAYING' || data.isPointerLocked);
  }

  toggleBanishMode(): boolean {
    if (
      (this.banishModalKind !== 'draft' && this.banishModalKind !== 'moai') ||
      this.activeBanishesLeft <= 0
    ) {
      this.banishMode = false;
      this.syncBanishModeUi();
      return false;
    }
    this.banishMode = !this.banishMode;
    this.syncBanishModeUi();
    return this.banishMode;
  }

  isBanishMode(): boolean {
    return this.banishMode;
  }

  showDraft(
    options: readonly DraftOption[],
    rerollsLeft: number,
    level: number,
    skipsLeft = 0,
    banishesLeft = 0,
  ): void {
    const modal = createEl('div', 'mb-modal');
    modal.id = 'modal-draft';

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker', `Level ${level} Reached`));
    head.appendChild(createEl('h2', 'mb-modal-title', 'Choose an Upgrade'));
    head.appendChild(
      createEl(
        'p',
        'mb-modal-sub',
        'Press [1]/[2]/[3] to pick • [R] Reroll • [X] Skip • [B] Banish',
      ),
    );

    const banishNotice = createEl(
      'div',
      'mb-banish-banner',
      'BANISH MODE ACTIVE — Click a card or press [1]/[2]/[3] to remove it from this run!',
    );

    const grid = createEl('div', 'mb-cards-grid');
    options.forEach((opt, idx) => {
      const card = createEl('div', `mb-draft-card rarity-${opt.rarity}`);
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.dataset.draftIndex = String(idx);
      card.id = `btn-draft-${idx}`;
      card.style.setProperty('--stagger-idx', String(idx));

      const activateCard = () => {
        if (this.banishMode && this.activeBanishesLeft > 0) {
          this.cb.onBanishDraft(idx);
        } else {
          this.cb.onPickDraft(idx);
        }
      };
      card.addEventListener('click', activateCard);
      card.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          if (ev.target !== card && (ev.target as HTMLElement).closest('button')) return;
          ev.preventDefault();
          activateCard();
        }
      });

      const top = createEl('div', 'mb-draft-top');
      const topLeft = createEl('div', 'mb-draft-top-left');
      topLeft.appendChild(createEl('span', `rarity-tag ${opt.rarity}`, opt.rarity));
      if (banishesLeft > 0) {
        const banishPill = createEl('button', 'mb-draft-banish-pill', 'BANISH');
        banishPill.type = 'button';
        banishPill.id = `btn-banish-card-${idx}`;
        banishPill.title = 'Remove this upgrade from future drafts this run';
        banishPill.addEventListener('click', (ev: MouseEvent) => {
          ev.stopPropagation();
          this.cb.onBanishDraft(idx);
        });
        topLeft.appendChild(banishPill);
      }
      top.append(topLeft, createEl('span', 'mb-draft-key', `[${idx + 1}]`));

      const iconRow = createEl('div', 'mb-draft-icon-row');
      const icon = createEl('div', 'mb-draft-icon', opt.shortIcon);
      icon.style.background = hexColor(opt.color);
      const nameWrap = createEl('div');
      nameWrap.appendChild(createEl('div', 'mb-draft-name', opt.name));
      nameWrap.appendChild(
        createEl(
          'div',
          'mb-draft-lvl',
          opt.isNew
            ? `NEW ${opt.category.toUpperCase()}`
            : `LV ${opt.currentLevel} → LV ${opt.nextLevel}`,
        ),
      );
      iconRow.append(icon, nameWrap);

      const desc = createEl('div', 'mb-draft-desc', opt.description);
      const stat = createEl('div', 'mb-draft-stat', opt.statSummary);
      const banishStamp = createEl('div', 'mb-card-banish-stamp', 'BANISH');

      card.append(top, iconRow, desc, stat, banishStamp);
      grid.appendChild(card);
    });

    const footer = createEl('div', 'mb-modal-footer');
    const rerollBtn = createEl(
      'button',
      'mb-btn mb-btn-cyan',
      rerollsLeft > 0 ? `Reroll [R] (${rerollsLeft})` : 'Reroll [R] (0)',
    );
    rerollBtn.id = 'btn-reroll';
    rerollBtn.type = 'button';
    rerollBtn.disabled = rerollsLeft <= 0;
    rerollBtn.addEventListener('click', () => this.cb.onRerollDraft());

    const skipBtn = createEl('button', 'mb-btn mb-btn-sm-pad', `SKIP [X] (${skipsLeft})`);
    skipBtn.id = 'btn-draft-skip';
    skipBtn.type = 'button';
    skipBtn.disabled = skipsLeft <= 0;
    skipBtn.addEventListener('click', () => this.cb.onSkipDraft());

    const banishModeBtn = createEl(
      'button',
      'mb-btn mb-btn-danger mb-btn-sm-pad',
      `BANISH [B] (${banishesLeft})`,
    );
    banishModeBtn.id = 'btn-draft-banish-mode';
    banishModeBtn.type = 'button';
    banishModeBtn.disabled = banishesLeft <= 0;
    banishModeBtn.addEventListener('click', () => this.toggleBanishMode());

    footer.append(rerollBtn, skipBtn, banishModeBtn);
    modal.append(head, banishNotice, grid, footer);
    this.showModal(modal);
    this.banishModalKind = 'draft';
    this.activeBanishesLeft = banishesLeft;
    this.activeBanishModalEl = modal;
    this.activeBanishBtnEl = banishModeBtn;
    this.banishMode = false;
    this.syncBanishModeUi();
  }

  showMicrowave(state: MicrowaveState, playerGold: number): void {
    const modal = createEl('div', 'mb-modal mb-modal-microwave');
    modal.id = 'modal-microwave';

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker mb-kicker-teal', 'Relic Duplicator'));
    head.appendChild(createEl('h2', 'mb-modal-title', 'Cosmic Microwave'));

    const metaBar = createEl('div', 'mb-modal-meta-bar');
    const usesPill = createEl(
      'span',
      `mb-pill mb-mw-uses-pill${state.usesRemaining <= 0 ? ' depleted' : ''}`,
      `Uses: ${state.usesRemaining}/${state.maxUses}`,
    );
    const goldPill = createEl('span', 'mb-pill mb-gold-pill', `${playerGold} G`);
    metaBar.append(usesPill, goldPill);
    head.appendChild(metaBar);

    const owned = state.ownedRelics;
    if (owned.length === 0) {
      const emptyBox = createEl('div', 'mb-mw-empty');
      emptyBox.appendChild(createEl('div', 'mb-mw-empty-title', 'No Relics to Cook Yet'));
      emptyBox.appendChild(
        createEl('p', '', 'Open a Chest or visit Shady Guy to get a Relic first!'),
      );

      const footer = createEl('div', 'mb-modal-footer');
      const cookBtn = createEl('button', 'mb-btn mb-btn-teal mb-btn-lg', 'COOK!');
      cookBtn.id = 'btn-microwave-cook';
      cookBtn.type = 'button';
      cookBtn.disabled = true;

      const closeBtn = createEl('button', 'mb-btn', 'LEAVE [ESC]');
      closeBtn.id = 'btn-microwave-close';
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => this.cb.onCloseMicrowave());

      footer.append(cookBtn, closeBtn);
      modal.append(head, emptyBox, footer);
      this.showModal(modal);
      return;
    }

    let targetRelicId: RelicId = owned[0].relicId;
    let overclockMode = owned.length < 2;
    let sacrificeRelicId: RelicId | null = overclockMode ? null : owned[1].relicId;

    const columns = createEl('div', 'mb-mw-columns');

    // Target column (+1 Clone)
    const targetCol = createEl('div', 'mb-mw-col');
    targetCol.appendChild(createEl('div', 'mb-mw-col-title target', 'Target Relic to Clone (+1)'));
    const targetGrid = createEl('div', 'mb-mw-relic-grid');
    targetCol.appendChild(targetGrid);

    // Sacrifice / Overclock column
    const sacCol = createEl('div', 'mb-mw-col');
    sacCol.appendChild(
      createEl('div', 'mb-mw-col-title sacrifice', 'Sacrifice Relic (-1) or Overclock'),
    );
    const overclockBtn = createEl('button', 'mb-mw-overclock-btn');
    overclockBtn.id = 'btn-microwave-overclock';
    overclockBtn.type = 'button';
    const overclockTitle = createEl('div', 'mb-mw-overclock-title', 'OVERCLOCK (GOLD ONLY)');
    const overclockSub = createEl(
      'div',
      'mb-mw-overclock-sub',
      `Clone without sacrificing a relic • ${state.overclockCostGold} G`,
    );
    overclockBtn.append(overclockTitle, overclockSub);
    const sacGrid = createEl('div', 'mb-mw-relic-grid');
    sacCol.append(overclockBtn, sacGrid);

    columns.append(targetCol, sacCol);

    const summaryBox = createEl('div', 'mb-mw-summary');
    const summaryText = createEl('div', 'mb-mw-summary-text');
    const summaryCost = createEl('div', 'mb-mw-summary-cost');
    summaryBox.append(summaryText, summaryCost);

    const footer = createEl('div', 'mb-modal-footer');
    const cookBtn = createEl('button', 'mb-btn mb-btn-teal mb-btn-lg', 'COOK!');
    cookBtn.id = 'btn-microwave-cook';
    cookBtn.type = 'button';

    const closeBtn = createEl('button', 'mb-btn', 'LEAVE [ESC]');
    closeBtn.id = 'btn-microwave-close';
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.cb.onCloseMicrowave());

    footer.append(cookBtn, closeBtn);

    const targetBtns = new Map<RelicId, HTMLButtonElement>();
    const sacBtns = new Map<RelicId, HTMLButtonElement>();

    const syncMicrowaveState = () => {
      const targetItem = owned.find((r) => r.relicId === targetRelicId) ?? owned[0];
      targetRelicId = targetItem.relicId;

      if (!overclockMode && sacrificeRelicId === targetRelicId) {
        const alt = owned.find((r) => r.relicId !== targetRelicId);
        if (alt) {
          sacrificeRelicId = alt.relicId;
        } else {
          overclockMode = true;
          sacrificeRelicId = null;
        }
      }

      const sacItem = overclockMode ? null : owned.find((r) => r.relicId === sacrificeRelicId) ?? null;
      const cost = overclockMode ? state.overclockCostGold : state.sacrificeCostGold;
      const canAfford = playerGold >= cost;
      const hasUses = state.usesRemaining > 0;

      for (const [rid, btn] of targetBtns) {
        btn.classList.toggle('selected-target', rid === targetRelicId);
      }
      for (const [rid, btn] of sacBtns) {
        const isSameAsTarget = rid === targetRelicId;
        btn.classList.toggle('selected-sacrifice', !overclockMode && rid === sacrificeRelicId);
        btn.classList.toggle('is-target-match', isSameAsTarget);
        btn.disabled = owned.length < 2 || isSameAsTarget;
      }
      overclockBtn.classList.toggle('active', overclockMode);

      summaryText.textContent = sacItem
        ? `Clone +1 ${targetItem.name} • Sacrifice -1 ${sacItem.name}`
        : `Overclock Clone +1 ${targetItem.name} • No Relic Sacrificed`;
      summaryCost.textContent = `${cost} G`;
      summaryBox.classList.toggle('insufficient', !canAfford);

      cookBtn.disabled = !hasUses || !canAfford;
      if (!hasUses) {
        cookBtn.textContent = 'OUT OF USES';
      } else if (!canAfford) {
        cookBtn.textContent = `NEED ${cost} G`;
      } else {
        cookBtn.textContent = `COOK! (${cost} G)`;
      }
    };

    owned.forEach((rel) => {
      const tBtn = createEl('button', `mb-mw-relic-tile rarity-${rel.rarity}`);
      tBtn.type = 'button';
      tBtn.dataset.targetRelic = rel.relicId;
      tBtn.title = rel.description;
      const tIcon = createEl('div', 'mb-mw-relic-icon', rel.shortIcon);
      tIcon.style.background = hexColor(rel.color);
      const tMeta = createEl('div', 'mb-mw-relic-meta');
      tMeta.appendChild(createEl('div', 'mb-mw-relic-name', rel.name));
      tMeta.appendChild(createEl('div', 'mb-mw-relic-stack', `x${rel.stacks}`));
      tBtn.append(tIcon, tMeta);
      tBtn.addEventListener('click', () => {
        targetRelicId = rel.relicId;
        if (!overclockMode && sacrificeRelicId === targetRelicId) {
          const alt = owned.find((r) => r.relicId !== targetRelicId);
          if (alt) {
            sacrificeRelicId = alt.relicId;
          } else {
            overclockMode = true;
            sacrificeRelicId = null;
          }
        }
        syncMicrowaveState();
      });
      targetBtns.set(rel.relicId, tBtn);
      targetGrid.appendChild(tBtn);

      const sBtn = createEl('button', `mb-mw-relic-tile rarity-${rel.rarity}`);
      sBtn.type = 'button';
      sBtn.dataset.sacrificeRelic = rel.relicId;
      sBtn.title = rel.description;
      const sIcon = createEl('div', 'mb-mw-relic-icon', rel.shortIcon);
      sIcon.style.background = hexColor(rel.color);
      const sMeta = createEl('div', 'mb-mw-relic-meta');
      sMeta.appendChild(createEl('div', 'mb-mw-relic-name', rel.name));
      sMeta.appendChild(createEl('div', 'mb-mw-relic-stack', `x${rel.stacks}`));
      sBtn.append(sIcon, sMeta);
      sBtn.addEventListener('click', () => {
        if (rel.relicId === targetRelicId) return;
        overclockMode = false;
        sacrificeRelicId = rel.relicId;
        syncMicrowaveState();
      });
      sacBtns.set(rel.relicId, sBtn);
      sacGrid.appendChild(sBtn);
    });

    overclockBtn.addEventListener('click', () => {
      overclockMode = !overclockMode;
      if (!overclockMode) {
        const alt = owned.find((r) => r.relicId !== targetRelicId);
        if (alt) {
          sacrificeRelicId = alt.relicId;
        } else {
          overclockMode = true;
          sacrificeRelicId = null;
        }
      } else {
        sacrificeRelicId = null;
      }
      syncMicrowaveState();
    });

    cookBtn.addEventListener('click', () => {
      if (cookBtn.disabled) return;
      this.cb.onMicrowaveCook(targetRelicId, overclockMode ? null : sacrificeRelicId);
    });

    syncMicrowaveState();
    modal.append(head, columns, summaryBox, footer);
    this.showModal(modal);
  }

  showMerchant(
    offers: readonly MerchantOffer[],
    playerGold: number,
    refreshCost: number,
  ): void {
    const modal = createEl('div', 'mb-modal mb-modal-merchant');
    modal.id = 'modal-merchant';

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker mb-kicker-shady', 'Shady Guy'));
    head.appendChild(createEl('h2', 'mb-modal-title', 'Back-Alley Deals'));
    head.appendChild(
      createEl(
        'p',
        'mb-modal-sub',
        'No refunds, no questions — spend your Gold on rare relics.',
      ),
    );
    const metaBar = createEl('div', 'mb-modal-meta-bar');
    metaBar.appendChild(createEl('span', 'mb-pill mb-gold-pill', `${playerGold} G`));
    head.appendChild(metaBar);

    const grid = createEl('div', 'mb-cards-grid');
    offers.forEach((offer, idx) => {
      const card = createEl(
        'div',
        `mb-draft-card mb-merchant-card rarity-${offer.rarity}${offer.sold ? ' sold' : ''}`,
      );
      card.style.setProperty('--stagger-idx', String(idx));

      const top = createEl('div', 'mb-draft-top');
      top.appendChild(createEl('span', `rarity-tag ${offer.rarity}`, offer.rarity));
      top.appendChild(
        createEl('span', 'mb-price-tag', offer.sold ? 'SOLD' : `${offer.priceGold} G`),
      );

      const iconRow = createEl('div', 'mb-draft-icon-row');
      const icon = createEl('div', 'mb-draft-icon', offer.shortIcon);
      icon.style.background = hexColor(offer.color);
      const nameWrap = createEl('div');
      nameWrap.appendChild(createEl('div', 'mb-draft-name', offer.name));
      nameWrap.appendChild(
        createEl(
          'div',
          'mb-draft-lvl',
          offer.stacksOwned > 0 ? `OWNED x${offer.stacksOwned}` : 'NEW RELIC',
        ),
      );
      iconRow.append(icon, nameWrap);

      const desc = createEl('div', 'mb-draft-desc', offer.description);

      const buyBtn = createEl(
        'button',
        `mb-btn mb-btn-sm ${offer.sold ? '' : 'mb-btn-primary'} mb-merchant-buy-btn`,
        offer.sold ? 'SOLD' : `BUY (${offer.priceGold} G)`,
      );
      buyBtn.type = 'button';
      buyBtn.id = `btn-merchant-buy-${idx}`;
      buyBtn.disabled = offer.sold || playerGold < offer.priceGold;
      buyBtn.addEventListener('click', () => {
        if (buyBtn.disabled) return;
        this.cb.onBuyMerchantOffer(offer.id);
      });

      card.append(top, iconRow, desc, buyBtn);
      if (offer.sold) {
        card.appendChild(createEl('div', 'mb-sold-stamp', 'SOLD'));
      }
      grid.appendChild(card);
    });

    const footer = createEl('div', 'mb-modal-footer');
    const refreshBtn = createEl(
      'button',
      'mb-btn mb-btn-lime',
      `REFRESH (${refreshCost}G)`,
    );
    refreshBtn.id = 'btn-merchant-refresh';
    refreshBtn.type = 'button';
    refreshBtn.disabled = playerGold < refreshCost;
    refreshBtn.addEventListener('click', () => {
      if (refreshBtn.disabled) return;
      this.cb.onRefreshMerchant();
    });

    const closeBtn = createEl('button', 'mb-btn', 'LEAVE [ESC]');
    closeBtn.id = 'btn-merchant-close';
    closeBtn.type = 'button';
    closeBtn.addEventListener('click', () => this.cb.onCloseMerchant());

    footer.append(refreshBtn, closeBtn);
    modal.append(head, grid, footer);
    this.showModal(modal);
  }

  showMoai(
    options: readonly MoaiOption[],
    skipsLeft: number,
    banishesLeft: number,
  ): void {
    const modal = createEl('div', 'mb-modal mb-modal-moai');
    modal.id = 'modal-moai';

    const head = createEl('div', 'mb-modal-head');
    const emblem = createEl('div', 'mb-moai-emblem', 'MOAI');
    head.appendChild(emblem);
    head.appendChild(createEl('div', 'mb-modal-kicker mb-kicker-moai', 'Ancient Statue'));
    head.appendChild(createEl('h2', 'mb-modal-title', 'Moai Relic Blessing'));
    head.appendChild(
      createEl(
        'p',
        'mb-modal-sub',
        'Choose one free Relic • [1]/[2]/[3] Pick • [X] Skip • [B] Banish',
      ),
    );

    const banishNotice = createEl(
      'div',
      'mb-banish-banner',
      'BANISH MODE ACTIVE — Click a Relic or press [1]/[2]/[3] to banish it from this run!',
    );

    const grid = createEl('div', 'mb-cards-grid');
    options.forEach((opt, idx) => {
      const card = createEl('div', `mb-draft-card mb-moai-card rarity-${opt.rarity}`);
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      card.dataset.moaiIndex = String(idx);
      card.id = `btn-moai-${idx}`;
      card.style.setProperty('--stagger-idx', String(idx));

      const activateCard = () => {
        if (this.banishMode && this.activeBanishesLeft > 0) {
          this.cb.onBanishMoai(idx);
        } else {
          this.cb.onPickMoai(idx);
        }
      };
      card.addEventListener('click', activateCard);
      card.addEventListener('keydown', (ev: KeyboardEvent) => {
        if (ev.key === 'Enter' || ev.key === ' ') {
          if (ev.target !== card && (ev.target as HTMLElement).closest('button')) return;
          ev.preventDefault();
          activateCard();
        }
      });

      const top = createEl('div', 'mb-draft-top');
      const topLeft = createEl('div', 'mb-draft-top-left');
      topLeft.appendChild(createEl('span', `rarity-tag ${opt.rarity}`, opt.rarity));
      if (banishesLeft > 0) {
        const banishPill = createEl('button', 'mb-draft-banish-pill', 'BANISH');
        banishPill.type = 'button';
        banishPill.id = `btn-moai-banish-${idx}`;
        banishPill.title = 'Banish this relic from future drops this run';
        banishPill.addEventListener('click', (ev: MouseEvent) => {
          ev.stopPropagation();
          this.cb.onBanishMoai(idx);
        });
        topLeft.appendChild(banishPill);
      }
      top.append(topLeft, createEl('span', 'mb-draft-key', `[${idx + 1}]`));

      const iconRow = createEl('div', 'mb-draft-icon-row');
      const icon = createEl('div', 'mb-draft-icon', opt.shortIcon);
      icon.style.background = hexColor(opt.color);
      const nameWrap = createEl('div');
      nameWrap.appendChild(createEl('div', 'mb-draft-name', opt.name));
      nameWrap.appendChild(
        createEl(
          'div',
          'mb-draft-lvl',
          opt.stacksOwned > 0 ? `FREE • OWNED x${opt.stacksOwned}` : 'FREE NEW RELIC',
        ),
      );
      iconRow.append(icon, nameWrap);

      const desc = createEl('div', 'mb-draft-desc', opt.description);
      const banishStamp = createEl('div', 'mb-card-banish-stamp', 'BANISH');

      card.append(top, iconRow, desc, banishStamp);
      grid.appendChild(card);
    });

    const footer = createEl('div', 'mb-modal-footer');
    const skipBtn = createEl('button', 'mb-btn mb-btn-sm-pad', `SKIP [X] (${skipsLeft})`);
    skipBtn.id = 'btn-moai-skip';
    skipBtn.type = 'button';
    skipBtn.disabled = skipsLeft <= 0;
    skipBtn.addEventListener('click', () => this.cb.onSkipMoai());

    const banishModeBtn = createEl(
      'button',
      'mb-btn mb-btn-danger mb-btn-sm-pad',
      `BANISH [B] (${banishesLeft})`,
    );
    banishModeBtn.id = 'btn-moai-banish-mode';
    banishModeBtn.type = 'button';
    banishModeBtn.disabled = banishesLeft <= 0;
    banishModeBtn.addEventListener('click', () => this.toggleBanishMode());

    footer.append(skipBtn, banishModeBtn);
    modal.append(head, banishNotice, grid, footer);
    this.showModal(modal);
    this.banishModalKind = 'moai';
    this.activeBanishesLeft = banishesLeft;
    this.activeBanishModalEl = modal;
    this.activeBanishBtnEl = banishModeBtn;
    this.banishMode = false;
    this.syncBanishModeUi();
  }

  showShrine(
    shrineType: ShrineType,
    boons: readonly ShrineBoon[],
    playerHp: number,
    maxHp: number,
  ): void {
    const modal = createEl('div', 'mb-modal');
    modal.id = 'modal-shrine';

    const titleMap: Record<ShrineType, { kicker: string; title: string; sub: string }> = {
      charge: {
        kicker: 'Charge Shrine Complete',
        title: 'Claim a Permanent Boon',
        sub: 'Ancient energy surges around you — pick one blessing',
      },
      greed: {
        kicker: 'Altar of Greed',
        title: 'Accept a Dark Bargain',
        sub: `Current HP: ${Math.ceil(playerHp)} / ${Math.ceil(maxHp)} — choose risk or reward`,
      },
      magnet: {
        kicker: 'Magnet Shrine',
        title: 'Pull Every Shard',
        sub: 'Choose an extra magnetic blessing',
      },
    };
    const meta = titleMap[shrineType];

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker', meta.kicker));
    head.appendChild(createEl('h2', 'mb-modal-title', meta.title));
    head.appendChild(createEl('p', 'mb-modal-sub', meta.sub));

    const grid = createEl('div', 'mb-cards-grid');
    boons.forEach((boon, idx) => {
      const card = createEl('button', `mb-draft-card rarity-${boon.rarity}`);
      card.type = 'button';
      card.dataset.boonIndex = String(idx);
      card.id = `btn-boon-${idx}`;
      card.style.setProperty('--stagger-idx', String(idx));
      card.addEventListener('click', () => this.cb.onPickShrineBoon(boon));

      const top = createEl('div', 'mb-draft-top');
      top.appendChild(createEl('span', `rarity-tag ${boon.rarity}`, boon.rarity));
      top.appendChild(createEl('span', 'mb-draft-key', `[${idx + 1}]`));

      const name = createEl('div', 'mb-draft-name', boon.name);
      const desc = createEl('div', 'mb-draft-desc', boon.description);

      const extras: string[] = [];
      if (boon.healPct && boon.healPct > 0) extras.push(`+${Math.round(boon.healPct * 100)}% HP Heal`);
      if (boon.healPct && boon.healPct < 0) extras.push(`Pay ${Math.abs(Math.round(boon.healPct * 100))}% HP`);
      if (boon.instantSilver) extras.push(`+${boon.instantSilver} Silver`);
      if (boon.curseDifficultyAdd) extras.push(`+${Math.round(boon.curseDifficultyAdd * 100)}% Enemy Threat`);
      if (boon.triggerMagnetBurst) extras.push('Vacuum All XP');

      card.append(top, name, desc);
      if (extras.length > 0) {
        card.appendChild(createEl('div', 'mb-draft-stat', extras.join(' • ')));
      }

      grid.appendChild(card);
    });

    modal.append(head, grid);
    this.showModal(modal);
  }

  showChest(reward: ChestReward): void {
    this.clearChestListeners();
    this.activeChestReward = reward;
    this.chestFinished = false;

    const modal = createEl('div', 'mb-modal mb-modal-compact');
    modal.id = 'modal-chest';

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker', 'Treasure Chest'));
    head.appendChild(createEl('h2', 'mb-modal-title', 'Relic Roulette!'));

    const stage = createEl('div', 'mb-chest-stage');
    const reel = createEl('div', 'mb-chest-reel spinning', '???');
    const rarityBadge = createEl('span', `rarity-tag common`, 'ROLLING');
    const nameEl = createEl('div', 'mb-chest-reward-name', 'Spinning...');
    const descEl = createEl('div', 'mb-chest-reward-desc', 'Unlocking ancient loot inside...');

    const footer = createEl('div', 'mb-modal-footer');
    const claimBtn = createEl('button', 'mb-btn mb-btn-primary', 'Claim Relic [Enter]');
    claimBtn.id = 'btn-chest-claim';
    claimBtn.type = 'button';

    const reveal = () => {
      if (this.chestFinished || !this.activeChestReward) return;
      this.chestFinished = true;
      if (this.chestSpinTimer !== null && typeof window !== 'undefined') {
        window.clearInterval(this.chestSpinTimer);
        this.chestSpinTimer = null;
      }
      const r = this.activeChestReward;
      reel.textContent = r.shortIcon;
      reel.style.background = `radial-gradient(circle at 35% 30%, ${hexColor(r.color)} 0%, #1b2438 100%)`;
      reel.className = `mb-chest-reel revealed rarity-${r.rarity}`;
      if (r.rarity === 'epic' || r.rarity === 'legendary') {
        modal.classList.add(`chest-aura-${r.rarity}`);
      }
      rarityBadge.className = `rarity-tag ${r.rarity}`;
      rarityBadge.textContent = `${r.rarity} • Stack ${r.stacksAfter}`;
      nameEl.textContent = r.name;
      descEl.textContent =
        r.silverBonus > 0 ? `${r.description} (+${r.silverBonus} Bonus Silver!)` : r.description;
      claimBtn.textContent = 'Claim Reward [Enter]';
    };

    claimBtn.addEventListener('click', () => {
      if (!this.chestFinished) {
        reveal();
        return;
      }
      this.clearChestListeners();
      this.cb.onCloseChest();
    });

    footer.appendChild(claimBtn);
    stage.append(reel, rarityBadge, nameEl, descEl);
    modal.append(head, stage, footer);
    this.showModal(modal);

    // Roulette cycle through relic icons for tactile arcade juice
    let ticks = 0;
    const totalTicks = 13;
    if (typeof window !== 'undefined') {
      this.chestSpinTimer = window.setInterval(() => {
        ticks += 1;
        if (ticks >= totalTicks) {
          reveal();
          return;
        }
        const pick = RELICS[ticks % RELICS.length];
        reel.textContent = pick.shortIcon;
        reel.style.background = `radial-gradient(circle at 35% 30%, ${hexColor(pick.color)} 0%, #1b2438 100%)`;
        nameEl.textContent = pick.name;
      }, 65);
    } else {
      reveal();
    }

    this.chestKeyListener = (ev: KeyboardEvent) => {
      if (this.phase !== 'CHEST') return;
      if (ev.key === 'Enter' || ev.key === ' ') {
        ev.preventDefault();
        if (!this.chestFinished) {
          reveal();
        } else {
          this.clearChestListeners();
          this.cb.onCloseChest();
        }
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.chestKeyListener);
    }
  }

  setPauseSnapshot(snapshot: PauseSnapshot): void {
    this.latestPauseSnapshot = {
      ...snapshot,
      weapons: snapshot.weapons.slice(),
      tomes: snapshot.tomes.slice(),
      relics: { ...snapshot.relics },
      breakdown: snapshot.breakdown.slice(),
    };
    this.latestPauseBreakdown = snapshot.breakdown.slice();

    if (this.phase !== 'PAUSED') return;
    const pauseModal = this.modalBackdrop.querySelector('#modal-pause');
    if (!pauseModal) {
      this.renderPauseModal();
      return;
    }

    const ribbon = pauseModal.querySelector('.mb-pause-ribbon');
    if (ribbon) {
      ribbon.textContent = this.formatPauseRibbon(this.latestPauseSnapshot);
    }
    const overviewPane = pauseModal.querySelector('.mb-pause-pane-overview') as HTMLElement | null;
    if (overviewPane) {
      clearNode(overviewPane);
      this.renderPauseOverviewContent(overviewPane);
    }
  }

  setPauseBreakdown(entries: readonly WeaponBreakdownEntry[]): void {
    this.latestPauseBreakdown = entries.slice();
    if (this.latestPauseSnapshot) {
      this.latestPauseSnapshot = {
        ...this.latestPauseSnapshot,
        breakdown: this.latestPauseBreakdown,
      };
    }
    if (this.phase !== 'PAUSED') return;
    const pauseModal = this.modalBackdrop.querySelector('#modal-pause');
    if (!pauseModal) return;
    const existing = pauseModal.querySelector('#pause-dps-panel');
    const nextPanel = this.buildWeaponBreakdownPanel(
      'pause-dps-panel',
      this.latestPauseBreakdown,
    );
    if (existing && existing.parentElement) {
      existing.parentElement.replaceChild(nextPanel, existing);
    } else {
      const overviewPane = pauseModal.querySelector('.mb-pause-pane-overview');
      if (overviewPane) {
        overviewPane.appendChild(nextPanel);
      } else {
        pauseModal.appendChild(nextPanel);
      }
    }
  }

  showStageClear(
    stageName: string,
    nextStageName: string | null,
    runStats: RunStats,
    isFinalStage: boolean,
    breakdown?: readonly WeaponBreakdownEntry[],
  ): void {
    const modal = createEl('div', 'mb-modal mb-modal-compact mb-modal-summary');
    modal.id = 'modal-stage-clear';

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker', 'Stage Cleared'));
    head.appendChild(createEl('h2', 'mb-modal-title', `${stageName} Conquered!`));
    head.appendChild(
      createEl(
        'p',
        'mb-modal-sub',
        isFinalStage
          ? 'The realm boss has fallen! Push deeper in Endless Swarm or bank your victory.'
          : `Portal stabilized — prepare for ${nextStageName ?? 'the next stage'}.`,
      ),
    );

    const grid = this.buildSummaryGrid(runStats, runStats.silverEarned);
    const dpsPanel = this.buildWeaponBreakdownPanel('stage-clear-dps-panel', breakdown ?? []);
    const footer = createEl('div', 'mb-modal-footer');

    if (!isFinalStage && nextStageName) {
      const nextBtn = createEl('button', 'mb-btn mb-btn-emerald mb-btn-lg', `Next: ${nextStageName}`);
      nextBtn.id = 'btn-proceed-stage';
      nextBtn.type = 'button';
      nextBtn.addEventListener('click', () => this.cb.onProceedStage());
      footer.appendChild(nextBtn);
    } else {
      const endlessBtn = createEl('button', 'mb-btn mb-btn-purple mb-btn-lg', 'Enter Endless Swarm');
      endlessBtn.id = 'btn-enter-endless';
      endlessBtn.type = 'button';
      endlessBtn.addEventListener('click', () => this.cb.onEnterEndless());
      footer.appendChild(endlessBtn);
    }

    const restartBtn = createEl('button', 'mb-btn', 'New Run');
    restartBtn.id = 'btn-stage-restart';
    restartBtn.type = 'button';
    restartBtn.addEventListener('click', () => this.cb.onRestart());

    const menuBtn = createEl('button', 'mb-btn', 'Main Menu');
    menuBtn.id = 'btn-stage-menu';
    menuBtn.type = 'button';
    menuBtn.addEventListener('click', () => this.cb.onQuitToMenu());

    footer.append(restartBtn, menuBtn);
    modal.append(head, grid, dpsPanel, footer);
    this.showModal(modal);
  }

  showGameOver(
    runStats: RunStats,
    silverEarned: number,
    isNewBest: boolean,
    save: SaveData,
    breakdown?: readonly WeaponBreakdownEntry[],
  ): void {
    this.saveData = save;
    const modal = createEl('div', 'mb-modal mb-modal-compact mb-modal-summary');
    modal.id = 'modal-game-over';

    const head = createEl('div', 'mb-modal-head');
    head.appendChild(createEl('div', 'mb-modal-kicker', 'Run Complete'));
    const title = createEl('h2', 'mb-modal-title', runStats.bossDefeated ? 'Bonked to Legend' : 'You Got Bonked!');
    if (isNewBest) {
      title.appendChild(createEl('span', 'mb-new-best', 'NEW BEST!'));
    }
    head.appendChild(title);
    head.appendChild(
      createEl(
        'p',
        'mb-modal-sub',
        `Total Banked Silver: ${save.silver} SLV  •  Gold Spent: ${runStats.goldSpent} G  •  Top Score: ${save.bestRuns[0]?.score ?? runStats.score}`,
      ),
    );

    const grid = this.buildSummaryGrid(runStats, silverEarned);
    const dpsPanel = this.buildWeaponBreakdownPanel('gameover-dps-panel', breakdown ?? []);
    const footer = createEl('div', 'mb-modal-footer');

    const retryBtn = createEl('button', 'mb-btn mb-btn-primary mb-btn-lg', 'Play Again');
    retryBtn.id = 'btn-restart';
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', () => this.cb.onRestart());

    const menuBtn = createEl('button', 'mb-btn', 'Main Menu');
    menuBtn.id = 'btn-quit-menu';
    menuBtn.type = 'button';
    menuBtn.addEventListener('click', () => this.cb.onQuitToMenu());

    footer.append(retryBtn, menuBtn);
    modal.append(head, grid, dpsPanel, footer);
    this.showModal(modal);
  }

  showToast(msg: string, tone: 'info' | 'gold' | 'danger' | 'success' = 'info'): void {
    const toast = createEl('div', `mb-toast ${tone}`, msg);
    this.toastStack.appendChild(toast);

    while (this.toastStack.children.length > 4) {
      this.toastStack.removeChild(this.toastStack.firstChild as ChildNode);
    }

    if (typeof window !== 'undefined') {
      const id = window.setTimeout(() => {
        this.toastTimers.delete(id);
        if (toast.parentElement) toast.parentElement.removeChild(toast);
      }, 2800);
      this.toastTimers.add(id);
    }
  }

  destroy(): void {
    this.clearChestListeners();
    this.clearLevelFlash();
    this.resetStageDrag();
    if (typeof window !== 'undefined') {
      if (this.menuKeyListener) {
        window.removeEventListener('keydown', this.menuKeyListener);
        this.menuKeyListener = null;
      }
      window.removeEventListener('pointermove', this.boundStagePointerMove);
      window.removeEventListener('pointerup', this.boundStagePointerUp);
      window.removeEventListener('pointercancel', this.boundStagePointerUp);
    }
    for (const id of this.toastTimers) {
      if (typeof window !== 'undefined') window.clearTimeout(id);
    }
    this.toastTimers.clear();
    clearNode(this.root);
  }

  // ---------------------------------------------------------------------------
  // Internal Menu Sync & Render Helpers
  // ---------------------------------------------------------------------------

  private syncHeroPlinth(): void {
    const cfg = CHARACTER_MAP[this.selectedCharId] ?? CHARACTERS[0];
    const startWpn = WEAPON_MAP[cfg.startingWeapon];
    const unlocked = this.getUnlockedCharacters();
    const canCycle = unlocked.length > 1;

    this.heroPrevBtn.disabled = !canCycle;
    this.heroNextBtn.disabled = !canCycle;

    clearNode(this.heroPlinthEmblem);
    this.heroPlinthEmblem.style.background = hexColor(cfg.visual.primaryColor);
    this.heroPlinthEmblem.style.color = contrastInkColor(cfg.visual.primaryColor);
    this.heroPlinthEmblem.classList.toggle('dark-bg', isDarkColor(cfg.visual.primaryColor));
    this.heroPlinthEmblem.title = `${cfg.name} (${getHeroBadgeIcon(cfg.id)})`;
    this.heroPlinthEmblem.appendChild(createHeroClassSvg(cfg.id, 'mb-hero-class-svg plinth'));

    this.heroPlinthName.textContent = cfg.name;
    this.heroPlinthTitle.textContent = cfg.title;
    this.heroPlinthWpn.textContent = startWpn.name;
    this.heroPlinthWpn.style.borderColor = hexColor(startWpn.color);

    clearNode(this.heroPlinthStatsHost);
    this.heroPlinthStatsHost.appendChild(buildHeroStatBarsEl(cfg, true));

    clearNode(this.heroPlinthPassive);
    this.heroPlinthPassive.appendChild(createEl('strong', '', `${cfg.passiveName}: `));
    this.heroPlinthPassive.appendChild(createEl('span', '', cfg.passiveDescription));
  }

  private syncNavStatusTags(): void {
    const save = this.saveData;
    const cfg = CHARACTER_MAP[this.selectedCharId] ?? CHARACTERS[0];
    const { biomeId, tier, challengeId } = this.getRunSelection();
    const biome = BIOME_MAP[biomeId];
    const chal = challengeId ? CHALLENGE_MAP[challengeId] : null;

    const charTag = this.navStatusTags.get('characters');
    if (charTag) {
      charTag.className = 'mb-nav-status';
      charTag.textContent = cfg.name;
    }

    const stageTag = this.navStatusTags.get('stages');
    if (stageTag) {
      stageTag.className = 'mb-nav-status';
      stageTag.textContent = chal
        ? `S${biome.stageIndex + 1} • T${tier} • ${chal.shortTag}`
        : `S${biome.stageIndex + 1} • T${tier}`;
    }

    const shopTag = this.navStatusTags.get('shop');
    if (shopTag) {
      const canBuy = this.hasAffordableMetaUpgrade(save);
      if (canBuy) {
        shopTag.className = 'mb-nav-status mb-upgrade-pip';
        shopTag.textContent = 'UPGRADE';
      } else {
        const totalLv = save
          ? Object.values(save.metaUpgrades).reduce((sum, lv) => sum + lv, 0)
          : 0;
        const maxLv = META_UPGRADES.reduce((sum, u) => sum + u.maxLevel, 0);
        shopTag.className = 'mb-nav-status';
        shopTag.textContent = totalLv > 0 ? `${totalLv}/${maxLv}` : '';
      }
    }

    const questsTag = this.navStatusTags.get('quests');
    if (questsTag) {
      const unclaimed = getUnclaimedQuestCountFromSave(save);
      const completed = save ? new Set<QuestId>(save.completedQuests).size : 0;
      questsTag.className = 'mb-nav-status';
      questsTag.textContent = unclaimed > 0 ? '' : `${completed}/${QUESTS.length}`;
    }

    const runsTag = this.navStatusTags.get('bestruns');
    if (runsTag) {
      const topScore = save?.bestRuns[0]?.score ?? 0;
      runsTag.className = topScore > 0 ? 'mb-nav-status gold' : 'mb-nav-status';
      runsTag.textContent = topScore > 0 ? formatCompactDamage(topScore) : '';
    }

    const settingsTag = this.navStatusTags.get('settings');
    if (settingsTag) {
      settingsTag.className = 'mb-nav-status';
      settingsTag.textContent = save?.settings.retroPixelMode ? 'PS1' : '';
    }
  }

  private triggerLevelUpPulse(): void {
    this.clearLevelFlash();
    this.xpWrap.classList.add('level-flash');
    this.lvlBadge.classList.add('level-pop');
    if (typeof window !== 'undefined') {
      this.levelFlashTimer = window.setTimeout(() => {
        this.clearLevelFlash();
      }, 760);
    }
  }

  private clearLevelFlash(): void {
    if (this.levelFlashTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.levelFlashTimer);
      this.levelFlashTimer = null;
    }
    this.xpWrap.classList.remove('level-flash');
    this.lvlBadge.classList.remove('level-pop');
  }

  private clearChestListeners(): void {
    if (this.chestSpinTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.chestSpinTimer);
      this.chestSpinTimer = null;
    }
    if (this.chestKeyListener && typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.chestKeyListener);
      this.chestKeyListener = null;
    }
    this.activeChestReward = null;
    this.chestFinished = false;
  }

  private syncBanishModeUi(): void {
    if (this.activeBanishModalEl) {
      this.activeBanishModalEl.classList.toggle('banish-active', this.banishMode);
    }
    if (this.activeBanishBtnEl) {
      this.activeBanishBtnEl.classList.toggle('mb-btn-banish-active', this.banishMode);
      this.activeBanishBtnEl.textContent = this.banishMode
        ? `CANCEL BANISH [B] (${this.activeBanishesLeft})`
        : `BANISH [B] (${this.activeBanishesLeft})`;
    }
  }

  private resetBanishMode(): void {
    this.banishMode = false;
    this.banishModalKind = null;
    this.activeBanishesLeft = 0;
    this.activeBanishModalEl = null;
    this.activeBanishBtnEl = null;
  }

  private showModal(content: HTMLElement): void {
    this.lastUiRenderMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    this.resetBanishMode();
    clearNode(this.modalBackdrop);
    this.modalBackdrop.appendChild(content);
    this.modalBackdrop.classList.remove('mb-hidden');
  }

  private hideModal(): void {
    this.resetBanishMode();
    clearNode(this.modalBackdrop);
    this.modalBackdrop.classList.add('mb-hidden');
  }

  private buildWeaponBreakdownPanel(
    id: string,
    entries: readonly WeaponBreakdownEntry[],
  ): HTMLDivElement {
    const panel = createEl('div', 'mb-dps-panel');
    panel.id = id;

    const totalDamage = entries.reduce(
      (sum, entry) => sum + (Number.isFinite(entry.damageDealt) && entry.damageDealt > 0 ? entry.damageDealt : 0),
      0,
    );

    const header = createEl('div', 'mb-dps-header');
    header.appendChild(createEl('span', 'mb-dps-title', 'Weapon Damage & DPS'));
    if (totalDamage > 0) {
      header.appendChild(
        createEl('span', 'mb-dps-total', `${formatCompactDamage(totalDamage)} Total`),
      );
    }
    panel.appendChild(header);

    if (entries.length === 0 || totalDamage <= 0) {
      panel.appendChild(createEl('div', 'mb-dps-empty', 'No weapon damage recorded yet.'));
      return panel;
    }

    const sorted = entries
      .slice()
      .sort((a, b) => (Number.isFinite(b.damageDealt) ? b.damageDealt : 0) - (Number.isFinite(a.damageDealt) ? a.damageDealt : 0));

    const list = createEl('div', 'mb-dps-list');
    sorted.forEach((entry, idx) => {
      const dmg = Number.isFinite(entry.damageDealt) && entry.damageDealt > 0 ? entry.damageDealt : 0;
      const dps = Number.isFinite(entry.dps) && entry.dps > 0 ? entry.dps : 0;
      const share = Number.isFinite(entry.sharePct)
        ? Math.max(0, Math.min(100, entry.sharePct))
        : 0;
      const colorStr = hexColor(entry.color);

      const row = createEl('div', 'mb-dps-row');
      row.dataset.weaponId = entry.weaponId;
      row.style.setProperty('--stagger-idx', String(idx));
      row.style.setProperty('--dps-color', colorStr);

      const top = createEl('div', 'mb-dps-row-top');

      const weapon = createEl('div', 'mb-dps-weapon');
      const icon = createEl('div', 'mb-dps-icon', entry.shortIcon);
      icon.style.background = colorStr;
      icon.style.color = contrastInkColor(entry.color);
      icon.classList.toggle('dark-bg', isDarkColor(entry.color));

      const nameWrap = createEl('div', 'mb-dps-name-wrap');
      nameWrap.appendChild(createEl('span', 'mb-dps-name', entry.name));
      nameWrap.appendChild(createEl('span', 'mb-dps-lvl', `Lv ${Math.max(1, Math.floor(entry.level))}`));
      weapon.append(icon, nameWrap);

      const metrics = createEl('div', 'mb-dps-metrics');
      metrics.appendChild(createEl('span', 'mb-dps-dmg', formatCompactDamage(dmg)));
      metrics.appendChild(createEl('span', 'mb-dps-share', `${Math.round(share)}%`));
      metrics.appendChild(createEl('span', 'mb-dps-rate', `${formatCompactDamage(dps)}/s`));

      top.append(weapon, metrics);

      const track = createEl('div', 'mb-dps-bar-track');
      const fill = createEl('div', 'mb-dps-bar-fill');
      fill.style.width = `${share.toFixed(1)}%`;
      fill.style.background = `linear-gradient(90deg, ${colorStr} 0%, color-mix(in srgb, ${colorStr} 72%, #ffffff) 100%)`;
      track.appendChild(fill);

      row.append(top, track);
      list.appendChild(row);
    });

    panel.appendChild(list);
    return panel;
  }

  private buildSummaryGrid(stats: RunStats, silverEarned: number): HTMLDivElement {
    const grid = createEl('div', 'mb-summary-grid');
    const items: Array<{ label: string; value: string; tone?: string }> = [
      { label: 'Time', value: formatClock(stats.timeElapsed) },
      { label: 'Level', value: String(stats.peakLevel) },
      { label: 'Kills', value: String(stats.kills) },
      { label: 'Elites / Boss', value: `${stats.elitesKilled} / ${stats.bossesKilled}` },
      { label: 'Max Speed', value: `${stats.maxSpeed.toFixed(1)} m/s`, tone: 'emerald' },
      { label: 'Silver Earned', value: `+${silverEarned}`, tone: 'gold' },
      { label: 'Gold Earned', value: `+${stats.goldEarned} G`, tone: 'gold' },
      { label: 'Damage Dealt', value: Math.round(stats.damageDealt).toLocaleString() },
      { label: 'Score', value: Math.round(stats.score).toLocaleString(), tone: 'gold' },
    ];
    for (const item of items) {
      const box = createEl('div', 'mb-summary-stat');
      box.appendChild(createEl('div', 'mb-summary-label', item.label));
      box.appendChild(createEl('div', `mb-summary-val ${item.tone ?? ''}`, item.value));
      grid.appendChild(box);
    }
    return grid;
  }

  private getRunSelection(): {
    biomeId: BiomeId;
    tier: TierLevel;
    challengeId: ChallengeId | null;
  } {
    const rawBiome = this.saveData?.selectedBiomeId ?? 'highlands';
    const biomeId: BiomeId = rawBiome in BIOME_MAP ? rawBiome : 'highlands';
    const rawTier = this.saveData?.selectedTier ?? 1;
    const tier: TierLevel = rawTier in TIER_MAP ? rawTier : 1;
    const rawChal = this.saveData?.selectedChallengeId ?? null;
    const challengeId: ChallengeId | null = rawChal && rawChal in CHALLENGE_MAP ? rawChal : null;
    return { biomeId, tier, challengeId };
  }

  private syncRunConfigStrip(): void {
    const { biomeId, tier, challengeId } = this.getRunSelection();
    const biome = BIOME_MAP[biomeId];
    const tierCfg = TIER_MAP[tier];
    const chalCfg = challengeId ? CHALLENGE_MAP[challengeId] : null;
    const totalMult = tierCfg.silverMult * (chalCfg?.silverMult ?? 1);

    this.realmCrestBiome.textContent = biome.name;
    this.playMissionTag.textContent = chalCfg
      ? `${biome.name} • Tier ${tier} • ${chalCfg.shortTag}`
      : `${biome.name} • Tier ${tier}`;

    clearNode(this.runConfigStrip);
    const dot = createEl('span', 'mb-run-config-dot');
    dot.style.background = hexColor(biome.palette.accent);
    this.runConfigStrip.appendChild(dot);

    this.runConfigStrip.appendChild(createEl('span', 'mb-run-config-biome', biome.name));
    this.runConfigStrip.appendChild(createEl('span', 'mb-run-config-sep', '•'));

    const tierSpan = createEl('span', 'mb-run-config-tier', `Tier ${tier}`);
    tierSpan.style.color = hexColor(tierCfg.color);
    this.runConfigStrip.appendChild(tierSpan);

    if (chalCfg) {
      this.runConfigStrip.appendChild(createEl('span', 'mb-run-config-sep', '•'));
      const chalSpan = createEl('span', 'mb-run-config-chal', chalCfg.shortTag);
      chalSpan.style.color = hexColor(chalCfg.color);
      this.runConfigStrip.appendChild(chalSpan);
    }

    if (totalMult > 1.001) {
      this.runConfigStrip.appendChild(createEl('span', 'mb-run-config-sep', '•'));
      this.runConfigStrip.appendChild(
        createEl('span', 'mb-run-config-mult', `${formatSilverMult(totalMult, 1)} SLV`),
      );
    }
  }

  private renderMenuPanel(): void {
    this.lastUiRenderMs = typeof performance !== 'undefined' ? performance.now() : Date.now();

    const isSameTabRefresh =
      this.activeMenuTab !== 'none' && this.activeMenuTab === this.lastRenderedMenuTab;
    const prevScroll = isSameTabRefresh
      ? (this.menuPanelSlot.querySelector('.mb-panel-content') as HTMLElement | null)?.scrollTop ?? 0
      : 0;

    clearNode(this.menuPanelSlot);
    this.syncNavButtonState();
    this.lastRenderedMenuTab = this.activeMenuTab;
    if (this.activeMenuTab === 'none') return;

    const panel = createEl('div', isSameTabRefresh ? 'mb-menu-panel no-enter' : 'mb-menu-panel');
    panel.id = `panel-${this.activeMenuTab}`;

    const header = createEl('div', 'mb-panel-header');
    const titleWrap = createEl('div', 'mb-panel-title-wrap');
    titleWrap.appendChild(createNavIconSvg(this.activeMenuTab));
    const titles: Record<Exclude<MenuPanelTab, 'none'>, string> = {
      stages: 'Mission Map',
      quests: 'Quest Board',
      characters: 'Hero Select',
      shop: 'Silver Armory',
      settings: 'Options',
      bestruns: 'Hall of Fame',
      controls: 'Controls Guide',
    };
    titleWrap.appendChild(createEl('h2', 'mb-panel-title', titles[this.activeMenuTab]));
    header.appendChild(titleWrap);

    const closeBtn = createEl('button', 'mb-btn mb-btn-sm mb-panel-close-btn', '✕ Close');
    closeBtn.id = 'btn-panel-close';
    closeBtn.type = 'button';
    this.attachHoverSfx(closeBtn);
    closeBtn.addEventListener('click', () => {
      this.setMenuTab('none', true);
    });
    header.appendChild(closeBtn);

    const content = createEl('div', 'mb-panel-content');
    if (this.activeMenuTab === 'stages') {
      this.renderStagesContent(content, isSameTabRefresh);
    } else if (this.activeMenuTab === 'quests') {
      this.renderQuestsContent(content, isSameTabRefresh);
    } else if (this.activeMenuTab === 'characters') {
      this.renderCharactersContent(content, isSameTabRefresh);
    } else if (this.activeMenuTab === 'shop') {
      this.renderShopContent(content, isSameTabRefresh);
    } else if (this.activeMenuTab === 'settings') {
      this.renderSettingsContent(content);
    } else if (this.activeMenuTab === 'bestruns') {
      this.renderBestRunsContent(content);
    } else if (this.activeMenuTab === 'controls') {
      this.renderControlsContent(content);
    }

    panel.append(header, content);
    this.menuPanelSlot.appendChild(panel);
    if (isSameTabRefresh && prevScroll > 0) {
      content.scrollTop = prevScroll;
    }
  }

  private renderStagesContent(container: HTMLElement, skipStagger: boolean): void {
    const save = this.saveData;
    const { biomeId: curBiome, tier: curTier, challengeId: curChallenge } = this.getRunSelection();
    const clearedMapTiers = new Set<string>(save?.clearedMapTiers ?? []);
    const completedChallenges = new Set<ChallengeId>(save?.completedChallenges ?? []);

    // Section 1: Biomes with illustrated inline-SVG silhouette banners
    const biomeSec = createEl('div', 'mb-stages-section');
    biomeSec.appendChild(createEl('div', 'mb-section-heading', 'Select Stage / Biome'));
    const biomeGrid = createEl('div', 'mb-biome-grid');

    BIOME_ORDER.forEach((bId, idx) => {
      const biome = BIOME_MAP[bId] ?? BIOMES[0];
      const boss = BOSS_MAP[biome.bossId];
      const isSelected = bId === curBiome;

      const card = createEl(
        'button',
        `mb-biome-card${isSelected ? ' selected' : ''}${skipStagger ? ' no-enter' : ''}`,
      );
      card.type = 'button';
      card.id = `btn-biome-${bId}`;
      card.style.setProperty('--biome-accent', hexColor(biome.palette.accent));
      card.style.setProperty('--stagger-idx', String(idx));
      this.attachHoverSfx(card);
      card.addEventListener('click', () => {
        this.cb.onSelectRunConfig(bId, curTier, curChallenge);
      });

      const banner = createEl('div', 'mb-biome-banner');
      banner.appendChild(createBiomeBannerSvg(bId));
      banner.appendChild(createEl('span', 'mb-biome-stage-pill', `STAGE ${biome.stageIndex + 1}`));

      const name = createEl('div', 'mb-biome-name', biome.name);
      const bossLine = createEl('div', 'mb-biome-boss', `Boss: ${boss?.name ?? biome.bossId}`);

      const badges = createEl('div', 'mb-biome-tiers');
      ([1, 2, 3] as TierLevel[]).forEach((t) => {
        const cleared = clearedMapTiers.has(`${bId}:${t}`);
        const gem = createEl('span', `mb-tier-clear-pip${cleared ? ' cleared' : ''}`);
        gem.appendChild(createEl('span', 'mb-tier-gem-dot'));
        gem.appendChild(createEl('span', '', `T${t}`));
        badges.appendChild(gem);
      });

      card.append(banner, name, bossLine, badges);
      biomeGrid.appendChild(card);
    });
    biomeSec.appendChild(biomeGrid);

    // Section 2: Difficulty Tiers with glowing threat pips
    const tierSec = createEl('div', 'mb-stages-section');
    tierSec.appendChild(createEl('div', 'mb-section-heading', 'Difficulty Tier'));
    const tierGrid = createEl('div', 'mb-tier-grid');

    TIERS.forEach((tier, idx) => {
      const isSelected = tier.level === curTier;
      const pill = createEl(
        'button',
        `mb-tier-card${isSelected ? ' selected' : ''}${tier.bossArsenalSeal ? ' has-seal' : ''}${skipStagger ? ' no-enter' : ''}`,
      );
      pill.type = 'button';
      pill.id = `btn-tier-${tier.level}`;
      pill.style.setProperty('--tier-color', hexColor(tier.color));
      pill.style.setProperty('--stagger-idx', String(idx));
      this.attachHoverSfx(pill);
      pill.addEventListener('click', () => {
        this.cb.onSelectRunConfig(curBiome, tier.level, curChallenge);
      });

      const topRow = createEl('div', 'mb-tier-top');
      const threatRow = createEl('div', 'mb-tier-threat-pips');
      for (let p = 0; p < tier.level; p++) {
        const pip = createEl('span', 'mb-tier-threat-pip');
        pip.style.color = hexColor(tier.color);
        pip.appendChild(createThreatPipSvg());
        threatRow.appendChild(pip);
      }
      topRow.append(
        threatRow,
        createEl('span', 'mb-mult-chip', `${formatSilverMult(tier.silverMult, 2)} SLV`),
      );

      pill.append(
        topRow,
        createEl('div', 'mb-tier-name', `T${tier.level} • ${tier.name}`),
        createEl('div', 'mb-tier-sub', tier.subtitle),
      );
      if (tier.bossArsenalSeal) {
        pill.appendChild(createEl('span', 'mb-seal-badge', '🔒 Arsenal Seal'));
      }
      tierGrid.appendChild(pill);
    });
    tierSec.appendChild(tierGrid);

    // Section 3: Challenges with crisp sigil icons
    const chalSec = createEl('div', 'mb-stages-section');
    const chalHead = createEl('div', 'mb-stages-section-head');
    chalHead.appendChild(createEl('div', 'mb-section-heading', 'Challenge Modifier'));
    if (completedChallenges.size > 0) {
      const permPct = Math.round(
        completedChallenges.size * CHALLENGE_PERM_SILVER_BONUS_PER_CLEAR * 100,
      );
      chalHead.appendChild(
        createEl('span', 'mb-perm-bonus-pill', `+${permPct}% Perm SLV`),
      );
    }
    chalSec.appendChild(chalHead);

    const chalGrid = createEl('div', 'mb-challenge-grid');

    // None chip
    const noneChip = createEl(
      'button',
      `mb-challenge-chip none${curChallenge === null ? ' selected' : ''}${skipStagger ? ' no-enter' : ''}`,
    );
    noneChip.type = 'button';
    noneChip.id = 'btn-challenge-none';
    noneChip.style.setProperty('--chal-color', '#9db0d4');
    noneChip.style.setProperty('--stagger-idx', '0');
    this.attachHoverSfx(noneChip);
    noneChip.addEventListener('click', () => {
      this.cb.onSelectRunConfig(curBiome, curTier, null);
    });
    const noneTop = createEl('div', 'mb-challenge-top');
    const noneLeft = createEl('div', 'mb-challenge-sigil-wrap');
    const noneSigil = createEl('span', 'mb-challenge-sigil');
    noneSigil.style.color = '#9db0d4';
    noneSigil.appendChild(createChallengeSigilSvg('none'));
    noneLeft.append(noneSigil, createEl('span', 'mb-challenge-tag', 'STANDARD'));
    noneTop.append(noneLeft, createEl('span', 'mb-mult-chip', '1.0× SLV'));
    noneChip.append(
      noneTop,
      createEl('div', 'mb-challenge-name', 'No Challenge'),
      createEl('div', 'mb-challenge-desc', 'Standard run rules with full loadout & normal timers.'),
    );
    chalGrid.appendChild(noneChip);

    CHALLENGES.forEach((chal, idx) => {
      const isSelected = curChallenge === chal.id;
      const isCleared = completedChallenges.has(chal.id);
      const chip = createEl(
        'button',
        `mb-challenge-chip${isSelected ? ' selected' : ''}${isCleared ? ' cleared' : ''}${skipStagger ? ' no-enter' : ''}`,
      );
      chip.type = 'button';
      chip.id = `btn-challenge-${chal.id}`;
      chip.style.setProperty('--chal-color', hexColor(chal.color));
      chip.style.setProperty('--stagger-idx', String(idx + 1));
      this.attachHoverSfx(chip);
      chip.addEventListener('click', () => {
        this.cb.onSelectRunConfig(curBiome, curTier, chal.id);
      });

      const top = createEl('div', 'mb-challenge-top');
      const sigilWrap = createEl('div', 'mb-challenge-sigil-wrap');
      const sigil = createEl('span', 'mb-challenge-sigil');
      sigil.style.color = hexColor(chal.color);
      sigil.appendChild(createChallengeSigilSvg(chal.id));
      const tag = createEl('span', 'mb-challenge-tag', chal.shortTag);
      tag.style.background = hexColor(chal.color);
      sigilWrap.append(sigil, tag);
      top.append(sigilWrap, createEl('span', 'mb-mult-chip', `${formatSilverMult(chal.silverMult, 2)} SLV`));

      chip.append(
        top,
        createEl('div', 'mb-challenge-name', chal.name),
        createEl('div', 'mb-challenge-desc', chal.description),
      );
      if (isCleared) {
        chip.appendChild(createEl('span', 'mb-cleared-badge', 'CLEARED ✓'));
      }
      chalGrid.appendChild(chip);
    });
    chalSec.appendChild(chalGrid);

    container.append(biomeSec, tierSec, chalSec);
  }

  private renderQuestsContent(container: HTMLElement, skipStagger: boolean): void {
    const save: SaveData = this.saveData ?? {
      version: 2,
      silver: 0,
      unlockedCharacters: ['sir_bonk'],
      metaUpgrades: {
        base_damage: 0,
        max_hp: 0,
        move_speed: 0,
        xp_gain: 0,
        silver_mult: 0,
        starting_rerolls: 0,
      },
      bestRuns: [],
      settings: {
        mouseSensitivity: 1.0,
        sfxVolume: 0.75,
        musicVolume: 0.5,
        retroPixelMode: false,
        wheelJump: true,
      },
      totalRuns: 0,
      totalKills: 0,
      lifetimeStats: {
        totalPotsBroken: 0,
        totalGoldEarned: 0,
        totalMicrowavesUsed: 0,
        totalMoaisConsulted: 0,
        bestMaxSpeed: 0,
        bestBhopChain: 0,
      },
      completedQuests: [],
      claimedQuests: [],
      completedChallenges: [],
      clearedMapTiers: [],
      selectedBiomeId: 'highlands',
      selectedTier: 1,
      selectedChallengeId: null,
    };

    const completedSet = new Set<QuestId>(save.completedQuests);
    const claimedSet = new Set<QuestId>(save.claimedQuests);
    const completedCount = completedSet.size;
    const unclaimedCount = getUnclaimedQuestCountFromSave(save);

    // Top Milestone Strip
    const milestoneStrip = createEl('div', 'mb-milestone-strip');
    const milestoneHead = createEl('div', 'mb-milestone-head');
    milestoneHead.appendChild(
      createEl('div', 'mb-milestone-count', `${completedCount} / ${QUESTS.length} Completed`),
    );

    if (unclaimedCount > 0) {
      const claimAllBtn = createEl(
        'button',
        'mb-btn mb-btn-sm mb-btn-primary mb-claim-all-btn',
        `CLAIM ALL (${unclaimedCount})`,
      );
      claimAllBtn.id = 'btn-claim-all-quests';
      claimAllBtn.type = 'button';
      this.attachHoverSfx(claimAllBtn);
      claimAllBtn.addEventListener('click', () => this.cb.onClaimAllQuests());
      milestoneHead.appendChild(claimAllBtn);
    }

    const milestoneChips = createEl('div', 'mb-milestone-chips');
    for (const m of QUEST_MILESTONES) {
      const earned = completedCount >= m.threshold;
      milestoneChips.appendChild(
        createEl(
          'span',
          `mb-milestone-chip${earned ? ' earned' : ''}`,
          formatMilestoneChip(m.threshold, m.label),
        ),
      );
    }
    milestoneStrip.append(milestoneHead, milestoneChips);

    // Scrollable 12 Quest Cards
    const list = createEl('div', 'mb-quest-list');
    QUESTS.forEach((q, idx) => {
      const rawProgress = getQuestProgress(q, save);
      const isCompleted = completedSet.has(q.id);
      const isClaimed = claimedSet.has(q.id);
      const isClaimable = isCompleted && !isClaimed;
      const pct = q.target > 0 ? Math.min(100, Math.max(0, (rawProgress / q.target) * 100)) : 0;

      const cardClasses = ['mb-quest-card'];
      if (isClaimable) cardClasses.push('claimable');
      if (isClaimed) cardClasses.push('claimed');
      if (skipStagger) cardClasses.push('no-enter');

      const card = createEl('div', cardClasses.join(' '));
      card.dataset.questId = q.id;
      card.style.setProperty('--stagger-idx', String(idx));

      const body = createEl('div', 'mb-quest-body');
      const titleRow = createEl('div', 'mb-quest-title-row');
      titleRow.appendChild(createEl('div', 'mb-quest-name', q.name));
      titleRow.appendChild(createEl('span', 'mb-quest-reward', `+${q.rewardSilver} SLV`));

      const desc = createEl('div', 'mb-quest-desc', q.description);

      const progWrap = createEl('div', 'mb-quest-progress-wrap');
      const progTrack = createEl('div', 'mb-quest-progress-track');
      const progFill = createEl('div', `mb-quest-progress-fill${isCompleted ? ' complete' : ''}`);
      progFill.style.width = `${pct.toFixed(1)}%`;
      progTrack.appendChild(progFill);

      const clampedProg = Math.min(rawProgress, q.target);
      const progStr =
        q.metric === 'bestMaxSpeed' && !Number.isInteger(clampedProg)
          ? clampedProg.toFixed(1)
          : String(Math.floor(clampedProg)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      const targetStr = String(q.target).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      const progLabel = createEl('span', 'mb-quest-progress-text', `${progStr} / ${targetStr}`);
      progWrap.append(progTrack, progLabel);

      body.append(titleRow, desc, progWrap);

      const action = createEl('div', 'mb-quest-action');
      if (isClaimable) {
        const claimBtn = createEl('button', 'mb-btn mb-btn-sm mb-btn-primary', 'CLAIM');
        claimBtn.type = 'button';
        claimBtn.id = `btn-claim-quest-${q.id}`;
        this.attachHoverSfx(claimBtn);
        claimBtn.addEventListener('click', () => this.cb.onClaimQuest(q.id));
        action.appendChild(claimBtn);
      } else if (isClaimed) {
        action.appendChild(createEl('span', 'mb-quest-claimed-badge', 'CLAIMED ✓'));
      } else {
        action.appendChild(
          createEl('span', 'mb-quest-pct-badge', `${Math.floor(pct)}%`),
        );
      }

      card.append(body, action);
      list.appendChild(card);
    });

    container.append(milestoneStrip, list);
  }

  private renderCharactersContent(container: HTMLElement, skipStagger: boolean): void {
    const save = this.saveData;
    const grid = createEl('div', 'mb-char-grid');

    CHARACTERS.forEach((c, idx) => {
      const unlocked = save ? save.unlockedCharacters.includes(c.id) : c.unlockedByDefault;
      const isSelected = c.id === this.selectedCharId;
      const wpn = WEAPON_MAP[c.startingWeapon];

      const cardClasses = ['mb-char-card'];
      if (isSelected) cardClasses.push('selected');
      if (unlocked) cardClasses.push('unlocked-clickable');
      else cardClasses.push('locked');
      if (skipStagger) cardClasses.push('no-enter');

      const card = createEl('div', cardClasses.join(' '));
      card.dataset.charId = c.id;
      card.style.setProperty('--stagger-idx', String(idx));
      this.attachHoverSfx(card);

      if (unlocked) {
        card.addEventListener('click', () => {
          if (this.selectedCharId !== c.id) {
            this.cb.onSelectCharacter(c.id);
          }
        });
      }

      const head = createEl('div', 'mb-char-card-head');
      const badge = createEl('div', 'mb-char-badge');
      badge.style.background = hexColor(c.visual.primaryColor);
      badge.style.color = contrastInkColor(c.visual.primaryColor);
      badge.classList.toggle('dark-bg', isDarkColor(c.visual.primaryColor));
      badge.title = `${wpn.name} (${getHeroBadgeIcon(c.id)})`;
      badge.appendChild(createHeroClassSvg(c.id));

      const nameWrap = createEl('div', 'mb-char-card-meta');
      nameWrap.appendChild(createEl('div', 'mb-char-card-title', c.name));
      nameWrap.appendChild(createEl('div', 'mb-char-card-role', c.title));
      head.append(badge, nameWrap);

      const statBars = buildHeroStatBarsEl(c, true);

      const metaChips = createEl('div', 'mb-char-meta-chips');
      metaChips.appendChild(createEl('span', 'mb-char-chip', `JMP ${1 + c.baseStats.extraJumps}`));
      metaChips.appendChild(createEl('span', 'mb-char-chip', `LCK +${c.baseStats.luck}`));
      const wpnChip = createEl('span', 'mb-char-chip wpn', wpn.name);
      wpnChip.style.borderColor = hexColor(wpn.color);
      metaChips.appendChild(wpnChip);

      const passive = createEl('div', 'mb-char-passive');
      passive.appendChild(createEl('strong', '', `${c.passiveName}: `));
      passive.appendChild(createEl('span', '', c.passiveDescription));

      const footer = createEl('div', 'mb-char-card-footer');
      if (unlocked) {
        const btn = createEl(
          'button',
          `mb-btn mb-btn-sm ${isSelected ? 'mb-btn-emerald' : 'mb-btn-cyan'}`,
          isSelected ? 'Selected' : 'Select',
        );
        btn.type = 'button';
        btn.id = `btn-select-${c.id}`;
        btn.addEventListener('click', (ev: MouseEvent) => {
          ev.stopPropagation();
          this.cb.onSelectCharacter(c.id);
        });
        footer.appendChild(btn);
      } else {
        const canAfford = (save?.silver ?? 0) >= c.unlockCost;
        const btn = createEl(
          'button',
          'mb-btn mb-btn-sm mb-btn-primary',
          `Unlock • ${c.unlockCost} SLV`,
        );
        btn.type = 'button';
        btn.id = `btn-unlock-${c.id}`;
        btn.disabled = !canAfford;
        btn.addEventListener('click', (ev: MouseEvent) => {
          ev.stopPropagation();
          this.cb.onUnlockCharacter(c.id);
        });
        footer.appendChild(btn);
      }

      card.append(head, statBars, metaChips, passive, footer);
      grid.appendChild(card);
    });

    container.appendChild(grid);
  }

  private renderShopContent(container: HTMLElement, skipStagger: boolean): void {
    const save = this.saveData;
    const silver = save?.silver ?? 0;

    const toolbar = createEl('div', 'mb-shop-toolbar');
    const silverPill = createEl('span', 'mb-pill mb-silver-pill');
    silverPill.appendChild(createSilverCoinSvg());
    silverPill.appendChild(createEl('span', '', `Available: ${silver} Silver`));
    toolbar.appendChild(silverPill);

    const resetBtn = createEl('button', 'mb-btn mb-btn-sm mb-btn-danger', 'Reset & Refund 100%');
    resetBtn.id = 'btn-meta-reset';
    resetBtn.type = 'button';
    const hasAny = save ? Object.values(save.metaUpgrades).some((lv) => lv > 0) : false;
    resetBtn.disabled = !hasAny;
    this.attachHoverSfx(resetBtn);
    resetBtn.addEventListener('click', () => this.cb.onResetMetaUpgrades());
    toolbar.appendChild(resetBtn);

    const grid = createEl('div', 'mb-shop-grid');
    META_UPGRADES.forEach((cfg, idx) => {
      const lv = save?.metaUpgrades[cfg.id] ?? 0;
      const maxed = lv >= cfg.maxLevel;
      const cost = maxed ? 0 : getMetaUpgradeCost(cfg.id, lv);
      const canAfford = !maxed && silver >= cost;

      const card = createEl(
        'div',
        `mb-shop-card${canAfford ? ' affordable' : ''}${skipStagger ? ' no-enter' : ''}`,
      );
      card.dataset.upgradeId = cfg.id;
      card.style.setProperty('--stagger-idx', String(idx));
      this.attachHoverSfx(card);

      const head = createEl('div', 'mb-shop-head');
      const iconBox = createEl('div', 'mb-shop-icon');
      iconBox.title = cfg.shortIcon;
      iconBox.appendChild(createMetaUpgradeSvg(cfg.id));
      const meta = createEl('div', 'mb-shop-meta');
      meta.appendChild(createEl('div', 'mb-shop-name', `${cfg.name} (${lv}/${cfg.maxLevel})`));
      meta.appendChild(createEl('div', 'mb-shop-desc', cfg.description));
      head.append(iconBox, meta);

      const pips = createEl('div', 'mb-pips');
      for (let i = 0; i < cfg.maxLevel; i++) {
        pips.appendChild(createEl('div', `mb-pip${i < lv ? ' filled' : ''}`));
      }

      const buyBtn = createEl(
        'button',
        `mb-btn mb-btn-sm ${maxed ? 'mb-btn-emerald' : 'mb-btn-primary'}`,
        maxed ? 'MAXED' : `Forge • ${cost} SLV`,
      );
      buyBtn.type = 'button';
      buyBtn.id = `btn-buy-${cfg.id}`;
      buyBtn.disabled = maxed || silver < cost;
      buyBtn.addEventListener('click', () => this.cb.onBuyMetaUpgrade(cfg.id));

      card.append(head, pips, buyBtn);
      grid.appendChild(card);
    });

    container.append(toolbar, grid);
  }

  private renderSettingsContent(container: HTMLElement): void {
    const settings = this.saveData?.settings ?? {
      mouseSensitivity: 1.0,
      sfxVolume: 0.75,
      musicVolume: 0.5,
      retroPixelMode: false,
      wheelJump: true,
    };

    const list = createEl('div', 'mb-settings-list');

    const settingsRows = [
      this.makeSliderRow(
        'setting-sens',
        'Mouse Sensitivity',
        'Adjust camera look speed',
        settings.mouseSensitivity,
        0.2,
        2.5,
        0.05,
        (v) => `${v.toFixed(2)}x`,
        (v) => this.cb.onUpdateSettings({ mouseSensitivity: v }),
      ),
      this.makeSliderRow(
        'setting-sfx',
        'SFX Volume',
        'Bonks, blasts, chimes & UI sounds',
        settings.sfxVolume,
        0,
        1,
        0.05,
        (v) => `${Math.round(v * 100)}%`,
        (v) => this.cb.onUpdateSettings({ sfxVolume: v }),
      ),
      this.makeSliderRow(
        'setting-music',
        'Music Volume',
        'Atmospheric camp harp & combat chiptune',
        settings.musicVolume,
        0,
        1,
        0.05,
        (v) => `${Math.round(v * 100)}%`,
        (v) => this.cb.onUpdateSettings({ musicVolume: v }),
      ),
      this.makeToggleRow(
        'setting-pixel',
        'Retro PS1 Pixel Mode',
        'Crisp 0.55x pixelated rendering filter',
        settings.retroPixelMode,
        (on) => this.cb.onUpdateSettings({ retroPixelMode: on }),
      ),
      this.makeToggleRow(
        'setting-wheel',
        'Mouse Wheel Jump',
        'Scroll wheel triggers buffered bunny-hops',
        settings.wheelJump,
        (on) => this.cb.onUpdateSettings({ wheelJump: on }),
      ),
    ];
    settingsRows.forEach((row, idx) => {
      row.style.setProperty('--stagger-idx', String(idx));
      list.appendChild(row);
    });

    container.appendChild(list);
  }

  private renderControlsContent(container: HTMLElement): void {
    const groups: Array<{ title: string; items: Array<[string, string]> }> = [
      {
        title: 'Movement & Parkour',
        items: [
          ['W A S D', 'Move Hero'],
          ['Mouse / Right-Drag', 'Look & Aim Camera'],
          ['Space / Wheel', 'Jump & Bunny-Hop'],
          ['Shift / C / Ctrl', 'Slope Slide & Momentum Boost'],
        ],
      },
      {
        title: 'Combat & World',
        items: [
          ['Auto-Fire', 'Equipped weapons strike automatically'],
          ['E', 'Interact (Chests, Shrines, Merchants, Portals)'],
          ['Esc / P', 'Pause Game'],
          ['M', 'Toggle Audio Mute'],
        ],
      },
      {
        title: 'Drafts & Start Menu',
        items: [
          ['1 / 2 / 3', 'Pick Upgrade, Shrine Boon, or Moai Relic'],
          ['R / X / B', 'Reroll / Skip (+Gold) / Banish Mode'],
          ['↑ ↓ / ← →', 'Navigate Start Menu / Cycle Unlocked Heroes'],
          ['Drag / Click Hero', 'Rotate 3D Hero / Trigger Weapon Emote'],
        ],
      },
    ];

    const grid = createEl('div', 'mb-controls-guide');
    groups.forEach((group, gIdx) => {
      const card = createEl('div', 'mb-ctrl-group');
      card.style.setProperty('--stagger-idx', String(gIdx));
      card.appendChild(createEl('div', 'mb-ctrl-group-title', group.title));
      const list = createEl('div', 'mb-ctrl-list');
      for (const [keys, desc] of group.items) {
        const row = createEl('div', 'mb-ctrl-row');
        row.appendChild(createEl('kbd', 'mb-ctrl-kbd', keys));
        row.appendChild(createEl('span', 'mb-ctrl-desc', desc));
        list.appendChild(row);
      }
      card.appendChild(list);
      grid.appendChild(card);
    });

    container.appendChild(grid);
  }

  private makeSliderRow(
    id: string,
    label: string,
    sub: string,
    value: number,
    min: number,
    max: number,
    step: number,
    fmt: (v: number) => string,
    onChange: (v: number) => void,
  ): HTMLDivElement {
    const row = createEl('div', 'mb-setting-row');
    const info = createEl('div');
    info.appendChild(createEl('div', 'mb-setting-label', label));
    info.appendChild(createEl('div', 'mb-setting-sub', sub));

    const wrap = createEl('div', 'mb-slider-wrap');
    const input = createEl('input');
    input.type = 'range';
    input.id = id;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);

    const valEl = createEl('span', 'mb-slider-val', fmt(value));
    input.addEventListener('input', () => {
      const num = parseFloat(input.value);
      valEl.textContent = fmt(num);
      onChange(num);
    });

    wrap.append(input, valEl);
    row.append(info, wrap);
    return row;
  }

  private makeToggleRow(
    id: string,
    label: string,
    sub: string,
    checked: boolean,
    onToggle: (next: boolean) => void,
  ): HTMLDivElement {
    const row = createEl('div', 'mb-setting-row');
    const info = createEl('div');
    info.appendChild(createEl('div', 'mb-setting-label', label));
    info.appendChild(createEl('div', 'mb-setting-sub', sub));

    let current = checked;
    const toggle = createEl('button', `mb-toggle${current ? ' on' : ''}`);
    toggle.id = id;
    toggle.type = 'button';
    toggle.setAttribute('aria-pressed', String(current));
    this.attachHoverSfx(toggle);
    toggle.addEventListener('click', () => {
      current = !current;
      toggle.classList.toggle('on', current);
      toggle.setAttribute('aria-pressed', String(current));
      onToggle(current);
    });

    row.append(info, toggle);
    return row;
  }

  private renderBestRunsContent(container: HTMLElement): void {
    const runs = this.saveData?.bestRuns ?? [];
    if (runs.length === 0) {
      container.appendChild(
        createEl('div', 'mb-runs-empty', 'No runs recorded yet. Jump in and start bonking!'),
      );
      return;
    }

    const table = createEl('table', 'mb-runs-table');
    const thead = createEl('thead');
    const hrow = createEl('tr');
    for (const col of ['#', 'Hero', 'Stage', 'Time', 'LV', 'Kills', 'Silver', 'Score']) {
      hrow.appendChild(createEl('th', '', col));
    }
    thead.appendChild(hrow);

    const tbody = createEl('tbody');
    runs.forEach((run, i) => {
      const rank = i + 1;
      const tr = createEl('tr', rank <= 3 ? `rank-top rank-${rank}` : '');
      tr.style.setProperty('--stagger-idx', String(i));
      const charName = CHARACTER_MAP[run.characterId]?.name ?? run.characterId;
      const biomeName = BIOME_MAP[run.biomeId]?.name ?? run.biomeId;
      const tierSuffix = run.tier && run.tier > 1 ? ` • T${run.tier}` : '';
      const chalSuffix =
        run.challengeId && run.challengeId in CHALLENGE_MAP
          ? ` • ${CHALLENGE_MAP[run.challengeId].shortTag}`
          : '';

      const rankTd = createEl('td', 'mb-rank-cell');
      if (rank === 1 || rank === 2 || rank === 3) {
        const medal = createEl('span', `mb-rank-medal medal-${rank}`);
        medal.appendChild(createRankMedallionSvg(rank));
        medal.appendChild(createEl('span', 'mb-rank-num', String(rank)));
        rankTd.appendChild(medal);
      } else {
        rankTd.textContent = String(rank);
      }

      tr.appendChild(rankTd);
      tr.appendChild(createEl('td', 'mb-run-hero', charName));
      tr.appendChild(createEl('td', '', `S${run.stageReached} ${biomeName}${tierSuffix}${chalSuffix}`));
      tr.appendChild(createEl('td', 'num', formatClock(run.timeSurvived)));
      tr.appendChild(createEl('td', 'num', String(run.level)));
      tr.appendChild(createEl('td', 'num', String(run.kills)));
      tr.appendChild(createEl('td', 'num', String(run.silverEarned)));
      tr.appendChild(createEl('td', 'num mb-run-score', Math.round(run.score).toLocaleString()));
      tbody.appendChild(tr);
    });

    table.append(thead, tbody);
    container.appendChild(table);
  }

  private formatPauseRibbon(snap: PauseSnapshot | null): string {
    if (!snap) {
      const { biomeId, tier, challengeId } = this.getRunSelection();
      const biome = BIOME_MAP[biomeId];
      const chal = challengeId ? CHALLENGE_MAP[challengeId] : null;
      return `Stage ${biome.stageIndex + 1} • ${biome.name} • Tier ${tier}${chal ? ` • ${chal.shortTag}` : ''}`;
    }
    const prefix = snap.isEndless ? 'Endless' : `Stage ${snap.stageIndex + 1}`;
    const chalPart = snap.challengeTag ? ` • ${snap.challengeTag}` : '';
    return `${prefix} • ${snap.stageName} • Tier ${snap.tier}${chalPart}`;
  }

  private renderPauseOverviewContent(container: HTMLElement): void {
    const snap = this.latestPauseSnapshot;
    const charId: CharacterId = snap?.characterId ?? this.selectedCharId;
    const cfg = CHARACTER_MAP[charId] ?? CHARACTERS[0];

    // Hero & Run Telemetry Header Card
    const heroCard = createEl('div', 'mb-pause-hero-card');
    const heroIdWrap = createEl('div', 'mb-pause-hero-id');
    const badge = createEl('div', 'mb-char-badge mb-pause-hero-badge');
    badge.style.background = hexColor(cfg.visual.primaryColor);
    badge.style.color = contrastInkColor(cfg.visual.primaryColor);
    badge.classList.toggle('dark-bg', isDarkColor(cfg.visual.primaryColor));
    badge.appendChild(createHeroClassSvg(cfg.id));

    const nameBox = createEl('div', 'mb-pause-hero-names');
    nameBox.appendChild(createEl('div', 'mb-pause-hero-name', cfg.name));
    nameBox.appendChild(createEl('div', 'mb-pause-hero-title', cfg.title));
    heroIdWrap.append(badge, nameBox);

    const telemetry = createEl('div', 'mb-pause-telemetry');
    const stats: Array<[string, string, string?]> = [
      ['TIME', snap ? formatClock(snap.timeElapsed) : '--:--'],
      ['LV', snap ? String(snap.level) : '1'],
      ['KILLS', snap ? String(snap.kills) : '0', 'kills'],
      ['GOLD', snap ? `${snap.gold}G` : '0G', 'gold'],
      ['SLV', snap ? `${snap.silver}` : '0', 'silver'],
    ];
    for (const [label, value, tone] of stats) {
      const chip = createEl('div', 'mb-pause-stat-chip');
      chip.appendChild(createEl('span', 'mb-pause-stat-lbl', label));
      chip.appendChild(createEl('span', `mb-pause-stat-val${tone ? ` ${tone}` : ''}`, value));
      telemetry.appendChild(chip);
    }
    heroCard.append(heroIdWrap, telemetry);
    container.appendChild(heroCard);

    // Compact Active Loadout Strip (Weapons / Tomes / Relics)
    const loadout = createEl('div', 'mb-pause-loadout');
    const wpnRow = createEl('div', 'mb-pause-loadout-group');
    wpnRow.appendChild(createEl('span', 'mb-pause-loadout-lbl', 'Weapons'));
    const wpnList = createEl('div', 'mb-pause-loadout-items');
    const weapons = snap?.weapons ?? [];
    if (weapons.length === 0) {
      wpnList.appendChild(createEl('span', 'mb-pause-loadout-empty', '—'));
    } else {
      for (const w of weapons) {
        const wCfg = WEAPON_MAP[w.id];
        const pill = createEl('span', 'mb-pause-item-chip');
        pill.style.borderColor = hexColor(wCfg.color);
        pill.title = `${wCfg.name} Lv ${w.level}`;
        const code = createEl('span', 'code', wCfg.shortIcon);
        code.style.color = hexColor(wCfg.color);
        pill.append(code, createEl('span', 'lvl', `L${w.level}`));
        wpnList.appendChild(pill);
      }
    }
    wpnRow.appendChild(wpnList);

    const tomeRow = createEl('div', 'mb-pause-loadout-group');
    tomeRow.appendChild(createEl('span', 'mb-pause-loadout-lbl', 'Tomes'));
    const tomeList = createEl('div', 'mb-pause-loadout-items');
    const tomes = snap?.tomes ?? [];
    if (tomes.length === 0) {
      tomeList.appendChild(createEl('span', 'mb-pause-loadout-empty', 'None'));
    } else {
      for (const t of tomes) {
        const tCfg = TOME_MAP[t.id];
        const pill = createEl('span', 'mb-pause-item-chip');
        pill.style.borderColor = hexColor(tCfg.color);
        pill.title = `${tCfg.name} Lv ${t.level}`;
        const code = createEl('span', 'code', tCfg.shortIcon);
        code.style.color = hexColor(tCfg.color);
        pill.append(code, createEl('span', 'lvl', `L${t.level}`));
        tomeList.appendChild(pill);
      }
    }
    tomeRow.appendChild(tomeList);

    const relicRow = createEl('div', 'mb-pause-loadout-group wide');
    relicRow.appendChild(createEl('span', 'mb-pause-loadout-lbl', 'Relics'));
    const relicList = createEl('div', 'mb-pause-loadout-items');
    const rEntries = Object.entries(snap?.relics ?? {}).filter(
      ([, c]) => (c ?? 0) > 0,
    ) as Array<[RelicId, number]>;
    if (rEntries.length === 0) {
      relicList.appendChild(createEl('span', 'mb-pause-loadout-empty', 'None yet'));
    } else {
      for (const [rId, count] of rEntries) {
        const rCfg = RELIC_MAP[rId];
        const pill = createEl('span', 'mb-pause-item-chip');
        pill.style.borderColor = hexColor(rCfg.color);
        pill.title = `${rCfg.name}: ${rCfg.description}`;
        const code = createEl('span', 'code', rCfg.shortIcon);
        code.style.color = hexColor(rCfg.color);
        pill.appendChild(code);
        if (count > 1) pill.appendChild(createEl('span', 'lvl', `x${count}`));
        relicList.appendChild(pill);
      }
    }
    relicRow.appendChild(relicList);

    loadout.append(wpnRow, tomeRow, relicRow);
    container.appendChild(loadout);

    // Weapon Damage & DPS Breakdown Panel
    const breakdown = snap ? snap.breakdown : this.latestPauseBreakdown;
    container.appendChild(this.buildWeaponBreakdownPanel('pause-dps-panel', breakdown));
  }

  private renderPauseModal(): void {
    const modal = createEl('div', 'mb-modal mb-modal-pause');
    modal.id = 'modal-pause';

    // Header: GAME PAUSED crest + Stage/Tier/Challenge ribbon
    const head = createEl('div', 'mb-pause-header');
    const titleWrap = createEl('div', 'mb-pause-title-wrap');
    const pauseCrest = createEl('div', 'mb-pause-crest-icon');
    pauseCrest.appendChild(
      createSvg(
        '0 0 20 20',
        [
          { tag: 'rect', attrs: { x: 4.5, y: 3.5, width: 4, height: 13, rx: 1.2, fill: '#1f1103' } },
          { tag: 'rect', attrs: { x: 11.5, y: 3.5, width: 4, height: 13, rx: 1.2, fill: '#1f1103' } },
        ],
        'mb-svg-icon',
      ),
    );
    titleWrap.append(pauseCrest, createEl('h2', 'mb-pause-title', 'GAME PAUSED'));
    const ribbon = createEl(
      'div',
      'mb-pause-ribbon',
      this.formatPauseRibbon(this.latestPauseSnapshot),
    );
    head.append(titleWrap, ribbon);

    // 2-Column Action-RPG Pause Layout
    const grid = createEl('div', 'mb-pause-grid');

    // Left Vertical Action Rail
    const rail = createEl('div', 'mb-pause-rail');

    const resumeBtn = createEl('button', 'mb-btn mb-btn-primary mb-pause-rail-btn');
    resumeBtn.id = 'btn-resume';
    resumeBtn.type = 'button';
    resumeBtn.append(
      createPauseIconSvg('resume'),
      createEl('span', '', 'RESUME [ESC]'),
    );
    this.attachHoverSfx(resumeBtn);
    resumeBtn.addEventListener('click', () => this.cb.onResume());

    const restartBtn = createEl('button', 'mb-btn mb-pause-rail-btn');
    restartBtn.id = 'btn-restart';
    restartBtn.type = 'button';
    restartBtn.append(
      createPauseIconSvg('restart'),
      createEl('span', '', 'RESTART RUN'),
    );
    this.attachHoverSfx(restartBtn);
    restartBtn.addEventListener('click', () => this.cb.onRestart());

    const sep = createEl('div', 'mb-pause-rail-sep');

    const tabOverviewBtn = createEl('button', 'mb-btn mb-pause-tab-btn');
    tabOverviewBtn.id = 'btn-pause-tab-overview';
    tabOverviewBtn.type = 'button';
    tabOverviewBtn.append(
      createPauseIconSvg('overview'),
      createEl('span', '', 'BUILD & DPS'),
    );
    this.attachHoverSfx(tabOverviewBtn);

    const tabSettingsBtn = createEl('button', 'mb-btn mb-pause-tab-btn');
    tabSettingsBtn.id = 'btn-pause-tab-settings';
    tabSettingsBtn.type = 'button';
    tabSettingsBtn.append(
      createPauseIconSvg('settings'),
      createEl('span', '', 'SETTINGS'),
    );
    this.attachHoverSfx(tabSettingsBtn);

    const tabControlsBtn = createEl('button', 'mb-btn mb-pause-tab-btn');
    tabControlsBtn.id = 'btn-pause-tab-controls';
    tabControlsBtn.type = 'button';
    tabControlsBtn.append(
      createPauseIconSvg('controls'),
      createEl('span', '', 'CONTROLS'),
    );
    this.attachHoverSfx(tabControlsBtn);

    const quitBtn = createEl('button', 'mb-btn mb-btn-danger mb-pause-rail-btn mb-pause-quit-btn');
    quitBtn.id = 'btn-quit-menu';
    quitBtn.type = 'button';
    quitBtn.append(
      createPauseIconSvg('quit'),
      createEl('span', '', 'MAIN MENU'),
    );
    this.attachHoverSfx(quitBtn);
    quitBtn.addEventListener('click', () => this.cb.onQuitToMenu());

    rail.append(
      resumeBtn,
      restartBtn,
      sep,
      tabOverviewBtn,
      tabSettingsBtn,
      tabControlsBtn,
      quitBtn,
    );

    // Right Dynamic Inspector Pane
    const inspector = createEl('div', 'mb-pause-inspector');

    const overviewPane = createEl('div', 'mb-pause-pane mb-pause-pane-overview');
    this.renderPauseOverviewContent(overviewPane);

    // Settings pane stays mounted in DOM inside .mb-hidden when inactive
    // so all 5 #setting-* IDs remain unique and accessible at all times during PAUSED.
    const settingsPane = createEl('div', 'mb-pause-pane mb-pause-pane-settings');
    settingsPane.appendChild(createEl('div', 'mb-pause-pane-heading', 'Audio, Camera & Visual Options'));
    this.renderSettingsContent(settingsPane);

    const controlsPane = createEl('div', 'mb-pause-pane mb-pause-pane-controls');
    controlsPane.appendChild(createEl('div', 'mb-pause-pane-heading', 'Controls Reference'));
    this.renderControlsContent(controlsPane);

    inspector.append(overviewPane, settingsPane, controlsPane);

    const syncPauseTabs = () => {
      tabOverviewBtn.classList.toggle('nav-active', this.activePauseTab === 'overview');
      tabSettingsBtn.classList.toggle('nav-active', this.activePauseTab === 'settings');
      tabControlsBtn.classList.toggle('nav-active', this.activePauseTab === 'controls');

      overviewPane.classList.toggle('mb-hidden', this.activePauseTab !== 'overview');
      settingsPane.classList.toggle('mb-hidden', this.activePauseTab !== 'settings');
      controlsPane.classList.toggle('mb-hidden', this.activePauseTab !== 'controls');
    };

    tabOverviewBtn.addEventListener('click', () => {
      this.activePauseTab = 'overview';
      syncPauseTabs();
    });
    tabSettingsBtn.addEventListener('click', () => {
      this.activePauseTab = 'settings';
      syncPauseTabs();
    });
    tabControlsBtn.addEventListener('click', () => {
      this.activePauseTab = 'controls';
      syncPauseTabs();
    });

    syncPauseTabs();
    grid.append(rail, inspector);
    modal.append(head, grid);
    this.showModal(modal);
  }
}
