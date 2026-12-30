import { langsEigenLijn } from "/shared/cloudadres.js";
import { SOEV_CSS, venster } from "/shared/soevereiniteit.js";
import { foldSections } from "./fold.js";

/** Wie erbij kan, in twee of drie woorden. */
const STAND = {
  jij: ["Alleen jij", "goed"], slot: ["Op slot", "goed"], ja: ["Ja", "goed"], cloud: ["Je cloud kan erbij", ""], link: ["Wie de link heeft", ""], toestel: ["Je toestel", ""],
  soms: ["Niet altijd", "matig"], open: ["Niet op slot", "matig"], nee: ["Nog niet", "matig"], onbekend: ["Niet bekend", ""],
};
const CSS = `
.vs-keuze { display: grid; gap: 6px; justify-items: start; margin: 14px 0; } .vs-keuze small { color: var(--muted); }[data-sec="versleuteling"] p a, .sv-dlg .vs-verder a { color: var(--accent); } .vs-kort { margin: 0 0 12px; padding: 10px 12px; border-radius: 12px; background: var(--accent-soft); } .vs-tech { color: var(--muted); font-size: 13px; } [data-sec="versleuteling"] .sv-merk { white-space: normal; text-align: center; }`;

/**
 * Hoe alles versleuteld is, en vooral: wie de sleutel heeft. Alleen wat de code echt doet, ook waar iets niet op slot zit. Verandert er iets aan
 * de versleuteling, pas dan dit bestand en TRUST.md samen aan. Wat per cloud verschilt komt uit src/zekerheid/versleuteling.ts.
 *
 * Elke regel: [stand, naam, in het kort, hoe het werkt, wie erbij kan, wat het voor jou betekent, technisch, link].
 */
