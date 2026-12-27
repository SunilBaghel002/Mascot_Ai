# 03 — Track B PRD: Mascot Visuals, Rive State Machine & UI Overlay

**Owner:** Friend 2 (Designer / Frontend / Rive Developer)  
**Git Branch:** `feat/mascot-ui`  
**Reads With:** [04_INTEGRATION_CONTRACT_AND_RULES.md](./04_INTEGRATION_CONTRACT_AND_RULES.md)  
**Goal:** Design the Hello Pizza Cafe mascot character, build the animated **Rive (`.riv`)** state machine with real-time lip-sync, and create the responsive phone/desktop mascot UI overlay — **100% testable standalone** on `/mascot-preview` with fake moods and sample audio **before** Track A is finished.

---

## 1. Track B Responsibilities & File Ownership

You **ONLY** create/edit files inside these paths:
- `public/mascot/**` (exported `hello-pizza-mascot.riv`, fallback static/SVG mascot art, optional subtle sound effects)
- `components/mascot/**`:
  - `TalkToMascotButton.tsx` (floating bottom button)
  - `MascotOverlay.tsx` (mobile bottom sheet / desktop floating dock shell)
  - `MascotStage.tsx` (renders Rive `.riv` canvas + automatic fallback `MascotSvgFallback.tsx`)
  - `MascotSvgFallback.tsx` (clean layered SVG/Framer Motion placeholder driven by the **exact same props** as `MascotStage`!)
  - `MascotCaptions.tsx` (live user transcript + mascot Hindi/Hinglish reply captions)
  - `MascotMicControls.tsx` (Tap-to-Talk / Push-to-Talk button, animated waveform ring, stop/replay/mute)
  - `MascotQuickChips.tsx` (clickable Hindi/Hinglish suggestion chips)
  - `MascotSummaryCard.tsx` (itemized cart/summary card + ₹ total + Confirm button)
  - `MascotCustomerForm.tsx` (huge editable Name, Phone `+91`, Order Type toggle, optional Delivery GPS prompt)
- `lib/mascot-ui/**` (Web Audio API lip-sync analyser hook `useAudioLipSync.ts`, reduced-motion helper, UI motion constants)
- `app/mascot-preview/page.tsx` (standalone dev playground with buttons to trigger every mood, drag a `mouthOpen` slider `0–100`, play a test audio clip, and test mobile + desktop layouts!)

> **DO NOT** touch `app/api/mascot/**`, `lib/mascot/**`, `app/(store)/**`, `store/cart.ts`, `prisma/schema.prisma`, or `app/api/orders/**` (see `04_INTEGRATION_CONTRACT_AND_RULES.md`).

---

## 2. Mascot Identity & Visual Brand Direction

### Character Concept ("Chef Slicey" / "Pizza Bhai" — pick final nickname with owner!)
- **Silhouette:** Friendly stylized **wood-fired pizza slice chef** (or smiling cute chef mascot holding a mini spatula) wearing a crisp white **toque (chef hat)** and red apron with the Hello Pizza vibe.
- **Personality:** Warm, cheerful, fast, polite (*"आप / जी"*), proudly North Indian cafe host — **never** robotic or scary.
- **Design Rules:** Clean thick vector shapes (no cluttered tiny gradients or 500-path shadows) so it renders razor-sharp on small phone screens (120px tall) and stays tiny in file size!

### Brand Color Palette (Matched to `app/globals.css`)
| Token | Hex | Where to Use |
| :--- | :--- | :--- |
| **Primary Red** | `#e31837` (hover `#cc1530`) | Button, chef apron, active mic pulse, primary highlights |
| **Secondary Burgundy** | `#722F37` | Deep accents, apron trim, dark button edges |
| **Accent Orange** | `#f97316` | Cheese/crust warmth, thinking sparkle, pizza glow |
| **Warm Cream / BG** | `#fafaf9` / `#f5f5f4` | Mascot drawer background, caption cards, chef hat shading |
| **Warm Dark / Ink** | `#1c1917` | Eyes, outlines, captions, sticky bill summary card |
| **Veg / Success Green** | `#16a34a` / `#22c55e` | Happy cart checkmark, order confirmed confetti, veg indicators |
| **Warning Amber** | `#f59e0b` | Listening/reviewing pulse, confused tilt accent |

