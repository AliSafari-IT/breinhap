// The student's pages against a real Redis and a real Postgres, over the real HTTP server (breinhap#135,
// breinhap#156): a student types only the code from an adult on breinhap.com/p and lands on /p/mijn. The student
// session is its own cookie and its own store entries: it opens nothing on management, and a management session
// opens nothing here. The second part drives a real Chromium without JavaScript at 320, 390 and 1280 px.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { chromium } from "playwright";

import { migrate } from "../src/db.mjs";
import { AssignmentStore } from "../src/assignments.mjs";
import { ContentStore } from "../src/content.mjs";
import { Directory } from "../src/directory.mjs";
import { createIdentity, ORIGIN } from "../src/identity.mjs";
import { displayCode, LearnerCodes } from "../src/learner-codes.mjs";
import { createManagementServer } from "../src/server.mjs";
import { PublishingStore } from "../src/publishing.mjs";
import { ProgressStore } from "../src/progress.mjs";
import { STUDENT_ABSOLUTE_MS, STUDENT_IDLE_MS, STUDENT_SHARED_ABSOLUTE_MS, STUDENT_SHARED_IDLE_MS } from "../src/store.mjs";
import { fakeAccounts } from "./fake-accounts.mjs";
import { makeStore, member } from "./helpers.mjs";

const PUBLIC = "https://breinhap.com";
const STUDENT = "__Secure-bh-student";
const DAY = 86_400_000;
const adminPrincipal = { sub: "admin", role: "breinhap.admin" };

let admin;
let pool;
const servers = [];
const database = `breinhap_student_${randomBytes(6).toString("hex")}`;
before(async () => {
	if (!process.env.POSTGRES_TEST_URL)
		throw new Error("Use pnpm --filter @breinhap/management test, or set POSTGRES_TEST_URL for this suite");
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
	await Promise.all(
		servers.map((s) => {
			const closed = new Promise((resolve) => s.close(resolve));
			s.closeAllConnections();
			return closed;
		}),
	);
	await pool?.end();
	await admin?.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
	await admin?.end();
});

/** One workspace: identity on Redis, the directory on Postgres, the server on a local port. */
async function world({ wrapProgress = (store) => store } = {}) {
	const clock = { time: Date.now() };
	const now = () => clock.time;
	const store = await makeStore(now);
	await member(store, "admin", "breinhap.admin");
	await member(store, "teacher", "breinhap.teacher");
	const people = fakeAccounts({ now });

	const identity = createIdentity({ store, accounts: people, studentSignIn: true, now, version: "9.9.9" });
	const directory = await new Directory({ pool, workspace: store.workspace }).ready();
	const learnerCodes = new LearnerCodes({ directory, tag: store.tag.bind(store), clock: now });
	// breinhap#136: the same assignment boundary the server builds, to prepare homework in tests
	const assignments = new AssignmentStore({ directory, membership: (sub) => store.membership(sub) });
	const content = new ContentStore({ directory });
	const publishing = new PublishingStore({ content });
	// breinhap#36: the saved progress, wrappable so a test can make a write fail
	const progress = wrapProgress(new ProgressStore({ directory }));
	const server = createManagementServer({ identity, directory, learnerCodes, progress });
	servers.push(server);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	const learner = async (displayName = "Lina") => directory.createLearner(adminPrincipal, { displayName, schoolYear: 3 });
	const code = async (learnerId) => (await learnerCodes.create(adminPrincipal, learnerId)).code;
	let n = 0;
	const adult = (role = "teacher") => ({ sub: `test:${role}-${++n}`, role: `breinhap.${role}` });
	const sources = [{ kind: "own", title: "Eigen werk" }];
	/** A published, independently approved object with one mission (a card, a choice, an order). */
	const publication = async () => {
		const author = adult("teacher");
		const reviewer = adult("parent");
		const publisher = adult("teacher");
		await directory.grantCapability(adminPrincipal, reviewer, "content.review");
		await directory.grantCapability(adminPrincipal, publisher, "content.publish");
		const draft = {
			schemaVersion: 1,
			id: `lo-${++n}`,
			subject: "biologie",
			title: "Prikkel en reactie",
			grade: 3,
			curriculum: { leerdoel: "De leerlingen leggen prikkel en reactie uit." },
			review: { status: "draft" },
			missions: [
				{
					id: `m-${n}`,
					title: "Wat is een prikkel?",
					minutes: 3,
					warmup: { text: "Denk aan iets dat je laat schrikken." },
					learn: [{ text: "Een prikkel is een verandering die een organisme waarneemt." }],
					practice: [
						{
							kind: "choice",
							prompt: "Wat is een prikkel?",
							options: ["Een verandering", "Een spier"],
							answerIndex: 0,
							explanation: "Een prikkel is een verandering in de omgeving.",
						},
					],
					check: [
						{
							kind: "order",
							prompt: "Zet in volgorde.",
							items: ["prikkel", "reactie", "receptor"],
							explanation: "Eerst de prikkel, dan de receptor, dan de reactie.",
						},
					],
				},
			],
		};
		await content.create(author, draft, sources);
		await content.snapshot(author, draft.id, 1);
		await content.submit(author, draft.id, 1);
		await content.review(reviewer, draft.id, 1, "approved");
		const published = await publishing.publish(publisher, draft.id, 1);
		return { ...published, objectId: draft.id, publisher };
	};
	return { clock, store, people, identity, directory, learnerCodes, assignments, publishing, publication, progress, server, port: server.address().port, learner, code };
}

/** A browser as the server sees it: a cookie jar, the public Host and Origin unless told otherwise. */
function browser(w, { lang } = {}) {
	const jar = new Map();
	const raw = new Map(); // the full Set-Cookie line per name, to check its attributes
	const cookieHeader = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
	const request = (method, path, { form, body, origin = PUBLIC, host = "breinhap.com", cookie, type = "application/x-www-form-urlencoded", headers = {} } = {}) =>
		new Promise((resolve, reject) => {
			const payload = body ?? (form ? new URLSearchParams(form).toString() : undefined);
			const req = http.request(
				{
					hostname: "127.0.0.1",
					port: w.port,
					path,
					method,
					headers: {
						Host: host,
						Cookie: cookie ?? cookieHeader(),
						...(lang ? { "Accept-Language": lang } : {}),
						...(method === "POST" && origin ? { Origin: origin } : {}),
						...(payload !== undefined ? { "Content-Type": type, "Content-Length": Buffer.byteLength(payload) } : {}),
						...headers,
					},
				},
				(res) => {
					const parts = [];
					res.on("data", (chunk) => parts.push(chunk));
					res.on("end", () => {
						for (const line of res.headers["set-cookie"] ?? []) {
							const [pair] = line.split(";");
							const name = pair.slice(0, pair.indexOf("="));
							raw.set(name, line);
							if (/Max-Age=0/.test(line)) jar.delete(name);
							else jar.set(name, pair.slice(name.length + 1));
						}
						resolve({ status: res.statusCode, headers: res.headers, location: res.headers.location, body: Buffer.concat(parts).toString("utf8") });
					});
				},
			);
			req.on("error", reject);
			req.end(payload);
		});
	const csrf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1];
	const get = (path, options) => request("GET", path, options);
	const post = (path, form, options) => request("POST", path, { form, ...options });
	/** Types the code on the sign-in page: a session, or the page that refused. */
	async function signIn(code, { shared = false } = {}) {
		const start = await get("/p/aanmelden");
		assert.equal(start.status, 200);
		return post("/p/aanmelden", { csrf: csrf(start.body), code, ...(shared ? { gedeeld: "1" } : {}) });
	}
	return { jar, raw, get, post, request, csrf, signIn, cookieHeader };
}

const sessionKey = (w, id) => w.store.keyFor("student-session", id);

