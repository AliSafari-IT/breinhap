// Privacy policy, cookie policy, terms of use and account-deletion text (Google Play requires privacy and deletion
// on the web). Drafted for Ali's review (October 2026): not legal advice.
// It must always match what Breinhap really does: the app is offline, with no account and no data leaving the device;
// students of 13 and older can sign in on breinhap.com with only a code from an adult (breinhap#156), without an account;
// adults have an account on management.breinhap.com.
// Since app 0.1.2 the student can tap "Downloaden" to fetch the public missions from breinhap.com: one plain GET, nothing sent.
// Update it (and the Play Console Data safety form) before sign-in in the app, sync or AI ship.
import { CONTACT_EMAIL, POLICY_UPDATED } from "./content.mjs";

const mail = `<a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a>`;

export const privacy = {
  nl: {
    title: "Privacybeleid",
    updated: `Laatst bijgewerkt: ${POLICY_UPDATED}`,
    sections: [
      ["Wie zijn wij", [`Breinhap is een app van ASafariM in België. Vragen over je gegevens? Mail naar ${mail}.`]],
      [
        "Kort",
        [
          "De app van Breinhap werkt op je toestel. Je hebt er geen account voor nodig, en ze stuurt niets over jou naar ons of naar iemand anders. Extra missies downloaden kan, maar alleen als jij dat vraagt.",
          "Krijg je opdrachten van je ouder, begeleider of leerkracht? Die doe je op breinhap.com, met een code die je van die volwassene krijgt. Je hebt geen account of e-mailadres nodig. Wat we dan bewaren, lees je bij “Voor leerlingen met een code”.",
        ],
      ],
      [
        "Wat de app op je toestel bewaart",
        [
          {
            list: [
              "<strong>Je instellingen.</strong> Thema, rustige modus en grote tekst.",
              "<strong>Je school.</strong> De school, het jaar en de richting die je koos, zodat je meteen je eigen vakken ziet.",
              "<strong>Gepauzeerde missies.</strong> Je stap en gekozen antwoorden, zodat je later verder kunt. Ze worden gewist als je de missie afrondt of opnieuw begint. Bij gewijzigde lesinhoud begin je opnieuw.",
              "<strong>Wat je vandaag deed.</strong> Welke missies je vandaag al deed, zodat je niet twee keer dezelfde krijgt. Dat verdwijnt als je de app sluit.",
            ],
          },
          "Dat blijft op je toestel. Wij kunnen het niet zien.",
        ],
      ],
      [
        "Wat de app nooit verzamelt",
        [
          {
            list: [
              "Je naam, e-mailadres of een account.",
              "Een diagnose of andere gezondheidsgegevens.",
              "Je locatie, contacten, foto's, camera of microfoon.",
              "Een advertentie-id. Er zijn geen advertenties.",
              "Gegevens voor tracking of analytics, van ons of van andere bedrijven.",
            ],
          },
        ],
      ],
      [
        "Meer missies downloaden",
        [
          "Alleen als je zelf op “Downloaden” tikt bij “Meer missies”, haalt de app de openbare missies op van breinhap.com. Die vraag bevat niets over jou: geen account, geen cookie, geen toestel-id en geen antwoorden. Zoals bij elke website ziet onze server daarbij je IP-adres. We gebruiken het alleen om te veel verzoeken tegelijk af te remmen, niet om te weten wie je bent. De missies blijven daarna op je toestel. Je kan ze wissen bij “Meer missies”.",
        ],
      ],
      [
        "Voorlezen",
        [
          "Als je een kaart laat voorlezen, gebruikt Breinhap de spraakfunctie van je toestel. De app stuurt die tekst niet naar ons.",
        ],
      ],
      [
        "Voor leerlingen met een code",
        [
          "Dit deel gaat over breinhap.com, niet over de app. Het is voor leerlingen van 13 jaar of ouder. Je ouder, begeleider of leerkracht maakt een code voor je. Je typt die code en ziet je opdrachten. We vragen geen e-mailadres, geen wachtwoord en geen leeftijd.",
          {
            list: [
              "<strong>Je profiel.</strong> Alleen je naam of roepnaam en je schooljaar. De volwassene die je de code gaf, vult dat in.",
              "<strong>Je code.</strong> We bewaren de code zelf niet, alleen een controlegetal. Daarmee kijken we of een code klopt. We bewaren ook wanneer de code gemaakt of gestopt is.",
              "<strong>Je voortgang.</strong> Welke opdracht je begon, waar je bent, je gekozen antwoorden en wanneer je begon en klaar was. Zo kun je later verder.",
            ],
          },
          "Zoals bij elke website ziet onze server je IP-adres. We gebruiken het alleen om te veel pogingen af te remmen, niet om te weten wie je bent.",
          "<strong>Wie ziet wat?</strong> De volwassene die je een opdracht gaf, ziet alleen of je begonnen of klaar bent, en op welke dag. We tonen die je antwoorden en je score niet. Ook andere volwassenen die Breinhap aan je koppelt, zoals een leerkracht van je groep, zien je profiel. De beheerder van Breinhap ziet je profiel, en van je voortgang alleen aantallen. We verkopen niets en geven niets door voor reclame.",
          "<strong>Let op je code.</strong> Wie jouw code heeft, kan je opdrachten openen en zien wat jij ziet. Geef ze dus aan niemand. Denk je dat iemand anders ze heeft? Vraag dan een nieuwe code. De oude werkt dan meteen niet meer.",
          "<strong>Hoe lang?</strong> Je voortgang wissen we hoogstens 90 dagen na het einde van een opdracht. Stopt je code en krijg je geen nieuwe, dan wissen we je voortgang hoogstens 90 dagen later. Je profiel blijft tot een volwassene of de beheerder het weghaalt.",
          "<strong>Jij beslist.</strong> Bij “Mijn gegevens” op breinhap.com kun je je gegevens bekijken en downloaden en je voortgang wissen. Wil je dat ook je profiel weggaat? Vraag het aan de volwassene die je de code gaf, of mail ons.",
          "Ben je jonger dan 13? Dan kun je dit nog niet gebruiken. Ben je ouder en gebruikt je kind jonger dan 13 het toch? Mail ons, dan wissen we de gegevens.",
        ],
      ],
      [
        "Voor ouders, begeleiders en leerkrachten",
        [
          "Dit deel gaat niet over de app, maar over management.breinhap.com, waar volwassenen missies maken en geven. Daar heb je een account voor nodig.",
          {
            list: [
              "<strong>Over jou.</strong> Je e-mailadres, je rol en de missies die je maakt en geeft.",
              "<strong>Over een kind of leerling.</strong> Alleen een naam of roepnaam en het schooljaar. Een ouder kan zelf een eigen kind toevoegen. Vul er niets over gezondheid, een diagnose of de school in.",
              "<strong>Voortgang.</strong> Doet een leerling een gegeven missie met een code, dan bewaren we hoever die missie is en de gekozen antwoorden, tot hoogstens 90 dagen na het einde van de missie. De volwassene die de missie gaf, ziet alleen of ze begonnen of klaar is en op welke dag.",
            ],
          },
          "Jij en de beheerder van Breinhap zien het profiel van je kind. Anderen zien het pas als de beheerder hen eraan koppelt. Haal je een kind dat je zelf toevoegde van je lijst, dan wissen we de naam en de voortgang meteen.",
          "Een ouder kan een eigen missie aan het eigen kind geven zonder dat Breinhap ze nakijkt. Alleen dat kind krijgt ze, en dat staat er ook bij.",
        ],
      ],
      [
        "Later: inloggen in de app en AI",
        [
          "We willen later inloggen in de app, je voortgang op meer toestellen en een knop “Leg het anders uit” toevoegen. Voor dat er komt, passen we dit beleid aan en zeggen we in de app wat er verandert.",
        ],
      ],
      [
        "Je gegevens verwijderen",
        [
          'Gebruik je alleen de app? Dan staat alles op je toestel. Verwijder de app, of wis de gegevens van Breinhap in de instellingen van je toestel. Gebruik je een code op breinhap.com? Je voortgang wis je zelf bij “Mijn gegevens”. Zie ook <a href="{{deleteHref}}">Je gegevens verwijderen</a>.',
        ],
      ],
      [
        "Jouw rechten",
        [
          `Je mag je gegevens bekijken, laten verbeteren en laten wissen. Vragen of opmerkingen? Mail naar ${mail}. Een ouder mag dat ook voor een kind vragen.`,
          'Ben je niet tevreden? Dan kan je klacht indienen bij de <a href="https://www.gegevensbeschermingsautoriteit.be/">Gegevensbeschermingsautoriteit</a>.',
        ],
      ],
      [
        "Deze website",
        [
          "Deze website gebruikt geen analytics en geen tracking. Er is één cookie: <code>asafarim-theme</code>, dat onthoudt of je het lichte of het donkere thema koos. Zie het <a href=\"{{cookiesHref}}\">cookiebeleid</a>.",
        ],
      ],
    ],
  },
  en: {
    title: "Privacy policy",
    updated: `Last updated: ${POLICY_UPDATED}`,
    sections: [
      ["Who we are", [`Breinhap is an app by ASafariM in Belgium. Questions about your data? Email ${mail}.`]],
      [
        "In short",
        [
          "The Breinhap app works on your device. You don't need an account for it, and it sends nothing about you to us or to anyone else. You can download extra missions, but only when you ask for it.",
          "Do you get assignments from your parent, tutor or teacher? You do those on breinhap.com, with a code that adult gives you. You don't need an account or an email address. What we keep then is under “For students with a code”.",
        ],
      ],
      [
        "What the app keeps on your device",
        [
          {
            list: [
              "<strong>Your settings.</strong> Theme, calm mode and large text.",
              "<strong>Your school.</strong> The school, year and study programme you picked, so you see your own subjects straight away.",
              "<strong>Paused missions.</strong> Your step and selected answers, so you can continue later. They are cleared when you finish or restart the mission. Changed lesson content starts afresh.",
              "<strong>What you did today.</strong> Which missions you already did today, so you don't get the same one twice. This is gone when you close the app.",
            ],
          },
          "This stays on your device. We can't see it.",
        ],
      ],
      [
        "What the app never collects",
        [
          {
            list: [
              "Your name, email address or an account.",
              "A diagnosis or any other health data.",
              "Your location, contacts, photos, camera or microphone.",
              "An advertising id. There are no ads.",
              "Data for tracking or analytics, by us or by other companies.",
            ],
          },
        ],
      ],
      [
        "Downloading more missions",
        [
          "Only when you tap “Downloaden” under “Meer missies” does the app fetch the public missions from breinhap.com. That request carries nothing about you: no account, no cookie, no device id and no answers. As with any website, our server sees your IP address. We use it only to slow down too many requests at once, not to know who you are. The missions then stay on your device. You can delete them under “Meer missies”.",
        ],
      ],
      [
        "Read aloud",
        [
          "When you have a card read aloud, Breinhap uses your device's speech feature. The app does not send that text to us.",
        ],
      ],
      [
        "For students with a code",
        [
          "This part is about breinhap.com, not about the app. It is for students aged 13 or older. Your parent, tutor or teacher makes a code for you. You type that code and see your assignments. We ask for no email address, no password and no age.",
          {
            list: [
              "<strong>Your profile.</strong> Only your name or nickname and your school year. The adult who gave you the code fills that in.",
              "<strong>Your code.</strong> We don't keep the code itself, only a check value. With it we can tell whether a code is right. We also keep when the code was made or stopped.",
              "<strong>Your progress.</strong> Which assignment you started, where you are, the answers you chose, and when you started and finished. That way you can continue later.",
            ],
          },
          "As with any website, our server sees your IP address. We use it only to slow down too many attempts, not to know who you are.",
          "<strong>Who sees what?</strong> The adult who gave you an assignment only sees whether you started or finished it, and on which day. We don't show them your answers or your score. Other adults Breinhap links to you, such as a teacher of your group, see your profile too. The Breinhap administrator sees your profile, and only counts of your progress. We sell nothing and pass nothing on for advertising.",
          "<strong>Look after your code.</strong> Anyone who has your code can open your assignments and see what you see. So don't give it to anyone. Think someone else has it? Ask for a new code. The old one then stops working at once.",
          "<strong>How long?</strong> We delete your progress at most 90 days after an assignment ends. If your code is stopped and you get no new one, we delete your progress at most 90 days later. Your profile stays until an adult or the administrator removes it.",
          "<strong>You decide.</strong> Under “My data” on breinhap.com you can see and download your data and clear your progress. Do you want your profile gone too? Ask the adult who gave you the code, or email us.",
          "Are you under 13? Then you can't use this yet. Are you a parent and is your child under 13 using it anyway? Email us and we delete the data.",
        ],
      ],
      [
        "For parents, tutors and teachers",
        [
          "This part is not about the app but about management.breinhap.com, where adults make and give missions. You need an account there.",
          {
            list: [
              "<strong>About you.</strong> Your email address, your role and the missions you make and give.",
              "<strong>About a child or student.</strong> Only a name or nickname and the school year. A parent can add their own child. Don't enter anything about health, a diagnosis or the school.",
              "<strong>Progress.</strong> If a student does a given mission with a code, we keep how far that mission is and the chosen answers, until at most 90 days after the mission ends. The adult who gave the mission only sees whether it was started or finished, and on which day.",
            ],
          },
          "You and the Breinhap administrator see your child's profile. Others only see it if the administrator links them to it. If you take a child you added off your list, we erase the name and the progress straight away.",
          "A parent can give their own mission to their own child without Breinhap reviewing it. Only that child gets it, and it says so.",
        ],
      ],
      [
        "Later: sign-in in the app and AI",
        [
          "We plan to add sign-in in the app, your progress on more devices, and an “Explain it differently” button. Before any of that arrives, we update this policy and say in the app what changes.",
        ],
      ],
      [
        "Deleting your data",
        [
          'Do you only use the app? Then everything is on your device. Uninstall the app, or clear Breinhap\'s data in your device settings. Do you use a code on breinhap.com? You clear your progress yourself under “My data”. See also <a href="{{deleteHref}}">Delete your data</a>.',
        ],
      ],
      [
        "Your rights",
        [
          `You may see your data, have it corrected and have it deleted. Questions or remarks? Email ${mail}. A parent may also ask this for a child.`,
          'Not happy? You can complain to the Belgian <a href="https://www.dataprotectionauthority.be/">Data Protection Authority</a>.',
        ],
      ],
      [
        "This website",
        [
          "This website uses no analytics and no tracking. There is one cookie, <code>asafarim-theme</code>, which remembers whether you chose the light or the dark theme. See the <a href=\"{{cookiesHref}}\">cookie policy</a>.",
        ],
      ],
    ],
  },
};

