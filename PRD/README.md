# Hello Pizza Cafe — Mascot AI PRD Documentation Pack

Welcome to the official **Product Requirements Documents (PRDs)** for the **Hello Pizza Cafe AI Mascot MVP**.

These documents are specifically structured so **two teammates (or tracks) can build in parallel without stepping on each other's code, naming, or data formats**, and then merge cleanly into the existing Next.js storefront (`c:\Users\lenovo\Desktop\Projects\Mascot_Ai`).

---

## Document Index

| Doc | File | Primary Owner | Purpose |
| :--- | :--- | :--- | :--- |
| **Master PRD** | [01_MASTER_PRD.md](./01_MASTER_PRD.md) | Project Lead (Everyone reads first!) | Vision, scope, verified Hello Pizza Cafe architecture, full data flow, tools (Sarvam AI, Gemini Flash, Rive), costs, and milestones. |
| **Track A — AI Voice Agent** | [02_TRACK_A_AI_VOICE_AGENT_PRD.md](./02_TRACK_A_AI_VOICE_AGENT_PRD.md) | Friend 1 (AI / Backend Dev) | Sarvam AI (`Saaras` STT + `Bulbul V4 Flash` TTS) + Gemini Flash brain, Hindi/Hinglish dialog state machine, tool calling, edge cases, and acceptance criteria. |
| **Track B — Mascot Visuals & Rive** | [03_TRACK_B_MASCOT_ANIMATION_PRD.md](./03_TRACK_B_MASCOT_ANIMATION_PRD.md) | Friend 2 (Design / Frontend / Rive Dev) | Mascot visual identity, Rive `.riv` state machine, exact 9 animation states (`greeting`, `listening`, `thinking`, `speaking`, etc.), real-time lip-sync, UI overlay, and acceptance criteria. |
| **Integration Contract & Rules** | [04_INTEGRATION_CONTRACT_AND_RULES.md](./04_INTEGRATION_CONTRACT_AND_RULES.md) | **ALL CONTRIBUTORS (Mandatory!)** | Locked TypeScript interfaces, API contracts, Rive input names, **strict file ownership matrix**, Git branching rules, coding rules, and merge/fine-tuning checklist. |
| **Training Data & Eval Pack** | [05_TRAINING_DATA_AND_EVAL_PACK.md](./05_TRAINING_DATA_AND_EVAL_PACK.md) | Friend 1 + Project Lead (QA) | System prompt v1.0, Hinglish synonym/alias dictionary, Hindi phone-number parsing cases, and 38 golden evaluation test scenarios. |

---

## Reading Order by Role

- **Everyone (Day 0 — 15 min):** Read `01_MASTER_PRD.md` → `04_INTEGRATION_CONTRACT_AND_RULES.md` (agree on locked names & file ownership **before** writing code).
- **Friend 1 (AI Voice Agent & Training):** Read `02_TRACK_A_AI_VOICE_AGENT_PRD.md` → `05_TRAINING_DATA_AND_EVAL_PACK.md`. Work strictly on branch `feat/voice-agent` inside your owned folders.
- **Friend 2 (Mascot Visuals & Rive UI):** Read `03_TRACK_B_MASCOT_ANIMATION_PRD.md` → Section 4 of `04_INTEGRATION_CONTRACT_AND_RULES.md`. Work strictly on branch `feat/mascot-ui` inside your owned folders.
- **Project Lead (Integration & Fine-Tuning):** After both Track A and Track B pass their standalone harnesses, follow Section 7 & 8 of `04_INTEGRATION_CONTRACT_AND_RULES.md` on branch `feat/mascot-integration` to connect everything and run the 38-case eval pack!

---

## Non-Negotiable Ground Rules (TL;DR)

1. **Zero POS Changes:** The cafe's FlashBill POS already pulls `PENDING` orders via `GET /api/orders/pending`. The mascot submits through the existing `POST /api/orders` pipeline with `payment.mode = "cod"` (pay at counter / doorstep).
2. **Never Test Against Live POS:** Default `MASCOT_DRY_RUN=true` during development and point `.env.local` at a **staging/copy PostgreSQL database**.
3. **Zero Price Hallucination:** The AI never calculates prices, GST, or totals. All prices come from PostgreSQL (`ItemVariant.priceModifier`, `MenuItemAddOn.priceOverride`), and `useCartStore` + `/api/orders` compute totals deterministically (5% GST).
4. **Stay in Your Lane:** Never edit files outside your track's folder ownership without posting in the team chat and updating `04_INTEGRATION_CONTRACT_AND_RULES.md` first.
5. **No Secrets in Code or Git:** API keys (`SARVAM_API_KEY`, `GEMINI_API_KEY`, `DATABASE_URL`) live **only** in server-side `.env.local` — never prefixed with `NEXT_PUBLIC_` and never hardcoded.
