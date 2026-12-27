# 04 — Integration Contract, Ownership Rules & Merge Governance

> **THIS DOCUMENT IS THE SHARED LAW.**  
> Friend 1 (Track A) and Friend 2 (Track B) work simultaneously. **Neither developer may change any locked interface, endpoint path, Rive input name, or file outside their ownership without getting agreement from the Project Lead and updating this file first.**

---

## 1. Strict File & Folder Ownership Matrix

| Path / Folder | Owner | Rule |
| :--- | :--- | :--- |
| `types/mascot.ts` | **LOCKED (Project Lead)** | Created once on Day 0 from Section 2 below. Read-only for both tracks unless agreed! |
| `app/api/mascot/**` | **Track A (Friend 1)** | Exclusively created & edited by Friend 1. |
| `lib/mascot/**` | **Track A (Friend 1)** | Prompts, synonyms, Sarvam/Gemini clients, validators, rate limiter. |
| `scripts/mascot-eval/**` | **Track A (Friend 1)** | Automated 38-case eval runner. |
| `app/mascot-agent-test/page.tsx` | **Track A (Friend 1)** | Temporary dev test page (remove or guard in dev before prod deploy). |
| `components/mascot/**` | **Track B (Friend 2)** | All mascot UI components + Rive wrapper + SVG fallback. |
| `lib/mascot-ui/**` | **Track B (Friend 2)** | `useAudioLipSync.ts`, motion presets, UI helpers. |
| `public/mascot/**` | **Track B (Friend 2)** | `hello-pizza-mascot.riv` & mascot art assets. |
| `app/mascot-preview/page.tsx` | **Track B (Friend 2)** | Temporary dev visual preview page (remove or guard in dev before prod deploy). |
| `lib/mascot-bridge/**` | **Track C (Project Lead)** | `MascotActionBridge.ts`, `useMascotSession.ts`, `useMascotStore.ts` — connects Track A + Track B + Website! |
| `app/(store)/layout.tsx` | **Track C (Project Lead)** | Mounts `<MascotWidget />` globally once ready. |
| `components/menu/MenuContentClient.tsx` | **Track C (Project Lead)** | Adds `?category=` query param & programmatic filter hook (fixing existing gap!). |
| `store/cart.ts`, `store/location.ts` | **LOCKED (Existing Core)** | **Do NOT modify!** Bridge calls existing public actions (`addItem`, `updateQuantity`, `removeItem`, `clearCart`, `detectLocation`). |
| `prisma/schema.prisma`, `app/api/orders/**` | **LOCKED (Existing POS)** | **Do NOT modify!** Preserves 100% compatibility with FlashBill POS. |

---

## 2. Locked Shared TypeScript Contract (`types/mascot.ts`)

Both tracks import **ONLY** from `@/types/mascot`. Copy this exact file into `c:\Users\lenovo\Desktop\Projects\Mascot_Ai\types\mascot.ts` on Day 0 before branching:

