import type { InputState } from '../types';

const PREVENT_DEFAULT_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

const JUMP_BUFFER_SECONDS = 0.14;

/**
 * Handles keyboard, pointer-lock mouse look, right-mouse drag fallback look,
 * and optional scroll-wheel jump buffering.
 */
export class InputManager {
  private readonly target: HTMLElement | null;
  private readonly keysHeld = new Set<string>();

  private mouseSensitivity = 1.0;
  private wheelJump = true;
  private pointerLockEnabled = false;
  private rightDragging = false;
  private lastDragX = 0;
  private lastDragY = 0;

  private lookDeltaX = 0;
  private lookDeltaY = 0;

  private jumpPressedEdge = false;
  private jumpBufferTimer = 0;
  private slidePressedEdge = false;
  private interactPressedEdge = false;
  private pausePressedEdge = false;
  private mutePressedEdge = false;
  private rerollPressedEdge = false;
  private skipPressedEdge = false;
  private banishPressedEdge = false;
  private draftChoice: 0 | 1 | 2 | null = null;
  private lastConsumeTimeMs = 0;
  private destroyed = false;

  private readonly onKeyDown: (e: KeyboardEvent) => void;
  private readonly onKeyUp: (e: KeyboardEvent) => void;
  private readonly onMouseDown: (e: MouseEvent) => void;
  private readonly onMouseUp: (e: MouseEvent) => void;
  private readonly onMouseMove: (e: MouseEvent) => void;
  private readonly onWheel: (e: WheelEvent) => void;
  private readonly onContextMenu: (e: MouseEvent) => void;
  private readonly onBlur: () => void;
  private readonly onPointerLockChange: () => void;

  constructor(
    target: HTMLElement | null = null,
    options?: { mouseSensitivity?: number; wheelJump?: boolean },
  ) {
    this.target = target;
    if (options?.mouseSensitivity !== undefined) {
      this.setMouseSensitivity(options.mouseSensitivity);
    }
    if (options?.wheelJump !== undefined) {
      this.wheelJump = options.wheelJump;
    }

    this.onKeyDown = (e) => this.handleKeyDown(e);
    this.onKeyUp = (e) => this.handleKeyUp(e);
    this.onMouseDown = (e) => this.handleMouseDown(e);
    this.onMouseUp = (e) => this.handleMouseUp(e);
    this.onMouseMove = (e) => this.handleMouseMove(e);
    this.onWheel = (e) => this.handleWheel(e);
    this.onContextMenu = (e) => {
      if (this.pointerLockEnabled) e.preventDefault();
    };
    this.onBlur = () => this.clearAllState();
    this.onPointerLockChange = () => {
      if (!this.isPointerLocked()) {
        this.rightDragging = false;
      }
    };

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('mousemove', this.onMouseMove);
      window.addEventListener('mouseup', this.onMouseUp);
      window.addEventListener('wheel', this.onWheel, { passive: false });
      window.addEventListener('blur', this.onBlur);
      document.addEventListener('pointerlockchange', this.onPointerLockChange);
      if (this.target) {
        this.target.addEventListener('mousedown', this.onMouseDown);
        this.target.addEventListener('contextmenu', this.onContextMenu);
      }
      this.lastConsumeTimeMs = performance.now();
    }
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const code = e.code;
    if (PREVENT_DEFAULT_CODES.has(code) && this.pointerLockEnabled) {
      e.preventDefault();
    }

    const wasHeld = this.keysHeld.has(code);
    this.keysHeld.add(code);

    if (wasHeld || e.repeat) return;