---

## 3. Rive Licensing, Performance & Asset Budget

### Free vs. Paid Rule
- **Prototyping:** The **Rive Web Editor** is **free** — design, rig, animate state machines, and export `hello-pizza-mascot.riv` at ₹0 cost.
- **Splash Screen Notice:** `.riv` files exported on the **Free plan** show a **Rive splash screen/watermark** on load. Do **not** waste time trying to hack around it — build cleanly on the Free plan during MVP testing. Before public cafe launch, the owner can either:
  - Upgrade to **Rive Cadet** (~$9/seat/month billed annually) and re-export without the splash screen, **OR**
  - Temporarily toggle `useFallbackSvg={true}` (`MascotSvgFallback.tsx`, zero watermark, ₹0 cost).

### Strict Performance Rules
- **File Size:** Exported `public/mascot/hello-pizza-mascot.riv` must be **≤ 500 KB** (ideal: 50–250 KB).
- **Artboard Ratio:** `1:1` square (`512 × 512` px vector artboard), transparent background so it blends seamlessly over light or dark sheets.
- **Target FPS:** Solid **60 FPS** on budget Android phones (avoid heavy feathered blurs or excessive mesh vertex counts!).
- **Bundle:** Use `@rive-app/react-canvas` (lazy-loaded with `next/dynamic` `ssr: false` so initial website load speed is NOT slowed down before the user clicks the mascot button!).

---

## 4. Exact Rive State Machine Contract (LOCKED!)

> **CRITICAL:** The Artboard name, State Machine name, and every Input name/type below are **LOCKED** so Track C can drive your `.riv` file with zero guesswork. Do **NOT** rename them without updating `04_INTEGRATION_CONTRACT_AND_RULES.md`!

- **File Path:** `public/mascot/hello-pizza-mascot.riv`
- **Artboard Name:** `HelloPizzaMascot`
- **State Machine Name:** `MascotStateMachine`

### Locked State Machine Inputs

| Input Name | Rive Type | Range / Values | Driven By |
| :--- | :--- | :--- | :--- |
| `mood` | `Number` | `0` to `8` (see table below) | `MascotStage` prop `mood` |
| `mouthOpen` | `Number` | `0` (closed) to `100` (wide open) | Web Audio `AnalyserNode` RMS volume (`useAudioLipSync`) |
| `isMicActive` | `Boolean` | `true` / `false` | Active recording state (glows mic ring / perks ears/hat) |
| `wave` | `Trigger` | Fire once | Fired when overlay opens (`greeting`) |
| `celebrate` | `Trigger` | Fire once | Fired on `addToCart` (`happy_cart`) & `order_confirmed` |
| `lookX` *(optional)* | `Number` | `-100` (left) to `+100` (right) | Subtle glance toward filtered menu cards / pointer |
| `lookY` *(optional)* | `Number` | `-100` (down) to `+100` (up) | Subtle glance toward caption or cart button |

### All 9 Animation States (`mood` Enum Mapping)

