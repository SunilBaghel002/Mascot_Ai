import { createHash, randomUUID } from "node:crypto";
import { getISTDateTime } from "@/lib/utils/timeHelper";
import type { MascotCartItemSnapshot } from "@/types/mascot";

// ── Constants ──
export const MAX_SESSION_TURNS = 25;
export const SESSION_INACTIVITY_TIMEOUT_MS = 90_000;
const RATE_LIMIT_CLEANUP_INTERVAL_MS = 60_000;
const CONFIRMATION_TOKEN_TTL_MS = 15 * 60_000; // 15 minutes
const SESSION_RETENTION_MS = 60 * 60_000; // 1 hour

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

function pruneRateLimitStore(now: number, maxWindowMs: number): void {
  if (now - lastRateLimitPrune < RATE_LIMIT_CLEANUP_INTERVAL_MS) return;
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
}

export interface SessionGuardResult {
  allowed: boolean;
  turnsUsed: number;
  turnsRemaining: number;
  idleMs: number;
  isInactive: boolean;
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
      lastActivityAt: now,
    };
  }
  const idleMs = now - existing.lastActivityAt;
  return {
    allowed: existing.turns < MAX_SESSION_TURNS,
    turnsUsed: existing.turns,
    turnsRemaining: Math.max(0, MAX_SESSION_TURNS - existing.turns),
    idleMs,
    isInactive: idleMs >= SESSION_INACTIVITY_TIMEOUT_MS,
    lastActivityAt: existing.lastActivityAt,
  };
}

export function resetSessionGuard(sessionId?: string): void {
  if (sessionId) {
    sessionStore.delete(sessionId);
    return;
  }
  sessionStore.clear();
}

// ── Idempotency / Double-Confirmation Guard ──
interface ConfirmationEntry {
  cartHash: string;
  usedAt: number;
}

const usedConfirmationTokens = new Map<string, ConfirmationEntry>();
const issuedConfirmationTokens = new Map<
  string,
  { sessionId: string; cartHash: string; issuedAt: number }
>();
const usedCartHashesBySession = new Map<string, { hash: string; usedAt: number }>();

function pruneConfirmationEntries(now: number): void {
  const cutoff = now - CONFIRMATION_TOKEN_TTL_MS;
  for (const [token, entry] of usedConfirmationTokens.entries()) {
    if (entry.usedAt < cutoff) {
      usedConfirmationTokens.delete(token);
    }
  }
  for (const [token, entry] of issuedConfirmationTokens.entries()) {
    if (entry.issuedAt < cutoff) {
      issuedConfirmationTokens.delete(token);
    }
  }
  for (const [key, entry] of usedCartHashesBySession.entries()) {
    if (entry.usedAt < cutoff) {
      usedCartHashesBySession.delete(key);
    }
  }
}

/**
 * Issues a single-use confirmation token when the session enters FINAL_SUMMARY.
 */
export function issueConfirmationToken(
  sessionId: string,
  cartHash: string
): string {
  const now = Date.now();
  pruneConfirmationEntries(now);
  const token = `cfm_${randomUUID().replace(/-/g, "").slice(0, 16)}`;
  issuedConfirmationTokens.set(token, { sessionId, cartHash, issuedAt: now });
  return token;
}

export function isIssuedConfirmationTokenValid(
  token: string,
  sessionId: string,
  cartHash: string
): boolean {
  const now = Date.now();
  pruneConfirmationEntries(now);
  if (usedConfirmationTokens.has(token)) return false;
  const entry = issuedConfirmationTokens.get(token);
  if (!entry) return false;
  return entry.sessionId === sessionId && entry.cartHash === cartHash;
}

export function computeCartHash(cartSnapshot: MascotCartItemSnapshot[]): string {
  const canonical = cartSnapshot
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
    );

  return createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex")
    .slice(0, 24);
}

export function isConfirmationTokenUsed(token: string): boolean {
  const now = Date.now();
  pruneConfirmationEntries(now);
  return usedConfirmationTokens.has(token);
}

/**
 * Atomically marks a confirmation token + optional session cart hash as consumed.
 * Returns false if this token (or identical session cart within TTL) was already confirmed.
 */
export function consumeConfirmationToken(
  token: string,
  cartHash: string,
  sessionId?: string
): { accepted: boolean; reason?: "DUPLICATE_TOKEN" | "DUPLICATE_CART_ORDER" } {
  const now = Date.now();
  pruneConfirmationEntries(now);

  if (!token || usedConfirmationTokens.has(token)) {
    return { accepted: false, reason: "DUPLICATE_TOKEN" };
  }

  if (sessionId) {
    const hashKey = `${sessionId}:${cartHash}`;
    if (usedCartHashesBySession.has(hashKey)) {
      return { accepted: false, reason: "DUPLICATE_CART_ORDER" };
    }
    usedCartHashesBySession.set(hashKey, { hash: cartHash, usedAt: now });
  }

  usedConfirmationTokens.set(token, { cartHash, usedAt: now });
  return { accepted: true };
}

// ── Dry-Run Safety Helper ──
export function isMascotDryRun(): boolean {
  return process.env.MASCOT_DRY_RUN !== "false";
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
