import { dayEnd, dayStart } from "./dates.mjs";
import { myContentPage } from "./studio/content-page.mjs";
import { filterOf } from "./studio/parts.mjs";
import { audienceOf, targetsOf } from "./studio/audience.mjs";
import { tr, ui } from "./workspace-i18n.mjs";
import { reviewReadiness, validate } from "./content.mjs";
import { esc } from "./directory-pages.mjs";
import { ORIGIN, readForm } from "./identity.mjs";
import {
	ContentError,
	editorPage,
	errorsOf,
	fromForm,
	SUBJECTS,
	toValues,
} from "./library.mjs";
import { previewPage } from "./preview.mjs";
import { publicationPage, publicListingPage } from "./publishing-page.mjs";
import { assignmentCountsPage, assignmentsPage } from "./assignments-page.mjs";
import { learnerUrl, mintedPage, packAttemptPage, packEditorPage, packLinksPage, packResultsPage, packsListPage } from "./packs-page.mjs";
import { randomBytes } from "node:crypto";
import { PackAuthoring } from "./practice/authoring.mjs";
import { issueText, reviewPage, reviewQueuePage } from "./review.mjs";
import { assertSupported, studentPayload, SUPPORTED_SCHEMA_VERSIONS } from "./vendor/content-mission.mjs";

/**
 * Routes of the content library (breinhap#27), under /bibliotheek. Every request resolves the
 * signed-in adult again; the content store decides what they may see and change (#26), so a filter in
 * the URL can only narrow their own list. Returns `{ status, title, body, headers }` for the shell to
 * render, or null for a path it does not own.
 */

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** An editor form with every slot filled stays far under this. */
export const EDITOR_FORM_LIMIT = 400_000;

const redirect = (location) => ({ status: 303, headers: { Location: location }, body: "" });
const notice = (text, role = "status") =>
	ui`<div class="notice" role="${role}"><p>${text}</p></div>`;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

/** A day from a form as the first or last moment of that day in Belgium; "invalid" is refused by the store. */
const dayValue = (value, end) => (value ? (end ? dayEnd(value) : dayStart(value)) ?? "invalid" : null);

