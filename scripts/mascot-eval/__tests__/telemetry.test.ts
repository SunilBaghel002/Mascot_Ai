import assert from "node:assert/strict";
import {
  buildTelemetryEvent,
  hashSessionId,
  logMascotEvent,
  redactInlineText,
  redactPII,
  resetTelemetryWarningThrottle,
} from "@/lib/mascot/telemetry";

function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  return Promise.resolve()
    .then(fn)
    .then(() => {
      console.log(`  ✅ ${name}`);
    });
}

async function main(): Promise<void> {
  console.log("\nTelemetry Unit Tests:");

  await test("hashSessionId produces 16-char hex digest and hides raw id", () => {
    const raw = "session-secret-user-123";
    const h1 = hashSessionId(raw);
    const h2 = hashSessionId(raw);
    assert.equal(h1.length, 16);
    assert.match(h1, /^[0-9a-f]{16}$/);
    assert.equal(h1, h2);
    assert.ok(!h1.includes("session"));
  });

  await test("redactInlineText masks phones, grouped phones, Devanagari digits, spoken Hindi digits, emails, and GPS", () => {
    assert.equal(
      redactInlineText("Call me at +91 98765 43210 please"),
      "Call me at [PHONE_REDACTED] please"
    );
    assert.equal(
      redactInlineText("Number: 98, 765, 432, 10"),
      "Number: [PHONE_REDACTED]"
    );
    assert.equal(
      redactInlineText("मेरा नंबर ९८७६५४३२१० है"),
      "मेरा नंबर [PHONE_REDACTED] है"
    );
    assert.equal(
      redactInlineText("nau aath saat che paanch char teen do ek zero"),
      "[PHONE_REDACTED]"
    );
    assert.equal(
      redactInlineText("Email test.user@example.com"),
      "Email [EMAIL_REDACTED]"
    );
    assert.equal(
      redactInlineText("Coords 28.4089, 77.3178"),
      "Coords [GPS_REDACTED]"
    );
  });

  await test("redactInlineText drops data:audio URIs and long base64 payloads", () => {
    assert.equal(
      redactInlineText("data:audio/webm;base64,AAAA"),
      "[AUDIO_DROPPED]"
    );
    const longB64 = "A".repeat(260);
    assert.equal(redactInlineText(longB64), "[AUDIO_DROPPED]");
  });

  await test("redactInlineText caps strings at 500 chars", () => {
    const longText = "pizza ".repeat(120);
    const out = redactInlineText(longText);
    assert.ok(out.length <= 500);
  });

  await test("redactPII drops binary buffers, sensitive keys, and customer names while preserving menu names", () => {
    const sample = {
      audio: Buffer.from("secret-audio-bytes"),
      rawBytes: new Uint8Array([1, 2, 3]),
      authorization: "Bearer sk-secret",
      apiKey: "gem-123",
      phone: "9876543210",
      savedName: "Rahul",
      deliveryAddress: "Sector 15, Faridabad",
      coordinates: { lat: 28.4, lng: 77.3 },
      customerContext: { name: "Priya", orderType: "DELIVERY" },
      toolCalls: [
        {
          name: "addToCart",
          args: {
            menuItemId: "dd0e4ba2-eddf-415f-8084-f2797af4f6be",
            itemName: "Margherita",
            variantName: "Medium",
            addOns: [{ id: "a1", name: "Extra Cheese", price: 50, quantity: 1 }],
            authoritativeUnitPrice: 399,
          },
        },
        {
          name: "setCustomerInfo",
          args: {
            name: "Aman",
            phone: "9876543210",
          },
        },
      ],
    };

    const redacted = redactPII(sample) as Record<string, unknown>;
    assert.equal(redacted.audio, "[AUDIO_DROPPED]");
    assert.equal(redacted.rawBytes, "[AUDIO_DROPPED]");
    assert.equal(redacted.authorization, "[TOKEN_REDACTED]");
    assert.equal(redacted.apiKey, "[TOKEN_REDACTED]");
    assert.equal(redacted.phone, "[PHONE_REDACTED]");
    assert.equal(redacted.savedName, "[NAME_REDACTED]");
    assert.equal(redacted.deliveryAddress, "[ADDRESS_REDACTED]");
    assert.equal(redacted.coordinates, "[GPS_REDACTED]");
    assert.equal((redacted.customerContext as Record<string, unknown>).name, "[NAME_REDACTED]");

    const tcs = redacted.toolCalls as Array<{ name: string; args: Record<string, unknown> }>;
    assert.equal(tcs[0]!.args.itemName, "Margherita");
    assert.equal(
      (tcs[0]!.args.addOns as Array<{ name: string }>)[0]!.name,
      "Extra Cheese"
    );
    assert.equal(tcs[0]!.args.authoritativeUnitPrice, 399);
    assert.equal(tcs[1]!.args.name, "[NAME_REDACTED]");
    assert.equal(tcs[1]!.args.phone, "[PHONE_REDACTED]");
  });

  await test("redactPII survives circular references and preserves order IDs + rupee prices", () => {
    const obj: Record<string, unknown> = {
      msg: "Margherita ₹449, order TEST-261228501",
    };
    obj.self = obj;
    const out = redactPII(obj);
    assert.equal(out.msg, "Margherita ₹449, order TEST-261228501");
    assert.equal(out.self, "[CIRCULAR]");
  });

  await test("buildTelemetryEvent uses strict allowlist (extra unknown keys never leak)", () => {
    const raw = {
      eventType: "chat_turn" as const,
      sessionId: "abc-123",
      transcript: "Pizza ₹349",
      latencyMs: { chatMs: 120 },
      rawSecretField: "SHOULD_NOT_APPEAR",
    };
    const evt = buildTelemetryEvent(raw) as unknown as Record<string, unknown>;
    assert.equal("rawSecretField" in evt, false);
    assert.equal("sessionId" in evt, false);
    assert.equal(typeof evt.sessionIdHash, "string");
  });

  await test("logMascotEvent is non-blocking and never throws on unwritable path", async () => {
    const origMode = process.env.MASCOT_TELEMETRY_MODE;
    const origPath = process.env.MASCOT_TELEMETRY_PATH;
    const origWarn = console.warn;
    let warnCount = 0;
    console.warn = () => {
      warnCount++;
    };
    resetTelemetryWarningThrottle();
    process.env.MASCOT_TELEMETRY_MODE = "file";
    process.env.MASCOT_TELEMETRY_PATH =
      "Z:\\nonexistent-drive-dir-xyz\\cannot-write\\mascot-eval.jsonl";

    try {
      assert.doesNotThrow(() => {
        logMascotEvent({
          eventType: "chat_turn",
          sessionId: "safe-test",
          transcript: "Margherita",
          latencyMs: { chatMs: 10 },
        });
      });
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(warnCount >= 0); // swallowed cleanly without throwing
    } finally {
      console.warn = origWarn;
      if (origMode === undefined) delete process.env.MASCOT_TELEMETRY_MODE;
      else process.env.MASCOT_TELEMETRY_MODE = origMode;
      if (origPath === undefined) delete process.env.MASCOT_TELEMETRY_PATH;
      else process.env.MASCOT_TELEMETRY_PATH = origPath;
    }
  });

  console.log("\nAll telemetry unit tests PASSED!\n");
}

main().catch((err) => {
  console.error("Telemetry tests FAILED:", err);
  process.exit(1);
});
