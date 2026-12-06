// Logik checkout sisi pelayar: simpanan claim mengikut order ID dan berhenti jika simpanan gagal.
// Boleh diuji di Node (lihat worker/test/checkout-flow.test.mjs).
(function (root) {
  var PREFIX = "cookie_ebook_order:";
  var CLAIM = /^[0-9a-f]{64}$/;

  function key(id) { return PREFIX + id; }

  // Pastikan simpanan benar-benar boleh tulis dan baca sebelum sebarang pembayaran dicipta.
  function probe(st) {
    try {
      var k = "cookie_ebook_probe";
      st.setItem(k, "1");
      var ok = st.getItem(k) === "1";
      st.removeItem(k);
      return ok;
    } catch (e) { return false; }
  }

  // Simpan claim bagi satu order sahaja (tidak menimpa order lain) dan sahkan ia boleh dibaca semula.
  function save(st, id, claim) {
    try {
      st.setItem(key(id), JSON.stringify({ claim: claim }));
      var v = JSON.parse(st.getItem(key(id)) || "null");
      return !!v && v.claim === claim;
    } catch (e) { return false; }
  }

  function load(st, id) {
    try {
      var v = JSON.parse(st.getItem(key(id)) || "null");
      return v && CLAIM.test(v.claim) ? v.claim : null;
    } catch (e) { return null; }
  }

  // o: { api, storage, fetch, redirect, name, email }
  // Pulang Promise<{ok:boolean, error?:string}>. redirect() dipanggil hanya jika claim berjaya disimpan.
  function startCheckout(o) {
    if (!o.storage || !probe(o.storage)) return Promise.resolve({ ok: false, error: "storage" }); // tiada pembayaran dicipta
    return o.fetch(o.api + "/checkout", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: o.name, email: o.email })
    }).then(function (r) { return r.json(); }).then(function (d) {
      if (!(d && d.checkout_url && d.order_id && d.claim)) return { ok: false, error: (d && d.error) || "unavailable" };
      if (!save(o.storage, d.order_id, d.claim)) return { ok: false, error: "storage" }; // jangan redirect ke CHIP
      o.redirect(d.checkout_url);
      return { ok: true };
    }).catch(function () { return { ok: false, error: "network" }; });
  }

  var api = { key: key, probe: probe, save: save, load: load, startCheckout: startCheckout };
  root.CookieCheckout = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})(typeof window !== "undefined" ? window : globalThis);