export async function handleLibrary(req, url, { identity, content, publishing, assignments, practice, extractions, drafts }) {
	const path = url.pathname;
	if (path !== "/bibliotheek" && !path.startsWith("/bibliotheek/")) return null;
	if (!["GET", "HEAD", "POST"].includes(req.method))
		return { status: 405, title: tr("Niet toegestaan"), body: tr("Deze actie bestaat hier niet."), headers: { Allow: "GET, POST" } };
	// a main navigation item: without the database it explains itself, like the placeholder it replaces
	if (!content)
		return {
			status: req.method === "POST" ? 503 : 200,
			title: tr("Bibliotheek"),
			body: tr("De bibliotheek is nog niet ingericht op deze server. Er is nog geen inhoudsbibliotheek beschikbaar."),
			active: "/bibliotheek",
		};
	// breinhap#33: publishing needs the content store's database and schema
	if (!publishing && (path === "/bibliotheek/publicaties" || path.startsWith("/bibliotheek/publicaties/")))
		return {
			status: req.method === "POST" ? 503 : 200,
			title: tr("Publicaties"),
			body: tr("Publicaties zijn nog niet ingericht op deze server."),
			active: "/bibliotheek",
		};
	// breinhap#34: assigning needs the directory (links) and the publications
	if (!assignments && (path === "/bibliotheek/toewijzen" || path.startsWith("/bibliotheek/toewijzen/")))
		return {
			status: req.method === "POST" ? 503 : 200,
			title: tr("Inhoud toewijzen"),
			body: tr("Toewijzen is nog niet ingericht op deze server."),
			active: "/bibliotheek",
		};
	// breinhap#80: practice packs need the practice tables; "packs" would otherwise match the object id
	if (!practice && (path === "/bibliotheek/packs" || path.startsWith("/bibliotheek/packs/")))
		return {
			status: req.method === "POST" ? 503 : 200,
			title: tr("Oefenpakketten"),
			body: tr("Oefenpakketten zijn nog niet ingericht op deze server."),
			active: "/bibliotheek",
		};
	const principal = await identity.principal(req);
	if (!principal) return { status: 403, title: tr("Geen toegang"), body: tr("Je hebt geen toegang tot de bibliotheek.") };
	const csrf = req.managementSession.csrf;
	const refused = { status: 403, title: tr("Geen toegang"), body: tr("Alleen ouders, begeleiders en leerkrachten maken leerobjecten. Beheerders beheren mensen en toegang.") };
	const reviewRefused = { status: 403, title: tr("Geen toegang"), body: tr("Alleen aangewezen nakijkers kunnen inhoud nakijken.") };
	const listingRefused = { status: 403, title: tr("Geen toegang"), body: tr("Alleen beheerders bepalen wat openbaar is op breinhap.com.") };
	const publishRefused = { status: 403, title: tr("Geen toegang"), body: tr("Alleen aangewezen uitgevers kunnen inhoud publiceren.") };
	const assignmentRefused = { status: 403, title: tr("Geen toegang"), body: tr("Alleen ouders, begeleiders en leerkrachten wijzen inhoud toe aan hun eigen leerlingen of groepen.") };
	const canPublish = await content.directory.can(principal, "content.publish");
	const canAssign = await content.directory.can(principal, "content.assign");

	let form;
	if (req.method === "POST") {
		form = await readForm(req, EDITOR_FORM_LIMIT);
		if (req.headers.origin !== ORIGIN || form.getAll("csrf").length !== 1 || form.get("csrf") !== csrf)
			return { status: 403, title: tr("Aanvraag geweigerd"), body: tr("Laad de pagina opnieuw en probeer nog eens. Wat je typte, is niet opgeslagen.") };
	}
	const guard = async (work, forbidden = refused) => {
		try {
			return await work();
		} catch (error) {
			if (error?.code === "forbidden") return forbidden;
			if (error?.code === "not_found")
				return { status: 404, title: tr("Niet gevonden"), body: ui`Dit leerobject bestaat niet of is niet van jou. <a href="/bibliotheek">Naar de bibliotheek</a>` };
			throw error;
		}
	};

	// the library
	if (path === "/bibliotheek") {
		if (req.method === "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" } };
		const filter = filterOf(url.searchParams);
		const { q, subject, grade } = filter;
		return guard(async () => {
			const asked = url.searchParams;
			const done = ID.test(asked.get("klaar") ?? "");
			const privateContent = audienceOf(principal.role)?.privateContent === true;
			const feedback = done
				? notice(
						privateContent
							? `${tr("De missie is bewaard.")} <a href="/geven/voor?eigen=${asked.get("klaar")}">${tr("Aan mijn kind geven")}</a>`
							: tr("De missie is bewaard. Laat ze nakijken als ze af is; daarna kan ze gepubliceerd en gegeven worden."),
					)
				: asked.get("bewaard") === "1"
					? notice(tr("Bewaard. Je kunt later verder."))
					: asked.get("weggegooid") === "1"
						? notice(tr("Weggegooid."))
						: asked.get("aangeboden") === "1"
							? notice(tr("De missie wordt nagekeken. Je ziet hier wanneer dat klaar is."))
							: asked.get("gearchiveerd") === "1"
								? notice(tr("Het leerobject is gearchiveerd."))
								: "";
			const author = await content.directory.can(principal, "content.author");
			const [objects, making, packs] = await Promise.all([
				content.list(principal, { ...(q ? { q } : {}), ...(subject ? { subject } : {}), ...(grade ? { grade: Number(grade) } : {}) }),
				author && drafts ? drafts.list(principal) : [],
				author && practice ? practice.list(principal, filter) : [],
			]);
			const canReview = await content.directory.can(principal, "content.review");
			const pending = canReview ? (await content.reviewQueue(principal)).length : 0;
			return { status: 200, title: tr("Mijn inhoud"), body: myContentPage({ objects, drafts: making, packs, filter, csrf, notice: feedback, canReview, canPublish, canAssign, privateContent, pending }), active: "/bibliotheek" };
		});
	}

	// breinhap#33: the publisher's page, before the object matcher takes "publicaties" for an id
	if (path === "/bibliotheek/publicaties") {
		if (req.method === "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" } };
		return guard(async () => {
			const rows = await publishing.candidates(principal);
			const published = /^[1-9]\d{0,5}$/.test(url.searchParams.get("gepubliceerd") ?? "") ? Number(url.searchParams.get("gepubliceerd")) : null;
			const restored = /^[1-9]\d{0,5}$/.test(url.searchParams.get("hersteld") ?? "") ? Number(url.searchParams.get("hersteld")) : null;
			const feedback = published
				? notice(tr`Revisie ${published} is gepubliceerd.`)
				: restored
					? notice(tr`Revisie ${restored} is opnieuw gepubliceerd.`)
					: url.searchParams.get("ingetrokken") === "1"
						? notice(tr("De publicatie is ingetrokken."))
						: "";
			return { status: 200, title: tr("Publicaties"), body: publicationPage(rows, { csrf, notice: feedback }), active: "/bibliotheek" };
		}, publishRefused);
	}
	// breinhap#35: the administrator decides what is public on breinhap.com
	if (path === "/bibliotheek/openbaar") {
		if (!publishing) return { status: 200, title: tr("Openbare missies"), body: tr("Publicaties zijn nog niet ingericht op deze server."), active: "/bibliotheek" };
		if (req.method === "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" } };
		return guard(async () => {
			const rows = await publishing.listingCandidates(principal);
			const state = url.searchParams.get("openbaar");
			const feedback =
				state === "1"
					? notice(tr("Het leerobject staat nu in de openbare catalogus op breinhap.com."))
					: state === "0"
						? notice(tr("Het leerobject staat niet meer in de openbare catalogus."))
						: "";
			return { status: 200, title: tr("Openbare missies"), body: publicListingPage(rows, { csrf, notice: feedback }), active: "/bibliotheek" };
		}, listingRefused);
	}
	const listingMatch = /^\/bibliotheek\/openbaar\/([a-z0-9-]{1,80})\/(toevoegen|verwijderen)$/.exec(path);
	if (listingMatch) {
		if (!publishing) return { status: 503, title: tr("Openbare missies"), body: tr("Publicaties zijn nog niet ingericht op deze server.") };
		if (req.method !== "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "POST" } };
		const [, listingObject, listingAction] = listingMatch;
		const back = ui`<p><a href="/bibliotheek/openbaar">${tr("Terug naar de openbare missies")}</a></p>`;
		if (!ID.test(listingObject)) return { status: 404, title: tr("Niet gevonden"), body: back };
		return guard(async () => {
			try {
				if (listingAction === "toevoegen") await publishing.list(principal, listingObject);
				else await publishing.unlist(principal, listingObject);
				return redirect(`/bibliotheek/openbaar?openbaar=${listingAction === "toevoegen" ? 1 : 0}`);
			} catch (error) {
				if (error?.code === "not_found")
					return { status: 404, title: tr("Niet gevonden"), body: ui`${tr("Dit leerobject bestaat niet.")}${back}` };
				if (error?.code === "not_published")
					return { status: 409, title: tr("Niet openbaar gemaakt"), body: ui`${tr("Alleen een leerobject met een actieve publicatie kan openbaar worden.")}${back}` };
				if (error?.code === "already_listed")
					return { status: 409, title: tr("Niet openbaar gemaakt"), body: ui`${tr("Dit leerobject staat al in de openbare catalogus.")}${back}` };
				if (error?.code === "not_listed")
					return { status: 409, title: tr("Niet gewijzigd"), body: ui`${tr("Dit leerobject staat niet in de openbare catalogus.")}${back}` };
				throw error;
			}
		}, listingRefused);
	}
	const publicationMatch = /^\/bibliotheek\/publicaties\/([a-z0-9-]{1,80})\/(publiceren|intrekken|herstellen)$/.exec(path);
	if (publicationMatch) {
		if (req.method !== "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "POST" } };
		const [, publicationObject, publicationAction] = publicationMatch;
		if (!ID.test(publicationObject)) return { status: 404, title: tr("Niet gevonden"), body: ui`<a href="/bibliotheek/publicaties">${tr("Terug naar de publicaties")}</a>` };
		return guard(async () => {
			const back = ui`<p><a href="/bibliotheek/publicaties">${tr("Terug naar de publicaties")}</a></p>`;
			try {
				if (publicationAction === "intrekken") {
					await publishing.withdraw(principal, publicationObject);
					return redirect("/bibliotheek/publicaties?ingetrokken=1");
				}
				const revision = Number(form.get("revision"));
				if (publicationAction === "publiceren") await publishing.publish(principal, publicationObject, revision);
				else await publishing.restore(principal, publicationObject, revision);
				return redirect(`/bibliotheek/publicaties?${publicationAction === "publiceren" ? "gepubliceerd" : "hersteld"}=${revision}`);
			} catch (error) {
				if (error?.code === "not_found")
					return { status: 404, title: tr("Niet gevonden"), body: ui`${tr("Dit leerobject of deze revisie bestaat niet.")}${back}` };
				if (error?.code === "not_approved")
					return { status: 409, title: tr("Niet gepubliceerd"), body: ui`${tr("Deze revisie is nog niet goedgekeurd.")}${back}` };
				if (error?.code === "self_approved")
					return { status: 409, title: tr("Niet gepubliceerd"), body: ui`${tr("Deze revisie is niet onafhankelijk nagekeken.")}${back}` };
				if (error?.code === "already_published")
					return { status: 409, title: tr("Niet gepubliceerd"), body: ui`${tr("Deze revisie is al gepubliceerd.")}${back}` };
				if (error?.code === "not_published")
					return { status: 409, title: tr("Niet ingetrokken"), body: ui`${tr("Er is nog geen actieve publicatie om in te trekken.")}${back}` };
				if (error?.code === "unsupported_version")
					return { status: 422, title: tr("Niet gepubliceerd"), body: ui`${tr("Deze inhoud gebruikt een schemaversie die publicatie niet ondersteunt.")}${back}` };
				if (error?.code === "not_ready")
					return {
						status: 409,
						title: tr("Niet gepubliceerd"),
						body: ui`${tr("Deze revisie is niet klaar om te publiceren:")}<ul>${(error.issues ?? []).map((issue) => ui`<li>${esc(issueText(issue))}</li>`).join("")}</ul>${back}`,
					};
				if (error?.code === "conflict")
					return { status: 409, title: tr("Niet gepubliceerd"), body: ui`${tr("De publicatie is intussen gewijzigd. Probeer opnieuw.")}${back}` };
				if (error?.code === "invalid")
					return { status: 422, title: tr("Niet gepubliceerd"), body: ui`${tr("Deze inhoud kan niet als pakket worden gepubliceerd.")}${back}` };
				throw error;
			}
		}, publishRefused);
	}

	// breinhap#32: the review queue and one submitted revision, before the object matcher takes "nakijken" for an id
	if (path === "/bibliotheek/nakijken") {
		if (req.method === "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" } };
		return guard(async () => {
			const rows = await content.reviewQueue(principal);
			const decided = url.searchParams.get("beoordeeld");
			const feedback = decided === "approved" ? notice(tr("Goedgekeurd.")) : decided === "changes_requested" ? notice(tr("Aanpassingen gevraagd.")) : "";
			return { status: 200, title: tr("Inhoud nakijken"), body: reviewQueuePage(rows, { notice: feedback }), active: "/bibliotheek" };
		}, reviewRefused);
	}
	const reviewMatch = /^\/bibliotheek\/nakijken\/([a-z0-9-]{1,80})\/([1-9]\d{0,5})$/.exec(path);
	if (reviewMatch) {
		const [, reviewId, askedRevision] = reviewMatch;
		if (!ID.test(reviewId)) return { status: 404, title: tr("Niet gevonden"), body: ui`<a href="/bibliotheek/nakijken">Naar de wachtrij</a>` };
		const revision = Number(askedRevision);
		const gone = { status: 404, title: tr("Niet gevonden"), body: ui`${tr("Deze revisie wacht niet (meer) op nakijken.")} <a href="/bibliotheek/nakijken">Naar de wachtrij</a>` };
		if (req.method === "GET" || req.method === "HEAD")
			return guard(async () => {
				try {
					const review = await content.reviewRevision(principal, reviewId, revision);
					return { status: 200, title: tr`Revisie ${revision} ter nakijking`, body: reviewPage(review, { csrf }), active: "/bibliotheek" };
				} catch (error) {
					if (error?.code === "not_found") return gone;
					throw error;
				}
			}, reviewRefused);
		return guard(async () => {
			const decision = form.get("decision");
			const comment = form.get("comment") ?? "";
			try {
				await content.review(principal, reviewId, revision, decision, comment);
				return redirect(`/bibliotheek/nakijken?beoordeeld=${decision}`);
			} catch (error) {
				const back = ui`<p><a href="/bibliotheek/nakijken/${esc(reviewId)}/${revision}">${tr("Terug naar de revisie")}</a></p>`;
				if (error?.code === "not_found") return gone;
				if (error?.code === "self_review")
					return { status: 409, title: tr("Niet nagekeken"), body: ui`${tr("Je kunt je eigen inhoud niet nakijken.")}${back}` };
				if (error?.code === "already_reviewed")
					return { status: 409, title: tr("Niet nagekeken"), body: ui`${tr("Deze revisie is al nagekeken.")}${back}` };
				if (error?.code === "comment_required")
					return { status: 422, title: tr("Niet nagekeken"), body: ui`${tr("Geef bij aanpassingen een opmerking voor de auteur.")}${back}` };
				if (error?.code === "invalid")
					return { status: 422, title: tr("Niet nagekeken"), body: ui`${tr("Kies goedkeuren of aanpassingen vragen.")}${back}` };
				if (error?.code === "not_ready")
					return { status: 409, title: tr("Niet nagekeken"), body: ui`${tr("De inhoud is nog niet klaar voor goedkeuring.")}<ul>${(error.issues ?? []).map((issue) => ui`<li>${esc(issueText(issue))}</li>`).join("")}</ul>${back}` };
				throw error;
			}
		}, reviewRefused);
	}

	// breinhap#34: assign active publications to the adult's linked learners and groups, before the
	// object matcher takes "toewijzen" for an id
	const assignmentBack = ui`<p><a href="/bibliotheek/toewijzen">${tr("Terug naar toewijzen")}</a></p>`;
	const assignmentProblem = (error) => {
		if (error?.code === "forbidden") return assignmentRefused;
		if (error?.code === "not_found")
			return {
				status: 404,
				title: tr("Niet gevonden"),
				body: ui`${tr("Deze publicatie, leerling of groep bestaat niet of is niet van jou.")}${assignmentBack}`,
			};
		if (error?.code === "exists")
			return {
				status: 409,
				title: tr("Al toegewezen"),
				body: ui`${tr("Deze publicatie is al aan dit doel toegewezen.")}${assignmentBack}`,
			};
		if (error?.code === "stale")
			return {
				status: 409,
				title: tr("Intussen gewijzigd"),
				body: ui`${tr("De toewijzing is intussen gewijzigd. Probeer opnieuw.")}${assignmentBack}`,
			};
		if (error?.code === "invalid")
			return {
				status: 422,
				title: tr("Niet toegewezen"),
				body: ui`${tr("Controleer de publicatie, het doel en de datums. Een periode duurt hoogstens één jaar.")}${assignmentBack}`,
			};
		if (error?.code === "unavailable")
			return {
				status: 503,
				title: tr("Tijdelijk niet beschikbaar"),
				body: ui`${tr("De toewijzing kan nu niet worden gecontroleerd. Probeer later opnieuw.")}${assignmentBack}`,
			};
		throw error;
	};
	const assignmentGuard = async (work) => {
		try {
			return await work();
		} catch (error) {
			return assignmentProblem(error);
		}
	};
	if (path === "/bibliotheek/toewijzen") {
		if (req.method === "POST")
			return assignmentGuard(async () => {
				const audience = (form.get("audience") ?? "").split(":");
				const audienceKind = audience[0];
				const audienceId = audience.slice(1).join(":");
				await assignments.assign(principal, {
					publicationId: form.get("publicationId") ?? "",
					audienceKind,
					audienceId,
					notBefore: dayValue(form.get("notBefore"), false),
					availableUntil: dayValue(form.get("availableUntil"), true),
				});
				return redirect("/bibliotheek/toewijzen?toegewezen=1");
			});
		if (req.method !== "GET" && req.method !== "HEAD")
			return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET, POST" } };
		return assignmentGuard(async () => {
			// breinhap#137: an administrator assigns nothing and sees counts only, never names
			if (!canAssign && (await content.directory.can(principal, "learners.read_all")))
				return {
					status: 200,
					title: tr("Voortgang van toewijzingen"),
					body: assignmentCountsPage(await assignments.statusCounts(principal)),
				};
			const [publications, targets, list] = await Promise.all([
				assignments.publications(principal),
				audienceOf(principal.role) ? targetsOf(principal, content.directory) : [],
				assignments.listWithStatus(principal),
			]);
			const feedback = url.searchParams.get("toegewezen")
				? notice(tr("De inhoud is toegewezen."))
				: url.searchParams.get("gewijzigd")
					? notice(tr("De periode is gewijzigd."))
					: url.searchParams.get("ingetrokken")
						? notice(tr("De toewijzing is ingetrokken."))
						: "";
			return {
				status: 200,
				title: tr("Inhoud toewijzen"),
				body: assignmentsPage({ publications, targets, assignments: list, csrf, notice: feedback, canPublish }),
				active: "/bibliotheek",
			};
		});
	}
	const assignmentMatch = /^\/bibliotheek\/toewijzen\/([0-9a-fA-F-]{36})(?:\/(intrekken))?$/.exec(path);
	if (assignmentMatch) {
		if (req.method !== "POST")
			return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "POST" } };
		const [, assignmentId, assignmentAction] = assignmentMatch;
		return assignmentGuard(async () => {
			if (assignmentAction === "intrekken") {
				await assignments.revoke(principal, assignmentId);
				return redirect("/bibliotheek/toewijzen?ingetrokken=1");
			}
			const expectedVersion = Number(form.get("expectedVersion"));
			await assignments.update(principal, assignmentId, expectedVersion, {
				notBefore: dayValue(form.get("notBefore"), false),
				availableUntil: dayValue(form.get("availableUntil"), true),
			});
			return redirect("/bibliotheek/toewijzen?gewijzigd=1");
		});
	}

	if (path === "/bibliotheek/packs" || path.startsWith("/bibliotheek/packs/"))
		return handlePacks(req, url, { principal, practice, csrf, form, refused });

	// a new learning object
	if (path === "/bibliotheek/nieuw") {
		if (req.method !== "POST")
			return guard(async () => {
				if (!(await content.directory.can(principal, "content.author"))) return refused;
				return { status: 200, title: tr("Nieuw leerobject"), body: editorPage({ values: { grade: "3" }, csrf }) };
			});
		const parsed = fromForm(form);
		// breinhap#31: a draft made from extracted text keeps a link to that extraction
		const extraction = UUID.test(form.get("uittreksel") ?? "") && extractions ? form.get("uittreksel") : null;
		delete parsed.values.uittreksel;
		const hidden = extraction ? { uittreksel: extraction } : {};
		return guard(async () => {
			try {
				const { id } = await content.create(principal, parsed.object, parsed.sources);
				if (extraction) await extractions.linkDraft(principal, extraction, id).catch(() => {});
				return redirect(`/bibliotheek/${id}?opgeslagen=1`);
			} catch (error) {
				if (!(error instanceof ContentError) || error.code === "forbidden" || error.code === "not_found") throw error;
				return { status: 422, title: tr("Nieuw leerobject"), body: editorPage({ values: parsed.values, errors: errorsOf(error, parsed.paths), csrf, hidden }) };
			}
		});
	}

	const match = /^\/bibliotheek\/([a-z0-9-]{1,80})(?:\/(vastleggen|dupliceren|archiveren|voorbeeld|aanbieden|laten-nakijken))?$/.exec(path);
	if (!match || !ID.test(match[1])) return { status: 404, title: tr("Niet gevonden"), body: ui`<a href="/bibliotheek">Naar de bibliotheek</a>` };
	const [, id, action] = match;
	// breinhap#28: the preview only reads; its state lives in the URL
	if (action === "voorbeeld") {
		if (req.method === "POST") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" } };
		return guard(() => preview(content, principal, id, url));
	}
	if (action && req.method !== "POST")
		return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "POST" } };

	if (!action && req.method !== "POST")
		return guard(async () => {
			const draft = await content.get(principal, id);
			const saved = url.searchParams.get("opgeslagen");
			const revised = url.searchParams.get("vastgelegd");
			const offered = url.searchParams.get("aangeboden");
			return {
				status: 200,
				title: draft.content.title,
				body: editorPage({
					values: toValues(draft.content, draft.sources),
					csrf,
					id,
					version: draft.version,
					revisions: draft.revisions,
					publications: draft.publications,
					canPublish,
					draftChanged: draft.draftChanged,
					notice: saved ? notice(tr`Opgeslagen (versie ${draft.version}).`) : revised ? notice(tr`Revisie ${Number(revised)} vastgelegd.`) : offered ? notice(tr`Revisie ${Number(offered)} ter nakijking aangeboden.`) : "",
				}),
			};
		});

	const version = Number(form.get("expectedVersion"));
	if (!action) {
		const parsed = fromForm(form, id);
		return guard(async () => {
			try {
				await content.update(principal, id, version, parsed.object, parsed.sources);
				return redirect(`/bibliotheek/${id}?opgeslagen=1`);
			} catch (error) {
				if (!(error instanceof ContentError) || error.code === "forbidden" || error.code === "not_found") throw error;
				const current = await content.get(principal, id);
				if (error.code === "stale")
					// never overwrite silently: show what they typed, and let a second Save be the explicit choice
					return {
						status: 409,
						title: current.content.title,
						body: editorPage({
							values: parsed.values,
							csrf,
							id,
							version: current.version,
							revisions: current.revisions,
							publications: current.publications,
							canPublish,
							notice: notice(
								ui`Iemand anders (of een ander tabblad) heeft dit leerobject intussen opgeslagen (nu versie ${current.version}). <strong>Je wijzigingen zijn niet opgeslagen</strong>; ze staan hieronder nog. <a href="/bibliotheek/${id}" target="_blank" rel="noopener">Open de nieuwste versie</a> in een nieuw tabblad om te vergelijken. Klik daarna op Opslaan om jouw versie over de nieuwste te bewaren.`,
								"alert",
							),
						}),
					};
				return {
					status: 422,
					title: current.content.title,
					body: editorPage({ values: parsed.values, errors: errorsOf(error, parsed.paths), csrf, id, version, revisions: current.revisions, publications: current.publications, canPublish }),
				};
			}
		});
	}

	if (action === "vastleggen")
		return guard(async () => {
			try {
				const { revision } = await content.snapshot(principal, id, version);
				return redirect(`/bibliotheek/${id}?vastgelegd=${revision}`);
			} catch (error) {
				if (error?.code !== "stale" && error?.code !== "invalid") throw error;
				return {
					status: 409,
					title: tr("Niet vastgelegd"),
					body: ui`${error.code === "stale" ? tr("Het leerobject is intussen gewijzigd. Open het opnieuw en leg dan een revisie vast.") : tr("Het concept is niet geldig; sla het eerst correct op.")} <a href="/bibliotheek/${id}">Terug</a>`,
				};
			}
		});
	if (action === "aanbieden" || action === "laten-nakijken")
		return guard(async () => {
			const oneStep = action === "laten-nakijken";
			let revision = Number(form.get("revision"));
			const back = ui`<p><a href="/bibliotheek/${esc(id)}">${tr("Terug naar het leerobject")}</a></p>`;
			try {
				if (oneStep) {
					// breinhap#156: freeze what is saved now (unless that is done already) and offer it, in one step
					const draft = await content.get(principal, id);
					const issues = reviewReadiness(draft.content, draft.sources);
					if (issues.length) throw Object.assign(new ContentError("not_ready"), { issues });
					const latest = draft.revisions[0];
					revision = latest && !draft.draftChanged && !latest.decision ? latest.revision : (await content.snapshot(principal, id, draft.version)).revision;
				}
				await content.submit(principal, id, revision);
				return redirect(oneStep ? "/bibliotheek?aangeboden=1" : `/bibliotheek/${id}?aangeboden=${revision}`);
			} catch (error) {
				const problem = (text, issues = []) => ({
					status: error?.code === "not_found" ? 404 : 409,
					title: tr("Niet ingediend"),
					body: ui`${text}${issues.length ? ui`<ul>${issues.map((issue) => ui`<li>${esc(issueText(issue))}</li>`).join("")}</ul>` : ""}${back}`,
				});
				if (error?.code === "not_found") throw error;
				if (error?.code === "stale_draft")
					return problem(tr("Je concept heeft wijzigingen die nog niet in een revisie staan. Leg eerst een nieuwe revisie vast."));
				if (error?.code === "not_latest")
					return problem(tr("Deze revisie is niet de nieuwste. Leg eerst een nieuwe revisie vast."));
				if (error?.code === "already_submitted") return problem(tr("Deze revisie is al ingediend."));
				if (error?.code === "already_reviewed") return problem(tr("Deze revisie is al nagekeken."));
				if (error?.code === "not_ready")
					return problem(tr("Deze revisie is nog niet klaar om na te kijken:"), error.issues ?? []);
				if (error?.code === "stale") return problem(tr("Het leerobject is intussen gewijzigd. Probeer opnieuw."));
				if (error?.code === "invalid")
					return problem(tr("Kies een bestaande revisie."));
				throw error;
			}
		});
	if (action === "dupliceren")
		return guard(async () => {
			const newId = (form.get("newId") ?? "").trim();
			try {
				await content.duplicate(principal, id, newId);
				return redirect(`/bibliotheek/${newId}?opgeslagen=1`);
			} catch (error) {
				if (!(error instanceof ContentError) || error.code === "not_found" || error.code === "forbidden") throw error;
				return {
					status: 409,
					title: tr("Niet gedupliceerd"),
					body: ui`${error.code === "exists" ? tr("Die code bestaat al.") : error.code === "mission_exists" ? tr("De missiecodes van de kopie bestaan al; kies een andere code.") : tr("Gebruik voor de code alleen kleine letters, cijfers en streepjes.")} <a href="/bibliotheek/${id}">Terug</a>`,
				};
			}
		});
	return guard(async () => {
		await content.archive(principal, id);
		return redirect("/bibliotheek?gearchiveerd=1");
	});
}

