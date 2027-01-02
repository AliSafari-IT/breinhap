import { createAdmin } from "@asafarim/app-auth/admin";
import { migrate as migrateAppAuth } from "@asafarim/app-auth/migrations";
import { createAppAuth, smtpMailer } from "@asafarim/app-auth/server";

/**
 * Breinhap's own accounts (@asafarim/app-auth): e-mail codes, passkeys and sessions in Breinhap's own database
 * (the app_auth_* tables), with the codes sent through Breinhap's own mail account. No other service is asked who
 * somebody is. What a person may do stays where it was: the memberships in IdentityStore.
 *
 * Two installations share the tables, the secret and so the limits:
 * - management.breinhap.com, for the adults: app-auth's own sessions (12 hours, 30 minutes idle) and passkeys;
 * - breinhap.com, for students: only the e-mail codes. Their session stays the one of learner/student.mjs, with its
 *   own cookie, lifetimes and shared-computer choice, so a student cookie never works on management.
 */
export const MANAGEMENT_ORIGIN = "https://management.breinhap.com";
export const STUDENT_ORIGIN = "https://breinhap.com";
export const AUTH_PATH = "/api/auth";
/** How recent a sign-in must be for changes in "Toegang beheren". */
export const FRESH_MINUTES = 5;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_BODY = 16 * 1024;

/** app-auth's answers in the words of Breinhap's own pages (account/i18n.mjs, `errors`). */
function pageError(status, body) {
	switch (body?.error) {
		case "invalid_email": return "invalid_email";
		case "rate_limited": return body.retryAfter <= 60 ? "cooldown" : "rate_limited";
		case "mail_unavailable": return "send_failed";
		case "invalid_code": return "wrong_code";
		case "expired":
		case "used":
		case "too_many":
		case "no_pending_code": return "expired";
		case "not_allowed": return "revoked";
		default: return "unavailable";
	}
}

const cookieIn = (header, name) => {
	const found = String(header ?? "").split(";").map((part) => part.trim()).filter((part) => part.startsWith(`${name}=`));
	const value = found.length === 1 ? found[0].slice(name.length + 1) : "";
	return TOKEN.test(value) ? value : null;
};

/** Only event names and error kinds reach the log; app-auth never passes an address, code or token. */
const log = Object.fromEntries(
	["info", "warn", "error"].map((level) => [level, (event, fields = {}) => console[level](JSON.stringify({ event, ...fields }))]),
);

