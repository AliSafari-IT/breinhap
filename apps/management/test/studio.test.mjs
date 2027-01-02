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
import { LearnerAccounts } from "../src/learner-accounts.mjs";
import { assignmentPage, minePage } from "../src/learner/student-pages.mjs";
import { ProgressStore } from "../src/progress.mjs";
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
	const learnerAccounts = new LearnerAccounts({ directory, membership: (sub) => store.membership(sub) });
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

	const server = createManagementServer({ identity, directory, content, publishing, assignments, learnerAccounts });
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
	return { store, learnerAccounts, directory, content, assignments, publishing, publication, objectId: id, ann, bo, klas, bijles, links, raw, ...browser };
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
	assert.match(empty.body, /Voeg eerst je kind toe[\s\S]*href="\/kinderen\/nieuw"/);
	for (const who of [w.tutor, w.teacher]) assert.doesNotMatch((await who.get("/")).body, /\/kinderen/, "only a parent adds learners");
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

/** A finished mission of this adult, as a learning object id. */
async function finished(who, over) {
	const base = await make(who, over);
	const last = await who.get(`${base}/klaar`);
	return new URL((await who.post(`${base}/klaar`, { versie: version(last.body) })).location, ORIGIN).searchParams.get("klaar");
}
const hashOn = (html) => /name="versie" value="([A-Za-z0-9_-]{43})"/.exec(html)?.[1];
const gone = (promise, code = "not_found") => assert.rejects(promise, (error) => error.code === code || assert.fail(`${error.code}: ${error.message}`));
const childId = async (w, sub, name) => (await w.directory.linkedLearners(as(sub, "parent"))).find((l) => l.displayName === name)?.id;