test("a student types only the code from an adult and lands on /p/mijn; the next visit goes straight there", async () => {
	const w = await world();
	const learnerId = await w.learner("Lina Maes");
	const code = await w.code(learnerId);
	const b = browser(w);

	const start = await b.get("/p/aanmelden");
	assert.equal(start.status, 200);
	assert.match(start.body, /<h1>Leerling aanmelden<\/h1>/);
	// one line about age, right before the one field; nothing else is asked
	assert.match(start.body, /Voor leerlingen van 13 jaar of ouder\.<\/p><div class="field"><label for="code">Je code<\/label>/);
	assert.doesNotMatch(start.body, /type="email"|name="(email|age|leeftijd|geboortedatum|birth|naam|name)"/i);
	assert.match(start.body, /Ik zit op een gedeelde computer/);
	assert.match(start.body, /Vraag een nieuwe aan je ouder, begeleider of leerkracht/);
	assert.match(start.body, /href="https:\/\/management\.breinhap\.com\/login"/);
	assert.doesNotMatch(start.body, /<script(?! src="\/p\/assets\/demo-banner\.js"><\/script>)|style=|<style/, "no script but the demo banner's, no inline style");
	assert.match(start.headers["content-security-policy"], /script-src 'self'; style-src 'self'/);

	// typed the way the adult's page shows it: grouped, any case, a stray space
	const signedIn = await b.post("/p/aanmelden", { csrf: b.csrf(start.body), code: ` ${displayCode(code).toLowerCase()} ` });
	assert.equal(signedIn.status, 303);
	assert.equal(signedIn.location, "/p/mijn");
	assert.match(b.raw.get(STUDENT), /^__Secure-bh-student=[A-Za-z0-9_-]{43}; Path=\/p; Secure; HttpOnly; SameSite=Lax; Max-Age=7776000$/);
	assert.ok(![...b.raw.keys()].some((name) => name.startsWith("__Host-")), "no management cookie on this Host");
	assert.deepEqual([...b.jar.keys()], [STUDENT], "the form cookie is gone once the session exists");
	const mine = await b.get("/p/mijn");
	assert.equal(mine.status, 200);
	assert.match(mine.body, /<h1>Mijn opdrachten<\/h1>/);
	assert.match(mine.body, /<form method="post" action="\/p\/afmelden">/);
	assert.equal((await b.get("/p/aanmelden")).location, "/p/mijn");

	// the same code works again, on another device, while the first stays signed in
	const phone = browser(w);
	assert.equal((await phone.signIn(code)).location, "/p/mijn");
	assert.equal((await phone.get("/p/mijn")).status, 200);
	assert.equal((await b.get("/p/mijn")).status, 200);

	// what is stored: a keyed tag of the code, and in the session the code's id and two letters
	const { rows } = await pool.query("SELECT * FROM learner_codes WHERE workspace_id = $1", [w.directory.workspace]);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].learner_id, learnerId);
	assert.equal(w.people.sent.length, 0, "no e-mail is ever sent");
	const session = await w.store.getStudentSession(b.jar.get(STUDENT), false);
	assert.deepEqual(Object.keys(session).sort(), ["authTime", "csrf", "expires", "initials", "issuedAt", "kind", "shared", "sid", "sub"]);
	assert.deepEqual([session.sub, session.initials], [rows[0].id, "LM"]);
	for (const dump of [JSON.stringify(session), JSON.stringify(rows), JSON.stringify((await pool.query("SELECT * FROM audit_events")).rows)])
		assert.ok(!dump.includes(code) && !dump.includes(displayCode(code)) && !dump.includes("Lina"), "neither the code nor the name");

	// the pages of the earlier design, with an e-mail address, are gone
	for (const path of ["/p/aanmelden/code", "/p/koppelen", "/p/account-verwijderen", "/p/mijn/gegevens/ontkoppelen"]) assert.equal((await b.get(path)).status, 404, path);
	// a query string is dropped, never echoed
	assert.equal((await b.get(`/p/mijn?code=${code}`)).location, "/p/mijn");
});

test("every code that does not work gets the same calm answer, and the student can try again", async () => {
	const w = await world();
	const replaced = await w.code(await w.learner("Ana"));
	const ana = (await w.directory.learners(adminPrincipal)).find((l) => l.displayName === "Ana").id;
	const working = await w.code(ana);
	const bram = await w.learner("Bram");
	const stopped = await w.code(bram);
	await w.learnerCodes.stop(adminPrincipal, bram);
	const cas = await w.learner("Cas");
	const archived = await w.code(cas);
	await w.directory.archiveLearner(adminPrincipal, cas);

	const b = browser(w);
	const token = b.csrf((await b.get("/p/aanmelden")).body);
	const answers = [];
	for (const code of ["ABCDEFGHJK", replaced, stopped, archived, "", "te-kort", "x".repeat(24), "O0I1O0I1O0"]) {
		const res = await b.post("/p/aanmelden", { csrf: token, code });
		assert.equal(res.status, 400, code);
		answers.push(res.body);
	}
	assert.equal(new Set(answers).size, 1, "wrong, replaced, stopped, archived and malformed codes answer alike");
	assert.match(answers[0], /role="alert" id="fout">Deze code werkt niet\. Kijk hem nog eens na, of vraag een nieuwe\./);
	assert.match(answers[0], /aria-describedby="fout leeftijd" aria-invalid="true"/);
	assert.ok(!b.jar.has(STUDENT));
	// the shared-computer choice survives a typing mistake
	assert.match((await b.post("/p/aanmelden", { csrf: token, code: "ABCDEFGHJK", gedeeld: "1" })).body, /name="gedeeld" value="1" checked/);
	assert.equal((await b.post("/p/aanmelden", { csrf: token, code: working })).location, "/p/mijn");
});

test("sign-out ends the session at once; the code keeps working", async () => {
	const w = await world();
	const code = await w.code(await w.learner());
	const b = browser(w);
	await b.signIn(code);
	const mine = await b.get("/p/mijn");
	assert.equal(mine.status, 200);
	const stolen = b.cookieHeader();
	const id = b.jar.get(STUDENT);

	// GET never signs out
	const viaGet = await b.get("/p/afmelden");
	assert.equal(viaGet.status, 405);
	assert.equal(viaGet.headers.allow, "POST");
	// nor does a POST without the session's token
	assert.equal((await b.post("/p/afmelden", { csrf: "x".repeat(43) })).status, 403);
	assert.equal((await b.get("/p/mijn")).status, 200);

	const out = await b.post("/p/afmelden", { csrf: b.csrf(mine.body) });
	assert.equal(out.status, 303);
	assert.equal(out.location, "/p/aanmelden");
	assert.match(b.raw.get(STUDENT), /^__Secure-bh-student=; Path=\/p; Secure; HttpOnly; SameSite=Lax; Max-Age=0$/);
	assert.equal(await w.store.client.exists(sessionKey(w, id)), 0, "the store entry is gone");
	// the old cookie, kept by someone else, opens nothing
	const replay = await b.get("/p/mijn", { cookie: stolen });
	assert.equal(replay.status, 303);
	assert.equal(replay.location, "/p/aanmelden");
	// signing out twice is calm
	assert.equal((await b.post("/p/afmelden", {})).status, 303);
	assert.equal((await b.signIn(code)).location, "/p/mijn");
});

test("/p/session tells the breinhap.com navbar whether a student is signed in: initials only, same-origin, without extending the session", async () => {
	const w = await world();
	const b = browser(w);
	const state = async (options) => {
		const res = await b.get("/p/session", options);
		assert.equal(res.status, 200);
		assert.match(res.headers["content-type"], /^application\/json/);
		assert.equal(res.headers["cache-control"], "no-store");
		// same-origin: no CORS answer for anyone
		assert.equal(res.headers["access-control-allow-origin"], undefined);
		return JSON.parse(res.body);
	};
	// anonymous: a plain answer, no cookie set, no budget spent
	assert.deepEqual(await state(), { active: false });

	await b.signIn(await w.code(await w.learner("Lina")));
	const id = b.jar.get(STUDENT);
	assert.equal((await b.get("/p/session")).body, '{"active":true,"initials":"L"}', "nothing else about the student leaves");

	// the probe does not keep an idle session alive
	const ttl = await w.store.client.pTTL(sessionKey(w, id));
	w.clock.time += 60_000;
	await state();
	assert.ok((await w.store.client.pTTL(sessionKey(w, id))) <= ttl, "not touched");

	// GET and HEAD only; never on the management Host
	assert.equal((await b.post("/p/session", {})).status, 405);
	assert.equal((await b.request("HEAD", "/p/session")).status, 200);
	assert.equal((await b.get("/p/session", { host: "management.breinhap.com" })).status, 404);

	// a session that ended answers signed out and the stale cookie goes
	const mine = await b.get("/p/mijn");
	const stolen = b.cookieHeader();
	await b.post("/p/afmelden", { csrf: b.csrf(mine.body) });
	const ended = await b.get("/p/session", { cookie: stolen });
	assert.deepEqual(JSON.parse(ended.body), { active: false });
	assert.match([ended.headers["set-cookie"]].flat().join("\n"), /__Secure-bh-student=; Path=\/p;.*Max-Age=0/);
	// an adult's management cookie is not a student session
	assert.deepEqual(await state({ cookie: `__Host-breinhap-session=${id}` }), { active: false });
});

test("the session lasts 14 days idle and 90 days at most; on a shared computer it ends with the browser", async () => {
	const w = await world();
	const code = await w.code(await w.learner("Tess"));
	const b = browser(w);
	await b.signIn(code);
	const id = b.jar.get(STUDENT);
	const ttl = await w.store.client.pTTL(sessionKey(w, id));
	assert.ok(ttl > STUDENT_IDLE_MS - 60_000 && ttl <= STUDENT_IDLE_MS, `idle entry of 14 days, got ${ttl}`);
	const session = await w.store.getStudentSession(id, false);
	assert.equal(session.expires, w.clock.time + STUDENT_ABSOLUTE_MS);
	assert.equal(session.shared, false);

	// activity renews the idle time, never past the absolute end
	w.clock.time += 80 * DAY;
	assert.equal((await b.get("/p/mijn")).status, 200);
	const late = await w.store.client.pTTL(sessionKey(w, id));
	assert.ok(late > 10 * DAY - 60_000 && late <= 10 * DAY, `capped at the 10 days left, got ${late}`);
	w.clock.time += 10 * DAY + 1000;
	const expired = await b.get("/p/mijn");
	assert.equal(expired.status, 303);
	assert.equal(expired.location, "/p/aanmelden");
	assert.equal(await w.store.client.exists(sessionKey(w, id)), 0);
	assert.ok(!b.jar.has(STUDENT), "the dead cookie is cleared");

	// an idle entry that Redis let go is simply signed out; the code still works after all that time
	const idle = browser(w);
	assert.equal((await idle.signIn(code)).location, "/p/mijn");
	await w.store.client.del(sessionKey(w, idle.jar.get(STUDENT)));
	assert.equal((await idle.get("/p/mijn")).location, "/p/aanmelden");

	// 'Ik zit op een gedeelde computer': a cookie without Max-Age, a short entry
	const shared = browser(w);
	assert.equal((await shared.signIn(code, { shared: true })).status, 303);
	assert.match(shared.raw.get(STUDENT), /^__Secure-bh-student=[A-Za-z0-9_-]{43}; Path=\/p; Secure; HttpOnly; SameSite=Lax$/);
	const sharedId = shared.jar.get(STUDENT);
	const sharedTtl = await w.store.client.pTTL(sessionKey(w, sharedId));
	assert.ok(sharedTtl > STUDENT_SHARED_IDLE_MS - 60_000 && sharedTtl <= STUDENT_SHARED_IDLE_MS, `2 hours idle, got ${sharedTtl}`);
	assert.equal((await w.store.getStudentSession(sharedId, false)).expires, w.clock.time + STUDENT_SHARED_ABSOLUTE_MS);
	w.clock.time += STUDENT_SHARED_ABSOLUTE_MS + 1000;
	assert.equal((await shared.get("/p/mijn")).location, "/p/aanmelden");
});

