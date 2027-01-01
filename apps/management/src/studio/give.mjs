import { dayEnd, dayOf, dayStart } from "../dates.mjs";
import { esc, YEAR } from "../directory-pages.mjs";
import { previewPage } from "../preview.mjs";
import { tr, ui } from "../workspace-i18n.mjs";
import { targetKey, targetsOf } from "./audience.mjs";
import { address, contentFilter, contentStatus, field, filterOf, link, nextStep, periodFields, periodText, status, stepList, subjectName, targetPicker } from "./parts.mjs";

/**
 * Giving a mission in three steps (breinhap#156): which, for whom and until when, then look at it as the child
 * will and confirm. Until the last step nothing is written: the choices travel in the address, and every id in
 * it is checked again by the assignment store.
 *
 * `publicatie` is a reviewed publication; `eigen` is the adult's own mission, for an audience that may give one
 * privately. Then the last step says that nobody reviewed it and asks to confirm that it was read.
 */

const KEYS = ["publicatie", "eigen", "voor", "vanaf", "tot"];
const steps = (current, state) =>
	stepList(
		[
			["kiezen", tr("Kiezen"), address("/geven", { voor: state.voor })],
			["voor", tr("Voor wie en wanneer")],
			["nakijken", tr("Nakijken en geven")],
		].map(([key, label, href]) => [key, label, key === "voor" && current === "nakijken" ? address("/geven/voor", state) : href]),
		current,
	);
const stateOf = (params) => Object.fromEntries(KEYS.map((key) => [key, params.get(key)?.slice(0, 80) ?? ""]));

const size = (row) => `${row.missions === 1 ? tr("1 missie") : tr("{0} missies", row.missions)} · ${tr("{0} minuten", row.minutes)}`;

/** One own mission that can go straight to the adult's own child. */
const ownCard = (row, state, given) =>
	`<li class="studio-card"><h3>${esc(row.title)}</h3><p class="muted">${subjectName(row.subject)} · ${YEAR(row.grade)}</p>${given.has(row.id) ? `<p>${status({ label: tr("Al gegeven"), tone: "ok" })}</p>` : ""}<p>${link(address("/geven/voor", { ...state, publicatie: "", eigen: row.id }), `${given.has(row.id) ? tr("Opnieuw geven na een wijziging") : tr("Kies deze missie")}<span class="visually-hidden">: ${esc(row.title)}</span>`, given.has(row.id) ? "" : "action")}</p></li>`;

function choosePage({ audience, publications, mine, state, filter, given, csrf }) {
	const matches = (row) =>
		(!filter.q || row.title.toLowerCase().includes(filter.q.toLowerCase())) &&
		(!filter.subject || row.subject === filter.subject) &&
		(!filter.grade || String(row.grade) === filter.grade);
	const shown = publications.filter(matches);
	const list = shown.length
		? `<ul class="studio-cards">${shown
				.map((row) => `<li class="studio-card"><h3>${esc(row.title)}</h3><p class="muted">${subjectName(row.subject)} · ${YEAR(row.grade)} · ${size(row)}${row.own ? ` · ${tr("van jou")}` : ""}</p>${
						given.has(row.publicationId)
							? `<p>${status({ label: tr("Al gegeven"), tone: "ok" })}</p>`
							: `<p>${link(address("/geven/voor", { ...state, eigen: "", publicatie: row.publicationId }), `${tr("Kies deze missie")}<span class="visually-hidden">: ${esc(row.title)}</span>`, "action")}</p>`
					}</li>`)
				.join("")}</ul>`
		: publications.length
			? `<p>${tr("Geen missies gevonden met deze keuze.")} ${link(address("/geven", { voor: state.voor, jaar: "alle" }), tr("Toon alle missies"))}</p>`
			: `<p>${tr("Er zijn nog geen gepubliceerde missies. Zodra Breinhap er een publiceert, kun je ze hier kiezen.")}</p>`;
	const own = mine.filter((row) => row.publicationState !== "active").slice(0, audience.privateContent ? 50 : 10);
	return `${steps("kiezen", state)}<h2>${tr("Kant-en-klare missies")}</h2><p>${tr("Deze missies zijn nagekeken en gepubliceerd.")}</p>${contentFilter("/geven", filter, { voor: state.voor })}${list}
<h2>${tr("Mijn eigen missies")}</h2>${
		own.length && audience.privateContent
			? `<p>${tr("Deze missies zijn niet nagekeken door Breinhap. Je kunt ze alleen aan je eigen kind geven.")}</p><ul class="studio-cards">${own.map((row) => ownCard(row, state, given)).join("")}</ul>`
			: own.length
			? `<p>${tr("Een eigen missie kun je geven zodra ze nagekeken en gepubliceerd is.")}</p><ul class="requests">${own
					.map((row) => {
						const where = contentStatus(row);
						return `<li><p>${esc(row.title)}: ${status(where)}</p><p>${nextStep(where, csrf)}</p></li>`;
					})
					.join("")}</ul>`
			: `<p>${audience.privateContent ? tr("Je hebt nog geen eigen missies.") : tr("Je hebt geen eigen missies die nog op een volgende stap wachten.")}</p>`
	}<p>${link("/maken", tr("Maak een nieuwe missie"))}</p>`;
}