test("a parent adds, changes and removes their own child, and nobody else's", async () => {
	const w = await world();
	assert.match((await w.nieuw.get("/kinderen/nieuw")).body, /Vul geen achternaam, school, diagnose/);
	for (const wrong of [{ naam: "", jaar: "3" }, { naam: "Cas", jaar: "9" }, { naam: "<b>", jaar: "3" }, { naam: "x".repeat(41), jaar: "3" }, { naam: "Cas" }])
		assert.equal((await w.nieuw.post("/kinderen/nieuw", wrong)).status, 422);
	assert.equal((await w.nieuw.post("/kinderen/nieuw", { naam: "Cas", jaar: "3" })).location, "/?toegevoegd=1");
	const cas = await childId(w, "nieuw", "Cas");
	assert.match((await w.nieuw.get("/?toegevoegd=1")).body, /Je kind is toegevoegd[\s\S]*<h2>Cas<\/h2>/);
	// the child can have a reviewed mission and a link code right away, without an administrator
	assert.equal((await w.nieuw.post("/geven", { publicatie: w.publication, voor: `learner:${cas}`, vanaf: "", tot: "" })).status, 303);
	const code = (await w.learnerAccounts.createCode(as("nieuw", "parent"), cas)).code;
	assert.equal(await w.learnerAccounts.redeem("student-cas", code), cas);
	assert.equal((await w.assignments.availableForLearner(cas)).length, 1);

	// no other adult sees it, changes it or takes it away, and it is the same "not found" as an unknown one
	const unknown = await w.mama.get(`/kinderen/${NOBODY}`);
	for (const who of [w.mama, w.tutor, w.teacher]) {
		for (const path of [`/kinderen/${cas}`, `/kinderen/${w.ann}`]) assert.equal((await who.get(path)).status, 404, path);
		assert.equal((await who.post(`/kinderen/${cas}`, { naam: "X", jaar: "1" })).status, 404);
		assert.equal((await who.post(`/kinderen/${cas}/weg`, { zeker: "1" })).status, 404);
		assert.doesNotMatch((await who.get("/")).body, /\bCas\b/);
	}
	const main = (html) => html.slice(html.indexOf("<main"));
	assert.equal(main((await w.mama.get(`/kinderen/${cas}`)).body), main(unknown.body));
	for (const who of [w.tutor, w.teacher]) assert.equal((await who.post("/kinderen/nieuw", { naam: "X", jaar: "1" })).status, 404);
	assert.equal((await w.admin.get("/kinderen/nieuw")).status, 403);
	for (const role of ["tutor", "teacher", "admin"]) await gone(w.directory.addOwnChild(as(role, role), { displayName: "X", schoolYear: 1 }), "forbidden");
	assert.equal((await w.raw("/kinderen/nieuw", { method: "POST", cookie: w.nieuw.cookie, body: "csrf=forged&naam=X&jaar=1" })).status, 403);

	assert.equal((await w.nieuw.post(`/kinderen/${cas}`, { naam: "Casper", jaar: "4" })).location, "/?gewijzigd=1");
	assert.match((await w.nieuw.get("/")).body, /<h2>Casper<\/h2><p class="muted">4de middelbaar/);
	// somebody else works with the child too: an administrator decides
	const link = await w.directory.link(boss, as("tutor", "tutor"), { learnerId: cas });
	assert.equal((await w.nieuw.post(`/kinderen/${cas}/weg`, { zeker: "1" })).status, 409);
	assert.equal((await w.nieuw.post(`/kinderen/${cas}`, { naam: "Iemand", jaar: "1" })).status, 409);
	const shared = main((await w.nieuw.get(`/kinderen/${cas}`)).body);
	assert.match(shared, /Casper[\s\S]*Vraag een beheerder/);
	assert.ok(!shared.includes("<form"));
	await w.directory.unlink(boss, link);
	// a link being added at that very moment counts too: nothing is erased
	const other = await pool.connect();
	try {
		await other.query("BEGIN");
		await other.query("INSERT INTO adult_links (workspace_id, adult_sub, learner_id, granted_by) VALUES ($1, 'tutor', $2, 'admin')", [w.directory.workspace, cas]);
		const removal = gone(w.directory.archiveOwnChild(as("nieuw", "parent"), cas), "shared");
		for (let i = 0; i < 100 && !(await pool.query("SELECT 1 FROM pg_locks WHERE NOT granted")).rowCount; i++) await new Promise((done) => setTimeout(done, 20));
		await other.query("COMMIT");
		await removal;
		await other.query("DELETE FROM adult_links WHERE learner_id = $1 AND adult_sub = 'tutor' AND revoked_at IS NULL", [cas]);
	} finally {
		other.release();
	}
	assert.equal((await w.nieuw.post(`/kinderen/${cas}/weg`)).status, 422);
	assert.equal((await w.nieuw.post(`/kinderen/${cas}/weg`, { zeker: "1" })).location, "/?verwijderd=1");
	assert.deepEqual(await w.assignments.availableForLearner(cas), []);
	assert.equal(await w.learnerAccounts.linkedLearner("student-cas"), null);
	assert.equal((await pool.query("SELECT display_name FROM learners WHERE id = $1", [cas])).rows[0].display_name, "-", "the name is erased");

	// at most six, also from two tabs at once; a removed child does not count
	const six = await Promise.all(Array.from({ length: 8 }, (_, i) => w.nieuw.post("/kinderen/nieuw", { naam: `Kind ${i}`, jaar: "1" })));
	assert.deepEqual(six.map((r) => r.status).sort(), [303, 303, 303, 303, 303, 303, 409, 409]);
	// the student's account is free for the new profile
	const again = (await w.directory.linkedLearners(as("nieuw", "parent")))[0].id;
	assert.equal(await w.learnerAccounts.redeem("student-cas", (await w.learnerAccounts.createCode(as("nieuw", "parent"), again)).code), again);

	// the database itself refuses any other self-made link
	for (const [sub, column, id] of [["nieuw", "learner_id", w.ann], ["teacher", "group_id", w.klas]])
		await assert.rejects(pool.query(`INSERT INTO adult_links (workspace_id, adult_sub, ${column}, granted_by) VALUES ($1, $2, $3, $2)`, [w.directory.workspace, sub, id]), /self-link check/);
	// and a role change ends what the role allowed
	await gone(w.directory.ownChild(as("nieuw", "tutor"), again), "forbidden");
});

