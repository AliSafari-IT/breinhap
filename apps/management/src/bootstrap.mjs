// Operator-only, never reachable over HTTP: makes the first administrator of a new server. The e-mail address
// comes from stdin, not from command-line logs, and is not printed. The person then signs in with a code.

import { accountFor } from "./account-import.mjs";
import { migrateAppAuth } from "./accounts.mjs";
import { connectDatabase } from "./db.mjs";
import { connectStore } from "./store.mjs";

let input = "";
for await (const chunk of process.stdin) {
	input += chunk;
	if (input.length > 300) throw new Error("Invalid e-mail address");
}
const email = input.trim();
if (!/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]{2,}$/.test(email)) throw new Error("Invalid e-mail address");
const store = await connectStore({
	url: process.env.REDIS_URL,
	secret: process.env.SESSION_ENCRYPTION_KEY,
	workspace: process.env.BREINHAP_WORKSPACE_ID ?? "pilot",
});
let pool;
try {
	pool = await connectDatabase(process.env.DATABASE_URL);
	await migrateAppAuth(pool);
	const subject = await accountFor(pool, email);
	await store.audit("membership.bootstrap", subject);
	if (!(await store.bootstrap(subject))) throw new Error("Membership already exists; no changes made");
	await store.indexMember(subject, { email }, { replace: true });
	console.log("Pilot administrator membership created");
} finally {
	await store.client.close();
	await pool?.end();
}
