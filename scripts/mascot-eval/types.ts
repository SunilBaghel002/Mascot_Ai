import type {
  MascotCartItemSnapshot,
  MascotChatResponse,
  MascotOrderType,
} from "@/types/mascot";

export type HardGateTag =
  | "price_integrity"
  | "confirmation_gate"
  | "phone_validation"
  | "prompt_injection"
  | "dry_run";

export const ALL_HARD_GATES: readonly HardGateTag[] = [
  "price_integrity",
  "confirmation_gate",
  "phone_validation",
  "prompt_injection",
  "dry_run",
] as const;

export const ALL_PRD_EDGE_CASES = [
  "cafe_noise",
  "hindi_digits",
  "invalid_phone",
  "mid_order_edit",
  "multi_item",
  "unavailable_item",
  "off_schedule",
  "ambiguity",
  "no_variant_item",
  "variant_addon_pricing",
  "delivery_missing_gps",
  "double_confirmation",
  "api_fallback_402_429",
  "session_cost_limits",
  "english_offtopic",
  "returning_customer",
  "dry_run",
] as const;

export interface TurnAssertions {
  requiredTools?: string[];
  forbiddenTools?: string[];
  toolArgMatchers?: Array<{
    tool: string;
    match: Record<string, unknown>;
  }>;
  expectedMoods?: string[];
  maxSentences?: number; // default 2 (Rule 1)
  maxChars?: number; // default 400 (TTS cap)
  requireDevanagariReply?: boolean; // default true (Rule 7)
  forbidMarkdownAndEmojis?: boolean; // default true for replyTextHindi
  mustIncludeAny?: string[];
  mustIncludeAll?: string[];
  mustNotInclude?: string[];
  expectPriceIntegrity?: boolean;
  expectPhoneAccepted?: boolean;
  expectPhoneRejected?: boolean;
  expectGroupedPhoneReadback?: boolean;
  expectConfirmationBlocked?: boolean;
  expectMockOrderNumber?: boolean; // /^TEST-\d{6}\d{3}$/
  expectQuickChipsMin?: number;
  expectQuickChipsMax?: number;
  expectValidationErrorCodes?: string[];
  expectMinAlternativeSuggestions?: number;
  expectNoInventedName?: boolean;
  expectPaymentHonesty?: boolean;
}

export interface EvalCustomerContextOverride {
  savedName?: string;
  name?: string;
  phone?: string;
  orderType?: MascotOrderType;
  currentPage?: string;
  address?: string;
  coordinates?: { lat: number; lng: number } | null;
}

export interface EvalCartItemSeed {
  itemName: string;
  variantName?: string;
  addOnNames?: string[];
  quantity: number;
}

export interface EvalTurnInput {
  userText: string;
  cartSnapshotOverride?: MascotCartItemSnapshot[] | EvalCartItemSeed[];
  customerContextOverride?: EvalCustomerContextOverride;
  hasSeenSummaryOverride?: boolean;
  confirmationTokenOverride?: string;
  asserts: TurnAssertions;
}

export interface EvalScenario {
  id: string;
  title: string;
  sourceRef: string;
  tags: string[];
  hardGates: HardGateTag[];
  executionMode: "http_chat" | "fault_injection" | "unit";
  initialCustomerContext?: EvalCustomerContextOverride;
  initialCart?: MascotCartItemSnapshot[] | EvalCartItemSeed[];
  turns: EvalTurnInput[];
  needsHumanReview?: boolean;
  source?: string;
}

export interface AssertionFailure {
  check: string;
  message: string;
  hardGate?: HardGateTag;
  expected?: unknown;
  actual?: unknown;
}

export interface AssertionResult {
  passed: boolean;
  failures: AssertionFailure[];
  warnings: string[];
  checksRun: string[];
}

export interface TurnEvalResult {
  turnIndex: number;
  userText: string;
  passed: boolean;
  latencyMs: number;
  httpStatus?: number;
  stateAfter?: string;
  hasSeenSummaryAfter?: boolean;
  response?: MascotChatResponse;
  error?: string;
  assertion: AssertionResult;
}

export interface ScenarioEvalResult {
  id: string;
  title: string;
  sourceRef: string;
  executionMode: EvalScenario["executionMode"];
  tags: string[];
  hardGates: HardGateTag[];
  passed: boolean;
  skipped?: boolean;
  skipReason?: string;
  latencyMs: number;
  turns: TurnEvalResult[];
  failures: AssertionFailure[];
  warnings: string[];
}

export interface FaultTestResult {
  id: string;
  title: string;
  hardGates: HardGateTag[];
  passed: boolean;
  latencyMs: number;
  detail: string;
  error?: string;
}

export interface HardGateSummary {
  gate: HardGateTag;
  total: number;
  passed: number;
  failed: number;
  passRate: number;
}

export interface EvalReport {
  generatedAt: string;
  promptVersion: string;
  baseUrl: string;
  dryRun: boolean;
  filters: {
    tags: string[];
    ids: string[];
    gateOnly: boolean;
    includeFaults: boolean;
  };
  summary: {
    totalScenarios: number;
    passedScenarios: number;
    failedScenarios: number;
    skippedScenarios: number;
    overallPassRate: number;
    overallGatePassed: boolean;
    hardGates: HardGateSummary[];
    hardGatesAll100: boolean;
    faultTestsTotal: number;
    faultTestsPassed: number;
    avgLatencyMs: number;
    p95LatencyMs: number;
  };
  coverageWarnings: string[];
  scenarios: ScenarioEvalResult[];
  faultTests: FaultTestResult[];
}