test("a parent gives their own mission to their own child: only after reading it, and only that child gets it", async () => {
	const w = await world();
	const id = await finished(w.mama);
	const voor = `learner:${w.ann}`;
	assert.match((await w.mama.get("/bibliotheek")).body, new RegExp(`Breuken optellen[\\s\\S]*href="/geven/voor\\?eigen=${id}"`));
	assert.match((await w.mama.get(`/geven?voor=${voor}`)).body, /niet nagekeken door Breinhap[\s\S]*Breuken optellen/);
	const state = { eigen: id, voor, vanaf: today(), tot: "" };
	const check = await w.mama.get(`/geven/nakijken?${new URLSearchParams(state)}`);
	assert.equal(check.status, 200);
	assert.match(check.body, /Niemand van Breinhap keek deze missie na\. Alleen Ann/);
	const versie = hashOn(check.body);
	const unread = await w.mama.post("/geven", { ...state, versie });
	assert.equal(unread.status, 422);
	assert.match(unread.body, /Vink aan dat je de hele missie gelezen hebt/);
	// changed after it was read: read it again
	const draft = await w.content.get(as("mama", "parent"), id);
	await w.content.update(as("mama", "parent"), id, draft.version, { ...draft.content, title: "Breuken, versie twee" }, draft.sources);
	// also when the change is made while trying it out: the trial starts again
	const onward = await w.mama.get(`/geven/nakijken?${new URLSearchParams({ ...state, versie, pagina: "1" })}`);
	assert.equal(onward.status, 409);
	assert.match(onward.body, /intussen gewijzigd/);
	assert.ok(onward.body.includes(`versie=${hashOn(onward.body)}`) && !onward.body.includes(versie));
	const stale = await w.mama.post("/geven", { ...state, versie, gelezen: "1" });
	assert.equal(stale.status, 409);
	assert.match(stale.body, /intussen gewijzigd[\s\S]*(?<!checked)> Ik heb de hele missie gelezen/);
	assert.deepEqual(await w.assignments.availableForLearner(w.ann), [], "nothing is given yet");
	const now = hashOn(stale.body);
	assert.equal((await w.mama.post("/geven", { ...state, versie: now, gelezen: "1" })).location, "/?gegeven=1");
	assert.equal((await w.mama.post("/geven", { ...state, versie: now, gelezen: "1" })).status, 409, "given once");

	// the child gets exactly this mission, with the label, in every language
	const [entry, ...rest] = await w.assignments.availableForLearner(w.ann);
	assert.equal(rest.length, 0);
	assert.equal(entry.title, "Breuken, versie twee");
	const work = await w.assignments.assignmentForLearner(w.ann, entry.assignmentId);
	assert.ok(!("sources" in work.object) && !("review" in work.object));
	for (const [lang, label] of Object.entries({ nl: "Gemaakt door je ouder, niet nagekeken door Breinhap.", en: "Made by your parent, not reviewed by Breinhap.", fr: "Créé par votre parent, non vérifié par Breinhap.", de: "Von deinem Elternteil erstellt, nicht von Breinhap geprüft." }))
		for (const html of [minePage(lang, { csrf: "x", assignments: [entry] }), assignmentPage(lang, { csrf: "x", assignment: work })]) assert.ok(html.includes(label), lang);

	// and nobody else: not another child, a group, another adult, the publisher, the administrator or the public
	assert.deepEqual(await w.assignments.availableForLearner(w.bo), []);
	await gone(w.assignments.assignmentForLearner(w.bo, entry.assignmentId));
	for (const [who, role] of [["papa", "parent"], ["tutor", "tutor"], ["teacher", "teacher"]])
		for (const rows of [await w.assignments.publications(as(who, role)), await w.assignments.listWithStatus(as(who, role))]) assert.ok(!JSON.stringify(rows).includes("Breuken"), who);
	assert.ok(!JSON.stringify(await w.assignments.publications(as("mama", "parent"))).includes("Breuken"));
	assert.ok(!JSON.stringify([await w.publishing.candidates(as("teacher", "teacher")), await w.publishing.listingCandidates(boss), await w.publishing.publicCatalog(), await w.assignments.statusCounts(boss)]).includes("Breuken"));
	await gone(w.assignments.publication(as("papa", "parent"), entry.publicationId));
	await gone(w.assignments.assign(as("papa", "parent"), { publicationId: entry.publicationId, audienceKind: "learner", audienceId: w.bo }));
	await gone(w.assignments.update(as("papa", "parent"), entry.assignmentId, 1, { availableUntil: null }));
	await gone(w.assignments.revoke(as("tutor", "tutor"), entry.assignmentId));
	for (const who of [w.papa, w.tutor, w.teacher]) assert.equal((await who.get(`/geven/voor?eigen=${id}`)).status, 404);

	// the child's progress is the same as for any mission
	const progress = new ProgressStore({ directory: w.directory });
	await progress.begin(w.ann, entry.assignmentId, work.object.missions[0].id, work.publicationHash);
	assert.match((await w.mama.get("/voortgang")).body, /Breuken, versie twee: <span class="state pending">bezig sinds/);
	// what the child has does not change when its maker goes on with it, until it is given again
	const second = await w.content.get(as("mama", "parent"), id);
	await w.content.update(as("mama", "parent"), id, second.version, { ...second.content, title: "Breuken, versie drie", grade: second.content.grade === 1 ? 2 : 1 }, second.sources);
	const listed = (await w.assignments.list(as("mama", "parent"))).find((row) => row.private);
	assert.deepEqual([listed.title, listed.grade], ["Breuken, versie twee", second.content.grade], "the list shows what was given");
	assert.equal((await w.assignments.availableForLearner(w.ann))[0].title, "Breuken, versie twee");
	const third = hashOn((await w.mama.get(`/geven/nakijken?${new URLSearchParams(state)}`)).body);
	assert.equal((await w.mama.post("/geven", { ...state, versie: third, gelezen: "1" })).status, 303);
	const after = await w.assignments.availableForLearner(w.ann);
	assert.deepEqual(after.map((row) => row.title), ["Breuken, versie drie"], "the earlier version is withdrawn");
	// withdrawing it ends access on the next request
	assert.match((await w.mama.get("/bibliotheek/toewijzen")).body, /Breuken, versie drie · je eigen missie, privé/);
	assert.equal((await w.mama.post(`/bibliotheek/toewijzen/${after[0].assignmentId}/intrekken`)).status, 303);
	assert.deepEqual(await w.assignments.availableForLearner(w.ann), []);
	// progress of a withdrawn private mission is swept like any other
	await w.learnerAccounts.redeem("student-ann", (await w.learnerAccounts.createCode(as("mama", "parent"), w.ann)).code);
	assert.equal((await progress.retain()).progress, 0, "kept for 90 days");
	assert.equal((await new ProgressStore({ directory: w.directory, clock: () => Date.now() + 91 * 86400_000 }).retain()).progress, 1);
});

