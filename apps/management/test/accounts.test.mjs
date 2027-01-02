// Breinhap's own accounts, for real: @asafarim/app-auth on Postgres, memberships on Redis, codes read from a test
// mailbox. The other suites use fake-accounts.mjs, which has the same interface.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import http from "node:http";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import pg from "pg";
import { chromium } from "playwright";
import { importAccounts } from "../src/account-import.mjs";
import { createAccounts, createAdmin, mailerFrom, migrateAppAuth, missingSettings } from "../src/accounts.mjs";
import { migrate } from "../src/db.mjs";
import { Directory } from "../src/directory.mjs";
import { createIdentity, ORIGIN } from "../src/identity.mjs";
import { LearnerAccounts } from "../src/learner-accounts.mjs";
import { createManagementServer } from "../src/server.mjs";
import { makeStore, member } from "./helpers.mjs";

const PUBLIC = "https://breinhap.com";
let admin;
let pool;
const servers = [];
const database = `breinhap_accounts_${randomBytes(6).toString("hex")}`;
before(async () => {
	if (!process.env.POSTGRES_TEST_URL) throw new Error("Use pnpm --filter @breinhap/management test, or set POSTGRES_TEST_URL for this suite");
	admin = new pg.Client({ connectionString: process.env.POSTGRES_TEST_URL });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${database}`);
	const url = new URL(process.env.POSTGRES_TEST_URL);
	url.pathname = `/${database}`;
	pool = new pg.Pool({ connectionString: url.toString(), max: 6 });
	pool.on("error", () => {});
	await migrate(pool);
	await migrateAppAuth(pool);
});
after(async () => {
	for (const server of servers) {
		server.closeAllConnections();
		await new Promise((resolve) => server.close(resolve));
	}
	await pool?.end();
	await admin?.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
	await admin?.end();
});

/** A mailbox instead of an SMTP server. */
function mailbox() {
	const sent = [];
	const box = {
		sent,
		fail: false,
		async send(message) {
			if (box.fail) throw new Error("mail server unavailable");
			sent.push(message);
		},
		/** The newest code for an address; the e-mail goes out just after the answer, so this waits for it. */
		async code(to, after = 0) {
			for (let i = 0; i < 200; i++) {
				const found = sent.slice(after).findLast((m) => m.to === to && m.code);
				if (found) return found.code;
				await new Promise((resolve) => setTimeout(resolve, 10));
			}
			throw new Error("no code arrived");
		},
	};
	return box;
}

async function world({ studentSignIn = false } = {}) {
	const clock = { time: Date.now() };
	const now = () => clock.time;
	const store = await makeStore(now);
	const mail = mailbox();
	const events = [];
	const accounts = createAccounts({
		pool,
		secret: store.tag("app-auth", "v1"),
		mailer: mail,
		now,
		logger: { info() {}, warn() {}, error() {} },
		onSecurityEvent: async (event) => events.push(event.type),
	});
	const directory = await new Directory({ pool, workspace: store.workspace }).ready();
	const learnerAccounts = new LearnerAccounts({ directory, membership: (sub) => store.membership(sub), budget: store.budget.bind(store) });
	const identity = createIdentity({ accounts, store, isStudent: async (sub) => Boolean(await learnerAccounts.linkedLearner(sub)), studentSignIn, now, version: "9.9.9" });
	const server = createManagementServer({ identity, directory, learnerAccounts });
	servers.push(server);
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	return { clock, store, mail, events, accounts, identity, directory, learnerAccounts, server, people: createAdmin(pool, { now }) };
}

/** A browser as the server sees it. Every one has its own client address, as the edge would pass it on. */
let addresses = 0;
function browser(w, host = "management.breinhap.com") {
	const jar = new Map();
	const address = `198.51.100.${++addresses}`;
	const request = (path, { method = "GET", form, json, headers = {}, cookie } = {}) =>
		new Promise((resolve, reject) => {
			const body = form ? new URLSearchParams(form).toString() : json === undefined ? undefined : JSON.stringify(json);
			const req = http.request(
				{
					hostname: "127.0.0.1",
					port: w.server.address().port,
					path,
					method,
					headers: {
						Host: host,
						Cookie: cookie ?? [...jar].map(([k, v]) => `${k}=${v}`).join("; "),
						"X-Breinhap-Client-Address": address,
						...(method === "POST" ? { Origin: `https://${host}`, "Content-Type": form ? "application/x-www-form-urlencoded" : "application/json" } : {}),
						...headers,
					},
				},
				(res) => {
					let text = "";
					res.on("data", (chunk) => (text += chunk));
					res.on("end", () => {
						for (const line of res.headers["set-cookie"] ?? []) {
							const [name, value] = line.split(";")[0].split("=");
							if (/Max-Age=0/.test(line)) jar.delete(name);
							else jar.set(name, value);
						}
						resolve({ status: res.statusCode, location: res.headers.location, cookies: res.headers["set-cookie"] ?? [], body: text });
					});
				},
			);
			req.on("error", reject);
			req.end(body);
		});
	const post = (path, form) => request(path, { method: "POST", form });
	const csrf = (html) => /name="csrf" value="([^"]+)"/.exec(html)?.[1];
	const signIn = async (email, { path = "/login", form = {} } = {}) => {
		const seen = w.mail.sent.length;
		const started = await post(path, { email, ...form });
		assert.equal(started.location, "/login/code");
		const page = await request("/login/code");
		return post("/login/code", { csrf: csrf(page.body), code: await w.mail.code(email.toLowerCase(), seen) });
	};
	return { jar, address, request, post, csrf, signIn };
}
const address = (name) => `${name}-${randomBytes(4).toString("hex")}@example.test`;

