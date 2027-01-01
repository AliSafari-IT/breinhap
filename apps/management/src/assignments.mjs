import { randomUUID } from "node:crypto";
import { z } from "zod";

import { LINK_TARGETS, ROLE_CAPABILITIES } from "./directory.mjs";
import { publicationPack } from "./publishing.mjs";
import { contentHash } from "./practice/model.mjs";
import { SCHEMA_VERSION } from "./vendor/content-schema.mjs";

/**
 * Assigning active, reviewed publications to linked learners and groups (breinhap#34).
 *
 * An adult may assign only a publication that is currently active (so it came from an independently
 * approved revision, breinhap#33) and only to a learner or group their CURRENT role and links allow
 * (breinhap#25). Assigning does not grant publishing or review, and an administrator has no
 * `content.assign` capability.
 *
 * A parent may also give their OWN, unreviewed mission to their own child (breinhap#156, `assignPrivate`).
 * That is a private release: a frozen copy for that one learner, never a publication. Every read below
 * that is meant for somebody else (the choice of publications, the administrator's counts) reads
 * `content_publications` only; the giver's and the learner's reads use `assignment_sources`, which is both.
 *
 * The learner-facing method is deliberately capability-free: the future student service passes a
 * verified learner id, and this store applies the publication state, window, group membership and
 * current adult relationship at read time. Its result contains no learner names, group names or
 * membership lists, so one learner cannot learn anything about another.
 */

const DAY = 86400_000;
const MAX_WINDOW = 366 * DAY;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ADULT_ROLES = Object.freeze([
	"breinhap.parent",
	"breinhap.tutor",
	"breinhap.teacher",
]);
const OBJECT_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const KIND = Object.freeze(["learner", "group"]);

export class AssignmentError extends Error {
	constructor(code) {
		super(`assignment.${code}`);
		this.code = code;
	}
}
const fail = (code) => {
	throw new AssignmentError(code);
};

const date = (value) => {
	if (value === undefined || value === null || value === "") return null;
	const parsed = value instanceof Date ? value : new Date(value);
	if (Number.isNaN(parsed.getTime())) fail("invalid");
	return parsed;
};

/**
 * A bounded window: the start defaults to "now", the end is optional, and nothing may reach more than
 * one school year past the moment the assignment was created (`anchor`). The database repeats the
 * same bound, so an update can never stretch an old assignment past it either.
 */
const windowOf = (input, anchor, now) => {
	const notBefore = date(input.notBefore) ?? now;
	const availableUntil = date(input.availableUntil);
	if (availableUntil && availableUntil <= notBefore) fail("invalid");
	if (+notBefore > +anchor + MAX_WINDOW) fail("invalid");
	if (availableUntil && +availableUntil > +anchor + MAX_WINDOW) fail("invalid");
	return { notBefore, availableUntil };
};

const assignmentInput = z
	.object({
		publicationId: z.string().max(64),
		audienceKind: z.enum(KIND),
		audienceId: z.string().max(64),
		notBefore: z.union([z.string().max(64), z.date(), z.null()]).optional(),
		availableUntil: z.union([z.string().max(64), z.date(), z.null()]).optional(),
	})
	.strict();
const privateInput = z
	.object({
		objectId: z.string().max(80),
		learnerId: z.string().max(64),
		hash: z.string().max(64),
		confirmed: z.boolean(),
		notBefore: z.union([z.string().max(64), z.date(), z.null()]).optional(),
		availableUntil: z.union([z.string().max(64), z.date(), z.null()]).optional(),
	})
	.strict();
const changeInput = z
	.object({
		notBefore: z.union([z.string().max(64), z.date(), z.null()]).optional(),
		availableUntil: z.union([z.string().max(64), z.date(), z.null()]).optional(),
	})
	.strict();

