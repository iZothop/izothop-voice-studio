import { chromium } from "playwright";
import { writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";

const WORDS = 3000;
const CPU = 6;
const VIEWPORT = { width: 430, height: 932, deviceScaleFactor: 3 };
const OUT = "/tmp/sonara-181-bench.json";

const html = `<!doctype html>
<html lang="ru">
<meta charset="utf-8">
<title>SONARA transcript scroll bench</title>
<style>
  html,body{margin:0;height:100%;background:#0c0c0d;color:#f3f1ec;font:16px/1.45 system-ui}
  #main{height:100vh;overflow-y:auto;overscroll-behavior:contain;padding:16px;overflow-anchor:none}
  button.w{border:0;background:transparent;color:#f3f1ec;border-radius:6px;padding:2px 2px;text-align:left;font:inherit}
  button.w.on{background:#c45c4a;color:#f3f1ec}
  .transcript-chunk{display:block;width:100%;content-visibility:auto;contain-intrinsic-block-size:auto 120px}
  .tw{display:inline-block;border-radius:6px;padding:2px 2px}
  .tw.is-current{background:#c45c4a;color:#f3f1ec}
  p.row{display:flex;flex-wrap:wrap;gap:4px 4px;margin:0 0 8px}
</style>
<div id="main"></div>
<script>
const WORDS = ${WORDS};
const words = Array.from({length: WORDS}, (_,i) => ({
  text: "слово" + (i % 97),
  start: i * 0.4,
  end: i * 0.4 + 0.34,
  speaker: Math.floor(i / 400)
}));

function startObserver() {
  const longTasks = [];
  const obs = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) longTasks.push({ d: e.duration, t: e.startTime });
  });
  try { obs.observe({ type: "longtask", buffered: false }); } catch (e) {}
  return { longTasks, obs };
}

function summarize(long, elapsed, extra) {
  const total = long.reduce((s, x) => s + x.d, 0);
  const blocking = long.reduce((s, x) => s + Math.max(0, x.d - 50), 0);
  return Object.assign({
    elapsedMs: Math.round(elapsed),
    longTaskCount: long.length,
    longTaskTotalMs: Math.round(total),
    maxLongTaskMs: long.length ? Math.round(Math.max.apply(null, long.map((x) => x.d))) : 0,
    totalBlockingMs: Math.round(blocking),
  }, extra);
}

function renderOld(root) {
  root.innerHTML = "";
  const wrap = document.createElement("div");
  let i = 0;
  while (i < words.length) {
    const speaker = words[i].speaker;
    const p = document.createElement("p");
    p.className = "row";
    while (i < words.length && words[i].speaker === speaker) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "w";
      b.dataset.i = String(i);
      b.textContent = words[i].text;
      b.addEventListener("click", function () {});
      p.appendChild(b);
      i++;
    }
    wrap.appendChild(p);
  }
  root.appendChild(wrap);
}

function renderNew(root) {
  root.innerHTML = "";
  const wrap = document.createElement("div");
  wrap.addEventListener("click", function (e) { e.target.closest("[data-i]"); });
  const size = 80;
  for (let start = 0; start < words.length; start += size) {
    const chunk = document.createElement("div");
    chunk.className = "transcript-chunk";
    const p = document.createElement("p");
    p.className = "row";
    const end = Math.min(words.length, start + size);
    for (let i = start; i < end; i++) {
      const s = document.createElement("span");
      s.dataset.i = String(i);
      s.className = "tw";
      s.textContent = words[i].text;
      p.appendChild(s);
    }
    chunk.appendChild(p);
    wrap.appendChild(chunk);
  }
  root.appendChild(wrap);
}

async function swipe(main, duration) {
  const max = Math.max(0, main.scrollHeight - main.clientHeight);
  const t0 = performance.now();
  const frames = [];
  while (performance.now() - t0 < duration) {
    const p = Math.min(1, (performance.now() - t0) / duration);
    const ft0 = performance.now();
    main.scrollTop = max * p;
    await new Promise(function (r) { requestAnimationFrame(r); });
    frames.push(performance.now() - ft0);
  }
  return frames;
}

window.runMode = async function (mode) {
  const main = document.getElementById("main");
  const mem0 = performance.memory ? performance.memory.usedJSHeapSize : null;
  const renderObs = startObserver();
  const tRender0 = performance.now();
  if (mode === "old") renderOld(main);
  else renderNew(main);
  await new Promise(function (r) { requestAnimationFrame(function () { requestAnimationFrame(r); }); });
  const renderMs = performance.now() - tRender0;
  try { renderObs.obs.disconnect(); } catch (e) {}
  const heapRender = performance.memory ? performance.memory.usedJSHeapSize : null;

  const scrollObs = startObserver();
  const tScroll0 = performance.now();
  var current = 0;
  var prev = null;
  const playing = setInterval(function () {
    current = (current + 3) % words.length;
    if (mode === "old") {
      const all = main.querySelectorAll("button.w");
      for (var i = 0; i < all.length; i++) {
        all[i].className = Number(all[i].dataset.i) === current ? "w on" : "w";
      }
      const el = main.querySelector('[data-i="'+current+'"]');
      if (el) { el.scrollIntoView({ block: "nearest", inline: "nearest" }); prev = el; }
    } else {
      if (prev) prev.classList.remove("is-current");
      const el = main.querySelector('[data-i="'+current+'"]');
      if (el) { el.classList.add("is-current"); prev = el; }
    }
  }, 80);
  const frames = await swipe(main, 3000);
  clearInterval(playing);
  const scrollElapsed = performance.now() - tScroll0;
  try { scrollObs.obs.disconnect(); } catch (e) {}
  const heapEnd = performance.memory ? performance.memory.usedJSHeapSize : null;
  const slow = frames.filter(function (d) { return d > 50; });
  return summarize(scrollObs.longTasks, scrollElapsed, {
    mode: mode,
    renderMs: Math.round(renderMs),
    renderLongTaskCount: renderObs.longTasks.length,
    renderLongTaskTotalMs: Math.round(renderObs.longTasks.reduce(function (s,x) { return s + x.d; }, 0)),
    renderMaxLongTaskMs: renderObs.longTasks.length ? Math.round(Math.max.apply(null, renderObs.longTasks.map(function (x) { return x.d; }))) : 0,
    frameCount: frames.length,
    slowFrameCount: slow.length,
    maxFrameMs: frames.length ? Math.round(Math.max.apply(null, frames)) : 0,
    avgFrameMs: frames.length ? +(frames.reduce(function (s,x) { return s + x; }, 0) / frames.length).toFixed(1) : 0,
    heapBeforeMb: mem0 != null ? +(mem0 / 1048576).toFixed(2) : null,
    heapAfterRenderMb: heapRender != null ? +(heapRender / 1048576).toFixed(2) : null,
    heapAfterScrollMb: heapEnd != null ? +(heapEnd / 1048576).toFixed(2) : null,
    wordCount: WORDS,
    nodeCount: document.querySelectorAll("#main *").length,
    scrollHeight: main.scrollHeight,
    firstChunkHeight: (main.querySelector(".transcript-chunk, p.row") || {}).offsetHeight || 0
  });
};
</script>
</html>`;

const htmlPath = "/tmp/sonara-181-bench.html";
writeFileSync(htmlPath, html);

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/google-chrome-stable",
  headless: true,
  args: ["--disable-dev-shm-usage", "--no-sandbox"],
});

