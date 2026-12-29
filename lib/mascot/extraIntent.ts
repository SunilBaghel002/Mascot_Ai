import type { MascotCartItemSnapshot } from "@/types/mascot";

export const removalVerb =
  /\b(?:remove|delete|drop|strip|clear|take off|take out|hata(?:o|do|de|na|kar)?|hatta|hat\s+(?:ja|jaye|jaaye|jane|jaane)|nikaal|nikal|hataye)\b|हटा|हटाओ|हट\s*जा|निकाल|रिमूव|रिमुव|डिलीट/iu;

export const extra =
  /add[\s‐‑–-]*ons?\b|addons?\b|add[\s‐‑–-]*ऑन|toppings?\b|\bextras?\b|(?:ऐड|एड|एड्)[\s‐‑–-]*(?:[ऑओ]न|on)|टॉपिंग|एक्स्ट्रा/iu;

export const costly =
  /expensive|pricie(?:r|st)|costl(?:y|iest)|highest[- ]priced?|premium|m[ae]h?[aei]?ng[aeiy]|मह[ंँ]?ग|प्रीमियम/iu;

export const allScope =
  /\b(?:all|every|each|complete(?:ly)?|sab|sabhi|saare|sare|jitne\s+bhi|saare\s+ke\s+saare|sare\s+ke\s+sare)\b|(?<![\u0900-\u097F])(?:सभी|सारे\s+के\s+सारे|सारे|सब(?!से)|जितने\s+भी|कम्प्लीट|कंप्लीट|पूरे)(?![\u0900-\u097F])/iu;

export const doubleVerb =
  /\b(?:double(?:d)?|twice|2\s*x|x\s*2|multiply(?:\s+by)?\s+2|times\s+2|dugn[aei]?|dogun[aei]?|do\s*gun[aei]?)\b|दोगुन[ाेी]?|दो\s*गुन[ाेी]?|डबल|2\s*गुना|दो\s*गुना/iu;

export const setOneIntent =
  /(?:\b(?:qty|quantity|count)\b|क्वांटिटी|मात्रा)[^.!?\n]{0,20}(?:\b(?:to|as|at|ko|par)?\s*(?:1|one|ek)\b|को\s*(?:1|एक)|(?:1|एक)\s*(?:kar|कर))|\b(?:reduce|reset|bring|make|set)\b[^.!?\n]{0,35}\b(?:to|as|at)?\s*(?:1|one|each\s+1)\b|\bek[\s‐‑–-]*ek\s+kar\s*(?:do|de|dena|dijiye)\b|एक[\s‐‑–-]*एक\s*कर\s*(?:दो|दे|देना|दीजिए)|(?:1|एक)[\s‐‑–-]*(?:1|एक)?\s*कर\s*(?:दो|दे|देना|दीजिए)/iu;

const onlyBaseWanted =
  /(?:\b(?:bas|sirf|only|just)\b|बस|सिर्फ|केवल)[^.!?\n]{0,35}(?:\bpizza\b|\bitem\b|\bburger\b|पिज़्ज़ा|पिज्जा|आइटम|बर्गर)[^.!?\n]{0,25}(?:\bchahiye\b|\bwant\b|\bplease\b|\bnothing\s+else\b|\baur\s+kuch\s+nahi\b|चाहिए|और\s+कुछ\s+नहीं|कुछ\s+नहीं)|\bno\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b|\bbina\s+(?:add[\s‐‑–-]*ons?|addons?|toppings?|extras?)\b|बिना\s+(?:ऐड|एड)[\s‐‑–-]*ऑन/iu;

const baseItemTarget = /\b(?:pizza|item|burger)\s+(?:ki\s+)?(?:qty|quantity)\b|पिज़्ज़ा\s+की\s+(?:क्वांटिटी|मात्रा)|पिज्जा\s+की\s+(?:क्वांटिटी|मात्रा)|\bdouble\s+(?:the\s+|my\s+|this\s+)?(?:pizza|item|burger)\b/iu;