test("register, sign out, sign in again: the same account, with Breinhap's own cookies and e-mails", async () => {
	const w = await world();
	const b = browser(w);
	const email = address("kim");
	const done = await b.signIn(email, { path: "/register" });
	assert.equal(done.status, 303);
	const session = done.cookies.find((c) => c.startsWith("__Host-breinhap.sid="));
	assert.match(session, /; Path=\/; .*HttpOnly/);
	for (const attribute of ["HttpOnly", "Secure", "SameSite=Lax"]) assert.ok(session.includes(attribute), attribute);
	assert.doesNotMatch(session, /Domain=/);
	assert.match(w.mail.sent[0].text, /Breinhap/);
	const token = b.jar.get("__Host-breinhap.sid");
	const { rows } = await pool.query("SELECT u.id, s::text AS session FROM app_auth_users u JOIN app_auth_sessions s ON s.user_id = u.id WHERE u.email = $1", [email]);
	assert.equal(rows.length, 1);
	assert.ok(!rows[0].session.includes(token), "only the token's hash is stored");

	const profile = await b.request("/registreren");
	assert.equal(profile.status, 200);
	assert.equal((await b.post("/afmelden", { csrf: "forged" })).status, 403);
	assert.equal((await b.post("/afmelden", { csrf: b.csrf(profile.body) })).location, "/login?logged-out=1");
	assert.equal((await b.request("/", { cookie: `__Host-breinhap.sid=${token}` })).location, "/login", "the old token is over on the server too");

	w.clock.time += 61_000;
	await b.signIn(email.toUpperCase());
	const again = await pool.query("SELECT id FROM app_auth_users WHERE email = $1", [email]);
	assert.deepEqual(again.rows.map((r) => r.id), [rows[0].id]);
});

test("signing in with an unknown address looks the same and sends nothing", async () => {
	const w = await world();
	const b = browser(w);
	const started = await b.post("/login", { email: address("nobody") });
	assert.equal(started.location, "/login/code");
	const page = await b.request("/login/code");
	assert.match(page.body, /Heb je nog geen account\?/);
	const refused = await b.post("/login/code", { csrf: b.csrf(page.body), code: "123456" });
	assert.equal(refused.status, 400);
	await new Promise((resolve) => setTimeout(resolve, 50));
	assert.equal(w.mail.sent.length, 0);
	assert.ok(!b.jar.has("__Host-breinhap.sid"));
});

