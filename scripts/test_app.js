const { chromium } = require('playwright');
const SCR = '/tmp/claude-0/-home-user-Tita/7f35ed6e-fed5-5df0-b59e-42cec1f336f3/scratchpad';

(async () => {
  const browser = await chromium.launch({
    executablePath: '/opt/pw-browsers/chromium-1194/chrome-linux/chrome',
    headless: true,
    args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const page = await browser.newPage({ viewport: { width: 1100, height: 950 } });
  const errors = [];
  page.on('pageerror', err => errors.push(`[pageerror] ${err.message}`));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(`[console:error] ${msg.text()}`); });
  page.on('dialog', d => d.dismiss().catch(() => {}));

  await page.goto('http://localhost:8811/index.html');
  await page.waitForTimeout(300);

  await page.fill('#loginUsername', 'admin');
  await page.fill('#loginPassword', 'admin123');
  await page.click('#btnLogin');
  await page.waitForTimeout(300);

  await page.fill('#pwdNew', 'admin1234');
  await page.fill('#pwdNew2', 'admin1234');
  await page.click('#btnPwdSave');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SCR}/03-app-scanner-admin.png` });

  await page.click('#btnNewNoBarcode');
  await page.waitForTimeout(200);
  const barcode = await page.$eval('#f_barcode', el => el.value);
  console.log('Generated barcode:', barcode);
  await page.fill('#f_name', 'Savon 100g');
  await page.fill('#f_price', '250');
  await page.fill('#f_qty', '30');
  await page.click('#btnSaveNew');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCR}/04-item-created.png` });

  await page.click('.tab-btn[data-view="facturation"]');
  await page.waitForTimeout(200);
  await page.fill('#invoiceInput', barcode);
  await page.press('#invoiceInput', 'Enter');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCR}/05-cart.png` });

  await page.click('#btnValidateSale');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SCR}/06-sale-done.png` });

  const receiptHTML = await page.$eval('#printLabel', el => el.innerHTML);
  console.log('Receipt contains "bientôt":', receiptHTML.includes('bientôt'));
  console.log('Receipt contains old text:', receiptHTML.includes('Merci de votre visite'));

  await page.click('.tab-btn[data-view="inventaire"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCR}/07-inventaire-admin.png` });

  await page.click('.tab-btn[data-view="comptes"]');
  await page.waitForTimeout(200);
  await page.fill('#nu_username', 'caissier1');
  await page.fill('#nu_display', 'Caissier Un');
  await page.fill('#nu_password', 'caisse123');
  await page.selectOption('#nu_role', 'user');
  await page.click('#btnCreateUser');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCR}/08-comptes-admin.png` });

  await page.click('#btnLogout');
  await page.waitForTimeout(300);
  await page.fill('#loginUsername', 'caissier1');
  await page.fill('#loginPassword', 'caisse123');
  await page.click('#btnLogin');
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SCR}/09-scanner-user.png` });

  await page.fill('#scanInput', barcode);
  await page.press('#scanInput', 'Enter');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCR}/10-itemcard-user.png` });

  await page.click('.tab-btn[data-view="inventaire"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SCR}/11-inventaire-user.png` });

  const comptesVisible = await page.$eval('.tab-btn[data-view="comptes"]', el => !el.classList.contains('hidden'));
  console.log('Comptes tab visible to user (should be false):', comptesVisible);
  const exportVisible = await page.$eval('#btnExportExcel', el => !el.classList.contains('hidden'));
  console.log('Export button visible to user (should be false):', exportVisible);
  const editBtnCount = await page.$$eval('#btnEditItem', els => els.length);
  console.log('Edit button present for user (should be 0):', editBtnCount);

  console.log('--- ERRORS ---');
  console.log(errors.length ? errors.join('\n') : '(none)');

  await browser.close();
})();