test("a private mission goes nowhere else, whichever way it is asked, and ends with the link, the role, the membership or the mission", async () => {
	const w = await world();
	const mama = as("mama", "parent");
	const id = await finished(w.mama);
	const { hash } = await w.assignments.privateMission(mama, id);
	const give = (p, over = {}) => w.assignments.assignPrivate(p, { objectId: id, learnerId: w.ann, hash, confirmed: true, ...over });
	await gone(give(mama, { learnerId: w.bo })); // another family's child
	await gone(give(mama, { learnerId: w.klas })); // a group
	await gone(give(as("papa", "parent"), { learnerId: w.bo })); // somebody else's mission
	for (const role of ["tutor", "teacher", "admin"]) await gone(give(as(role, role)), "forbidden");
	assert.equal((await w.mama.post("/geven", { eigen: id, voor: `group:${w.klas}`, versie: hash, gelezen: "1" })).status, 404);
	assert.equal((await w.mama.post("/geven", { eigen: id, publicatie: w.publication, voor: `learner:${w.ann}`, versie: hash, gelezen: "1" })).status, 404);

	const { id: assignment } = await give(mama);
	const ws = w.directory.workspace;
	const release = (await pool.query("SELECT private_release_id AS id FROM content_assignments WHERE id = $1", [assignment])).rows[0].id;
	// the database holds the same line for any code that comes later
	const insert = (columns, values) => pool.query(`INSERT INTO content_assignments (workspace_id, id, ${columns}, not_before) VALUES ($1, gen_random_uuid(), ${values.map((_, i) => `$${i + 2}`).join(", ")}, now())`, [ws, ...values]);
	await assert.rejects(insert("private_release_id, learner_id, assigned_by", [release, w.bo, "mama"]), /only for its own learner/);
	await assert.rejects(insert("private_release_id, learner_id, assigned_by", [release, w.ann, "tutor"]), /only for its own learner/);
	await assert.rejects(insert("private_release_id, group_id, assigned_by", [release, w.klas, "mama"]));
	await assert.rejects(insert("private_release_id, publication_id, learner_id, assigned_by", [release, w.publication, w.ann, "mama"]));
	await assert.rejects(insert("publication_id, learner_id, assigned_by", [release, w.ann, "mama"]), /active publication/);
	await assert.rejects(pool.query("UPDATE private_releases SET learner_id = $2 WHERE id = $1", [release, w.bo]), /never changes/);

	const reaches = async () => (await w.assignments.availableForLearner(w.ann)).length;
	assert.equal(await reaches(), 1);
	// another role, even one that may still be linked to this child, no longer gives unreviewed work
	const membership = w.assignments.membership;
	w.assignments.membership = async (sub) => ({ ...(await membership(sub)), role: "breinhap.tutor" });
	assert.equal(await reaches(), 0);
	w.assignments.membership = membership;
	assert.equal(await reaches(), 1);
	await w.content.archive(mama, id);
	assert.equal(await reaches(), 0);

	const second = await finished(w.mama);
	const { hash: other } = await w.assignments.privateMission(mama, second);
	await give(mama, { objectId: second, hash: other });
	assert.equal(await reaches(), 1);
	await w.directory.unlink(boss, w.links.mama);
	assert.equal(await reaches(), 0);
	w.links.mama = await w.directory.link(boss, mama, { learnerId: w.ann });
	assert.equal(await reaches(), 1);
	await w.store.revokeMember("mama");
	assert.equal(await reaches(), 0);
});

