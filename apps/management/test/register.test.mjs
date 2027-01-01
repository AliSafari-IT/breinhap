import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { test } from "node:test";
import { createIdentity, ORIGIN } from "../src/identity.mjs";
import { createHandler } from "../src/server.mjs";
import { MAX_PENDING_REQUESTS } from "../src/store.mjs";
import { fakeAccounts } from "./fake-accounts.mjs";
import { makeStore, member } from "./helpers.mjs";


async function setup() {
	const store = await makeStore();
	await member(store, "admin", "breinhap.admin");
	const accounts = fakeAccounts();
	const identity = createIdentity({ store, accounts, isStudent: async (sub) => sub === "child" });
	const handler = createHandler({ identity });
	const call = (
		path,
		{ cookie = "", method = "GET", body = "", origin = ORIGIN } = {},
	) =>
		new Promise((resolve, reject) => {
			const req = Object.assign(Readable.from([body]), {
				method,
				url: path,
				headers: { host: "management.breinhap.com", cookie, origin },
			});
			const res = {
				writeHead(status, headers) {
					this.status = status;
					this.headers = headers;
				},
				end(text) {
					resolve({
						status: this.status,
						headers: this.headers,
						body: text ? String(text) : "",
					});
				},
			};
			handler(req, res).catch(reject);
		});
	const login = async (subject) => accounts.login(subject);
	const csrf = (body) => /name="csrf" value="([^"]+)"/.exec(body)[1];
	return { store, identity, call, login, csrf };
}

test("the register page explains one simple path and needs no invitation", async () => {
	const { call } = await setup();
	const page = await call("/register");
	assert.equal(page.status, 200);
	assert.match(page.body, /<h1 id="auth-title">Account aanmaken<\/h1>/);
	assert.match(page.body, /Je hebt geen wachtwoord nodig/);
	assert.match(page.body, /<form method="post" action="\/register"/);
	assert.match(page.body, /href="\/login">Aanmelden</);
	assert.doesNotMatch(page.body, /uitnodig/i);
	// the sign-in card carries the Breinhap logo, which the page's CSP allows from this host only
	assert.match(page.body, /<img src="\/logo.svg"/);
	assert.match(page.headers["Content-Security-Policy"], /img-src 'self';/);
	const logo = await call("/logo.svg");
	assert.equal(logo.status, 200);
	assert.equal(logo.headers["Content-Type"], "image/svg+xml");
	assert.match(logo.body, /<svg/);
	const anonymous = await call("/registreren");
	assert.equal(anonymous.status, 303);
	assert.equal(anonymous.headers.Location, "/register");
});

/** The profile form that completes a registration (breinhap#signup). */
const profile = (role, token, extra = {}) =>
	new URLSearchParams({ firstName: "Kim", lastName: "Peeters", role, organisation: "Sint-Jozefcollege", note: "Klas 3B", consent: "1", csrf: token, ...extra }).toString();

