// Storefront orders round GST to paise and the final payable to whole rupees.
export function cartBill(amount: number, deliveryFee = 0, discount = 0) {
  const subtotal = Math.round(amount * 100) / 100;
  const tax = Math.round(subtotal * 0.05 * 100) / 100;
  const grandTotal = Math.max(0, Math.round(subtotal + tax + deliveryFee - discount));
  return { subtotal, tax, deliveryFee, grandTotal };
}
