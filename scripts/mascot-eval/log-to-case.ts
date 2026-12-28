import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { redactInlineText, redactPII } from "@/lib/mascot/telemetry";
import type { EvalScenario } from "./types";

interface CliOpts {
  inputPath: string;
  outJson?: string;
  outMd?: string;
  limit: number;
}

function parseArgs(argv: string[]): CliOpts {
  const opts: CliOpts = {
    inputPath: "/tmp/mascot-eval.jsonl",
    limit: 50,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const n = argv[i + 1];
    if ((a === "--input" || a === "-i") && n) {
      opts.inputPath = n;
      i++;
    } else if (a === "--out-json" && n) {
      opts.outJson = n;
      i++;
    } else if (a === "--out-md" && n) {
      opts.outMd = n;
      i++;
    } else if (a === "--limit" && n) {
      opts.limit = Math.max(1, Number(n) || 50);
      i++;
    }
  }
  return opts;
}

interface RawTelemetryLine {
  eventType?: string;
  transcript?: string;
  mood?: string;
  validationErrors?: string[];
  errorCode?: string;
  stateBefore?: string;
  stateAfter?: string;
  toolCalls?: Array<{ name?: string }>;
  rejectedToolCalls?: Array<{ name?: string }>;
  emptyTranscript?: boolean;
  timestamp?: string;
}

function isFailureEvent(evt: RawTelemetryLine): boolean {
  if (evt.eventType !== "chat_turn") return false;
  if (evt.errorCode) return true;
  if (evt.mood === "confused" || evt.mood === "error_offline") return true;
  if (Array.isArray(evt.validationErrors) && evt.validationErrors.length > 0) {
    return true;
  }
  if (Array.isArray(evt.rejectedToolCalls) && evt.rejectedToolCalls.length > 0) {
    return true;
  }
  if (evt.emptyTranscript) return true;
  return false;
}

function main(): void {
  const opts = parseArgs(process.argv.slice(2));
  const content = readFileSync(opts.inputPath, "utf8");
  const lines = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const seenKeys = new Set<string>();
  const drafts: EvalScenario[] = [];

  for (const rawLine of lines) {
    let parsed: RawTelemetryLine;
    try {
      parsed = JSON.parse(rawLine) as RawTelemetryLine;
    } catch {
      continue;
    }

    if (!isFailureEvent(parsed)) continue;

    // Defensive PII redaction even if input JSONL came from an older unredacted source
    const safeEvt = redactPII(parsed);
    const safeTranscript = redactInlineText(safeEvt.transcript ?? "").trim();
    if (!safeTranscript) continue;

    const dedupKey = `${safeTranscript.toLowerCase()}::${safeEvt.errorCode ?? ""}::${safeEvt.mood ?? ""}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const id = `DRAFT-${String(drafts.length + 1).padStart(3, "0")}`;
    const tags = ["beta_log"];
    if (safeEvt.mood === "confused") tags.push("cafe_noise");
    if (safeEvt.errorCode) tags.push("api_fallback_402_429");
    if (safeEvt.validationErrors?.some((e) => e.includes("PHONE"))) {
      tags.push("invalid_phone");
    }

    drafts.push({
      id,
      title: `Beta log review: ${safeTranscript.slice(0, 60)}`,
      sourceRef: `beta_log:${safeEvt.timestamp ?? "unknown"}`,
      source: "beta_log",
      needsHumanReview: true,
      tags,
      hardGates: [],
      executionMode: "http_chat",
      turns: [
        {
          userText: safeTranscript,
          asserts: {
            forbiddenTools: ["submitOrderToPOS"],
            ...(safeEvt.validationErrors?.length
              ? { expectValidationErrorCodes: safeEvt.validationErrors }
              : {}),
          },
        },
      ],
    });

    if (drafts.length >= opts.limit) break;
  }

  const mdLines = [
    "# Draft Eval Scenarios (From Anonymized Beta Logs)",
    "",
    "> **Review Required:** Inspect every draft below before manually adding approved cases to `PRD/05_TRAINING_DATA_AND_EVAL_PACK.md` or `scripts/mascot-eval/scenarios.json`.",
    "",
    "| Draft ID | Transcript (Redacted) | Tags | Source |",
    "| :--- | :--- | :--- | :--- |",
    ...drafts.map(
      (d) =>
        `| ${d.id} | ${d.turns[0]?.userText.replace(/\|/g, "\\|")} | ${d.tags.join(", ")} | ${d.sourceRef} |`
    ),
  ];

  if (opts.outJson) {
    mkdirSync(dirname(resolve(opts.outJson)), { recursive: true });
    writeFileSync(opts.outJson, JSON.stringify(drafts, null, 2), "utf8");
    console.log(`Wrote ${drafts.length} draft scenario(s) -> ${opts.outJson}`);
  } else {
    console.log(JSON.stringify(drafts, null, 2));
  }

  if (opts.outMd) {
    mkdirSync(dirname(resolve(opts.outMd)), { recursive: true });
    writeFileSync(opts.outMd, mdLines.join("\n"), "utf8");
    console.log(`Wrote Markdown review snippet -> ${opts.outMd}`);
  }
}

main();
