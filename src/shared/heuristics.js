// Small pure helpers shared by the renderer (loaded as a plain <script>) and the tests (require()).
(function (root) {
  'use strict';

  const QUESTION_STARTS = [
    'who', 'what', 'when', 'where', 'why', 'how', 'which',
    'can you', 'could you', 'would you', 'will you', 'do you', 'did you', 'are you', 'have you', 'is there', 'is it',
    'tell me', 'walk me through', 'talk me through', 'explain', 'describe', 'give me an example',
  ];

  /** True when a transcript line reads like a question someone asked. */
  function looksLikeQuestion(text) {
    if (!text) return false;
    const t = String(text).trim().toLowerCase();
    if (t.length < 6) return false;
    if (/\?\s*$/.test(t)) return true;
    return QUESTION_STARTS.some((s) => t.startsWith(s + ' ') || t.includes('. ' + s + ' ') || t.includes(', ' + s + ' '));
  }

  /** Root-mean-square of a block of samples in [-1, 1]. */
  function rms(samples) {
    if (!samples || samples.length === 0) return 0;
    let sum = 0;
    for (let i = 0; i < samples.length; i++) sum += samples[i] * samples[i];
    return Math.sqrt(sum / samples.length);
  }

  /**
   * Decide whether an audio chunk is worth transcribing. `levels` is the list of
   * RMS readings taken while the chunk recorded. Speech gives a few loud readings,
   * silence and room noise do not.
   */
  function chunkHasSpeech(levels, threshold = 0.015, minLoudFraction = 0.08) {
    if (!levels || levels.length === 0) return false;
    const loud = levels.filter((l) => l >= threshold).length;
    return loud / levels.length >= minLoudFraction;
  }

  // Whisper-style models invent these on silence or noise. Drop them.
  const HALLUCINATIONS = new Set([
    'you', 'thank you.', 'thanks for watching!', 'thank you for watching.', 'bye.', '.', 'you.',
    'thanks for watching.', 'subtitles by the amara.org community',
  ]);

  function cleanTranscript(text) {
    const t = String(text || '').replace(/\s+/g, ' ').trim();
    if (!t) return '';
    if (HALLUCINATIONS.has(t.toLowerCase())) return '';
    return t;
  }

  /** Keep the newest part of a transcript under `maxChars`, cutting at a line break. */
  function tailTranscript(lines, maxChars = 12000) {
    const out = [];
    let total = 0;
    for (let i = lines.length - 1; i >= 0; i--) {
      const line = lines[i];
      if (total + line.length + 1 > maxChars) break;
      out.unshift(line);
      total += line.length + 1;
    }
    return out.join('\n');
  }

  const api = { looksLikeQuestion, rms, chunkHasSpeech, cleanTranscript, tailTranscript };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.OCHeuristics = api;
})(typeof self !== 'undefined' ? self : this);
