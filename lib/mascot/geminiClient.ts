import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
} from "@google/genai";
import { buildSystemInstruction } from "./systemPrompt";
import {
  finalizeChatResponse,
  logMascotTelemetry,
  validateAndSanitizeToolCalls,
  type RawLlmToolCall,
} from "./toolValidator";
import { rehydrateToolCallAliases, type LiveMenuContext } from "./menuContext";
import type {
  MascotChatRequest,
  MascotChatResponse,
  MascotErrorCode,
} from "@/types/mascot";

const GEMINI_TIMEOUT_MS = 12_000;
const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

export const MASCOT_FUNCTION_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: "filterMenu",
    description:
      "Filters the live website menu so the customer sees ONLY the requested food category, search term, veg/non-veg, or max budget.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        categorySlug: {
          type: Type.STRING,
          description: "Exact category ID from MENU_CONTEXT CATS (e.g. c1, c2).",
        },
        categoryName: {
          type: Type.STRING,
          description: "Human-readable category name if helpful.",
        },
        searchQuery: {
          type: Type.STRING,
          description: "Optional keyword to filter items (e.g. paneer, margherita).",
        },
        isVeg: {
          type: Type.BOOLEAN,
          description: "Set true for pure veg only, false for non-veg only.",
        },
        maxPrice: {
          type: Type.NUMBER,
          description: "Maximum price in INR when user asks for budget options.",
        },
      },
    },
  },
  {
    name: "openItemOptions",
    description:
      "Opens customization options (sizes and add-ons) for a menu item BEFORE adding it to cart when the item has variants or add-ons.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        menuItemId: {
          type: Type.STRING,
          description: "Exact item ID from MENU_CONTEXT (e.g. i1, i2).",
        },
        itemName: {
          type: Type.STRING,
          description: "Exact item name from MENU_CONTEXT.",
        },
      },
      required: ["menuItemId", "itemName"],
    },
  },
  {
    name: "addToCart",
    description:
      "Adds an available menu item to the customer's cart. Only call with exact IDs from MENU_CONTEXT; server recomputes prices authoritatively.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        menuItemId: { type: Type.STRING, description: "Exact item ID from MENU_CONTEXT (e.g. i1)." },
        itemName: { type: Type.STRING, description: "Exact item name from MENU_CONTEXT." },
        variantId: {
          type: Type.STRING,
          description: "Exact variant ID from MENU_CONTEXT (e.g. v1; required when item has sizes).",
        },
        variantName: { type: Type.STRING, description: "Exact variant name." },
        addOns: {
          type: Type.ARRAY,
          description: "Optional add-ons valid for this item and variant.",
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING, description: "Exact add-on ID from MENU_CONTEXT ADDONS (e.g. a1)." },
              name: { type: Type.STRING, description: "Add-on name." },
              quantity: { type: Type.INTEGER, description: "Quantity (default 1)." },
            },
            required: ["id"],
          },
        },
        quantity: { type: Type.INTEGER, description: "Item quantity (1 to 20)." },
      },
      required: ["menuItemId", "itemName", "quantity"],
    },
  },
  {
    name: "updateCartItem",
    description: "Updates the quantity of an existing item in cartSnapshot.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        cartItemId: { type: Type.STRING, description: "Exact cartItemId from cartSnapshot." },
        quantity: { type: Type.INTEGER, description: "New quantity (0 removes item)." },
      },
      required: ["cartItemId", "quantity"],
    },
  },
  {
    name: "removeFromCart",
    description: "Removes an existing item from cartSnapshot.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        cartItemId: { type: Type.STRING, description: "Exact cartItemId from cartSnapshot." },
      },
      required: ["cartItemId"],
    },
  },
  {
    name: "setOrderType",
    description: "Sets how the customer wants to receive their order.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        orderType: {
          type: Type.STRING,
          enum: ["DINE_IN", "PICKUP", "DELIVERY"],
          description: "DINE_IN (eat at cafe), PICKUP (takeaway), or DELIVERY (home delivery).",
        },
      },
      required: ["orderType"],
    },
  },
  {
    name: "showOrderSummary",
    description:
      "Displays the itemized cart bill (Subtotal + 5% GST + Delivery Fee + Grand Total) before collecting final confirmation.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "setCustomerInfo",
    description:
      "Updates customer name, Indian 10-digit mobile number, delivery address, or order type.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: { type: Type.STRING, description: "Customer's name." },
        phone: {
          type: Type.STRING,
          description: "Spoken or typed Indian mobile number (server normalizes Hindi digits and validates 10 digits).",
        },
        deliveryAddress: { type: Type.STRING, description: "Full delivery address." },
        orderType: {
          type: Type.STRING,
          enum: ["DINE_IN", "PICKUP", "DELIVERY"],
        },
      },
    },
  },
  {
    name: "requestDeliveryLocation",
    description:
      "Prompts the customer to detect their GPS location for Delivery fee calculation.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  {
    name: "requestOrderConfirmation",
    description:
      "Asks for explicit YES confirmation after the bill summary and customer details have been read back.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        summaryReadBack: {
          type: Type.BOOLEAN,
          description: "True when the final summary has been presented to the customer.",
        },
      },
      required: ["summaryReadBack"],
    },
  },
  // Retain the legacy wire contract for older consumers and recorded evals.
  {
    name: "submitOrderToPOS",
    description: "Reserved for server checkout. Unavailable to the model.",
    parameters: {
      type: Type.OBJECT,
      properties: { userConfirmed: { type: Type.BOOLEAN }, idempotencyKey: { type: Type.STRING } },
      required: ["userConfirmed", "idempotencyKey"],
    },
  },
];