async function run(mode) {
  const context = await browser.newContext({
    viewport: { width: VIEWPORT.width, height: VIEWPORT.height },
    deviceScaleFactor: VIEWPORT.deviceScaleFactor,
    isMobile: true,
    hasTouch: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 12; HUAWEI Pura 80) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
  });
  const page = await context.newPage();
  page.on("pageerror", (err) => console.error("PAGEERROR", mode, err));
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setCPUThrottlingRate", { rate: CPU });
  await page.goto("file://" + htmlPath, { waitUntil: "load" });
  await page.waitForFunction(() => typeof window.runMode === "function");
  let heapBefore = null;
  let heapAfter = null;
  try {
    heapBefore = await client.send("Runtime.getHeapUsage");
  } catch {}
  const result = await page.evaluate(async (m) => window.runMode(m), mode);
  try {
    heapAfter = await client.send("Runtime.getHeapUsage");
  } catch {}
  if (heapBefore && heapAfter) {
    result.cdpHeapBeforeMb = +(heapBefore.usedSize / 1048576).toFixed(2);
    result.cdpHeapAfterMb = +(heapAfter.usedSize / 1048576).toFixed(2);
    result.cdpHeapTotalAfterMb = +(heapAfter.totalSize / 1048576).toFixed(2);
  }
  await context.close();
  return result;
}

const old = await run("old");
const next = await run("new");
await browser.close();

const report = {
  when: new Date().toISOString(),
  setup: { words: WORDS, cpuThrottle: CPU, viewport: VIEWPORT },
  old,
  new: next,
};
mkdirSync(path.dirname(OUT), { recursive: true });
writeFileSync(OUT, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
