/**
 * Seeds clean, realistic local Google Drive & Google Sheets data for Canvassing.
 *
 * Run manually to reset:
 *   npm run local:reset
 *   (or: node local-dev/seed-drive.js --force)
 */

import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';
import {
  LOCAL_DRIVE_BASE,
  DRIVE_FILES_ROOT,
  STATE_DIR,
  TRASH_DIR,
  EMAILS_PATH,
  MIME_SHEETS,
  SHEET_EXT,
  LocalDriveStore,
  ensureDir,
  serializeCellValue
} from './drive-store.js';

const ORDER_HEADERS = [
  'Order ID',
  'Date',
  'Item Name',
  'Price',
  'Qty',
  'Total',
  'Customer Name',
  'Contact',
  'Email',
  'Image URL',
  'Status',
  'Customer Type',
  'Relation Name',
  'Payment Confirmed',
  'Remarks'
];

const STORES_REGISTRY_HEADERS = [
  'ID',
  'Name',
  'EventType',
  'IsOpen',
  'ClosingDate',
  'PayNowNumber',
  'BannerImageId',
  'InfoHtml',
  'EmailProcessing',
  'EmailConfirmed',
  'EmailFooter',
  'SummaryImageId',
  'SummaryImageName',
  'SummaryPdfId',
  'SummaryPdfName',
  'SheetId',
  'SupportWhatsApp'
];

