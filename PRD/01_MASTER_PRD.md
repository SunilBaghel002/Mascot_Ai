# 01 — Master Product Requirements Document (PRD)

**Project:** Hello Pizza Cafe — Hindi/Hinglish AI Mascot Ordering Assistant (MVP)  
**Workspace:** `c:\Users\lenovo\Desktop\Projects\Mascot_Ai`  
**Base App:** Extracted customer-facing storefront of `Hello_Pizza_Cafe` (Next.js 16.2.3, React 19.2.4, Prisma 7, Zustand 5, Tailwind CSS v4)  
**Status:** Ready for Parallel Track Kickoff  
**Last Updated:** December 27, 2026

---

## 1. Project Overview & Vision

Hello Pizza Cafe wants to pioneer an **"AI Cafe" experience** — turning its existing food-ordering website into an interactive, voice-first ordering experience powered by a friendly animated mascot that **speaks and understands Hindi & Hinglish**.

Instead of scrolling through a long menu and tapping tiny checkboxes, a customer clicks **"Talk to Our Mascot"** at the bottom of the screen. The mascot appears, greets them by time of day (and name, if known), listens to what they crave, **automatically filters the live website screen to show only those items** (e.g., only pizzas or only burgers), asks about available size variants and add-ons, updates the real cart and ₹ total live, collects the customer's name and phone number, reads back the final summary for verification, and pushes the confirmed order straight to the cafe's existing **FlashBill POS** (pay at counter / COD).

### Core Objectives
1. **End-to-end voice ordering in Hindi/Hinglish** from greeting to confirmed POS order number.
2. **Real-time visual website automation** — every spoken decision immediately updates what the user sees (filtered menu, selected size/add-ons, cart total, customer form, summary).
3. **Zero changes to FlashBill POS** and zero dependency on the Admin Panel for MVP.
4. **Fast, reliable mobile & desktop experience** that survives noisy cafe environments and low-end Android phones.
5. **Parallel development** so AI Voice Agent (Track A) and Mascot Visuals/Animation (Track B) can be built simultaneously and merged seamlessly.

---

## 2. Target Audience & Niche Context

| Dimension | Details |
| :--- | :--- |
| **Primary Audience** | Walk-in dine-in guests, takeaway/pickup customers, and local delivery customers of **Hello Pizza Cafe** (Ballabhgarh, Faridabad, Haryana — NCR North India). |
| **Language & Speech Style** | Natural conversational **Hinglish & Hindi** (code-switching mid-sentence, e.g., *"Bhaiya ek medium Margherita pizza dena, extra cheese add kar do"*). Polite tone using **"आप / जी"**. |
| **Devices** | **Mobile phones** (portrait, 360px–430px wide, 4G/Wi-Fi) and **Desktop / Laptop browsers** (1024px+). |
| **Environment** | Often noisy (cafe music, blenders, traffic, chatter) → requires push-to-talk default, browser noise suppression, live captions, and tap-chip fallbacks. |
| **Payment Reality** | **No online UPI/Razorpay gateway on the website.** Every order is **Pay at Counter / Cash on Delivery (`payment.mode = "cod"`)** handled by the biller on FlashBill POS. |

---

## 3. Scope (MVP vs. Non-Goals)

### In Scope (MVP v1.0)
- Floating bottom **"Talk to Our Mascot"** button across storefront pages (`/`, `/menu`, `/cart`, `/checkout`).
- Expandable Mascot Overlay (mobile bottom sheet / desktop floating dock) with animated Rive mascot (plus SVG fallback during early dev), live captions, mic controls, and quick-tap fallback chips.
- Time-aware personalized Hindi greeting (IST timezone via existing `getISTDateTime()` + saved customer name from `localStorage`).
- Hindi/Hinglish voice menu filtering (showing **only** matching categories/items such as pizzas or burgers, plus veg/non-veg and budget filters).
- Variant (size) & variant-scoped add-on discovery and voice selection using real database records.
- Live cart synchronization via existing `useCartStore` (`localStorage` key `'hello-pizza-cart'`).
- Order type handling: **Dine-In**, **Self Pickup**, and **Doorstep Delivery** (note delivery GPS rule in Edge Cases).
- Customer Name & 10-digit Indian phone number collection, screen display, editing, and spoken read-back confirmation.
- Full itemized summary (Subtotal + 5% GST + Delivery Fee + Grand Total) and explicit confirmation gate before submitting via existing `POST /api/orders`.
- Safe `MASCOT_DRY_RUN=true` testing mode so test orders never spam the live kitchen POS.
- Redirect to existing `/order-confirmed?order=<orderNumber>` which polls FlashBill POS acceptance every 4s.

