import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createIdentity, initialsOf, ORIGIN } from "../src/identity.mjs";
import { manifest, validSubject } from "../src/platform.mjs";
import { fakeAccounts } from "./fake-accounts.mjs";
import { makeStore, member } from "./helpers.mjs";

// Who may do what, once somebody is signed in: memberships, step-up, invitations, sign-out.
const request = (cookie, method = "GET", body = "", origin = ORIGIN) =>
	Object.assign(Readable.from([body]), { method, headers: { cookie, ...(origin ? { origin } : {}) } });

async function pilot() {
	let time = Date.now();
	const store = await makeStore(() => time);
	const students = new Set();
	const accounts = fakeAccounts({ now: () => time });
	await member(store, "admin", "breinhap.admin");
	const identity = createIdentity({ accounts, store, isStudent: async (sub) => students.has(sub), now: () => time });
	return { store, identity, accounts, students, login: (sub, age = 0) => accounts.login(sub, { age }), advance: (ms) => (time += ms) };
}

test("a workspace membership is required, and ends access at once; an account linked to a learner never has it", async () => {
	const p = await pilot();
	const cookie = p.login("recipient");
	assert.equal(await p.identity.access(request(cookie)), "denied");
	for (const role of ["breinhap.parent", "breinhap.tutor", "breinhap.teacher", "breinhap.admin"]) {
		await member(p.store, "recipient", role);
		assert.equal(await p.identity.access(request(cookie)), "management", role);
	}
	for (const role of ["breinhap.student", "admin", "", "constructor"]) {
		await member(p.store, "recipient", role);
		assert.equal(await p.identity.access(request(cookie)), "denied", role);
		assert.equal(await p.identity.principal(request(cookie)), null, role);
	}
	await member(p.store, "recipient", "breinhap.admin");
	p.students.add("recipient");
	assert.equal(await p.identity.access(request(cookie)), "denied");
	assert.equal((await p.identity.privileged(request(cookie))).response.status, 403);
	p.students.clear();
	await p.store.revokeMember("recipient");
	assert.equal(await p.identity.access(request(cookie)), "denied");
});

test("an account that was switched off, an old session and a forged cookie are signed out", async () => {
	const p = await pilot();
	const cookie = p.login("admin");
	assert.equal(await p.identity.access(request(cookie)), "management");
	assert.equal(await p.identity.access(request("__Host-breinhap.sid=forged; role=admin")), "anonymous");
	assert.equal(await p.identity.access(request("__Host-breinhap-session=" + "a".repeat(43))), "anonymous", "a cookie of the previous sign-in");
	assert.equal(await p.identity.access(request(`${cookie}; ${p.login("other")}`)), "anonymous", "two session cookies");
	p.accounts.revoke("admin");
	assert.equal(await p.identity.access(request(cookie)), "anonymous");
	const other = p.login("recipient");
	p.advance(30 * 60_000);
	assert.equal(await p.identity.access(request(other)), "anonymous");
});

test("privileged actions require a current administrator membership and a recent sign-in", async () => {
	const p = await pilot();
	const stale = await p.identity.privileged(request(p.login("admin", 301)), "/beheer");
	assert.equal(stale.response.status, 428);
	assert.match(stale.response.body, /href="\/login\?opnieuw=1&next=%2Fbeheer"/);
	const current = p.login("admin");
	assert.equal((await p.identity.privileged(request(current))).value.admin, true);
	await p.store.revokeMember("admin");
	assert.equal((await p.identity.privileged(request(current))).response.status, 403);
});

test("known-subject invitation rejects another identity and accepts once only with fresh auth and CSRF", async () => {
	const p = await pilot();
	const inviter = await p.store.membership("admin");
	const token = randomBytes(32).toString("base64url");
	const invite = `; __Host-breinhap-invitation=${token}`;
	await p.store.invite(token, { subject: "recipient", role: "breinhap.parent", inviter: "admin", inviterVersion: inviter.version });
	const accept = async (cookie, method, body) => (await p.identity.acceptInvitation(request(cookie + invite, method, body))).status;
	assert.equal(await accept(p.login("other")), 403);
	assert.equal(await accept(p.login("recipient", 301)), 428);
	const correct = p.login("recipient");
	p.students.add("recipient");
	assert.equal(await accept(correct), 403, "an account linked to a learner");
	p.students.clear();
	const req = request(correct + invite);
	assert.equal((await p.identity.acceptInvitation(req)).status, 200);
	assert.equal(await accept(correct, "POST", "csrf=forged"), 403);
	const body = `csrf=${req.managementSession.csrf}`;
	assert.equal(await accept(correct, "POST", body), 303);
	assert.equal(await p.identity.access(request(correct)), "management");
	assert.equal(await accept(correct, "POST", body), 403);
});

