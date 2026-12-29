import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { Client } = require("pg");
const origin = "http://127.0.0.1:34193";
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.host, "127.0.0.1:55489");
assert.equal(db.username, "qa");
assert.equal(process.env.SMTP_HOST, "127.0.0.1");
assert.equal(process.env.DIRECT_URL, db.href);
assert.equal(db.pathname, "/phase22");
assert.equal(process.env.MASCOT_DRY_RUN, "true");

const MANUAL_T1 =
  "यार मुझे ना most expensive pizza order करना है large size का और उसके अंदर जितने भी possible add-ons हो सकते हैं वो सब चाहिए उसके अंदर।";
const MANUAL_T2 =
  "I want every possible add-ons which is in that pizza, which are in that pizza.";
const MANUAL_T3 = "First of all tell me which pizza are you including?";

const client = new Client({ connectionString: db.href });
await client.connect();
const orderCount = async () => Number((await client.query('SELECT COUNT(*) FROM "Order"')).rows[0].count);
const before = await orderCount();

const server = spawn(
  process.execPath,
  [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "34193"],
  {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      MASCOT_SKIP_TTS_WARMUP: "true",
      MASCOT_RL_CHAT_MAX: "200",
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
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin) || url.endsWith("/tts")) return route.abort();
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
    const response = page.waitForResponse((r) => r.url().endsWith("/chat"));
    const input = page.getByPlaceholder(/Pizza dikhao/);
    await input.fill(text);
    await input.press("Enter");
    await log.getByText(text, { exact: true }).last().waitFor();
    const res = await response;
    const data = await res.json();
    assert.equal(res.status(), 200, JSON.stringify(data));
    await log.getByRole("status").waitFor({ state: "hidden" });
    return data;
  }
  const cart = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-cart") ?? "null")?.state.items ?? [],
    );
  async function reset() {
    page.once("dialog", (d) => d.accept());
    await button("New conversation").click();
    await page.waitForFunction(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")).history.length === 1,
    );
  }

  await page.goto(origin);
  await open();

  // Flow 1: Exact Turn 1 adds 1 Maharaja Large + all 11 add-ons immediately (no clarification loop!)
  const d1 = await send(MANUAL_T1);
  assert.equal(d1.edit?.action, "add");
  const c1 = await cart();
  assert.equal(c1.length, 1);
  assert.equal(c1[0].menuItemId, "maharaja");
  assert.equal(c1[0].variant.id, "m-lg");
  assert.equal(c1[0].quantity, 1);
  assert.equal(c1[0].addOns.length, 11);
  assert.ok(c1[0].addOns.every((a) => a.quantity === 1));
  assert.equal(c1[0].totalPrice, 1980);
  assert.match(await log.innerText(), /Subtotal ₹1980 · GST ₹99 · Delivery ₹0 · Total ₹2079/);
  console.log("Browser Flow 1 PASS: Exact Turn 1 added 1 Maharaja Large + 11 add-ons (₹1980/₹99/₹2079)");

  // Flow 2: Pending add-on scope -> Turn 3 read-only pizza info -> Turn 2 paraphrase resolves all 11
  await reset();
  const ask = await send("Add the most expensive large pizza with add-ons");
  assert.equal(ask.plan?.stage, "scope");
  assert.deepEqual(await cart(), []);

  const info = await send(MANUAL_T3);
  assert.equal(info.edit, undefined);
  assert.equal(info.plan?.stage, "scope");
  assert.match(info.displayText, /Maharaja Overloaded Extrvaganza With Coke.*Large.*₹840/);
  assert.deepEqual(await cart(), []);

  const resolved = await send(MANUAL_T2);
  assert.equal(resolved.edit?.action, "add");
  const c2 = await cart();
  assert.equal(c2.length, 1);
  assert.equal(c2[0].menuItemId, "maharaja");
  assert.equal(c2[0].variant.id, "m-lg");
  assert.equal(c2[0].addOns.length, 11);
  assert.equal(c2[0].totalPrice, 1980);
  console.log("Browser Flow 2 PASS: Pending scope -> read-only info -> 'every possible add-ons' resolved all 11");

  // Verify /cart and /checkout bill synchronization
  await page.goto(origin + "/cart");
  await page.locator("#order-summary-section").waitFor();
  const bill = await page.locator("#order-summary-section").innerText();
  for (const v of ["₹1980", "₹99", "₹2079"]) assert.ok(bill.includes(v), bill);
  await context.clearPermissions();
  await page.goto(origin + "/checkout");
  await page.getByText("₹2079", { exact: true }).first().waitFor({ state: "attached" });
  console.log("Browser /cart + /checkout sync PASS (₹1980 / ₹99 / ₹2079)");

  assert.equal(await orderCount(), before);
  console.log("ALL PHASE 2.3 BROWSER CHECKS PASSED — 0 orders created");
} finally {
  await browser?.close();
  server.kill();
  await client.end();
}
