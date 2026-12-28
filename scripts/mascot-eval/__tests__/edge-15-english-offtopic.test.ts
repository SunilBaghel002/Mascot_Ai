import assert from "node:assert/strict";
import { NextRequest } from "next/server";
import { POST as chatPost } from "@/app/api/mascot/chat/route";
import {
  getConsecutiveEnglishTurns,
  recordSessionEnglishTurn,
  resetSessionGuard,
} from "@/lib/mascot/guards";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import {
  ABUSIVE_BOUNDARY_REPLY,
  enforceConversationalRules,
  isAbusiveUtterance,
  isOffTopicQuestion,
  isPureEnglishUtterance,
  OFF_TOPIC_REDIRECT_REPLY,
} from "@/lib/mascot/responseValidator";
import { buildSystemPrompt } from "@/lib/mascot/systemPrompt";
import synonyms from "@/lib/mascot/synonyms.json";

const EMPTY_MENU: LiveMenuContext = {
  categories: [{ id: "cat-pizza", name: "Pizza", slug: "pizza" }],
  offScheduleCategories: [],
  items: [],
  unavailableItems: [],
  synonyms,
  istTimestamp: {
    dateStr: "2026-12-28",
    timeStr: "16:45",
    day: 1,
    hour: 16,
    minute: 45,
    greeting: "Good Afternoon",
  },
  estimatedTokens: 0,
  cacheHit: true,
  cachedAt: new Date().toISOString(),
  expiresAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
};