| `mood` # | String Key (`MascotMood`) | Visual Behavior & Emotion | Loop? | Typical Duration / Exit |
| :---: | :--- | :--- | :---: | :--- |
| `0` | `"idle"` | Gentle breathing bob, warm smile, subtle eye blink every 3–5s | Yes | Default rest state |
| `1` | `"greeting"` | Big smile, chef hat bounce, waving hand (`wave` trigger) | No (→ `idle`) | ~2.0s intro on open, holds smile while speaking greeting |
| `2` | `"listening"` | Slight forward lean, attentive wide eyes, subtle head nod, glowing amber/red ring (`isMicActive=true`) | Yes | While user holds/taps mic |
| `3` | `"thinking"` | Eyes glance up-right, tiny floating pizza/sparkle dots spinning, gentle tilt | Yes | While waiting for `/api/mascot/stt` or `/api/mascot/chat` |
| `4` | `"speaking"` | Attentive cheerful expression, subtle eyebrow bounce + head sway; **mouth driven live by `mouthOpen` (0–100)** | Yes | While TTS audio plays; transitions to `idle` when audio ends |
| `5` | `"happy_cart"` | Quick joyful hop, thumbs-up / wink, sparkle burst (`celebrate` trigger) | No (→ `idle`) | ~1.5s when an item is added to cart |
| `6` | `"order_confirmed"` | Big celebratory jump, both hands up, mini confetti burst + big grin | No (→ `idle`) | ~3.0s on successful `POST /api/orders` |
| `7` | `"confused"` | Gentle side head-tilt, raised eyebrow, soft *"hmm?"* mouth (NOT angry!) | No (→ `idle`) | ~1.8s when cafe noise causes empty transcript / invalid phone |
| `8` | `"error_offline"` | Sleepy/apologetic expression with small floating wrench/wifi dot | Yes | When API/credits/network offline (shows touch fallback!) |

### Recommended Mouth Shapes (Blend Driven by `mouthOpen`)
Bind `mouthOpen` (`0–100`) to a **1D Blend State** in Rive with at least 4 keyframes:
- `0–10`: Closed warm smile (resting)
- `11–35`: Slightly parted mouth (*"m/n/s/t"*)
- `36–70`: Medium open rounded mouth (*"o/e/i"*)
- `71–100`: Wide happy speaking mouth (*"aa/ha/pizza!"*)

> Note: Keep mouth shapes **smoothly blended** (no harsh snapping!). `useAudioLipSync` updates `mouthOpen` via `requestAnimationFrame` with attack/release smoothing so Hindi syllables look lively and natural.

---

## 5. Real-Time Audio Lip-Sync Spec (`lib/mascot-ui/useAudioLipSync.ts`)

1. Connect the playing `<audio>` element (or decoded `AudioBufferSourceNode`) to an `AudioContext` → `AnalyserNode` (`fftSize = 256`, `smoothingTimeConstant = 0.65`).
   - **iOS Safari Rule:** Always create/resume `AudioContext` inside the user's **first click gesture** (clicking *"Talk to Our Mascot"*), otherwise iOS silences audio!
2. On every `requestAnimationFrame` while audio is playing:
   - Read time-domain samples (`getByteTimeDomainData`).
   - Compute RMS amplitude (`0..1`).
   - Apply noise gate (`if rms < 0.02 -> target = 0`).
   - Scale & clamp: `target = Math.min(100, Math.round((rms - 0.02) * 320))`.
   - Smooth: `current = current + (target - current) * (target > current ? 0.55 : 0.25)` (snappy open, natural close!).
   - Push `current` directly to the Rive `mouthOpen` input (and expose a CSS variable/prop for `MascotSvgFallback`).
3. When audio ends or errors, smoothly decay `mouthOpen` back to `0` within 150ms and switch `mood` back to `"idle"` (or `"listening"` if auto-next-turn).
4. If `prefers-reduced-motion: reduce` is enabled, suppress hops/confetti/sway while keeping gentle mouth/state feedback.

---

## 6. UI Layout & Responsive Component Rules

### 6.1 Closed State — `TalkToMascotButton.tsx`
- Fixed bottom-right on Desktop (`bottom-6 right-6`), bottom-center pill on Mobile (`bottom-4` — **MUST automatically shift upward above `StickyCartBar` (`bottom-24`) when cart has ≥ 1 item!** Zero overlap with existing `StickyCartBar` or checkout mobile bar!).
- Label: **"Talk to Our Mascot"** with a tiny animated mascot avatar head + Hindi subtitle *"बोलकर ऑर्डर करें"*.
- Must stay **hidden** on `/order-confirmed` (or collapse to tiny icon) so it never blocks the live kitchen tracking card.
- Z-index rule: **strictly `z-[80]`–`z-[95]`** (above header `z-50` and `StickyCartBar` `z-50`, **below** `ItemCustomizationModal` `z-[100]` if both ever open simultaneously — or manage modal stacking cleanly!).

