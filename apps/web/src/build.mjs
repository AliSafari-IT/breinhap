import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { demoBanner, demoBannerHead } from "../../site/src/demo-banner.mjs";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
// BREINHAP_WEB_DIST lets the tests build a second copy (with the other flag) next to the real one
const dist = process.env.BREINHAP_WEB_DIST || join(root, "dist");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const { version } = pkg;
/**
 * breinhap#138: the student entry (navbar and home page, to /p/mijn) and the navbar's same-origin /p/session probe
 * exist only once the edge sends breinhap.com/p to the management container's learner handler. Without that route
 * /p is this site's own 404, so the links are not built at all. The switch is committed (package.json
 * "breinhap.studentRoute"), so an image built from one commit is always the same; BREINHAP_STUDENT_ROUTE=1 or 0
 * overrides it for a local or test build only.
 */
const studentRoute = process.env.BREINHAP_STUDENT_ROUTE === undefined ? pkg.breinhap?.studentRoute === true : process.env.BREINHAP_STUDENT_ROUTE === "1";
const STUDENT_HOME = "/p/mijn";
const shared = join(root, "../site");
const origin = "https://breinhap.com";
/** Sign in and registration are management's pages: the navbar goes straight there, in the page's language. */
const MANAGEMENT = "https://management.breinhap.com";

/**
 * breinhap.com in Belgium's three languages plus English, like asafarim.site: Dutch at /, then /en/, /fr/ and
 * /de/. The Android site (breinhap.asafarim.site) only has Dutch and English pages, so French and German visitors
 * are sent to its English ones.
 */
const LANGUAGES = ["nl", "en", "fr", "de"];
const pathOf = (lang) => (lang === "nl" ? "/" : `/${lang}/`);
const LANGUAGE_NAMES = { nl: "Nederlands", en: "English", fr: "Français", de: "Deutsch" };
const HTML_LANG = { nl: "nl-BE", en: "en", fr: "fr-BE", de: "de-BE" };
const OG_LOCALE = { nl: "nl_BE", en: "en_GB", fr: "fr_BE", de: "de_BE" };
const androidLang = (lang) => (lang === "nl" ? "nl" : "en");
const LEGAL_PATHS = {
  nl: ["privacy", "voorwaarden", "cookies", "account-verwijderen"],
  en: ["en/privacy", "en/terms", "en/cookies", "en/delete-account"],
};

