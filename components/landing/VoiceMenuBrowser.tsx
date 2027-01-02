"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Minus,
  Plus,
  Rows3,
  ShoppingBag,
  Sparkles,
} from "lucide-react";
import { useCartStore } from "@/store/cart";
import { getFallbackImage, isValidImageUrl } from "@/lib/utils/menuHelper";
import VegBadge from "@/components/menu/VegBadge";

export interface LiveMenuCategory {
  id: string;
  name: string;
  slug: string;
}

export interface LiveMenuVariant {
  id: string;
  name: string;
  variantGroup?: string;
  originalPrice?: number;
  price: number;
  isDefault?: boolean;
}

export interface LiveMenuAddOn {
  id: string;
  name: string;
  addonGroup?: string;
  variantName?: string | null;
  price: number;
}

export interface LiveMenuItem {
  id: string;
  categoryId: string;
  categorySlug: string;
  name: string;
  isVeg: boolean;
  isBestSeller: boolean;
  basePrice: number;
  displayPrice: number;
  originalDisplayPrice?: number;
  imageUrl?: string | null;
  hasVariants: boolean;
  hasAddOns: boolean;
  hasCustomization: boolean;
  variants: LiveMenuVariant[];
  addOns: LiveMenuAddOn[];
}

export interface CategoryGroup {
  id: string;
  label: string;
  shortLabel: string;
  image: string;
  match: RegExp;
}

export const TOP_CATEGORY_GROUPS: CategoryGroup[] = [
  {
    id: "pizza",
    label: "Pizza",
    shortLabel: "Pizza",
    image:
      "https://images.unsplash.com/photo-1513104890138-7c749659a591?auto=format&fit=crop&w=240&h=240&q=80",
    match: /pizza/i,
  },
  {
    id: "burgers",
    label: "Burgers",
    shortLabel: "Burgers",
    image:
      "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=240&h=240&q=80",
    match: /burger/i,
  },
  {
    id: "momos",
    label: "Momos",
    shortLabel: "Momos",
    image:
      "https://images.unsplash.com/photo-1625220194771-7ebdea0b70b9?auto=format&fit=crop&w=240&h=240&q=80",
    match: /momo/i,
  },
  {
    id: "drinks",
    label: "Cold Drinks",
    shortLabel: "Drinks",
    image:
      "https://images.unsplash.com/photo-1544145945-f90425340c7e?auto=format&fit=crop&w=240&h=240&q=80",
    match: /cold drink|mocktail|shake|cold coffee|beverage/i,
  },
  {
    id: "pasta",
    label: "Pasta",
    shortLabel: "Pasta",
    image:
      "https://images.unsplash.com/photo-1622973536968-3ead9e780960?auto=format&fit=crop&w=240&h=240&q=80",
    match: /pasta/i,
  },
  {
    id: "sides",
    label: "Sides",
    shortLabel: "Sides",
    image:
      "https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=240&h=240&q=80",
    match: /garlic bread|fries|dip|starter/i,
  },
  {
    id: "snacks",
    label: "Rolls & Wraps",
    shortLabel: "Wraps",
    image:
      "https://images.unsplash.com/photo-1626700051175-6818013e1d4f?auto=format&fit=crop&w=240&h=240&q=80",
    match: /sandwich|wrap|kathi roll|chaat/i,
  },
  {
    id: "desserts",
    label: "Desserts",
    shortLabel: "Desserts",
    image:
      "https://images.unsplash.com/photo-1563805042-7684c019e1cb?auto=format&fit=crop&w=240&h=240&q=80",
    match: /dessert|ice cream/i,
  },
];

export interface InlineFilterState {
  groupId: string | null; // null = Popular Picks (initial view)
  subCategoryId: string | null; // null = All items inside group
  searchQuery?: string;
  isVeg?: boolean;
  maxPrice?: number;
}

// Module-level cache so reopening AI Host or switching back is 0ms instant!
let cachedMenuPayload: { categories: LiveMenuCategory[]; items: LiveMenuItem[] } | null = null;
let inflightMenuPromise: Promise<{ categories: LiveMenuCategory[]; items: LiveMenuItem[] } | null> | null = null;

