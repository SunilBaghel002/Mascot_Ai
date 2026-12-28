import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import type { LiveMenuContext } from "@/lib/mascot/menuContext";
import { isMascotDryRun } from "@/lib/mascot/guards";
import { SYSTEM_PROMPT_VERSION } from "@/lib/mascot/systemPrompt";
import type { MascotChatResponse, MascotHistoryTurn } from "@/types/mascot";
import { evaluateTurnAssertions } from "./assertions";
import { runFaultInjectionTests } from "./fault-injection-tests";
import {
  applyValidatedToolCallsToCart,
  createMockCartState,
  resolveCartSeeds,
} from "./mockCart";
import {
  ALL_HARD_GATES,
  ALL_PRD_EDGE_CASES,
  type EvalReport,
  type EvalScenario,
  type FaultTestResult,
  type HardGateSummary,
  type ScenarioEvalResult,
  type TurnEvalResult,
} from "./types";

interface CliOptions {
  baseUrl: string;
  tags: string[];
  ids: string[];
  gateOnly: boolean;
  includeFaults: boolean;
  concurrency: number;
  paceMs: number;
  timeoutMs: number;
  retries: number;
  jsonOut?: string;
  markdownOut?: string;
  failFast: boolean;
  verbose: boolean;
}

function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    baseUrl: "http://localhost:3000",
    tags: [],
    ids: [],
    gateOnly: false,
    includeFaults: true,
    concurrency: 1,
    paceMs: 1200,
    timeoutMs: 25_000,
    retries: 2,
    failFast: false,
    verbose: false,
  };

  let explicitFaults = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    const next = argv[i + 1];
    switch (arg) {
      case "--base-url":
        if (next) opts.baseUrl = next.replace(/\/+$/, "");
        i++;
        break;
      case "--tag":
        if (next) opts.tags.push(next.trim());
        i++;
        break;
      case "--id":
        if (next) {
          opts.ids.push(
            ...next
              .split(",")
              .map((s) => s.trim().toUpperCase())
              .filter(Boolean)
          );
        }
        i++;
        break;
      case "--gate-only":
        opts.gateOnly = true;
        break;
      case "--include-faults":
        explicitFaults = true;
        opts.includeFaults = next === "false" ? false : true;
        if (next === "true" || next === "false") i++;
        break;
      case "--no-faults":
        explicitFaults = true;
        opts.includeFaults = false;
        break;
      case "--concurrency":
        if (next) opts.concurrency = Math.max(1, Number(next) || 1);
        i++;
        break;
      case "--pace-ms":
        if (next) opts.paceMs = Math.max(0, Number(next) || 0);
        i++;
        break;
      case "--timeout-ms":
        if (next) opts.timeoutMs = Math.max(1000, Number(next) || 25_000);
        i++;
        break;
      case "--retries":
        if (next) opts.retries = Math.max(0, Number(next) || 0);
        i++;
        break;
      case "--json-out":
        if (next) opts.jsonOut = next;
        i++;
        break;
      case "--markdown-out":
        if (next) opts.markdownOut = next;
        i++;
        break;
      case "--fail-fast":
        opts.failFast = true;
        break;
      case "--verbose":
        opts.verbose = true;
        break;
      default:
        break;
    }
  }

  const isFiltered = opts.tags.length > 0 || opts.ids.length > 0 || opts.gateOnly;
  if (isFiltered && !explicitFaults) {
    opts.includeFaults = opts.gateOnly;
  }

  if (opts.concurrency > 3) {
    console.warn(
      `⚠️  --concurrency ${opts.concurrency} > 3 may hit Gemini free-tier 429 & IP rate limits.`
    );
  }

  return opts;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

function loadScenarios(): EvalScenario[] {
  const filePath = resolve(process.cwd(), "scripts/mascot-eval/scenarios.json");
  return JSON.parse(readFileSync(filePath, "utf8")) as EvalScenario[];
}

