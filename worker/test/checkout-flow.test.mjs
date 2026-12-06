// Jalankan: node worker/test/checkout-flow.test.mjs
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const CC = require("../../panduan-cookie-traffic/checkout-flow.js");

let pass = 0, fail = 0;
const ok = (n, c) => { c ? pass++ : fail++; console.log((c ? "LULUS " : "GAGAL ") + n); };

const memStorage = () => { const m = new Map(); return { setItem:(k,v)=>m.set(k,String(v)), getItem:(k)=>m.has(k)?m.get(k):null, removeItem:(k)=>m.delete(k), _m:m }; };
const hex64 = (c) => c.repeat(64);
const mkFetch = (orders) => { let i = 0; const calls = []; const f = async (url, init) => { calls.push(url); const o = orders[i++]; return { json: async () => o }; }; f.calls = calls; return f; };

// 1. dua checkout dalam pelayar yang sama
{
  const st = memStorage(); const redirects = [];
  const f = mkFetch([
    { checkout_url: "https://chip/1", order_id: "11111111-1111-1111-1111-111111111111", claim: hex64("a") },
    { checkout_url: "https://chip/2", order_id: "22222222-2222-2222-2222-222222222222", claim: hex64("b") },
  ]);
  const base = { api: "https://api", storage: st, fetch: f, redirect: (u) => redirects.push(u), name: "Ali", email: "a@b.com" };
  const r1 = await CC.startCheckout(base), r2 = await CC.startCheckout(base);
  ok("dua checkout berjaya dan redirect ke CHIP", r1.ok && r2.ok && redirects.length === 2);
  ok("order pertama masih boleh diakses dengan claim sendiri", CC.load(st, "11111111-1111-1111-1111-111111111111") === hex64("a"));
  ok("order kedua dengan claim sendiri", CC.load(st, "22222222-2222-2222-2222-222222222222") === hex64("b"));
  ok("ID order lain tidak memulangkan claim", CC.load(st, "33333333-3333-3333-3333-333333333333") === null);
  ok("tiada kunci tunggal lama (cookie_ebook_order) digunakan", !st._m.has("cookie_ebook_order"));
}

// 2. storan tidak tersedia -> tiada pembayaran dicipta, tiada redirect
{
  const throwing = { setItem(){ throw new Error("SecurityError"); }, getItem(){ throw new Error("x"); }, removeItem(){} };
  const f = mkFetch([{ checkout_url: "https://chip/x", order_id: "44444444-4444-4444-4444-444444444444", claim: hex64("c") }]);
  let redirected = false;
  const r = await CC.startCheckout({ api: "https://api", storage: throwing, fetch: f, redirect: () => { redirected = true; }, name: "Ali", email: "a@b.com" });
  ok("setItem gagal sebelum checkout -> berhenti (error=storage)", !r.ok && r.error === "storage");
  ok("tiada panggilan /checkout (tiada pembayaran dicipta)", f.calls.length === 0);
  ok("tiada redirect ke CHIP", redirected === false);
  const r2 = await CC.startCheckout({ api: "https://api", storage: null, fetch: f, redirect: () => { redirected = true; }, name: "Ali", email: "a@b.com" });
  ok("localStorage null (disekat) -> berhenti tanpa pembayaran", !r2.ok && r2.error === "storage" && f.calls.length === 0 && !redirected);
}

// 3. storan lulus ujian awal tetapi gagal simpan claim -> tiada redirect
{
  const base = memStorage();
  let probeDone = false;
  const flaky = { removeItem: (k) => base.removeItem(k), getItem: (k) => base.getItem(k),
    setItem: (k, v) => { if (k.startsWith("cookie_ebook_order:")) throw new Error("QuotaExceededError"); base.setItem(k, v); } };
  const f = mkFetch([{ checkout_url: "https://chip/y", order_id: "55555555-5555-5555-5555-555555555555", claim: hex64("d") }]);
  let redirected = false;
  const r = await CC.startCheckout({ api: "https://api", storage: flaky, fetch: f, redirect: () => { redirected = true; }, name: "Ali", email: "a@b.com" });
  ok("simpan claim gagal selepas order dicipta -> tiada redirect", !r.ok && r.error === "storage" && !redirected);
  ok("claim tidak bocor dalam hasil pulangan", !JSON.stringify(r).includes(hex64("d")));
}
{
  // simpanan senyap tidak benar-benar menyimpan (getItem tidak pulang nilai)
  const silent = { setItem(){}, getItem(){ return null; }, removeItem(){} };
  const f = mkFetch([]);
  const r = await CC.startCheckout({ api: "https://api", storage: silent, fetch: f, redirect: () => {}, name: "Ali", email: "a@b.com" });
  ok("simpanan yang tidak mengekalkan data ditolak sebelum pembayaran", !r.ok && r.error === "storage" && f.calls.length === 0);
}

// 4. ralat pelayan / rangkaian
{
  const st = memStorage(); let redirected = false;
  const r = await CC.startCheckout({ api: "https://api", storage: st, fetch: mkFetch([{ error: "invalid_email" }]), redirect: () => { redirected = true; }, name: "Ali", email: "x" });
  ok("ralat pelayan (invalid_email) -> tiada redirect, tiada claim disimpan", !r.ok && r.error === "invalid_email" && !redirected && st._m.size === 0);
  const r2 = await CC.startCheckout({ api: "https://api", storage: st, fetch: async () => { throw new Error("net"); }, redirect: () => { redirected = true; }, name: "Ali", email: "a@b.com" });
  ok("rangkaian gagal -> error=network, tiada redirect", !r2.ok && r2.error === "network" && !redirected);
}

console.log(`\nJumlah: ${pass} lulus, ${fail} gagal`); process.exit(fail ? 1 : 0);
