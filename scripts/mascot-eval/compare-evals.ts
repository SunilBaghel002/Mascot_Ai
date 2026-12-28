import { readFileSync } from "node:fs";
import type { EvalReport } from "./types";

function parseArgs(argv: string[]): { baselinePath: string; candidatePath: string } {
  let baselinePath = "";
  let candidatePath = "";
  const positionals: string[] = [];

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const n = argv[i + 1];
    if ((a === "--baseline" || a === "-b") && n) {
      baselinePath = n;
      i++;
    } else if ((a === "--candidate" || a === "-c") && n) {
      candidatePath = n;
      i++;
    } else if (!a.startsWith("-")) {
      positionals.push(a);
    }
  }

  if (!baselinePath) baselinePath = positionals[0] ?? "";
  if (!candidatePath) candidatePath = positionals[1] ?? "";

  if (!baselinePath || !candidatePath) {
    console.error("Usage: npx tsx scripts/mascot-eval/compare-evals.ts <baseline.json> <candidate.json>");
    process.exit(2);
  }
  return { baselinePath, candidatePath };
}

function main(): void {
  const { baselinePath, candidatePath } = parseArgs(process.argv.slice(2));
  const stripBom = (s: string) => s.replace(/^\uFEFF/, "");
  const baseline = JSON.parse(stripBom(readFileSync(baselinePath, "utf8"))) as EvalReport;
  const candidate = JSON.parse(stripBom(readFileSync(candidatePath, "utf8"))) as EvalReport;

  console.log(`\n── Eval Report Diff: ${baseline.promptVersion} -> ${candidate.promptVersion} ──`);
  const overallDelta = candidate.summary.overallPassRate - baseline.summary.overallPassRate;
  const latencyDelta = candidate.summary.avgLatencyMs - baseline.summary.avgLatencyMs;
  const p95Delta = candidate.summary.p95LatencyMs - baseline.summary.p95LatencyMs;

  console.log(
    `Overall Pass Rate: ${baseline.summary.overallPassRate.toFixed(1)}% -> ${candidate.summary.overallPassRate.toFixed(1)}% (${overallDelta >= 0 ? "+" : ""}${overallDelta.toFixed(1)}%)`
  );
  console.log(
    `Avg Latency:       ${baseline.summary.avgLatencyMs}ms -> ${candidate.summary.avgLatencyMs}ms (${latencyDelta >= 0 ? "+" : ""}${latencyDelta}ms)`
  );
  console.log(
    `P95 Latency:       ${baseline.summary.p95LatencyMs}ms -> ${candidate.summary.p95LatencyMs}ms (${p95Delta >= 0 ? "+" : ""}${p95Delta}ms)`
  );

  let hasHardGateBlocker = false;
  console.log("\nHard Gates:");
  for (const candGate of candidate.summary.hardGates) {
    const baseGate = baseline.summary.hardGates.find((g) => g.gate === candGate.gate);
    const baseRate = baseGate?.passRate ?? 100;
    const delta = candGate.passRate - baseRate;
    const isBlocker = candGate.total > 0 && candGate.passRate < 100;
    if (isBlocker) hasHardGateBlocker = true;
    const tag = isBlocker ? "BLOCKER" : "OK";
    console.log(
      `  ${isBlocker ? "❌" : "✅"} ${candGate.gate.padEnd(20)} ${baseRate.toFixed(1)}% -> ${candGate.passRate.toFixed(1)}% (${delta >= 0 ? "+" : ""}${delta.toFixed(1)}%) [${tag}]`
    );
  }

  const baseMap = new Map(baseline.scenarios.map((s) => [s.id, s]));
  const fixed: string[] = [];
  const regressed: string[] = [];
  const stillFailing: string[] = [];

  for (const candS of candidate.scenarios) {
    const baseS = baseMap.get(candS.id);
    if (!baseS) continue;
    if (!baseS.passed && candS.passed) fixed.push(candS.id);
    else if (baseS.passed && !candS.passed) regressed.push(candS.id);
    else if (!baseS.passed && !candS.passed) stillFailing.push(candS.id);
  }

  console.log(`\nFixed (${fixed.length}):         ${fixed.join(", ") || "none"}`);
  console.log(`Regressed (${regressed.length}):     ${regressed.join(", ") || "none"}`);
  console.log(`Still Failing (${stillFailing.length}): ${stillFailing.join(", ") || "none"}`);

  const shouldFail = hasHardGateBlocker || regressed.length > 0 || overallDelta < 0;
  process.exit(shouldFail ? 1 : 0);
}

main();
