import type { MascotLanguage } from "@/store/entry";
import type { MascotMood } from "@/types/mascot";

export interface LandingCopy {
  statusBadge: string;
  welcomeTitle: string;
  welcomeSubtitleDesktop: string;
  welcomeSubtitleMobile: string;
  startVoiceDesktop: string;
  tapToSpeakMobile: string;
  preferToBrowse: string;
  trySayingLabel: string;
  popularLabel: string;
  samplePrompts: Array<{ id: string; label: string; value: string }>;
  browseMenu: string;
  newChat: string;
  orderTypes: {
    DINE_IN: string;
    PICKUP: string;
    DELIVERY: string;
  };
  chat: {
    liveHostTitle: string;
    liveHostSub: string;
    typeHint: string;
    viewCart: string;
    backToWelcome: string;
    processing: string;
  };
  moodLabels: Record<MascotMood, string>;
}

export const LANDING_COPY: Record<MascotLanguage, LandingCopy> = {
  en: {
    statusBadge: "4.8 · 10,000+ happy foodies",
    welcomeTitle: "Hey there! Welcome to Hello Pizza Cafe!",
    welcomeSubtitleDesktop:
      "Feeling hungry? Tell me what you're craving — spicy, extra cheesy, or something for two — and I'll craft your order right here.",
    welcomeSubtitleMobile:
      "Feeling hungry? Let's find something delicious for you!",
    startVoiceDesktop: "Start voice order",
    tapToSpeakMobile: "Tap to speak",
    preferToBrowse: "Order Manually",
    trySayingLabel: "Try saying:",
    popularLabel: "Popular right now",
    samplePrompts: [
      {
        id: "prompt-cheesy-veg",
        label: "\"I want a cheesy veg pizza\"",
        value: "I want a cheesy veg pizza",
      },
      {
        id: "prompt-under-300",
        label: "\"Something under ₹300\"",
        value: "Show me veg options under ₹300",
      },
    ],
    browseMenu: "Browse menu",
    newChat: "New chat",
    orderTypes: {
      DINE_IN: "Dine-in",
      PICKUP: "Takeaway",
      DELIVERY: "Delivery",
    },
    chat: {
      liveHostTitle: "Hello Pizza AI Host",
      liveHostSub: "Voice, touch & keyboard ready",
      typeHint: "Type your craving or tap the mic…",
      viewCart: "Cart",
      backToWelcome: "Back",
      processing: "Thinking…",
    },
    moodLabels: {
      idle: "Ready to help",
      greeting: "Welcome!",
      listening: "Listening…",
      thinking: "Checking menu…",
      speaking: "Speaking",
      happy_cart: "Added to cart!",
      order_confirmed: "Order confirmed!",
      confused: "Say that again?",
      error_offline: "Voice offline — tap or type",
    },
  },
  hi: {
    statusBadge: "4.8 ★ · 10,000+ खुश ग्राहक",
    welcomeTitle: "नमस्ते! Hello Pizza Cafe में आपका स्वागत है!",
    welcomeSubtitleDesktop:
      "भूख लगी है? बस बताइए क्या खाने का मन है — स्पाइसी, एक्स्ट्रा चीज़ी, या दो लोगों के लिए कुछ बढ़िया — मैं यहीं आपका ऑर्डर बना दूँगी।",
    welcomeSubtitleMobile:
      "भूख लगी है? आइए आपके लिए कुछ टेस्टी ढूँढते हैं!",
    startVoiceDesktop: "बोलकर ऑर्डर शुरू करें",
    tapToSpeakMobile: "बोलने के लिए टैप करें",
    preferToBrowse: "खुद मेनू देखना चाहेंगे?",
    trySayingLabel: "बोलकर देखें:",
    popularLabel: "अभी सबसे लोकप्रिय",
    samplePrompts: [
      {
        id: "prompt-cheesy-veg",
        label: "\"मुझे चीज़ी वेज पिज़्ज़ा चाहिए\"",
        value: "मुझे चीज़ी वेज पिज़्ज़ा दिखाओ",
      },
      {
        id: "prompt-under-300",
        label: "\"₹300 के अंदर कुछ दिखाओ\"",
        value: "₹300 के अंदर वेज ऑप्शन दिखाओ",
      },
    ],
    browseMenu: "मेनू देखें",
    newChat: "नई चैट",
    orderTypes: {
      DINE_IN: "डाइन-इन",
      PICKUP: "टेकअवे",
      DELIVERY: "डिलीवरी",
    },
    chat: {
      liveHostTitle: "Hello Pizza AI होस्ट",
      liveHostSub: "बोलकर या टाइप करके ऑर्डर करें",
      typeHint: "टाइप करें या माइक दबाकर बोलें…",
      viewCart: "कार्ट",
      backToWelcome: "वापस",
      processing: "देख रही हूँ…",
    },
    moodLabels: {
      idle: "तैयार हूँ",
      greeting: "नमस्ते!",
      listening: "सुन रही हूँ…",
      thinking: "मेनू देख रही हूँ…",
      speaking: "बोल रही हूँ",
      happy_cart: "कार्ट में जुड़ गया!",
      order_confirmed: "ऑर्डर कन्फ़र्म!",
      confused: "दोबारा बोलिए?",
      error_offline: "वॉइस अभी ऑफ़लाइन",
    },
  },
  hinglish: {
    statusBadge: "4.8 ★ · 10,000+ happy foodies",
    welcomeTitle: "Hey ji! Welcome to Hello Pizza Cafe!",
    welcomeSubtitleDesktop:
      "Bhook lagi hai? Bataiye kya craving hai — spicy, extra cheesy, ya do logon ke liye kuch mast — main yahin aapka order ready kar dungi.",
    welcomeSubtitleMobile:
      "Bhook lagi hai? Chalo kuch tasty dhoondte hain!",
    startVoiceDesktop: "Voice order shuru karein",
    tapToSpeakMobile: "Bolne ke liye tap karein",
    preferToBrowse: "Prefer to browse?",
    trySayingLabel: "Try saying:",
    popularLabel: "Popular right now",
    samplePrompts: [
      {
        id: "prompt-cheesy-veg",
        label: "\"Cheesy veg pizza dikhao\"",
        value: "Mujhe cheesy veg pizza dikhao",
      },
      {
        id: "prompt-under-300",
        label: "\"₹300 ke andar kuch\"",
        value: "300 ke andar veg options dikhao",
      },
    ],
    browseMenu: "Browse menu",
    newChat: "New chat",
    orderTypes: {
      DINE_IN: "Dine-in",
      PICKUP: "Takeaway",
      DELIVERY: "Delivery",
    },
    chat: {
      liveHostTitle: "Hello Pizza AI Host",
      liveHostSub: "Voice, touch ya keyboard se order karein",
      typeHint: "Type karein ya mic tap karke bolein…",
      viewCart: "Cart",
      backToWelcome: "Back",
      processing: "Check kar rahi hoon…",
    },
    moodLabels: {
      idle: "Ready hoon",
      greeting: "Namaste!",
      listening: "Sun rahi hoon…",
      thinking: "Menu check kar rahi hoon…",
      speaking: "Bol rahi hoon",
      happy_cart: "Cart mein add ho gaya!",
      order_confirmed: "Order confirmed!",
      confused: "Phir se boliye?",
      error_offline: "Voice offline — tap ya type karein",
    },
  },
};

