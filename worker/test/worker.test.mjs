// Jalankan: node --experimental-sqlite worker/test/worker.test.mjs
// Simulasi lokal: SQLite sementara, kunci RSA ujian, CHIP ditiru. Tiada rahsia sebenar.
import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import worker from "../index.js";

const db = new DatabaseSync(":memory:");
db.exec(`CREATE TABLE orders (id TEXT PRIMARY KEY, chip_purchase_id TEXT UNIQUE, email TEXT NOT NULL, full_name TEXT, amount_sen INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'MYR', status TEXT NOT NULL DEFAULT 'pending', claim_hash TEXT, token_hash TEXT, download_count INTEGER NOT NULL DEFAULT 0, max_downloads INTEGER NOT NULL DEFAULT 5, expires_at INTEGER, revoked INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, paid_at INTEGER);`);
const D1 = { prepare(sql){ const st=db.prepare(sql); let a=[]; const o={ bind(...x){a=x;return o}, async run(){const r=st.run(...a);return {meta:{changes:Number(r.changes)}}}, async first(){return st.get(...a)??null} }; return o; } };
const FILES = { async get(k){ return k==="ebook-v1.0.pdf" ? { body: "PDFDATA" } : null; } };
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const pem = publicKey.export({ type: "spki", format: "pem" });
const sign = (b) => crypto.sign("sha256", Buffer.from(b), privateKey).toString("base64");