function whomPage({ audience, publication, targets, state, error = "" }) {
	const chosen = `<section class="card"><p><strong>${esc(publication.title)}</strong><br>${subjectName(publication.subject)} · ${YEAR(publication.grade)}${publication.hash ? `<br>${tr("Je eigen missie, niet nagekeken door Breinhap")}` : ""}</p><p>${link(address("/geven", { voor: state.voor }), tr("Andere missie kiezen"))}</p></section>`;
	if (!targets.length)
		return `${steps("voor", state)}${chosen}<h2>${audience.words.emptyTitle}</h2><p>${audience.words.emptyText}</p>${audience.addsLearners ? `<p>${link("/kinderen/nieuw", tr("Kind toevoegen"), "action")}</p>` : ""}`;
	return `${steps("voor", state)}${error}${chosen}${ui`<form method="get" action="/geven/nakijken">${publication.hash ? field("eigen", publication.objectId) : field("publicatie", publication.publicationId)}${targetPicker(targets, state.voor, { legend: audience.words.whom })}<fieldset><legend>${tr("Wanneer?")}</legend>${periodFields({ from: state.vanaf || dayOf(new Date()), until: state.tot, fromName: "vanaf", untilName: "tot" })}<p class="muted">${tr("Laat “Tot en met” leeg als er geen einddatum is.")}</p></fieldset><button>${tr("Verder")}</button></form>`}`;
}

function checkPage({ audience, publication, target, state, params, csrf, error = "", confirmed = false }) {
	const back = address("/geven/voor", state);
	const window = { notBefore: dayStart(state.vanaf), availableUntil: dayEnd(state.tot) };
	// an own mission: the trial carries the version it started with, so a change made meanwhile is noticed
	const trial = new URLSearchParams(params);
	if (publication.hash) trial.set("versie", publication.hash);
	const preview = previewPage(publication.object, trial, {
		base: "/geven/nakijken",
		keys: [...KEYS, "versie"],
		anchor: "voorbeeld",
		banner: `<p class="muted">${tr("Je kunt ze hier uitproberen. Er wordt niets bewaard.")}</p>`,
	});
	const own = publication.hash
		? `${field("versie", publication.hash)}<p>${tr("Niemand van Breinhap keek deze missie na. Alleen {0} krijgt ze, met de vermelding “Gemaakt door je ouder, niet nagekeken door Breinhap”.", esc(target.name))}</p>${error ? `<p class="error" role="alert">${error}</p>` : ""}<label class="option"><input type="checkbox" name="gelezen" value="1" required${confirmed ? " checked" : ""}> ${tr("Ik heb de hele missie gelezen, ook de vragen, de antwoorden en de uitleg.")}</label>`
		: "";
	return `${steps("nakijken", state)}<section class="card"><dl class="summary"><div><dt>${tr("Missie")}</dt><dd>${esc(publication.title)}</dd></div><div><dt>${tr("Voor")}</dt><dd>${esc(target.name)}</dd></div><div><dt>${tr("Periode")}</dt><dd>${periodText(window)}</dd></div></dl><form method="post" action="/geven">${field("csrf", csrf)}${KEYS.map((key) => field(key, state[key])).join("")}${own}<button>${tr("Missie geven")}</button></form><p>${link(back, tr("Iets wijzigen"))}</p></section><h2 id="voorbeeld">${audience.words.seen}</h2>${preview}`;
}

const STALE = () => tr("De missie is intussen gewijzigd. Lees ze hieronder opnieuw voor je ze geeft.");
const TITLE = () => tr("Missie geven");