test("every POST needs the exact Origin and its CSRF token; forms are bounded and duplicate-free", async () => {
	const w = await world();
	const code = await w.code(await w.learner());
	const anon = browser(w);
	const formToken = anon.csrf((await anon.get("/p/aanmelden")).body);
	for (const origin of ["https://management.breinhap.com", "https://evil.example", "http://breinhap.com", "null", ""]) {
		const res = await anon.post("/p/aanmelden", { csrf: formToken, code }, { origin });
		assert.equal(res.status, 403, `Origin ${origin || "(none)"}`);
	}
	const noToken = await anon.post("/p/aanmelden", { code });
	assert.equal(noToken.status, 403);
	assert.match(noToken.body, /Deze pagina stond te lang open\./);
	// a token made for another browser's form cookie does not fit
	const elsewhere = browser(w);
	const foreign = elsewhere.csrf((await elsewhere.get("/p/aanmelden")).body);
	assert.notEqual(foreign, formToken);
	assert.equal((await anon.post("/p/aanmelden", { csrf: foreign, code })).status, 403);
	// and without the form cookie no token fits
	assert.equal((await anon.request("POST", "/p/aanmelden", { form: { csrf: formToken, code }, cookie: "" })).status, 403);
	// duplicate fields, a JSON body and an oversized body are refused outright
	const refusedOutright = async (path, token) => {
		assert.equal((await anon.request("POST", path, { body: `csrf=${token}&csrf=${token}&code=${code}` })).status, 400, path);
		assert.equal((await anon.request("POST", path, { body: JSON.stringify({ csrf: token }), type: "application/json" })).status, 400, path);
		assert.equal((await anon.request("POST", path, { body: `csrf=${token}&code=${"A".repeat(20_000)}` })).status, 400, path);
	};
	await refusedOutright("/p/aanmelden", formToken);
	assert.ok(!anon.jar.has(STUDENT));

	// (the request without cookies got a fresh form cookie, so the form is opened again)
	assert.equal((await anon.signIn(code)).status, 303);
	const sessionToken = anon.csrf((await anon.get("/p/mijn")).body);
	assert.notEqual(sessionToken, formToken);
	assert.equal((await anon.post("/p/afmelden", { csrf: sessionToken }, { origin: "https://management.breinhap.com" })).status, 403);
	assert.equal((await anon.post("/p/afmelden", { csrf: formToken })).status, 403);
	assert.equal((await anon.post("/p/afmelden", {})).status, 403);
	await refusedOutright("/p/afmelden", sessionToken);
	assert.equal((await anon.get("/p/mijn")).status, 200, "still signed in");
	// other methods
	for (const path of ["/p/aanmelden", "/p/mijn", "/p/afmelden"]) assert.equal((await anon.request("DELETE", path)).status, 405, path);
	assert.equal((await anon.request("POST", "/p/mijn", { form: { csrf: sessionToken } })).status, 405);
});

test("the Host boundary: the student routes answer 404 on the management Host, and neither session counts for the other", async () => {
	const w = await world();
	const code = await w.code(await w.learner("Zoë"));
	const b = browser(w);
	await b.signIn(code);
	const mine = await b.get("/p/mijn");
	assert.equal(mine.status, 200);
	const token = b.csrf(mine.body);
	const id = b.jar.get(STUDENT);

	// on management.breinhap.com these routes do not exist, with or without a student session
	for (const path of ["/p/aanmelden", "/p/mijn", "/p/afmelden"]) {
		for (const options of [{}, { cookie: "" }]) {
			const res = await b.get(path, { host: "management.breinhap.com", ...options });
			assert.equal(res.status, 404, `GET ${path}`);
			assert.doesNotMatch(res.body, /Mijn opdrachten|Je code|Leerling aanmelden/);
			const posted = await b.post(path, { csrf: token, code }, { host: "management.breinhap.com", origin: ORIGIN, ...options });
			assert.equal(posted.status, 404, `POST ${path}`);
		}
	}
	assert.equal(await w.store.client.exists(sessionKey(w, id)), 1, "nothing on the management Host signed the student out");
	// an unknown Host is misdirected
	assert.equal((await b.get("/p/mijn", { host: "evil.example" })).status, 421);

	// a student session opens no management route or API, also when its id is offered as management's cookie
	for (const cookie of [b.cookieHeader(), `__Host-breinhap-session=${id}`, `${b.cookieHeader()}; __Host-breinhap-session=${id}`]) {
		for (const path of ["/", "/bibliotheek", "/leerlingen", "/beheer", "/beheer/leerlingen", "/instellingen", "/registreren"]) {
			const res = await b.get(path, { host: "management.breinhap.com", cookie });
			assert.equal(res.status, 303, `${path} ${res.status}`);
			assert.match(res.location, /^\/(login|register)/, path);
		}
		const state = await b.get("/auth/session", { host: "management.breinhap.com", cookie });
		assert.deepEqual(JSON.parse(state.body), { active: false, access: false });
		const made = await b.post("/leerlingen/code", { csrf: token, learner: "x" }, { host: "management.breinhap.com", origin: ORIGIN, cookie });
		assert.equal(made.status, 303);
		assert.match(made.location, /^\/login/);
	}

	// a management session is not a student session: neither under its own cookie nor offered as the student's
	const [name, adultId] = w.people.login("admin").split("=");
	assert.equal((await b.get("/", { host: "management.breinhap.com", cookie: `${name}=${adultId}` })).status, 200, "a real management session");
	for (const cookie of [`${name}=${adultId}`, `${STUDENT}=${adultId}`]) {
		const res = await b.get("/p/mijn", { cookie });
		assert.equal(res.status, 303);
		assert.equal(res.location, "/p/aanmelden");
		const start = await b.get("/p/aanmelden", { cookie });
		assert.equal(start.status, 200, "an adult's cookie shows the sign-in form like anyone's");
		assert.ok(![start.headers["set-cookie"] ?? []].flat().some((line) => line.includes(name)), "the management cookie is neither set nor cleared here");
	}
	assert.ok(w.people.sessions.has(adultId), "the management session was not touched");
	// and the store keeps the two apart
	assert.equal(await w.store.getSession(id, false), null);
	assert.equal(await w.store.getStudentSession(adultId, false), null);
});

test("a stopped or replaced code ends every session made with it at the next request; archiving too", async () => {
	const w = await world();
	const learnerId = await w.learner();
	const b = browser(w);
	const phone = browser(w);
	const first = await w.code(learnerId);
	await b.signIn(first);
	await phone.signIn(first);

	await w.learnerCodes.stop(adminPrincipal, learnerId);
	for (const device of [b, phone]) {
		const id = device.jar.get(STUDENT);
		const next = await device.get("/p/mijn");
		assert.equal(next.status, 303);
		assert.equal(next.location, "/p/aanmelden", "the very next request no longer opens /p/mijn");
		assert.ok(!device.jar.has(STUDENT));
		assert.equal(await w.store.client.exists(sessionKey(w, id)), 0);
	}
	assert.equal((await b.signIn(first)).status, 400);

	// a new code opens the same profile; making yet another one stops it
	const second = await w.code(learnerId);
	assert.equal((await b.signIn(second)).location, "/p/mijn");
	const third = await w.code(learnerId);
	assert.equal((await b.get("/p/mijn")).location, "/p/aanmelden");
	assert.equal((await b.signIn(second)).status, 400);
	assert.equal((await b.signIn(third)).location, "/p/mijn");
	await w.directory.archiveLearner(adminPrincipal, learnerId);
	assert.equal((await b.get("/p/mijn")).location, "/p/aanmelden");
	assert.equal((await b.signIn(third)).status, 400);
});

test("guessing is limited per address, on the real counter, and a refused try does not stop the code", async () => {
	const w = await world();
	// the counter works in fixed windows of 15 minutes: start at the beginning of one, so moving the clock stays inside it
	w.clock.time = Math.ceil(w.clock.time / 900_000) * 900_000;
	const code = await w.code(await w.learner());
	const b = browser(w);
	const token = b.csrf((await b.get("/p/aanmelden")).body);
	for (let n = 0; n < 300; n++) {
		// the general limit per minute comes first for a fast guesser
		if (n % 150 === 149) w.clock.time += 61_000;
		const res = await b.post("/p/aanmelden", { csrf: token, code: "ABCDEFGHJK" });
		if (res.status === 429) break;
		assert.equal(res.status, 400, `guess ${n + 1}`);
	}
	const blocked = await b.post("/p/aanmelden", { csrf: token, code });
	assert.equal(blocked.status, 429);
	assert.equal(blocked.headers["retry-after"], "60");
	assert.match(blocked.body, /Dat waren veel pogingen\./);
	w.clock.time += 16 * 60_000;
	assert.equal((await b.post("/p/aanmelden", { csrf: token, code })).location, "/p/mijn");
});

