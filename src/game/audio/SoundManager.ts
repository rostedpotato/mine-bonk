import type { AudioEvent, AudioEventKind } from '../types';

/** Pentatonic pitch ratios (C5 -> D5 -> E5 -> G5 -> A5 -> C6 -> D6 -> E6 -> G6 -> A6). */
const PENTATONIC_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5, 1174.66, 1318.51, 1567.98, 1760.0];

/** Synthwave/chiptune bassline notes (Hz) across 32 sixteenth steps (D minor -> Bb -> F -> C feel). */
const MUSIC_BASS_HZ = [
  73.42, 0, 73.42, 0, 73.42, 0, 110.0, 0,
  58.27, 0, 58.27, 0, 58.27, 0, 87.31, 0,
  87.31, 0, 87.31, 0, 87.31, 0, 130.81, 0,
  65.41, 0, 65.41, 0, 98.0, 0, 110.0, 0,
];

/** Bright retro lead arpeggio pattern (Hz, 0 = rest) matching the bass progression. */
const MUSIC_ARP_HZ = [
  293.66, 349.23, 440.0, 587.33, 440.0, 349.23, 293.66, 523.25,
  233.08, 293.66, 349.23, 466.16, 349.23, 293.66, 233.08, 440.0,
  349.23, 440.0, 523.25, 698.46, 523.25, 440.0, 349.23, 587.33,
  261.63, 329.63, 392.0, 523.25, 587.33, 523.25, 392.0, 329.63,
];

/** Atmospheric D-minor pentatonic plucked harp melody for the ~76 BPM menu camp loop (0 = rest). */
const MENU_HARP_HZ = [
  293.66, 0, 349.23, 440.0, 523.25, 0, 440.0, 392.0,
  261.63, 0, 392.0, 440.0, 392.0, 0, 349.23, 293.66,
  293.66, 0, 349.23, 392.0, 440.0, 0, 349.23, 293.66,
  220.0, 0, 261.63, 349.23, 392.0, 0, 349.23, 261.63,
];

/** Soft warm low pad drones (root, fifth) changing every 8 eighth-note steps (Dm -> C -> Bb -> Am). */
const MENU_PAD_CHORDS: readonly (readonly [number, number])[] = [
  [73.42, 110.0],
  [65.41, 98.0],
  [58.27, 87.31],
  [55.0, 82.41],
];

type MusicMode = 'none' | 'menu' | 'battle';
const BASE_MUSIC_BUS_GAIN = 0.42;
const MENU_MUSIC_GAIN_SCALE = 0.55;

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

/**
 * Pure Web Audio API procedural sound effects & upbeat chiptune/synthwave
 * music synthesizer. Safe no-op whenever AudioContext is unavailable or locked.
 */
