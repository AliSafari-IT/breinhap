import { showDay } from "../dates.mjs";
import { esc, YEAR } from "../directory-pages.mjs";
import { SUBJECTS } from "../library.mjs";
import { tr, ui } from "../workspace-i18n.mjs";

/** The shared building blocks of the studio (breinhap#156): plain markup, no JavaScript, one look everywhere. */

const SUBJECT_NAME = Object.fromEntries(SUBJECTS);
export const subjectName = (subject) => esc(tr(SUBJECT_NAME[subject] ?? subject));
export const field = (name, value) => `<input type="hidden" name="${name}" value="${esc(value ?? "")}">`;
export const notice = (text, role = "status") => `<div class="notice" role="${role}"><p>${text}</p></div>`;
export const link = (href, text, className = "") => `<a${className ? ` class="${className}"` : ""} href="${esc(href)}">${text}</a>`;
export const address = (path, params) => {
	const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value));
	return query.size ? `${path}?${query}` : path;
};

/** A plain status word with its tone. */
export const status = ({ label, tone }) => `<span class="state ${tone}">${esc(label)}</span>`;

/** Where somebody is in a short series of steps. `href` makes a step a link. */
export function stepList(steps, current) {
	const at = steps.findIndex(([key]) => key === current);
	return `<ol class="steps" aria-label="${tr("Stap {0} van {1}", at + 1, steps.length)}">${steps
		.map(([key, label, href]) => `<li${key === current ? ' aria-current="step"' : ""}>${href && key !== current ? link(href, label) : label}</li>`)
		.join("")}</ol>`;
}

/** A learner or group to choose: one radio per target. */
export function targetPicker(targets, chosen, { name = "voor", legend }) {
	const only = targets.length === 1 ? targets[0].key : null;
	return `<fieldset class="choices"><legend>${legend}</legend>${targets
		.map((t) => `<label><input type="radio" name="${name}" value="${esc(t.key)}" required${t.key === (chosen || only) ? " checked" : ""}> ${esc(t.name)} <small>${t.kind === "group" ? tr("{0} leerling(en)", t.size) : YEAR(t.year)}</small></label>`)
		.join("")}</fieldset>`;
}

/** The same targets as one select, for the page with all given missions. */
export function targetSelect(targets, { name = "audience" } = {}) {
	const group = (kind, label) => {
		const options = targets.filter((t) => t.kind === kind);
		return options.length
			? `<optgroup label="${label}">${options
					.map((t) => `<option value="${esc(t.key)}">${esc(t.name)}${kind === "learner" ? ` (${tr("jaar {0}", t.year)})` : ""}</option>`)
					.join("")}</optgroup>`
			: "";
	};
	return `<select name="${name}" required>${group("learner", tr("Leerlingen"))}${group("group", tr("Groepen"))}</select>`;
}

/** First and last day, in Belgian days. */
export const periodFields = ({ from = "", until = "", fromName = "notBefore", untilName = "availableUntil" } = {}) =>
	`<label>${tr("Vanaf")} <input type="date" name="${fromName}" value="${esc(from)}"></label><label>${tr("Tot en met")} <input type="date" name="${untilName}" value="${esc(until)}"></label>`;

/** "vanaf 3/01/2027 tot en met 10/01/2027" */
export const periodText = ({ notBefore, availableUntil }) =>
	[
		notBefore ? tr("vanaf {0}", showDay(notBefore)) : "",
		availableUntil ? tr("tot en met {0}", showDay(availableUntil)) : tr("zonder einddatum"),
	].filter(Boolean).join(" ");

/** Search in a list of content. `keep` are fields that travel along. */
export const contentFilter = (action, { q = "", subject = "", grade = "" }, keep = {}) =>
	ui`<form method="get" action="${action}" class="filters" role="search">${Object.entries(keep).map(([name, value]) => (value ? field(name, value) : "")).join("")}<label>${tr("Zoeken in titels")} <input name="q" value="${esc(q)}" maxlength="100"></label><label>${tr("Vak")} <select name="vak"><option value="">${tr("Alle vakken")}</option>${SUBJECTS.map(([v, label]) => `<option value="${v}"${subject === v ? " selected" : ""}>${tr(label)}</option>`).join("")}</select></label><label>${tr("Jaar")} <select name="jaar"><option value="alle">${tr("Alle jaren")}</option>${[1, 2, 3, 4, 5, 6].map((y) => `<option value="${y}"${String(grade) === String(y) ? " selected" : ""}>${YEAR(y)}</option>`).join("")}</select></label><button class="secondary">${tr("Filteren")}</button></form>`;