### Explicitly Out of Scope (Non-Goals for MVP)
- Admin panel (`app/admin/**` is NOT part of this repo).
- Training or fine-tuning a custom LLM/STT/TTS neural network from scratch.
- Razorpay / UPI / card payment gateways.
- Loyalty points redemption or WhatsApp campaign automation inside the mascot.
- Full 3D Three.js character (documented as a future v2 upgrade once Rive 2D MVP succeeds).
- Multi-language support beyond Hindi/Hinglish + basic English menu names (v1 focuses sharply on North Indian Hindi/Hinglish).
- Always-on hands-free wake-word detection (*"Hey Pizza"*) — tap-to-talk is far more reliable and battery/privacy-friendly in cafes.

---

## 4. Verified System Architecture

### 4.1 Overall Architecture (Website + Mascot AI + Existing POS)

```mermaid
flowchart TB
    subgraph User["Customer Browser (Mobile Phone & Desktop)"]
        UI_Pages["Existing Storefront Pages\n(/, /menu, /cart, /checkout, /order-confirmed)"]
        UI_Cart["Zustand Cart Store\n(store/cart.ts -> localStorage)"]
        M_Btn["Floating Button:\n'Talk to Our Mascot'"]
        M_Panel["Track B: Mascot UI & Rive Canvas\n(Animated Character + Captions + Mic + Chips)"]
        M_Audio["Web Audio API AnalyserNode\n(Live Lip-Sync Volume 0-100)"]
        M_Bridge["MascotActionBridge\n(Executes Validated Tool Calls)"]
    end

    subgraph NextAPI["Next.js App Router Backend (API Keys Hidden Here)"]
        R_Menu["GET /api/mascot/menu-context\n(Compact live menu + synonyms)"]
        R_STT["POST /api/mascot/stt\n(Audio -> Text via Sarvam Saaras)"]
        R_Chat["POST /api/mascot/chat\n(Gemini Flash + Tool Calling + Guardrails)"]
        R_TTS["POST /api/mascot/tts\n(Hindi Text -> Audio via Sarvam Bulbul)"]
        R_Orders["POST /api/orders\n(Existing Order Endpoint!)"]
        R_Pending["GET /api/orders/pending\n(Existing POS Pull Endpoint!)"]
        R_Ack["POST /api/orders/acknowledge\n(Existing POS Accept/Reject!)"]
        R_Status["GET /api/orders/status\n(Existing 4s Polling Endpoint!)"]
    end

    subgraph External["External Cloud Services"]
        SarvamSTT["Sarvam AI — Saaras STT\n(hi-IN, Hinglish)"]
        Gemini["Google Gemini Flash\n(@google/genai SDK)"]
        SarvamTTS["Sarvam AI — Bulbul V4 Flash TTS\n(Hindi Streaming Audio)"]
        DB[("PostgreSQL / Supabase\nvia Prisma 7")]
        POS["FlashBill POS\n(Cafe Cashier / Biller)"]
    end

    M_Btn --> M_Panel
    M_Panel -->|"1. Mic Audio (webm/wav)"| R_STT --> SarvamSTT
    M_Panel -->|"2. Transcript + Cart + History"| R_Chat --> Gemini
    R_Chat --> R_Menu --> DB
    R_Chat -->|"3. Hindi Reply + Tool Calls"| M_Panel
    M_Panel -->|"4. Reply Text"| R_TTS --> SarvamTTS --> M_Audio --> M_Panel
    M_Panel --> M_Bridge
    M_Bridge --> UI_Pages
    M_Bridge --> UI_Cart
    M_Bridge -->|"5. Confirmed Order"| R_Orders --> DB
    DB --> R_Pending --> POS
    POS --> R_Ack --> DB
    UI_Pages --> R_Status --> DB
```

### 4.2 End-to-End Ordering Data Flow

