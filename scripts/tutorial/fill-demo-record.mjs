// Records the document-filling demo clean (no captions) as 1080x1920 frames plus a timeline.
// Run: node fill-demo-record.mjs   → raw/fill-demo/  then: python3 fill-demo-build.py
// TAIL=1 films only the drag and download again, on the signed document (no Copilot calls).
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { chromium } from "playwright";

const BASE = "http://localhost:8069";
const HERE = new URL(".", import.meta.url).pathname;
const TAIL = !!process.env.TAIL;
const OUT = HERE + (TAIL ? "raw/fill-demo-tail/" : "raw/fill-demo/");
const ASSETS = HERE + "fill-demo-assets/";
const CLIENT = process.env.HOME + "/projects/ordomatics/clients/smartacus/odoo";
const env = Object.fromEntries(fs.readFileSync(CLIENT + "/.env", "utf8").split("\n")
    .map((l) => l.match(/^([A-Z0-9_]+)=(.*)$/)).filter(Boolean).map((m) => [m[1], m[2]]));

// A clean workspace for the demo user.
const shellEnv = { ...process.env };
for (const k of ["DB_NAME", "DB_USER", "DB_PASSWORD", "DB_HOST"]) delete shellEnv[k];
if (!TAIL) execFileSync("docker", ["compose", "exec", "-T", "odoo", "odoo", "shell", "-d", "smartacus", "--no-http"], {
    cwd: CLIENT, env: shellEnv, stdio: ["pipe", "ignore", "ignore"],
    input: `u = env["res.users"].search([("login","=",${JSON.stringify(env.TUTORIAL_DEMO_EMAIL)})]); assert u.share and len(u) == 1
env["dms.file"].sudo().search([("create_uid","=",u.id)]).unlink()
u.set_editor_settings({"typing_speed": "normal"}); env.cr.commit()\n`,
});

fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT + "frames", { recursive: true });
const browser = await chromium.launch({ channel: "chrome", args: ["--lang=fr-FR", "--force-device-scale-factor=2.5"] });
const options = { viewport: { width: 432, height: 768 }, deviceScaleFactor: 2.5, isMobile: true, hasTouch: true, locale: "fr-FR" };
const login = await browser.newContext(options);
const l = await login.newPage();
await l.goto(BASE + "/web/login?db=smartacus");
await l.fill("input[name=login]", env.TUTORIAL_DEMO_EMAIL);
await l.fill("input[name=password]", env.TUTORIAL_DEMO_PASSWORD);
await l.press("input[name=password]", "Enter");
await l.waitForLoadState("networkidle");
const storageState = await login.storageState();
await login.close();

const context = await browser.newContext({ ...options, storageState, acceptDownloads: true });
await context.addInitScript(() => {
    window.__tap = (x, y) => {
        const d = document.createElement("div");
        d.className = "__finger";
        d.style.cssText = `position:fixed;left:${x - 22}px;top:${y - 22}px;width:44px;height:44px;border-radius:50%;background:rgba(40,100,235,.35);border:2px solid #2864eb;z-index:2147483647;pointer-events:none;transition:opacity .35s,transform .35s`;
        document.documentElement.appendChild(d);
        return d;
    };
});
const page = await context.newPage();
const timeline = { frames: [], marks: [], fast: [] };
const now = () => Date.now() / 1000;
const cdp = await context.newCDPSession(page);
cdp.on("Page.screencastFrame", (f) => {
    const name = String(timeline.frames.length).padStart(5, "0") + ".jpg";
    fs.writeFileSync(OUT + "frames/" + name, Buffer.from(f.data, "base64"));
    timeline.frames.push([name, f.metadata.timestamp]);
    cdp.send("Page.screencastFrameAck", { sessionId: f.sessionId }).catch(() => {});
});
const pause = (ms) => page.waitForTimeout(ms);
const save = () => { timeline.end = now(); fs.writeFileSync(OUT + "timeline.json", JSON.stringify(timeline)); };
const mark = (id) => { timeline.marks.push([id, now()]); console.log("scene", id); save(); };
let fastFrom = null;
const fast = (factor) => {
    if (fastFrom) timeline.fast.push([fastFrom[0], now(), fastFrom[1]]);
    fastFrom = factor ? [now(), factor] : null;
};
async function tap(locator) {
    await locator.waitFor({ state: "visible", timeout: 60000 });
    const b = await locator.boundingBox();
    const x = b.x + b.width / 2, y = b.y + b.height / 2;
    await page.evaluate(([x, y]) => { const d = window.__tap(x, y); setTimeout(() => { d.style.opacity = 0; d.style.transform = "scale(1.6)"; }, 220); setTimeout(() => d.remove(), 650); }, [x, y]);
    await pause(350);
    await locator.tap();
    await pause(450);
}
const mic = page.locator('button[title="Message vocal"]');
const copilot = page.locator('button[title="Copilot"]').first();
const input = page.getByPlaceholder("Demander à Copilot...");
const docHtml = () => page.evaluate(() => document.querySelector(".ProseMirror")?.innerHTML.length + ":" + document.querySelector(".ProseMirror")?.innerText);
async function ask(text, file, { newSheet = true } = {}) {
    if (newSheet) await tap(copilot);
    if (file) {
        const chooser = page.waitForEvent("filechooser");
        await tap(page.locator('button[title="Joindre un fichier"]'));
        await (await chooser).setFiles(ASSETS + file);
        await pause(1500);
    }
    await tap(input);
    await input.pressSequentially(text, { delay: 28 });
    await pause(900);
    await tap(page.locator('button[title="Envoyer"]'));
    await pause(900);
    await tap(copilot); // close the sheet to watch the document
    fast(5);
    let prev = await docHtml(), changed = false;
    for (let i = 0; i < 240 && !changed; i++) {
        await pause(250);
        changed = (await docHtml()) !== prev || !(await mic.isDisabled());
    }
    fast(null);
    let still = 0;
    prev = await docHtml();
    for (let i = 0; i < 600 && (still < 10 || (await mic.isDisabled())); i++) {
        await pause(300);
        const cur = await docHtml();
        still = cur === prev ? still + 1 : 0;
        prev = cur;
        if (still === 10 && (await mic.isDisabled())) fast(4);
    }
    fast(null);
    await pause(1200);
}
async function showReply(name) {
    await tap(copilot);
    await pause(3500);
    await page.screenshot({ path: OUT + name + ".png" });
}

