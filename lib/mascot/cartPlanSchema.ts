import { z } from "zod";

// Only IDs, choices and constraints survive a clarification. Prices are always reloaded.
const selectionSchema = z.object({
  action: z.enum(["add", "replace"]),
  authorized: z.boolean(),
  stage: z.enum(["product", "source", "size", "scope", "tie", "ready"]),
  sourceId: z.string().min(1).optional(),
  candidates: z.array(z.string().min(1)).min(1).max(32),
  variantId: z.string().min(1).optional(),
  ranked: z.boolean(),
  multiple: z.boolean(),
  extras: z.enum(["none", "highest", "all", "ask", "top", "named"]),
  selectedIds: z.array(z.string().min(1)).max(20).optional(),
  resolvedAddOnIds: z.array(z.string().min(1)).max(50).optional(),
  addOnQtyPolicy: z.enum(["default_one", "explicit"]).optional(),
  ranking: z.enum(["none", "most_expensive", "premium", "most_addons"]).optional(),
  status: z.enum(["proposed", "needs_info", "ready"]).optional(),
  unresolvedFields: z
    .array(z.enum(["product", "source", "size", "addons", "tie", "acceptance"]))
    .max(6)
    .optional(),
  count: z.number().int().min(1).max(20).optional(),
  units: z.number().int().min(1).max(20),
  quantity: z.number().int().min(1).max(20).optional(),
  revision: z.string().length(64),
});
export type CartPlan = z.infer<typeof selectionSchema>;

const removalSchema = z.object({
  action: z.literal("removeExtras"),
  stage: z.enum(["source", "scope"]),
  lineIds: z.array(z.string().min(1)).min(1).max(50),
  scope: z.enum(["highest", "all", "ask", "named"]),
  names: z.array(z.string().min(1)).max(50),
  revision: z.string().length(64),
});
export type RemovalPlan = z.infer<typeof removalSchema>;

const addonQtySchema = z.object({
  action: z.literal("updateAddonQty"),
  stage: z.enum(["source", "mode"]),
  lineIds: z.array(z.string().min(1)).min(1).max(50),
  operation: z.enum(["double", "setOne"]),
  revision: z.string().length(64),
});
export type AddonQtyPlan = z.infer<typeof addonQtySchema>;

const conflictSchema = z.object({
  action: z.literal("extraConflict"),
  stage: z.literal("choice"),
  lineIds: z.array(z.string().min(1)).min(1).max(50),
  choices: z.tuple([z.literal("removeAll"), z.literal("setOne")]),
  revision: z.string().length(64),
});
export type ExtraConflictPlan = z.infer<typeof conflictSchema>;

export const cartPlanSchema = z.union([
  selectionSchema,
  removalSchema,
  addonQtySchema,
  conflictSchema,
]);
export type PendingCartPlan = z.infer<typeof cartPlanSchema>;

export const cartEditSchema = z.object({
  turnId: z.uuid(),
  action: z.enum(["add", "replace", "removeExtras", "updateAddonQty"]),
  lineId: z.string().min(1),
  categoryId: z.string(),
  isVeg: z.boolean(),
  imageUrl: z.string().nullable(),
});
export type CartEdit = z.infer<typeof cartEditSchema>;

// Typed conversational focus so pronouns ("it", "those", "them", "isko") never
// conflate an add-on operation with whole-item deletion.
export const focusSchema = z.object({
  targetKind: z.enum(["addons", "whole_item"]),
  cartItemId: z.string().min(1),
  menuItemId: z.string().min(1),
  variantId: z.string().min(1).optional(),
  affectedAddOnIds: z.array(z.string().min(1)).max(50).optional(),
  scope: z.enum(["all", "highest", "named", "double", "setOne", "whole"]).optional(),
  lastEditId: z.uuid().optional(),
  revision: z.string().length(64).optional(),
});
export type MascotFocus = z.infer<typeof focusSchema>;

// Bounded session-local snapshot of the immediately preceding deleted cart line
// for safe corrective restoration of ONLY the base product (no extras, no cross-session).
export const lastDeletedSchema = z.object({
  cartItemId: z.string().min(1),
  menuItemId: z.string().min(1),
  name: z.string().min(1),
  variantId: z.string().min(1).optional(),
  variantName: z.string().min(1).optional(),
  quantity: z.number().int().min(1).max(20),
  hadAddOns: z.boolean(),
  editId: z.uuid(),
  cartCountAfter: z.number().int().min(0),
});
export type LastDeletedLine = z.infer<typeof lastDeletedSchema>;
