import { createHash, randomBytes } from "node:crypto";
import { getISTDateTime } from "@/lib/utils/timeHelper";
import type { MascotCartItemSnapshot } from "@/types/mascot";

// ── Constants ──
export const MAX_SESSION_TURNS = 25;
export const SESSION_INACTIVITY_TIMEOUT_MS = 90_000;
export const INACTIVITY_TIMEOUT_MS = SESSION_INACTIVITY_TIMEOUT_MS;
export const IDLE_TIMEOUT_SEC = Math.round(SESSION_INACTIVITY_TIMEOUT_MS / 1000);
const RATE_LIMIT_CLEANUP_INTERVAL_MS = 60_000;
const MAX_RATE_LIMIT_ENTRIES = 5_000;
const MAX_SESSION_ENTRIES = 5_000;
const CONFIRMATION_TOKEN_TTL_MS = 10 * 60_000; // 10 minutes
const DUPLICATE_CART_COOLDOWN_MS = 60_000; // 60 seconds
const SESSION_RETENTION_MS = 60 * 60_000; // 1 hour

const ROUTE_RL_ENV_MAP: Record<string, string> = {
  "mascot-menu-context": "MASCOT_RL_MENU_MAX",
  "mascot-stt": "MASCOT_RL_STT_MAX",
  "mascot-chat": "MASCOT_RL_CHAT_MAX",
  "mascot-tts": "MASCOT_RL_TTS_MAX",
};

export function resolveRouteRateLimit(bucket: string, defaultMax: number): number {
  const envName = ROUTE_RL_ENV_MAP[bucket];
  if (!envName) return defaultMax;
  const raw = process.env[envName]?.trim();
  if (!raw) return defaultMax;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : defaultMax;
}

// ── Sliding-Window IP Rate Limiter ──
export interface RateLimitOptions {
  windowMs?: number;
  maxRequests?: number;
  bucket?: string;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  resetAt: number;
  retryAfterMs: number;
}

const rateLimitStore = new Map<string, number[]>();
let lastRateLimitPrune = 0;

function pruneRateLimitStore(now: number, maxWindowMs: number, force = false): void {
  if (
    !force &&
    rateLimitStore.size < MAX_RATE_LIMIT_ENTRIES &&
    now - lastRateLimitPrune < RATE_LIMIT_CLEANUP_INTERVAL_MS
  ) {
    return;
  }
  lastRateLimitPrune = now;
  const cutoff = now - Math.max(maxWindowMs, 60_000);
  for (const [key, timestamps] of rateLimitStore.entries()) {
    const active = timestamps.filter((t) => t > cutoff);
    if (active.length === 0) {
      rateLimitStore.delete(key);
    } else {
      rateLimitStore.set(key, active);
    }
  }
  // Bounded eviction guard if traffic floods unique IPs within a single window
  if (rateLimitStore.size > MAX_RATE_LIMIT_ENTRIES) {
    const excess = rateLimitStore.size - MAX_RATE_LIMIT_ENTRIES;
    let removed = 0;
    for (const key of rateLimitStore.keys()) {
      rateLimitStore.delete(key);
      removed++;
      if (removed >= excess) break;
    }
  }
}

export function getClientIp(headers: Headers): string {
  const forwarded = headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "unknown";
}

export function checkRateLimit(
  ip: string,
  options: RateLimitOptions = {}
): RateLimitResult {
  const windowMs = options.windowMs ?? 60_000;
  const maxRequests = options.maxRequests ?? 60;
  const bucket = options.bucket ?? "default";
  const key = `${bucket}:${ip}`;
  const now = Date.now();

  pruneRateLimitStore(now, windowMs);

  const cutoff = now - windowMs;
  const existing = (rateLimitStore.get(key) ?? []).filter((t) => t > cutoff);

  if (existing.length >= maxRequests) {
    const oldest = existing[0] ?? now;
    const resetAt = oldest + windowMs;
    rateLimitStore.set(key, existing);
    return {
      allowed: false,
      remaining: 0,
      resetAt,
      retryAfterMs: Math.max(0, resetAt - now),
    };
  }

  existing.push(now);
  rateLimitStore.set(key, existing);

  return {
    allowed: true,
    remaining: Math.max(0, maxRequests - existing.length),
    resetAt: (existing[0] ?? now) + windowMs,
    retryAfterMs: 0,
  };
}

