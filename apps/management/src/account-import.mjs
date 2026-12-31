import { createAdmin } from "@asafarim/app-auth/admin";

/**
 * Moves the people Breinhap already knows to its own accounts, keeping their id. That id is what memberships, role
 * requests, links, content and voices refer to, so everything they had is still theirs after the switch, and the
 * previous release keeps working on the same data (nothing in Redis or in Breinhap's own tables is changed).
 *
 * It runs at every start and only adds who is missing, so it needs no "done" mark: after a rollback, people who
 * joined on the previous release are added at the next start.
 *
 * Breinhap stored the address ASafariM had verified with each member and request. The administrator was made on the
 * server, without an address, so BREINHAP_ADMIN_EMAIL gives it. An administrator that can't be moved stops the start:
 * the deployment then goes back to the previous image instead of locking the administrator out.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ADMIN = "breinhap.admin";
const stop = (code, text) => Object.assign(new Error(text), { code });

/** Everybody with a membership or an open role request: { subject, email, admin }. */
async function knownPeople(store, pool, workspace) {
	const people = new Map();
	for (const m of await store.members())
		people.set(m.subject, { subject: m.subject, email: m.profile?.email, admin: m.role === ADMIN });
	for (const r of await store.roleRequests())
		if (!people.has(r.subject)) people.set(r.subject, { subject: r.subject, email: r.profile?.email, admin: false });
	// members from before the member list existed show up in the directory's own tables
	const { rows } = await pool.query(
		`SELECT DISTINCT sub FROM (
		   SELECT adult_sub AS sub FROM adult_links WHERE workspace_id = $1
		   UNION SELECT granted_by FROM adult_links WHERE workspace_id = $1
		   UNION SELECT adult_sub FROM capability_grants WHERE workspace_id = $1
		   UNION SELECT created_by FROM learners WHERE workspace_id = $1
		   UNION SELECT created_by FROM groups WHERE workspace_id = $1
		 ) known`,
		[workspace],
	);
	for (const { sub } of rows) {
		if (people.has(sub)) continue;
		const membership = await store.membership(sub);
		if (membership?.active) people.set(sub, { subject: sub, email: undefined, admin: membership.role === ADMIN });
	}
	return [...people.values()];
}

export async function importAccounts({ store, pool, workspace, adminEmail, mailer, now }) {
	const accounts = createAdmin(pool, { now });
	const people = await knownPeople(store, pool, workspace);
	const existing = new Set();
	const ids = people.map((p) => p.subject).filter((id) => UUID.test(id));
	for (let i = 0; i < ids.length; i += 500)
		for (const user of await accounts.usersById(ids.slice(i, i + 500))) existing.add(user.id);
	const missing = people.filter((p) => !existing.has(p.subject));
	const report = { added: 0, withoutAddress: 0, conflicts: 0 };

	const admins = missing.filter((p) => p.admin);
	const unaddressed = admins.filter((p) => !p.email);
	if (unaddressed.length > 1) throw stop("ADMIN_ACCOUNTS", "More than one administrator has no stored address");
	if (unaddressed.length === 1) {
		if (!adminEmail?.trim()) throw stop("BREINHAP_ADMIN_EMAIL", "The administrator has no stored address");
		unaddressed[0].email = adminEmail.trim();
	}
	// administrators first: if one can't be moved, nobody is
	for (const person of [...admins, ...missing.filter((p) => !p.admin)]) {
		if (!person.email || !UUID.test(person.subject)) {
			if (person.admin) throw stop("ADMIN_ID", "The administrator's account can't be moved");
			report.withoutAddress++;
			continue;
		}
		if (person.admin && mailer) {
			// an address that already has another account can't be moved: stop before the e-mail, which every retry would repeat
			const { rows: taken } = await pool.query("SELECT 1 FROM app_auth_users WHERE email = lower($1)", [person.email.trim()]);
			if (taken.length) throw stop("ADMIN_ACCOUNT_TAKEN", "The administrator's address already has another account");
			// a real e-mail before anything depends on the mail account: without mail nobody could sign in
			await mailer.send({
				to: person.email,
				subject: "Breinhap: aanmelden loopt nu via Breinhap zelf",
				text: "Dag\n\nBreinhap beheert vanaf nu zelf de accounts van breinhap.com en management.breinhap.com. Meld je aan met dit e-mailadres op https://management.breinhap.com/login. Je krijgt een code per e-mail; daarna kun je bij Instellingen een passkey toevoegen. Je toegang en je gegevens blijven zoals ze waren.\n\nBreinhap\n",
			});
		}
		try {
			if ((await accounts.createUser({ email: person.email, id: person.subject })).created) report.added++;
		} catch (error) {
			if (person.admin || !["id_taken", "invalid_email"].includes(error?.code)) throw error;
			report.conflicts++;
		}
	}
	return report;
}

/** A new administrator on a fresh server (bootstrap.mjs): the account is made if the address has none yet. */
export async function accountFor(pool, email) {
	return (await createAdmin(pool).createUser({ email, id: undefined })).id;
}