export const deletion = {
  nl: {
    title: "Je gegevens verwijderen",
    lead: "De app bewaart alles op je toestel. Gebruik je een code op breinhap.com, of heb je een account als volwassene? Dan wis je dat apart. Zo doe je het.",
    sections: [
      [
        "De app, op je toestel",
        [
          {
            ordered: [
              "Open de Instellingen van je toestel.",
              "Ga naar Apps en kies Breinhap.",
              "Tik op Opslag en dan op Gegevens wissen. Of verwijder de app.",
            ],
          },
        ],
      ],
      [
        "Wat er dan van je toestel weg is",
        [{ list: ["Je instellingen (thema, rustige modus, grote tekst).", "Je school, jaar en richting.", "Wat je vandaag deed."] }],
      ],
      [
        "Als leerling met een code",
        [
          {
            ordered: [
              "Ga naar breinhap.com, kies “Leerling aanmelden” en typ je code.",
              "Kies “Mijn gegevens”.",
              "Druk op “Wis al mijn voortgang” en bevestig.",
            ],
          },
          "Je voortgang en je antwoorden zijn dan meteen gewist.",
          `Wil je dat ook je naam en schooljaar weggaan? Vraag het aan de volwassene die je de code gaf, of mail naar ${mail}. Je code werkt daarna niet meer.`,
          "In ons technische logboek blijft alleen een nummer staan, niet je naam of je antwoorden.",
        ],
      ],
      [
        "Je account als ouder, begeleider of leerkracht",
        [
          `Mail naar ${mail} vanaf het e-mailadres van je account. We verwijderen het binnen een maand. Lukt aanmelden niet meer, of wil je iets anders laten verwijderen? Mail dan ook.`,
        ],
      ],
    ],
  },
  en: {
    title: "Delete your data",
    lead: "The app keeps everything on your device. Do you use a code on breinhap.com, or do you have an account as an adult? You delete that separately. Here's how.",
    sections: [
      [
        "The app, on your device",
        [
          {
            ordered: [
              "Open your device's Settings.",
              "Go to Apps and choose Breinhap.",
              "Tap Storage, then Clear data. Or uninstall the app.",
            ],
          },
        ],
      ],
      [
        "What is then gone from your device",
        [{ list: ["Your settings (theme, calm mode, large text).", "Your school, year and study programme.", "What you did today."] }],
      ],
      [
        "As a student with a code",
        [
          {
            ordered: [
              "Go to breinhap.com, choose “Student sign-in” and type your code.",
              "Choose “My data”.",
              "Press “Clear all my progress” and confirm.",
            ],
          },
          "Your progress and your answers are then deleted at once.",
          `Do you want your name and school year gone too? Ask the adult who gave you the code, or email ${mail}. Your code then stops working.`,
          "Our technical log only keeps a number, not your name or your answers.",
        ],
      ],
      [
        "Your account as a parent, tutor or teacher",
        [
          `Email ${mail} from the email address of your account. We delete it within a month. Can't sign in any more, or do you want something else deleted? Email us too.`,
        ],
      ],
    ],
  },
};

