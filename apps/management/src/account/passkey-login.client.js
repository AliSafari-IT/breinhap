// The passkey button on /login. Bundled into bundle/passkey-login.js by scripts/build-account.mjs. The page works
// without it: the button stays hidden and the e-mail code remains.
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";

const box = document.querySelector("[data-passkey-login]");
const button = box?.querySelector("button");
const error = box?.querySelector('[role="alert"]');

const post = (route, body) =>
	fetch(`/api/auth/passkey/login/${route}`, {
		method: "POST",
		credentials: "same-origin",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
const show = (text) => {
	error.textContent = text;
	error.hidden = !text;
};

if (box && browserSupportsWebAuthn()) {
	box.hidden = false;
	button.addEventListener("click", async () => {
		button.disabled = true;
		show("");
		try {
			const asked = await post("options", {});
			if (!asked.ok) return show(box.dataset.unavailable);
			const { options } = await asked.json();
			let response;
			try {
				response = await startAuthentication({ optionsJSON: options });
			} catch {
				// closed, timed out or no passkey here: browsers don't say which
				return show(box.dataset.refused);
			}
			const checked = await post("verify", { response });
			if (!checked.ok) return show(checked.status >= 500 ? box.dataset.unavailable : box.dataset.refused);
			// written by the server from its own list of local pages (safeNext)
			location.assign(box.dataset.next);
		} catch {
			show(box.dataset.unavailable);
		} finally {
			button.disabled = false;
		}
	});
}
