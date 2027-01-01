import { ContentError, issuesOf, validate } from "../content.mjs";
import { esc, YEAR } from "../directory-pages.mjs";
import { errorsOf, fromForm, input, labelOf, questionFields, select, SLOTS, SUBJECTS, toValues } from "../library.mjs";
import { previewPage } from "../preview.mjs";
import { Card, ChoiceQuestion, OrderQuestion } from "../vendor/content-schema.mjs";
import { tr } from "../workspace-i18n.mjs";
import { address, field, link, notice, status, stepList } from "./parts.mjs";

/**
 * Making a mission one part at a time (breinhap#156): about, Opwarmen, Leren, Doen, Check, done. It writes the
 * same fields as the full form and uses the same validation, so what it makes is an ordinary learning object.
 * Every step is saved as typed; only "next" checks it, and only the part on the screen.
 */

const M = "missions.0";
const QUESTION = String.raw`(?:kind|prompt|explanation|answerIndex|options\.[0-3]|items\.[0-5])`;
const FIELDS = {
	begin: /^(?:title|subject|grade|curriculum\.leerdoel|missions\.0\.minutes)$/,
	opwarmen: /^missions\.0\.warmup\.(?:text|example)$/,
	leren: /^missions\.0\.learn\.[0-3]\.(?:text|example)$/,
	doen: new RegExp(String.raw`^missions\.0\.practice\.[0-3]\.${QUESTION}$`),
	check: new RegExp(String.raw`^missions\.0\.check\.[0-2]\.${QUESTION}$`),
};
const LIST = { leren: "learn", doen: "practice", check: "check" };
const OWNS = { begin: /^(?:title|subject|grade|curriculum|missions\.0\.(?:title|minutes))/, opwarmen: /^missions\.0\.warmup/, leren: /^missions\.0\.learn/, doen: /^missions\.0\.practice/, check: /^missions\.0\.check/ };
const ORDER = ["begin", "opwarmen", "leren", "doen", "check", "klaar"];
const names = () => ({ begin: tr("Over de missie"), opwarmen: tr("Opwarmen"), leren: tr("Leren"), doen: tr("Doen"), check: tr("Check"), klaar: tr("Klaar") });
const MAX_TEXT = 2000;

/** The learning object these fields make, however incomplete, with the way back from object to field. */
function build(fields, id) {
	const form = new URLSearchParams(Object.entries(fields));
	form.set(`${M}.title`, fields[`${M}.title`] || fields.title || "-");
	form.set(`${M}.minutes`, fields[`${M}.minutes`] || "5");
	if (!fields["sources.0.title"]) {
		form.set("sources.0.kind", "own");
		form.set("sources.0.title", "Eigen werk");
	}
	return fromForm(form, id);
}

/** What still needs attention, by field name. */
export function problems(fields, id = "nieuw") {
	const made = build(fields, id);
	try {
		validate(made.object, made.sources);
		return {};
	} catch (error) {
		if (!(error instanceof ContentError)) throw error;
		// a question that is neither kind says nothing useful; check it as the kind that was chosen
		const issues = (error.issues ?? []).flatMap((issue) => {
			const [, list, n] = /^missions\.0\.(practice|check)\.(\d)$/.exec(issue.path) ?? [];
			if (!list) return [issue];
			const question = made.object.missions[0][list][n];
			const parsed = (question.kind === "order" ? OrderQuestion : ChoiceQuestion).safeParse(question);
			return parsed.success ? [issue] : issuesOf(parsed.error).map((i) => ({ ...i, path: `${issue.path}.${i.path}` }));
		});
		return errorsOf(Object.assign(new ContentError(error.code), { issues }), made.paths);
	}
}
const ofStep = (errors, step) => Object.fromEntries(Object.entries(errors).filter(([name]) => OWNS[step]?.test(name)));
const stepOf = (name) => ORDER.find((step) => OWNS[step]?.test(name)) ?? "begin";

/** The part of a list that is in use, at least one slot. */
function used(fields, name) {
	const slots = Object.entries(fields).flatMap(([key, value]) => {
		const [, slot, rest] = new RegExp(`^missions\\.0\\.${name}\\.(\\d)\\.(.+)$`).exec(key) ?? [];
		return slot !== undefined && value && rest !== "kind" ? [Number(slot) + 1] : [];
	});
	return Math.max(1, ...slots);
}

