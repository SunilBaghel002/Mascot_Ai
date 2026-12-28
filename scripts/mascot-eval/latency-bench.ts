import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { STANDARD_GREETINGS } from "@/lib/mascot/greetingCache";
import type { MascotChatResponse } from "@/types/mascot";

const SUPPORTED_EXTS: Record<string, string> = {
  ".webm": "audio/webm",
  ".mp4": "audio/mp4",
  ".m4a": "audio/m4a",
  ".wav": "audio/wav",
  ".ogg": "audio/ogg",
};

const TARGET_ROUND_TRIP_MS = 2500;

interface BenchRow {
  file: string;
  sttMs: number;
  chatMs: number;
  ttsFirstByteMs: number;
  totalMs: number;
  status: "PASS" | "WARN" | "FAIL";
  note?: string;
}

function parseArgs(argv: string[]): { baseUrl: string; audioDir: string } {
  let baseUrl = "http://localhost:3000";
  let audioDir = resolve(process.cwd(), "scripts/mascot-eval");
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const n = argv[i + 1];
    if (a === "--base-url" && n) {
      baseUrl = n.replace(/\/+$/, "");
      i++;
    } else if ((a === "--dir" || a === "--audio-dir") && n) {
      audioDir = resolve(n);
      i++;
    }
  }
  return { baseUrl, audioDir };
}

function discoverAudioFiles(dir: string): string[] {
  const entries = readdirSync(dir);
  return entries
    .filter((name) => {
      const ext = extname(name).toLowerCase();
      if (!(ext in SUPPORTED_EXTS)) return false;
      const full = join(dir, name);
      return statSync(full).isFile();
    })
    .map((name) => join(dir, name))
    .slice(0, 10);
}

async function measureTtsFirstByte(
  baseUrl: string,
  text: string
): Promise<{ firstByteMs: number; cacheHeader: string }> {
  const startedAt = Date.now();
  const res = await fetch(`${baseUrl}/api/mascot/tts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text }),
  });
  const cacheHeader = res.headers.get("x-mascot-cache") ?? "UNKNOWN";
  if (!res.ok) {
    throw new Error(`TTS HTTP ${res.status}`);
  }
  const reader = res.body?.getReader();
  let firstByteMs = Date.now() - startedAt;
  if (reader) {
    const first = await reader.read();
    firstByteMs = Date.now() - startedAt;
    if (!first.done) {
      await reader.cancel();
    }
  } else {
    await res.arrayBuffer();
    firstByteMs = Date.now() - startedAt;
  }
  return { firstByteMs, cacheHeader };
}

async function main(): Promise<void> {
  const { baseUrl, audioDir } = parseArgs(process.argv.slice(2));
  const files = discoverAudioFiles(audioDir);

  console.log(`\n⏱️  Mascot Voice Latency Benchmark (target <= ${TARGET_ROUND_TRIP_MS}ms)`);
  console.log(`   Base URL: ${baseUrl}`);
  console.log(`   Audio dir: ${audioDir} (found ${files.length}/10 clips)`);

  if (files.length < 10) {
    console.log(
      `   ⚠️  Only ${files.length} audio clip(s) found — add ${10 - files.length} more real Hindi recordings (.webm/.mp4/.m4a/.wav/.ogg) for the full 10-clip benchmark.`
    );
  }

  // Greeting cache sanity check (MISS -> HIT)
  try {
    const g1 = await measureTtsFirstByte(baseUrl, STANDARD_GREETINGS[0]);
    const g2 = await measureTtsFirstByte(baseUrl, STANDARD_GREETINGS[0]);
    console.log(
      `   Greeting TTS Cache: call1=${g1.cacheHeader} (${g1.firstByteMs}ms) -> call2=${g2.cacheHeader} (${g2.firstByteMs}ms)`
    );
  } catch (err) {
    console.log(
      `   ⚠️  Greeting TTS Cache check failed: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const rows: BenchRow[] = [];
  for (const filePath of files) {
    const fileName = filePath.split(/[\\/]/).pop() ?? filePath;
    const ext = extname(fileName).toLowerCase();
    const mimeType = SUPPORTED_EXTS[ext] ?? "audio/wav";
    const audioBuf = readFileSync(filePath);

    try {
      // 1. STT
      const fd = new FormData();
      fd.append(
        "audio",
        new Blob([new Uint8Array(audioBuf)], { type: mimeType }),
        fileName
      );
      const sttStart = Date.now();
      const sttRes = await fetch(`${baseUrl}/api/mascot/stt`, {
        method: "POST",
        body: fd,
      });
      const sttMs = Date.now() - sttStart;
      if (!sttRes.ok) throw new Error(`STT HTTP ${sttRes.status}`);
      const sttJson = (await sttRes.json()) as { transcript?: string; empty?: boolean };
      const transcript = sttJson.transcript?.trim() || "Pizza dikhao";

      // 2. Chat
      const chatStart = Date.now();
      const chatRes = await fetch(`${baseUrl}/api/mascot/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sessionId: `bench-${Date.now()}`,
          transcript,
          history: [],
          cartSnapshot: [],
          customerContext: {
            hasDeliveryGps: false,
            currentPage: "/menu",
            hasSeenSummary: false,
          },
        }),
      });
      const chatMs = Date.now() - chatStart;
      if (!chatRes.ok) throw new Error(`Chat HTTP ${chatRes.status}`);
      const chatJson = (await chatRes.json()) as MascotChatResponse;

      // 3. TTS First Byte
      const tts = await measureTtsFirstByte(
        baseUrl,
        chatJson.replyTextHindi || "नमस्ते जी!"
      );
      const totalMs = sttMs + chatMs + tts.firstByteMs;
      rows.push({
        file: fileName,
        sttMs,
        chatMs,
        ttsFirstByteMs: tts.firstByteMs,
        totalMs,
        status: totalMs <= TARGET_ROUND_TRIP_MS ? "PASS" : "WARN",
        note: sttJson.empty ? "empty STT fallback" : undefined,
      });
    } catch (err) {
      rows.push({
        file: fileName,
        sttMs: 0,
        chatMs: 0,
        ttsFirstByteMs: 0,
        totalMs: 0,
        status: "FAIL",
        note: err instanceof Error ? err.message : String(err),
      });
    }
  }

  console.log("\nFile                        STT     Chat    TTS(FB)  Total   Status");
  console.log("───────────────────────────────────────────────────────────────────");
  for (const r of rows) {
    console.log(
      `${r.file.slice(0, 26).padEnd(27)} ${String(r.sttMs).padStart(4)}ms  ${String(r.chatMs).padStart(5)}ms  ${String(r.ttsFirstByteMs).padStart(5)}ms  ${String(r.totalMs).padStart(5)}ms  ${r.status}${r.note ? ` (${r.note})` : ""}`
    );
  }

  const failed = rows.some((r) => r.status === "FAIL");
  process.exit(failed ? 1 : 0);
}

main();
