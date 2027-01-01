import { cleanVoices } from "./voices.mjs";
import { tr, ui } from "./workspace-i18n.mjs";
import { randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { localeOf, langCookie } from "./account/i18n.mjs";
import { codePage, emailPage, maskEmail } from "./account/pages.mjs";
import { roleLabels } from "./platform.mjs";
import { digest, SELF_SERVICE_ROLES } from "./store.mjs";

export const ORIGIN = "https://management.breinhap.com";
export const SITE_ORIGIN = "https://breinhap.com";
export const TERMS_VERSION = "2026-11-08";
const FLOW = "__Host-breinhap-login";
const INVITE = "__Host-breinhap-invitation";
const random = () => randomBytes(32).toString("base64url");
const cookie = (name, value, age) =>
	`${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${age}`;
const redirect = (location, cookies = []) => ({
	status: 303,
	headers: { Location: location, "Set-Cookie": cookies },
	body: "",
});
const message = (status, body) => ({ status, body });
const stepUpTo = (href) =>
	message(428, ui`Bevestig eerst opnieuw je identiteit. <a href="${href}">Opnieuw aanmelden</a>`);
const html = (status, body, headers = {}) => ({ status, body, type: "text/html; charset=utf-8", headers });
const EMAIL = /^[^\s@<>"]{1,64}@[^\s@<>"]{1,190}\.[^\s@<>"]{2,}$/;
/** Only local management destinations may survive an authentication round trip. */
export function safeNext(value) {
	if (typeof value !== "string" || value.length > 200 || !value.startsWith("/") ||
		value.startsWith("//") || /[\\\u0000-\u001f\u007f-\u009f]/.test(value)) return "/";
	let url;
	try { url = new URL(value, ORIGIN); } catch { return "/"; }
	const path = url.pathname;
	if (url.origin !== ORIGIN || !(path === "/" || path === "/beheer" ||
		path.startsWith("/beheer/") || path.startsWith("/bibliotheek") ||
		path === "/uitnodiging/bevestigen" || path === "/instellingen" || /^\/(?:leerlingen|kinderen|geven|maken|voortgang)(?:\/|$)/.test(path))) return "/";
	return `${path}${url.search}${url.hash}`;
}
/**
 * At most two letters for the breinhap.com account menu, from the verified e-mail's local part
 * ("jan.peeters@…" → "JP"). Letters and digits only, so the answer is never markup; "" when there is none.
 */
export function initialsOf(email) {
	const local = typeof email === "string" ? email.split("@")[0] : "";
	const parts = local.split(/[._+-]+/u).map((part) => part.match(/[\p{L}\p{N}]/u)?.[0] ?? "").filter(Boolean);
	return parts.slice(0, 2).join("").toLocaleUpperCase("nl-BE").slice(0, 2);
}
export const readCookie = (req, name) => {
	const matches = (req.headers.cookie ?? "")
		.split(";")
		.map((part) => part.trim())
		.filter((part) => part.startsWith(`${name}=`));
	const value = matches.length === 1 ? matches[0].slice(name.length + 1) : "";
	return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
};
export async function readForm(req, limit = 4096) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		const bytes = Buffer.from(chunk);
		size += bytes.length;
		if (size > limit)
			throw Object.assign(new Error("Request too large"), { status: 413 });
		chunks.push(bytes);
	}
	return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
}
export const csrfValid = (req, form, session) =>
	req.method === "POST" &&
	req.headers.origin === ORIGIN &&
	form.getAll("csrf").length === 1 &&
	form.get("csrf") === session.csrf;
/** Whether this person signed in recently enough for changes in "Toegang beheren" (accounts.mjs, FRESH_MINUTES). */
export const isFresh = (session) => session.fresh === true;

/** The app-auth routes the pages' own scripts call; everything else happens on Breinhap's server-rendered pages. */
const BROWSER_ROUTES = /^\/api\/auth\/(passkey\/(login|register)\/(options|verify)|passkeys(\/(rename|delete))?|sessions(\/(revoke|revoke-others))?|activity)$/;

