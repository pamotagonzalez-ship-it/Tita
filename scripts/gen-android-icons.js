// Génère les icônes Android (legacy + adaptive) localement, sans dépendance réseau.
const path = require("path");
const fs = require("fs");
const sharp = require("sharp");
const { chromium } = require("playwright");

const ROOT = path.join(__dirname, "..");
const RES = path.join(ROOT, "android", "app", "src", "main", "res");

const LEGACY_SIZES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
const FOREGROUND_SIZES = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };

const foregroundHTML = `
<!doctype html><html><head><style>
  html,body{margin:0;padding:0;background:transparent;}
  .wrap{width:1024px;height:1024px;display:flex;align-items:center;justify-content:center;}
  svg{width:440px;height:440px;}
</style></head>
<body>
  <div class="wrap">
    <svg viewBox="0 0 34 34">
      <rect x="2" y="4" width="3" height="26" fill="#1B1F24"/>
      <rect x="7" y="4" width="1.5" height="26" fill="#1B1F24"/>
      <rect x="10" y="4" width="4" height="26" fill="#1B1F24"/>
      <rect x="16" y="4" width="1.5" height="26" fill="#1B1F24"/>
      <rect x="19" y="4" width="2.5" height="26" fill="#1B1F24"/>
      <rect x="24" y="4" width="1.5" height="26" fill="#1B1F24"/>
      <rect x="27" y="4" width="4" height="26" fill="#1B1F24"/>
    </svg>
  </div>
</body></html>`;

async function generateForegroundSource() {
  const browser = await chromium.launch({
    executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(foregroundHTML);
  const out = path.join(ROOT, "assets-source", "foreground-1024.png");
  await page.screenshot({ path: out, omitBackground: true });
  await browser.close();
  return out;
}

(async () => {
  const legacySrc = path.join(ROOT, "web", "assets", "icon-1024.png");
  const foregroundSrc = await generateForegroundSource();

  for (const [density, size] of Object.entries(LEGACY_SIZES)) {
    const dir = path.join(RES, `mipmap-${density}`);
    fs.mkdirSync(dir, { recursive: true });
    await sharp(legacySrc).resize(size, size).png().toFile(path.join(dir, "ic_launcher.png"));
    await sharp(legacySrc).resize(size, size).png().toFile(path.join(dir, "ic_launcher_round.png"));
  }
  for (const [density, size] of Object.entries(FOREGROUND_SIZES)) {
    const dir = path.join(RES, `mipmap-${density}`);
    fs.mkdirSync(dir, { recursive: true });
    await sharp(foregroundSrc).resize(size, size).png().toFile(path.join(dir, "ic_launcher_foreground.png"));
  }

  // Icône du Play Store (512x512)
  await sharp(legacySrc).resize(512, 512).png().toFile(path.join(ROOT, "assets-source", "playstore-icon-512.png"));

  console.log("Icônes Android générées.");
})();