export function createAccounts({ pool, secret, mailer, now = Date.now, onSecurityEvent, limits, logger = log }) {
	const shared = {
		appName: "Breinhap",
		db: pool,
		secret,
		mailer,
		// the server puts the edge's client address in this header itself (see `ask`)
		trustProxy: true,
		defaultLocale: "nl",
		basePath: AUTH_PATH,
		limits,
		log: logger,
		now,
	};
	const adults = createAppAuth({
		...shared,
		origin: MANAGEMENT_ORIGIN,
		cookiePrefix: "breinhap",
		// a short outage window: an ended session must not live on
		session: { absoluteMinutes: 12 * 60, idleMinutes: 30, freshMinutes: FRESH_MINUTES, storeOutageGraceMinutes: 1 },
		onSecurityEvent,
	});
	const students = createAppAuth({
		...shared,
		origin: STUDENT_ORIGIN,
		cookiePrefix: "breinhap-code",
		session: { absoluteMinutes: 1, idleMinutes: 1 },
	});
	const admin = createAdmin(pool, { now });

	/** One call to app-auth's handlers from this process, as the page on `origin` would make it. */
	async function ask(auth, origin, route, { body, cookie = "", clientIp } = {}) {
		const response = await auth.handle(
			new Request(`${origin}${AUTH_PATH}${route}`, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Origin: origin,
					...(cookie ? { Cookie: cookie } : {}),
					...(clientIp ? { "X-Forwarded-For": clientIp } : {}),
				},
				body: JSON.stringify(body ?? {}),
			}),
		);
		const answer = await response.json().catch(() => null);
		return { ok: response.ok, status: response.status, body: answer, cookies: response.headers.getSetCookie() };
	}
	const failed = ({ status, body }) => ({ ok: false, error: pageError(status, body) });

	return {
		/** The JSON routes the browser calls itself: passkeys, the session list and recent activity. */
		async handle(req, url, clientIp) {
			let body;
			if (!["GET", "HEAD"].includes(req.method)) {
				const chunks = [];
				let size = 0;
				for await (const chunk of req) {
					const bytes = Buffer.from(chunk);
					size += bytes.length;
					if (size > MAX_BODY) throw Object.assign(new Error("Request too large"), { status: 413 });
					chunks.push(bytes);
				}
				body = Buffer.concat(chunks);
			}
			// only what app-auth reads, and never the caller's own X-Forwarded-For
			const headers = new Headers();
			for (const name of ["cookie", "origin", "content-type", "sec-fetch-site"])
				if (typeof req.headers[name] === "string") headers.set(name, req.headers[name]);
			if (clientIp) headers.set("X-Forwarded-For", clientIp);
			const response = await adults.handle(
				new Request(`${MANAGEMENT_ORIGIN}${url.pathname}`, { method: req.method, headers, ...(body?.length ? { body } : {}) }),
			);
			const cookies = response.headers.getSetCookie();
			return {
				status: response.status,
				body: await response.text(),
				type: response.headers.get("Content-Type") ?? "application/json; charset=utf-8",
				headers: cookies.length ? { "Set-Cookie": cookies } : {},
			};
		},
		/** Sends a code. The answer is the same whether or not the address has an account. */
		async startEmail(req, { email, locale, register, clientIp }) {
			const sent = await ask(adults, MANAGEMENT_ORIGIN, "/email/start", {
				body: { email, locale, intent: register ? "register" : "signin" },
				cookie: req.headers.cookie,
				clientIp,
			});
			return sent.ok ? { ok: true, cookies: sent.cookies } : failed(sent);
		},
		/** Checks the code and starts a session; a session this browser already had ends. */
		async verifyEmail(req, { code, clientIp }) {
			const done = await ask(adults, MANAGEMENT_ORIGIN, "/email/verify", { body: { code }, cookie: req.headers.cookie, clientIp });
			return done.ok
				? { ok: true, sub: done.body.user.id, email: done.body.user.email, cookies: done.cookies }
				: { ...failed(done), cookies: done.cookies };
		},
		/**
		 * The signed-in adult of this request, or null. Throws while the database can't tell, so an outage is never
		 * shown as "signed out". `token` identifies the session for the CSRF token; it never leaves the server.
		 */
		async session(req, touch = true) {
			const token = cookieIn(req.headers.cookie, adults.cookieNames.session);
			if (!token) return null;
			const user = await adults.userFromToken(token, { touch, whenUnavailable: "throw" });
			return user ? { token, sub: user.id, email: user.email, fresh: user.fresh } : null;
		},
		/** Ends this browser's session; the answer is the cookies to clear. */
		async signOut(req) {
			const done = await ask(adults, MANAGEMENT_ORIGIN, "/logout", { cookie: req.headers.cookie });
			if (!done.ok && done.status !== 401) throw new Error("Sign-out failed");
			return done.cookies.length ? done.cookies : [`${adults.cookieNames.session}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax; Secure`];
		},
		isActive: (sub) => admin.isActive(sub),
		/** Students on breinhap.com/p: a code only; `challenge` is kept in their server-side sign-in flow. */
		students: {
			async startEmail({ email, locale, clientIp }) {
				// "register": a student has no separate registration, so a new address gets a code too
				const sent = await ask(students, STUDENT_ORIGIN, "/email/start", { body: { email, locale, intent: "register" }, clientIp });
				if (!sent.ok) return failed(sent);
				const challenge = cookieIn(sent.cookies.map((c) => c.split(";")[0]).join("; "), students.cookieNames.pending);
				return challenge ? { ok: true, challenge } : { ok: false, error: "unavailable" };
			},
			async verifyEmail({ challenge, code, clientIp }) {
				const done = await ask(students, STUDENT_ORIGIN, "/email/verify", {
					body: { code },
					cookie: `${students.cookieNames.pending}=${challenge}`,
					clientIp,
				});
				if (!done.ok) return failed(done);
				// app-auth's own session is not used for students: it ends here and its token never leaves the server
				await ask(students, STUDENT_ORIGIN, "/logout", { cookie: done.cookies.map((c) => c.split(";")[0]).join("; ") }).catch(() => {});
				return { ok: true, sub: done.body.user.id, email: done.body.user.email };
			},
			/**
			 * Deletes a student's account: the address with everything that hangs on it (the tables cascade), its codes,
			 * and the person in app-auth's log. The same steps as app-auth 1.0.0's own "delete my account", which needs an
			 * app-auth session and students have none (learner/student.mjs checks theirs). Safe to repeat.
			 */
			async deleteAccount(sub) {
				const db = await pool.connect();
				try {
					await db.query("BEGIN");
					const { rows } = await db.query("DELETE FROM app_auth_users WHERE id = $1 RETURNING email", [sub]);
					if (rows[0]) await db.query("DELETE FROM app_auth_codes WHERE email = $1", [rows[0].email]);
					await db.query("UPDATE app_auth_audit SET user_id = NULL WHERE user_id = $1", [sub]);
					await db.query("COMMIT");
				} catch (error) {
					await db.query("ROLLBACK").catch(() => {});
					throw error;
				} finally {
					db.release();
				}
			},
		},
		purge: () => adults.purge(),
	};
}

export { createAdmin, migrateAppAuth };

const REQUIRED = ["REDIS_URL", "SESSION_ENCRYPTION_KEY", "DATABASE_URL", "SMTP_HOST", "SMTP_FROM"];
/** The settings that are missing, by name only. Empty: everything needed to sign people in is there. */
export const missingSettings = (env) => {
	const missing = REQUIRED.filter((name) => !env[name]?.trim());
	// a mail server without sign-in needs neither; one without the other is a mistake that would only show at the first code
	if (!env.SMTP_USER?.trim() !== !env.SMTP_PASSWORD?.trim()) missing.push(env.SMTP_USER?.trim() ? "SMTP_PASSWORD" : "SMTP_USER");
	return missing;
};

/** Breinhap's own mail account, from the private environment file. */
export function mailerFrom(env, send = smtpMailer) {
	const port = Number(env.SMTP_PORT ?? 587);
	const security = env.SMTP_SECURITY ?? (port === 465 ? "tls" : "starttls");
	if (!Number.isInteger(port) || port < 1 || port > 65535) throw Object.assign(new Error("Invalid SMTP_PORT"), { code: "SMTP_PORT" });
	if (!["tls", "starttls"].includes(security)) throw Object.assign(new Error("Invalid SMTP_SECURITY"), { code: "SMTP_SECURITY" });
	return send({
		host: env.SMTP_HOST,
		port,
		security,
		...(env.SMTP_USER ? { user: env.SMTP_USER, password: env.SMTP_PASSWORD } : {}),
		from: env.SMTP_FROM,
		heloName: "management.breinhap.com",
	});
}
