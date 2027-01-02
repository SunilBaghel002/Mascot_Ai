/* eslint-disable @typescript-eslint/no-explicit-any */
import prisma from "@/lib/prisma";
import StoreEntryFlow from "@/components/landing/StoreEntryFlow";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export default async function HomePage() {
  // Query DB directly in parallel on the server
  const HERO_POPULAR_IDS = [
    "d1768147-b8e5-4e45-8453-f94340a91770", // Afghani Malai Fried Momo (7pcs)
    "cc1309dc-90cf-47e5-8aae-014abb172fcd", // Farm House
    "13eeff4e-8f6c-436b-9cf2-afe7c61c7297", // Malai Paneer Makhani
  ];
  const HERO_POPULAR_LABELS: Record<string, string> = {
    "d1768147-b8e5-4e45-8453-f94340a91770": "Afghani Malai Fried Momos",
    "cc1309dc-90cf-47e5-8aae-014abb172fcd": "Farmhouse Special",
    "13eeff4e-8f6c-436b-9cf2-afe7c61c7297": "Malai Paneer Pizza",
  };

  const [categories, slides, bestSellersRaw, heroPopularRaw, discounts] = await Promise.all([
    prisma.category.findMany({
      where: { isActive: true },
      orderBy: { displayOrder: "asc" },
    }),
    prisma.heroSlide.findMany({
      where: { isActive: true },
      orderBy: { displayOrder: "asc" },
    }),
    prisma.menuItem.findMany({
      where: {
        isAvailable: true,
        isBestSeller: true,
        NOT: [
          { name: { equals: "pickup", mode: "insensitive" } },
          { name: { equals: "pick up", mode: "insensitive" } }
        ]
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: { orderBy: { displayOrder: "asc" } },
        addOns: { include: { addOn: true } },
        _count: { select: { variants: true, addOns: true } },
      },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
      take: 8,
    }),
    prisma.menuItem.findMany({
      where: { id: { in: HERO_POPULAR_IDS }, isAvailable: true },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: { orderBy: { displayOrder: "asc" } },
      },
    }),
    prisma.cloudDiscountRule.findMany({
      where: { isActive: true }
    })
  ]);

  let items = bestSellersRaw;

  // If no items have the isBestSeller flag set, fetch popular categories as fallback
  if (items.length < 4) {
    const fallbackItems = await prisma.menuItem.findMany({
      where: {
        isAvailable: true,
        NOT: [
          { name: { equals: "pickup", mode: "insensitive" } },
          { name: { equals: "pick up", mode: "insensitive" } }
        ]
      },
      include: {
        category: { select: { id: true, name: true, slug: true } },
        variants: { orderBy: { displayOrder: "asc" } },
        addOns: { include: { addOn: true } },
        _count: { select: { variants: true, addOns: true } },
      },
      orderBy: [{ displayOrder: "asc" }, { name: "asc" }],
      take: 30,
    });

    const withImages = fallbackItems.filter((i: any) => i.imageUrl && i.imageUrl !== "null");
    const pizzas = withImages.filter(
      (i: any) =>
        i.name.toLowerCase().includes("pizza") ||
        (i.category && i.category.name.toLowerCase().includes("pizza"))
    );
    const others = withImages.filter(
      (i: any) =>
        !i.name.toLowerCase().includes("pizza") &&
        (!i.category || !i.category.name.toLowerCase().includes("pizza"))
    );
    items = [...items, ...pizzas, ...others];
  }

  // Deduplicate and filter out items without images
  const seen = new Set<string>();
  const finalBestSellers = items
    .filter((i: any) => {
      const normalizedName = i.name?.toLowerCase()?.trim() || "";
      const stripped = normalizedName.replace(/[\s_-]+/g, "");
      if (stripped === "pickup" || (stripped.includes("pickup") && Number(i.basePrice || i.price) <= 5)) {
        return false;
      }
      if (!i.imageUrl || i.imageUrl === "null" || !normalizedName || seen.has(normalizedName))
        return false;
      seen.add(normalizedName);
      return true;
    })
    .slice(0, 8);

  // Serialize DB types (Decimals, Dates) safely for client component props
  const serializedCategories = categories.map((c) => ({
    id: c.id,
    name: c.name,
    slug: c.slug,
    description: c.description || null,
    imageUrl: c.imageUrl || null,
    icon: c.icon || null,
    displayOrder: c.displayOrder,
    isActive: c.isActive,
  }));

  const serializedSlides = slides.map((s) => ({
    id: s.id,
    title: s.title,
    description: s.description || null,
    imageUrl: s.imageUrl,
    tag: s.tag,
    discount: s.discount || null,
    linkUrl: s.linkUrl || null,
    displayOrder: s.displayOrder,
    isActive: s.isActive,
  }));

  const serializedBestSellers = finalBestSellers.map((i: any) => {
    const basePriceNum = Number(i.basePrice || 0);

    const variantsMapped = i.variants?.map((v: any) => ({
      ...v,
      price: Number(v.priceModifier || (v as any).price || 0),
      priceModifier: Number(v.priceModifier || 0)
    })) || [];

    const addOnsMapped = i.addOns?.map((a: any) => ({
      ...a,
      priceOverride: a.priceOverride != null ? Number(a.priceOverride) : null,
      addOn: a.addOn ? {
        ...a.addOn,
        price: Number(a.addOn.price || 0)
      } : null
    })) || [];

    const defaultVariant = variantsMapped.find((v: any) => v.isDefault) || variantsMapped[0];
    const displayPrice = defaultVariant ? Number(defaultVariant.priceModifier || 0) : basePriceNum;

    const hasVariants = i._count
      ? (i._count.variants > 0 || i._count.addOns > 0)
      : (variantsMapped.length > 0 || addOnsMapped.length > 0);

    return {
      id: i.id,
      categoryId: i.categoryId,
      name: i.name,
      slug: i.slug,
      description: i.description || null,
      shortDescription: i.shortDescription || null,
      price: displayPrice,
      imageUrl: i.imageUrl || null,
      thumbnailUrl: i.thumbnailUrl || null,
      isVeg: i.itemType === "VEG",
      isBestSeller: true,
      hasVariants,
      category: i.category
        ? {
            id: i.category.id,
            name: i.category.name,
            slug: i.category.slug,
          }
        : undefined,
      variants: variantsMapped,
      addOns: addOnsMapped,
    };
  });

  const serializedHeroPopular = HERO_POPULAR_IDS.map((id) =>
    heroPopularRaw.find((i: any) => i.id === id)
  )
    .filter(Boolean)
    .map((i: any) => {
      const basePriceNum = Number(i.basePrice || 0);
      const defaultVariant = i.variants?.find((v: any) => v.isDefault) || i.variants?.[0];
      const displayPrice = defaultVariant ? Number(defaultVariant.priceModifier || 0) : basePriceNum;
      return {
        id: i.id,
        name: HERO_POPULAR_LABELS[i.id] || i.name,
        queryName: i.name,
        price: displayPrice,
        imageUrl: i.imageUrl || null,
        isVeg: i.itemType === "VEG",
        category: i.category ? { name: i.category.name } : undefined,
      };
    });

  const serializedDiscounts = JSON.parse(JSON.stringify(discounts));

  return (
    <StoreEntryFlow
      initialCategories={serializedCategories}
      initialAds={serializedSlides}
      initialBestSellers={serializedBestSellers}
      heroPopularItems={serializedHeroPopular}
      initialDiscounts={serializedDiscounts}
    />
  );
}
