// cookie-ebook-api — Cloudflare Worker (single file, paste-able in dashboard "Edit code")
// Bindings : DB (D1 cookie-ebook-orders), FILES (R2 cookie-ebook-files)
// Text vars: ALLOWED_ORIGIN, PRICE_SEN, REGULAR_PRICE_SEN, PDF_KEY, CHIP_MODE
// Secrets  : CHIP_SECRET_KEY, CHIP_BRAND_ID, BONUS_COPY_URL (pilihan; URL salinan bonus, tidak dalam Git)
// Routes   : GET /config | POST /checkout | POST /webhook/chip | POST /order/status | POST /download
// Akses    : pembeli memegang `claim` rahsia (rawak, hash sahaja disimpan). ID order sahaja TIDAK memberi akses.

const CHIP = "https://gate.chip-in.asia/api/v1";
const PRODUCT_NAME = "Dari Rugi RM30 ke Untung 42% (Ebook)";
const DOWNLOAD_DAYS = 30;

const enc = new TextEncoder();
let cachedKey = null;

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const sha256Hex = async (s) => hex(await crypto.subtle.digest("SHA-256", enc.encode(s)));
const newClaim = () => hex(crypto.getRandomValues(new Uint8Array(32)).buffer);
function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}
const UUID = /^[0-9a-f-]{36}$/;
const CLAIM = /^[0-9a-f]{64}$/;

function cors(env) {
  return {
    "Access-Control-Allow-Origin": env.ALLOWED_ORIGIN,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}
const json = (env, data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...cors(env) } });

async function chipFetch(env, path, init = {}) {
  return fetch(CHIP + path, {
    ...init,
    headers: { Authorization: "Bearer " + env.CHIP_SECRET_KEY, "Content-Type": "application/json", ...(init.headers || {}) },
  });
}

async function getPublicKey(env) {
  if (cachedKey) return cachedKey;
  const r = await chipFetch(env, "/public_key/");
  if (!r.ok) throw new Error("public_key fetch failed " + r.status);
  const pem = JSON.parse(await r.text()); // response is a JSON-encoded string
  const b64 = pem.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  cachedKey = await crypto.subtle.importKey("spki", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  return cachedKey;
}

async function verifySignature(env, rawBody, sigB64) {
  if (!sigB64) return false;
  try {
    const key = await getPublicKey(env);
    const sig = Uint8Array.from(atob(sigB64), (c) => c.charCodeAt(0));
    return await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, sig, rawBody);
  } catch (e) {
    console.log("signature verify error", String(e));
    return false;
  }
}