```mermaid
sequenceDiagram
    participant U as Customer (Hindi Voice)
    participant B as Mascot UI + Bridge (Client)
    participant S as Next.js Mascot APIs
    participant AI as Sarvam + Gemini Flash
    participant DB as Postgres & FlashBill POS

    U->>B: Clicks "Talk to Our Mascot"
    B->>B: Reads IST time + saved name (localStorage)
    B->>S: Preloads GET /api/mascot/menu-context
    S-->>B: Compact live menu JSON (categories, items, variants, add-ons)
    B->>S: Synthesizes greeting via POST /api/mascot/tts
    B-->>U: Mascot waves (mood=greeting) & greets in Hindi

    U->>B: "Mujhe pizza dekhna hai"
    B->>S: POST /api/mascot/stt (audio)
    S->>AI: Sarvam Saaras STT
    AI-->>S: Transcript: "मुझे पिज़्ज़ा देखना है"
    S-->>B: Transcript + shows live caption
    B->>S: POST /api/mascot/chat (transcript, cart, session)
    S->>AI: Gemini Flash (live menu grounded + tool schemas)
    AI-->>S: reply (Hindi) + toolCall: filterMenu({ category: "pizza" })
    B->>B: Navigates/filters /menu -> ONLY pizzas visible!
    B-->>U: Speaks reply (mood=speaking, lip-sync active)

    U->>B: "Ek Farmhouse pizza add karo"
    S->>AI: Checks variants & variant-scoped add-ons
    AI-->>S: toolCall: openItemOptions("farmhouse-id") + asks size & add-ons in Hindi
    U->>B: "Medium size, extra cheese"
    AI-->>S: toolCall: addToCart({ menuItemId, variantId, addOns, qty: 1 })
    B->>B: Updates Zustand cart -> live ₹ total updates on screen
    B-->>U: Mascot celebrates (mood=happy_cart) + confirms price

    U->>B: "Checkout kar do"
    AI-->>S: toolCall: showOrderSummary() -> asks orderType, Name, Phone
    U->>B: Gives Name, 10-digit Phone (and confirms details)
    AI-->>S: toolCall: setCustomerInfo({ name, phone, orderType })
    B-->>U: Huge editable Name/Phone + Itemized Bill + 5% GST + Total
    U->>B: "Haan sahi hai, confirm kar do" (or clicks Confirm Button)
    B->>S: POST /api/orders (or dry-run mock if MASCOT_DRY_RUN=true)
    S->>DB: Inserts Order (PENDING, isSynced=false, YYMMDD501+)
    DB-->>POS: FlashBill POS pulls order (payment.mode="cod")
    B-->>U: Mascot jumps (mood=order_confirmed) -> /order-confirmed?order=YYMMDD501
```

---

## 5. Exact Existing Codebase Facts (Source of Truth)

Every contributor **must** respect these verified facts from `c:\Users\lenovo\Desktop\Projects\Mascot_Ai`:

1. **Menu & Pricing Quirk:** `ItemVariant.priceModifier` stores the **full price for that size** (e.g., ₹349), NOT an add-on delta!
2. **Variant-Scoped Add-Ons:** `MenuItemAddOn` has nullable `variantName` (e.g., `"Medium"` or `"Small"`) and nullable `priceOverride` (overrides `AddOn.price` for that item/size). Always match `variantName` using token normalization (`"Regular"` → `"Small"`, matching `ItemCustomizationModal.tsx`).
3. **Fallback Options:** Items without DB variants/add-ons fall back to `CONFIG` inside `components/menu/ItemCustomizationModal.tsx` (`veg-pizza`, `non-veg-pizza`, `burgers`, `beverages`, `sides`, `pasta`).
4. **Discounts:** `CloudDiscountRule` supports item-scoped, date-scoped, day-of-week, and IST time-window percentage/flat discounts.
5. **Tax & Grand Total:** `taxRate = 0.05` (5% GST = 2.5% CGST + 2.5% SGST in POS bill summary).
6. **Cart Persistence:** `store/cart.ts` (`useCartStore`) persists to `localStorage` under `'hello-pizza-cart'`.
7. **Order Types & Rules (`checkout/page.tsx` & `app/api/orders/route.ts`):**
   - `DINE_IN`: Name & Phone optional (defaults to `"Dine-in Guest"` / `"0000000000"`).
   - `PICKUP`: Phone **required** (`^[6-9]\d{9}$`), Name optional (defaults to `"Guest"`).
   - `DELIVERY`: Phone **required**, Address **required**, GPS coordinates (`deliveryLat`, `deliveryLng`) **required**.
8. **Order Number & POS Sync:** `POST /api/orders` generates `YYMMDD501+` order numbers with `status: "PENDING"` and `isSynced: false`. FlashBill POS polls `GET /api/orders/pending` (`payment.mode = "cod"`), then calls `POST /api/orders/acknowledge`. `/order-confirmed` polls `GET /api/orders/status?orderNumber=...` every 4 seconds.
9. **Existing UI Gap to Fix During Integration:** `MenuContentClient.tsx` currently reads `?q=`, `?focus=`, `?item=` — it does **not** yet filter by `?category=`. Track C fixes this so `filterMenu` works cleanly both via URL and live state.

---

## 6. Tools, Technology Stack & Budget

### 6.1 Core Stack

