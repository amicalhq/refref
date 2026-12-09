#!/usr/bin/env node
// Proves the referral flow of a running local RefRef with its demo setup
// (`docker compose up`, or `pnpm dev` after `pnpm demo:setup`):
//
//   1. A referrer signs up in the demo store and reads its share link from
//      Widget init.
//   2. A browser opens the share link on the redirect service, and the
//      landing script exchanges the handoff for a handle (`POST /v1/capture`).
//   3. A referee signs up in the demo store with that handle; the store
//      identifies the handle with the signup Event.
//   4. The referee buys a plan: a qualifying `purchase` Event.
//   5. The `/v1` API shows the referral and the earned Reward of the referrer.
//
// Node 24 only, no dependency. Each URL and credential has the default of
// the demo setup; set the variable to use another value.
import { randomUUID } from "node:crypto";

const env = (name, fallback) => process.env[name] || fallback;
const urls = {
  api: env("REFREF_API_URL", "http://localhost:3001"),
  refer: env("REFREF_REFER_URL", "http://localhost:3002"),
  store: env("REFREF_STORE_URL", "http://localhost:3003"),
  core: env("REFREF_CORE_URL", "http://localhost:3004"),
};
const projectId = env("REFREF_PROJECT_ID", "prj_refref_demo");
const apiKey = env("REFREF_API_KEY", "refref-demo-api-key-for-local-use-only");
const timeoutMs = Number(env("DEMO_CHECK_TIMEOUT_MS", "60000"));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const step = (text) => console.log(`\n== ${text}`);
const ok = (text) => console.log(`   ok  ${text}`);
function check(condition, text) {
  if (!condition) throw new Error(text);
}

/** A request with a JSON answer. A status outside `expect` is an error. */
async function call(url, { expect = [200], ...init } = {}) {
  const response = await fetch(url, { redirect: "manual", ...init });
  const text = await response.text();
  if (!expect.includes(response.status))
    throw new Error(
      `${init.method ?? "GET"} ${url} answered ${response.status}: ${text.slice(0, 300)}`,
    );
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  return { response, body };
}
const json = (body, headers = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...headers },
  body: JSON.stringify(body),
});
/** A read of the `/v1` API with the Workspace API key of the demo. */
const v1 = async (path) =>
  (await call(`${urls.api}/v1${path}`, { headers: { "X-Api-Key": apiKey } }))
    .body;

/** Repeats `read` until it returns a value, at most `timeoutMs`. */
async function eventually(what, read) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    if (Date.now() > end) throw new Error(`Timed out: ${what}`);
    await sleep(1000);
  }
}

/** Signs up a user in the demo store; returns its ID and session cookie. */
async function storeSignup(name, cookie) {
  const email = `${name.toLowerCase()}-${randomUUID().slice(0, 8)}@example.com`;
  const { response, body } = await call(`${urls.store}/api/signup`, {
    ...json(
      { name, email, password: randomUUID() },
      cookie ? { Cookie: cookie } : {},
    ),
    expect: [201],
  });
  const session = response.headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .find((value) => value.startsWith("session="));
  check(session, "The demo store set no session cookie.");
  return { id: body.user.id, email, session };
}

async function main() {
  step("Services");
  for (const [name, url] of Object.entries({
    API: `${urls.api}/health`,
    "redirect service": `${urls.refer}/health`,
    core: `${urls.core}/health`,
    "demo store": `${urls.store}/signup`,
  })) {
    await eventually(`${name} at ${url}`, async () => (await fetch(url)).ok);
    ok(`${name} answers`);
  }
  // The demo setup is complete when the API key reads the demo Project.
  await eventually("the demo setup (API key and Project)", () =>
    v1(`/programs?projectId=${projectId}`),
  );
  ok(`the demo API key reads the Project ${projectId}`);

  step("Referrer: sign-up in the demo store");
  const referrer = await storeSignup("Riley");
  ok(`participant individual:${referrer.id} is enrolled and has a code`);
  const { body: token } = await call(`${urls.store}/api/refref/token`, {
    headers: { Cookie: referrer.session },
  });
  const { body: init } = await call(`${urls.api}/v1/widget/init`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token.token}` },
  });
  const link = init.referralLinks?.[0]?.url;
  check(link, "Widget init gave no share link.");
  ok(`Widget init gives the share link ${link}`);

  step("Click: the share link on the redirect service");
  // The share link uses the public origin of the redirect service; this
  // script may reach the service at another address.
  const click = new URL(new URL(link).pathname, urls.refer);
  const { response: redirect } = await call(click, { expect: [307] });
  const landing = new URL(redirect.headers.get("location"));
  const handoffToken = landing.searchParams.get("refref_handoff");
  check(handoffToken, "The redirect carries no handoff.");
  ok(`307 to ${landing.origin}${landing.pathname} with a handoff`);
  // The landing script of the page does this exchange in a browser.
  const { body: capture } = await call(
    `${urls.api}/v1/capture`,
    json({ handoffToken }),
  );
  check(capture.handle, "Capture gave no handle.");
  ok("POST /v1/capture exchanges the handoff for a handle");

  step("Referee: sign-up in the demo store with the handle");
  const referee = await storeSignup(
    "Sam",
    `refref_handle=${encodeURIComponent(capture.handle)}`,
  );
  ok(
    `participant individual:${referee.id} signed up; the signup identifies the handle`,
  );

  step("Referee: a purchase (Pro plan, USD 29.99)");
  const { body: purchase } = await call(
    `${urls.store}/api/purchase`,
    json(
      { planId: "pro", requestId: randomUUID() },
      { Cookie: referee.session },
    ),
  );
  ok(`purchase Event ${purchase.eventId} (${purchase.invoiceId})`);

  step("Result: the referral and the Reward, from the /v1 API");
  // RefRef names each participant by the external ID that the store sent.
  const { data: participants } = await v1(
    `/participants?projectId=${projectId}`,
  );
  const participantId = (externalId) =>
    participants.find((row) => row.externalId === externalId)?.id;
  const ids = {
    referrer: participantId(referrer.id),
    referee: participantId(referee.id),
  };
  check(ids.referrer && ids.referee, "A participant is missing.");
  // The referral worker of core decides the Events after intake.
  const referral = await eventually("the referral of the referee", async () => {
    const { data } = await v1(`/referrals?projectId=${projectId}`);
    return data.find((row) => row.refereeParticipantId === ids.referee);
  });
  check(
    referral.referrerParticipantId === ids.referrer,
    "The referral names another referrer.",
  );
  ok(
    `referral ${referral.id}: ${ids.referrer} referred ${ids.referee} (touch kind ${referral.touchKind})`,
  );
  const reward = await eventually("the Reward of the purchase", async () => {
    const { rewards } = await v1(`/rewards?projectId=${projectId}`);
    return rewards.find((row) => row.eventId === purchase.eventId);
  });
  check(
    reward.beneficiaryRole === "referrer" &&
      reward.beneficiary.externalId === referrer.id,
    "The Reward credits another participant.",
  );
  // The demo Program pays its referrer 20% of each sale: 20% of 2999 is 600.
  check(
    reward.money?.amountMinor === "600" && reward.money.currency === "USD",
    `The Reward amount is ${JSON.stringify(reward.money)}, not USD 6.00.`,
  );
  ok(
    `Reward ${reward.id}: ${reward.benefitKind}, USD 6.00 (20% of 29.99) for the referrer; delivery ${reward.delivery.method}, ${reward.delivery.status}`,
  );
  console.log("\nDemo check passed.");
}

main().catch((error) => {
  console.error(`\nDemo check failed: ${error.message}`);
  process.exitCode = 1;
});
