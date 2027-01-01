import { button, esc, linkState, YEAR } from "../directory-pages.mjs";
import { tr } from "../workspace-i18n.mjs";
import { address, assignmentState, doneCount, learnerProgress, link, periodText, progressStatus, status } from "./parts.mjs";

/** The home page of an adult (breinhap#156): one card per child, learner or class, with what is open and finished. */

const current = (row) => row.state === "active" || row.state === "scheduled";

/** The account of one learner: linked, a code waiting, or nothing yet, with the actions that fit. */
function account(learner, states, csrf) {
	const state = linkState(states.get(learner.id));
	const forms = state.linked
		? ""
		: state.waiting
			? button("/leerlingen/koppelcode", { learner: learner.id }, tr("Nieuwe code"), csrf) + button("/leerlingen/koppelcode/intrekken", { learner: learner.id }, tr("Intrekken"), csrf)
			: button("/leerlingen/koppelcode", { learner: learner.id }, tr("Koppelcode maken"), csrf);
	return { label: state.label, forms };
}
const CODE_HELP = () => tr("Met een koppelcode koppelt een leerling zijn eigen account op breinhap.com aan zijn profiel. Je geeft de code één keer door, ze werkt 14 dagen en maar één keer.");

const give = (key, name) => link(address("/geven", { voor: key }), `${tr("Missie geven")}<span class="visually-hidden">: ${esc(name)}</span>`, "action");

function learnerCard(learner, rows, states, words, csrf) {
	// what reaches this learner: given to them, or to a group of theirs
	const mine = rows.flatMap((row) => {
		const own = row.learners.find((l) => l.learnerId === learner.id);
		return own ? [{ row, own }] : [];
	});
	const open = mine.filter(({ row, own }) => current(row) && own.state !== "finished");
	const done = mine.filter(({ own }) => own.state === "finished");
	const { label, forms } = account(learner, states, csrf);
	return `<li class="studio-card"><h2>${esc(learner.displayName)}</h2><p class="muted">${YEAR(learner.schoolYear)}</p>
<h3>${tr("Nu open")}</h3>${
		open.length
			? `<ul>${open.map(({ row, own }) => `<li>${esc(row.title)}${row.private ? ` <small>(${tr("privé")})</small>` : ""}: ${status(row.state === "scheduled" ? assignmentState(row.state) : progressStatus(own))}<br><small>${periodText(row)}</small></li>`).join("")}</ul>`
			: `<p>${tr("Geen open missies.")}</p>`
	}<p>${tr("Klaar: {0}", done.length)}</p>
<p>${give(`learner:${learner.id}`, learner.displayName)}</p>
<details><summary>${words.account}: ${label}</summary><p>${CODE_HELP()}</p>${forms}</details>${learner.own ? `<p>${link(`/kinderen/${learner.id}`, `${tr("Naam of jaar wijzigen")}<span class="visually-hidden">: ${esc(learner.displayName)}</span>`)}</p>` : ""}</li>`;
}

function groupCard(group, members, rows, states, words, csrf) {
	const open = rows.filter((row) => row.groupId === group.id && current(row));
	return `<li class="studio-card"><h2>${esc(group.name)}</h2><p class="muted">${tr("{0} leerling(en)", group.size)}</p>
<h3>${tr("Nu open")}</h3>${
		open.length
			? `<ul>${open.map((row) => `<li><details><summary>${esc(row.title)}: ${doneCount(row.learners)}</summary>${learnerProgress(row.learners)}</details><small>${periodText(row)}</small></li>`).join("")}</ul>`
			: `<p>${tr("Geen open missies.")}</p>`
	}<p>${give(`group:${group.id}`, group.name)}</p>${
		members.length
			? `<details><summary>${words.account}</summary><p>${CODE_HELP()}</p><ul class="requests">${members
					.map((l) => {
						const { label, forms } = account(l, states, csrf);
						return `<li><p>${esc(l.displayName)} · ${label}</p>${forms}</li>`;
					})
					.join("")}</ul></details>`
			: ""
	}</li>`;
}

export function homePage({ audience, learners, groups, members, states, rows, csrf, studentSignIn, notice = "" }) {
	const { words } = audience;
	const byId = new Map(states.map((s) => [s.learnerId, s]));
	const closed = studentSignIn
		? ""
		: `<div class="notice" role="note"><p>${tr("Leerlingen kunnen zich nog niet aanmelden op breinhap.com. Je kunt missies al klaarzetten; ze verschijnen zodra dat opengaat.")}</p></div>`;
	const add = audience.addsLearners ? `<p>${link("/kinderen/nieuw", tr("Kind toevoegen"), "action")}</p>` : "";
	if (!learners.length && !groups.length)
		return `${notice}<section class="card"><h2>${words.emptyTitle}</h2><p>${words.emptyText}</p>${add}</section><h2>${tr("Dit kun je nu al doen")}</h2><ul><li>${link("/geven", tr("Bekijk de kant-en-klare missies"))}</li><li>${link("/maken", tr("Maak zelf een missie"))}</li></ul>`;
	const cards = [
		...learners.map((l) => learnerCard(l, rows, byId, words, csrf)),
		...groups.map((g) => groupCard(g, members.filter((m) => m.groupId === g.id), rows, byId, words, csrf)),
	].join("");
	return `${notice}<p>${words.intro}</p>${closed}<ul class="studio-cards">${cards}</ul>${add}`;
}

/** Everything the home page shows, read through the stores with this adult's current rights. */
export async function homeData(principal, { directory, assignments, learnerAccounts }) {
	const [learners, groups, members, states, rows] = await Promise.all([
		directory.linkedLearners(principal),
		directory.groups(principal),
		directory.groupMembers(principal),
		learnerAccounts ? learnerAccounts.states(principal) : [],
		assignments ? assignments.listWithStatus(principal) : [],
	]);
	return { learners, groups, members, states, rows };
}
