import { formatLocale } from "./workspace-i18n.mjs";

/**
 * Days as people in Belgium mean them (breinhap#156). A period runs from the first moment of its first day to
 * the last moment of its last day, in Belgian time, summer and winter. Stored values stay exact instants.
 */
const ZONE = "Europe/Brussels";
const parts = new Intl.DateTimeFormat("sv-SE", { timeZone: ZONE, dateStyle: "short", timeStyle: "medium" });
const HOUR = 3600_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const valid = (day) => {
	const parsed = new Date(`${day}T00:00:00.000Z`);
	return DAY.test(day) && !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === day;
};

/** The first instant of a Belgian day, or null for something that is not a day. */
export function dayStart(day) {
	if (!valid(day)) return null;
	const midnight = Date.parse(`${day}T00:00:00.000Z`);
	// Belgium is one or two hours ahead of UTC, and the clock never changes at midnight
	for (const ahead of [1, 2]) {
		const at = new Date(midnight - ahead * HOUR);
		if (parts.format(at) === `${day} 00:00:00`) return at;
	}
	return null;
}

/** The last instant of a Belgian day, or null. */
export function dayEnd(day) {
	if (!valid(day)) return null;
	const next = new Date(Date.parse(`${day}T00:00:00.000Z`) + 24 * HOUR).toISOString().slice(0, 10);
	const start = dayStart(next);
	return start ? new Date(+start - 1) : null;
}

/** The Belgian day of an instant, as a date field carries it ("2026-11-16"). */
export const dayOf = (value) => (value ? parts.format(new Date(value)).slice(0, 10) : "");

/** An instant as a day in the reader's language. */
export const showDay = (value) =>
	value ? new Date(value).toLocaleDateString(formatLocale(), { timeZone: ZONE }) : "";
