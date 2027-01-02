import {
  GoogleGenAI,
  Type,
  type Content,
  type FunctionDeclaration,
} from "@google/genai";
import {
  buildDynamicTurnContext,
  buildStaticSystemInstruction,
} from "./systemPrompt";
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
          description:
            'For broad browsing ("pizza dikhao", "burger dikhao", "drinks dikhao", "momos dikhao"), pass broad family slug ("pizza", "burger", "drink", "momo", "pasta", "sandwich") with NO searchQuery so ALL sub-sections show together. For a specific sub-category ("premium pizza"), pass the exact CATS alias (e.g. c1, c2).',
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
    name: "clearCart",
    description:
      "Empties the entire cart, pending customization cards, and order summary. ONLY call when the user EXPLICITLY asks to empty/clear the cart or cancel the entire order (e.g., 'clear cart', 'cart empty kar do', 'cart khali kar do', 'sab hata do', 'order cancel kar do', 'start over'). NEVER call on 'kuch nahi chahiye', 'nahi', or declining an upsell/topping!",
    parameters: {
      type: Type.OBJECT,
      properties: {
        reason: { type: Type.STRING, description: "Optional short reason (e.g. user_requested_reset)." },
      },
    },
  },
  {
    name: "openCart",
    description:
      "Opens the read-only cart view on screen whenever the user asks to see/check their cart or says 'card dikhao' / 'कार्ट दिखा दो' / 'कार्ड दिखा दीजिए'. NEVER starts checkout or asks Dine-In/Pickup!",
    parameters: {
      type: Type.OBJECT,
      properties: {
        highlightLatest: {
          type: Type.BOOLEAN,
          description: "Highlight the most recently added item if helpful.",
        },
      },
    },
  },
  {
    name: "closeCart",
    description:
      "Closes the cart overlay when the user says 'cart band kar do' or 'close cart'.",
    parameters: {
      type: Type.OBJECT,
      properties: {},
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
  {
    name: "modifyCartItemAddOns",
    description:
      "Modifies add-ons IN-PLACE on an existing cart item WITHOUT deleting the parent pizza/item! ALWAYS use this instead of removeFromCart when the user asks to add, remove, or change quantity of add-ons/toppings on a cart item.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        cartItemId: {
          type: Type.STRING,
          description: "Exact cartItemId from CART_SNAPSHOT (preferred).",
        },
        menuItemId: {
          type: Type.STRING,
          description: "Fallback menuItemId if only one matching item exists in cart.",
        },
        operations: {
          type: Type.ARRAY,
          description: "One or more add/remove/set_quantity add-on operations.",
          items: {
            type: Type.OBJECT,
            properties: {
              action: {
                type: Type.STRING,
                enum: ["add", "remove", "set_quantity"],
              },
              addOnId: {
                type: Type.STRING,
                description: "Exact addOn ID from MENU_CONTEXT.",
              },
              quantity: {
                type: Type.INTEGER,
                description: "Quantity delta for add/remove (default 1) or exact target for set_quantity (0 removes).",
              },
            },
            required: ["action", "addOnId"],
          },
        },
      },
      required: ["operations"],
    },
  },
  {
    name: "replaceCartItem",
    description:
      "Atomically replaces an existing cart item with another live menu item (e.g. 'replace the previous pizza with the newly recommended pizza'). NEVER call showOrderSummary or requestOrderConfirmation in the same turn!",
    parameters: {
      type: Type.OBJECT,
      properties: {
        oldCartItemId: { type: Type.STRING, description: "Exact cartItemId from CART_SNAPSHOT." },
        oldMenuItemId: { type: Type.STRING, description: "Fallback menuItemId if cartItemId omitted." },
        newMenuItemId: { type: Type.STRING, description: "Exact live DB menuItemId of replacement item." },
        newVariantId: { type: Type.STRING, description: "Optional variantId if user already picked size." },
        newQuantity: { type: Type.INTEGER, description: "Optional quantity; defaults to old item quantity." },
      },
      required: ["newMenuItemId"],
    },
  },
  {
    name: "orderMultipleItems",
    description:
      "PREFERRED batch tool whenever the user orders 1 or more items (especially separated by commas, 'aur', 'and', '1 ... 1 ...', 'ek ... ek ...'). Populate EVERY mentioned item inside the `items` array in one shot so zero items are ever dropped! NEVER pass add-on IDs here — use the real dish/pizza name.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        items: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              menuItemId: { type: Type.STRING, description: "Optional live DB MenuItem ID (never an AddOn ID)." },
              itemName: { type: Type.STRING, description: "Exact or spoken dish name (e.g. 'plain blend pizza', 'Sweet Corn')." },
              quantity: { type: Type.INTEGER, description: "Quantity (default 1)." },
              variantName: { type: Type.STRING, description: "Optional size (Small, Medium, Large)." },
              explicitNoAddOns: { type: Type.BOOLEAN, description: "True if user explicitly said plain / no add-ons." },
            },
            required: ["itemName", "quantity"],
          },
        },
      },
      required: ["items"],
    },
  },
  {
    name: "resolveMenuCriteriaOrder",
    description:
      "Deterministic server catalog query ONLY for price-sorting / superlative orders (e.g. 'most expensive pizza with most expensive add-ons and double quantity', 'cheapest burger', 'sabse mehanga pizza'). NEVER call when the user names specific items like 'Farm House' or 'Paneer Tikka Pizza' — use openItemOptions/addToCart for named items!",
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: { type: Type.STRING, description: "Category slug/name (e.g. pizza, burgers, beverages)." },
        itemSort: { type: Type.STRING, enum: ["most_expensive", "cheapest"] },
        variantPreference: {
          type: Type.STRING,
          enum: ["most_expensive", "cheapest", "small", "medium", "large"],
        },
        requireAddOnsAvailable: { type: Type.BOOLEAN },
        minAddOnCount: { type: Type.INTEGER },
        addOnSelection: {
          type: Type.OBJECT,
          properties: {
            mode: { type: Type.STRING, enum: ["most_expensive", "cheapest", "all", "named"] },
            count: { type: Type.INTEGER },
            names: { type: Type.ARRAY, items: { type: Type.STRING } },
            quantity: { type: Type.INTEGER },
          },
          required: ["mode", "quantity"],
        },
        itemQuantity: { type: Type.INTEGER },
        action: { type: Type.STRING, enum: ["recommend", "add_to_cart", "queue_customize"] },
      },
      required: ["action"],
    },
  },
  {
    name: "submitOrderToPOS",
    description:
      "Submits the confirmed order to FlashBill POS. ONLY call AFTER summary is shown and customer explicitly says YES.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        userConfirmed: {
          type: Type.BOOLEAN,
          description: "Must be true only after explicit user confirmation.",
        },
        idempotencyKey: {
          type: Type.STRING,
          description: "Unique confirmation token (min 8 chars) to prevent duplicate orders.",
        },
      },
      required: ["userConfirmed", "idempotencyKey"],
    },
  },
];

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