async function fetchLiveMenu() {
  if (cachedMenuPayload) return cachedMenuPayload;
  if (!inflightMenuPromise) {
    inflightMenuPromise = fetch("/api/mascot/menu-context")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!data?.categories || !data?.items) return null;
        const cleanCategories: LiveMenuCategory[] = [];
        const seenCatIds = new Set<string>();
        for (const c of data.categories as LiveMenuCategory[]) {
          const lower = c.name.trim().toLowerCase();
          if (lower === "test category" || lower === "general" || seenCatIds.has(c.id)) continue;
          seenCatIds.add(c.id);
          cleanCategories.push({ ...c, name: c.name.trim() });
        }
        const items = (data.items as LiveMenuItem[]).filter(
          (it) => it.name && it.name.trim().toLowerCase() !== "pickup" && it.displayPrice > 5
        );
        cachedMenuPayload = { categories: cleanCategories, items };
        return cachedMenuPayload;
      })
      .catch(() => null)
      .finally(() => {
        inflightMenuPromise = null;
      });
  }
  return inflightMenuPromise;
}

export function matchGroupFromText(text: string): string | null {
  const t = text.toLowerCase();
  if (/pizza|margherita|farmhouse|paneer makhani|pan pizza|cheese burst/i.test(t)) return "pizza";
  if (/burger|tikki/i.test(t)) return "burgers";
  if (/momo/i.test(t)) return "momos";
  if (/cold drink|drink|coke|mocktail|shake|cold coffee|beverage|mojito|soda/i.test(t)) return "drinks";
  if (/pasta|penne|alfredo|arrabbiata/i.test(t)) return "pasta";
  if (/garlic bread|fries|dip|starter|chaap|paneer tikka/i.test(t)) return "sides";
  if (/sandwich|wrap|roll|chaat|vada pav/i.test(t)) return "snacks";
  if (/dessert|ice cream|brownie|choco lava|cake|sundae/i.test(t)) return "desserts";
  return null;
}

function DishImage({
  src,
  alt,
  categoryName,
  className = "",
}: {
  src?: string | null;
  alt: string;
  categoryName?: string;
  className?: string;
}) {
  const initial = isValidImageUrl(src) ? src! : getFallbackImage(alt, categoryName);
  const [currentSrc, setCurrentSrc] = useState(initial);

  useEffect(() => {
    setCurrentSrc(isValidImageUrl(src) ? src! : getFallbackImage(alt, categoryName));
  }, [src, alt, categoryName]);

  return (
    <Image
      src={currentSrc}
      alt={alt}
      fill
      sizes="(max-width: 640px) 220px, 240px"
      onError={() => setCurrentSrc(getFallbackImage(alt, categoryName))}
      className={`object-cover ${className}`}
    />
  );
}

interface VoiceMenuBrowserProps {
  filter: InlineFilterState;
  customizingItemId: string | null;
  /** Enables spacious full-screen layout with Grid/Carousel toggle & taller dish imagery. */
  fullScreen?: boolean;
  onFilterChange: (next: InlineFilterState) => void;
  onOpenCustomize: (item: LiveMenuItem | null) => void;
  onItemAdded: (itemName: string, totalPrice: number) => void;
}

