import { describe, expect, it } from 'vitest';
import { RNG } from '../src/game/core/RNG';
import { BIOME_MAP } from '../src/game/data/biomes';
import {
  createEmptyFrameEvents,
  type PlayerState,
  type Vec3,
} from '../src/game/types';
import {
  CHARGE_SHRINE_DURATION,
  CHEST_BASE_GOLD_COST,
  CHEST_COUNT,
  CHEST_STEP_GOLD_COST,
  EARLY_BOSS_SILVER_BONUS,
  getChestGoldCost,
  Interactables,
  MICROWAVE_COUNT,
  MICROWAVE_MAX_USES,
  MOAI_COUNT,
  POT_COUNT,
  SHADY_GUY_COUNT,
  SHRINE_COUNT,
} from '../src/game/world/Interactables';
import { Terrain } from '../src/game/world/Terrain';

function makeTestPlayer(overrides?: Partial<PlayerState>): PlayerState {
  return {
    characterId: 'sir_bonk',
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0.3,
    radius: 0.6,
    height: 1.8,
    grounded: true,
    coyoteTimer: 0.12,
    jumpBufferTimer: 0,
    jumpsRemaining: 1,
    isSliding: false,
    slideTimer: 0,
    slideDir: { x: 0, y: -1 },
    horizontalSpeed: 0,
    airbornePeakY: 0,
    hp: 100,
    maxHp: 100,
    invulnTimer: 0,
    hurtFlashTimer: 0,
    level: 1,
    xp: 0,
    xpToNext: 20,
    pendingLevelUps: 0,
    silver: 0,
    gold: 0,
    rerolls: 1,
    skips: 0,
    banishes: 0,
    weapons: [],
    tomes: [],
    relics: {},
    banishedWeapons: [],
    banishedTomes: [],
    banishedRelics: [],
    shrineBonuses: {
      damageMult: 0,
      attackSpeedMult: 0,
      areaMult: 0,
      moveSpeedMult: 0,
      xpGainMult: 0,
      silverMult: 0,
      pickupRadius: 0,
      critChance: 0,
      critDamage: 0,
      maxHp: 0,
      hpRegen: 0,
      armor: 0,
      luck: 0,
      extraJumps: 0,
      jumpForceMult: 0,
      curseDifficultyMult: 0,
    },
    trailDistance: 0,
    attackSwingTimer: 0,
    slamCooldown: 0,
    shieldPulseTimer: 0,
    speedDamageBonus: 0,
    magnetBurstTimer: 0,
    sealedWeaponsTimer: 0,
    chronoChargesUsed: 0,
    alive: true,
    ...overrides,
  };
}

