import assert from "node:assert/strict";
import prisma from "@/lib/prisma";

export const MAHARAJA_ID = "maharaja";
export const MAHARAJA_LARGE_ID = "m-lg";
export const MAHARAJA_MEDIUM_ID = "m-med";
export const MAHARAJA_NAME = "Maharaja Overloaded Extrvaganza With Coke";

export const ELEVEN_ADDONS = [
  ["extra-cheese", "Extra chesse", 140],
  ["jalapeno", "Jalapeno", 100],
  ["extra-tomato", "Extra Tomato", 100],
  ["paneer", "Paneer", 100],
  ["extra-onion", "Extra Onion", 100],
  ["pineapple", "Pineapple", 100],
  ["black-olive", "Black olive", 100],
  ["extra-sweet-corn", "Extra Sweet Corn", 100],
  ["red-paprika", "Red Paprika", 100],
  ["extra-capsicum", "Extra Capsicum", 100],
  ["mushroom", "Mushroom", 100],
] as const;

export function checkPhase22Database() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.host, "127.0.0.1:55489");
  assert.equal(url.pathname, "/phase22");
  assert.equal(url.username, "qa");
  assert.equal(process.env.DATABASE_SCHEMA, "public");
  assert.equal(process.env.MASCOT_DRY_RUN, "true");
}

export async function seedPhase22() {
  checkPhase22Database();
  for (const [id, name] of [
    ["qa-pizza", "Pizza"],
    ["qa-side", "Sides"],
  ]) {
    const data = { id, name, slug: name.toLowerCase() };
    await prisma.category.upsert({ where: { id }, create: data, update: {} });
  }
  for (const [id, name, basePrice] of [
    [MAHARAJA_ID, MAHARAJA_NAME, 600],
    ["caps", "Capsicum Blend Pizza", 159],
    ["side", "Side Bowl", 80],
    ["tea", "Herbal Tea", 50],
  ] as const) {
    const data = {
      id,
      name,
      slug: id,
      basePrice,
      isAvailable: true,
      categoryId: id === "tea" || id === "side" ? "qa-side" : "qa-pizza",
    };
    await prisma.menuItem.upsert({ where: { id }, create: data, update: data });
  }
  for (const [id, name, priceModifier] of [
    [MAHARAJA_MEDIUM_ID, "Medium", 600],
    [MAHARAJA_LARGE_ID, "Large", 840],
  ] as const) {
    const data = {
      id,
      name,
      priceModifier,
      menuItemId: MAHARAJA_ID,
      variantGroup: "Size",
      isAvailable: true,
    };
    await prisma.itemVariant.upsert({ where: { id }, create: data, update: data });
  }
  for (const [id, name, price] of ELEVEN_ADDONS) {
    const data = { id, name, price, addonGroup: "Extras", isAvailable: true };
    await prisma.addOn.upsert({ where: { id }, create: data, update: data });
    const link = {
      id: `maharaja-${id}`,
      menuItemId: MAHARAJA_ID,
      addOnId: id,
      variantName: "Large",
      priceOverride: price,
    };
    await prisma.menuItemAddOn.upsert({ where: { id: link.id }, create: link, update: link });
  }
  // Extra add-on linked ONLY to caps (absent from Maharaja) for absent/collision checks
  await prisma.addOn.upsert({
    where: { id: "garlic-dip" },
    create: { id: "garlic-dip", name: "Garlic Dip", price: 45, addonGroup: "Extras", isAvailable: true },
    update: { name: "Garlic Dip", price: 45, isAvailable: true },
  });
  await prisma.menuItemAddOn.upsert({
    where: { id: "caps-garlic-dip" },
    create: { id: "caps-garlic-dip", menuItemId: "caps", addOnId: "garlic-dip", variantName: null, priceOverride: 45 },
    update: { priceOverride: 45 },
  });
}

if (process.argv.includes("--seed")) seedPhase22().finally(() => prisma.$disconnect());