// ── Session Turn & Inactivity Guard ──
interface SessionRecord {
  turns: number;
  createdAt: number;
  lastActivityAt: number;
  consecutiveEnglishTurns?: number;
  lastOrderCancelled?: boolean;
}

export interface SessionGuardResult {
  allowed: boolean;
  turnsUsed: number;
  turnsRemaining: number;
  idleMs: number;
  isInactive: boolean;
  inactivityPaused: boolean;
  idleTimeoutSec: number;
  lastActivityAt: number;
}

const sessionStore = new Map<string, SessionRecord>();

function pruneSessions(now: number): void {
  const cutoff = now - SESSION_RETENTION_MS;
  for (const [id, record] of sessionStore.entries()) {
    if (record.lastActivityAt < cutoff) {
      sessionStore.delete(id);
    }
  }
  if (sessionStore.size > MAX_SESSION_ENTRIES) {
    const excess = sessionStore.size - MAX_SESSION_ENTRIES;
    let removed = 0;
    for (const id of sessionStore.keys()) {
      sessionStore.delete(id);
      removed++;
      if (removed >= excess) break;
    }
  }
}

/**
 * Forces immediate pruning of expired rate-limit, session, and confirmation token entries.
 */
export function pruneExpiredGuards(now = Date.now()): {
  rateLimitEntries: number;
  sessionEntries: number;
  tokenEntries: number;
} {
  pruneRateLimitStore(now, 60_000, true);
  pruneSessions(now);
  pruneConfirmationEntries(now);
  return {
    rateLimitEntries: rateLimitStore.size,
    sessionEntries: sessionStore.size,
    tokenEntries: tokenRegistry.size,
  };
}

export function getGuardStoreSizes(): {
  rateLimitEntries: number;
  sessionEntries: number;
  tokenEntries: number;
} {
  return {
    rateLimitEntries: rateLimitStore.size,
    sessionEntries: sessionStore.size,
    tokenEntries: tokenRegistry.size,
  };
}

export function checkAndRecordSessionTurn(sessionId: string): SessionGuardResult {
  const now = Date.now();
  if (sessionStore.size > 500) {
    pruneSessions(now);
  }

  const existing = sessionStore.get(sessionId);
  if (!existing) {
    const created: SessionRecord = {
      turns: 1,
      createdAt: now,
      lastActivityAt: now,
    };
    sessionStore.set(sessionId, created);
    return {
      allowed: true,
      turnsUsed: 1,
      turnsRemaining: MAX_SESSION_TURNS - 1,
      idleMs: 0,
      isInactive: false,
      inactivityPaused: false,
      idleTimeoutSec: IDLE_TIMEOUT_SEC,
      lastActivityAt: now,
    };
  }

  const idleMs = now - existing.lastActivityAt;
  const isInactive = idleMs >= SESSION_INACTIVITY_TIMEOUT_MS;

  if (existing.turns >= MAX_SESSION_TURNS) {
    return {
      allowed: false,
      turnsUsed: existing.turns,
      turnsRemaining: 0,
      idleMs,
      isInactive,
      inactivityPaused: isInactive,
      idleTimeoutSec: IDLE_TIMEOUT_SEC,
      lastActivityAt: existing.lastActivityAt,
    };
  }

  existing.turns += 1;
  existing.lastActivityAt = now;

  return {
    allowed: true,
    turnsUsed: existing.turns,
    turnsRemaining: Math.max(0, MAX_SESSION_TURNS - existing.turns),
    idleMs,
    isInactive,
    inactivityPaused: isInactive,
    idleTimeoutSec: IDLE_TIMEOUT_SEC,
    lastActivityAt: now,
  };
}

export function getSessionStatus(sessionId: string): SessionGuardResult {
  const now = Date.now();
  const existing = sessionStore.get(sessionId);
  if (!existing) {
    return {
      allowed: true,
      turnsUsed: 0,
      turnsRemaining: MAX_SESSION_TURNS,
      idleMs: 0,
      isInactive: false,
      inactivityPaused: false,
      idleTimeoutSec: IDLE_TIMEOUT_SEC,
      lastActivityAt: now,
    };
  }
  const idleMs = now - existing.lastActivityAt;
  const isInactive = idleMs >= SESSION_INACTIVITY_TIMEOUT_MS;
  return {
    allowed: existing.turns < MAX_SESSION_TURNS,
    turnsUsed: existing.turns,
    turnsRemaining: Math.max(0, MAX_SESSION_TURNS - existing.turns),
    idleMs,
    isInactive,
    inactivityPaused: isInactive,
    idleTimeoutSec: IDLE_TIMEOUT_SEC,
    lastActivityAt: existing.lastActivityAt,
  };
}

