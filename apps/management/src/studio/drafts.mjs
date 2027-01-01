import { randomUUID } from "node:crypto";
import { ContentError } from "../content.mjs";

/**
 * Missions being made step by step (breinhap#156). A draft is the form as typed, so it may be incomplete; it
 * is not a learning object, and nobody but its maker can read it. Somebody else's draft is `not_found`.
 */
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const MAX_DRAFTS = 50;
const fail = (code) => {
	throw new ContentError(code);
};
const COLUMNS = `id, learning_object_id AS "objectId", object_version AS "objectVersion", fields, version, updated_at AS "updatedAt"`;

export class StudioDrafts {
	constructor({ directory }) {
		this.directory = directory;
		this.pool = directory.pool;
		this.workspace = directory.workspace;
	}

	async list(p) {
		await this.directory.require(p, "content.author", "studio.list");
		const { rows } = await this.pool.query(
			`SELECT ${COLUMNS} FROM studio_drafts WHERE workspace_id = $1 AND owner_sub = $2 ORDER BY updated_at DESC, id`,
			[this.workspace, p.sub],
		);
		return rows;
	}

	async get(p, id) {
		await this.directory.require(p, "content.author", "studio.read");
		if (!UUID.test(id ?? "")) fail("not_found");
		const { rows } = await this.pool.query(
			`SELECT ${COLUMNS} FROM studio_drafts WHERE workspace_id = $1 AND id = $2 AND owner_sub = $3`,
			[this.workspace, id, p.sub],
		);
		return rows[0] ?? fail("not_found");
	}

	/** Starts a draft. Changing an object that is already being changed goes on with that draft. */
	async create(p, fields, object = null) {
		await this.directory.require(p, "content.author", "studio.create");
		return this.directory.transaction(async (db) => {
			// one at a time per maker, so the limit and "already being changed" hold for two tabs as well
			await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`studio:${this.workspace}:${p.sub}`]);
			const own = await db.query(
				`SELECT id, learning_object_id AS "objectId" FROM studio_drafts WHERE workspace_id = $1 AND owner_sub = $2`,
				[this.workspace, p.sub],
			);
			const open = object && own.rows.find((row) => row.objectId === object.id);
			if (open) return open.id;
			if (own.rows.length >= MAX_DRAFTS) fail("limit");
			const id = randomUUID();
			await db.query(
				"INSERT INTO studio_drafts (workspace_id, id, owner_sub, learning_object_id, object_version, fields) VALUES ($1, $2, $3, $4, $5, $6)",
				[this.workspace, id, p.sub, object?.id ?? null, object?.version ?? null, fields],
			);
			return id;
		});
	}

	/** Saves over version `expected`; `stale` when another tab saved in between. */
	async save(p, id, expected, fields) {
		await this.get(p, id);
		const { rows } = await this.pool.query(
			`UPDATE studio_drafts SET fields = $5, version = version + 1, updated_at = now()
			 WHERE workspace_id = $1 AND id = $2 AND owner_sub = $3 AND version = $4 RETURNING ${COLUMNS}`,
			[this.workspace, id, p.sub, Number.isSafeInteger(expected) ? expected : 0, fields],
		);
		return rows[0] ?? fail("stale");
	}

	async remove(p, id) {
		await this.get(p, id);
		await this.pool.query("DELETE FROM studio_drafts WHERE workspace_id = $1 AND id = $2 AND owner_sub = $3", [this.workspace, id, p.sub]);
	}
}