const copy = {
  nl: {
    free: "Breinhap is en blijft volledig gratis: er is geen enkele geldtransactie tussen gebruikers en Breinhap, voor geen enkel niveau en geen enkel jaar.", settings: "Instellingen", skip: "Naar de inhoud", theme: "Donker thema", mainNav: "Hoofdmenu", languageLabel: "Taal · Langue · Sprache · Language",
    studentSignIn: "Leerling aanmelden", studentMine: "Mijn opdrachten",
    login: "Aanmelden", register: "Account aanmaken", account: "Account", manage: "Breinhap beheer", myAccount: "Mijn account", switchAccount: "Wissel van account", legalNav: "Juridisch",
    title: "Leren in kleine happen.", intro: "Een rustige plek om te beginnen, één kleine stap tegelijk.",
    badge: "Opdrachten op het web", notice: "Kreeg je een code van je ouder, begeleider of leerkracht? Kies dan Leerling aanmelden en typ je code (vanaf 13 jaar). Hieronder kun je uitproberen hoe Breinhap werkt, met voorbeeldmissies.",
    text: "Breinhap helpt je om te starten met studeren. Korte missies, duidelijke stappen en ruimte om op je eigen tempo te leren.",
    next: "Wat je straks kunt verwachten", cards: [
      ["Eén korte missie", "Een behapbare stap die past bij de tijd en energie die je hebt."],
      ["Een vast ritme", "Opwarmen, leren, doen en checken. Je weet steeds wat er komt."],
      ["Zonder tijdsdruk", "Geen streaks of straf voor een pauze. Je begint wanneer jij er klaar voor bent."],
    ],
    example: {"title": "Probeer Breinhap", "lead": "Kies je school, je jaar en een vak, en doe een korte missie, net zoals in de app. Er is geen timer en niets wordt bewaard of verstuurd.", "noscript": "Dit heeft JavaScript nodig. De Android-app werkt zonder.", "ui": {"year": "{n}de jaar", "year1": "1ste jaar", "stepOf": "Stap {n} van {total}", "qCity": "In welke gemeente is je school?", "qSchool": "Welke school?", "qYear": "In welk jaar zit je?", "qRichting": "Welke richting volg je?", "noCity": "Mijn gemeente staat er niet bij", "noSchool": "Mijn school staat er niet bij", "noRichting": "Mijn richting staat er niet bij", "emptyRichting": "Voor dit jaar kennen we de richtingen nog niet. Je ziet dan alle vakken die er al zijn.", "back": "Terug", "search": "Zoeken", "studyWhat": "Wat wil je nu studeren?", "readAloud":"Voorlezen","stopReading":"Stop","voice":"Voorleesstem","voiceRecorded":"opgenomen stem","voiceDevice":"Stem van je browser","clipMissing":"Voor deze tekst is er nog geen opname. Je browser leest hem voor.","clipFailed":"De opgenomen stem kon niet starten. Probeer opnieuw.","vakGroup": "Vakken", "soon": "Binnenkort", "noCourses": "Voor jouw vakken staan er nog geen missies in deze versie.", "howMuch": "Hoeveel tijd heb je?", "minutes": "{n} minuten", "missionMeta": "{n} minuten · 4 stappen · geen tijdsdruk", "startMission": "Start — {n} min", "noneFit": "Geen missie past in 2 minuten. Kies wat meer tijd, of neem een pauze. Dat mag ook.", "noneLeft": "Er is geen missie voor dit vak die in deze tijd past. Kies wat meer tijd of een ander vak.", "otherSubject": "Ander vak", "changeProfile": "Andere school of ander jaar", "next": "Verder", "finish": "Klaar", "right": "Klopt.", "notYet": "Nog niet.", "stepsLabel": "Stappen", "steps": {"Opwarmen": "Opwarmen", "Leren": "Leren", "Doen": "Doen", "Check": "Check"}, "count": "{n} van {total}", "lastQuestion": "Laatste vraag.", "example": "Voorbeeld:", "options": "Antwoorden", "items": "Kies in volgorde", "yourOrder": "Jouw volgorde", "orderHelp": "Tik de onderdelen aan in de juiste volgorde.", "check": "Controleer", "clear": "Opnieuw kiezen", "done": "Missie klaar.", "score": "Je had {n} van de {total} vragen juist.", "scoreNone": "Je hebt {total} vragen geoefend. Lees de uitleg nog eens rustig na.", "mistake": "Veelgemaakte fout", "outro": "Zo werkt het in de app. Kies een ander vak of probeer een andere tijd.", "backToStart": "Terug naar start", "lang": "nl", "vakken": {}}},
    android: "Begonnen als Android-app", androidText: "De Android-app is het vertrekpunt. Nu maken we stap voor stap ook ruimte voor leren in je browser.",
    link: "Meer over Breinhap en Android", privacy: "Privacy", terms: "Voorwaarden", cookies: "Cookies", deletion: "Je gegevens verwijderen",
    footer: "Kleine stappen. Op jouw tempo.", missing: "Deze pagina bestaat nog niet.", back: "Terug naar Breinhap",
  },
  en: {
    free: "Breinhap is and stays completely free: no money changes hands between users and Breinhap, at any level or in any grade.", settings: "Settings", skip: "Skip to content", theme: "Dark theme", mainNav: "Main", languageLabel: "Taal · Langue · Sprache · Language",
    studentSignIn: "Student sign-in", studentMine: "My assignments",
    login: "Sign in", register: "Create account", account: "Account", manage: "Breinhap management", myAccount: "My account", switchAccount: "Switch account", legalNav: "Legal",
    title: "Learning in small bites.", intro: "A calm place to start, one small step at a time.",
    badge: "Assignments on the web", notice: "Did you get a code from your parent, tutor or teacher? Then choose Student sign-in and type your code (from age 13). Below you can try how Breinhap works, with example missions.",
    text: "Breinhap helps you get started with studying. Short missions, clear steps and room to learn at your own pace.",
    next: "What to look forward to", cards: [
      ["One short mission", "A manageable step that fits the time and energy you have."],
      ["A familiar rhythm", "Warm up, learn, practise and check. You always know what comes next."],
      ["Without time pressure", "No streaks or penalties for taking a break. Start when you are ready."],
    ],
    example: {"title": "Try Breinhap", "lead": "Pick your school, your year and a subject, and do a short mission, just like in the app. There is no timer, and nothing is saved or sent. Breinhap follows Flemish secondary education, so schools, subjects and missions are in Dutch.", "noscript": "This needs JavaScript. The Android app works without it.", "ui": {"year": "Year {n}", "stepOf": "Step {n} of {total}", "qCity": "In which municipality is your school?", "qSchool": "Which school?", "qYear": "Which year are you in?", "qRichting": "Which study programme do you follow?", "noCity": "My municipality is not listed", "noSchool": "My school is not listed", "noRichting": "My programme is not listed", "emptyRichting": "We do not know the programmes for this year yet. You will then see all subjects that exist.", "back": "Back", "search": "Search", "studyWhat": "What do you want to study now?", "readAloud":"Read aloud","stopReading":"Stop","voice":"Reading voice","voiceRecorded":"recorded voice","voiceDevice":"Your browser's voice","clipMissing":"There is no recording for this text yet. Your browser reads it aloud.","clipFailed":"The recorded voice could not start. Please try again.","vakGroup": "Subjects", "soon": "Coming soon", "noCourses": "There are no missions for your subjects in this version yet.", "howMuch": "How much time do you have?", "minutes": "{n} minutes", "missionMeta": "{n} minutes · 4 steps · no time pressure", "startMission": "Start — {n} min", "noneFit": "No mission fits in 2 minutes. Choose a bit more time, or take a break. That is fine too.", "noneLeft": "No mission for this subject fits in this time. Choose more time or another subject.", "otherSubject": "Another subject", "changeProfile": "Another school or year", "next": "Continue", "finish": "Finish", "right": "Correct.", "notYet": "Not yet.", "stepsLabel": "Steps", "steps": {"Opwarmen": "Warm up", "Leren": "Learn", "Doen": "Practise", "Check": "Check"}, "count": "{n} of {total}", "lastQuestion": "Last question.", "example": "Example:", "options": "Answers", "items": "Choose in order", "yourOrder": "Your order", "orderHelp": "Tap the items in the right order.", "check": "Check", "clear": "Choose again", "done": "Mission complete.", "score": "You got {n} of {total} questions right.", "scoreNone": "You practised {total} questions. Read the explanations again at your own pace.", "mistake": "A common mistake", "outro": "This is how it works in the app. Choose another subject or try a different time.", "backToStart": "Back to start", "lang": "en", "vakken": {"wiskunde": "Mathematics", "economie": "Economics", "nederlands": "Dutch", "frans": "French", "engels": "English", "duits": "German", "geschiedenis": "History", "aardrijkskunde": "Geography", "natuurwetenschappen": "Natural sciences", "godsdienst": "Religion", "lichamelijke-opvoeding": "Physical education", "biologie": "Biology", "chemie": "Chemistry", "fysica": "Physics", "digitale-vaardigheden": "Digital skills"}}},
    android: "Started as an Android app", androidText: "The Android app is our starting point. Now we are gradually making room for learning in your browser too.",
    link: "About Breinhap and Android", privacy: "Privacy", terms: "Terms", cookies: "Cookies", deletion: "Delete your data",
    footer: "Small steps. At your pace.", missing: "This page does not exist yet.", back: "Back to Breinhap",
  },
  fr: {
    free: "Breinhap est et restera entièrement gratuit : aucune transaction financière n’a lieu entre les utilisateurs et Breinhap, à aucun niveau et dans aucune année.", settings: "Paramètres", skip: "Aller au contenu", theme: "Thème sombre", mainNav: "Menu principal", languageLabel: "Taal · Langue · Sprache · Language",
    studentSignIn: "Connexion élève", studentMine: "Mes devoirs",
    login: "Se connecter", register: "Créer un compte", account: "Compte", manage: "Gestion Breinhap", myAccount: "Mon compte", switchAccount: "Changer de compte", legalNav: "Mentions légales",
    title: "Apprendre par petites bouchées.", intro: "Un endroit calme pour commencer, une petite étape à la fois.",
    badge: "Des devoirs sur le web", notice: "Vous avez reçu un code de votre parent, accompagnateur ou enseignant ? Choisissez Connexion élève et tapez votre code (à partir de 13 ans). Vous pouvez ci-dessous essayer le fonctionnement de Breinhap avec des missions d’exemple.",
    text: "Breinhap vous aide à vous mettre aux études. De courtes missions, des étapes claires et la place d’apprendre à votre rythme.",
    next: "Ce qui vous attend", cards: [
      ["Une courte mission", "Une étape à votre portée, adaptée au temps et à l’énergie dont vous disposez."],
      ["Un rythme familier", "Échauffement, apprentissage, pratique et vérification. Vous savez toujours ce qui vient ensuite."],
      ["Sans pression du temps", "Pas de séries à tenir ni de pénalité pour une pause. Vous commencez quand vous êtes prêt."],
    ],
    example: {"title": "Essayez Breinhap", "lead": "Choisissez votre école, votre année et une matière, puis faites une courte mission, comme dans l’application. Pas de minuteur, et rien n’est enregistré ni envoyé. Breinhap suit l’enseignement secondaire flamand : les écoles, les matières et les missions sont en néerlandais.", "noscript": "Cela nécessite JavaScript. L’application Android fonctionne sans.", "ui": {"year": "{n}e année", "year1": "1re année", "stepOf": "Étape {n} sur {total}", "qCity": "Dans quelle commune se trouve votre école ?", "qSchool": "Quelle école ?", "qYear": "En quelle année êtes-vous ?", "qRichting": "Quelle option suivez-vous ?", "noCity": "Ma commune n’est pas dans la liste", "noSchool": "Mon école n’est pas dans la liste", "noRichting": "Mon option n’est pas dans la liste", "emptyRichting": "Nous ne connaissons pas encore les options de cette année. Vous verrez alors toutes les matières disponibles.", "back": "Retour", "search": "Rechercher", "studyWhat": "Que voulez-vous étudier maintenant ?", "readAloud":"Lire à voix haute","stopReading":"Arrêter","voice":"Voix de lecture","voiceRecorded":"voix enregistrée","voiceDevice":"Voix de votre navigateur","clipMissing":"Ce texte n’a pas encore d’enregistrement. Votre navigateur le lit à voix haute.","clipFailed":"La voix enregistrée n’a pas pu démarrer. Réessayez.","vakGroup": "Matières", "soon": "Bientôt", "noCourses": "Il n’y a pas encore de missions pour vos matières dans cette version.", "howMuch": "De combien de temps disposez-vous ?", "minutes": "{n} minutes", "missionMeta": "{n} minutes · 4 étapes · pas de pression du temps", "startMission": "Commencer — {n} min", "noneFit": "Aucune mission ne tient en 2 minutes. Choisissez un peu plus de temps, ou faites une pause. C’est très bien aussi.", "noneLeft": "Aucune mission de cette matière ne tient dans ce temps. Choisissez plus de temps ou une autre matière.", "otherSubject": "Autre matière", "changeProfile": "Autre école ou autre année", "next": "Continuer", "finish": "Terminer", "right": "C’est juste.", "notYet": "Pas encore.", "stepsLabel": "Étapes", "steps": {"Opwarmen": "Échauffement", "Leren": "Apprendre", "Doen": "Pratiquer", "Check": "Vérifier"}, "count": "{n} sur {total}", "lastQuestion": "Dernière question.", "example": "Exemple :", "options": "Réponses", "items": "Choisir dans l’ordre", "yourOrder": "Votre ordre", "orderHelp": "Touchez les éléments dans le bon ordre.", "check": "Vérifier", "clear": "Choisir à nouveau", "done": "Mission terminée.", "score": "Vous avez eu {n} réponses justes sur {total}.", "scoreNone": "Vous avez travaillé {total} questions. Relisez calmement les explications.", "mistake": "Une erreur fréquente", "outro": "Voilà comment cela fonctionne dans l’application. Choisissez une autre matière ou un autre temps.", "backToStart": "Retour au début", "lang": "fr", "vakken": {"wiskunde": "Mathématiques", "economie": "Économie", "nederlands": "Néerlandais", "frans": "Français", "engels": "Anglais", "duits": "Allemand", "geschiedenis": "Histoire", "aardrijkskunde": "Géographie", "natuurwetenschappen": "Sciences naturelles", "godsdienst": "Religion", "lichamelijke-opvoeding": "Éducation physique", "biologie": "Biologie", "chemie": "Chimie", "fysica": "Physique", "digitale-vaardigheden": "Compétences numériques"}}},
    android: "Né comme application Android", androidText: "L’application Android est notre point de départ. Nous faisons maintenant peu à peu de la place à l’apprentissage dans votre navigateur.",
    link: "En savoir plus sur Breinhap et Android", privacy: "Confidentialité", terms: "Conditions", cookies: "Cookies", deletion: "Supprimer vos données",
    footer: "Petits pas. À votre rythme.", missing: "Cette page n’existe pas encore.", back: "Retour à Breinhap",
  },
  de: {
    free: "Breinhap ist und bleibt vollständig kostenlos: Zwischen Nutzerinnen und Nutzern und Breinhap fließt kein Geld, auf keiner Stufe und in keinem Jahrgang.", settings: "Einstellungen", skip: "Zum Inhalt", theme: "Dunkles Design", mainNav: "Hauptmenü", languageLabel: "Taal · Langue · Sprache · Language",
    studentSignIn: "Schüleranmeldung", studentMine: "Meine Aufgaben",
    login: "Anmelden", register: "Konto erstellen", account: "Konto", manage: "Breinhap-Verwaltung", myAccount: "Mein Konto", switchAccount: "Konto wechseln", legalNav: "Rechtliches",
    title: "Lernen in kleinen Happen.", intro: "Ein ruhiger Ort zum Anfangen, ein kleiner Schritt nach dem anderen.",
    badge: "Aufgaben im Web", notice: "Haben Sie einen Code von einem Elternteil, Ihrer Begleitperson oder Lehrkraft? Wählen Sie Schüleranmeldung und geben Sie Ihren Code ein (ab 13 Jahren). Unten können Sie ausprobieren, wie Breinhap funktioniert, mit Beispielmissionen.",
    text: "Breinhap hilft Ihnen beim Einstieg ins Lernen. Kurze Missionen, klare Schritte und Raum, in Ihrem eigenen Tempo zu lernen.",
    next: "Was Sie erwartet", cards: [
      ["Eine kurze Mission", "Ein machbarer Schritt, der zu Ihrer Zeit und Energie passt."],
      ["Ein vertrauter Rhythmus", "Aufwärmen, lernen, üben und prüfen. Sie wissen immer, was als Nächstes kommt."],
      ["Ohne Zeitdruck", "Keine Serien und keine Strafe für eine Pause. Sie fangen an, wenn Sie bereit sind."],
    ],
    example: {"title": "Breinhap ausprobieren", "lead": "Wählen Sie Ihre Schule, Ihr Jahr und ein Fach und machen Sie eine kurze Mission, genau wie in der App. Es gibt keinen Timer, und nichts wird gespeichert oder gesendet. Breinhap folgt dem flämischen Sekundarunterricht: Schulen, Fächer und Missionen sind auf Niederländisch.", "noscript": "Dafür wird JavaScript benötigt. Die Android-App funktioniert ohne.", "ui": {"year": "{n}. Jahr", "stepOf": "Schritt {n} von {total}", "qCity": "In welcher Gemeinde liegt Ihre Schule?", "qSchool": "Welche Schule?", "qYear": "In welchem Jahr sind Sie?", "qRichting": "Welche Richtung belegen Sie?", "noCity": "Meine Gemeinde steht nicht in der Liste", "noSchool": "Meine Schule steht nicht in der Liste", "noRichting": "Meine Richtung steht nicht in der Liste", "emptyRichting": "Für dieses Jahr kennen wir die Richtungen noch nicht. Sie sehen dann alle vorhandenen Fächer.", "back": "Zurück", "search": "Suchen", "studyWhat": "Was möchten Sie jetzt lernen?", "readAloud":"Vorlesen","stopReading":"Stopp","voice":"Vorlesestimme","voiceRecorded":"aufgenommene Stimme","voiceDevice":"Stimme Ihres Browsers","clipMissing":"Für diesen Text gibt es noch keine Aufnahme. Ihr Browser liest ihn vor.","clipFailed":"Die aufgenommene Stimme konnte nicht starten. Bitte versuchen Sie es erneut.","vakGroup": "Fächer", "soon": "Demnächst", "noCourses": "Für Ihre Fächer gibt es in dieser Version noch keine Missionen.", "howMuch": "Wie viel Zeit haben Sie?", "minutes": "{n} Minuten", "missionMeta": "{n} Minuten · 4 Schritte · kein Zeitdruck", "startMission": "Start — {n} Min.", "noneFit": "Keine Mission passt in 2 Minuten. Wählen Sie etwas mehr Zeit oder machen Sie eine Pause. Das ist auch in Ordnung.", "noneLeft": "Keine Mission dieses Fachs passt in diese Zeit. Wählen Sie mehr Zeit oder ein anderes Fach.", "otherSubject": "Anderes Fach", "changeProfile": "Andere Schule oder anderes Jahr", "next": "Weiter", "finish": "Fertig", "right": "Richtig.", "notYet": "Noch nicht.", "stepsLabel": "Schritte", "steps": {"Opwarmen": "Aufwärmen", "Leren": "Lernen", "Doen": "Üben", "Check": "Prüfen"}, "count": "{n} von {total}", "lastQuestion": "Letzte Frage.", "example": "Beispiel:", "options": "Antworten", "items": "In der Reihenfolge wählen", "yourOrder": "Ihre Reihenfolge", "orderHelp": "Tippen Sie die Teile in der richtigen Reihenfolge an.", "check": "Prüfen", "clear": "Neu wählen", "done": "Mission geschafft.", "score": "Sie hatten {n} von {total} Fragen richtig.", "scoreNone": "Sie haben {total} Fragen geübt. Lesen Sie die Erklärungen in Ruhe noch einmal.", "mistake": "Ein häufiger Fehler", "outro": "So funktioniert es in der App. Wählen Sie ein anderes Fach oder eine andere Zeit.", "backToStart": "Zurück zum Anfang", "lang": "de", "vakken": {"wiskunde": "Mathematik", "economie": "Wirtschaft", "nederlands": "Niederländisch", "frans": "Französisch", "engels": "Englisch", "duits": "Deutsch", "geschiedenis": "Geschichte", "aardrijkskunde": "Geografie", "natuurwetenschappen": "Naturwissenschaften", "godsdienst": "Religion", "lichamelijke-opvoeding": "Sport", "biologie": "Biologie", "chemie": "Chemie", "fysica": "Physik", "digitale-vaardigheden": "Digitale Kompetenzen"}}},
    android: "Als Android-App gestartet", androidText: "Die Android-App ist unser Ausgangspunkt. Jetzt schaffen wir Schritt für Schritt auch Platz zum Lernen in Ihrem Browser.",
    link: "Mehr über Breinhap und Android", privacy: "Datenschutz", terms: "Nutzungsbedingungen", cookies: "Cookies", deletion: "Ihre Daten löschen",
    footer: "Kleine Schritte. In Ihrem Tempo.", missing: "Diese Seite gibt es noch nicht.", back: "Zurück zu Breinhap",
  },
};

