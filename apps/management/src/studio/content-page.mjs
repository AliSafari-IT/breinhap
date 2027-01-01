import { esc, YEAR } from "../directory-pages.mjs";
import { showDay } from "../dates.mjs";
import { stateOf } from "../library.mjs";
import { tr } from "../workspace-i18n.mjs";
import { contentFilter, contentStatus, field, link, nextStep, status, subjectName } from "./parts.mjs";

/** Everything an adult makes, in one list: missions, missions they are still making, and practice packs. */
export function myContentPage({ objects, drafts = [], packs = [], filter, csrf, notice = "", canReview = false, canPublish = false, canAssign = false, privateContent = false, pending = 0 }) {
	const wanted = (row) =>
		(!filter.q || row.title.toLowerCase().includes(filter.q.toLowerCase())) &&
		(!filter.subject || row.subject === filter.subject) &&
		(!filter.grade || String(row.grade) === filter.grade);
	const rows = [
		...drafts.map((d) => ({ type: "draft", id: d.id, title: d.fields.title || tr("Zonder titel"), subject: d.fields.subject ?? "", grade: d.fields.grade ?? "", updatedAt: d.updatedAt, changes: d.objectId })).filter(wanted),
		...objects,
		...packs.map((p) => ({ ...p, type: "pack" })),
	].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt));
	const open = new Set(drafts.map((d) => d.objectId).filter(Boolean));
	const item = (row) => {
		const where = contentStatus(row, { privateContent });
		const href = row.type === "draft" ? `/maken/${row.id}` : row.type === "pack" ? `/bibliotheek/packs/${row.id}` : `/bibliotheek/${row.id}`;
		const kind = row.type === "pack" ? tr("Oefenpakket") : row.type === "draft" && row.changes ? tr("Wijziging van een missie") : tr("Missie");
		const detail = !row.type && row.latestRevision ? `<br><small>${esc(stateOf(row).label)}</small>` : "";
		const edit =
			!row.type && row.missions === 1 && !open.has(row.id)
				? `<form method="post" action="/maken" class="inline">${field("csrf", csrf)}${field("wijzig", row.id)}<button class="secondary">${tr("Wijzigen")}<span class="visually-hidden">: ${esc(row.title)}</span></button></form>`
				: "";
		return `<li class="studio-card"><h3>${link(href, esc(row.title))}</h3><p class="muted">${[kind, row.subject ? subjectName(row.subject) : "", row.grade ? YEAR(Number(row.grade)) : "", showDay(row.updatedAt)].filter(Boolean).join(" · ")}</p><p>${status(where)}${detail}</p><p>${tr("Volgende stap:")} ${nextStep(where, csrf)}</p>${where.also ? `<p>${tr("Of, om ze met iedereen te delen:")} ${nextStep({ next: where.also }, csrf)}</p>` : ""}${edit}</li>`;
	};
	const filtered = filter.q || filter.subject || filter.grade;
	const list = rows.length
		? `<ul class="studio-cards">${rows.map(item).join("")}</ul>`
		: filtered
			? `<p>${tr("Niets gevonden met deze keuze.")} ${link("/bibliotheek", tr("Toon alles"))}</p>`
			: `<p>${tr("Je hebt nog niets gemaakt. Begin met een nieuwe missie, of geef een kant-en-klare missie.")}</p>`;
	return `${notice}<p class="next-row">${link("/maken", tr("Missie maken"), "action")}${link("/bibliotheek/packs/nieuw", tr("Oefenpakket maken"), "action")}</p>${
		canReview ? `<p><a class="action" href="/bibliotheek/nakijken">${tr("Inhoud nakijken")}${pending ? ` (${pending})` : ""}</a></p>` : ""
	}${canPublish ? `<p><a class="action" href="/bibliotheek/publicaties">${tr("Publicaties beheren")}</a></p>` : ""}${contentFilter("/bibliotheek", filter)}${list}
<details><summary>${tr("Meer: bestanden, importeren en het volledige formulier")}</summary><ul><li><a href="/bibliotheek/bestanden">${tr("Bestanden")}</a></li><li><a href="/bibliotheek/importeren">${tr("Importeren")}</a></li><li><a href="/bibliotheek/packs">${tr("Oefenpakketten")}</a></li><li><a href="/bibliotheek/nieuw">${tr("Nieuw leerobject")}</a></li>${canAssign ? `<li><a href="/bibliotheek/toewijzen">${tr("Gegeven missies beheren")}</a></li>` : ""}</ul></details>`;
}