describe('Terrain', () => {
  it('generates deterministic heights and normals for the same seed and differs across seeds', () => {
    const t1 = new Terrain(BIOME_MAP.highlands, 424242);
    const t2 = new Terrain(BIOME_MAP.highlands, 424242);
    const t3 = new Terrain(BIOME_MAP.highlands, 987654);

    let diffCount = 0;
    for (let x = -90; x <= 90; x += 15) {
      for (let z = -90; z <= 90; z += 15) {
        const h1 = t1.sampleHeight(x, z);
        const h2 = t2.sampleHeight(x, z);
        expect(h1).toBe(h2);

        const n1 = t1.sampleNormal(x, z);
        const n2 = t2.sampleNormal(x, z);
        expect(n1).toEqual(n2);

        if (Math.hypot(x, z) > 20 && Math.abs(h1 - t3.sampleHeight(x, z)) > 1e-4) {
          diffCount++;
        }
      }
    }

    expect(diffCount).toBeGreaterThan(50);
  });

  it('produces unit-length normals with y > 0 across interior, pads, and canyon rim', () => {
    const terrain = new Terrain(BIOME_MAP.dunes, 777);
    const out: Vec3 = { x: 0, y: 0, z: 0 };

    for (let x = -110; x <= 110; x += 11) {
      for (let z = -110; z <= 110; z += 11) {
        const returned = terrain.sampleNormal(x, z, out);
        expect(returned).toBe(out);

        const len = Math.hypot(out.x, out.y, out.z);
        expect(len).toBeCloseTo(1.0, 5);
        expect(out.y).toBeGreaterThan(0);
        expect(Number.isFinite(out.x)).toBe(true);
        expect(Number.isFinite(out.y)).toBe(true);
        expect(Number.isFinite(out.z)).toBe(true);
      }
    }
  });

  it('flattens terrain cleanly inside registered flat pads and blends smoothly outward', () => {
    const terrain = new Terrain(BIOME_MAP.highlands, 2026);

    // Default spawn flat pad around (0, 0)
    expect(terrain.getFlatPads().length).toBe(1);
    for (const [x, z] of [
      [0, 0],
      [4, 0],
      [-4, 3],
      [0, -5],
    ]) {
      expect(terrain.sampleHeight(x, z)).toBeCloseTo(0, 6);
    }

    // Custom flat pad on a hillside
    const padX = 42;
    const padZ = -35;
    const targetH = 6.5;
    const pad = terrain.registerFlatPad(padX, padZ, 6.0, 6.0, targetH);
    expect(pad.targetHeight).toBe(targetH);
    expect(terrain.getFlatPads().length).toBe(2);

    // Every sample strictly inside innerRadius must match targetH and have upward normal (0, 1, 0)
    for (let a = 0; a < Math.PI * 2; a += Math.PI / 4) {
      for (const r of [0, 2.5, 5.5]) {
        const sx = padX + Math.cos(a) * r;
        const sz = padZ + Math.sin(a) * r;
        expect(terrain.sampleHeight(sx, sz)).toBeCloseTo(targetH, 6);
      }
    }
    const padNormal = terrain.sampleNormal(padX, padZ);
    expect(padNormal.x).toBeCloseTo(0, 5);
    expect(padNormal.y).toBeCloseTo(1, 5);
    expect(padNormal.z).toBeCloseTo(0, 5);

    // Outside outerRadius (6 + 6 = 12), terrain matches raw heightfield
    const farX = padX + 15;
    const farZ = padZ;
    expect(terrain.sampleHeight(farX, farZ)).toBeCloseTo(terrain.sampleRawHeight(farX, farZ), 6);
  });

  it('raises the canyon boundary rim significantly higher than the playable interior in all three biomes', () => {
    for (const biome of [BIOME_MAP.highlands, BIOME_MAP.dunes, BIOME_MAP.frostbite]) {
      const terrain = new Terrain(biome, 1337);

      let maxInterior = -Infinity;
      for (let r = 0; r <= terrain.wallStartRadius - 2; r += 8) {
        for (let a = 0; a < Math.PI * 2; a += Math.PI / 8) {
          const h = terrain.sampleHeight(Math.cos(a) * r, Math.sin(a) * r);
          if (h > maxInterior) maxInterior = h;
        }
      }

      let minRim = Infinity;
      for (let a = 0; a < Math.PI * 2; a += Math.PI / 16) {
        const rx = Math.cos(a) * terrain.arenaRadius;
        const rz = Math.sin(a) * terrain.arenaRadius;
        const h = terrain.sampleHeight(rx, rz);
        if (h < minRim) minRim = h;
      }

      expect(minRim).toBeGreaterThan(maxInterior + 10);
    }
  });

  it('generates valid Stage 3 frostbite terrain heights, unit normals, and interactable placements', () => {
    const frostBiome = BIOME_MAP.frostbite;
    expect(frostBiome.stageIndex).toBe(2);
    expect(frostBiome.bossId).toBe('frost_warden');
    expect(frostBiome.enemyWeights.phantom).toBe(0);

    const t1 = new Terrain(frostBiome, 30303);
    const t2 = new Terrain(frostBiome, 30303);
    const t3 = new Terrain(frostBiome, 90909);

    // Spawn flat pad stays strictly level at y = 0
    expect(t1.sampleHeight(0, 0)).toBeCloseTo(0, 6);
    expect(t1.sampleNormal(0, 0).y).toBeCloseTo(1, 5);

    let seedDiffCount = 0;
    let minH = Infinity;
    let maxH = -Infinity;
    const normalOut: Vec3 = { x: 0, y: 0, z: 0 };

    for (let x = -105; x <= 105; x += 15) {
      for (let z = -105; z <= 105; z += 15) {
        const h1 = t1.sampleHeight(x, z);
        const h2 = t2.sampleHeight(x, z);
        expect(Number.isFinite(h1)).toBe(true);
        expect(h1).toBe(h2);

        if (h1 < minH) minH = h1;
        if (h1 > maxH) maxH = h1;

        if (Math.hypot(x, z) > 20 && Math.abs(h1 - t3.sampleHeight(x, z)) > 1e-4) {
          seedDiffCount++;
        }

        t1.sampleNormal(x, z, normalOut);
        const len = Math.hypot(normalOut.x, normalOut.y, normalOut.z);
        expect(len).toBeCloseTo(1.0, 5);
        expect(normalOut.y).toBeGreaterThan(0);
      }
    }

    expect(seedDiffCount).toBeGreaterThan(40);
    // Frostbite Peaks has bold vertical relief (amplitude 15 + wallHeight 30)
    expect(maxH - minH).toBeGreaterThan(25);

    // Interactables & Boss Portal place cleanly on frostbite terrain
    const interactables = new Interactables(t1, new RNG(30303));
    const portal = interactables.getBossPortal();
    expect(portal).not.toBeNull();
    expect(t1.sampleHeight(portal!.pos.x, portal!.pos.z)).toBeCloseTo(portal!.pos.y, 5);
    const portalRes = interactables.interact(portal!.id, makeTestPlayer({ pos: { ...portal!.pos } }));
    expect(portalRes.summonBoss).toBe('frost_warden');
  });

  it('clamps entities outside the playable canyon bowl and preserves interior positions', () => {
    const terrain = new Terrain(BIOME_MAP.highlands, 100);

    const inside: Vec3 = { x: 30, y: 4, z: -40 };
    expect(terrain.clampToArena(inside, 1.5)).toBe(false);
    expect(inside).toEqual({ x: 30, y: 4, z: -40 });

    const outside: Vec3 = { x: 120, y: 12, z: 90 }; // dist = 150, dir = (0.8, 0.6)
    const padding = 2.0;
    expect(terrain.clampToArena(outside, padding)).toBe(true);

    const expectedMaxR = terrain.wallStartRadius - padding;
    expect(Math.hypot(outside.x, outside.z)).toBeCloseTo(expectedMaxR, 5);
    expect(outside.x / expectedMaxR).toBeCloseTo(0.8, 5);
    expect(outside.z / expectedMaxR).toBeCloseTo(0.6, 5);
    expect(outside.y).toBe(12);
  });
});

