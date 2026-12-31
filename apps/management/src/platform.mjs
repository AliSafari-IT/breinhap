import { readFile } from "node:fs/promises";

export const manifest = JSON.parse(
	await readFile(new URL("../platform.app.json", import.meta.url), "utf8"),
);
export const roleLabels = Object.freeze({
	"breinhap.admin": "Beheerder",
	"breinhap.parent": "Ouder",
	"breinhap.tutor": "Begeleider",
	"breinhap.teacher": "Leerkracht",
	"breinhap.student": "Leerling",
});

/** The shape of an account id, from a form or a store entry. */
export const validSubject = (subject) =>
	typeof subject === "string" &&
	/^[A-Za-z0-9:._@-]{1,400}$/.test(subject) &&
	subject !== "." &&
	subject !== "..";
