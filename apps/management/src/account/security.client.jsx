// Passkeys, signed-in devices and recent activity on /instellingen: the components of @asafarim/app-auth. Bundled
// into bundle/account-security.js by scripts/build-account.mjs.
import { Activity, Passkeys, Sessions } from "@asafarim/app-auth/react";
import { createElement, Fragment } from "react";
import { createRoot } from "react-dom/client";

const mount = document.querySelector("[data-account-security]");
if (mount) {
	const props = {
		basePath: "/api/auth",
		locale: mount.dataset.lang,
		// adding or removing a passkey needs a recent sign-in, and then comes back here
		signInHref: "/login?opnieuw=1&next=%2Finstellingen",
	};
	createRoot(mount).render(createElement(Fragment, null, createElement(Passkeys, props), createElement(Sessions, props), createElement(Activity, props)));
}