const chip = {}; // purchase per id
let seq = 0, lastClient = null;
globalThis.fetch = async (url, init={}) => {
  if (url.endsWith("/public_key/")) return new Response(JSON.stringify(pem));
  if (url.endsWith("/purchases/") && init.method==="POST") {
    const b=JSON.parse(init.body); lastClient=b.client; const id="pur-"+(++seq);
    chip[id]={id,status:"created",reference:b.reference,purchase:{currency:"MYR",total:b.purchase.products[0].price,products:b.purchase.products}};
    return new Response(JSON.stringify({id,checkout_url:"https://chip/pay/"+id}),{status:201});
  }
  const m=url.match(/\/purchases\/(pur-\d+)\//); if (m) return new Response(JSON.stringify(chip[m[1]]));
  return new Response("?",{status:500});
};
const env = { DB:D1, FILES, ALLOWED_ORIGIN:"https://multirich.my", PRICE_SEN:"4900", REGULAR_PRICE_SEN:"7900", PDF_KEY:"ebook-v1.0.pdf", CHIP_MODE:"test", CHIP_SECRET_KEY:"sk_test", CHIP_BRAND_ID:"b1", SHEETS_COPY_URL:"https://docs.google.com/spreadsheets/d/EXAMPLE/copy" };
const post = (p, b, h={}) => worker.fetch(new Request("https://api.test"+p,{method:"POST",body:typeof b==="string"?b:JSON.stringify(b),headers:h}), env);
const get = (p) => worker.fetch(new Request("https://api.test"+p), env);
let pass=0, fail=0;
const ok=(n,c)=>{c?pass++:fail++;console.log((c?"LULUS ":"GAGAL ")+n)};

async function buy(email="a@b.com", name="Ali Baba") {
  const r = await (await post("/checkout",{name,email})).json();
  return r;
}
async function pay(orderId, purchaseId) {
  const evt = JSON.stringify({id:purchaseId,event_type:"purchase.paid"});
  chip[purchaseId].status="paid";
  return post("/webhook/chip", evt, {"X-Signature":sign(evt)});
}

// config harga
{ const c = await (await get("/config")).json(); ok("GET /config pulang harga dicaj dan harga biasa dari server", c.price_sen===4900 && c.regular_price_sen===7900 && c.currency==="MYR"); }

// checkout
ok("checkout tanpa nama ditolak", (await post("/checkout",{email:"a@b.com"})).status===400);
ok("checkout e-mel tak sah ditolak", (await post("/checkout",{name:"Ali",email:"x"})).status===400);
const A = await buy("a@b.com","Ali Baba");
ok("checkout beri checkout_url, order_id dan claim 64-hex", !!A.checkout_url && /^[0-9a-f-]{36}$/.test(A.order_id) && /^[0-9a-f]{64}$/.test(A.claim));
ok("nama dihantar ke CHIP (client.full_name)", lastClient.full_name==="Ali Baba" && lastClient.email==="a@b.com");
ok("claim TIDAK disimpan sebagai teks biasa", !JSON.stringify(db.prepare("SELECT * FROM orders").all()).includes(A.claim));
ok("harga dari server", db.prepare("SELECT amount_sen FROM orders").get().amount_sen===4900);

// sebelum bayar
let r = await post("/order/status",{id:A.order_id,claim:A.claim}); ok("status pending sebelum bayar", (await r.json()).status==="pending");
r = await post("/download",{id:A.order_id,claim:A.claim}); ok("muat turun sebelum bayar ditolak (403)", r.status===403);

// webhook tak sah
const evt = JSON.stringify({id:"pur-1"});
ok("webhook tanpa tandatangan -> 401", (await post("/webhook/chip",evt)).status===401);
ok("webhook tandatangan palsu -> 401", (await post("/webhook/chip",evt,{"X-Signature":Buffer.from("palsu").toString("base64")})).status===401);
ok("webhook body diubah -> 401", (await post("/webhook/chip",evt+" ",{"X-Signature":sign(evt)})).status===401);
chip["pur-1"].status="paid"; chip["pur-1"].purchase.total=100;
await post("/webhook/chip",evt,{"X-Signature":sign(evt)});
ok("jumlah tak sepadan -> kekal pending", db.prepare("SELECT status FROM orders WHERE id=?").get(A.order_id).status==="pending");
chip["pur-1"].purchase.total=4900; chip["pur-1"].status="created";
await post("/webhook/chip",evt,{"X-Signature":sign(evt)});
ok("CHIP bukan paid -> kekal pending", db.prepare("SELECT status FROM orders WHERE id=?").get(A.order_id).status==="pending");

// bayar
r = await pay(A.order_id,"pur-1"); ok("webhook sah -> 200", r.status===200);
const before = db.prepare("SELECT paid_at,expires_at FROM orders WHERE id=?").get(A.order_id);
await pay(A.order_id,"pur-1");
const after = db.prepare("SELECT paid_at,expires_at FROM orders WHERE id=?").get(A.order_id);
ok("webhook duplikat selamat (tiada perubahan)", before.paid_at===after.paid_at && before.expires_at===after.expires_at);

// AKSES — blocker Konah GPT
const B = await buy("b@b.com","Siti"); await pay(B.order_id,"pur-2");
const ID = A.order_id;
ok("ID order sahaja (tiada claim) -> 404", (await post("/order/status",{id:ID})).status===404);
ok("GET /order/:id lama sudah tiada (404)", (await get("/order/"+ID)).status===404);
ok("GET /download/:token lama sudah tiada (404)", (await get("/download/"+"a".repeat(64))).status===404);
ok("claim salah -> 404", (await post("/order/status",{id:ID,claim:"0".repeat(64)})).status===404);
ok("claim order lain (B) pada order A -> 404", (await post("/order/status",{id:ID,claim:B.claim})).status===404);
ok("download dengan claim order lain -> 404", (await post("/download",{id:ID,claim:B.claim})).status===404);
ok("download tanpa claim -> 404", (await post("/download",{id:ID})).status===404);
ok("order tidak wujud sama respons seperti claim salah", (await post("/order/status",{id:crypto.randomUUID(),claim:A.claim})).status===404);
ok("body bukan JSON -> 404", (await post("/download","bukan json")).status===404);
const st = await (await post("/order/status",{id:ID,claim:A.claim})).json();
ok("pemilik sah: status paid + bonus_url, tiada URL muat turun", st.status==="paid" && st.bonus_url.startsWith("https://") && st.downloads_left===5 && !("download_url" in st));
r = await post("/download",{id:ID,claim:A.claim});
ok("pemilik sah: muat turun PDF", r.status===200 && r.headers.get("content-type")==="application/pdf" && r.headers.get("access-control-allow-origin")==="https://multirich.my");
for (let i=0;i<4;i++) await post("/download",{id:ID,claim:A.claim});
ok("muat turun ke-6 melebihi had -> 403", (await post("/download",{id:ID,claim:A.claim})).status===403);
db.exec(`UPDATE orders SET download_count=0 WHERE id='${ID}'`);
db.exec(`UPDATE orders SET revoked=1 WHERE id='${ID}'`);
ok("revoked: status = revoked", (await (await post("/order/status",{id:ID,claim:A.claim})).json()).status==="revoked");
ok("revoked: download -> 403", (await post("/download",{id:ID,claim:A.claim})).status===403);
db.exec(`UPDATE orders SET revoked=0, expires_at=1 WHERE id='${ID}'`);
ok("tamat: status = expired (tiada pautan ditawarkan)", (await (await post("/order/status",{id:ID,claim:A.claim})).json()).status==="expired");
ok("tamat: download -> 403", (await post("/download",{id:ID,claim:A.claim})).status===403);
ok("order B masih berfungsi (tidak terjejas)", (await post("/download",{id:B.order_id,claim:B.claim})).status===200);

console.log(`\nJumlah: ${pass} lulus, ${fail} gagal`); process.exit(fail?1:0);
