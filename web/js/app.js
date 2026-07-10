(function () {
  const CATEGORIES = ["Alimentation", "Boisson", "Hygiène & beauté", "Vêtements", "Électronique", "Maison", "Autre"];
  let catalog = {}; // barcode -> item
  let settings = { currency: "MRU" };
  let currentResult = null;
  let pollTimer = null;
  let started = false;

  const $ = (sel) => document.querySelector(sel);
  const scanInput = $("#scanInput");
  const resultZone = $("#resultZone");
  const toastEl = $("#toast");

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    setTimeout(() => toastEl.classList.remove("show"), 2200);
  }
  window.toast = toast;

  function isAdmin() {
    return window.Auth && window.Auth.isAdmin();
  }

  function todayISO() { return new Date().toISOString().slice(0, 10); }
  function daysUntil(dateStr) {
    if (!dateStr) return null;
    const d = new Date(dateStr + "T00:00:00");
    const now = new Date(todayISO() + "T00:00:00");
    return Math.round((d - now) / 86400000);
  }

  // ---------- Stockage local (IndexedDB) ----------
  async function loadAll() {
    const c = await window.localDB.get("catalog");
    catalog = (c && c.value) || {};
    const s = await window.localDB.get("settings");
    if (s && s.value) settings = s.value;
  }
  async function persistCatalog() {
    await window.localDB.set("catalog", catalog);
  }
  async function persistSettings() {
    await window.localDB.set("settings", settings);
  }

  // ---------- Barcode generation (EAN-13, GS1 "restricted circulation" range 20-29) ----------
  function eanChecksum(digits12) {
    let sum = 0;
    for (let i = 0; i < 12; i++) {
      const d = parseInt(digits12[i], 10);
      sum += (i % 2 === 0) ? d : d * 3;
    }
    const mod = sum % 10;
    return mod === 0 ? 0 : 10 - mod;
  }
  function generateBarcode() {
    let code;
    do {
      let base = "20";
      for (let i = 0; i < 10; i++) base += Math.floor(Math.random() * 10);
      code = base + eanChecksum(base);
    } while (catalog[code]);
    return code;
  }

  function renderBarcodeSVG(svgEl, value) {
    try {
      JsBarcode(svgEl, value, { format: "EAN13", width: 2, height: 56, fontSize: 13, margin: 6, background: "#ffffff", lineColor: "#1B1F24" });
    } catch (e) {
      try {
        JsBarcode(svgEl, value, { format: "CODE128", width: 2, height: 56, fontSize: 13, margin: 6, background: "#ffffff", lineColor: "#1B1F24" });
      } catch (e2) { /* échec de rendu ignoré */ }
    }
  }

  // ---------- Status helpers ----------
  function stockStatus(item) {
    if (item.qty <= 0) return { level: "bad", label: "Rupture" };
    if (item.qty <= item.lowStockThreshold) return { level: "warn", label: "Stock bas" };
    return { level: "ok", label: "En stock" };
  }
  function expiryStatus(item) {
    if (!item.expiry) return null;
    const d = daysUntil(item.expiry);
    if (d < 0) return { level: "bad", label: "Périmé" };
    if (d <= 30) return { level: "warn", label: d + " j restants" };
    return { level: "ok", label: "OK" };
  }

  // ---------- Tabs ----------
  const ADMIN_ONLY_VIEWS = ["comptes"];
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", async () => {
      if (ADMIN_ONLY_VIEWS.includes(btn.dataset.view) && !isAdmin()) return;
      if (typeof stopCamera === "function") stopCamera();
      document.querySelectorAll(".tab-btn").forEach((b) => b.classList.remove("active"));
      document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
      btn.classList.add("active");
      $("#view-" + btn.dataset.view).classList.add("active");
      stopPolling();
      if (btn.dataset.view === "inventaire") {
        renderInventory();
        startPolling();
      } else if (btn.dataset.view === "facturation") {
        await loadAll();
        renderCart();
        await renderTodaySales();
        $("#invoiceInput").focus();
      } else if (btn.dataset.view === "comptes") {
        if (window.AppAuthUI) window.AppAuthUI.renderUsersTable();
      } else {
        scanInput.focus();
      }
    });
  });

  function startPolling() {
    stopPolling();
    pollTimer = setInterval(async () => {
      await loadAll();
      renderInventory();
    }, 6000);
  }
  function stopPolling() { if (pollTimer) clearInterval(pollTimer); pollTimer = null; }

  // ---------- Scanner flow ----------
  scanInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      handleScan(scanInput.value.trim());
    }
  });

  $("#btnClearScan").addEventListener("click", () => {
    scanInput.value = "";
    resultZone.innerHTML = "";
    currentResult = null;
    scanInput.focus();
  });

  $("#btnNewNoBarcode").addEventListener("click", () => {
    if (!isAdmin()) return;
    const code = generateBarcode();
    showCreateForm(code, true);
  });

  // ---------- Camera scanning ----------
  let activeStream = null;
  let bdInterval = null;
  let quaggaRunning = false;
  const cameraPanel = $("#cameraPanel");
  const cameraPrime = $("#cameraPrime");
  const cameraLive = $("#cameraLive");
  const cameraVideo = $("#cameraVideo");
  const quaggaTarget = $("#quaggaTarget");
  const cameraStatus = $("#cameraStatus");

  let scanTargetMode = "lookup"; // "lookup" (onglet Scanner) ou "invoice" (onglet Facturation)

  $("#btnCameraScan").addEventListener("click", () => { scanTargetMode = "lookup"; showCameraPrime(); });
  $("#btnInvoiceCamera").addEventListener("click", () => { scanTargetMode = "invoice"; showCameraPrime(); });
  $("#btnAllowCamera").addEventListener("click", () => {
    cameraPrime.style.display = "none";
    cameraLive.style.display = "flex";
    openCamera();
  });
  $("#btnCancelCamera").addEventListener("click", stopCamera);
  $("#btnCloseCamera").addEventListener("click", stopCamera);

  function showCameraPrime() {
    cameraPanel.classList.add("open");
    cameraPrime.style.display = "flex";
    cameraLive.style.display = "none";
  }

  function stopCamera() {
    if (bdInterval) { clearInterval(bdInterval); bdInterval = null; }
    if (activeStream) { activeStream.getTracks().forEach((t) => t.stop()); activeStream = null; }
    if (quaggaRunning && window.Quagga) { try { Quagga.stop(); } catch (e) {} quaggaRunning = false; }
    cameraVideo.srcObject = null;
    cameraPanel.classList.remove("open");
  }

  async function openCamera() {
    cameraPanel.classList.add("open");
    cameraStatus.textContent = "Ouverture de la caméra...";
    cameraVideo.style.display = "";
    quaggaTarget.style.display = "none";
    quaggaTarget.innerHTML = "";

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      cameraStatus.textContent = "Ce navigateur ne permet pas d'accéder à la caméra ici. Utilise la saisie manuelle ou une douchette.";
      return;
    }

    if ("BarcodeDetector" in window) {
      try {
        let formats = ["ean_13", "ean_8", "code_128", "upc_a", "upc_e"];
        try {
          const supported = await BarcodeDetector.getSupportedFormats();
          const f = formats.filter((x) => supported.includes(x));
          if (f.length) formats = f;
        } catch (e) { /* on garde la liste par défaut */ }
        const detector = new BarcodeDetector({ formats });
        activeStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
        cameraVideo.srcObject = activeStream;
        await cameraVideo.play();
        cameraStatus.textContent = "Vise le code-barres dans le cadre.";
        bdInterval = setInterval(async () => {
          try {
            const codes = await detector.detect(cameraVideo);
            if (codes && codes.length) {
              const value = codes[0].rawValue;
              stopCamera();
              await dispatchScannedCode(value);
            }
          } catch (e) { /* erreur de détection transitoire, ignorée */ }
        }, 350);
      } catch (err) {
        handleCameraError(err);
      }
    } else {
      cameraStatus.textContent = "Chargement du scanner...";
      try {
        await loadQuaggaIfNeeded();
        cameraVideo.style.display = "none";
        quaggaTarget.style.display = "block";
        Quagga.init({
          inputStream: { name: "Live", type: "LiveStream", target: quaggaTarget, constraints: { facingMode: "environment" } },
          decoder: { readers: ["ean_reader", "ean_8_reader", "code_128_reader", "upc_reader", "upc_e_reader"] },
          locate: true
        }, function (err) {
          if (err) { handleCameraError(err); return; }
          Quagga.start();
          quaggaRunning = true;
          cameraStatus.textContent = "Vise le code-barres dans le cadre.";
        });
        Quagga.offDetected && Quagga.offDetected();
        Quagga.onDetected(async function (result) {
          const value = result.codeResult.code;
          stopCamera();
          await dispatchScannedCode(value);
        });
      } catch (err) {
        handleCameraError(err);
      }
    }
  }

  function handleCameraError(err) {
    console.error(err);
    let msg = "Impossible d'accéder à la caméra.";
    if (err && err.name === "NotAllowedError") msg = "Accès à la caméra refusé — autorise-la dans les réglages, ou saisis le code manuellement.";
    else if (err && err.name === "NotFoundError") msg = "Aucune caméra détectée sur cet appareil.";
    cameraStatus.textContent = msg;
  }

  function loadQuaggaIfNeeded() {
    return new Promise((resolve, reject) => {
      if (window.Quagga) { resolve(); return; }
      const s = document.createElement("script");
      s.src = "js/vendor/quagga.min.js";
      s.onload = () => resolve();
      s.onerror = () => reject(new Error("Échec du chargement du scanner"));
      document.head.appendChild(s);
    });
  }

  async function dispatchScannedCode(value) {
    if (scanTargetMode === "invoice") {
      $("#invoiceInput").value = "";
      await addToCartByCode(value);
    } else {
      scanInput.value = "";
      await handleScan(value);
    }
  }

  async function handleScan(code) {
    if (!code) return;
    await loadAll();
    const item = catalog[code];
    if (item) {
      showItemCard(item);
    } else {
      showNotFound(code);
    }
    scanInput.value = "";
  }

  function showNotFound(code) {
    const admin = isAdmin();
    resultZone.innerHTML = `
      <div class="result-card">
        <div class="not-found">
          Aucun article trouvé pour le code <b>${escapeHTML(code)}</b>.
        </div>
        ${admin ? `<div class="scan-actions">
          <button class="btn primary" id="btnCreateFromCode">Créer un article avec ce code</button>
        </div>` : `<div class="not-found" style="padding-top:0;font-size:12px;">Demande à un administrateur de créer cet article.</div>`}
      </div>`;
    if (admin) $("#btnCreateFromCode").addEventListener("click", () => showCreateForm(code, false));
  }

  function showItemCard(item) {
    currentResult = item;
    const stock = stockStatus(item);
    const exp = expiryStatus(item);
    const admin = isAdmin();
    resultZone.innerHTML = `
      <div class="result-card">
        <div class="result-top">
          <div>
            <p class="result-cat">${escapeHTML(item.category)}</p>
            <h2 class="result-name">${escapeHTML(item.name)}</h2>
            <div class="badges">
              <span class="badge ${stock.level}">${stock.label} · ${item.qty} u.</span>
              ${exp ? `<span class="badge ${exp.level}">${exp.label}</span>` : ""}
              ${item.generated ? `<span class="badge warn">Code interne</span>` : ""}
            </div>
          </div>
          <svg class="barcode-render" id="cardBarcode"></svg>
        </div>
        <div class="stat-line">
          <div class="price-tag">${formatPrice(item.price)}</div>
          ${admin ? `
          <div class="stock-adjust">
            <button class="btn small" data-delta="-1">−</button>
            <input id="qtyDisplay" type="number" value="${item.qty}">
            <button class="btn small" data-delta="1">+</button>
          </div>
          <button class="btn ghost small" id="btnApplyQty">Valider quantité</button>` : ``}
        </div>
        ${admin ? `
        <div class="scan-actions" style="justify-content:flex-start;margin-top:16px;">
          <button class="btn ghost" id="btnEditItem">Modifier la fiche</button>
          <button class="btn ghost" id="btnPrintLabel">Imprimer l'étiquette</button>
          <button class="btn red" id="btnDeleteItem">Supprimer</button>
        </div>` : ``}
      </div>`;
    renderBarcodeSVG($("#cardBarcode"), item.barcode);

    if (!admin) return;

    resultZone.querySelectorAll("[data-delta]").forEach((b) => {
      b.addEventListener("click", () => {
        const q = $("#qtyDisplay");
        q.value = Math.max(0, parseInt(q.value || "0", 10) + parseInt(b.dataset.delta, 10));
      });
    });
    $("#btnApplyQty").addEventListener("click", async () => {
      const newQty = Math.max(0, parseInt($("#qtyDisplay").value || "0", 10));
      item.qty = newQty;
      item.updatedAt = Date.now();
      catalog[item.barcode] = item;
      await persistCatalog();
      toast("Stock mis à jour : " + newQty + " unité(s)");
      showItemCard(item);
    });
    $("#btnEditItem").addEventListener("click", () => showEditForm(item));
    $("#btnPrintLabel").addEventListener("click", () => printLabel(item));
    $("#btnDeleteItem").addEventListener("click", async () => {
      if (!confirm("Supprimer définitivement « " + item.name + " » ?")) return;
      delete catalog[item.barcode];
      await persistCatalog();
      resultZone.innerHTML = "";
      toast("Article supprimé");
    });
  }

  function formatPrice(p) {
    return (Number(p) || 0).toLocaleString("fr-FR") + " " + settings.currency;
  }

  function categoryOptions(selected) {
    return CATEGORIES.map((c) => `<option value="${c}" ${c === selected ? "selected" : ""}>${c}</option>`).join("");
  }

  function showCreateForm(barcode, generated) {
    if (!isAdmin()) return;
    resultZone.innerHTML = `
      <div class="result-card">
        <div class="result-top">
          <h2 class="result-name">Nouvel article</h2>
          <svg class="barcode-render" id="newBarcode"></svg>
        </div>
        <div class="form-grid">
          <div class="field full"><label>Code-barres</label><input id="f_barcode" value="${escapeHTML(barcode)}" ${generated ? "readonly" : ""}></div>
          <div class="field full"><label>Nom de l'article</label><input id="f_name" placeholder="Ex. Lait 1L"></div>
          <div class="field"><label>Catégorie</label><select id="f_cat">${categoryOptions()}</select></div>
          <div class="field"><label>Prix (${settings.currency})</label><input id="f_price" type="number" min="0" step="0.01" placeholder="0"></div>
          <div class="field"><label>Quantité en stock</label><input id="f_qty" type="number" min="0" value="0"></div>
          <div class="field"><label>Seuil de stock bas</label><input id="f_low" type="number" min="0" value="5"></div>
          <div class="field"><label>Date de péremption (optionnel)</label><input id="f_expiry" type="date"></div>
        </div>
        <div class="scan-actions" style="justify-content:flex-start;margin-top:16px;">
          <button class="btn primary" id="btnSaveNew">Enregistrer l'article</button>
          <button class="btn ghost" id="btnCancelNew">Annuler</button>
        </div>
      </div>`;
    renderBarcodeSVG($("#newBarcode"), barcode);
    $("#f_name").focus();

    $("#btnCancelNew").addEventListener("click", () => { resultZone.innerHTML = ""; scanInput.focus(); });
    $("#btnSaveNew").addEventListener("click", async () => {
      const name = $("#f_name").value.trim();
      if (!name) { toast("Donne un nom à l'article"); return; }
      const bc = $("#f_barcode").value.trim();
      if (!bc) { toast("Le code-barres est requis"); return; }
      const item = {
        barcode: bc,
        name,
        category: $("#f_cat").value,
        price: parseFloat($("#f_price").value) || 0,
        qty: parseInt($("#f_qty").value, 10) || 0,
        lowStockThreshold: parseInt($("#f_low").value, 10) || 0,
        expiry: $("#f_expiry").value || null,
        generated: !!generated,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      await loadAll();
      catalog[bc] = item;
      await persistCatalog();
      toast("Article créé");
      showItemCard(item);
    });
  }

  function showEditForm(item) {
    if (!isAdmin()) return;
    resultZone.innerHTML = `
      <div class="result-card">
        <div class="result-top">
          <h2 class="result-name">Modifier l'article</h2>
          <svg class="barcode-render" id="editBarcode"></svg>
        </div>
        <div class="form-grid">
          <div class="field full"><label>Code-barres</label><input value="${escapeHTML(item.barcode)}" readonly></div>
          <div class="field full"><label>Nom de l'article</label><input id="f_name" value="${escapeHTML(item.name)}"></div>
          <div class="field"><label>Catégorie</label><select id="f_cat">${categoryOptions(item.category)}</select></div>
          <div class="field"><label>Prix (${settings.currency})</label><input id="f_price" type="number" min="0" step="0.01" value="${item.price}"></div>
          <div class="field"><label>Quantité en stock</label><input id="f_qty" type="number" min="0" value="${item.qty}"></div>
          <div class="field"><label>Seuil de stock bas</label><input id="f_low" type="number" min="0" value="${item.lowStockThreshold}"></div>
          <div class="field"><label>Date de péremption</label><input id="f_expiry" type="date" value="${item.expiry || ""}"></div>
        </div>
        <div class="scan-actions" style="justify-content:flex-start;margin-top:16px;">
          <button class="btn primary" id="btnSaveEdit">Enregistrer les modifications</button>
          <button class="btn ghost" id="btnCancelEdit">Annuler</button>
        </div>
      </div>`;
    renderBarcodeSVG($("#editBarcode"), item.barcode);

    $("#btnCancelEdit").addEventListener("click", () => showItemCard(item));
    $("#btnSaveEdit").addEventListener("click", async () => {
      item.name = $("#f_name").value.trim() || item.name;
      item.category = $("#f_cat").value;
      item.price = parseFloat($("#f_price").value) || 0;
      item.qty = parseInt($("#f_qty").value, 10) || 0;
      item.lowStockThreshold = parseInt($("#f_low").value, 10) || 0;
      item.expiry = $("#f_expiry").value || null;
      item.updatedAt = Date.now();
      await loadAll();
      catalog[item.barcode] = item;
      await persistCatalog();
      toast("Fiche mise à jour");
      showItemCard(item);
    });
  }

  function printLabel(item) {
    if (!isAdmin()) return;
    const printEl = $("#printLabel");
    printEl.innerHTML = `
      <div style="font-family:'IBM Plex Mono',monospace;text-align:center;">
        <div style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:14px;margin-bottom:4px;">${escapeHTML(item.name)}</div>
        <svg id="printBarcodeSVG"></svg>
        <div style="font-size:13px;margin-top:2px;">${formatPrice(item.price)}</div>
      </div>`;
    renderBarcodeSVG($("#printBarcodeSVG"), item.barcode);
    setTimeout(() => window.print(), 150);
  }

  function printReceipt(sale) {
    const rowsHtml = sale.items.map((it) => `
      <tr>
        <td style="text-align:left;padding:2px 4px 2px 0;">${escapeHTML(it.name)}</td>
        <td style="text-align:center;padding:2px 4px;">${escapeHTML(it.barcode)}</td>
        <td style="text-align:center;padding:2px 4px;">${it.qty}</td>
        <td style="text-align:right;padding:2px 4px;">${formatPrice(it.unitPrice)}</td>
        <td style="text-align:right;padding:2px 0 2px 4px;">${formatPrice(it.lineTotal)}</td>
      </tr>`).join("");

    const printEl = $("#printLabel");
    printEl.innerHTML = `
      <div style="font-family:'IBM Plex Mono',monospace;width:280px;color:#000;">
        <div style="text-align:center;margin-bottom:8px;">
          <div style="font-family:'Space Grotesk',sans-serif;font-weight:700;font-size:16px;letter-spacing:.03em;">TITANATURE</div>
          <div style="font-size:11px;">Ticket de caisse</div>
          <div style="font-size:11px;">${new Date(sale.timestamp).toLocaleString("fr-FR")}</div>
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:11px;">
          <thead>
            <tr style="border-bottom:1px solid #000;">
              <th style="text-align:left;padding:2px 4px 4px 0;">Article</th>
              <th style="padding:2px 4px 4px;">Code</th>
              <th style="padding:2px 4px 4px;">Qté</th>
              <th style="text-align:right;padding:2px 4px 4px;">P.U.</th>
              <th style="text-align:right;padding:2px 0 4px 4px;">Total</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
        <div style="border-top:1px solid #000;margin-top:6px;padding-top:6px;display:flex;justify-content:space-between;font-weight:700;font-size:13px;">
          <span>TOTAL</span><span>${formatPrice(sale.total)}</span>
        </div>
        <div style="text-align:center;font-size:10px;margin-top:12px;">À bientôt</div>
      </div>`;
    setTimeout(() => window.print(), 150);
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // ---------- Facturation (panier de vente) ----------
  let cart = {}; // barcode -> {barcode, name, unitPrice, qty}

  const invoiceInput = $("#invoiceInput");
  invoiceInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      const code = invoiceInput.value.trim();
      invoiceInput.value = "";
      addToCartByCode(code);
    }
  });
  $("#btnClearCart").addEventListener("click", () => { cart = {}; renderCart(); });

  async function addToCartByCode(code) {
    if (!code) return;
    await loadAll();
    const item = catalog[code];
    if (!item) {
      toast("Aucun article trouvé pour le code " + code);
      return;
    }
    if (cart[code]) {
      cart[code].qty += 1;
    } else {
      cart[code] = { barcode: item.barcode, name: item.name, unitPrice: item.price, qty: 1 };
    }
    renderCart();
  }

  function renderCart() {
    const rows = Object.values(cart);
    if (rows.length === 0) {
      $("#cartTableZone").innerHTML = `<div class="empty-state">Panier vide — scanne ou saisis un article pour commencer une vente.</div>`;
      $("#cartTotal").textContent = formatPrice(0);
      return;
    }
    $("#cartTableZone").innerHTML = `
      <table>
        <thead><tr><th>Article</th><th>Prix unit.</th><th>Quantité</th><th>Total</th><th></th></tr></thead>
        <tbody>
          ${rows.map((r) => `
            <tr>
              <td>${escapeHTML(r.name)}</td>
              <td>${formatPrice(r.unitPrice)}</td>
              <td>
                <div class="stock-adjust" style="display:inline-flex;">
                  <button class="btn small" data-cart-delta="-1" data-code="${escapeHTML(r.barcode)}">−</button>
                  <input type="number" min="1" value="${r.qty}" data-code="${escapeHTML(r.barcode)}" class="cart-qty-input" style="width:48px;">
                  <button class="btn small" data-cart-delta="1" data-code="${escapeHTML(r.barcode)}">+</button>
                </div>
              </td>
              <td>${formatPrice(r.unitPrice * r.qty)}</td>
              <td><button class="btn small red" data-remove="${escapeHTML(r.barcode)}">✕</button></td>
            </tr>`).join("")}
        </tbody>
      </table>`;

    const total = rows.reduce((s, r) => s + r.unitPrice * r.qty, 0);
    $("#cartTotal").textContent = formatPrice(total);

    document.querySelectorAll("[data-cart-delta]").forEach((b) => {
      b.addEventListener("click", () => {
        const code = b.dataset.code;
        cart[code].qty = Math.max(1, cart[code].qty + parseInt(b.dataset.cartDelta, 10));
        renderCart();
      });
    });
    document.querySelectorAll(".cart-qty-input").forEach((inp) => {
      inp.addEventListener("change", () => {
        const code = inp.dataset.code;
        cart[code].qty = Math.max(1, parseInt(inp.value, 10) || 1);
        renderCart();
      });
    });
    document.querySelectorAll("[data-remove]").forEach((b) => {
      b.addEventListener("click", () => {
        delete cart[b.dataset.remove];
        renderCart();
      });
    });
  }

  $("#btnValidateSale").addEventListener("click", async () => {
    const rows = Object.values(cart);
    if (rows.length === 0) { toast("Le panier est vide."); return; }
    await loadAll();
    const insufficient = rows.filter((r) => {
      const item = catalog[r.barcode];
      return !item || item.qty < r.qty;
    });
    if (insufficient.length > 0) {
      toast("Stock insuffisant pour : " + insufficient.map((r) => r.name).join(", "));
      return;
    }
    const now = new Date();
    const saleItems = rows.map((r) => ({
      barcode: r.barcode, name: r.name, qty: r.qty, unitPrice: r.unitPrice,
      lineTotal: Math.round(r.unitPrice * r.qty * 100) / 100
    }));
    const total = saleItems.reduce((s, i) => s + i.lineTotal, 0);
    const sale = {
      id: now.getTime() + "-" + Math.floor(Math.random() * 10000),
      timestamp: now.getTime(),
      dateISO: now.toISOString().slice(0, 10),
      hour: now.getHours(),
      items: saleItems,
      itemCount: saleItems.reduce((s, i) => s + i.qty, 0),
      total,
      cancelled: false,
      soldBy: (window.Auth.currentUser() || {}).username || "?"
    };

    saleItems.forEach((si) => {
      catalog[si.barcode].qty -= si.qty;
      catalog[si.barcode].updatedAt = Date.now();
    });
    await persistCatalog();
    await appendSale(sale);

    cart = {};
    renderCart();
    toast("Vente validée : " + formatPrice(total));
    renderTodaySales();
    printReceipt(sale);
  });

  // ---------- Stockage des ventes (par mois) ----------
  function monthKeyFor(d) { return "sales:" + d.toISOString().slice(0, 7); } // ex. "sales:2026-07"

  async function loadMonthSales(d) {
    const r = await window.localDB.get(monthKeyFor(d));
    return (r && r.value) || [];
  }
  async function saveMonthSales(d, arr) {
    await window.localDB.set(monthKeyFor(d), arr);
  }
  async function appendSale(sale) {
    const d = new Date(sale.timestamp);
    const arr = await loadMonthSales(d);
    arr.push(sale);
    await saveMonthSales(d, arr);
  }
  async function loadAllSales() {
    const r = await window.localDB.list("sales:");
    const keys = (r && r.keys) || [];
    const all = [];
    for (const k of keys) {
      const rv = await window.localDB.get(k);
      if (rv && rv.value) all.push(...rv.value);
    }
    return all;
  }

  async function renderTodaySales() {
    const now = new Date();
    const arr = await loadMonthSales(now);
    const todayStr = now.toISOString().slice(0, 10);
    const todaySales = arr.filter((s) => s.dateISO === todayStr && !s.cancelled);
    const totalToday = todaySales.reduce((s, x) => s + x.total, 0);

    $("#salesTodayStats").innerHTML = `
      <div class="stat-card"><div class="num">${todaySales.length}</div><div class="lbl">Ventes aujourd'hui</div></div>
      <div class="stat-card"><div class="num">${totalToday.toLocaleString("fr-FR")}</div><div class="lbl">Chiffre d'affaires (${settings.currency})</div></div>
    `;

    if (todaySales.length === 0) {
      $("#todaySalesZone").innerHTML = `<div class="empty-state">Aucune vente aujourd'hui pour l'instant.</div>`;
      return;
    }
    const salesById = {};
    todaySales.forEach((s) => salesById[s.id] = s);
    const rows = todaySales.slice().reverse().map((s) => `
      <tr>
        <td>${new Date(s.timestamp).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" })}</td>
        <td>${s.itemCount} art.</td>
        <td>${formatPrice(s.total)}</td>
        <td class="row-actions">
          <button class="btn small ghost" data-print-sale="${s.id}">Ticket</button>
          <button class="btn small ghost" data-cancel-sale="${s.id}">Annuler</button>
        </td>
      </tr>`).join("");
    $("#todaySalesZone").innerHTML = `
      <table>
        <thead><tr><th>Heure</th><th>Articles</th><th>Total</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
    document.querySelectorAll("[data-print-sale]").forEach((b) => {
      b.addEventListener("click", () => {
        const sale = salesById[b.dataset.printSale];
        if (sale) printReceipt(sale);
      });
    });
    document.querySelectorAll("[data-cancel-sale]").forEach((b) => {
      b.addEventListener("click", () => cancelSale(b.dataset.cancelSale));
    });
  }

  async function cancelSale(saleId) {
    if (!confirm("Annuler cette vente et remettre les articles vendus en stock ?")) return;
    const now = new Date();
    const arr = await loadMonthSales(now);
    const sale = arr.find((s) => s.id === saleId);
    if (!sale || sale.cancelled) return;
    sale.cancelled = true;
    await saveMonthSales(now, arr);
    await loadAll();
    sale.items.forEach((si) => {
      if (catalog[si.barcode]) {
        catalog[si.barcode].qty += si.qty;
        catalog[si.barcode].updatedAt = Date.now();
      }
    });
    await persistCatalog();
    toast("Vente annulée, stock remis à jour");
    renderTodaySales();
  }

  // ---------- Inventory view ----------
  const catFilterEl = $("#catFilter");
  catFilterEl.innerHTML = `<option value="all">Toutes catégories</option>` + categoryOptions().replace(/<option value="([^"]+)"( selected)?>/g, '<option value="$1">');
  $("#searchInput").addEventListener("input", renderInventory);
  catFilterEl.addEventListener("change", renderInventory);
  $("#statusFilter").addEventListener("change", renderInventory);
  $("#btnRefresh").addEventListener("click", async () => { await loadAll(); renderInventory(); toast("Inventaire actualisé"); });
  $("#btnExportExcel").addEventListener("click", () => { if (isAdmin()) exportExcel(); });
  $("#btnImportTemplate").addEventListener("click", () => { if (isAdmin()) downloadImportTemplate(); });
  $("#btnImportExcel").addEventListener("click", () => { if (isAdmin()) $("#importFileInput").click(); });
  $("#importFileInput").addEventListener("change", (e) => { if (isAdmin()) handleImportFile(e); else e.target.value = ""; });

  function downloadImportTemplate() {
    if (typeof XLSX === "undefined") { toast("Le module Excel n'a pas pu se charger."); return; }
    const sample = [{
      "Code-barres (laisser vide pour générer)": "",
      "Nom": "Exemple - Savon 100g",
      "Catégorie": "Hygiène & beauté",
      "Prix unitaire": 250,
      "Quantité en stock": 20,
      "Seuil de stock bas": 5,
      "Date de péremption (AAAA-MM-JJ, optionnel)": "2026-12-31"
    }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(sample), "Nouveaux produits");
    XLSX.writeFile(wb, "TITANATURE_modele_import.xlsx");
  }

  function findField(row, keys) {
    const rowKeys = Object.keys(row);
    for (const k of keys) {
      const match = rowKeys.find((rk) => rk.toLowerCase().trim().startsWith(k.toLowerCase()));
      if (match !== undefined && String(row[match]).trim() !== "") return row[match];
    }
    return "";
  }

  async function handleImportFile(e) {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    if (typeof XLSX === "undefined") { toast("Le module Excel n'a pas pu se charger."); return; }
    toast("Lecture du fichier...");
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: "array", cellDates: true });
      const sheetName = wb.SheetNames.find((n) => /nouveau|import|produit/i.test(n)) || wb.SheetNames[0];
      const ws = wb.Sheets[sheetName];
      const rows = XLSX.utils.sheet_to_json(ws, { defval: "" });

      if (rows.length === 0) { toast("Le fichier ne contient aucune ligne exploitable."); return; }

      await loadAll();
      let created = 0, updated = 0, skipped = 0;

      rows.forEach((row) => {
        const name = String(findField(row, ["Nom", "Name", "Article", "Désignation"])).trim();
        if (!name) { skipped++; return; }

        const barcodeRaw = String(findField(row, ["Code-barres", "Code barre", "Barcode", "Code"])).trim();
        const barcode = barcodeRaw || generateBarcode();
        const existing = catalog[barcode];

        const categoryRaw = String(findField(row, ["Catégorie", "Categorie", "Category"])).trim();
        const category = CATEGORIES.includes(categoryRaw) ? categoryRaw : (existing ? existing.category : "Autre");

        const price = parseFloat(findField(row, ["Prix unitaire", "Prix", "Price"])) || (existing ? existing.price : 0);
        const qty = parseInt(findField(row, ["Quantité en stock", "Quantite en stock", "Quantité", "Qty", "Stock"]), 10);
        const low = parseInt(findField(row, ["Seuil de stock bas", "Seuil", "Low stock"]), 10);

        let expiryRaw = findField(row, ["Date de péremption", "Date de peremption", "Expiry", "Péremption"]);
        let expiry = existing ? existing.expiry : null;
        if (expiryRaw) {
          if (expiryRaw instanceof Date && !isNaN(expiryRaw)) {
            expiry = expiryRaw.toISOString().slice(0, 10);
          } else {
            const parsed = new Date(expiryRaw);
            if (!isNaN(parsed)) expiry = parsed.toISOString().slice(0, 10);
          }
        }

        catalog[barcode] = {
          barcode,
          name,
          category,
          price,
          qty: isNaN(qty) ? (existing ? existing.qty : 0) : qty,
          lowStockThreshold: isNaN(low) ? (existing ? existing.lowStockThreshold : 5) : low,
          expiry,
          generated: existing ? existing.generated : !barcodeRaw,
          createdAt: existing ? existing.createdAt : Date.now(),
          updatedAt: Date.now()
        };
        if (existing) updated++; else created++;
      });

      await persistCatalog();
      renderInventory();
      toast(`Import terminé : ${created} créé(s), ${updated} mis à jour${skipped ? ", " + skipped + " ignoré(s) (nom manquant)" : ""}`);
    } catch (err) {
      console.error(err);
      toast("Erreur lors de la lecture du fichier Excel.");
    }
  }

  function buildWorkbook() {
    const items = Object.values(catalog);
    const now = new Date();

    const detailRows = items.map((i) => {
      const stock = stockStatus(i);
      const exp = expiryStatus(i);
      return {
        "Code-barres": i.barcode,
        "Nom": i.name,
        "Catégorie": i.category,
        "Prix unitaire": i.price,
        "Devise": settings.currency,
        "Quantité en stock": i.qty,
        "Seuil de stock bas": i.lowStockThreshold,
        "Valeur du stock": Math.round((Number(i.price) || 0) * (Number(i.qty) || 0) * 100) / 100,
        "Statut du stock": stock.label,
        "Date de péremption": i.expiry || "—",
        "Statut de péremption": exp ? exp.label : "N/A",
        "Code généré automatiquement": i.generated ? "Oui" : "Non",
        "Créé le": i.createdAt ? new Date(i.createdAt).toLocaleString("fr-FR") : "",
        "Dernière mise à jour": i.updatedAt ? new Date(i.updatedAt).toLocaleString("fr-FR") : ""
      };
    }).sort((a, b) => a["Nom"].localeCompare(b["Nom"]));

    const catMap = {};
    items.forEach((i) => {
      if (!catMap[i.category]) catMap[i.category] = { count: 0, value: 0 };
      catMap[i.category].count += 1;
      catMap[i.category].value += (Number(i.price) || 0) * (Number(i.qty) || 0);
    });
    const categoryRows = Object.entries(catMap).map(([cat, v]) => ({
      "Catégorie": cat,
      "Nombre d'articles": v.count,
      "Valeur du stock": Math.round(v.value * 100) / 100
    })).sort((a, b) => b["Valeur du stock"] - a["Valeur du stock"]);

    const totalRefs = items.length;
    const totalValue = items.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
    const lowStockCount = items.filter((i) => i.qty <= i.lowStockThreshold).length;
    const expiredCount = items.filter((i) => i.expiry && daysUntil(i.expiry) < 0).length;
    const soonCount = items.filter((i) => i.expiry && daysUntil(i.expiry) >= 0 && daysUntil(i.expiry) <= 30).length;

    const reportRows = [
      { "Indicateur": "Date et heure d'export", "Valeur": now.toLocaleString("fr-FR") },
      { "Indicateur": "Nombre de références en stock", "Valeur": totalRefs },
      { "Indicateur": `Valeur totale du stock (${settings.currency})`, "Valeur": Math.round(totalValue * 100) / 100 },
      { "Indicateur": "Articles en stock bas ou en rupture", "Valeur": lowStockCount },
      { "Indicateur": "Articles périmés", "Valeur": expiredCount },
      { "Indicateur": "Articles à péremption proche (≤ 30 jours)", "Valeur": soonCount }
    ];

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(reportRows), "Rapport");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(categoryRows), "Par catégorie");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detailRows), "Inventaire détaillé");
    return wb;
  }

  async function buildWorkbookAsync() {
    const wb = buildWorkbook();
    const sales = (await loadAllSales()).filter((s) => !s.cancelled);

    const salesDetailRows = [];
    sales.forEach((s) => {
      s.items.forEach((it) => {
        salesDetailRows.push({
          "Date": s.dateISO,
          "Heure": new Date(s.timestamp).toLocaleTimeString("fr-FR"),
          "Vente ID": s.id,
          "Article": it.name,
          "Code-barres": it.barcode,
          "Quantité vendue": it.qty,
          "Prix unitaire": it.unitPrice,
          "Total ligne": it.lineTotal
        });
      });
    });
    salesDetailRows.sort((a, b) => (a["Date"] + a["Heure"]).localeCompare(b["Date"] + b["Heure"]));

    const byDay = {};
    sales.forEach((s) => {
      if (!byDay[s.dateISO]) byDay[s.dateISO] = { count: 0, qty: 0, total: 0 };
      byDay[s.dateISO].count++;
      byDay[s.dateISO].qty += s.itemCount;
      byDay[s.dateISO].total += s.total;
    });
    const dayRows = Object.entries(byDay).sort((a, b) => a[0].localeCompare(b[0])).map(([d, v]) => ({
      "Date": d, "Nombre de ventes": v.count, "Articles vendus": v.qty, "Chiffre d'affaires": Math.round(v.total * 100) / 100
    }));

    const byMonth = {};
    sales.forEach((s) => {
      const m = s.dateISO.slice(0, 7);
      if (!byMonth[m]) byMonth[m] = { count: 0, qty: 0, total: 0 };
      byMonth[m].count++;
      byMonth[m].qty += s.itemCount;
      byMonth[m].total += s.total;
    });
    const monthRows = Object.entries(byMonth).sort((a, b) => a[0].localeCompare(b[0])).map(([m, v]) => ({
      "Mois": m, "Nombre de ventes": v.count, "Articles vendus": v.qty, "Chiffre d'affaires": Math.round(v.total * 100) / 100
    }));

    const byHour = {};
    for (let h = 0; h < 24; h++) byHour[h] = { count: 0, qty: 0, total: 0 };
    sales.forEach((s) => {
      byHour[s.hour].count++;
      byHour[s.hour].qty += s.itemCount;
      byHour[s.hour].total += s.total;
    });
    const hourRows = Object.entries(byHour).map(([h, v]) => ({
      "Heure": String(h).padStart(2, "0") + "h",
      "Nombre de ventes": v.count, "Articles vendus": v.qty, "Chiffre d'affaires": Math.round(v.total * 100) / 100
    }));

    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(salesDetailRows.length ? salesDetailRows : [{ "Info": "Aucune vente enregistrée" }]), "Ventes - détail");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(dayRows.length ? dayRows : [{ "Info": "Aucune vente enregistrée" }]), "Ventes par jour");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(monthRows.length ? monthRows : [{ "Info": "Aucune vente enregistrée" }]), "Ventes par mois");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(hourRows), "Ventes par heure");

    return wb;
  }

  async function exportExcel() {
    if (typeof XLSX === "undefined") {
      toast("Le module d'export n'a pas pu se charger.");
      return;
    }
    if (Object.keys(catalog).length === 0) {
      toast("Aucun article à exporter pour le moment.");
      return;
    }
    toast("Préparation de l'export...");
    const wb = await buildWorkbookAsync();
    const dateStr = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `TITANATURE_export_${dateStr}.xlsx`);
    toast("Export Excel téléchargé");
  }

  function renderInventory() {
    const items = Object.values(catalog);
    const totalRefs = items.length;
    const totalValue = items.reduce((s, i) => s + (Number(i.price) || 0) * (Number(i.qty) || 0), 0);
    const lowStock = items.filter((i) => i.qty <= i.lowStockThreshold).length;
    const soonOrExpired = items.filter((i) => {
      if (!i.expiry) return false;
      const d = daysUntil(i.expiry);
      return d <= 30;
    }).length;

    $("#statsRow").innerHTML = `
      <div class="stat-card"><div class="num">${totalRefs}</div><div class="lbl">Références</div></div>
      <div class="stat-card"><div class="num">${totalValue.toLocaleString("fr-FR")}</div><div class="lbl">Valeur stock (${settings.currency})</div></div>
      <div class="stat-card ${lowStock > 0 ? "alert" : ""}"><div class="num">${lowStock}</div><div class="lbl">Stock bas / rupture</div></div>
      <div class="stat-card ${soonOrExpired > 0 ? "alert" : ""}"><div class="num">${soonOrExpired}</div><div class="lbl">Péremption ≤ 30j</div></div>
    `;

    const search = $("#searchInput").value.trim().toLowerCase();
    const cat = catFilterEl.value;
    const status = $("#statusFilter").value;

    let filtered = items.filter((i) => {
      if (search && !(i.name.toLowerCase().includes(search) || i.barcode.includes(search))) return false;
      if (cat !== "all" && i.category !== cat) return false;
      if (status === "low" && !(i.qty <= i.lowStockThreshold)) return false;
      if (status === "soon") {
        if (!i.expiry) return false;
        const d = daysUntil(i.expiry);
        if (!(d >= 0 && d <= 30)) return false;
      }
      if (status === "expired") {
        if (!i.expiry) return false;
        if (!(daysUntil(i.expiry) < 0)) return false;
      }
      return true;
    });
    filtered.sort((a, b) => a.name.localeCompare(b.name));

    if (filtered.length === 0) {
      $("#tableZone").innerHTML = `<div class="empty-state">Aucun article à afficher. Ajoute ton premier produit depuis l'onglet Scanner.</div>`;
      return;
    }

    const rows = filtered.map((i) => {
      const stock = stockStatus(i);
      const exp = expiryStatus(i);
      return `<tr>
        <td>${escapeHTML(i.name)}</td>
        <td class="code-cell">${escapeHTML(i.barcode)}</td>
        <td>${escapeHTML(i.category)}</td>
        <td>${formatPrice(i.price)}</td>
        <td><span class="badge ${stock.level}">${i.qty} · ${stock.label}</span></td>
        <td>${exp ? `<span class="badge ${exp.level}">${exp.label}</span>` : "—"}</td>
        <td class="row-actions">
          <button class="btn small ghost" data-open="${escapeHTML(i.barcode)}">Ouvrir</button>
        </td>
      </tr>`;
    }).join("");

    $("#tableZone").innerHTML = `
      <table>
        <thead><tr><th>Nom</th><th>Code</th><th>Catégorie</th><th>Prix</th><th>Stock</th><th>Péremption</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;

    document.querySelectorAll("[data-open]").forEach((b) => {
      b.addEventListener("click", () => {
        const item = catalog[b.dataset.open];
        document.querySelector('.tab-btn[data-view="scanner"]').click();
        showItemCard(item);
      });
    });
  }

  // ---------- Sauvegarde automatique Excel (6x/jour, admin uniquement) ----------
  const BACKUP_SLOTS = [0, 4, 8, 12, 16, 20];
  let backupDirHandle = null;
  let autoBackupTimer = null;

  function currentSlotKey() {
    const now = new Date();
    const hour = now.getHours();
    const slot = BACKUP_SLOTS.slice().reverse().find((h) => hour >= h) ?? 0;
    const dateStr = now.toISOString().slice(0, 10);
    return `${dateStr}_${String(slot).padStart(2, "0")}h`;
  }

  function renderBackupStatus() {
    const el = $("#backupStatus");
    if (!el) return;
    el.textContent = settings.lastAutoBackupMessage || "Aucune sauvegarde automatique effectuée pour l'instant.";
  }

  async function persistBackupInfo(message) {
    settings.lastAutoBackupMessage = message;
    await persistSettings();
    renderBackupStatus();
  }

  async function performAutoBackup() {
    if (typeof XLSX === "undefined") return;
    if (Object.keys(catalog).length === 0) return;
    const wb = await buildWorkbookAsync();
    const now = new Date();
    const stamp = now.toISOString().slice(0, 16).replace("T", "_").replace(":", "h");
    const filename = `TITANATURE_auto_${stamp}.xlsx`;

    if (backupDirHandle) {
      try {
        const fileHandle = await backupDirHandle.getFileHandle(filename, { create: true });
        const writable = await fileHandle.createWritable();
        const wbArray = XLSX.write(wb, { bookType: "xlsx", type: "array" });
        await writable.write(wbArray);
        await writable.close();
        await persistBackupInfo("Dernière sauvegarde : " + now.toLocaleString("fr-FR") + " — écrite dans le dossier choisi.");
        return;
      } catch (e) {
        console.error(e);
      }
    }
    try {
      XLSX.writeFile(wb, `TITANATURE-sauvegardes/${filename}`);
      await persistBackupInfo("Dernière sauvegarde : " + now.toLocaleString("fr-FR") + " — téléchargée dans Téléchargements/TITANATURE-sauvegardes.");
    } catch (e) { console.error(e); }
  }

  async function checkAutoBackup() {
    if (!settings.autoBackupEnabled) return;
    const key = currentSlotKey();
    if (settings.lastAutoBackupSlot !== key) {
      settings.lastAutoBackupSlot = key;
      await performAutoBackup();
    }
  }

  function startAutoBackupWatcher() {
    stopAutoBackupWatcher();
    checkAutoBackup();
    autoBackupTimer = setInterval(checkAutoBackup, 60000);
  }
  function stopAutoBackupWatcher() {
    if (autoBackupTimer) clearInterval(autoBackupTimer);
    autoBackupTimer = null;
  }

  $("#autoBackupToggle").addEventListener("change", async (e) => {
    if (!isAdmin()) { e.target.checked = !!settings.autoBackupEnabled; return; }
    settings.autoBackupEnabled = e.target.checked;
    await persistSettings();
    if (settings.autoBackupEnabled) {
      startAutoBackupWatcher();
      toast("Sauvegarde automatique activée");
    } else {
      stopAutoBackupWatcher();
      toast("Sauvegarde automatique désactivée");
    }
  });

  $("#btnChooseFolder").addEventListener("click", async () => {
    if (!isAdmin()) return;
    if (!window.showDirectoryPicker) {
      toast("Cette fonction nécessite Chrome/Edge (ou l'app Windows) sur ordinateur.");
      return;
    }
    try {
      backupDirHandle = await window.showDirectoryPicker({ id: "titanature-backups", mode: "readwrite" });
      toast("Dossier choisi : les sauvegardes automatiques s'y écriront directement.");
      await persistBackupInfo("Dossier de sauvegarde configuré pour cette session : " + (backupDirHandle.name || "dossier choisi") + ".");
    } catch (e) { /* sélection annulée par l'utilisateur */ }
  });

  function initBackupUI() {
    $("#autoBackupToggle").checked = !!settings.autoBackupEnabled;
    renderBackupStatus();
    if (settings.autoBackupEnabled && isAdmin()) startAutoBackupWatcher();
  }

  // ---------- Init (appelé après connexion, voir ui-auth.js) ----------
  async function initApp() {
    if (started) return;
    started = true;
    await loadAll();
    initBackupUI();
    scanInput.focus();
  }

  window.TitanApp = { init: initApp };
})();