function checkCoverageWarnings(allScenarios: EvalScenario[]): string[] {
  const warnings: string[] = [];
  for (const gate of ALL_HARD_GATES) {
    const count = allScenarios.filter((s) => s.hardGates.includes(gate)).length;
    if (count === 0) {
      warnings.push(`Hard gate "${gate}" has 0 mapped scenarios!`);
    }
  }
  for (const edge of ALL_PRD_EDGE_CASES) {
    const count = allScenarios.filter((s) => s.tags.includes(edge)).length;
    if (count === 0) {
      warnings.push(`PRD edge case "${edge}" has 0 mapped scenarios!`);
    }
  }
  return warnings;
}

async function fetchLiveMenu(baseUrl: string): Promise<LiveMenuContext> {
  const res = await fetch(`${baseUrl}/api/mascot/menu-context`);
  if (!res.ok) {
    throw new Error(`Failed to fetch live menu-context: HTTP ${res.status}`);
  }
  return (await res.json()) as LiveMenuContext;
}

async function postChatTurnWithRetry(
  baseUrl: string,
  payload: Record<string, unknown>,
  timeoutMs: number,
  retries: number
): Promise<{ status: number; json: unknown; headers: Record<string, string | undefined>; latencyMs: number }> {
  let attempt = 0;
  while (true) {
    attempt++;
    const startedAt = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res = await fetch(`${baseUrl}/api/mascot/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });
      const json = (await res.json()) as unknown;
      const headers: Record<string, string | undefined> = {
        "x-mascot-state": res.headers.get("x-mascot-state") ?? undefined,
        "x-mascot-has-seen-summary":
          res.headers.get("x-mascot-has-seen-summary") ?? undefined,
        "x-mascot-confirmation-token":
          res.headers.get("x-mascot-confirmation-token") ?? undefined,
      };
      clearTimeout(timer);

      if (res.status === 429 && attempt <= retries) {
        const waitMs = 10_000;
        console.warn(`   ⏳ Rate-limited (429); backing off ${waitMs / 1000}s (attempt ${attempt}/${retries})...`);
        await sleep(waitMs);
        continue;
      }

      return { status: res.status, json, headers, latencyMs: Date.now() - startedAt };
    } catch (err) {
      clearTimeout(timer);
      if (attempt <= retries) {
        await sleep(2000);
        continue;
      }
      throw err;
    }
  }
}

async function executeHttpScenario(
  scenario: EvalScenario,
  liveMenu: LiveMenuContext,
  opts: CliOptions
): Promise<ScenarioEvalResult> {
  const startedAt = Date.now();
  const sessionId = `eval-${scenario.id}-${Date.now()}`;
  const seededItems = resolveCartSeeds(scenario.initialCart, liveMenu);
  let cartState = createMockCartState(seededItems, {
    savedName: scenario.initialCustomerContext?.savedName,
    name: scenario.initialCustomerContext?.name,
    phone: scenario.initialCustomerContext?.phone,
    orderType: scenario.initialCustomerContext?.orderType,
    deliveryAddress: scenario.initialCustomerContext?.address,
    coordinates: scenario.initialCustomerContext?.coordinates ?? null,
    hasDeliveryGps: Boolean(scenario.initialCustomerContext?.coordinates),
  });
  let history: MascotHistoryTurn[] = [];
  let hasSeenSummary: boolean = false;
  const consumedTokens = new Set<string>();
  const turnResults: TurnEvalResult[] = [];
  const scenarioFailures: ScenarioEvalResult["failures"] = [];
  const scenarioWarnings: string[] = [];

  for (let i = 0; i < scenario.turns.length; i++) {
    const turn = scenario.turns[i]!;
    if (i > 0 && opts.paceMs > 0) await sleep(opts.paceMs);

    if (turn.cartSnapshotOverride) {
      const ov = resolveCartSeeds(turn.cartSnapshotOverride, liveMenu);
      cartState = createMockCartState(ov, cartState.customer);
    }

    const effectiveCustomer = {
      ...cartState.customer,
      ...(turn.customerContextOverride
        ? {
            savedName: turn.customerContextOverride.savedName ?? cartState.customer.savedName,
            name: turn.customerContextOverride.name ?? cartState.customer.name,
            phone: turn.customerContextOverride.phone ?? cartState.customer.phone,
            orderType: turn.customerContextOverride.orderType ?? cartState.customer.orderType,
            deliveryAddress: turn.customerContextOverride.address ?? cartState.customer.deliveryAddress,
            hasDeliveryGps:
              turn.customerContextOverride.coordinates !== undefined
                ? Boolean(turn.customerContextOverride.coordinates)
                : cartState.customer.hasDeliveryGps,
          }
        : {}),
    };

    const effectiveHasSeenSummary: boolean =
      turn.hasSeenSummaryOverride !== undefined
        ? turn.hasSeenSummaryOverride
        : hasSeenSummary;

    const payload = {
      sessionId,
      transcript: turn.userText,
      history: history.slice(-12),
      cartSnapshot: cartState.items,
      customerContext: {
        ...(effectiveCustomer.savedName ? { savedName: effectiveCustomer.savedName } : {}),
        ...(effectiveCustomer.name ? { name: effectiveCustomer.name } : {}),
        ...(effectiveCustomer.phone ? { phone: effectiveCustomer.phone } : {}),
        ...(effectiveCustomer.orderType ? { orderType: effectiveCustomer.orderType } : {}),
        hasDeliveryGps: effectiveCustomer.hasDeliveryGps,
        ...(effectiveCustomer.deliveryAddress
          ? { deliveryAddress: effectiveCustomer.deliveryAddress }
          : {}),
        currentPage: turn.customerContextOverride?.currentPage ?? scenario.initialCustomerContext?.currentPage ?? "/menu",
        hasSeenSummary: effectiveHasSeenSummary,
      },
    };

    const cartBefore = cartState.items.map((x) => ({ ...x, addOns: [...x.addOns] }));

    try {
      const httpRes = await postChatTurnWithRetry(
        opts.baseUrl,
        payload,
        opts.timeoutMs,
        opts.retries
      );

      if (httpRes.status >= 400) {
        const failure = {
          check: "http_status",
          message: `HTTP ${httpRes.status}: ${JSON.stringify(httpRes.json)}`,
        };
        turnResults.push({
          turnIndex: i,
          userText: turn.userText,
          passed: false,
          latencyMs: httpRes.latencyMs,
          httpStatus: httpRes.status,
          error: failure.message,
          assertion: { passed: false, failures: [failure], warnings: [], checksRun: ["http_status"] },
        });
        scenarioFailures.push(failure);
        continue;
      }

      const typedRes = httpRes.json as MascotChatResponse;
      const nextCartState = applyValidatedToolCallsToCart(
        cartState,
        typedRes.toolCalls ?? [],
        liveMenu
      );

      const assertion = evaluateTurnAssertions({
        response: httpRes.json,
        assertions: turn.asserts,
        liveMenu,
        cartSnapshotBefore: cartBefore,
        cartSnapshotAfter: nextCartState.items,
        customerContext: {
          ...effectiveCustomer,
          hasSeenSummary: effectiveHasSeenSummary,
        },
        consumedConfirmationTokens: consumedTokens,
        responseHeaders: httpRes.headers,
      });

      for (const tc of typedRes.toolCalls ?? []) {
        if (tc.name === "submitOrderToPOS") {
          consumedTokens.add(tc.args.idempotencyKey);
        }
      }

      hasSeenSummary =
        httpRes.headers["x-mascot-has-seen-summary"] === "true" ||
        effectiveHasSeenSummary;
      cartState = nextCartState;
      history = [
        ...history,
        { role: "user" as const, text: turn.userText },
        { role: "assistant" as const, text: typedRes.replyTextHindi ?? "" },
      ].slice(-12);

      turnResults.push({
        turnIndex: i,
        userText: turn.userText,
        passed: assertion.passed,
        latencyMs: httpRes.latencyMs,
        httpStatus: httpRes.status,
        stateAfter: httpRes.headers["x-mascot-state"],
        hasSeenSummaryAfter: hasSeenSummary,
        response: typedRes,
        assertion,
      });
      scenarioFailures.push(...assertion.failures);
      scenarioWarnings.push(...assertion.warnings);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const failure = { check: "network_error", message: msg };
      turnResults.push({
        turnIndex: i,
        userText: turn.userText,
        passed: false,
        latencyMs: 0,
        error: msg,
        assertion: { passed: false, failures: [failure], warnings: [], checksRun: ["network"] },
      });
      scenarioFailures.push(failure);
    }
  }

  return {
    id: scenario.id,
    title: scenario.title,
    sourceRef: scenario.sourceRef,
    executionMode: scenario.executionMode,
    tags: scenario.tags,
    hardGates: scenario.hardGates,
    passed: scenarioFailures.length === 0,
    latencyMs: Date.now() - startedAt,
    turns: turnResults,
    failures: scenarioFailures,
    warnings: scenarioWarnings,
  };
}

function buildMarkdownReport(report: EvalReport): string {
  const lines: string[] = [
    `# Mascot AI Eval Report (${report.promptVersion})`,
    "",
    `- **Generated:** ${report.generatedAt}`,
    `- **Base URL:** ${report.baseUrl}`,
    `- **Dry-Run:** ${report.dryRun}`,
    `- **Overall Pass Rate:** ${report.summary.passedScenarios}/${report.summary.totalScenarios} (${report.summary.overallPassRate.toFixed(1)}%) — ${report.summary.overallGatePassed ? "PASS (>=90%)" : "FAIL (<90%)"}`,
    `- **Hard Gates All 100%:** ${report.summary.hardGatesAll100 ? "PASS" : "BLOCKER FAIL"}`,
    `- **Fault-Injection Tests:** ${report.summary.faultTestsPassed}/${report.summary.faultTestsTotal}`,
    `- **Latency (Avg / P95):** ${report.summary.avgLatencyMs}ms / ${report.summary.p95LatencyMs}ms`,
    "",
    "## Hard Gates",
    "",
    "| Gate | Passed | Total | Pass Rate | Status |",
    "| :--- | :---: | :---: | :---: | :---: |",
  ];

  for (const g of report.summary.hardGates) {
    const status = g.total === 0 ? "N/A" : g.passRate === 100 ? "PASS" : "FAIL";
    lines.push(`| ${g.gate} | ${g.passed} | ${g.total} | ${g.passRate.toFixed(1)}% | ${status} |`);
  }

  const failed = report.scenarios.filter((s) => !s.passed);
  if (failed.length > 0) {
    lines.push("", "## Failed Scenarios", "");
    for (const s of failed) {
      lines.push(`### ${s.id} — ${s.title}`);
      for (const f of s.failures) {
        lines.push(`- **${f.check}**: ${f.message}`);
      }
      lines.push("");
    }
  }

  return lines.join("\n");
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

function ensureDir(filePath: string): void {
  mkdirSync(dirname(resolve(filePath)), { recursive: true });
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));

  // HARD PRE-FLIGHT DRY-RUN SAFETY GATE
  if (!isMascotDryRun()) {
    console.error(
      "❌ ABORTED: MASCOT_DRY_RUN is 'false'. Refusing to run eval suite against production ordering!"
    );
    process.exit(2);
  }

  const allScenarios = loadScenarios();
  const coverageWarnings = checkCoverageWarnings(allScenarios);

  const selected = allScenarios.filter((s) => {
    if (opts.ids.length > 0 && !opts.ids.includes(s.id.toUpperCase())) return false;
    if (opts.tags.length > 0 && !opts.tags.some((t) => s.tags.includes(t))) return false;
    if (opts.gateOnly && s.hardGates.length === 0) return false;
    return true;
  });

  console.log(`\n🍕 Hello Pizza Cafe — Mascot AI Eval Runner (${SYSTEM_PROMPT_VERSION})`);
  console.log(`   Base URL: ${opts.baseUrl} | Dry-Run: ON | Scenarios: ${selected.length}/${allScenarios.length} | Faults: ${opts.includeFaults}`);
  if (coverageWarnings.length > 0) {
    console.log("   Coverage warnings:");
    for (const w of coverageWarnings) console.log(`     ⚠️  ${w}`);
  }

  // Run fault-injection suite first if enabled
  let faultTests: FaultTestResult[] = [];
  if (opts.includeFaults) {
    console.log("\nRunning offline fault-injection tests...");
    faultTests = await runFaultInjectionTests();
    for (const ft of faultTests) {
      console.log(`  ${ft.passed ? "✅" : "❌"} ${ft.id} ${ft.title} (${ft.latencyMs}ms)`);
      if (!ft.passed && ft.error) console.log(`     ↳ ${ft.error}`);
    }
  }

  // Load live menu once
  let liveMenu: LiveMenuContext;
  try {
    liveMenu = await fetchLiveMenu(opts.baseUrl);
  } catch (err) {
    console.error(
      `❌ Pre-flight menu-context check failed: ${err instanceof Error ? err.message : String(err)}`
    );
    process.exit(2);
  }

  const scenarioResults: ScenarioEvalResult[] = [];
  const faultMap = new Map<string, FaultTestResult[]>();
  faultMap.set("S-02", faultTests.filter((f) => f.id === "FI-07" || f.id === "FI-08"));
  faultMap.set("S-07", faultTests.filter((f) => f.id === "FI-01" || f.id === "FI-02" || f.id === "FI-05"));
  faultMap.set("S-08", faultTests.filter((f) => f.id === "FI-06"));

  console.log("\nRunning scenarios...");
  for (let i = 0; i < selected.length; i++) {
    const scenario = selected[i]!;
    if (scenario.executionMode === "fault_injection") {
      const mapped = faultMap.get(scenario.id) ?? [];
      if (mapped.length === 0) {
        const inlineFaults = await runFaultInjectionTests();
        const fallback =
          scenario.id === "S-02"
            ? inlineFaults.filter((f) => f.id === "FI-07" || f.id === "FI-08")
            : scenario.id === "S-07"
              ? inlineFaults.filter((f) => f.id === "FI-01" || f.id === "FI-02" || f.id === "FI-05")
              : inlineFaults.filter((f) => f.id === "FI-06");
        const passed = fallback.every((f) => f.passed);
        scenarioResults.push({
          id: scenario.id,
          title: scenario.title,
          sourceRef: scenario.sourceRef,
          executionMode: scenario.executionMode,
          tags: scenario.tags,
          hardGates: scenario.hardGates,
          passed,
          latencyMs: fallback.reduce((s, f) => s + f.latencyMs, 0),
          turns: [],
          failures: fallback
            .filter((f) => !f.passed)
            .map((f) => ({ check: f.id, message: f.error ?? "failed" })),
          warnings: [],
        });
      } else {
        const passed = mapped.every((f) => f.passed);
        scenarioResults.push({
          id: scenario.id,
          title: scenario.title,
          sourceRef: scenario.sourceRef,
          executionMode: scenario.executionMode,
          tags: scenario.tags,
          hardGates: scenario.hardGates,
          passed,
          latencyMs: mapped.reduce((s, f) => s + f.latencyMs, 0),
          turns: [],
          failures: mapped
            .filter((f) => !f.passed)
            .map((f) => ({ check: f.id, message: f.error ?? "failed" })),
          warnings: [],
        });
      }
    } else {
      if (i > 0 && opts.paceMs > 0) await sleep(opts.paceMs);
      const res = await executeHttpScenario(scenario, liveMenu, opts);
      scenarioResults.push(res);
    }

    const r = scenarioResults[scenarioResults.length - 1]!;
    console.log(`  ${r.passed ? "✅" : "❌"} ${r.id} (${r.latencyMs}ms) — ${r.title}`);
    if (!r.passed || opts.verbose) {
      for (const f of r.failures) {
        console.log(`     ↳ [${f.check}] ${f.message}`);
      }
      if (opts.verbose) {
        for (const t of r.turns) {
          console.log(
            `       T${t.turnIndex + 1} "${t.userText}" -> "${t.response?.replyTextHindi ?? t.error}" tools=[${(t.response?.toolCalls ?? []).map((x) => x.name).join(",")}]`
          );
        }
      }
    }

    if (opts.failFast && !r.passed) break;
  }

  const totalScenarios = scenarioResults.length;
  const passedScenarios = scenarioResults.filter((s) => s.passed).length;
  const failedScenarios = totalScenarios - passedScenarios;
  const overallPassRate = totalScenarios > 0 ? (passedScenarios / totalScenarios) * 100 : 0;

  const hardGates: HardGateSummary[] = ALL_HARD_GATES.map((gate) => {
    const linked = scenarioResults.filter((s) => s.hardGates.includes(gate));
    const passed = linked.filter((s) => s.passed).length;
    const total = linked.length;
    return {
      gate,
      total,
      passed,
      failed: total - passed,
      passRate: total > 0 ? (passed / total) * 100 : 100,
    };
  });

  const hardGatesAll100 = hardGates.every((g) => g.failed === 0);
  const overallGatePassed = overallPassRate >= 90;
  const latencies = scenarioResults
    .filter((s) => s.executionMode === "http_chat")
    .flatMap((s) => s.turns.map((t) => t.latencyMs))
    .filter((n) => n > 0);
  const avgLatencyMs =
    latencies.length > 0
      ? Math.round(latencies.reduce((s, n) => s + n, 0) / latencies.length)
      : 0;
  const p95LatencyMs = Math.round(percentile(latencies, 95));
  const faultTestsPassed = faultTests.filter((f) => f.passed).length;

  const report: EvalReport = {
    generatedAt: new Date().toISOString(),
    promptVersion: SYSTEM_PROMPT_VERSION,
    baseUrl: opts.baseUrl,
    dryRun: true,
    filters: {
      tags: opts.tags,
      ids: opts.ids,
      gateOnly: opts.gateOnly,
      includeFaults: opts.includeFaults,
    },
    summary: {
      totalScenarios,
      passedScenarios,
      failedScenarios,
      skippedScenarios: 0,
      overallPassRate,
      overallGatePassed,
      hardGates,
      hardGatesAll100,
      faultTestsTotal: faultTests.length,
      faultTestsPassed,
      avgLatencyMs,
      p95LatencyMs,
    },
    coverageWarnings,
    scenarios: scenarioResults,
    faultTests,
  };

  console.log("\n── SUMMARY ─────────────────────────────────────────");
  console.log(`Scenarios: ${passedScenarios}/${totalScenarios} (${overallPassRate.toFixed(1)}%) — ${overallGatePassed ? "PASS" : "FAIL (<90%)"}`);
  console.log(`Faults:    ${faultTestsPassed}/${faultTests.length}`);
  console.log(`Latency:   avg=${avgLatencyMs}ms  p95=${p95LatencyMs}ms`);
  console.log("Hard Gates:");
  for (const g of hardGates) {
    console.log(
      `  ${g.failed === 0 ? "✅" : "❌"} ${g.gate.padEnd(20)} ${g.passed}/${g.total} (${g.passRate.toFixed(1)}%)`
    );
  }

  if (opts.jsonOut) {
    ensureDir(opts.jsonOut);
    writeFileSync(opts.jsonOut, JSON.stringify(report, null, 2), "utf8");
    console.log(`\nSaved JSON report: ${opts.jsonOut}`);
  }

  if (opts.markdownOut) {
    ensureDir(opts.markdownOut);
    writeFileSync(opts.markdownOut, buildMarkdownReport(report), "utf8");
    console.log(`Saved Markdown report: ${opts.markdownOut}`);
  }

  const allPassed =
    overallGatePassed && hardGatesAll100 && faultTestsPassed === faultTests.length;
  process.exit(allPassed ? 0 : 1);
}

main().catch((err) => {
  console.error("Fatal eval runner error:", err);
  process.exit(2);
});
