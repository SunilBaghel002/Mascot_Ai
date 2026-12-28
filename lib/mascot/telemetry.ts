import { createHash, randomBytes } from "node:crypto";
import { appendFile } from "node:fs/promises";
import { isMascotDryRun } from "./guards";
import { SYSTEM_PROMPT_VERSION } from "./systemPrompt";

export type MascotTelemetryMode = "stdout" | "file" | "both" | "off";
export type MascotTelemetryEventType = "chat_turn" | "stt" | "tts";

export const SECURITY_VALIDATION_CODES = [
  "PROMPT_INJECTION_DETECTED",
  "PROMPT_INJECTION_BLOCKED",
  "UNTRUSTED_PRICE_FIELD_STRIPPED",
] as const;

export interface MascotTelemetryEvent {
  timestamp: string;
  eventType: MascotTelemetryEventType;
  promptVersion: string;
  sessionIdHash: string;
  turnNumber?: number;
  stateBefore?: string;
  stateAfter?: string;
  transcript?: string;
  toolCalls?: unknown[];
  rejectedToolCalls?: unknown[];
  validationErrors?: string[];
  errorCode?: string;
  mood?: string;
  cartItemCount?: number;
  cartTotal?: number;
  latencyMs: {
    sttMs?: number;
    chatMs?: number;
    ttsMs?: number;
    totalMs?: number;
  };
  cacheHit?: boolean;
  emptyTranscript?: boolean;
  dryRun: boolean;
}

export interface MascotTelemetryInput {
  eventType: MascotTelemetryEventType;
  sessionId?: string;
  promptVersion?: string;
  turnNumber?: number;
  stateBefore?: string;
  stateAfter?: string;
  transcript?: string;
  toolCalls?: unknown[];
  rejectedToolCalls?: unknown[];
  validationErrors?: string[];
  errorCode?: string;
  mood?: string;
  cartItemCount?: number;
  cartTotal?: number;
  latencyMs?: {
    sttMs?: number;
    chatMs?: number;
    ttsMs?: number;
    totalMs?: number;
  };
  cacheHit?: boolean;
  emptyTranscript?: boolean;
  dryRun?: boolean;
}

const DEFAULT_TELEMETRY_PATH = "/tmp/mascot-eval.jsonl";
const MAX_STRING_LENGTH = 500;
const MAX_RECURSION_DEPTH = 6;
const WARN_THROTTLE_MS = 60_000;

// Ephemeral per-process fallback salt (prevents rainbow-table reversal when env is unset)
const PROCESS_SALT = randomBytes(16).toString("hex");
let lastIoWarnAt = 0;

// ── Sensitive Key Sets (case-insensitive) ──
const PHONE_KEYS = new Set(["phone", "mobile", "phonenumber", "contact", "tel"]);
const CUSTOMER_NAME_KEYS = new Set(["savedname", "customername"]);
const ADDRESS_KEYS = new Set(["address", "street", "landmark", "deliveryaddress"]);
const GPS_KEYS = new Set([
  "lat",
  "lng",
  "latitude",
  "longitude",
  "coordinates",
  "gps",
  "location",
]);
const TOKEN_KEYS = new Set([
  "authorization",
  "apikey",
  "secret",
  "token",
  "confirmationtoken",
  "idempotencykey",
]);

// Contexts where a plain `name` key refers to a customer rather than a menu entity
const CUSTOMER_CONTEXT_PARENTS = new Set([
  "customercontext",
  "customerinfo",
  "setcustomerinfo",
  "customer",
]);

// ── Inline Text Redaction Regexes ──
const DATA_AUDIO_REGEX = /^data:audio\/[a-z0-9.+-]+;base64,/i;
const BASE64_LONG_REGEX = /^[A-Za-z0-9+/=]{201,}$/;
const EMAIL_REGEX = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const LAT_LNG_PAIR_REGEX =
  /(?<![\d.])-?\d{1,2}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}(?![\d.])/g;

// Indian mobile numbers: optional +91/91, continuous OR grouped (e.g. 98, 765, 432, 10 or 98765-43210)
const INDIAN_PHONE_CONTINUOUS_REGEX =
  /(?:\+?91[\s,-]*)?(?<!\d)[6-9]\d{9}(?!\d)/g;
const INDIAN_PHONE_GROUPED_REGEX =
  /(?:\+?91[\s,-]*)?(?<!\d)[6-9](?:[\s,-]*\d){7,11}(?!\d)/g;
