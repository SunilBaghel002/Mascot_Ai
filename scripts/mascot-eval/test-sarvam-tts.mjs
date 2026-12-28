import { config } from "dotenv";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { SarvamAIClient, SarvamAIError } from "sarvamai";

// Load .env.local first (Next.js convention), then fall back to .env
config({ path: resolve(process.cwd(), ".env.local") });
config({ path: resolve(process.cwd(), ".env") });

const apiKey = process.env.SARVAM_API_KEY?.trim();
if (!apiKey) {
  console.error(
    "Missing SARVAM_API_KEY. Paste your key into .env.local (SARVAM_API_KEY=...) and run this script again."
  );
  process.exit(1);
}

const client = new SarvamAIClient({
  apiSubscriptionKey: apiKey,
});

const text =
  "नमस्ते! Hello Pizza Cafe में आपका स्वागत है। आज आप क्या ऑर्डर करना पसंद करेंगे?";

async function main() {
  const startedAt = Date.now();
  const response = await client.textToSpeech.convert({
    text,
    language_code: "hi-IN",
    model: "bulbul:v4-flash",
    speaker: "shubh_enhi_ads",
    pace: 1.0,
    speech_sample_rate: 22050,
    output_audio_codec: "wav",
  });
  const latencyMs = Date.now() - startedAt;

  const base64Audio = response.audios?.[0];
  if (!base64Audio) {
    throw new Error("Sarvam TTS returned no audio data.");
  }

  const outputPath = resolve(
    process.cwd(),
    "scripts",
    "mascot-eval",
    "sarvam-tts-test.wav"
  );
  const audioBuffer = Buffer.from(base64Audio, "base64");
  writeFileSync(outputPath, audioBuffer);

  console.log("Sarvam TTS succeeded!");
  console.log(`- Request ID: ${response.request_id ?? "n/a"}`);
  console.log(`- Latency: ${latencyMs} ms`);
  console.log(`- Audio bytes: ${audioBuffer.byteLength}`);
  console.log(`- Saved to: ${outputPath}`);
}

main().catch((err) => {
  if (err instanceof SarvamAIError) {
    console.error(`Sarvam API error (${err.statusCode}): ${err.message}`);
  } else {
    console.error("TTS test failed:", err instanceof Error ? err.message : err);
  }
  process.exit(1);
});
