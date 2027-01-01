import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { readdir, readFile } from "node:fs/promises";
import { parse } from "acorn";
import { localeOf, languageSelector } from "../src/account/i18n.mjs";
import { adminDirectoryPage, learnersPage } from "../src/directory-pages.mjs";
import { editorPage, messageOf, SUBJECTS } from "../src/library.mjs";
import { myContentPage } from "../src/studio/content-page.mjs";
import { previewPage } from "../src/preview.mjs";
import { diagnostic, formatLocale, tr, ui, uiLocale, withLocale } from "../src/workspace-i18n.mjs";
import { roleLabels } from "../src/platform.mjs";
import { SOURCE_KINDS, LICENCES } from "../src/uploads/store.mjs";
import { REFUSALS } from "../src/uploads/validate.mjs";
import { MESSAGES } from "../src/workspace-messages.mjs";
import { objectNamed } from "./import-fixtures.mjs";

const languages = ["nl", "fr", "en", "de"];
const placeholders = (value) => [...value.matchAll(/\{\d+\}/g)].map(([token]) => token).sort();

test("workspace messages cover all four locales and retain interpolation slots without HTML", () => {
	assert.ok(Object.keys(MESSAGES).length >= 500);
	for (const label of [...Object.values(roleLabels), ...[...SUBJECTS, ...SOURCE_KINDS, ...LICENCES].map(([, label]) => label), ...Object.values(REFUSALS)]) {
		assert.ok(Object.hasOwn(MESSAGES, label) || label.startsWith("Het bestand is te groot"), `dynamic label: ${label}`);
	}
	for (const [key, values] of Object.entries(MESSAGES)) {
		assert.deepEqual(Object.keys(values).sort(), [...languages].sort(), key);
		for (const lang of languages) {
			assert.equal(typeof values[lang], "string", `${key}: ${lang}`);
			assert.ok(values[lang].trim(), `${key}: ${lang}`);
			assert.deepEqual(placeholders(values[lang]), placeholders(key), `${key}: ${lang}`);
			assert.doesNotMatch(values[lang], /<\/?[a-z][^>]*>/i, `${key}: ${lang} is plain text`);
		}
	}
});

test("concurrent requests keep independent languages; template values are never translated or reinterpreted", async () => {
	const render = (value) => ui`<label>Titel <input name="title" value="${value}"></label><p>${value}</p>`;
	const raw = "Opslaan &lt;script&gt; {0} \uE0000\uE001";
	const results = await Promise.all(languages.map((lang, index) => withLocale(lang, async () => {
		await new Promise((resolve) => setTimeout(resolve, 10 - index));
		return { lang: uiLocale(), html: render(raw), locale: formatLocale() };
	})));
	for (const [index, row] of results.entries()) {
		assert.equal(row.lang, languages[index]);
		assert.equal(row.html.match(/Opslaan/g).length, 2);
		assert.ok(row.html.includes(raw));
		assert.ok(row.html.includes(`name="title" value="${raw}"`));
	}
	assert.match(results[2].html, /<label>Title /);
	assert.match(results[1].html, /<label>Titre /);
	assert.equal(uiLocale(), "nl");
	assert.equal(withLocale("toString", uiLocale), "nl");
	assert.equal(withLocale("fr", () => tr`Voorbeeld: ${"Opslaan {0}"}`), "Exemple : Opslaan {0}");
});

test("locale selection is shared by auth and workspace, keeps filters and drops auth secrets", () => {
	const req = (cookie, accept = "") => ({ headers: { cookie, "accept-language": accept } });
	assert.equal(localeOf(req("breinhap-lang=fr; asafarim-locale=de-BE", "en")), "fr");
	assert.equal(localeOf(req("asafarim-locale=de-BE")), "de");
	assert.equal(localeOf(req("", "en-GB")), "en");
	const url = new URL("https://management.breinhap.com/bibliotheek?q=Opslaan&vak=biologie&jaar=3&lang=fr&code=secret&state=secret");
	const selector = languageSelector("fr", url.pathname, url.search);
	assert.match(selector, /q=Opslaan&amp;vak=biologie&amp;jaar=3&amp;lang=en/);
	assert.doesNotMatch(selector, /secret|code=|state=/);
	assert.match(selector, /aria-current="true" lang="fr"/);
});

test("editor, library, directory and preview localize chrome while preserving names, lessons and schema values", () => {
	const expected = { nl: ["Opslaan", "Leerlingen"], fr: ["Enregistrer", "Élèves"], en: ["Save", "Students"], de: ["Speichern", "Schüler"] };
	for (const lang of languages) withLocale(lang, () => {
		const editor = editorPage({ values: { title: "Opslaan", "missions.0.title": "Overzicht" }, csrf: "csrf" });
		assert.ok(editor.includes(`<button type="submit">${expected[lang][0]}</button>`));
		assert.ok(editor.includes('name="title" required value="Opslaan"') || editor.includes('value="Opslaan"'));
		assert.ok(editor.includes('value="Overzicht"'));
		assert.match(editor, /name="missions\.0\.practice\.0\.kind"/);
		assert.match(editor, /value="choice"/);
		assert.match(editor, /value="biologie"/);
		assert.match(editor, /value="school_material"/);
		const library = myContentPage({ objects: [{ id: "lesson", title: "Opslaan", subject: "biologie", grade: 3, updatedAt: Date.now() }], filter: {}, csrf: "csrf" });
		assert.match(library, />Opslaan<\/a>/);
		assert.ok(library.includes(`<input type="hidden" name="lang" value="${lang}">`));
		const directory = adminDirectoryPage({ learners: [{ id: "one", displayName: "Overzicht", schoolYear: 3 }], groups: [], memberships: [], links: [], grants: [] }, "csrf");
		assert.ok(directory.includes(`<h2>${expected[lang][1]}</h2>`));
		assert.match(directory, /<strong>Overzicht<\/strong>/);
		assert.match(learnersPage([{ displayName: "Opslaan", schoolYear: 3 }], []), /<li><p>Opslaan/);
		const object = objectNamed("preview", { title: "Opslaan" });
		const preview = previewPage(object, new URLSearchParams(), { base: "/bibliotheek/preview/voorbeeld", back: "/bibliotheek/preview", label: "v1" });
		assert.ok(preview.includes(object.missions[0].warmup.text));
		if (lang !== "nl") assert.doesNotMatch(preview, /Zo ziet een leerling|Terug naar het leerobject/);
	});
});

