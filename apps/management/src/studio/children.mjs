import { MAX_OWN_CHILDREN, SCHOOL_YEARS } from "../directory.mjs";
import { esc, YEAR } from "../directory-pages.mjs";
import { tr } from "../workspace-i18n.mjs";
import { field, link } from "./parts.mjs";

/**
 * A parent's own children (breinhap#156): add one, change the name or year, take one off the list. Only a name
 * or nickname and the school year, and the page says so. The directory decides whose child it is.
 */
const privacy = () =>
	`<section class="card"><h2>${tr("Wat Breinhap bewaart")}</h2><p>${tr("Alleen de naam of roepnaam en het jaar die je hier invult, om missies klaar te zetten. Een roepnaam is genoeg. Vul geen achternaam, school, diagnose of iets over gezondheid in.")}</p><p>${tr("Jij ziet dit profiel, en de beheerder van Breinhap ook. Andere ouders, begeleiders en leerkrachten zien het niet, tenzij een beheerder hen koppelt.")}</p></section>`;

const childForm = ({ action, name = "", year = "", csrf, button, error = "" }) =>
	`<form method="post" action="${esc(action)}">${field("csrf", csrf)}${error ? `<p class="error" role="alert" id="fout">${error}</p>` : ""}<label>${tr("Naam of roepnaam")} <input name="naam" value="${esc(name)}" maxlength="40" required autocomplete="off"${error ? ' aria-invalid="true" aria-describedby="fout"' : ""}></label><label>${tr("Jaar")} <select name="jaar" required><option value="">${tr("Kies…")}</option>${SCHOOL_YEARS.map((y) => `<option value="${y}"${String(year) === String(y) ? " selected" : ""}>${YEAR(y)}</option>`).join("")}</select></label><button>${button}</button></form>`;

const home = () => `<p>${link("/", tr("Terug naar mijn kinderen"))}</p>`;

export async function handleChildren(req, url, { principal, audience, form, csrf, directory }) {
	const missing = { status: 404, title: tr("Niet gevonden"), body: `<p>${tr("Dit kind staat niet (meer) op je lijst, of een beheerder maakte het profiel. Dan kan alleen een beheerder het wijzigen.")}</p>${home()}` };
	if (!audience.addsLearners) return { status: 404, title: tr("Niet gevonden"), body: `<p>${link("/", tr("Naar het begin"))}</p>` };
	const typed = { displayName: form?.get("naam") ?? "", schoolYear: form?.get("jaar") ?? "" };
	const wrong = esc(tr("Vul een naam van 1 tot 40 tekens in, zonder < of >, en kies een jaar."));
	const done = (what) => ({ status: 303, headers: { Location: `/?${what}=1` }, body: "" });

	if (url.pathname === "/kinderen/nieuw") {
		const page = (status, error = "") => ({ status, title: tr("Kind toevoegen"), body: `${childForm({ action: "/kinderen/nieuw", name: typed.displayName, year: typed.schoolYear, csrf, button: tr("Toevoegen"), error })}${privacy()}${home()}` });
		if (!form) return page(200);
		try {
			await directory.addOwnChild(principal, typed);
			return done("toegevoegd");
		} catch (error) {
			if (error?.code === "invalid") return page(422, wrong);
			if (error?.code === "limit") return page(409, tr("Je kunt hoogstens {0} kinderen toevoegen. Heb je er meer? Vraag het aan een beheerder van Breinhap.", MAX_OWN_CHILDREN));
			throw error;
		}
	}

	const [, id, action] = /^\/kinderen\/([0-9a-f-]{36})(?:\/(weg))?$/.exec(url.pathname) ?? [];
	if (!id) return missing;
	if (action && !form) return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "POST" } };
	try {
		const child = await directory.ownChild(principal, id);
		const page = (status, { error = "", removeError = "", name = child.displayName, year = child.schoolYear } = {}) => ({
			status,
			title: tr("Profiel van {0}", child.displayName),
			body: `${
				child.shared
					? `<section class="card"><p>${esc(child.displayName)} · ${YEAR(child.schoolYear)}</p><p>${tr("Ook een andere volwassene of een groep werkt met dit profiel. Vraag een beheerder van Breinhap om het te wijzigen of te archiveren.")}</p></section>`
					: `${childForm({ action: `/kinderen/${id}`, name, year, csrf, button: tr("Bewaren"), error })}<section class="card"><h2>${tr("Van mijn lijst halen")}</h2><p>${tr("Je kind ziet je missies dan niet meer. De naam en de voortgang worden gewist en het account van je kind wordt losgekoppeld. Dit kan niet ongedaan worden gemaakt.")}</p>${removeError ? `<p class="error" role="alert">${removeError}</p>` : ""}<form method="post" action="/kinderen/${id}/weg">${field("csrf", csrf)}<label class="option"><input type="checkbox" name="zeker" value="1" required> ${tr("Ja, haal {0} van mijn lijst", esc(child.displayName))}</label><button class="secondary">${tr("Van mijn lijst halen")}</button></form></section>`
			}${privacy()}${home()}`,
		});
		if (!form) return page(200);
		if (action) {
			if (form.get("zeker") !== "1") return page(422, { removeError: tr("Vink eerst aan dat je het zeker weet.") });
			await directory.archiveOwnChild(principal, id);
			return done("verwijderd");
		}
		try {
			await directory.updateOwnChild(principal, id, typed);
			return done("gewijzigd");
		} catch (error) {
			if (error?.code !== "invalid") throw error;
			return page(422, { error: wrong, name: typed.displayName, year: typed.schoolYear });
		}
	} catch (error) {
		if (error?.code === "not_found") return missing;
		if (error?.code === "shared") return { status: 409, title: tr("Niet toegestaan"), body: `<p>${tr("Ook een andere volwassene of een groep werkt met dit profiel. Vraag een beheerder van Breinhap om het te wijzigen of te archiveren.")}</p>${home()}` };
		throw error;
	}
}
