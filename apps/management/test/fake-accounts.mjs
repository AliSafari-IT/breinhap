import { randomBytes } from "node:crypto";

/**
 * Breinhap's accounts (accounts.mjs) in memory, with the same interface, for the suites that are not about
 * signing in: `login(sub)` opens a session without a code. The real ones, on app-auth and Postgres, are tested in
 * accounts.test.mjs and account-import.test.mjs.
 */
export const SESSION_COOKIE = "__Host-breinhap.sid";
const PENDING_COOKIE = "__Host-breinhap.pending";
const token = () => randomBytes(32).toString("base64url");
const cookieOf = (req, name) => {
	const all = String(req.headers.cookie ?? "").split(";").map((c) => c.trim()).filter((c) => c.startsWith(`${name}=`));
	return all.length === 1 ? all[0].slice(name.length + 1) : null;
};
const set = (name, value, age) => `${name}=${value}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax; Secure`;

export function fakeAccounts({ now = Date.now, accounts = new Map() } = {}) {
	const sessions = new Map();
	const codes = new Map();
	const revoked = new Set();
	const sent = [];
	let next = accounts.size;
	const open = (sub, email, at = now()) => {
		const id = token();
		sessions.set(id, { sub, email, at, seen: now() });
		return id;
	};
	const fake = {
		sent,
		sessions,
		down: false,
		unavailable: false,
		revoke: (sub) => revoked.add(sub),
		codeFor: (email) => [...codes.values()].reverse().find((c) => c.email === email)?.code,
		/** The cookie of a new session that started `age` seconds ago. */
		login: (sub, { age = 0, email } = {}) => `${SESSION_COOKIE}=${open(sub, email, now() - age * 1000)}`,
		async send({ email, locale, intent }) {
			if (fake.down) return { ok: false, error: "unavailable" };
			const challenge = token();
			codes.set(challenge, { email, code: String(100000 + sent.length) });
			sent.push({ email, locale, intent, challenge });
			return { ok: true, challenge };
		},
		async check({ challenge, code }) {
			const c = codes.get(challenge);
			if (!c) return { ok: false, error: "expired" };
			if (c.code !== code) return { ok: false, error: "wrong_code" };
			codes.delete(challenge);
			if (!accounts.has(c.email)) accounts.set(c.email, `sub-${next++}`);
			const sub = accounts.get(c.email);
			return revoked.has(sub) ? { ok: false, error: "revoked" } : { ok: true, sub, email: c.email };
		},
		async startEmail(_req, { email, locale, register }) {
			const done = await fake.send({ email, locale, intent: register ? "register" : "signin" });
			return done.ok ? { ok: true, cookies: [set(PENDING_COOKIE, done.challenge, 600)] } : done;
		},
		async verifyEmail(req, { code }) {
			const done = await fake.check({ challenge: cookieOf(req, PENDING_COOKIE), code });
			if (!done.ok) return done;
			sessions.delete(cookieOf(req, SESSION_COOKIE));
			return { ...done, cookies: [set(SESSION_COOKIE, open(done.sub, done.email), 43200), set(PENDING_COOKIE, "", 0)] };
		},
		async session(req, touch = true) {
			const id = cookieOf(req, SESSION_COOKIE);
			const s = id ? sessions.get(id) : null;
			if (!s) return null;
			if (fake.unavailable) throw new Error("database unavailable");
			if (revoked.has(s.sub) || now() - s.at >= 12 * 3600_000 || now() - s.seen >= 30 * 60_000) return null;
			if (touch) s.seen = now();
			return { token: id, sub: s.sub, email: s.email, fresh: now() - s.at <= 300_000 };
		},
		async signOut(req) {
			sessions.delete(cookieOf(req, SESSION_COOKIE));
			return [set(SESSION_COOKIE, "", 0)];
		},
		isActive: async (sub) => !revoked.has(sub),
		students: {
			startEmail: (input) => fake.send({ ...input, intent: "register" }),
			verifyEmail: (input) => fake.check(input),
			async deleteAccount(sub) {
				if (fake.unavailable) throw new Error("database unavailable");
				for (const [email, id] of accounts) if (id === sub) accounts.delete(email);
				revoked.add(sub);
			},
		},
		handle: async () => ({ status: 404, body: "{}", type: "application/json; charset=utf-8", headers: {} }),
	};
	return fake;
}
