// The two scripts and the stylesheet of the account pages are committed, so the image needs no build step.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { file, render } from "../scripts/build-account.mjs";
import { emailPage, settingsPage } from "../src/account/pages.mjs";

test("the committed account bundles are a fresh build", async (t) => {
	const built = await render();
	if (!built) return t.skip("esbuild not installed here; the workspace CI checks this");
	for (const [name, text] of Object.entries(built))
		assert.equal(await readFile(file(name), "utf8"), text, `${name}: run pnpm --filter @breinhap/management build:account`);
});

test("the passkey button is on the sign-in page only, hidden until its script runs, with nothing inline", () => {
	for (const lang of ["nl", "fr", "en", "de"]) {
		const page = emailPage(lang, { version: "x", next: '/beheer?a="><script>' });
		assert.match(page, /<div class="passkey-login" data-passkey-login data-next="\/beheer\?a=&quot;&gt;&lt;script&gt;" [^>]* hidden>/);
		assert.match(page, /<script src="\/passkey-login\.js" defer><\/script>/);
		assert.doesNotMatch(emailPage(lang, { version: "x", register: true }), /passkey/);
		const settings = settingsPage(lang, { csrf: "c", email: "a@example.test", catalogue: {}, languages: [], device: "device", version: "x" });
		assert.match(settings, new RegExp(`data-account-security data-lang="${lang}"`));
		for (const html of [page, settings]) assert.doesNotMatch(html, /undefined|<style|style=|<script(?! src)/);
	}
});
