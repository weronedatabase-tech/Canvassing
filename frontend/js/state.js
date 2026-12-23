// Shared reactive application state & safe utilities

export const State = {
  masterConfig: (() => {
    try { return JSON.parse(sessionStorage.getItem('masterConfig')) || null; } catch { return null; }
  })(),
  activeStoreId: localStorage.getItem('activeStoreId') || null,
  products: [],
  productsCache: [],
  cart: (() => {
    try { return JSON.parse(localStorage.getItem('cart')) || []; } catch { return []; }
  })(),
  // Signed session token issued by ADMIN_LOGIN (never raw password)
  adminToken: localStorage.getItem('adminSessionToken') || null,
  emailQuota: null,
  ordersCache: [],
  currentView: 'landing',
  currentStoreId: null
};

// Clear any legacy plaintext adminToken stored by previous versions
if (localStorage.getItem('adminToken')) {
  localStorage.removeItem('adminToken');
}

export function saveState() {
  if (State.masterConfig) {
    try { sessionStorage.setItem('masterConfig', JSON.stringify(State.masterConfig)); } catch {}
  }
  if (State.activeStoreId) {
    localStorage.setItem('activeStoreId', State.activeStoreId);
  }
  localStorage.setItem('cart', JSON.stringify(State.cart));
}

export function getPendingOrders() {
  try {
    const parsed = JSON.parse(localStorage.getItem('pendingOrders') || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function savePendingOrders(list) {
  localStorage.setItem('pendingOrders', JSON.stringify(Array.isArray(list) ? list : []));
}

export function toggleDarkMode() {
  const html = document.documentElement;
  html.classList.toggle('dark');
  localStorage.theme = html.classList.contains('dark') ? 'dark' : 'light';
}

export function initTheme() {
  if (localStorage.theme === 'dark') {
    document.documentElement.classList.add('dark');
  }
}

export function escapeHTML(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[&<>'"]/g, (tag) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    "'": '&#39;',
    '"': '&quot;'
  }[tag] || tag));
}

export function sanitizeHtml(html) {
  const raw = String(html || '');
  if (typeof window !== 'undefined' && window.DOMPurify) {
    return window.DOMPurify.sanitize(raw, { USE_PROFILES: { html: true } });
  }
  // Safe fallback if DOMPurify has not loaded yet: strip script/iframe/on* handlers
  return raw
    .replace(/<script[\s\S]*?>[\s\S]*?<\/script>/gi, '')
    .replace(/<iframe[\s\S]*?>[\s\S]*?<\/iframe>/gi, '')
    .replace(/\son\w+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '');
}

export function isStoreOpen(store) {
  if (!store || !store.isOpen) return false;
  if (store.closingDate) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const todayStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const closeStr = String(store.closingDate).substring(0, 10);
    if (todayStr > closeStr) return false;
  }
  return true;
}

export function getCartTotal() {
  return State.cart.reduce((sum, item) => sum + (Number(item.price) * Number(item.qty)), 0).toFixed(2);
}

export function updateCartCount() {
  const count = State.cart.reduce((sum, item) => sum + Number(item.qty), 0);
  const badge = document.getElementById('headerCartCount');
  if (!badge) return;
  badge.innerText = String(count);
  badge.classList.toggle('hidden', count === 0);
}

export function compressImage(file, maxSize = 800, preservePng = false) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('No file selected.'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = (e) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Selected file is not a valid image.'));
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let w = img.width;
          let h = img.height;
          if (w > maxSize || h > maxSize) {
            if (w > h) {
              h = Math.round((h / w) * maxSize);
              w = maxSize;
            } else {
              w = Math.round((w / h) * maxSize);
              h = maxSize;
            }
          }
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          const usePng = preservePng && file.type === 'image/png';
          if (!usePng) {
            ctx.fillStyle = '#FFFFFF';
            ctx.fillRect(0, 0, w, h);
          }
          ctx.drawImage(img, 0, 0, w, h);
          resolve({
            base64: canvas.toDataURL(usePng ? 'image/png' : 'image/jpeg', 0.82),
            mimeType: usePng ? 'image/png' : 'image/jpeg'
          });
        } catch (err) {
          reject(err);
        }
      };
      img.src = e.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export function driveImageUrl(fileId) {
  return `https://lh3.googleusercontent.com/d/${fileId}`;
}

export function drivePdfViewUrl(fileId) {
  return `https://drive.google.com/file/d/${fileId}/view`;
}
