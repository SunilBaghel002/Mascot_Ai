"use client";

import { create } from "zustand";
import type { MascotErrorCode, MascotMood, MascotOrderType, MascotQuickChip } from "@/types/mascot";

import { z } from "zod";
import { cartPlanSchema, focusSchema, lastDeletedSchema } from "@/lib/mascot/cartPlanSchema";
import {
  MascotCartItemSnapshotSchema,
  MascotOrderTypeSchema,
  MascotQuickChipSchema,
} from "@/lib/mascot/schemas";
import { useCartStore } from "@/store/cart";
import { useLocationStore } from "@/store/location";

const STORAGE = "hello-pizza-conversation-v1";
export const RETENTION = 60 * 60_000;

const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(["assistant", "user"]),
  text: z.string(),
  time: z.number(),
  error: z.boolean().optional(),
  summary: z.array(MascotCartItemSnapshotSchema).optional(),
  recommendations: z.array(z.string()).optional(),
  orderNumber: z.string().optional(),
});
export type Message = z.infer<typeof messageSchema>;
const sessionSchema = z.object({
  sessionId: z
    .string()
    .regex(/^mascot-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/),
  updatedAt: z.number(),
  history: z.array(messageSchema),
  hasGreeted: z.boolean(),
  orderType: MascotOrderTypeSchema,
  customerName: z.string(),
  customerPhone: z.string(),
  deliveryAddress: z.string(),
  hasSeenSummary: z.boolean(),
  confirmationToken: z.string().nullable(),
  needsConfirmation: z.boolean(),
  showSummaryCard: z.boolean(),
  showCustomerForm: z.boolean(),
  deliveryFee: z.number(),
  paymentMethod: z.string().nullable(),
  quickChips: z.array(MascotQuickChipSchema),
  machineState: z.string(),
  isDryRun: z.boolean(),
  pending: z.enum(["checkout", "confirm", "details", "other"]),
  version: z.string(),
  references: z.array(z.string()),
  preferences: z.array(z.string()),
  activeItemId: z.string().optional(),
  plan: cartPlanSchema.optional(),
  focus: focusSchema.optional(),
  lastDeleted: lastDeletedSchema.optional(),
  lastCartId: z.uuid().optional(),
  lastUserTranscript: z.string(),
  retryId: z.uuid().optional(),
  preferredLanguage: z.enum(["en", "hi", "hinglish"]).optional(),
});
type SavedSession = z.infer<typeof sessionSchema>;

export function cartVersion() {
  const { items, cartId } = useCartStore.getState();
  const { customerName, customerPhone, orderType, deliveryAddress } = useMascotStore.getState();
  return JSON.stringify([
    cartId,
    items,
    customerName,
    customerPhone,
    orderType,
    orderType === "DELIVERY" && [deliveryAddress, useLocationStore.getState().coordinates],
  ]);
}

export function saveSession() {
  const state = useMascotStore.getState();
  try {
    sessionStorage.setItem(STORAGE, JSON.stringify(sessionSchema.parse(state)));
  } catch {
    state.setError("NETWORK_ERROR", "Conversation storage unavailable. Keep this tab open.");
  }
}

function restoreSession(): SavedSession | null {
  try {
    const raw = sessionStorage.getItem(STORAGE);
    if (!raw) return null;
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      decoded = null;
    }
    const parsed = sessionSchema.safeParse(decoded);
    if (
      parsed.success &&
      parsed.data.updatedAt <= Date.now() &&
      Date.now() - parsed.data.updatedAt < RETENTION
    ) {
      return parsed.data;
    }
    sessionStorage.removeItem(STORAGE);
    useCartStore.getState().clearCart();
    useLocationStore.setState({ coordinates: null, address: null });
  } catch {
    // Private browsing can disable storage. The store remains usable in memory.
  }
  return null;
}

export type CustomerFormField = "name" | "phone" | "address" | "gps";

