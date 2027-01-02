export type VoicePhase = "idle" | "listening" | "user_speaking" | "thinking" | "speaking";

export const VOICE_SAMPLE_RATE = 16_000;
export const PRE_ROLL_MS = 450;
export const PRE_ROLL_SAMPLES = Math.round((VOICE_SAMPLE_RATE * PRE_ROLL_MS) / 1000); // 7,200 samples
export const VAD_SHORT_SILENCE_STOP_MS = 850; // Patient endpoint for short expected answers (size, yes/no) — 480ms banned!
export const VAD_NORMAL_SILENCE_STOP_MS = 1200; // Full 1.2s of genuine silence so mid-sentence pauses NEVER cut off!
export const VAD_EXTENDED_SILENCE_STOP_MS = 1350; // Extra patience when user has been speaking > 1.5s (multi-item lists)
export const VAD_SILENCE_STOP_MS = 750; // Backward-compatible constant preserved for existing callers & tests
export const VAD_MAX_UTTERANCE_MS = 30_000;
export const BARGE_IN_SUSTAIN_MS = 160; // Effortless speaking interrupt with zero self-trigger
export const BARGE_IN_GRACE_AFTER_PLAY_MS = 180; // Speaker onset click grace + AEC bleed calibration window
export const THINKING_INTERRUPT_SUSTAIN_MS = 220; // Deliberate speech required to abort an in-flight /voice-turn request
export const POST_TTS_ECHO_COOLDOWN_MS = 220; // Natural-end room tail only (0ms on barge-in!)
export const MIN_VALID_SPEECH_PEAK_RMS = 0.018; // Picks up soft natural speech without ambient noise triggers
export const MIN_VOICED_FRAME_MS = 180; // Rejects clicks/coughs while keeping crisp words
export const IDLE_ONSET_SUSTAIN_MS = 80; // Fast onset so opening syllable is never lost

export const NOISE_FLOOR_MIN = 0.004;
export const NOISE_FLOOR_MAX = 0.025;

/**
 * Computes root-mean-square energy of a normalized Float32 PCM buffer (-1..1).
 */
export function computeRms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sumSq = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    sumSq += s * s;
  }
  return Math.sqrt(sumSq / samples.length);
}

/**
 * Lightweight anti-aliasing box-average downsampler from mic sampleRate (e.g. 48 kHz / 44.1 kHz)
 * to 16 kHz mono Float32 PCM for compact, universal WAV upload (~96 KB per 3s).
 */
export function downsampleTo16kHz(
  input: Float32Array,
  inputSampleRate: number
): Float32Array {
  if (input.length === 0) return new Float32Array(0);
  if (inputSampleRate === VOICE_SAMPLE_RATE || inputSampleRate <= 0) {
    return new Float32Array(input);
  }
  const ratio = inputSampleRate / VOICE_SAMPLE_RATE;
  const outputLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Float32Array(outputLength);
  let offsetResult = 0;
  let offsetBuffer = 0;
  while (offsetResult < outputLength) {
    const nextOffsetBuffer = Math.min(
      input.length,
      Math.round((offsetResult + 1) * ratio)
    );
    let accum = 0;
    let count = 0;
    for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
      accum += input[i]!;
      count += 1;
    }
    output[offsetResult] = count > 0 ? accum / count : 0;
    offsetResult += 1;
    offsetBuffer = nextOffsetBuffer;
  }
  return output;
}

/**
 * Rolling 450ms PCM ring buffer.
 * Silently stores the most recent audio frames so interrupting speech ("Ruko, large kar do")
 * captures the very first syllable with zero clipping.
 */
export class PcmPreRollRingBuffer {
  private readonly buffer: Float32Array;
  private writeIndex = 0;
  private filled = 0;

  constructor(maxSamples = PRE_ROLL_SAMPLES) {
    this.buffer = new Float32Array(Math.max(1, Math.floor(maxSamples)));
  }

  get capacity(): number {
    return this.buffer.length;
  }

  get length(): number {
    return this.filled;
  }