/** The "Try Breinhap" section (breinhap#114): the interface text is embedded as JSON data, which the CSP allows. */
const exampleSection = (t) => {
  const data = JSON.stringify(t.example.ui).replaceAll("<", "\\u003c");
  return `<section class="example" id="voorbeeld" aria-labelledby="example-title"><h2 id="example-title">${esc(t.example.title)}</h2><p class="intro">${esc(t.example.lead)}</p><div data-example><noscript><p>${esc(t.example.noscript)}</p></noscript></div><script type="application/json" id="example-ui">${data}</script></section>`;
};

const esc = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

/** The OS's sun-that-sets-into-a-moon toggle (asafarim-os packages/theme/toggle.html), styled by theme.css. */
const themeToggle = (label) => `<button type="button" class="os-theme-toggle" data-theme-toggle aria-label="${esc(label)}" aria-pressed="false" title="${esc(label)}"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><mask id="os-theme-moon"><rect width="24" height="24" fill="#fff"/><circle class="os-theme-bite" cx="17.5" cy="6.5" r="6" fill="#000"/></mask><circle class="os-theme-core" cx="12" cy="12" r="5" fill="currentColor" mask="url(#os-theme-moon)"/><path class="os-theme-rays" d="M12 1.5v2.5M12 20v2.5M1.5 12h2.5M20 12h2.5M4.6 4.6l1.8 1.8M17.6 17.6l1.8 1.8M4.6 19.4l1.8-1.8M17.6 6.4l1.8-1.8" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg></button>`;