export async function handleGive(req, url, { principal, audience, form, csrf, directory, assignments, content }) {
	const problem = (status, text) => ({ status, title: TITLE(), body: `<p>${text}</p><p>${link("/geven", tr("Opnieuw kiezen"))}</p>` });
	const missing = () => problem(404, tr("Deze missie is niet (meer) beschikbaar."));
	try {
		const state = stateOf(form ?? url.searchParams);
		const targets = await targetsOf(principal, directory);
		const target = targets.find((t) => t.key === state.voor);
		if (form) {
			if (url.pathname !== "/geven") return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" } };
			const key = targetKey(state.voor);
			if (!key) return problem(404, tr("Deze leerling of groep is niet aan jou gekoppeld."));
			const window = {
				notBefore: state.vanaf ? dayStart(state.vanaf) ?? "invalid" : null,
				availableUntil: state.tot ? dayEnd(state.tot) ?? "invalid" : null,
			};
			if (state.eigen) {
				if (state.publicatie || key.kind !== "learner") return missing();
				try {
					await assignments.assignPrivate(principal, { objectId: state.eigen, learnerId: key.id, hash: form.get("versie")?.slice(0, 64) ?? "", confirmed: form.get("gelezen") === "1", ...window });
				} catch (error) {
					const text = {
						unconfirmed: tr("Vink aan dat je de hele missie gelezen hebt."),
						stale: STALE(),
					}[error?.code];
					if (!text || !target) throw error;
					const publication = await assignments.privateMission(principal, state.eigen);
					return { status: error.code === "stale" ? 409 : 422, title: TITLE(), body: checkPage({ audience, publication, target, state, params: new URLSearchParams(Object.entries(state)), csrf, error: text }) };
				}
			} else await assignments.assign(principal, { publicationId: state.publicatie, audienceKind: key.kind, audienceId: key.id, ...window });
			return { status: 303, headers: { Location: "/?gegeven=1" }, body: "" };
		}
		if (url.pathname === "/geven") {
			const filter = filterOf(url.searchParams, target?.year ?? "");
			const [publications, mine, rows] = await Promise.all([
				assignments.publications(principal),
				content.list(principal),
				target ? assignments.list(principal) : [],
			]);
			const given = new Set(rows.filter((row) => !row.revokedAt && (row.learnerId ?? row.groupId) === target?.id).map((row) => (row.private ? row.objectId : row.publicationId)));
			const forWhom = target ? `<p>${tr("Voor: {0}", esc(target.name))}</p>` : "";
			return { status: 200, title: TITLE(), body: forWhom + choosePage({ audience, publications, mine, state, filter, given, csrf }) };
		}
		if (state.eigen && state.publicatie) return missing();
		// the store decides who may give their own mission; nobody else gets past this line
		const publication = state.eigen ? await assignments.privateMission(principal, state.eigen) : await assignments.publication(principal, state.publicatie);
		if (url.pathname === "/geven/voor") return { status: 200, title: TITLE(), body: whomPage({ audience, publication, targets, state }) };
		if (url.pathname !== "/geven/nakijken") return { status: 404, title: tr("Niet gevonden"), body: link("/geven", tr("Missie geven")) };
		const from = state.vanaf ? dayStart(state.vanaf) : null;
		const until = state.tot ? dayEnd(state.tot) : null;
		const wrong = !target
			? tr("Kies eerst voor wie de missie is.")
			: (state.vanaf && !from) || (state.tot && !until) || (until && until <= (from ?? new Date()))
				? tr("De laatste dag moet op of na de eerste dag liggen.")
				: "";
		if (wrong) return { status: 422, title: TITLE(), body: whomPage({ audience, publication, targets, state, error: `<p class="error" role="alert">${wrong}</p>` }) };
		// changed in another tab while trying it out: start over, without the old answers
		const read = url.searchParams.get("versie");
		if (publication.hash && read && read !== publication.hash)
			return { status: 409, title: TITLE(), body: checkPage({ audience, publication, target, state, params: new URLSearchParams(Object.entries(state)), csrf, error: STALE() }) };
		return { status: 200, title: TITLE(), body: checkPage({ audience, publication, target, state, params: url.searchParams, csrf }) };
	} catch (error) {
		switch (error?.code) {
			case "not_found": return missing();
			case "forbidden": if (url.searchParams.has("eigen") || form?.get("eigen")) return missing(); throw error;
			case "exists": return problem(409, tr("Deze missie is al gegeven aan deze leerling of groep, door jou of door een andere volwassene. Ze staat dus al klaar."));
			case "invalid": return problem(422, tr("Controleer de datums. Een periode duurt hoogstens één jaar."));
			case "unavailable": return problem(503, tr("Dat lukt nu even niet. Probeer later opnieuw."));
			default: throw error;
		}
	}
}