export function buildGreetingForLanguage(
  language: MascotLanguage,
  savedName: string
): string {
  const istHour = new Date(Date.now() + 5.5 * 60 * 60 * 1000).getUTCHours();
  const cleanName = savedName.trim();

  if (language === "en") {
    const period =
      istHour >= 5 && istHour < 12
        ? "Good morning"
        : istHour >= 12 && istHour < 17
          ? "Good afternoon"
          : "Good evening";
    return cleanName
      ? `${period}, ${cleanName}! Welcome back to Hello Pizza Cafe. What are you craving today?`
      : `${period}! Welcome to Hello Pizza Cafe. Tell me what you're craving and I'll craft your order!`;
  }

  if (language === "hinglish") {
    const period =
      istHour >= 5 && istHour < 12
        ? "Good morning"
        : istHour >= 12 && istHour < 17
          ? "Good afternoon"
          : "Good evening";
    return cleanName
      ? `Hey ${cleanName} ji! ${period} — aaj Hello Pizza Cafe se kya order karna chahenge?`
      : `Hey ji! ${period} — welcome to Hello Pizza Cafe. Bataiye aaj kya khane ka mann hai?`;
  }

  const periodHindi =
    istHour >= 5 && istHour < 12
      ? "गुड मॉर्निंग"
      : istHour >= 12 && istHour < 17
        ? "गुड आफ्टरनून"
        : "गुड इवनिंग";
  return cleanName
    ? `नमस्ते ${cleanName} जी! ${periodHindi} — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?`
    : `नमस्ते! ${periodHindi} — आज Hello Pizza Cafe से क्या ऑर्डर करना चाहेंगे?`;
}

export function getInitialChipsForLanguage(language: MascotLanguage) {
  if (language === "en") {
    return [
      { id: "init-pizza", label: "🍕 Pizza", value: "Show me pizzas" },
      { id: "init-burger", label: "🍔 Burgers", value: "Show me burgers" },
      { id: "init-drinks", label: "🥤 Drinks", value: "Show me cold drinks" },
      { id: "init-sides", label: "🍟 Sides", value: "Show me sides" },
    ];
  }
  return [
    { id: "init-pizza", label: "🍕 Pizza", value: "Pizza dikhao" },
    { id: "init-burger", label: "🍔 Burgers", value: "Burger dikhao" },
    { id: "init-drinks", label: "🥤 Drinks", value: "Cold drinks dikhao" },
    { id: "init-sides", label: "🍟 Sides", value: "Sides dikhao" },
  ];
}
