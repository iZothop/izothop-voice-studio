import { writeFileSync } from "node:fs";
import { chromium } from "playwright";

const MARK = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="SIZE" height="SIZE">
  <rect width="100" height="100" fill="#0c0c0d"/>
  <rect x="38" y="20" width="24" height="40" rx="12" fill="#c9cfd8"/>
  <rect x="46.5" y="28" width="7" height="24" rx="3.5" fill="#f3f1ec"/>
  <rect x="48" y="60" width="4" height="12" fill="#c9cfd8"/>
  <rect x="30" y="73" width="40" height="6" rx="3" fill="#c45c4a"/>
</svg>`;

async function raster(size, out) {
  const browser = await chromium.launch({ args: ["--font-render-hinting=none"] });
  try {
    const page = await browser.newPage({
      viewport: { width: size, height: size },
      deviceScaleFactor: 1,
    });
    await page.setContent(
      `<!doctype html><html><head><style>
        html,body{margin:0;padding:0;background:#0c0c0d;width:${size}px;height:${size}px;overflow:hidden}
        svg{display:block}
      </style></head><body>${MARK.replaceAll("SIZE", String(size))}</body></html>`,
      { waitUntil: "load" },
    );
    const buf = await page.screenshot({ type: "png", omitBackground: false });
    writeFileSync(out, buf);
  } finally {
    await browser.close();
  }
}

await raster(180, "public/apple-touch-icon.png");
await raster(192, "public/icon-192.png");
await raster(512, "public/icon-512.png");
console.log("wrote apple-touch-icon.png, icon-192.png, icon-512.png");