test("a code works once, in the browser that asked, for ten minutes; five wrong tries end it", async () => {
	const w = await world();
	const email = address("eva");
	const b = browser(w);
	await b.post("/register", { email });
	const code = await w.mail.code(email);
	const page = await b.request("/login/code");
	const form = { csrf: b.csrf(page.body), code };
	const wrong = code === "000000" ? "111111" : "000000";
	assert.match((await b.post("/login/code", { ...form, code: wrong })).body, /Die code klopt niet/);
	// two submissions of the same page at once: one session
	const both = await Promise.all([b.post("/login/code", form), b.post("/login/code", form)]);
	assert.equal(both.filter((r) => r.location === "/").length, 1);
	const { rows } = await pool.query("SELECT count(*)::int AS n FROM app_auth_sessions s JOIN app_auth_users u ON u.id = s.user_id WHERE u.email = $1", [email]);
	assert.equal(rows[0].n, 1);

	const guess = browser(w);
	const other = address("gok");
	await guess.post("/register", { email: other });
	const right = await w.mail.code(other);
	const bad = right === "000000" ? "111111" : "000000";
	const token = guess.csrf((await guess.request("/login/code")).body);
	for (let i = 0; i < 5; i++) assert.equal((await guess.post("/login/code", { csrf: token, code: bad })).status, 400);
	assert.equal((await guess.post("/login/code", { csrf: token, code: right })).status, 429);
	assert.ok(!guess.jar.has("__Host-breinhap.sid"));
});

test("a second code within a minute is refused with a clear message; a mail outage is said, not hidden", async () => {
	const w = await world();
	const b = browser(w);
	const email = address("lee");
	await b.post("/register", { email });
	const page = await b.request("/login/code");
	const soon = await b.post("/login/opnieuw", { csrf: b.csrf(page.body) });
	assert.equal(soon.location, "/login/code?fout=cooldown");
	assert.match((await b.request(soon.location)).body, /Wacht een minuut/);
	w.clock.time += 61_000;
	const seen = w.mail.sent.length;
	assert.equal((await b.post("/login/opnieuw", { csrf: b.csrf(page.body) })).location, "/login/code");
	assert.equal((await b.post("/login/code", { csrf: b.csrf(page.body), code: await w.mail.code(email, seen) })).location, "/");

	w.mail.fail = true;
	await browser(w).post("/register", { email: address("een") });
	await new Promise((resolve) => setTimeout(resolve, 100));
	const down = await browser(w).post("/register", { email: address("twee") });
	assert.equal(down.status, 503);
	assert.match(down.body, /We konden nu geen e-mail sturen/);
});

test("sessions: 30 minutes idle, 12 hours in all, five minutes for changes; a switched-off account is out at once", async () => {
	const w = await world();
	const email = address("admin");
	const { id } = await w.people.createUser({ email });
	await member(w.store, id, "breinhap.admin");
	const b = browser(w);
	await b.signIn(email);
	const cookie = `__Host-breinhap.sid=${b.jar.get("__Host-breinhap.sid")}`;
	const session = (touch) => w.accounts.session({ headers: { cookie } }, touch);
	assert.equal((await session(false)).fresh, true);
	const list = await b.request("/beheer");
	assert.equal(list.status, 200);
	w.clock.time += 301_000;
	assert.equal((await session(false)).fresh, false);
	assert.equal((await b.post("/beheer/goedkeuren", { csrf: b.csrf(list.body), request: "x" })).status, 428);
	const renewed = await b.signIn(email, { form: { stepUp: "1", next: "/beheer" } });
	assert.equal(renewed.location, "/beheer");
	assert.equal(await session(false), null, "signing in again replaced the session");
	await w.people.setDisabled(id, true);
	assert.equal((await b.request("/beheer")).location, "/login?next=%2Fbeheer");
	await w.people.setDisabled(id, false);
	w.clock.time += 61_000;
	await b.signIn(email);
	w.clock.time += 31 * 60_000;
	assert.equal((await b.request("/beheer")).location, "/login?next=%2Fbeheer");
});

