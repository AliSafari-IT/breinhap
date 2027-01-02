import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PracticeError } from "./practice/model.mjs";
import { languageOf } from "./learner/messages.mjs";
import { bootstrapPage, donePage, messagePage, resultPage, runPage, startPage } from "./learner/pages.mjs";
import { t } from "./learner/messages.mjs";
import { CATALOGUE, catalogueFilters, cataloguePage, objectPage, runStep } from "./learner/public-missions.mjs";
import { loadNarration, narrationClip } from "./learner/narration.mjs";
import { clear, cookie, label, readCookie, readForm } from "./learner/http.mjs";
import { isStudentPath } from "./learner/student.mjs";

/**
 * The isolated public learner handler (breinhap#82). The edge sends breinhap.com/p/* here; nothing
 * else on that Host is served. It is dispatched before any identity or session code and shares no
 * cookie with the management site: its cookies are `__Secure-` prefixed, host-only for breinhap.com
 * and scoped to /p. It never reads the management cookie, renders no management navigation, and
 * puts no token, answer, score or pack content in a URL.
 *
 * Allowlist (exact Host, exact method, exact path, anything else fails closed with 404/405):
 *   GET/HEAD /p/  /p/start  /p/run  /p/done  /p/assets/{learner.css,theme.css,bootstrap.js,demo-banner.css,demo-banner.js}
 *   POST     /p/resolve  /p/start  /p/answer  /p/submit  /p/finish
 *
 * breinhap#35 adds the public mission catalogue, which needs no link, cookie or stored attempt:
 *   GET/HEAD /p/missies (filters vak, jaar)  /p/missies/{object id}
 *   POST     /p/missies/{object id}  (one step of a run; the state travels in the form)
 *
 * breinhap#135 and breinhap#156 add the student pages, served by learner/student.mjs (its own session cookie):
 *   GET/HEAD /p/aanmelden (the code from an adult)  /p/mijn  /p/mijn/gegevens  /p/mijn/gegevens/download
 *   POST     /p/aanmelden  /p/afmelden  /p/mijn/gegevens/wissen
 *
 * breinhap#136 adds the assigned homework on those same student pages:
 *   GET/HEAD /p/mijn/{assignment}  one assignment, one Start per mission
 *   POST     /p/mijn/{assignment}  one step of a run (the state travels in the form, as on /p/missies)
 *
 * breinhap#138 adds the navbar probe of the breinhap.com website, same-origin once the edge routes /p here:
 *   GET/HEAD /p/session  { active, initials }, never more
 *
 * breinhap#35 also serves the public catalogue as JSON, for the Android app's download:
 *   GET/HEAD /p/missies.json  every listed object, clean, for the app to store and play offline
 */
export const PUBLIC_HOST = "breinhap.com";
export const PUBLIC_ORIGIN = `https://${PUBLIC_HOST}`;
const FLOW = "__Secure-bh-flow";
const ATTEMPT = "__Secure-bh-attempt";
const CATALOGUE_JSON = "/p/missies.json";
const PAGE_KEY = /^(?:m:\d{1,2}:\d{1,3}|a:\d{1,2})$/;

const assetFiles = new Map(
	await Promise.all(
		[
			["/p/assets/learner.css", "./learner/learner.css", "text/css"],
			["/p/assets/theme.css", "../../site/src/theme.css", "text/css"],
			["/p/assets/demo-banner.css", "../../site/src/demo-banner.css", "text/css"],
			["/p/assets/demo-banner.js", "../../site/src/demo-banner.js", "text/javascript"],
			["/p/assets/bootstrap.js", "./learner/bootstrap.js", "text/javascript"],
			["/p/assets/narration.js", "./learner/narration.js", "text/javascript"],
		].map(async ([path, file, type]) => {
			const body = await readFile(new URL(file, import.meta.url));
			return [path, { body, type: `${type}; charset=utf-8`, etag: `"${createHash("sha256").update(body).digest("base64url")}"` }];
		}),
	),
);

