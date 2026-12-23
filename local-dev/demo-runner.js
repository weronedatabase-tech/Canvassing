/**
 * Local Interactive Auto-Demo Runner (served only by local-server.js at /__local/demo-runner.js)
 *
 * Plays out an automated, visual end-to-end walkthrough directly inside the browser
 * against the local server, local Google Drive, and local Google Sheets simulator.
 * Triggered automatically via ?demo=1 (or ?demo=<scenario>) or the "Run Demo" button.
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
      'max-width:390px',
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
          <span id="demoPulseDot" style="width:8px;height:8px;border-radius:999px;background:#22c55e;display:inline-block;"></span>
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
    const counter = hud.querySelector('#demoStepCounter');
    const titleEl = hud.querySelector('#demoStepTitle');
    const detailEl = hud.querySelector('#demoStepDetail');
    const bar = hud.querySelector('#demoProgressBar');
    const stopBtn = hud.querySelector('#demoStopBtn');
    const footer = hud.querySelector('#demoFooterLinks');

    counter.textContent = done ? 'DONE' : `Step ${stepNum}/${totalSteps}`;
    titleEl.textContent = title;
    detailEl.textContent = detail || '';
    bar.style.width = `${Math.min(100, Math.round((stepNum / totalSteps) * 100))}%`;

    if (done) {
      stopBtn.textContent = 'Close';
      stopBtn.style.background = 'rgba(56,189,248,0.2)';
      stopBtn.style.color = '#bae6fd';
      stopBtn.style.borderColor = 'rgba(56,189,248,0.4)';
      footer.style.display = 'flex';
      footer.innerHTML = `
        <a href="/local-drive" target="_blank" rel="noopener" style="background:#2563eb;color:#fff;text-decoration:none;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;">Open Local Drive &amp; Sheets</a>
        <a href="/local-drive/emails" target="_blank" rel="noopener" style="background:#334155;color:#f8fafc;text-decoration:none;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;">View Simulated Emails</a>
        <button type="button" id="demoReplayBtn" style="background:#16a34a;color:#fff;border:none;padding:5px 10px;border-radius:8px;font-size:11px;font-weight:700;cursor:pointer;">Replay</button>
      `;
      footer.querySelector('#demoReplayBtn').addEventListener('click', () => {
        runDemo('full');
      });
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
      }, 900);
    } catch (e) {}
  }

  async function waitFor(selectorOrFn, timeoutMs = 10000) {
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
      if (cancelled) throw new Error('DEMO_CANCELLED');
      const result = typeof selectorOrFn === 'function'
        ? selectorOrFn()
        : document.querySelector(selectorOrFn);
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
      await sleep(28);
    }
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function runDemo(scenario = 'full') {
    if (running) return;
    running = true;
    cancelled = false;
    const totalSteps = 8;

    try {
      // Clear any previous demo admin session or pending order state so walkthrough starts fresh
      try {
        localStorage.removeItem('adminToken');
        sessionStorage.removeItem('currentOrderRef');
        if (window.State) {
          window.State.adminToken = null;
          window.State.cart = [];
        }
      } catch (e) {}

      // Step 1: Landing page with local Drive stores
      updateHud(1, totalSteps, 'Loading Local Fundraising Stores', 'Fetching stores from simulated Google Apps Script + Local Stores_Registry sheet...');
      if (window.Router) await window.Router.navigate('landing');
      await waitNotLoading();
      const firstStoreCard = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container [onclick*="store_info"]'))
          .find(el => el.textContent.includes('CNY 2026 Goodies')) ||
        document.querySelector('#app-container [onclick*="store_info"]')
      );
      highlightEl(firstStoreCard);
      await sleep(1400);

      // Step 2: Open store info & enter shop
      updateHud(2, totalSteps, 'Opening Storefront (CNY 2026 Goodies)', 'Viewing banner & store details served from local Google Drive.');
      firstStoreCard.click();
      await waitNotLoading();
      const startShopBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button'))
          .find(b => b.textContent.includes('Start Shopping'))
      );
      highlightEl(startShopBtn);
      await sleep(1100);
      startShopBtn.click();
      await waitNotLoading();

      // Step 3: Add products to cart
      updateHud(3, totalSteps, 'Adding Products to Cart', 'Loading products.json & product thumbnails from local Drive and adding items.');
      await waitFor('#productList button');
      await sleep(900);
      const addBtns = Array.from(document.querySelectorAll('#productList button')).filter(b => b.textContent.includes('Add to Cart'));
      if (addBtns[0]) {
        highlightEl(addBtns[0]);
        addBtns[0].click();
        await sleep(500);
        // Increase quantity to 2 on first item
        const plusBtn = document.querySelector('#productList button[onclick*=", 1)"]');
        if (plusBtn && plusBtn.textContent.trim() === '+') {
          highlightEl(plusBtn);
          plusBtn.click();
          await sleep(450);
        }
      }
      if (addBtns[1]) {
        highlightEl(addBtns[1]);
        addBtns[1].click();
        await sleep(600);
      }

      // Step 4: Review Cart & go to Checkout
      updateHud(4, totalSteps, 'Reviewing Cart & Proceeding to Checkout', 'Opening cart summary and continuing to customer checkout.');
      const viewCartBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button'))
          .find(b => b.textContent.includes('View Cart')) || document.getElementById('headerCartIcon')
      );
      highlightEl(viewCartBtn);
      await sleep(700);
      viewCartBtn.click();
      await waitNotLoading();

      const checkoutBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button'))
          .find(b => b.textContent.trim() === 'Checkout')
      );
      highlightEl(checkoutBtn);
      await sleep(900);
      checkoutBtn.click();
      await waitNotLoading();

      // Step 5: Fill Checkout form & submit order to local Google Sheets
      updateHud(5, totalSteps, 'Submitting Customer Order to Local Sheet', 'Filling sample customer details and writing rows into CNY 2026 Goodies Orders.sheet.json.');
      const custName = await waitFor('#custName');
      await typeValue(custName, 'Demo Reviewer');
      await typeValue(document.getElementById('custPhone'), '91234567');
      await typeValue(document.getElementById('custEmail'), 'demo.reviewer@example.com');
      const custType = document.getElementById('custType');
      if (custType) {
        custType.value = 'Volunteer';
        custType.dispatchEvent(new Event('change', { bubbles: true }));
        highlightEl(custType);
      }
      await sleep(600);
      const submitBtn = document.getElementById('submitOrderBtn');
      highlightEl(submitBtn);
      await sleep(500);
      submitBtn.click();
      await waitNotLoading();

      // Step 6: Show PayNow QR & Order Reference
      updateHud(6, totalSteps, 'Order Saved — PayNow QR Generated', 'Order persisted to Local Google Sheet. Displaying dynamic SGQR PayNow screen.');
      await waitFor('#qrCanvas, #app-container');
      await sleep(1800);

      // Step 7: Admin Login & Inspect Orders in Dashboard
      updateHud(7, totalSteps, 'Signing in to Admin Dashboard (admin123)', 'Verifying password via local ScriptProperties and inspecting live orders.');
      const gear = document.getElementById('settingsGearIcon');
      highlightEl(gear);
      await sleep(400);
      gear.click();
      await waitNotLoading();

      const pwdInput = await waitFor('#adminPwd');
      await typeValue(pwdInput, 'admin123');
      await sleep(400);
      const loginBtn = document.getElementById('adminLoginBtn');
      highlightEl(loginBtn);
      loginBtn.click();
      await waitNotLoading();

      const manageBtn = await waitFor(() =>
        Array.from(document.querySelectorAll('#app-container button'))
          .find(b => b.textContent.includes('Manage'))
      );
      highlightEl(manageBtn);
      await sleep(900);
      manageBtn.click();
      await waitNotLoading();

      // Step 8: Open Orders tab & Summary tab
      updateHud(8, totalSteps, 'Inspecting Live Orders & Sales Summary', 'Showing the newly created Demo Reviewer order read back from Local Google Sheets.');
      const ordersTab = await waitFor('#tab-orders');
      highlightEl(ordersTab);
      ordersTab.click();
      await waitNotLoading();
      await sleep(1800);

      const summaryTab = document.getElementById('tab-summary');
      if (summaryTab) {
        highlightEl(summaryTab);
        summaryTab.click();
        await waitNotLoading();
        await sleep(1100);
        ordersTab.click();
      }

      updateHud(
        totalSteps,
        totalSteps,
        'Local Demo Complete!',
        'Order created in Local Google Sheets & verified in Admin Dashboard. Review Local Drive/Sheets below or test freely — production is untouched.',
        true
      );
    } catch (err) {
      if (err && err.message === 'DEMO_CANCELLED') {
        console.log('[LOCAL DEMO] Stopped by user');
      } else {
        console.error('[LOCAL DEMO ERROR]', err);
        updateHud(1, totalSteps, 'Demo Paused', `Encountered an unexpected step error: ${err.message}`, true);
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
      const hud = document.getElementById('canvassingDemoHud');
      if (hud) hud.remove();
    }
  };

  // Auto-run if URL contains ?demo=1 or ?demo=<scenario>
  try {
    const params = new URLSearchParams(window.location.search);
    const demoParam = params.get('demo');
    if (demoParam && demoParam !== '0' && demoParam !== 'false') {
      const startWhenReady = () => setTimeout(() => runDemo(demoParam === '1' ? 'full' : demoParam), 900);
      if (document.readyState === 'complete') startWhenReady();
      else window.addEventListener('load', startWhenReady, { once: true });
    }
  } catch (e) {}
})();