```ts
export type MascotMood =
  | "idle"            // Rive mood = 0
  | "greeting"        // Rive mood = 1
  | "listening"       // Rive mood = 2
  | "thinking"        // Rive mood = 3
  | "speaking"        // Rive mood = 4
  | "happy_cart"      // Rive mood = 5
  | "order_confirmed" // Rive mood = 6
  | "confused"        // Rive mood = 7
  | "error_offline";  // Rive mood = 8

export const MASCOT_MOOD_INDEX: Record<MascotMood, number> = {
  idle: 0,
  greeting: 1,
  listening: 2,
  thinking: 3,
  speaking: 4,
  happy_cart: 5,
  order_confirmed: 6,
  confused: 7,
  error_offline: 8,
};

export type MascotOrderType = "DINE_IN" | "PICKUP" | "DELIVERY";

export type MascotErrorCode =
  | "MIC_PERMISSION_DENIED"
  | "EMPTY_AUDIO"
  | "AUDIO_TOO_LONG"
  | "STT_TIMEOUT"
  | "SARVAM_QUOTA_EXCEEDED"
  | "GEMINI_RATE_LIMITED"
  | "NETWORK_ERROR"
  | "VALIDATION_FAILED"
  | "SESSION_LIMIT_REACHED"
  | "ORDER_FAILED";

export interface MascotCartItemSnapshot {
  cartItemId: string;
  menuItemId: string;
  name: string;
  variantId?: string;
  variantName?: string;
  addOns: Array<{ id: string; name: string; price: number; quantity: number }>;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
}

export interface MascotHistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface MascotQuickChip {
  id: string;
  label: string;       // Short button text (e.g. "🍕 Pizza")
  value: string;       // Sent as transcript when tapped
}

// ── Exact Tool Calls Returned by Track A (/api/mascot/chat) ──
export type MascotToolCall =
  | {
      name: "filterMenu";
      args: {
        categorySlug?: string;
        categoryName?: string;
        searchQuery?: string;
        isVeg?: boolean;
        maxPrice?: number;
      };
    }
  | {
      name: "openItemOptions";
      args: {
        menuItemId: string;
        itemName: string;
      };
    }
  | {
      name: "addToCart";
      args: {
        menuItemId: string;
        itemName: string;
        variantId?: string;
        variantName?: string;
        addOns?: Array<{ id: string; name: string; price: number; quantity: number }>;
        quantity: number;
        authoritativeUnitPrice: number; // Always resolved server-side from DB!
      };
    }
  | {
      name: "updateCartItem";
      args: { cartItemId: string; quantity: number };
    }
  | {
      name: "removeFromCart";
      args: { cartItemId: string };
    }
  | {
      name: "setOrderType";
      args: { orderType: MascotOrderType };
    }
  | {
      name: "showOrderSummary";
      args: Record<string, never>;
    }
  | {
      name: "setCustomerInfo";
      args: {
        name?: string;
        phone?: string; // Validated 10-digit Indian mobile (^[6-9]\d{9}$)
        deliveryAddress?: string;
        orderType?: MascotOrderType;
      };
    }
  | {
      name: "requestDeliveryLocation";
      args: Record<string, never>;
    }
  | {
      name: "requestOrderConfirmation";
      args: { summaryReadBack: boolean };
    }
  | {
      name: "submitOrderToPOS";
      args: {
        userConfirmed: true;
        idempotencyKey: string;
      };
    };

// ── API Contracts ──
export interface MascotChatRequest {
  sessionId: string;
  transcript: string;
  history: MascotHistoryTurn[]; // Max last 12 turns
  cartSnapshot: MascotCartItemSnapshot[];
  customerContext: {
    savedName?: string;
    name?: string;
    phone?: string;
    orderType?: MascotOrderType;
    hasDeliveryGps: boolean;
    deliveryAddress?: string;
    currentPage: string;
    hasSeenSummary: boolean;
  };
}

export interface MascotChatResponse {
  replyTextHindi: string;       // Clean Devanagari sent to Sarvam TTS
  displayText: string;          // Caption shown in MascotCaptions
  mood: MascotMood;
  toolCalls: MascotToolCall[];
  quickChips: MascotQuickChip[];
  needsConfirmation: boolean;
  errorCode?: MascotErrorCode;
  latencyMs: number;
}

export interface MascotSttResponse {
  transcript: string;
  empty?: boolean;
  languageCode?: string;
  errorCode?: MascotErrorCode;
  latencyMs: number;
}

// ── Props Passed by Track C into Track B Components ──
export interface MascotStageProps {
  mood: MascotMood;
  mouthOpen: number;      // 0..100
  isMicActive: boolean;
  useFallbackSvg?: boolean;
  size?: "sm" | "md" | "lg";
  className?: string;
}
```

---

## 3. API Endpoint Contracts (Track A → Track C)

