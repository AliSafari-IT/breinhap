// breinhap#156: the content studio against the real HTTP server, Redis and Postgres. One set of pages for a
// parent, a tutor and a teacher; each of them only ever reaches their own learners, missions and progress.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import http from "node:http";
import { Readable } from "node:stream";
import { after, before, test } from "node:test";
import pg from "pg";
import { chromium } from "playwright";

import { AssignmentStore } from "../src/assignments.mjs";
import { ContentStore } from "../src/content.mjs";
import { dayEnd, dayOf, dayStart } from "../src/dates.mjs";
import { migrate } from "../src/db.mjs";
import { Directory } from "../src/directory.mjs";
import { createIdentity, ORIGIN } from "../src/identity.mjs";
import { PublishingStore } from "../src/publishing.mjs";
import { createManagementServer } from "../src/server.mjs";
import { problems } from "../src/studio/maker.mjs";
import { fakeAccounts } from "./fake-accounts.mjs";
import { objectNamed } from "./import-fixtures.mjs";
import { makeStore, member } from "./helpers.mjs";

const boss = { sub: "admin", role: "breinhap.admin" };
const as = (sub, role) => ({ sub, role: `breinhap.${role}` });
const NOBODY = "00000000-0000-4000-8000-000000000000";
let admin;
let pool;
const servers = [];
const database = `breinhap_studio_${randomBytes(5).toString("hex")}`;
before(async () => {
	admin = new pg.Client({ connectionString: process.env.POSTGRES_TEST_URL });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${database}`);
	const url = new URL(process.env.POSTGRES_TEST_URL);
	url.pathname = `/${database}`;
	pool = new pg.Pool({ connectionString: url.toString(), max: 6 });
	pool.on("error", () => {}); // idle connections end when the test database is dropped
	await migrate(pool);
});
after(async () => {
	for (const s of servers) {
		s.closeAllConnections();
		await new Promise((resolve) => s.close(resolve));
	}
	await pool?.end();
	await admin?.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
	await admin?.end();
});

/** Two families, a tutor and a teacher: Ann is mama's, Bo is papa's; the tutor has Ann and group "Bijles", the teacher 3A. */
async function world() {
	const store = await makeStore();
	const people = { mama: "parent", papa: "parent", nieuw: "parent", tutor: "tutor", teacher: "teacher", admin: "admin" };
	for (const [sub, role] of Object.entries(people)) await member(store, sub, `breinhap.${role}`);
	const accounts = fakeAccounts();
	const identity = createIdentity({ store, accounts, isStudent: async () => false, version: "9.9.9" });
	const directory = await new Directory({ pool, workspace: store.workspace }).ready();
	const content = new ContentStore({ directory });
	const publishing = new PublishingStore({ content });
	const assignments = new AssignmentStore({ directory, membership: (sub) => store.membership(sub) });
	const ann = await directory.createLearner(boss, { displayName: "Ann", schoolYear: 3 });
	const bo = await directory.createLearner(boss, { displayName: "Bo", schoolYear: 2 });
	const klas = await directory.createGroup(boss, { name: "3A" });
	const bijles = await directory.createGroup(boss, { name: "Bijles" });
	await directory.addToGroup(boss, { groupId: klas, learnerId: ann });
	await directory.addToGroup(boss, { groupId: bijles, learnerId: bo });
	const links = { mama: await directory.link(boss, as("mama", "parent"), { learnerId: ann }) };
	await directory.link(boss, as("papa", "parent"), { learnerId: bo });
	await directory.link(boss, as("tutor", "tutor"), { learnerId: ann });
	await directory.link(boss, as("tutor", "tutor"), { groupId: bijles });
	await directory.link(boss, as("teacher", "teacher"), { groupId: klas });

	const teacher = as("teacher", "teacher");
	await directory.grantCapability(boss, as("papa", "parent"), "content.review");
	await directory.grantCapability(boss, teacher, "content.publish");
	const id = `prikkel-${randomBytes(3).toString("hex")}`;
	await content.create(teacher, objectNamed(id, { title: "Prikkel en reactie", grade: 3 }), [{ kind: "own", title: "Eigen werk" }]);
	await content.snapshot(teacher, id, 1);
	await content.submit(teacher, id, 1);
	await content.review(as("papa", "parent"), id, 1, "approved");
	const publication = (await publishing.publish(teacher, id, 1)).id;

	const server = createManagementServer({ identity, directory, content, publishing, assignments });
	servers.push(server);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const raw = (path, { method = "GET", cookie = "", body, headers = {} } = {}) =>
		new Promise((resolve, reject) => {
			const req = http.request(
				{ hostname: "127.0.0.1", port: server.address().port, path, method, headers: { Host: "management.breinhap.com", Cookie: cookie, ...(body === undefined ? {} : { Origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" }), ...headers } },
				(res) => {
					const chunks = [];
					res.on("data", (c) => chunks.push(c));
					res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, location: res.headers.location, body: Buffer.concat(chunks).toString("utf8") }));
				},
			);
			req.on("error", reject);
			req.end(body);
		});
	const browser = {};
	for (const sub of Object.keys(people)) {
		const cookie = accounts.login(sub);
		const probe = Object.assign(Readable.from([""]), { method: "GET", headers: { cookie, origin: ORIGIN } });
		await identity.current(probe);
		const { csrf } = probe.managementSession;
		browser[sub] = {
			cookie,
			get: (path, lang) => raw(path, { cookie, headers: lang ? { "Accept-Language": lang } : {} }),
			post: (path, form = {}) => raw(path, { method: "POST", cookie, body: new URLSearchParams({ csrf, ...form }).toString() }),
		};
	}
	return { store, directory, content, assignments, publishing, publication, objectId: id, ann, bo, klas, bijles, links, raw, ...browser };
}

const today = () => dayOf(new Date());
const STEPS = {
	begin: { title: "Breuken optellen", subject: "wiskunde", grade: "3", "curriculum.leerdoel": "Je kunt twee breuken optellen.", "missions.0.minutes": "4" },
	opwarmen: { "missions.0.warmup.text": "Je deelt een pizza in vier." },
	leren: { "missions.0.learn.0.text": "Maak eerst de noemers gelijk." },
	doen: {
		"missions.0.practice.0.kind": "choice",
		"missions.0.practice.0.prompt": "Hoeveel is 1/4 + 1/4?",
		"missions.0.practice.0.options.0": "1/2",
		"missions.0.practice.0.options.1": "2/8",
		"missions.0.practice.0.answerIndex": "0",
		"missions.0.practice.0.explanation": "Twee kwarten zijn een half.",
	},
	check: {
		"missions.0.check.0.kind": "order",
		"missions.0.check.0.prompt": "Zet de stappen in volgorde.",
		"missions.0.check.0.items.0": "noemers gelijk maken",
		"missions.0.check.0.items.1": "tellers optellen",
		"missions.0.check.0.explanation": "Eerst de noemers, dan de tellers.",
	},
};
const version = (html) => /name="versie" value="(\d+)"/.exec(html)?.[1];
/** Fills in the whole mission, one step after the other. */
async function make(who, over = {}) {
	const started = await who.post("/maken");
	assert.equal(started.status, 303);
	const base = started.location.replace(/\/begin$/, "");
	for (const [step, fields] of Object.entries(STEPS)) {
		const page = await who.get(`${base}/${step}`);
		const saved = await who.post(`${base}/${step}`, { versie: version(page.body), naar: "volgende", ...fields, ...(over[step] ?? {}) });
		assert.equal(saved.status, 303, `${step}: ${saved.body}`);
	}
	return base;
}

test("days are Belgian days, in winter, in summer and when the clock changes", () => {
	assert.equal(dayStart("2027-01-10").toISOString(), "2027-01-09T23:00:00.000Z");
	assert.equal(dayEnd("2027-07-10").toISOString(), "2027-07-10T21:59:59.999Z");
	assert.equal(dayStart("2027-03-28").toISOString(), "2027-03-27T23:00:00.000Z");
	assert.equal(dayEnd("2027-03-28").toISOString(), "2027-03-28T21:59:59.999Z");
	assert.equal(dayOf("2027-01-09T23:30:00.000Z"), "2027-01-10");
	for (const wrong of ["2027-02-30", "10/01/2027", "", "2027-1-1"]) assert.equal(dayStart(wrong), null);
});

test("home: a parent, a tutor and a teacher use the same page, each with their own people and words", async () => {
	const w = await world();
	for (const [who, title, sees, not] of [
		[w.mama, "Mijn kinderen", /Ann/, /\bBo\b|3A|Bijles/],
		[w.papa, "Mijn kinderen", /\bBo\b/, /Ann|3A|Bijles/],
		[w.tutor, "Mijn leerlingen", /Ann[\s\S]*Bijles/, /3A/],
		[w.teacher, "Mijn klassen", /3A/, /\bBo\b|Bijles/],
	]) {
		for (const path of ["/", "/leerlingen"]) {
			const page = await who.get(path);
			assert.equal(page.status, 200);
			assert.match(page.body, new RegExp(`<h1>${title}</h1>`));
			const main = page.body.slice(page.body.indexOf("<main")).replace(/(?:value|href)="[^"]*"/g, ""); // tokens and encoded addresses are random text
			assert.match(main, sees);
			assert.doesNotMatch(main, not);
			assert.match(main, /Missie geven/);
			assert.match(page.body, /href="\/" aria-current="page"/);
		}
	}
	// somebody without a child reads what is missing, who solves it and what they can do now
	const empty = await w.nieuw.get("/");
	assert.match(empty.body, /Je kind staat hier nog niet/);
	assert.match(empty.body, /Een beheerder van Breinhap maakt een profiel/);
	assert.match(empty.body, /href="\/geven"[\s\S]*href="\/maken"/);
	// the administrator keeps their own home and menu, and gives no work
	const office = await w.admin.get("/");
	assert.match(office.body, /<h1>Overzicht<\/h1>/);
	assert.doesNotMatch(office.body, /Missie geven/);
	for (const path of ["/geven", "/maken", "/voortgang"]) assert.equal((await w.admin.get(path)).status, 403);
});

test("giving a mission in three steps works the same for a parent, a tutor and a teacher", async () => {
	for (const [name, kind, target] of [["mama", "learner", "ann"], ["tutor", "learner", "ann"], ["tutor", "group", "bijles"], ["teacher", "group", "klas"]]) {
		const w = await world();
		const who = w[name];
		const key = `${kind}:${w[target]}`;
		const voor = encodeURIComponent(key);
		const choose = await who.get(`/geven?voor=${voor}&jaar=alle`);
		assert.equal(choose.status, 200);
		assert.match(choose.body, /Prikkel en reactie/);
		const whom = await who.get(`/geven/voor?voor=${voor}&publicatie=${w.publication}`);
		assert.match(whom.body, new RegExp(`value="${key}" required checked`));
		assert.match(whom.body, new RegExp(`name="vanaf" value="${today()}"`), "from today");
		assert.match(whom.body, /name="tot" value=""/, "no last day unless chosen");
		const state = `publicatie=${w.publication}&voor=${voor}&vanaf=${today()}&tot=`;
		const check = await who.get(`/geven/nakijken?${state}`);
		assert.equal(check.status, 200);
		assert.match(check.body, /Opwarmen/, "the mission as the learner sees it");
		assert.match(check.body, /zonder einddatum/);
		// trying the preview keeps every choice
		assert.match(check.body, /href="\/geven\/nakijken\?publicatie=[^"]+voor=[^"]+vanaf=[^"]+stap=1[^"]*#voorbeeld"/);
		const before = await pool.query("SELECT count(*)::int AS n FROM content_assignments WHERE workspace_id = $1", [w.directory.workspace]);
		const given = await who.post("/geven", { publicatie: w.publication, voor: key, vanaf: today(), tot: "" });
		assert.equal(given.status, 303, given.body);
		assert.equal(given.location, "/?gegeven=1");
		const rows = await pool.query("SELECT not_before, available_until FROM content_assignments WHERE workspace_id = $1 ORDER BY assigned_at DESC", [w.directory.workspace]);
		assert.equal(rows.rows.length, before.rows[0].n + 1, "only the last step writes");
		assert.equal(rows.rows[0].not_before.toISOString(), dayStart(today()).toISOString());
		assert.equal(rows.rows[0].available_until, null);
		assert.match((await who.get("/?gegeven=1")).body, /De missie is gegeven[\s\S]*Prikkel en reactie[\s\S]*niet begonnen|De missie is gegeven[\s\S]*Prikkel en reactie: 0 van/);
		assert.match((await who.get(`/geven?voor=${voor}&jaar=alle`)).body, /Al gegeven/);
		assert.equal((await who.post("/geven", { publicatie: w.publication, voor: key, vanaf: today(), tot: "" })).status, 409);
	}
	const w = await world();
	const wrong = await w.mama.get(`/geven/nakijken?publicatie=${w.publication}&voor=learner:${w.ann}&vanaf=2027-05-10&tot=2027-05-01`);
	assert.equal(wrong.status, 422);
	assert.match(wrong.body, /De laatste dag moet/);
});

test("nobody gives work to, or reads progress of, a learner or group that is not theirs", async () => {
	const w = await world();
	await w.assignments.assign(as("papa", "parent"), { publicationId: w.publication, audienceKind: "learner", audienceId: w.bo });
	for (const [who, key] of [
		[w.mama, `learner:${w.bo}`], // another family's child
		[w.mama, `group:${w.klas}`], // a parent has no groups
		[w.teacher, `learner:${w.ann}`], // seen through the class, so reached through the class
		[w.tutor, `learner:${w.bo}`], // the same, through the tutor's group
		[w.teacher, `group:${w.bijles}`],
		[w.nieuw, `learner:${w.ann}`],
		[w.mama, `learner:${NOBODY}`],
		[w.mama, "learner:x"],
	]) {
		const posted = await who.post("/geven", { publicatie: w.publication, voor: key, vanaf: "", tot: "" });
		assert.equal(posted.status, 404, key);
		const check = await who.get(`/geven/nakijken?publicatie=${w.publication}&voor=${key}&vanaf=&tot=`);
		assert.equal(check.status, 422, key);
		assert.doesNotMatch(check.body.slice(check.body.indexOf("<main")), key.includes(w.bo) ? /\bBo\b/ : /Bijles/);
	}
	for (const path of ["/", "/voortgang", "/voortgang?per=missie"]) {
		assert.doesNotMatch((await w.mama.get(path)).body, /\bBo\b/, path);
		assert.match((await w.papa.get(path)).body, /\bBo\b/, path);
	}
	// a link that ends takes the child, its work and its progress away on the next request
	await w.assignments.assign(as("mama", "parent"), { publicationId: w.publication, audienceKind: "learner", audienceId: w.ann });
	assert.match((await w.mama.get("/voortgang")).body, /Ann/);
	await w.directory.unlink(boss, w.links.mama);
	for (const path of ["/", "/voortgang", "/bibliotheek/toewijzen"]) assert.doesNotMatch((await w.mama.get(path)).body, /\bAnn\b/, path);
	assert.equal((await w.mama.post("/geven", { publicatie: w.publication, voor: `learner:${w.ann}`, vanaf: "", tot: "" })).status, 404);
	// and so does a membership that ends
	await w.store.revokeMember("papa");
	for (const path of ["/", "/geven", "/maken", "/voortgang"]) assert.equal((await w.papa.get(path)).status, 303, path);
});

test("making a mission step by step gives an ordinary learning object; each step is saved and checked on its own", async () => {
	const w = await world();
	const started = await w.mama.post("/maken");
	const base = started.location.replace(/\/begin$/, "");
	const first = await w.mama.get(`${base}/begin`);
	assert.match(first.body, /Wat kan je kind na deze missie\?/);
	assert.match(first.body, /<option value="3" selected>/, "the child's year");
	// a step that is not complete keeps what was typed and says what is missing, on its own field
	const refused = await w.mama.post(`${base}/begin`, { versie: version(first.body), naar: "volgende", ...STEPS.begin, "curriculum.leerdoel": "", title: "Breuken <b>" });
	assert.equal(refused.status, 422);
	assert.match(refused.body, /id="f-curriculum-leerdoel-error"/);
	assert.match(refused.body, /value="Breuken &lt;b&gt;"/);
	assert.doesNotMatch(refused.body, /f-missions-0-warmup/, "other steps are not complained about");
	assert.match((await w.mama.get("/bibliotheek")).body, /Breuken &lt;b&gt;[\s\S]*Concept[\s\S]*Verder maken/);
	// another card, and back, without losing anything
	const learn = await w.mama.get(`${base}/leren`);
	const more = await w.mama.post(`${base}/leren`, { versie: version(learn.body), naar: "meer", "missions.0.learn.0.text": "Kaart een" });
	assert.equal(more.location, `${base}/leren?meer=1`);
	assert.match((await w.mama.get(more.location)).body, /Kaart een[\s\S]*name="missions\.0\.learn\.1\.text"/);
	// the preview works before the mission is complete
	const peek = await w.mama.get(`${base}/voorbeeld?van=leren`);
	assert.equal(peek.status, 200);
	assert.match(peek.body, /Hier komt je opwarmer/);
	assert.match((await w.mama.get(`${base}/klaar`)).body, /nog aanvullen/);
	assert.equal((await w.mama.post(`${base}/weggooien`)).status, 303);
	assert.equal((await w.mama.get(`${base}/begin`)).status, 404);

	const done = await make(w.mama);
	const last = await w.mama.get(`${done}/klaar`);
	assert.doesNotMatch(last.body, /nog aanvullen/);
	const kept = await w.mama.post(`${done}/klaar`, { versie: version(last.body) });
	const id = new URL(kept.location, ORIGIN).searchParams.get("klaar");
	assert.match(id, /^breuken-optellen-[0-9a-f]{8}$/);
	const stored = await w.content.get(as("mama", "parent"), id);
	assert.equal(stored.content.missions[0].title, "Breuken optellen");
	assert.equal(stored.content.missions[0].practice[0].answerIndex, 0);
	assert.deepEqual(stored.content.missions[0].check[0].items, ["noemers gelijk maken", "tellers optellen"]);
	assert.equal(stored.content.review.status, "draft");
	assert.equal((await w.mama.get(`${done}/begin`)).status, 404, "the draft is gone");

	// one list, one status, one next step: review is asked in one click
	const mine = await w.mama.get("/bibliotheek");
	assert.match(mine.body, new RegExp(`action="/bibliotheek/${id}/laten-nakijken"`));
	assert.equal((await w.mama.post(`/bibliotheek/${id}/laten-nakijken`)).location, "/bibliotheek?aangeboden=1");
	assert.match((await w.mama.get("/bibliotheek")).body, /Wordt nagekeken/);
	assert.equal((await w.mama.post(`/bibliotheek/${id}/laten-nakijken`)).status, 409);

	// changing it goes through the same steps and a change elsewhere is never overwritten silently
	const change = await w.mama.post("/maken", { wijzig: id });
	assert.equal((await w.mama.post("/maken", { wijzig: id })).location, change.location, "one change at a time");
	const edit = change.location.replace(/\/begin$/, "");
	await w.content.update(as("mama", "parent"), id, 1, { ...stored.content, title: "Elders gewijzigd" }, stored.sources);
	const conflict = await w.mama.post(`${edit}/klaar`, { versie: "1" });
	assert.equal(conflict.status, 409);
	assert.equal((await w.content.get(as("mama", "parent"), id)).content.title, "Elders gewijzigd");
	const over = /name="overschrijf" value="(\d+)"/.exec(conflict.body)[1];
	assert.equal((await w.mama.post(`${edit}/klaar`, { versie: "1", overschrijf: over })).status, 303);
	assert.equal((await w.content.get(as("mama", "parent"), id)).content.title, "Breuken optellen");

	// a copy is a new mission
	const copy = await w.mama.post("/maken", { kopie: id });
	assert.match((await w.mama.get(copy.location)).body, /value="Breuken optellen \(kopie\)"/);
});

test("a mission being made is its maker's alone, and a second tab never overwrites it silently", async () => {
	const w = await world();
	const { location } = await w.mama.post("/maken");
	const base = location.replace(/\/begin$/, "");
	for (const who of [w.papa, w.tutor, w.teacher]) {
		for (const path of [`${base}/begin`, `${base}/klaar`, `${base}/voorbeeld`]) assert.equal((await who.get(path)).status, 404);
		for (const path of [`${base}/begin`, `${base}/klaar`, `${base}/weggooien`]) assert.equal((await who.post(path, { versie: "1" })).status, 404);
		assert.equal((await who.get("/bibliotheek")).body.includes(base), false);
	}
	assert.equal((await w.admin.get(`${base}/begin`)).status, 403);
	// somebody else's mission cannot be copied or changed
	for (const field of ["kopie", "wijzig"]) assert.equal((await w.mama.post("/maken", { [field]: w.objectId })).status, 404);
	assert.equal((await w.mama.post(`${base}/begin`, { versie: "1", naar: "later", title: "Eerste tab" })).status, 303);
	const stale = await w.mama.post(`${base}/begin`, { versie: "1", naar: "later", title: "Tweede tab" });
	assert.equal(stale.status, 409);
	assert.match(stale.body, /Tweede tab/);
	assert.match((await w.mama.get(`${base}/begin`)).body, /value="Eerste tab"/);
	// only the fields of the step on the screen are taken
	await w.mama.post(`${base}/opwarmen`, { versie: "2", naar: "later", title: "Anders", "missions.0.id": "x", "sources.0.title": "x", "missions.0.warmup.text": "Hallo" });
	const { rows } = await pool.query("SELECT fields FROM studio_drafts WHERE workspace_id = $1", [w.directory.workspace]);
	assert.equal(rows[0].fields.title, "Eerste tab");
	assert.equal(rows[0].fields["missions.0.warmup.text"], "Hallo");
	assert.ok(!("missions.0.id" in rows[0].fields) && !("sources.0.title" in rows[0].fields));
	assert.equal((await w.raw(`${base}/begin`, { method: "POST", cookie: w.mama.cookie, body: "csrf=forged&versie=3" })).status, 403);
});

test("the checks of a step name the field that needs attention", () => {
	const all = Object.assign({}, ...Object.values(STEPS));
	assert.deepEqual(problems(all), {});
	const found = (over) => Object.keys(problems({ ...all, ...over })).sort();
	assert.deepEqual(found({ "missions.0.practice.0.answerIndex": "" }), ["missions.0.practice.0.answerIndex"]);
	assert.deepEqual(found({ "missions.0.practice.0.explanation": "" }), ["missions.0.practice.0.explanation"]);
	assert.deepEqual(found({ "missions.0.check.0.items.1": "" }), ["missions.0.check.0.items"]);
	assert.deepEqual(found({ "missions.0.learn.0.text": "" }), ["missions.0.learn"]);
	assert.deepEqual(found({ "missions.0.minutes": "9" }), ["missions.0.minutes"]);
});

const PAGES = (w) => [
	"/",
	`/geven?voor=learner:${w.ann}`,
	`/geven/voor?voor=learner:${w.ann}&publicatie=${w.publication}`,
	`/geven/nakijken?voor=learner:${w.ann}&publicatie=${w.publication}&vanaf=${today()}&tot=`,
	"/maken",
	"/bibliotheek",
	"/voortgang",
	"/voortgang?per=missie",
	"/bibliotheek/toewijzen",
];

test("every studio page exists in four languages, without scripts or styles in the page", async () => {
	const w = await world();
	await w.assignments.assign(as("mama", "parent"), { publicationId: w.publication, audienceKind: "learner", audienceId: w.ann });
	const base = await make(w.mama);
	const pages = [...PAGES(w), ...["begin", "opwarmen", "leren", "doen", "check", "klaar", "voorbeeld"].map((s) => `${base}/${s}`)];
	const titles = { nl: "Mijn kinderen", fr: "Mes enfants", en: "My children", de: "Meine Kinder" };
	for (const lang of Object.keys(titles))
		for (const path of pages) {
			const page = await w.mama.get(path, lang);
			assert.equal(page.status, 200, `${lang} ${path}`);
			assert.match(page.body, new RegExp(`<html lang="${lang}"`));
			assert.ok(page.body.includes(titles[lang]), `${lang} ${path}: the menu`);
			assert.doesNotMatch(page.body, /<script>|<style|\sstyle="/i);
			assert.doesNotMatch(page.body, /undefined|\[object|\{\d\}/, `${lang} ${path}`);
			if (lang !== "nl") assert.doesNotMatch(page.body, /Missie geven|Mijn inhoud|Volgende|Opwarmen|>Leren<|niet begonnen|Voortgang/, `${lang} ${path}`);
		}
});

test("browser: keyboard only, without JavaScript, from 320 px, in light and dark", async () => {
	const w = await world();
	const base = await make(w.mama);
	const browser = await chromium.launch({ headless: true });
	try {
		for (const [width, colorScheme] of [[320, "light"], [320, "dark"], [1280, "dark"]]) {
			const context = await browser.newContext({ viewport: { width, height: 720 }, colorScheme, javaScriptEnabled: false, locale: "nl-BE" });
			// the browser asks the real server; only the address is translated
			await context.route("**/*", async (route) => {
				const req = route.request();
				const url = new URL(req.url());
				const res = await w.raw(url.pathname + url.search, { method: req.method(), cookie: w.mama.cookie, body: req.postData() ?? undefined });
				// Playwright does not hand a redirect back to this route, so a page goes there instead
				if (res.location) return route.fulfill({ contentType: "text/html", body: `<meta http-equiv="refresh" content="0;url=${res.location}">` });
				await route.fulfill({ status: res.status, headers: Object.fromEntries(Object.entries(res.headers).filter(([k]) => k !== "set-cookie" && k !== "transfer-encoding")), body: res.body });
			});
			const page = await context.newPage();
			for (const path of [...PAGES(w), `${base}/begin`, `${base}/doen`, `${base}/check`, `${base}/klaar`]) {
				await page.goto(ORIGIN + path);
				const metrics = await (await context.newCDPSession(page)).send("Page.getLayoutMetrics");
				assert.ok(metrics.cssContentSize.width <= width, `${path} is ${metrics.cssContentSize.width}px wide at ${width}px`);
				assert.equal(await page.getByRole("heading", { level: 1 }).count(), 1, path);
				if (process.env.STUDIO_SHOTS) await page.screenshot({ path: `${process.env.STUDIO_SHOTS}/${width}-${colorScheme}-${path.replace(/[^a-z]+/g, "_").slice(0, 30)}.png`, fullPage: true });
			}
			// the whole of giving a mission with Tab and Enter
			const press = async (name) => {
				for (let i = 0; i < 80; i++) {
					await page.keyboard.press("Tab");
					const focused = page.locator(":focus");
					if ((await focused.count()) && name.test(await focused.evaluate((el) => `${el.localName} ${el.textContent}`))) {
						await Promise.all([page.waitForEvent("load"), page.keyboard.press("Enter")]);
						return;
					}
				}
				assert.fail(`${name} cannot be reached with Tab at ${width}px`);
			};
			if (colorScheme === "light") {
				await page.goto(`${ORIGIN}/`);
				await press(/^a Missie geven: Ann/);
				await press(/Kies deze missie/);
				await press(/^button Verder$/);
				assert.match(await page.locator("dl.summary").innerText(), /Ann/);
				await press(/^button Missie geven$/);
				assert.match(await page.getByRole("status").innerText(), /De missie is gegeven/);
			}
			await context.close();
		}
	} finally {
		await browser.close();
	}
});