/**
 * The language selector's mount (bundled country & language selector, /locale-selector.js), with one plain link per
 * language inside: without JavaScript those links are the switcher. The script reads them to know where each
 * language lives.
 */
const switcher = (lang, t) =>
  `<div class="locale-selector" data-locale-selector data-lang="${lang}"><nav class="lang-switch" aria-label="${esc(t.languageLabel)}">${LANGUAGES.map((l) =>
    l === lang
      ? `<span aria-current="true" lang="${l}">${l.toUpperCase()}</span>`
      : `<a href="${pathOf(l)}" hreflang="${l}" lang="${l}" title="${LANGUAGE_NAMES[l]}">${l.toUpperCase()}</a>`,
  ).join("")}</nav></div>`;

/**
 * The signed-in account menu (breinhap#24, S4), hidden until /account.js learns from management that this visitor
 * has a Breinhap session. "Breinhap beheer" shows only when management reports management access; otherwise "My
 * account" leads to the registration and role status. The initials are decoration: the visible word names the
 * control, so its accessible name contains its visible label (WCAG 2.5.3, #90).
 */
const accountMenu = (lang, t) =>
  `<details class="account-menu" data-account="menu" hidden><summary class="account-trigger"><span class="account-initials" data-account="initials" aria-hidden="true"></span><span>${esc(t.account)}</span></summary><div class="account-panel"><a href="${MANAGEMENT}/?lang=${lang}" data-account="manage" hidden>${esc(t.manage)}</a><a href="${MANAGEMENT}/?lang=${lang}" data-account="profile" hidden>${esc(t.myAccount)}</a><a href="${MANAGEMENT}/instellingen?lang=${lang}" data-account="settings">${esc(t.settings)}</a><a href="${MANAGEMENT}/login?switch=1&amp;lang=${lang}">${esc(t.switchAccount)}</a></div></details>`;

