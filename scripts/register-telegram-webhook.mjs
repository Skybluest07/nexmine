// Idempotent Telegram webhook registration & verification script.
// Reads BOT_TOKEN, PUBLIC_API_URL, and optional TELEGRAM_WEBHOOK_SECRET from env.
// Never logs tokens or secret values.

const botToken = (process.env.BOT_TOKEN || "").trim();
const publicApiUrl = (process.env.PUBLIC_API_URL || "").trim().replace(/\/$/, "");
const rawSecret = (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim();
const webhookSecret = rawSecret.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256) || undefined;
const webhookPath = "/telegram/webhook";

if (!botToken) {
  console.error("[webhook] ERROR: BOT_TOKEN is not set.");
  process.exit(1);
}
if (!publicApiUrl || !/^https:\/\//i.test(publicApiUrl)) {
  console.error("[webhook] ERROR: PUBLIC_API_URL must be an https:// URL.");
  process.exit(1);
}

const targetUrl = `${publicApiUrl}${webhookPath}`;
const apiBase = `https://api.telegram.org/bot${botToken}`;
const allowedUpdates = ["message", "callback_query"];

async function tgCall(method, body) {
  const res = await fetch(`${apiBase}/${method}`, {
    method: body ? "POST" : "GET",
    headers: body ? { "Content-Type": "application/json" } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    const desc = data.description || `HTTP ${res.status}`;
    throw new Error(`Telegram API ${method} failed: ${desc}`);
  }
  return data.result;
}

async function main() {
  console.log(`[webhook] Inspecting current webhook configuration...`);
  const before = await tgCall("getWebhookInfo");
  const currentUrl = before?.url || "";
  const currentUpdates = Array.isArray(before?.allowed_updates) ? before.allowed_updates : [];
  const updatesMatch =
    allowedUpdates.every((u) => currentUpdates.includes(u)) &&
    currentUpdates.length === allowedUpdates.length;

  if (currentUrl === targetUrl && updatesMatch && !process.env.FORCE_WEBHOOK_SYNC) {
    console.log(`[webhook] Webhook URL already matches ${targetUrl}. Re-syncing secret token safely...`);
  } else {
    console.log(`[webhook] Registering webhook -> ${targetUrl}`);
  }

  // setWebhook is idempotent in Telegram Bot API and guarantees secret_token matches server config.
  const payload = {
    url: targetUrl,
    allowed_updates: allowedUpdates,
    drop_pending_updates: false,
  };
  if (webhookSecret) {
    payload.secret_token = webhookSecret;
  }

  await tgCall("setWebhook", payload);

  const after = await tgCall("getWebhookInfo");
  if (after?.url !== targetUrl) {
    throw new Error(`Verification mismatch: expected "${targetUrl}", got "${after?.url || "(empty)"}"`);
  }

  console.log("[webhook] Verified Telegram webhook successfully.");
  console.log(`[webhook] URL: ${after.url}`);
  console.log(`[webhook] Pending updates: ${after.pending_update_count ?? 0}`);
  console.log(`[webhook] Secret token enforced: ${Boolean(webhookSecret)}`);
  if (after.last_error_message) {
    console.warn(`[webhook] Note - last delivery error reported by Telegram: ${after.last_error_message}`);
  }
}

main().catch((err) => {
  console.error(`[webhook] FAILED: ${err?.message || err}`);
  process.exit(1);
});