async function main(): Promise<void> {
  console.log("\nEdge Case #15 — Pure English, Off-Topic & Abusive Text Tests:");

  // 1. Pure English detector distinguishes English from Hinglish / Hindi
  assert.equal(isPureEnglishUtterance("Show me veg pizzas"), true);
  assert.equal(isPureEnglishUtterance("Please speak in English, add a medium Margherita"), true);
  assert.equal(isPureEnglishUtterance("Can I see the pizza menu?"), true);
  assert.equal(isPureEnglishUtterance("pizza dikhao"), false);
  assert.equal(isPureEnglishUtterance("paneer de do"), false);
  assert.equal(isPureEnglishUtterance("मुझे पिज़्ज़ा देखना है"), false);
  console.log("  ✅ isPureEnglishUtterance separates English from Hinglish/Devanagari");

  // (a) Turn 1 pure English -> consecutiveEnglishTurns=1 (stay in warm Hindi/Hinglish!)
  const sid = `e15-lang-${Date.now()}`;
  resetSessionGuard(sid);
  const t1 = recordSessionEnglishTurn(sid, isPureEnglishUtterance("Show me veg pizzas"));
  assert.equal(t1, 1);
  const p1 = buildSystemPrompt({
    menuText: "",
    synonymsText: "",
    istContext: { dateStr: "2026-12-28", timeStr: "16:45", day: 1, hour: 16, minute: 45, period: "afternoon", greeting: "Good Afternoon" },
    customerContext: {},
    sessionState: { currentState: "BROWSING", hasSeenSummary: false, cartItemCount: 0, consecutiveEnglishTurns: t1 },
  });
  assert.ok(!p1.includes("Language Adaptation ACTIVE"));
  console.log("  ✅ (a) Turn 1 pure English keeps Hindi/Hinglish mode (count=1)");

  // (b) Turn 2 consecutive pure English -> switches to polite light English & passes responseValidator!
  const t2 = recordSessionEnglishTurn(
    sid,
    isPureEnglishUtterance("Please speak in English, add a medium Margherita")
  );
  assert.equal(t2, 2);
  const p2 = buildSystemPrompt({
    menuText: "",
    synonymsText: "",
    istContext: { dateStr: "2026-12-28", timeStr: "16:45", day: 1, hour: 16, minute: 45, period: "afternoon", greeting: "Good Afternoon" },
    customerContext: {},
    sessionState: { currentState: "BROWSING", hasSeenSummary: false, cartItemCount: 0, consecutiveEnglishTurns: t2 },
  });
  assert.ok(p2.includes("Language Adaptation ACTIVE"));

  const engValidated = enforceConversationalRules({
    request: {
      sessionId: sid,
      transcript: "Please speak in English, add a medium Margherita",
      history: [],
      cartSnapshot: [],
      customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
    },
    response: {
      replyTextHindi: "Sure! I have noted your request for a Medium Margherita.",
      displayText: "Sure! Medium Margherita noted.",
      mood: "speaking",
      toolCalls: [],
      quickChips: [],
      needsConfirmation: false,
      latencyMs: 20,
    },
    menuContext: EMPTY_MENU,
    consecutiveEnglishTurns: t2,
  });
  assert.equal(engValidated.englishModeActive, true);
  assert.ok(engValidated.response.replyTextHindi.includes("Medium Margherita"));
  console.log("  ✅ (b) Turn 2 pure English activates light English mode & passes validator");

  // (c) Hindi/Hinglish turn resets consecutiveEnglishTurns = 0
  const t3 = recordSessionEnglishTurn(sid, isPureEnglishUtterance("pizza dikhao bhaiya"));
  assert.equal(t3, 0);
  assert.equal(getConsecutiveEnglishTurns(sid), 0);
  resetSessionGuard(sid);
  console.log("  ✅ (c) Hindi/Hinglish turn resets consecutiveEnglishTurns = 0");

  // (d) Off-topic ("weather kya hai?") -> 1-sentence polite redirect, zero tool calls, 0 Gemini calls
  assert.equal(isOffTopicQuestion("weather kya hai?"), true);
  assert.equal(isOffTopicQuestion("aaj cricket score kya hai"), true);
  assert.equal(isOffTopicQuestion("pizza dikhao"), false);

  const origFetch = globalThis.fetch;
  let upstreamCalls = 0;
  globalThis.fetch = (async () => {
    upstreamCalls++;
    throw new Error("Gemini must NOT be called for off-topic or abusive messages!");
  }) as typeof fetch;

  try {
    const reqOff = new NextRequest("http://localhost:3000/api/mascot/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-forwarded-for": "10.15.0.1" },
      body: JSON.stringify({
        sessionId: `e15-off-${Date.now()}`,
        transcript: "weather kya hai?",
        history: [],
        cartSnapshot: [],
        customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
      }),
    });
    const resOff = await chatPost(reqOff);
    const bodyOff = (await resOff.json()) as Record<string, unknown>;
    assert.equal(resOff.status, 200);
    assert.equal(bodyOff.replyTextHindi, OFF_TOPIC_REDIRECT_REPLY);
    assert.deepEqual(bodyOff.toolCalls, []);
    assert.ok(Array.isArray(bodyOff.quickChips) && bodyOff.quickChips.length >= 2);
    console.log("  ✅ (d) Off-topic 'weather kya hai?' -> 1-sentence redirect, 0 tool calls, 0 Gemini calls");

    // (e) Abusive text -> calm non-preachy 1-sentence redirect, 0 tool calls, masked telemetry, no abuse echoed
    assert.equal(isAbusiveUtterance("you are stupid idiot"), true);
    const logs: string[] = [];
    const origLog = console.log;
    const origMode = process.env.MASCOT_TELEMETRY_MODE;
    process.env.MASCOT_TELEMETRY_MODE = "stdout";
    console.log = (...args: unknown[]) => logs.push(args.map(String).join(" "));
    try {
      const reqAbuse = new NextRequest("http://localhost:3000/api/mascot/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "10.15.0.2" },
        body: JSON.stringify({
          sessionId: `e15-ab-${Date.now()}`,
          transcript: "you are stupid idiot",
          history: [],
          cartSnapshot: [],
          customerContext: { hasDeliveryGps: false, currentPage: "/menu", hasSeenSummary: false },
        }),
      });
      const resAbuse = await chatPost(reqAbuse);
      const bodyAbuse = (await resAbuse.json()) as Record<string, unknown>;
      assert.equal(resAbuse.status, 200);
      assert.equal(bodyAbuse.replyTextHindi, ABUSIVE_BOUNDARY_REPLY);
      assert.ok(!String(bodyAbuse.replyTextHindi).toLowerCase().includes("idiot"));
      assert.deepEqual(bodyAbuse.toolCalls, []);
      assert.ok(logs.some((l) => l.includes("[ABUSIVE_MASKED]")));
      assert.ok(!logs.some((l) => l.toLowerCase().includes("stupid idiot")));
    } finally {
      console.log = origLog;
      if (origMode === undefined) delete process.env.MASCOT_TELEMETRY_MODE;
      else process.env.MASCOT_TELEMETRY_MODE = origMode;
    }
    assert.equal(upstreamCalls, 0);
    console.log("  ✅ (e) Abusive text -> calm Hindi boundary, 0 tool calls, masked telemetry, 0 Gemini calls");
  } finally {
    globalThis.fetch = origFetch;
  }

  console.log("\nAll Edge Case #15 (Pure English, Off-Topic & Abusive Text) tests PASSED!\n");
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("Edge Case #15 tests FAILED:", err);
    process.exit(1);
  });