// The site sets one cookie (the theme choice, shared with every *.asafarim.site page); the app sets none.
export const cookies = {
  nl: {
    title: "Cookiebeleid",
    updated: `Laatst bijgewerkt: ${POLICY_UPDATED}`,
    lead: "Kort: deze website heeft één cookie, en dat onthoudt alleen je thema. Geen tracking, geen advertenties, geen cookies van andere bedrijven. Daarom is er ook geen cookiemelding.",
    sections: [
      [
        "Wat is een cookie?",
        ["Een cookie is een klein stukje tekst dat een website in je browser bewaart en later terugleest."],
      ],
      [
        "Het enige cookie op deze website",
        [
          {
            list: [
              "<strong>Naam:</strong> <code>asafarim-theme</code>",
              "<strong>Waarvoor:</strong> onthoudt of je het lichte of het donkere thema koos. Het wordt pas gezet als je zelf op de themaknop drukt.",
              "<strong>Waar:</strong> breinhap.asafarim.site en de andere ASafariM-sites op asafarim.site, zodat je keuze overal geldt.",
              "<strong>Hoe lang:</strong> 1 jaar.",
              "<strong>Wat het bevat:</strong> alleen <code>light</code> of <code>dark</code>. Niets over jou.",
            ],
          },
          "Omdat je dit cookie zelf vraagt door een thema te kiezen, mag het volgens de Belgische wet zonder toestemming. Je kan het altijd wissen in de instellingen van je browser: dan volgt de site weer het thema van je toestel.",
        ],
      ],
      [
        "Als je je als leerling aanmeldt op breinhap.com",
        [
          "Dan zijn er cookies nodig om je aangemeld te houden. Ze dienen nergens anders voor.",
          {
            list: [
              "<strong><code>__Secure-bh-student</code></strong> houdt je aangemeld, hoogstens 90 dagen. Kom je 14 dagen niet langs, dan moet je je opnieuw aanmelden. Op een gedeelde computer stopt het als je de browser sluit, en zeker na 12 uur.",
              "<strong><code>__Secure-bh-form</code></strong> beschermt het aanmelden. Het verdwijnt zodra je aangemeld bent, en anders na 1 dag.",
            ],
          },
        ],
      ],
      [
        "De app",
        [
          "De Breinhap-app gebruikt geen cookies. Je instellingen (thema, rustige modus, grote tekst) staan alleen op je toestel. Lees meer in het <a href=\"{{privacyHref}}\">privacybeleid</a>.",
        ],
      ],
      ["Vragen?", [`Mail naar ${mail}.`]],
    ],
  },
  en: {
    title: "Cookie policy",
    updated: `Last updated: ${POLICY_UPDATED}`,
    lead: "In short: this website has one cookie, and it only remembers your theme. No tracking, no ads, no cookies from other companies. That's why there is no cookie banner.",
    sections: [
      [
        "What is a cookie?",
        ["A cookie is a small piece of text a website keeps in your browser and reads back later."],
      ],
      [
        "The only cookie on this website",
        [
          {
            list: [
              "<strong>Name:</strong> <code>asafarim-theme</code>",
              "<strong>What for:</strong> remembers whether you chose the light or the dark theme. It is only set when you press the theme button yourself.",
              "<strong>Where:</strong> breinhap.asafarim.site and the other ASafariM sites on asafarim.site, so your choice holds everywhere.",
              "<strong>How long:</strong> 1 year.",
              "<strong>What it holds:</strong> only <code>light</code> or <code>dark</code>. Nothing about you.",
            ],
          },
          "Because you ask for this cookie yourself by choosing a theme, Belgian law allows it without consent. You can delete it in your browser settings at any time: the site then follows your device's theme again.",
        ],
      ],
      [
        "When you sign in as a student on breinhap.com",
        [
          "Then cookies are needed to keep you signed in. They serve no other purpose.",
          {
            list: [
              "<strong><code>__Secure-bh-student</code></strong> keeps you signed in, for at most 90 days. If you don't visit for 14 days, you have to sign in again. On a shared computer it ends when you close the browser, and after 12 hours at the latest.",
              "<strong><code>__Secure-bh-form</code></strong> protects signing in. It is gone once you are signed in, and otherwise after 1 day.",
            ],
          },
        ],
      ],
      [
        "The app",
        [
          "The Breinhap app uses no cookies. Your settings (theme, calm mode, large text) are only on your device. Read more in the <a href=\"{{privacyHref}}\">privacy policy</a>.",
        ],
      ],
      ["Questions?", [`Email ${mail}.`]],
    ],
  },
};