function parts(step, fields, errors, { words, more }) {
	const at = (name) => `${M}.${name}`;
	const listError = (name) => (errors[at(name)] ? `<p class="error">${esc(errors[at(name)])}</p>` : "");
	const name = LIST[step];
	const shown = name ? Math.min(SLOTS[name], used(fields, name) + (more ? 1 : 0)) : 0;
	const list = (each) => Array.from({ length: shown }, (_, i) => each(i)).join("");
	const addMore = (text) => (shown < SLOTS[name] ? `<p><button name="naar" value="meer" class="secondary">${text}</button></p>` : "");
	switch (step) {
		case "begin":
			return `${input("title", tr("Titel"), fields, errors, { max: 200, hint: tr("Zo heet de missie voor de leerling.") })}
${select("subject", tr("Vak"), SUBJECTS, fields, errors)}
${select("grade", tr("Jaar"), [1, 2, 3, 4, 5, 6].map((y) => [String(y), YEAR(y)]), fields, errors)}
${input("curriculum.leerdoel", words.goal, fields, errors, { area: true, hint: tr("Eén zin is genoeg, bijvoorbeeld: je kunt twee breuken optellen.") })}
${input(at("minutes"), tr("Hoeveel minuten duurt het? (2 tot 6)"), { [at("minutes")]: "5", ...fields }, errors, { type: "number" })}`;
		case "opwarmen":
			return `<p>${tr("Begin met iets dat de leerling al kent. Eén korte zin of vraag is genoeg.")}</p>${input(at("warmup.text"), tr("Opwarmer"), fields, errors, { area: true })}${input(at("warmup.example"), tr("Voorbeeld (optioneel)"), fields, errors, { area: true })}`;
		case "leren":
			return `<p>${tr("Leg het uit in 1 tot 4 korte kaarten. Eén idee per kaart.")}</p>${listError("learn")}${list((c) => `<fieldset class="question"><legend>${tr("Kaart {0}", c + 1)}</legend>${input(at(`learn.${c}.text`), tr("Uitleg"), fields, errors, { area: true })}${input(at(`learn.${c}.example`), tr("Voorbeeld (optioneel)"), fields, errors, { area: true })}</fieldset>`)}${addMore(tr("Nog een kaart"))}`;
		case "doen":
			return `<p>${tr("Laat de leerling oefenen met 1 tot 4 vragen. Na elk antwoord verschijnt jouw uitleg.")}</p>${listError("practice")}${list((q) => questionFields(at(`practice.${q}`), tr("Oefenvraag {0}", q + 1), fields, errors, true))}${addMore(tr("Nog een vraag"))}`;
		case "check":
			return `<p>${tr("Sluit af met 1 tot 3 vragen. Zo ziet de leerling zelf wat al lukt.")}</p>${listError("check")}${list((q) => questionFields(at(`check.${q}`), tr("Checkvraag {0}", q + 1), fields, errors, true))}${addMore(tr("Nog een vraag"))}`;
	}
}

const errorSummary = (errors) =>
	Object.keys(errors).length
		? `<div class="alert" role="alert" tabindex="-1" id="fouten"><p><strong>${tr("Dit ontbreekt nog of klopt nog niet.")}</strong> ${tr("Wat je typte, is bewaard.")}</p><ul>${Object.entries(errors)
				.map(([name, message]) => `<li><a href="#f-${esc(name.replace(/[^A-Za-z0-9_-]/g, "-"))}">${esc(labelOf(name).split(" · ").filter((part, i) => i || !name.startsWith("missions.")).join(" · "))}</a>: ${esc(message)}</li>`)
				.join("")}</ul></div>`
		: "";

const discard = (draft, csrf) =>
	`<details><summary>${draft.objectId ? tr("Deze wijzigingen weggooien") : tr("Deze missie weggooien")}</summary><p>${draft.objectId ? tr("De missie zelf blijft zoals ze was.") : tr("Alles wat je hier invulde, wordt verwijderd.")}</p><form method="post" action="/maken/${draft.id}/weggooien">${field("csrf", csrf)}<button class="secondary">${tr("Ja, weggooien")}</button></form></details>`;