const regels = {
  kluis: ["jij", "Kluis", "Gaat open met een sleutel die jij alleen hebt", "Je toestel zet alles op slot voordat het naar je cloud gaat. Je cloud bewaart alleen onleesbare gegevens.", "Alleen jij, met je kluiswachtwoord, je herstelcode, je vingerafdruk of een fysieke sleutel. Je cloud ziet wel hoeveel erin zit en hoe groot het is.", "Je cloud kan er niet in zoeken. Ben je je wachtwoord én je herstelcode kwijt, dan is de inhoud weg. Open je de Kluis in een browser, dan komt de pagina van je server; in de app komt hij uit de app zelf.", "AES-256-GCM. Wachtwoord: PBKDF2-SHA256 met 1.000.000 rondes. Herstelcode: 160 willekeurige bits.", ["/kluis/", "Open je Kluis"]],
  kluisSleutel: ["jij", "Kluis openen met een fysieke sleutel", "Iets wat je in je hand hebt, in plaats van een wachtwoord", "Je steekt een sleutel zoals een YubiKey in je computer of houdt hem tegen je telefoon. Hij rekent een geheim uit dat je Kluis opent. Dat geheim gaat niet naar je cloud.", "Alleen wie de sleutel heeft en de pincode ervan kent. En jij, met je herstelcode.", "Neem liefst twee sleutels. Je kunt daarna het wachtwoord uitzetten: dan valt er niets meer af te kijken of te raden.", "WebAuthn met de uitbreiding PRF, daarna HKDF-SHA256 en AES-256-GCM.", ["/kluis/#instellingen", "Sleutel toevoegen"]],
  kluisMap: ["jij", "Een map op slot zetten", "Van Bestanden naar je Kluis, met alles erin", "Je toestel versleutelt elk bestand met jouw eigen sleutel. Pas als alles er staat, gaat het leesbare origineel weg.", "Daarna alleen jij. Je cloud kan de map niet meer lezen.", "Zoeken, delen en de assistent werken er niet meer voor. In oude back-ups staan de bestanden nog leesbaar tot die verlopen. Wat je later in een Kluismap zet, kan je cloud lezen tot je de Kluis opent.", "AES-256-GCM, met een eigen sleutel per bestand.", ["/kluis/#bestanden", "Kies een map"]],
  gegevens: ["cloud", "Mail, agenda, contacten, foto's en bestanden", "Ook notities, taken en al het andere buiten de Kluis", "Deze gegevens staan leesbaar op je server. Je cloud controleert bij elk verzoek of iemand erbij mag. Of de schijf zelf op slot zit, zie je bij Je servers.", "Jij, en met wie je iets deelt. Ook wie de server zelf in handen heeft, kan ze lezen: wie hem beheert, of een aanvaller die binnenkomt.", "Daarom kan je cloud zoeken, spam tegenhouden, gezichten herkennen en delen. De assistent draait op je eigen server of telefoon. Is iets zo gevoelig dat niemand anders het mag lezen, zet het dan in de Kluis."],
  appbackup: ["cloud", "Back-ups van andere apps", "Behalve als die app zelf versleutelt", "Je cloud bewaart ze zoals de app ze aanlevert. Sommige apps versleutelen hun back-up zelf; het scherm zegt erbij als dat niet zo is.", "Zonder eigen versleuteling: jij en wie de server in handen heeft.", "Kies in de andere app een wachtwoord voor de back-up als dat kan.", "", ["#instellingen/appbackups", "Back-ups van andere apps"]],
  opslag: ["slot", "Back-ups bij een cloudbedrijf", "Het bedrijf dat ze bewaart, kan er niets van lezen", "Je server versleutelt alles voordat het naar de opslag gaat.", "Je eigen servers, en wie je herstelsleutel heeft. Het opslagbedrijf ziet alleen hoeveel bestanden er zijn, hun namen in code en hoe groot ze zijn.", "Raakt een opslagbedrijf gegevens kwijt aan een aanvaller, dan heeft die er niets aan. Bewaar je herstelsleutel goed: zonder je servers en zonder die sleutel krijgt niemand de back-up open.", "AES-256-GCM in blokken van 1 MB, met sleutels uit de herstelsleutel (HKDF-SHA256)."],
  telefoon: ["telefoon", "Je kopie op je telefoon", "Gaat open met je vingerafdruk, gezicht of pincode", "De app haalt dezelfde versleutelde back-up op. Twee sleutels om hem te lezen liggen achter de beveiliging van je telefoon.", "Wie je telefoon kan ontgrendelen, of je herstelsleutel heeft.", "Met die twee sleutels kan niemand bij je servers of je opslag.", "AES-256-GCM.", ["#instellingen/thuiskopie", "Kopie thuis"]],
  thuis: ["slot", "Je kopie thuis", "Gaat open met je herstelsleutel", "Je NAS haalt dezelfde versleutelde back-up op.", "Wie je herstelsleutel heeft. Wie alleen de NAS meeneemt, kan er niets mee.", "Bewaar de herstelsleutel dus niet op de NAS zelf.", "AES-256-GCM.", ["#instellingen/thuiskopie", "Kopie thuis"]],
  vervoer: ["slot", "Tussen jou en je cloud", "In de app en in de browser", "De verbinding is versleuteld, zoals bij je bank.", "Alleen jouw toestel en je cloud. Je internetaanbieder en de wifi van een hotel zien alleen met welk adres je praat.", "Ook op een openbaar netwerk kun je je cloud gewoon gebruiken.", "HTTPS met TLS 1.2 of 1.3 (AES of ChaCha20). Certificaat van een openbare uitgever."],
  vervoerOpen: ["open", "Tussen jou en je cloud", "Deze pagina is zonder versleuteling geopend", "Je opent je cloud nu via http. Daar zit geen slot op.", "Iedereen op hetzelfde netwerk kan meelezen, ook je wachtwoord.", "Gebruik dit alleen om te proberen. Zet er een domein met https voor als je hem echt gebruikt.", "HTTP zonder TLS."],
  servers: ["slot", "Tussen je servers", "Als je cloud op meer plekken draait", "Berichten en bestanden tussen je servers worden versleuteld en gecontroleerd met een sleutel die alleen je servers hebben.", "Alleen je eigen servers. De scheidsrechter krijgt de sleutel van je gegevens niet. Hij krijgt een eigen sleutel, waarmee hij alleen kan stemmen.", "Je hoeft hier niets voor te doen.", "AES-256-GCM met een sleutel uit de herstelsleutel. Doorgestuurde bezoekers gaan via HTTPS."],
  mail: ["soms", "Mail naar en van anderen", "Zo werkt mail: op slot als de ander dat ook kan", "Je cloud versleutelt de verbinding als de andere mailserver dat aanbiedt. Doet die dat niet, dan gaat het bericht open over het internet. Vraagt het domein van de ander zelf om een veilige verbinding, dan gaat je bericht alleen zo weg, met een certificaat dat klopt. Anders controleren we dat certificaat niet.", "Jouw cloud en de mailserver van de ander kunnen het bericht altijd lezen.", "Stuur een wachtwoord of een kopie van je paspoort liever niet per mail. Mail tussen mensen in dezelfde cloud gaat het internet niet op.", "SMTP met STARTTLS als het kan, zonder controle van het certificaat. Bij een domein met MTA-STS in de stand enforce: TLS 1.2 of hoger met controle, en alleen bij de mailservers die het noemt.", ["#instellingen/mailklaar", "Veilige verbinding eisen voor mail naar jou"]],
  mailStreng: ["slot", "Mail naar anderen", "Gaat alleen weg over een veilige verbinding", "Je cloud controleert of de andere mailserver versleutelt en of het certificaat klopt. Zo niet, dan gaat het bericht niet weg en hoor je dat meteen.", "Jouw cloud en de mailserver van de ander kunnen het bericht altijd lezen.", "Mail die binnenkomt kan nog wel zonder slot aankomen: dat bepaalt de afzender. Stuur iets heel gevoeligs liever met een link en een wachtwoord.", "SMTP met TLS 1.2 of hoger, met controle van het certificaat."],
  programmas: ["slot", "Andere mail- en agendaprogramma's", "Zoals Thunderbird of de agenda van je telefoon", "Ze komen alleen binnen over een versleutelde verbinding, elk met een eigen wachtwoord dat je kunt intrekken.", "Het programma dat je koppelt, en jij.", "Het programma bewaart zelf ook een kopie. Hoe goed die op slot zit, hangt van dat programma af.", "IMAP (993) en SMTP (465) met TLS 1.2 of 1.3; agenda, contacten en bestanden via HTTPS."],
  meldingen: ["slot", "Directe meldingen", "De bezorger ziet niet wat erin staat", "Een melding gaat via een bezorgdienst, zoals die van je browser. De inhoud wordt vooraf versleuteld voor jouw toestel.", "Alleen jouw toestel. De bezorgdienst ziet wel dat er een melding komt, en wanneer.", "Je hoeft hier niets voor te doen.", "Web Push (RFC 8291): AES-128-GCM met een sleutel per bericht."],
  links: ["link", "Wat je deelt met een link", "De link zelf is de sleutel", "De verbinding is versleuteld. Je cloud bewaart de link niet, alleen een controlegetal ervan.", "Iedereen die de link heeft. Met een wachtwoord erop ook dat wachtwoord.", "Zet er een wachtwoord op als het gevoelig is, en stuur dat via een andere weg. Elke link verloopt vanzelf.", "Link van 256 willekeurige bits; bewaard als SHA-256."],
  app: ["slot", "Wachtwoorden in de app", "In het beveiligde deel van je telefoon", "De app bewaart je wachtwoord en je sleutels met een sleutel die de telefoon zelf niet afgeeft.", "Alleen de app, op jouw telefoon.", "Raak je je telefoon kwijt, sluit hem dan af bij Beveiliging.", "AES-256-GCM in de Android Keystore.", ["#instellingen/veiligheid", "Veiligheidscheck"]],
  offline: ["slot", "Wat je offline bewaart", "Op slot, met een sleutel in je telefoon", "De app versleutelt alles wat hij bewaart om zonder verbinding te gebruiken: mail, agenda, taken, notities, bestanden, en wat je wijzigt tot het in je cloud staat. Ook wat de widgets en herinneringen nodig hebben. De sleutel zit in het beveiligde deel van je telefoon.", "Alleen de app, op jouw telefoon. Een kopie van de bestanden van je telefoon is onleesbaar.", "Iemand die je telefoon open in handen heeft, kan de app ook openen. Zet daarvoor het slot op de app aan. Bij uitloggen gaat de sleutel weg. Kopieën van foto's op je telefoon staan gewoon in je galerij: daar geldt alleen het slot van Android.", "AES-256-GCM in stukken van 1 MB; de sleutel staat versleuteld met een sleutel uit de Android Keystore.", ["#instellingen/offline", "Offline op dit apparaat"]],
  offlineBrowser: ["toestel", "Wat je offline bewaart", "Op slot, maar de sleutel ligt in dezelfde browser", "Je browser heeft geen veilige plek voor een sleutel. Alles staat versleuteld op je schijf, met de sleutel ernaast. In de app op je telefoon zit de sleutel wel apart.", "Wie jouw toestel open krijgt, of je hele browserprofiel kopieert.", "Bewaar niets offline op een computer die je met anderen deelt, en zet de schijfversleuteling van je computer aan. Bij uitloggen gaat de sleutel weg.", "AES-256-GCM in stukken van 1 MB; een willekeurige sleutel in IndexedDB.", ["#instellingen/offline", "Offline op dit apparaat"]],
  offlineOud: ["toestel", "Wat je offline bewaart", "Krijgt een slot zodra je de app bijwerkt", "Deze versie van de app kan de sleutel nog niet bewaren. Je telefoon versleutelt zelf wel alles wat erop staat.", "Wie jouw telefoon open krijgt.", "Werk de app bij. Wat er al staat gaat dan vanzelf op slot.", "", ["#instellingen", "Instellingen"]],
  uitvoer: ["slot", "Een download van al je gegevens", "Er zit een wachtwoord op, tenzij je dat uitzet", "Je krijgt één zipbestand dat alleen met het wachtwoord opengaat. Ook de namen van wat erin zit zijn van buiten niet te zien. We stellen een sterk wachtwoord voor; je mag er zelf een kiezen.", "Wie het bestand én het wachtwoord heeft. Je cloud bewaart het wachtwoord niet.", "Bewaar het wachtwoord op een andere plek dan het bestand. Zet je het slot uit, dan kan iedereen die het bestand vindt alles lezen, behalve wat uit je Kluis komt.", "Zip met AES-256 (WinZip AE-2); een zipbestand in een zipbestand. Te openen met onder meer 7-Zip en Keka.", ["#instellingen/gegevens", "Je gegevens meenemen"]],
  wachtwoord: ["slot", "Je wachtwoord", "Niet terug te lezen, ook niet door je cloud", "Je cloud bewaart alleen een controlegetal. Bij het inloggen rekent hij opnieuw uit of het klopt.", "Niemand.", "Een lang wachtwoord houdt raden tegen, ook als iemand de database steelt. Een passkey of een tweede stap helpt het meest.", "scrypt met eigen zout per wachtwoord (N=16384, r=8, p=5; p=1 tot je opnieuw inlogt). App-wachtwoorden zijn willekeurig en bewaard als SHA-256.", ["#instellingen/beveiliging", "Beveiliging"]],
  tweede: ["cloud", "Je tweede inlogstap", "Versleuteld; je cloud moet hem kunnen controleren", "De geheime code van je authenticator-app staat versleuteld in de database.", "Je cloud, want die moet je code kunnen narekenen.", "Een passkey is sterker: daarvan staat alleen een openbaar deel in je cloud.", "AES-256-GCM."],
  koppeling: ["cloud", "Sleutels van koppelingen", "Zoals boekhouden, betalen en Google Drive", "Wat je invult wordt versleuteld bewaard en komt nooit terug op het scherm.", "Je cloud, om de koppeling te gebruiken.", "Trek een sleutel bij de dienst zelf in als je hem niet meer gebruikt.", "AES-256-GCM.", ["#instellingen/koppelingen", "Koppelingen"]],
  mailww: ["cloud", "Wachtwoorden van andere postvakken", "Gmail en andere mail die je laat ophalen", "Ze staan versleuteld in de database van je cloud.", "Je cloud, om je mail op te halen. Wie de hele server in handen heeft, kan ze ook openen.", "Gebruik een app-wachtwoord en trek het in zodra je klaar bent met overstappen.", "AES-256-GCM."],
  mailwwOpen: ["open", "Wachtwoorden van andere postvakken", "Krijgen over een paar dagen vanzelf een slot", "Nu staan ze nog leesbaar in de database van je cloud. Zolang je terug kunt naar een versie die het slot niet kent, wacht je cloud met versleutelen. In de back-up zitten ze al op slot.", "Je cloud, en wie de server in handen heeft.", "Je hoeft niets te doen. Wil je niet wachten, zet het dan nu aan bij Zelf kiezen. Haal je geen mail van elders op, dan geldt dit niet voor jou.", ""],
  herstel: ["slot", "Je herstelsleutel", "Opent alle back-ups, maar niet je Kluis", "Hij staat op het blad dat je zelf bewaart. Je servers hebben alleen de sleutel van de back-ups, omdat zij die maken. Bij een ouder blad is dat dezelfde sleutel. In Beheer op je telefoon maak je een nieuw blad.", "Wie het blad heeft. De back-ups kunnen ook je servers openen.", "Bewaar het blad op papier, op twee plekken. Wie het heeft, kan al je gegevens lezen, behalve de Kluis.", "256 willekeurige bits."],
  pqVast: ["ja", "Back-ups, servers en Kluis", "Gebruiken sloten waar een quantumcomputer weinig aan heeft", "Een quantumcomputer is vooral goed in het kraken van de manier waarop twee computers een sleutel afspreken. Hier wordt niets afgesproken: de sleutel is er al en is lang genoeg.", "", "Je hoeft hier niets voor te doen.", "AES-256; ook met het algoritme van Grover blijft dat buiten bereik."],
  pqCert: ["nee", "Certificaten en handtekeningen", "Dat kan nog nergens op het gewone internet", "Een certificaat bewijst dat je met jouw cloud praat. De uitgevers ervan werken aan een nieuwe soort. Ook passkeys en de handtekening onder de app zijn nog van de oude soort.", "", "Dit is minder dringend: een certificaat vervalsen kan pas als er zo'n computer is. Wat je nu verstuurt, wordt er later niet leesbaar door.", "ECDSA en RSA."],
  pqMail: ["soms", "Mail naar anderen", "Hangt af van de mailserver van de ander", "Je cloud biedt de nieuwe manier aan. Kan de ander het niet, dan gebruiken ze de oude.", "", "Voor mail geldt al: zet niets echt gevoeligs in een bericht.", "X25519MLKEM768 als beide kanten het kennen."],
};
const SCHIJF = {
  ja: ["slot", "De schijf is versleuteld", "De aanbieder versleutelt de schijf en heeft de sleutel.", "Wie de schijf uit het datacenter meeneemt, kan er niets mee. De aanbieder zelf, en wie op de draaiende server binnenkomt, kan er wel bij."],
  eigen: ["slot", "Je gegevens staan in een versleutelde map", "Je cloud versleutelt de map met al je gegevens zelf. De sleutel staat niet op de schijf; de server haalt hem bij het opstarten op bij de aanbieder.", "Een losse schijf, of een kopie ervan, is onleesbaar. De aanbieder zelf, en wie op de draaiende server binnenkomt, kan er wel bij."],
  nee: ["open", "De schijf is niet versleuteld", "Deze server is ingericht voordat Eigen Cloud hier zelf voor een slot zorgde. Een nieuwe server bij deze aanbieder krijgt het vanzelf.", "Wie de schijf zelf in handen krijgt, of er bij de aanbieder bij kan, kan je gegevens lezen. De Kluis blijft ook dan op slot."],
  onbekend: ["onbekend", "We weten niet of de schijf versleuteld is", "Dat hangt af van hoe deze server is ingericht.", "Ga ervan uit dat wie de schijf in handen krijgt, erbij kan. De Kluis blijft ook dan op slot."],
};
const dag = (ms) => new Date(ms).toLocaleDateString("nl-NL", { day: "numeric", month: "long", year: "numeric" });
const ROL = { hoofd: "Hoofdserver", reserve: "Reserve" };