test("a new account fills in its profile and role, waits for approval, and then gets in", async () => {
	const { store, call, login, csrf } = await setup();
	const cookie = await login("newcomer");
	const home = await call("/", { cookie });
	assert.equal(home.status, 303);
	assert.equal(home.headers.Location, "/registreren");
	const form = await call("/registreren", { cookie });
	assert.equal(form.status, 200);
	assert.match(form.body, /Maak je registratie af/);
	assert.match(form.body, /name="firstName"/);
	assert.match(form.body, /name="consent"/);
	for (const role of ["breinhap.parent", "breinhap.tutor", "breinhap.teacher"])
		assert.match(form.body, new RegExp(`value="${role}"`));
	assert.doesNotMatch(form.body, /breinhap\.admin|breinhap\.student/);
	const token = csrf(form.body);
	// Self-service can never claim the administrator or student role, and CSRF is required.
	for (const role of ["breinhap.admin", "breinhap.student", "teacher"])
		assert.equal(
			(
				await call("/registreren", {
					cookie,
					method: "POST",
					body: profile(role, token),
				})
			).status,
			400,
		);
	// the profile is complete: a name, a school for teachers and tutors, and consent; typed text stays
	for (const [extra, message] of [
		[{ firstName: "" }, /Vul je voornaam en achternaam in/],
		[{ organisation: "" }, /Vul je school of organisatie in/],
		[{ consent: "" }, /Ga akkoord met de voorwaarden/],
	]) {
		const refused = await call("/registreren", { cookie, method: "POST", body: profile("breinhap.teacher", token, extra) });
		assert.equal(refused.status, 400);
		assert.match(refused.body, message);
		assert.match(refused.body, /value="Peeters"/);
	}
	assert.equal(await store.roleRequest("newcomer"), null);
	assert.equal(
		(
			await call("/registreren", {
				cookie,
				method: "POST",
				body: profile("breinhap.teacher", "forged"),
			})
		).status,
		403,
	);
	assert.equal(
		(
			await call("/registreren", {
				cookie,
				method: "POST",
				body: profile("breinhap.teacher", token),
				origin: "https://evil.example",
			})
		).status,
		403,
	);
	const sent = await call("/registreren", {
		cookie,
		method: "POST",
		body: profile("breinhap.teacher", token),
	});
	assert.equal(sent.status, 303);
	const waiting = await call("/registreren", { cookie });
	assert.match(waiting.body, /Je aanvraag is in behandeling/);
	assert.match(waiting.body, /Leerkracht/);
	assert.match(waiting.body, /Kim Peeters/);
	assert.match(waiting.body, /Sint-Jozefcollege/);
	// the requester is told who decides
	assert.match(waiting.body, /beheerder van Breinhap/);
	// in their language
	assert.match((await call("/registreren?lang=fr", { cookie })).body, /Votre demande est en cours de traitement/);
	assert.equal((await call("/bibliotheek", { cookie })).status, 303);
	// A second request does not replace the first.
	await call("/registreren", {
		cookie,
		method: "POST",
		body: profile("breinhap.parent", token),
	});
	assert.equal((await store.roleRequest("newcomer")).role, "breinhap.teacher");

	const admin = await login("admin");
	// the administrator's overview says a request is waiting, with the way to it
	const overview = await call("/", { cookie: admin });
	assert.match(overview.body, /1 aanvraag wacht op jouw goedkeuring/);
	assert.match(overview.body, /href="\/beheer"/);
	// and the navigation of every page shows the count next to Toegang beheren (breinhap#132)
	for (const path of ["/", "/bibliotheek"]) {
		const any = await call(path, { cookie: admin });
		assert.ok(any.body.includes('Toegang beheren <span class="nav-badge"><span aria-hidden="true">1</span><span class="visually-hidden">: 1 aanvraag wacht</span></span></a>'), path);
	}
	const manage = await call("/beheer", { cookie: admin });
	assert.equal(manage.status, 200);
	// the administrator sees who asks, by name, with what they told; never an account code
	assert.match(manage.body, /<strong>Kim Peeters<\/strong>.*<td>Leerkracht<\/td><td>Sint-Jozefcollege<\/td><td>Klas 3B<\/td>/s);
	assert.doesNotMatch(manage.body, /newcomer|Accountcode|ASafariM-accountcode/);
	const id = /name="request" value="([^"]+)"/.exec(manage.body)[1];
	const approved = await call("/beheer/goedkeuren", {
		cookie: admin,
		method: "POST",
		body: `request=${id}&csrf=${csrf(manage.body)}`,
	});
	assert.equal(approved.status, 303);
	assert.equal(approved.headers.Location, "/beheer");
	const inside = await call("/bibliotheek", { cookie });
	assert.equal(inside.status, 200);
	assert.match(inside.body, /Je rollen: Leerkracht/);
	assert.equal((await call("/registreren", { cookie })).headers.Location, "/");
	assert.deepEqual(await store.roleRequests(), []);
	// and the new member is in the administrator's list, with a button to withdraw their access
	const members = await call("/beheer", { cookie: admin });
	assert.match(members.body, /<h2>Leden<\/h2>.*Kim Peeters.*Leerkracht.*name="subject" value="newcomer".*Toegang intrekken/s);
	// Revoking takes access away again.
	await store.revokeMember("newcomer");
	assert.equal((await call("/bibliotheek", { cookie })).status, 303);
});

test("only an administrator can approve, and a rejected request grants nothing", async () => {
	const { store, call, login, csrf } = await setup();
	const cookie = await login("newcomer");
	const form = await call("/registreren", { cookie });
	await call("/registreren", {
		cookie,
		method: "POST",
		body: profile("breinhap.parent", csrf(form.body)),
	});
	const [request] = await store.roleRequests();
	assert.equal(
		(
			await call("/beheer/goedkeuren", {
				cookie,
				method: "POST",
				body: `request=${request.id}&csrf=${csrf(form.body)}`,
			})
		).status,
		403,
	);
	const admin = await login("admin");
	const manage = await call("/beheer", { cookie: admin });
	const rejected = await call("/beheer/weigeren", {
		cookie: admin,
		method: "POST",
		body: `request=${request.id}&csrf=${csrf(manage.body)}`,
	});
	assert.equal(rejected.status, 303);
	assert.equal(await store.membership("newcomer"), null);
	assert.equal(await store.roleRequest("newcomer"), null);
	// A stale approval for a removed request does nothing.
	assert.equal(
		(
			await call("/beheer/goedkeuren", {
				cookie: admin,
				method: "POST",
				body: `request=${request.id}&csrf=${csrf(manage.body)}`,
			})
		).status,
		409,
	);
	assert.equal(await store.membership("newcomer"), null);
});