export function getConsecutiveEnglishTurns(sessionId: string): number {
  return sessionStore.get(sessionId)?.consecutiveEnglishTurns ?? 0;
}

/**
 * Tracks consecutive pure-English turns per sessionId (resets to 0 on Hindi/Hinglish).
 */
export function recordSessionEnglishTurn(
  sessionId: string,
  isPureEnglish: boolean
): number {
  const now = Date.now();
  let rec = sessionStore.get(sessionId);
  if (!rec) {
    rec = {
      turns: 0,
      createdAt: now,
      lastActivityAt: now,
      consecutiveEnglishTurns: 0,
    };
    sessionStore.set(sessionId, rec);
  }
  rec.consecutiveEnglishTurns = isPureEnglish
    ? (rec.consecutiveEnglishTurns ?? 0) + 1
    : 0;
  return rec.consecutiveEnglishTurns;
}

export function resetSessionGuard(sessionId?: string): void {
  if (sessionId) {
    sessionStore.delete(sessionId);
    return;
  }
  sessionStore.clear();
}

// ── Idempotency / Double-Confirmation Guard ──
export type ConfirmationTokenStatus = "issued" | "in_flight" | "consumed" | "invalidated";

export type ConfirmationRejectReason =
  | "DUPLICATE_TOKEN"
  | "DUPLICATE_CART_ORDER"
  | "TOKEN_EXPIRED"
  | "FORGED_TOKEN"
  | "WRONG_SESSION"
  | "CART_HASH_MISMATCH"
  | "TOKEN_INVALIDATED";

interface TokenRecord {
  sessionId: string;
  cartHash: string;
  issuedAt: number;
  expiresAt: number;
  status: ConfirmationTokenStatus;
  orderNumber?: string;
}

const tokenRegistry = new Map<string, TokenRecord>();
const usedCartHashesBySession = new Map<
  string,
  { hash: string; usedAt: number; orderNumber?: string }
>();

function pruneConfirmationEntries(now: number): void {
  for (const [token, entry] of tokenRegistry.entries()) {
    if (now > entry.expiresAt + DUPLICATE_CART_COOLDOWN_MS) {
      tokenRegistry.delete(token);
    }
  }
  const hashCutoff = now - DUPLICATE_CART_COOLDOWN_MS;
  for (const [key, entry] of usedCartHashesBySession.entries()) {
    if (entry.usedAt < hashCutoff) {
      usedCartHashesBySession.delete(key);
    }
  }
}

/**
 * Issues a single-use cryptographic confirmation token when entering FINAL_SUMMARY.
 */
export function issueConfirmationToken(
  sessionId: string,
  cartHash: string,
  ttlMs = CONFIRMATION_TOKEN_TTL_MS
): string {
  const now = Date.now();
  pruneConfirmationEntries(now);
  const token = `cfm_${randomBytes(16).toString("hex")}`;
  tokenRegistry.set(token, {
    sessionId,
    cartHash,
    issuedAt: now,
    expiresAt: now + ttlMs,
    status: "issued",
  });
  return token;
}

export function getConfirmationTokenRecord(token: string): TokenRecord | undefined {
  return tokenRegistry.get(token);
}

export function markSessionOrderCancelled(
  sessionId: string,
  cancelled: boolean
): void {
  const now = Date.now();
  let rec = sessionStore.get(sessionId);
  if (!rec) {
    rec = {
      turns: 0,
      createdAt: now,
      lastActivityAt: now,
      lastOrderCancelled: cancelled,
    };
    sessionStore.set(sessionId, rec);
    return;
  }
  rec.lastOrderCancelled = cancelled;
}

export function isSessionOrderCancelled(sessionId: string): boolean {
  return Boolean(sessionStore.get(sessionId)?.lastOrderCancelled);
}

/**
 * Invalidates ALL unconsumed "issued" AND "in_flight" tokens for a session
 * (called on any cart/customer edit, confirmation decline, or explicit cancel).
 */
