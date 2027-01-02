import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as voiceTurnPost } from "@/app/api/mascot/voice-turn/route";
import {
  clearGreetingCache,
  getCachedGreeting,
  getGreetingCacheSize,
  isCacheableStaticTts,
  MAX_TTS_CACHE_ENTRIES,
  setCachedGreeting,
  STANDARD_GREETINGS,
  STATIC_FAST_PATH_TTS_PHRASES,
} from "@/lib/mascot/greetingCache";
import {
  formatMenuForPrompt,
  type LiveMenuContext,
} from "@/lib/mascot/menuContext";
import { createPerfTimer } from "@/lib/mascot/perfTimer";
import { sanitizeTextForTTS } from "@/lib/mascot/normalizer";
import {
  buildDynamicTurnContext,
  buildStaticSystemInstruction,
} from "@/lib/mascot/systemPrompt";
import {
  encodePcm16kHzWav,
  trimSilenceFromPcm,
  VAD_NORMAL_SILENCE_STOP_MS,
  VAD_SHORT_SILENCE_STOP_MS,
  VOICE_SAMPLE_RATE,
} from "@/lib/mascot/voiceEngine";
import {
  DEFAULT_MASCOT_PITCH,
  DEFAULT_MASCOT_SAMPLE_RATE,
  DEFAULT_MASCOT_SPEAKER,
} from "@/lib/mascot/sarvamClient";
import { hasActiveKeepAlivePool, getKeepAliveFetch } from "@/lib/mascot/httpPool";
import synonyms from "@/lib/mascot/synonyms.json";

function makeMenuFixture(timeStr: string, hour: number, minute: number): LiveMenuContext {
  return {
    categories: [{ id: "cat-1", name: "Pizzas", slug: "pizzas" }],
    offScheduleCategories: [],
    items: [
      {
        id: "item-1",
        categoryId: "cat-1",
        categorySlug: "pizzas",
        name: "Margherita",
        isVeg: true,
        isBestSeller: true,
        basePrice: 199,
        displayPrice: 199,
        originalDisplayPrice: 199,
        hasVariants: true,
        hasAddOns: false,
        hasCustomization: true,
        requiresCustomization: true,
        optionsSource: "db",
        variants: [
          { id: "v-1", name: "Small", variantGroup: "Size", price: 199, originalPrice: 199, isDefault: true },
          { id: "v-2", name: "Medium", variantGroup: "Size", price: 299, originalPrice: 299, isDefault: false },
        ],
        addOns: [],
      },
    ],
    unavailableItems: [],
    unavailableVariants: [],
    synonyms,
    istTimestamp: {
      dateStr: "2027-01-01",
      timeStr,
      day: 5,
      hour,
      minute,
      greeting: hour < 12 ? "Good Morning" : hour < 17 ? "Good Afternoon" : "Good Evening",
    },
    estimatedTokens: 120,
    cacheHit: true,
    cachedAt: "2027-01-01T08:00:00.000Z",
    expiresAt: "2027-01-01T08:01:00.000Z",
    updatedAt: "2027-01-01T08:00:00.000Z",
  };
}