| Component | Tool / Library | Role |
| :--- | :--- | :--- |
| **App Framework (FE + BE)** | Next.js 16.2.3 (App Router) + React 19.2.4 + TypeScript 5 | Storefront pages, mascot UI, secure server API routes |
| **Styling & UI** | Tailwind CSS v4, Framer Motion 12, Lucide Icons, `shadcn` / `@base-ui/react` | Responsive phone/desktop UI matching Hello Pizza Cafe branding |
| **State & Validation** | Zustand 5 + Zod 4 | Cart/location/mascot state + strict validation of AI tool JSON & phone numbers |
| **Database / ORM** | PostgreSQL (Supabase) + Prisma 7.7.0 (`@prisma/adapter-pg` + `pg`) | Live menu, variants, add-ons, discounts, orders (shared with POS) |
| **STT (Voice → Hindi/Hinglish Text)** | **Sarvam AI — Saaras** | Best Indian accent & Hinglish code-switching recognition |
| **AI Brain (Dialogue + Tool Calling)** | **Google Gemini Flash** (`@google/genai` SDK — already installed) | Fast structured tool calling, Hindi/Hinglish replies, live menu grounding |
| **TTS (Hindi Text → Natural Voice)** | **Sarvam AI — Bulbul V4 Flash** | Sub-250ms first-byte natural Hindi/Hinglish voice output |
| **Mascot Animation Engine** | **Rive** (`.riv` + `@rive-app/react-canvas`) *(+ SVG fallback)* | Lightweight GPU-accelerated 2D vector mascot with state machine & live lip-sync |
| **Browser Audio** | Native `MediaRecorder` + Web Audio API `AnalyserNode` | Noise-suppressed mic capture + real-time amplitude for mascot mouth |
| **Hosting** | Vercel | Same platform as `hello-pizza-cafe.vercel.app`; HTTPS required for mobile mic |

### 6.2 Free Credits & Operating Cost Estimate

| Service | Free Tier / Credits for Testing | Production Pay-As-You-Go Rate |
| :--- | :--- | :--- |
| **Sarvam AI (`Saaras` + `Bulbul`)** | **₹100 free non-expiring credits** (~45–50 complete 2-min Hindi test orders!) | Saaras STT: **₹0.49/min** · Bulbul V4 Flash TTS: **₹2.00 / 1,000 chars** |
| **Google Gemini Flash** | Free tier on Google AI Studio (check live RPM/RPD at `aistudio.google.com/rate-limit`) | Through Dec 31, 2026: **$0.75/1M in, $3.75/1M out** · From Jan 1, 2027: **$1.50/1M in, $7.50/1M out** (cache read $0.15/1M) |
| **Rive** | **Free Editor & `.riv` export** (includes splash-screen watermark on load) | **Cadet plan** (~$9/seat/mo annual) removes splash screen in production |

**Estimated Production Voice Cost (2-min avg order ≈ ~₹2.50–₹4.50/order):**
- 10 voice orders/day → **~₹750–₹1,350 / month**
- 30 voice orders/day → **~₹2,250–₹4,050 / month**
- 100 voice orders/day → **~₹7,500–₹13,500 / month**

---

## 7. Parallel Delivery Milestones

```mermaid
flowchart LR
    M0["Day 0: Lock Contracts\n(04_INTEGRATION_CONTRACT_AND_RULES.md\n+ types/mascot.ts)"] --> TA["Track A (Friend 1)\nSarvam + Gemini APIs,\nTraining & Eval Harness"]
    M0 --> TB["Track B (Friend 2)\nRive Mascot (.riv),\nUI Overlay & /mascot-preview"]
    TA --> INT["Phase 3: Integration Branch\nWire Track A + Track B + ActionBridge\non Staging DB (MASCOT_DRY_RUN=true)"]
    TB --> INT
    INT --> QA["Phase 4: Cafe Field QA\nRun 38 Eval Cases + Real Phone Noise Test\n+ Fine-tune Prompts & Lip-Sync"]
    QA --> LIVE["Phase 5: Go-Live\nSwitch Staging -> Prod DB,\nDisable Dry-Run, Remove Rive Watermark"]
```

---

## 8. Success Metrics (MVP KPIs)
- **Voice Order Completion Rate:** ≥ 85% of test users complete a Hindi/Hinglish pizza or burger order (with variant + add-on) purely by voice + 1 confirm tap.
- **Price & Cart Accuracy:** **100%** (zero hallucinated prices, zero wrong totals — verified deterministically from DB/cart).
- **Phone Number Capture Accuracy:** ≥ 95% valid 10-digit capture after on-screen display + read-back verification.
- **Round-Trip Latency:** ≤ 2.5 seconds average (end of user speech → mascot begins speaking Hindi reply + UI updates).
- **Mascot Performance:** Smooth 60 FPS animation on mid-range Android Chrome, `.riv` file ≤ 500 KB, initial overlay open ≤ 200ms.