async function checkout(request, env) {
  let body;
  try { body = await request.json(); } catch { return json(env, { error: "bad_request" }, 400); }
  const email = String(body.email || "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) return json(env, { error: "invalid_email" }, 400);
  const fullName = String(body.name || "").trim().replace(/\s+/g, " ");
  if (fullName.length < 2 || fullName.length > 100) return json(env, { error: "invalid_name" }, 400);

  const amount = parseInt(env.PRICE_SEN, 10); // price comes from server config, never from the browser
  if (!Number.isInteger(amount) || amount <= 0) return json(env, { error: "server_misconfigured" }, 500);

  const id = crypto.randomUUID();
  const claim = newClaim(); // rahsia pembeli; hanya hash disimpan, tidak dimasukkan dalam sebarang URL
  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("INSERT INTO orders (id,email,full_name,amount_sen,currency,status,claim_hash,created_at) VALUES (?,?,?,?,?,?,?,?)")
    .bind(id, email, fullName, amount, "MYR", "pending", await sha256Hex(claim), now).run();

  const origin = new URL(request.url).origin;
  const page = env.ALLOWED_ORIGIN + "/panduan-cookie-traffic/";
  const res = await chipFetch(env, "/purchases/", {
    method: "POST",
    body: JSON.stringify({
      brand_id: env.CHIP_BRAND_ID,
      client: { email, full_name: fullName },
      reference: id,
      send_receipt: true,
      success_redirect: page + "terima-kasih/?o=" + id, // hanya ID order; tidak cukup untuk akses
      failure_redirect: page + "?status=gagal",
      cancel_redirect: page + "?status=batal",
      success_callback: origin + "/webhook/chip",
      purchase: { currency: "MYR", products: [{ name: PRODUCT_NAME, price: amount, quantity: 1 }] },
    }),
  });
  if (!res.ok) {
    console.log("chip create failed", res.status, await res.text());
    await env.DB.prepare("UPDATE orders SET status='failed' WHERE id=?").bind(id).run();
    return json(env, { error: "payment_unavailable" }, 502);
  }
  const p = await res.json();
  await env.DB.prepare("UPDATE orders SET chip_purchase_id=? WHERE id=?").bind(p.id, id).run();
  return json(env, { checkout_url: p.checkout_url, order_id: id, claim });
}

async function webhook(request, env) {
  const raw = await request.arrayBuffer(); // raw bytes, before any JSON parsing
  if (!(await verifySignature(env, raw, request.headers.get("X-Signature")))) return new Response("invalid signature", { status: 401 });

  let evt;
  try { evt = JSON.parse(new TextDecoder().decode(raw)); } catch { return new Response("bad json", { status: 400 }); }
  const purchaseId = evt && evt.id;
  if (!purchaseId) return new Response("ok", { status: 200 });

  const order = await env.DB.prepare("SELECT * FROM orders WHERE chip_purchase_id=?").bind(purchaseId).first();
  if (!order) { console.log("webhook: unknown purchase", purchaseId); return new Response("ok", { status: 200 }); }
  if (order.status === "paid") return new Response("ok", { status: 200 }); // duplicate delivery → idempotent

  // Do not trust the payload: confirm with CHIP server-side.
  const r = await chipFetch(env, "/purchases/" + encodeURIComponent(purchaseId) + "/");
  if (!r.ok) return new Response("verify failed", { status: 500 }); // non-2xx → CHIP retries
  const p = await r.json();
  const total = p.purchase && typeof p.purchase.total === "number" ? p.purchase.total
    : (p.purchase && p.purchase.products || []).reduce((s, x) => s + x.price * (x.quantity || 1), 0);
  const currency = p.purchase && p.purchase.currency;

  if (p.status !== "paid" || p.reference !== order.id || total !== order.amount_sen || currency !== order.currency) {
    console.log("webhook: mismatch/not paid", { status: p.status, ref: p.reference, total, currency, expected: order.amount_sen });
    return new Response("ok", { status: 200 });
  }

  const now = Math.floor(Date.now() / 1000);
  await env.DB.prepare("UPDATE orders SET status='paid', paid_at=?, expires_at=? WHERE id=? AND status!='paid'")
    .bind(now, now + DOWNLOAD_DAYS * 86400, order.id).run();
  return new Response("ok", { status: 200 });
}

async function readOwned(request, env) {
  let b;
  try { b = await request.json(); } catch { return null; }
  const id = String((b && b.id) || ""), claim = String((b && b.claim) || "");
  if (!UUID.test(id) || !CLAIM.test(claim)) return null;
  const o = await env.DB.prepare("SELECT * FROM orders WHERE id=?").bind(id).first();
  // respons sama untuk "tiada order" dan "claim salah" supaya order tidak boleh diteka
  if (!o || !o.claim_hash || !safeEqual(o.claim_hash, await sha256Hex(claim))) return null;
  return { o, claimHash: o.claim_hash };
}

async function orderStatus(request, env) {
  const own = await readOwned(request, env);
  if (!own) return json(env, { error: "not_found" }, 404);
  const o = own.o, now = Math.floor(Date.now() / 1000);
  if (o.revoked) return json(env, { status: "revoked" });
  if (o.status !== "paid") return json(env, { status: o.status });
  if (o.expires_at <= now) return json(env, { status: "expired" });
  const out = { status: "paid", downloads_left: Math.max(0, o.max_downloads - o.download_count) };
  if (env.BONUS_COPY_URL) out.bonus_url = env.BONUS_COPY_URL;
  return json(env, out);
}

async function download(request, env) {
  const own = await readOwned(request, env);
  if (!own) return json(env, { error: "not_found" }, 404);
  const now = Math.floor(Date.now() / 1000);
  // atomik: kira muat turun hanya jika order sah, belum tamat, belum dibatalkan dan di bawah had
  const upd = await env.DB.prepare(
    "UPDATE orders SET download_count=download_count+1 WHERE id=? AND claim_hash=? AND status='paid' AND revoked=0 AND expires_at>? AND download_count<max_downloads"
  ).bind(own.o.id, own.claimHash, now).run();
  if (!upd.meta || upd.meta.changes !== 1) return json(env, { error: "not_allowed" }, 403);

  const obj = await env.FILES.get(env.PDF_KEY);
  if (!obj) return json(env, { error: "file_missing" }, 404);
  return new Response(obj.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": 'attachment; filename="Dari-Rugi-RM30-ke-Untung-42.pdf"',
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      ...cors(env),
    },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const { pathname } = url;
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
    try {
      if (pathname === "/checkout" && request.method === "POST") return await checkout(request, env);
      if (pathname === "/webhook/chip" && request.method === "POST") return await webhook(request, env);
      if (pathname === "/order/status" && request.method === "POST") return await orderStatus(request, env);
      if (pathname === "/download" && request.method === "POST") return await download(request, env);
      if (pathname === "/config" && request.method === "GET") {
        return json(env, { currency: "MYR", price_sen: parseInt(env.PRICE_SEN, 10), regular_price_sen: parseInt(env.REGULAR_PRICE_SEN, 10) || null });
      }
      if (pathname === "/health") return json(env, { ok: true, mode: env.CHIP_MODE });
      return new Response("Not found", { status: 404 });
    } catch (e) {
      console.log("unhandled", String(e));
      return json(env, { error: "server_error" }, 500);
    }
  },
};
