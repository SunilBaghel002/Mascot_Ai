"use client";

import { create } from "zustand";

export type HomeMode = "mascot" | "browse";
export type MascotLanguage = "en" | "hi" | "hinglish";

const HOME_MODE_STORAGE_KEY = "hello-pizza-home-mode-v1";

function loadPersistedHomeMode(): HomeMode | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(HOME_MODE_STORAGE_KEY);
    return raw === "mascot" || raw === "browse" ? raw : null;
  } catch {
    return null;
  }
}

function savePersistedHomeMode(mode: HomeMode): void {
  if (typeof window === "undefined") return;
  try {
    sessionStorage.setItem(HOME_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage failures in restricted browsing modes
  }
}

interface EntryStoreState {
  homeMode: HomeMode;
  setHomeMode: (mode: HomeMode) => void;
  hydrateHomeMode: () => void;
}

export const useEntryStore = create<EntryStoreState>((set) => ({
  homeMode: "mascot",

  hydrateHomeMode: () => {
    const params =
      typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const forcedView = params?.get("view");

    if (forcedView === "browse") {
      set({ homeMode: "browse" });
      savePersistedHomeMode("browse");
      return;
    }
    if (forcedView === "host" || forcedView === "mascot") {
      set({ homeMode: "mascot" });
      savePersistedHomeMode("mascot");
      return;
    }

    const saved = loadPersistedHomeMode();
    if (saved) {
      set({ homeMode: saved });
    }
  },

  setHomeMode: (homeMode) => {
    set({ homeMode });
    savePersistedHomeMode(homeMode);
  },
}));