export default function VoiceMenuBrowser({
  filter,
  customizingItemId,
  fullScreen = false,
  onFilterChange,
  onOpenCustomize,
  onItemAdded,
}: VoiceMenuBrowserProps) {
  const [menu, setMenu] = useState<{ categories: LiveMenuCategory[]; items: LiveMenuItem[] } | null>(
    cachedMenuPayload
  );
  const [loading, setLoading] = useState(!cachedMenuPayload);
  const [viewMode, setViewMode] = useState<"grid" | "carousel">(fullScreen ? "grid" : "carousel");
  const carouselRef = useRef<HTMLDivElement | null>(null);
  const addItem = useCartStore((s) => s.addItem);

  useEffect(() => {
    let active = true;
    if (!menu) {
      setLoading(true);
      void fetchLiveMenu().then((res) => {
        if (!active) return;
        setMenu(res);
        setLoading(false);
      });
    }
    return () => {
      active = false;
    };
  }, [menu]);

  const categoryNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of menu?.categories ?? []) map.set(c.id, c.name);
    return map;
  }, [menu]);

  // Sub-categories inside the active top-level group (e.g. Classic Veg Pizzas, Premium Pizzas, Pan Pizza…)
  const subCategories = useMemo(() => {
    if (!menu || !filter.groupId) return [];
    const group = TOP_CATEGORY_GROUPS.find((g) => g.id === filter.groupId);
    if (!group) return [];
    const counts = new Map<string, number>();
    for (const it of menu.items) counts.set(it.categoryId, (counts.get(it.categoryId) ?? 0) + 1);
    return menu.categories.filter(
      (c) => group.match.test(c.name) && (counts.get(c.id) ?? 0) > 0
    );
  }, [menu, filter.groupId]);

  // Filtered carousel items
  const displayedItems = useMemo(() => {
    if (!menu) return [];
    let list = menu.items;

    if (filter.subCategoryId) {
      list = list.filter((i) => i.categoryId === filter.subCategoryId);
    } else if (filter.groupId) {
      const ids = new Set(subCategories.map((c) => c.id));
      list = list.filter((i) => ids.has(i.categoryId));
    } else if (!filter.searchQuery) {
      // Curated popular picks across all 8 menu categories (15 items = 3 balanced rows on desktop).
      // Any DB isBestSeller items also surface automatically, and unavailable slots fill dynamically
      // by round-robin across real categories (note: menu-context omits imageUrl; DishImage handles photos).
      const POPULAR_TARGET_COUNT = 15;
      const pinnedIds = [
        "d1768147-b8e5-4e45-8453-f94340a91770", // Afghani Malai Fried Momo (7pcs)
        "cc1309dc-90cf-47e5-8aae-014abb172fcd", // Farm House
        "13eeff4e-8f6c-436b-9cf2-afe7c61c7297", // Malai Paneer Makhani
        "fd26e6de-4474-4bb5-a273-7802c3be8065", // Aloo Tikki Burger
        "50c59c83-4857-4f43-a8ea-fbf27af7820b", // Peri Peri Cheesy Fries
        "6705b183-de1f-4b22-8cd9-98c83573070f", // Kurkure Momos (7Pcs)
        "43b6bb25-e107-426c-805b-c0ba18f5048c", // Peppy Paneer Pizza
        "a0e0ef3e-d32b-492b-a277-d685f3294043", // Cheese Paneer Burger
        "e57c69b2-645a-43dd-b35e-ddf51b2f3969", // Classic Stuffed Garlic Bread
        "286651e2-760e-414b-a86c-442aa9b8c5d1", // Cold Coffee
        "8327738f-c669-45dd-9d11-cd24ca1561d1", // Tandoori Paneer
        "5af47490-1993-41fd-8541-6dfa7ca3eb74", // Oven White Sauce Pasta
        "cf78f7e6-3a47-43f6-bc3e-7836cd771331", // Tandoori Paneer Wrap
        "d4243205-ec79-4a99-8da1-ee504b4e7c69", // Virgin Mojito
        "b6814a61-d97e-446d-bc08-58cf75285aec", // Chocolate Lava Cake
      ];
      const isEligiblePopular = (i: LiveMenuItem) => {
        const cat = (categoryNameById.get(i.categoryId) ?? "").toLowerCase();
        const name = i.name.toLowerCase();
        if (/offer|combo|meal|dip|no onion/i.test(cat)) return false;
        if (/^(?:free\s|add\s+small)/i.test(name.trim())) return false;
        return true;
      };

      const selected: LiveMenuItem[] = [];
      const seenIds = new Set<string>();
      const pushUnique = (item?: LiveMenuItem) => {
        if (!item || seenIds.has(item.id) || selected.length >= POPULAR_TARGET_COUNT) return;
        seenIds.add(item.id);
        selected.push(item);
      };

      // 1. Hero + curated cross-category menu matches
      for (const id of pinnedIds) {
        pushUnique(list.find((i) => i.id === id));
      }

      // 2. Any live DB bestsellers not already included
      for (const item of list) {
        if (item.isBestSeller && isEligiblePopular(item)) pushUnique(item);
      }

      // 3. Round-robin fallback across top categories so grid stays full if any curated item is unavailable
      if (selected.length < POPULAR_TARGET_COUNT) {
        const pools = TOP_CATEGORY_GROUPS.map((g) =>
          list
            .filter(
              (i) =>
                !seenIds.has(i.id) &&
                isEligiblePopular(i) &&
                g.match.test(categoryNameById.get(i.categoryId) ?? "")
            )
            .sort((a, b) => Number(b.hasVariants) - Number(a.hasVariants))
        );
        let round = 0;
        while (selected.length < POPULAR_TARGET_COUNT && round < 10) {
          let addedThisRound = false;
          for (const pool of pools) {
            if (pool[round]) {
              pushUnique(pool[round]);
              addedThisRound = true;
            }
          }
          if (!addedThisRound) break;
          round += 1;
        }
      }

      // Apply optional veg / maxPrice filters even on Popular Picks
      let popularList = selected;
      if (typeof filter.isVeg === "boolean") {
        popularList = popularList.filter((i) => i.isVeg === filter.isVeg);
      }
      if (typeof filter.maxPrice === "number" && filter.maxPrice > 0) {
        popularList = popularList.filter((i) => i.displayPrice <= filter.maxPrice!);
      }
      return popularList;
    }

    if (filter.searchQuery?.trim()) {
      const q = filter.searchQuery.trim().toLowerCase();
      const matched = list.filter((i) => {
        const cat = (categoryNameById.get(i.categoryId) ?? "").toLowerCase();
        return i.name.toLowerCase().includes(q) || cat.includes(q);
      });
      if (matched.length > 0) list = matched;
    }

    if (typeof filter.isVeg === "boolean") {
      list = list.filter((i) => i.isVeg === filter.isVeg);
    }
    if (typeof filter.maxPrice === "number" && filter.maxPrice > 0) {
      list = list.filter((i) => i.displayPrice <= filter.maxPrice!);
    }

    // Prioritize items with real photos & variants/bestseller badge for a lush carousel
    return [...list]
      .sort((a, b) => {
        const score = (x: LiveMenuItem) =>
          (x.isBestSeller ? 4 : 0) + (isValidImageUrl(x.imageUrl) ? 2 : 0) + (x.hasVariants ? 1 : 0);
        return score(b) - score(a);
      })
      .slice(0, fullScreen ? 40 : 18);
  }, [menu, filter, subCategories, categoryNameById, fullScreen]);

  const customizingItem = useMemo(() => {
    if (!menu || !customizingItemId) return null;
    return menu.items.find((i) => i.id === customizingItemId) ?? null;
  }, [menu, customizingItemId]);

  // Reset carousel scroll to start smoothly when category/sub-category changes
  useEffect(() => {
    carouselRef.current?.scrollTo({ left: 0, behavior: "smooth" });
  }, [filter.groupId, filter.subCategoryId, filter.searchQuery]);

  const scrollCarousel = (dir: -1 | 1) => {
    const el = carouselRef.current;
    if (!el) return;
    el.scrollBy({ left: dir * 270, behavior: "smooth" });
  };

  const activeGroup = filter.groupId
    ? TOP_CATEGORY_GROUPS.find((g) => g.id === filter.groupId)
    : null;

  const sectionHeading = customizingItem
    ? "Customize your pick"
    : filter.subCategoryId
      ? categoryNameById.get(filter.subCategoryId) ?? "Menu picks"
      : activeGroup
        ? `${activeGroup.label} menu`
        : filter.searchQuery
          ? `Results for "${filter.searchQuery}"`
          : "Popular picks for you";

  const handleQuickAdd = (item: LiveMenuItem) => {
    const price = item.displayPrice || item.basePrice;
    addItem({
      id: `${item.id}-base-${Date.now()}`,
      menuItemId: item.id,
      name: item.name.trim(),
      price,
      quantity: 1,
      imageUrl: item.imageUrl ?? undefined,
      categoryId: item.categoryId,
      isVeg: item.isVeg,
      addOns: [],
      totalPrice: price,
    });
    onItemAdded(item.name.trim(), price);
  };

  return (
    <div className="space-y-3">
      <AnimatePresence mode="wait" initial={false}>
        {customizingItem ? (
          <motion.div
            key={`customize-${customizingItem.id}`}
            initial={{ opacity: 0, x: 24 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -24 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
          >
            <InlineCustomizer
              item={customizingItem}
              categoryName={categoryNameById.get(customizingItem.categoryId)}
              onBack={() => onOpenCustomize(null)}
              onAdded={(total) => {
                onItemAdded(customizingItem.name.trim(), total);
                onOpenCustomize(null);
              }}
            />
          </motion.div>
        ) : (
          <motion.div
            key="menu-browser"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="space-y-2.5"
          >
            {/* 1. Top Popular Food Category Photo Tiles */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-[10.5px] font-bold uppercase tracking-wider text-warm-500">
                  Browse categories
                </p>
                {filter.groupId && (
                  <button
                    type="button"
                    onClick={() =>
                      onFilterChange({ groupId: null, subCategoryId: null })
                    }
                    className="text-[11px] font-bold text-primary hover:underline cursor-pointer"
                  >
                    Show popular
                  </button>
                )}
              </div>

              <div className="flex gap-2 overflow-x-auto scrollbar-hide pb-0.5 -mx-1 px-1">
                {TOP_CATEGORY_GROUPS.map((group) => {
                  const active = filter.groupId === group.id;
                  return (
                    <motion.button
                      key={group.id}
                      type="button"
                      whileTap={{ scale: 0.95 }}
                      onClick={() =>
                        onFilterChange({
                          groupId: active ? null : group.id,
                          subCategoryId: null,
                        })
                      }
                      className={`group shrink-0 w-[68px] sm:w-[76px] p-1 rounded-2xl border transition-all text-center cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                        active
                          ? "bg-white border-primary ring-2 ring-primary/15 shadow-sm"
                          : "bg-white/75 border-[#e8dfd1] hover:border-primary/40 hover:bg-white"
                      }`}
                    >
                      <div className="relative w-full aspect-[16/10] rounded-xl overflow-hidden bg-warm-100">
                        <Image
                          src={group.image}
                          alt={group.label}
                          fill
                          sizes="76px"
                          className="object-cover group-hover:scale-105 transition-transform duration-300"
                        />
                      </div>
                      <span
                        className={`block mt-1 text-[10.5px] font-bold leading-tight truncate ${
                          active ? "text-primary" : "text-warm-800"
                        }`}
                      >
                        {group.shortLabel}
                      </span>
                    </motion.button>
                  );
                })}
              </div>
            </div>

            {/* 2. Sub-Category Strip (single scrollable row so carousel stays unclipped above fold!) */}
            <AnimatePresence initial={false}>
              {subCategories.length > 1 && (
                <motion.div
                  key={`subcats-${filter.groupId}`}
                  initial={{ opacity: 0, height: 0, y: -6 }}
                  animate={{ opacity: 1, height: "auto", y: 0 }}
                  exit={{ opacity: 0, height: 0, y: -6 }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="flex flex-nowrap gap-1.5 overflow-x-auto scrollbar-hide pb-0.5 -mx-1 px-1">
                    <button
                      type="button"
                      onClick={() =>
                        onFilterChange({ ...filter, subCategoryId: null })
                      }
                      className={`shrink-0 whitespace-nowrap relative px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                        !filter.subCategoryId
                          ? "text-white border-primary bg-primary shadow-sm"
                          : "text-warm-700 bg-white/80 border-[#e8dfd1] hover:border-primary/40"
                      }`}
                    >
                      All {activeGroup?.label}
                    </button>
                    {subCategories.map((sub) => {
                      const active = filter.subCategoryId === sub.id;
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          onClick={() =>
                            onFilterChange({ ...filter, subCategoryId: sub.id })
                          }
                          className={`shrink-0 whitespace-nowrap relative px-3 py-1 rounded-full text-[11px] font-bold border transition-colors cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 ${
                            active
                              ? "text-white border-primary bg-primary shadow-sm"
                              : "text-warm-700 bg-white/80 border-[#e8dfd1] hover:border-primary/40"
                          }`}
                        >
                          {sub.name}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            {/* 3. Section Header + View Mode & Carousel Arrows */}
            <div className="flex items-center justify-between gap-2 pt-0.5">
              <div>
                <h3 className={`${fullScreen ? "text-lg sm:text-2xl" : "text-base sm:text-lg"} font-extrabold text-warm-900 leading-tight`}>
                  {sectionHeading}
                </h3>
                <p className="text-[11px] sm:text-xs font-medium text-warm-500">
                  {loading
                    ? "Loading fresh menu…"
                    : `${displayedItems.length} tasty options${viewMode === "carousel" ? " · swipe or use arrows" : ""}`}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {fullScreen && (
                  <div className="inline-flex items-center p-0.5 rounded-full bg-white border border-[#e8dfd1]">
                    <button
                      type="button"
                      onClick={() => setViewMode("grid")}
                      aria-label="Grid view"
                      className={`p-1.5 rounded-full cursor-pointer transition-colors ${
                        viewMode === "grid" ? "bg-primary text-white" : "text-warm-600 hover:text-warm-900"
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setViewMode("carousel")}
                      aria-label="Carousel view"
                      className={`p-1.5 rounded-full cursor-pointer transition-colors ${
                        viewMode === "carousel" ? "bg-primary text-white" : "text-warm-600 hover:text-warm-900"
                      }`}
                    >
                      <Rows3 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {viewMode === "carousel" && displayedItems.length > 2 && (
                  <div className="hidden sm:flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      aria-label="Scroll items left"
                      onClick={() => scrollCarousel(-1)}
                      className="w-8 h-8 rounded-full bg-white border border-[#e8dfd1] hover:border-primary/40 text-warm-700 hover:text-primary flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <ChevronLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Scroll items right"
                      onClick={() => scrollCarousel(1)}
                      className="w-8 h-8 rounded-full bg-white border border-[#e8dfd1] hover:border-primary/40 text-warm-700 hover:text-primary flex items-center justify-center cursor-pointer transition-colors"
                    >
                      <ChevronRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* 4. Smooth Animated Item Grid or Horizontal Carousel */}
            {loading ? (
              <div
                aria-busy="true"
                aria-label="Loading menu items"
                className={
                  viewMode === "grid"
                    ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4 pb-6"
                    : "flex gap-3 sm:gap-4 overflow-hidden pb-2 -mx-1 px-1"
                }
              >
                {Array.from({ length: fullScreen ? 10 : 5 }).map((_, n) => (
                  <div
                    key={n}
                    className={`${
                      viewMode === "grid"
                        ? "w-full"
                        : "shrink-0 w-[215px] sm:w-[248px]"
                    } rounded-3xl bg-white border border-[#efe6d8] overflow-hidden shadow-[0_6px_18px_-12px_rgba(28,25,23,0.1)]`}
                  >
                    <div
                      className={`w-full ${
                        fullScreen ? "h-[126px] sm:h-[146px]" : "h-[104px]"
                      } bg-[#f3eadc]`}
                    />
                    <div className="p-3 space-y-2">
                      <div className="h-2.5 w-16 rounded-full bg-[#efe6d8]" />
                      <div className="h-3.5 w-4/5 rounded-full bg-[#ece1d0]" />
                      <div className="pt-2 flex items-center justify-between">
                        <div className="h-4 w-12 rounded-full bg-[#ece1d0]" />
                        <div className="h-8 w-20 rounded-full bg-[#f3eadc]" />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : displayedItems.length === 0 ? (
              <div className="rounded-2xl bg-white/80 border border-dashed border-[#e0d5c3] p-6 text-center space-y-2">
                <p className="text-sm font-bold text-warm-800">
                  No matching items in this filter.
                </p>
                <button
                  type="button"
                  onClick={() =>
                    onFilterChange({ groupId: null, subCategoryId: null })
                  }
                  className="text-xs font-extrabold text-primary hover:underline cursor-pointer"
                >
                  Back to popular picks
                </button>
              </div>
            ) : (
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={`${filter.groupId ?? "popular"}-${filter.subCategoryId ?? "all"}-${filter.searchQuery ?? ""}-${viewMode}`}
                  ref={carouselRef}
                  initial={{ opacity: 0.92, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className={
                    viewMode === "grid"
                      ? "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3 sm:gap-4 pb-6"
                      : "flex gap-3 sm:gap-4 overflow-x-auto scrollbar-hide snap-x snap-mandatory pb-2 -mx-1 px-1"
                  }
                >
                  {displayedItems.map((item) => {
                    const catName = categoryNameById.get(item.categoryId);
                    const hasCustom =
                      item.hasCustomization ||
                      item.variants.length > 0 ||
                      item.addOns.length > 0;
                    const displayName =
                      item.id === "d1768147-b8e5-4e45-8453-f94340a91770"
                        ? "Afghani Malai Fried Momos"
                        : item.id === "cc1309dc-90cf-47e5-8aae-014abb172fcd"
                          ? "Farmhouse Special"
                          : item.id === "13eeff4e-8f6c-436b-9cf2-afe7c61c7297"
                            ? "Malai Paneer Pizza"
                            : item.name.trim();

                    return (
                      <motion.div
                        key={item.id}
                        whileHover={{ y: -3 }}
                        transition={{ duration: 0.18 }}
                        className={`${
                          viewMode === "grid"
                            ? "w-full"
                            : "snap-start shrink-0 w-[215px] sm:w-[248px]"
                        } bg-white rounded-3xl border border-[#efe6d8] shadow-[0_10px_28px_-14px_rgba(28,25,23,0.14)] overflow-hidden flex flex-col group`}
                      >
                        <div className={`relative w-full ${fullScreen ? "h-[126px] sm:h-[146px]" : "h-[104px]"} bg-warm-100 overflow-hidden`}>
                          <DishImage
                            src={item.imageUrl}
                            alt={displayName}
                            categoryName={catName}
                            className="group-hover:scale-105 transition-transform duration-500"
                          />
                          <div className="absolute top-2.5 left-2.5 flex items-center gap-1.5">
                            <span className="p-1 rounded-md bg-white/95 shadow-xs flex items-center justify-center">
                              <VegBadge isVeg={item.isVeg} size="sm" />
                            </span>
                            {item.isBestSeller && (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#fff3df] border border-[#f5d59c] text-[10px] font-extrabold text-amber-800 shadow-xs">
                                <Sparkles className="w-2.5 h-2.5 text-amber-500" />
                                Bestseller
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-3 flex-1 flex flex-col">
                          <p className="text-[10px] font-bold uppercase tracking-wider text-warm-400 truncate">
                            {catName ?? "Chef Special"}
                          </p>
                          <h4 className="mt-0.5 text-[13px] font-extrabold text-warm-900 leading-snug line-clamp-2 min-h-[2.25rem]">
                            {displayName}
                          </h4>

                          <div className="mt-auto pt-2.5 flex items-center justify-between gap-2">
                            <div>
                              <span className="block text-[9.5px] font-semibold text-warm-400 leading-none">
                                {hasCustom ? "From" : "Price"}
                              </span>
                              <span className="text-sm font-black text-warm-900 font-mono">
                                ₹{Math.round(item.displayPrice || item.basePrice)}
                              </span>
                            </div>

                            {hasCustom ? (
                              <button
                                type="button"
                                onClick={() => onOpenCustomize(item)}
                                className="px-3.5 py-2 rounded-full bg-primary hover:bg-[#cc1530] text-white text-[11px] font-extrabold shadow-sm transition-colors cursor-pointer"
                              >
                                Customize
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleQuickAdd(item)}
                                className="px-3.5 py-2 rounded-full bg-[#fbf4e9] hover:bg-primary border border-[#e8dfd1] hover:border-primary text-warm-900 hover:text-white text-[11px] font-extrabold inline-flex items-center gap-1 transition-all cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                                Add
                              </button>
                            )}
                          </div>
                        </div>
                      </motion.div>
                    );
                  })}
                </motion.div>
              </AnimatePresence>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function InlineCustomizer({
  item,
  categoryName,
  onBack,
  onAdded,
}: {
  item: LiveMenuItem;
  categoryName?: string;
  onBack: () => void;
  onAdded: (totalPrice: number) => void;
}) {
  const addItem = useCartStore((s) => s.addItem);
  const defaultVariant =
    item.variants.find((v) => v.isDefault) ?? item.variants[0] ?? null;
  const [selectedVariant, setSelectedVariant] = useState<LiveMenuVariant | null>(
    defaultVariant
  );
  const [selectedAddOns, setSelectedAddOns] = useState<
    Array<LiveMenuAddOn & { quantity: number }>
  >([]);
  const [quantity, setQuantity] = useState(1);

  const normalizeToken = (name?: string | null) =>
    (name ?? "").trim().split(/[\s(]/)[0].toLowerCase();

  const availableAddOns = useMemo(() => {
    const vToken = normalizeToken(selectedVariant?.name);
    const seen = new Set<string>();
    return item.addOns.filter((a) => {
      if (a.variantName && vToken && normalizeToken(a.variantName) !== vToken) {
        return false;
      }
      const key = `${a.id}-${a.name}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }, [item.addOns, selectedVariant]);

  const toggleAddOn = (addon: LiveMenuAddOn) => {
    setSelectedAddOns((prev) => {
      const exists = prev.find((a) => a.id === addon.id);
      if (exists) return prev.filter((a) => a.id !== addon.id);
      return [...prev, { ...addon, quantity: 1 }];
    });
  };

  const unitPrice = selectedVariant
    ? Number(selectedVariant.price)
    : Number(item.displayPrice || item.basePrice);
  const addOnsTotal = selectedAddOns.reduce(
    (sum, a) => sum + Number(a.price) * a.quantity,
    0
  );
  const totalPrice = (unitPrice + addOnsTotal) * quantity;

  const handleConfirmAdd = () => {
    addItem({
      id: `${item.id}-${selectedVariant?.id ?? "base"}-${Date.now()}`,
      menuItemId: item.id,
      name: item.name.trim(),
      price: unitPrice,
      quantity,
      imageUrl: item.imageUrl ?? undefined,
      categoryId: item.categoryId,
      isVeg: item.isVeg,
      ...(selectedVariant
        ? {
            variant: {
              id: selectedVariant.id,
              name: selectedVariant.name,
              price: unitPrice,
            },
          }
        : {}),
      addOns: selectedAddOns.map((a) => ({
        id: a.id,
        name: a.name,
        price: Number(a.price),
        quantity: a.quantity,
      })),
      totalPrice,
    });
    onAdded(totalPrice);
  };

  return (
    <div className="space-y-4">
      {/* Header row */}
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to menu carousel"
          className="w-9 h-9 rounded-full bg-[#f3eadc] hover:bg-[#e9dcc7] text-warm-800 flex items-center justify-center cursor-pointer transition-colors shrink-0"
        >
          <ArrowLeft className="w-4 h-4" />
        </button>
        <div className="min-w-0">
          <h3 className="text-base font-extrabold text-warm-900 truncate">
            Customize {categoryName?.toLowerCase().includes("pizza") ? "Pizza" : "Item"}
          </h3>
          <p className="text-[11px] font-medium text-warm-500">
            Pick your size &amp; favorite extras
          </p>
        </div>
      </div>

      {/* Selected Dish Summary Card */}
      <div className="flex items-center gap-3 p-3 rounded-2xl bg-white border border-[#efe6d8] shadow-xs">
        <div className="relative w-16 h-16 rounded-xl overflow-hidden bg-warm-100 shrink-0">
          <DishImage
            src={item.imageUrl}
            alt={item.name}
            categoryName={categoryName}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <VegBadge isVeg={item.isVeg} size="sm" />
            <span className="text-[10px] font-bold text-warm-400 uppercase tracking-wider truncate">
              {categoryName ?? "Freshly made"}
            </span>
          </div>
          <h4 className="text-sm font-extrabold text-warm-900 leading-tight line-clamp-2 mt-0.5">
            {item.name.trim()}
          </h4>
        </div>
      </div>

      {/* 1. Choose size */}
      {item.variants.length > 0 && (
        <div className="space-y-2">
          <p className="text-xs font-extrabold text-warm-900">1. Choose size</p>
          <div className={`grid gap-2 ${item.variants.length >= 3 ? "grid-cols-3" : "grid-cols-2"}`}>
            {item.variants.map((v) => {
              const active = selectedVariant?.id === v.id;
              return (
                <button
                  key={v.id}
                  type="button"
                  onClick={() => {
                    setSelectedVariant(v);
                    setSelectedAddOns([]);
                  }}
                  className={`p-2.5 rounded-2xl border-2 text-center transition-all cursor-pointer ${
                    active
                      ? "border-primary bg-primary/5 shadow-xs"
                      : "border-[#e8dfd1] bg-white hover:border-primary/40"
                  }`}
                >
                  <span
                    className={`block text-xs font-extrabold ${
                      active ? "text-primary" : "text-warm-800"
                    }`}
                  >
                    {v.name}
                  </span>
                  <span className="block text-[11px] font-mono font-bold text-warm-600 mt-0.5">
                    ₹{Math.round(Number(v.price))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Extra delicious add-ons */}
      {availableAddOns.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <p className="text-xs font-extrabold text-warm-900">
              {item.variants.length > 0 ? "2." : "1."} Extra delicious add-ons
            </p>
            <span className="text-[10px] font-bold text-warm-400">Optional</span>
          </div>
          <div className="flex flex-wrap gap-1.5 max-h-[120px] overflow-y-auto pr-1">
            {availableAddOns.map((addon) => {
              const active = selectedAddOns.some((a) => a.id === addon.id);
              return (
                <button
                  key={`${addon.id}-${addon.name}`}
                  type="button"
                  onClick={() => toggleAddOn(addon)}
                  className={`px-3 py-1.5 rounded-full text-[11px] font-bold border transition-all inline-flex items-center gap-1 cursor-pointer ${
                    active
                      ? "border-primary bg-primary/8 text-primary"
                      : "border-[#e8dfd1] bg-white text-warm-700 hover:border-primary/40"
                  }`}
                >
                  {active && <Check className="w-3 h-3" strokeWidth={3} />}
                  <span>
                    {addon.name} +₹{Math.round(Number(addon.price))}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Quantity + Add to order bar */}
      <div className="flex items-center justify-between gap-3 pt-1">
        <div className="inline-flex items-center gap-2 bg-white border border-[#e8dfd1] rounded-full px-2 py-1.5 shrink-0">
          <button
            type="button"
            aria-label="Decrease quantity"
            onClick={() => setQuantity((q) => Math.max(1, q - 1))}
            className="w-7 h-7 rounded-full bg-[#f3eadc] hover:bg-[#e7dac5] text-warm-800 flex items-center justify-center cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <span className="text-sm font-black text-warm-900 min-w-[20px] text-center">
            {quantity}
          </span>
          <button
            type="button"
            aria-label="Increase quantity"
            onClick={() => setQuantity((q) => Math.min(20, q + 1))}
            className="w-7 h-7 rounded-full bg-[#f3eadc] hover:bg-[#e7dac5] text-warm-800 flex items-center justify-center cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={handleConfirmAdd}
          className="flex-1 h-11 px-5 rounded-full bg-primary hover:bg-[#cc1530] text-white text-xs sm:text-sm font-extrabold shadow-[var(--shadow-button)] flex items-center justify-center gap-2 transition-all cursor-pointer"
        >
          <ShoppingBag className="w-4 h-4" />
          <span>Add to order · ₹{Math.round(totalPrice)}</span>
        </button>
      </div>
    </div>
  );
}