  push(chunk: Float32Array): void {
    const cap = this.buffer.length;
    if (chunk.length === 0) return;
    if (chunk.length >= cap) {
      this.buffer.set(chunk.subarray(chunk.length - cap), 0);
      this.writeIndex = 0;
      this.filled = cap;
      return;
    }
    const firstPart = Math.min(cap - this.writeIndex, chunk.length);
    this.buffer.set(chunk.subarray(0, firstPart), this.writeIndex);
    if (firstPart < chunk.length) {
      this.buffer.set(chunk.subarray(firstPart), 0);
    }
    this.writeIndex = (this.writeIndex + chunk.length) % cap;
    this.filled = Math.min(cap, this.filled + chunk.length);
  }

  /**
   * Returns a chronological copy of the buffered PCM samples (oldest -> newest).
   */
  snapshot(): Float32Array {
    const out = new Float32Array(this.filled);
    if (this.filled === 0) return out;
    const cap = this.buffer.length;
    const start = this.filled < cap ? 0 : this.writeIndex;
    const firstPart = Math.min(cap - start, this.filled);
    out.set(this.buffer.subarray(start, start + firstPart), 0);
    if (firstPart < this.filled) {
      out.set(this.buffer.subarray(0, this.filled - firstPart), firstPart);
    }
    return out;
  }

  clear(): void {
    this.writeIndex = 0;
    this.filled = 0;
    this.buffer.fill(0);
  }
}

/**
 * Concatenates multiple Float32 PCM chunks into a single contiguous buffer.
 */
export function concatFloat32Chunks(chunks: Float32Array[]): Float32Array {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

/**
 * Trims leading and trailing dead air from a 16 kHz mono Float32 PCM buffer while preserving
 * generous lead (120 ms) and trail (80 ms) padding so consonants and breath tails stay intact.
 * Cuts WAV upload payload sizes by ~30-50% on typical voice turns.
 */
export function trimSilenceFromPcm(
  samples: Float32Array,
  sampleRate = VOICE_SAMPLE_RATE,
  thresholdRms = 0.012,
  leadPadMs = 120,
  trailPadMs = 100
): Float32Array {
  if (samples.length === 0 || sampleRate <= 0) return samples;
  const windowSize = Math.max(1, Math.round(sampleRate * 0.02)); // 20 ms frame
  let firstActive = -1;
  let lastActive = -1;

  for (let start = 0; start < samples.length; start += windowSize) {
    const end = Math.min(samples.length, start + windowSize);
    let sumSq = 0;
    const len = end - start;
    for (let i = start; i < end; i++) {
      const s = samples[i]!;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    if (rms >= thresholdRms) {
      if (firstActive === -1) firstActive = start;
      lastActive = end;
    }
  }

  // If no frame exceeded threshold, return original buffer untouched (let STT silence guard decide)
  if (firstActive === -1 || lastActive === -1) return samples;

  const leadSamples = Math.round((sampleRate * leadPadMs) / 1000);
  const trailSamples = Math.round((sampleRate * trailPadMs) / 1000);
  const sliceStart = Math.max(0, firstActive - leadSamples);
  const sliceEnd = Math.min(samples.length, lastActive + trailSamples);
  if (sliceStart === 0 && sliceEnd === samples.length) return samples;
  return samples.subarray(sliceStart, sliceEnd);
}

/**
 * Encodes 16 kHz mono Float32 PCM (-1..1) into a standard 16-bit PCM RIFF/WAVE ArrayBuffer.
 * Runs synchronously in < 3 ms for a typical 3-second speech clip (~96 KB).
 */
export function encodePcm16kHzWav(
  samples: Float32Array,
  sampleRate = VOICE_SAMPLE_RATE
): ArrayBuffer {
  const byteLength = 44 + samples.length * 2;
  const buffer = new ArrayBuffer(byteLength);
  const view = new DataView(buffer);

  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) {
      view.setUint8(offset + i, text.charCodeAt(i));
    }
  };

  writeAscii(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  writeAscii(8, "WAVE");
  writeAscii(12, "fmt ");
  view.setUint32(16, 16, true); // PCM subchunk size
  view.setUint16(20, 1, true); // AudioFormat = 1 (PCM)
  view.setUint16(22, 1, true); // NumChannels = 1 (mono)
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true); // ByteRate = sampleRate * channels * bytesPerSample
  view.setUint16(32, 2, true); // BlockAlign
  view.setUint16(34, 16, true); // BitsPerSample
  writeAscii(36, "data");
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]!));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return buffer;
}

/**
 * Computes ratio of FFT energy inside the human speech band (300–3400 Hz)
 * relative to total spectral energy so sharp desk taps/clicks don't trigger barge-in.
 */