/**
 * breinhap#138: the student entry. Signed out it says "Leerling aanmelden"; once /account.js learns from /p/session
 * that a student is signed in it says "Mijn opdrachten" with the initials, like the adult menu. Both go to /p/mijn,
 * which sends a signed-out student to /p/aanmelden. The visible word is the accessible name; the initials are
 * decoration. Hidden while an adult is signed in: an adult account gets no student session.
 */
const studentEntry = (t) =>
  `<a class="nav-link student-entry" href="${STUDENT_HOME}" data-account="student"><span class="account-initials" data-account="student-initials" aria-hidden="true"></span><span data-account="student-label" data-signed-in="${esc(t.studentMine)}">${esc(t.studentSignIn)}</span></a>`;

function page(lang, missing = false) {
  const t = copy[lang];
  const path = pathOf(lang);
  const legal = LEGAL_PATHS[androidLang(lang)];
  const androidPath = pathOf(androidLang(lang));
  const entry = (kind) => `${MANAGEMENT}/${kind}?lang=${lang}`;
  return `<!doctype html>
<html lang="${HTML_LANG[lang]}"${studentRoute ? " data-student-route" : ""}>
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Breinhap · ${esc(missing ? t.missing : t.title)}</title>
<meta name="description" content="${esc(t.intro)}">
${missing ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${origin}${path}">`}
${LANGUAGES.map((l) => `<link rel="alternate" hreflang="${HTML_LANG[l]}" href="${origin}${pathOf(l)}">`).join("")}
<link rel="alternate" hreflang="x-default" href="${origin}/">
<meta property="og:title" content="Breinhap · ${esc(t.title)}"><meta property="og:description" content="${esc(t.intro)}">
<meta property="og:type" content="website"><meta property="og:url" content="${origin}${path}"><meta property="og:locale" content="${OG_LOCALE[lang]}">
<meta name="theme-color" content="#222222"><link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="manifest" href="/site.webmanifest">
<link rel="stylesheet" href="/styles.css"><link rel="stylesheet" href="/locale-selector.css">${demoBannerHead()}<script src="/theme.js"></script><script src="/locale-selector.js" defer></script><script src="/account.js"></script><script src="/example-data.js" defer></script><script src="/narration/voices.js" defer></script><script src="/example.js" defer></script>
</head>
<body>
<a class="skip" href="#main">${t.skip}</a>
${demoBanner(lang)}
<header class="os-topbar"><div class="wrap topbar-inner">
  <a class="brand" href="${path}"><img src="/logo.svg" width="40" height="40" alt=""><span>Breinhap</span></a>
  <div class="tools" role="group" aria-label="${esc(t.mainNav)}">
    <div class="nav-actions">${studentRoute ? studentEntry(t) : ""}<a class="nav-link" href="${entry("login")}" data-account="login">${t.login}</a><a class="nav-cta" href="${entry("register")}" data-account="register">${t.register}</a>${accountMenu(lang, t)}</div>
    ${switcher(lang, t)}
    ${themeToggle(t.theme)}
  </div>
