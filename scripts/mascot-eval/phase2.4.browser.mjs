import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright-core");
const { Client } = require("pg");
const origin = "http://127.0.0.1:34194";
const db = new URL(process.env.DATABASE_URL);
assert.equal(db.host, "127.0.0.1:55489");
assert.equal(db.username, "qa");
assert.equal(process.env.SMTP_HOST, "127.0.0.1");
assert.equal(process.env.DIRECT_URL, db.href);
assert.equal(db.pathname, "/phase22");
assert.equal(process.env.MASCOT_DRY_RUN, "true");

const MANUAL_T1 =
  "यार मुझे ना कोई महंगा सा pizza order करना है और मैं चाहिए मुझे चाहिए कि उसके अंदर जितने भी possible add-ons Hello Pizza Cafe offer करता है वो सारे add-ons उसके अंदर available हों।";
const MANUAL_T2 =
  "हाँ, add तो कर दो और साथ में जितने भी add-ons हैं ना, उन सबको add-on कर लेना।";

const client = new Client({ connectionString: db.href });
await client.connect();
const orderCount = async () => Number((await client.query('SELECT COUNT(*) FROM "Order"')).rows[0].count);
const before = await orderCount();

const server = spawn(
  process.execPath,
  [require.resolve("next/dist/bin/next"), "start", "-H", "127.0.0.1", "-p", "34194"],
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
  let dropNext = false;
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    if (!url.startsWith(origin) || url.endsWith("/tts")) return route.abort();
    if (url.endsWith("/chat") && dropNext) {
      dropNext = false;
      const res = await route.fetch();
      assert.equal(res.status(), 200);
      return route.abort();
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
    const response = page.waitForResponse((r) => r.url().endsWith("/chat"));
    const input = page.getByPlaceholder(/Pizza dikhao/);
    await input.fill(text);
    await input.press("Enter");
    await log.getByText(text, { exact: true }).last().waitFor();
    const res = await response;
    const data = await res.json();
    assert.equal(res.status(), 200, JSON.stringify(data));
    await log.getByRole("status").waitFor({ state: "hidden" });
    return { data, route: res.headers()["x-mascot-route-path"] };
  }
  const cart = () =>
    page.evaluate(
      () => JSON.parse(sessionStorage.getItem("hello-pizza-cart") ?? "null")?.state.items ?? [],
    );
  const journey = () =>
    page.evaluate(() => JSON.parse(sessionStorage.getItem("hello-pizza-conversation-v1")));

  await page.goto(origin);
  await open();

  // Turn 1: Organic fresh recommendation persists structured proposal in sessionStorage!
  const { data: d1, route: route1 } = await send(MANUAL_T1);
  assert.equal(route1, "cart_plan_deterministic");
  assert.equal(d1.edit, undefined);
  assert.deepEqual(await cart(), []);
  const saved1 = (await journey()).plan;
  assert.equal(saved1.status, "proposed");
  assert.equal(saved1.ranking, "premium");
  assert.equal(saved1.variantId, "m-lg");
  assert.equal(saved1.extras, "all");
  assert.equal(saved1.resolvedAddOnIds.length, 11);
  console.log("Browser T1 PASS: Organic structured proposal persisted in sessionStorage");

  // Reload & reopen BEFORE acceptance -> proposal survives intact!
  await page.reload();
  await open();
  assert.deepEqual((await journey()).plan, saved1);

  // Turn 2 with interrupted-response retry -> commits exact 1 Maharaja Large + 11 add-ons ONCE!
  dropNext = true;
  const input = page.getByPlaceholder(/Pizza dikhao/);
  await input.fill(MANUAL_T2);
  await input.press("Enter");
  await button("Retry").waitFor();
  assert.deepEqual(await cart(), []);
  await button("Retry").click();
  await log.getByText(/Added to cart/).waitFor();
  const c2 = await cart();
  assert.equal(c2.length, 1);
  assert.equal(c2[0].menuItemId, "maharaja");
  assert.equal(c2[0].variant.id, "m-lg");
  assert.equal(c2[0].quantity, 1);
  assert.equal(c2[0].addOns.length, 11);
  assert.ok(c2[0].addOns.every((a) => a.quantity === 1));
  assert.equal(c2[0].totalPrice, 1980);
  assert.match(await log.innerText(), /Subtotal ₹1980 · GST ₹99 · Delivery ₹0 · Total ₹2079/);
  assert.equal(await button("Confirm & Send to Kitchen").count(), 0);
  console.log("Browser T2 PASS (after reload + retry): 1 Maharaja Large + 11 add-ons (₹1980/₹99/₹2079)");

  // /cart and /checkout sync
  await page.goto(origin + "/cart");
  await page.locator("#order-summary-section").waitFor();
  const bill = await page.locator("#order-summary-section").innerText();
  for (const v of ["₹1980", "₹99", "₹2079"]) assert.ok(bill.includes(v), bill);
  await context.clearPermissions();
  await page.goto(origin + "/checkout");
  await page.getByText("₹2079", { exact: true }).first().waitFor({ state: "attached" });
  console.log("Browser /cart + /checkout sync PASS (₹1980 / ₹99 / ₹2079)");

  assert.equal(await orderCount(), before);
  console.log("ALL PHASE 2.4 BROWSER CHECKS PASSED — 0 orders created");
} finally {
  await browser?.close();
  server.kill();
  await client.end();
}
