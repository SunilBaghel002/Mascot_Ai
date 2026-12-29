import assert from "node:assert/strict";
import prisma from "@/lib/prisma";

export function checkTestDatabase() {
  const url = new URL(process.env.DATABASE_URL!);
  assert.equal(url.host, "127.0.0.1:55489");
  assert.equal(url.pathname, "/phase2");
  assert.equal(url.username, "qa");
  assert.equal(process.env.DATABASE_SCHEMA, "public");
  assert.equal(process.env.MASCOT_DRY_RUN, "true");
}

export async function seed() {
  checkTestDatabase();
  for (const [id, name] of [
    ["qa-pizza", "Pizza"],
    ["qa-side", "Sides"],
  ]) {
    const data = { id, name, slug: name.toLowerCase() };
    await prisma.category.upsert({ where: { id }, create: data, update: {} });
  }
  for (const [id, name, basePrice] of [
    ["caps", "Capsicum Blend Pizza", 159],
    ["four", "Four Cheese Extravaganza", 245],
    ["sold", "Unavailable Pizza", 999],
    ["side", "Side Bowl", 80],
    ["tea", "Herbal Tea", 50],
  ] as const) {
    const data = {
      id,
      name,
      slug: id,
      basePrice,
      isAvailable: id !== "sold",
      categoryId: id === "tea" || id === "side" ? "qa-side" : "qa-pizza",
    };
    await prisma.menuItem.upsert({ where: { id }, create: data, update: data });
  }
  for (const [id, name, priceModifier] of [
    ["med", "Medium", 245],
    ["lg", "Large", 320.5],
    ["xx", "Jumbo", 899],
  ] as const) {
    const data = {
      id,
      name,
      priceModifier,
      menuItemId: "four",
      variantGroup: "Size",
      isAvailable: id !== "xx",
    };
    await prisma.itemVariant.upsert({ where: { id }, create: data, update: data });
  }
  for (const [id, name, price, override, variantName] of [
    ["dip", "Dip", 40, 20, null],
    ["olives", "Olives", 32, 56, "Large"],
    ["herbs", "Herbs", 30, 56, null],
    ["small-only", "Mini Sauce", 99, 90, "Medium"],
    ["gone", "Unavailable extra", 250, 250, null],
  ] as const) {
    const data = { id, name, price, addonGroup: "Extras", isAvailable: id !== "gone" };
    await prisma.addOn.upsert({ where: { id }, create: data, update: data });
    const link = {
      id: "four-" + id,
      menuItemId: "four",
      addOnId: id,
      variantName,
      priceOverride: override,
    };
    await prisma.menuItemAddOn.upsert({ where: { id: link.id }, create: link, update: link });
  }
}

if (process.argv.includes("--seed")) seed().finally(() => prisma.$disconnect());