const DEVANAGARI_PHONE_REGEX =
  /(?<![०-९])[०-९](?:[\s,-]*[०-९]){7,11}(?![०-९])/g;

// Spoken Hindi/Hinglish digit word runs (6+ consecutive digit words, optionally with multipliers)
const SPOKEN_DIGIT_TOKEN =
  "(?:zero|shunya|soonya|one|ek|two|do|three|teen|tin|four|char|chaar|five|panch|paanch|six|che|cheh|chhe|chhah|seven|saat|sat|eight|aath|ath|nine|nau|double|dabal|triple|tripal|शून्य|जीरो|ज़िरो|एक|दो|तीन|चार|पांच|पाँच|छह|छः|छे|सात|आठ|नौ|डबल|ट्रिपल|\\d)";
const SPOKEN_PHONE_RUN_REGEX = new RegExp(
  `(?:^|[\\s,;:.!?।])${SPOKEN_DIGIT_TOKEN}(?:[\\s,]+${SPOKEN_DIGIT_TOKEN}){5,}(?=$|[\\s,;:.!?।])`,
  "giu"
);

function getTelemetryMode(): MascotTelemetryMode {
  const enabledEnv = process.env.MASCOT_TELEMETRY_ENABLED?.trim().toLowerCase();
  if (enabledEnv === "false" || enabledEnv === "0" || enabledEnv === "off") {
    return "off";
  }

  const modeEnv = process.env.MASCOT_TELEMETRY_MODE?.trim().toLowerCase();
  if (
    modeEnv === "stdout" ||
    modeEnv === "file" ||
    modeEnv === "both" ||
    modeEnv === "off"
  ) {
    return modeEnv;
  }

  return process.env.NODE_ENV === "production" ? "stdout" : "file";
}

function getTelemetryPath(): string {
  const configured = process.env.MASCOT_TELEMETRY_PATH?.trim();
  return configured || DEFAULT_TELEMETRY_PATH;
}

function getTelemetrySalt(): string {
  const configured = process.env.MASCOT_TELEMETRY_SALT?.trim();
  return configured || PROCESS_SALT;
}

/**
 * Deterministically hashes a sessionId with SHA-256 + salt (first 16 hex chars).
 * Raw session IDs are never written to telemetry output.
 */
export function hashSessionId(sessionId: string): string {
  const safeId = sessionId?.trim() || "anonymous";
  const digest = createHash("sha256")
    .update(`${getTelemetrySalt()}:${safeId}`)
    .digest("hex");
  return digest.slice(0, 16);
}

function isBinaryOrBlob(value: unknown): boolean {
  if (value === null || typeof value !== "object") return false;
  if (typeof Buffer !== "undefined" && Buffer.isBuffer(value)) return true;
  if (value instanceof Uint8Array || value instanceof ArrayBuffer) return true;
  if (ArrayBuffer.isView(value)) return true;
  if (typeof Blob !== "undefined" && value instanceof Blob) return true;
  return false;
}

function countDigits(input: string): number {
  let count = 0;
  for (const ch of input) {
    if ((ch >= "0" && ch <= "9") || (ch >= "०" && ch <= "९")) {
      count++;
    }
  }
  return count;
}

/**
 * Redacts PII patterns inline within strings while preserving menu names, ₹ prices,
 * and mock order numbers like TEST-YYMMDD501.
 */