export const MODEL_TOOLS = MASCOT_FUNCTION_DECLARATIONS.filter(tool => tool.name !== "submitOrderToPOS");

export class GeminiChatError extends Error {
  readonly errorCode: MascotErrorCode;
  readonly httpStatus: number;

  constructor(errorCode: MascotErrorCode, httpStatus: number, message: string) {
    super(message);
    this.name = "GeminiChatError";
    this.errorCode = errorCode;
    this.httpStatus = httpStatus;
  }
}

export interface LlmTurnResult {
  replyText: string;
  toolCalls: RawLlmToolCall[];
}

export type LlmGenerateFn = (params: {
  systemInstruction: string;
  contents: Content[];
  signal: AbortSignal;
}) => Promise<LlmTurnResult>;

function buildGeminiContents(request: MascotChatRequest): Content[] {
  const cappedHistory = request.history.slice(-12);
  const contents: Content[] = cappedHistory.map((turn) => ({
    role: turn.role === "assistant" ? "model" : "user",
    parts: [{ text: turn.text }],
  }));

  contents.push({
    role: "user",
    parts: [{ text: request.transcript }],
  });

  return contents;
}

function resolveGeminiModel(): string {
  return process.env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
}

const globalForGemini = globalThis as typeof globalThis & {
  __mascotGenAI?: { apiKey: string; client: GoogleGenAI };
};

export function getSingletonGeminiClient(apiKeyOverride?: string): GoogleGenAI {
  const apiKey = (apiKeyOverride ?? process.env.GEMINI_API_KEY)?.trim();
  if (!apiKey) {
    throw new GeminiChatError(
      "NETWORK_ERROR",
      500,
      "Gemini API key is not configured on the server."
    );
  }
  if (
    globalForGemini.__mascotGenAI &&
    globalForGemini.__mascotGenAI.apiKey === apiKey
  ) {
    return globalForGemini.__mascotGenAI.client;
  }
  const client = new GoogleGenAI({ apiKey });
  globalForGemini.__mascotGenAI = { apiKey, client };
  return client;
}

async function callGeminiFlash(params: {
  systemInstruction: string;
  contents: Content[];
  signal: AbortSignal;
}): Promise<LlmTurnResult> {
  const ai = getSingletonGeminiClient();
  // DO NOT pass thinkingConfig: { thinkingBudget: 0 } to gemini-3.5-flash-lite — returns HTTP 400 INVALID_ARGUMENT.
  const response = await ai.models.generateContent({
    model: resolveGeminiModel(),
    contents: params.contents,
    config: {
      systemInstruction: params.systemInstruction,
      temperature: 0.45,
      maxOutputTokens: 280,
      tools: [{ functionDeclarations: MODEL_TOOLS }],
      abortSignal: params.signal,
    },
  });

  const rawToolCalls: RawLlmToolCall[] = (response.functionCalls ?? [])
    .filter((fc) => Boolean(fc?.name))
    .map((fc) => ({
      name: String(fc.name),
      args:
        fc.args && typeof fc.args === "object"
          ? (fc.args as Record<string, unknown>)
          : {},
    }));

  return {
    replyText: (response.text ?? "").trim(),
    toolCalls: rawToolCalls,
  };
}