function stepPage(draft, step, { words, csrf, errors = {}, alert = "", more = false }) {
	const base = `/maken/${draft.id}`;
	const label = names();
	const at = ORDER.indexOf(step);
	const head = stepList(ORDER.map((key) => [key, label[key], `${base}/${key}`]), step);
	if (step === "klaar") {
		const open = problems(draft.fields);
		const todo = new Set(Object.keys(open).map(stepOf));
		const rows = ORDER.slice(0, -1)
			.map((key) => `<li>${link(`${base}/${key}`, label[key])}: ${status(todo.has(key) ? { label: tr("nog aanvullen"), tone: "pending" } : { label: tr("in orde"), tone: "ok" })}</li>`)
			.join("");
		const finish = todo.size
			? `<p>${tr("Vul eerst de delen aan die nog openstaan. Alles wat je al typte, blijft bewaard.")}</p>`
			: `<form method="post" action="${base}/klaar">${field("csrf", csrf)}${field("versie", draft.version)}${draft.overwrite ? field("overschrijf", draft.overwrite) : ""}<button>${draft.objectId ? tr("Wijzigingen bewaren") : tr("Missie bewaren")}</button></form><p class="muted">${tr("De missie komt in Mijn inhoud. Leerlingen zien ze nog niet.")}</p>`;
		return `${alert}${head}<section class="card"><ul>${rows}</ul><p>${link(`${base}/voorbeeld?van=klaar`, tr("Voorbeeld bekijken"))}</p>${finish}</section>${discard(draft, csrf)}`;
	}
	return `${alert}${head}${errorSummary(errors)}<form method="post" action="${base}/${step}" class="editor">${field("csrf", csrf)}${field("versie", draft.version)}
<div class="next-row"><button name="naar" value="volgende" class="visually-hidden" tabindex="-1" aria-hidden="true">${tr("Volgende")}</button></div>
<h2>${label[step]}</h2>${parts(step, draft.fields, errors, { words, more })}
<p class="next-row">${at ? `<button name="naar" value="vorige" class="secondary">${tr("Vorige")}</button>` : ""}<button name="naar" value="volgende">${tr("Volgende")}</button><button name="naar" value="voorbeeld" class="secondary">${tr("Voorbeeld")}</button><button name="naar" value="later" class="secondary">${tr("Bewaren en stoppen")}</button></p></form>${discard(draft, csrf)}`;
}

/** The mission as far as it is made: only the parts that are complete, so the preview never breaks. */
function partial(fields) {
	const { object } = build(fields, "nieuw");
	const mission = object.missions[0];
	const good = (schema) => (item) => schema.safeParse(item).success;
	const question = (q) => good(q.kind === "order" ? OrderQuestion : ChoiceQuestion)(q);
	return {
		...object,
		title: fields.title || tr("Zonder titel"),
		missions: [
			{
				...mission,
				title: fields.title || tr("Zonder titel"),
				warmup: good(Card)(mission.warmup) ? mission.warmup : { text: tr("(Hier komt je opwarmer.)") },
				learn: mission.learn.filter(good(Card)),
				practice: mission.practice.filter(question),
				check: mission.check.filter(question),
				commonMistakes: mission.commonMistakes.filter((c) => c.mistake && c.why),
			},
		],
	};
}

const slug = (title) =>
	title.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-+|-+$/g, "") || "missie";

