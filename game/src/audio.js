// Aurora Runway — every sound is synthesized with WebAudio at runtime.
// No audio files, no network: an engine hum that follows the throttle, wind
// that follows the airspeed, and little musical cues for rings and landings.

export class FlightAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.engineOsc = null;
    this.engineGain = null;
    this.windGain = null;
    this.windFilter = null;
  }

  // Browsers only allow audio after a gesture, so the context is created
  // lazily on takeoff (or the first keypress) rather than at page load.
  ensure() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    // Engine: two detuned saws through a lowpass, gain tied to throttle.
    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0;
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = "lowpass";
    engineFilter.frequency.value = 420;
    this.engineOsc = ctx.createOscillator();
    this.engineOsc.type = "sawtooth";
    this.engineOsc.frequency.value = 62;
    const sub = ctx.createOscillator();
    sub.type = "triangle";
    sub.frequency.value = 31;
    const subGain = ctx.createGain();
    subGain.gain.value = 0.7;
    this.engineOsc.connect(engineFilter);
    sub.connect(subGain).connect(engineFilter);
    engineFilter.connect(this.engineGain).connect(ctx.destination);
    this.engineOsc.start();
    sub.start();
    this.subOsc = sub;

    // Wind: looped filtered noise, gain and brightness tied to airspeed.
    const len = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = last * 0.72 + white * 0.28; // soften into a whoosh
      data[i] = last * 1.6;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = "bandpass";
    this.windFilter.frequency.value = 640;
    this.windFilter.Q.value = 0.55;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    noise.connect(this.windFilter).connect(this.windGain).connect(ctx.destination);
    noise.start();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) {
      const t = this.ctx.currentTime;
      if (muted) {
        this.engineGain.gain.setTargetAtTime(0, t, 0.08);
        this.windGain.gain.setTargetAtTime(0, t, 0.08);
      }
    }
  }

  // Called every frame while flying; cheap parameter ramps only.
  update(throttle, speedKnots, flying) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const engineLevel = flying ? 0.018 + throttle * 0.05 : 0;
    this.engineGain.gain.setTargetAtTime(engineLevel, t, 0.12);
    this.engineOsc.frequency.setTargetAtTime(52 + throttle * 74, t, 0.1);
    this.subOsc.frequency.setTargetAtTime(26 + throttle * 37, t, 0.1);
    const windLevel = flying ? Math.min(0.09, Math.max(0, (speedKnots - 55) / 2200)) : 0;
    this.windGain.gain.setTargetAtTime(windLevel, t, 0.25);
    this.windFilter.frequency.setTargetAtTime(420 + speedKnots * 3.4, t, 0.25);
  }

  tone(freq, startIn, dur, type = "sine", peak = 0.16) {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime + startIn;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t0);
    gain.gain.setValueAtTime(0, t0);
    gain.gain.linearRampToValueAtTime(peak, t0 + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + dur + 0.05);
  }

  // Ring chime climbs a pentatonic ladder with the combo streak.
  ring(streak) {
    const ladder = [523.25, 587.33, 659.25, 783.99, 880, 1046.5, 1174.7, 1318.5];
    const note = ladder[Math.min(streak, ladder.length - 1)];
    this.tone(note, 0, 0.55, "sine", 0.2);
    this.tone(note * 2, 0.02, 0.3, "triangle", 0.07);
  }

  parcel() {
    this.tone(987.77, 0, 0.22, "triangle", 0.14);
    this.tone(1318.5, 0.09, 0.34, "triangle", 0.14);
  }

  warning() {
    this.tone(880, 0, 0.14, "square", 0.045);
    this.tone(880, 0.19, 0.14, "square", 0.045);
  }

  gear() {
    this.tone(196, 0, 0.18, "triangle", 0.12);
    this.tone(147, 0.14, 0.24, "triangle", 0.12);
  }

  touchdown(grade) {
    const base = grade === "S" || grade === "A" ? 659.25 : 523.25;
    [0, 4, 7, 12].forEach((semi, i) => {
      this.tone(base * Math.pow(2, semi / 12), i * 0.13, 0.7, "triangle", 0.15);
    });
  }

  crash() {
    if (!this.ctx || this.muted) return;
    const ctx = this.ctx;
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sawtooth";
    osc.frequency.setValueAtTime(220, t0);
    osc.frequency.exponentialRampToValueAtTime(38, t0 + 0.8);
    gain.gain.setValueAtTime(0.22, t0);
    gain.gain.exponentialRampToValueAtTime(0.0008, t0 + 0.9);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t0);
    osc.stop(t0 + 1);
  }
}
