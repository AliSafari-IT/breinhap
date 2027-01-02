// breinhap#156 against a real Postgres: the code a student starts with. Only an administrator or a covering
// adult makes or stops a code; only a keyed tag is stored; the code works again and again until it is replaced,
// stopped or the profile is archived; per learner one code works. Everything that does not work answers the same
// refusal, and the database refuses to erase, reopen or rewrite a code.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import pg from "pg";

import { migrate } from "../src/db.mjs";
import { Directory, DirectoryError } from "../src/directory.mjs";
import { displayCode, LearnerCodeError, LearnerCodes, normalizeCode } from "../src/learner-codes.mjs";

let admin;
let pool;
const database = `breinhap_learner_codes_${randomBytes(6).toString("hex")}`;
let now = Date.UTC(2027, 0, 2, 12);
const DAY = 86_400_000;

before(async () => {
	if (!process.env.POSTGRES_TEST_URL)
		throw new Error("Use pnpm --filter @breinhap/management test, or set POSTGRES_TEST_URL for this suite");
	admin = new pg.Client({ connectionString: process.env.POSTGRES_TEST_URL });
	await admin.connect();
	await admin.query(`CREATE DATABASE ${database}`);
	const url = new URL(process.env.POSTGRES_TEST_URL);
	url.pathname = `/${database}`;
	pool = new pg.Pool({ connectionString: url.toString(), max: 8 });
	pool.on("error", () => {}); // idle connections end when the test database is dropped
	await migrate(pool);
	await migrate(pool); // a second run (another replica) applies nothing twice
});
after(async () => {
	await pool?.end();
	await admin?.query(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
	await admin?.end();
});

const refusal = async (promise) => {
	try {
		await promise;
	} catch (error) {
		if (error instanceof LearnerCodeError || error instanceof DirectoryError) return error.code;
		throw error;
	}
	return "ok";
};

let n = 0;
const as = (role) => ({ sub: `test:${role}-${n++}`, role: `breinhap.${role}` });
const boss = as("admin");
const tag = (purpose, value) => createHmac("sha256", "test key").update(`${purpose}:${value}`).digest("base64url");
const service = (directory) => new LearnerCodes({ directory, tag, clock: () => now });

/** A workspace with two learners and one group holding the second. */
async function setup() {
	const directory = await new Directory({ pool, workspace: `w-${randomBytes(4).toString("hex")}` }).ready();
	const lina = await directory.createLearner(boss, { displayName: "Lina", schoolYear: 3 });
	const bram = await directory.createLearner(boss, { displayName: "Bram", schoolYear: 4 });
	const group = await directory.createGroup(boss, { name: "3B" });
	await directory.addToGroup(boss, { groupId: group, learnerId: bram });
	return { directory, codes: service(directory), lina, bram, group };
}

test("a code is ten characters from the unambiguous alphabet, shown grouped, and only its keyed tag is stored", async () => {
	const { directory, codes, lina } = await setup();
	assert.equal(normalizeCode(" k7m2-p9qx-4t "), "K7M2P9QX4T");
	const made = await codes.create(boss, lina);
	assert.match(made.code, /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{10}$/);
	assert.deepEqual([made.learnerId, made.learnerName], [lina, "Lina"]);
	assert.equal(displayCode(made.code), `${made.code.slice(0, 4)}-${made.code.slice(4, 8)}-${made.code.slice(8)}`);
	const { rows } = await pool.query("SELECT * FROM learner_codes WHERE workspace_id = $1", [directory.workspace]);
	assert.equal(rows.length, 1);
	assert.equal(rows[0].code_tag, tag("learner-code", made.code));
	assert.ok(!JSON.stringify(rows).includes(made.code));
	const audit = JSON.stringify((await pool.query("SELECT * FROM audit_events WHERE workspace_id = $1", [directory.workspace])).rows);
	assert.ok(audit.includes("learnercode.create"));
	assert.ok(!audit.includes(made.code) && !audit.includes(displayCode(made.code)));
});

test("the same code works again and again, also a year later; the learner is read fresh every time", async () => {
	const { codes, lina } = await setup();
	const { code } = await codes.create(boss, lina);
	const found = await codes.find(displayCode(code).toLowerCase());
	assert.deepEqual([found.learnerId, found.displayName], [lina, "Lina"]);
	now += 365 * DAY;
	assert.equal((await codes.find(code)).id, found.id);
	const active = await codes.active(found.id);
	assert.deepEqual([active.learnerId, active.displayName, active.schoolYear, +active.since], [lina, "Lina", 3, now - 365 * DAY]);
	for (const id of [undefined, "", "x", "00000000-0000-4000-8000-000000000000"]) assert.equal(await codes.active(id), null);
});

test("making a new code, stopping it and archiving the profile end the earlier code; all answer like a wrong code", async () => {
	const { directory, codes, lina, bram } = await setup();
	const first = await codes.create(boss, lina);
	const { id } = await codes.find(first.code);
	const second = await codes.create(boss, lina);
	assert.notEqual(second.code, first.code);
	assert.equal(await codes.active(id), null);
	const other = await codes.create(boss, bram);
	await codes.stop(boss, lina);
	assert.equal(await refusal(codes.stop(boss, lina)), "not_found", "nothing left to stop");
	const archived = await codes.create(boss, lina);
	const session = (await codes.find(archived.code)).id;
	await directory.archiveLearner(boss, lina);
	assert.equal(await codes.active(session), null);
	const erased = await pool.query("SELECT display_name FROM learners WHERE id = $1", [lina]);
	assert.equal(erased.rows[0].display_name, "-", "an administrator's archive erases the name too");
	for (const code of [first.code, second.code, archived.code, "ABCDEFGHJK", "", null, "kort", "O0I1O0I1O0", "A".repeat(500)])
		assert.equal(await refusal(codes.find(code)), "code", String(code));
	assert.equal((await codes.find(other.code)).learnerId, bram, "another learner's code is untouched");
	const { rows } = await pool.query("SELECT count(*)::int AS n, count(stopped_at)::int AS stopped FROM learner_codes WHERE learner_id = $1", [lina]);
	assert.deepEqual(rows[0], { n: 3, stopped: 3 });
});

test("two adults making a code at the same moment: exactly one code works", async () => {
	const { codes, lina } = await setup();
	const made = await Promise.all(Array.from({ length: 5 }, () => codes.create(boss, lina)));
	const works = await Promise.all(made.map((m) => refusal(codes.find(m.code))));
	assert.deepEqual(works.sort(), ["code", "code", "code", "code", "ok"]);
});

test("an adult whose current role and link cover the learner makes and stops the code; without it they learn nothing", async () => {
	const { directory, codes, lina, bram, group } = await setup();
	const parent = as("parent");
	const teacher = as("teacher");
	const link = await directory.link(boss, parent, { learnerId: lina });
	await directory.link(boss, teacher, { groupId: group });
	const { code } = await codes.create(parent, lina);
	await codes.create(teacher, bram);
	for (const [who, learner] of [[parent, bram], [teacher, lina], [as("parent"), lina], [boss, "00000000-0000-4000-8000-000000000000"]]) {
		assert.equal(await refusal(codes.create(who, learner)), "not_found");
		assert.equal(await refusal(codes.stop(who, learner)), "not_found");
	}
	for (const nobody of [null, { sub: "x", role: "breinhap.student" }, { sub: "", role: "breinhap.parent" }]) {
		assert.equal(await refusal(codes.create(nobody, lina)), "forbidden");
		assert.equal(await refusal(codes.stop(nobody, lina)), "forbidden");
	}
	// the list shows only since when a code works, and only for the adult's own learners
	assert.deepEqual((await codes.states(parent)).map((s) => [Object.keys(s).sort().join(), s.learnerId, +s.since]), [["learnerId,since", lina, now]]);
	assert.equal((await codes.states(boss)).length, 2);
	await codes.stop(parent, lina);
	assert.equal((await codes.states(parent))[0].since, null);
	assert.equal(await refusal(codes.find(code)), "code");
	await directory.unlink(boss, link);
	assert.equal(await refusal(codes.create(parent, lina)), "not_found");
});

test("nothing crosses the workspace boundary, and the database keeps its history", async () => {
	const a = await setup();
	const b = await setup();
	const { code } = await a.codes.create(boss, a.lina);
	const { id } = await a.codes.find(code);
	assert.equal(await refusal(b.codes.find(code)), "code");
	assert.equal(await b.codes.active(id), null);
	const insert = (workspace, learner) =>
		pool.query("INSERT INTO learner_codes (workspace_id, id, learner_id, code_tag, created_by) VALUES ($1, gen_random_uuid(), $2, $3, 'someone')", [workspace, learner, randomBytes(32).toString("base64url")]);
	await assert.rejects(insert(b.directory.workspace, a.lina), /another workspace or is archived/);
	await assert.rejects(insert(a.directory.workspace, a.lina), /learner_codes_one_active/);
	await assert.rejects(pool.query("DELETE FROM learner_codes WHERE id = $1", [id]), /keep their history/);
	await assert.rejects(pool.query("UPDATE learner_codes SET learner_id = $2 WHERE id = $1", [id, a.bram]), /keeps its learner/);
	await a.codes.stop(boss, a.lina);
	await assert.rejects(pool.query("UPDATE learner_codes SET stopped_at = NULL WHERE id = $1", [id]), /is final/);
});
