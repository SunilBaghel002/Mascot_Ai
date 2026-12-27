import { config } from "dotenv";
import { resolve } from "node:path";
import { SarvamAIClient } from "sarvamai";

config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), ".env.local") });

const apiKey = process.env.SARVAM_API_KEY?.trim();
if (!apiKey) {
  console.error("SARVAM_API_KEY is missing. Add it to .env (or .env.local) and try again.");
  process.exit(1);
}

const client = new SarvamAIClient({ apiSubscriptionKey: apiKey });

const response = await client.chat.completions({
  model: "sarvam-105b-conversations",
  messages: [
    {
      role: "user",
      content: "Namaste! Reply in one short friendly line to welcome a guest to Hello Pizza Cafe.",
    },
  ],
});

console.log(response.choices[0]?.message?.content ?? "");