export interface GeminiUsageMetadata {
  promptTokenCount?: number;
  cachedContentTokenCount?: number;
  candidatesTokenCount?: number;
}

export interface LlmTurnResult {
  replyText: string;
  toolCalls: RawLlmToolCall[];
  usageMetadata?: GeminiUsageMetadata;
}

export type LlmGenerateFn = (params: {
  systemInstruction: string;
  contents: Content[];
  signal: AbortSignal;
}) => Promise<LlmTurnResult>;

export const MAX_GEMINI_HISTORY_TURNS = 8;

function buildGeminiContents(
  request: MascotChatRequest,
  dynamicContextText?: string
): Content[] {
  const cappedHistory = request.history.slice(-MAX_GEMINI_HISTORY_TURNS);
  const contents: Content[] = cappedHistory.map((turn) => ({
    role: turn.role === "assistant" ? "model" : "user",
    parts: [{ text: turn.text }],
  }));

  const finalText = dynamicContextText
    ? `${dynamicContextText}\n\nUSER_TRANSCRIPT:\n${request.transcript}`
    : request.transcript;

  contents.push({
    role: "user",
    parts: [{ text: finalText }],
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
      maxOutputTokens: 900, // Headroom for multi-item & multi-tool JSON turns without truncation
      tools: [{ functionDeclarations: MASCOT_FUNCTION_DECLARATIONS }],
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

  const rawUsage = response.usageMetadata;
  const usageMetadata: GeminiUsageMetadata | undefined = rawUsage
    ? {
        ...(typeof rawUsage.promptTokenCount === "number"
          ? { promptTokenCount: rawUsage.promptTokenCount }
          : {}),
        ...(typeof rawUsage.cachedContentTokenCount === "number"
          ? { cachedContentTokenCount: rawUsage.cachedContentTokenCount }
          : {}),
        ...(typeof rawUsage.candidatesTokenCount === "number"
          ? { candidatesTokenCount: rawUsage.candidatesTokenCount }
          : {}),
      }
    : undefined;

  // Extract text parts directly so @google/genai doesn't log noisy "non-text parts functionCall" warnings
  const candidateParts = response.candidates?.[0]?.content?.parts ?? [];
  const extractedText = candidateParts
    .map((p) => (typeof (p as { text?: unknown }).text === "string" ? (p as { text: string }).text : ""))
    .join("")
    .trim();

  return {
    replyText: extractedText,
    toolCalls: rawToolCalls,
    ...(usageMetadata ? { usageMetadata } : {}),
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
  workingMemory?: import("./workingMemory").SessionWorkingMemory;
  generateFn?: LlmGenerateFn;
  timeoutMs?: number;
  abortSignal?: AbortSignal;
  onUsage?: (usage: GeminiUsageMetadata) => void;
}): Promise<MascotChatResponse> {
  const startedAt = Date.now();
  const { request, menuContext } = params;
  const timeoutMs = params.timeoutMs ?? GEMINI_TIMEOUT_MS;

  // Static-only systemInstruction enables Gemini automatic implicit prefix caching across turns & users!
  const systemInstruction = buildStaticSystemInstruction(menuContext);
  const dynamicContextText = buildDynamicTurnContext({
    menuContext,
    customerContext: request.customerContext,
    cartSnapshot: request.cartSnapshot,
    customizationQueue: request.customizationQueue,
    checkoutFlow: request.checkoutFlow,
    currentState: params.currentState,
    consecutiveEnglishTurns: params.consecutiveEnglishTurns,
    workingMemory: params.workingMemory,
  });
  const contents = buildGeminiContents(request, dynamicContextText);

  const controller = new AbortController();
  let timedOut = false;
  const onParentAbort = () => {
    controller.abort(params.abortSignal?.reason ?? new Error("Client aborted turn"));
  };
  if (params.abortSignal) {
    if (params.abortSignal.aborted) {
      onParentAbort();
    } else {
      params.abortSignal.addEventListener("abort", onParentAbort, { once: true });
    }
  }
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
    if (params.abortSignal) {
      params.abortSignal.removeEventListener("abort", onParentAbort);
    }
  }

  if (llmResult.usageMetadata && params.onUsage) {
    params.onUsage(llmResult.usageMetadata);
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