test("an inviter without access and an expired invitation grant nothing", async () => {
	const p = await pilot();
	const token = randomBytes(32).toString("base64url");
	const data = { subject: "recipient", role: "breinhap.parent", inviter: "admin", inviterVersion: (await p.store.membership("admin")).version };
	const cookie = `${p.login("recipient")}; __Host-breinhap-invitation=${token}`;
	await p.store.invite(token, data);
	p.accounts.revoke("admin");
	assert.equal((await p.identity.acceptInvitation(request(cookie))).status, 403);

	const q = await pilot();
	const again = `${q.login("recipient")}; __Host-breinhap-invitation=${token}`;
	await q.store.invite(token, { ...data, inviterVersion: (await q.store.membership("admin")).version });
	assert.equal((await q.identity.acceptInvitation(request(again))).status, 200);
	await q.store.client.del(q.store.keyFor("invite", token));
	assert.equal((await q.identity.acceptInvitation(request(again))).status, 403);
	assert.equal(await q.store.membership("recipient"), null);
});

test("an unreachable account database fails closed, never as signed out", async () => {
	const p = await pilot();
	const cookie = p.login("admin");
	p.accounts.unavailable = true;
	await assert.rejects(p.identity.access(request(cookie)), /database unavailable/);
	await assert.rejects(p.identity.principal(request(cookie)));
});

test("signing out needs POST, this origin and the session's CSRF token, and ends the session", async () => {
	const p = await pilot();
	const cookie = p.login("admin");
	const req = request(cookie);
	await p.identity.current(req);
	const url = new URL(`${ORIGIN}/afmelden`);
	const out = (...args) => p.identity.handle(request(...args), url);
	const body = `csrf=${req.managementSession.csrf}`;
	assert.equal((await out(cookie)).status, 405);
	for (const origin of ["https://attacker.test", "null", ""]) assert.equal((await out(cookie, "POST", body, origin)).status, 403);
	assert.equal((await out(cookie, "POST", "csrf=forged")).status, 403);
	assert.equal(await p.identity.access(request(cookie)), "management");
	const done = await out(cookie, "POST", body);
	assert.equal(done.headers.Location, "/login?logged-out=1");
	assert.ok(done.headers["Set-Cookie"].every((c) => c.includes("Max-Age=0")));
	assert.equal(await p.identity.access(request(cookie)), "anonymous");
	// already signed out: the cookies are cleared, nothing else happens
	assert.equal((await out("", "POST")).status, 303);
});

test("one requester exhausting sign-in attempts does not block another requester", async () => {
	const p = await pilot();
	const start = async (address, n) => {
		const req = request("", "POST", `email=p${n}%40example.test`);
		req.headers["x-breinhap-client-address"] = address;
		return (await p.identity.handle(req, new URL(`${ORIGIN}/login`))).status;
	};
	for (let n = 0; n < 30; n++) assert.equal(await start("192.0.2.1", n), 303);
	assert.equal(await start("192.0.2.1", 31), 429);
	assert.equal(await start("192.0.2.2", 32), 303);
});

test("initials for breinhap.com's account menu come only from letters and digits of the e-mail's local part", () => {
	assert.equal(initialsOf("jan.peeters@example.test"), "JP");
	assert.equal(initialsOf("émile@example.test"), "É");
	assert.equal(initialsOf("a_b_c@example.test"), "AB");
	assert.equal(initialsOf("<b>@example.test"), "B");
	for (const nothing of ["+@example.test", "", undefined, null, 42]) assert.equal(initialsOf(nothing), "");
});

test("account ids are checked for their shape; the manifest names the five roles", () => {
	for (const bad of [".", "..", "", "a/b", "x".repeat(401), undefined]) assert.equal(validSubject(bad), false);
	assert.equal(validSubject("0b0e3a52-0c1f-4a7e-9d53-0d8f2b6f7a11"), true);
	assert.equal(manifest.roles.length, 5);
	assert.deepEqual(manifest.roles.find((role) => role.key === "breinhap.student").grants, ["breinhap.student.access"]);
});