export const DEFAULT_QUICK_CHIPS: MascotQuickChip[] = [
  { id: "init-pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
  { id: "init-burger", label: "🍔 Burger", value: "Burger dikhao" },
  { id: "init-drinks", label: "🥤 Drinks", value: "Cold drinks dikhao" },
  { id: "init-sides", label: "🍟 Sides", value: "Sides dikhao" },
];

export interface MascotStoreState extends SavedSession {
  isOpen: boolean;
  mood: MascotMood;
  isRecording: boolean;
  isUserSpeaking: boolean;
  isSpeaking: boolean;
  isBusy: boolean;
  isMuted: boolean;
  inactivityPaused: boolean;

  userTranscript: string;
  mascotReply: string;

  savedName: string;

  requestedFields: CustomerFormField[];

  isSubmittingOrder: boolean;

  deliveryDistanceKm: number | null;
  deliveryMinOrder: number;
  deliveryFeeMessage: string | null;
  isDeliverable: boolean;

  errorCode: MascotErrorCode | null;
  errorMessage: string | null;

  // Actions
  setOpen: (open: boolean) => void;
  setHasGreeted: (greeted: boolean) => void;
  setMood: (mood: MascotMood) => void;
  setRecording: (recording: boolean) => void;
  setUserSpeaking: (speaking: boolean) => void;
  setSpeaking: (speaking: boolean) => void;
  setBusy: (busy: boolean) => void;
  setMuted: (muted: boolean) => void;
  setInactivityPaused: (paused: boolean) => void;
  setMascotReply: (text: string) => void;
  setQuickChips: (chips: MascotQuickChip[]) => void;
  setOrderType: (orderType: MascotOrderType) => void;
  hydrateSession: () => void;
  setCustomerName: (name: string, persist?: boolean) => void;
  setCustomerPhone: (phone: string) => void;
  setDeliveryAddress: (address: string) => void;
  setHasSeenSummary: (seen: boolean) => void;
  setNeedsConfirmation: (needs: boolean) => void;
  setShowCustomerForm: (show: boolean, fields?: CustomerFormField[]) => void;
  setShowSummaryCard: (show: boolean) => void;
  setDeliveryInfo: (info: {
    deliveryFee: number;
    distanceKm?: number | null;
    minOrderAmount?: number;
    message?: string | null;
    isDeliverable?: boolean;
  }) => void;
  clearDeliveryInfo: () => void;
  setError: (code: MascotErrorCode | null, message: string | null) => void;
  setPreferredLanguage: (lang: "en" | "hi" | "hinglish") => void;
  resetSession: () => void;
}

export const useMascotStore = create<MascotStoreState>((set) => ({
  sessionId: "mascot-ssr",
  pending: "other",
  updatedAt: 0,
  version: "",
  references: [],
  preferences: [],
  isOpen: false,
  hasGreeted: false,
  mood: "idle",
  isRecording: false,
  isUserSpeaking: false,
  isSpeaking: false,
  isBusy: false,
  isMuted: false,
  inactivityPaused: false,

  userTranscript: "",
  lastUserTranscript: "",
  mascotReply: "नमस्ते! आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?",
  history: [],
  quickChips: DEFAULT_QUICK_CHIPS,

  machineState: "GREETING",
  paymentMethod: null,
  orderType: "DINE_IN",
  savedName: "",
  customerName: "",
  customerPhone: "",
  deliveryAddress: "",
  hasSeenSummary: false,
  needsConfirmation: false,
  confirmationToken: null,

  showCustomerForm: false,
  showSummaryCard: false,
  requestedFields: ["name", "phone"],

  isDryRun: true, // Default-safe until server header confirms X-Mascot-Dry-Run: false
  isSubmittingOrder: false,

  deliveryFee: 0,
  deliveryDistanceKm: null,
  deliveryMinOrder: 0,
  deliveryFeeMessage: null,
  isDeliverable: true,

  errorCode: null,
  errorMessage: null,
  preferredLanguage: "en",

  setOpen: (isOpen) => set({ isOpen }),
  setHasGreeted: (hasGreeted) => set({ hasGreeted }),
  setMood: (mood) => set({ mood }),
  setRecording: (isRecording) => set({ isRecording }),
  setUserSpeaking: (isUserSpeaking) => set({ isUserSpeaking }),
  setSpeaking: (isSpeaking) => set({ isSpeaking }),
  setBusy: (isBusy) => set({ isBusy }),
  setMuted: (isMuted) => set({ isMuted }),
  setInactivityPaused: (inactivityPaused) => set({ inactivityPaused }),
  setMascotReply: (mascotReply) => set({ mascotReply }),
  setQuickChips: (quickChips) => set({ quickChips }),
  setOrderType: (orderType) => set({ orderType }),
  hydrateSession: () => {
    const state = useMascotStore.getState();
    if (state.sessionId !== "mascot-ssr") {
      if (Date.now() - state.updatedAt >= RETENTION && !state.isBusy) {
        if (state.hasGreeted) state.resetSession();
        else set({ updatedAt: Date.now() });
      }
      return;
    }
    const saved = restoreSession();
    if (saved) {
      set({
        ...saved,
        savedName: saved.customerName,
        mascotReply: saved.history.at(-1)?.text ?? state.mascotReply,
        ...(saved.retryId && {
          errorCode: "NETWORK_ERROR",
          errorMessage: "Response interrupted. Retry to check the result.",
        }),
      });
    } else {
      set({ sessionId: "mascot-" + crypto.randomUUID(), updatedAt: Date.now() });
    }
  },
  setCustomerName: (customerName, persist = false) =>
    set((state) => ({ customerName, savedName: persist ? customerName.trim() : state.savedName })),
  setCustomerPhone: (customerPhone) => set({ customerPhone }),
  setDeliveryAddress: (deliveryAddress) => set({ deliveryAddress }),
  setHasSeenSummary: (hasSeenSummary) => set({ hasSeenSummary }),
  setNeedsConfirmation: (needsConfirmation) => set({ needsConfirmation }),
  setShowCustomerForm: (showCustomerForm, fields) =>
    set((state) => ({
      showCustomerForm,
      requestedFields: fields ?? state.requestedFields,
    })),
  setShowSummaryCard: (showSummaryCard) => set({ showSummaryCard }),
  setDeliveryInfo: ({
    deliveryFee,
    distanceKm = null,
    minOrderAmount = 0,
    message = null,
    isDeliverable = true,
  }) =>
    set({
      deliveryFee,
      deliveryDistanceKm: distanceKm,
      deliveryMinOrder: minOrderAmount,
      deliveryFeeMessage: message,
      isDeliverable,
    }),
  clearDeliveryInfo: () =>
    set({
      deliveryFee: 0,
      deliveryDistanceKm: null,
      deliveryMinOrder: 0,
      deliveryFeeMessage: null,
      isDeliverable: true,
    }),
  setError: (errorCode, errorMessage) => set({ errorCode, errorMessage }),
  setPreferredLanguage: (preferredLanguage) => {
    set({ preferredLanguage });
    saveSession();
  },
  resetSession: () => {
    if (useMascotStore.getState().isBusy) return;
    const prevLang = useMascotStore.getState().preferredLanguage ?? "en";
    useCartStore.getState().clearCart();
    useLocationStore.setState({ coordinates: null, address: null });
    set({
      ...useMascotStore.getInitialState(),
      sessionId: "mascot-" + crypto.randomUUID(),
      updatedAt: Date.now(),
      preferredLanguage: prevLang,
      lastCartId: undefined,
      retryId: undefined,
      activeItemId: undefined,
      plan: undefined,
      focus: undefined,
      lastDeleted: undefined,
    });
    saveSession();
  },
}));
