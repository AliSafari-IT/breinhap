import { LINK_TARGETS } from "../directory.mjs";
import { tr } from "../workspace-i18n.mjs";

/**
 * Who an adult works for (breinhap#156). The studio has one set of pages; everything that differs between a
 * parent, a tutor and a teacher is in this table. Pages ask it which learners and groups to show and which
 * words to use, and never test for a role themselves.
 *
 * It decides what is SHOWN. What is allowed is decided by the stores (directory, content, assignments,
 * progress), again on every request.
 */
const AUDIENCES = Object.freeze({
	"breinhap.parent": {
		// adds their own children, and may give them missions nobody else has reviewed
		addsLearners: true,
		privateContent: true,
		words: () => ({
			home: tr("Mijn kinderen"),
			intro: tr("Kies een kind, geef een missie en zie later wat klaar is."),
			emptyTitle: tr("Voeg eerst je kind toe"),
			emptyText: tr("Een roepnaam en het schooljaar zijn genoeg. Daarna geef je een missie."),
			whom: tr("Voor welk kind?"),
			seen: tr("Zo ziet je kind de missie"),
			account: tr("Account van je kind"),
			goal: tr("Wat kan je kind na deze missie?"),
			byLearner: tr("Per kind"),
		}),
	},
	"breinhap.tutor": {
		words: () => ({
			home: tr("Mijn leerlingen"),
			intro: tr("Kies een leerling of groep, geef een missie en zie later wat klaar is."),
			emptyTitle: tr("Je hebt hier nog geen leerlingen"),
			emptyText: tr("Een beheerder van Breinhap koppelt je aan je leerlingen of groepen. Jij hoeft daarvoor niets te doen. Duurt het lang? Vraag het aan de persoon die je toegang gaf."),
			whom: tr("Voor welke leerling of groep?"),
			seen: tr("Zo ziet je leerling de missie"),
			account: tr("Account van de leerling"),
			goal: tr("Wat kan je leerling na deze missie?"),
			byLearner: tr("Per leerling"),
		}),
	},
	"breinhap.teacher": {
		words: () => ({
			home: tr("Mijn klassen"),
			intro: tr("Kies een klas, geef een missie en zie later wat klaar is."),
			emptyTitle: tr("Je hebt hier nog geen klassen"),
			emptyText: tr("Een beheerder van Breinhap koppelt je aan je klassen. Jij hoeft daarvoor niets te doen. Duurt het lang? Vraag het aan de persoon die je toegang gaf."),
			whom: tr("Voor welke klas?"),
			seen: tr("Zo zien je leerlingen de missie"),
			account: tr("Accounts van de leerlingen"),
			goal: tr("Wat kunnen je leerlingen na deze missie?"),
			byLearner: tr("Per leerling"),
		}),
	},
});

/** The audience of a role, or null for somebody who gives no work to learners (an administrator). */
export function audienceOf(role) {
	const audience = Object.hasOwn(AUDIENCES, role ?? "") ? AUDIENCES[role] : null;
	return audience && { targets: LINK_TARGETS[role], addsLearners: audience.addsLearners === true, privateContent: audience.privateContent === true, words: audience.words() };
}

/** The learners and groups this adult may give work to, as one list for the pickers. */
export async function targetsOf(principal, directory) {
	const [learners, groups] = await Promise.all([directory.linkedLearners(principal), directory.groups(principal)]);
	return [
		...learners.map((l) => ({ key: `learner:${l.id}`, kind: "learner", id: l.id, name: l.displayName, year: l.schoolYear })),
		...groups.map((g) => ({ key: `group:${g.id}`, kind: "group", id: g.id, name: g.name, size: g.size })),
	];
}

/** "learner:<id>" from a form or address, split; the stores check the id. */
export function targetKey(value) {
	const [, kind, id] = /^(learner|group):([0-9a-f-]{36})$/i.exec(value ?? "") ?? [];
	return kind ? { kind, id } : null;
}