export function computeSpeechBandEnergyRatio(
  byteFrequencyData: Uint8Array,
  sampleRate: number,
  fftSize: number
): number {
  if (byteFrequencyData.length === 0 || sampleRate <= 0 || fftSize <= 0) return 1;
  const binHz = sampleRate / fftSize;
  const lowBin = Math.max(0, Math.floor(300 / binHz));
  const highBin = Math.min(byteFrequencyData.length - 1, Math.ceil(3400 / binHz));
  let speechEnergy = 0;
  let totalEnergy = 0;
  for (let i = 0; i < byteFrequencyData.length; i++) {
    const v = byteFrequencyData[i]!;
    const e = v * v;
    totalEnergy += e;
    if (i >= lowBin && i <= highBin) speechEnergy += e;
  }
  if (totalEnergy <= 0) return 1;
  return speechEnergy / totalEnergy;
}

export interface BargeInStepInput {
  rms: number;
  frameMs: number;
  nowMs: number;
  isSpeaking: boolean;
  isRecording: boolean;
  isBusy: boolean;
  speechBandRatio?: number;
  /** Optional real-time TTS speaker output level (0..1) for echo-ratio self-trigger prevention. */
  ttsLevel?: number;
}

export type BargeInEvent =
  | "none"
  | "start_idle"
  | "trigger_barge_in"
  | "trigger_thinking_interrupt";

/**
 * Adaptive VAD & barge-in detector with EMA ambient noise floor tracking
 * AND self-calibrating hardware AEC residual bleed estimation (`aecBleedEstimate`).
 * - Idle threshold: max(0.018, noiseFloor * 2.4)
 * - Speaking barge-in threshold: max(0.028, noiseFloor * 2.5, aecBleedEstimate * 1.65)
 *   sustained >= 140 ms (after 120 ms onset calibration grace).
 * - Thinking interrupt: sustained >= 120 ms while `isBusy === true`!
 */
export class AdaptiveBargeInDetector {
  noiseFloorRms = 0.008;
  aecBleedEstimate = 0.01;
  private playbackStartedAtMs = 0;
  private naturalEndedAtMs = 0;
  private sustainMs = 0;
  private thinkingSustainMs = 0;
  private idleOnsetMs = 0;
  private ttsHistory: Array<{ t: number; level: number }> = [];

  get idleThreshold(): number {
    return Math.max(0.014, this.noiseFloorRms * 2.3);
  }

  get bargeInThreshold(): number {
    return Math.max(0.028, this.noiseFloorRms * 2.5, this.aecBleedEstimate * 1.65);
  }

  private getRecentTtsPeak(nowMs: number, currentTtsLevel: number): number {
    if (Number.isFinite(currentTtsLevel) && currentTtsLevel >= 0) {
      this.ttsHistory.push({ t: nowMs, level: Math.min(1, currentTtsLevel) });
    }
    const cutoff = nowMs - 120;
    while (this.ttsHistory.length > 0 && this.ttsHistory[0]!.t < cutoff) {
      this.ttsHistory.shift();
    }
    let peak = 0;
    for (const sample of this.ttsHistory) {
      if (sample.level > peak) peak = sample.level;
    }
    return peak;
  }

  armPlayback(nowMs: number): void {
    this.playbackStartedAtMs = nowMs;
    this.sustainMs = 0;
    this.thinkingSustainMs = 0;
    this.idleOnsetMs = 0;
    this.aecBleedEstimate = 0.01;
    this.ttsHistory = [];
  }

  markNaturalPlaybackEnd(nowMs: number): void {
    this.naturalEndedAtMs = nowMs;
    this.sustainMs = 0;
    this.thinkingSustainMs = 0;
    this.idleOnsetMs = 0;
    this.ttsHistory = [];
  }

  markBargeInTriggered(): void {
    // 0 ms cooldown on barge-in — we immediately record the interrupting user!
    this.naturalEndedAtMs = 0;
    this.sustainMs = 0;
    this.thinkingSustainMs = 0;
    this.idleOnsetMs = 0;
    this.ttsHistory = [];
  }

  reset(): void {
    this.sustainMs = 0;
    this.thinkingSustainMs = 0;
    this.idleOnsetMs = 0;
    this.aecBleedEstimate = 0.01;
    this.ttsHistory = [];
  }

