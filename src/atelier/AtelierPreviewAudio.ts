import type { PortalId } from '../types/world';

/**
 * Gentle, non-fatiguing Cloud Atelier Audio Preview (Round 1):
 * - Quiet ambient breeze when idle (zero loud loops!)
 * - Soft 4-second musical signature motif fades in cleanly 120ms after hovering/approaching a portal,
 *   and fades out smoothly in 500ms when leaving.
 * (Will seamlessly swap to full offline sampled Rhodes/Piano/Guitar/Strings engine in Round 4!)
 */
export class AtelierPreviewAudio {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private motifGain: GainNode | null = null;
  private windGain: GainNode | null = null;
  private muted = false;
  private activePortal: PortalId | null = null;
  private previewTimer: number | null = null;
  private loopTimer: number | null = null;

  public unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.72;
    this.masterGain.connect(this.ctx.destination);

    this.motifGain = this.ctx.createGain();
    this.motifGain.gain.value = 0.0001;
    this.motifGain.connect(this.masterGain);

    this.startSoftHighAltitudeBreeze();
  }

  public setMuted(m: boolean) {
    this.muted = m;
    if (this.ctx && this.masterGain) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(m ? 0.0001 : 0.72, now, 0.08);
    }
  }

  public previewPortal(id: PortalId | null) {
    if (id === this.activePortal) return;
    this.activePortal = id;

    if (this.previewTimer !== null) {
      window.clearTimeout(this.previewTimer);
      this.previewTimer = null;
    }
    if (this.loopTimer !== null) {
      window.clearInterval(this.loopTimer);
      this.loopTimer = null;
    }

    if (!this.ctx || !this.motifGain) return;
    const now = this.ctx.currentTime;

    if (!id) {
      // Smooth 500ms fade out back to quiet cloud breeze
      this.motifGain.gain.cancelScheduledValues(now);
      this.motifGain.gain.setTargetAtTime(0.0001, now, 0.16);
      return;
    }

    // 120ms anti-accidental-sweep debounce before fading in the 4-second portal signature motif
    this.previewTimer = window.setTimeout(() => {
      if (!this.ctx || !this.motifGain || this.activePortal !== id) return;
      const t = this.ctx.currentTime;
      this.motifGain.gain.cancelScheduledValues(t);
      this.motifGain.gain.setTargetAtTime(0.85, t, 0.12);

      this.playPortalSignature(id);
      this.loopTimer = window.setInterval(() => {
        if (this.activePortal === id) {
          this.playPortalSignature(id);
        }
      }, 4200);
    }, 120);
  }

  /** Warm breathy cloud-sea air + subtle opening electric-piano hush */
  private startSoftHighAltitudeBreeze() {
    if (!this.ctx || !this.masterGain) return;
    const len = this.ctx.sampleRate * 3;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.025 * white) / 1.025;
      data[i] = last * 2.2;
    }
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;

    const bpf = this.ctx.createBiquadFilter();
    bpf.type = 'bandpass';
    bpf.frequency.value = 340;
    bpf.Q.value = 0.9;

    this.windGain = this.ctx.createGain();
    this.windGain.gain.value = 0.065;

    src.connect(bpf);
    bpf.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    src.start();
  }

  /** Plays a warm 4-second signature phrase tailored to each portal's musical identity */
  private playPortalSignature(id: PortalId) {
    if (!this.ctx || !this.motifGain || this.ctx.state !== 'running') return;
    const t0 = this.ctx.currentTime + 0.04;

    if (id === 'right_map1') {
      // Nujabes / Rhodes Maj9 Jazz-Hop motif (Map 1: Drizzle Stone Orchard Corridor!)
      // Warm Cm9 / Fm9 -> Abmaj7 / G7 feel in G major (Cmaj9 -> Bm7 -> Em9)
      this.playRhodesChord(t0, [261.63, 329.63, 392.0, 493.88, 587.33], 1.75, 0.08);
      this.playRhodesChord(t0 + 1.9, [246.94, 293.66, 369.99, 440.0, 587.33], 1.9, 0.075);
      // Soulful gentle guitar/rhodes melody notes + soft chillhop rim/kick hint
      const notes: Array<[number, number, number]> = [
        [0.35, 659.25, 0.55],
        [0.92, 587.33, 0.45],
        [1.38, 493.88, 0.6],
        [2.25, 587.33, 0.55],
        [2.85, 739.99, 0.85],
        [3.42, 659.25, 0.7],
      ];
      for (const [dt, f, dur] of notes) {
        this.playWarmPluck(t0 + dt, f, dur, 0.09);
      }
      this.playSoftKick(t0);
      this.playSoftRim(t0 + 0.68);
      this.playSoftKick(t0 + 1.36);
      this.playSoftRim(t0 + 2.04);
      this.playSoftKick(t0 + 2.72);
      this.playSoftRim(t0 + 3.4);
    } else if (id === 'center_tbd') {
      // DJ Okawari crisp piano Royal Road IV-V-iii-vi hint (Cmaj7 -> D -> Bm7 -> Em7)
      const seq: Array<[number, number, number]> = [
        [0.0, 523.25, 0.5],
        [0.32, 659.25, 0.5],
        [0.64, 783.99, 0.6],
        [1.05, 587.33, 0.5],
        [1.37, 739.99, 0.55],
        [1.72, 880.0, 0.65],
        [2.2, 783.99, 0.55],
        [2.58, 659.25, 0.65],
        [3.05, 587.33, 0.95],
      ];
      this.playRhodesChord(t0, [261.63, 392.0, 493.88], 1.1, 0.065);
      this.playRhodesChord(t0 + 1.1, [293.66, 440.0, 587.33], 1.1, 0.065);
      this.playRhodesChord(t0 + 2.2, [246.94, 392.0, 493.88], 1.7, 0.065);
      for (const [dt, f, dur] of seq) {
        this.playCrispPiano(t0 + dt, f, dur, 0.085);
      }
    } else {
      // Left Portal: Ethereal misty bamboo flute & pentatonic water bell hint
      this.playRhodesChord(t0, [220.0, 329.63, 493.88], 3.4, 0.055);
      const flute: Array<[number, number, number]> = [
        [0.2, 659.25, 0.95],
        [1.25, 783.99, 0.7],
        [2.05, 587.33, 1.1],
        [3.15, 659.25, 0.9],
      ];
      for (const [dt, f, dur] of flute) {
        this.playAiryFlute(t0 + dt, f, dur, 0.075);
      }
    }
  }

  private playRhodesChord(time: number, freqs: number[], dur: number, vol: number) {
    if (!this.ctx || !this.motifGain) return;
    for (let i = 0; i < freqs.length; i++) {
      const t = time + i * 0.025;
      const osc = this.ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqs[i], t);

      const over = this.ctx.createOscillator();
      over.type = 'triangle';
      over.frequency.setValueAtTime(freqs[i] * 2, t);
      const overG = this.ctx.createGain();
      overG.gain.setValueAtTime(0.14, t);
      overG.gain.exponentialRampToValueAtTime(0.001, t + 0.35);

      const env = this.ctx.createGain();
      env.gain.setValueAtTime(0.0001, t);
      env.gain.linearRampToValueAtTime(vol / Math.sqrt(freqs.length), t + 0.03);
      env.gain.exponentialRampToValueAtTime(0.0001, t + dur);

      osc.connect(env);
      over.connect(overG);
      overG.connect(env);
      env.connect(this.motifGain);
      osc.start(t);
      over.start(t);
      osc.stop(t + dur + 0.05);
      over.stop(t + dur + 0.05);
    }
  }

  private playWarmPluck(time: number, freq: number, dur: number, vol: number) {
    if (!this.ctx || !this.motifGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    const lpf = this.ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(2200, time);
    lpf.frequency.exponentialRampToValueAtTime(620, time + dur);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(vol, time + 0.015);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(lpf);
    lpf.connect(env);
    env.connect(this.motifGain);
    osc.start(time);
    osc.stop(time + dur + 0.04);
  }

  private playCrispPiano(time: number, freq: number, dur: number, vol: number) {
    if (!this.ctx || !this.motifGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    const harm = this.ctx.createOscillator();
    harm.type = 'sine';
    harm.frequency.setValueAtTime(freq * 3, time);
    const hg = this.ctx.createGain();
    hg.gain.setValueAtTime(0.12, time);
    hg.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(vol, time + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(env);
    harm.connect(hg);
    hg.connect(env);
    env.connect(this.motifGain);
    osc.start(time);
    harm.start(time);
    osc.stop(time + dur + 0.05);
    harm.stop(time + dur + 0.05);
  }

  private playAiryFlute(time: number, freq: number, dur: number, vol: number) {
    if (!this.ctx || !this.motifGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq * 0.992, time);
    osc.frequency.exponentialRampToValueAtTime(freq, time + 0.09);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.0001, time);
    env.gain.linearRampToValueAtTime(vol, time + 0.14);
    env.gain.exponentialRampToValueAtTime(0.0001, time + dur);
    osc.connect(env);
    env.connect(this.motifGain);
    osc.start(time);
    osc.stop(time + dur + 0.05);
  }

  private playSoftKick(time: number) {
    if (!this.ctx || !this.motifGain) return;
    const osc = this.ctx.createOscillator();
    osc.frequency.setValueAtTime(118, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.13);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.14, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.18);
    osc.connect(env);
    env.connect(this.motifGain);
    osc.start(time);
    osc.stop(time + 0.2);
  }

  private playSoftRim(time: number) {
    if (!this.ctx || !this.motifGain) return;
    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(840, time);
    osc.frequency.exponentialRampToValueAtTime(320, time + 0.045);
    const env = this.ctx.createGain();
    env.gain.setValueAtTime(0.055, time);
    env.gain.exponentialRampToValueAtTime(0.0001, time + 0.06);
    osc.connect(env);
    env.connect(this.motifGain);
    osc.start(time);
    osc.stop(time + 0.08);
  }

  public dispose() {
    if (this.previewTimer !== null) window.clearTimeout(this.previewTimer);
    if (this.loopTimer !== null) window.clearInterval(this.loopTimer);
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
