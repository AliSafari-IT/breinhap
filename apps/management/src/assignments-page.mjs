import { dayOf, showDay } from "./dates.mjs";
import { assignmentState, doneCount, learnerProgress, periodFields, periodText, targetSelect } from "./studio/parts.mjs";
import { tr, ui } from "./workspace-i18n.mjs";
import { esc } from "./directory-pages.mjs";
import { SUBJECTS } from "./library.mjs";

/**
 * Assigning published content to linked learners and groups (breinhap#34). Server-rendered, keyboard
 * friendly and without JavaScript, like the rest of the workspace. An adult sees only their own
 * assignments and only targets they may still read. Periods are whole days in Belgium (dates.mjs).
 * The pickers, periods and progress are the shared parts of the studio (breinhap#156).
 */

const SUBJECT_NAME = Object.fromEntries(SUBJECTS);
const targetLabel = (row) =>
	row.kind === "group"
		? row.groupName ?? tr("Onbekende groep")
		: row.learnerName ?? tr("Onbekende leerling");

const publicationLabel = (row) =>
	row.private ? tr("{0} · je eigen missie, privé", row.title) : tr("{0} · revisie {1} (packversie {2})", row.title, row.revision, row.publicationVersion ?? row.version);

/** Per assignment: how many are done, and per learner it reaches now, the state and its day. */
function progressCell(row) {
	const learners = row.learners ?? [];
	if (!learners.length) return ui`<small>${tr("Geen leerlingen")}</small>`;
	return ui`<details class="assignment-status"><summary>${doneCount(learners)}</summary>${learnerProgress(learners)}</details>`;
}

function editForm(row, csrf) {
	return ui`<form method="post" action="/bibliotheek/toewijzen/${esc(row.id)}" class="assignment-window"><input type="hidden" name="csrf" value="${esc(csrf)}"><input type="hidden" name="expectedVersion" value="${row.version}">${periodFields({ from: dayOf(row.notBefore), until: dayOf(row.availableUntil) })}<button>${tr("Wijzigen")}</button></form>`;
}

function revokeForm(row, csrf) {
	return ui`<form method="post" action="/bibliotheek/toewijzen/${esc(row.id)}/intrekken"><input type="hidden" name="csrf" value="${esc(csrf)}"><button>${tr("Intrekken")}</button></form>`;
}

export function assignmentsPage({
	publications,
	targets,
	assignments,
	csrf,
	notice = "",
	canPublish = false,
}) {
	const assign =
		publications.length && targets.length
			? ui`<form method="post" action="/bibliotheek/toewijzen" class="assignment-create"><label>${tr("Publicatie")} <select name="publicationId" required>${publications
					.map(
						(publication) =>
							ui`<option value="${esc(publication.publicationId)}">${esc(publicationLabel(publication))}</option>`,
					)
					.join("")}</select></label><label>${tr("Voor")} ${targetSelect(targets)}</label>${periodFields()}<button>${tr("Toewijzen")}</button></form>`
			: publications.length
				? ui`<p>${tr("Je hebt nog geen leerling of groep waaraan je inhoud kunt toewijzen.")} ${tr("Een beheerder van Breinhap koppelt je aan je leerlingen of groepen.")}</p>`
				: ui`<p>${tr("Er is nog geen actieve publicatie om toe te wijzen.")} ${canPublish ? ui`<a href="/bibliotheek/publicaties">${tr("Publiceer eerst een nagekeken revisie.")}</a>` : tr("Een uitgever van Breinhap publiceert missies nadat ze zijn nagekeken. Zodra er een is, kun je ze hier kiezen.")}</p>`;

	const list = assignments.length
		? ui`<table class="library"><caption>${tr("Jouw toewijzingen")}</caption><thead><tr><th scope="col">${tr("Titel")}</th><th scope="col">${tr("Voor")}</th><th scope="col">${tr("Periode")}</th><th scope="col">${tr("Status")}</th><th scope="col">${tr("Voortgang")}</th><th scope="col">${tr("Acties")}</th></tr></thead><tbody>${assignments
				.map((row) => {
					const state = assignmentState(row.state);
					const editable = !row.revokedAt && row.publicationState === "active";
					const actions = editable
						? ui`${editForm(row, csrf)}${revokeForm(row, csrf)}`
						: row.revokedAt
							? ui`<small>${tr("Ingetrokken op {0}.", showDay(row.revokedAt))}</small>`
							: ui`<small>${tr("Deze toewijzing kan niet meer worden gewijzigd.")}</small>`;
					return ui`<tr><td>${esc(publicationLabel(row))}<br><small>${esc(tr(SUBJECT_NAME[row.subject] ?? row.subject))} · ${tr("jaar {0}", row.grade)}</small></td><td>${esc(targetLabel(row))}</td><td>${esc(periodText(row))}</td><td><span class="state ${state.tone}">${esc(state.label)}</span></td><td>${progressCell(row)}</td><td>${actions}</td></tr>`;
				})
				.join("")}</tbody></table>`
		: ui`<p>${tr("Je hebt nog geen inhoud toegewezen.")}</p>`;

	return ui`${notice}<p>${tr("Wijs alleen gepubliceerde, onafhankelijk nagekeken inhoud toe. Leerlingen zien enkel wat aan hen of aan hun groep is toegewezen, zolang de publicatie actief is en de periode loopt.")}</p>${assignments.some((row) => row.private) ? `<p>${tr("Je eigen missies zijn niet nagekeken. Die kun je alleen privé aan je eigen kind geven.")}</p>` : ""}<p>${tr("Bij Voortgang zie je per leerling alleen of die begon en klaar is, en op welke dag. Antwoorden, scores en tijd zie je niet: die blijven van de leerling. Leerlingen lezen dit ook op hun eigen pagina.")}</p>${assign}${list}<p><a href="/bibliotheek">${tr("Terug naar de bibliotheek")}</a></p>`;
}

/**
 * The administrator's view (breinhap#137): counts per publication over current assignments, without
 * learner, group or adult names and without dates.
 */
export function assignmentCountsPage(rows) {
	const table = rows.length
		? ui`<table class="library"><caption>${tr("Voortgang van toewijzingen")}</caption><thead><tr><th scope="col">${tr("Titel")}</th><th scope="col">${tr("Toewijzingen")}</th><th scope="col">${tr("Leerlingen")}</th><th scope="col">${tr("Niet begonnen")}</th><th scope="col">${tr("Bezig")}</th><th scope="col">${tr("Afgewerkt")}</th></tr></thead><tbody>${rows
				.map(
					(row) =>
						ui`<tr><td>${esc(tr("{0} · revisie {1}", row.title, row.revision))}</td><td>${row.assignments}</td><td>${row.learners}</td><td>${row.notStarted}</td><td>${row.started}</td><td>${row.finished}</td></tr>`,
				)
				.join("")}</tbody></table>`
		: ui`<p>${tr("Er zijn nu geen lopende toewijzingen.")}</p>`;
	return ui`<p>${tr("Als beheerder zie je alleen aantallen: geen namen van leerlingen, groepen of volwassenen, en geen datums. Alleen de volwassene die iets toewees, ziet per leerling of die begon en klaar is.")}</p>${table}`;
}
