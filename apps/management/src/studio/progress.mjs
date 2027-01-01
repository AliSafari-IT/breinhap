import { esc } from "../directory-pages.mjs";
import { tr } from "../workspace-i18n.mjs";
import { assignmentState, doneCount, learnerProgress, link, periodText, progressStatus, status } from "./parts.mjs";

/**
 * Progress in one place (breinhap#156): per learner what is open, busy and finished, per mission who has done
 * it, and the practice packs with their anonymous results. Only the state and its day, never answers or scores.
 */
export function progressPage({ audience, rows, packs, view }) {
	const byMission = view === "missie";
	const tabs = `<nav class="tabs" aria-label="${tr("Weergave")}"><a href="/voortgang"${byMission ? "" : ' aria-current="page"'}>${audience.words.byLearner}</a><a href="/voortgang?per=missie"${byMission ? ' aria-current="page"' : ""}>${tr("Per missie")}</a></nav>`;
	const given = rows.filter((row) => !row.revokedAt);
	let body;
	if (!given.length) body = `<p>${tr("Je hebt nog geen missie gegeven.")} ${link("/geven", tr("Missie geven"))}</p>`;
	else if (byMission)
		body = `<ul class="studio-cards">${given
			.map((row) => `<li class="studio-card"><h2>${esc(row.title)}${row.private ? ` <small>(${tr("privé")})</small>` : ""}</h2><p>${esc(row.groupName ?? row.learnerName ?? "")} · ${periodText(row)} · ${status(assignmentState(row.state))}</p><p>${doneCount(row.learners)}</p>${row.learners.length ? learnerProgress(row.learners) : ""}</li>`)
			.join("")}</ul>`;
	else {
		const learners = new Map();
		for (const row of given)
			for (const l of row.learners) {
				if (!learners.has(l.learnerId)) learners.set(l.learnerId, { name: l.displayName, items: [] });
				learners.get(l.learnerId).items.push({ row, own: l });
			}
		const order = { started: 0, not_started: 1, finished: 2 };
		body = learners.size
			? `<ul class="studio-cards">${[...learners.values()]
					.sort((a, b) => a.name.localeCompare(b.name))
					.map(({ name, items }) => `<li class="studio-card"><h2>${esc(name)}</h2><ul>${items
							.sort((a, b) => order[a.own.state] - order[b.own.state])
							.map(({ row, own }) => `<li>${esc(row.title)}: ${status(progressStatus(own))}${row.state === "active" ? "" : ` <small>(${assignmentState(row.state).label})</small>`}</li>`)
							.join("")}</ul></li>`)
					.join("")}</ul>`
			: `<p>${tr("Geen leerlingen")}</p>`;
	}
	const practice = packs.length
		? `<h2>${tr("Oefenpakketten")}</h2><p>${tr("Pogingen via een link zijn anoniem. Daarom staan ze niet bij een naam.")}</p><ul>${packs
				.map((p) => `<li>${link(`/bibliotheek/packs/${p.id}/resultaten`, esc(p.title))}: ${tr("{0} gestart, {1} ingeleverd", p.started, p.completed)}</li>`)
				.join("")}</ul>`
		: "";
	return `<p>${tr("Je ziet alleen of een missie begonnen of klaar is, en op welke dag. Antwoorden en scores blijven van de leerling.")}</p>${tabs}${body}${
		rows.length ? `<p>${link("/bibliotheek/toewijzen", tr("Periode wijzigen of een missie intrekken"))}</p>` : ""
	}${practice}`;
}