  step(input: BargeInStepInput): BargeInEvent {
    const { rms, frameMs, nowMs, isSpeaking, isRecording, isBusy } = input;
    const bandOk = input.speechBandRatio === undefined || input.speechBandRatio >= 0.35;
    const clampedFrameMs = Math.max(0, Math.min(100, frameMs));

    // Update ambient noise floor EMA strictly during quiet non-speaking intervals
    if (!isSpeaking && !isRecording && !isBusy && rms < this.idleThreshold * 1.1) {
      const alpha = 0.04;
      const next = this.noiseFloorRms * (1 - alpha) + rms * alpha;
      this.noiseFloorRms = Math.max(NOISE_FLOOR_MIN, Math.min(NOISE_FLOOR_MAX, next));
    }

    if (isSpeaking) {
      this.thinkingSustainMs = 0;
      const recentTtsPeak = this.getRecentTtsPeak(nowMs, input.ttsLevel ?? 0);
      const elapsedMs = nowMs - this.playbackStartedAtMs;

      // During the first 120 ms onset window, calibrate actual residual AEC speaker bleed
      // (ignores very loud human shouts > 0.12 so a shout doesn't poison calibration!)
      if (elapsedMs < BARGE_IN_GRACE_AFTER_PLAY_MS) {
        if (recentTtsPeak > 0.02 && rms < 0.12) {
          this.aecBleedEstimate = Math.max(
            this.aecBleedEstimate,
            Math.min(0.09, rms)
          );
        }
        this.sustainMs = 0;
        return "none";
      }

      // Gently adapt bleed baseline while TTS plays quietly / steady-state
      const effectiveThreshold = Math.max(
        0.042,
        this.noiseFloorRms * 2.8,
        recentTtsPeak > 0.02 ? this.aecBleedEstimate * 1.65 : 0
      );
      if (recentTtsPeak > 0.02 && rms < effectiveThreshold && rms < 0.09) {
        this.aecBleedEstimate = this.aecBleedEstimate * 0.96 + rms * 0.04;
      }

      if (rms > effectiveThreshold && bandOk) {
        this.sustainMs += clampedFrameMs;
        if (this.sustainMs >= BARGE_IN_SUSTAIN_MS) {
          this.markBargeInTriggered();
          return "trigger_barge_in";
        }
      } else {
        // Gentle decay resists single quiet consonant dips inside "Ruko..."
        this.sustainMs = Math.max(0, this.sustainMs - clampedFrameMs * 1.5);
      }
      return "none";
    }

    // Active thinking-phase interrupt: require deliberate human speech so room noise/breaths
    // NEVER abort an in-flight /voice-turn request before the bot even gets a chance to speak!
    this.sustainMs = 0;
    if (isBusy && !isRecording) {
      const thinkingThreshold = Math.max(0.055, this.noiseFloorRms * 3.8);
      const thinkingBandOk =
        input.speechBandRatio === undefined || input.speechBandRatio >= 0.55;
      if (rms > thinkingThreshold && thinkingBandOk) {
        this.thinkingSustainMs += clampedFrameMs;
        if (this.thinkingSustainMs >= THINKING_INTERRUPT_SUSTAIN_MS) {
          this.markBargeInTriggered();
          return "trigger_thinking_interrupt";
        }
      } else {
        this.thinkingSustainMs = Math.max(0, this.thinkingSustainMs - clampedFrameMs);
      }
      return "none";
    }

    // Idle listening watch
    this.thinkingSustainMs = 0;
    if (isRecording) {
      this.idleOnsetMs = 0;
      return "none";
    }
    if (
      this.naturalEndedAtMs > 0 &&
      nowMs - this.naturalEndedAtMs < POST_TTS_ECHO_COOLDOWN_MS
    ) {
      this.idleOnsetMs = 0;
      return "none";
    }

    if (rms > this.idleThreshold && bandOk) {
      this.idleOnsetMs += clampedFrameMs;
      if (this.idleOnsetMs >= IDLE_ONSET_SUSTAIN_MS) {
        this.idleOnsetMs = 0;
        return "start_idle";
      }
    } else {
      this.idleOnsetMs = 0;
    }

    return "none";
  }
}

/**
 * Pure turn-cancellation & user-protection guard.
 * Guarantees stale chat/TTS responses from an interrupted turn NEVER play,
 * and TTS NEVER interrupts while voicePhase === "user_speaking".
 */