/** Wat we maten: [stand, in het kort]. */
const METING = { true: ["ja", "Gemeten: deze verbinding kan het"], false: ["nee", "Gemeten: deze verbinding kan het nog niet"], null: ["onbekend", "Nog niet kunnen meten"] };
const quantum = (kan, naam, uitleg, jij) => { const [stand, kort] = METING[String(kan ?? null)]; return [stand, naam, kort, uitleg, "", jij, "X25519MLKEM768 (ML-KEM samen met X25519), in TLS 1.3."]; };

export function createVersleuteling({ api, esc, section }, delen) {
  const root = section("versleuteling", "Versleuteling"), fold = {}, stijl = document.createElement("style");
  stijl.textContent = SOEV_CSS + CSS; document.head.append(stijl);
  let alles = regels, offline = "offlineBrowser";

  const chip = (stand) => `<span class="sv-merk ${STAND[stand][1]}">${STAND[stand][0]}</span>`;
  const lijst = (ids) => `<ul class="sv-lijst">${ids.filter((id) => alles[id]).map((id) => `<li><button type="button" data-over="${id}"><span class="sv-naam"><b>${alles[id][1]}</b><small>${alles[id][2]}</small></span>${chip(alles[id][0])}</button></li>`).join("")}</ul>`;

  function toon(id) {
    const [stand, naam, , hoe, wie, jij, tech, link] = alles[id], deel = (kop, tekst) => (tekst ? `<dt>${kop}</dt><dd>${tekst}</dd>` : "");
    const d = venster(`<h2>${naam}</h2><div>${chip(stand)}</div><dl>${deel("Hoe werkt het?", hoe)}${deel("Wie kan erbij?", wie)}${deel("Wat betekent dat voor jou?", jij)}</dl>${tech ? `<p class="vs-tech">Technisch: ${tech}</p>` : ""}${link ? `<p class="vs-verder"><a href="${link[0]}">${link[1]}</a></p>` : ""}`);
    d.querySelector(".vs-verder a")?.addEventListener("click", () => d.close());
  }
  root.addEventListener("change", async (e) => {
    const vak = e.target.closest("[data-streng]"); if (!vak) return;
    const fout = root.querySelector("[data-streng-fout]"); fout.hidden = true; vak.disabled = true;
    try { await api("/api/versleuteling/streng", { method: "PUT", body: { mail: vak.checked } }); await render(); }
    catch (x) { vak.checked = !vak.checked; vak.disabled = false; fout.textContent = x.message; fout.hidden = false; }
  });
  root.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-over]"), nu = e.target.closest("[data-slotnu]"); if (b) return toon(b.dataset.over); if (!nu) return;
    const fout = root.querySelector("[data-streng-fout]"); fout.hidden = true; nu.disabled = true;
    try { await api("/api/versleuteling/slot-nu", { method: "POST", body: {} }); await render(); }
    catch (x) { nu.disabled = false; fout.textContent = x.message; fout.hidden = false; }
  });

  function teken(v) {
    const servers = (v.servers ?? []).map((s, i) => {
      const [stand, kort, hoe, wie] = SCHIJF[s.schijf];
      return [`server${i}`, [stand, `${ROL[s.soort]} · ${esc([s.stad, s.naam].filter(Boolean).join(", "))}`, kort, hoe, wie, "Je cloud kan je gegevens op een draaiende server altijd lezen. Een versleutelde schijf helpt tegen diefstal van de schijf, niet tegen een inbraak op de server."]];
    });
    if (!servers.length) servers.push(["server0", [SCHIJF.onbekend[0], "Je server", ...SCHIJF.onbekend.slice(1), "Zet schijfversleuteling aan bij de aanbieder of op je eigen server."]]);
    const n = v.kluis?.sleutels ?? 0, [stand, naam, uit, ...rest] = regels.kluisSleutel;
    alles = { ...regels, ...Object.fromEntries(servers),
      kluisSleutel: [stand, naam, v.kluis?.alleen ? "Staat aan, en je wachtwoord staat uit" : n ? `Staat aan, naast je wachtwoord. Aantal sleutels: ${n}` : uit, ...rest],
      pqApp: quantum(v.quantum?.app, "Tussen jou en je cloud", "Je cloud spreekt de sleutel op twee manieren tegelijk af: de gewone, en een nieuwe die ook een quantumcomputer niet terugrekent. Je browser of telefoon moet het ook kunnen; de nieuwste browsers kunnen dat.", "Wat iemand nu opneemt, kan die later niet alsnog openen. Houd je browser en telefoon bijgewerkt."),
      ...(v.opslag ? { pqOpslag: quantum(v.quantum?.opslag, "Van je cloud naar de back-up", "Dit gaat over de verbinding met het opslagbedrijf. De inhoud is dan al versleuteld met een lange sleutel, dus ook zonder deze stap blijft hij op slot.", "Je hoeft hier niets voor te doen.") } : {}) };
    root.innerHTML = `<h2>Versleuteling</h2>
      <p class="vs-kort">Wat tussen jou en je cloud reist en wat in de back-up staat, zit op slot. Op de server zelf kan je cloud je gegevens lezen: anders werken zoeken en delen niet. Alleen de Kluis gaat open met een sleutel die jij alleen hebt.</p>
      <p class="muted">Tik op een regel voor hoe het werkt en wie erbij kan.</p>
      <h3>Je gegevens</h3>${lijst(["kluis", "gegevens", "appbackup"])}
      <h3>Je servers en back-ups</h3>${lijst([...servers.map(([id]) => id), ...(v.opslag ? ["opslag"] : []), ...(v.thuis ? ["thuis"] : []), ...(v.opTelefoon ? ["telefoon"] : [])])}
      <h3>Onderweg</h3>${lijst([location.protocol === "http:" && !langsEigenLijn() ? "vervoerOpen" : "vervoer", ...((v.servers ?? []).length > 1 ? ["servers"] : []), v.streng?.mail ? "mailStreng" : "mail", "programmas", "meldingen", ...(v.links ? ["links"] : [])])}
      <h3>Op je telefoon en computer</h3>${lijst(["app", offline, "uitvoer"])}
      <h3>Wachtwoorden en sleutels</h3>${lijst(["wachtwoord", "tweede", "koppeling", v.slot ? "mailww" : "mailwwOpen", ...(v.cluster ? ["herstel"] : [])])}
      <h3>Zelf kiezen</h3><p class="muted">Wij kiezen de standaard; hier kun je ervan afwijken.${v.streng?.wijzigen ? "" : " Alleen de eigenaar van de cloud kan dit wijzigen."}</p>
        <label class="switch"><input type="checkbox" data-streng ${v.streng?.mail ? "checked" : ""} ${v.streng?.wijzigen ? "" : "disabled"}><span><b>Mail alleen versleuteld versturen</b><small>Kan de ander geen veilige verbinding maken, dan gaat je bericht niet weg. ${v.streng?.op ? `Zelf gekozen op ${dag(v.streng.op)}.` : "Dit is de standaard: uit."}</small></span></label>
        ${v.slot ? (v.streng?.slotOp ? `<p class="vs-keuze"><b>Wachtwoorden van postvakken op slot</b><small>Sinds ${dag(v.streng.slotOp)} aan, door jou gekozen.</small></p>` : "") : `<p class="vs-keuze"><b>Wachtwoorden van postvakken op slot</b><small>Standaard wacht je cloud tot je alleen nog terug kunt naar versies die dit slot kennen. Zet je het nu aan, dan kun je niet meer terug naar de versies van daarvoor.</small>${v.streng?.wijzigen ? `<button type="button" class="ghost" data-slotnu>Nu op slot zetten</button>` : ""}</p>`}
        <p class="error" role="alert" data-streng-fout hidden></p>
        ${lijst(["kluisSleutel", "kluisMap"])}
      <h3>Bestand tegen quantumcomputers?</h3><p class="muted">Een computer die dit kan, is er nog niet. Wel kan iemand nu gegevens opnemen om ze later te kraken.</p>${lijst(["pqApp", "pqOpslag", "pqVast", "pqMail", "pqCert"])}`;
    foldSections(root, fold);
  }
  async function render() {
    if (!root.innerHTML) root.innerHTML = `<h2>Versleuteling</h2><p class="muted">Ophalen…</p>`;
    try {
      const [v, hier] = await Promise.all([api("/api/versleuteling"), navigator.serviceWorker?.controller ? delen.offline.message("status").catch(() => null) : null]), slot = hier?.slot;
      offline = !slot?.app ? "offlineBrowser" : slot.soort === "app" ? "offline" : "offlineOud"; teken(v);
    } catch (e) { root.innerHTML = `<h2>Versleuteling</h2><p class="error" role="alert">${esc(e.message)}</p>`; }
  }
  return { show: (naam) => (naam === "versleuteling" ? render() : undefined) };
}

export const onderdeel = { maak: createVersleuteling, instellingen: (deel, naam) => deel.show(naam) };
