// Optional acceptance suite. Only ever visit the isolated demo started here.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const { chromium } = require("playwright");

async function run() {
  const demo = spawn(process.execPath, ["src/demo.js"], {
    env: { ...process.env, SYNAPSE_PORT: "0" }, stdio: ["ignore", "pipe", "inherit"],
  });
  let browser, page;
  try {
    let url;
    for await (const line of createInterface({ input: demo.stdout })) {
      url = line.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) break;
    }
    assert.ok(url, "Demo did not start");
    browser = await chromium.launch({ channel: process.env.BROWSER_CHANNEL || "chrome" });
    const context = await browser.newContext({ viewport: { width: 1440, height: 980 } });
    page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    page.on("console", m => { if (m.type() === "error") errors.push(m.text()); });
    const click = q => page.locator(q).first().click();
    const action = id => click(`[data-action="${id}"]`);
    const go = id => click(`nav a[href="#${id}"]`);
    const visible = q => page.locator(q).first().waitFor({ state: "visible" });
    const contains = (q, text) => page.locator(q).filter({ hasText: text }).first().waitFor();
    const close = () => page.keyboard.press("Escape");
    const save = async text => {
      await page.fill("#draft", text);
      await page.press("#draft","Enter");
    };
    const screenshot = async name => {
      if (!process.argv.includes("--screenshots")) return;
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      await page.screenshot({path: "docs/" + name + ".png", animations: "disabled"});
    };
    await page.goto(url);
    await visible(".event");
    await contains(".profile", "Demo workspace");
    await screenshot("today");
    await action("settings");
    await page.selectOption("[name=theme]", "dark");
    await click("#settings-form button");
    await screenshot("today-dark");
    await action("settings");
    await page.selectOption("[name=theme]", "light");
    await click("#settings-form button");
    await action("schedule");
    await page.waitForFunction(() => document.activeElement.id === "draft");
    assert.match(await page.inputValue("#draft"), /^\d{4}-\d{2}-\d{2} /);
    await page.fill("#draft", "");
    await action("mode");
    await click('[data-action=setMode][data-value=Auto]');
    await action("brief");
    await contains("#brief", "Product sync");
    await close();
    await action("examples");
    await click('[data-action=example][data-value=Thought]');
    await page.waitForFunction(() => document.activeElement.id === "draft");
    await page.fill("#draft", "");
    await action("mode");
    await click('[data-action=setMode][data-value=Thought]');
    await save("Dinner tomorrow at 8pm [[studio-journal]] #ideas");
    await contains(".receipt", "Thoughts");
    await page.keyboard.press("Control+k");
    await page.fill("#query","dinner");
    await page.press("#query","Enter");
    await contains("#modal-title","Dinner");
    await click("dialog summary");
    await contains("details","Dinner tomorrow at 8pm");
    await action("pin");
    await close();
    await contains("nav button", "Dinner");
    await click("#feedback [data-action=undo]");
    await action("confirmUndo");
    await contains("#toast", "undone");
    assert.equal(await page.locator("nav button").filter({hasText:"Dinner"}).count(),0);
    console.log("✓ Brief, examples, manual filing, search, pins and undo");

    await save("Event: Watercolor lesson");
    await contains("#question", "date");
    await page.reload();
    await contains("#question", "date");
    await save("tomorrow");
    await contains("#question", "time");
    await save("6pm");
    await contains(".receipt","Watercolor lesson");
    await go("calendar");
    await click('[data-action=day][data-value="1"]');
    await contains(".event","Watercolor lesson");
    await go("today");
    await save("Event: Printing class tomorrow at 6pm");
    await contains("#question","overlaps");
    await action("no");
    await contains(".receipt","inbox");
    await save("Maybe I should learn to paint");
    await action("park");
    await contains(".receipt","inbox");
    await go("inbox");
    await contains(".inbox", "Printing class");
    await action("resolve");
    await contains("#toast","resolved");
    assert.equal(await page.locator(".inbox").filter({ hasText:"learn to paint" }).count(),0);
    console.log("✓ Reloaded clarification, scheduling, conflict, cancellation and inbox");

    await go("tasks");
    await action("addTask");
    await page.fill("[name=text]","Order paper");
    await page.selectOption("[name=priority]", "high");
    await click("#task-form .primary");
    await contains(".task","Order paper");
    await page.locator(".edit").filter({hasText:"Order paper"}).click();
    await page.fill("[name=text]","Order sketch paper");
    await page.check('[name=waiting]');
    await click("#task-form .primary");
    await contains("#toast","Task updated");
    await click('[data-value=Waiting]');
    await contains(".task","Order sketch paper");
    await page.locator(".task").filter({hasText:"Order sketch paper"}).locator(".check").click();
    await contains("#toast","Task completed");
    await click('[data-value=Completed]');
    await contains(".completed","Order sketch paper");
    await action("restore");
    await contains("#toast","Task restored");
    await click('[data-value=Waiting]');
    await contains(".task","Order sketch paper");
    console.log("✓ Task creation, priority, editing, waiting, completion and restore");

    await go("thoughts");
    await click('[data-action=tag][data-value=travel]');
    assert.equal(await page.locator(".entry").count(),3);
    await go("notes");
    await click(".entry");
    await close();
    await go("graph");
    await click(".syn-map g.hub .bead");
    await visible("dialog .linked");
    await action("close");
    await page.locator(".syn-map g[tabindex='0']").focus();
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await visible("dialog");
    await close();
    await click(".syn-map button");
    await action("settings");
    await page.fill("[name=name]","Casey");
    await page.selectOption("[name=theme]","dark");
    await click("#settings-form button");
    await go("today");
    await contains("h1","Casey");
    await page.reload();
    await visible('html[data-theme=dark] .event');
    await contains("h1","Casey");
    console.log("✓ Tag filters, notes, graph, keyboard navigation and persisted settings");

    for (const width of [320,390,768,1024,1366]) {
      await page.setViewportSize({width,height:844});
      await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth);
      if (width <= 760) {
        await click(".mobile-bar .icon");
        await go("tasks");
        await visible(".filters");
        await page.keyboard.press("n");
        await page.waitForFunction(() => document.activeElement.id === "draft");
      }
    }
    await page.fill("#draft","Thought: A <small>test</small> & a quote\nTask: Write it down");
    await page.press("#draft","Enter");
    await contains(".receipt","Write it down");
    const freshTab = await context.newPage();
    await freshTab.goto(url);
    await freshTab.locator(".event").first().waitFor();
    await freshTab.click(".check");
    await freshTab.locator("#toast").waitFor();
    await freshTab.close();
    await page.bringToFront();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.locator("#feedback [data-action=undo]").waitFor({ state: "detached" });
    console.log("✓ Stale receipt cannot undo a change from another tab");
    assert.equal(await page.locator(".receipt small").count(),0);
    assert.deepEqual(errors,[]);
    console.log("✓ Five viewport widths, phone menu, multiline capture, escaped text and clean console");
  } catch (error) {
    if (page) console.error("Page at failure", await page.evaluate(() => ({
      url: location.hash, active: document.activeElement.tagName + "#" + document.activeElement.id,
      title: document.querySelector("h1")?.textContent,
      dialog: document.querySelector("dialog[open] h2")?.textContent,
      toast: document.querySelector("#toast:not([hidden])")?.textContent,
    })));
    throw error;
  } finally {
    demo.kill("SIGTERM");
    await browser?.close();
  }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
