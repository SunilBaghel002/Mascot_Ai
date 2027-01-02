"use client";

import { useEffect } from "react";
import { useEntryStore } from "@/store/entry";
import { useMascotStore } from "@/lib/mascot-bridge/useMascotStore";
import HomeClient from "@/app/(store)/HomeClient";
import MascotLandingStage, { type FeaturedMenuPreview } from "./MascotLandingStage";

interface StoreEntryFlowProps {
  initialCategories: unknown[];
  initialAds: unknown[];
  initialBestSellers: unknown[];
  heroPopularItems?: FeaturedMenuPreview[];
  initialDiscounts?: unknown[];
}

export default function StoreEntryFlow({
  initialCategories,
  initialAds,
  initialBestSellers,
  heroPopularItems = [],
  initialDiscounts = [],
}: StoreEntryFlowProps) {
  const homeMode = useEntryStore((s) => s.homeMode);
  const setHomeMode = useEntryStore((s) => s.setHomeMode);
  const hydrateHomeMode = useEntryStore((s) => s.hydrateHomeMode);

  const hydrateMascotSession = useMascotStore((s) => s.hydrateSessionFromStorage);

  useEffect(() => {
    hydrateMascotSession();
    hydrateHomeMode();
  }, [hydrateMascotSession, hydrateHomeMode]);

  const handlePreferBrowse = () => {
    setHomeMode("browse");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "auto" });
      if (window.location.search.includes("view=")) {
        window.history.replaceState({}, "", "/");
      }
    }
  };

  if (homeMode === "browse") {
    return (
      <HomeClient
        initialCategories={initialCategories as never[]}
        initialAds={initialAds as never[]}
        initialBestSellers={initialBestSellers as never[]}
        initialDiscounts={initialDiscounts as never[]}
      />
    );
  }

  return (
    <>
      <MascotLandingStage
        language="en"
        featuredItems={
          heroPopularItems.length > 0
            ? heroPopularItems
            : (initialBestSellers as FeaturedMenuPreview[])
        }
        onPreferBrowse={handlePreferBrowse}
      />
      {/* Keep the full Hello Pizza Cafe storefront directly underneath the AI Host hero */}
      <HomeClient
        hideHero
        initialCategories={initialCategories as never[]}
        initialAds={initialAds as never[]}
        initialBestSellers={initialBestSellers as never[]}
        initialDiscounts={initialDiscounts as never[]}
      />
    </>
  );
}