/** Mama also has a child she added herself, and an own mission that Ann already has. */
async function family(w) {
	w.child = await w.directory.addOwnChild(as("mama", "parent"), { displayName: "Dré", schoolYear: 1 });
	w.own = await finished(w.mama);
	const { hash } = await w.assignments.privateMission(as("mama", "parent"), w.own);
	await w.assignments.assignPrivate(as("mama", "parent"), { objectId: w.own, learnerId: w.ann, hash, confirmed: true });
}
const PAGES = (w) => [
	"/",
	`/geven?voor=learner:${w.ann}`,
	`/geven/voor?voor=learner:${w.ann}&publicatie=${w.publication}`,
	`/geven/nakijken?voor=learner:${w.ann}&publicatie=${w.publication}&vanaf=${today()}&tot=`,
	"/kinderen/nieuw",
	...(w.child ? [`/kinderen/${w.child}`] : []),
	...(w.own ? [`/geven/voor?eigen=${w.own}`, `/geven/nakijken?eigen=${w.own}&voor=learner:${w.ann}&vanaf=${today()}&tot=`] : []),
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
	await family(w);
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
			if (lang !== "nl") assert.doesNotMatch(page.body, /Missie geven|Mijn inhoud|Volgende|Opwarmen|>Leren<|niet begonnen|Voortgang|Kind toevoegen|privé\b(?!e)|nagekeken/, `${lang} ${path}`);
		}
});

test("browser: keyboard only, without JavaScript, from 320 px, in light and dark", async () => {
	const w = await world();
	const base = await make(w.mama);
	await family(w);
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
			// a link code: first the question about 13 and older, then the code with the steps for the child
			const fits = async (name) => {
				const metrics = await (await context.newCDPSession(page)).send("Page.getLayoutMetrics");
				assert.ok(metrics.cssContentSize.width <= width, `${name} is ${metrics.cssContentSize.width}px wide at ${width}px`);
				if (process.env.STUDIO_SHOTS) await page.screenshot({ path: `${process.env.STUDIO_SHOTS}/${width}-${colorScheme}-${name}.png`, fullPage: true });
			};
			await page.goto(`${ORIGIN}/`);
			const account = page.locator("details", { has: page.getByRole("button", { name: /^(Koppelcode maken|Nieuwe code)$/ , includeHidden: true }) }).first();
			await account.locator("summary").click();
			await account.getByRole("button", { name: /^(Koppelcode maken|Nieuwe code)$/ }).click();
			await page.getByRole("checkbox", { name: /is 13 jaar of ouder/ }).check();
			await fits("code-question");
			await page.getByRole("button", { name: "Koppelcode maken" }).click();
			await page.getByText("Ga naar breinhap.com en kies Leerling aanmelden.").waitFor();
			await fits("code");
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
