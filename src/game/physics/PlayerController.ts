import type { EffectiveStats, FrameEvents, InputState, PlayerState, Vec3 } from '../types';

/** Lightweight structural terrain interface satisfied by `Terrain` and test mocks. */
export interface TerrainSurface {
  sampleHeight(x: number, z: number): number;
  sampleNormal(x: number, z: number, out?: Vec3): Vec3;
  clampToArena(pos: Vec3, padding?: number): boolean;
}

export interface PlayerStepResult {
  /** Downward vertical impact speed (positive m/s) when touching down this tick, else 0. */
  landingImpactSpeed: number;
  /** Vertical fall distance from airborne peak when touching down this tick, else 0. */
  landingDropHeight: number;
  /** True if a jump (ground, coyote, b-hop, or mid-air) fired this tick. */
  jumped: boolean;
  /** True if this tick's jump was a momentum-preserving bunny-hop. */
  wasBhop: boolean;
  /** True if a mid-air extra jump was consumed this tick. */
  wasAirJump: boolean;
  /** Current consecutive bunny-hop chain count. */
  bhopChain: number;
  /** Highest bunny-hop chain reached since reset. */
  highestBhopChain: number;
  /** Smooth visual facing yaw in radians (matches player.yaw convention). */
  facingYaw: number;
  /** Highest horizontal speed reached since reset (m/s). */
  maxSpeedReached: number;
  /** Horizontal distance traveled this tick (meters). */
  horizontalDistanceDelta: number;
  /** True if clamped to the arena boundary this tick. */
  clampedToArena: boolean;
}

export const PITCH_MIN = -0.15;
export const PITCH_MAX = 0.95;
export const COYOTE_TIME = 0.12;
export const JUMP_BUFFER_TIME = 0.12;
export const BHOP_WINDOW = 0.18;
export const BHOP_BOOST_MULT = 1.06;
export const BHOP_MAX_SPEED_MULT = 2.9;
export const SLIDE_MAX_SPEED_MULT = 2.6;
export const GRAVITY = 30.0;

const MOUSE_RAD_PER_PX = 0.0028;
const GROUND_FRICTION = 9.0;
const BHOP_GRACE_FRICTION = 1.4;
const GROUND_ACCEL = 11.5;
const SLIDE_FLAT_FRICTION = 0.65;
const SLIDE_DOWNHILL_FRICTION = 0.2;
const SLIDE_SLOPE_GRAVITY_MULT = 1.75;
const SLIDE_STEER_ACCEL = 11.5;
const SLIDE_ENTRY_KICK = 2.1;
const SLIDE_DUST_INTERVAL = 0.075;
const AIR_ACCEL = 14.0;
const AIR_WISH_CAP_MULT = 0.34;
const AIR_MAX_SPEED_MULT = 3.1;
const BHOP_RESET_SLOW_TIME = 0.45;
const FACING_TURN_SPEED = 14.0;