test("the script routes: only the ones the pages use, same origin only, and never the caller's own address header", async () => {
	const w = await world();
	const b = browser(w);
	const email = address("noor");
	await b.signIn(email, { path: "/register" });
	for (const path of ["/api/auth/email/start", "/api/auth/email/verify", "/api/auth/logout", "/api/auth/session", "/api/auth/account/close", "/api/auth/email/change/start", "/api/other"])
		assert.equal((await b.request(path, { method: "POST", json: {} })).status, 404, path);
	const sessions = JSON.parse((await b.request("/api/auth/sessions")).body);
	assert.equal(sessions.sessions.length, 1);
	assert.equal((await browser(w).request("/api/auth/sessions")).status, 401);
	const cross = await b.request("/api/auth/passkey/register/options", { method: "POST", json: {}, headers: { Origin: "https://breinhap.com" } });
	assert.equal(cross.status, 403);
	assert.equal((await b.request("/api/auth/passkey/register/options", { method: "POST", json: {} })).status, 200);
	w.clock.time += 301_000;
	const stale = await b.request("/api/auth/passkey/register/options", { method: "POST", json: {} });
	assert.equal(JSON.parse(stale.body).error, "fresh_required");
	assert.equal((await b.request("/api/auth/passkey/login/options", { method: "POST", json: { x: "y".repeat(20_000) } })).status, 413);
	// the limit is per real address: a made-up X-Forwarded-For does not get around it
	const flood = browser(w);
	let refused = 0;
	for (let i = 0; i < 24; i++) {
		const r = await flood.request("/register", { method: "POST", form: { email: address(`f${i}`) }, headers: { "X-Forwarded-For": `203.0.113.${i}` } });
		if (r.status === 429) refused++;
	}
	assert.equal(refused, 4, "20 code e-mails per address in ten minutes");
});

test("students: off unless switched on; then a code, their own session, and no way into management", async () => {
	const off = browser(await world(), "breinhap.com");
	assert.equal((await off.request("/p/aanmelden")).status, 404);

	const w = await world({ studentSignIn: true });
	const b = browser(w, "breinhap.com");
	const email = address("lina");
	const form = await b.request("/p/aanmelden");
	assert.equal(form.status, 200);
	assert.equal((await b.post("/p/aanmelden", { csrf: b.csrf(form.body), email })).location, "/p/aanmelden/code");
	const page = await b.request("/p/aanmelden/code");
	const done = await b.post("/p/aanmelden/code", { csrf: b.csrf(page.body), code: await w.mail.code(email) });
	assert.equal(done.location, "/p/koppelen");
	assert.ok(!done.cookies.some((c) => c.includes("breinhap-code")), "app-auth's own cookies never reach the student");
	const { rows } = await pool.query("SELECT u.id, (SELECT count(*)::int FROM app_auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL) AS open FROM app_auth_users u WHERE u.email = $1", [email]);
	assert.equal(rows[0].open, 0, "no management session exists for a student");
	const student = `__Host-breinhap.sid=${b.jar.get("__Secure-bh-student")}`;
	assert.equal((await browser(w).request("/", { cookie: student })).location, "/login");
	await w.people.setDisabled(rows[0].id, true);
	assert.equal((await b.request("/p/koppelen")).location, "/p/aanmelden");
	// breinhap#156: deleting the account leaves no address, code, session or name in the log; twice is fine
	await w.accounts.students.deleteAccount(rows[0].id);
	await w.accounts.students.deleteAccount(rows[0].id);
	for (const [table, column, value] of [["users", "id", rows[0].id], ["sessions", "user_id", rows[0].id], ["audit", "user_id", rows[0].id], ["codes", "email", email]])
		assert.equal((await pool.query(`SELECT count(*)::int AS n FROM app_auth_${table} WHERE ${column} = $1`, [value])).rows[0].n, 0, table);
	assert.equal(await w.people.isActive(rows[0].id), false);
});

// ── the account move ────────────────────────────────────────────────────────────────────────────

const boss = { role: "breinhap.admin" };
async function before_move() {
	const store = await makeStore();
	const directory = await new Directory({ pool, workspace: store.workspace }).ready();
	const ids = { admin: randomUUID(), teacher: randomUUID(), waiting: randomUUID(), old: randomUUID() };
	const emails = Object.fromEntries(Object.keys(ids).map((k) => [k, address(k)]));
	await store.bootstrap(ids.admin);
	await member(store, ids.teacher, "breinhap.teacher");
	await store.indexMember(ids.teacher, { firstName: "Juf", email: emails.teacher });
	await store.requestRole(ids.waiting, "breinhap.parent", { firstName: "Jan", lastName: "P", email: emails.waiting });
	const mail = mailbox();
	const run = (options = {}) => importAccounts({ store, pool, workspace: store.workspace, adminEmail: emails.admin, mailer: mail, ...options });
	return { store, directory, ids, emails, mail, run };
}

