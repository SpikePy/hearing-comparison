/**
 * Web Audio API engine for pure-tone hearing threshold measurement.
 * Supports stereo channel routing ("both", "left", "right") via StereoPannerNode
 * with ChannelMergerNode fallback, plus smooth dB-linear ramps and click-free envelopes.
 */
(function (global) {
  "use strict";

  const MIN_DB = -85; // Very quiet starting level (dBFS)
  const MAX_DB = -3;  // Safe ceiling below digital clipping (dBFS)

  function dbToGain(db) {
    return Math.pow(10, db / 20);
  }

  /**
   * Connect a mono source node (`gainNode`) to `ctx.destination` routed to
   * "both", "left", or "right" channel.
   */
  function connectToChannel(ctx, gainNode, channel) {
    const ch = channel === "left" || channel === "right" ? channel : "both";
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      const panVal = ch === "left" ? -1 : ch === "right" ? 1 : 0;
      panner.pan.setValueAtTime(panVal, ctx.currentTime);
      gainNode.connect(panner);
      panner.connect(ctx.destination);
      return panner;
    }

    // Fallback for browsers without StereoPannerNode
    const merger = ctx.createChannelMerger(2);
    if (ch === "left") {
      gainNode.connect(merger, 0, 0);
    } else if (ch === "right") {
      gainNode.connect(merger, 0, 1);
    } else {
      gainNode.connect(merger, 0, 0);
      gainNode.connect(merger, 0, 1);
    }
    merger.connect(ctx.destination);
    return merger;
  }

  class HearingAudioEngine {
    constructor() {
      this.ctx = null;
      this.osc = null;
      this.gainNode = null;
      this.rafId = null;
      this.isPlaying = false;
      this.startTime = 0;
      this.minDb = MIN_DB;
      this.maxDb = MAX_DB;
      this.rampDbPerSec = 6;
      this.currentDb = MIN_DB;
      this.onMaxReached = null;
      this.timers = [];
    }

    ensureContext() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) {
          throw new Error("Web Audio API wird von diesem Browser nicht unterstützt.");
        }
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === "suspended") {
        this.ctx.resume();
      }
      return this.ctx;
    }

    _scheduleTimeout(fn, ms) {
      const id = setTimeout(() => {
        this.timers = this.timers.filter((t) => t !== id);
        fn();
      }, ms);
      this.timers.push(id);
      return id;
    }

    _clearTimers() {
      this.timers.forEach((id) => clearTimeout(id));
      this.timers = [];
    }

    /**
     * Play a short 1000 Hz calibration tone on "both", "left", or "right".
     */
    playCalibrationTone(onEnd, channel) {
      this.stop();
      const ctx = this.ensureContext();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(1000, now);

      const targetGain = dbToGain(-30);
      gain.gain.setValueAtTime(0.00001, now);
      gain.gain.linearRampToValueAtTime(targetGain, now + 0.04);
      gain.gain.setValueAtTime(targetGain, now + 1.2);
      gain.gain.linearRampToValueAtTime(0.00001, now + 1.35);

      osc.connect(gain);
      connectToChannel(ctx, gain, channel || "both");
      osc.start(now);
      osc.stop(now + 1.4);

      this.osc = osc;
      this.gainNode = gain;
      this.isPlaying = true;

      this._scheduleTimeout(() => {
        this.isPlaying = false;
        this.osc = null;
        this.gainNode = null;
        if (typeof onEnd === "function") onEnd();
      }, 1420);
    }

    /**
     * Start a continuous calibration sine wave (default 1000 Hz) at `db` dBFS
     * so the user can smoothly adjust OS/DAC volume while listening.
     */
    startContinuousCalibration(db, frequencyHz, channel) {
      this.stop();
      const ctx = this.ensureContext();
      const now = ctx.currentTime;

      const clampedDb = Math.max(this.minDb, Math.min(this.maxDb, Number(db)));
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(frequencyHz || 1000, now);

      const targetGain = Math.max(0.00001, dbToGain(clampedDb));
      gain.gain.setValueAtTime(0.00001, now);
      gain.gain.linearRampToValueAtTime(targetGain, now + 0.04);

      osc.connect(gain);
      connectToChannel(ctx, gain, channel || "both");
      osc.start(now);

      this.osc = osc;
      this.gainNode = gain;
      this.currentDb = clampedDb;
      this.isPlaying = true;
    }

    /**
     * Smoothly adjust the level (in dBFS) of an active continuous calibration tone.
     */
    setCalibrationDb(db) {
      if (!this.isPlaying || !this.gainNode || !this.ctx) return;
      const clampedDb = Math.max(this.minDb, Math.min(this.maxDb, Number(db)));
      const targetGain = Math.max(0.00001, dbToGain(clampedDb));
      const now = this.ctx.currentTime;
      this.gainNode.gain.cancelScheduledValues(now);
      this.gainNode.gain.setTargetAtTime(targetGain, now, 0.025);
      this.currentDb = clampedDb;
    }

    /**
     * Smoothly adjust the frequency (in Hz) of an active continuous calibration tone.
     */
    setCalibrationFrequency(frequencyHz) {
      if (!this.isPlaying || !this.osc || !this.ctx) return;
      const clampedHz = Math.max(20, Math.min(20000, Number(frequencyHz) || 1000));
      const now = this.ctx.currentTime;
      this.osc.frequency.cancelScheduledValues(now);
      this.osc.frequency.setTargetAtTime(clampedHz, now, 0.015);
    }

    /**
     * Play a quick left-then-right stereo check so users verify headphone orientation.
     */
    playStereoCheck(onStep, onEnd) {
      this.stop();
      const ctx = this.ensureContext();

      const playBeep = (freq, ch, startOffset, dur) => {
        const now = ctx.currentTime + startOffset;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now);

        const targetGain = dbToGain(-28);
        gain.gain.setValueAtTime(0.00001, now);
        gain.gain.linearRampToValueAtTime(targetGain, now + 0.03);
        gain.gain.setValueAtTime(targetGain, now + dur - 0.04);
        gain.gain.linearRampToValueAtTime(0.00001, now + dur);

        osc.connect(gain);
        connectToChannel(ctx, gain, ch);
        osc.start(now);
        osc.stop(now + dur + 0.02);
      };

      if (typeof onStep === "function") onStep("left");
      playBeep(660, "left", 0, 0.75);

      this._scheduleTimeout(() => {
        if (typeof onStep === "function") onStep("right");
      }, 950);
      playBeep(880, "right", 0.95, 0.75);

      this._scheduleTimeout(() => {
        if (typeof onEnd === "function") onEnd();
      }, 1800);
    }

    /**
     * Play a 1-second preview tone at full volume (-0.5 dBFS) before the first trial
     * of a frequency so the listener knows exactly what pitch and ear to listen for.
     */
    playPreviewTone(frequencyHz, channel, onEnd) {
      this.stop();
      const ctx = this.ensureContext();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(frequencyHz, now);

      const targetGain = dbToGain(-0.5);
      gain.gain.setValueAtTime(0.00001, now);
      gain.gain.linearRampToValueAtTime(targetGain, now + 0.025);
      gain.gain.setValueAtTime(targetGain, now + 0.96);
      gain.gain.linearRampToValueAtTime(0.00001, now + 1.0);

      osc.connect(gain);
      connectToChannel(ctx, gain, channel || "both");
      osc.start(now);
      osc.stop(now + 1.02);

      this.osc = osc;
      this.gainNode = gain;
      this.isPlaying = true;

      this._scheduleTimeout(() => {
        this.isPlaying = false;
        this.osc = null;
        this.gainNode = null;
        if (typeof onEnd === "function") onEnd();
      }, 1050);
    }

    /**
     * Start a pure tone at `frequencyHz` ramping smoothly from MIN_DB to MAX_DB.
     * `channel` may be "both", "left", or "right".
     * Optional `onProgress(db)` is called on each animation frame with the live dBFS level.
     */
    startRamp(frequencyHz, rampDbPerSec, channel, onMaxReached, onProgress) {
      this.stop();
      const ctx = this.ensureContext();
      const now = ctx.currentTime;

      this.rampDbPerSec = rampDbPerSec || 6;
      this.onMaxReached = onMaxReached || null;
      this.currentDb = this.minDb;

      const totalDbRange = this.maxDb - this.minDb;
      const durationSec = totalDbRange / this.rampDbPerSec;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = "sine";
      osc.frequency.setValueAtTime(frequencyHz, now);

      const startGain = Math.max(0.00001, dbToGain(this.minDb));
      const endGain = dbToGain(this.maxDb);

      // Gentle 20ms anti-click fade-in, then exponential gain ramp (= linear dB ramp!)
      gain.gain.setValueAtTime(0.00001, now);
      gain.gain.linearRampToValueAtTime(startGain, now + 0.02);
      gain.gain.exponentialRampToValueAtTime(endGain, now + 0.02 + durationSec);

      osc.connect(gain);
      connectToChannel(ctx, gain, channel || "both");
      osc.start(now);

      this.osc = osc;
      this.gainNode = gain;
      this.startTime = now + 0.02;
      this.isPlaying = true;

      if (typeof onProgress === "function") onProgress(this.minDb);

      const tick = () => {
        if (!this.isPlaying || !this.ctx) return;
        const elapsed = Math.max(0, this.ctx.currentTime - this.startTime);
        const db = this.minDb + elapsed * this.rampDbPerSec;
        if (db >= this.maxDb) {
          this.currentDb = this.maxDb;
          if (typeof onProgress === "function") onProgress(this.maxDb);
          const cb = this.onMaxReached;
          this.stop();
          if (typeof cb === "function") cb(this.maxDb);
          return;
        }
        this.currentDb = db;
        if (typeof onProgress === "function") onProgress(db);
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
    }

    /**
     * Returns the exact current dB level at the moment the user clicks, and stops the tone smoothly.
     */
    captureAndStop() {
      if (!this.isPlaying || !this.ctx) return null;
      const elapsed = Math.max(0, this.ctx.currentTime - this.startTime);
      const exactDb = Math.min(this.maxDb, Math.max(this.minDb, this.minDb + elapsed * this.rampDbPerSec));
      this.stop();
      return Math.round(exactDb * 10) / 10;
    }

    /**
     * Smoothly stop any active tone to avoid speaker pops.
     */
    stop() {
      this._clearTimers();
      if (this.rafId) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
      this.onMaxReached = null;

      if (this.osc && this.gainNode && this.ctx) {
        const osc = this.osc;
        const gain = this.gainNode;
        const now = this.ctx.currentTime;
        try {
          gain.gain.cancelScheduledValues(now);
          const currentVal = Math.max(0.00001, gain.gain.value);
          gain.gain.setValueAtTime(currentVal, now);
          gain.gain.linearRampToValueAtTime(0.00001, now + 0.03);
          osc.stop(now + 0.035);
        } catch (_) {
          // Oscillator may already be stopped
        }
      }

      this.osc = null;
      this.gainNode = null;
      this.isPlaying = false;
    }
  }

  global.HearingAudio = {
    HearingAudioEngine,
    MIN_DB,
    MAX_DB,
    dbToGain
  };
})(window);