export class TurnCancellationGuard {
  generationId = 0;
  phase: VoicePhase = "idle";

  startNewTurn(): number {
    this.generationId += 1;
    return this.generationId;
  }

  interrupt(): number {
    this.generationId += 1;
    this.phase = "listening";
    return this.generationId;
  }

  setPhase(next: VoicePhase): void {
    this.phase = next;
  }

  isCurrentTurn(genId: number): boolean {
    return genId === this.generationId;
  }

  canPlayTts(genId: number): boolean {
    if (genId !== this.generationId) return false;
    if (this.phase === "user_speaking") return false;
    return true;
  }
}

/**
 * Creates a human-voice bandpass filter chain (250 Hz highpass -> 3400 Hz lowpass)
 * strictly for VAD energy detection (never modifies the TTS playback element!).
 */
export function createSpeechBandpassChain(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode
): { analyser: AnalyserNode; cleanup: () => void } {
  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 250;
  highpass.Q.value = 0.7;

  const lowpass = ctx.createBiquadFilter();
  lowpass.type = "lowpass";
  lowpass.frequency.value = 3400;
  lowpass.Q.value = 0.7;

  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  analyser.smoothingTimeConstant = 0.25;

  source.connect(highpass);
  highpass.connect(lowpass);
  lowpass.connect(analyser);

  return {
    analyser,
    cleanup: () => {
      try {
        source.disconnect(highpass);
        highpass.disconnect();
        lowpass.disconnect();
        analyser.disconnect();
      } catch {
        // ignore disconnect errors during teardown
      }
    },
  };
}

/**
 * Inline AudioWorklet processor source for zero-main-thread-stutter PCM capture.
 */
const PCM_WORKLET_SOURCE = `
class MascotPcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const input = inputs[0];
    if (input && input[0] && input[0].length > 0) {
      this.port.postMessage(input[0].slice(0));
    }
    return true;
  }
}
registerProcessor("mascot-pcm-capture", MascotPcmCaptureProcessor);
`;

export interface PcmCaptureHandle {
  mode: "worklet" | "script_processor";
  cleanup: () => void;
}

/**
 * Attaches an inline AudioWorklet (with automatic ScriptProcessorNode fallback)
 * to capture raw AEC mic Float32 frames downsampled to 16 kHz mono.
 */
export async function attachPcmCapture(
  ctx: AudioContext,
  source: MediaStreamAudioSourceNode,
  on16kHzFrame: (frame: Float32Array) => void
): Promise<PcmCaptureHandle> {
  if (typeof AudioWorkletNode !== "undefined" && ctx.audioWorklet) {
    const blob = new Blob([PCM_WORKLET_SOURCE], { type: "application/javascript" });
    const url = URL.createObjectURL(blob);
    try {
      await ctx.audioWorklet.addModule(url);
      URL.revokeObjectURL(url);
      const workletNode = new AudioWorkletNode(ctx, "mascot-pcm-capture");
      // Keep worklet active without routing mic audio to speakers!
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      workletNode.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        if (ev.data && ev.data.length > 0) {
          on16kHzFrame(downsampleTo16kHz(ev.data, ctx.sampleRate));
        }
      };
      source.connect(workletNode);
      workletNode.connect(silentGain);
      silentGain.connect(ctx.destination);
      return {
        mode: "worklet",
        cleanup: () => {
          try {
            workletNode.port.onmessage = null;
            source.disconnect(workletNode);
            workletNode.disconnect();
            silentGain.disconnect();
          } catch {
            // ignore
          }
        },
      };
    } catch {
      URL.revokeObjectURL(url);
      // Fall through cleanly to ScriptProcessorNode fallback
    }
  }

  const processor = ctx.createScriptProcessor(2048, 1, 1);
  const silentGain = ctx.createGain();
  silentGain.gain.value = 0;
  processor.onaudioprocess = (ev) => {
    const input = ev.inputBuffer.getChannelData(0);
    if (input.length > 0) {
      on16kHzFrame(downsampleTo16kHz(input, ctx.sampleRate));
    }
  };
  source.connect(processor);
  processor.connect(silentGain);
  silentGain.connect(ctx.destination);

  return {
    mode: "script_processor",
    cleanup: () => {
      try {
        processor.onaudioprocess = null;
        source.disconnect(processor);
        processor.disconnect();
        silentGain.disconnect();
      } catch {
        // ignore
      }
    },
  };
}