test("an account linked to a learner profile cannot ask for an adult role", async () => {
	const { store, call, login } = await setup();
	const cookie = await login("child");
	const page = await call("/registreren", { cookie });
	assert.equal(page.status, 403);
	assert.match(page.body, /leerlingaccount/);
	assert.doesNotMatch(page.body, /name="role"/);
	assert.equal((await call("/", { cookie })).status, 403);
	// Even an approved adult membership does not open management for a student account.
	await member(store, "child", "breinhap.parent");
	assert.equal((await call("/", { cookie })).status, 403);
});

test("the administrator role comes only from a membership made on the server", async () => {
	const { store, call, login } = await setup();
	const cookie = await login("newcomer");
	assert.equal((await call("/beheer", { cookie })).status, 403);
	await store.requestRole("newcomer", "breinhap.parent");
	await assert.rejects(store.requestRole("newcomer", "breinhap.admin"), /Invalid role/);
	await store.bootstrap("newcomer");
	assert.equal((await call("/beheer", { cookie })).status, 200);
});

test("the open request list is bounded", async () => {
	const store = await makeStore();
	for (let i = 0; i < MAX_PENDING_REQUESTS; i++)
		assert.equal(
			await store.requestRole(`p${i}`, "breinhap.parent"),
			"created",
		);
	assert.equal(await store.requestRole("late", "breinhap.parent"), "full");
	assert.equal(await store.requestRole("p1", "breinhap.parent"), "exists");
	await assert.rejects(store.requestRole("x", "breinhap.admin"));
});

test("minimal rejection tombstones expire in 30 days; pending role changes reset the date", async () => {
	let time = Date.UTC(2026, 10, 8, 12);
	const store = await makeStore(() => time);
	await store.requestRole("person", "breinhap.parent", { firstName: "Private", note: "Delete this" });
	const [request] = await store.roleRequests();
	assert.ok(await store.rejectRequest(request.id));
	assert.deepEqual(await store.rejectedRequest("person"), { subject: "person", at: time });
	assert.ok(await store.client.ttl(store.keyFor("rejected", "person")) > 29 * 86400);
	assert.equal(await store.roleRequest("person"), null);
	assert.deepEqual(await store.roleRequests(), []);
	await store.requestRole("person", "breinhap.parent");
	assert.equal(await store.rejectedRequest("person"), null);
	time += 60_000;
	await store.requestRole("person", "breinhap.parent", { firstName: "Updated" }, undefined, { update: true });
	assert.equal((await store.roleRequest("person")).at, request.at);
	time += 60_000;
	await store.requestRole("person", "breinhap.teacher", {}, undefined, { update: true });
	assert.equal((await store.roleRequest("person")).at, time);
	assert.equal((await store.roleRequests()).length, 1);
	await store.cancelRequest("person");
	assert.equal(await store.requestRole("person", "breinhap.parent", {}, undefined, { update: true }), "changed");
	assert.equal(await store.roleRequest("person"), null);
});

test("the waiting page shows a sign-out button next to withdraw in every language (#153)", async () => {
	const { pendingPage } = await import("../src/account/pages.mjs");
	for (const [lang, withdraw, signout] of [
		["nl", "Aanvraag intrekken", "Afmelden"],
		["fr", "Retirer la demande", "Se déconnecter"],
		["en", "Withdraw request", "Sign out"],
		["de", "Antrag zurückziehen", "Abmelden"],
	]) {
		const page = pendingPage(lang, { csrf: "token", email: "a@example.test", request: { role: "breinhap.parent", at: Date.UTC(2026, 6, 8, 12) } });
		const actions = page.match(/<div class="auth-actions">(.*?)<\/div>/s)?.[1] ?? "";
		assert.ok(actions.includes(withdraw), `${lang}: withdraw`);
		assert.match(actions, new RegExp(`<form method="post" action="/afmelden"><input type="hidden" name="csrf" value="token"><button type="submit" class="secondary">${signout}</button></form>`), lang);
	}
});

test("decision snapshots refuse edited requests and pending timestamps use Brussels time", async () => {
	const { pendingPage } = await import("../src/account/pages.mjs");
	const page = pendingPage("nl", { csrf: "token", email: "a@example.test", request: { role: "breinhap.parent", at: Date.UTC(2026, 6, 8, 12) }, checked: true, now: Date.UTC(2026, 10, 8, 12) });
	assert.match(page, /14:00/); // Zomertijd in Brussel.
	assert.match(page, /Laatst gecontroleerd om 13:00/); // Wintertijd in Brussel.
	const store = await makeStore();
	const admin = await member(store, "admin", "breinhap.admin");
	await store.requestRole("person", "breinhap.parent");
	const [request] = await store.roleRequests();
	const raw = await store.client.get(store.requestKeys(request.id)[1]);
	await store.requestRole("person", "breinhap.teacher", {}, undefined, { update: true });
	assert.equal(await store.approveRequest(request.id, "admin", admin.version, raw), false);
	assert.equal(await store.rejectRequest(request.id, raw), false);
	assert.equal((await store.roleRequest("person")).role, "breinhap.teacher");
});