</div></header>
<aside class="release-banner" aria-label="${esc(t.badge)}"><div class="wrap"><strong>${t.badge}</strong><p>${t.notice}</p><p class="banner-free">${t.free}</p></div></aside>
<main id="main" class="wrap">
${missing ? `<section class="hero"><h1>${t.missing}</h1><a class="button" href="${path}">${t.back}</a></section>` : `
<section class="hero"><p class="eyebrow">Breinhap</p><h1>${t.title}</h1><p class="lead">${t.intro}</p><p class="intro">${t.text}</p>
${studentRoute ? '<p class="hero-actions">' : ""}<a class="button" href="https://breinhap.asafarim.site${androidPath}">${t.link} <span aria-hidden="true">↗</span></a>${studentRoute ? `<a class="button button-quiet" href="${STUDENT_HOME}">${esc(t.studentMine)}</a></p>` : ""}</section>
${exampleSection(t)}
<section class="expect"><h2>${t.next}</h2><div class="cards">${t.cards.map(([title, text], index) => `<article class="card"><span class="number" aria-hidden="true">0${index + 1}</span><h3>${title}</h3><p>${text}</p></article>`).join("")}</div></section>
<section class="android"><h2>${t.android}</h2><p>${t.androidText}</p></section>`}
</main>
<footer class="wrap"><p><strong>Breinhap</strong> · ${t.footer} · Website v${version}</p><nav aria-label="${esc(t.legalNav)}">${[t.privacy, t.terms, t.cookies, t.deletion].map((label, i) => `<a href="https://breinhap.asafarim.site/${legal[i]}/">${label}</a>`).join("")}</nav></footer>
</body></html>`;
}

rmSync(dist, { recursive: true, force: true });
for (const lang of LANGUAGES) mkdirSync(join(dist, lang === "nl" ? "" : lang), { recursive: true });
for (const asset of ["logo.svg", "favicon.svg", "favicon.ico", "apple-touch-icon.png", "icon-192.png", "icon-512.png", "theme.js", "locale-selector.js", "locale-selector.css"]) cpSync(join(shared, "public", asset), join(dist, asset));
for (const asset of ["demo-banner.js", "demo-banner.css"]) cpSync(join(shared, "src", asset), join(dist, asset));
cpSync(join(root, "src/account.js"), join(dist, "account.js"));
cpSync(join(root, "src/example.js"), join(dist, "example.js"));
cpSync(join(root, "src/example-data.js"), join(dist, "example-data.js"));

/**
 * Recorded read-aloud voices (narration/, installed by `pnpm --filter @breinhap/content narrate -- --install-web`).
 * Every clip is /narration/<voice>/<key>.mp3, where key is the hash of the exact text it speaks. voices.js tells the
 * try-out which voices and clips exist; with no recordings it lists none and the browser's own voice is used.
 */
const narration = JSON.parse(readFileSync(join(root, "narration/manifest.json"), "utf8"));
const VOICE_ORDER = ["emma", "sare", "evie", "hans", "steven"];
const voices = Object.entries(narration.narrators ?? {})
  .filter(([id, entry]) => /^[a-z]{2,20}$/.test(id) && entry && Object.keys(entry.clips ?? {}).length)
  .sort(([a], [b]) => (VOICE_ORDER.indexOf(a) + 1 || 99) - (VOICE_ORDER.indexOf(b) + 1 || 99) || a.localeCompare(b))
  .map(([id, entry]) => {
    const keys = Object.entries(entry.clips).map(([key, file]) => {
      if (!/^[0-9a-f]{16}$/.test(key) || file !== `${key}.mp3`) throw new Error(`narration/${id}: unexpected clip ${file}`);
      mkdirSync(join(dist, "narration", id), { recursive: true });
      cpSync(join(root, "narration", id, file), join(dist, "narration", id, file));
      return key;
    });
    // "Emma - Clear Flemish Explainer" → "Emma"
    return { id, name: String(entry.voiceName ?? id).split(/\s[-–]\s/)[0].trim(), clips: keys.sort() };
  });
mkdirSync(join(dist, "narration"), { recursive: true });
writeFileSync(join(dist, "narration/voices.js"), `globalThis.BreinhapVoices = ${JSON.stringify({ keyVersion: narration.keyVersion, voices })};\n`);
writeFileSync(join(dist, "styles.css"), readFileSync(join(shared, "src/theme.css"), "utf8") + "\n" + readFileSync(join(root, "src/styles.css"), "utf8"));
for (const lang of LANGUAGES) writeFileSync(join(dist, lang === "nl" ? "" : lang, "index.html"), page(lang));
writeFileSync(join(dist, "404.html"), page("nl", true));

// The web app manifest: name and icons for "add to home screen" and browser UI (breinhap#130).
writeFileSync(join(dist, "site.webmanifest"), JSON.stringify({
  name: "Breinhap", short_name: "Breinhap", start_url: "/", display: "browser", background_color: "#222222", theme_color: "#222222",
  icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }],
}, null, 2) + "\n");
writeFileSync(join(dist, "robots.txt"), `User-agent: *\nAllow: /\nSitemap: ${origin}/sitemap.xml\n`);
writeFileSync(join(dist, "sitemap.xml"), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${LANGUAGES.map((l) => `<url><loc>${origin}${pathOf(l)}</loc></url>`).join("")}</urlset>\n`);
console.log(`Built ${dist}`);
