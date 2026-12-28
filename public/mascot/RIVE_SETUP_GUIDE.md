# Pizzo Bot — Rive Editor Setup Guide (Track B)

This guide explains **exactly** how to build and export `hello-pizza-mascot.riv` in the **free Rive Editor** (`https://rive.app`) so `components/mascot/MascotStage.tsx` picks it up automatically with **zero code changes**!

> **Good news:** Rive does **not** need an API key! You build the animation visually in the free browser editor and export a single `.riv` file into this folder:
> `public/mascot/hello-pizza-mascot.riv`

---

## Step 1: Create the Rive File (Free Account)
1. Go to [https://rive.app](https://rive.app) → sign in (Free plan is ₹0 for prototyping).
2. Create a **New File** → set the Artboard size to **`512 × 512 px`** with a **transparent background**.
3. Rename the Artboard to **exact string**: **`HelloPizzaMascot`**.

---

## Step 2: Build Pizzo Bot Layers (Reference: `concepts/02-pizzo-bot-ai.jpg`)
Create these clean, separate groups so every part moves independently:
1. `Shadow` — subtle dark ellipse underneath wheels.
2. `Wheels` — 2 rounded grey/espresso wheels.
3. `Base` — cream curved hover-base.
4. `Arm_Left_Peel` — pivot at shoulder; contains arm + red glove + wooden peel + pizza slice.
5. `Arm_Right_Wave` — pivot at shoulder; waves hello!
6. `Body` — red outer shell + cream belly panel + mini pizza-slice badge.
7. `Ears` — left & right ear cups (tint `#f97316` when `isMicActive == true`).
8. `Head` — red rounded shell + cream stripes + dark visor screen (`#1e1615`).
9. `Visor_Eyes` — eye states:
   - `Eyes_Happy` (crescent arcs — `idle`, `greeting`, `speaking`)
   - `Eyes_Listen` (wide glowing circles — `listening`)
   - `Eyes_Think` (glancing up-right — `thinking`)
   - `Eyes_Star` (sparkle stars — `happy_cart`, `order_confirmed`)
   - `Eyes_Confused` (tilted brow + `?` — `confused`)
   - `Eyes_Offline` (sleepy flat arcs — `error_offline`)
10. `Visor_Mouth_Soundwave` — **7 vertical rounded golden bars (`#fde047`)**!
    - This is Pizzo Bot's superpower: animating 7 bars is **much cleaner and smoother** than rigging cartoon lips for Hindi!
11. `Chef_Hat` — fluffy cream toque sitting on top of the head.

---

## Step 3: Create the Locked State Machine & Inputs
Switch to **Animate** mode → create a State Machine named **EXACTLY**:
- **`MascotStateMachine`**

Add these **EXACT Inputs** (case-sensitive!):

| Input Name | Type | Values | Purpose |
| :--- | :--- | :--- | :--- |
| `mood` | **Number** | `0`..`8` | Switches character mood state |
| `mouthOpen` | **Number** | `0`..`100` | Drives 1D Blend State of the 7 soundwave bars |
| `isMicActive` | **Boolean** | `true` / `false` | Glows ears/visor ring amber while listening |
| `wave` | **Trigger** | — | Fires greeting wave animation |
| `celebrate` | **Trigger** | — | Fires happy jump + sparkle burst |

### Exact `mood` Number Mapping
| `mood` | Key | Animation |
| :---: | :--- | :--- |
| `0` | `idle` | Breathing bob + periodic blink |
| `1` | `greeting` | Wave right hand + happy eyes |
| `2` | `listening` | Wide eyes + lean forward + glow ring |
| `3` | `thinking` | Eyes look up + 3 bouncing dots in visor |
| `4` | `speaking` | Happy eyes + **soundwave bars linked to `mouthOpen`** |
| `5` | `happy_cart` | Quick joyful hop + star eyes |
| `6` | `order_confirmed` | Big jump + both arms cheer + confetti |
| `7` | `confused` | Side head tilt + `?` badge |
| `8` | `error_offline` | Sleepy eyes + flat mouth + amber dot |

---

## Step 4: Wire Lip-Sync (1D Blend State)
1. Create **2 short timelines** containing only the 7 soundwave bars:
   - `Bars_Closed` — all 7 bars height `~6 px` (gentle resting smile)
   - `Bars_Open` — center bars height `~40 px`, outer bars `~18 px` (energetic speaking waveform)
2. On a **parallel Layer** inside `MascotStateMachine`, add a **Blend 1D** node bound to input **`mouthOpen`**:
   - Key `0` → `Bars_Closed`
   - Key `100` → `Bars_Open`
3. That's it! Our `useAudioLipSync.ts` hook feeds real-time Sarvam Hindi audio RMS (`0..100`) straight into `mouthOpen` at 60 FPS!

---

## Step 5: Export & Drop In (Zero Code Changes!)
1. In Rive Editor: **Export → Download → For Runtime (`.riv`)**.
2. Save it to: **`public/mascot/hello-pizza-mascot.riv`** (target size **≤ 500 KB**).
3. Open `/mascot-preview` in the browser — **`MascotStage.tsx` auto-detects the `.riv` file** and switches from `PizzoBotSvg` to the live Rive canvas automatically!

> **Watermark note:** Free-plan `.riv` exports display a small Rive splash screen on load. When ready for public launch, upgrade to **Rive Cadet (~$9/seat/mo annual)** and re-export — or keep `useFallbackSvg={true}` (`PizzoBotSvg.tsx`, 100% watermark-free!).