test("the pages speak nl, fr, en and de", async () => {
	const w = await world();
	const expected = {
		nl: ["nl-BE", "Leerling aanmelden", "Voor leerlingen van 13 jaar of ouder.", "Deze code werkt niet."],
		fr: ["fr-BE", "Connexion élève", "Pour les élèves de 13 ans ou plus.", "Ce code ne fonctionne pas."],
		en: ["en", "Student sign-in", "For students aged 13 or older.", "This code does not work."],
		de: ["de-BE", "Anmeldung für Schülerinnen und Schüler", "Für Schülerinnen und Schüler ab 13 Jahren.", "Dieser Code funktioniert nicht."],
	};
	for (const [lang, [htmlLang, title, age, wrong]] of Object.entries(expected)) {
		const b = browser(w, { lang: `${lang}-BE,${lang};q=0.9` });
		const start = await b.get("/p/aanmelden");
		assert.match(start.body, new RegExp(`<html lang="${htmlLang}">`));
		assert.ok(start.body.includes(`<h1>${title}</h1>`), lang);
		assert.ok(start.body.includes(age), lang);
		assert.ok((await b.signIn("ABCDEFGHJK")).body.includes(wrong), lang);
		assert.equal((await b.signIn(await w.code(await w.learner(`Leerling ${lang}`)))).location, "/p/mijn");
	}
});

// ── breinhap#136: the assigned homework ─────────────────────────────────────────────────────────

const iso = (ms) => new Date(ms).toISOString();

/** The hidden fields of the player's form on this screen, ready to post as the next step. */
const nextForm = (html) => {
	const grab = (name) => new RegExp(`name="${name}" value="([^"]*)"`).exec(html)?.[1];
	return { csrf: grab("csrf"), missie: grab("missie"), stap: grab("stap"), a: grab("a") };
};

/** An adult with a membership and a link to this learner or group. */
async function linkedAdult(w, { role = "breinhap.parent", target } = {}) {
	const principal = { sub: `adult-${randomBytes(4).toString("hex")}`, role };
	await member(w.store, principal.sub, role);
	const link = await w.directory.link(adminPrincipal, principal, target);
	return { principal, link };
}

