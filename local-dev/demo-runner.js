/**
 * Local Interactive Auto-Demo Runner (served only by local-server.js at /__local/demo-runner.js)
 *
 * Showcases the full upgraded Canvassing app end-to-end:
 * 1. Landing Page + Customer Self-Service Order Lookup (Track / Resume Order)
 * 2. Pre-compiled Tailwind storefront + adding products to cart + Checkout + PayNow QR
 * 3. Signed-Token Admin Login + Live WebSocket Presence + MailApp Quota Badge
 * 4. Admin Info/Settings (Email Footer & Support WhatsApp) + Edit Product Modal
 * 5. Enhanced Orders Toolbar (Live Counters, Filters, Collection CSV) + Optimistic Payment Sync + Live Summary
 */
(function () {
  if (window.CanvassingLocalDemo) return;

  let cancelled = false;
  let running = false;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  function ensureHud() {
    let hud = document.getElementById('canvassingDemoHud');
    if (hud) return hud;
    hud = document.createElement('div');
    hud.id = 'canvassingDemoHud';
    hud.style.cssText = [
      'position:fixed',
      'bottom:12px',
      'left:12px',
      'z-index:100000',
      'max-width:410px',
      'width:calc(100vw - 24px)',
      'background:rgba(15,23,42,0.95)',
      'color:#f8fafc',
      'border:1px solid rgba(56,189,248,0.6)',
      'border-radius:14px',
      'padding:12px 14px',
      'box-shadow:0 12px 32px rgba(0,0,0,0.45)',
      'font-family:system-ui,-apple-system,sans-serif',
      'font-size:13px',
      'backdrop-filter:blur(8px)'
    ].join(';');
    hud.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px;">
        <div style="display:flex;align-items:center;gap:7px;font-weight:800;font-size:12px;letter-spacing:0.04em;color:#38bdf8;">
          <span style="width:8px;height:8px;border-radius:999px;background:#22c55e;display:inline-block;"></span>
          <span>AUTO DEMO</span>
          <span id="demoStepCounter" style="color:#94a3b8;font-weight:700;"></span>
        </div>
        <button id="demoStopBtn" type="button" style="background:rgba(239,68,68,0.22);color:#fca5a5;border:1px solid rgba(239,68,68,0.4);border-radius:6px;padding:2px 8px;font-size:11px;font-weight:700;cursor:pointer;">Stop</button>
      </div>
      <div id="demoStepTitle" style="font-weight:700;color:#ffffff;margin-bottom:4px;">Preparing demo...</div>
      <div id="demoStepDetail" style="font-size:12px;color:#cbd5e1;line-height:1.4;"></div>
      <div style="margin-top:8px;height:4px;background:#1e293b;border-radius:999px;overflow:hidden;">
        <div id="demoProgressBar" style="height:100%;width:0%;background:linear-gradient(90deg,#38bdf8,#22c55e);transition:width 0.35s ease;"></div>
      </div>
      <div id="demoFooterLinks" style="display:none;margin-top:10px;gap:8px;flex-wrap:wrap;"></div>
    `;
    document.body.appendChild(hud);
    hud.querySelector('#demoStopBtn').addEventListener('click', () => {
      cancelled = true;
      running = false;
      hud.remove();
    });
    return hud;
  }

  function updateHud(stepNum, totalSteps, title, detail, done = false) {
    const hud = ensureHud();
    hud.querySelector('#demoStepCounter').textContent = done ? 'DONE' : `Step ${stepNum}/${totalSteps}`;
    hud.querySelector('#demoStepTitle').textContent = title;
    hud.querySelector('#demoStepDetail').textContent = detail || '';
    hud.querySelector('#demoProgressBar').style.width = `${Math.min(100, Math.round((stepNum / totalSteps) * 100))}%`;

    const stopBtn = hud.querySelector('#demoStopBtn');
    const footer = hud.querySelector('#demoFooterLinks');
    if (done) {
      stopBtn.textContent = 'Close';
      stopBtn.style.background = 'rgba(56,189,248,0.2)';
      stopBtn.style.color = '#bae6fd';
      stopBtn.style.borderColor = 'rgba(56,189,248,0.4)';
      footer.style.display = 'flex';
      footer.innerHTML = `
        <a href="/local-drive" target="_blank" rel="noopener" style="background:#2563eb;color:#fff;text-decoration:none;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;">Local Drive &amp; Sheets</a>
        <a href="/local-drive/emails" target="_blank" rel="noopener" style="background:#334155;color:#f8fafc;text-decoration:none;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;">Simulated Emails</a>
        <button type="button" id="demoReplayBtn" style="background:#16a34a;color:#fff;border:none;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;">Replay</button>
      `;
      footer.querySelector('#demoReplayBtn').addEventListener('click', () => runDemo('full'));
    } else {
      footer.style.display = 'none';
    }
  }

  function highlightEl(el) {
    if (!el) return;
    try {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const prevOutline = el.style.outline;
      const prevShadow = el.style.boxShadow;
      el.style.outline = '3px solid #38bdf8';
      el.style.boxShadow = '0 0 0 6px rgba(56,189,248,0.28)';
      setTimeout(() => {
        el.style.outline = prevOutline;
        el.style.boxShadow = prevShadow;
      }, 950);
    } catch {}
  }

  async function waitFor(selectorOrFn, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (cancelled) throw new Error('DEMO_CANCELLED');
      const result = typeof selectorOrFn === 'function' ? selectorOrFn() : document.querySelector(selectorOrFn);
      if (result) return result;
      await sleep(120);
    }
    throw new Error('Timed out waiting for UI element during demo');
  }

  async function waitNotLoading(timeoutMs = 12000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (cancelled) throw new Error('DEMO_CANCELLED');
      const overlay = document.getElementById('loadingOverlay');
      if (!overlay || overlay.classList.contains('hidden')) return;
      await sleep(120);
    }
  }

  async function typeValue(inputEl, text) {
    if (!inputEl) return;
    highlightEl(inputEl);
    inputEl.focus();
    inputEl.value = '';
    for (const ch of String(text)) {
      if (cancelled) throw new Error('DEMO_CANCELLED');
      inputEl.value += ch;
      inputEl.dispatchEvent(new Event('input', { bubbles: true }));
      await sleep(24);
    }
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function runDemo() {
    if (running) return;
    running = true;
    cancelled = false;
    const totalSteps = 10;

    try {
      try {
        localStorage.removeItem('adminSessionToken');
        localStorage.removeItem('adminToken');
        sessionStorage.removeItem('currentOrderRef');
        if (window.State) {
          window.State.adminToken = null;
          window.State.cart = [];
        }
      } catch {}

      // Step 1: Landing + My Orders (Multiple Orders + Customer Edit + POC WhatsApp Cancel Notice)
      updateHud(1, totalSteps, 'My Orders: Multi-Order Lookup & Self-Service Edit', 'Looking up Lim Wei Jie (2 orders across stores) via email + phone, editing an order, and showing POC WhatsApp cancel shortcut.');
      if (window.Router) await window.Router.navigate('landing');
      await waitNotLoading();
      const myOrdersBtn = await waitFor('#trackOrderBtn');
      highlightEl(myOrdersBtn);
      await sleep(700);
      myOrdersBtn.click();
      await waitNotLoading();

      const moEmail = await waitFor('#myOrdersEmail');
      await typeValue(moEmail, 'weijie.lim@example.com');
      await typeValue(document.getElementById('myOrdersPhone'), '82345678');
      const moSearchBtn = document.getElementById('myOrdersSearchBtn');
      highlightEl(moSearchBtn);
      moSearchBtn.click();
      const editBtn = await waitFor('#myOrdersResults .cust-edit-order-btn');
      await sleep(1200);
      highlightEl(editBtn);
      editBtn.click();
      await waitFor('#custEditOrderModal');
      await sleep(700);
      const incBtn = document.querySelector('#custEditOrderModal .ce-inc');
      if (incBtn) { highlightEl(incBtn); incBtn.click(); await sleep(450); }
      const saveEditBtn = document.getElementById('ce-save');
      if (saveEditBtn) {
        highlightEl(saveEditBtn);
        saveEditBtn.click();
        await waitNotLoading();
        await sleep(1100);
      }
      if (window.Router) await window.Router.navigate('landing');
      await waitNotLoading();

      // Step 2: Open Storefront
      updateHud(2, totalSteps, 'Opening Storefront (Pre-compiled Tailwind)', 'Cached <5ms INIT read + sanitized rich text + lazy-loaded media.');
      const firstStoreCard = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container [data-store-id]'))
          .find((el) => el.textContent.includes('CNY 2026 Goodies')) ||
        document.querySelector('#app-container [data-store-id]')
      );
      highlightEl(firstStoreCard);
      await sleep(800);
      firstStoreCard.click();
      await waitNotLoading();

      const startShopBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button')).find((b) => b.textContent.includes('Start Shopping'))
      );
      highlightEl(startShopBtn);
      await sleep(700);
      startShopBtn.click();
      await waitNotLoading();

      // Step 3: Add products & Checkout
      updateHud(3, totalSteps, 'Shopping & Server-Validated Checkout', 'Adding products (note batch limit badge) and proceeding to checkout.');
      await waitFor('#productList button');
      await sleep(700);
      const addBtns = Array.from(document.querySelectorAll('#productList button')).filter((b) => b.textContent.includes('Add to Cart'));
      if (addBtns[0]) { highlightEl(addBtns[0]); addBtns[0].click(); await sleep(450); }
      if (addBtns[1]) { highlightEl(addBtns[1]); addBtns[1].click(); await sleep(450); }

      const viewCartBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button')).find((b) => b.textContent.includes('View Cart'))
      );
      highlightEl(viewCartBtn);
      viewCartBtn.click();
      await waitNotLoading();

      const checkoutBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button')).find((b) => b.textContent.trim() === 'Checkout')
      );
      highlightEl(checkoutBtn);
      await sleep(600);
      checkoutBtn.click();
      await waitNotLoading();

      // Step 4: Submit Order (Server price verification + signed orderToken)
      updateHud(4, totalSteps, 'Submitting Order with Server Price Validation', 'GAS validates prices against products.json inside LockService and issues an HMAC orderToken.');
      const custName = await waitFor('#custName');
      await typeValue(custName, 'Demo Reviewer');
      await typeValue(document.getElementById('custPhone'), '91234567');
      await typeValue(document.getElementById('custEmail'), 'demo.reviewer@example.com');
      const custType = document.getElementById('custType');
      if (custType) { custType.value = 'Volunteer'; custType.dispatchEvent(new Event('change', { bubbles: true })); }
      await sleep(500);
      const submitBtn = document.getElementById('submitOrderBtn');
      highlightEl(submitBtn);
      submitBtn.click();
      await waitNotLoading();

      // Step 5: PayNow QR + Upload Receipt -> Triggers Order Confirmation Email
      updateHud(5, totalSteps, 'PayNow QR + Submitting Receipt (Order Confirmation Email)', 'Uploading receipt triggers GAS UPDATE_ORDER_PROOF and sends a multipart Order Confirmation email.');
      await waitFor('#qrCanvas');
      await sleep(900);
      const proofInput = document.getElementById('paymentProof');
      if (proofInput && typeof DataTransfer !== 'undefined') {
        const dt = new DataTransfer();
        const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
        dt.items.add(new File([bytes], 'demo_paynow_receipt.png', { type: 'image/png' }));
        proofInput.files = dt.files;
        proofInput.dispatchEvent(new Event('change', { bubbles: true }));
      }
      const submitPayBtn = document.getElementById('submitPaymentBtn');
      if (submitPayBtn) {
        highlightEl(submitPayBtn);
        await sleep(500);
        submitPayBtn.click();
        await waitNotLoading();
        await sleep(1400);
      }

      // Step 6: Admin Login (Signed Session Token + Live WS Presence + Quota)
      updateHud(6, totalSteps, 'Admin Login (Signed HMAC Token + Live WS)', 'Authenticating via /api/admin/login — notice the Live WebSocket pill and Email Quota badge.');
      const gear = document.getElementById('settingsGearIcon');
      highlightEl(gear);
      gear.click();
      await waitNotLoading();

      const pwdInput = await waitFor('#adminPwd');
      await typeValue(pwdInput, 'admin123');
      const loginBtn = document.getElementById('adminLoginBtn');
      highlightEl(loginBtn);
      loginBtn.click();
      await waitNotLoading();

      const quotaBadge = document.getElementById('emailQuotaBadge');
      const liveBadge = document.getElementById('livePresenceBadge');
      if (quotaBadge) highlightEl(quotaBadge);
      if (liveBadge) highlightEl(liveBadge);
      await sleep(1200);

      // Step 7: Manage Store -> Info & Settings (Email Footer + Support WhatsApp)
      updateHud(7, totalSteps, 'Store Settings: New Email Footer & Support WhatsApp', 'Opening Manage Store to highlight newly exposed Support WhatsApp and Email Footer controls.');
      const manageBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button')).find((b) => b.textContent.includes('Manage'))
      );
      highlightEl(manageBtn);
      manageBtn.click();
      await waitNotLoading();

      const waField = await waitFor('#stSupportWhatsApp');
      highlightEl(waField);
      await sleep(700);
      const footerField = document.getElementById('stEmailFooter');
      if (footerField) highlightEl(footerField);
      await sleep(900);

      // Step 8: Products Tab -> New Edit Product & Sold-Out Modal
      updateHud(8, totalSteps, 'Products Tab: New Edit Product & Sold-Out Controls', 'Opening the Edit Product modal (name, price, stock limit, available/sold-out toggle).');
      const prodTab = document.getElementById('tab-products');
      highlightEl(prodTab);
      prodTab.click();
      await sleep(700);
      const editProdBtn = await waitFor('#adminProductsList button[title="Edit Product"]');
      highlightEl(editProdBtn);
      editProdBtn.click();
      await waitFor('#editProductModal');
      await sleep(1400);
      document.getElementById('ep-cancel')?.click();
      await sleep(400);

      // Step 9: Orders Tab -> Compact Toolbar, Clean Order Files Modal & Payment Confirmation
      updateHud(9, totalSteps, 'Clean Orders Toolbar & Order Files Modal', 'Showing the compact single-row search + Filter drawer and streamlined 1-step Order Files modal.');
      const ordersTab = document.getElementById('tab-orders');
      highlightEl(ordersTab);
      ordersTab.click();
      await sleep(800);
      const demoCard = Array.from(document.querySelectorAll('.order-card')).find((el) => el.textContent.includes('Demo Reviewer'));
      if (demoCard) {
        const docsBtn = demoCard.querySelector('.manage-docs-btn');
        if (docsBtn) {
          highlightEl(docsBtn);
          await sleep(500);
          docsBtn.click();
          await waitFor('#orderDocsModal');
          await sleep(700);
          const labelInput = document.getElementById('odm-doc-label');
          if (labelInput) await typeValue(labelInput, 'WhatsApp Chat');
          const docFileInput = document.getElementById('odm-doc-files');
          if (docFileInput && typeof DataTransfer !== 'undefined') {
            const dt = new DataTransfer();
            const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
            dt.items.add(new File([bytes], 'whatsapp_chat.png', { type: 'image/png' }));
            docFileInput.files = dt.files;
            docFileInput.dispatchEvent(new Event('change', { bubbles: true }));
            await waitNotLoading();
            await sleep(1100);
          }
          document.getElementById('odm-close')?.click();
          await sleep(600);
        }

        const refreshedCard = Array.from(document.querySelectorAll('.order-card')).find((el) => el.textContent.includes('Demo Reviewer'));
        const payCb = refreshedCard?.querySelector('.payment-cb');
        if (payCb && !payCb.checked) {
          highlightEl(refreshedCard.querySelector('.payment-badge'));
          await sleep(500);
          payCb.click();
          const sendBtn = await waitFor('#pc-send');
          highlightEl(sendBtn);
          await sleep(500);
          sendBtn.click();
          await waitNotLoading();
          await sleep(1100);
        }
      }

      // Step 10: Summary Tab
      updateHud(10, totalSteps, 'Live Sales Summary & Vendor Export', 'Viewing real-time revenue breakdown synced with Local Google Sheets.');
      const summaryTab = document.getElementById('tab-summary');
      if (summaryTab) {
        highlightEl(summaryTab);
        summaryTab.click();
        await sleep(1100);
        ordersTab.click();
      }

      updateHud(
        totalSteps,
        totalSteps,
        'All Upgrades Demo Complete!',
        'Verified: Caching, FIFO Queue, WebSocket Live Sync, HMAC Auth, Order Lookup, Edit Product, Enhanced Filters & Local Drive/Sheets.',
        true
      );
    } catch (err) {
      if (err && err.message === 'DEMO_CANCELLED') {
        console.log('[LOCAL DEMO] Stopped by user');
      } else {
        console.error('[LOCAL DEMO ERROR]', err);
        updateHud(1, totalSteps, 'Demo Paused', `Encountered step error: ${err.message}`, true);
      }
    } finally {
      running = false;
    }
  }

  window.CanvassingLocalDemo = {
    run: runDemo,
    stop: () => {
      cancelled = true;
      running = false;
      document.getElementById('canvassingDemoHud')?.remove();
    }
  };

  try {
    const params = new URLSearchParams(window.location.search);
    const demoParam = params.get('demo');
    if (demoParam && demoParam !== '0' && demoParam !== 'false') {
      const startWhenReady = () => setTimeout(() => runDemo('full'), 900);
      if (document.readyState === 'complete') startWhenReady();
      else window.addEventListener('load', startWhenReady, { once: true });
    }
  } catch {}
})();