/** The filter of an address. `grade` falls back to `year` until somebody chooses "all years". */
export function filterOf(params, year = "") {
	const subject = params.get("vak");
	const grade = params.get("jaar");
	return {
		q: params.get("q")?.trim().slice(0, 100) ?? "",
		subject: SUBJECTS.some(([v]) => v === subject) ? subject : "",
		grade: /^[1-6]$/.test(grade ?? "") ? grade : grade === null ? String(year) : "",
	};
}

// ── how a learner is doing on a mission: the state and its day, nothing else ─────────────────────

export function progressStatus({ state, startedOn, finishedOn }) {
	if (state === "finished") return { label: tr("klaar op {0}", showDay(finishedOn)), tone: "ok" };
	if (state === "started") return { label: tr("bezig sinds {0}", showDay(startedOn)), tone: "pending" };
	return { label: tr("niet begonnen"), tone: "draft" };
}

export const doneCount = (learners) =>
	learners.length
		? tr("{0} van {1} klaar", learners.filter((l) => l.state === "finished").length, learners.length)
		: tr("Geen leerlingen");

export const learnerProgress = (learners) =>
	`<ul>${learners.map((l) => `<li>${esc(l.displayName)}: ${status(progressStatus(l))}</li>`).join("")}</ul>`;

/** Whether an assignment can still be opened, and why not. */
export function assignmentState(state) {
	switch (state) {
		case "active": return { label: tr("Beschikbaar"), tone: "ok" };
		case "scheduled": return { label: tr("Gepland"), tone: "pending" };
		case "expired": return { label: tr("Verlopen"), tone: "draft" };
		case "revoked": return { label: tr("Ingetrokken"), tone: "draft" };
		case "withdrawn": return { label: tr("Publicatie ingetrokken"), tone: "draft" };
		case "superseded": return { label: tr("Publicatie vervangen"), tone: "draft" };
		default: return { label: tr("Onbekend"), tone: "draft" };
	}
}

/**
 * Where a piece of content is, in one word, and the one thing to do next. `action` is a form, `href` a link;
 * with neither there is nothing to do for this adult. `also` is a second way on, for an adult who may give
 * their own mission to their own child without a review.
 */
export function contentStatus(row, { privateContent = false } = {}) {
	const edit = `/bibliotheek/${row.id}`;
	if (row.type === "draft")
		return { label: tr("Concept"), tone: "draft", next: { text: tr("Verder maken"), href: `/maken/${row.id}` } };
	if (row.type === "pack") {
		if (row.shared) return { label: tr("Gedeeld"), tone: "ok", next: { text: tr("Resultaten bekijken"), href: `/bibliotheek/packs/${row.id}/resultaten` } };
		return { label: row.frozen ? tr("Klaar") : tr("Concept"), tone: "draft", next: { text: tr("Delen met een link"), href: `/bibliotheek/packs/${row.id}/links` } };
	}
	const review = { text: tr("Laten nakijken"), action: `${edit}/laten-nakijken` };
	const give = { text: tr("Aan mijn kind geven"), href: address("/geven/voor", { eigen: row.id }) };
	const published = row.publicationState === "active";
	const changed = row.draftChanged;
	if (row.latestRevision && row.latestDecision === "changes_requested" && !changed)
		return { label: tr("Aanpassen gevraagd"), tone: "pending", next: { text: tr("Opmerking lezen en aanpassen"), href: edit } };
	if (row.latestRevision && !row.latestDecision && row.latestSubmittedAt && !changed)
		return { label: tr("Wordt nagekeken"), tone: "pending", next: { text: tr("Even wachten. Iemand anders kijkt dit na.") } };
	if (row.latestRevision && row.latestDecision === "approved" && !changed && !published && row.publicationState !== "withdrawn")
		return { label: tr("Nagekeken"), tone: "pending", next: { text: tr("Even wachten. Een uitgever van Breinhap moet dit nog publiceren.") } };
	if (published && !changed)
		return { label: tr("Gepubliceerd"), tone: "ok", next: { text: tr("Missie geven"), href: address("/geven/voor", { publicatie: row.publicationId }) } };
	if (published) return { label: tr("Gepubliceerd, met nieuwe wijzigingen"), tone: "pending", next: review };
	if (row.publicationState === "withdrawn" && !changed)
		return { label: tr("Ingetrokken"), tone: "draft", next: { text: tr("Aanpassen en opnieuw laten nakijken"), href: edit } };
	if (privateContent && row.privatelyGiven) return { label: tr("Privé gegeven"), tone: "ok", next: give, also: review };
	if (privateContent) return { label: tr("Klaar"), tone: "draft", next: give, also: review };
	return { label: tr("Klaar"), tone: "draft", next: review };
}

export function nextStep({ next }, csrf) {
	if (next.action) return `<form method="post" action="${esc(next.action)}" class="inline">${field("csrf", csrf)}<button class="secondary">${next.text}</button></form>`;
	return next.href ? link(next.href, next.text) : next.text;
}
