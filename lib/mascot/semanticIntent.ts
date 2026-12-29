import { GoogleGenAI } from "@google/genai";
import { z } from "zod";
import { costly, isPureAcknowledgment, matchesToken } from "./extraIntent";

const SEMANTIC_MODEL_TIMEOUT_MS = 5_000;
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

// Bounded semantic intent schema: language interpretation ONLY.
// Never carries menu IDs, prices, quantities, tool calls, or free-form replies.
export const SemanticIntentSchema = z.object({
  requestType: z.enum([
    "configure_item",
    "recommend_item",
    "replace_item",
    "accept_proposal",
    "answer_addon_scope",
    "ask_pending_info",
    "change_size",
    "cancel_plan",
    "unrelated_or_exit",
    "acknowledgment",
    "ambiguous",
  ]),
  ranking: z.enum(["none", "most_expensive", "premium", "most_addons"]).optional(),
  explicitAcceptance: z.boolean().optional(),
  addonScope: z.enum([
    "all_compatible",
    "highest_priced",
    "named_subset",
    "top_n",
    "none",
    "unspecified",
  ]),
  topN: z.number().int().min(1).max(20).optional(),
  hasExceptionOrNegation: z.boolean(),
  sizeHint: z.enum(["small", "medium", "large", "jumbo", "regular"]).optional(),
  infoFields: z.array(z.enum(["item", "size", "price", "addons"])).max(4).optional(),
  confidence: z.number().min(0).max(1),
  source: z.enum(["deterministic", "model"]),
});

export type SemanticIntent = z.infer<typeof SemanticIntentSchema>;

// Compositional semantic signals (word-order independent, English/Hindi/Hinglish/STT-tolerant)
const universalQuantifier =
  /\b(?:all|every|each|everything|every\s+single|every\s+possible|all\s+possible|whatever|whichever|entire|whole|complete(?:ly)?|full|fully|load\s+(?:it|this|them)?\s*up|loaded|max(?:imum)?|sab|sabhi|sab\s*kuch|sab\s*ke\s*sab|sabko|saare|sare|saari|sari|saare\s+ke\s+saare|har|har\s+ek|jitne(?:\s+bhi)?|jitni(?:\s+bhi)?|jo\s+bhi|tamam|poora|pura|pure|puri)\b|(?<![\u0900-\u097F])(?:सभी|सब\s*कुछ|सबको|सारे\s+के\s+सारे|सारे|सारी|सब(?!से)|जितने(?:\s+भी)?|जितनी(?:\s+भी)?|जो\s+भी|हर\s+एक|हर|पूरे|पूरा|पूरी|तमाम|संपूर्ण|कम्प्लीट|कंप्लीट)(?![\u0900-\u097F])/iu;

const compatibilityCue =
  /\b(?:possible|available|supported|compatible|eligible|offered|offer(?:s|ed)?|allowed|can\s+go|goes?\s+on|go\s+on|go\s+in|fit(?:s)?|comes?\s+with|put\s+on|in\s+(?:it|that|this)|on\s+(?:it|that|this)|which\s+(?:is|are)\s+in|that\s+(?:go|fit|come|are)|ho\s+sakt[aei]|mil\s+sakt[aei]|milta|milti|lag\s+sakt[aei]|uplabdh|daal\s*do|dal\s*do|laga\s*do|bhar\s*do|include\s+(?:them|em|all)|add\s+(?:them|em|all)|want\s+(?:them|em|all))\b|हो\s*सकत[ेाी]|उपलब्ध|लग\s*सकत[ेाी]|मिल\s*सकत[ेाी]|मिलत[ेाी]|डाल\s*दो|लगा\s*दो|भर\s*दो|चाहिए|सब\s*डाल|शामिल|ऑफ़र|ऑफर/iu;

export const addonNoun =
  /add[\s‐‑–-]*ons?|addons?|add[\s‐‑–-]*ऑन|toppings?\b|\bextras?\b|(?:ऐड|एड|एड्)[\s‐‑–-]*(?:[ऑओ]न|on)|टॉपिंग|एक्स्ट्रा/iu;

