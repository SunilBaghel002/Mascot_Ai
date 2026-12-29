"use client";

import { create } from "zustand";
import type {
  MascotErrorCode,
  MascotHistoryTurn,
  MascotMood,
  MascotOrderType,
  MascotQuickChip,
} from "@/types/mascot";

const CUSTOMER_STORAGE_KEY = "hello-pizza-customer";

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
  if (typeof window === "undefined") return "";
  try {
    const raw = window.localStorage.getItem(CUSTOMER_STORAGE_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as { name?: unknown };
    return typeof parsed?.name === "string" ? parsed.name.trim().slice(0, 60) : "";
  } catch {
    return "";
  }
}

export function saveCustomerName(name: string): void {
  if (typeof window === "undefined") return;
  const clean = name.trim().slice(0, 60);
  if (!clean) return;
  try {
    window.localStorage.setItem(
      CUSTOMER_STORAGE_KEY,
      JSON.stringify({ name: clean, updatedAt: new Date().toISOString() })
    );
  } catch {
    // Ignore storage quota or private-mode errors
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

  showCustomerForm: boolean;
  showSummaryCard: boolean;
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
  setShowCustomerForm: (show: boolean, fields?: CustomerFormField[]) => void;
  setShowSummaryCard: (show: boolean) => void;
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
  setQuickChips: (quickChips) => set({ quickChips }),
  setMachineState: (machineState) => set({ machineState }),
  setPaymentMethod: (paymentMethod) => set({ paymentMethod }),
  setOrderType: (orderType) => set({ orderType }),
  hydrateSavedName: () => {
    const saved = readSavedCustomerName();
    set((state) => ({
      sessionId: state.sessionId === "mascot-ssr" ? createSessionId() : state.sessionId,
      savedName: saved,
      customerName: state.customerName || saved,
    }));
  },
  setCustomerName: (customerName, persist = false) => {
    if (persist && customerName.trim()) {
      saveCustomerName(customerName);
    }
    set((state) => ({
      customerName,
      savedName: persist && customerName.trim() ? customerName.trim() : state.savedName,
    }));
  },
  setCustomerPhone: (customerPhone) => set({ customerPhone }),
  setDeliveryAddress: (deliveryAddress) => set({ deliveryAddress }),
  setHasSeenSummary: (hasSeenSummary) => set({ hasSeenSummary }),
  setNeedsConfirmation: (needsConfirmation) => set({ needsConfirmation }),
  setConfirmationToken: (confirmationToken) => set({ confirmationToken }),
  setShowCustomerForm: (showCustomerForm, fields) =>
    set((state) => ({
      showCustomerForm,
      requestedFields: fields ?? state.requestedFields,
    })),
  setShowSummaryCard: (showSummaryCard) => set({ showSummaryCard }),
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
  resetSession: () =>
    set((state) => ({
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
      quickChips: DEFAULT_QUICK_CHIPS,
      machineState: "GREETING",
      paymentMethod: null,
      hasSeenSummary: false,
      needsConfirmation: false,
      confirmationToken: null,
      showCustomerForm: false,
      showSummaryCard: false,
      dryRunOrderNumber: null,
      isSubmittingOrder: false,
      errorCode: null,
      errorMessage: null,
      customerName: state.savedName,
    })),
}));