/** A learner's done / not done on one assignment, from the aggregate `reach` returns. */
const statusOf = (row) => {
	if (row.missions > 0 && row.done >= row.missions)
		return { state: "finished", startedOn: row.startedOn, finishedOn: row.finishedOn };
	if (row.begun > 0) return { state: "started", startedOn: row.startedOn, finishedOn: null };
	return { state: "not_started", startedOn: null, finishedOn: null };
};

export class AssignmentStore {
	constructor({ directory, membership, clock }) {
		this.directory = directory;
		this.pool = directory.pool;
		this.workspace = directory.workspace;
		// `membership(sub)` is the trusted adult-membership reader (Redis). It is needed for the
		// learner read boundary, where there is no request principal to ask.
		this.membership = membership;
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
	async audit(db, actor, action, target) {
		await this.directory.audit(actor, `assignment.${action}`, target, "done", db);
	}

	/** Active publications an assigner may choose. It carries no sources or reviewer identity. */
	async publications(p) {
		await this.directory.require(p, "content.assign", "assignment.read");
		return (
			await this.pool.query(
				`SELECT p.id AS "publicationId", p.learning_object_id AS "objectId", p.revision,
				   p.pack_version AS "version", p.pack_hash AS "publicationHash",
				   p.published_at AS "publishedAt", lo.title, lo.subject, lo.grade,
				   lo.owner_sub = $2 AS own,
				   jsonb_array_length(p.pack -> 'objects' -> 0 -> 'missions') AS missions,
				   (SELECT sum((m ->> 'minutes')::numeric)::int FROM jsonb_array_elements(p.pack -> 'objects' -> 0 -> 'missions') m) AS minutes
				 FROM content_publications p
				 JOIN learning_objects lo
				   ON lo.workspace_id = p.workspace_id AND lo.id = p.learning_object_id
				 WHERE p.workspace_id = $1 AND p.state = 'active' AND lo.archived_at IS NULL
				 ORDER BY lo.title, lo.id`,
				[this.workspace, p.sub],
			)
		).rows;
	}

	/** One active publication with the mission as a student gets it, to look at before giving it. */
	async publication(p, id) {
		await this.directory.require(p, "content.assign", "assignment.read");
		if (!UUID.test(id ?? "")) fail("not_found");
		const { rows } = await this.pool.query(
			`SELECT p.id AS "publicationId", p.learning_object_id AS "objectId", p.revision, p.pack,
			   lo.title, lo.subject, lo.grade
			 FROM content_publications p
			 JOIN learning_objects lo ON lo.workspace_id = p.workspace_id AND lo.id = p.learning_object_id
			 WHERE p.workspace_id = $1 AND p.id = $2 AND p.state = 'active' AND lo.archived_at IS NULL`,
			[this.workspace, id],
		);
		const object = rows[0]?.pack?.objects?.[0];
		if (!object || object.schemaVersion !== SCHEMA_VERSION) fail("not_found");
		const { pack, ...row } = rows[0];
		return { ...row, object };
	}

	async targetVisible(p, kind, id) {
		// The role's link kind is the scope, even when a teacher can *see* the learners of a linked
		// group: a teacher assigns to groups, a parent to learners, a tutor to either.
		if (!(LINK_TARGETS[p.role] ?? []).includes(kind)) fail("not_found");
		if (kind === "learner") {
			// only a direct link counts: a learner seen through a group gets work through that group
			if (!UUID.test(id ?? "") || !(await this.directory.linkedLearners(p)).some((learner) => learner.id === id))
				fail("not_found");
			return;
		}
		const groups = await this.directory.groups(p);
		if (!groups.some((group) => group.id === id)) fail("not_found");
	}

	async adultCanRead(adultSub, kind, id, { private: own = false } = {}) {
		if (!this.membership) fail("unavailable");
		const member = await this.membership(adultSub);
		if (
			member?.active !== true ||
			!ADULT_ROLES.includes(member.role) ||
			!(LINK_TARGETS[member.role] ?? []).includes(kind) ||
			(own && !ROLE_CAPABILITIES[member.role].includes("content.give_private"))
		)
			return false;
		const column = kind === "learner" ? "learner_id" : "group_id";
		const { rowCount } = await this.pool.query(
			`SELECT 1 FROM adult_links
			 WHERE workspace_id = $1 AND adult_sub = $2 AND ${column} = $3 AND revoked_at IS NULL`,
			[this.workspace, adultSub, id],
		);
		return rowCount > 0;
	}

	stateOf(row, now) {
		if (row.revokedAt) return "revoked";
		if (row.publicationState !== "active") return row.publicationState;
		if (row.notBefore > now) return "scheduled";
		if (row.availableUntil && row.availableUntil <= now) return "expired";
		return "active";
	}

	/**
	 * The assigner's own assignments, including revoked history, for targets they may still read.
	 * Another adult's assignments and assignments to a target that is no longer linked are omitted.
	 */
	async list(p) {
		await this.directory.require(p, "content.assign", "assignment.read");
		const now = await this.time();
		const rows = (
			await this.pool.query(
				`SELECT a.id, a.publication_id AS "publicationId", a.learner_id AS "learnerId",
				   a.group_id AS "groupId", a.assigned_at AS "assignedAt",
				   a.not_before AS "notBefore", a.available_until AS "availableUntil",
				   a.revoked_at AS "revokedAt", a.version, p.private, p.learning_object_id AS "objectId",
				   p.pack_hash AS "publicationHash",
				   p.state AS "publicationState", p.pack_version AS "publicationVersion",
				   p.revision, CASE WHEN p.private THEN p.pack #>> '{objects,0,title}' ELSE lo.title END AS title,
				   CASE WHEN p.private THEN p.pack #>> '{objects,0,subject}' ELSE lo.subject END AS subject,
				   CASE WHEN p.private THEN (p.pack #>> '{objects,0,grade}')::int ELSE lo.grade END AS grade,
				   l.display_name AS "learnerName", g.name AS "groupName"
				 FROM content_assignments a
				 JOIN assignment_sources p
				   ON p.workspace_id = a.workspace_id AND p.id = coalesce(a.publication_id, a.private_release_id)
				 JOIN learning_objects lo
				   ON lo.workspace_id = p.workspace_id AND lo.id = p.learning_object_id
				 LEFT JOIN learners l
				   ON l.workspace_id = a.workspace_id AND l.id = a.learner_id
				 LEFT JOIN groups g
				   ON g.workspace_id = a.workspace_id AND g.id = a.group_id
				 WHERE a.workspace_id = $1 AND a.assigned_by = $2
				 ORDER BY a.assigned_at DESC, a.id`,
				[this.workspace, p.sub],
			)
		).rows;
		const visible = [];
		for (const row of rows) {
			const kind = row.learnerId ? "learner" : "group";
			const target = row.learnerId ?? row.groupId;
			if (!(await this.adultCanRead(p.sub, kind, target, { private: row.private }))) continue;
			visible.push({ ...row, kind, state: this.stateOf(row, now) });
		}
		return visible;
	}

	/**
	 * Done / not done for the assigner (breinhap#137). One bounded read over the progress table that
	 * selects only each mission's state and its two dates, never its answers, page or version. Per
	 * assignment the adult already sees in `list` (their own, target still linked through their
	 * current role), per learner it reaches now: the learner itself, or the group's current,
	 * unarchived members. A learner is `finished` when every mission of the publication is finished
	 * on that publication, `started` once any is begun. Dates leave as Belgian days ("2026-11-16"), so no
	 * time of day does.
	 *
	 * Returns the `list` rows, each with `learners: [{ learnerId, displayName, state, startedOn,
	 * finishedOn }]`.
	 */
	async listWithStatus(p) {
		const visible = await this.list(p);
		if (!visible.length) return visible;
		const byAssignment = new Map(visible.map((row) => [row.id, []]));
		for (const row of await this.reach([...byAssignment.keys()], { assignedBy: p.sub, names: true }))
			byAssignment.get(row.assignmentId).push({
				learnerId: row.learnerId,
				displayName: row.displayName,
				...statusOf(row),
			});
		return visible.map((row) => ({ ...row, learners: byAssignment.get(row.id) }));
	}

	/**
	 * What an administrator sees (breinhap#137): counts only, per publication, over the current
	 * (unrevoked) assignments whose assigner still holds the link. No learner, group or adult name,
	 * and no dates. What a parent made for their own child is not counted: its title is theirs.
	 */
	async statusCounts(p) {
		await this.directory.require(p, "learners.read_all", "assignment.status");
		const { rows } = await this.pool.query(
			`SELECT a.id, a.assigned_by AS "assignedBy", a.learner_id AS "learnerId",
			   a.group_id AS "groupId", a.publication_id AS "publicationId", p.revision,
			   p.state AS "publicationState", lo.title
			 FROM content_assignments a
			 JOIN content_publications p ON p.workspace_id = a.workspace_id AND p.id = a.publication_id
			 JOIN learning_objects lo ON lo.workspace_id = p.workspace_id AND lo.id = p.learning_object_id
			 WHERE a.workspace_id = $1 AND a.revoked_at IS NULL
			 ORDER BY lo.title, p.revision, a.publication_id`,
			[this.workspace],
		);
		const current = [];
		for (const row of rows) {
			const kind = row.learnerId ? "learner" : "group";
			if (await this.adultCanRead(row.assignedBy, kind, row.learnerId ?? row.groupId)) current.push(row);
		}
		const byPublication = new Map();
		for (const row of current) {
			if (!byPublication.has(row.publicationId))
				byPublication.set(row.publicationId, {
					publicationId: row.publicationId,
					title: row.title,
					revision: row.revision,
					publicationState: row.publicationState,
					assignments: 0,
					learners: 0,
					notStarted: 0,
					started: 0,
					finished: 0,
				});
			byPublication.get(row.publicationId).assignments++;
		}
		const publicationOf = new Map(current.map((row) => [row.id, row.publicationId]));
		if (current.length)
			for (const row of await this.reach([...publicationOf.keys()], { names: false })) {
				const counts = byPublication.get(publicationOf.get(row.assignmentId));
				const { state } = statusOf(row);
				counts.learners++;
				counts[state === "finished" ? "finished" : state === "started" ? "started" : "notStarted"]++;
			}
		return [...byPublication.values()];
	}

	/**
	 * The learners each assignment reaches now, with the aggregate of their progress on it. Only
	 * `state`, `started_at` and `finished_at` of the progress table are read, and only rows on the
	 * assignment's own publication hash and missions. Names only when asked for.
	 */
	async reach(assignmentIds, { assignedBy, names }) {
		const params = [this.workspace, assignmentIds];
		let owner = "";
		if (assignedBy !== undefined) {
			params.push(assignedBy);
			owner = `AND a.assigned_by = $${params.length}`;
		}
		const { rows } = await this.pool.query(
			`WITH target AS (
			   SELECT a.id AS assignment_id, a.workspace_id, p.pack_hash,
			     ARRAY(SELECT m ->> 'id' FROM jsonb_array_elements(p.pack -> 'objects' -> 0 -> 'missions') m) AS missions,
			     l.id AS learner_id${names ? ", l.display_name" : ""}
			   FROM content_assignments a
			   JOIN assignment_sources p ON p.workspace_id = a.workspace_id AND p.id = coalesce(a.publication_id, a.private_release_id)
			   JOIN learners l ON l.workspace_id = a.workspace_id AND l.archived_at IS NULL
			    AND (l.id = a.learner_id
			         OR EXISTS (SELECT 1 FROM group_learners gl
			                     JOIN groups g ON g.id = gl.group_id AND g.archived_at IS NULL
			                    WHERE gl.group_id = a.group_id AND gl.learner_id = l.id))
			   WHERE a.workspace_id = $1 AND a.id = ANY($2::uuid[]) ${owner}
			 )
			 SELECT t.assignment_id AS "assignmentId", t.learner_id AS "learnerId",
			   ${names ? 't.display_name AS "displayName",' : ""}
			   cardinality(t.missions) AS missions,
			   count(ap.state)::int AS begun,
			   count(ap.finished_at)::int AS done,
			   to_char(min(ap.started_at) AT TIME ZONE 'Europe/Brussels', 'YYYY-MM-DD') AS "startedOn",
			   to_char(max(ap.finished_at) AT TIME ZONE 'Europe/Brussels', 'YYYY-MM-DD') AS "finishedOn"
			 FROM target t
			 LEFT JOIN assignment_progress ap
			   ON ap.workspace_id = t.workspace_id AND ap.assignment_id = t.assignment_id
			  AND ap.learner_id = t.learner_id AND ap.publication_hash = t.pack_hash
			  AND ap.mission_id = ANY(t.missions)
			 GROUP BY t.assignment_id, t.learner_id, ${names ? "t.display_name, " : ""}t.missions
			 ORDER BY ${names ? "t.display_name, " : ""}t.learner_id`,
			params,
		);
		return rows;
	}

	/** Assigns one active publication to one linked learner or group. */
	async assign(p, input) {
		await this.directory.require(p, "content.assign", "assignment.create");
		const parsed = assignmentInput.safeParse(input);
		if (!parsed.success) fail("invalid");
		const { publicationId, audienceKind, audienceId } = parsed.data;
		if (!UUID.test(publicationId) || !UUID.test(audienceId)) fail("invalid");
		await this.targetVisible(p, audienceKind, audienceId);
		return this.tx(async (db) => {
			const now = await this.time(db);
			const publication = await db.query(
				`SELECT p.id FROM content_publications p
				 JOIN learning_objects lo
				   ON lo.workspace_id = p.workspace_id AND lo.id = p.learning_object_id
				 WHERE p.workspace_id = $1 AND p.id = $2 AND p.state = 'active'
				   AND lo.archived_at IS NULL
				 FOR SHARE OF p`,
				[this.workspace, publicationId],
			);
			if (!publication.rowCount) fail("not_found");
			const { notBefore, availableUntil } = windowOf(parsed.data, now, now);
			const id = randomUUID();
			try {
				await db.query(
					`INSERT INTO content_assignments
					   (workspace_id, id, publication_id, learner_id, group_id, assigned_by,
					    assigned_at, not_before, available_until, updated_at)
					 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $7)`,
					[
						this.workspace,
						id,
						publicationId,
						audienceKind === "learner" ? audienceId : null,
						audienceKind === "group" ? audienceId : null,
						p.sub,
						now,
						notBefore,
						availableUntil,
					],
				);
			} catch (error) {
				if (error.code === "23505") fail("exists");
				throw error;
			}
			await this.audit(
				db,
				p.sub,
				"create",
				`${publicationId}:${audienceKind}:${audienceId}`,
			);
			return { id, version: 1 };
		});
	}

	/** The adult's own mission as it would be given now, with the hash that says which version this is. */
	async privateMission(p, objectId, db = this.pool, lock = false) {
		await this.directory.require(p, "content.give_private", "assignment.read", db);
		if (typeof objectId !== "string" || !OBJECT_ID.test(objectId)) fail("not_found");
		// the draft first and then the object, the same order as saving and archiving
		if (lock)
			await db.query(
				`SELECT 1 FROM learning_object_drafts d JOIN learning_objects lo ON lo.workspace_id = d.workspace_id AND lo.id = d.learning_object_id
				 WHERE d.workspace_id = $1 AND d.learning_object_id = $2 AND lo.owner_sub = $3 FOR UPDATE OF d`,
				[this.workspace, objectId, p.sub],
			);
		const { rows } = await db.query(
			`SELECT lo.id AS "objectId", lo.title, lo.subject, lo.grade, d.content
			 FROM learning_objects lo
			 JOIN learning_object_drafts d ON d.workspace_id = lo.workspace_id AND d.learning_object_id = lo.id
			 WHERE lo.workspace_id = $1 AND lo.id = $2 AND lo.owner_sub = $3 AND lo.archived_at IS NULL
			 ${lock ? "FOR UPDATE OF lo, d" : ""}`,
			[this.workspace, objectId, p.sub],
		);
		if (!rows[0]) fail("not_found");
		const { content, ...row } = rows[0];
		// the same clean projection and checks as a publication; only the review is missing
		const pack = publicationPack(content, 1);
		return { ...row, pack, object: pack.objects[0], hash: contentHash(pack) };
	}

	/**
	 * Gives the adult's own, unreviewed mission to one learner linked to them directly. `hash` is the version
	 * they looked at and confirmed to have read: anything else is `stale`. An earlier version this learner
	 * still has is withdrawn in the same transaction; the same version again is `exists`.
	 */
	async assignPrivate(p, input) {
		await this.directory.require(p, "content.give_private", "assignment.create_private");
		const parsed = privateInput.safeParse(input);
		if (!parsed.success) fail("invalid");
		const { objectId, learnerId, hash, confirmed } = parsed.data;
		if (!UUID.test(learnerId)) fail("invalid");
		await this.targetVisible(p, "learner", learnerId);
		if (!confirmed) fail("unconfirmed");
		return this.tx(async (db) => {
			// the locked object keeps two tabs apart
			const mission = await this.privateMission(p, objectId, db, true);
			if (mission.hash !== hash) fail("stale");
			const now = await this.time(db);
			const { notBefore, availableUntil } = windowOf(parsed.data, now, now);
			const earlier = await db.query(
				`SELECT a.id, r.pack_hash AS hash, (a.available_until IS NULL OR a.available_until > $5) AS open
				 FROM content_assignments a
				 JOIN private_releases r ON r.workspace_id = a.workspace_id AND r.id = a.private_release_id
				 WHERE a.workspace_id = $1 AND r.learning_object_id = $2 AND a.learner_id = $3
				   AND a.assigned_by = $4 AND a.revoked_at IS NULL
				 FOR UPDATE OF a`,
				[this.workspace, objectId, learnerId, p.sub, now],
			);
			if (earlier.rows.some((row) => row.open && row.hash === hash)) fail("exists");
			for (const row of earlier.rows) await this.end(db, p, row.id, now);
			const release = randomUUID();
			await db.query(
				`INSERT INTO private_releases
				   (workspace_id, id, learning_object_id, learner_id, pack, pack_hash, given_by, given_at, read_confirmed_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $8)`,
				[this.workspace, release, objectId, learnerId, mission.pack, hash, p.sub, now],
			);
			const id = randomUUID();
			await db.query(
				`INSERT INTO content_assignments
				   (workspace_id, id, private_release_id, learner_id, assigned_by, assigned_at, not_before, available_until, updated_at)
				 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $6)`,
				[this.workspace, id, release, learnerId, p.sub, now, notBefore, availableUntil],
			);
			await this.audit(db, p.sub, "create_private", `${release}:learner:${learnerId}`);
			return { id, version: 1 };
		});
	}

	/** Changes the availability window; the target and publication never change. */
	async update(p, id, expectedVersion, input) {
		await this.directory.require(p, "content.assign", "assignment.update");
		if (!UUID.test(id ?? "") || !Number.isInteger(expectedVersion) || expectedVersion < 1)
			fail("not_found");
		const parsed = changeInput.safeParse(input);
		if (!parsed.success) fail("invalid");
		return this.tx(async (db) => {
			const row = (
				await db.query(
					`SELECT * FROM content_assignments
					 WHERE workspace_id = $1 AND id = $2 AND assigned_by = $3 AND revoked_at IS NULL
					 FOR UPDATE`,
					[this.workspace, id, p.sub],
				)
			).rows[0];
			if (!row) fail("not_found");
			if (row.version !== expectedVersion) fail("stale");
			// A known id is not authority: the target must still be in the adult's current scope.
			const kind = row.learner_id ? "learner" : "group";
			await this.targetVisible(p, kind, row.learner_id ?? row.group_id);
			const now = await this.time(db);
			const { notBefore, availableUntil } = windowOf(
				{
					notBefore:
						parsed.data.notBefore === undefined
							? row.not_before
							: parsed.data.notBefore,
					availableUntil:
						parsed.data.availableUntil === undefined
							? row.available_until
							: parsed.data.availableUntil,
				},
				row.assigned_at,
				now,
			);
			await db.query(
				`UPDATE content_assignments
				 SET not_before = $4, available_until = $5, updated_at = $6, version = version + 1
				 WHERE workspace_id = $1 AND id = $2 AND assigned_by = $3`,
				[this.workspace, id, p.sub, notBefore, availableUntil, now],
			);
			await this.audit(db, p.sub, "update", id);
			return { id, version: expectedVersion + 1 };
		});
	}

	/** Explicit removal. The row and its audit stay; learner access ends immediately. */
	async revoke(p, id) {
		await this.directory.require(p, "content.assign", "assignment.revoke");
		if (!UUID.test(id ?? "")) fail("not_found");
		return this.tx(async (db) => {
			const now = await this.time(db);
			await this.end(db, p, id, now);
			return { id };
		});
	}
	async end(db, p, id, now) {
		const done = await db.query(
			`UPDATE content_assignments
			 SET revoked_at = $4, revoked_by = $3, updated_at = $4, version = version + 1
			 WHERE workspace_id = $1 AND id = $2 AND assigned_by = $3 AND revoked_at IS NULL
			 RETURNING id`,
			[this.workspace, id, p.sub, now],
		);
		if (!done.rowCount) fail("not_found");
		await this.audit(db, p.sub, "revoke", id);
	}

	/**
	 * The learner read boundary. `learnerId` must already be verified by the caller. It returns only
	 * active publications explicitly assigned to this learner, or to an active group containing them,
	 * by an adult whose current role and link still allow that target. No names or group data leave
	 * this method.
	 */
	async availableForLearner(learnerId, { at } = {}) {
		if (!UUID.test(learnerId ?? "")) fail("not_found");
		if (!this.membership) fail("unavailable");
		const now = at ? date(at) : await this.time();
		if (!now) fail("invalid");
		const rows = (
			await this.pool.query(
				`SELECT a.id AS "assignmentId", a.assigned_by AS "assignedBy",
				   a.learner_id AS "learnerId", a.group_id AS "groupId",
				   a.not_before AS "notBefore", a.available_until AS "availableUntil",
				   p.id AS "publicationId", p.learning_object_id AS "objectId", p.private,
				   p.revision, p.pack_version AS "version", p.pack_hash AS "publicationHash",
				   p.pack, lo.title, lo.subject, lo.grade
				 FROM content_assignments a
				 JOIN assignment_sources p
				   ON p.workspace_id = a.workspace_id AND p.id = coalesce(a.publication_id, a.private_release_id) AND p.state = 'active'
				 JOIN learning_objects lo
				   ON lo.workspace_id = p.workspace_id AND lo.id = p.learning_object_id
				  AND lo.archived_at IS NULL
				  AND (NOT p.private OR lo.owner_sub = a.assigned_by)
				 WHERE a.workspace_id = $1 AND a.revoked_at IS NULL
				   AND a.not_before <= $2
				   AND (a.available_until IS NULL OR a.available_until > $2)
				   AND EXISTS (SELECT 1 FROM learners l
				                WHERE l.workspace_id = a.workspace_id AND l.id = $3
				                  AND l.archived_at IS NULL)
				   AND (
				     (a.learner_id = $3
				       AND EXISTS (SELECT 1 FROM adult_links al
				                    WHERE al.workspace_id = a.workspace_id AND al.adult_sub = a.assigned_by
				                      AND al.learner_id = $3 AND al.revoked_at IS NULL))
				     OR
				     (a.group_id IS NOT NULL
				       AND EXISTS (SELECT 1 FROM group_learners gl
				                    JOIN groups g ON g.id = gl.group_id
				                      AND g.workspace_id = a.workspace_id AND g.archived_at IS NULL
				                    WHERE gl.group_id = a.group_id AND gl.learner_id = $3)
				       AND EXISTS (SELECT 1 FROM adult_links al
				                    WHERE al.workspace_id = a.workspace_id AND al.adult_sub = a.assigned_by
				                      AND al.group_id = a.group_id AND al.revoked_at IS NULL))
				   )
				 ORDER BY lo.title, p.id, a.not_before`,
				[this.workspace, now, learnerId],
			)
		).rows;
		const byPublication = new Map();
		for (const row of rows) {
			const kind = row.learnerId ? "learner" : "group";
			const target = row.learnerId ?? row.groupId;
			if (!(await this.adultCanRead(row.assignedBy, kind, target, { private: row.private }))) continue;
			// what the child gets is the copy that was given, also when its maker changes the mission later
			if (row.private) Object.assign(row, (({ title, subject, grade }) => ({ title, subject, grade }))(row.pack.objects[0]));
			if (!byPublication.has(row.publicationId)) {
				const missions = row.pack?.objects?.[0]?.missions ?? [];
				byPublication.set(row.publicationId, {
					publicationId: row.publicationId,
					objectId: row.objectId,
					revision: row.revision,
					version: row.version,
					publicationHash: row.publicationHash,
					title: row.title,
					subject: row.subject,
					grade: row.grade,
					// made by the adult themself and not reviewed: the student's pages say so
					private: row.private,
					// what a student needs to choose (breinhap#136); never names or group data
					assignmentId: row.assignmentId,
					missions: missions.length,
					minutes: missions.reduce((sum, m) => sum + (Number.isInteger(m.minutes) ? m.minutes : 0), 0),
					notBefore: row.notBefore,
					availableUntil: row.availableUntil,
				});
			}
		}
		return [...byPublication.values()];
	}

	/**
	 * One assignment by opaque id, but only when it is in the learner's own available list, with the
	 * clean delivery pack for the player. An unknown, unassigned, expired, withdrawn or foreign id is
	 * the same `not_found`, so an id reveals nothing by being tried. The adult's role may be shown
	 * ("van je leerkracht"); their name and subject never leave this method.
	 */
	async assignmentForLearner(learnerId, assignmentId, { at } = {}) {
		if (!UUID.test(assignmentId ?? "")) fail("not_found");
		const entry = (await this.availableForLearner(learnerId, { at })).find((row) => row.assignmentId === assignmentId);
		if (!entry) fail("not_found");
		const { rows } = await this.pool.query(
			`SELECT p.pack, a.assigned_by
			 FROM content_assignments a
			 JOIN assignment_sources p
			   ON p.workspace_id = a.workspace_id AND p.id = coalesce(a.publication_id, a.private_release_id) AND p.state = 'active'
			 WHERE a.workspace_id = $1 AND a.id = $2 AND a.revoked_at IS NULL`,
			[this.workspace, assignmentId],
		);
		const object = rows[0]?.pack?.objects?.[0];
		if (!object || object.schemaVersion !== SCHEMA_VERSION) fail("not_found");
		const member = await this.membership(rows[0].assigned_by);
		return {
			...entry,
			object,
			assignedRole: ADULT_ROLES.includes(member?.role ?? "") ? member.role : undefined,
		};
	}

	/**
	 * One publication by opaque id, but only when it is in the learner's own available list. An
	 * unassigned, withdrawn or expired id is indistinguishable from an unknown one.
	 */
	async publicationForLearner(learnerId, publicationId, { at } = {}) {
		if (!UUID.test(publicationId ?? "")) fail("not_found");
		const available = await this.availableForLearner(learnerId, { at });
		const found = available.find((row) => row.publicationId === publicationId);
		if (!found) fail("not_found");
		return found;
	}
}