try {
    await page.goto(BASE + "/editor", { waitUntil: "networkidle" });
    await pause(1500);
    if (TAIL) {
        await page.getByText("Contrat de prestation (exemple).pdf").first().waitFor({ state: "attached" });
        if (!(await page.locator(".ProseMirror").isVisible())) {
            if (!(await page.getByText("Contrat de prestation (exemple).pdf").first().isVisible()))
                await page.getByTitle("Documents").last().tap();
            await page.getByText("Contrat de prestation (exemple).pdf").first().tap();
        }
        await pause(2000);
        if (!(await page.locator(".ProseMirror").isVisible())) await page.locator('button.rb-btn[title="Modifier"]').first().tap();
        await page.locator(".ProseMirror img").last().waitFor();
        await pause(2000);
    }
    await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: 1080, maxHeight: 1920 });
    if (!TAIL) {
    mark("import");
    await pause(1200);
    await tap(page.locator('button[title="Importer"]').first());
    const chooser = page.waitForEvent("filechooser");
    await tap(page.getByText("Choisir un fichier"));
    await (await chooser).setFiles(ASSETS + "Contrat de prestation (exemple).pdf");
    fast(3);
    const edit = page.locator('button.rb-btn[title="Modifier"]').first();
    await edit.waitFor({ timeout: 60000 });
    fast(null);
    await pause(2500);
    mark("extract");
    await tap(edit);
    await page.locator(".ProseMirror").getByText("ENTRE LES SOUSSIGNÉS").waitFor({ timeout: 120000 });
    await pause(3500);

    mark("fill");
    await ask("Remplis le contrat avec ma pièce d'identité. RCCM SN-DKR-2024-B-1234, NINEA 004512345, adresse : Sacré-Cœur 3, Dakar. Formule Complète, 75 000 FCFA par mois, à partir du 1er janvier 2027.", "passeport.png");
    await page.screenshot({ path: OUT + "after-fill.png" });
    mark("missing");
    await showReply("reply-1");
    await ask("Fait à Dakar, date d'aujourd'hui.", null, { newSheet: false });
    await page.screenshot({ path: OUT + "after-confirm.png" });

    mark("sign");
    await ask("Voici ma signature, place-la.", "signature.png");
    await page.screenshot({ path: OUT + "after-sign.png" });
    mark("resize");
    await ask("Un peu plus grande.");
    await page.screenshot({ path: OUT + "after-resize.png" });

    }
    mark("drag");
    const sig = page.locator(".ProseMirror img[data-field], .ProseMirror img[data-free]").last();
    await page.evaluate(() => document.querySelector(".ProseMirror").setAttribute("spellcheck", "false"));
    await sig.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await pause(1200);
    await tap(sig);
    const b = await sig.boundingBox();
    let x = b.x + b.width / 2, y = b.y + b.height / 2;
    const dot = await page.evaluateHandle(([x, y]) => window.__tap(x, y), [x, y]);
    const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
    await touch("touchStart", x, y);
    await pause(300);
    const dy = 15; // down, clear of the column heading
    for (let i = 1; i <= 36; i++) {
        const nx = x + (4 * i) / 36, ny = y + (dy * i) / 36;
        await touch("touchMove", nx, ny);
        await dot.evaluate((d, [x, y]) => { d.style.left = x - 22 + "px"; d.style.top = y - 22 + "px"; }, [nx, ny]);
        await pause(35);
    }
    await pause(400);
    await touch("touchEnd");
    await dot.evaluate((d) => d.remove());
    await pause(1000);
    await page.touchscreen.tap(380, 200); // deselect
    await pause(2000);
    await page.screenshot({ path: OUT + "after-drag.png" });

    mark("preview");
    await tap(page.locator('button[title="Aperçu"]').first());
    fast(4);
    await pause(7000);
    fast(null);
    await pause(1500);
    mark("export");
    await tap(page.locator('button[title="Exporter"]').first());
    await pause(900);
    const download = page.waitForEvent("download", { timeout: 90000 });
    download.catch(() => {});
    await tap(page.getByText("Télécharger le document"));
    await pause(2500);
    await page.screenshot({ path: OUT + "export.png" });
    const file = await download.catch(async (e) => { await page.screenshot({ path: OUT + "export-stuck.png" }); throw e; });
    await file.saveAs(OUT + "download-" + file.suggestedFilename());
    console.log("downloaded", file.suggestedFilename());
    mark("end");
} finally {
    fast(null);
    save();
    await page.screenshot({ path: OUT + "last.png" }).catch(() => {});
    await browser.close();
    console.log("frames", timeline.frames.length);
}