function clamp(v: number, min: number, max: number): number {
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

function normalizeAngle(angle: number): number {
  let a = angle;
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

function lerpAngle(current: number, target: number, alpha: number): number {
  const diff = normalizeAngle(target - current);
  return normalizeAngle(current + diff * clamp(alpha, 0, 1));
}

/**
 * Megabonk-style 3D third-person momentum physics controller.
 * Supports camera-relative WASD, Coyote Time, Jump Buffering, multi-jump,
 * downhill slope-sliding, bunny-hopping momentum preservation & chain boosts,
 * Quake/Source-inspired air-strafing, and Stomp Cleats landing velocity reporting.
 *
 * Zero Three.js imports so Vitest runs cleanly in Node.
 */
export class PlayerController {
  private readonly scratchNormal: Vec3 = { x: 0, y: 1, z: 0 };

  private usedGroundJump = false;
  private hadAirbornePhase = false;
  private timeSinceTouchdown = Infinity;
  private slowGroundTimer = 0;
  private bhopChain = 0;
  private highestBhopChain = 0;
  private maxSpeedReached = 0;
  private facingYaw = 0;
  private slideDustTimer = 0;
  private slideKickCooldown = 0;

  constructor(initialYaw: number = 0) {
    this.facingYaw = normalizeAngle(initialYaw);
  }

  /** Resets internal momentum telemetry for a fresh stage or run. */
  reset(initialYaw: number = 0): void {
    this.usedGroundJump = false;
    this.hadAirbornePhase = false;
    this.timeSinceTouchdown = Infinity;
    this.slowGroundTimer = 0;
    this.bhopChain = 0;
    this.highestBhopChain = 0;
    this.maxSpeedReached = 0;
    this.facingYaw = normalizeAngle(initialYaw);
    this.slideDustTimer = 0;
    this.slideKickCooldown = 0;
  }

  getBhopChain(): number {
    return this.bhopChain;
  }

  getHighestBhopChain(): number {
    return this.highestBhopChain;
  }

  getMaxSpeedReached(): number {
    return this.maxSpeedReached;
  }

  getFacingYaw(): number {
    return this.facingYaw;
  }

  getTimeSinceTouchdown(): number {
    return this.timeSinceTouchdown;
  }

  /**
   * Advances player movement physics by `dt` seconds.
   * Mutates `player` kinematics and emits dust/jump/slide events into `events`.
   */
  update(
    player: PlayerState,
    input: InputState,
    stats: EffectiveStats,
    terrain: TerrainSurface,
    dt: number,
    events?: FrameEvents,
  ): PlayerStepResult {
    const safeDt = clamp(Number.isFinite(dt) ? dt : 0, 0, 0.1);
    const prevX = player.pos.x;
    const prevZ = player.pos.z;

    let landingImpactSpeed = 0;
    let landingDropHeight = 0;
    let jumped = false;
    let wasBhop = false;
    let wasAirJump = false;
    let clampedToArena = false;

    // 1. Camera look update (yaw unwrapped cleanly, pitch clamped to [-0.15, 0.95])
    if (input.lookDeltaX !== 0) {
      player.yaw = normalizeAngle(player.yaw - input.lookDeltaX * MOUSE_RAD_PER_PX);
    }
    player.pitch = clamp(player.pitch + input.lookDeltaY * MOUSE_RAD_PER_PX, PITCH_MIN, PITCH_MAX);

    if (safeDt <= 0) {
      return this.buildStepResult(
        player,
        0,
        0,
        false,
        false,
        false,
        0,
        false,
      );
    }

    this.slideKickCooldown = Math.max(0, this.slideKickCooldown - safeDt);

    // 2. Camera-relative horizontal wish direction
    // Forward at yaw = 0 is (0, 0, -1); Right at yaw = 0 is (+1, 0, 0)
    const sinY = Math.sin(player.yaw);
    const cosY = Math.cos(player.yaw);
    const forwardX = -sinY;
    const forwardZ = -cosY;
    const rightX = cosY;
    const rightZ = -sinY;

    let wishX = forwardX * input.moveForward + rightX * input.moveRight;
    let wishZ = forwardZ * input.moveForward + rightZ * input.moveRight;
    const wishLen = Math.hypot(wishX, wishZ);
    const hasWish = wishLen > 1e-5;
    if (hasWish) {
      wishX /= wishLen;
      wishZ /= wishLen;
    } else {
      wishX = 0;
      wishZ = 0;
    }

    // 3. Jump Buffer & Ground/Coyote timer updates
    if (input.jumpPressed) {
      player.jumpBufferTimer = JUMP_BUFFER_TIME;
    } else if (player.jumpBufferTimer > 0) {
      player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - safeDt);
    }

    const maxExtraJumps = Math.max(0, Math.floor(stats.extraJumps));

    if (player.grounded) {
      player.coyoteTimer = COYOTE_TIME;
      this.usedGroundJump = false;
      player.jumpsRemaining = 1 + maxExtraJumps;
      if (this.timeSinceTouchdown < Infinity) {
        this.timeSinceTouchdown += safeDt;
      }
    } else {
      if (player.coyoteTimer > 0) {
        player.coyoteTimer = Math.max(0, player.coyoteTimer - safeDt);
        if (player.coyoteTimer === 0 && !this.usedGroundJump) {
          // Coyote window expired without using ground jump; only extra mid-air jumps remain.
          player.jumpsRemaining = Math.min(player.jumpsRemaining, maxExtraJumps);
        }
      }
    }

    // 4. Jump execution (BEFORE ground friction so B-hop & jump-buffer preserve full speed)
    const canGroundOrCoyoteJump = (player.grounded || player.coyoteTimer > 0) && !this.usedGroundJump;
    if (canGroundOrCoyoteJump && player.jumpBufferTimer > 0) {
      const bhopResult = this.executeGroundJump(player, stats, wishX, wishZ, hasWish, events);
      jumped = true;
      wasBhop = bhopResult;
    } else if (!player.grounded && input.jumpPressed && player.jumpsRemaining > 0) {
      this.executeAirJump(player, stats, wishX, wishZ, hasWish, events);
      jumped = true;
      wasAirJump = true;
    }

    // 5. Horizontal velocity step (Ground Run / Slope-Slide vs Airborne Air-Strafe)
    if (player.grounded) {
      const normal = terrain.sampleNormal(player.pos.x, player.pos.z, this.scratchNormal);
      if (input.slideHeld) {
        this.stepSlopeSlide(player, input, stats, normal, wishX, wishZ, hasWish, safeDt, events);
      } else {
        player.isSliding = false;
        player.slideTimer = 0;
        this.slideDustTimer = 0;
        this.stepGroundRun(player, stats, wishX, wishZ, hasWish, safeDt);
      }
    } else {
      player.isSliding = false;
      player.slideTimer = 0;
      this.slideDustTimer = 0;
      this.stepAirStrafe(player, stats, wishX, wishZ, hasWish, safeDt);
    }

    // 6. Position integration, arena clamping, terrain snapping, and touchdown detection
    if (player.grounded) {
      player.pos.x += player.vel.x * safeDt;
      player.pos.z += player.vel.z * safeDt;

      if (terrain.clampToArena(player.pos, player.radius)) {
        clampedToArena = true;
        this.cancelOutwardVelocity(player);
      }

      const groundY = terrain.sampleHeight(player.pos.x, player.pos.z);
      const horizSpeedNow = Math.hypot(player.vel.x, player.vel.z);
      const maxSnapDrop = Math.max(0.65, horizSpeedNow * safeDt * 1.6 + 0.25);

      if (player.pos.y - groundY > maxSnapDrop) {
        // Ran off a steep ledge -> become airborne with coyote time intact
        player.grounded = false;
        player.isSliding = false;
        player.airbornePeakY = player.pos.y;
        this.hadAirbornePhase = true;
        this.timeSinceTouchdown = Infinity;
      } else {
        player.pos.y = groundY;
        player.vel.y = 0;
        player.airbornePeakY = groundY;
      }
    } else {
      player.vel.y -= GRAVITY * safeDt;
      player.pos.x += player.vel.x * safeDt;
      player.pos.y += player.vel.y * safeDt;
      player.pos.z += player.vel.z * safeDt;
      player.airbornePeakY = Math.max(player.airbornePeakY, player.pos.y);

      if (terrain.clampToArena(player.pos, player.radius)) {
        clampedToArena = true;
        this.cancelOutwardVelocity(player);
      }

      const groundY = terrain.sampleHeight(player.pos.x, player.pos.z);
      if (player.pos.y <= groundY && player.vel.y <= 0) {
        landingImpactSpeed = Math.abs(player.vel.y);
        landingDropHeight = Math.max(0, player.airbornePeakY - groundY);

        player.pos.y = groundY;
        player.vel.y = 0;
        player.grounded = true;
        player.coyoteTimer = COYOTE_TIME;
        this.usedGroundJump = false;
        player.jumpsRemaining = 1 + maxExtraJumps;
        this.timeSinceTouchdown = 0;
        this.slowGroundTimer = 0;

        if (events && landingImpactSpeed > 8.0) {
          events.vfx.push({
            kind: 'dust',
            pos: { x: player.pos.x, y: groundY + 0.1, z: player.pos.z },
            radius: landingImpactSpeed > 15.0 ? 1.5 : 0.9,
            color: 0xd9cdb8,
            count: landingImpactSpeed > 15.0 ? 8 : 4,
            duration: 0.4,
          });
        }

        // Immediate Jump Buffer trigger on touchdown (also qualifies as a frame-perfect B-hop!)
        if (player.jumpBufferTimer > 0) {
          const bhopResult = this.executeGroundJump(player, stats, wishX, wishZ, hasWish, events);
          jumped = true;
          wasBhop = bhopResult;
        }
      }
    }

    // 7. Update B-hop decay when moving slowly on the ground for too long
    const finalHorizSpeed = Math.hypot(player.vel.x, player.vel.z);
    if (player.grounded && !player.isSliding) {
      if (this.timeSinceTouchdown > BHOP_WINDOW && finalHorizSpeed <= stats.moveSpeed * 1.05) {
        this.slowGroundTimer += safeDt;
        if (this.slowGroundTimer >= BHOP_RESET_SLOW_TIME) {
          this.bhopChain = 0;
        }
      } else if (this.timeSinceTouchdown > 0.65) {
        this.bhopChain = 0;
      } else if (finalHorizSpeed < 1.5) {
        this.slowGroundTimer += safeDt * 2;
        if (this.slowGroundTimer >= BHOP_RESET_SLOW_TIME) {
          this.bhopChain = 0;
        }
      }
    } else if (player.isSliding && finalHorizSpeed > stats.moveSpeed) {
      this.slowGroundTimer = 0;
    }

    // 8. Update derived telemetry on PlayerState and controller
    player.horizontalSpeed = finalHorizSpeed;
    player.speedDamageBonus = finalHorizSpeed * Math.max(0, stats.speedToDamagePct);
    if (finalHorizSpeed > this.maxSpeedReached) {
      this.maxSpeedReached = finalHorizSpeed;
    }

    const dxMove = player.pos.x - prevX;
    const dzMove = player.pos.z - prevZ;
    const horizontalDistanceDelta = Math.hypot(dxMove, dzMove);
    player.trailDistance += horizontalDistanceDelta;

    if (finalHorizSpeed > 0.5) {
      const targetFacing = Math.atan2(-player.vel.x, -player.vel.z);
      this.facingYaw = lerpAngle(this.facingYaw, targetFacing, safeDt * FACING_TURN_SPEED);
    }

    return this.buildStepResult(
      player,
      landingImpactSpeed,
      landingDropHeight,
      jumped,
      wasBhop,
      wasAirJump,
      horizontalDistanceDelta,
      clampedToArena,
    );
  }

  private executeGroundJump(
    player: PlayerState,
    stats: EffectiveStats,
    wishX: number,
    wishZ: number,
    hasWish: boolean,
    events?: FrameEvents,
  ): boolean {
    const baseSpeed = Math.max(1, stats.moveSpeed);
    const curSpeed = Math.hypot(player.vel.x, player.vel.z);
    const inBhopWindow = this.hadAirbornePhase && this.timeSinceTouchdown <= BHOP_WINDOW;
    const eligibleForBhop = inBhopWindow && (curSpeed >= baseSpeed * 0.45 || (hasWish && curSpeed > 1.0));

    let wasBhop = false;
    if (eligibleForBhop) {
      wasBhop = true;
      this.bhopChain += 1;
      if (this.bhopChain > this.highestBhopChain) {
        this.highestBhopChain = this.bhopChain;
      }

      const bhopCap = baseSpeed * BHOP_MAX_SPEED_MULT;
      // Preserve excess horizontal momentum above base run speed and apply +6% hop boost up to soft cap
      const boostedSpeed =
        curSpeed >= bhopCap
          ? curSpeed
          : Math.min(bhopCap, Math.max(curSpeed, baseSpeed) * BHOP_BOOST_MULT);

      let dirX = curSpeed > 1e-4 ? player.vel.x / curSpeed : wishX;
      let dirZ = curSpeed > 1e-4 ? player.vel.z / curSpeed : wishZ;

      // Subtle directional responsiveness toward wishDir while preserving momentum vector
      if (hasWish) {
        dirX = dirX * 0.85 + wishX * 0.15;
        dirZ = dirZ * 0.85 + wishZ * 0.15;
        const dLen = Math.hypot(dirX, dirZ);
        if (dLen > 1e-5) {
          dirX /= dLen;
          dirZ /= dLen;
        }
      }

      player.vel.x = dirX * boostedSpeed;
      player.vel.z = dirZ * boostedSpeed;

      if (events) {
        events.audio.push({
          kind: 'jump',
          pitch: 1.08 + Math.min(0.65, this.bhopChain * 0.08),
          volume: 0.9,
        });
        events.vfx.push({
          kind: 'dust',
          pos: { x: player.pos.x, y: player.pos.y + 0.1, z: player.pos.z },
          radius: 0.95,
          color: 0x9be7ff,
          count: 5,
          duration: 0.35,
        });
      }
    } else {
      if (events) {
        events.audio.push({ kind: 'jump', pitch: 1.0, volume: 0.78 });
      }
    }

    player.vel.y = stats.jumpForce;
    player.grounded = false;
    player.isSliding = false;
    player.coyoteTimer = 0;
    player.jumpBufferTimer = 0;
    this.usedGroundJump = true;
    this.hadAirbornePhase = true;
    this.timeSinceTouchdown = Infinity;
    this.slowGroundTimer = 0;
    player.jumpsRemaining = Math.max(0, Math.floor(stats.extraJumps));
    player.airbornePeakY = player.pos.y;

    return wasBhop;
  }

  private executeAirJump(
    player: PlayerState,
    stats: EffectiveStats,
    wishX: number,
    wishZ: number,
    hasWish: boolean,
    events?: FrameEvents,
  ): void {
    player.jumpsRemaining = Math.max(0, player.jumpsRemaining - 1);
    player.vel.y = stats.jumpForce;
    player.jumpBufferTimer = 0;
    player.airbornePeakY = Math.max(player.airbornePeakY, player.pos.y);

    // Allow responsive air-jump redirection while preserving excess momentum
    if (hasWish) {
      const curSpeed = Math.hypot(player.vel.x, player.vel.z);
      const targetSpeed = Math.max(curSpeed, stats.moveSpeed * 0.95);
      if (curSpeed < stats.moveSpeed * 0.6) {
        player.vel.x = wishX * targetSpeed;
        player.vel.z = wishZ * targetSpeed;
      } else {
        const blendX = (player.vel.x / curSpeed) * 0.65 + wishX * 0.35;
        const blendZ = (player.vel.z / curSpeed) * 0.65 + wishZ * 0.35;
        const bLen = Math.hypot(blendX, blendZ);
        if (bLen > 1e-5) {
          player.vel.x = (blendX / bLen) * curSpeed;
          player.vel.z = (blendZ / bLen) * curSpeed;
        }
      }
    }

    if (events) {
      events.audio.push({ kind: 'jump', pitch: 1.2, volume: 0.85 });
      events.vfx.push({
        kind: 'dust',
        pos: { x: player.pos.x, y: player.pos.y + 0.15, z: player.pos.z },
        radius: 0.85,
        color: 0xffffff,
        count: 6,
        duration: 0.35,
      });
    }
  }

  private stepGroundRun(
    player: PlayerState,
    stats: EffectiveStats,
    wishX: number,
    wishZ: number,
    hasWish: boolean,
    dt: number,
  ): void {
    const speed = Math.hypot(player.vel.x, player.vel.z);
    const inBhopGrace = this.hadAirbornePhase && this.timeSinceTouchdown <= BHOP_WINDOW;

    // Apply frame-rate-independent Source-style ground friction (softer during B-hop grace window)
    if (speed > 1e-4) {
      const friction = inBhopGrace && speed > stats.moveSpeed ? BHOP_GRACE_FRICTION : GROUND_FRICTION;
      const control = Math.max(speed, stats.moveSpeed * 0.35);
      const drop = control * (1 - Math.exp(-friction * dt));
      const newSpeed = Math.max(0, speed - drop);
      const scale = newSpeed / speed;
      player.vel.x *= scale;
      player.vel.z *= scale;
    }

    // Source-style ground acceleration (never snaps down excess B-hop speed)
    if (hasWish) {
      const currentSpeed = player.vel.x * wishX + player.vel.z * wishZ;
      const addSpeed = stats.moveSpeed - currentSpeed;
      if (addSpeed > 0) {
        const accelSpeed = Math.min(addSpeed, GROUND_ACCEL * stats.moveSpeed * dt);
        player.vel.x += accelSpeed * wishX;
        player.vel.z += accelSpeed * wishZ;
      }
    }
  }

  private stepSlopeSlide(
    player: PlayerState,
    input: InputState,
    stats: EffectiveStats,
    normal: Vec3,
    wishX: number,
    wishZ: number,
    hasWish: boolean,
    dt: number,
    events?: FrameEvents,
  ): void {
    const wasSliding = player.isSliding;
    player.isSliding = true;
    player.slideTimer += dt;

    const boostMult = stats.slideBoostMult > 0 ? stats.slideBoostMult : 1.0;
    const accelBonus = Math.max(0, stats.slideAccelBonus);
    const slideAccelScale = (1 + accelBonus) * boostMult;
    const slideCap =
      stats.moveSpeed *
      SLIDE_MAX_SPEED_MULT *
      (1 + Math.max(0, boostMult - 1) * 0.45 + accelBonus * 0.25);

    // Optional crisp burst on slide entry when already moving
    if ((!wasSliding || input.slidePressed) && this.slideKickCooldown <= 0) {
      const curSpeed = Math.hypot(player.vel.x, player.vel.z);
      let kickDirX = wishX;
      let kickDirZ = wishZ;
      if (!hasWish && curSpeed > 0.5) {
        kickDirX = player.vel.x / curSpeed;
        kickDirZ = player.vel.z / curSpeed;
      }
      if (Math.hypot(kickDirX, kickDirZ) > 1e-4 && curSpeed >= stats.moveSpeed * 0.45) {
        const targetSpeed = Math.min(slideCap, curSpeed + SLIDE_ENTRY_KICK * slideAccelScale);
        if (targetSpeed > curSpeed) {
          player.vel.x += kickDirX * (targetSpeed - curSpeed);
          player.vel.z += kickDirZ * (targetSpeed - curSpeed);
        }
        this.slideKickCooldown = 0.5;
        if (events) {
          events.audio.push({ kind: 'slide', pitch: 1.0, volume: 0.72 });
        }
      }
    }

    // Project gravity g = (0, -GRAVITY, 0) onto the terrain slope tangent:
    // g_tangent = g - (g · n) n
    // Since g = (0, -G, 0), g · n = -G * n.y, so:
    // g_tangent.x = G * n.y * n.x, g_tangent.z = G * n.y * n.z
    const gTanX = GRAVITY * normal.y * normal.x;
    const gTanZ = GRAVITY * normal.y * normal.z;
    const slopeMag = Math.hypot(gTanX, gTanZ);

    // Check whether velocity currently aligns downhill
    const velDotSlope = player.vel.x * gTanX + player.vel.z * gTanZ;
    const movingDownhill = slopeMag > 0.5 && velDotSlope >= -0.5;

    // Very low ground friction while sliding (lowest when accelerating downhill)
    const speedBefore = Math.hypot(player.vel.x, player.vel.z);
    if (speedBefore > 1e-4) {
      const friction = movingDownhill ? SLIDE_DOWNHILL_FRICTION : SLIDE_FLAT_FRICTION;
      const drop = speedBefore * (1 - Math.exp(-friction * dt));
      const newSpeed = Math.max(0, speedBefore - drop);
      const scale = newSpeed / speedBefore;
      player.vel.x *= scale;
      player.vel.z *= scale;
    }

    const speedBeforeSlope = Math.hypot(player.vel.x, player.vel.z);

    // Apply tangent slope gravity acceleration downhill
    if (slopeMag > 1e-4) {
      const slopeGain = SLIDE_SLOPE_GRAVITY_MULT * slideAccelScale * dt;
      player.vel.x += gTanX * slopeGain;
      player.vel.z += gTanZ * slopeGain;
    }

    // Gentle carving / steering input during slide
    if (hasWish) {
      const curSpeed = Math.hypot(player.vel.x, player.vel.z);
      if (curSpeed < stats.moveSpeed * 0.85) {
        // Allow gentle flat-ground slide momentum when moving slowly
        const currentProj = player.vel.x * wishX + player.vel.z * wishZ;
        const addSpeed = stats.moveSpeed * 0.9 - currentProj;
        if (addSpeed > 0) {
          const accel = Math.min(addSpeed, SLIDE_STEER_ACCEL * dt);
          player.vel.x += wishX * accel;
          player.vel.z += wishZ * accel;
        }
      } else {
        // Carve laterally without killing forward speed
        const dirX = player.vel.x / curSpeed;
        const dirZ = player.vel.z / curSpeed;
        const lateralProj = wishX * -dirZ + wishZ * dirX;
        const steer = lateralProj * SLIDE_STEER_ACCEL * dt;
        player.vel.x += -dirZ * steer;
        player.vel.z += dirX * steer;
      }
    }

    // Respect downhill slide speed ceiling:
    // - Slope acceleration itself never overshoots slideCap
    // - Excess speed carried in from a fast B-hop decays smoothly toward slideCap
    const speedAfter = Math.hypot(player.vel.x, player.vel.z);
    if (speedAfter > slideCap) {
      if (speedBeforeSlope <= slideCap) {
        const scale = slideCap / speedAfter;
        player.vel.x *= scale;
        player.vel.z *= scale;
      } else {
        const dampedSpeed = Math.max(
          slideCap,
          speedBeforeSlope - (speedBeforeSlope - slideCap) * (1 - Math.exp(-4 * dt)),
        );
        const scale = dampedSpeed / speedAfter;
        player.vel.x *= scale;
        player.vel.z *= scale;
      }
    }

    const finalSpeed = Math.hypot(player.vel.x, player.vel.z);
    if (finalSpeed > 1e-4) {
      player.slideDir.x = player.vel.x / finalSpeed;
      player.slideDir.y = player.vel.z / finalSpeed;
    }

    // Emit periodic slide dust VFX
    this.slideDustTimer += dt;
    if (events && finalSpeed > 4.0 && this.slideDustTimer >= SLIDE_DUST_INTERVAL) {
      this.slideDustTimer %= SLIDE_DUST_INTERVAL;
      events.vfx.push({
        kind: 'dust',
        pos: { x: player.pos.x, y: player.pos.y + 0.12, z: player.pos.z },
        dir: { x: -player.slideDir.x, y: 0.45, z: -player.slideDir.y },
        radius: 0.55 + Math.min(0.45, finalSpeed * 0.015),
        color: 0xd9cdb8,
        count: 3,
        duration: 0.35,
      });
    }
  }

  private stepAirStrafe(
    player: PlayerState,
    stats: EffectiveStats,
    wishX: number,
    wishZ: number,
    hasWish: boolean,
    dt: number,
  ): void {
    if (!hasWish) return;

    const baseSpeed = Math.max(1, stats.moveSpeed);
    const curSpeed = Math.hypot(player.vel.x, player.vel.z);

    // Classic Quake/Source wish-direction projection:
    // addSpeed = airCap - dot(velXZ, wishDir)
    // Keeping airCap small lets perpendicular/curved turns accelerate smoothly without losing speed,
    // while giving responsive air control from low speeds.
    const baseAirCap = baseSpeed * AIR_WISH_CAP_MULT;
    const lowSpeedBoost =
      curSpeed < baseSpeed * 0.55 ? (baseSpeed * 0.55 - curSpeed) * 0.5 : 0;
    const airCap = baseAirCap + lowSpeedBoost;

    const currentProj = player.vel.x * wishX + player.vel.z * wishZ;
    const addSpeed = airCap - currentProj;
    if (addSpeed <= 0) return;

    const accelSpeed = Math.min(addSpeed, AIR_ACCEL * airCap * dt);
    player.vel.x += accelSpeed * wishX;
    player.vel.z += accelSpeed * wishZ;

    // Global air speed soft cap to prevent unbounded velocity exploits
    const maxAirSpeed = baseSpeed * AIR_MAX_SPEED_MULT;
    const newSpeed = Math.hypot(player.vel.x, player.vel.z);
    if (newSpeed > maxAirSpeed && newSpeed > curSpeed) {
      const clampedSpeed = Math.max(curSpeed, maxAirSpeed);
      const scale = clampedSpeed / newSpeed;
      player.vel.x *= scale;
      player.vel.z *= scale;
    }
  }

  private cancelOutwardVelocity(player: PlayerState): void {
    const r = Math.hypot(player.pos.x, player.pos.z);
    if (r < 1e-5) return;
    const rx = player.pos.x / r;
    const rz = player.pos.z / r;
    const radialVel = player.vel.x * rx + player.vel.z * rz;
    if (radialVel > 0) {
      player.vel.x -= rx * radialVel;
      player.vel.z -= rz * radialVel;
    }
  }

  private buildStepResult(
    _player: PlayerState,
    landingImpactSpeed: number,
    landingDropHeight: number,
    jumped: boolean,
    wasBhop: boolean,
    wasAirJump: boolean,
    horizontalDistanceDelta: number,
    clampedToArena: boolean,
  ): PlayerStepResult {
    return {
      landingImpactSpeed,
      landingDropHeight,
      jumped,
      wasBhop,
      wasAirJump,
      bhopChain: this.bhopChain,
      highestBhopChain: this.highestBhopChain,
      facingYaw: this.facingYaw,
      maxSpeedReached: this.maxSpeedReached,
      horizontalDistanceDelta,
      clampedToArena,
    };
  }
}
