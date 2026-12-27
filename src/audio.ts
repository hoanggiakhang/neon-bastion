import type { SkillType, UserSettings } from './types';

type OscillatorKind = OscillatorType;

export class AudioManager {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private soundEnabled = true;
  private hapticsEnabled = true;
  private lastPlayed: Record<string, number> = {};

  constructor(settings?: Pick<UserSettings, 'sound' | 'haptics'>) {
    if (settings) {
      this.soundEnabled = settings.sound;
      this.hapticsEnabled = settings.haptics;
    }
  }

  public updateSettings(settings: Pick<UserSettings, 'sound' | 'haptics'>): void {
    this.soundEnabled = settings.sound;
    this.hapticsEnabled = settings.haptics;
  }

  public setSoundEnabled(enabled: boolean): void {
    this.soundEnabled = enabled;
  }

  public setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }

  public unlock(): void {
    if (typeof window === 'undefined') return;
    const AudioCtx =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = 0.22;
        this.masterGain.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
    } catch {
      this.ctx = null;
      this.masterGain = null;
    }
  }

  private getContext(): { ctx: AudioContext; out: GainNode } | null {
    if (!this.soundEnabled || typeof window === 'undefined') return null;
    if (!this.ctx) this.unlock();
    if (!this.ctx || !this.masterGain || this.ctx.state !== 'running') return null;
    return { ctx: this.ctx, out: this.masterGain };
  }

  private canPlay(tag: string, minIntervalMs: number): boolean {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const prev = this.lastPlayed[tag] ?? -Infinity;
    if (now - prev < minIntervalMs) return false;
    this.lastPlayed[tag] = now;
    return true;
  }

  private tone(
    freqStart: number,
    freqEnd: number,
    duration: number,
    type: OscillatorKind,
    gainPeak: number,
    delay = 0,
  ): void {
    const handle = this.getContext();
    if (!handle) return;
    const { ctx, out } = handle;
    const start = ctx.currentTime + delay;
    const end = start + duration;

    try {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(30, freqStart), start);
      osc.frequency.exponentialRampToValueAtTime(Math.max(30, freqEnd), end);

      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(gainPeak, start + Math.min(0.012, duration * 0.25));
      gain.gain.exponentialRampToValueAtTime(0.0001, end);

      osc.connect(gain);
      gain.connect(out);
      osc.start(start);
      osc.stop(end + 0.01);
    } catch {
      // Ignore oscillator scheduling errors in restricted contexts.
    }
  }

  private noiseBurst(duration: number, gainPeak: number, filterFreq: number): void {
    const handle = this.getContext();
    if (!handle) return;
    const { ctx, out } = handle;

    try {
      const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
      const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < sampleCount; i += 1) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / sampleCount);
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(filterFreq, ctx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(120, ctx.currentTime + duration);

      const gain = ctx.createGain();
      gain.gain.setValueAtTime(gainPeak, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);

      source.connect(filter);
      filter.connect(gain);
      gain.connect(out);
      source.start();
    } catch {
      // Ignore noise errors.
    }
  }

  public playShoot(): void {
    if (!this.canPlay('shoot', 50)) return;
    this.tone(720 + Math.random() * 90, 260, 0.07, 'triangle', 0.22);
  }

  public playLaser(): void {
    if (!this.canPlay('laser', 130)) return;
    this.tone(920, 1280, 0.11, 'sawtooth', 0.09);
  }

  public playMissile(): void {
    if (!this.canPlay('missile', 95)) return;
    this.tone(240, 520, 0.14, 'sawtooth', 0.14);
    this.noiseBurst(0.11, 0.12, 900);
  }

  public playExplosion(): void {
    if (!this.canPlay('explosion', 75)) return;
    this.tone(160, 42, 0.2, 'triangle', 0.28);
    this.noiseBurst(0.18, 0.22, 650);
  }

  public playTesla(): void {
    if (!this.canPlay('tesla', 95)) return;
    this.tone(1100 + Math.random() * 250, 420, 0.08, 'square', 0.1);
    this.tone(1650, 620, 0.06, 'sawtooth', 0.07, 0.02);
  }

  public playCryo(): void {
    if (!this.canPlay('cryo', 110)) return;
    this.tone(1320, 760, 0.12, 'sine', 0.16);
    this.tone(1760, 1020, 0.1, 'triangle', 0.08, 0.02);
  }

  public playHit(): void {
    if (!this.canPlay('hit', 65)) return;
    this.tone(190, 95, 0.08, 'square', 0.18);
  }

  public playKill(): void {
    if (!this.canPlay('kill', 55)) return;
    this.tone(420 + Math.random() * 80, 820, 0.08, 'triangle', 0.16);
  }

  public playBossAlert(): void {
    if (!this.canPlay('boss', 600)) return;
    this.tone(220, 110, 0.28, 'sawtooth', 0.24, 0);
    this.tone(220, 110, 0.28, 'sawtooth', 0.24, 0.34);
    this.haptic([60, 40, 80]);
  }

  public playSkill(type: SkillType): void {
    if (!this.canPlay(`skill_${type}`, 150)) return;
    if (type === 'emp') {
      this.tone(680, 80, 0.42, 'sawtooth', 0.3);
      this.tone(1360, 180, 0.32, 'sine', 0.22, 0.04);
      this.noiseBurst(0.28, 0.18, 1400);
      this.haptic([35, 25, 55]);
    } else if (type === 'beam') {
      this.tone(360, 960, 0.28, 'sawtooth', 0.2);
      this.tone(720, 1440, 0.35, 'triangle', 0.18, 0.08);
      this.haptic(45);
    } else {
      this.tone(330, 660, 0.16, 'triangle', 0.22, 0);
      this.tone(495, 990, 0.18, 'triangle', 0.22, 0.09);
      this.tone(660, 1320, 0.24, 'sine', 0.24, 0.18);
      this.haptic([25, 20, 35]);
    }
  }

  public playUpgrade(): void {
    if (!this.canPlay('upgrade', 45)) return;
    this.tone(523, 659, 0.08, 'triangle', 0.2, 0);
    this.tone(659, 880, 0.1, 'triangle', 0.18, 0.055);
    this.haptic(12);
  }

  public playPerkSelect(): void {
    if (!this.canPlay('perk', 80)) return;
    this.tone(440, 554, 0.1, 'sine', 0.2, 0);
    this.tone(554, 659, 0.12, 'sine', 0.2, 0.07);
    this.tone(659, 880, 0.22, 'triangle', 0.24, 0.14);
    this.haptic(25);
  }

  public playGameOver(): void {
    if (!this.canPlay('gameover', 500)) return;
    this.tone(392, 294, 0.22, 'sawtooth', 0.22, 0);
    this.tone(294, 220, 0.25, 'sawtooth', 0.2, 0.2);
    this.tone(220, 110, 0.48, 'triangle', 0.26, 0.42);
    this.haptic([80, 50, 120]);
  }

  public haptic(pattern: number | number[] = 15): void {
    if (!this.hapticsEnabled) return;
    if (typeof navigator === 'undefined' || typeof navigator.vibrate !== 'function') return;
    try {
      navigator.vibrate(pattern);
    } catch {
      // Ignore vibration failures.
    }
  }
}