export function redactInlineText(raw: string): string {
  if (!raw) return raw;

  if (DATA_AUDIO_REGEX.test(raw)) {
    return "[AUDIO_DROPPED]";
  }

  const trimmed = raw.trim();
  if (trimmed.length > 200 && BASE64_LONG_REGEX.test(trimmed)) {
    return "[AUDIO_DROPPED]";
  }

  let text = raw;

  // 1. Emails
  text = text.replace(EMAIL_REGEX, "[EMAIL_REDACTED]");

  // 2. Decimal lat/lng coordinate pairs
  text = text.replace(LAT_LNG_PAIR_REGEX, "[GPS_REDACTED]");

  // 3. Devanagari digit phone runs (8-12 digits)
  text = text.replace(DEVANAGARI_PHONE_REGEX, (match) => {
    const digits = countDigits(match);
    return digits >= 8 && digits <= 12 ? "[PHONE_REDACTED]" : match;
  });

  // 4. Continuous Indian mobile numbers (including +91)
  text = text.replace(INDIAN_PHONE_CONTINUOUS_REGEX, "[PHONE_REDACTED]");

  // 5. Grouped/separated Indian mobile numbers (e.g., "98, 765, 432, 10", "98765 43210")
  text = text.replace(INDIAN_PHONE_GROUPED_REGEX, (match) => {
    // Avoid touching mock order numbers or currency prices
    if (match.includes("₹")) return match;
    const digits = countDigits(match);
    return digits >= 8 && digits <= 12 ? "[PHONE_REDACTED]" : match;
  });

  // 6. Spoken Hindi/Hinglish digit word sequences (6+ consecutive digit words)
  text = text.replace(SPOKEN_PHONE_RUN_REGEX, (match) => {
    const leading = /^[\s,;:.!?।]/.test(match) ? match[0] : "";
    return `${leading}[PHONE_REDACTED]`;
  });

  // 7. Hard cap individual strings at 500 chars
  if (text.length > MAX_STRING_LENGTH) {
    return `${text.slice(0, MAX_STRING_LENGTH - 3)}...`;
  }

  return text;
}

function redactKeyValue(
  key: string,
  value: unknown,
  parentKey: string,
  toolNameContext: string | undefined,
  depth: number,
  seen: WeakSet<object>
): unknown {
  const lowerKey = key.toLowerCase();
  const lowerParent = parentKey.toLowerCase();

  if (PHONE_KEYS.has(lowerKey)) return "[PHONE_REDACTED]";
  if (CUSTOMER_NAME_KEYS.has(lowerKey)) return "[NAME_REDACTED]";
  if (ADDRESS_KEYS.has(lowerKey)) return "[ADDRESS_REDACTED]";
  if (GPS_KEYS.has(lowerKey)) return "[GPS_REDACTED]";
  if (TOKEN_KEYS.has(lowerKey)) return "[TOKEN_REDACTED]";

  // Redact plain `name` ONLY inside customer objects or setCustomerInfo tool args
  if (
    lowerKey === "name" &&
    (CUSTOMER_CONTEXT_PARENTS.has(lowerParent) ||
      toolNameContext?.toLowerCase() === "setcustomerinfo")
  ) {
    return "[NAME_REDACTED]";
  }

  // Propagate tool name when walking `{ name: "setCustomerInfo", args: { ... } }`
  const nextToolContext =
    lowerKey === "args" && toolNameContext ? toolNameContext : undefined;

  return redactPIIInternal(value, key, nextToolContext, depth + 1, seen);
}

function redactPIIInternal(
  value: unknown,
  parentKey: string,
  toolNameContext: string | undefined,
  depth: number,
  seen: WeakSet<object>
): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === "string") {
    return redactInlineText(value);
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  if (typeof value === "bigint") {
    return value.toString();
  }

  if (typeof value === "function" || typeof value === "symbol") {
    return undefined;
  }

  if (isBinaryOrBlob(value)) {
    return "[AUDIO_DROPPED]";
  }

  if (depth >= MAX_RECURSION_DEPTH) {
    return "[MAX_DEPTH]";
  }

  if (typeof value !== "object") {
    return String(value);
  }

  if (seen.has(value)) {
    return "[CIRCULAR]";
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) =>
      redactPIIInternal(item, parentKey, toolNameContext, depth + 1, seen)
    );
  }

  const record = value as Record<string, unknown>;
  const currentToolName =
    typeof record.name === "string" && "args" in record
      ? record.name
      : toolNameContext;

  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(record)) {
    out[k] = redactKeyValue(k, v, parentKey, currentToolName, depth, seen);
  }
  return out;
}

/**
 * Recursively strips binary/audio blobs, sensitive PII fields, and inline PII patterns
 * with circular-reference protection and max depth 6.
 */
export function redactPII<T = unknown>(value: T): T {
  return redactPIIInternal(value, "", undefined, 0, new WeakSet<object>()) as T;
}

function warnIoThrottled(message: string): void {
  const now = Date.now();
  if (now - lastIoWarnAt < WARN_THROTTLE_MS) return;
  lastIoWarnAt = now;
  console.warn(`[Mascot Telemetry] ${message}`);
}

/**
 * Resets the I/O warning throttle (used in unit tests).
 */