export function createIdentity({
	/** Breinhap's own accounts (accounts.mjs): who somebody is. */
	accounts,
	/** IdentityStore: memberships, role requests, invitations, sign-in forms, voices. */
	store,
	/** Whether an account is linked to a learner profile: such an account never gets adult access. */
	isStudent = async () => false,
	audit = store ? store.audit.bind(store) : async () => {},
	now = Date.now,
	/** breinhap#135: students may sign in on breinhap.com/p. Off until Breinhap's owner switches it on. */
	studentSignIn = false,
	version = "",
}) {
	if (!store) throw new Error("A shared identity store is required");
	if (!accounts) throw new Error("Breinhap's accounts are required");
	const stepUpLink = (next = "/") => `/login?opnieuw=1&next=${encodeURIComponent(safeNext(next))}`;
	const stepUp = (next) => stepUpTo(stepUpLink(next));
	const requesterOf = (req) => {
		// Caddy overwrites this header with its transport peer, only for rate limiting.
		const forwarded = req.headers["x-breinhap-client-address"];
		return typeof forwarded === "string" && isIP(forwarded) ? forwarded : (req.socket?.remoteAddress ?? "direct");
	};
	async function current(req, touch = true) {
		const session = await accounts.session(req, touch);
		if (!session) return null;
		const value = {
			id: digest(session.token),
			saved: { sub: session.sub, email: session.email, fresh: session.fresh, csrf: store.tag("management-csrf", session.token) },
		};
		const membership = await store.membership(value.saved.sub);
		// app-auth proves who someone is; the Breinhap membership says which adult role they have. A self-chosen
		// role becomes a membership only after a Breinhap administrator approves it, the first administrator is
		// made on the server (bootstrap.mjs), and a student's account never gets adult access.
		const studentOnly = await isStudent(value.saved.sub);
		const allowed =
			!studentOnly &&
			membership?.active === true &&
			(membership.role === "breinhap.admin" || SELF_SERVICE_ROLES.includes(membership.role));
		req.managementSession = {
			csrf: value.saved.csrf,
			email: value.saved.email ?? "",
			roles: allowed ? [roleLabels[membership.role]] : [],
			fresh: isFresh(value.saved),
			admin: allowed && membership.role === "breinhap.admin",
			// breinhap#156: which words and menu the studio pages show; access is decided elsewhere
			role: allowed ? membership.role : null,
		};
		req.managementSession.canRequest = !allowed && !studentOnly;
		// breinhap#132: administrators see how many role requests wait, in the navigation of every page
		// A failing count only hides the badge; it never fails the session check or the page.
		if (req.managementSession.admin) req.managementSession.waiting = await store.roleRequests().then((list) => list.length, () => 0);
		// the administrator's list of people: members from before the index appear on their next visit
		if (allowed) await store.indexMember(value.saved.sub, value.saved.email ? { email: value.saved.email } : {});
		return {
			...value,
			membership,
			allowed,
			studentOnly,
			admin: req.managementSession.admin,
		};
	}
	async function access(req) {
		const value = await current(req, true);
		if (!value) return "anonymous";
		if (!value.allowed) await audit("management.denied", value.saved.sub);
		return value.allowed ? "management" : "denied";
	}
	async function handle(req, url) {
		const path = url.pathname;
		if (path.startsWith("/api/")) {
			if (!BROWSER_ROUTES.test(path)) return message(404, tr("Niet gevonden"));
			if (!(await store.budget("auth-api", 120, 60, requesterOf(req)))) return message(429, tr("Probeer later opnieuw."));
			const requester = requesterOf(req);
			return accounts.handle(req, url, isIP(requester) ? requester : undefined);
		}
		if ((path === "/login" || path === "/register") && req.method === "POST")
			return startEmail(req, url, path === "/register");
		if (path === "/login/code") return enterCode(req, url);
		if (path === "/login/opnieuw") return resend(req, url);
		// links from before Breinhap had its own accounts (the ASafariM launcher, bookmarks)
		if (path === "/auth/start") {
			if (req.method !== "GET") return { ...message(405, tr("Method not allowed")), headers: { Allow: "GET" } };
			const to = new URLSearchParams();
			if (url.searchParams.get("fresh") === "1") to.set("opnieuw", "1");
			const next = safeNext(url.searchParams.get("next"));
			if (next !== "/") to.set("next", next);
			if (url.searchParams.has("lang")) to.set("lang", localeOf(req, url));
			return redirect(`/login${to.size ? `?${to}` : ""}`);
		}
		if (!["/auth/session", "/auth/invite-link", "/afmelden"].includes(path)) return null;
		if (path === "/auth/invite-link") {
			if (req.method !== "POST" || req.headers.origin !== ORIGIN)
				return message(403, tr("Aanvraag geweigerd."));
			const token = (await readForm(req)).get("token");
			if (!/^[A-Za-z0-9_-]{43}$/.test(token ?? ""))
				return message(400, tr("Ongeldige uitnodiging."));
			return redirect("/uitnodiging/bevestigen", [
				cookie(INVITE, token, 86400),
			]);
		}
		if (path === "/auth/session") {
			const voicesOf = async (sub) => {
				const voices = cleanVoices(await store.voicePreferences(sub).catch(() => ({})));
				return Object.keys(voices).length ? { voices } : {};
			};
			if (req.method !== "GET") return message(405, tr("Method not allowed"));
			const value = await current(req, false);
			// breinhap.com is same-site, so the SameSite=Lax host-only cookie is sent with its credentialed
			// fetch; only that origin may read whether someone is signed in, to show it in its navbar.
			// Always 200 with a state body so anonymous probes do not log a browser console error (#91).
			const site = req.headers.origin === SITE_ORIGIN;
			return {
				status: 200,
				// breinhap#24 (S4): the navbar's account menu shows initials; nothing else about the person leaves.
				// breinhap#124: and, only when the person chose some, their read-aloud voice per language.
				body: JSON.stringify(value ? { active: true, access: !!value.allowed, initials: initialsOf(value.saved.email), ...(await voicesOf(value.saved.sub)) } : { active: false, access: false }),
				type: "application/json; charset=utf-8",
				headers: {
					Vary: "Origin",
					...(site
						? {
								"Access-Control-Allow-Origin": SITE_ORIGIN,
								"Access-Control-Allow-Credentials": "true",
							}
						: {}),
				},
			};
		}
		if (path === "/afmelden") {
			if (req.method !== "POST") return { ...message(405, tr("Method not allowed")), headers: { Allow: "POST" } };
			if (req.headers.origin !== ORIGIN) return message(403, tr("Afmelden geweigerd."));
			const session = await accounts.session(req, false);
			const cleared = [cookie(FLOW, "", 0), cookie(INVITE, "", 0)];
			if (session && !csrfValid(req, await readForm(req), { csrf: store.tag("management-csrf", session.token) }))
				return message(403, tr("Afmelden geweigerd."));
			return redirect("/login?logged-out=1", [...(await accounts.signOut(req)), ...cleared]);
		}
		return null;
	}
	async function administrator(req) {
		const value = await current(req);
		if (!value?.admin) {
			await audit("management.denied", value?.saved.sub);
			return { response: message(403, tr("Geen beheertoegang.")) };
		}
		return { value };
	}
	async function privileged(req, next = req.url) {
		const check = await administrator(req);
		if (check.response) return check;
		if (!isFresh(check.value.saved)) return { response: stepUp(next) };
		return check;
	}
	// Signed in but no access yet: show, or file, a request for one self-service role.
	async function roleRequest(req) {
		const value = await current(req);
		if (!value) return { anonymous: true };
		if (value.allowed) return { allowed: true };
		if (value.studentOnly) return { student: true };
		if (req.method !== "POST")
			return { pending: await store.roleRequest(value.saved.sub), rejected: await store.rejectedRequest(value.saved.sub) };
		const form = await readForm(req, 8192);
		if (!csrfValid(req, form, value.saved)) return { refused: true };
		if (new URL(req.url, ORIGIN).pathname === "/registreren/intrekken") {
			if ([...form.keys()].some((key) => key !== "csrf")) return { refused: true };
			await store.cancelRequest(value.saved.sub);
			await audit("role.withdrawn", value.saved.sub);
			return { cancelled: true };
		}
		const one = (name) => (form.getAll(name).length === 1 ? form.get(name).trim() : "");
		const values = {
			firstName: one("firstName"),
			lastName: one("lastName"),
			role: one("role"),
			organisation: one("organisation"),
			note: one("note"),
			consent: one("consent") === "1",
			editing: one("editing") === "1",
		};
		// The profile completes a registration: who they are and which role they ask for.
		const invalid = !SELF_SERVICE_ROLES.includes(values.role)
			? "role"
			: !values.firstName || !values.lastName || values.firstName.length > 60 || values.lastName.length > 80
				? "name"
				: values.role !== "breinhap.parent" && !values.organisation
					? "organisation"
					: values.organisation.length > 120 || values.note.length > 500
						? "name"
						: !values.consent
							? "consent"
							: null;
		if (invalid) return { invalid, values };
		if (!(await store.budget("request", 10, 3600, value.saved.sub)))
			return { busy: true };
		const result = await store.requestRole(value.saved.sub, values.role, {
			firstName: values.firstName,
			lastName: values.lastName,
			email: value.saved.email ?? "",
			organisation: values.organisation,
			note: values.note,
		}, { at: now(), version: TERMS_VERSION }, { update: one("editing") === "1" });
		if (result === "full") return { busy: true };
		if (result === "changed") return { invalid: "changed", values };
		if (result === "created")
			await audit("role.requested", value.saved.sub, values.role);
		return { pending: await store.roleRequest(value.saved.sub) };
	}
	async function acceptInvitation(req) {
		const value = await current(req);
		if (!value) return redirect(stepUpLink("/uitnodiging/bevestigen"));
		if (!isFresh(value.saved)) return stepUp("/uitnodiging/bevestigen");
		const token = readCookie(req, INVITE);
		const invitation = token ? await store.invitation(token) : null;
		if (!invitation?.data || invitation.data.subject !== value.saved.sub)
			return message(
				403,
				tr("Deze uitnodiging is niet voor dit account of is verlopen."),
			);
		const data = invitation.data;
		if (value.studentOnly) return message(403, tr("Een leerlingaccount kan geen beheertoegang krijgen."));
		const inviter = await store.membership(data.inviter);
		if (!inviter?.active || inviter.role !== "breinhap.admin" || inviter.version !== data.inviterVersion || !(await accounts.isActive(data.inviter)))
			return message(403, tr("Deze uitnodiging is ingetrokken."));
		if (req.method === "GET")
			return {
				status: 200,
				body: ui`<h1>Uitnodiging accepteren</h1><p>Je krijgt toegang tot de Breinhap-beheerwerkplek.</p><form method="post" action="/uitnodiging/bevestigen"><input type="hidden" name="csrf" value="${value.saved.csrf}"><button>Uitnodiging accepteren</button></form>`,
			};
		if (!csrfValid(req, await readForm(req), value.saved))
			return message(403, tr("Aanvraag geweigerd."));
		if (!(await store.accept(token, invitation, inviter, value.saved.sub)))
			return message(409, tr("De uitnodiging is al gebruikt of gewijzigd."));
		await audit("invitation.accepted", value.saved.sub, data.inviter);
		await store.indexMember(value.saved.sub, value.saved.email ? { email: value.saved.email } : {});
		return redirect("/", [cookie(INVITE, "", 0)]);
	}
	// ── breinhap#signup: Breinhap's own e-mail-code sign-in (accounts.mjs sends the code) ───────────────────

	/** POST /login or /register: send a code, then ask for it. */
	async function startEmail(req, url, register) {
		const lang = localeOf(req, url);
		if (req.headers.origin !== ORIGIN) return message(403, tr("Aanvraag geweigerd."));
		const form = await readForm(req);
		const email = (form.getAll("email").length === 1 ? form.get("email") : "").trim().toLowerCase().slice(0, 254);
		const stepUp = !register && form.getAll("stepUp").length === 1 && form.get("stepUp") === "1";
		const next = form.getAll("next").length === 1 ? safeNext(form.get("next")) : null;
		const page = (status, errorCode) => html(status, emailPage(lang, { register, email, errorCode, version, stepUp, next }));
		if (!EMAIL.test(email)) return page(400, "invalid_email");
		const requester = requesterOf(req);
		if (!(await store.budget("start", 30, 60, requester)) || !(await store.budget("start-global", 3000)) || !(await store.budget("start-email", 5, 900, email)))
			return page(429, "rate_limited");
		const sent = await accounts.startEmail(req, { email, locale: lang, register, clientIp: isIP(requester) ? requester : undefined });
		if (!sent.ok) return page(sent.error === "invalid_email" ? 400 : sent.error === "send_failed" || sent.error === "unavailable" ? 503 : 429, sent.error);
		const flow = random();
		if (!(await store.putFlow(flow, { kind: "email", email, register, stepUp, next, csrf: random(), expires: now() + 600_000 }))) return page(503, "unavailable");
		await audit("login.code_sent", "anonymous");
		return redirect("/login/code", [cookie(FLOW, flow, 600), ...sent.cookies]);
	}

	async function readEmailFlow(req) {
		const token = readCookie(req, FLOW);
		const flow = token ? await store.readFlow(token) : null;
		return flow?.kind === "email" && flow.expires > now() ? { token, flow } : null;
	}

	/** GET shows the code form; POST checks the code and starts a Breinhap session. */
	async function enterCode(req, url) {
		const lang = localeOf(req, url);
		const current = await readEmailFlow(req);
		if (!current) return redirect("/login?verlopen=1", [cookie(FLOW, "", 0)]);
		const { token, flow } = current;
		const page = (status, errorCode) =>
			html(status, codePage(lang, { masked: maskEmail(flow.email), csrf: flow.csrf, register: flow.register, errorCode, version }), status === 200 && url.searchParams.has("lang") ? { "Set-Cookie": langCookie(lang, req.headers.host) } : {});
		if (req.method === "GET" || req.method === "HEAD") return page(200, url.searchParams.get(tr("fout")) ?? "");
		if (req.method !== "POST") return { ...message(405, tr("Method not allowed")), headers: { Allow: "GET, POST" } };
		const form = await readForm(req);
		if (req.headers.origin !== ORIGIN || form.getAll("csrf").length !== 1 || form.get("csrf") !== flow.csrf) return message(403, tr("Aanvraag geweigerd."));
		const requester = requesterOf(req);
		if (!(await store.budget("verify", 5, 600, token))) {
			await store.takeFlow(token);
			return html(429, emailPage(lang, { errorCode: "rate_limited", version }), { "Set-Cookie": cookie(FLOW, "", 0) });
		}
		if (!(await store.budget("verify-ip", 30, 600, requester))) return page(429, "rate_limited");
		const code = (form.getAll("code").length === 1 ? form.get("code") : "").replace(/\s/g, "");
		if (!/^\d{6}$/.test(code)) return page(400, "invalid_code");
		const result = await accounts.verifyEmail(req, { code, clientIp: isIP(requester) ? requester : undefined });
		if (!result.ok) {
			if (result.error === "revoked") {
				await store.takeFlow(token);
				return html(403, emailPage(lang, { register: flow.register, email: flow.email, errorCode: result.error, version }), { "Set-Cookie": cookie(FLOW, "", 0) });
			}
			return page(result.error === "rate_limited" ? 429 : result.error === "unavailable" ? 503 : 400, result.error);
		}
		// the code is used up and the session exists: the form's own entry goes with it
		// (a failure here must not keep the new session's cookies from the browser: the old session is already gone)
		try {
			await store.takeFlow(token);
			await audit("login.code", result.sub);
		} catch (error) {
			console.error(`login.code cleanup failed (${error?.code ?? error?.name ?? "unknown"})`);
		}
		const destination = flow.next ? safeNext(flow.next) : readCookie(req, INVITE) ? "/uitnodiging/bevestigen" : "/";
		return redirect(destination, [...result.cookies, cookie(FLOW, "", 0), langCookie(lang, req.headers.host)]);
	}

	/** POST: send a new code to the same address. */
	async function resend(req, url) {
		const lang = localeOf(req, url);
		if (req.method !== "POST") return { ...message(405, tr("Method not allowed")), headers: { Allow: "POST" } };
		const current = await readEmailFlow(req);
		if (!current) return redirect("/login?verlopen=1", [cookie(FLOW, "", 0)]);
		const { token, flow } = current;
		const form = await readForm(req);
		if (req.headers.origin !== ORIGIN || form.getAll("csrf").length !== 1 || form.get("csrf") !== flow.csrf) return message(403, tr("Aanvraag geweigerd."));
		const requester = requesterOf(req);
		if (!(await store.budget("resend", 3, 900, token)) ||
			!(await store.budget("resend-email", 5, 3600, flow.email)) ||
			!(await store.budget("resend-ip", 10, 3600, requester)))
			return redirect("/login/code?fout=rate_limited");
		const sent = await accounts.startEmail(req, { email: flow.email, locale: lang, register: flow.register, clientIp: isIP(requester) ? requester : undefined });
		if (!sent.ok) return redirect(`/login/code?fout=${encodeURIComponent(sent.error)}`);
		return redirect("/login/code", [cookie(FLOW, token, Math.max(1, Math.floor((flow.expires - now()) / 1000))), ...sent.cookies]);
	}

	// The signed-in adult as this request resolved them: their account id and CURRENT membership role, for
	// the workspace directory (breinhap#25).
	async function principal(req) {
		const value = await current(req);
		if (!value?.allowed) return null;
		return { sub: value.saved.sub, role: value.membership.role, membershipVersion: String(value.membership.version ?? "") };
	}
	return {
		access,
		current,
		principal,
		handle,
		administrator,
		privileged,
		stepUpLink,
		acceptInvitation,
		roleRequest,
		store,
		requesterOf,
		audit,
		ready: () => store.ready(),
		readInvitation: (req) => readCookie(req, INVITE),
		// breinhap#135: the student sign-in on breinhap.com/p, with codes from the same accounts
		studentAuth: studentSignIn ? accounts.students : undefined,
		isStudent,
		stillActive: (sub) => accounts.isActive(sub),
		now,
		version,
	};
}