function startPage({ drafts, objects, csrf, notice: message = "" }) {
	const going = drafts.length
		? `<h2>${tr("Verder met een missie")}</h2><ul>${drafts.map((d) => `<li>${link(`/maken/${d.id}`, esc(d.fields.title || tr("Zonder titel")))}</li>`).join("")}</ul>`
		: "";
	const copies = objects.filter((o) => o.missions === 1);
	const copy = copies.length
		? `<section class="card"><h3>${tr("Vertrek van een eigen missie")}</h3><p>${tr("Je krijgt een kopie. De eerste missie verandert niet.")}</p><form method="post" action="/maken">${field("csrf", csrf)}<div class="field"><label for="f-kopie">${tr("Missie")}</label><select id="f-kopie" name="kopie">${copies.map((o) => `<option value="${esc(o.id)}">${esc(o.title)}</option>`).join("")}</select></div><button class="secondary">${tr("Kopie maken")}</button></form></section>`
		: "";
	return `${message}<p>${tr("Een missie duurt 2 tot 6 minuten en heeft altijd vier delen: Opwarmen, Leren, Doen en Check. Je maakt één deel per keer en alles wordt bewaard.")}</p>${going}<h2>${tr("Nieuwe missie")}</h2>
<section class="card"><h3>${tr("Begin met een lege missie")}</h3><form method="post" action="/maken">${field("csrf", csrf)}<button>${tr("Beginnen")}</button></form></section>${copy}
<section class="card"><h3>${tr("Vertrek van een bestand")}</h3><p>${tr("Laad een PDF- of Word-bestand op. Breinhap haalt de tekst eruit; jij maakt er een missie van.")}</p><p>${link("/bibliotheek/bestanden", tr("Naar mijn bestanden"))}</p></section>
<p>${link("/bibliotheek/nieuw", tr("Liever alles op één pagina? Open het volledige formulier."))}</p>`;
}

