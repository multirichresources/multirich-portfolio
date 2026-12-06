# Operasi: Ebook Cookie Traffic (CHIP + Cloudflare)

Tiada rahsia dalam fail ini. Rahsia hanya dalam secret Cloudflare.

## Komponen
- Halaman statik (GitHub Pages): `/panduan-cookie-traffic/` dan `/panduan-cookie-traffic/terima-kasih/`
- Worker `cookie-ebook-api` (folder `worker/`), D1 `cookie-ebook-orders`, R2 peribadi `cookie-ebook-files`
- Pembayaran: CHIP Collect (mod `test` sehingga diluluskan)

## Model akses (selepas pembaikan keselamatan)
- ID order **bukan** bukti pemilikan. Ia hanya ada dalam URL redirect CHIP.
- Semasa checkout, Worker jana `claim` rawak (256-bit). Hanya **hash SHA-256** disimpan di D1. `claim` dihantar sekali ke pelayar pembeli dan disimpan dalam `localStorage`, **tidak pernah dalam URL**.
- Simpanan ikut order: kunci `cookie_ebook_order:<order_id>` (satu kunci setiap order, jadi checkout kedua tidak menimpa order pertama). Logik dalam `panduan-cookie-traffic/checkout-flow.js`.
- Checkout berhenti jika simpanan gagal: (1) sebelum memanggil `/checkout`, simpanan diuji tulis dan baca (jika gagal, tiada pembayaran dicipta); (2) selepas order dicipta, claim disimpan dan dibaca semula sebelum redirect ke CHIP (jika gagal, tiada redirect dan mesej ralat dipaparkan; order `pending` yang tinggal tidak boleh dibayar tanpa melalui CHIP dan tiada akses diberi).
- `POST /order/status` dan `POST /download` memerlukan `id` + `claim`. Claim salah, tiada, atau milik order lain memberi 404 yang sama (order tidak boleh diteka).
- PDF dihantar terus oleh Worker (tiada pautan awam). Had 5 muat turun dan 30 hari selepas bayaran. Boleh dibatalkan (`revoked=1`).
- Batasan: halaman terima kasih hanya berfungsi pada pelayar yang sama dengan pembelian. Jika pembeli hilang akses, penjual boleh semak order dan putuskan pengeluaran semula (lihat bawah). Penghantaran e-mel automatik di luar skop Issue #2 dan memerlukan kelulusan berasingan.

## Halaman jualan
- `/panduan-cookie-traffic/` ialah halaman jualan penuh. Harga dipaparkan daripada `GET /config` (sama dengan yang dicaj), jadi tukar harga hanya di `wrangler.toml` melalui PR.
- Halaman kekal `noindex` sehingga Abang Mate lulus jualan sebenar. Untuk dibuka: buang meta robots, tambah dalam `sitemap.xml`.

## Skema D1
Lihat `worker/schema.sql`. Migrasi yang telah dijalankan pada pangkalan data semasa (tambahan sahaja, serasi ke belakang):
```sql
ALTER TABLE orders ADD COLUMN claim_hash TEXT;
ALTER TABLE orders ADD COLUMN full_name TEXT;
```
Secret `TOKEN_SECRET` tidak lagi digunakan dan boleh dipadam.

## Pembolehubah dan secret
- Text (dalam `worker/wrangler.toml`): `ALLOWED_ORIGIN`, `PRICE_SEN` (harga dicaj), `REGULAR_PRICE_SEN` (harga biasa, rujukan paparan), `PDF_KEY`, `CHIP_MODE`
- Secret (dashboard sahaja): `CHIP_SECRET_KEY`, `CHIP_BRAND_ID`, `BONUS_COPY_URL` (pilihan; pautan `/copy` templat bonus Google Sheets. Tidak ada = butang bonus tidak dipaparkan. Pautan lama masih ada dalam sejarah Git; untuk menutup sepenuhnya, jana salinan templat baharu dan matikan perkongsian templat lama.)

## Deploy
1. PR dikaji, kemudian **merge dengan kelulusan Abang Mate**.
2. Cloudflare Workers Builds (root `worker`, branch `main`) deploy Worker secara automatik. GitHub Pages terbitkan halaman statik dalam kira-kira 1–2 minit.
3. Semak `GET /health`, kemudian satu bayaran ujian penuh dalam mod test.

## Rollback
- Worker: dashboard → Worker → **Deployments** → pilih versi terdahulu → **Rollback**. Atau `git revert` commit di `main`, Cloudflare deploy semula.
- Halaman: `git revert` commit di `main`.
- D1: perubahan skema bersifat tambahan, tiada rollback diperlukan.
- Jika perlu hentikan jualan segera: set `PRICE_SEN` kepada nilai tidak sah atau nyahaktifkan Worker. `/checkout` akan gagal dengan selamat.

## Tindakan operasi biasa
- Batalkan akses satu order: `UPDATE orders SET revoked=1 WHERE id='<order-id>';`
- Lanjutkan had/tempoh: `UPDATE orders SET max_downloads=10, expires_at=<unix> WHERE id='<order-id>';`
- Tukar fail PDF: upload ke R2 dengan nama baharu, kemudian kemas kini `PDF_KEY` dalam `wrangler.toml` melalui PR.
- Tukar ke mod live: hanya selepas QA lengkap dan **kelulusan Abang Mate**. Masukkan kunci live ke secret, tukar `CHIP_MODE`, dan jalankan satu bayaran sebenar kecil untuk pengesahan.

## Privasi
- Data disimpan: e-mel, nama, jumlah, status bayaran, masa, kiraan muat turun. Tiada nombor kad (diuruskan CHIP).
- Gunakan data hanya untuk menyampaikan produk dan sokongan pesanan. Jangan eksport atau kongsi tanpa persetujuan pembeli.
- Hash `claim` tidak boleh dipulihkan kepada claim asal. Kunci CHIP jangan ditampal dalam chat, Git atau log.

## Ujian
- `node --experimental-sqlite worker/test/worker.test.mjs` (Worker: simulasi lokal, CHIP tiruan, 32 ujian)
- `node worker/test/checkout-flow.test.mjs` (logik checkout pelayar dengan storan tiruan, 14 ujian)
