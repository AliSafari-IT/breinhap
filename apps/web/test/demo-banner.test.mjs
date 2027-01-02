// The demo banner (apps/site/src/demo-banner.*): shared by this site, management and the learner pages.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

const read = (path) => readFileSync(new URL(`../dist/${path}`, import.meta.url), "utf8");

test("every page opens with the demo banner in its own language", () => {
  const texts = {
    "index.html": /nog niet operationeel\. Dit is een demo die tegen 2028/,
    "en/index.html": /not yet operational\. This is a demo, to be completed by 2028/,
    "fr/index.html": /pas encore opérationnel\. Ceci est une démo, qui sera achevée d’ici 2028/,
    "de/index.html": /noch nicht in Betrieb\. Dies ist eine Demo, die bis 2028/,
    "404.html": /nog niet operationeel/,
  };
  for (const [file, text] of Object.entries(texts)) {
    const html = read(file);
    assert.match(html, text, file);
    assert.ok(html.indexOf('class="demo-banner"') < html.indexOf("<header"), file);
    assert.match(html, /<script src="\/demo-banner\.js"><\/script>/, `${file}: not deferred, so a closed banner never flashes`);
  }
});

/** Runs the script as one page load. `storage` is the window's sessionStorage, `clock.now` the local time. */
function load(storage, clock) {
  const on = {};
  const attributes = {};
  const listen = (type, fn) => { on[type] = fn; };
  class FakeDate extends Date { constructor() { super(clock.now); } }
  const sandbox = {
    Date: FakeDate,
    document: { documentElement: { setAttribute: (name, value) => { attributes[name] = value; } }, addEventListener: listen },
    window: { addEventListener: listen },
  };
  Object.defineProperty(sandbox, "sessionStorage", { get: () => { if (!storage) throw new Error("blocked"); return storage; } });
  vm.runInNewContext(read("demo-banner.js"), sandbox);
  return {
    state: () => attributes["data-demo-banner"],
    close: () => on.click({ target: { closest: (selector) => selector === "[data-demo-close]" } }),
    focus: () => on.focus(),
  };
}
const newWindow = () => {
  const items = new Map();
  return { getItem: (key) => items.get(key) ?? null, setItem: (key, value) => items.set(key, value) };
};

test("closed stays closed in this window today, and comes back in a new window or the next day", () => {
  const clock = { now: "2027-01-02T22:00:00" };
  const first = newWindow();
  const page = load(first, clock);
  assert.equal(page.state(), "open");
  page.close();
  assert.equal(page.state(), "closed");
  assert.equal(load(first, clock).state(), "closed", "the next page in the same window");
  assert.equal(load(newWindow(), clock).state(), "open", "a new window");
  clock.now = "2027-01-03T00:01:00";
  page.focus();
  assert.equal(page.state(), "open", "a page left open overnight");
  assert.equal(load(first, clock).state(), "open", "the same window, the next day");
});

test("with storage blocked the banner still closes on the page itself", () => {
  const clock = { now: "2027-01-02T22:00:00" };
  const page = load(null, clock);
  page.close();
  assert.equal(page.state(), "closed");
  assert.equal(load(null, clock).state(), "open");
});