test("the move keeps every id and address, writes to the administrator first, and can run at every start", async () => {
	const m = await before_move();
	assert.deepEqual(await m.run(), { added: 3, withoutAddress: 0, conflicts: 0 });
	const people = await createAdmin(pool).usersById(Object.values(m.ids));
	assert.deepEqual(Object.fromEntries(people.map((u) => [u.id, u.email])), { [m.ids.admin]: m.emails.admin, [m.ids.teacher]: m.emails.teacher, [m.ids.waiting]: m.emails.waiting });
	assert.deepEqual(m.mail.sent.map((x) => x.to), [m.emails.admin], "one notice, to the administrator only");
	assert.deepEqual(await m.run({ adminEmail: undefined }), { added: 0, withoutAddress: 0, conflicts: 0 });
	assert.equal(m.mail.sent.length, 1);
	// what the previous release reads is untouched
	assert.equal((await m.store.membership(m.ids.admin)).role, "breinhap.admin");
	assert.equal((await m.store.roleRequest(m.ids.waiting)).profile.email, m.emails.waiting);
	// somebody who joined on the previous release after a rollback comes along at the next start
	const late = randomUUID();
	await member(m.store, late, "breinhap.parent");
	await m.store.indexMember(late, { email: address("late") });
	assert.equal((await m.run()).added, 1);
});

test("the move stops before changing anything when the administrator can't be moved or mail does not work", async () => {
	const m = await before_move();
	await assert.rejects(m.run({ adminEmail: "" }), { code: "BREINHAP_ADMIN_EMAIL" });
	m.mail.fail = true;
	await assert.rejects(m.run(), /mail server unavailable/);
	assert.deepEqual(await createAdmin(pool).usersById(Object.values(m.ids)), []);
	const second = randomUUID();
	await m.store.bootstrap(second);
	m.mail.fail = false;
	await assert.rejects(m.run(), { code: "ADMIN_ACCOUNTS" });
	const taken = await before_move();
	await createAdmin(pool).createUser({ email: taken.emails.admin });
	await assert.rejects(taken.run(), { code: "ADMIN_ACCOUNT_TAKEN" });
	assert.equal(taken.mail.sent.length, 0, "no notice that every retry would repeat");
});

test("a member without a stored address is counted, not guessed; an address that is taken is a conflict", async () => {
	const m = await before_move();
	// a member from before the member list, known only through the directory
	await member(m.store, m.ids.old, "breinhap.teacher");
	await m.directory.createLearner({ sub: m.ids.admin, ...boss }, { displayName: "Lina", schoolYear: 3 });
	await pool.query("UPDATE learners SET created_by = $1 WHERE workspace_id = $2", [m.ids.old, m.store.workspace]);
	await createAdmin(pool).createUser({ email: m.emails.teacher });
	const report = await m.run();
	assert.deepEqual(report, { added: 2, withoutAddress: 1, conflicts: 1 });
});

test("missing settings are named, never shown; the mail account needs a sensible port and encryption", () => {
	assert.deepEqual(missingSettings({ REDIS_URL: "redis://x", SMTP_HOST: " " }), ["SESSION_ENCRYPTION_KEY", "DATABASE_URL", "SMTP_HOST", "SMTP_FROM"]);
	const complete = { REDIS_URL: "x", SESSION_ENCRYPTION_KEY: "x", DATABASE_URL: "x", SMTP_HOST: "x", SMTP_FROM: "x" };
	assert.deepEqual(missingSettings(complete), []);
	assert.deepEqual(missingSettings({ ...complete, SMTP_USER: "x" }), ["SMTP_PASSWORD"]);
	assert.deepEqual(missingSettings({ ...complete, SMTP_PASSWORD: "x" }), ["SMTP_USER"]);
	const env = { SMTP_HOST: "mail.example.test", SMTP_FROM: "Breinhap <no-reply@example.test>", SMTP_USER: "u", SMTP_PASSWORD: "p" };
	const options = (extra) => mailerFrom({ ...env, ...extra }, (o) => o);
	assert.deepEqual([options({}).port, options({}).security], [587, "starttls"]);
	assert.equal(options({ SMTP_PORT: "465" }).security, "tls");
	for (const bad of [{ SMTP_PORT: "x" }, { SMTP_SECURITY: "none" }]) assert.throws(() => options(bad));
});