export function invalidateSessionConfirmationTokens(sessionId: string): number {
  let count = 0;
  for (const entry of tokenRegistry.values()) {
    if (
      entry.sessionId === sessionId &&
      (entry.status === "issued" || entry.status === "in_flight")
    ) {
      entry.status = "invalidated";
      count++;
    }
  }
  return count;
}

export function isIssuedConfirmationTokenValid(
  token: string,
  sessionId: string,
  cartHash: string
): boolean {
  const now = Date.now();
  pruneConfirmationEntries(now);
  const entry = tokenRegistry.get(token);
  if (!entry) return false;
  if (entry.status !== "issued") return false;
  if (now > entry.expiresAt) return false;
  return entry.sessionId === sessionId && entry.cartHash === cartHash;
}

export interface CartHashCustomerBinding {
  orderType?: string;
  phone?: string;
  address?: string;
}

export function computeCartHash(
  cartSnapshot: MascotCartItemSnapshot[],
  customer?: CartHashCustomerBinding
): string {
  const canonical = {
    items: cartSnapshot
      .map((item) => ({
        menuItemId: item.menuItemId,
        variantId: item.variantId ?? "",
        quantity: item.quantity,
        addOns: [...item.addOns]
          .map((a) => `${a.id}:${a.quantity}`)
          .sort(),
      }))
      .sort((a, b) =>
        `${a.menuItemId}|${a.variantId}`.localeCompare(
          `${b.menuItemId}|${b.variantId}`
        )
      ),
    ...(customer
      ? {
          orderType: customer.orderType ?? "",
          phone: customer.phone ?? "",
          address: (customer.address ?? "").trim().toLowerCase(),
        }
      : {}),
  };

  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex")
    .slice(0, 24);
}

export function isConfirmationTokenUsed(token: string): boolean {
  const now = Date.now();
  pruneConfirmationEntries(now);
  const entry = tokenRegistry.get(token);
  if (!entry) return false;
  return entry.status === "consumed" || entry.status === "in_flight" || entry.status === "invalidated";
}

/**
 * Atomically transitions an "issued" token -> "in_flight" so ONLY ONE concurrent
 * confirmation request can win. Returns existingOrderNumber on duplicate confirms.
 */
export function beginConfirmationConsumption(
  token: string,
  cartHash: string,
  sessionId: string
): {
  accepted: boolean;
  reason?: ConfirmationRejectReason;
  existingOrderNumber?: string;
} {
  const now = Date.now();
  pruneConfirmationEntries(now);

  if (!token) {
    return { accepted: false, reason: "FORGED_TOKEN" };
  }

  const entry = tokenRegistry.get(token);
  if (!entry) {
    return { accepted: false, reason: "FORGED_TOKEN" };
  }
  if (entry.status === "consumed" || entry.status === "in_flight") {
    return {
      accepted: false,
      reason: "DUPLICATE_TOKEN",
      ...(entry.orderNumber ? { existingOrderNumber: entry.orderNumber } : {}),
    };
  }
  if (entry.status === "invalidated") {
    return { accepted: false, reason: "TOKEN_INVALIDATED" };
  }
  if (now > entry.expiresAt) {
    entry.status = "invalidated";
    return { accepted: false, reason: "TOKEN_EXPIRED" };
  }
  if (entry.sessionId !== sessionId) {
    return { accepted: false, reason: "WRONG_SESSION" };
  }
  if (entry.cartHash !== cartHash) {
    return { accepted: false, reason: "CART_HASH_MISMATCH" };
  }

  // Cooldown check: block a DIFFERENT token for identical (sessionId, cartHash) within 60s
  const hashKey = `${sessionId}:${cartHash}`;
  const recentOrder = usedCartHashesBySession.get(hashKey);
  if (recentOrder && now - recentOrder.usedAt < DUPLICATE_CART_COOLDOWN_MS) {
    return {
      accepted: false,
      reason: "DUPLICATE_CART_ORDER",
      ...(recentOrder.orderNumber ? { existingOrderNumber: recentOrder.orderNumber } : {}),
    };
  }

  // Synchronous lock: flip status to in_flight atomically!
  entry.status = "in_flight";
  usedCartHashesBySession.set(hashKey, { hash: cartHash, usedAt: now });
  return { accepted: true };
}

/**
 * Marks an "in_flight" confirmation token as "consumed" with its resulting orderNumber.
 */