test("a student sees the assigned homework on /p/mijn and plays a mission through", async () => {
	const w = await world();
	const learnerId = await w.learner("Lina");
	const publication = await w.publication();
	const { principal } = await linkedAdult(w, { target: { learnerId } });
	const assignment = await w.assignments.assign(principal, {
		publicationId: publication.id,
		audienceKind: "learner",
		audienceId: learnerId,
		availableUntil: iso(w.clock.time + 7 * DAY),
	});

	const b = browser(w);
	await b.signIn(await w.code(learnerId));
	const mine = await b.get("/p/mijn");
	assert.equal(mine.status, 200);
	assert.match(mine.body, /Prikkel en reactie/);
	assert.match(mine.body, /Biologie · Jaar 3/);
	assert.match(mine.body, /1 missie\(s\), samen ongeveer 3 minuten/);
	assert.match(mine.body, /Tot en met /);
	const id = /\/p\/mijn\/([0-9a-f-]{36})/.exec(mine.body)?.[1];
	assert.equal(id, assignment.id, "the list links the assignment by its own id");

	// what it is about: the goal, the adult's role (never a name), one Start per mission
	const detail = await b.get(`/p/mijn/${id}`);
	assert.equal(detail.status, 200);
	assert.match(detail.body, /<h1>Prikkel en reactie<\/h1>/);
	assert.match(detail.body, /De leerlingen leggen prikkel en reactie uit\./);
	assert.match(detail.body, /Van je ouder/);
	assert.match(detail.body, /Wat is een prikkel\?/);
	assert.match(detail.body, /2 vragen, ongeveer 3 minuten/);
	assert.doesNotMatch(detail.body, /papa|Papa/);
	const token = b.csrf(detail.body);

	// the existing player, one card or question per screen: Opwarmen → Leren → Doen → Check
	const warm = await b.post(`/p/mijn/${id}`, { csrf: token, missie: "0", stap: "0", a: "" });
	assert.equal(warm.status, 200);
	assert.match(warm.body, /aria-current="step">Opwarmen<\//);
	assert.match(warm.body, /Denk aan iets dat je laat schrikken\./);
	const learn = await b.post(`/p/mijn/${id}`, nextForm(warm.body));
	assert.match(learn.body, /aria-current="step">Leren<\//);
	const asked = await b.post(`/p/mijn/${id}`, nextForm(learn.body));
	assert.match(asked.body, /aria-current="step">Doen<\//);
	assert.match(asked.body, /name="kies"/);
	const done = await b.post(`/p/mijn/${id}`, { ...nextForm(asked.body), kies: "0" });
	assert.match(done.body, /Klopt\./);
	assert.match(done.body, /Een prikkel is een verandering in de omgeving\./);
	const checked = await b.post(`/p/mijn/${id}`, nextForm(done.body));
	assert.match(checked.body, /aria-current="step">Check<\//);
	assert.match(checked.body, /name="plaats0"/);
	const finished = await b.post(`/p/mijn/${id}`, { ...nextForm(checked.body), plaats0: "0", plaats1: "1", plaats2: "2" });
	assert.match(finished.body, /Klopt\./);
	const wrapped = await b.post(`/p/mijn/${id}`, nextForm(finished.body));
	assert.match(wrapped.body, /Missie klaar/);
	assert.match(wrapped.body, /Je had 2 van de 2 vragen juist\./);

	// the run lives only in the posted form: the same GET still shows the assignment page
	assert.match((await b.get(`/p/mijn/${id}`)).body, /<h1>Prikkel en reactie<\/h1>/);
	// and the student's own list is the only way back
	assert.match(wrapped.body, /href="\/p\/mijn">Terug naar mijn opdrachten<\/a>/);
});

test("the list sorts closing soonest first, and an assignment without a date comes last", async () => {
	const w = await world();
	const learnerId = await w.learner("Lina");
	const first = await w.publication();
	const second = await w.publication();
	const { principal } = await linkedAdult(w, { target: { learnerId } });
	const soon = await w.assignments.assign(principal, {
		publicationId: first.id,
		audienceKind: "learner",
		audienceId: learnerId,
		availableUntil: iso(w.clock.time + 2 * DAY),
	});
	const later = await w.assignments.assign(principal, {
		publicationId: second.id,
		audienceKind: "learner",
		audienceId: learnerId,
	});

	const b = browser(w);
	await b.signIn(await w.code(learnerId));
	const mine = await b.get("/p/mijn");
	const order = [...mine.body.matchAll(/\/p\/mijn\/([0-9a-f-]{36})/g)].map((m) => m[1]);
	assert.deepEqual(order, [soon.id, later.id], "the dated one first, the undated one last");
});

test("honest states: nothing assigned yet, and one calm page for every id the learner cannot see", async () => {
	const w = await world();
	const learnerId = await w.learner("Lina");
	const publication = await w.publication();
	const { principal } = await linkedAdult(w, { target: { learnerId } });
	const b = browser(w);
	await b.signIn(await w.code(learnerId));
	const goneTitle = /Deze opdracht is niet meer beschikbaar/;
	const foreign = "/p/mijn/00000000-0000-1000-8000-000000000000";

	// nothing assigned yet
	assert.match((await b.get("/p/mijn")).body, /Er staat nog geen opdracht voor je klaar\./);
	const unknown = await b.get(foreign);
	assert.equal(unknown.status, 404, "a made-up id is not found");
	assert.match(unknown.body, goneTitle);
	assert.match(unknown.body, /href="\/p\/mijn"/);
	assert.doesNotMatch(unknown.body, /Er ging iets mis|Deze link werkt niet/);

	// a not-yet-open window is invisible, exactly like nothing assigned
	const future = await w.assignments.assign(principal, {
		publicationId: publication.id,
		audienceKind: "learner",
		audienceId: learnerId,
		notBefore: iso(Date.now() + DAY),
	});
	assert.doesNotMatch((await b.get("/p/mijn")).body, /Prikkel en reactie/);
	const held = await b.get(`/p/mijn/${future.id}`);
	assert.equal(held.status, 404);
	assert.match(held.body, goneTitle);

	// the same publication once the window opens
	await w.assignments.update(principal, future.id, 1, { notBefore: null });
	const open = await b.get(`/p/mijn/${future.id}`);
	assert.equal(open.status, 200);
	assert.match((await b.get("/p/mijn")).body, /Prikkel en reactie/);

	// a revoked assignment closes it: the same calm page as every other missing id
	await w.assignments.revoke(principal, future.id);
	const closed = await b.get(`/p/mijn/${future.id}`);
	assert.equal(closed.status, 404, "revoked is the same calm page");
	assert.match(closed.body, goneTitle);
	assert.doesNotMatch((await b.get("/p/mijn")).body, /Prikkel en reactie/);

	// an expiring window: visible now, gone a moment later, same page as every other missing id
	const expiring = await w.assignments.assign(principal, {
		publicationId: publication.id,
		audienceKind: "learner",
		audienceId: learnerId,
		availableUntil: iso(Date.now() + 1500),
	});
	assert.equal((await b.get(`/p/mijn/${expiring.id}`)).status, 200);
	await new Promise((resolve) => setTimeout(resolve, 1700));
	assert.doesNotMatch((await b.get("/p/mijn")).body, /Prikkel en reactie/);
	const after = await b.get(`/p/mijn/${expiring.id}`);
	assert.equal(after.status, 404);
	assert.equal(after.body, unknown.body, "a closed window, a revoked assignment and a wrong id answer alike");

	// the publication itself is withdrawn: the still-assigned homework becomes not available
	const pulled = await w.publication();
	const pulledAssignment = await w.assignments.assign(principal, {
		publicationId: pulled.id,
		audienceKind: "learner",
		audienceId: learnerId,
	});
	await w.publishing.withdraw(pulled.publisher, pulled.objectId);
	const gone = await b.get(`/p/mijn/${pulledAssignment.id}`);
	assert.equal(gone.status, 404);
	assert.match(gone.body, goneTitle);
	assert.doesNotMatch((await b.get("/p/mijn")).body, /Prikkel en reactie/);

	// a visitor without a session sees nothing at all
	const anon = await browser(w).get(`/p/mijn/${pulledAssignment.id}`);
	assert.equal(anon.status, 303);
	assert.equal(anon.location, "/p/aanmelden");
});

test("a group assignment follows the group, and no name — adult, group or learner — ever appears", async () => {
	const w = await world();
	const learnerId = await w.learner("Lina");
	const group = await w.directory.createGroup(adminPrincipal, { name: "Klas 3A" });
	await w.directory.addToGroup(adminPrincipal, { groupId: group, learnerId });
	const publication = await w.publication();
	const { principal, link } = await linkedAdult(w, {
		role: "breinhap.teacher",
		target: { groupId: group },
	});
	const assignment = await w.assignments.assign(principal, { publicationId: publication.id, audienceKind: "group", audienceId: group });

	const b = browser(w);
	await b.signIn(await w.code(learnerId));
	const mine = await b.get("/p/mijn");
	assert.match(mine.body, /Prikkel en reactie/);
	assert.doesNotMatch(mine.body, /Klas 3A|Bram|Lina|juf|Juf/);
	const id = /\/p\/mijn\/([0-9a-f-]{36})/.exec(mine.body)?.[1];
	assert.equal(id, assignment.id);
	const detail = await b.get(`/p/mijn/${id}`);
	assert.match(detail.body, /Van je leerkracht/);
	assert.doesNotMatch(detail.body, /Klas 3A|test:|sub-|@school\.example/);

	// a learner outside the group gets the same calm page as everyone else
	const other = browser(w);
	assert.equal((await other.signIn(await w.code(await w.learner("Bram")))).location, "/p/mijn");
	assert.equal((await other.get(`/p/mijn/${id}`)).status, 404);

	// the teacher's link to the group is revoked: the homework stops without an error page
	await w.directory.unlink(adminPrincipal, link);
	const ended = await b.get(`/p/mijn/${id}`);
	assert.equal(ended.status, 404);
	assert.match(ended.body, /Deze opdracht is niet meer beschikbaar/);
	assert.match((await b.get("/p/mijn")).body, /Er staat nog geen opdracht voor je klaar\./);
});

test("the assignment steps need the session's CSRF token and the exact Origin", async () => {
	const w = await world();
	const learnerId = await w.learner("Lina");
	const publication = await w.publication();
	const { principal } = await linkedAdult(w, { target: { learnerId } });
	const assignment = await w.assignments.assign(principal, {
		publicationId: publication.id,
		audienceKind: "learner",
		audienceId: learnerId,
	});
	const b = browser(w);
	await b.signIn(await w.code(learnerId));
	const detail = await b.get(`/p/mijn/${assignment.id}`);
	assert.equal(detail.status, 200);
	const token = b.csrf(detail.body);
	const path = `/p/mijn/${assignment.id}`;
	const step = { csrf: token, missie: "0", stap: "0", a: "" };

	for (const origin of ["https://management.breinhap.com", "https://evil.example", "null", ""]) {
		const res = await b.post(path, step, { origin });
		assert.equal(res.status, 403, `Origin ${origin || "(none)"}`);
	}
	assert.equal((await b.post(path, { ...step, csrf: "x".repeat(43) })).status, 403, "another session's token does not fit");
	assert.equal((await b.post(path, { missie: "0", stap: "0", a: "" })).status, 403, "no token, no step");
	assert.equal((await b.request("DELETE", path)).status, 405, "only GET, HEAD and POST");
	// a query string is dropped, never echoed
	const stripped = await b.get(`${path}?missie=1&stap=9`);
	assert.equal(stripped.status, 303);
	assert.equal(stripped.location, path);
	// the form is bounded and duplicate-free like every other POST here
	assert.equal((await b.request("POST", path, { body: `csrf=${token}&csrf=${token}&missie=0` })).status, 400);
	// and with the right token the step runs
	assert.equal((await b.post(path, step)).status, 200);
});

test("the assignment pages speak nl, fr, en and de", async () => {
	const w = await world();
	const publication = await w.publication();
	const { principal } = await linkedAdult(w, { target: { learnerId: await w.learner("Eerste") } });
	const expected = {
		nl: ["nl-BE", "Mijn opdrachten", "Van je ouder", "Tot en met", "Deze opdracht is niet meer beschikbaar"],
		fr: ["fr-BE", "Mes devoirs", "De votre parent", "Jusqu’au", "Ce devoir n’est plus disponible"],
		en: ["en", "My assignments", "From your parent", "Until", "This assignment is no longer available"],
		de: ["de-BE", "Meine Aufgaben", "Von deinem Elternteil", "Bis", "Diese Aufgabe ist nicht mehr verfügbar"],
	};
	for (const [lang, [htmlLang, mineTitle, from, due, goneTitle]] of Object.entries(expected)) {
		const learnerId = await w.learner(`Leerling ${lang}`);
		await w.directory.link(adminPrincipal, principal, { learnerId });
		await w.assignments.assign(principal, {
			publicationId: publication.id,
			audienceKind: "learner",
			audienceId: learnerId,
			availableUntil: iso(Date.now() + DAY),
		});
		const b = browser(w, { lang: `${lang}-BE,${lang};q=0.9` });
		await b.signIn(await w.code(learnerId));
		const mine = await b.get("/p/mijn");
		assert.match(mine.body, new RegExp(`<html lang="${htmlLang}">`), lang);
		assert.ok(mine.body.includes(`<h1>${mineTitle}</h1>`), lang);
		assert.ok(mine.body.includes(due), `${lang}: the due date line`);
		const id = /\/p\/mijn\/([0-9a-f-]{36})/.exec(mine.body)?.[1];
		const detail = await b.get(`/p/mijn/${id}`);
		assert.ok(detail.body.includes("<h1>Prikkel en reactie</h1>"), lang);
		assert.ok(detail.body.includes(from), `${lang}: the adult's role, never a name`);
		const gone = await b.get("/p/mijn/00000000-0000-1000-8000-000000000000");
		assert.ok(gone.body.includes(goneTitle), `${lang}: the honest not-available page`);
		assert.ok(!gone.body.includes("00000000-0000-1000-8000-000000000000"), `${lang}: the id is not echoed`);
	}
});

test("management /registreren has one line for students, with the link to breinhap.com/p/aanmelden", async () => {
	const w = await world();
	const jar = new Map();
	const call = (method, path, form) =>
		new Promise((resolve, reject) => {
			const payload = form ? new URLSearchParams(form).toString() : undefined;
			const req = http.request(
				{ hostname: "127.0.0.1", port: w.port, path, method, headers: { Host: "management.breinhap.com", Origin: ORIGIN, Cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; "), ...(payload ? { "Content-Type": "application/x-www-form-urlencoded", "Content-Length": Buffer.byteLength(payload) } : {}) } },
				(res) => {
					const parts = [];
					res.on("data", (chunk) => parts.push(chunk));
					res.on("end", () => {
						for (const line of res.headers["set-cookie"] ?? []) {
							const [pair] = line.split(";");
							const [k, v] = pair.split("=");
							if (/Max-Age=0/.test(line)) jar.delete(k);
							else jar.set(k, v);
						}
						resolve({ status: res.statusCode, body: Buffer.concat(parts).toString("utf8") });
					});
				},
			);
			req.on("error", reject);
			req.end(payload);
		});
	await call("POST", "/register", { email: "nieuw@example.test" });
	const form = await call("GET", "/login/code");
	await call("POST", "/login/code", { csrf: /name="csrf" value="([^"]+)"/.exec(form.body)[1], code: w.people.codeFor("nieuw@example.test") });
	const lines = { nl: "Ben je leerling?", fr: "Vous êtes élève ?", en: "Are you a student?", de: "Sind Sie Schüler?" };
	for (const [lang, line] of Object.entries(lines)) {
		const page = await call("GET", `/registreren?lang=${lang}`);
		assert.equal(page.status, 200, lang);
		assert.ok(page.body.includes(`<strong>${line}</strong>`), lang);
		assert.equal(page.body.split('href="https://breinhap.com/p/aanmelden"').length, 2, `one link in ${lang}`);
		// the form itself stays adult-only
		assert.deepEqual([...page.body.matchAll(/name="role" value="([^"]+)"/g)].map((m) => m[1]), ["breinhap.parent", "breinhap.tutor", "breinhap.teacher"]);
	}
});

// ── a real browser, without JavaScript ──────────────────────────────────────────────────────────

/** An HTTPS front on the plain test server, answering as the public and the management Host alike. */
async function https(w, dir) {
	execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=breinhap.com", "-addext", "subjectAltName=DNS:breinhap.com,DNS:management.breinhap.com", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
	const requests = [];
	const server = createServer({ key: await readFile(join(dir, "key.pem")), cert: await readFile(join(dir, "cert.pem")) }, (req, res) => {
		requests.push({ host: req.headers.host, line: `${req.method} ${req.url}` });
		const upstream = http.request({ hostname: "127.0.0.1", port: w.port, path: req.url, method: req.method, headers: req.headers }, (back) => {
			res.writeHead(back.statusCode, back.headers);
			back.pipe(res);
		});
		upstream.on("error", () => {
			res.writeHead(502);
			res.end();
		});
		req.pipe(upstream);
	});
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { server, requests, endpoint: `127.0.0.1:${server.address().port}` };
}
const launch = (endpoint) =>
	chromium.launch({
		headless: true,
		...(process.env.BREINHAP_TEST_CHROMIUM ? { executablePath: process.env.BREINHAP_TEST_CHROMIUM } : {}),
		args: ["--no-proxy-server", `--host-resolver-rules=MAP breinhap.com:443 ${endpoint}, MAP management.breinhap.com:443 ${endpoint}`],
	});
const noOverflow = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test("browser, JavaScript off: type the code, land on /p/mijn and sign out at 320, 390 and 1280 px, with no outside request", async () => {
	const dir = await mkdtemp(join(tmpdir(), "breinhap-student-browser-"));
	const w = await world();
	let chrome;
	let front;
	try {
		front = await https(w, dir);
		chrome = await launch(front.endpoint);
		for (const [width, height] of [[320, 640], [390, 800], [1280, 800]]) {
			const code = await w.code(await w.learner(`Leerling ${width}`));
			const context = await chrome.newContext({ ignoreHTTPSErrors: true, locale: "nl-BE", viewport: { width, height }, javaScriptEnabled: false, reducedMotion: "reduce" });
			const page = await context.newPage();
			const seen = [];
			page.on("request", (request) => seen.push(request.url()));
			const fits = async (where) => {
				// JavaScript is off in the page; the measurement runs through the DevTools protocol
				const metrics = await (await context.newCDPSession(page)).send("Page.getLayoutMetrics");
				assert.ok(metrics.cssContentSize.width <= width, `overflow on ${where} at ${width}px: ${metrics.cssContentSize.width}`);
			};

			await page.goto(`${PUBLIC}/p/mijn`);
			await page.waitForURL(`${PUBLIC}/p/aanmelden`);
			assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Leerling aanmelden");
			assert.equal(await page.getByRole("main").count(), 1);
			assert.ok(await page.getByText("Voor leerlingen van 13 jaar of ouder.").isVisible());
			await fits("the sign-in page");
			// a wrong code first: the message appears, nothing is lost
			await page.getByLabel("Je code").fill("ABCD-EFGH-JK");
			await page.getByRole("button", { name: "Aanmelden" }).click();
			await page.getByRole("alert").waitFor();
			assert.match(await page.getByRole("alert").innerText(), /Deze code werkt niet\./);
			await fits("the sign-in page with a message");
			if (process.env.STUDIO_SHOTS) await page.screenshot({ path: join(process.env.STUDIO_SHOTS, `code-${width}.png`), fullPage: true });
			// the field's label, and the keyboard alone: type, Enter
			await page.getByLabel("Je code").fill(displayCode(code));
			await page.keyboard.press("Enter");
			await page.waitForURL(`${PUBLIC}/p/mijn`);
			assert.equal(await page.getByRole("heading", { level: 1 }).innerText(), "Mijn opdrachten");
			await fits("/p/mijn");

			// the cookie as the browser keeps it
			const cookies = await context.cookies();
			const session = cookies.find((c) => c.name === STUDENT);
			assert.deepEqual({ path: session.path, httpOnly: session.httpOnly, secure: session.secure, sameSite: session.sameSite, domain: session.domain }, { path: "/p", httpOnly: true, secure: true, sameSite: "Lax", domain: "breinhap.com" });
			assert.deepEqual(cookies.map((c) => c.name), [STUDENT]);
			assert.deepEqual(await context.cookies(ORIGIN), [], "nothing for the management site");

			// the next visit goes straight to /p/mijn
			await page.goto(`${PUBLIC}/p/aanmelden`);
			await page.waitForURL(`${PUBLIC}/p/mijn`);
			await page.getByRole("button", { name: "Afmelden" }).click();
			await page.waitForURL(`${PUBLIC}/p/aanmelden`);
			assert.ok(!(await context.cookies()).some((c) => c.name === STUDENT));
			await page.goto(`${PUBLIC}/p/mijn`);
			await page.waitForURL(`${PUBLIC}/p/aanmelden`);

			// every request stayed on the public origin; no code in any URL
			// (the shared learner layout names the site's favicon, which the browser may ask this origin for)
			assert.ok(seen.every((u) => new URL(u).origin === PUBLIC && (new URL(u).pathname.startsWith("/p/") || /^\/favicon\.(ico|svg)$/.test(new URL(u).pathname))), seen.join("\n"));
			assert.ok(seen.every((u) => !u.includes(code) && !u.includes(displayCode(code)) && !new URL(u).search), seen.join("\n"));
			await context.close();
		}
		assert.ok(front.requests.every((r) => r.host === "breinhap.com"), "the browser only ever asked for the public Host");
	} finally {
		await chrome?.close();
		await new Promise((resolve) => (front ? front.server.close(resolve) : resolve()));
		await rm(dir, { recursive: true, force: true });
	}
});

test("browser, JavaScript off: the shared-computer choice gives a cookie that ends with the browser; adults have a link to management", async () => {
	const dir = await mkdtemp(join(tmpdir(), "breinhap-student-shared-"));
	const w = await world();
	let chrome;
	let front;
	try {
		front = await https(w, dir);
		chrome = await launch(front.endpoint);
		const context = await chrome.newContext({ ignoreHTTPSErrors: true, locale: "fr-BE", viewport: { width: 390, height: 800 }, javaScriptEnabled: false });
		const page = await context.newPage();
		await page.goto(`${PUBLIC}/p/aanmelden`);
		assert.equal(await page.locator("html").getAttribute("lang"), "fr-BE");
		assert.equal(await page.getByRole("link", { name: "Aller à la gestion Breinhap" }).getAttribute("href"), "https://management.breinhap.com/login");
		await page.getByLabel("Votre code").fill(await w.code(await w.learner()));
		await page.getByLabel(/Je suis sur un ordinateur partagé/).check();
		await page.getByRole("button", { name: "Se connecter" }).click();
		await page.waitForURL(`${PUBLIC}/p/mijn`);
		const session = (await context.cookies()).find((c) => c.name === STUDENT);
		assert.equal(session.expires, -1, "a session cookie: gone when the browser closes");
		await page.getByRole("button", { name: "Se déconnecter" }).click();
		await page.waitForURL(`${PUBLIC}/p/aanmelden`);
	} finally {
		await chrome?.close();
		await new Promise((resolve) => (front ? front.server.close(resolve) : resolve()));
		await rm(dir, { recursive: true, force: true });
	}
});

// ---------------------------------------------------------------------------------------------
// breinhap#36: saved progress on the server, pause and resume, two tabs, failed writes, a changed
// publication, account switching, the student's own data page and retention.

/** The hidden fields of the form on this page that posts `doe` (or the first step form). */
const formFor = (html, doe) => {
	for (const part of html.split("<form").slice(1)) {
		const fields = Object.fromEntries([...part.split("</form>")[0].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map((m) => [m[1], m[2]]));
		if (fields.doe === doe) return fields;
	}
	return undefined;
};
const progressRows = async (learnerId) =>
	(await pool.query("SELECT mission_id, page, answers, state, finished_at, version, publication_hash FROM assignment_progress WHERE learner_id = $1 ORDER BY assignment_id", [learnerId])).rows;

/** A student with one assignment from a linked parent, signed in and linked: ready on /p/mijn. */
async function assignedStudent(w, { name = "Lina" } = {}) {
	const learnerId = await w.learner(name);
	const publication = await w.publication();
	const { principal } = await linkedAdult(w, { target: { learnerId } });
	const assignment = await w.assignments.assign(principal, { publicationId: publication.id, audienceKind: "learner", audienceId: learnerId, availableUntil: iso(Date.now() + 7 * DAY) });
	const b = browser(w);
	const code = await w.code(learnerId);
	await b.signIn(code);
	return { code, learnerId, publication, principal, assignment, b, path: `/p/mijn/${assignment.id}` };
}

test("progress: pause, then resume on another device at the same page with the same answers, and Klaar on /p/mijn", async () => {
	const w = await world();
	const { code, learnerId, b, path } = await assignedStudent(w);
	assert.match((await b.get("/p/mijn")).body, /class="badge">Nieuw</);
	const detail = await b.get(path);
	const start = formFor(detail.body, "start");
	assert.ok(start, "Start is a saved start");

	const warm = await b.post(path, start);
	assert.equal(warm.status, 200);
	assert.match(warm.body, /aria-current="step">Opwarmen<\//);
	assert.doesNotMatch(warm.body, /name="a"/, "the answers do not travel in the form");
	assert.match(warm.body, />Pauzeren<\/button>/);
	assert.deepEqual((await progressRows(learnerId)).map((r) => [r.page, r.answers, r.state]), [[0, "", "started"]]);
	const learn = await b.post(path, formFor(warm.body, "stap"));
	const asked = await b.post(path, formFor(learn.body, "stap"));
	assert.match(asked.body, /name="kies"/);
	const answered = await b.post(path, { ...formFor(asked.body, "stap"), kies: "0" });
	assert.match(answered.body, /Klopt\./);
	assert.deepEqual((await progressRows(learnerId)).map((r) => [r.page, r.answers]), [[2, "2c0"]]);

	// an explicit pause confirms that the answers are on the server
	const paused = await b.post(path, formFor(answered.body, "pauze"));
	assert.equal(paused.status, 200);
	assert.match(paused.body, /<h1>Gepauzeerd<\/h1>/);
	assert.match(paused.body, /Je antwoorden zijn bewaard\. Je kunt later verder, ook op een ander toestel\./);
	assert.match((await b.get("/p/mijn")).body, /class="badge">Bezig</);

	// another device: the same code, a new session, nothing in its browser
	const phone = browser(w);
	await phone.signIn(code);
	const there = await phone.get(path);
	assert.match(there.body, /Bezig · stap 3 van 4/);
	const resumed = await phone.post(path, formFor(there.body, "verder"));
	assert.match(resumed.body, /Klopt\./, "the answer given on the first device is there");
	assert.match(resumed.body, /class="chosen">Een verandering/);
	const check = await phone.post(path, formFor(resumed.body, "stap"));
	assert.match(check.body, /aria-current="step">Check<\//);
	const placed = await phone.post(path, { ...formFor(check.body, "stap"), plaats0: "0", plaats1: "1", plaats2: "2" });
	assert.match(placed.body, /Klopt\./);
	const done = await phone.post(path, formFor(placed.body, "stap"));
	assert.match(done.body, /Missie klaar/);
	assert.match(done.body, /Je had 2 van de 2 vragen juist\./, "the score comes from the stored answers");
	const [row] = await progressRows(learnerId);
	assert.equal(row.state, "finished");
	assert.equal(row.page, 4);
	assert.equal(row.answers, "2c0;3o0.1.2");
	assert.ok(row.finished_at);

	// back on the first device: Klaar, and a reload shows the same score
	assert.match((await b.get("/p/mijn")).body, /class="badge">Klaar ✓</);
	const after = await b.get(path);
	assert.match(after.body, /Klaar ✓ op /);
	const again = await b.post(path, { ...formFor(after.body, undefined), csrf: b.csrf(after.body) });
	assert.equal(again.status, 200);
	// "Nog eens" is an unsaved replay: the finished state and its date stay
	const restarted = await b.post(path, { csrf: b.csrf(after.body), missie: "0", doe: "start" });
	assert.match(restarted.body, /aria-current="step">Opwarmen<\//);
	assert.deepEqual((await progressRows(learnerId)).map((r) => [r.state, r.page, r.version]), [["finished", 4, row.version]]);
});

test("progress: two tabs cannot overwrite each other; the older one says so and continues from the stored page", async () => {
	const w = await world();
	const { learnerId, b, path } = await assignedStudent(w);
	const first = await b.post(path, formFor((await b.get(path)).body, "start"));
	const second = await b.post(path, formFor((await b.get(path)).body, "verder"));
	assert.equal(formFor(first.body, "stap").versie, formFor(second.body, "stap").versie);

	assert.equal((await b.post(path, formFor(first.body, "stap"))).status, 200);
	const late = await b.post(path, formFor(second.body, "stap"));
	assert.equal(late.status, 409);
	assert.match(late.body, /Je ging ergens anders verder/);
	assert.match(late.body, /Er is niets overschreven\./);
	assert.equal((await progressRows(learnerId))[0].page, 1, "the older tab wrote nothing");
	const pausedLate = await b.post(path, formFor(second.body, "pauze"));
	assert.equal(pausedLate.status, 409, "a pause from an old page does not pretend to be saved");
	const on = await b.post(path, formFor(late.body, "verder"));
	assert.match(on.body, /aria-current="step">Leren<\//);

	// a restart from the second tab is explicit: the first tab's next step is then stale, not mixed in
	const restarted = await b.post(path, { csrf: formFor(on.body, "stap").csrf, missie: "0", doe: "start" });
	assert.match(restarted.body, /aria-current="step">Opwarmen<\//);
	assert.equal((await b.post(path, formFor(on.body, "stap"))).status, 409);
});

test("progress: a failed write is visible and the same step can be sent again", async () => {
	let failSave = 0;
	let failBegin = 0;
	const w = await world({
		wrapProgress: (store) => {
			const save = store.save.bind(store);
			const begin = store.begin.bind(store);
			store.save = async (...args) => {
				if (failSave-- > 0) throw new Error("database down");
				return save(...args);
			};
			store.begin = async (...args) => {
				if (failBegin-- > 0) throw new Error("database down");
				return begin(...args);
			};
			return store;
		},
	});
	const { learnerId, b, path } = await assignedStudent(w);
	failBegin = 1;
	const notStarted = await b.post(path, formFor((await b.get(path)).body, "start"));
	assert.equal(notStarted.status, 503);
	assert.match(notStarted.body, /<h1>Nog niet bewaard<\/h1>/);
	assert.deepEqual(await progressRows(learnerId), []);
	const warm = await b.post(path, formFor(notStarted.body, "start"));
	assert.equal(warm.status, 200, "the retry form sends the same start again");
	const learn = await b.post(path, formFor(warm.body, "stap"));
	const asked = await b.post(path, formFor(learn.body, "stap"));

	failSave = 1;
	const failed = await b.post(path, { ...formFor(asked.body, "stap"), kies: "0" });
	assert.equal(failed.status, 503);
	assert.match(failed.body, /Je laatste stap kon niet bewaard worden\./);
	assert.match(failed.body, /role="alert"/);
	assert.equal((await progressRows(learnerId))[0].answers, "", "nothing half-written");
	const retry = formFor(failed.body, "stap");
	assert.equal(retry.kies, "0", "the retry carries the same answer");
	const saved = await b.post(path, retry);
	assert.equal(saved.status, 200);
	assert.match(saved.body, /Klopt\./);
	assert.equal((await progressRows(learnerId))[0].answers, "2c0");
});

test("progress: progress made on another publication, or a row that no longer fits, is never continued", async () => {
	const w = await world();
	const { learnerId, b, path, publication } = await assignedStudent(w);
	const warm = await b.post(path, formFor((await b.get(path)).body, "start"));
	await b.post(path, formFor(warm.body, "stap"));
	await pool.query("UPDATE assignment_progress SET publication_hash = $2, version = version + 1 WHERE learner_id = $1", [learnerId, "A".repeat(43)]);

	const detail = await b.get(path);
	assert.match(detail.body, /Deze missie werd aangepast\./);
	assert.equal(formFor(detail.body, "verder"), undefined, "no Verder on another publication's progress");
	const resumed = await b.post(path, { csrf: b.csrf(detail.body), missie: "0", doe: "verder" });
	assert.equal(resumed.status, 409);
	assert.match(resumed.body, /<h1>Deze missie werd aangepast<\/h1>/);
	assert.match((await b.get("/p/mijn")).body, /class="badge">Nieuw</, "it does not count for the current publication");
	const fresh = await b.post(path, formFor(detail.body, "start"));
	assert.match(fresh.body, /aria-current="step">Opwarmen<\//);
	const [row] = await progressRows(learnerId);
	assert.deepEqual([row.page, row.answers, row.state], [0, "", "started"]);
	assert.notEqual(row.publication_hash, "A".repeat(43));

	// answers that do not fit the mission (corrupt or from an older layout) are not silently dropped into it
	await pool.query("UPDATE assignment_progress SET answers = '9c1', page = 1, version = version + 1 WHERE learner_id = $1", [learnerId]);
	assert.equal((await b.post(path, { csrf: b.csrf(detail.body), missie: "0", doe: "verder" })).status, 409);

	// a withdrawn publication: the assignment is not available; the row waits for retention
	await w.publishing.withdraw(publication.publisher, publication.objectId);
	assert.equal((await b.get(path)).status, 404);
	assert.equal((await progressRows(learnerId)).length, 1);
});

test("progress: signing out and switching accounts keeps each student's progress their own", async () => {
	const w = await world();
	const lina = await assignedStudent(w);
	const warm = await lina.b.post(lina.path, formFor((await lina.b.get(lina.path)).body, "start"));
	await lina.b.post(lina.path, formFor(warm.body, "stap"));
	await lina.b.post("/p/afmelden", { csrf: lina.b.csrf((await lina.b.get("/p/mijn")).body) });

	// the same browser, another student
	const tom = await w.learner("Tom");
	await lina.b.signIn(await w.code(tom));
	assert.equal((await lina.b.get(lina.path)).status, 404, "Lina's assignment is not Tom's");
	const tamper = await lina.b.post(lina.path, { csrf: lina.b.csrf((await lina.b.get("/p/mijn")).body), missie: "0", doe: "verder" });
	assert.equal(tamper.status, 404);
	assert.match((await lina.b.get("/p/mijn/gegevens")).body, /Er is geen voortgang bewaard\./);
	await lina.b.post("/p/afmelden", { csrf: lina.b.csrf((await lina.b.get("/p/mijn")).body) });

	await lina.b.signIn(lina.code);
	assert.match((await lina.b.get(lina.path)).body, /Bezig · stap 2 van 4/);
});

test("progress: the student's own data page shows what is stored, downloads it and clears one or all", async () => {
	const w = await world();
	const { code, learnerId, principal, b, path } = await assignedStudent(w);
	const second = await w.publication();
	const other = await w.assignments.assign(principal, { publicationId: second.id, audienceKind: "learner", audienceId: learnerId });
	const otherPath = `/p/mijn/${other.id}`;
	const warm = await b.post(path, formFor((await b.get(path)).body, "start"));
	const learn = await b.post(path, formFor(warm.body, "stap"));
	const asked = await b.post(path, formFor(learn.body, "stap"));
	await b.post(path, { ...formFor(asked.body, "stap"), kies: "1" });
	await b.post(otherPath, formFor((await b.get(otherPath)).body, "start"));

	const mine = await b.get("/p/mijn");
	assert.match(mine.body, /href="\/p\/mijn\/gegevens">Mijn gegevens<\/a>/);
	const page = await b.get("/p/mijn/gegevens");
	assert.equal(page.status, 200);
	assert.match(page.body, /<h1>Mijn gegevens<\/h1>/);
	assert.match(page.body, /<p>Lina, Jaar 3\. /);
	assert.match(page.body, /Breinhap heeft geen e-mailadres of wachtwoord van jou/);
	assert.match(page.body, /Je code werkt sinds /);
	assert.match(page.body, /Wie jouw code heeft, kan deze pagina openen/);
	assert.match(page.body, /Wat is een prikkel\?: Bezig · 1 antwoord\(en\) · begonnen op /);
	assert.match(page.body, /90 dagen nadat een opdracht afloopt of wordt ingetrokken/);
	assert.match(page.body, /krijgt je antwoorden en je score niet te zien/);
	assert.match(page.body, /Vraag het aan de volwassene die je de code gaf, of mail <a href="mailto:privacy@asafarim\.site">/);
	assert.ok(!page.body.includes(principal.sub) && !page.body.includes(code) && !page.body.includes(displayCode(code)), "no adult and no code");
	assert.doesNotMatch(page.body, /<script(?! src="\/p\/assets\/demo-banner\.js"><\/script>)|style=|<style/);

	const download = await b.get("/p/mijn/gegevens/download");
	assert.equal(download.status, 200);
	assert.match(download.headers["content-type"], /^application\/json/);
	assert.match(download.headers["content-disposition"], /attachment/);
	const data = JSON.parse(download.body);
	assert.equal(data.progress.length, 2);
	assert.deepEqual(data.progress.find((p) => p.assignmentId === (path.split("/").pop())).answers, "2c1");
	assert.deepEqual([data.name, data.schoolYear], ["Lina", 3]);
	assert.ok(Date.parse(data.codeSince));
	assert.ok(!/"sub"|adult-/.test(download.body) && !download.body.includes(code));

	// clearing needs the session's token
	assert.equal((await b.post("/p/mijn/gegevens/wissen", { opdracht: other.id })).status, 403);
	assert.equal((await b.post("/p/mijn/gegevens/wissen", { csrf: b.csrf(page.body), opdracht: other.id })).location, "/p/mijn/gegevens");
	assert.equal((await progressRows(learnerId)).length, 1);
	assert.match((await b.get(otherPath)).body, /value="start"/, "that assignment starts fresh");
	const notSure = await b.post("/p/mijn/gegevens/wissen", { csrf: b.csrf(page.body) });
	assert.equal(notSure.status, 400);
	assert.match(notSure.body, /Vink eerst aan dat je het begrijpt\./);
	assert.equal((await progressRows(learnerId)).length, 1);
	await b.post("/p/mijn/gegevens/wissen", { csrf: b.csrf(page.body), zeker: "1" });
	assert.deepEqual(await progressRows(learnerId), []);
	assert.match((await b.get("/p/mijn/gegevens")).body, /Er is geen voortgang bewaard\./);
});

test("progress retention: 90 days after revocation or the window's end; 90 days after a stopped code; at once on archive", async () => {
	const w = await world();
	const lina = await assignedStudent(w);
	await lina.b.post(lina.path, formFor((await lina.b.get(lina.path)).body, "start"));
	await w.assignments.revoke(lina.principal, lina.assignment.id);
	const at = (days) => new ProgressStore({ directory: w.directory, clock: () => Date.now() + days * DAY });
	assert.deepEqual(await at(89).retain(), { progress: 0 });
	assert.equal((await progressRows(lina.learnerId)).length, 1);
	assert.deepEqual(await at(91).retain(), { progress: 1 });
	assert.deepEqual(await progressRows(lina.learnerId), []);

	// a closed window counts from its end
	const tom = await assignedStudent(w, { name: "Tom" });
	await tom.b.post(tom.path, formFor((await tom.b.get(tom.path)).body, "start"));
	assert.deepEqual(await at(7 + 89).retain(), { progress: 0 });
	assert.deepEqual(await at(7 + 91).retain(), { progress: 1 });

	// a stopped code keeps the progress for a new code; without one it goes after 90 days
	const ana = await assignedStudent(w, { name: "Ana" });
	const open = await w.assignments.assign(ana.principal, { publicationId: (await w.publication()).id, audienceKind: "learner", audienceId: ana.learnerId });
	const openPath = `/p/mijn/${open.id}`;
	await ana.b.post(openPath, formFor((await ana.b.get(openPath)).body, "start"));
	assert.deepEqual(await at(400).retain(), { progress: 0 }, "a working code and no end date");
	await w.learnerCodes.stop(adminPrincipal, ana.learnerId);
	assert.deepEqual(await at(89).retain(), { progress: 0 });
	const back = await w.code(ana.learnerId);
	assert.deepEqual(await at(91).retain(), { progress: 0 }, "a new code came in time");
	await ana.b.signIn(back);
	assert.match((await ana.b.get(openPath)).body, /Bezig · stap 1 van 4/);
	await w.learnerCodes.stop(adminPrincipal, ana.learnerId);
	assert.deepEqual(await at(91).retain(), { progress: 1 });
	// archiving the profile deletes at once
	const bo = await assignedStudent(w, { name: "Bo" });
	await bo.b.post(bo.path, formFor((await bo.b.get(bo.path)).body, "start"));
	await w.directory.archiveLearner(adminPrincipal, bo.learnerId);
	assert.deepEqual(await progressRows(bo.learnerId), []);
});

test("progress: no adult-facing code reads the stored answers", async () => {
	// only the progress store reads the table; everything else may only delete from it
	const sources = execFileSync("grep", ["-rln", "assignment_progress", new URL("../src", import.meta.url).pathname], { encoding: "utf8" })
		.trim()
		.split("\n")
		.filter((f) => !f.endsWith(".sql"));
	for (const file of sources) {
		if (file.endsWith("/progress.mjs")) continue;
		const text = await readFile(file, "utf8");
		// breinhap#137: the adult status read joins the table as `ap` and may name only the key, the
		// publication hash, the state and the two dates; never answers, page, version or updated_at
		if (file.endsWith("/assignments.mjs")) {
			const joins = text.split("\n").filter((l) => l.includes("assignment_progress"));
			assert.deepEqual(joins.map((l) => l.trim()), ["LEFT JOIN assignment_progress ap"], file);
			const columns = new Set([...text.matchAll(/\bap\.(\w+|\*)/g)].map((m) => m[1]));
			const allowed = ["workspace_id", "assignment_id", "learner_id", "mission_id", "publication_hash", "state", "started_at", "finished_at"];
			for (const column of columns) assert.ok(allowed.includes(column), `assignments.mjs reads ap.${column}`);
			continue;
		}
		for (const line of text.split("\n").filter((l) => l.includes("assignment_progress")))
			assert.match(line, /DELETE FROM assignment_progress/, `${file}: ${line.trim()}`);
	}
	const users = execFileSync("grep", ["-rlE", "progress\\.(forAssignment|forLearner|begin|save)\\(", new URL("../src", import.meta.url).pathname], { encoding: "utf8" }).trim().split("\n");
	assert.deepEqual(users.map((f) => f.split("/src/")[1]), ["learner/student.mjs"]);
});

test("progress pages speak nl, fr, en and de", async () => {
	const w = await world();
	const expected = {
		nl: ["Gepauzeerd", "Mijn gegevens", "Bezig"],
		fr: ["En pause", "Mes données", "En cours"],
		en: ["Paused", "My data", "In progress"],
		de: ["Pausiert", "Meine Daten", "Begonnen"],
	};
	for (const [lang, [paused, data, busy]] of Object.entries(expected)) {
		const s = await assignedStudent(w, { name: `Leerling ${lang}` });
		const b = browser(w, { lang: `${lang}-BE,${lang};q=0.9` });
		await b.signIn(s.code);
		const warm = await b.post(s.path, formFor((await b.get(s.path)).body, "start"));
		assert.ok((await b.post(s.path, formFor(warm.body, "pauze"))).body.includes(`<h1>${paused}</h1>`), lang);
		assert.ok((await b.get("/p/mijn/gegevens")).body.includes(`<h1>${data}</h1>`), lang);
		assert.ok((await b.get("/p/mijn")).body.includes(`class="badge">${busy}<`), lang);
	}
});
