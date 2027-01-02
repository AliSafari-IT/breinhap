import { randomBytes, randomUUID } from "node:crypto";

import { DirectoryError, ROLES } from "./directory.mjs";

/**
 * The code a student starts with (breinhap#156). An adult makes it for a learner profile and hands it over;
 * typing it on breinhap.com/p/aanmelden opens that profile's missions. There is no student account and no
 * e-mail address. The rules, enforced here and repeated by the database (migration 015):
 *
 * - Only an administrator, or an adult whose CURRENT role and unrevoked link cover that learner (the same
 *   visibility as assigning, breinhap#25/#34), may make or stop a code.
 * - A code is 10 characters from an alphabet without look-alikes (50 bits), shown once, and stored only as a
 *   keyed tag (`tag`, an HMAC with the server's key). It works until an adult replaces or stops it, on any
 *   number of devices. Per learner one code works: making a new one stops the previous one.
 * - Whether a code still works is read on every student request (`active`), so stopping it, or archiving the
 *   profile, ends every session made with it at the next request. Stopping keeps the progress.
 * - Wrong and stopped codes get the same refusal (`code`). Guessing is limited per address by the caller.
 */

/** The alphabet: no I, O, 0 or 1, so a student can copy the code by eye. */
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 10;
const CODE = new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`);
const SUBJECT = /^[A-Za-z0-9:._@-]{1,400}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class LearnerCodeError extends Error {
	constructor(code) {
		super(`learnerCode.${code}`);
		this.code = code;
	}
}
const fail = (code) => {
	throw new LearnerCodeError(code);
};

/** A new code: `CODE_LENGTH` characters, uniformly drawn from the look-alike-free alphabet. */
export const newCode = () => {
	const bytes = randomBytes(CODE_LENGTH);
	let code = "";
	for (let i = 0; i < CODE_LENGTH; i += 1) code += ALPHABET[bytes[i] & 31];
	return code;
};

/** The code as the student types it: dashes and spaces fall away, letters are upper case. */
export const normalizeCode = (value) =>
	String(value ?? "")
		.toUpperCase()
		.replace(/[\s-]/g, "");

/** The code as the adult reads it out: grouped, so the student can copy it in one glance. */
export const displayCode = (code) => (CODE.test(code) ? `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}` : code);

const isAdult = (principal) =>
	Boolean(principal) &&
	typeof principal.sub === "string" &&
	SUBJECT.test(principal.sub) &&
	ROLES.includes(principal.role);

export class LearnerCodes {
	constructor({ directory, tag, clock }) {
		this.directory = directory;
		this.pool = directory.pool;
		this.workspace = directory.workspace;
		// the identity store's keyed tag: `tag(purpose, value)`
		this.tag = (code) => tag("learner-code", code);
		this.clock = clock;
	}
	async time(db = this.pool) {
		return this.clock
			? new Date(this.clock())
			: (await db.query("SELECT clock_timestamp() AS t")).rows[0].t;
	}
	async tx(work) {
		const db = await this.pool.connect();
		try {
			await db.query("BEGIN");
			const result = await work(db);
			await db.query("COMMIT");
			return result;
		} catch (error) {
			await db.query("ROLLBACK");
			throw error;
		} finally {
			db.release();
		}
	}
	async audit(db, actor, action, target, result = "done") {
		await this.directory.audit(actor, action, target, result, db);
	}

	/**
	 * The learner a code is for, through the directory's visibility: an administrator reaches every active
	 * learner of the workspace, any other adult only the learners their current role and links cover.
	 * Unknown, archived and out-of-scope learners all refuse `not_found`.
	 */
	async coveredLearner(principal, learnerId) {
		if (!isAdult(principal)) fail("forbidden");
		try {
			return await this.directory.learner(principal, learnerId);
		} catch (error) {
			if (error instanceof DirectoryError)
				await this.audit(this.pool, principal.sub, "learnercode.access", learnerId ?? "unknown", "refused");
			throw error;
		}
	}

	/** Stops the learner's working code, if there is one. Returns how many were stopped (0 or 1). */
	async end(db, learnerId, at) {
		const done = await db.query(
			"UPDATE learner_codes SET stopped_at = greatest($3, created_at) WHERE workspace_id = $1 AND learner_id = $2 AND stopped_at IS NULL",
			[this.workspace, learnerId, at],
		);
		return done.rowCount;
	}

	/** Makes the learner's code and stops the previous one. The plain code is returned once and never stored. */
	async create(principal, learnerId) {
		const learner = await this.coveredLearner(principal, learnerId);
		const code = newCode();
		await this.tx(async (db) => {
			// two adults at the same moment: one after the other, the last code works
			await db.query("SELECT 1 FROM learners WHERE workspace_id = $1 AND id = $2 FOR UPDATE", [this.workspace, learner.id]);
			const now = await this.time(db);
			await this.end(db, learner.id, now);
			await db.query(
				"INSERT INTO learner_codes (workspace_id, id, learner_id, code_tag, created_by, created_at) VALUES ($1, $2, $3, $4, $5, $6)",
				[this.workspace, randomUUID(), learner.id, this.tag(code), principal.sub, now],
			);
			await this.audit(db, principal.sub, "learnercode.create", learner.id);
		});
		return { code, learnerId: learner.id, learnerName: learner.displayName };
	}

	/** Stops the learner's code without making a new one. The progress stays. */
	async stop(principal, learnerId) {
		const learner = await this.coveredLearner(principal, learnerId);
		await this.tx(async (db) => {
			if (!(await this.end(db, learner.id, await this.time(db)))) fail("not_found");
			await this.audit(db, principal.sub, "learnercode.stop", learner.id);
		});
	}

	/** The working code a student typed: `{ id, learnerId, displayName }`, or the one refusal `code`. */
	async find(value) {
		const plain = normalizeCode(value);
		if (!CODE.test(plain)) fail("code");
		const { rows } = await this.pool.query(
			`SELECT c.id, c.learner_id AS "learnerId", l.display_name AS "displayName"
			 FROM learner_codes c
			 JOIN learners l ON l.workspace_id = c.workspace_id AND l.id = c.learner_id
			 WHERE c.workspace_id = $1 AND c.code_tag = $2 AND c.stopped_at IS NULL AND l.archived_at IS NULL`,
			[this.workspace, this.tag(plain)],
		);
		return rows[0] ?? fail("code");
	}

	/** What a session's code opens right now: the learner and since when the code works, or null. */
	async active(id) {
		if (!UUID.test(id ?? "")) return null;
		const { rows } = await this.pool.query(
			`SELECT c.learner_id AS "learnerId", l.display_name AS "displayName", l.school_year AS "schoolYear", c.created_at AS "since"
			 FROM learner_codes c
			 JOIN learners l ON l.workspace_id = c.workspace_id AND l.id = c.learner_id
			 WHERE c.workspace_id = $1 AND c.id = $2 AND c.stopped_at IS NULL AND l.archived_at IS NULL`,
			[this.workspace, id],
		);
		return rows[0] ?? null;
	}

	/** Since when each learner the principal may see has a working code (`since`, or null without one). */
	async states(principal) {
		if (!isAdult(principal)) fail("forbidden");
		const params = [this.workspace];
		const scope = this.directory.visibility(principal, "l", params);
		const { rows } = await this.pool.query(
			`SELECT l.id AS "learnerId", c.created_at AS "since"
			 FROM learners l
			 LEFT JOIN learner_codes c
			   ON c.workspace_id = l.workspace_id AND c.learner_id = l.id AND c.stopped_at IS NULL
			 WHERE l.workspace_id = $1 AND l.archived_at IS NULL AND ${scope}
			 ORDER BY l.display_name, l.id`,
			params,
		);
		return rows;
	}
}
