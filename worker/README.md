# cookie-ebook-api (Cloudflare Worker)

Backend untuk CHIP checkout, webhook dan muat turun PDF. **Tiada rahsia dalam repo ini.**

- Bindings: `DB` (D1 `cookie-ebook-orders`), `FILES` (R2 `cookie-ebook-files`)
- Text vars: `ALLOWED_ORIGIN`, `PRICE_SEN`, `PDF_KEY`, `CHIP_MODE`
- Secrets (dashboard sahaja): `CHIP_SECRET_KEY`, `CHIP_BRAND_ID`, `TOKEN_SECRET`
- Deploy: dashboard → Worker → Edit code → tampal `index.js` → Deploy.

| Route | Fungsi |
|---|---|
| `POST /checkout` `{email}` | cipta order + CHIP purchase, pulang `checkout_url` |
| `POST /webhook/chip` | sahkan `X-Signature`, semak semula ke CHIP, tandakan `paid` (idempotent) |
| `GET /order/:id` | status order; beri `download_url` jika `paid` |
| `GET /download/:token` | semak token/had/tamat, stream PDF dari R2 peribadi |

Nota: folder ini turut diterbitkan oleh GitHub Pages sebagai fail statik (kod sahaja, tiada rahsia).