const ackOnly =
  /^(?:great|ok|okay|fine|cool|nice|good|awesome|perfect|thanks|thank\s+you|yes|yeah|yep|sure|haan|han|ji|theek\s+hai|thik\s+hai|accha|achha|badiya|badhiya|shukriya|dhanyavaad|dhanyawad|अच्छा|ठीक\s+है|बढ़िया|हाँ|हां|जी|धन्यवाद)[.!,।?\s]*$/iu;

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function matchesToken(text: string, token: string) {
  const lower = token.toLowerCase().trim();
  if (!lower) return false;
  const escaped = escapeRegExp(lower);
  const pattern =
    /^[a-z0-9]/.test(lower) && /[a-z0-9]$/.test(lower)
      ? new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, "i")
      : new RegExp(escaped, "i");
  return pattern.test(text);
}

export function isPureAcknowledgment(text: string) {
  return ackOnly.test(text.trim());
}

export function isOnlyBaseWanted(text: string, cart: MascotCartItemSnapshot[]) {
  if (!cart.some((l) => l.addOns.length > 0)) return false;
  // Never steal a fresh "order/add the most expensive pizza" command.
  if (costly.test(text) && /\b(?:order|add)\b|ऑर्डर|मंगवा/iu.test(text)) return false;
  return onlyBaseWanted.test(text);
}

export function isExtraRemoval(text: string, cart: MascotCartItemSnapshot[]) {
  if (isOnlyBaseWanted(text, cart)) return true;
  if (!removalVerb.test(text)) return false;
  if (extra.test(text)) return true;
  // "Remove the expensive ones" (including "from this pizza"), not "remove my expensive pizza".
  const directPizzaRemoval =
    /(?:remove|delete|drop|take off|take out|hata(?:o|do|de|na|kar)?|nikaal|nikal)\s+(?:the\s+|my\s+|this\s+)?(?:(?:most\s+)?expensive|costly|priciest|premium|m[ae]h?[aei]?ng[aeiy]|मह[ंँ]?ग|प्रीमियम)\s+(?:pizza|पिज्ज|पिज़्ज)/iu;
  if (costly.test(text) && /ones\b|wale\b|वाले|वाली/iu.test(text) && !directPizzaRemoval.test(text))
    return true;
  const lower = text.toLowerCase();
  return cart.some((line) =>
    line.addOns.some(
      (a) =>
        matchesToken(lower, a.name) && !line.name.toLowerCase().includes(a.name.toLowerCase()),
    ),
  );
}

export function isExtraQuantityEdit(text: string, cart: MascotCartItemSnapshot[]) {
  if (!cart.some((l) => l.addOns.length > 0)) return false;
  // Ignore fresh "add the most expensive pizza with double add-ons" creation commands.
  if (
    /\b(?:order|add)\b|ऑर्डर|डाल\s*दो|जोड़\s*दो/iu.test(text) &&
    costly.test(text) &&
    /\bpizzas?\b|पिज़्ज़ा|पिज्जा/iu.test(text)
  ) {
    return false;
  }
  const hasAddonMention = extra.test(text);
  const hasQtyOp = doubleVerb.test(text) || setOneIntent.test(text);
  if (!hasQtyOp) return false;
  // Distinguish pizza quantity edits ("double the pizza", "pizza ki quantity 2") from add-on edits.
  if (!hasAddonMention && baseItemTarget.test(text)) return false;
  if (hasAddonMention) return true;
  return false;
}

export function isContradictoryExtraRequest(text: string, cart: MascotCartItemSnapshot[]) {
  if (!cart.some((l) => l.addOns.length > 0)) return false;
  if (!extra.test(text)) return false;
  const hasRemove = removalVerb.test(text);
  const hasSetOne = setOneIntent.test(text);
  const hasDouble = doubleVerb.test(text);
  return hasRemove && (hasSetOne || hasDouble);
}
