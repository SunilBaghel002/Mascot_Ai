/**
 * Pure, browser-safe helper that generates warm, short Hindi/Hinglish
 * cross-sell follow-up suggestions after an item is added to the cart.
 */
const DRINK_RE = /(?:coke|cola|pepsi|sprite|fanta|thums|drink|beverage|mojito|mocktail|shake|coffee|tea|chai|lassi|juice|shikanji|soda|lagoon|water)/i;
const SIDE_RE = /(?:fries|garlic\s*bread|breadstick|wedges|momo|dip|calzone|potli|salad|starter|chaap|roll|sandwich|wrap|chaat)/i;
const DESSERT_RE = /(?:brownie|lava|cake|ice\s*cream|sundae|pastry|jar|muffin|gulab\s*jamun|rasgulla|dessert|sweet|cookie|torte)/i;
const BURGER_RE = /burger/i;

export function buildPostAddSuggestionHindi(
  addedItemName: string,
  cartItemNames: string[]
): { replyHindi: string; quickChips: Array<{ id: string; label: string; value: string }> } {
  const allNames = [...cartItemNames, addedItemName];
  const hasDrink = allNames.some((n) => DRINK_RE.test(n));
  const hasSide = allNames.some((n) => SIDE_RE.test(n));
  const hasDessert = allNames.some((n) => DESSERT_RE.test(n));
  const hasBurger = allNames.some((n) => BURGER_RE.test(n));

  const clean = addedItemName.trim();

  if (!hasDrink) {
    return {
      replyHindi: `${clean} जुड़ गया! साथ में कोई Cold Drink या Cold Coffee लेंगे, या कुछ और?`,
      quickChips: [
        { id: "sug-drink", label: "Cold Drinks", value: "Cold drinks dikhao" },
        { id: "sug-side", label: "Sides / Fries", value: "Fries dikhao" },
        { id: "sug-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      ],
    };
  }

  if (!hasSide) {
    return {
      replyHindi: `${clean} जुड़ गया! साथ में Fries या Garlic Bread ट्राई करेंगे, या चेकआउट करें?`,
      quickChips: [
        { id: "sug-fries", label: "Fries", value: "Fries dikhao" },
        { id: "sug-gb", label: "Garlic Bread", value: "Garlic bread dikhao" },
        { id: "sug-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      ],
    };
  }

  if (!hasDessert) {
    return {
      replyHindi: `${clean} जुड़ गया! मीठे में Choco Lava Cake या Brownie लेंगे, या चेकआउट करें?`,
      quickChips: [
        { id: "sug-des", label: "Desserts", value: "Desserts dikhao" },
        { id: "sug-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      ],
    };
  }

  if (!hasBurger) {
    return {
      replyHindi: `${clean} जुड़ गया! कुछ और जैसे Burger लेंगे, या चेकआउट करें?`,
      quickChips: [
        { id: "sug-burger", label: "Burgers", value: "Burger dikhao" },
        { id: "sug-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
      ],
    };
  }

  return {
    replyHindi: `${clean} जुड़ गया! कुछ और ऑर्डर करना चाहेंगे, या चेकआउट करें?`,
    quickChips: [
      { id: "sug-pizza", label: "More Pizza", value: "Pizza dikhao" },
      { id: "sug-co", label: "Checkout Karo", value: "Bas itna hi, checkout kar do" },
    ],
  };
}
