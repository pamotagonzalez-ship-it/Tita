// Génère l'icône de l'application (PNG haute résolution) à partir du logo SVG,
// en utilisant le Chromium pré-installé (via Playwright) — pas de dépendance réseau.
const path = require("path");
const { chromium } = require("playwright");

const OUT = path.join(__dirname, "..", "web", "assets", "icon-1024.png");

const html = `
<!doctype html><html><head><style>
  html,body{margin:0;padding:0;}
  .icon{
    width:1024px;height:1024px;
    background:linear-gradient(160deg,#E8A33D 0%,#C6821F 100%);
    display:flex;align-items:center;justify-content:center;
    border-radius:200px;
  }
  svg{width:620px;height:620px;}
</style></head>
<body>
  <div class="icon">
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

(async () => {
  const browser = await chromium.launch({
    executablePath: "/opt/pw-browsers/chromium-1194/chrome-linux/chrome",
    headless: true,
    args: ["--no-sandbox"],
  });
  const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
  await page.setContent(html);
  const el = await page.$(".icon");
  await el.screenshot({ path: OUT });
  await browser.close();
  console.log("Icône générée :", OUT);
})();
