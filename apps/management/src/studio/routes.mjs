import { ORIGIN, readForm } from "../identity.mjs";
import { tr } from "../workspace-i18n.mjs";
import { audienceOf } from "./audience.mjs";
import { handleGive } from "./give.mjs";
import { handleMaker } from "./maker.mjs";
import { handleChildren } from "./children.mjs";
import { link } from "./parts.mjs";
import { progressPage } from "./progress.mjs";

/**
 * The content studio (breinhap#156): giving, making and following missions, the same pages for a parent, a
 * tutor and a teacher. Like the library, every request resolves the adult again and the stores decide.
 */
const FORM_LIMIT = 400_000;
export const isStudioPath = (path) => /^\/(?:geven|maken|voortgang|kinderen)(?:\/|$)/.test(path);

export async function handleStudio(req, url, { identity, directory, content, assignments, practice, drafts }) {
	if (!isStudioPath(url.pathname)) return null;
	const active = url.pathname;
	const make = url.pathname.startsWith("/maken");
	if (!["GET", "HEAD", ...(url.pathname.startsWith("/voortgang") ? [] : ["POST"])].includes(req.method))
		return { status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: "GET" }, active };
	if (!directory || !content || !assignments || !drafts)
		return { status: req.method === "POST" ? 503 : 200, title: tr("Nog niet beschikbaar"), body: `<p>${tr("Dit deel van Breinhap is nog niet ingericht. Probeer later opnieuw.")}</p>`, active };
	const principal = await identity.principal(req);
	const audience = audienceOf(principal?.role);
	const refused = { status: 403, title: tr("Geen toegang"), body: `<p>${tr("Alleen ouders, begeleiders en leerkrachten maken en geven missies.")}</p><p>${link("/", tr("Naar het begin"))}</p>` };
	if (!audience) return refused;
	const csrf = req.managementSession.csrf;
	let form = null;
	if (req.method === "POST") {
		form = await readForm(req, make ? FORM_LIMIT : undefined);
		if (req.headers.origin !== ORIGIN || form.getAll("csrf").length !== 1 || form.get("csrf") !== csrf)
			return { status: 403, title: tr("Aanvraag geweigerd"), body: `<p>${tr("Laad de pagina opnieuw en probeer nog eens. Wat je typte, is niet opgeslagen.")}</p>` };
	}
	const context = { principal, audience, form, csrf, directory, content, assignments, drafts };
	try {
		if (make) return { active, ...(await handleMaker(req, url, context)) };
		if (url.pathname.startsWith("/kinderen")) return { active, ...(await handleChildren(req, url, context)) };
		if (url.pathname.startsWith("/geven")) return { active, ...(await handleGive(req, url, context)) };
		if (url.pathname !== "/voortgang") return { status: 404, title: tr("Niet gevonden"), body: link("/voortgang", tr("Voortgang")), active };
		const [rows, packs] = await Promise.all([assignments.listWithStatus(principal), practice ? practice.list(principal) : []]);
		return { status: 200, title: tr("Voortgang"), active, body: progressPage({ audience, rows, packs: packs.filter((p) => p.shared || p.started), view: url.searchParams.get("per") ?? "" }) };
	} catch (error) {
		if (error?.code === "forbidden") return refused;
		throw error;
	}
}
