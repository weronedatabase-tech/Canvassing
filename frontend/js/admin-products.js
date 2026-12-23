import { State, saveState, escapeHTML, compressImage, driveImageUrl } from './state.js';
import { apiCall } from './api.js';
import { loadSortable } from './lib-loader.js';
import { customAlert, customConfirm, showToast } from './ui.js';

let activeSortableInstance = null;

export function renderAdminProductsList(products, storeId) {
  if (!products || products.length === 0) {
    return '<p class="text-sm text-gray-500 dark:text-gray-400 col-span-full">No products added yet.</p>';
  }
  return products.map((p) => {
    const soldOut = p.isAvailable === false;
    return `
      <div class="flex items-center gap-3 border border-gray-400 dark:border-gray-800 p-2.5 rounded-xl bg-white dark:bg-[#111] product-item ${soldOut ? 'opacity-70' : ''}" data-id="${escapeHTML(p.id)}">
        <div class="drag-handle cursor-grab active:cursor-grabbing text-gray-400 hover:text-gray-600 dark:hover:text-gray-300 px-1 py-2">
          <i class="fas fa-grip-vertical"></i>
        </div>
        ${p.imageId ? `<img src="${driveImageUrl(p.imageId)}" loading="lazy" class="w-12 h-12 object-cover rounded-lg shrink-0">` : '<div class="w-12 h-12 rounded-lg bg-gray-100 dark:bg-gray-800 flex items-center justify-center text-gray-400 text-[10px] shrink-0">No Img</div>'}
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-1.5 flex-wrap">
            <p class="font-bold text-sm text-gray-900 dark:text-gray-100 break-words">${escapeHTML(p.name)}</p>
            ${soldOut ? '<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-red-100 text-red-700 dark:bg-red-950/70 dark:text-red-300">SOLD OUT</span>' : ''}
            ${p.stockLimit ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">Max ${p.stockLimit}</span>` : ''}
          </div>
          ${p.description ? `<p class="text-xs text-gray-700 dark:text-gray-400 mt-0.5 break-words whitespace-pre-wrap">${escapeHTML(p.description)}</p>` : ''}
          <p class="text-xs font-semibold text-gray-600 dark:text-gray-400 mt-0.5">$${Number(p.price).toFixed(2)}</p>
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button type="button" data-sid="${escapeHTML(storeId)}" data-pid="${escapeHTML(p.id)}" onclick="adminEditProductModal(this.dataset.sid, this.dataset.pid)" class="text-blue-600 hover:text-blue-800 dark:text-blue-400 dark:hover:text-blue-300 transition-colors p-2" title="Edit Product"><i class="fas fa-edit"></i></button>
          <button type="button" data-sid="${escapeHTML(storeId)}" data-pid="${escapeHTML(p.id)}" onclick="adminDeleteProduct(this.dataset.sid, this.dataset.pid)" class="text-red-500 hover:text-red-700 dark:text-red-400 dark:hover:text-red-300 transition-colors p-2" title="Delete Product"><i class="fas fa-trash"></i></button>
        </div>
      </div>
    `;
  }).join('');
}

export async function initProductsSortable(storeId) {
  const productsListEl = document.getElementById('adminProductsList');
  if (!productsListEl) return;
  if (activeSortableInstance) {
    try { activeSortableInstance.destroy(); } catch {}
    activeSortableInstance = null;
  }
  const Sortable = await loadSortable().catch(() => null);
  if (!Sortable) return;
  activeSortableInstance = new Sortable(productsListEl, {
    handle: '.drag-handle',
    animation: 150,
    onEnd: async (evt) => {
      const oldIndex = evt.oldIndex;
      const newIndex = evt.newIndex;
      if (oldIndex === newIndex) return;
      const movedItem = State.productsCache.splice(oldIndex, 1)[0];
      State.productsCache.splice(newIndex, 0, movedItem);
      sessionStorage.setItem(`products_${storeId}`, JSON.stringify(State.productsCache));
      const productIds = State.productsCache.map((p) => p.id);
      await apiCall('ADMIN_REORDER_PRODUCTS', { eventId: storeId, productIds }, true);
      showToast('Product order saved', 'success');
    }
  });
}

export function renderProductsPanelHtml(config, products, storeId) {
  const safeStoreId = escapeHTML(storeId);
  return `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
      <div class="bg-gray-50 dark:bg-[#1a1a1a] p-3 md:p-4 rounded-xl border border-gray-400 dark:border-gray-800">
        <h4 class="font-bold text-sm mb-3">Products' Summary List Image / File</h4>
        ${config.summaryImageId ? `
          <div class="mb-3 p-2 bg-white dark:bg-gray-800 rounded border border-gray-300 dark:border-gray-700 flex justify-between items-center gap-2">
            <span class="text-xs text-green-600 dark:text-green-400 font-bold flex-1 min-w-0 break-all"><i class="fas fa-check-circle mr-1"></i> Image: ${escapeHTML(config.summaryImageName || 'Image uploaded')}</span>
            <button type="button" data-sid="${safeStoreId}" onclick="adminRemoveSummaryFile(this.dataset.sid, 'image')" class="text-red-500 hover:text-red-700 text-xs font-bold shrink-0"><i class="fas fa-trash"></i> Remove</button>
          </div>` : ''}
        <div class="mb-3 relative">
          <label id="summaryImageLabel" for="summaryImage" class="block w-full text-center p-3 px-4 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors break-all overflow-hidden">Choose Products Summary Image</label>
          <input type="file" id="summaryImage" accept="image/*" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onchange="document.getElementById('summaryImageLabel').textContent = this.files[0] ? this.files[0].name : 'Choose Products Summary Image'">
        </div>
        <button type="button" data-sid="${safeStoreId}" onclick="adminUploadSummaryFile(this.dataset.sid, 'image')" class="w-full bg-blue-600 text-white py-2 rounded-lg font-bold text-sm transition-transform active:scale-95 hover:bg-blue-700 mb-4">Upload Image</button>

        ${config.summaryPdfId ? `
          <div class="mb-3 p-2 bg-white dark:bg-gray-800 rounded border border-gray-300 dark:border-gray-700 flex justify-between items-center gap-2">
            <span class="text-xs text-green-600 dark:text-green-400 font-bold flex-1 min-w-0 break-all"><i class="fas fa-check-circle mr-1"></i> PDF: ${escapeHTML(config.summaryPdfName || 'PDF uploaded')}</span>
            <button type="button" data-sid="${safeStoreId}" onclick="adminRemoveSummaryFile(this.dataset.sid, 'pdf')" class="text-red-500 hover:text-red-700 text-xs font-bold shrink-0"><i class="fas fa-trash"></i> Remove</button>
          </div>` : ''}
        <div class="mb-3 relative">
          <label id="summaryPdfLabel" for="summaryPdf" class="block w-full text-center p-3 px-4 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors break-all overflow-hidden">Choose Products Summary PDF</label>
          <input type="file" id="summaryPdf" accept="application/pdf" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onchange="document.getElementById('summaryPdfLabel').textContent = this.files[0] ? this.files[0].name : 'Choose Products Summary PDF'">
        </div>
        <button type="button" data-sid="${safeStoreId}" onclick="adminUploadSummaryFile(this.dataset.sid, 'pdf')" class="w-full bg-blue-600 text-white py-2 rounded-lg font-bold text-sm transition-transform active:scale-95 hover:bg-blue-700 mb-2">Upload PDF</button>
      </div>

      <div class="bg-gray-50 dark:bg-[#1a1a1a] p-3 md:p-4 rounded-xl border border-gray-400 dark:border-gray-800">
        <h4 class="font-bold text-sm mb-3">Add Product</h4>
        <div class="grid grid-cols-2 gap-2 mb-2">
          <input type="text" id="pName" placeholder="Name *" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-[#222]">
          <input type="number" id="pPrice" step="0.01" min="0" placeholder="Price ($) *" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-[#222]">
        </div>
        <div class="mb-2">
          <input type="number" id="pStockLimit" min="1" placeholder="Optional Stock Limit (leave blank for unlimited)" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg text-sm bg-white dark:bg-[#222]">
        </div>
        <textarea id="pDesc" placeholder="Description" rows="2" class="w-full p-2 border border-gray-400 dark:border-gray-700 rounded-lg mb-2 text-sm bg-white dark:bg-[#222] resize-none overflow-hidden" oninput="this.style.height='auto';this.style.height=this.scrollHeight+'px'"></textarea>
        <div class="mb-3 relative">
          <label for="pImg" class="block w-full text-center p-2 border border-dashed border-gray-400 dark:border-gray-600 rounded-lg cursor-pointer text-sm bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors">Choose Product Image</label>
          <input type="file" id="pImg" accept="image/*" class="absolute inset-0 w-full h-full opacity-0 cursor-pointer" onchange="this.previousElementSibling.textContent = this.files[0] ? this.files[0].name : 'Choose Product Image'">
        </div>
        <button type="button" data-sid="${safeStoreId}" onclick="adminAddProduct(this.dataset.sid)" class="w-full bg-gray-900 text-white dark:bg-white dark:text-gray-900 py-2 rounded-lg font-bold text-sm transition-transform active:scale-95">Add Item</button>
      </div>
    </div>
    <div id="adminProductsList" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2 mt-4">
      ${renderAdminProductsList(products, storeId)}
    </div>
  `;
}

export async function adminUploadSummaryFile(eventId, type) {
  const fileInput = document.getElementById(type === 'image' ? 'summaryImage' : 'summaryPdf');
  if (!fileInput || !fileInput.files || fileInput.files.length === 0) {
    customAlert('Please select a file first.');
    return;
  }
  const file = fileInput.files[0];
  let summaryFileBase64 = null;
  let summaryFileMimeType = file.type;

  try {
    if (type === 'pdf') {
      summaryFileBase64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('Failed to read PDF file.'));
        reader.onload = (e) => resolve(e.target.result);
        reader.readAsDataURL(file);
      });
    } else {
      const compressed = await compressImage(file, 2400);
      summaryFileBase64 = compressed.base64;
      summaryFileMimeType = compressed.mimeType;
    }
  } catch (err) {
    customAlert(err.message);
    return;
  }

  const payload = { id: eventId };
  if (type === 'image') {
    payload.summaryImageBase64 = summaryFileBase64;
    payload.summaryImageMimeType = summaryFileMimeType;
    payload.summaryImageName = file.name;
  } else {
    payload.summaryPdfBase64 = summaryFileBase64;
    payload.summaryPdfMimeType = summaryFileMimeType;
    payload.summaryPdfName = file.name;
  }

  State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload });
  saveState();
  window.manageStore(eventId, 'products');
}

export async function adminRemoveSummaryFile(eventId, type) {
  if (!await customConfirm('Remove summary file?')) return;
  const payload = { id: eventId };
  if (type === 'image') payload.removeSummaryImage = true;
  else payload.removeSummaryPdf = true;
  State.masterConfig = await apiCall('ADMIN_SAVE_STORE', { payload });
  saveState();
  window.manageStore(eventId, 'products');
}

export async function adminAddProduct(eventId) {
  const name = document.getElementById('pName').value.trim();
  const priceRaw = document.getElementById('pPrice').value;
  const price = parseFloat(priceRaw);
  const stockLimitRaw = document.getElementById('pStockLimit')?.value;
  const stockLimit = stockLimitRaw ? parseInt(stockLimitRaw, 10) : null;

  if (!name) {
    customAlert('Please enter a product name.');
    return;
  }
  if (!isFinite(price) || price < 0) {
    customAlert('Please enter a valid non-negative price.');
    return;
  }

  const fileInput = document.getElementById('pImg');
  let imageBase64 = null;
  let mimeType = null;
  if (fileInput && fileInput.files.length > 0) {
    try {
      const compressed = await compressImage(fileInput.files[0], 500, true);
      imageBase64 = compressed.base64;
      mimeType = compressed.mimeType;
    } catch (err) {
      customAlert(err.message);
      return;
    }
  }

  const product = {
    name,
    price,
    description: document.getElementById('pDesc').value.trim(),
    isAvailable: true,
    stockLimit: stockLimit && stockLimit > 0 ? stockLimit : null,
    imageBase64,
    mimeType
  };

  const updatedProducts = await apiCall('ADMIN_SAVE_PRODUCT', { eventId, product });
  State.productsCache = updatedProducts;
  sessionStorage.setItem(`products_${eventId}`, JSON.stringify(updatedProducts));

  document.getElementById('pName').value = '';
  document.getElementById('pPrice').value = '';
  document.getElementById('pDesc').value = '';
  const stockInp = document.getElementById('pStockLimit');
  if (stockInp) stockInp.value = '';
  if (fileInput) {
    fileInput.value = '';
    if (fileInput.previousElementSibling) fileInput.previousElementSibling.textContent = 'Choose Product Image';
  }

  document.getElementById('adminProductsList').innerHTML = renderAdminProductsList(State.productsCache, eventId);
  await initProductsSortable(eventId);
  showToast(`Added "${name}"`, 'success');
}

export function adminEditProductModal(eventId, productId) {
  const product = State.productsCache.find((p) => p.id === productId);
  if (!product) return;

  const existing = document.getElementById('editProductModal');
  if (existing) existing.remove();

  const div = document.createElement('div');
  div.id = 'editProductModal';
  div.className = 'fixed inset-0 z-[100] flex items-center justify-center bg-black/60 p-4';
  div.innerHTML = `
    <div class="bg-white dark:bg-gray-900 text-gray-900 dark:text-white p-6 rounded-2xl shadow-2xl max-w-md w-full border border-gray-200 dark:border-gray-800 max-h-[90vh] overflow-y-auto">
      <h3 class="text-lg font-bold mb-4">Edit Product</h3>
      <form id="editProductForm" class="space-y-3">
        <div>
          <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Product Name *</label>
          <input type="text" id="ep-name" required value="${escapeHTML(product.name)}" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
        </div>
        <div class="grid grid-cols-2 gap-3">
          <div>
            <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Price ($) *</label>
            <input type="number" id="ep-price" step="0.01" min="0" required value="${Number(product.price)}" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
          </div>
          <div>
            <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Stock Limit</label>
            <input type="number" id="ep-stock" min="1" placeholder="Unlimited" value="${product.stockLimit || ''}" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">
          </div>
        </div>
        <div>
          <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Description</label>
          <textarea id="ep-desc" rows="3" class="w-full p-2.5 border border-gray-300 dark:border-gray-700 rounded-lg text-sm bg-gray-50 dark:bg-black">${escapeHTML(product.description || '')}</textarea>
        </div>
        <label class="flex items-center gap-2.5 p-2.5 rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/60 cursor-pointer">
          <input type="checkbox" id="ep-available" class="w-4 h-4 rounded accent-emerald-600" ${product.isAvailable !== false ? 'checked' : ''}>
          <span class="text-sm font-semibold">Available for purchase (uncheck to mark Sold Out)</span>
        </label>
        <div>
          <label class="block text-xs font-bold uppercase text-gray-600 dark:text-gray-400 mb-1">Replace Product Image (Optional)</label>
          <input type="file" id="ep-img" accept="image/*" class="w-full text-xs">
        </div>
        <div class="flex gap-3 pt-2">
          <button type="button" id="ep-cancel" class="flex-1 bg-gray-100 text-gray-800 dark:bg-gray-800 dark:text-gray-300 py-2.5 rounded-lg text-sm font-bold">Cancel</button>
          <button type="submit" id="ep-save" class="flex-1 bg-gray-900 text-white dark:bg-white dark:text-black py-2.5 rounded-lg text-sm font-bold">Save Product</button>
        </div>
      </form>
    </div>
  `;
  document.body.appendChild(div);
  div.querySelector('#ep-cancel').onclick = () => div.remove();

  div.querySelector('#editProductForm').onsubmit = async (e) => {
    e.preventDefault();
    const name = div.querySelector('#ep-name').value.trim();
    const price = parseFloat(div.querySelector('#ep-price').value);
    const stockVal = div.querySelector('#ep-stock').value;
    const stockLimit = stockVal ? parseInt(stockVal, 10) : null;
    const description = div.querySelector('#ep-desc').value.trim();
    const isAvailable = div.querySelector('#ep-available').checked;
    const fileInput = div.querySelector('#ep-img');

    if (!name || !isFinite(price) || price < 0) {
      customAlert('Please provide a valid product name and non-negative price.');
      return;
    }

    let imageBase64 = null;
    let mimeType = null;
    if (fileInput && fileInput.files.length > 0) {
      try {
        const compressed = await compressImage(fileInput.files[0], 500, true);
        imageBase64 = compressed.base64;
        mimeType = compressed.mimeType;
      } catch (err) {
        customAlert(err.message);
        return;
      }
    }

    div.remove();
    const updatedProducts = await apiCall('ADMIN_SAVE_PRODUCT', {
      eventId,
      product: {
        id: productId,
        name,
        price,
        description,
        isAvailable,
        stockLimit: stockLimit && stockLimit > 0 ? stockLimit : null,
        ...(imageBase64 ? { imageBase64, mimeType } : {})
      }
    });

    State.productsCache = updatedProducts;
    sessionStorage.setItem(`products_${eventId}`, JSON.stringify(updatedProducts));
    const listEl = document.getElementById('adminProductsList');
    if (listEl) {
      listEl.innerHTML = renderAdminProductsList(State.productsCache, eventId);
      await initProductsSortable(eventId);
    }
    showToast(`Updated "${name}"`, 'success');
  };
}

export async function adminDeleteProduct(eventId, productId) {
  if (!await customConfirm('Delete item?')) return;
  await apiCall('ADMIN_DELETE_PRODUCT', { eventId, productId });
  State.productsCache = State.productsCache.filter((p) => p.id !== productId);
  sessionStorage.setItem(`products_${eventId}`, JSON.stringify(State.productsCache));
  document.getElementById('adminProductsList').innerHTML = renderAdminProductsList(State.productsCache, eventId);
  await initProductsSortable(eventId);
  showToast('Product deleted', 'info');
}