### 6.2 Open State — `MascotOverlay.tsx`
> **KEY UX RULE:** The mascot **must NEVER completely hide the menu behind it!** Customers need to **watch** the website automatically filter to *only pizzas* or *only burgers* as they speak!

- **Mobile (`< 768px`):** Compact **bottom sheet** (~38–44% viewport height max while browsing, expandable to ~72% during final summary/checkout!). Top half of the phone screen continues showing the live filtered menu cards so the user clearly sees pizzas/burgers appear!
- **Desktop (`≥ 1024px`):** Floating right-hand side dock (`width: 380px`, `max-height: 82vh`, `rounded-3xl`, crisp white glassmorphism matching `globals.css` `.glass`), leaving the entire left/main website canvas live and interactive!
- **Controls Inside the Overlay:**
  - Header bar: Mascot name + small *"Live Hindi AI"* dot + Minimize / Close `X` button (**closing NEVER clears the cart!**).
  - Mascot stage (`120–160px` mobile, `180–200px` desktop) with subtle mood glow behind character.
  - Captions strip: Max 2 visible lines (latest user speech pill + latest mascot Hindi/Hinglish reply).
  - Quick chips row (horizontally scrollable, 2–4 context-aware buttons like *"🍕 Pizza"*, *"🍔 Burger"*, *"➕ Extra Cheese"*, *"✅ Checkout"*).
  - Mic controls bar: Large accessible **Tap to Speak / Stop** primary button (`#e31837`, min `52×52px` touch target!) + mute audio toggle + *"Type instead"* input toggle for loud cafes or denied mic permission.
- **On Summary / Customer Info Step:**
  - `MascotSummaryCard`: Shows every cart item, variant name, add-ons, qty, line total, Subtotal, **5% GST**, Delivery Fee (if Delivery), **Grand Total (₹)**.
  - `MascotCustomerForm`: Order type segmented buttons (`Dine In` | `Pickup` | `Delivery`), big editable **Name** input, huge **+91 10-digit Phone** input (easy to fix a misheard digit by hand!), optional Delivery Address + `"Detect My Location"` button, and big **"Confirm & Send to Kitchen"** button (**Pay at Counter / COD badge** clearly shown!).

---

## 7. Track B Acceptance Criteria (Definition of Done)

Friend 2 is ready to merge when ALL of these pass on `/mascot-preview`:
- [ ] `public/mascot/hello-pizza-mascot.riv` exists, ≤ 500 KB, uses exact Artboard/StateMachine/Input names from Section 4 (OR `MascotSvgFallback.tsx` is complete and polished while Rive finishes).
- [ ] All 9 `mood` states (`0..8`) visibly distinct and smoothly transitioning on `/mascot-preview`.
- [ ] `mouthOpen` lip-sync tested with a real Hindi `.mp3/.wav` clip via `useAudioLipSync.ts` (smooth open/close, returns to `0` on silence/end).
- [ ] Mobile layout (375×812) shows filtered website area simultaneously above the bottom sheet — zero overlap with `StickyCartBar` (`z-50`).
- [ ] Desktop layout (1440×900) floats cleanly as a 380px right-side dock.
- [ ] `MascotSummaryCard` and `MascotCustomerForm` match `Mascot_Ai` brand tokens (`#e31837`, `warm-*` palette) and display editable `+91` phone digits clearly.
- [ ] Works seamlessly with `prefers-reduced-motion: reduce` and keyboard navigation (`aria-label` on mic, close, mute buttons).
- [ ] `tsc --noEmit` passes with zero errors; zero edits outside Track B's owned folders.