export class SoundManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private sfxVolume = 0.75;
  private musicVolume = 0.5;
  private muted = false;
  private disposed = false;

  // Auto-unlock listeners
  private unlockBound: (() => void) | null = null;

  // Music scheduler state
  private musicTimer: number | null = null;
  private musicPlaying = false;
  private activeMusicMode: MusicMode = 'none';
  private musicStep = 0;
  private nextNoteTime = 0;

  // Anti-spam throttling & XP streak tracking
  private lastEventMs: Partial<Record<AudioEventKind | 'direct_bonk', number>> = {};
  private lastHoverMs = -Infinity;
  private xpStreak = 0;
  private lastXpTimeMs = 0;

  constructor(initialSfxVolume = 0.75, initialMusicVolume = 0.5) {
    this.sfxVolume = clamp01(initialSfxVolume);
    this.musicVolume = clamp01(initialMusicVolume);
    this.attachUnlockListeners();
  }

  private attachUnlockListeners(): void {
    if (typeof window === 'undefined') return;
    this.unlockBound = () => {
      this.unlock();
      if (this.ctx && this.ctx.state === 'running') {
        this.detachUnlockListeners();
      }
    };
    window.addEventListener('pointerdown', this.unlockBound, { passive: true });
    window.addEventListener('keydown', this.unlockBound, { passive: true });
  }

  private detachUnlockListeners(): void {
    if (typeof window === 'undefined' || !this.unlockBound) return;
    window.removeEventListener('pointerdown', this.unlockBound);
    window.removeEventListener('keydown', this.unlockBound);
    this.unlockBound = null;
  }

  private ensureContext(): AudioContext | null {
    if (this.disposed) return null;
    if (this.ctx) return this.ctx;
    if (typeof window === 'undefined') return null;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const compressor = ctx.createDynamicsCompressor();
      compressor.threshold.value = -14;
      compressor.knee.value = 18;
      compressor.ratio.value = 6;
      compressor.attack.value = 0.005;
      compressor.release.value = 0.12;

      const masterGain = ctx.createGain();
      const sfxGain = ctx.createGain();
      const musicGain = ctx.createGain();

      masterGain.gain.value = this.muted ? 0 : 1;
      sfxGain.gain.value = this.sfxVolume;
      musicGain.gain.value = this.getTargetMusicGain();

      sfxGain.connect(compressor);
      musicGain.connect(compressor);
      compressor.connect(masterGain);
      masterGain.connect(ctx.destination);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.sfxGain = sfxGain;
      this.musicGain = musicGain;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      return ctx;
    } catch {
      return null;
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = Math.floor(ctx.sampleRate * 0.5);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  private canPlay(key: AudioEventKind | 'direct_bonk', minGapMs: number): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const last = this.lastEventMs[key] ?? -Infinity;
    if (now - last < minGapMs) return false;
    this.lastEventMs[key] = now;
    return true;
  }

  private readySfx(): { ctx: AudioContext; out: AudioNode; now: number } | null {
    if (this.muted || this.sfxVolume <= 0.001) return null;
    const ctx = this.ensureContext();
    if (!ctx || !this.sfxGain || ctx.state !== 'running') return null;
    return { ctx, out: this.sfxGain, now: ctx.currentTime };
  }

  private getTargetMusicGain(): number {
    const modeScale = this.activeMusicMode === 'menu' ? MENU_MUSIC_GAIN_SCALE : 1.0;
    return this.musicVolume * BASE_MUSIC_BUS_GAIN * modeScale;
  }

  private applyMusicGain(rampSeconds = 0.03): void {
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(this.getTargetMusicGain(), this.ctx.currentTime, rampSeconds);
    }
  }

  /** Lazily initializes and resumes AudioContext on user gesture. */
  unlock(): void {
    const ctx = this.ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      ctx
        .resume()
        .then(() => {
          if (!this.disposed && this.activeMusicMode !== 'none' && this.musicPlaying) {
            this.applyMusicGain(0.04);
            if (this.nextNoteTime < ctx.currentTime) {
              this.nextNoteTime = ctx.currentTime + 0.05;
            }
            this.scheduleMusic();
          }
        })
        .catch(() => {
          /* ignore browser autoplay rejection */
        });
    }
    if (this.activeMusicMode !== 'none' && this.musicPlaying && this.nextNoteTime < ctx.currentTime) {
      this.nextNoteTime = ctx.currentTime + 0.05;
    }
  }

  setSfxVolume(v: number): void {
    this.sfxVolume = clamp01(v);
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(this.sfxVolume, this.ctx.currentTime, 0.02);
    }
  }

  setMusicVolume(v: number): void {
    this.musicVolume = clamp01(v);
    this.applyMusicGain(0.02);
  }

  setMuted(m: boolean): void {
    this.muted = Boolean(m);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 1, this.ctx.currentTime, 0.015);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  isMuted(): boolean {
    return this.muted;
  }

  /** Routes simulation AudioEvent batches to matching procedural synth voices. */
  playEvents(events: readonly AudioEvent[]): void {
    if (!events.length || this.muted || this.sfxVolume <= 0.001) return;
    for (let i = 0; i < events.length; i++) {
      const ev = events[i];
      const pitch = ev.pitch ?? 1.0;
      const vol = ev.volume ?? 1.0;
      switch (ev.kind) {
        case 'bonk':
          this.playBonk(false, pitch, vol);
          break;
        case 'crit_hit':
          this.playBonk(true, pitch, vol);
          break;
        case 'hit_enemy':
          if (this.canPlay('hit_enemy', 36)) this.playEnemyTick(pitch, vol * 0.65);
          break;
        case 'enemy_die':
          if (this.canPlay('enemy_die', 45)) this.playEnemyDie(pitch, vol * 0.6);
          break;
        case 'slash':
          this.playSlash(pitch, vol);
          break;
        case 'fire_cast':
          this.playFireball(pitch, vol);
          break;
        case 'boomerang':
          this.playBoomerang(pitch, vol);
          break;
        case 'lightning':
          this.playLightning(pitch, vol);
          break;
        case 'aura_pulse':
          if (this.canPlay('aura_pulse', 180)) this.playAuraPulse(pitch, vol * 0.45);
          break;
        case 'slam':
          this.playSlam(pitch, vol);
          break;
        case 'jump':
          this.playJump(pitch, vol);
          break;
        case 'slide':
          if (this.canPlay('slide', 220)) this.playSlide(vol);
          break;
        case 'pickup_xp': {
          const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
          if (nowMs - this.lastXpTimeMs > 650) {
            this.xpStreak = 0;
          } else {
            this.xpStreak = Math.min(PENTATONIC_FREQS.length - 1, this.xpStreak + 1);
          }
          this.lastXpTimeMs = nowMs;
          if (this.canPlay('pickup_xp', 42)) this.playXpPickup(this.xpStreak, vol);
          break;
        }
        case 'pickup_silver':
          if (this.canPlay('pickup_silver', 55)) this.playSilver(vol);
          break;
        case 'pickup_gold':
          if (this.canPlay('pickup_gold', 50)) this.playGold(vol);
          break;
        case 'pickup_health':
          this.playHeal(vol);
          break;
        case 'pot_break':
          if (this.canPlay('pot_break', 50)) this.playPotBreak(vol);
          break;
        case 'player_hurt':
          this.playHurt(vol);
          break;
        case 'level_up':
          this.playLevelUp();
          break;
        case 'chest_open':
          this.playChestOpen();
          break;
        case 'shrine_activate':
          this.playShrine();
          break;
        case 'microwave_cook':
          this.playMicrowaveCook();
          break;
        case 'merchant_buy':
          this.playMerchantBuy();
          break;
        case 'moai_speak':
          this.playMoaiSpeak();
          break;
        case 'draft_banish':
          this.playBanish();
          break;
        case 'draft_skip':
          this.playSkip();
          break;
        case 'boss_spawn':
        case 'portal_open':
          this.playBossWarning();
          break;
        case 'boss_slam':
          this.playSlam(0.65, Math.min(1.25, vol * 1.15));
          break;
        case 'boss_die':
          this.playStageClear();
          break;
        case 'stage_clear':
          this.playStageClear();
          break;
        case 'game_over':
          this.playGameOver();
          break;
        case 'ui_click':
          this.playClick();
          break;
        case 'ui_reroll':
          this.playReroll();
          break;
        case 'ui_deny':
          this.playDeny();
          break;
      }
    }
  }

  private playTone(
    ctx: AudioContext,
    out: AudioNode,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    peakGain: number,
  ): void {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.min(0.012, duration * 0.25));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(gain);
    gain.connect(out);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.01);
  }

  private playFilteredTone(
    ctx: AudioContext,
    out: AudioNode,
    type: OscillatorType,
    startFreq: number,
    endFreq: number,
    startTime: number,
    duration: number,
    peakGain: number,
    cutoffStartHz: number,
    cutoffEndHz: number,
    attackSec?: number,
    q = 0.8,
  ): void {
    const osc = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(Math.max(20, startFreq), startTime);
    if (endFreq !== startFreq) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFreq), startTime + duration);
    }
    filter.type = 'lowpass';
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(60, cutoffStartHz), startTime);
    if (cutoffEndHz !== cutoffStartHz) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(60, cutoffEndHz), startTime + duration);
    }
    const atk = Math.min(duration * 0.48, attackSec ?? Math.min(0.015, duration * 0.25));
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + Math.max(0.004, atk));
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.02);
  }

  private playNoise(
    ctx: AudioContext,
    out: AudioNode,
    startTime: number,
    duration: number,
    filterType: BiquadFilterType,
    startFreq: number,
    endFreq: number,
    peakGain: number,
    q = 1.4,
  ): void {
    if (!this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.Q.value = q;
    filter.frequency.setValueAtTime(Math.max(40, startFreq), startTime);
    if (endFreq !== startFreq) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), startTime + duration);
    }
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(out);
    src.start(startTime);
    src.stop(startTime + duration + 0.02);
  }

  playBonk(crit = false, pitch = 1, vol = 1): void {
    if (!this.canPlay(crit ? 'crit_hit' : 'direct_bonk', 38)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    const g = 0.28 * vol;
    this.playTone(ctx, out, 'triangle', 195 * pitch, 58 * pitch, now, 0.14, g);
    this.playTone(ctx, out, 'square', 310 * pitch, 92 * pitch, now, 0.075, g * 0.45);
    if (crit) {
      this.playTone(ctx, out, 'sawtooth', 780 * pitch, 1240 * pitch, now, 0.09, g * 0.55);
      this.playNoise(ctx, out, now, 0.09, 'highpass', 1800, 3200, g * 0.45);
    }
  }

  private playEnemyTick(pitch = 1, vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    this.playTone(r.ctx, r.out, 'square', 220 * pitch, 95 * pitch, r.now, 0.055, 0.11 * vol);
  }

  private playEnemyDie(pitch = 1, vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    this.playTone(r.ctx, r.out, 'triangle', 260 * pitch, 70 * pitch, r.now, 0.11, 0.16 * vol);
    this.playNoise(r.ctx, r.out, r.now, 0.08, 'bandpass', 1200, 350, 0.12 * vol);
  }

  playSlash(pitch = 1, vol = 1): void {
    if (!this.canPlay('slash', 50)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.13, 'bandpass', 2400 * pitch, 560 * pitch, 0.24 * vol, 1.8);
    this.playTone(ctx, out, 'sine', 960 * pitch, 280 * pitch, now, 0.09, 0.09 * vol);
  }

  playFireball(pitch = 1, vol = 1): void {
    if (!this.canPlay('fire_cast', 55)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.18, 'lowpass', 1400 * pitch, 280, 0.24 * vol);
    this.playTone(ctx, out, 'sawtooth', 320 * pitch, 110 * pitch, now, 0.14, 0.12 * vol);
  }

  private playBoomerang(pitch = 1, vol = 1): void {
    if (!this.canPlay('boomerang', 65)) return;
    const r = this.readySfx();
    if (!r) return;
    this.playTone(r.ctx, r.out, 'triangle', 420 * pitch, 640 * pitch, r.now, 0.09, 0.13 * vol);
    this.playNoise(r.ctx, r.out, r.now, 0.11, 'bandpass', 900, 1700, 0.09 * vol, 2.5);
  }

  playLightning(pitch = 1, vol = 1): void {
    if (!this.canPlay('lightning', 55)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.18, 'highpass', 1600, 520, 0.24 * vol);
    this.playTone(ctx, out, 'sawtooth', 1400 * pitch, 180 * pitch, now, 0.13, 0.16 * vol);
  }

  private playAuraPulse(pitch = 1, vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    this.playTone(r.ctx, r.out, 'sine', 330 * pitch, 495 * pitch, r.now, 0.16, 0.12 * vol);
  }

  private playSlam(pitch = 1, vol = 1): void {
    if (!this.canPlay('slam', 70)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'sine', 130 * pitch, 34 * pitch, now, 0.28, 0.36 * vol);
    this.playNoise(ctx, out, now, 0.22, 'lowpass', 650, 120, 0.28 * vol);
  }

  playXpPickup(streak = 0, vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    const idx = Math.max(0, Math.min(PENTATONIC_FREQS.length - 1, Math.floor(streak)));
    const freq = PENTATONIC_FREQS[idx];
    this.playTone(r.ctx, r.out, 'triangle', freq, freq * 1.03, r.now, 0.11, 0.16 * vol);
    this.playTone(r.ctx, r.out, 'sine', freq * 2, freq * 2, r.now, 0.06, 0.05 * vol);
  }

  playSilver(vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'sine', 1174.66, 1174.66, now, 0.07, 0.15 * vol);
    this.playTone(ctx, out, 'sine', 1567.98, 1567.98, now + 0.055, 0.14, 0.16 * vol);
  }

  /** Bright crisp dual metallic gold coin clink (higher & richer than silver). */
  playGold(vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'triangle', 1318.51, 1340, now, 0.085, 0.16 * vol);
    this.playTone(ctx, out, 'sine', 2637.02, 2637.02, now, 0.07, 0.07 * vol);
    this.playTone(ctx, out, 'triangle', 1975.53, 2005, now + 0.05, 0.16, 0.18 * vol);
    this.playTone(ctx, out, 'sine', 3951.07, 3951.07, now + 0.05, 0.13, 0.065 * vol);
  }

  /** Brief warm microwave hum ramping into an iconic crisp bell DING!. */
  playMicrowaveCook(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    // Warm magnetron hum ramp
    this.playTone(ctx, out, 'sawtooth', 96, 128, now, 0.28, 0.09);
    this.playTone(ctx, out, 'triangle', 192, 256, now, 0.26, 0.07);
    this.playNoise(ctx, out, now, 0.27, 'bandpass', 220, 460, 0.09, 2.2);
    // Crisp microwave bell DING!
    const ding = now + 0.26;
    this.playTone(ctx, out, 'sine', 2093.0, 2093.0, ding, 0.62, 0.24);
    this.playTone(ctx, out, 'triangle', 2098.5, 2096.0, ding, 0.48, 0.1);
    this.playTone(ctx, out, 'sine', 4186.0, 4186.0, ding, 0.34, 0.09);
    this.playTone(ctx, out, 'sine', 6279.0, 6279.0, ding, 0.18, 0.045);
  }

  /** Upbeat cash-register ka-ching! chime. */
  playMerchantBuy(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    // Mechanical drawer latch snap ("ka-")
    this.playNoise(ctx, out, now, 0.045, 'highpass', 2400, 1200, 0.16, 1.5);
    this.playTone(ctx, out, 'square', 520, 740, now, 0.045, 0.07);
    // Bright bell chime ("-ching!")
    this.playTone(ctx, out, 'triangle', 1046.5, 1046.5, now + 0.045, 0.14, 0.13);
    this.playTone(ctx, out, 'sine', 1567.98, 1567.98, now + 0.085, 0.34, 0.2);
    this.playTone(ctx, out, 'sine', 2093.0, 2093.0, now + 0.085, 0.42, 0.14);
    this.playTone(ctx, out, 'sine', 3135.96, 3135.96, now + 0.09, 0.28, 0.07);
  }

  /** Deep resonant stone bass boom (low-poly vine-boom charm). */
  playMoaiSpeak(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'sine', 112, 34, now, 0.56, 0.38);
    this.playTone(ctx, out, 'triangle', 168, 46, now, 0.44, 0.22);
    this.playTone(ctx, out, 'sawtooth', 78, 29, now, 0.34, 0.11);
    this.playNoise(ctx, out, now, 0.19, 'lowpass', 420, 85, 0.24, 1.2);
  }

  /** Punchy descending banish zap. */
  playBanish(): void {
    if (!this.canPlay('draft_banish', 60)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'sawtooth', 780, 125, now, 0.22, 0.16);
    this.playTone(ctx, out, 'square', 520, 82, now + 0.015, 0.18, 0.09);
    this.playNoise(ctx, out, now, 0.16, 'bandpass', 2200, 320, 0.18, 2.0);
  }

  /** Light airy swoosh for skipping a draft card. */
  playSkip(): void {
    if (!this.canPlay('draft_skip', 60)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.16, 'bandpass', 580, 2600, 0.15, 1.6);
    this.playTone(ctx, out, 'sine', 380, 740, now, 0.13, 0.09);
  }

  /** Low double-buzz when insufficient Gold or denied action. */
  playDeny(): void {
    if (!this.canPlay('ui_deny', 120)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'square', 175, 152, now, 0.085, 0.13);
    this.playTone(ctx, out, 'sawtooth', 142, 118, now + 0.105, 0.12, 0.14);
  }

  playHeal(vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.playTone(ctx, out, 'sine', f, f * 1.02, now + i * 0.05, 0.22, 0.12 * vol);
    });
  }

  playJump(pitch = 1, vol = 1): void {
    if (!this.canPlay('jump', 45)) return;
    const r = this.readySfx();
    if (!r) return;
    this.playTone(r.ctx, r.out, 'triangle', 190 * pitch, 460 * pitch, r.now, 0.12, 0.17 * vol);
  }

  playBhop(chain = 1): void {
    if (!this.canPlay('jump', 45)) return;
    const r = this.readySfx();
    if (!r) return;
    const mult = Math.min(2.0, 1 + Math.max(0, chain - 1) * 0.11);
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'triangle', 260 * mult, 620 * mult, now, 0.13, 0.19);
    this.playTone(ctx, out, 'square', 520 * mult, 780 * mult, now + 0.02, 0.08, 0.06);
  }

  private playSlide(vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    this.playNoise(r.ctx, r.out, r.now, 0.14, 'bandpass', 620, 420, 0.12 * vol, 1.0);
  }

  playPotBreak(vol = 1): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.12, 'highpass', 1800, 900, 0.2 * vol);
    this.playTone(ctx, out, 'triangle', 1200, 620, now, 0.07, 0.13 * vol);
    this.playTone(ctx, out, 'triangle', 920, 480, now + 0.03, 0.08, 0.1 * vol);
  }

  playLevelUp(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    const seq = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    seq.forEach((f, i) => {
      this.playTone(ctx, out, 'square', f, f, now + i * 0.065, 0.18, 0.12);
      this.playTone(ctx, out, 'triangle', f * 0.5, f * 0.5, now + i * 0.065, 0.22, 0.12);
    });
  }

  playChestOpen(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    const seq = [440, 554.37, 659.25, 880, 1108.73, 1318.51];
    seq.forEach((f, i) => {
      this.playTone(ctx, out, 'triangle', f, f * 1.01, now + i * 0.055, 0.26, 0.15);
    });
  }

  playShrine(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'sine', 293.66, 293.66, now, 0.45, 0.18);
    this.playTone(ctx, out, 'triangle', 440, 440, now + 0.04, 0.42, 0.14);
    this.playTone(ctx, out, 'sine', 587.33, 880, now + 0.08, 0.36, 0.12);
  }

  playHurt(vol = 1): void {
    if (!this.canPlay('player_hurt', 90)) return;
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'sawtooth', 180, 55, now, 0.18, 0.24 * vol);
    this.playNoise(ctx, out, now, 0.12, 'lowpass', 900, 220, 0.2 * vol);
  }

  playBossWarning(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    [0, 0.36].forEach((offset) => {
      this.playTone(ctx, out, 'sawtooth', 110, 92.5, now + offset, 0.32, 0.2);
      this.playTone(ctx, out, 'sawtooth', 164.81, 138.59, now + offset, 0.32, 0.14);
      this.playTone(ctx, out, 'sine', 55, 42, now + offset, 0.34, 0.24);
    });
  }

  playStageClear(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    const melody = [
      { f: 523.25, t: 0, d: 0.14 },
      { f: 659.25, t: 0.13, d: 0.14 },
      { f: 783.99, t: 0.26, d: 0.14 },
      { f: 1046.5, t: 0.39, d: 0.32 },
      { f: 783.99, t: 0.56, d: 0.12 },
      { f: 1046.5, t: 0.68, d: 0.45 },
    ];
    for (const n of melody) {
      this.playTone(ctx, out, 'square', n.f, n.f, now + n.t, n.d, 0.11);
      this.playTone(ctx, out, 'triangle', n.f * 0.5, n.f * 0.5, now + n.t, n.d, 0.14);
    }
  }

  playGameOver(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    const notes = [392.0, 349.23, 329.63, 261.63];
    notes.forEach((f, i) => {
      this.playTone(ctx, out, 'sawtooth', f, f * 0.94, now + i * 0.2, 0.28, 0.13);
    });
  }

  playClick(): void {
    const r = this.readySfx();
    if (!r) return;
    this.playTone(r.ctx, r.out, 'triangle', 680, 920, r.now, 0.055, 0.14);
  }

  /** Quiet crisp tactile stone/wood hover tick, throttled >= 45ms on its own clock. */
  playHover(): void {
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastHoverMs < 45) return;
    const r = this.readySfx();
    if (!r) return;
    this.lastHoverMs = nowMs;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'triangle', 460, 290, now, 0.032, 0.052);
    this.playNoise(ctx, out, now, 0.022, 'bandpass', 1550, 920, 0.038, 2.1);
  }

  /** Crisp stone-latch slide chime when opening a menu drawer. */
  playPanelOpen(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.095, 'bandpass', 520, 1280, 0.085, 1.5);
    this.playTone(ctx, out, 'triangle', 440, 466.16, now + 0.018, 0.11, 0.085);
    this.playTone(ctx, out, 'sine', 659.25, 659.25, now + 0.045, 0.14, 0.075);
  }

  /** Soft lower close tick when dismissing a menu drawer. */
  playPanelClose(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.07, 'bandpass', 940, 360, 0.07, 1.4);
    this.playTone(ctx, out, 'triangle', 340, 205, now, 0.08, 0.085);
  }

  /** Bright metallic weapon/armor equip chime on hero select or emote. */
  playHeroSwitch(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playNoise(ctx, out, now, 0.045, 'highpass', 2200, 1300, 0.08, 1.6);
    this.playTone(ctx, out, 'triangle', 587.33, 610, now, 0.095, 0.12);
    this.playTone(ctx, out, 'sine', 880, 880, now + 0.032, 0.19, 0.13);
    this.playTone(ctx, out, 'sine', 1760, 1740, now + 0.032, 0.14, 0.055);
  }

  /** Heroic dungeon war-horn & anvil power chord when embarking on a run. */
  playStartRun(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    // Crisp blacksmith anvil strike
    this.playNoise(ctx, out, now, 0.06, 'highpass', 2500, 1150, 0.14, 1.8);
    this.playTone(ctx, out, 'triangle', 1174.66, 1170, now, 0.34, 0.13);
    this.playTone(ctx, out, 'sine', 1760, 1752, now, 0.28, 0.08);
    this.playTone(ctx, out, 'sine', 2349.32, 2340, now, 0.22, 0.055);
    // Warm deep D-power-chord war-horn swell
    this.playFilteredTone(ctx, out, 'sawtooth', 73.42, 72.5, now + 0.015, 0.78, 0.18, 380, 190, 0.06, 0.9);
    this.playFilteredTone(ctx, out, 'sawtooth', 146.83, 146.83, now + 0.02, 0.76, 0.14, 680, 340, 0.08, 0.9);
    this.playFilteredTone(ctx, out, 'sawtooth', 220.0, 220.0, now + 0.025, 0.74, 0.11, 860, 420, 0.09, 0.85);
    this.playFilteredTone(ctx, out, 'triangle', 293.66, 293.66, now + 0.04, 0.68, 0.11, 1100, 520, 0.09, 0.7);
  }

  private playReroll(): void {
    const r = this.readySfx();
    if (!r) return;
    const { ctx, out, now } = r;
    this.playTone(ctx, out, 'square', 440, 620, now, 0.05, 0.09);
    this.playTone(ctx, out, 'square', 580, 880, now + 0.045, 0.07, 0.1);
  }

  private clearMusicTimer(): void {
    if (this.musicTimer !== null && typeof window !== 'undefined') {
      window.clearInterval(this.musicTimer);
      this.musicTimer = null;
    }
  }

  /** Starts the gentle ~76 BPM atmospheric medieval-dungeon harp & warm pad menu loop. */
  startMenuMusic(): void {
    if (this.disposed) return;
    if (this.activeMusicMode === 'menu' && this.musicPlaying && this.musicTimer !== null) return;
    this.clearMusicTimer();
    this.activeMusicMode = 'menu';
    this.musicPlaying = true;
    this.musicStep = 0;
    const ctx = this.ensureContext();
    if (ctx) {
      this.applyMusicGain(0.05);
      this.nextNoteTime = ctx.currentTime + 0.08;
    }
    if (typeof window !== 'undefined') {
      this.musicTimer = window.setInterval(() => this.scheduleMusic(), 60);
    }
  }

  /** Starts the procedural 136 BPM upbeat chiptune/synthwave combat loop. */
  startMusic(): void {
    if (this.disposed) return;
    if (this.activeMusicMode === 'battle' && this.musicPlaying && this.musicTimer !== null) return;
    this.clearMusicTimer();
    this.activeMusicMode = 'battle';
    this.musicPlaying = true;
    this.musicStep = 0;
    const ctx = this.ensureContext();
    if (ctx) {
      this.applyMusicGain(0.04);
      this.nextNoteTime = ctx.currentTime + 0.08;
    }
    if (typeof window !== 'undefined') {
      this.musicTimer = window.setInterval(() => this.scheduleMusic(), 50);
    }
  }

  stopMusic(): void {
    this.musicPlaying = false;
    this.activeMusicMode = 'none';
    this.clearMusicTimer();
  }

  private scheduleMusic(): void {
    if (
      this.activeMusicMode === 'none' ||
      !this.musicPlaying ||
      this.muted ||
      this.musicVolume <= 0.001
    ) {
      return;
    }
    const ctx = this.ensureContext();
    if (!ctx || !this.musicGain || ctx.state !== 'running') return;

    if (this.activeMusicMode === 'menu') {
      this.scheduleMenuMusic(ctx, this.musicGain);
    } else {
      this.scheduleBattleMusic(ctx, this.musicGain);
    }
  }

  private scheduleMenuMusic(ctx: AudioContext, out: GainNode): void {
    const secondsPerBeat = 60 / 76;
    const stepDur = secondsPerBeat * 0.5; // gentle 8th-note harp pulse
    const lookahead = 0.24;

    if (this.nextNoteTime < ctx.currentTime - 0.15) {
      this.nextNoteTime = ctx.currentTime + 0.05;
    }

    while (this.nextNoteTime < ctx.currentTime + lookahead) {
      const idx = this.musicStep % MENU_HARP_HZ.length;
      const t = this.nextNoteTime;

      // Warm low medieval pad + soft bass harp root on each bar downbeat
      if (idx % 8 === 0) {
        const chordIdx = Math.floor(idx / 8) % MENU_PAD_CHORDS.length;
        const [root, fifth] = MENU_PAD_CHORDS[chordIdx];
        const barDur = stepDur * 8.4;
        this.playFilteredTone(ctx, out, 'sine', root, root, t, barDur, 0.26, 260, 180, 0.38, 0.7);
        this.playFilteredTone(ctx, out, 'triangle', fifth, fifth, t, barDur, 0.14, 340, 220, 0.45, 0.7);
        this.playFilteredTone(ctx, out, 'triangle', root * 2, root * 2, t, stepDur * 3.8, 0.16, 720, 280, 0.012, 0.9);
      }

      // Plucked D-minor pentatonic harp note
      const harp = MENU_HARP_HZ[idx];
      if (harp > 0) {
        const accent = idx % 4 === 0 ? 1.0 : 0.78;
        this.playFilteredTone(ctx, out, 'triangle', harp, harp * 0.998, t, stepDur * 2.1, 0.19 * accent, 1650, 420, 0.008, 1.0);
        this.playTone(ctx, out, 'sine', harp * 2, harp * 2, t, stepDur * 0.9, 0.055 * accent);
      }

      this.nextNoteTime += stepDur;
      this.musicStep = (this.musicStep + 1) % 1024;
    }
  }

  private scheduleBattleMusic(ctx: AudioContext, out: GainNode): void {
    const secondsPerBeat = 60 / 136;
    const stepDur = secondsPerBeat * 0.5; // 8th-note groove
    const lookahead = 0.16;

    if (this.nextNoteTime < ctx.currentTime - 0.15) {
      this.nextNoteTime = ctx.currentTime + 0.05;
    }

    while (this.nextNoteTime < ctx.currentTime + lookahead) {
      const idx = this.musicStep % MUSIC_BASS_HZ.length;
      const t = this.nextNoteTime;

      // Bassline
      const bass = MUSIC_BASS_HZ[idx];
      if (bass > 0) {
        this.playTone(ctx, out, 'sawtooth', bass, bass * 0.995, t, stepDur * 0.85, 0.24);
      }

      // Chip arpeggio
      const arp = MUSIC_ARP_HZ[idx];
      if (arp > 0) {
        this.playTone(ctx, out, 'square', arp, arp, t, stepDur * 0.42, 0.085);
      }

      // Kick on 0, 4, 8...
      if (idx % 4 === 0) {
        this.playTone(ctx, out, 'sine', 128, 38, t, 0.12, 0.34);
      }
      // Snare/clap on 4, 12...
      if (idx % 8 === 4) {
        this.playNoise(ctx, out, t, 0.09, 'bandpass', 1750, 900, 0.18, 1.2);
      }
      // Off-beat hi-hat
      if (idx % 2 === 1) {
        this.playNoise(ctx, out, t, 0.04, 'highpass', 6500, 7500, 0.07, 1.0);
      }

      this.nextNoteTime += stepDur;
      this.musicStep = (this.musicStep + 1) % 1024;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopMusic();
    this.detachUnlockListeners();
    if (this.ctx) {
      this.ctx.close().catch(() => {
        /* ignore */
      });
      this.ctx = null;
    }
    this.masterGain = null;
    this.sfxGain = null;
    this.musicGain = null;
    this.noiseBuffer = null;
  }
}
