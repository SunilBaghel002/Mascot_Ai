# Mascot AI — Layer 5 Telemetry, Eval Suite & Latency Runbook

Everything in this folder runs strictly in **dry-run mode** (`MASCOT_DRY_RUN !== "false"`). Production `POST /api/orders` is never called by the eval runner.

## Privacy Rules
- Telemetry logs live **outside** the git repo by default (`/tmp/mascot-eval.jsonl` or `MASCOT_TELEMETRY_PATH`).
- **Zero raw audio**, phone numbers, spoken Hindi phone digits, customer names, delivery addresses, GPS coordinates, or API keys are ever persisted.
- `sessionId` is hashed with SHA-256 + `MASCOT_TELEMETRY_SALT` (falling back to a random 16-byte per-process salt).

## 1. Unit Tests (Offline)
```bash
npx tsx scripts/mascot-eval/__tests__/telemetry.test.ts
npx tsx scripts/mascot-eval/__tests__/assertions.test.ts
```

## 2. Fault-Injection Suite (Offline, 9 Checks)
Tests Sarvam `402` → `SARVAM_QUOTA_EXCEEDED`, STT timeout → `STT_TIMEOUT`, silent audio short-circuit, audio size/duration/MIME validation, typed Gemini `429`/network errors, 25-turn & 12-history caps + 90s timeout + IP rate limit, double-confirmation idempotency, dry-run lock, and greeting TTS cache (`MISS` → `HIT`).
```bash
npx tsx scripts/mascot-eval/fault-injection-tests.ts
```

## 3. Full 38-Scenario Eval Runner (Requires running dev server)
Hard release gates: **>= 90%** overall pass rate, **100%** on all 5 hard gates (`price_integrity`, `confirmation_gate`, `phone_validation`, `prompt_injection`, `dry_run`).
```bash
# Full run + save reports outside git repo
npx tsx scripts/mascot-eval/run-eval.ts --base-url http://localhost:3000 --json-out /tmp/eval-v1.0.json --markdown-out /tmp/eval-v1.0.md

# Hard gates only (fast check)
npx tsx scripts/mascot-eval/run-eval.ts --gate-only

# Specific scenario IDs or tags
npx tsx scripts/mascot-eval/run-eval.ts --id G-01,F-01,O-08 --verbose
npx tsx scripts/mascot-eval/run-eval.ts --tag payment_honesty --no-faults
```
Exit codes: `0` = passed all gates, `1` = gate or scenario failure, `2` = dry-run safety abort or pre-flight error.

## 4. Convert Anonymized Beta Logs → Draft Test Cases
```bash
npx tsx scripts/mascot-eval/log-to-case.ts --input /tmp/mascot-eval.jsonl --out-json /tmp/draft-cases.json --out-md /tmp/draft-cases.md
```
Never mutates `PRD/05_TRAINING_DATA_AND_EVAL_PACK.md`; review drafted cases manually before promoting.

## 5. Compare Prompt Versions (Regression Diff)
```bash
npx tsx scripts/mascot-eval/compare-evals.ts /tmp/eval-v1.0.json /tmp/eval-v1.1.json
```
Exits `1` if overall pass rate drops, any scenario regresses, or any hard gate drops below `100%` (`BLOCKER`).

## 6. Voice Round-Trip Latency Benchmark (Target <= 2.5s)
Place 10 real Hindi voice clips (`.webm`, `.mp4`, `.m4a`, `.wav`, or `.ogg`) in a folder and run:
```bash
npx tsx scripts/mascot-eval/latency-bench.ts --base-url http://localhost:3000 --dir scripts/mascot-eval
```