| Endpoint | Method | Request | Success Response | Error Response |
| :--- | :--- | :--- | :--- | :--- |
| `/api/mascot/menu-context` | `GET` | — | `200` Compact JSON (`categories[]`, `items[]`, `synonyms`, `updatedAt`) | `500` `{ errorCode }` |
| `/api/mascot/stt` | `POST` | `multipart/form-data` (`audio` blob, ≤ 5 MB, ≤ 30s) | `200` `MascotSttResponse` | `400/402/504` `{ errorCode, message }` |
| `/api/mascot/chat` | `POST` | `application/json` `MascotChatRequest` | `200` `MascotChatResponse` | `400/429/500` `{ errorCode, message }` |
| `/api/mascot/tts` | `POST` | `application/json` `{ text: string, pace?: number }` | `200` audio stream (`audio/wav` or `audio/mpeg`) | `400/402/500` `{ errorCode, message }` |
| `/api/orders` *(existing)* | `POST` | Exact payload used by `checkout/page.tsx` | `201` `{ orderNumber, id, totalAmount, ... }` | `400/500` `{ error }` |

**Dry-Run Safety Header / Env:**
- `MASCOT_DRY_RUN=true` (default in `.env.local`!) → Track C intercepts `submitOrderToPOS`, skips `POST /api/orders`, shows a clear amber **"DRY RUN — Not sent to real POS"** badge, and returns fake order `TEST-YYMMDD501`.

---

## 4. Rive Contract Summary (Track B → Track C)

Exact values locked verbatim with `03_TRACK_B_MASCOT_ANIMATION_PRD.md`:
- File: `/mascot/hello-pizza-mascot.riv` (`public/mascot/hello-pizza-mascot.riv`)
- Artboard: `HelloPizzaMascot`
- State Machine: `MascotStateMachine`
- Inputs: `mood` (Number `0..8`), `mouthOpen` (Number `0..100`), `isMicActive` (Boolean), `wave` (Trigger), `celebrate` (Trigger), optional `lookX`/`lookY` (Number `-100..100`)

---

## 5. Exact Bridge Mapping to Existing `Mascot_Ai` Code (Track C)

| `MascotToolCall.name` | Exact Action Inside Existing Website |
| :--- | :--- |
| `filterMenu` | Navigates to `/menu?category=<slug>&q=<search>&veg=<bool>` (Track C updates `MenuContentClient.tsx` to read these params & hide non-matching categories so **only** requested food shows!). |
| `openItemOptions` | Highlights `#item-<id>` on `/menu` and opens `ItemCustomizationModal` (or highlights options in mascot drawer). |
| `addToCart` | Calls `useCartStore.getState().addItem(...)` with exact DB-verified `variant` and `addOns`, computes `totalPrice` deterministically, triggers `mood: "happy_cart"` + `celebrate` trigger! |
| `updateCartItem` | Calls `useCartStore.getState().updateQuantity(cartItemId, quantity)` (or `removeItem` if `<= 0`). |
| `removeFromCart` | Calls `useCartStore.getState().removeItem(cartItemId)`. |
| `setOrderType` | Updates `mascotStore.orderType` (`DINE_IN` / `PICKUP` / `DELIVERY`). |
| `showOrderSummary` | Expands `MascotSummaryCard` + sets `hasSeenSummary = true` + reads subtotal + **5% GST** + delivery fee + **grand total** from live cart calculation (`Math.round(total * 0.05)` matching `checkout/page.tsx`). |
| `setCustomerInfo` | Updates `MascotCustomerForm` inputs, validates `^[6-9]\d{9}$`, saves `name` in `localStorage` (`hello-pizza-customer`) for future time-of-day greetings. |
| `requestDeliveryLocation` | Calls existing `useLocationStore.getState().detectLocation()` and fetches `/api/delivery-fee`. |
| `requestOrderConfirmation` | Highlights big **"Confirm & Send to Kitchen"** button + waits for explicit spoken/tapped confirmation. |
| `submitOrderToPOS` | Checks idempotency flag + `userConfirmed === true` + non-empty cart + valid phone (for `PICKUP`/`DELIVERY`) → calls existing `POST /api/orders` (unless `MASCOT_DRY_RUN=true`) → calls `useCartStore.getState().clearCart()` → `mood: "order_confirmed"` → `router.push('/order-confirmed?order=' + orderNumber)`. |

---

## 6. Rules & Regulations (Preventing Mismatches & Overlaps)