async function main() {
  // 1. PerfTimer & Server-Timing header formatting
  {
    const timer = createPerfTimer();
    timer.record("stt", 312.4);
    timer.record("chat", 890.1);
    timer.record("tts_first", 2.3);
    const hdr = timer.toServerTimingHeader();
    assert.match(hdr, /stt;dur=312\.4/);
    assert.match(hdr, /chat;dur=890\.1/);
    assert.match(hdr, /tts_first;dur=2\.3/);
    assert.match(hdr, /total;dur=/);
    console.log("PASS [1] PerfTimer Server-Timing header");
  }

  // 2. formatMenuForPrompt() & buildStaticSystemInstruction() are BYTE-FOR-BYTE stable across minutes!
  {
    const m1 = makeMenuFixture("13:10", 13, 10);
    const m2 = makeMenuFixture("13:47", 13, 47);
    const p1 = formatMenuForPrompt(m1);
    const p2 = formatMenuForPrompt(m2);
    assert.equal(p1, p2, "Menu prompt text must NOT change when clock minute changes");
    assert.ok(!p1.includes("13:10"), "Volatile IST time must not appear in formatMenuForPrompt()");
    assert.ok(!p1.includes("IST:"), "Volatile IST prefix must not appear in formatMenuForPrompt()");

    const sys1 = buildStaticSystemInstruction(m1);
    const sys2 = buildStaticSystemInstruction(m2);
    assert.equal(sys1, sys2, "Static systemInstruction must be byte-for-byte identical across minutes");
    assert.ok(!sys1.includes("13:10") && !sys1.includes("13:47"), "No IST clock inside systemInstruction");

    const dyn1 = buildDynamicTurnContext({
      menuContext: m1,
      customerContext: { savedName: "Rahul", currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
      cartSnapshot: [],
      currentState: "BROWSING",
    });
    assert.ok(dyn1.includes("13:10"), "IST clock MUST live inside dynamic per-turn user context");
    assert.ok(dyn1.includes("Rahul"), "savedName MUST live inside dynamic per-turn user context");
    console.log("PASS [2] Byte-stable static systemInstruction + dynamic per-turn context");
  }

  // 3. Expanded Shalini LRU TTS Cache (200 cap, locked voice key, < 2ms hit)
  {
    clearGreetingCache();
    assert.equal(MAX_TTS_CACHE_ENTRIES, 200);
    assert.equal(DEFAULT_MASCOT_SPEAKER, "shalini_enhi_companion");
    assert.equal(DEFAULT_MASCOT_PITCH, 0);
    assert.equal(DEFAULT_MASCOT_SAMPLE_RATE, 16000);

    const openCartPhrase = sanitizeTextForTTS("आपका कार्ट स्क्रीन पर दिखा दिया है। कुछ बदलना है या चेकआउट करें?");
    const clearCartPhrase = sanitizeTextForTTS("जी, कार्ट खाली कर दी! कुछ और ऑर्डर करना हो तो बताइए।");
    const checkoutTypePhrase = sanitizeTextForTTS("आपको Dine-In चाहिए, या Self Pickup, या फिर Delivery?");
    assert.equal(isCacheableStaticTts(openCartPhrase), true);
    assert.equal(isCacheableStaticTts(clearCartPhrase), true);
    assert.equal(isCacheableStaticTts(checkoutTypePhrase), true);
    assert.ok(STANDARD_GREETINGS.length === 6);
    assert.ok(STATIC_FAST_PATH_TTS_PHRASES.length >= 15);

    const fakeMp3 = Buffer.from("ID3-FAKE-MP3-DATA");
    setCachedGreeting(openCartPhrase, DEFAULT_MASCOT_SPEAKER, 1.0, fakeMp3, "audio/mpeg", 0, 16000, "mp3");
    const t0 = performance.now();
    const hit = getCachedGreeting(openCartPhrase, DEFAULT_MASCOT_SPEAKER, 1.0, 0, 16000, "mp3");
    const hitMs = performance.now() - t0;
    assert.ok(hit, "Expected Shalini cache hit for openCart reply");
    assert.ok(hitMs < 2, `Expected <2ms cache hit, got ${hitMs.toFixed(2)}ms`);

    // Wrong pitch or sample rate must MISS
    const wrongPitch = getCachedGreeting(openCartPhrase, DEFAULT_MASCOT_SPEAKER, 1.0, 0.1, 16000, "mp3");
    assert.equal(wrongPitch, null, "Cache key must isolate pitch");

    // LRU cap respected at 200
    for (let i = 0; i < 220; i++) {
      setCachedGreeting(`test phrase ${i}`, DEFAULT_MASCOT_SPEAKER, 1.0, fakeMp3, "audio/mpeg", 0, 16000, "mp3");
    }
    assert.equal(getGreetingCacheSize(), 200, "LRU cache must stay capped at 200 entries");
    clearGreetingCache();
    console.log("PASS [3] Shalini LRU TTS cache (200 cap, key isolation, <2ms hit)");
  }

  // 4. Adaptive VAD constants & trimSilenceFromPcm() padding + RIFF integrity
  {
    assert.equal(VAD_SHORT_SILENCE_STOP_MS, 850);
    assert.equal(VAD_NORMAL_SILENCE_STOP_MS, 1200);

    // Build 2.0s signal: 0.7s silence + 0.5s speech tone + 0.8s silence
    const total = VOICE_SAMPLE_RATE * 2;
    const pcm = new Float32Array(total);
    const speechStart = Math.round(VOICE_SAMPLE_RATE * 0.7);
    const speechEnd = Math.round(VOICE_SAMPLE_RATE * 1.2);
    for (let i = speechStart; i < speechEnd; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 440 * i) / VOICE_SAMPLE_RATE) * 0.25;
    }

    const trimmed = trimSilenceFromPcm(pcm, VOICE_SAMPLE_RATE, 0.012, 120, 80);
    const trimmedMs = (trimmed.length / VOICE_SAMPLE_RATE) * 1000;
    assert.ok(trimmed.length < pcm.length * 0.55, `Expected >45% trim reduction, got ${trimmed.length}/${pcm.length}`);
    assert.ok(trimmedMs >= 680 && trimmedMs <= 760, `Expected ~700ms (120+500+80ms), got ${trimmedMs.toFixed(1)}ms`);

    const wav = encodePcm16kHzWav(trimmed, VOICE_SAMPLE_RATE);
    const view = new DataView(wav);
    const riff = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3));
    const wave = String.fromCharCode(view.getUint8(8), view.getUint8(9), view.getUint8(10), view.getUint8(11));
    assert.equal(riff, "RIFF");
    assert.equal(wave, "WAVE");
    assert.equal(wav.byteLength, 44 + trimmed.length * 2);

    // Pure silence returns original untouched so STT silence guard handles it
    const pureSilence = new Float32Array(VOICE_SAMPLE_RATE);
    const resSilence = trimSilenceFromPcm(pureSilence, VOICE_SAMPLE_RATE);
    assert.equal(resSilence.length, pureSilence.length);
    console.log(`PASS [4] Adaptive VAD + trimSilenceFromPcm (${trimmedMs.toFixed(0)}ms, RIFF valid)`);
  }

  // 5. HTTP keep-alive pool helper initializes cleanly
  {
    const fn = getKeepAliveFetch();
    assert.equal(typeof fn, "function");
    console.log(`PASS [5] httpPool helper initialized (undiciActive=${hasActiveKeepAlivePool()})`);
  }

  // 6. Single-hop POST /api/mascot/voice-turn: silent WAV short-circuits immediately with `empty` NDJSON!
  {
    const silentPcm = new Float32Array(Math.round(VOICE_SAMPLE_RATE * 0.6)); // 0.6s silence
    const wavBuf = encodePcm16kHzWav(silentPcm, VOICE_SAMPLE_RATE);
    const form = new FormData();
    form.append("audio", new File([wavBuf], "silent.wav", { type: "audio/wav" }));
    form.append("durationMs", "600");
    form.append(
      "metadata",
      JSON.stringify({
        sessionId: "test-vt-silent-001",
        history: [],
        cartSnapshot: [],
        customerContext: { currentPage: "/menu", hasSeenSummary: false, hasDeliveryGps: false },
      })
    );

    const req = new NextRequest("http://localhost:3000/api/mascot/voice-turn", {
      method: "POST",
      body: form,
    });
    const prevKey = process.env.SARVAM_API_KEY;
    if (!prevKey) process.env.SARVAM_API_KEY = "test-placeholder-for-silence-guard";
    try {
      const res = await voiceTurnPost(req);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /application\/x-ndjson/);
      assert.ok(res.headers.get("server-timing"), "Expected Server-Timing header on voice-turn");
      const text = await res.text();
      const events = text
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as { type: string; empty?: boolean });
      assert.equal(events.length, 1, `Silent clip must emit exactly 1 'empty' event, got ${events.length}`);
      assert.equal(events[0]?.type, "empty");
      assert.equal(events[0]?.empty, true);
      console.log("PASS [6] voice-turn NDJSON short-circuits silent audio with 0 Gemini/TTS calls");
    } finally {
      if (!prevKey) delete process.env.SARVAM_API_KEY;
    }
  }

  // 7. voice-turn rejects missing metadata with clean HTTP 400
  {
    const form = new FormData();
    const silentPcm = new Float32Array(Math.round(VOICE_SAMPLE_RATE * 0.5));
    form.append("audio", new File([encodePcm16kHzWav(silentPcm)], "a.wav", { type: "audio/wav" }));
    const req = new NextRequest("http://localhost:3000/api/mascot/voice-turn", {
      method: "POST",
      body: form,
    });
    const res = await voiceTurnPost(req);
    assert.equal(res.status, 400);
    console.log("PASS [7] voice-turn validates missing metadata (HTTP 400)");
  }

  console.log("\nALL 7 LATENCY & VOICE-TURN CHECKS PASSED");
}

main().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
