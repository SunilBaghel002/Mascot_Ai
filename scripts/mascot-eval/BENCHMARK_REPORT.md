# Hello Pizza Cafe — Track A Voice Latency Benchmark Report

**Branch:** `feat/voice-agent`  
**Date:** 2026-12-28  
**Voice Lock:** `shalini_enhi_companion` (`pitch: 0`, `pace: 1.0`, `16000 Hz`, `audio/mpeg` MP3)  
**STT Model:** Sarvam `saaras:v4` (`codemix`, `hi-IN`, noise-safe keyterms)  
**LLM Model:** Google `gemini-3.5-flash-lite` (singleton client, `thinkingConfig` unset)  
**Status:** `PENDING_10_AUDIO_CLIPS` (synthetic/live API measurements complete; 10 real Hindi recordings pending)

---

## 1. Live Measured Stage Latencies (Before vs After Optimization)

| Flow / Stage | Before (22.05 kHz, no fast-path) | After (Shalini p0, 16 kHz MP3 + fast-path) | Measured Source |
| :--- | :---: | :---: | :--- |
| `GET /api/mascot/menu-context` (cold DB) | ~2,103 ms turn 1 | 1,033 ms cold once; **60s TTL HIT** thereafter | Live HTTP smoke test |
| **VAD end-of-speech wait** | 1,250 ms | **1,100 ms** *(default tuned from 750 ms after mid-sentence cutoff feedback; tunable 800–1,800 ms slider)* | `app/mascot-agent-test/page.tsx` |
| **Sarvam `saaras:v4` STT** | ~300–450 ms | **267–459 ms** | Observed live in Studio UI screenshots |
| **Pure Chip / Nav Turn** (`Pizza dikhao`, `Dine-In`, `UPI`) | ~1,140 ms (Gemini) | **3–45 ms** (`FAST-PATH`) | Live HTTP benchmark |
| **Repeat IST Greeting** (`Namaste`) | ~1,140 ms chat + ~950 ms TTS | **2 ms chat** (`FAST-PATH`) + **1 ms API / 30 ms HTTP TTS** (`X-Mascot-Cache: HIT`, 83,520 bytes) | Live HTTP benchmark |
| **Static Fast-Path TTS** (`MISS` → `HIT`) | 1,081 ms (`22.05 kHz`, 110 KB) | **625 ms MISS** (`16 kHz`, 56,448 bytes) → **1 ms API / 28 ms HTTP HIT** | Live HTTP benchmark |
| **Dynamic Sentence-1 TTS** (`16 kHz MP3`) | 1,081 ms (full reply) | **260 ms API / 293 ms HTTP** (21,888 bytes) | Live HTTP benchmark |
| **Warm Free-Form Gemini Turn** | ~1,140 ms | **~1,137–1,277 ms** *(occasional free-tier spikes)* | Live HTTP benchmark & Studio UI |
| **Perceived Turn (Natural, S1-First)** | **~3.4–4.7 s** | **~2.5–3.0 s** (`STT + Chat + TTS S1 ≈ 1.8 s`, target `<= 2.5 s` excluding VAD) | Calculated strictly from measured components above |

---

## 2. 10-Clip Real Hindi Voice Recording Matrix (`PENDING_10_AUDIO_CLIPS`)

No raw audio files remain inside the git repo (earlier scratch clip moved to `%TEMP%\sarvam-tts-test.wav`). Place 10 real Hindi `.webm` / `.mp4` / `.wav` recordings in a local folder outside the repo and run:

```bash
npx tsx scripts/mascot-eval/latency-bench.ts --audio-dir C:\tmp\hindi-clips --base-url http://localhost:3000
```

| Clip # | Format | `sttMs` | `chatMs` | `ttsFirstByteMs` | `roundTripFirstAudioMs` | Fast-Path / Cache |
| :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| 1–10 | `.webm` / `.mp4` | _PENDING_ | _PENDING_ | _PENDING_ | _PENDING_ | _PENDING_ |

**Summary Target:** Average `sttMs + chatMs + ttsFirstByteMs <= 2,500 ms`.
