import assert from "node:assert/strict";
import { test } from "node:test";
import { createManagementServer } from "../src/server.mjs";
import { stopServer, untilReady } from "../src/startup.mjs";

const listen = (server, port) => new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));

test("a late dependency is retried with a capped delay, and the log holds no message", async (t) => {
	const log = t.mock.method(console, "error", () => {});
	const delays = [];
	let calls = 0;
	let waiting = 0;
	const value = await untilReady(
		async () => {
			if (++calls <= 7) throw new TypeError("secret-address", { cause: { code: "ECONNREFUSED" } });
			return "identity";
		},
		{ onWaiting: () => waiting++, sleep: async (ms) => delays.push(ms / 1000) },
	);
	assert.equal(value, "identity");
	assert.deepEqual(delays, [1, 2, 4, 8, 16, 30, 30]);
	assert.equal(waiting, 1);
	const lines = log.mock.calls.map((call) => call.arguments.join(" ")).join("\n");
	assert.match(lines, /ECONNREFUSED/);
	assert.doesNotMatch(lines, /secret-address/);
});

test("no waiting page when the first attempt succeeds", async () => {
	const value = await untilReady(async () => "identity", { onWaiting: () => assert.fail("not waiting") });
	assert.equal(value, "identity");
});

test("while waiting it stays closed, then the port is free for the real server", async () => {
	const closed = createManagementServer({});
	await listen(closed, 0);
	const { port } = closed.address();
	const response = await fetch(`http://127.0.0.1:${port}/healthz`);
	await response.text();
	await stopServer(closed);
	const next = createManagementServer({});
	await listen(next, port);
	await stopServer(next);
});