/**
 * breinhap#28: the preview of the owner's draft, or of one of its revisions (`?revisie=N`). It reads
 * through the same owner-scoped store as the editor, renders only the student payload, and writes
 * nothing anywhere.
 */
async function preview(content, principal, id, url) {
	const asked = url.searchParams.get("revisie");
	const back = `/bibliotheek/${id}`;
	let stored;
	let label;
	if (asked !== null) {
		if (!/^[1-9]\d{0,5}$/.test(asked)) return { status: 404, title: tr("Niet gevonden"), body: ui`Deze revisie bestaat niet. <a href="${back}">Terug</a>` };
		stored = (await content.revision(principal, id, Number(asked))).content;
		label = `revisie ${Number(asked)}`;
	} else {
		const draft = await content.get(principal, id);
		stored = draft.content;
		label = tr`het concept (versie ${draft.version})`;
	}
	try {
		assertSupported(stored);
	} catch {
		return {
			status: 422,
			title: tr("Voorbeeld niet mogelijk"),
			body: ui`Deze inhoud gebruikt een schemaversie die deze preview niet kent (deze preview kent versie ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}). Ze toont niets wat ze niet begrijpt. <a href="${back}">Terug naar het leerobject</a>`,
		};
	}
	let object;
	try {
		({ object } = validate(stored, []));
	} catch (error) {
		if (!(error instanceof ContentError)) throw error;
		return {
			status: 422,
			title: tr("Voorbeeld niet mogelijk"),
			body: ui`Dit concept is nog niet geldig, dus een leerling kan het zo niet krijgen. Sla het eerst correct op in de editor. <a href="${back}">Terug naar het leerobject</a>`,
		};
	}
	const payload = studentPayload(object);
	return {
		status: 200,
		title: tr`Voorbeeld: ${payload.title}`,
		body: previewPage(payload, url.searchParams, { base: `${back}/voorbeeld`, back, label }),
		headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
	};
}

