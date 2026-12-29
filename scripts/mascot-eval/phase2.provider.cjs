// Test-only preload for the baseline reproduction. Simulate plausible partial
// model plans through the same SDK boundary used by the built chat handler.
if (process.env.GEMINI_API_KEY !== "phase2-fixture") throw Error("Fixture only");
globalThis.__mascotGenAI = {
  apiKey: "phase2-fixture",
  client: {
    models: {
      async generateContent({ contents, config }) {
        const text = contents.at(-1).parts.at(-1).text;
        if (/remove/i.test(text)) return { text: "Which add-ons should I remove?", functionCalls: [] };
        if (/most expensive/i.test(text))
          return {
            text: "Here is the most expensive pizza.",
            functionCalls: [
              { name: "addToCart", args: { menuItemId: "four", variantId: "lg", quantity: 1 } },
            ],
          };
        if (/multiple add/i.test(text))
          return { text: "Four Cheese Extravaganza has multiple add-on options.", functionCalls: [] };
        if (/replace/i.test(text)) {
          const cartItemId = config.systemInstruction.match(/"cartItemId"\s*:\s*"([^"]+)"/)?.[1];
          if (!cartItemId) throw Error("Missing cart line in prompt");
          return {
            text: "Choose a size for Four Cheese Extravaganza.",
            functionCalls: [
              { name: "removeFromCart", args: { cartItemId } },
              { name: "addToCart", args: { menuItemId: "four", quantity: 1 } },
            ],
          };
        }
        throw Error("Unexpected model call in isolated test");
      },
    },
  },
};
