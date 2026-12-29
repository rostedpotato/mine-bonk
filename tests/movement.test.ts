import { describe, expect, it } from 'vitest';
import {
  PITCH_MAX,
  PITCH_MIN,
  PlayerController,
  type TerrainSurface,
} from '../src/game/physics/PlayerController';
import {
  createEmptyFrameEvents,
  type EffectiveStats,
  type InputState,
  type PlayerState,
  type Vec3,
} from '../src/game/types';

function createFlatSurface(height = 0, radius = 98): TerrainSurface {
  return {
    sampleHeight: () => height,
    sampleNormal: (_x, _z, out) => {
      const target = out ?? { x: 0, y: 1, z: 0 };
      target.x = 0;
      target.y = 1;
      target.z = 0;
      return target;
    },
    clampToArena: (pos: Vec3, padding = 1.0) => {
      const maxR = radius - padding;
      const d = Math.hypot(pos.x, pos.z);
      if (d <= maxR) return false;
      const s = maxR / d;
      pos.x *= s;
      pos.z *= s;
      return true;
    },
  };
}

/** Smooth constant downhill ramp sloping downward in +X direction (y = -slope * x). */
function createSlopeSurface(slope = 0.42, radius = 500): TerrainSurface {
  const len = Math.hypot(slope, 1, 0);
  const nx = slope / len;
  const ny = 1 / len;
  return {
    sampleHeight: (x: number) => -slope * x,
    sampleNormal: (_x, _z, out) => {
      const target = out ?? { x: 0, y: 1, z: 0 };
      target.x = nx;
      target.y = ny;
      target.z = 0;
      return target;
    },
    clampToArena: (pos: Vec3, padding = 1.0) => {
      const maxR = radius - padding;
      const d = Math.hypot(pos.x, pos.z);
      if (d <= maxR) return false;
      const s = maxR / d;
      pos.x *= s;
      pos.z *= s;
      return true;
    },
  };
}

/** Step ledge: elevated plateau y = 10 for z >= 0, sharp drop to y = 0 for z < 0. */
function createLedgeSurface(): TerrainSurface {
  return {
    sampleHeight: (_x: number, z: number) => (z >= 0 ? 10 : 0),
    sampleNormal: (_x, _z, out) => {
      const target = out ?? { x: 0, y: 1, z: 0 };
      target.x = 0;
      target.y = 1;
      target.z = 0;
      return target;
    },
    clampToArena: () => false,
  };
}

function makeStats(overrides?: Partial<EffectiveStats>): EffectiveStats {
  return {
    maxHp: 120,
    hpRegen: 0.5,
    armor: 2,
    moveSpeed: 12.0,
    jumpForce: 13.0,
    extraJumps: 0,
    slideAccelBonus: 0,
    slideBoostMult: 1.0,
    slamDamageMult: 1.0,
    damageMult: 1.0,
    attackSpeedMult: 1.0,
    areaMult: 1.0,
    critChance: 0.1,
    critDamage: 1.8,
    pickupRadius: 6.0,
    xpGainMult: 1.0,
    silverMult: 1.0,
    luck: 0,
    lifestealOnKill: 0,
    chainChance: 0,
    chainCount: 0,
    speedToDamagePct: 0.012,
    thornDamage: 0,
    projectileCountBonus: 0,
    poisonChance: 0,
    discountPct: 0,
    goldMult: 1,
    hpToDamagePer10: 0,
    chronoCharges: 0,
    healthDropChance: 0,
    ...overrides,
  };
}