// ── breinhap#80: practice packs, under /bibliotheek/packs ─────────────────────────────────────────
const PACK_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const formValues = (form) => {
	const values = {};
	for (const key of new Set(form.keys())) {
		const all = form.getAll(key);
		values[key] = key === "vraag" ? all : all[0];
	}
	return values;
};

async function handlePacks(req, url, { principal, practice, csrf, form, refused }) {
	const notFound = { status: 404, title: tr("Niet gevonden"), body: ui`Dit oefenpakket bestaat niet of is niet van jou. <a href="/bibliotheek/packs">Naar je oefenpakketten</a>` };
	const wrong = (allow) => ({ status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: allow } });
	const problem = (error) => {
		if (error?.code === "forbidden") return refused;
		if (error?.code === "not_found") return notFound;
		if (error?.code === "limit")
			return { status: 422, title: tr("Te veel oefenpakketten"), body: ui`Je hebt het maximum van 100 oefenpakketten bereikt. Archiveer er eerst een. <a href="/bibliotheek/packs">Terug</a>` };
		if (error?.code === "exists")
			return { status: 409, title: tr("Er is al een link"), body: ui`Dit pakket heeft al een actieve link. Gebruik “Nieuwe link maken” bij die link als je een nieuwe wilt. <a href="${linksBase}">Naar de links</a>` };
		if (error?.code === "gone")
			return { status: 409, title: tr("Niet meer beschikbaar"), body: ui`Je toegang of een bron van dit pakket is niet meer geldig (ingetrokken, vervangen of niet meer gepubliceerd). Er is niets gedeeld. <a href="${linksBase}">Terug</a>` };
		if (error?.code === "stale")
			return { status: 409, title: tr("Verouderd"), body: ui`Het pakket is intussen gewijzigd. Open het opnieuw en probeer nog eens. <a href="${linksBase}">Terug</a>` };
		if (error?.code === "invalid")
			return { status: 422, title: tr("Ongeldig"), body: ui`Deze aanvraag klopt niet (bijvoorbeeld de geldigheid of de startdatum). <a href="${linksBase}">Terug</a>` };
		if (error?.code === "unavailable" || error?.code === "unsupported_version")
			return { status: 422, title: tr("Voorbeeld niet mogelijk"), body: ui`Een bron van dit pakket is niet meer beschikbaar of gebruikt een onbekende schemaversie. Kies de missies opnieuw. <a href="/bibliotheek/packs">Terug</a>` };
		throw error;
	};
	const guard = async (work) => {
		try {
			return await work();
		} catch (error) {
			return problem(error);
		}
	};
	const path = url.pathname.replace(/\/+$/, "");
	const linksBase = `${path.split("/").slice(0, 4).join("/")}/links`;
	const page = async (title, built) => ({ status: built.status ?? 200, title, body: built.body, active: "/bibliotheek", headers: built.headers });
	const editor = async (extra) => {
		const sources = await practice.sources(principal);
		return packEditorPage({ csrf, sources, ...extra });
	};

	if (path === "/bibliotheek/packs") {
		if (req.method === "POST") return wrong("GET");
		return guard(async () => {
			const q = url.searchParams.get("q")?.trim().slice(0, 100) ?? "";
			const subject = SUBJECTS.some(([v]) => v === url.searchParams.get("vak")) ? url.searchParams.get("vak") : "";
			const grade = /^[1-6]$/.test(url.searchParams.get("jaar") ?? "") ? url.searchParams.get("jaar") : "";
			const rows = await practice.list(principal, { q, subject, grade });
			const archived = url.searchParams.get("gearchiveerd") ? notice(tr("Het oefenpakket is gearchiveerd.")) : "";
			return page(tr("Oefenpakketten"), { body: packsListPage(rows, { q, subject, grade, notice: archived, csrf }) });
		});
	}

	if (path === "/bibliotheek/packs/nieuw") {
		if (req.method === "POST")
			return guard(async () => {
				const values = formValues(form);
				const composed = await practice.compose(principal, values);
				if (composed.errors)
					return { status: 422, title: tr("Nieuw oefenpakket"), active: "/bibliotheek", body: await editor({ values, errors: composed.errors }) };
				const { id } = await practice.create(principal, composed.draft);
				return redirect(`/bibliotheek/packs/${id}?opgeslagen=1`);
			});
		return guard(async () => {
			return page(tr("Nieuw oefenpakket"), { body: await editor({ values: { jaar: "3", taal: "nl", modus: "practice", verloopDagen: "7" } }) });
		});
	}

	const match = /^\/bibliotheek\/packs\/([^/]+)(?:\/(dupliceren|archiveren|voorbeeld|vastleggen|links|links\/nieuw|links\/[^/]+\/(?:intrekken|roteren)|resultaten|resultaten\/verwijderen|resultaten\/[^/]+|resultaten\/[^/]+\/verwijderen))?$/.exec(path);
	if (!match || !PACK_ID.test(match[1])) return notFound;
	const [, id, action] = match;

	// breinhap#83: the owner's results. Read lists and one attempt; deletion is a confirmed POST.
	if (action === "resultaten" || action?.startsWith("resultaten/")) {
		const parts = action.split("/");
		const deleting = parts[1] === "verwijderen" || parts[2] === "verwijderen";
		if (deleting) {
			if (req.method !== "POST") return wrong("POST");
			return guard(async () => {
				if (form.get("bevestig") !== "1") return { status: 422, title: tr("Bevestig het verwijderen"), active: "/bibliotheek", body: ui`Vink aan dat je wilt verwijderen. Er is niets verwijderd. <a href="/bibliotheek/packs/${id}/resultaten">Terug</a>` };
				const done = await practice.deleteResults(principal, id, parts[2] === "verwijderen" ? parts[1] : undefined);
				return redirect(`/bibliotheek/packs/${id}/resultaten?verwijderd=${done.deleted}`);
			});
		}
		if (req.method === "POST") return wrong("GET");
		return guard(async () => {
			if (parts[1]) {
				const attempt = await practice.attempt(principal, id, parts[1]);
				return { status: 200, title: tr("Poging"), active: "/bibliotheek", body: packAttemptPage({ id, attempt, csrf }), headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" } };
			}
			const linkId = PACK_ID.test(url.searchParams.get("link") ?? "") ? url.searchParams.get("link") : undefined;
			const [results, links] = await Promise.all([practice.results(principal, id, { linkId }), practice.links(principal, id).catch(() => [])]);
			const deleted = url.searchParams.get("verwijderd");
			return {
				status: 200,
				title: tr("Resultaten"),
				active: "/bibliotheek",
				body: packResultsPage({ id, links, filter: linkId, results, csrf, notice: deleted !== null ? notice(tr`Verwijderd: ${Number(deleted) || 0}.`) : "" }),
				headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" },
			};
		});
	}

	// breinhap#81: sharing. Freeze a version, then mint, rotate or revoke its single link.
	if (action === "vastleggen" || action === "links" || action?.startsWith("links/")) {
		if (action === "links") {
			if (req.method === "POST") return wrong("GET");
			return guard(async () => {
				const pack = await practice.get(principal, id);
				const [versions, links, readiness] = await Promise.all([practice.versions(principal, id), practice.links(principal, id), practice.readiness(principal, pack.draft)]);
				const feedback = url.searchParams.get("vastgelegd")
					? notice(tr`Versie ${Number(url.searchParams.get("vastgelegd"))} is vastgelegd.`)
					: url.searchParams.get("ingetrokken")
						? notice(tr("De link is ingetrokken."))
						: "";
				return {
					status: 200,
					title: tr`Delen: ${pack.draft.title}`,
					active: "/bibliotheek",
					body: packLinksPage({ id, pack, versions, links, readiness, csrf, nonce: randomBytes(16).toString("base64url"), notice: feedback }),
					headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
				};
			});
		}
		if (req.method !== "POST") return wrong("POST");
		return guard(async () => {
			if (action === "vastleggen") {
				const { version } = await practice.freeze(principal, id, Number(form.get("expectedVersion")));
				return redirect(`/bibliotheek/packs/${id}/links?vastgelegd=${version}`);
			}
			const parts = action.split("/");
			if (parts[1] === "nieuw" || parts[2] === "roteren") {
				const nonce = String(form.get("nonce") ?? "");
				if (!nonce || nonce.length > 200) throw Object.assign(new Error("invalid"), { code: "invalid" });
				const days = form.get("expiryDays");
				const from = form.get("notBefore");
				const options = { nonce };
				if (days) options.expiryDays = Number(days);
				if (from) {
					const date = dayStart(from);
					if (!date) throw Object.assign(new Error("invalid"), { code: "invalid" });
					if (date > new Date()) options.notBefore = date;
				}
				const minted = parts[2] === "roteren"
					? await practice.rotate(principal, id, parts[1], options)
					: await practice.mint(principal, id, Number(form.get("version")), options);
				// shown once, in this response only: never in a redirect, URL, flash or log
				const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", "X-Robots-Tag": "noindex" };
				if (!minted.token)
					return { status: 200, title: tr("Link al gemaakt"), active: "/bibliotheek", headers, body: ui`<div class="notice" role="note"><p>Deze aanvraag was al verwerkt. Om veiligheidsredenen is de link niet terug te halen. Maak een nieuwe link als je hem kwijt bent. <a href="${linksBase}">Naar de links</a></p></div>` };
				return { status: 200, title: tr("Link gemaakt"), active: "/bibliotheek", headers, body: mintedPage({ id, url: learnerUrl(minted.token), expiresAt: minted.expiresAt }) };
			}
			await practice.revoke(principal, id, parts[1]);
			return redirect(`/bibliotheek/packs/${id}/links?ingetrokken=1`);
		});
	}

	if (action === "voorbeeld") {
		if (req.method === "POST") return wrong("GET");
		return guard(async () => {
			const { draft, payload } = await practice.previewObject(principal, id);
			void draft;
			const base = `/bibliotheek/packs/${id}/voorbeeld`;
			return {
				status: 200,
				title: tr`Voorbeeld: ${payload.title}`,
				body: previewPage(payload, url.searchParams, { base, back: `/bibliotheek/packs/${id}`, label: tr("het oefenpakket"), backText: tr("Terug naar het oefenpakket") }),
				active: "/bibliotheek",
				headers: { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" },
			};
		});
	}
	if (action && req.method !== "POST") return wrong("POST");

	if (action === "dupliceren")
		return guard(async () => {
			const copy = await practice.duplicate(principal, id);
			return redirect(`/bibliotheek/packs/${copy.id}?gedupliceerd=1`);
		});
	if (action === "archiveren")
		return guard(async () => {
			await practice.archive(principal, id);
			return redirect("/bibliotheek/packs?gearchiveerd=1");
		});

	if (req.method === "POST")
		return guard(async () => {
			const values = formValues(form);
			const expected = Number(values.expectedVersion);
			const current = await practice.get(principal, id);
			const redisplay = async (status, message) => ({
				status,
				title: current.draft.title,
				active: "/bibliotheek",
				body: await editor({ values, errors: message.errors ?? {}, notice: message.notice ?? "", id, version: current.version, readiness: await practice.readiness(principal, current.draft) }),
			});
			const composed = await practice.compose(principal, values);
			if (composed.errors) return redisplay(422, { errors: composed.errors });
			try {
				await practice.update(principal, id, Number.isSafeInteger(expected) ? expected : -1, composed.draft);
			} catch (error) {
				if (error?.code !== "stale") throw error;
				// never overwrite silently: keep what they typed and let a second Save be the explicit choice
				return redisplay(409, {
					notice: notice(
						ui`Iemand anders (of een ander tabblad) heeft dit oefenpakket intussen opgeslagen (nu versie ${current.version}). <strong>Je wijzigingen zijn niet opgeslagen</strong>; ze staan hieronder nog. <a href="/bibliotheek/packs/${id}" target="_blank" rel="noopener">Open de nieuwste versie</a> om te vergelijken. Klik daarna op Opslaan om jouw versie over de nieuwste te bewaren.`,
						"alert",
					),
				});
			}
			return redirect(`/bibliotheek/packs/${id}?opgeslagen=1`);
		});

	return guard(async () => {
		const current = await practice.get(principal, id);
		const saved = url.searchParams.get("opgeslagen")
			? notice(tr`Opgeslagen (versie ${current.version}).`)
			: url.searchParams.get("gedupliceerd")
				? notice(tr("Dit is een kopie. Er zijn geen links, pogingen of publicaties meegekomen."))
				: "";
		const readiness = await practice.readiness(principal, current.draft);
		return page(current.draft.title, {
			body: await editor({ values: PackAuthoring.values(current.draft), notice: saved, id, version: current.version, readiness }),
		});
	});
}