describe('Interactables', () => {
  it('generates exact POI counts, Boss Portal radius 45..75 on flat pad, balanced shrines, and special POIs on flat pads', () => {
    const terrain = new Terrain(BIOME_MAP.highlands, 555);
    const rng = new RNG(555);
    const interactables = new Interactables(terrain, rng);
    const all = interactables.getEntities();

    const pots = all.filter((e) => e.kind === 'pot');
    const chests = all.filter((e) => e.kind === 'chest');
    const shrines = all.filter((e) => e.kind === 'shrine');
    const portals = all.filter((e) => e.kind === 'boss_portal');
    const microwaves = all.filter((e) => e.kind === 'microwave');
    const shadyGuys = all.filter((e) => e.kind === 'shady_guy');
    const moais = all.filter((e) => e.kind === 'moai');

    expect(pots.length).toBe(POT_COUNT);
    expect(chests.length).toBe(CHEST_COUNT);
    expect(shrines.length).toBe(SHRINE_COUNT);
    expect(portals.length).toBe(1);
    expect(microwaves.length).toBe(MICROWAVE_COUNT);
    expect(shadyGuys.length).toBe(SHADY_GUY_COUNT);
    expect(moais.length).toBe(MOAI_COUNT);

    // Verify 2 charge, 2 greed, 2 magnet
    expect(shrines.filter((s) => s.shrineType === 'charge').length).toBe(2);
    expect(shrines.filter((s) => s.shrineType === 'greed').length).toBe(2);
    expect(shrines.filter((s) => s.shrineType === 'magnet').length).toBe(2);

    // Boss portal sits in radius 45..75 on a flat pad
    const portal = portals[0];
    const portalDist = Math.hypot(portal.pos.x, portal.pos.z);
    expect(portalDist).toBeGreaterThanOrEqual(45);
    expect(portalDist).toBeLessThanOrEqual(75);
    expect(terrain.sampleHeight(portal.pos.x + 2, portal.pos.z)).toBeCloseTo(portal.pos.y, 5);

    // Verify Microwave, Shady Guy, and Moai properties, separation, and dedicated flat pads
    for (const mw of microwaves) {
      expect(mw.radius).toBe(2.8);
      expect(mw.chargesRemaining).toBe(MICROWAVE_MAX_USES);
      expect(mw.maxCharges).toBe(MICROWAVE_MAX_USES);
      expect(Math.hypot(mw.pos.x, mw.pos.z)).toBeGreaterThanOrEqual(14);
      expect(terrain.sampleHeight(mw.pos.x + 2, mw.pos.z)).toBeCloseTo(mw.pos.y, 5);
    }
    for (const sg of shadyGuys) {
      expect(sg.radius).toBe(3.1);
      expect(Math.hypot(sg.pos.x, sg.pos.z)).toBeGreaterThanOrEqual(14);
      expect(terrain.sampleHeight(sg.pos.x + 2, sg.pos.z)).toBeCloseTo(sg.pos.y, 5);
    }
    for (const moai of moais) {
      expect(moai.radius).toBe(3.3);
      expect(Math.hypot(moai.pos.x, moai.pos.z)).toBeGreaterThanOrEqual(14);
      expect(terrain.sampleHeight(moai.pos.x + 2, moai.pos.z)).toBeCloseTo(moai.pos.y, 5);
    }

    // Spawn + 1 Boss Portal + 6 Shrines + 2 Microwaves + 2 Shady Guys + 2 Moai = 14 flat pads
    expect(terrain.getFlatPads().length).toBe(14);

    // Every entity Y matches final terrain elevation
    for (const entity of all) {
      expect(entity.pos.y).toBeCloseTo(terrain.sampleHeight(entity.pos.x, entity.pos.z), 5);
    }
  });

  it('enforces escalating Chest Gold costs, denies insufficient Gold without consuming chest, and handles Microwave/Shady Guy/Moai interactions', () => {
    expect(getChestGoldCost(0)).toBe(CHEST_BASE_GOLD_COST);
    expect(getChestGoldCost(1)).toBe(CHEST_BASE_GOLD_COST + CHEST_STEP_GOLD_COST);
    expect(getChestGoldCost(3)).toBe(CHEST_BASE_GOLD_COST + 3 * CHEST_STEP_GOLD_COST);
    expect(getChestGoldCost(-4)).toBe(CHEST_BASE_GOLD_COST);
    expect(getChestGoldCost(2.9)).toBe(CHEST_BASE_GOLD_COST + 2 * CHEST_STEP_GOLD_COST);

    const terrain = new Terrain(BIOME_MAP.highlands, 1234);
    const rng = new RNG(1234);
    const interactables = new Interactables(terrain, rng);
    const all = interactables.getEntities();

    // 1. Escalating Chest Gold cost & insufficient-Gold denial
    const chest = all.find((e) => e.kind === 'chest')!;
    const costAt2 = getChestGoldCost(2); // 70G
    const prompt = interactables.getNearestPrompt(chest.pos, costAt2);
    expect(prompt?.entity.id).toBe(chest.id);
    expect(prompt?.label).toBe(`Open Chest (${costAt2}G)`);
    expect(chest.cost).toBe(costAt2);

    const brokePlayer = makeTestPlayer({ pos: { ...chest.pos }, gold: costAt2 - 1 });
    const denyRes = interactables.interact(chest.id, brokePlayer, undefined, undefined, costAt2);
    expect(denyRes.success).toBe(false);
    expect(denyRes.kind).toBe('chest');
    expect(denyRes.insufficientGold).toBe(true);
    expect(denyRes.requiredGold).toBe(costAt2);
    expect(denyRes.events.openChest).toBe(false);
    expect(denyRes.events.audio.some((a) => a.kind === 'ui_deny')).toBe(true);
    expect(chest.used).toBe(false);
    expect(chest.active).toBe(true);
    expect(brokePlayer.gold).toBe(costAt2 - 1);

    // Now pay the cost and open the chest
    brokePlayer.gold = costAt2 + 15;
    const buyRes = interactables.interact(chest.id, brokePlayer, undefined, undefined, costAt2);
    expect(buyRes.success).toBe(true);
    expect(buyRes.goldSpent).toBe(costAt2);
    expect(buyRes.events.openChest).toBe(true);
    expect(brokePlayer.gold).toBe(15);
    expect(chest.used).toBe(true);

    // 2. Microwave prompt, interact, and 3-charge depletion
    const mw = all.find((e) => e.kind === 'microwave')!;
    expect(interactables.getNearestPrompt(mw.pos)?.label).toBe('Use Microwave (3/3)');
    const mwRes = interactables.interact(mw.id, brokePlayer);
    expect(mwRes.success).toBe(true);
    expect(mwRes.openMicrowaveId).toBe(mw.id);
    expect(mwRes.events.openMicrowaveId).toBe(mw.id);

    expect(interactables.consumeMicrowaveUse(mw.id)).toBe(2);
    expect(interactables.getNearestPrompt(mw.pos)?.label).toBe('Use Microwave (2/3)');
    expect(interactables.consumeMicrowaveUse(mw.id)).toBe(1);
    expect(interactables.getNearestPrompt(mw.pos)?.label).toBe('Use Microwave (1/3)');
    expect(interactables.consumeMicrowaveUse(mw.id)).toBe(0);
    expect(mw.used).toBe(true);
    expect(interactables.getNearestPrompt(mw.pos)?.entity.id).not.toBe(mw.id);
    expect(interactables.interact(mw.id, brokePlayer).success).toBe(false);

    // 3. Shady Guy is always reusable
    const shady = all.find((e) => e.kind === 'shady_guy')!;
    expect(interactables.getNearestPrompt(shady.pos)?.label).toBe('Trade with Shady Guy');
    const sg1 = interactables.interact(shady.id, brokePlayer);
    expect(sg1.success).toBe(true);
    expect(sg1.openMerchantId).toBe(shady.id);
    expect(sg1.events.openMerchantId).toBe(shady.id);
    expect(shady.used).toBe(false);
    const sg2 = interactables.interact(shady.id, brokePlayer);
    expect(sg2.success).toBe(true);
    expect(sg2.openMerchantId).toBe(shady.id);

    // 4. Moai Shrine opens once and locks out after markMoaiUsed
    const moai = all.find((e) => e.kind === 'moai')!;
    expect(interactables.getNearestPrompt(moai.pos)?.label).toBe('Consult Moai Shrine');
    const moaiRes = interactables.interact(moai.id, brokePlayer);
    expect(moaiRes.success).toBe(true);
    expect(moaiRes.openMoaiId).toBe(moai.id);
    expect(moaiRes.events.openMoaiId).toBe(moai.id);
    expect(moaiRes.events.audio.some((a) => a.kind === 'moai_speak')).toBe(true);
    expect(moai.used).toBe(false);

    interactables.markMoaiUsed(moai.id);
    expect(moai.used).toBe(true);
    expect(interactables.getNearestPrompt(moai.pos)?.entity.id).not.toBe(moai.id);
    expect(interactables.interact(moai.id, brokePlayer).success).toBe(false);
  });

  it('handles pot shattering, Charge Shrine 3.0s hold, prompts, and Chest/Shrine/Boss Portal interact', () => {
    const terrain = new Terrain(BIOME_MAP.highlands, 999);
    const rng = new RNG(999);
    const interactables = new Interactables(terrain, rng);
    const all = interactables.getEntities();

    // 1. Pot shatter via hitPotAt
    const pot1 = all.find((e) => e.kind === 'pot')!;
    const events1 = createEmptyFrameEvents();
    const brokenHit = interactables.hitPotAt(pot1.pos.x, pot1.pos.z, 1.0, events1);
    expect(brokenHit.map((p) => p.id)).toContain(pot1.id);
    expect(pot1.used).toBe(true);
    expect(events1.audio.some((a) => a.kind === 'pot_break')).toBe(true);
    expect(events1.vfx.some((v) => v.kind === 'shatter')).toBe(true);

    // 2. Pot shatter via high-speed player bump (> 12)
    const pot2 = all.find((e) => e.kind === 'pot' && !e.used)!;
    const fastPlayer = makeTestPlayer({
      pos: { ...pot2.pos },
      horizontalSpeed: 15.0,
    });
    const events2 = createEmptyFrameEvents();
    const updateRes = interactables.update(0.016, fastPlayer, events2);
    expect(updateRes.brokenPots.some((p) => p.id === pot2.id)).toBe(true);
    expect(pot2.used).toBe(true);

    // 3. Charge Shrine 3.0s hold completion
    const chargeShrine = all.find((e) => e.kind === 'shrine' && e.shrineType === 'charge')!;
    const player = makeTestPlayer({ pos: { ...chargeShrine.pos }, horizontalSpeed: 0, gold: 100 });
    const eventsCharge = createEmptyFrameEvents();
    for (let i = 0; i < 35; i++) {
      interactables.update(0.1, player, eventsCharge);
    }
    expect(chargeShrine.used).toBe(true);
    expect(chargeShrine.chargeProgress).toBe(1);
    expect(chargeShrine.chargeDuration).toBe(CHARGE_SHRINE_DURATION);
    expect(eventsCharge.openShrine).toBe('charge');

    // 4. Treasure Chest prompt & interact (with Gold payment)
    const chest = all.find((e) => e.kind === 'chest')!;
    const chestPrompt = interactables.getNearestPrompt(chest.pos);
    expect(chestPrompt?.entity.id).toBe(chest.id);
    expect(chestPrompt?.keyHint).toBe('E');
    expect(chestPrompt?.label).toBe(`Open Chest (${CHEST_BASE_GOLD_COST}G)`);
    const chestRes = interactables.interact(chest.id, player);
    expect(chestRes.success).toBe(true);
    expect(chestRes.goldSpent).toBe(CHEST_BASE_GOLD_COST);
    expect(player.gold).toBe(100 - CHEST_BASE_GOLD_COST);
    expect(chestRes.events.openChest).toBe(true);
    expect(chest.used).toBe(true);

    // 5. Greed Shrine interact -> openShrine: 'greed'
    const greed = all.find((e) => e.kind === 'shrine' && e.shrineType === 'greed')!;
    const greedRes = interactables.interact(greed.id, player);
    expect(greedRes.success).toBe(true);
    expect(greedRes.events.openShrine).toBe('greed');

    // 6. Magnet Shrine interact -> triggerMagnet: true
    const magnet = all.find((e) => e.kind === 'shrine' && e.shrineType === 'magnet')!;
    let magnetCallbackFired = false;
    const magnetRes = interactables.interact(magnet.id, player, undefined, {
      onTriggerMagnet: () => {
        magnetCallbackFired = true;
      },
    });
    expect(magnetRes.success).toBe(true);
    expect(magnetRes.triggerMagnet).toBe(true);
    expect(magnetCallbackFired).toBe(true);
    expect(player.magnetBurstTimer).toBeGreaterThan(0);

    // 7. Boss Portal early activation -> +50 Silver & summonBoss
    const portal = interactables.getBossPortal()!;
    const silverBefore = player.silver;
    const portalRes = interactables.interact(portal.id, player);
    expect(portalRes.success).toBe(true);
    expect(portalRes.silverAwarded).toBe(EARLY_BOSS_SILVER_BONUS);
    expect(player.silver).toBe(silverBefore + EARLY_BOSS_SILVER_BONUS);
    expect(portalRes.summonBoss).toBe('king_bonk');
    expect(portalRes.events.summonBoss).toBe('king_bonk');
  });
});