// ── a real browser, with a virtual authenticator ────────────────────────────────────────────────

test("browser: add a passkey on Instellingen, sign in with it, and the pages keep to this host", async () => {
	const w = await world();
	const dir = await mkdtemp(join(tmpdir(), "breinhap-passkey-"));
	let chrome;
	let front;
	try {
		execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1", "-subj", "/CN=management.breinhap.com", "-keyout", join(dir, "key.pem"), "-out", join(dir, "cert.pem")], { stdio: "ignore" });
		front = createServer({ key: await readFile(join(dir, "key.pem")), cert: await readFile(join(dir, "cert.pem")) }, (req, res) => {
			const onward = http.request({ hostname: "127.0.0.1", port: w.server.address().port, path: req.url, method: req.method, headers: req.headers }, (answer) => {
				res.writeHead(answer.statusCode, answer.headers);
				answer.pipe(res);
			});
			req.pipe(onward);
		});
		await new Promise((resolve) => front.listen(0, "127.0.0.1", resolve));
		chrome = await chromium.launch({ headless: true, args: ["--no-proxy-server", `--host-resolver-rules=MAP management.breinhap.com:443 127.0.0.1:${front.address().port}`, "--ignore-certificate-errors"] });
		const context = await chrome.newContext({ ignoreHTTPSErrors: true, locale: "nl-BE" });
		const page = await context.newPage();
		const problems = [];
		page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
		const outside = [];
		page.on("request", (r) => !r.url().startsWith(ORIGIN) && outside.push(r.url()));
		const devtools = await context.newCDPSession(page);
		await devtools.send("WebAuthn.enable");
		await devtools.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });

		const email = address("passkey");
		await page.goto(`${ORIGIN}/register`);
		await page.getByLabel("E-mailadres", { exact: true }).fill(email);
		await page.getByRole("button", { name: /Stuur me een code/ }).click();
		await page.getByLabel("Code", { exact: true }).fill(await w.mail.code(email));
		await page.getByRole("button", { name: "Bevestigen", exact: true }).click();
		await page.waitForURL(`${ORIGIN}/registreren`);
		await page.goto(`${ORIGIN}/instellingen`);
		const security = page.locator("[data-account-security]");
		await security.locator(".app-auth-sessions, .app-auth-activity").first().waitFor();
		await security.getByRole("button", { name: /passkey/i }).first().click();
		await security.getByRole("listitem").filter({ hasText: /passkey|Verwijder/i }).first().waitFor();
		assert.deepEqual(w.events, ["passkey.added"]);
		for (const width of [1280, 390, 320]) {
			await page.setViewportSize({ width, height: 900 });
			assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `no overflow at ${width}px`);
			if (process.env.ACCOUNT_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.ACCOUNT_SCREENSHOT_DIR}/instellingen-${width}.png`, fullPage: true });
		}
		await page.getByRole("button", { name: "Afmelden", exact: true }).click();
		await page.waitForURL(`${ORIGIN}/login?logged-out=1`);

		await page.goto(`${ORIGIN}/login?next=%2Finstellingen`);
		if (process.env.ACCOUNT_SCREENSHOT_DIR) await page.screenshot({ path: `${process.env.ACCOUNT_SCREENSHOT_DIR}/login.png`, fullPage: true });
		await page.getByRole("button", { name: "Aanmelden met een passkey", exact: true }).click();
		await page.waitForURL(`${ORIGIN}/instellingen`);
		assert.match(await page.locator(".auth-account").textContent(), new RegExp(email));
		assert.deepEqual(outside, []);
		assert.deepEqual(problems, []);
	} finally {
		await chrome?.close();
		front?.closeAllConnections();
		front?.close();
		await rm(dir, { recursive: true, force: true });
	}
});