### Git & Branching Rules
1. Create `types/mascot.ts` on `main` first (Project Lead).
2. Friend 1 branches off `main`: `git checkout -b feat/voice-agent`.
3. Friend 2 branches off `main`: `git checkout -b feat/mascot-ui`.
4. **Never** push directly to `main`. Merge via PR after running `npx tsc --noEmit` and `npx next build --webpack`.
5. Commit messages follow conventional format: `feat(voice): ...`, `feat(mascot-ui): ...`, `fix(bridge): ...`, `docs(prd): ...`.

### Coding & Architecture Rules
1. **Strict TypeScript** (`strict: true`, avoid `any` in all new mascot code!).
2. **All prices in INR integers/decimals come from DB / `useCartStore`**, never LLM strings.
3. **Never touch `localStorage` during SSR** — wrap reads inside `useEffect` / `mounted` guards (avoids Next.js hydration errors).
4. **Never log PII or secrets** — mask phone numbers (`98****3210`) in console/debug logs; never commit `.env.local`; never prefix AI keys with `NEXT_PUBLIC_`.
5. **Single CSS Theme Source:** Use Tailwind tokens from `app/globals.css` (`bg-primary`, `text-warm-900`, `border-warm-200`, etc.) — do NOT invent random blues/purples that clash with Hello Pizza Cafe.
6. **Z-Index Discipline:** Header `z-50` · StickyCartBar `z-50` · **Mascot Button/Overlay `z-[80]`–`z-[95]`** · `ItemCustomizationModal` `z-[100]`.
7. **Component Size & Client Directive:** All interactive mascot components start with `"use client";`. Lazy-load Rive canvas with `next/dynamic(..., { ssr: false })`.
8. **Zero Unapproved Changes to Locked Files:** If Track A or Track B thinks `store/cart.ts`, `types/mascot.ts`, or `POST /api/orders` needs a change, **STOP** → message Project Lead → update this doc first → then edit once on `main` and rebase both branches.

---

## 7. Merge & Joint Integration Order

1. Merge **PR #1 (`feat/voice-agent`)** into `feat/mascot-integration` → verify `/api/mascot/*` + eval script pass.
2. Merge **PR #2 (`feat/mascot-ui`)** into `feat/mascot-integration` → verify `/mascot-preview` passes with all 9 moods + lip-sync.
3. Build Track C (`lib/mascot-bridge/*`, fix `?category=` in `MenuContentClient.tsx`, mount `<MascotWidget />` in `app/(store)/layout.tsx`).
4. Run `npx tsc --noEmit` and `npx next build --webpack` — must be **0 errors**.
5. Test on **desktop Chrome + real Android Chrome + real iOS Safari** over HTTPS (Vercel preview URL or tunnel) with `MASCOT_DRY_RUN=true`.

---

## 8. Post-Merge Fine-Tuning Checklist

Once both features are merged and talking end-to-end:
- [ ] **Latency tuning:** Measure STT → Chat → TTS timing; tighten Gemini `maxOutputTokens`, enable prompt caching, cache greeting TTS audio clips.
- [ ] **Hindi Voice Persona tuning:** A/B test 3–4 Sarvam Bulbul V4 Flash speaker voices + `pace` (`0.95–1.05`) with real customers to pick the friendliest cafe host voice!
- [ ] **Noise & VAD tuning:** Test inside the actual Hello Pizza Cafe near speakers/blender/counter chatter; adjust silence gate and push-to-talk vs tap-to-stop feel.
- [ ] **Lip-sync tuning:** Adjust `useAudioLipSync` noise floor + multiplier so Hindi consonants/vowels look natural (no stuck-open jaw or dead mouth).
- [ ] **Prompt & Synonym fine-tuning:** Run all 38 eval scenarios in `05_TRAINING_DATA_AND_EVAL_PACK.md` + 20 real friend test orders; add any misheard dishes/slang into `lib/mascot/synonyms.json`.
- [ ] **Cleanup & Go-Live:** Remove/dev-guard `/mascot-preview` and `/mascot-agent-test`, lock down unauthenticated mutation routes (`POST/PUT/DELETE /api/menu-items`, `/api/coupons`, `GET /api/orders`), switch Rive to watermark-free Cadet export (or SVG fallback), point `.env` to production DB, run **1 real supervised ₹ order** to FlashBill POS, and flip `MASCOT_DRY_RUN=false`!