test("stored import diagnostics translate at display time with untouched data and localized bounds", () => {
	withLocale("en", () => {
		assert.equal(diagnostic("Schemaversie 99 wordt niet ondersteund (alleen 1)."), "Schema version 99 is not supported (only 1).");
		assert.equal(diagnostic("De code Opslaan staat twee keer in het bestand."), "The code Opslaan appears twice in the file.");
		assert.equal(messageOf({ path: "grade", code: "too_big", origin: "number", maximum: 6 }), "At most 6.");
	});
	assert.equal(withLocale("fr", () => messageOf({ path: "items", code: "custom", message: "order items must be unique" })), "Utilisez chaque élément une seule fois.");
	assert.equal(withLocale("fr", () => diagnostic("Hoogstens 6.")), "Au maximum 6.");
	assert.equal(withLocale("de", () => diagnostic("Je had 2 van de 3 vragen juist.")), "Sie haben 2 von 3 Fragen richtig beantwortet.");
});

test("editor's saving feedback uses server-selected copy and never a translated selector", async () => {
	const js = await readFile(new URL("../src/editor.js", import.meta.url), "utf8");
	let submit;
	const button = { textContent: "" };
	const form = { dataset: {}, addEventListener(name, callback) { if (name === "submit") submit = callback; }, querySelector: () => button };
	runInNewContext(js, { document: { documentElement: { dataset: { saving: "Enregistrement…" } }, getElementById: () => null, querySelector: () => form }, window: { addEventListener() {} } });
	submit({ preventDefault() { assert.fail("first submit must proceed"); } });
	assert.equal(button.textContent, "Enregistrement…");
});

test("every fixed text on the workspace pages has a translation", async () => {
	const src = new URL("../src/", import.meta.url);
	const missing = new Set();
	const check = (text, at) => {
		const key = text.trim().replace(/\s+/g, " ");
		if (/\p{L}{2}/u.test(key.replace(/\{\d+\}/g, "")) && !Object.hasOwn(MESSAGES, key)) missing.add(`${at}: ${key}`);
	};
	const visit = (node, file) => {
		if (!node || typeof node !== "object") return;
		if (Array.isArray(node)) return node.forEach((child) => visit(child, file));
		const at = `${file}:${node.loc?.start.line}`;
		if (node.type === "TaggedTemplateExpression") {
			const parts = node.quasi.quasis.map((part) => part.value.cooked);
			if (node.tag.name === "tr") check(parts.reduce((out, part, i) => `${out}{${i - 1}}${part}`), at);
			if (node.tag.name === "ui")
				// numbered per text, as ui() does
				for (const part of parts.join("\uE000").match(/<[^>]*>|[^<]+/g) ?? []) {
					const numbered = (text) => { let n = 0; return text.replace(/\uE000/g, () => `{${n++}}`); };
					if (!part.startsWith("<")) check(numbered(part), at);
					else for (const [, text] of part.matchAll(/(?:aria-label|title|placeholder|label|alt)="([^"]*)"/g)) check(numbered(text), at);
				}
		}
		if (node.type === "CallExpression" && node.callee.name === "tr") {
			const [message] = node.arguments;
			for (const value of message?.type === "ConditionalExpression" ? [message.consequent, message.alternate] : [message])
				if (value?.type === "Literal") check(value.value, at);
		}
		// ["Label", "tone"] pairs, and the errors of the practice-pack form, reach tr() as variables
		if (node.type === "ArrayExpression" && node.elements.length === 2 && ["ok", "pending", "draft"].includes(node.elements[1]?.value)) check(String(node.elements[0].value), at);
		if (file === "practice/authoring.mjs" && node.type === "AssignmentExpression" && node.left.object?.name === "errors" && node.right.type === "Literal") check(node.right.value, at);
		for (const [key, child] of Object.entries(node)) if (key !== "loc") visit(child, file);
	};
	const files = (await readdir(src, { recursive: true })).filter((file) => file.endsWith(".mjs") && !/^(?:vendor|learner|account)\//.test(file) && file !== "workspace-messages.mjs");
	assert.ok(files.includes("packs-page.mjs"));
	for (const file of files) visit(parse(await readFile(new URL(file, src), "utf8"), { ecmaVersion: "latest", sourceType: "module", locations: true }), file);
	assert.deepEqual([...missing], []);
});