export async function handleMaker(req, url, { principal, audience, form, csrf, drafts, content, directory }) {
	const { words } = audience;
	const redirect = (to) => ({ status: 303, headers: { Location: to }, body: "" });
	const TITLE = tr("Missie maken");
	const page = (code, body, title = TITLE) => ({ status: code, title, body });
	const wrong = (allow) => ({ status: 405, title: tr("Niet toegestaan"), body: "", headers: { Allow: allow } });
	const gone = page(404, `<p>${tr("Deze missie bestaat niet (meer) of is niet van jou.")}</p><p>${link("/maken", tr("Missie maken"))}</p>`, tr("Niet gevonden"));
	try {
		if (url.pathname === "/maken") {
			const start = async (code = 200, message = "") => {
				const [going, objects] = await Promise.all([drafts.list(principal), content.list(principal)]);
				return page(code, startPage({ drafts: going, objects, csrf, notice: message }));
			};
			if (!form) return start();
			const source = form.get("wijzig") ?? form.get("kopie");
			let fields = { grade: String((await directory.linkedLearners(principal))[0]?.schoolYear ?? 3) };
			let object = null;
			if (source !== null) {
				const from = await content.get(principal, source);
				// several missions in one object: that stays with the full form
				if (from.content.missions.length !== 1) return redirect(`/bibliotheek/${source}`);
				fields = toValues(from.content, from.sources);
				if (form.has("wijzig")) object = { id: source, version: from.version };
				else {
					const title = tr("{0} (kopie)", fields.title).slice(0, 200);
					if (fields[`${M}.title`] === fields.title) fields[`${M}.title`] = title;
					fields.title = title;
					delete fields.id;
					delete fields[`${M}.id`];
				}
			}
			try {
				return redirect(`/maken/${await drafts.create(principal, fields, object)}/begin`);
			} catch (error) {
				if (error.code !== "limit") throw error;
				return start(422, notice(tr("Je hebt al veel missies waar je nog aan werkt. Maak er eerst een af of gooi er een weg."), "alert"));
			}
		}

		const [, id, step = ""] = /^\/maken\/([0-9a-f-]{36})(?:\/([a-z]+))?$/.exec(url.pathname) ?? [];
		if (!id) return gone;
		const draft = await drafts.get(principal, id);
		if (!step) return redirect(`/maken/${id}/begin`);
		const title = draft.fields.title || TITLE;
		if (step === "voorbeeld") {
			if (form) return wrong("GET");
			const from = ORDER.includes(url.searchParams.get("van")) ? url.searchParams.get("van") : "klaar";
			const body = previewPage(partial(draft.fields), url.searchParams, {
				base: `/maken/${id}/voorbeeld`,
				keys: ["van"],
				banner: notice(`${tr("Zo ziet een leerling wat je al maakte. Delen die nog niet klaar zijn, ontbreken hier.")} ${link(`/maken/${id}/${from}`, tr("Verder maken"))}`, "note"),
			});
			return page(200, body, tr("Voorbeeld: {0}", title));
		}
		if (step === "weggooien") {
			if (!form) return wrong("POST");
			await drafts.remove(principal, id);
			return redirect("/bibliotheek?weggegooid=1");
		}
		if (!ORDER.includes(step)) return gone;
		if (!form) return page(200, stepPage(draft, step, { words, csrf, more: url.searchParams.get("meer") === "1" }), title);

		const expected = Number(form.get("versie"));
		if (step === "klaar") {
			if (expected !== draft.version || Object.keys(problems(draft.fields)).length) return redirect(`/maken/${id}/klaar`);
			return await finish({ draft, form, principal, content, drafts, redirect, conflict: (version) => page(409, stepPage({ ...draft, overwrite: version }, "klaar", { words, csrf, alert: notice(tr("Deze missie is intussen ook in het volledige formulier gewijzigd. Bewaar je opnieuw, dan vervangt jouw versie die andere."), "alert") }), title) });
		}

		// this step's fields as they are now; what other steps hold is not touched
		const fields = Object.fromEntries(Object.entries(draft.fields).filter(([name]) => !FIELDS[step].test(name)));
		for (const name of new Set(form.keys()))
			if (FIELDS[step].test(name)) fields[name] = form.get(name).replace(/\r\n/g, "\n").trim().slice(0, MAX_TEXT);
		// the mission carries the title of the page, unless somebody gave it its own in the full form
		if (step === "begin" && (!fields[`${M}.title`] || fields[`${M}.title`] === draft.fields.title)) fields[`${M}.title`] = fields.title ?? "";
		let saved;
		try {
			saved = await drafts.save(principal, id, expected, fields);
		} catch (error) {
			if (error.code !== "stale") throw error;
			return page(409, stepPage({ ...draft, fields }, step, { words, csrf, alert: notice(tr("Deze missie is intussen in een ander tabblad bewaard. Wat je hier typte, staat er nog maar is niet bewaard. Bewaar je opnieuw, dan vervangt dit deel het andere."), "alert") }), title);
		}
		const to = form.get("naar");
		const at = ORDER.indexOf(step);
		if (to === "vorige") return redirect(`/maken/${id}/${ORDER[Math.max(0, at - 1)]}`);
		if (to === "meer") return redirect(`/maken/${id}/${step}?meer=1`);
		if (to === "voorbeeld") return redirect(address(`/maken/${id}/voorbeeld`, { van: step }));
		if (to === "later") return redirect("/bibliotheek?bewaard=1");
		const errors = ofStep(problems(fields), step);
		if (Object.keys(errors).length) return page(422, stepPage(saved, step, { words, csrf, errors }), fields.title || TITLE);
		return redirect(`/maken/${id}/${ORDER[at + 1]}`);
	} catch (error) {
		if (error?.code === "not_found") return gone;
		throw error;
	}
}

/** Turns a complete draft into a learning object, or into the new content of the one it changes. */
async function finish({ draft, form, principal, content, drafts, redirect, conflict }) {
	const done = async (id) => {
		await drafts.remove(principal, draft.id);
		return redirect(`/bibliotheek?klaar=${id}`);
	};
	if (draft.objectId) {
		const made = build(draft.fields, draft.objectId);
		const over = Number(form.get("overschrijf")) || draft.objectVersion;
		try {
			await content.update(principal, draft.objectId, over, made.object, made.sources);
			return done(draft.objectId);
		} catch (error) {
			if (error.code === "stale") return conflict((await content.get(principal, draft.objectId)).version);
			// archived in the meantime: what was typed is not lost, it becomes a new mission
			if (error.code !== "not_found") throw error;
		}
	}
	const id = `${slug(draft.fields.title)}-${draft.id.slice(0, 8)}`;
	const { [`${M}.id`]: _old, ...fields } = draft.fields;
	const made = build(fields, id);
	try {
		await content.create(principal, made.object, made.sources);
	} catch (error) {
		if (error.code !== "exists") throw error;
		// an earlier try created it and then lost the connection
		await content.update(principal, id, (await content.get(principal, id)).version, made.object, made.sources);
	}
	return done(id);
}