function mapGeminiError(error: unknown, timedOut: boolean): GeminiChatError {
  if (error instanceof GeminiChatError) return error;

  if (timedOut) {
    return new GeminiChatError(
      "NETWORK_ERROR",
      504,
      "AI assistant timed out. Please try again or tap the buttons."
    );
  }

  if (error && typeof error === "object") {
    const status =
      "status" in error && typeof error.status === "number"
        ? error.status
        : "statusCode" in error && typeof error.statusCode === "number"
          ? error.statusCode
          : undefined;
    const msg =
      "message" in error && typeof error.message === "string"
        ? error.message
        : "";

    if (status === 429 || /resource_exhausted|quota|rate\s*limit/i.test(msg)) {
      return new GeminiChatError(
        "GEMINI_RATE_LIMITED",
        429,
        "AI assistant is busy right now. Please tap the buttons below or retry."
      );
    }
  }

  return new GeminiChatError(
    "NETWORK_ERROR",
    502,
    "Unable to reach AI assistant right now."
  );
}

/**
 * Executes a single grounded mascot chat turn:
 * Gemini Flash + structured tool calling -> deterministic Zod/DB guardrail validation
 * -> anonymized telemetry -> strict MascotChatResponse.
 */
export async function runMascotChatTurn(params: {
  request: MascotChatRequest;
  menuContext: LiveMenuContext;
  currentState?: string;
  consecutiveEnglishTurns?: number;
  generateFn?: LlmGenerateFn;
  timeoutMs?: number;
}): Promise<MascotChatResponse> {
  const startedAt = Date.now();
  const { request, menuContext } = params;
  const timeoutMs = params.timeoutMs ?? GEMINI_TIMEOUT_MS;
  const systemInstruction = buildSystemInstruction(
    menuContext,
    request.customerContext,
    request.cartSnapshot,
    {
      currentState: params.currentState,
      consecutiveEnglishTurns: params.consecutiveEnglishTurns,
    }
  );
  const contents = buildGeminiContents(request);
  const memory = request.journey;
  if (memory) {
    const items = memory.references.map(id => menuContext.items.find(i => i.id === id)?.name).filter(Boolean);
    // Keep remembered user input in the user role, never in system instructions.
    contents[contents.length - 1].parts?.unshift({ text: JSON.stringify({
      referencedMenuItems: items, pending: memory.pending, customerPreferences: memory.preferences,
    }) });
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Gemini chat timed out after ${timeoutMs}ms`));
  }, timeoutMs);

  let llmResult: LlmTurnResult;
  try {
    const invoke = params.generateFn ?? callGeminiFlash;
    try {
      llmResult = await invoke({
        systemInstruction,
        contents,
        signal: controller.signal,
      });
    } catch (firstErr) {
      const mapped = mapGeminiError(firstErr, timedOut || controller.signal.aborted);
      // Allow at most 1 quick retry ONLY for transient 502/503/network drops (NEVER 429 or timeout)
      const canRetry =
        !timedOut &&
        !controller.signal.aborted &&
        mapped.errorCode === "NETWORK_ERROR" &&
        mapped.httpStatus === 502;
      if (canRetry) {
        await new Promise((r) => setTimeout(r, 200));
        llmResult = await invoke({
          systemInstruction,
          contents,
          signal: controller.signal,
        });
      } else {
        throw firstErr;
      }
    }
  } catch (error) {
    throw mapGeminiError(error, timedOut || controller.signal.aborted);
  } finally {
    clearTimeout(timer);
  }

  const rehydratedToolCalls = rehydrateToolCallAliases(
    llmResult.toolCalls,
    menuContext
  ) as RawLlmToolCall[];

  const validation = validateAndSanitizeToolCalls({
    rawToolCalls: rehydratedToolCalls,
    menuContext,
    request,
  });

  const latencyMs = Date.now() - startedAt;
  const response = finalizeChatResponse({
    rawReplyText: llmResult.replyText,
    validation,
    request,
    latencyMs,
    menuContext,
  });

  logMascotTelemetry({
    sessionId: request.sessionId,
    transcript: request.transcript,
    toolCalls: response.toolCalls,
    validationErrors: validation.validationErrors,
    latencyMs,
  });

  return response;
}