function makePlayer(overrides?: Partial<PlayerState>): PlayerState {
  return {
    characterId: 'skelly',
    pos: { x: 0, y: 0, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    yaw: 0,
    pitch: 0.35,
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

function makeInput(overrides?: Partial<InputState>): InputState {
  return {
    moveForward: 0,
    moveRight: 0,
    lookDeltaX: 0,
    lookDeltaY: 0,
    jumpHeld: false,
    jumpPressed: false,
    slideHeld: false,
    slidePressed: false,
    interactPressed: false,
    pausePressed: false,
    mutePressed: false,
    rerollPressed: false,
    skipPressed: false,
    banishPressed: false,
    draftChoice: null,
    isPointerLocked: true,
    isRightDragging: false,
    ...overrides,
  };
}

describe('PlayerController', () => {
  it('supports coyote-time jump within 0.12s after leaving a ledge and rejects after expiry', () => {
    const ledge = createLedgeSurface();
    const stats = makeStats({ extraJumps: 0 });

    // Case 1: Walk off ledge and jump within 0.08s (< 0.12s coyote window) -> MUST succeed
    const controller1 = new PlayerController();
    const p1 = makePlayer({
      pos: { x: 0, y: 10, z: 0.1 },
      vel: { x: 0, y: 0, z: -12 },
      grounded: true,
    });
    // Step forward off ledge (z becomes < 0, terrain drops from 10 to 0)
    controller1.update(p1, makeInput({ moveForward: 1 }), stats, ledge, 0.02);
    expect(p1.grounded).toBe(false);
    expect(p1.coyoteTimer).toBeGreaterThan(0);

    // Wait 0.06s in air (still inside 0.12s coyote window)
    controller1.update(p1, makeInput({ moveForward: 1 }), stats, ledge, 0.06);
    expect(p1.coyoteTimer).toBeGreaterThan(0);

    const res1 = controller1.update(
      p1,
      makeInput({ moveForward: 1, jumpPressed: true, jumpHeld: true }),
      stats,
      ledge,
      0.016,
    );
    expect(res1.jumped).toBe(true);
    expect(p1.vel.y).toBeGreaterThan(stats.jumpForce * 0.8);

    // Case 2: Walk off ledge and wait 0.16s (> 0.12s coyote window) with extraJumps = 0 -> MUST NOT jump
    const controller2 = new PlayerController();
    const p2 = makePlayer({
      pos: { x: 0, y: 10, z: 0.1 },
      vel: { x: 0, y: 0, z: -12 },
      grounded: true,
    });
    controller2.update(p2, makeInput({ moveForward: 1 }), stats, ledge, 0.02);
    expect(p2.grounded).toBe(false);

    for (let i = 0; i < 8; i++) {
      controller2.update(p2, makeInput({ moveForward: 1 }), stats, ledge, 0.02);
    }
    expect(p2.coyoteTimer).toBe(0);

    const res2 = controller2.update(
      p2,
      makeInput({ moveForward: 1, jumpPressed: true, jumpHeld: true }),
      stats,
      ledge,
      0.016,
    );
    expect(res2.jumped).toBe(false);
    expect(p2.vel.y).toBeLessThan(0);
  });

  it('triggers a buffered jump immediately upon landing within 0.12s', () => {
    const flat = createFlatSurface(0);
    const stats = makeStats({ extraJumps: 0 });
    const controller = new PlayerController();

    // Start airborne falling toward ground, coyote expired, no air jumps left
    const player = makePlayer({
      pos: { x: 0, y: 0.55, z: 0 },
      vel: { x: 0, y: -10, z: 0 },
      grounded: false,
      coyoteTimer: 0,
      jumpsRemaining: 0,
      airbornePeakY: 3.0,
    });

    // Press jump mid-air ~0.06s before touchdown
    const midAirRes = controller.update(
      player,
      makeInput({ jumpPressed: true, jumpHeld: true }),
      stats,
      flat,
      0.02,
    );
    expect(midAirRes.jumped).toBe(false);
    expect(player.jumpBufferTimer).toBeGreaterThan(0);

    // Advance until touchdown (should land and auto-jump immediately!)
    let landedAndJumped = false;
    let recordedImpact = 0;
    for (let i = 0; i < 10; i++) {
      const step = controller.update(player, makeInput({ jumpHeld: true }), stats, flat, 0.02);
      if (step.landingImpactSpeed > 0) {
        recordedImpact = step.landingImpactSpeed;
      }
      if (step.jumped) {
        landedAndJumped = true;
        break;
      }
    }

    expect(landedAndJumped).toBe(true);
    expect(recordedImpact).toBeGreaterThan(10);
    expect(player.grounded).toBe(false);
    expect(player.vel.y).toBeGreaterThan(stats.jumpForce * 0.9);
  });

  it('allows double jump with extraJumps: 1 and prevents a third mid-air jump', () => {
    const flat = createFlatSurface(0);
    const stats = makeStats({ extraJumps: 1 });
    const controller = new PlayerController();
    const player = makePlayer({ grounded: true });

    // 1st jump (ground jump)
    const j1 = controller.update(
      player,
      makeInput({ jumpPressed: true, jumpHeld: true }),
      stats,
      flat,
      0.016,
    );
    expect(j1.jumped).toBe(true);
    expect(j1.wasAirJump).toBe(false);
    expect(player.grounded).toBe(false);
    expect(player.jumpsRemaining).toBe(1);

    // Let player rise & begin falling slightly
    for (let i = 0; i < 15; i++) {
      controller.update(player, makeInput(), stats, flat, 0.016);
    }

    // 2nd jump (mid-air extra jump)
    const j2 = controller.update(
      player,
      makeInput({ jumpPressed: true, jumpHeld: true }),
      stats,
      flat,
      0.016,
    );
    expect(j2.jumped).toBe(true);
    expect(j2.wasAirJump).toBe(true);
    expect(player.jumpsRemaining).toBe(0);
    expect(player.vel.y).toBeGreaterThan(stats.jumpForce * 0.8);

    // 3rd jump in mid-air must NOT trigger
    const j3 = controller.update(
      player,
      makeInput({ jumpPressed: true, jumpHeld: true }),
      stats,
      flat,
      0.016,
    );
    expect(j3.jumped).toBe(false);
  });

  it('accelerates downhill slope-slide past base walk speed, respects slideAccelBonus, and emits dust VFX', () => {
    const slope = createSlopeSurface(0.45);
    const baseStats = makeStats({ moveSpeed: 11.0, slideAccelBonus: 0, slideBoostMult: 1.0 });
    const skellyStats = makeStats({ moveSpeed: 11.0, slideAccelBonus: 0.25, slideBoostMult: 1.22 });

    const runDownhillSlide = (stats: EffectiveStats) => {
      const controller = new PlayerController();
      // Face +X (downhill direction): at yaw = -PI/2, forward = (+1, 0, 0)
      const player = makePlayer({
        pos: { x: 0, y: 0, z: 0 },
        vel: { x: stats.moveSpeed, y: 0, z: 0 },
        yaw: -Math.PI / 2,
        grounded: true,
      });
      const events = createEmptyFrameEvents();

      for (let i = 0; i < 90; i++) {
        controller.update(
          player,
          makeInput({ moveForward: 1, slideHeld: true, slidePressed: i === 0 }),
          stats,
          slope,
          1 / 60,
          events,
        );
      }
      return { player, events, controller };
    };

    const baseRun = runDownhillSlide(baseStats);
    const skellyRun = runDownhillSlide(skellyStats);

    expect(baseRun.player.isSliding).toBe(true);
    expect(baseRun.player.horizontalSpeed).toBeGreaterThan(baseStats.moveSpeed * 1.6);
    expect(baseRun.player.horizontalSpeed).toBeLessThanOrEqual(baseStats.moveSpeed * 2.65);
    expect(baseRun.events.vfx.some((v) => v.kind === 'dust')).toBe(true);

    // Skelly + Kinetic Thruster bonus reaches even higher downhill velocity
    expect(skellyRun.player.horizontalSpeed).toBeGreaterThan(baseRun.player.horizontalSpeed);
  });

  it('preserves momentum and increments bhopChain on timed bunny-hops, then resets after slow ground travel', () => {
    const flat = createFlatSurface(0);
    const stats = makeStats({ moveSpeed: 12.0, jumpForce: 12.0, extraJumps: 0 });
    const controller = new PlayerController();
    const events = createEmptyFrameEvents();

    // Start moving faster than base run speed (e.g., exiting a slide at 18 m/s)
    const player = makePlayer({
      pos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: -18.0 },
      yaw: 0,
      grounded: true,
    });

    // Initial launch jump (sets airborne phase)
    controller.update(
      player,
      makeInput({ moveForward: 1, jumpPressed: true, jumpHeld: true }),
      stats,
      flat,
      1 / 60,
      events,
    );

    const speedAfterLaunch = player.horizontalSpeed;
    expect(speedAfterLaunch).toBeGreaterThanOrEqual(17.5);

    // Chain 3 consecutive bunny-hops by landing and jumping within the 0.18s window
    const speedsAfterHops: number[] = [];
    for (let hop = 0; hop < 3; hop++) {
      // Simulate flight until touchdown
      let landed = false;
      for (let step = 0; step < 120; step++) {
        const res = controller.update(player, makeInput({ moveForward: 1 }), stats, flat, 1 / 60, events);
        if (res.landingImpactSpeed > 0) {
          landed = true;
          break;
        }
      }
      expect(landed).toBe(true);

      // Jump 1 tick after landing (well within 0.18s B-hop window)
      const bhopRes = controller.update(
        player,
        makeInput({ moveForward: 1, jumpPressed: true, jumpHeld: true }),
        stats,
        flat,
        1 / 60,
        events,
      );
      expect(bhopRes.jumped).toBe(true);
      expect(bhopRes.wasBhop).toBe(true);
      expect(bhopRes.bhopChain).toBe(hop + 1);
      speedsAfterHops.push(player.horizontalSpeed);
    }

    // Each B-hop preserved excess momentum and increased horizontal speed (+6% per hop)
    expect(speedsAfterHops[0]).toBeGreaterThan(speedAfterLaunch);
    expect(speedsAfterHops[1]).toBeGreaterThan(speedsAfterHops[0]);
    expect(speedsAfterHops[2]).toBeGreaterThan(speedsAfterHops[1]);
    expect(controller.getHighestBhopChain()).toBe(3);

    // Audio jump pitch ascended with B-hop chain
    const jumpAudio = events.audio.filter((a) => a.kind === 'jump');
    expect(jumpAudio.length).toBeGreaterThanOrEqual(4);
    expect((jumpAudio[jumpAudio.length - 1].pitch ?? 1)).toBeGreaterThan(1.15);

    // Land and walk slowly on ground for 1 second -> bhopChain must reset to 0
    for (let step = 0; step < 120; step++) {
      controller.update(player, makeInput(), stats, flat, 1 / 60, events);
    }
    expect(player.grounded).toBe(true);
    expect(controller.getBhopChain()).toBe(0);
    expect(controller.getHighestBhopChain()).toBe(3);
  });

  it('gains horizontal velocity smoothly when curving mid-air (Quake/Source air-strafing)', () => {
    const flat = createFlatSurface(0);
    const stats = makeStats({ moveSpeed: 12.0, jumpForce: 15.0 });
    const controller = new PlayerController();

    const initialSpeed = 14.0;
    const player = makePlayer({
      pos: { x: 0, y: 12, z: 0 },
      vel: { x: 0, y: 8.0, z: -initialSpeed }, // moving forward (-Z) at 14 m/s
      yaw: 0,
      grounded: false,
      coyoteTimer: 0,
      jumpsRemaining: 0,
      airbornePeakY: 12,
    });

    // Hold D (strafe right) while smoothly turning camera right (positive lookDeltaX)
    for (let i = 0; i < 35; i++) {
      controller.update(
        player,
        makeInput({ moveRight: 1, lookDeltaX: 9.5 }),
        stats,
        flat,
        1 / 60,
      );
    }

    expect(player.grounded).toBe(false);
    // Velocity curved toward +X AND total horizontal speed increased without killing momentum
    expect(player.vel.x).toBeGreaterThan(4.0);
    expect(player.horizontalSpeed).toBeGreaterThan(initialSpeed + 0.8);
  });

  it('clamps camera pitch strictly to [-0.15, 0.95] regardless of extreme look deltas', () => {
    const flat = createFlatSurface(0);
    const stats = makeStats();
    const controller = new PlayerController();
    const player = makePlayer({ pitch: 0.3 });

    controller.update(player, makeInput({ lookDeltaY: 100000 }), stats, flat, 1 / 60);
    expect(player.pitch).toBe(PITCH_MAX);
    expect(player.pitch).toBeCloseTo(0.95, 6);

    controller.update(player, makeInput({ lookDeltaY: -100000 }), stats, flat, 1 / 60);
    expect(player.pitch).toBe(PITCH_MIN);
    expect(player.pitch).toBeCloseTo(-0.15, 6);
  });

  it('clamps player inside the arena bowl and cancels outward radial velocity', () => {
    const flat = createFlatSurface(0, 98);
    const stats = makeStats();
    const controller = new PlayerController();
    const player = makePlayer({
      pos: { x: 96, y: 0, z: 0 },
      vel: { x: 25, y: 0, z: 5 },
      yaw: -Math.PI / 2,
      grounded: true,
    });

    let clamped = false;
    for (let i = 0; i < 15; i++) {
      const step = controller.update(
        player,
        makeInput({ moveForward: 1 }),
        stats,
        flat,
        1 / 60,
      );
      if (step.clampedToArena) {
        clamped = true;
      }
    }

    expect(clamped).toBe(true);
    expect(Math.hypot(player.pos.x, player.pos.z)).toBeCloseTo(98 - player.radius, 4);
    expect(player.vel.x).toBeLessThanOrEqual(0.01);
  });
});
