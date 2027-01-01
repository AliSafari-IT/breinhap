/**
 * The demo banner shared by breinhap.com (apps/web), management and the learner pages (apps/management): Breinhap
 * is not operational yet. demo-banner.js lets a visitor close it until the next browser window or the next day.
 * It sits here next to theme.css because both images copy their shared files from apps/site.
 */
const TEXT = {
  nl: ["Breinhap is nog niet operationeel. Dit is een demo die tegen 2028 klaar is.", "Demomelding", "Demomelding sluiten"],
  en: ["Breinhap is not yet operational. This is a demo, to be completed by 2028.", "Demo notice", "Close demo notice"],
  fr: ["Breinhap n’est pas encore opérationnel. Ceci est une démo, qui sera achevée d’ici 2028.", "Avis de démo", "Fermer l’avis de démo"],
  de: ["Breinhap ist noch nicht in Betrieb. Dies ist eine Demo, die bis 2028 fertiggestellt wird.", "Demo-Hinweis", "Demo-Hinweis schließen"],
};

/** For <head>. The script is not deferred: a closed banner must stay hidden from the first paint. */
export const demoBannerHead = (base = "/") =>
  `<link rel="stylesheet" href="${base}demo-banner.css"><script src="${base}demo-banner.js"></script>`;

/** Right after the skip link, above the page's header. */
export function demoBanner(lang) {
  const [text, label, close] = TEXT[lang] ?? TEXT.nl;
  return `<section class="demo-banner" aria-label="${label}"><p>${text}</p><button type="button" class="demo-banner-close" data-demo-close aria-label="${close}" title="${close}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/></svg></button></section>`;
}
