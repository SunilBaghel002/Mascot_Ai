"use client";

import { create } from "zustand";
import type {
  CheckoutFlowState,
  MascotCategoryPickerCard,
  MascotCustomizationQueueItem,
  MascotErrorCode,
  MascotHistoryTurn,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
  SessionWorkingMemory,
} from "@/types/mascot";
import type { MascotChatMessageItem } from "@/components/mascot/MascotChatHistory";

const CUSTOMER_STORAGE_KEY = "hello-pizza-customer";
const SESSION_CHAT_STORAGE_KEY = "hello-pizza-mascot-session-v1";

export type CustomerFormField = "name" | "phone" | "address" | "gps";

export const DEFAULT_QUICK_CHIPS: MascotQuickChip[] = [
  { id: "init-pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
  { id: "init-burger", label: "🍔 Burger", value: "Burger dikhao" },
  { id: "init-drinks", label: "🥤 Drinks", value: "Cold drinks dikhao" },
  { id: "init-sides", label: "🍟 Sides", value: "Sides dikhao" },
];

function createSessionId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `mascot-${crypto.randomUUID()}`;
  }
  return `mascot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function readSavedCustomerName(): string {
  // Fresh testing mode: never restore saved customer name from localStorage
  if (typeof window === "undefined") return "";
  try {
    window.localStorage.removeItem(CUSTOMER_STORAGE_KEY);
  } catch {
    // ignore
  }
  return "";
}

export function saveCustomerName(_name: string): void {
  // Fresh testing mode: do not persist customer name in browser storage
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CUSTOMER_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export interface MascotStoreState {
  sessionId: string;
  isOpen: boolean;
  hasGreeted: boolean;
  mood: MascotMood;
  isRecording: boolean;
  isUserSpeaking: boolean;
  isSpeaking: boolean;
  isBusy: boolean;
  isMuted: boolean;
  inactivityPaused: boolean;

  userTranscript: string;
  lastUserTranscript: string;
  mascotReply: string;
  history: MascotHistoryTurn[];
  messages: MascotChatMessageItem[];
  workingMemory: SessionWorkingMemory | null;
  checkoutFlow: CheckoutFlowState | null;
  quickChips: MascotQuickChip[];

  machineState: string;
  paymentMethod: string | null;
  orderType: MascotOrderType;
  savedName: string;
  customerName: string;
  customerPhone: string;
  deliveryAddress: string;
  hasSeenSummary: boolean;
  needsConfirmation: boolean;
  confirmationToken: string | null;
  customizationQueue: MascotCustomizationQueueItem[];
  categoryPickers: MascotCategoryPickerCard[];

  showCustomerForm: boolean;
  showSummaryCard: boolean;
  cartViewOpen: boolean;
  cartViewRevision: number;
  requestedFields: CustomerFormField[];

  isDryRun: boolean;
  dryRunOrderNumber: string | null;
  isSubmittingOrder: boolean;

  deliveryFee: number;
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
  setUserTranscript: (text: string) => void;
  setLastUserTranscript: (text: string) => void;
  setMascotReply: (text: string) => void;
  appendHistory: (userText: string, assistantText: string) => void;
  appendMessage: (msg: MascotChatMessageItem) => void;
  setWorkingMemory: (mem: SessionWorkingMemory | null) => void;
  setCheckoutFlow: (flow: CheckoutFlowState | null) => void;
  hydrateSessionFromStorage: () => void;
  persistSessionToStorage: () => void;
  setQuickChips: (chips: MascotQuickChip[]) => void;
  setMachineState: (state: string) => void;
  setPaymentMethod: (method: string | null) => void;
  setOrderType: (orderType: MascotOrderType) => void;
  hydrateSavedName: () => void;
  setCustomerName: (name: string, persist?: boolean) => void;
  setCustomerPhone: (phone: string) => void;
  setDeliveryAddress: (address: string) => void;
  setHasSeenSummary: (seen: boolean) => void;
  setNeedsConfirmation: (needs: boolean) => void;
  setConfirmationToken: (token: string | null) => void;
  setCustomizationQueue: (queue: MascotCustomizationQueueItem[]) => void;
  setCategoryPickers: (pickers: MascotCategoryPickerCard[]) => void;
  removeCategoryPicker: (pickerId: string) => void;
  setShowCustomerForm: (show: boolean, fields?: CustomerFormField[]) => void;
  setShowSummaryCard: (show: boolean) => void;
  openCartView: () => void;
  closeCartView: () => void;
  setIsDryRun: (dryRun: boolean) => void;
  setDryRunOrderNumber: (orderNumber: string | null) => void;
  setSubmittingOrder: (submitting: boolean) => void;
  setDeliveryInfo: (info: {
    deliveryFee: number;
    distanceKm?: number | null;
    minOrderAmount?: number;
    message?: string | null;
    isDeliverable?: boolean;
  }) => void;
  clearDeliveryInfo: () => void;
  setError: (code: MascotErrorCode | null, message: string | null) => void;
  resetSession: () => void;
}

export const useMascotStore = create<MascotStoreState>((set) => ({
  sessionId: "mascot-ssr",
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
  messages: [],
  workingMemory: null,
  checkoutFlow: null,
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
  customizationQueue: [],
  categoryPickers: [],

  showCustomerForm: false,
  showSummaryCard: false,
  cartViewOpen: false,
  cartViewRevision: 0,
  requestedFields: ["name", "phone"],

  isDryRun: true, // Default-safe until server header confirms X-Mascot-Dry-Run: false
  dryRunOrderNumber: null,
  isSubmittingOrder: false,

  deliveryFee: 0,
  deliveryDistanceKm: null,
  deliveryMinOrder: 0,
  deliveryFeeMessage: null,
  isDeliverable: true,

  errorCode: null,
  errorMessage: null,

  setOpen: (isOpen) => set({ isOpen }),
  setHasGreeted: (hasGreeted) => set({ hasGreeted }),
  setMood: (mood) => set({ mood }),
  setRecording: (isRecording) => set({ isRecording }),
  setUserSpeaking: (isUserSpeaking) => set({ isUserSpeaking }),
  setSpeaking: (isSpeaking) => set({ isSpeaking }),
  setBusy: (isBusy) => set({ isBusy }),
  setMuted: (isMuted) => set({ isMuted }),
  setInactivityPaused: (inactivityPaused) => set({ inactivityPaused }),
  setUserTranscript: (userTranscript) => set({ userTranscript }),
  setLastUserTranscript: (lastUserTranscript) => set({ lastUserTranscript }),
  setMascotReply: (mascotReply) => set({ mascotReply }),
  appendHistory: (userText, assistantText) =>
    set((state) => ({
      history: [
        ...state.history,
        { role: "user" as const, text: userText },
        { role: "assistant" as const, text: assistantText },
      ].slice(-12),
    })),
  appendMessage: (msg) =>
    set((state) => ({
      messages: [...state.messages, msg].slice(-80),
    })),
  setWorkingMemory: (workingMemory) => set({ workingMemory }),
  setCheckoutFlow: (checkoutFlow) => set({ checkoutFlow }),
  hydrateSessionFromStorage: () => {
    // Fresh testing mode: clear any legacy chat/name storage and always start clean on refresh
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.removeItem(SESSION_CHAT_STORAGE_KEY);
      window.localStorage.removeItem(CUSTOMER_STORAGE_KEY);
    } catch {
      // ignore
    }
    set({
      sessionId: createSessionId(),
      messages: [],
      history: [],
      workingMemory: null,
      checkoutFlow: null,
      customizationQueue: [],
      categoryPickers: [],
      savedName: "",
      customerName: "",
      customerPhone: "",
      deliveryAddress: "",
      hasGreeted: false,
      hasSeenSummary: false,
      needsConfirmation: false,
      confirmationToken: null,
      showCustomerForm: false,
      showSummaryCard: false,
      cartViewOpen: false,
      cartViewRevision: 0,
      dryRunOrderNumber: null,
      machineState: "GREETING",
      paymentMethod: null,
    });
  },
  persistSessionToStorage: () => {
    // Fresh testing mode: never persist chat history or session data in sessionStorage
    if (typeof window === "undefined") return;
    try {
      window.sessionStorage.removeItem(SESSION_CHAT_STORAGE_KEY);
    } catch {
      // ignore
    }
  },
  setQuickChips: (quickChips) => set({ quickChips }),
  setMachineState: (machineState) => set({ machineState }),
  setPaymentMethod: (paymentMethod) => set({ paymentMethod }),
  setOrderType: (orderType) => set({ orderType }),
  hydrateSavedName: () => {
    readSavedCustomerName();
    set((state) => ({
      sessionId: state.sessionId === "mascot-ssr" ? createSessionId() : state.sessionId,
      savedName: "",
    }));
  },
  setCustomerName: (customerName) => {
    set({
      customerName,
      savedName: "",
    });
  },
  setCustomerPhone: (customerPhone) => set({ customerPhone }),
  setDeliveryAddress: (deliveryAddress) => set({ deliveryAddress }),
  setHasSeenSummary: (hasSeenSummary) => set({ hasSeenSummary }),
  setNeedsConfirmation: (needsConfirmation) => set({ needsConfirmation }),
  setConfirmationToken: (confirmationToken) => set({ confirmationToken }),
  setCustomizationQueue: (customizationQueue) => set({ customizationQueue }),
  setCategoryPickers: (categoryPickers) => set({ categoryPickers }),
  removeCategoryPicker: (pickerId) =>
    set((state) => ({
      categoryPickers: state.categoryPickers.filter((p) => p.pickerId !== pickerId),
    })),
  setShowCustomerForm: (showCustomerForm, fields) =>
    set((state) => ({
      showCustomerForm,
      requestedFields: fields ?? state.requestedFields,
    })),
  setShowSummaryCard: (showSummaryCard) => set({ showSummaryCard }),
  openCartView: () =>
    set((state) => ({
      cartViewOpen: true,
      cartViewRevision: state.cartViewRevision + 1,
      showSummaryCard: false,
      showCustomerForm: false,
    })),
  closeCartView: () => set({ cartViewOpen: false }),
  setIsDryRun: (isDryRun) => set({ isDryRun }),
  setDryRunOrderNumber: (dryRunOrderNumber) => set({ dryRunOrderNumber }),
  setSubmittingOrder: (isSubmittingOrder) => set({ isSubmittingOrder }),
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
  resetSession: () => {
    if (typeof window !== "undefined") {
      try {
        window.sessionStorage.removeItem(SESSION_CHAT_STORAGE_KEY);
        window.localStorage.removeItem(CUSTOMER_STORAGE_KEY);
      } catch {
        // ignore
      }
    }
    set({
      sessionId: createSessionId(),
      hasGreeted: false,
      mood: "idle",
      isRecording: false,
      isUserSpeaking: false,
      isSpeaking: false,
      isBusy: false,
      inactivityPaused: false,
      userTranscript: "",
      lastUserTranscript: "",
      mascotReply: "नमस्ते! आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?",
      history: [],
      messages: [],
      workingMemory: null,
      checkoutFlow: null,
      quickChips: DEFAULT_QUICK_CHIPS,
      machineState: "GREETING",
      paymentMethod: null,
      hasSeenSummary: false,
      needsConfirmation: false,
      confirmationToken: null,
      customizationQueue: [],
      categoryPickers: [],
      showCustomerForm: false,
      showSummaryCard: false,
      cartViewOpen: false,
      cartViewRevision: 0,
      dryRunOrderNumber: null,
      isSubmittingOrder: false,
      errorCode: null,
      errorMessage: null,
      savedName: "",
      customerName: "",
      customerPhone: "",
      deliveryAddress: "",
    });
  },
}));
