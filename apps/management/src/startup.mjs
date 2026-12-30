/**
 * Runs `connect` until it succeeds (breinhap#150). After a server reboot management can start before core-api, identity
 * or Redis; one failed attempt used to keep it closed until somebody restarted the container.
 * `onWaiting` runs once, after the first failure.
 */
export async function untilReady(
	connect,
	{ onWaiting = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {},
) {
	for (let attempt = 1; ; attempt++) {
		try {
			return await connect();
		} catch (error) {
			const seconds = Math.min(2 ** (attempt - 1), 30);
			// the code only: a message can hold an address or a credential
			const reason = error?.cause?.code ?? error?.code ?? error?.name ?? "unknown";
			console.error(`Management identity unavailable (${reason}); access remains closed, retrying in ${seconds}s`);
			if (attempt === 1) await onWaiting();
			await sleep(seconds * 1000);
		}
	}
}

/** Stops a server and frees its port; a request still running after two seconds is cut off. */
export async function stopServer(server) {
	const timer = setTimeout(() => server.closeAllConnections(), 2_000);
	await new Promise((resolve) => server.close(resolve));
	clearTimeout(timer);
}