    switch (code) {
      case 'Space':
        this.jumpPressedEdge = true;
        this.jumpBufferTimer = JUMP_BUFFER_SECONDS;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
      case 'KeyC':
      case 'ControlLeft':
      case 'ControlRight':
        this.slidePressedEdge = true;
        break;
      case 'KeyE':
        this.interactPressedEdge = true;
        break;
      case 'Escape':
      case 'KeyP':
        this.pausePressedEdge = true;
        break;
      case 'KeyM':
        this.mutePressedEdge = true;
        break;
      case 'KeyR':
        this.rerollPressedEdge = true;
        break;
      case 'KeyX':
        this.skipPressedEdge = true;
        break;
      case 'KeyB':
        this.banishPressedEdge = true;
        break;
      case 'Digit1':
        this.draftChoice = 0;
        break;
      case 'Digit2':
        this.draftChoice = 1;
        break;
      case 'Digit3':
        this.draftChoice = 2;
        break;
    }
  }

  private handleKeyUp(e: KeyboardEvent): void {
    this.keysHeld.delete(e.code);
  }

  private handleMouseDown(e: MouseEvent): void {
    if (e.button === 0) {
      if (this.pointerLockEnabled && !this.isPointerLocked()) {
        this.requestPointerLock();
      }
    } else if (e.button === 2) {
      this.rightDragging = true;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
    }
  }

  private handleMouseUp(e: MouseEvent): void {
    if (e.button === 2) {
      this.rightDragging = false;
    }
  }

  private handleMouseMove(e: MouseEvent): void {
    if (this.isPointerLocked()) {
      this.lookDeltaX += e.movementX || 0;
      this.lookDeltaY += e.movementY || 0;
    } else if (this.rightDragging) {
      const dx = e.movementX !== undefined && e.movementX !== 0 ? e.movementX : e.clientX - this.lastDragX;
      const dy = e.movementY !== undefined && e.movementY !== 0 ? e.movementY : e.clientY - this.lastDragY;
      this.lastDragX = e.clientX;
      this.lastDragY = e.clientY;
      this.lookDeltaX += dx;
      this.lookDeltaY += dy;
    }
  }

  private handleWheel(e: WheelEvent): void {
    if (!this.wheelJump || !this.pointerLockEnabled) return;
    if (Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      this.jumpPressedEdge = true;
      this.jumpBufferTimer = JUMP_BUFFER_SECONDS;
    }
  }

  private clearAllState(): void {
    this.keysHeld.clear();
    this.rightDragging = false;
    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.jumpPressedEdge = false;
    this.jumpBufferTimer = 0;
    this.slidePressedEdge = false;
    this.interactPressedEdge = false;
    this.pausePressedEdge = false;
    this.mutePressedEdge = false;
    this.rerollPressedEdge = false;
    this.skipPressedEdge = false;
    this.banishPressedEdge = false;
    this.draftChoice = null;
  }

  /** Enables or disables canvas click-to-lock-pointer and gameplay scroll-wheel interception. */
  setPointerLockEnabled(enabled: boolean): void {
    this.pointerLockEnabled = enabled;
    if (!enabled) {
      this.rightDragging = false;
    }
  }

  /** Requests pointer lock on the target canvas if available. */
  requestPointerLock(): void {
    if (!this.target || typeof this.target.requestPointerLock !== 'function') return;
    try {
      const result = this.target.requestPointerLock() as unknown as Promise<void> | undefined;
      if (result && typeof result.catch === 'function') {
        result.catch(() => {
          // Ignore rejected pointer lock promises (e.g. user gesture / browser policy).
        });
      }
    } catch {
      // Ignore environments without pointer lock support.
    }
  }

  /** Exits pointer lock if currently locked. */
  exitPointerLock(): void {
    if (typeof document === 'undefined' || typeof document.exitPointerLock !== 'function') return;
    if (this.isPointerLocked()) {
      try {
        document.exitPointerLock();
      } catch {
        // Ignore browser exit errors.
      }
    }
  }

  /** Returns true when the target element currently holds pointer lock. */
  isPointerLocked(): boolean {
    if (typeof document === 'undefined' || !this.target) return false;
    return document.pointerLockElement === this.target;
  }

  /** Enables or disables mouse wheel jump buffering. */
  setWheelJump(enabled: boolean): void {
    this.wheelJump = Boolean(enabled);
  }

  /** Updates mouse look sensitivity multiplier (clamped to [0.1, 4.0]). */
  setMouseSensitivity(sens: number): void {
    if (Number.isFinite(sens)) {
      this.mouseSensitivity = Math.min(4.0, Math.max(0.1, sens));
    }
  }

  /** Returns the current mouse sensitivity multiplier. */
  getMouseSensitivity(): number {
    return this.mouseSensitivity;
  }

  /** Returns whether wheel jump is enabled. */
  isWheelJumpEnabled(): boolean {
    return this.wheelJump;
  }

  /**
   * Consumes accumulated look deltas and one-shot edge flags, returning a fresh
   * InputState snapshot for the current simulation tick.
   */
  consumeFrameInput(): InputState {
    const now = typeof performance !== 'undefined' ? performance.now() : this.lastConsumeTimeMs;
    const elapsedSec = Math.min(0.1, Math.max(0, (now - this.lastConsumeTimeMs) / 1000));
    this.lastConsumeTimeMs = now;

    if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - elapsedSec);
    }

    const forward =
      (this.keysHeld.has('KeyW') || this.keysHeld.has('ArrowUp') ? 1 : 0) -
      (this.keysHeld.has('KeyS') || this.keysHeld.has('ArrowDown') ? 1 : 0);
    const right =
      (this.keysHeld.has('KeyD') || this.keysHeld.has('ArrowRight') ? 1 : 0) -
      (this.keysHeld.has('KeyA') || this.keysHeld.has('ArrowLeft') ? 1 : 0);

    const slideHeld =
      this.keysHeld.has('ShiftLeft') ||
      this.keysHeld.has('ShiftRight') ||
      this.keysHeld.has('KeyC') ||
      this.keysHeld.has('ControlLeft') ||
      this.keysHeld.has('ControlRight');

    const snapshot: InputState = {
      moveForward: forward,
      moveRight: right,
      lookDeltaX: this.lookDeltaX * this.mouseSensitivity,
      lookDeltaY: this.lookDeltaY * this.mouseSensitivity,
      jumpHeld: this.keysHeld.has('Space'),
      jumpPressed: this.jumpPressedEdge,
      slideHeld,
      slidePressed: this.slidePressedEdge,
      interactPressed: this.interactPressedEdge,
      pausePressed: this.pausePressedEdge,
      mutePressed: this.mutePressedEdge,
      rerollPressed: this.rerollPressedEdge,
      skipPressed: this.skipPressedEdge,
      banishPressed: this.banishPressedEdge,
      draftChoice: this.draftChoice,
      isPointerLocked: this.isPointerLocked(),
      isRightDragging: this.rightDragging,
    };

    this.lookDeltaX = 0;
    this.lookDeltaY = 0;
    this.jumpPressedEdge = false;
    this.slidePressedEdge = false;
    this.interactPressedEdge = false;
    this.pausePressedEdge = false;
    this.mutePressedEdge = false;
    this.rerollPressedEdge = false;
    this.skipPressedEdge = false;
    this.banishPressedEdge = false;
    this.draftChoice = null;

    return snapshot;
  }

  /** Removes all DOM event listeners and clears held state. */
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.clearAllState();

    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      window.removeEventListener('keydown', this.onKeyDown);
      window.removeEventListener('keyup', this.onKeyUp);
      window.removeEventListener('mousemove', this.onMouseMove);
      window.removeEventListener('mouseup', this.onMouseUp);
      window.removeEventListener('wheel', this.onWheel);
      window.removeEventListener('blur', this.onBlur);
      document.removeEventListener('pointerlockchange', this.onPointerLockChange);
      if (this.target) {
        this.target.removeEventListener('mousedown', this.onMouseDown);
        this.target.removeEventListener('contextmenu', this.onContextMenu);
      }
    }
  }
}