const noExtrasCue =
  /\b(?:no\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|without\s+(?:any\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|skip\s+(?:the\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|plain(?:\s+only)?|nothing\s+extra|none|zero\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|bina\s+(?:koi\s+|kisi\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)|koi\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\s+nahi(?:n)?)\b|कोई\s+(?:ऐड|एड)[\s‐‑–-]*ऑन\s+नहीं|बिना\s+(?:किसी\s+)?(?:ऐड|एड)[\s‐‑–-]*ऑन|बिना\s+टॉपिंग|प्लेन/iu;

const exceptionOrNegation =
  /\b(?:except|excluding|exclude|but\s+not|not\s+including|without|don['’]t\s+(?:include|add|put|want\s+(?:all|every))|do\s+not\s+(?:include|add|put)|skip\s+(?!the\s+(?:add|topping|extra)|add|topping|extra)|avoid|chhod\s*ke|chhodkar|ke\s+alawa|ke\s+bina|mat\s+(?:daal|dal|laga|add))\b|छोड़\s*कर|छोड़के|के\s+अलावा|सिवाय|के\s+बिना|बिना(?!\s+(?:किसी\s+)?(?:ऐड|एड)[\s‐‑–-]*ऑन|\s+टॉपिंग)|मत\s+(?:डाल|लगा|जोड़)/iu;

const topNPattern =
  /\b(?:top|highest|most\s+expensive|costliest|priciest)\s+(\d+|one|two|three|four|five)\b|\b(\d+|one|two|three|four|five)\s+(?:most\s+expensive|costliest|priciest|highest[- ]priced)\b/iu;

const superlativeExpensive =
  /most\s+expensive|priciest|costliest|highest[- ]priced?|most\s+costly|sabse\s+(?:meh[ae]?ng|mah[aei]?ng|meng|m[ae]hng)|सबसे\s+मह[ँं]?ग/iu;

const nonSuperlativePremium =
  /\b(?:expensive|costly|premium|luxury|fancy|high[- ]?end|pricy|pricey|m[ae]h?[aei]?ng[aeiy](?:\s+sa)?)\b|मह[ंँ]?ग[ाेी]?(?:\s+सा)?|प्रीमियम/iu;

const acceptanceCue =
  /\b(?:yes|yeah|yep|sure|okay|ok|go\s+ahead|add\s+(?:it|that|this|to)|confirm\s+(?:it|that)|haan|han|ji|theek\s+hai|thik\s+hai|add\s+(?:toh|to)?\s*kar\s*do|daal\s*do|dal\s*do|laga\s*do|jod\s*do|le\s*lo|chahiye|add\s+on\s+kar\s+lena)\b|हाँ|हां|जी\s*हाँ|ठीक\s+है|add\s*तो\s*कर\s*दो|ऐड\s*(?:तो\s*)?कर\s*दो|कर\s*लेना|डाल\s*दो|लगा\s*दो|जोड़\s*दो|चाहिए/iu;

const infoQuestionCue =
  /(?:\b(?:which|what|who|tell\s+me|show\s+me|confirm|let\s+me\s+know|remind\s+me|name|price|cost|how\s+much|list|details?)\b|\?|kaun\s*sa|kaunsa|konsa|kya\s+naam|kya\s+hai|kitne\s+ka|kitna|batao|bataiye|कौन\s*सा|क्या\s+नाम|क्या\s+है|कितने\s+का|कितना|बताओ|बताइए|दिखाओ)/iu;

const infoSubjectCue =
  /\b(?:pizza|item|product|one|including|adding|selecting|choosing|picking|chosen|selected|picked|that\s+one|this\s+one|name|price|cost|size|variant|add[\s‐‑–-]*ons?|toppings?|extras?|options?|it)\b|पिज़्ज़ा|पिज्जा|आइटम|नाम|दाम|प्राइस|कीमत|साइज|साइज़|शामिल|जोड़\s*रहे|चुन\s*रहे|ऐड[\s‐‑–-]*ऑन|टॉपिंग/iu;

const cancelCue =
  /^(?:cancel|stop|never\s*mind|forget\s+it|abort|leave\s+it|skip\s+it|nahi\s+chahiye|rehne\s*do|chhod\s*do|mat\s+karo|रद्द|रहने\s*दो|छोड़\s*दो|मत\s+करो|नहीं\s+चाहिए)[.!।?\s]*$|\b(?:cancel\s+(?:this|that|it|the\s+plan|my\s+request)|never\s*mind|forget\s+(?:that|it|the\s+pizza))\b/iu;

const exitBrowseCue =
  /\b(?:show\s+(?:me\s+)?(?:the\s+)?(?:menu|burgers?|pasta|drinks?|beverages?|sides?|desserts?|cart|bill|order)|burgers?\s+dikhao|menu\s+dikhao|drinks?\s+dikhao|sides?\s+dikhao|pasta\s+dikhao|pizza\s+dikhao|cold\s+drink|something\s+else|different\s+(?:item|category|food))\b|बर्गर\s+दिखाओ|मेनू\s+दिखाओ|ड्रिंक\s+दिखाओ|कुछ\s+और/iu;

const sizeChangeCue = /\b(?:small|medium|large|jumbo|regular)\b/iu;
const numbers: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5 };
const asNumber = (word: string) => numbers[word.toLowerCase()] ?? Number(word);

function matchOptionNames(text: string, optionNames: string[]) {
  const unique = [...new Set(optionNames)].sort((a, b) => b.length - a.length || a.localeCompare(b));
  const matched: string[] = [];
  let remaining = text;
  for (const name of unique) {
    if (!matchesToken(remaining, name)) continue;
    matched.push(name);
    const lower = name.toLowerCase().trim();
    const escaped = lower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern =
      /^[a-z0-9]/.test(lower) && /[a-z0-9]$/.test(lower)
        ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "gi")
        : new RegExp(escaped, "gi");
    remaining = remaining.replace(pattern, " ");
  }
  return matched;
}

export function detectRankingPreference(t: string): NonNullable<SemanticIntent["ranking"]> {
  if (superlativeExpensive.test(t)) return "most_expensive";
  if (nonSuperlativePremium.test(t)) return "premium";
  if (/\b(?:multiple|many|several|lots\s+of|most\s+add|zyada|bahut)\b|कई|ज़?्यादा|बहुत/iu.test(t) && addonNoun.test(t))
    return "most_addons";
  return "none";
}

export function classifyAddonScope(
  t: string,
  availableOptionNames: string[] = [],
  options?: { isPendingScope?: boolean; tailText?: string },
): {
  scope: SemanticIntent["addonScope"];
  topN?: number;
  hasExceptionOrNegation: boolean;
  namedOptionNames: string[];
  confidence: number;
} {
  const tail = options?.tailText ?? t;
  const hasException = exceptionOrNegation.test(t);
  const hasAddonNoun = addonNoun.test(t);
  const namedOptionNames = availableOptionNames.length
    ? matchOptionNames(t, availableOptionNames)
    : [];

  // 1. Explicit "no add-ons / plain / without any extras"
  if (!namedOptionNames.length && noExtrasCue.test(t)) {
    return {
      scope: "none",
      hasExceptionOrNegation:
        hasException &&
        !/\bwithout\s+(?:any\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b/iu.test(t),
      namedOptionNames: [],
      confidence: 0.92,
    };
  }

  // 2. Named subset (specific menu add-on names mentioned, e.g., "only Paneer and Jalapeno")
  if (namedOptionNames.length > 0 && !universalQuantifier.test(t)) {
    return {
      scope: "named_subset",
      hasExceptionOrNegation: hasException,
      namedOptionNames,
      confidence: 0.92,
    };
  }

  // 3. Explicit top-N (e.g., "top 2 add-ons", "2 most expensive toppings")
  const topMatch = tail.match(topNPattern);
  if (topMatch) {
    const n = asNumber(topMatch[1] ?? topMatch[2]);
    return {
      scope: "top_n",
      topN: Number.isInteger(n) && n >= 1 && n <= 20 ? n : undefined,
      hasExceptionOrNegation: hasException,
      namedOptionNames: [],
      confidence: 0.93,
    };
  }

  // 4. Universal / all-compatible intent (compositional across English, Hindi, Hinglish, word order, STT repeats)
  const hasUniversal = universalQuantifier.test(t);
  const hasCompatibility = compatibilityCue.test(t);
  const hasLoadItUp =
    /\bload\s+(?:it|this|that)?\s*up\b|\bwith\s+everything\b|\bfull(?:y)?\s+loaded\b|\beverything\s+(?:on|in)\s+it\b|\bsab\s+kuch\s+(?:daal|dal|laga|chahiye)\b|सब\s+कुछ\s+(?:डाल|लगा|चाहिए)/iu.test(
      t,
    );
  const expensiveTargetsExtras =
    (hasAddonNoun || options?.isPendingScope) &&
    costly.test(tail) &&
    !universalQuantifier.test(tail);
  if (
    hasLoadItUp ||
    (hasUniversal &&
      (hasAddonNoun || hasCompatibility || options?.isPendingScope) &&
      !expensiveTargetsExtras)
  ) {
    const allExpensiveExtras =
      /\b(?:all|every|sab|sabhi|saare)\s+(?:the\s+)?(?:most\s+)?(?:expensive|costl(?:y|iest)|pricie(?:r|st)|premium|m[ae]h?[aei]?ng[aeiy])\b|(?<![\u0900-\u097F])(?:सभी|सारे)\s+मह[ंँ]?ग/iu.test(
        tail,
      );
    if (!allExpensiveExtras) {
      return {
        scope: "all_compatible",
        hasExceptionOrNegation: hasException,
        namedOptionNames: [],
        confidence: hasCompatibility || hasLoadItUp || hasAddonNoun ? 0.94 : 0.85,
      };
    }
  }

  // 5. Highest-priced / premium add-ons
  if ((hasAddonNoun || options?.isPendingScope) && (costly.test(tail) || /\btop\s+priced\b/iu.test(tail))) {
    return {
      scope: "highest_priced",
      hasExceptionOrNegation: hasException,
      namedOptionNames: [],
      confidence: 0.9,
    };
  }

  return {
    scope: "unspecified",
    hasExceptionOrNegation: hasException,
    namedOptionNames: [],
    confidence: 0.35,
  };
}

export function isExplicitAcceptance(t: string) {
  return acceptanceCue.test(t) && !/^(?:no|nahi|nahin|don't|do not|cancel)\b|नहीं|मत|रद्द/iu.test(t);
}

export function shouldUseSemanticRouter(transcript: string, hasPendingPlan: boolean) {
  if (hasPendingPlan) return true;
  return (
    /\b(?:pizza|pijja|recommend|suggest|best|premium|expensive|costly|offer|available|add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b|पिज़्ज़ा|पिज्जा|मह[ंँ]?ग|प्रीमियम|ऑफ़र|ऑफर|सुझाव|बताओ|बढ़िया|ऐड[\s‐‑–-]*ऑन|टॉपिंग/iu.test(
      transcript,
    )
  );
}

export function classifyPendingTurnDeterministic(
  t: string,
  stage: "product" | "source" | "size" | "scope" | "tie" | "ready",
  availableOptionNames: string[] = [],
  isProposed = false,
): SemanticIntent {
  // 1. Cancellation
  if (cancelCue.test(t)) {
    return {
      requestType: "cancel_plan",
      addonScope: "unspecified",
      hasExceptionOrNegation: false,
      confidence: 0.95,
      source: "deterministic",
    };
  }

  // 2. Read-only contextual info question ("First of all tell me which pizza are you including?")
  const hasQuestion = infoQuestionCue.test(t);
  const hasSubject = infoSubjectCue.test(t);
  const explicitlyAsksInfo =
    /\b(?:tell\s+me|what\s+is|what['’]s|which\s+(?:pizza|item|one|size)|how\s+much|price\s+of|name\s+of|are\s+you\s+(?:including|adding|picking|choosing|selecting)|you\s+are\s+(?:including|adding))\b|कौन\s*सा\s+(?:पिज़्ज़ा|पिज्जा|आइटम)|क्या\s+नाम|कितने\s+का|पहले\s+(?:ये\s+)?बताओ|kaun\s*sa\s+pizza|kya\s+naam|kitne\s+ka/iu.test(
      t,
    );
  const infoFields: NonNullable<SemanticIntent["infoFields"]> = [];
  if (/\b(?:pizza|item|product|which\s+one|name|including|adding|choosing|selecting|picked)\b|पिज़्ज़ा|पिज्जा|आइटम|नाम|कौन\s*सा/iu.test(t))
    infoFields.push("item");
  if (/\b(?:size|variant|large|medium|small|regular|jumbo)\b|साइज|साइज़/iu.test(t))
    infoFields.push("size");
  if (/\b(?:price|cost|how\s+much|rate|total|₹)\b|कितने|कितना|दाम|प्राइस|कीमत/iu.test(t))
    infoFields.push("price");
  if (addonNoun.test(t) && hasQuestion) infoFields.push("addons");

  if (
    explicitlyAsksInfo ||
    (hasQuestion && hasSubject && !universalQuantifier.test(t) && !/^\s*(?:yes|no|all|none)\b/i.test(t))
  ) {
    if (!/\b(?:want|give|put|include\s+them|add\s+(?:them|all)|daal\s*do|dal\s*do|chahiye)\b|डाल\s*दो|चाहिए/iu.test(t)) {
      return {
        requestType: "ask_pending_info",
        addonScope: "unspecified",
        hasExceptionOrNegation: false,
        infoFields: infoFields.length ? infoFields : ["item", "size", "price"],
        confidence: 0.92,
        source: "deterministic",
      };
    }
  }

  // 3. Unrelated menu browse / exit request
  if (exitBrowseCue.test(t)) {
    return {
      requestType: "unrelated_or_exit",
      addonScope: "unspecified",
      hasExceptionOrNegation: false,
      confidence: 0.9,
      source: "deterministic",
    };
  }

  const sizeMatch = t.match(sizeChangeCue)?.[0]?.toLowerCase() as SemanticIntent["sizeHint"];
  const addonClassification = classifyAddonScope(t, availableOptionNames, {
    isPendingScope: stage === "scope",
  });
  const accepted = isExplicitAcceptance(t);

  // 4. Proposal acceptance (with optional add-on scope and/or size correction merged in!)
  // Only valid when stage === "ready" or isProposed === true — NEVER when stage === "scope" with unresolved scope!
  if ((stage === "ready" || isProposed) && (accepted || sizeMatch || addonClassification.scope !== "unspecified")) {
    if (stage === "ready" && isPureAcknowledgment(t)) {
      return {
        requestType: "accept_proposal",
        explicitAcceptance: true,
        addonScope: "unspecified",
        hasExceptionOrNegation: false,
        confidence: 0.92,
        source: "deterministic",
      };
    }
    if (accepted || addonClassification.scope !== "unspecified" || sizeMatch) {
      return {
        requestType: "accept_proposal",
        explicitAcceptance: accepted,
        addonScope: addonClassification.scope,
        topN: addonClassification.topN,
        hasExceptionOrNegation: addonClassification.hasExceptionOrNegation,
        sizeHint: sizeMatch,
        confidence: 0.92,
        source: "deterministic",
      };
    }
  }

  // 5. Pure acknowledgment on unresolved stages ("Great.", "Okay", "Yes") — never mutates!
  if (isPureAcknowledgment(t)) {
    return {
      requestType: "acknowledgment",
      addonScope: "unspecified",
      hasExceptionOrNegation: false,
      confidence: 0.95,
      source: "deterministic",
    };
  }

  // 6. Explicit size change while in scope stage
  if (
    stage === "scope" &&
    sizeMatch &&
    /\b(?:make\s+it|change\s+(?:size|to)|switch\s+to|instead|actually|want|size)\b|बदल|चाहिए|कर\s*दो/iu.test(t) &&
    !universalQuantifier.test(t) &&
    !addonNoun.test(t)
  ) {
    return {
      requestType: "change_size",
      addonScope: "unspecified",
      hasExceptionOrNegation: false,
      sizeHint: sizeMatch,
      confidence: 0.88,
      source: "deterministic",
    };
  }

  // 7. Answer to pending add-on scope stage (also capture size correction if user says "large size + all add-ons"!)
  if (stage === "scope") {
    if (addonClassification.scope !== "unspecified") {
      return {
        requestType: "answer_addon_scope",
        addonScope: addonClassification.scope,
        topN: addonClassification.topN,
        hasExceptionOrNegation: addonClassification.hasExceptionOrNegation,
        sizeHint: sizeMatch,
        explicitAcceptance: accepted,
        confidence: addonClassification.confidence,
        source: "deterministic",
      };
    }
  }

  return {
    requestType: "ambiguous",
    addonScope: "unspecified",
    hasExceptionOrNegation: exceptionOrNegation.test(t),
    sizeHint: sizeMatch,
    confidence: 0.3,
    source: "deterministic",
  };
}

// Tier 2: bounded schema-validated semantic intent fallback using existing GoogleGenAI client.
// Interprets language ONLY — never receives prices/IDs to execute and never emits tool calls.
export function hasSemanticModelAvailable() {
  const g = globalThis as typeof globalThis & { __mascotGenAI?: { client?: unknown } };
  return Boolean(g.__mascotGenAI?.client || process.env.GEMINI_API_KEY?.trim());
}

function getSemanticClient(): GoogleGenAI | null {
  const g = globalThis as typeof globalThis & {
    __mascotGenAI?: { apiKey: string; client: GoogleGenAI };
  };
  if (g.__mascotGenAI?.client) return g.__mascotGenAI.client;
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;
  const client = new GoogleGenAI({ apiKey });
  g.__mascotGenAI = { apiKey, client };
  return client;
}

export async function classifySemanticIntentWithModel(params: {
  transcript: string;
  stage: string;
  pendingItemName?: string;
  pendingSizeName?: string;
  availableAddOnNames?: string[];
  availablePizzaNames?: string[];
}): Promise<SemanticIntent | null> {
  const client = getSemanticClient();
  if (!client) return null;

  const prompt = `Classify this pizza-ordering customer utterance into strict JSON ONLY.
Do NOT invent menu items, prices, IDs, or replies. Return ONLY the schema fields.

Current pending stage: ${params.stage}
Pending item: ${params.pendingItemName ?? "none"}
Pending size: ${params.pendingSizeName ?? "none"}
Eligible add-on names: ${(params.availableAddOnNames ?? []).slice(0, 20).join(", ") || "none"}
Known pizza names: ${(params.availablePizzaNames ?? []).slice(0, 15).join(", ") || "none"}

User utterance: ${JSON.stringify(params.transcript.slice(0, 500))}

Return JSON with:
- requestType: "configure_item" | "recommend_item" | "replace_item" | "accept_proposal" | "answer_addon_scope" | "ask_pending_info" | "change_size" | "cancel_plan" | "unrelated_or_exit" | "acknowledgment" | "ambiguous"
- ranking (optional): "none" | "most_expensive" | "premium" | "most_addons"
- explicitAcceptance (optional): boolean
- addonScope: "all_compatible" | "highest_priced" | "named_subset" | "top_n" | "none" | "unspecified"
- hasExceptionOrNegation: boolean (true ONLY if excluding/negating specific items/add-ons; false for "everything possible", "I don't want to list them", "nothing else")
- sizeHint (optional): "small" | "medium" | "large" | "jumbo" | "regular"
- infoFields (optional): subset of ["item","size","price","addons"]
- confidence: number between 0 and 1
- source: "model"`;

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const call = client.models.generateContent({
      model: process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        temperature: 0,
        responseMimeType: "application/json",
        maxOutputTokens: 250,
      },
    });
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("semantic_intent_timeout")), SEMANTIC_MODEL_TIMEOUT_MS);
    });
    const result = await Promise.race([call, timeout]);
    const raw = (result as { text?: string })?.text;
    if (!raw || typeof raw !== "string") return null;
    const parsedJson = JSON.parse(raw);
    const parsed = SemanticIntentSchema.safeParse({
      ...parsedJson,
      source: "model",
    });
    if (!parsed.success) return null;
    if (parsed.data.confidence < 0.6) return null;
    return parsed.data;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// ── Phase 2.5: Action-Local Removal Scope, Ambiguous Pronoun & Recovery Helpers ──

const sttFiller = /\b(?:uh+|um+|ah+|er+|hmm+|like|you\s+know)\b/giu;
const actionRemovalVerb =
  /\b(?:remove|delete|drop|take\s+off|take\s+out|clear|strip|hata(?:o|do|de|na|kar)?|hatta|hat\s+(?:ja|jaye|jaaye|jane|jaane)|nikaal|nikal|hataye)\b|हटा|हटाओ|हट\s*जा|निकाल|रिमूव|रिमुव|डिलीट/iu;

const actionExpensiveModifier =
  /\b(?:expensive|pricie(?:r|st)|costl(?:y|iest)|highest[- ]priced?|premium|m[ae]h?[aei]?ng[aeiy])\b|मह[ंँ]?ग|प्रीमियम/iu;

const actionAllQuantifier =
  /\b(?:all|every|each|complete(?:ly)?|entire|sab|sabhi|saare|sare|saari|sari|jitne(?:\s+bhi)?|sabko)\b|(?<![\u0900-\u097F])(?:सभी|सारे\s+के\s+सारे|सारे|सारी|सब(?!से)|सबको|जितने(?:\s+भी)?|कम्प्लीट|कंप्लीट|पूरे)(?![\u0900-\u097F])/iu;

const actionExceptionCue =
  /\b(?:except|excluding|but\s+not|leaving\s+out|chhod\s*ke|chhodkar|ke\s+alawa)\b|छोड़\s*कर|छोड़के|के\s+अलावा|सिवाय/iu;

const explicitWholeItemCue =
  /\b(?:whole|entire|full)\s+(?:pizza|item|burger|product)\b|\b(?:remove|delete|drop)\s+(?:the\s+|my\s+|this\s+)?(?:pizza|item|burger)\b|\bpoora\s+pizza\b|\bpura\s+pizza\b|पूरा\s+पिज़्ज़ा|पूरा\s+पिज्जा/iu;

const keepPizzaClause =
  /\b(?:not|keep|leave|don['’]t\s+remove|do\s+not\s+remove)\s+(?:the\s+|my\s+|this\s+)?(?:pizza|item|burger|base)\b|(?:pizza|item|burger|पिज़्ज़ा|पिज्जा)\s+(?:ko\s+|को\s+)?(?:rehne\s*do|mat\s+hata(?:o|na)?|रहने\s*दो|मत\s+हटा(?:ओ|ना)?)/iu;

export type RemovalActionAnalysis = {
  isPriceComplaintOnly: boolean;
  targetKind: "addons" | "whole_item" | "ambiguous";
  scope: "all" | "highest" | "named" | "ask";
  namedAddOns: string[];
  hasException: boolean;
  exceptionText?: string;
  actionClause: string;
};

export function classifyRemovalAction(
  rawText: string,
  appliedOptionNames: string[] = [],
  baseItemNames: string[] = [],
): RemovalActionAnalysis {
  const cleaned = rawText
    .toLowerCase()
    .normalize("NFC")
    .replace(sttFiller, " ")
    .replace(/\s+/g, " ")
    .trim();

  // Split into clauses so motivation/complaint clauses ("This was bit expensive for me.")
  // NEVER bleed their price adjectives into the removal command clause!
  const clauses = cleaned
    .split(/[.!?।,;\n]+/u)
    .map((c) => c.trim())
    .filter(Boolean);

  // Also detect combined single-clause complaint + command joined by "and" / "so" / "but"
  const expandedClauses: string[] = [];
  for (const c of clauses) {
    const splitParts = c.split(/\b(?:so|therefore|isliye|इसलिए)\b/iu).map((p) => p.trim()).filter(Boolean);
    expandedClauses.push(...(splitParts.length > 1 ? splitParts : [c]));
  }

  const relativeModifierStart =
    /^(?:(?:जो|जिन|जिन्हें)(?![\u0900-\u097F])|(?:jo|which|that|jinka|jinki|jise|jinhe)\b)/iu;
  const actionClauses: string[] = [];
  for (let i = 0; i < expandedClauses.length; i++) {
    const c = expandedClauses[i];
    const isAction =
      actionRemovalVerb.test(c) ||
      noExtrasCue.test(c) ||
      (/\b(?:only|just|bas|sirf)\b|बस|सिर्फ|केवल/iu.test(c) && /\bpizza\b|पिज़्ज़ा|पिज्जा/iu.test(c));
    if (isAction) {
      let combined = c;
      // Attach trailing relative modifier clauses (e.g. "add-ons remove कर दे, जो बहुत ज्यादा महंगे हैं")
      while (i + 1 < expandedClauses.length && relativeModifierStart.test(expandedClauses[i + 1])) {
        combined += " " + expandedClauses[i + 1];
        i++;
      }
      actionClauses.push(combined);
    }
  }

  // Price complaint with NO removal action verb -> never mutate!
  if (!actionClauses.length) {
    return {
      isPriceComplaintOnly: actionExpensiveModifier.test(cleaned) || /\bbill\s+is\s+too\s+high\b|\btoo\s+high\b|\btoo\s+much\b/iu.test(cleaned),
      targetKind: "ambiguous",
      scope: "ask",
      namedAddOns: [],
      hasException: false,
      actionClause: "",
    };
  }

  // Merge the action clause(s) (ignoring complaint-only lead-in clauses!)
  let actionClause = actionClauses.join(" ");
  // Remove base item names before checking add-on names (prevents "Cheese" in "Four Cheese" collision)
  let actionWithoutBase = actionClause;
  for (const name of [...baseItemNames].sort((a, b) => b.length - a.length)) {
    const escaped = name.toLowerCase().trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (escaped) actionWithoutBase = actionWithoutBase.replace(new RegExp(escaped, "gi"), " ");
  }

  const hasAddonTarget = addonNoun.test(actionWithoutBase);
  const namedAddOns = appliedOptionNames.length
    ? matchOptionNames(actionWithoutBase, appliedOptionNames)
    : [];
  const hasKeepPizza = keepPizzaClause.test(cleaned);
  const hasWholeItem =
    explicitWholeItemCue.test(actionClause) && !hasKeepPizza && !hasAddonTarget && !namedAddOns.length;

  if (hasWholeItem) {
    return {
      isPriceComplaintOnly: false,
      targetKind: "whole_item",
      scope: "ask",
      namedAddOns: [],
      hasException: false,
      actionClause,
    };
  }

  // Check exceptions inside the action clause ("remove all add-ons except Jalapeno")
  const hasException = actionExceptionCue.test(actionClause);
  let exceptionText: string | undefined;
  if (hasException) {
    const m = actionClause.match(/(?:except|excluding|but\s+not|leaving\s+out|chhod\s*ke|chhodkar|ke\s+alawa|छोड़\s*कर|छोड़के|के\s+अलावा|सिवाय)\s+(.+)$/iu);
    exceptionText = m?.[1]?.trim();
  }

  // Action-local scope precedence:
  // 1. Named add-ons inside action clause (excluding any exception target!)
  // 2. Expensive modifier INSIDE the action clause ("remove all the expensive add-ons" -> highest!)
  // 3. Universal quantifier INSIDE the action clause ("This is expensive. Remove ALL add-ons." -> all!)
  // 4. Ask if unclear.
  const withoutExceptionTail = exceptionText
    ? actionWithoutBase.slice(0, actionWithoutBase.lastIndexOf(exceptionText))
    : actionWithoutBase;
  const actionNamed = appliedOptionNames.length
    ? matchOptionNames(withoutExceptionTail, appliedOptionNames)
    : namedAddOns;

  let scope: RemovalActionAnalysis["scope"] = "ask";
  if (hasException) {
    scope = "ask";
  } else if (actionNamed.length > 0) {
    scope = "named";
  } else if (actionExpensiveModifier.test(withoutExceptionTail)) {
    scope = "highest";
  } else if (actionAllQuantifier.test(withoutExceptionTail) || noExtrasCue.test(withoutExceptionTail)) {
    scope = "all";
  }

  // Strip benign trailing filler after "and"
  actionClause = actionClause.replace(/\s+\band\s*$/i, "").trim();

  return {
    isPriceComplaintOnly: false,
    targetKind: hasAddonTarget || actionNamed.length > 0 || hasKeepPizza ? "addons" : "ambiguous",
    scope,
    namedAddOns: actionNamed,
    hasException,
    exceptionText,
    actionClause,
  };
}

export function isAmbiguousRemovalPronoun(rawText: string) {
  const cleaned = rawText
    .toLowerCase()
    .normalize("NFC")
    .replace(sttFiller, " ")
    .replace(/[,!.।?]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!actionRemovalVerb.test(cleaned)) return false;
  if (addonNoun.test(cleaned)) return false;
  if (explicitWholeItemCue.test(cleaned) && !keepPizzaClause.test(cleaned)) return false;
  return /\b(?:it|them|those|that|this|these|from\s+add|from\s+the\s+cart|isko|isse|unko|unhe|ye|yeh)\b|इसे|इसको|उनको|उन्हें|ये|यह/iu.test(
    cleaned,
  );
}

export function isExplicitWholeItemRemoval(rawText: string) {
  const cleaned = rawText
    .toLowerCase()
    .normalize("NFC")
    .replace(sttFiller, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (addonNoun.test(cleaned) || keepPizzaClause.test(cleaned)) return false;
  return explicitWholeItemCue.test(cleaned);
}

export function isCorrectionRestoreRequest(rawText: string) {
  const cleaned = rawText.toLowerCase().normalize("NFC").replace(sttFiller, " ").trim();
  return (
    /(?:only|just|sirf|bas)\s+(?:to\s+)?remove\s+(?:the\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?).{0,40}\bnot\s+(?:the\s+)?pizza\b/iu.test(
      cleaned,
    ) ||
    /(?:remove|hata)\s+(?:only\s+)?(?:the\s+)?(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?).{0,35}\b(?:not|nahi|nahin)\s+(?:the\s+)?pizza\b/iu.test(
      cleaned,
    ) ||
    /\b(?:you\s+)?(?:deleted|removed)\s+(?:my|the)\s+(?:whole\s+)?pizza\b/iu.test(cleaned) ||
    /(?:maine|humne)\s+sirf\s+(?:add[\s‐‑–-]*ons?|toppings?)\s+hata.{0,25}pizza\s+nahi/iu.test(
      cleaned,
    ) ||
    /मैंने\s+सिर्फ.{0,25}(?:ऐड|एड)[\s‐‑–-]*ऑन.{0,25}(?:पिज़्ज़ा|पिज्जा)\s+नहीं/iu.test(cleaned)
  );
}