const HEADERS = {
	"Cache-Control": "no-store",
	"Content-Security-Policy":
		"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; connect-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
	"X-Content-Type-Options": "nosniff",
	"X-Frame-Options": "DENY",
	// not "no-referrer": a browser then sends `Origin: null` on same-origin form posts, which the Origin check must refuse.
	// same-origin sends nothing cross-site, and the only same-origin referrer is a /p path that never holds a secret.
	"Referrer-Policy": "same-origin",
	"X-Robots-Tag": "noindex, nofollow",
	"Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

/** Converts the service's typed failures into the generic learner answers (no title or count leaks). */
function failure(error) {
	if (error instanceof PracticeError) {
		if (["not_found"].includes(error.code)) return { status: 404, title: "notFoundTitle", text: "notFoundText" };
		if (["gone", "exhausted"].includes(error.code)) return { status: 410, title: "goneTitle", text: "goneText" };
		if (["stale", "conflict"].includes(error.code)) return { status: 409, title: "staleTitle", text: "staleText", link: true };
		if (["invalid", "unfinished"].includes(error.code)) return { status: 400, title: "staleTitle", text: "staleText", link: true };
		return { status: 503, title: "errorTitle", text: "errorText" };
	}
	return { status: 503, title: "errorTitle", text: "errorText" };
}

/**
 * `budget(kind, limit, seconds, who)` is the shared Redis counter (fixed window, self-expiring), so a
 * burst only waits for the window to pass: there is no permanent lockout, and a guessing flood against
 * one code cannot lock the real learner out of anything but that single code's resolve for a minute.
 * `requesterOf(req)` is the trusted-proxy client address. Without a budget the player does not run.
 */
// recorded read-aloud clips (prototype); null when apps/management/narration is not installed
const installedNarration = await loadNarration();

export function createLearnerHandler({ learner, catalog, student, budget, narration = installedNarration, requesterOf = (req) => req.socket?.remoteAddress ?? "direct" }) {
	return async function handleLearner(req, res) {
		let lang = languageOf(req.headers["accept-language"]);
		const send = (status, body, type = "text/html; charset=utf-8", extra = {}) => {
			res.writeHead(status, { "Content-Type": type, ...HEADERS, ...extra });
			res.end(req.method === "HEAD" ? undefined : body);
		};
		const redirect = (location, cookies = []) =>
			send(303, "", "text/plain; charset=utf-8", { Location: location, ...(cookies.length ? { "Set-Cookie": cookies } : {}) });
		const message = (error, cookies = []) => {
			const f = failure(error);
			return send(f.status, messagePage(lang, f.title, f.text, { link: f.link ? `<p><a href="/p/run">${t(lang, "continue")}</a></p>` : "" }), "text/html; charset=utf-8", cookies.length ? { "Set-Cookie": cookies } : {});
		};
		const tooMany = () => send(429, messagePage(lang, "tooManyTitle", "tooManyText"), "text/html; charset=utf-8", { "Retry-After": "60" });
		const method = req.method;
		let url;
		try {
			url = new URL(req.url, PUBLIC_ORIGIN);
		} catch {
			return send(404, "Not found", "text/plain; charset=utf-8");
		}
		const path = url.pathname;
		if (req.headers.host !== PUBLIC_HOST || url.origin !== PUBLIC_ORIGIN || !req.url.startsWith("/"))
			return send(421, "Misdirected request", "text/plain; charset=utf-8");

		const asset = assetFiles.get(path);
		if (asset) {
			if (method !== "GET" && method !== "HEAD") return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "GET, HEAD" });
			return send(200, asset.body, asset.type, { ETag: asset.etag, "Cache-Control": "public, max-age=300" });
		}
		if (path.startsWith("/p/audio/")) {
			if (method !== "GET" && method !== "HEAD") return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "GET, HEAD" });
			const clip = await narrationClip(narration, path);
			if (!clip) return send(404, "Not found", "text/plain; charset=utf-8");
			// named by the hash of the text it speaks, so a clip never changes under its URL
			return send(200, clip, "audio/mpeg", { "Cache-Control": "public, max-age=31536000, immutable" });
		}
		// The Android app's download of the same public catalogue: every listed object as clean JSON.
		// No query, no cookie, no identifier; the app stores it on the device and plays it offline.
		if (path === CATALOGUE_JSON) {
			if (!catalog) return send(404, "Not found", "text/plain; charset=utf-8");
			if (method !== "GET" && method !== "HEAD") return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "GET, HEAD" });
			const json = (status, value) => send(status, JSON.stringify(value), "application/json; charset=utf-8");
			if (url.search) return json(400, { error: "no_query" });
			try {
				if (!budget) return json(503, { error: "unavailable" });
				const who = label(requesterOf(req));
				for (const [kind, limit, seconds, key] of [["missions", 240, 60, who], ["missions-all", 6000, 60, "all"]])
					if (!(await budget(`learner-${kind}`, limit, seconds, key))) return send(429, JSON.stringify({ error: "too_many" }), "application/json; charset=utf-8", { "Retry-After": "60" });
				return json(200, { schemaVersion: 1, objects: await catalog.publicObjects() });
			} catch {
				return json(503, { error: "unavailable" });
			}
		}
		// breinhap#35: the public catalogue. Stateless, cookie-free, and absent without a catalogue.
		const catalogueMatch = path === CATALOGUE || path === `${CATALOGUE}/` ? [path] : /^\/p\/missies\/([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(path);
		if (catalogueMatch) {
			if (!catalog) return send(404, "Not found", "text/plain; charset=utf-8");
			const objectId = catalogueMatch[1];
			const isGet = method === "GET" || method === "HEAD";
			if (!isGet && !(objectId && method === "POST"))
				return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: objectId ? "GET, HEAD, POST" : "GET, HEAD" });
			const who = label(requesterOf(req));
			const gone = () => send(404, messagePage(lang, "missionGoneTitle", "missionGoneText", { link: `<p><a href="${CATALOGUE}">${t(lang, "backToCatalogue")}</a></p>` }));
			try {
				if (!budget) return send(503, messagePage(lang, "errorTitle", "errorText"));
				for (const [kind, limit, seconds, key] of [["missions", 240, 60, who], ["missions-all", 6000, 60, "all"]])
					if (!(await budget(`learner-${kind}`, limit, seconds, key))) return tooMany();
				if (!objectId) {
					const filters = catalogueFilters(url.searchParams);
					// only the two known filters survive; anything else is dropped, never echoed back
					const canonical = new URLSearchParams();
					if (filters.subject) canonical.set("vak", filters.subject);
					if (filters.grade) canonical.set("jaar", String(filters.grade));
					const query = canonical.toString();
					if (path !== CATALOGUE || url.search !== (query ? `?${query}` : ""))
						return redirect(`${CATALOGUE}${query ? `?${query}` : ""}`);
					return send(200, cataloguePage(lang, await catalog.publicCatalog(filters), filters));
				}
				if (url.search) return redirect(path);
				let object;
				try {
					object = await catalog.publicObject(objectId);
				} catch (error) {
					if (error?.code === "not_found") return gone();
					throw error;
				}
				if (isGet) return send(200, objectPage(lang, object));
				if (req.headers.origin !== PUBLIC_ORIGIN) return send(403, "Forbidden", "text/plain; charset=utf-8");
				const form = await readForm(req);
				if (!form) return send(400, "Bad request", "text/plain; charset=utf-8");
				const page = runStep(lang, object, form, narration);
				return page ? send(200, page) : gone();
			} catch {
				return send(503, messagePage(lang, "errorTitle", "errorText"));
			}
		}
		// the student pages; absent until they are switched on, and without the directory.
		// breinhap#136 plays assigned missions through them, with the same recorded voices.
		if (student && isStudentPath(path)) return student({ req, url, path, lang, send, redirect, narration });
		if (!learner) return send(404, "Not found", "text/plain; charset=utf-8");

		const GETS = new Set(["/p", "/p/", "/p/start", "/p/run", "/p/done"]);
		const POSTS = new Set(["/p/resolve", "/p/start", "/p/answer", "/p/submit", "/p/finish"]);
		if (!GETS.has(path) && !POSTS.has(path)) return send(404, "Not found", "text/plain; charset=utf-8");
		const isGet = method === "GET" || method === "HEAD";
		if (isGet && !GETS.has(path)) return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "POST" });
		if (method === "POST" && !POSTS.has(path)) return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "GET, HEAD" });
		if (!isGet && method !== "POST") return send(405, "Method not allowed", "text/plain; charset=utf-8", { Allow: "GET, HEAD, POST" });

		// fixed windows, per client / per code / per attempt / global; a refusal is a plain 429
		const limited = async (rules) => {
			for (const [kind, limit, seconds, who] of rules) if (!(await budget(`learner-${kind}`, limit, seconds, who))) return true;
			return false;
		};
		const who = label(requesterOf(req));
		try {
			if (!budget) return send(503, messagePage(lang, "errorTitle", "errorText"));
			if (isGet) {
				if (url.search && path !== "/p/run") return redirect(path);
				if (path === "/p" || path === "/p/") {
					if (await limited([["boot", 30, 60, who], ["boot-all", 600, 60, "all"]])) return tooMany();
					const boot = await learner.bootstrap();
					return send(200, bootstrapPage(lang, boot.csrf), "text/html; charset=utf-8", { "Set-Cookie": cookie(FLOW, boot.seed, 300) });
				}
				if (path === "/p/start") {
					const seed = readCookie(req, FLOW);
					if (!seed) return redirect("/p/");
					const info = await learner.flowInfo(seed);
					lang = info.language;
					if (info.state === "consumed") return redirect("/p/run");
					return send(200, startPage(info));
				}
				const credential = readCookie(req, ATTEMPT);
				if (!credential) return redirect("/p/");
				if (await limited([["read", 240, 60, label(credential)], ["read-ip", 600, 60, who]])) return tooMany();
				if (path === "/p/run") {
					const page = url.searchParams.get("pagina") ?? undefined;
					if (page !== undefined && !PAGE_KEY.test(page)) return redirect("/p/run");
					const run = await learner.read(credential, page);
					lang = run.language;
					if (run.state !== "active") return redirect("/p/done");
					return send(200, runPage(run, randomBytes(32).toString("base64url"), { error: url.searchParams.get("fout") ? t(lang, "unfinished") : "" }));
				}
				// /p/done
				const run = await learner.read(credential);
				lang = run.language;
				if (run.state === "active") return redirect("/p/run");
				const review = await learner.review(credential);
				return send(200, resultPage(review, run.csrf, randomBytes(32).toString("base64url")));
			}

			// every POST: the exact public Origin and a bounded, duplicate-free form
			if (req.headers.origin !== PUBLIC_ORIGIN) return send(403, "Forbidden", "text/plain; charset=utf-8");
			const form = await readForm(req);
			if (!form) return send(400, "Bad request", "text/plain; charset=utf-8");
			if (path === "/p/resolve") {
				const seed = readCookie(req, FLOW);
				if (!seed) return redirect("/p/");
				if (await limited([["resolve", 20, 60, who], ["resolve-code", 30, 60, label(form.token ?? "")], ["resolve-all", 1200, 60, "all"]])) return tooMany();
				try {
					await learner.resolve(seed, { token: form.token ?? "", csrf: form.csrf ?? "" });
				} catch (error) {
					// a malformed code is exactly as unknown as a wrong one
					if (error instanceof PracticeError && error.code === "invalid") throw new PracticeError("not_found");
					throw error;
				}
				return redirect("/p/start");
			}
			if (path === "/p/start") {
				const seed = readCookie(req, FLOW);
				if (!seed) return redirect("/p/");
				if (await limited([["start", 20, 60, who], ["start-all", 600, 60, "all"]])) return tooMany();
				const started = await learner.start(seed, { csrf: form.csrf ?? "", startNonce: form.startNonce ?? "" });
				return redirect("/p/run", [cookie(ATTEMPT, started.credential, 86400)]);
			}
			const credential = readCookie(req, ATTEMPT);
			if (!credential) return redirect("/p/");
			if (await limited([["write", 120, 60, label(credential)], ["write-ip", 240, 60, who], ["write-all", 3000, 60, "all"]])) return tooMany();
			if (path === "/p/finish") {
				await learner.finish(credential, { csrf: form.csrf ?? "", nonce: form.nonce ?? "" });
				return send(200, donePage(lang), "text/html; charset=utf-8", { "Set-Cookie": [clear(ATTEMPT), clear(FLOW)] });
			}
			const expectedVersion = Number(form.expectedVersion);
			if (path === "/p/submit") {
				await learner.submit(credential, { csrf: form.csrf ?? "", expectedVersion, nonce: form.nonce ?? "" });
				return redirect("/p/done");
			}
			// /p/answer: an answer or a plain "continue"
			if (!PAGE_KEY.test(form.pageKey ?? "")) return message(new PracticeError("invalid"));
			const input = { csrf: form.csrf ?? "", expectedVersion, nonce: form.nonce ?? "", pageKey: form.pageKey, kind: form.kind };
			if (form.kind === "answer") {
				if (form.chosen !== undefined) {
					if (!/^[0-3]$/.test(form.chosen)) return redirect("/p/run?fout=1");
					input.answer = { kind: "choice", chosen: Number(form.chosen) };
				} else {
					const placed = [];
					for (let i = 0; i < 6 && form[`plaats${i}`] !== undefined; i++) placed.push(form[`plaats${i}`]);
					if (!placed.length || placed.some((p) => p === "")) return redirect("/p/run?fout=1");
					input.answer = { kind: "order", placed, checked: form.checked === "1" };
				}
			}
			try {
				await learner.save(credential, input);
			} catch (error) {
				if (error instanceof PracticeError && ["invalid", "unfinished"].includes(error.code)) return redirect("/p/run?fout=1");
				throw error;
			}
			return redirect("/p/run");
		} catch (error) {
			return message(error);
		}
	};
}