function makeSvgCard(title, subtitle, bg1, bg2, emoji = '🎁', width = 800, height = 400) {
  const esc = (s) => String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="${bg1}"/>
      <stop offset="100%" stop-color="${bg2}"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${height}" fill="url(#g)" rx="20"/>
  <circle cx="${Math.round(width * 0.85)}" cy="${Math.round(height * 0.2)}" r="${Math.round(height * 0.28)}" fill="rgba(255,255,255,0.12)"/>
  <circle cx="${Math.round(width * 0.14)}" cy="${Math.round(height * 0.85)}" r="${Math.round(height * 0.22)}" fill="rgba(255,255,255,0.09)"/>
  <text x="50%" y="42%" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-size="${Math.round(height * 0.19)}" fill="#ffffff">${emoji}</text>
  <text x="50%" y="66%" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-weight="700" font-size="${Math.round(height * 0.095)}" fill="#ffffff">${esc(title)}</text>
  <text x="50%" y="80%" text-anchor="middle" font-family="system-ui, -apple-system, sans-serif" font-weight="500" font-size="${Math.round(height * 0.055)}" fill="rgba(255,255,255,0.88)">${esc(subtitle)}</text>
</svg>`;
}

function writeWorkbook(filePath, title, sheets) {
  const wb = {
    title,
    timeZone: 'Asia/Singapore',
    sheets: sheets.map(s => ({
      name: s.name,
      frozenRows: s.frozenRows ?? 1,
      maxRows: Math.max((s.rows?.length || 0) + 20, 100),
      maxCols: Math.max(s.rows?.[0]?.length || 16, 20),
      rows: (s.rows || []).map(r => r.map(c => serializeCellValue(c))),
      formulas: (s.rows || []).map(r => r.map(() => ''))
    }))
  };
  fs.writeFileSync(filePath, JSON.stringify(wb, null, 2), 'utf8');
}

export function seedLocalDrive({ force = false } = {}) {
  const registryPath = path.join(DRIVE_FILES_ROOT, `Stores_Registry${SHEET_EXT}`);
  if (!force && fs.existsSync(registryPath)) {
    return { seeded: false, driveRoot: DRIVE_FILES_ROOT };
  }

  if (force && fs.existsSync(LOCAL_DRIVE_BASE)) {
    fs.rmSync(LOCAL_DRIVE_BASE, { recursive: true, force: true });
  }

  ensureDir(DRIVE_FILES_ROOT);
  ensureDir(STATE_DIR);
  ensureDir(TRASH_DIR);

  // 1. Template Canvassing Event folder & template orders sheet
  const templateDir = path.join(DRIVE_FILES_ROOT, 'Template Canvassing Event');
  ensureDir(templateDir);
  writeWorkbook(
    path.join(templateDir, `Template Orders${SHEET_EXT}`),
    'Template Orders',
    [
      { name: 'Orders', rows: [ORDER_HEADERS] }
    ]
  );

  // 2. Archived_Deleted folder
  ensureDir(path.join(DRIVE_FILES_ROOT, 'Archived_Deleted'));

  // 3. Helper to create a seeded store folder + banner + products + orders sheet
  const storeDefs = [
    {
      name: 'CNY 2026 Goodies',
      eventType: 'online',
      isOpen: true,
      closingDate: '2027-02-28',
      paynowNumber: '91234567',
      banner: makeSvgCard('CNY 2026 Charity Goodies', 'Handcrafted Festive Treats Supporting Local Programs', '#b91c1c', '#f59e0b', '🏮'),
      infoHtml: '<p><strong>Welcome to our CNY 2026 Fundraising Drive!</strong></p><p>Every tub purchased directly supports our community programmes. Self-collection details will be emailed upon payment confirmation.</p>',
      emailProcessing: 'Thank you for supporting our CNY 2026 Fundraising Drive! We have received your order and are verifying your PayNow receipt.',
      emailConfirmed: 'Great news! Your PayNow payment has been confirmed. We will notify you once your CNY goodies are ready for collection.',
      emailFooter: 'Warm regards, Fundraising Hub Volunteer Team (Local Simulation)',
      products: [
        { id: 'prod_cny_1', name: 'Golden Pineapple Tarts (Tub)', description: 'Melt-in-your-mouth buttery crust filled with handmade caramelized pineapple jam (320g).', price: 18.00, emoji: '🍍', bg1: '#d97706', bg2: '#fbbf24' },
        { id: 'prod_cny_2', name: 'Crispy Love Letters (Tin)', description: 'Traditional charcoal-grilled coconut egg rolls in a festive keepsake tin (400g).', price: 15.50, emoji: '🥠', bg1: '#b45309', bg2: '#f97316' },
        { id: 'prod_cny_3', name: 'Honey Butter Cornflakes', description: 'Crunchy golden cornflakes glazed with wildflower honey and toasted sesame (250g).', price: 12.00, emoji: '🍯', bg1: '#ca8a04', bg2: '#facc15' },
        { id: 'prod_cny_4', name: 'Artisan Pork Bak Kwa (500g)', description: 'Smoky barbecued slices vacuum-packed individually for freshness.', price: 28.00, emoji: '🧧', bg1: '#991b1b', bg2: '#ef4444', stockLimit: 50 }
      ],
      sampleOrders: [
        {
          orderId: 'CNY001_CNY 2026 Goodies',
          date: new Date('2026-12-21T10:15:00+08:00'),
          customer: 'Tan Mei Ling',
          contact: "'91234567",
          email: 'meiling.tan@example.com',
          hasReceipt: true,
          status: 'Collected',
          custType: 'Volunteer',
          custRelationName: 'Group A',
          paid: true,
          remarks: 'Collected at community hub',
          items: [
            { name: 'Golden Pineapple Tarts (Tub)', price: 18.00, qty: 2 },
            { name: 'Crispy Love Letters (Tin)', price: 15.50, qty: 1 }
          ]
        },
        {
          orderId: 'CNY002_CNY 2026 Goodies',
          date: new Date('2026-12-22T15:40:00+08:00'),
          customer: 'Lim Wei Jie',
          contact: "'82345678",
          email: 'weijie.lim@example.com',
          hasReceipt: true,
          status: 'Pending',
          custType: 'Public',
          custRelationName: '',
          paid: false,
          remarks: 'Prefer weekend pickup',
          items: [
            { name: 'Artisan Pork Bak Kwa (500g)', price: 28.00, qty: 1 },
            { name: 'Honey Butter Cornflakes', price: 12.00, qty: 2 }
          ]
        },
        {
          orderId: 'CNY003_CNY 2026 Goodies',
          date: new Date('2026-12-23T09:05:00+08:00'),
          customer: 'Siti Nurhaliza',
          contact: "'98765432",
          email: 'siti.n@example.com',
          hasReceipt: false,
          status: 'Awaiting Payment',
          custType: 'Staff',
          custRelationName: 'Operations',
          paid: false,
          remarks: '',
          items: [
            { name: 'Golden Pineapple Tarts (Tub)', price: 18.00, qty: 1 }
          ]
        }
      ]
    },
    {
      name: 'Mid-Autumn Festival 2026',
      eventType: 'online',
      isOpen: true,
      closingDate: '2027-09-30',
      paynowNumber: '202012345A',
      banner: makeSvgCard('Mid-Autumn Festival 2026', 'Artisanal Low-Sugar Mooncakes & Gift Sets', '#312e81', '#7c3aed', '🥮'),
      infoHtml: '<p>Celebrate Mid-Autumn with our low-sugar baked &amp; snowskin mooncake boxes. 100% of proceeds support charity initiatives.</p>',
      emailProcessing: 'Thank you for your Mid-Autumn order! Our team is verifying your payment receipt.',
      emailConfirmed: 'Payment confirmed! Thank you for supporting our Mid-Autumn Festival charity drive.',
      emailFooter: 'Fundraising Hub Team (Local Simulation)',
      products: [
        { id: 'prod_ma_1', name: 'White Lotus Single Yolk (Box of 4)', description: 'Silky reduced-sugar white lotus paste with premium salted egg yolk.', price: 42.00, emoji: '🥮', bg1: '#4338ca', bg2: '#818cf8' },
        { id: 'prod_ma_2', name: 'Mao Shan Wang Snowskin (Box of 4)', description: 'Chilled durian snowskin mooncakes with cooler bag included.', price: 54.00, emoji: '❄️', bg1: '#0f766e', bg2: '#2dd4bf' },
        { id: 'prod_ma_3', name: 'Assorted Tea Pairing Tin', description: 'Pu-erh and Osmanthus Oolong tea tin to pair with mooncakes.', price: 16.00, emoji: '🍵', bg1: '#065f46', bg2: '#34d399' }
      ],
      sampleOrders: [
        {
          orderId: 'MAF001_Mid-Autumn Festival 2026',
          date: new Date('2026-12-22T18:20:00+08:00'),
          customer: 'Rachel Koh',
          contact: "'90112233",
          email: 'rachel.koh@example.com',
          hasReceipt: true,
          status: 'Pending',
          custType: 'Public',
          custRelationName: '',
          paid: true,
          remarks: 'Gift box requested',
          items: [
            { name: 'White Lotus Single Yolk (Box of 4)', price: 42.00, qty: 2 }
          ]
        },
        {
          orderId: 'MAF002_Mid-Autumn Festival 2026',
          date: new Date('2026-12-23T11:10:00+08:00'),
          customer: 'Lim Wei Jie',
          contact: "'82345678",
          email: 'weijie.lim@example.com',
          hasReceipt: false,
          status: 'Awaiting Payment',
          custType: 'Public',
          custRelationName: '',
          paid: false,
          remarks: '',
          items: [
            { name: 'Assorted Tea Pairing Tin', price: 16.00, qty: 1 }
          ]
        }
      ]
    },
    {
      name: 'Charity Roadshow Booth',
      eventType: 'retail',
      isOpen: true,
      closingDate: '',
      paynowNumber: '91234567',
      banner: makeSvgCard('Charity Roadshow Booth', 'On-Site Merchandise & Instant Checkout', '#0369a1', '#06b6d4', '🛍️'),
      infoHtml: '<p>Walk-in roadshow booth orders! Pay via PayNow or cash on the spot at our booth.</p>',
      emailProcessing: 'Thanks for visiting our Charity Roadshow Booth!',
      emailConfirmed: 'Payment confirmed for your roadshow purchase!',
      emailFooter: 'Fundraising Hub Roadshow Team (Local Simulation)',
      products: [
        { id: 'prod_rd_1', name: 'Limited Edition Charity Tote Bag', description: 'Heavyweight 12oz organic cotton canvas tote with original artwork.', price: 14.00, emoji: '👜', bg1: '#0284c7', bg2: '#38bdf8' },
        { id: 'prod_rd_2', name: 'Enamel Support Pin Set (3 pcs)', description: 'Collectible gold-plated lapel pins.', price: 10.00, emoji: '✨', bg1: '#7c2d12', bg2: '#f97316' }
      ],
      sampleOrders: []
    }
  ];

  // Create disk structure first
  const storeMeta = [];
  for (const def of storeDefs) {
    const storeDir = path.join(DRIVE_FILES_ROOT, def.name);
    const productsDir = path.join(storeDir, 'Products');
    ensureDir(storeDir);
    ensureDir(productsDir);

    const bannerFileName = 'Banner_Seed.svg';
    fs.writeFileSync(path.join(storeDir, bannerFileName), def.banner, 'utf8');

    const receiptFileName = 'Payment_Sample_Receipt.svg';
    fs.writeFileSync(
      path.join(storeDir, receiptFileName),
      makeSvgCard('PayNow Transfer Receipt', 'Ref: Verified Local Demo Receipt', '#065f46', '#10b981', '✅', 600, 360),
      'utf8'
    );

    const productRecords = [];
    for (const p of def.products) {
      const imgName = `${p.id}.svg`;
      fs.writeFileSync(
        path.join(productsDir, imgName),
        makeSvgCard(p.name, `$${p.price.toFixed(2)}`, p.bg1, p.bg2, p.emoji, 500, 500),
        'utf8'
      );
      productRecords.push({
        ...p,
        imgFileName: imgName
      });
    }

    const orderSheetFileName = `${def.name} Orders${SHEET_EXT}`;
    writeWorkbook(path.join(storeDir, orderSheetFileName), `${def.name} Orders`, [
      { name: 'Orders', rows: [ORDER_HEADERS] }
    ]);

    storeMeta.push({
      def,
      storeDir,
      productsDir,
      bannerFileName,
      receiptFileName,
      orderSheetFileName,
      productRecords
    });
  }

  // Sync index so every created folder, image, and sheet receives a deterministic Drive ID
  const store = new LocalDriveStore();
  store.syncIndexWithDisk();

  const registryRows = [STORES_REGISTRY_HEADERS];

  for (const m of storeMeta) {
    const folderRec = store.getEntryByRelPath(m.def.name);
    const bannerRec = store.getEntryByRelPath(`${m.def.name}/${m.bannerFileName}`);
    const receiptRec = store.getEntryByRelPath(`${m.def.name}/${m.receiptFileName}`);
    const sheetRec = store.getEntryByRelPath(`${m.def.name}/${m.orderSheetFileName}`);

    // Write products.json with real local Drive imageIds
    const productsJson = m.productRecords.map(p => {
      const imgRec = store.getEntryByRelPath(`${m.def.name}/Products/${p.imgFileName}`);
      return {
        id: p.id,
        name: p.name,
        description: p.description,
        price: p.price,
        imageId: imgRec ? imgRec.id : '',
        isAvailable: p.isAvailable !== false,
        stockLimit: p.stockLimit || null
      };
    });
    fs.writeFileSync(
      path.join(m.productsDir, 'products.json'),
      JSON.stringify(productsJson, null, 2),
      'utf8'
    );

    // Populate Orders sheet with sample orders linking to the real local receipt URL
    const receiptUrl = receiptRec
      ? store.getFileById(receiptRec.id).getUrl()
      : 'No Image';
    const orderRows = [ORDER_HEADERS];
    for (const o of m.def.sampleOrders) {
      for (const item of o.items) {
        orderRows.push([
          o.orderId,
          o.date,
          item.name,
          item.price,
          item.qty,
          item.price * item.qty,
          o.customer,
          o.contact,
          o.email,
          o.hasReceipt ? receiptUrl : 'No Image',
          o.status,
          o.custType,
          o.custRelationName,
          o.paid,
          o.remarks
        ]);
      }
    }
    writeWorkbook(
      path.join(m.storeDir, m.orderSheetFileName),
      `${m.def.name} Orders`,
      [{ name: 'Orders', rows: orderRows }]
    );

    registryRows.push([
      folderRec.id,
      m.def.name,
      m.def.eventType,
      m.def.isOpen,
      m.def.closingDate,
      m.def.paynowNumber,
      bannerRec ? bannerRec.id : '',
      m.def.infoHtml,
      m.def.emailProcessing,
      m.def.emailConfirmed,
      m.def.emailFooter,
      '',
      '',
      '',
      '',
      sheetRec ? sheetRec.id : '',
      m.def.supportWhatsApp || '91234567'
    ]);
  }

  // Write Stores_Registry.sheet.json
  writeWorkbook(registryPath, 'Stores_Registry', [
    { name: 'Stores', rows: registryRows }
  ]);

  // Write default ScriptProperties & empty sent emails log
  store.writeProperties({ 'Admin Password': 'admin123' });
  fs.writeFileSync(EMAILS_PATH, JSON.stringify([], null, 2), 'utf8');
  store.syncIndexWithDisk();

  return { seeded: true, driveRoot: DRIVE_FILES_ROOT, stores: storeMeta.length };
}

// Allow running directly via CLI: node local-dev/seed-drive.js [--force]
const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  const force = process.argv.includes('--force');
  const res = seedLocalDrive({ force });
  console.log(res.seeded
    ? `[LOCAL DRIVE] Seeded clean Canvassing Drive & Sheets (${res.stores} stores) at ${res.driveRoot}`
    : `[LOCAL DRIVE] Already exists at ${res.driveRoot} (pass --force to overwrite)`);
}
