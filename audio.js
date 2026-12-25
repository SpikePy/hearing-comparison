/**
 * Web Audio API engine for pure-tone hearing threshold measurement.
 * Produces smooth dB-linear loudness ramps with click-free attack/release envelopes.
 */
(function (global) {
  "use strict";

  const MIN_DB = -75; // Very quiet starting level (dBFS)
  const MAX_DB = -3;  // Safe ceiling below digital clipping (dBFS)

  function dbToGain(db) {
    return Math.pow(10, db / 20);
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
      this.calibrationTimeout = null;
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

    /**
     * Play a short 1000 Hz calibration tone at a comfortable moderate level (-30 dBFS).
     */
    playCalibrationTone(onEnd) {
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
      gain.gain.setValueAtTime(targetGain, now + 1.4);
      gain.gain.linearRampToValueAtTime(0.00001, now + 1.55);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 1.6);

      this.osc = osc;
      this.gainNode = gain;
      this.isPlaying = true;

      this.calibrationTimeout = setTimeout(() => {
        this.isPlaying = false;
        this.osc = null;
        this.gainNode = null;
        if (typeof onEnd === "function") onEnd();
      }, 1620);
    }

    /**
     * Start a pure tone at `frequencyHz` ramping smoothly from MIN_DB to MAX_DB.
     */
    startRamp(frequencyHz, rampDbPerSec, onMaxReached) {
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
      gain.connect(ctx.destination);
      osc.start(now);

      this.osc = osc;
      this.gainNode = gain;
      this.startTime = now + 0.02;
      this.isPlaying = true;

      const tick = () => {
        if (!this.isPlaying || !this.ctx) return;
        const elapsed = Math.max(0, this.ctx.currentTime - this.startTime);
        const db = this.minDb + elapsed * this.rampDbPerSec;
        if (db >= this.maxDb) {
          this.currentDb = this.maxDb;
          const cb = this.onMaxReached;
          this.stop();
          if (typeof cb === "function") cb(this.maxDb);
          return;
        }
        this.currentDb = db;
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
      if (this.calibrationTimeout) {
        clearTimeout(this.calibrationTimeout);
        this.calibrationTimeout = null;
      }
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
