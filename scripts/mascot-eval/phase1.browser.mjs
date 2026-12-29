import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { setTimeout as delay } from "node:timers/promises";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { Client } = require("pg");
const origin = "http://127.0.0.1:34191";
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.host, "127.0.0.1:55489");
assert.equal(db.username, "qa");
assert.equal(process.env.SMTP_HOST, "127.0.0.1");
assert.equal(process.env.DIRECT_URL, db.href);
assert.equal(process.env.MASCOT_DRY_RUN, "false");
const client = new Client({ connectionString: db.href });
await client.connect();
const count = async () => Number((await client.query('SELECT COUNT(*) FROM "Order"')).rows[0].count);
const before = await count();
const server = spawn(
  process.execPath,
  [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "34191"],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      MASCOT_SKIP_TTS_WARMUP: "true",
      MASCOT_RL_CHAT_MAX: "100",
      GEMINI_API_KEY: " ",
      SARVAM_API_KEY: " ",
    },
  },
);
let browser;
try {
  await new Promise((resolve, reject) => {
    server.stdout.on("data", (d) => {
      if (/Ready in/i.test(d.toString())) resolve();
    });
    server.once("exit", () => reject(Error("Local test server failed to start")));
    setTimeout(() => reject(Error("Next startup timeout")), 20000).unref();
  });
  browser = await chromium.launch({ channel: "chrome", headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  let failure = "";
  let turns = 0;
  let release, releaseResponse;
  const held = new Promise(resolve => { releaseResponse = resolve; });
  const wait = new Promise((resolve) => {
    release = resolve;
  });
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin) || url.endsWith("/tts")) return route.abort();
    if (url.endsWith("/chat")) {
      turns++;
      if (failure === "error")
        return route.fulfill({
          status: 503,
          json: { errorCode: "ORDER_FAILED", message: "Order unavailable" },
        });
      if (failure === "lost") {
        const res = await route.fetch();
        assert.equal(res.status(), 200);
        release();
        await held;
        return route.abort();
      }
    }
    return route.continue();
  });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const log = page.getByRole("log");
  async function open() {
    await button("Talk to our Pizzo Bot mascot").click();
    if (await button("Type instead of speaking").count())
      await button("Type instead of speaking").click();
    await log.waitFor();
  }
  async function send(text) {
    const input = page.getByPlaceholder(/Pizza dikhao/);
    await input.fill(text);
    await input.press("Enter");
    await log.getByText(text, { exact: true }).last().waitFor();
    await log.getByRole("status").waitFor({ state: "hidden" });
  }
  await page.goto(origin);
  await open();
  await send("Pizza dikhao");
  await page.waitForURL("**/menu?**");
  await send("Pehle wala dikhao");
  await send("Add it to my cart");
  const messages = await log.locator("p").allTextContents();
  assert.match(messages.join(" "), /QA Classic/);
  assert.match(messages.at(-1), /check out/i);
  assert.ok(messages.indexOf("Pizza dikhao") < messages.indexOf("Add it to my cart"));
  await button("Close mascot assistant").click();
  await log.waitFor({ state: "hidden" });
  await open();
  assert.deepEqual(await log.locator("p").allTextContents(), messages);
  console.log(
    "TC-013/014/015/017: menu navigation, item reference and reopen retain both speakers in order",
  );
  const second = await context.newPage();
  await second.goto(origin);
  await second.getByRole("button", { name: "Talk to our Pizzo Bot mascot" }).click();
  const secondLog = second.getByRole("log");
  await secondLog.waitFor();
  assert.doesNotMatch(await secondLog.innerText(), /QA Classic|Pizza dikhao/);
  await second.getByRole("button", { name: "Type instead of speaking" }).click();
  await second.getByPlaceholder(/Pizza dikhao/).fill("Show my cart");
  await second.getByRole("button", { name: "Send message" }).click();
  await secondLog.getByText(/cart is empty/).waitFor();
  await second.close();
  console.log("TC-019: independent tab in same Chrome profile has separate history and cart");
  await send("Order summary dikhao");
  await button("Confirm & Send to Kitchen").waitFor();
  await page.reload();
  await open();
  await button("Confirm & Send to Kitchen").waitFor();
  assert.match(await log.innerText(), /Add it to my cart/);
  console.log("TC-016/018: refreshed transcript, cart and pending confirmation");
  failure = "error";
  await send("Yes");
  await button("Retry").waitFor();
  assert.equal(await count(), before);
  assert.doesNotMatch(await log.innerText(), /Order placed/);
  assert.match(await log.innerText(), /Order unavailable/);
  console.log("TC-008: failed response kept cart and displayed no confirmation");
  failure = "lost";
  await button("Retry").click();
  await Promise.race([
    wait,
    delay(12000).then(() => {
      throw Error("Order write timed out");
    }),
  ]);
  assert.equal(await count(), before + 1);
  assert.equal(await button("Sending to Kitchen...").isDisabled(), true);
  failure = "";
  await page.reload();
  releaseResponse();
  await open();
  await button("Retry").click();
  await log.getByText(/Order placed/).waitFor();
  assert.equal(await log.getByText("Yes", { exact: true }).count(), 1);
  assert.equal(await count(), before + 1);
  await send("What did I order?");
  assert.equal(await log.getByText(/Order placed/).count(), 2);
  assert.equal(await count(), before + 1);
  console.log(
    "TC-011/021: interrupted response, retry after refresh, one customer message, one committed order",
  );
  page.once("dialog", (d) => d.accept());
  await button("New conversation").click();
  await log
    .getByText(/Order placed/)
    .first()
    .waitFor({ state: "hidden" });
  assert.doesNotMatch(await log.innerText(), /Pizza dikhao/);
  await send("Show my cart");
  assert.match(await log.innerText(), /empty/);
  console.log("TC-020: intentional reset removed history and cart");
  await send("QA Classic add karo");
  await send("Yes, confirm and place my order.");
  assert.match(await log.innerText(), /Order placed/);
  assert.doesNotMatch(await log.innerText(), /Confirm order\?/);
  await send("Confirm.");
  assert.equal(await count(), before + 2);
  assert.equal(await log.getByText(/Order placed/).count(), 2);
  console.log("TC-001/002/005: direct post-add confirmation and duplicate receipt");
  await send("QA Classic add karo");
  await send("Show my cart");
  await send("Remove the previous one");
  await send("Show my cart");
  assert.match((await log.locator("p").allTextContents()).at(-1), /empty/);
  console.log("Storefront add, view, remove and empty cart regression");
  await send("QA Classic add karo");
  await send("Order summary dikhao");
  await button("Confirm & Send to Kitchen").click();
  await log
    .getByText(/Order placed/)
    .nth(2)
    .waitFor();
  assert.equal(await count(), before + 3);
  assert.ok((await log.locator("time").count()) > 12);
  await page.reload();
  await open();
  assert.ok((await log.locator("time").count()) > 12);
  assert.equal(await log.getByText(/Order placed/).count(), 3);
  console.log("Confirm button and long transcript restored after additional checkout");
  await page.evaluate(() => {
    const key = "hello-pizza-conversation-v1";
    const data = JSON.parse(sessionStorage.getItem(key));
    sessionStorage.setItem(key, JSON.stringify({ ...data, updatedAt: Date.now() - 3600001 }));
  });
  await page.reload();
  await open();
  assert.doesNotMatch(await log.innerText(), /Show my cart/);
  console.log("TC-024: expired session not restored");
  assert.ok(turns >= 8);
} finally {
  await browser?.close();
  server.kill();
  await client.end();
}
