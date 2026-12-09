// Fictional ID and signature for the document-filling demo.
import { chromium } from "playwright";
const dir = new URL(".", import.meta.url).pathname;
const rows = [["Nom / Surname", "DIALLO"], ["Prénoms / Given names", "FATOU BINTA"], ["Date de naissance", "12/03/1990"],
    ["Lieu de naissance", "THIÈS"], ["N° du passeport", "A00123456"], ["Date d'expiration", "11/03/2031"]];
const id = `<body style="margin:0;font-family:sans-serif;width:720px;background:#e3edf7">
<div style="background:#1f3c6e;color:#fff;padding:18px;font-size:22px">SPECIMEN — PASSEPORT FICTIF — NE PAS UTILISER</div>
<div style="display:flex;gap:24px;padding:24px"><div style="width:180px;height:230px;background:#bfc9d4;display:flex;align-items:center;justify-content:center;color:#555">PHOTO</div>
<div>${rows.map(([k, v]) => `<div style="font-size:14px;color:#555">${k}</div><div style="font-size:22px;margin-bottom:8px">${v}</div>`).join("")}</div></div></body>`;
const sig = `<link href="https://fonts.googleapis.com/css2?family=Mrs+Saint+Delafield&display=swap" rel="stylesheet">
<body style="margin:0;background:#fff;width:520px;height:230px"><svg width="520" height="230"><text x="40" y="140" font-family="'Mrs Saint Delafield'" font-size="112" fill="#1b2a6b">Fatou Diallo</text>
<path d="M50 178 C170 150 300 196 470 150" fill="none" stroke="#1b2a6b" stroke-width="3" stroke-linecap="round"/></svg></body>`;
const b = await chromium.launch({ channel: "chrome" });
for (const [name, html, w, h] of [["passeport.png", id, 720, 440], ["signature.png", sig, 520, 230]]) {
    const p = await b.newPage({ viewport: { width: w, height: h } });
    await p.setContent(html, { waitUntil: "networkidle" });
    await p.evaluate(() => document.fonts.ready);
    await p.screenshot({ path: dir + name });
}
await b.close();