export function resetTelemetryWarningThrottle(): void {
  lastIoWarnAt = 0;
}

function cleanNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

/**
 * Builds a strict allowlist MascotTelemetryEvent — never spreads raw req/res objects.
 */
export function buildTelemetryEvent(
  input: MascotTelemetryInput
): MascotTelemetryEvent {
  const sttMs = cleanNumber(input.latencyMs?.sttMs);
  const chatMs = cleanNumber(input.latencyMs?.chatMs);
  const ttsMs = cleanNumber(input.latencyMs?.ttsMs);
  const totalMs = cleanNumber(input.latencyMs?.totalMs);

  const latencyMs: MascotTelemetryEvent["latencyMs"] = {};
  if (sttMs !== undefined) latencyMs.sttMs = sttMs;
  if (chatMs !== undefined) latencyMs.chatMs = chatMs;
  if (ttsMs !== undefined) latencyMs.ttsMs = ttsMs;
  if (totalMs !== undefined) latencyMs.totalMs = totalMs;

  const event: MascotTelemetryEvent = {
    timestamp: new Date().toISOString(),
    eventType: input.eventType,
    promptVersion: input.promptVersion || SYSTEM_PROMPT_VERSION,
    sessionIdHash: hashSessionId(input.sessionId || "anonymous"),
    latencyMs,
    dryRun: input.dryRun ?? isMascotDryRun(),
  };

  if (typeof input.turnNumber === "number" && Number.isFinite(input.turnNumber)) {
    event.turnNumber = input.turnNumber;
  }
  if (typeof input.stateBefore === "string" && input.stateBefore) {
    event.stateBefore = redactInlineText(input.stateBefore);
  }
  if (typeof input.stateAfter === "string" && input.stateAfter) {
    event.stateAfter = redactInlineText(input.stateAfter);
  }
  if (typeof input.transcript === "string") {
    event.transcript = redactInlineText(input.transcript);
  }
  if (Array.isArray(input.toolCalls)) {
    event.toolCalls = redactPII(input.toolCalls) as unknown[];
  }
  if (Array.isArray(input.rejectedToolCalls)) {
    event.rejectedToolCalls = redactPII(input.rejectedToolCalls) as unknown[];
  }
  if (Array.isArray(input.validationErrors)) {
    event.validationErrors = input.validationErrors
      .filter((e): e is string => typeof e === "string")
      .map((e) => redactInlineText(e));
  }
  if (typeof input.errorCode === "string" && input.errorCode) {
    event.errorCode = input.errorCode;
  }
  if (typeof input.mood === "string" && input.mood) {
    event.mood = input.mood;
  }
  if (
    typeof input.cartItemCount === "number" &&
    Number.isFinite(input.cartItemCount)
  ) {
    event.cartItemCount = input.cartItemCount;
  }
  if (typeof input.cartTotal === "number" && Number.isFinite(input.cartTotal)) {
    event.cartTotal = input.cartTotal;
  }
  if (typeof input.cacheHit === "boolean") {
    event.cacheHit = input.cacheHit;
  }
  if (typeof input.emptyTranscript === "boolean") {
    event.emptyTranscript = input.emptyTranscript;
  }

  return event;
}

/**
 * Fire-and-forget anonymized telemetry logger.
 * Never throws and never blocks HTTP responses.
 */
export function logMascotEvent(input: MascotTelemetryInput): void {
  try {
    const mode = getTelemetryMode();
    if (mode === "off") return;

    const event = buildTelemetryEvent(input);
    const line = JSON.stringify(event);

    if (mode === "stdout" || mode === "both") {
      console.log(line);
    }

    if (mode === "file" || mode === "both") {
      const targetPath = getTelemetryPath();
      void appendFile(targetPath, `${line}\n`, "utf8").catch((err) => {
        const msg = err instanceof Error ? err.message : "unknown write error";
        warnIoThrottled(`Failed to append telemetry to ${targetPath}: ${msg}`);
      });
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown telemetry error";
    warnIoThrottled(`Telemetry serialization failed: ${msg}`);
  }
}

/**
 * Alias for chat turn telemetry logging.
 */
export function logMascotTurn(
  input: Omit<MascotTelemetryInput, "eventType"> & {
    eventType?: MascotTelemetryEventType;
  }
): void {
  logMascotEvent({ ...input, eventType: input.eventType ?? "chat_turn" });
}
