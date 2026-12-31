export type VoicePhase = "idle" | "listening" | "user_speaking" | "thinking" | "speaking";

export const VOICE_SAMPLE_RATE = 16_000;
export const PRE_ROLL_MS = 450;
export const PRE_ROLL_SAMPLES = Math.round((VOICE_SAMPLE_RATE * PRE_ROLL_MS) / 1000); // 7,200 samples
export const VAD_SILENCE_STOP_MS = 750; // Locked snappy turn-taking endpoint
export const VAD_MAX_UTTERANCE_MS = 30_000;
export const BARGE_IN_SUSTAIN_MS = 140; // Instant human interrupt while blocking 1-frame clicks
export const BARGE_IN_GRACE_AFTER_PLAY_MS = 120; // Avoid initial speaker onset pop
export const POST_TTS_ECHO_COOLDOWN_MS = 220; // Natural-end room tail only (0ms on barge-in!)
export const MIN_VALID_SPEECH_PEAK_RMS = 0.025;
export const MIN_VOICED_FRAME_MS = 140; // Rejects clicks/coughs while keeping crisp "Ruko"/"Nahi"/"Hello"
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
}

export type BargeInEvent = "none" | "start_idle" | "trigger_barge_in";

/**
 * Adaptive VAD & barge-in detector with EMA ambient noise floor tracking.
 * - Idle threshold: max(0.018, noiseFloor * 2.4)
 * - Barge-in threshold: max(0.032, noiseFloor * 3.0) sustained >= 140 ms
 * - Natural-end cooldown: 220 ms (0 ms after barge-in!)
 */
export class AdaptiveBargeInDetector {
  noiseFloorRms = 0.008;
  private playbackStartedAtMs = 0;
  private naturalEndedAtMs = 0;
  private sustainMs = 0;
  private idleOnsetMs = 0;

  get idleThreshold(): number {
    return Math.max(0.018, this.noiseFloorRms * 2.4);
  }

  get bargeInThreshold(): number {
    return Math.max(0.032, this.noiseFloorRms * 3.0);
  }

  armPlayback(nowMs: number): void {
    this.playbackStartedAtMs = nowMs;
    this.sustainMs = 0;
    this.idleOnsetMs = 0;
  }

  markNaturalPlaybackEnd(nowMs: number): void {
    this.naturalEndedAtMs = nowMs;
    this.sustainMs = 0;
    this.idleOnsetMs = 0;
  }

  markBargeInTriggered(): void {
    // 0 ms cooldown on barge-in — we immediately record the interrupting user!
    this.naturalEndedAtMs = 0;
    this.sustainMs = 0;
    this.idleOnsetMs = 0;
  }

  reset(): void {
    this.sustainMs = 0;
    this.idleOnsetMs = 0;
  }

  step(input: BargeInStepInput): BargeInEvent {
    const { rms, frameMs, nowMs, isSpeaking, isRecording, isBusy } = input;
    const bandOk = input.speechBandRatio === undefined || input.speechBandRatio >= 0.35;
    const clampedFrameMs = Math.max(0, Math.min(100, frameMs));

    // Update ambient noise floor EMA strictly during quiet non-speaking intervals
    if (!isSpeaking && !isRecording && rms < this.idleThreshold * 1.1) {
      const alpha = 0.04;
      const next = this.noiseFloorRms * (1 - alpha) + rms * alpha;
      this.noiseFloorRms = Math.max(NOISE_FLOOR_MIN, Math.min(NOISE_FLOOR_MAX, next));
    }

    if (isSpeaking) {
      // Ignore tiny 120ms onset pop right after audio.play()
      if (nowMs - this.playbackStartedAtMs < BARGE_IN_GRACE_AFTER_PLAY_MS) {
        this.sustainMs = 0;
        return "none";
      }
      if (rms > this.bargeInThreshold && bandOk) {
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

    // Idle listening watch
    this.sustainMs = 0;
    if (isBusy || isRecording) {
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
