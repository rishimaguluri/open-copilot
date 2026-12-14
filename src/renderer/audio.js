/* global OCHeuristics */
'use strict';

// Records one speaker's audio in short clips, cutting at a pause when it can,
// and hands each clip that contains speech to `onClip`.
class SpeakerCapture {
  constructor({ speaker, stream, chunkSeconds = 6, onClip, onLevel, onEnded }) {
    this.speaker = speaker;
    this.stream = stream;
    this.chunkMs = Math.max(2, chunkSeconds) * 1000;
    this.onClip = onClip;
    this.onLevel = onLevel || (() => {});
    this.onEnded = onEnded || (() => {});
    this.running = false;
    this.seq = 0;
  }

  start() {
    const tracks = this.stream.getAudioTracks();
    if (tracks.length === 0) throw new Error(`No audio track for ${this.speaker}.`);
    this.audioStream = new MediaStream(tracks);
    tracks[0].addEventListener('ended', () => { this.stop(); this.onEnded(); });

    this.ctx = new AudioContext();
    // A context made after an await can start suspended; analysers then read silence.
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    const source = this.ctx.createMediaStreamSource(this.audioStream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    source.connect(this.analyser);
    this.buf = new Float32Array(this.analyser.fftSize);

    this.mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    this.running = true;
    this._newClip();
    this.timer = setInterval(() => this._tick(), 100);
  }

  _newClip() {
    this.levels = [];
    this.clipStart = Date.now();
    const parts = [];
    const rec = new MediaRecorder(this.audioStream, { mimeType: this.mime });
    const startedAt = this.clipStart;
    const levels = this.levels;
    rec.ondataavailable = (e) => { if (e.data && e.data.size) parts.push(e.data); };
    rec.onstop = () => {
      if (!OCHeuristics.chunkHasSpeech(levels)) return;
      const blob = new Blob(parts, { type: this.mime });
      this.seq += 1;
      this.onClip({ blob, startedAt, seq: this.seq, speaker: this.speaker });
    };
    rec.start();
    this.recorder = rec;
  }

  _tick() {
    if (!this.running) return;
    this.analyser.getFloatTimeDomainData(this.buf);
    const level = OCHeuristics.rms(this.buf);
    this.levels.push(level);
    this.onLevel(level);
    const elapsed = Date.now() - this.clipStart;
    // Rotate at a quiet moment after the target length, or at most 3 s later.
    if (elapsed >= this.chunkMs && (level < 0.01 || elapsed >= this.chunkMs + 3000)) {
      this.recorder.stop();
      this._newClip();
    }
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
    try { this.recorder.stop(); } catch { /* already stopped */ }
    try { this.ctx.close(); } catch { /* ignore */ }
    this.onLevel(0);
  }
}

async function openMic(deviceId) {
  return navigator.mediaDevices.getUserMedia({
    audio: {
      deviceId: deviceId && deviceId !== 'default' ? { exact: deviceId } : undefined,
      echoCancellation: true,
      noiseSuppression: true,
    },
    video: false,
  });
}

/** "Their" audio: system loopback, or an input device such as BlackHole / VB-Cable. */
async function openTheirAudio(source) {
  if (!source || source === 'none') return null;
  if (source === 'system') {
    const stream = await navigator.mediaDevices.getDisplayMedia({ audio: true, video: true });
    stream.getVideoTracks().forEach((t) => t.stop());
    if (stream.getAudioTracks().length === 0) {
      throw new Error('This system did not share its audio. Pick a loopback input device (for example BlackHole on macOS) for "Their audio" in Settings.');
    }
    return stream;
  }
  return navigator.mediaDevices.getUserMedia({
    audio: { deviceId: { exact: source }, echoCancellation: false, noiseSuppression: false },
    video: false,
  });
}

async function listInputDevices() {
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices.filter((d) => d.kind === 'audioinput');
}

window.OCAudio = { SpeakerCapture, openMic, openTheirAudio, listInputDevices };