// Written for students of about 14 or 15: short sentences, no legalese where plain words do.
export const terms = {
  nl: {
    title: "Gebruiksvoorwaarden",
    updated: `Laatst bijgewerkt: ${POLICY_UPDATED}`,
    lead: "Dit zijn de afspraken als je Breinhap gebruikt: de app, breinhap.com en deze website. Door Breinhap te gebruiken, ga je ermee akkoord.",
    sections: [
      ["Wie zijn wij", [`Breinhap is een app van ASafariM in België. Contact: ${mail}.`]],
      [
        "Wat Breinhap is",
        [
          "Breinhap helpt je studeren in korte missies. De app is gratis en heeft geen advertenties.",
          "Breinhap vervangt je leerkracht, je lessen of je handboek niet. Het is ook geen medisch hulpmiddel en geen therapie: de app stelt geen diagnose en geeft geen medisch advies.",
        ],
      ],
      [
        "Wie Breinhap mag gebruiken",
        [
          "Breinhap is gemaakt voor leerlingen van het 3de middelbaar in Vlaanderen, maar iedereen mag de app gebruiken. Ben je jonger dan 18? Praat er dan gerust over met een ouder.",
          "Opdrachten doen op breinhap.com met een code is voor leerlingen van 13 jaar of ouder. Je code is alleen voor jou: geef ze aan niemand door. Ben je ze kwijt? Vraag een nieuwe aan de volwassene die ze je gaf.",
          "Maak je als volwassene een code voor een leerling? Doe dat alleen als de leerling 13 jaar of ouder is, en geef de code alleen aan die leerling. Denk je dat iemand anders de code heeft? Maak dan een nieuwe.",
        ],
      ],
      [
        "De leerstof",
        [
          "We werken de leerstof zorgvuldig uit en laten ze nalezen voor ze in de app komt. Een missie die een ouder zelf maakte voor een eigen kind, kijken we niet na; dat staat er dan bij. Toch kan er een fout in staan. Twijfel je? Check het in je cursus of vraag het aan je leerkracht. Zie je een fout, mail ons dan: dan verbeteren we ze.",
          "De teksten, oefeningen, het logo en de naam Breinhap zijn van ASafariM. Je mag ze gebruiken om zelf te studeren. Ze kopiëren, verkopen of op een andere plek publiceren mag niet zonder onze toestemming.",
        ],
      ],
      [
        "Wat niet mag",
        [
          {
            list: [
              "De app of de website proberen te kraken, te verstoren of te misbruiken.",
              "Breinhap gebruiken voor iets wat de wet verbiedt.",
            ],
          },
        ],
      ],
      [
        "Geen garantie",
        [
          "We doen ons best om Breinhap goed te laten werken, maar we beloven niet dat het altijd zonder fouten of onderbrekingen werkt. De app kan veranderen, en we kunnen een functie stoppen.",
          "Voor zover de wet het toelaat, zijn we niet aansprakelijk voor indirecte schade, zoals een slechter resultaat op een toets. Niets in deze voorwaarden neemt rechten weg die je als consument hebt.",
        ],
      ],
      [
        "Privacy",
        [
          'Hoe we met gegevens omgaan, staat in het <a href="{{privacyHref}}">privacybeleid</a>. Kort: de app bewaart alles op je toestel. Doe je opdrachten op breinhap.com, dan bewaren we alleen wat nodig is voor je opdrachten.',
        ],
      ],
      [
        "Veranderingen",
        [
          "Als we deze voorwaarden aanpassen, zie je dat aan de datum hieronder. Bij een belangrijke verandering zeggen we het in de app.",
        ],
      ],
      [
        "Recht",
        [
          "Het Belgische recht is van toepassing. Is er een probleem, mail ons dan eerst: we zoeken samen een oplossing.",
        ],
      ],
    ],
  },
  en: {
    title: "Terms of use",
    updated: `Last updated: ${POLICY_UPDATED}`,
    lead: "These are the rules for using Breinhap: the app, breinhap.com and this website. By using Breinhap, you agree to them.",
    sections: [
      ["Who we are", [`Breinhap is an app by ASafariM in Belgium. Contact: ${mail}.`]],
      [
        "What Breinhap is",
        [
          "Breinhap helps you study in short missions. The app is free and has no ads.",
          "Breinhap does not replace your teacher, your lessons or your textbook. It is not a medical device or therapy either: the app makes no diagnosis and gives no medical advice.",
        ],
      ],
      [
        "Who may use Breinhap",
        [
          "Breinhap is made for students in their 3rd year of secondary school in Flanders, but anyone may use the app. Under 18? Feel free to talk it over with a parent.",
          "Doing assignments on breinhap.com with a code is for students aged 13 or older. Your code is only for you: don't give it to anyone. Lost it? Ask the adult who gave it to you for a new one.",
          "Are you an adult making a code for a student? Only do that if the student is 13 or older, and give the code only to that student. Think someone else has the code? Make a new one.",
        ],
      ],
      [
        "The content",
        [
          "We write the content carefully and have it checked before it reaches the app. We don't check a mission that a parent made for their own child; it says so. Still, a mistake can slip in. Not sure? Check your course notes or ask your teacher. Found a mistake? Email us and we'll fix it.",
          "The texts, exercises, the logo and the name Breinhap belong to ASafariM. You may use them to study. Copying, selling or publishing them elsewhere is not allowed without our permission.",
        ],
      ],
      [
        "What's not allowed",
        [
          {
            list: [
              "Trying to hack, disrupt or misuse the app or the website.",
              "Using Breinhap for anything the law forbids.",
            ],
          },
        ],
      ],
      [
        "No guarantee",
        [
          "We do our best to make Breinhap work well, but we don't promise it will always work without errors or interruptions. The app may change, and we may stop a feature.",
          "As far as the law allows, we are not liable for indirect damage, such as a lower test result. Nothing in these terms takes away rights you have as a consumer.",
        ],
      ],
      [
        "Privacy",
        [
          'How we handle data is in the <a href="{{privacyHref}}">privacy policy</a>. In short: the app keeps everything on your device. If you do assignments on breinhap.com, we keep only what those need.',
        ],
      ],
      [
        "Changes",
        [
          "When we change these terms, the date below shows it. For an important change, we say so in the app.",
        ],
      ],
      [
        "Law",
        ["Belgian law applies. If there is a problem, email us first: we'll look for a solution together."],
      ],
    ],
  },
};