export function finalizeConfirmationConsumption(
  token: string,
  orderNumber: string
): void {
  const entry = tokenRegistry.get(token);
  if (!entry) return;
  entry.status = "consumed";
  entry.orderNumber = orderNumber;
  const hashKey = `${entry.sessionId}:${entry.cartHash}`;
  const existing = usedCartHashesBySession.get(hashKey);
  if (existing) {
    existing.orderNumber = orderNumber;
  }
}

/**
 * Backward-compatible atomic consume helper used across guards/validators/tests.
 */
export function consumeConfirmationToken(
  token: string,
  cartHash: string,
  sessionId?: string
): {
  accepted: boolean;
  reason?: ConfirmationRejectReason;
  existingOrderNumber?: string;
} {
  const now = Date.now();
  pruneConfirmationEntries(now);

  if (!token) {
    return { accepted: false, reason: "DUPLICATE_TOKEN" };
  }

  const existing = tokenRegistry.get(token);
  if (existing) {
    if (existing.status === "consumed" || existing.status === "in_flight") {
      return {
        accepted: false,
        reason: "DUPLICATE_TOKEN",
        ...(existing.orderNumber ? { existingOrderNumber: existing.orderNumber } : {}),
      };
    }
    if (existing.status === "invalidated") {
      return { accepted: false, reason: "DUPLICATE_TOKEN" };
    }
    if (now > existing.expiresAt) {
      existing.status = "invalidated";
      return { accepted: false, reason: "TOKEN_EXPIRED" };
    }
    if (sessionId && existing.sessionId !== sessionId) {
      return { accepted: false, reason: "WRONG_SESSION" };
    }
    if (existing.cartHash !== cartHash) {
      return { accepted: false, reason: "CART_HASH_MISMATCH" };
    }
  }

  if (sessionId) {
    const hashKey = `${sessionId}:${cartHash}`;
    const recent = usedCartHashesBySession.get(hashKey);
    if (recent && now - recent.usedAt < DUPLICATE_CART_COOLDOWN_MS) {
      return {
        accepted: false,
        reason: "DUPLICATE_CART_ORDER",
        ...(recent.orderNumber ? { existingOrderNumber: recent.orderNumber } : {}),
      };
    }
    usedCartHashesBySession.set(hashKey, { hash: cartHash, usedAt: now });
  }

  tokenRegistry.set(token, {
    sessionId: sessionId ?? existing?.sessionId ?? "legacy",
    cartHash,
    issuedAt: existing?.issuedAt ?? now,
    expiresAt: existing?.expiresAt ?? now + CONFIRMATION_TOKEN_TTL_MS,
    status: "consumed",
  });
  return { accepted: true };
}

// ── Dry-Run Safety Helper ──
let dryRunSeqDate = "";
let dryRunSeqCounter = 500;

/**
 * Default-safe dry-run check: ONLY the exact lowercase string "false" disables dry-run.
 * Unset, "", "true", "TRUE", "FALSE", "1", or typos all stay safely in dry-run mode.
 */
export function isMascotDryRun(): boolean {
  return process.env.MASCOT_DRY_RUN !== "false";
}

/**
 * Returns true if MASCOT_DRY_RUN !== "false" OR the request carries `X-Mascot-Eval: true`.
 */
export function isEffectiveDryRun(headers?: Headers): boolean {
  if (isMascotDryRun()) return true;
  return headers?.get("x-mascot-eval")?.trim().toLowerCase() === "true";
}

export function resetDryRunSequence(): void {
  dryRunSeqDate = "";
  dryRunSeqCounter = 500;
}

export function generateMockOrderNumber(
  targetDate: Date = new Date(),
  sequence = 501
): string {
  const { dateStr } = getISTDateTime(targetDate); // YYYY-MM-DD
  const yy = dateStr.slice(2, 4);
  const mm = dateStr.slice(5, 7);
  const dd = dateStr.slice(8, 10);
  return `TEST-${yy}${mm}${dd}${sequence}`;
}

/**
 * Generates sequential IST mock order numbers per day: TEST-YYMMDD501, 502, 503...
 */
export function generateDryRunOrderNumber(
  targetDate: Date = new Date()
): string {
  const { dateStr } = getISTDateTime(targetDate);
  if (dryRunSeqDate !== dateStr) {
    dryRunSeqDate = dateStr;
    dryRunSeqCounter = 501;
  } else {
    dryRunSeqCounter += 1;
  }
  return generateMockOrderNumber(targetDate, dryRunSeqCounter);
}
