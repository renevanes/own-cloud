# De slak — Eigen Cloud over meerdere aanbieders in Europa

Eigen Cloud kan als **cluster** draaien: verspreid over meerdere aanbieders in Europa, met automatische failover, zelfherstel, versleutelde back-ups, en de mogelijkheid om te **verhuizen**, te **vermenigvuldigen** en te **slapen**. Je richt het in met de **beheerconsole** (`npm run beheer`, zie de README) en bestuurt het daarna vanuit de app (tab **🐌 Servers**) of de console. De CLI `eigen` blijft beschikbaar voor wie dat prettig vindt.

```
            ┌──────────── DNS (deSEC + 2e aanbieder) ────────────┐
            │  cloud.<domein> / mail.<domein> → alle data-nodes  │
            └───────────────┬───────────────────────┬────────────┘
                            │                       │
   🇳🇱 Scaleway Amsterdam    ▼                       ▼   🇩🇪 Hetzner Falkenstein
   ┌───────────────────────────┐   wijzigingen   ┌───────────────────────────┐
   │ data-node  👑 leider      │ ──────────────▶ │ data-node  (warme stand-by)│
   │ schrijft · upload · jobs  │ ◀── stemmen ──▶ │ secundaire MX · leesreplica│
   └─────────────┬─────────────┘                 └─────────────┬─────────────┘
                 │            🇫🇮 witness (stemt alleen)        │
                 │            Hetzner Helsinki / thuis          │
                 ▼                                              ▼
   ┌──────────────── versleutelde object-opslag (S3) ─────────────────────────┐
   │ replica 🇳🇱 Scaleway   replica 🇩🇪 Hetzner   back-up 🇫🇮 UpCloud (onveranderbaar) │
   │ snapshots · wijzigingen (point-in-time) · bestanden · manifest            │
   └──────────────────────────────────────────────────────────────────────────┘
```

## Hoe het werkt

| Onderdeel | Werking |
|---|---|
| **Snel en goedkoop** | Bestanden die lang niet open waren gaan naar een goedkopere plek, zo snel als het profiel zegt (`src/cluster/lagen.ts`, `verdelen.ts`): grote bestanden van de schijf van de server, en in de werkopslag naar een zuinige klasse (Scaleway One Zone, OVHcloud en AWS Infrequent Access). Een back-up schrijft nieuwe bestanden meteen zuinig of in het archief (Glacier); wat er al stond blijft staan, want een back-up bewaart elke versie. Van elk bestand blijft een kopie die meteen leest, behalve als iemand zelf het diepe archief kiest (hieronder), en van de server gaat alleen wat op twee andere plekken staat. Naar de zuinige klasse gaat iets alleen als het onder de streep scheelt (`klassekosten.ts`): de prijs van de klasse, plus eruit halen maal hoe vaak je cloud alles leest voor de tests hieronder, plus de verzoeken en de kleinste grootte. Scheelt het minder dan 5%, of is een prijs onbekend, dan blijft het gewoon. Alle prijzen staan met bron en datum in `klassen.ts`. Wat een minimale tijd heeft, gaat pas als het daar al zo lang staat. Waar iemand voor een opslag zelf `zuinig` koos of voor het diepe archief, geldt die keuze. One Zone staat in één gebouw: daar gaat iets alleen heen als er ook een kopie in een andere stad staat. Terug naar gewoon kan Scaleway niet zelf, dus dan stuurt de leider het bestand opnieuw, nadat hij de inhoud heeft nagekeken (`weerGewoon`). Zonder gekozen profiel geldt de regel hieronder. |
| **Zelf ruimte maken** | Koos iemand niets (geen profiel, geen soort, geen map), dan gaat wat groter is dan 1 MB en drie maanden niet open was van de servers af (`STANDAARD` in `lagen.ts`). Een week later zet de leider het in de werkopslag in de zuinige klasse, maar alleen als lezen daar gratis is, er geen minimale tijd geldt, de prijs zeker lager is (`zekerGoedkoper`, nu alleen Scaleway) en de dagelijkse controle een kopie in een andere stad goed vond. Valt die andere kopie weg, dan gaat het terug naar gewoon. Voordat er voor het eerst iets naar de zuinige klasse van een opslag gaat, ook door een eigen keuze, doet de leider het voor met een eigen bestand van 200 KB: heen, terug, inhoud vergelijken, weghalen (`klasseproef.ts`, uitslag in `opslag_proef`). Lukt dat niet, dan gaat er niets heen, zegt het scherm waarom en volgt na een dag een nieuwe poging. Bij eerst vragen en uit verandert er in de opslag niets. Vlak voor elk bestand leest de leider de keuze opnieuw (`nogSteeds` in `verdelen.ts`): zet iemand het halverwege een ronde uit, dan blijft de rest staan waar het staat. De stand staat in `opslag_vanzelf` (`src/opslag/vanzelf.ts`). Een bestaande cloud krijgt eerst bericht en dan zeven dagen; datum en bericht worden samen bewaard (`vanzelfronde.ts`). Een eigen keuze gaat altijd voor. Het begint pas als elke server `opslag-vanzelf-v1` kent. Voor wie bij een aanbieder huurt geldt hetzelfde; die aanbieder betaalt het ophalen en kan het per bundel uitzetten (`uitPakket`, BROKER.md bij *Regels en pakketten*). |
| **Zelf bepalen wanneer en waar** | Van sterk naar zwak: map of bestand, soort, server, de hoofdschakelaar, profiel, standaard (`tempo` in `verdelen.ts`). De hoofdschakelaar kan op vanzelf, eerst vragen of uit. Bij eerst vragen telt geen antwoord als nee; de vraag komt pas bij 5 GB of 5% van een schijf, hooguit één keer per week (`src/opslag/ruimtevraag.ts`). Een server die niet meedoet (`opslag_servers`) houdt alles en haalt terug wat eraf was; een server die hem vervangt neemt dat over (`erfServer`). Dat gaat alleen over zijn schijf, niet over de soort opslag. Nu ruimte maken is een opdracht voor één keer (`opslag_opdracht`, drie dagen geldig, voor alle servers of één): gewoon, of alles boven 1 MB dat op dat moment een dag niet open was. De regel hieronder geldt ook dan. Dit kan pas als elke server `opslag-zelf-v1` kent. Wat er per server af is en terugkwam: `ruimtestand.ts`. |
| **Eerst nakijken, dan pas weg** | Een server haalt een bestand alleen van zijn eigen schijf als er een hele kopie staat in twee opslagen die niet op dezelfde plek zijn (`plekVan`: aanbieder en plaats). Heel is: na het schrijven opgehaald en vergeleken, door de controle van de back-ups of door `goedekopie.ts` nu. Vlak voor het weghalen kijkt hij nog eens of allebei de kopieën er staan, en of het bestand intussen niet geopend, veranderd of vastgezet is. Geeft een opslag geen antwoord of klopt er iets niet, dan blijft het staan. Dit geldt ook bij een profiel. |
| **Zelf kiezen** | Scherm Opslag en kosten (`soortenroutes.ts`): per soort gegevens volgt het je profiel, of is het snel, goedkoop of archief. Per map of bestand kan ook (`src/opslag/vast.ts`); dat gaat voor, en snel wint. Elke wijziging komt met naam en datum in `opslag_log`. |
| **Profiel voor je opslag** | Boven aan Opslag en kosten (`src/cluster/opslagkosten.ts`): wat de cloud kost, je grens, en het bedrag over een half jaar. Die voorspelling neemt de groei van de server die het hardst groeit en laat grotere servers weg; mist er een prijs, dan staat er geen bedrag. Daaronder vier keuzes (`opslagprofiel.ts`): Alles bij de hand, Na een jaar, Na drie maanden en Na een maand. Na een jaar kiezen kan pas als elke server `opslagprofiel-jaar-v1` kent. De keuze staat in `plaats_voorkeur.opslag`, of zonder profiel in `opslag_profiel`. Het archief is een eigen keuze bij Na een maand (`opslag_profiel_archief`); wie die keuze al had vóór het archief apart werd, houdt het. Wat elk profiel scheelt rekent de leider uit bij het verdelen, met dezelfde regels als het verplaatsen (`opslagprofielkosten.ts`). |
| **Eén grens per maand** | `kostenGrens` (`src/kostengrens.ts`, leest alleen instellingen) geeft het bedrag dat telt voor alles samen: servers, opslag, verkeer, vaste kosten en btw. Staat er bij Kosten iets anders dan bij Profiel, dan telt de laagste. De cloud voert het advies van Profiel pas vanzelf uit als de eigenaar dat bedrag bevestigde (`cost_grens`), ook als het goedkoper wordt, want verhuizen kost even dubbele servers. Wie alleen de kosten beheert mag een bedrag invullen, niet bevestigen. Lager zetten hoeft niet opnieuw bevestigd, hoger wel. Is een prijs onbekend of niet in euro's, of past het niet, dan gebeurt er niets vanzelf en staat er waarom (`waaromNietUitgeven`). Dubbele servers tijdens een verhuizing tellen als eenmalig bedrag (`dubbel.ts`, `tijdelijk.ts`). Oude bestanden verplaatsen en een kapotte server vervangen wachten hier niet op, en een verhuizing die al loopt gaat door. Wijzigt een oudere server of de beheerconsole een van de bedragen, dan is de grens niet meer bevestigd; dat is de veilige kant. |
| **Terugdraaien als het past** | Terugdraaien bij Profiel begint niet als alles niet meer op de schijf van toen past, met 20% vrij (`src/cluster/terugpast.ts`, ruimte uit `schijfnodig.ts`). De app noemt dan de goedkoopste maat bij dezelfde aanbieder en op dezelfde plek die wel past, met minstens het geheugen en de processors van toen, met zijn prijs, en zegt het erbij als je cloud daarmee boven de grens komt. Is de schijf van toen niet bekend, dan houdt je cloud niets tegen. De grotere server gaat toch pas weg als de nieuwe alles heeft. |
| **Archiveren** | In Bestanden, per bestand, map of een paar tegelijk (`src/opslag/archief`, scherm Archief). Gewoon archief: meteen van de server en in de werkopslag zuinig, en het opent altijd. Diep archief: in elke opslag die dat heeft naar Glacier, dus terughalen kan een dag duren en kost iets. Dat vraagt altijd een mens (`opslag_terug`, `terugRonde`), of de cloud zelf als er een kopie mist. De keuze staat in `opslag_vast`, sinds wanneer in `opslag_archief`. Diep telt alleen als iedereen met dezelfde inhoud dat koos, en een foto gaat pas weg als zijn voorbeeld bewaard is (`archief_beeld`). Wat geopend of teruggehaald is blijft een week op de server. Gedeeld en offline bewaard gaat alleen mee als je dat erbij kiest. Kan pas met twee plekken buiten de server en als elke dataserver `opslag-archief-v1` kent. |
| **Voorstellen en regels voor het archief** | `src/opslag/archief/regels.ts`. Standaard stelt de cloud voor wat een jaar niet open was en gebeurt er niets zonder ja. Per map en per soort kan het anders: eerder, dieper, vanzelf of nooit. De dichtste map gaat voor, dan de soort, dan de rest. Een map die helemaal oud is gaat in zijn geheel, anders alleen de oude bestanden vanaf 1 MB. Nooit mee: wat gedeeld of ergens offline bewaard wordt (`offline_houd`, elk toestel geeft het zelf door), een Kluismap, en alles waarvoor al iets gekozen of overgeslagen is. Tellen gebeurt in de leesdraad, één keer per dag per mens (`regelRonde`). Geen meldingen; alleen een regel bij Wat moet er nog, vanaf 100 MB. |
| **Op gebruik** | `bestand_gebruik` onthoudt wanneer en op hoeveel dagen een mens iets opende (`src/opslag/gebruik.ts`). Leest de cloud zelf, geef dan `{ stil: true }` mee aan `ensureLocal` of `leesLokaal`. Groot gaat twee keer zo vroeg, vaak gebruikt blijft twee of vier keer zo lang (`wachtdagen`). Zonder eigen keuze blijft groot ook drie maanden (`wachtVoor`). Een import neemt de datum van elders over (`alOud`), ook voor mail uit een ander postvak of een back-up van Google (`oud` bij `storeRawMessage`). Gewone nieuwe post telt altijd als nieuw, welke datum er ook in staat. Is een schijf tijdens het binnenhalen voor meer dan 85% vol, dan kijkt elke server, ook een reserve, elke tien minuten wat eraf kan. |
| **Inpakken en ontdubbelen** | Zelfde inhoud staat in Bestanden, Mail en Foto's maar één keer op de schijf, en oude tekst is ingepakt (`src/opslag/inpakken.ts`). In de opslag kan inpakken ook (`klein.ts`, staat standaard uit): eerst gzip, dan versleutelen, als "EC2" in plaats van "EC1". Oudere versies lezen dat niet. In stukken knippen en die ontdubbelen doen we niet: dan hangt een bestand aan veel losse stukken en is herstellen kwetsbaar. |
| **Ingepakt op de schijf** | Mail en tekstachtige bestanden die een week niet open waren pakt elke server op zijn eigen schijf in (`src/ingepakt.ts`, `src/opslag/inpakken.ts`), en dezelfde inhoud op twee plekken staat er één keer. Het origineel gaat pas weg als het ingepakte bestand weer precies dezelfde SHA-256 geeft. In de database, tussen servers en in de opslag verandert er niets. |
| **Eén schrijver** | Leiderverkiezing volgens Raft. Met 2 data-nodes + 1 witness is er altijd een meerderheid zolang er 2 van de 3 bereikbaar zijn. Wie er meestemt volgt uit de indeling, zie [Elke indeling](#elke-indeling). Voor een verkiezing vraagt een server eerst rond (peilen) of genoeg anderen de leider ook kwijt zijn; zo zet een server die net herstart is of even stilstond een gezonde leider niet af. Wie wijzigingen mist die een ander wel heeft, laat die ander 14 seconden voorgaan. |
| **Fencing in de database zelf** | Schrijven mag alleen tot `lease_until`, en dat wordt in SQLite-triggers gecontroleerd met de klok. Een leider die vastloopt of bevriest kan na het verlopen van zijn lease niets meer schrijven, ook niet via een ander proces (import, set-password). Andere nodes stemmen pas na `STICKY > LEASE`, dus twee schrijvers tegelijk kan niet. |
| **Replicatie** | Elke wijziging wordt via triggers vastgelegd in `_changelog` en semi-synchroon naar de stand-by gestuurd: een schrijfactie (of binnenkomende mail) wordt pas bevestigd als hij op 2 data-nodes staat, of op 1 data-node en in één opslag. Staat er veel tegelijk te wachten, dan gaat het in stukken die meteen op elkaar volgen; is na 5 seconden nog geen enkele tweede plek bij, dan is het antwoord "nog niet bevestigd". Verandert de sleutel van een rij, dan gaat dat als "oude weg, nieuwe erbij", want een volger zoekt een rij op zijn sleutel. |
| **Nieuwe leider** | Kijkt vóór zijn eerste schrijfactie in elke opslag of daar bevestigde wijzigingen staan die hij mist, en neemt die over (`src/cluster/inhalen.ts`). Geeft een opslag geen antwoord, dan wacht hij daar hooguit 10 s op. |
| **Afgezette leider** | Heeft hij nog niet-gerepliceerde wijzigingen, dan ziet hij dat bij terugkeer. Hij **bewaart zijn oude database** in `data/orphans/` en herstelt zichzelf vanaf de opslag. Getest met een bevroren leider. |
| **Doorsturen** | Elke data-node bedient de webapp. API-verzoeken op een volger gaan door naar de leider, en DNS wijst naar alle data-nodes. Failover hangt dus **niet** van DNS af. |
| **Mail** | `mail.<domein>` wijst naar alle data-nodes. Een volger neemt mail aan, zet die op schijf en geeft hem door aan de leider (secundaire MX). Tijdens slapen krijgen afzenders een `451` en proberen ze het tot ±5 dagen opnieuw. |
| **Opslag** | Snapshots + wijzigingssegmenten + bestanden, **versleuteld vóór verzending** (AES-256-GCM, sleutels afgeleid van jouw hoofdsleutel). Aanbieders zien alleen ruis. |
| **Back-up ≠ replica** | Opslag met `purpose: backup` wordt vanzelf nooit opgeruimd. Bij Back-ups kiest de eigenaar een bewaarschema en de soort opslag; hoe dat werkt staat hieronder bij "Bewaarschema's en losse back-ups". Zet daar versiebeheer/object-lock aan, met inloggegevens die alleen mogen schrijven. Foto's gaan eerst 30 dagen naar de prullenbak. |
| **Bewaarschema's en losse back-ups** | `bewaarschema.ts` rekent (zonder iets te doen) uit wat blijft: alles van de laatste dagen, en van daarvoor de eerste volledige back-up van elke dag, week, maand, elk kwartaal of jaar. Vaste profielen, zelf samen te stellen, en per opslagplaats anders. De uitvoering staat in `uitdunnen.ts` en `uitdunronde.ts`: op zijn vroegst een dag na de keuze, alleen na een dagelijkse controle waarbij alles goed was, hooguit één opslagplaats per dag, nooit bij een gat, geteld vanaf de nieuwste back-up, en nooit iets uit `blobs/`. Staat alles in een opslagplaats langer op slot, dan blijft het daar zo lang. Wat ouder is kan in een andere soort opslag staan: eerst komt er een kopie in `db/lang/`, en pas een latere ronde haalt de gewone weg. Losse back-ups (`lossebackups.ts`, tabel `losse_backups`) staan in `db/los/`, met een reden, een einddatum en als het kan een slot; geen schema raakt ze aan. Een bestand in `db/los/` zonder regel in de tabel blijft altijd staan. Oudere versies kijken niet in `db/lang/` en `db/los/`. Scherm: `src/backups` en `web/features/backups.js`. Tests: `test/uitdunnen.test.ts`, `test/backups.test.ts`. |
| **Op slot voor iedereen** | Kiest de eigenaar dat bij Back-ups (3 of 6 maanden), dan maakt de leider elke 30 dagen een losse back-up met een slot in COMPLIANCE-modus: tot de einddatum kan niemand hem weghalen, ook niet met de sleutel van de eigenaar. `langslot.ts` geeft de stand van je cloud (`manifest.enc`) en elk bestand dat bij die back-up hoort hetzelfde slot, en verlengt dat elke maand. Er komt dus alleen een kopie van de database bij. Wat pas in de back-up kwam heeft al een gewoon slot van 30 dagen, en niet elke aanbieder laat daar meteen een ander op toe: je cloud komt er elke week op terug. Wat nergens meer bij hoort krijgt geen slot. Een opslag zonder object-lock doet niet mee, en loopt de klok van de server niet gelijk met die van de opslag, dan gaat er niets op slot. Uitzetten geldt voor de volgende maand. Terughalen gaat zoals altijd: een volledige back-up in `db/los/` is genoeg. Tests: `test/langslot.test.ts`. |
| **Weggegooide bestanden** | De inhoud van wat uit de prullenbak is, blijft in elke opslagplaats staan. De dagelijkse controle legt in `blob_los` vast sinds wanneer er niets meer naar een bestand verwijst (`src/cluster/weggegooid.ts`); de eigenaar ziet bij Back-ups hoeveel dat is. Pas als die bij Regels kiest hoe lang dat mag blijven, gaat het daarna echt weg, met alle oude versies: alleen als alles op elke opslagplaats goed is, één opslagplaats per dag, en elk bestand wordt vlak ervoor nog eens nagekeken. Wat bij een losse back-up hoort blijft, zolang die er is (`vastgehouden` in `losselijst.ts`). De teller loopt alleen als er ook echt gekeken wordt, dus een cloud die lang uit stond of een klok die springt maakt niets ineens oud genoeg. Waar de sleutel van de cloud niets mag wissen komt elke maand een versleutelde lijst voor de actie `back-ups-uitdunnen` (`src/console/weggegooidwissen.ts`), en een eigen machine ruimt zelf op (`src/opslag/main.ts`). |
| **Back-uptests** | Vier vragen, elk met een eigen ritme (`src/cluster/backupdoelen.ts`): het profiel bepaalt het, en de eigenaar kan per vraag iets anders kiezen. **Is alles er?** Elke dag de lijst uit de database naast de lijst van elke opslagplaats, zonder iets op te halen; wat ontbreekt gaat er meteen opnieuw heen (`backupcontrole.ts`). **Is alles nog heel?** Elke dag een deel van de bestanden ophalen en nakijken, zodat alles op elke plek binnen de gekozen tijd aan de beurt komt; wat stuk is wordt vervangen als er ergens een goed exemplaar is (`backupheel.ts`, de stand per vak in de tabel `backup_vakken`). Kost lezen in een klasse geld (`betaaldlezen.ts`), dan leest hij het daar elk half jaar, zolang een andere plek in het gewone ritme klopt; wat is overgeslagen telt nergens als bewezen. Uit het archief vraagt hij elk kwartaal hooguit vijf bestanden terug en kijkt die later na (`archiefproef.ts`). **Krijg ik mijn cloud terug?** Een volledige proef (de opdracht `drill`, `backuptest.ts`) uit steeds één opslagplaats, om de beurt: database herstellen, integriteit nakijken, en elk bestand op grootte en SHA-256. **Ook zonder mijn servers?** Een oefening op tijdelijke servers (hieronder), of dezelfde proef op een server buiten je cloud (`buitentest.ts`, MIJN-CLOUD.md). De leider kijkt elke tien minuten wat er aan de beurt is (`backupronde.ts`) en doet één test tegelijk, naast de hoofdlus. |
| **Back-uptests: regels** | De tests kijken naar de opslagplaatsen die er nu zijn: een nieuwe (ook dezelfde naam op een andere plek, `kenmerk` in `stores.ts`) is meteen aan de beurt en telt pas als bewezen na een volledige proef; een oude ontkoppelen kan pas als een blijvende bewezen is. Een test van buiten telt daarvoor niet. Een update wacht nooit op een test: begint er een, dan stopt de test, en daarna gaat hij verder. Vakken en bestanden die al nagekeken waren tellen mee (`backuptesttussenstand.ts`), het terughalen begint opnieuw, zodat een uitslag bij één versie hoort. Elke uitslag bewaart de versie en hoeveel servers en opslagplaatsen er toen waren. Een opslagplaats die niet antwoordt of nog gevuld wordt is geen fout, maar ook geen bewijs; een back-up waar niets in staat telt nooit als gelukt (`testuitslag.ts`). Gaat het mis, dan volgt de volgende na 1 uur, 6 uur, 1 dag en 3 dagen, en daarna in het gewone ritme. Vraag je om een test die al loopt of wacht, dan is dat dezelfde. Welke tabellen naar bestanden verwijzen staat op één plek (`verwijzingen.ts`): een nieuwe tabel met bestanden hoort daar bij. De eigenaar ziet alles bij Mijn cloud, Onderhoud en back-ups, Back-uptests (`src/zekerheid/backuptests.ts` en `backupdoelen.ts`). |
| **Hackoefening** | De vijfde vraag bij Back-uptests: komt alles terug als iemand op je servers inbreekt en je back-up probeert te vernielen? (`hackoefening.ts`) Elk kwartaal, na een geslaagde volledige proef, en bij een nieuwe back-up meteen. Je cloud zet in elke back-up een klein verzonnen cloudje neer, in `oefening/<nummer>` en met eigen sleutels, zonder server. Daarna doet hij met zijn eigen sleutel wat een inbreker zou doen: alles overschrijven, wissen, en oude versies voorgoed proberen te wissen. Dan gaat hij terug naar vlak ervoor zoals Beheer dat doet (`terugkijken.ts`) en vergelijkt elk bestand. Goed is alleen: alles terug, en geen enkele oude versie echt weg te krijgen. Eén back-up die het doorstaat is genoeg; een opslagplaats zonder oude versies telt niet mee. Voorgoed wissen kan alleen in die tijdelijke map (`wisMetGeweld` in `stores.ts` weigert elke andere). De map is kleiner dan een MB en gaat weg zodra het slot eraf is; mag je cloud daar niets wissen, dan ruimt Beheer hem op. |
| **Een bestand dat bij een test niet goed terugkomt** | `recovery.ts` probeert het drie keer, en daarna nog eens aan het eind: na 5 seconden, en als de opslag geen antwoord gaf ook na 20 en 60 seconden. De uitslag houdt "ontbreekt", "beschadigd" en "geen antwoord" uit elkaar en bewaart de foutmelding zonder de naam van het bestand. Daarna haalt je cloud precies die bestanden zelf nog eens op en zet ze zo nodig opnieuw neer (`kijkNa` in `backupheel.ts`). Dat geldt voor de volledige proef en voor de oefening. |
| **Oefening zonder je servers** | `src/cluster/oefening/`. Elk kwartaal (of zoals de eigenaar kiest) huurt de leider een lege server, die de cloud terughaalt uit alleen één opslagplaats: database, elk bestand op SHA-256, en alle onderdelen één keer open. Daarna komt er een reserve bij, en verdwijnt de eerste server zonder waarschuwing. De derde stem heeft de opslag met de tijdelijke map (`opslagstem/`, onder dezelfde voorwaarden als in je eigen cloud: de aanbieder belooft het, en elke tijdelijke server doet zelf de proef). Ook als je eigen cloud een derde server heeft: zo weet je of die nodig is. Kan de opslag het daar niet, of niet binnen tien minuten, dan komt er alsnog een scheidsrechter op dezelfde machine als de reserve, want dat zegt niets over je back-up. De uitslag noemt wie het was. De uitslag zegt of de reserve elke bevestigde wijziging heeft en hoe lang er niets op te slaan was. Dan gaat alles weg. `regie.ts` draait op de echte leider en houdt de stand in de instelling `oefening`, zodat een nieuwe leider hem afmaakt; `server.ts` is de kant van de tijdelijke servers. |
| **Oefening: regels** | De tijdelijke servers vormen een eigen cluster (`oefening-<naam>`) met eigen sleutels, een eigen map `oefening/<nummer>` in een van je opslagplaatsen: het liefst de werkopslag, anders een back-up die geen oude versies bewaart, en anders gewoon een back-up. Voordat er een server besteld wordt, kijkt de leider of die opslag nu echt iets aanneemt. In een back-up op slot houdt de aanbieder de gewiste map nog dertig dagen vast; elke week kijkt de leider of hij echt weg mag (`oefening_rest`), zonder het slot te omzeilen en zonder iets anders in die back-up aan te raken. Een opslag waar de sleutel van de cloud niets mag wissen (zo maakt de console een extra back-up bij Scaleway) is de laatste keus: de tijdelijke map blijft daar staan tot de eigenaar in Beheer *Back-ups opruimen* kiest. Een eigen machine telt niet mee, want daar kan de leider niets weghalen. Hun instellingen staan versleuteld in die map en gaan weg zodra ze gelezen zijn: alleen de sleutels om de back-up te openen en de toegang tot die ene opslagplaats, waar ze alleen uit lezen; niet de hoofdsleutel en niet de sleutels van je aanbieders. Ze zijn van buiten niet te openen, krijgen je adres niet, en alles naar buiten is dicht (`netdicht.ts`); wat er in de echte cloud aan het werk was, wordt in de kopie gewist. Komen er een paar bestanden niet goed terug (hooguit 1% of twintig), dan loopt de rest van de oefening gewoon af: de uitslag is "mislukt", maar je weet ook of alles opent en of de reserve het overneemt. De oefening begint pas als een volledige proef uit een opslagplaats gelukt is, en alleen als de verwachte prijs onder de grens per keer blijft (standaard 1 euro; `oefening_grens`). Liefst bij een andere aanbieder dan de hoofdserver, en daarbinnen de goedkoopste die past. Een update, verhuizing of slapen gaat voor. Lukt het opruimen niet, dan blijft de leider het proberen, waarschuwt hij na een half uur, en zet de server zichzelf uit; een ronde om de zes uur zoekt wat er toch is blijven staan. De uitslag telt nooit als bewijs om een opslagplaats weg te halen. Lukt hij niet, dan volgt een nieuwe na 1 en na 3 dagen, en daarna in het gewone ritme. |
| **Oefening met overstappen** | `oefening/overstap.ts` (op de echte leider) en `proefcloud.ts` (op de tijdelijke servers). Bewijst in het echt wat in de tests alleen nagebootst is: ergens anders verdergaan, zelf opslag maken, en een oude cloud die op slot gaat. Het is een kleine cloud met verzonnen gegevens, een eigen hoofdsleutel en een eigen naam (`overstap-<naam>`, apart van `oefening-<naam>`). De opslag maakt hij waar dat kan met de sleutel die de cloud al heeft (`metServers` en `weg` in `OpslagMaken`, nu UpCloud); anders, of als dat mislukt, in een tijdelijke map. Op elke plek schrijft hij gegevens op via de gewone app en telt hij door. Dan gaat de server uit, start `provisionFirstNode` hem bij de volgende aanbieder zoals Beheer dat doet, en moet daar alles zijn, ook de laatste bevestigde telling. Daarna gaat de oude weer aan: die moet zichzelf op slot zetten, niets meer aannemen, en van buiten als `opgevolgd` te zien zijn, terwijl de nieuwe doorgaat. Zo langs hooguit drie aanbieders (`overstapkeuze.ts`), eerst wie het langst niet aan de beurt was. |
| **Oefening met overstappen: regels** | Zelfde ritme als de oefening zonder je servers, nooit tegelijk (staat die binnen een dag gepland, dan gaat hij voor), en samen onder dezelfde grens per keer. Vanzelf begint hij pas als een volledige test van de back-up hier geslaagd is: een nieuwe cloud, of een die net ergens anders verderging, gaat niet meteen oefenen. De server krijgt geen sleutels van je aanbieders, is van buiten dicht en zet zichzelf uit als niemand hem weghaalt, ook nadat hij uit en aan is geweest. Is er ergens geen server over, dan probeert hij een andere maat of plek bij dezelfde aanbieder. Opruimen haalt eerst de servers weg en dan de opslag, blijft het proberen, en kijkt elke zes uur of er nog iets staat. De uitslag staat in `cluster_events` als `oefening-overstap`. Niet bewezen hiermee: opslag maken bij een aanbieder waar een sterke sleutel voor nodig is, Beheer zelf op een telefoon, en het adres van je cloud. |
| **Nieuwe servers** | Cloud-init bevat géén geheimen: alleen een download-link die na 2 uur verloopt en een eenmalige token. De echte configuratie staat versleuteld in de opslag en wordt na het aansluiten verwijderd. |
| **Jobs** | Vermenigvuldigen, verhuizen, verwijderen, slapen en brandoefening zijn duurzame jobs in de gerepliceerde database. Valt de leider halverwege weg, dan maakt de nieuwe leider de job af. |
| **Eén trage stap** | De leider doet zijn werk in een lus: wijzigingen naar de opslag, jobs, herstellen, bijwerken. Hij wacht hooguit een minuut op één stap; duurt die langer, dan loopt hij ernaast verder en gaat de rest door (`src/cluster/doorloop.ts`). Elke opslag is een eigen stap. Nieuwe stap in `leaderLoop` die iets van buiten nodig heeft? Zet hem in `stap(…)`. |
| **Zelfherstel** | Is een node langer dan *X* min (standaard 15) onbereikbaar, dan zet de leider een vervanger bij een andere aanbieder of in een ander land, en verwijdert de oude. Zijn er te weinig nodes, dan vult hij aan. |
| **Kosten bewaken** | Elk half uur zoekt de leider bij elke aanbieder naar servers met het cluster-label die niet (meer) in het register staan, en ruimt die op. |

## Elke indeling

Een cloud kan één server en één opslag hebben, of zes servers bij vier aanbieders, en dat kan onderweg veranderen (een ander profiel, een server erbij, een opslag die
stopt). Code, schermen en taken nemen dus nooit een vaste indeling aan.

| Indeling | Valt de hoofdserver weg | Valt een andere weg |
|---|---|---|
| 1 dataserver, met of zonder scheidsrechters | Stil tot hij terug is, of `wake` uit de opslag | Werkt door |
| 2 dataservers zonder scheidsrechter | Stil tot hij terug is; de reserve heeft alles | Werkt door |
| 2 dataservers en een telefoon die meebeslist | De reserve neemt het over als de telefoon bereikbaar is; anders stil tot een van de twee terug is | Werkt door |
| 2 of meer dataservers, samen 3 of meer servers | Een ander neemt het over | Werkt door zolang meer dan de helft er is |

- **Wie meestemt** (`src/cluster/stemmers.ts`): kan geen ander het vanzelf overnemen (minder dan drie servers, of maar één met gegevens), dan stemt alleen de
  leider. Anders zou de cloud juist stilvallen als de reserve of de scheidsrechter wegvalt. Verandert de indeling, dan telt de vorige groep mee tot genoeg
  servers de nieuwe kennen, ook na een herstart, zodat er nooit twee leiders zijn. Een geplande wissel (bijwerken, verhuizen, Hoofdcloud maken) kan ook met twee
  servers: het doel stemt dan alvast mee.
- **Wat een scheidsrechter kan** (`src/cluster/bewezen.ts`, `getuigesleutel.ts`): stemmen en zeggen hoe het gaat. Elke scheidsrechter heeft een eigen sleutel, die je servers zelf afleiden uit de
  hoofdsleutel (`sleutelVanLid`). Hij leest dus niet wat je servers elkaar sturen of wat een andere scheidsrechter krijgt, en kan bij een server met gegevens alleen vragen of hij zich
  mag aansluiten. Praat je met een server, geef `rpc` dan mee wie het is (`aan`), anders krijgt een scheidsrechter een bericht dat hij niet kan lezen.
- **Een scheidsrechter van voor die versie** kreeg de clustersleutel, die voor alle servers gelijk is. De leider geeft hem een eigen zodra elke server met gegevens dat kent, en ook elke versie
  waar je cloud nog naar terug kan (`vorige.ts`, `getuige`): een oudere versie zou hem anders niet verstaan. Daarna gaat er nooit meer een bericht met de gedeelde sleutel naar hem toe.
- **Bewijs van de hoofdsleutel** (`transport.ts`, kop `x-eigen-bewijs`): een server met gegevens neemt een wijziging, een mail, een bestand, een update of een vraag om een stem alleen daarmee aan.
  Een nieuw soort bericht vraagt er vanzelf om; mag het zonder, zet het dan in `VRIJ`. Zolang een andere server met gegevens nog op een versie draait die het bewijs niet kent, telt
  een bericht zonder ook; dat vragen de servers elkaar zelf (`Ouderen`).
- **Wie het overneemt** (`opvolger.ts`): de dataserver die antwoordt en het meest bij is, niet de eerste in de lijst.
- **Een opslag die het niet doet** houdt niets tegen: een nieuwe server start via een andere (`startopslag.ts`), een nieuwe leider wacht er hooguit 15 seconden op
  (`hoever.ts`), schijfruimte vrijmaken en back-ups gaan door met de rest, en oude wijzigingen blijven er niet eindeloos voor staan (`snoeien.ts`): na 100.000 krijgt
  hij straks een volledige back-up. Alleen slapen begint dan niet (`slapen.ts`), want daarna is de opslag alles wat er is. Schiet het wegschrijven een kwartier
  niet op, dan stopt het slapen en werkt de cloud verder.
- **Wat het scherm zegt** volgt uit de indeling: `web/shared/serverindeling.js` in de webapp, `uitval` in `src/zekerheid/plekken.ts` op de server.
- **Tests**: `test/indeling-regels.test.ts` (alle combinaties, zonder servers), `test/stemmers.test.ts` (echte verkiezingen met toeval) en
  `test/indelingen.test.ts` (vier indelingen met echte servers: alle schermen, de taken, opslaan, en wat er onderweg wegvalt).

## Je telefoon beslist mee

Een scheidsrechter hoeft geen gegevens te hebben, alleen te onthouden op wie hij stemde. Dat kan een telefoon ook, en dan is er geen derde server nodig (`src/cluster/telefoon`).
Het staat uit tot de eigenaar een telefoon koppelt bij Meebeslissen.

- **Wanneer hij telt.** Alleen met precies twee dataservers en zonder scheidsrechter, en alleen zolang de telefoon én de reserve er zijn. Valt een van beide weg, dan stemt alleen de
  hoofdserver nog, net als zonder telefoon. Een telefoon die uit staat houdt dus niets op. Er telt er nooit meer dan één tegelijk, ook als er drie gekoppeld zijn.
- **Het risico.** Staat de telefoon uit op het moment dat de hoofdserver uitvalt, dan ligt de cloud stil tot een van de twee terug is. Er gaat niets verloren. Is de telefoon stil
  weggevallen, dan merkt de cloud dat na hooguit zo'n vijf minuten; valt de hoofdserver juist in die tijd uit, dan geldt hetzelfde.
- **Nooit twee leiders.** De regels zijn die van `raft.ts`. De telefoon bewaart zijn stem op schijf voordat het antwoord vertrekt, en geeft een ander pas een stem als hij de leider lang
  genoeg niet hoorde. Na opnieuw opstarten begint dat wachten opnieuw. Hij stemt nooit op een server die minder ver is dan wat hij al bevestigde.
- **De lijn.** De telefoon belt zelf elke dataserver op diens eigen adres en laat één vraag openstaan (`POST /scheids/lijn`, tussen 1 en 4 minuten). Wil een server iets weten, dan komt het
  antwoord daar meteen uit. Zo werkt het ook achter elke router, en hoeft de telefoon niet wakker te blijven.
- **Wat hij mag.** Hij krijgt een eigen sleutel die alleen voor deze lijn werkt; de servers bewaren er een hash van. De clustersleutel krijgt hij nooit. Weghalen bij Meebeslissen, of het
  toestel afsluiten bij Toestellen, maakt de sleutel meteen waardeloos.
- **In Profiel** is het de trede `beslist`: je telefoon in plaats van een derde server. Wie eerder het profiel "Reserve met je telefoon" koos, ziet Voordelig met reserve, met de telefoon als aanpassing. Staat er al een scheidsrechter, dan blijft die tot de telefoon 24 uur gemeten is en minstens 90% van de
  tijd bereikbaar was. Hem weghalen gebeurt nooit vanzelf. Met drie clouds (de zwaarste trede bij uitval) beslist altijd een server mee.
- **De app** (`ScheidsDienst.java`, regels in `android/core`: `Scheidsrechter` en `ScheidsLijn`) draait als dienst op de voorgrond met een stille regel in de meldingen. Voor de slaapstand is de
  uitzondering op het batterijbeheer nodig; de app vraagt die na het koppelen. Een server in huis vraagt vanaf Android 17 ook toestemming voor je thuisnetwerk.
- **Tests**: `test/telefoon-stem.test.ts` (toeval, met telefoons die wegvallen, opnieuw starten en traag zijn), `test/telefoon-cloud.test.ts` (echte servers), `ScheidsTest.java`,
  `scripts/android-scheids.ts` (de Java-code tegen echte servers), en "Meebeslissen" in `test/toestel/telefoon.ts` (een slapende telefoon).

## Je eigen opslag beslist mee

Ook je eigen opslag kan de derde stem zijn (`src/cluster/opslagstem`): dan is er geen derde server nodig, en hoeft er geen telefoon aan te staan. In de opslag ligt één klein versleuteld
bestand (`stem.enc`) met wie de leiding heeft, in welke termijn en wie er meestemmen. Het staat uit tot de eigenaar het aanzet bij Meebeslissen, of tot hij bij een
aanbieder een pakket zonder derde server neemt (BROKER.md, *Een pakket zonder derde server*).

- **Hoe een opslag kan stemmen.** Een opslag kan niet nadenken, maar bijna elke S3-opslag kan "schrijf dit alleen als er nog staat wat ik las" (`If-Match` en `If-None-Match`). De server die
  een stem vraagt past zelf de regels van een scheidsrechter toe op wat er staat, en schrijft het onder die voorwaarde terug. Schrijven er twee tegelijk, dan lukt het er één.
- **Nooit twee leiders.** De leider mag schrijven tot een vaste tijd na het moment waarop hij een wijziging verstuurde die lukte. Een ander krijgt de stem pas als hij op zijn eigen klok
  langer dan die tijd zag dat het bestand hetzelfde bleef, en zijn eigen wijziging dan nog lukt. Er worden dus geen klokken van verschillende servers vergeleken. Verdwijnt het bestand
  terwijl de opslag meestemt, dan valt die opslag af; opnieuw neerzetten kan alleen de leider, en alleen als de opslag niet meetelt.
- **Twee keer bewezen.** De aanbieder moet het in zijn uitleg beloven (`beloofd.ts`, met bron en datum; nu AWS, Exoscale, OVHcloud, Scaleway en UpCloud), en elke server probeert het zelf op
  een eigen proefbestand (`proef.ts`): ook met acht tegelijk. Dat gebeurt bij het aanzetten en daarna elke week. Gaat er één ding mis, dan doet die opslag niet mee, en het scherm zegt waarom.
  Na een dag probeert elke server het opnieuw, na een uur als hij alleen te traag was, en meteen als de eigenaar hem weer aanzet.
  Een back-up op een eigen machine doet hetzelfde (`src/opslag/s3.ts`) en hoeft alleen de proef te halen. Een map op een server kan niet meedoen.
- **Welke opslag** (`plaats.ts`). Je cloud kiest zelf: het liefst een plek waar geen server staat, anders bij de hoofdserver. Nooit bij de reserve: valt die plek uit, dan zijn er twee van de
  drie stemmen tegelijk weg en staat een gezonde hoofdserver stil. Wisselt de leiding, dan wisselt zo nodig de opslag mee. Is er ook een telefoon gekoppeld, dan gaat de opslag voor.
- **Wanneer hij telt.** Net als een telefoon: alleen met precies twee dataservers en zonder scheidsrechter, en alleen zolang de hoofdserver én de reserve hem bereiken. Geeft de opslag geen
  antwoord, dan werkt alles door en neemt de reserve het zolang niet vanzelf over.
- **Weinig schrijven.** In rust leest elke server één keer per minuut en wordt er hooguit eens per uur geschreven; in opslag met een slot blijft elke versie namelijk staan. Alleen als de
  reserve stil is schrijft de hoofdserver vaker, om de leiding te houden.
- **In Profiel** is het de derde keuze van de trede `beslist`: je eigen opslag in plaats van een derde server. Wie eerder het profiel "Reserve met je opslag" koos, ziet Voordelig met reserve, met de opslag als aanpassing. Staat er al een scheidsrechter, dan blijft die tot de opslag klaarstaat, en hij gaat nooit
  vanzelf weg. Kan de opslag niet leveren wat je bij uitval wilt, dan rekent Profiel gewoon met een derde server.
- **Tests**: `test/opslag-stem.test.ts` (de regels en de proef, met opslag die het fout doet), `test/opslag-verkiezing.test.ts` (toeval: servers en opslag die wegvallen, traag zijn of
  afgesneden raken), `test/opslag-cloud.test.ts` (echte servers), `test/profiel-opslag.test.ts` (plek en advies). Alleen tegen nagebootste opslag, nog niet bij een echte aanbieder.

## Afhankelijkheden: wat kan wegvallen?

| Wegvallend | Gevolg | Opvang |
|---|---|---|
| Eén server | Niets merkbaar (bij leider: ±7–10 s schrijfpauze) | Failover + zelfherstel |
| Een hele aanbieder | Idem | Nodes en opslag staan bij verschillende aanbieders en in verschillende landen |
| Een opslag-aanbieder | Uploads naar die opslag wachten | De andere opslag loopt door; de achterstand wordt later ingehaald |
| DNS-aanbieder | Niets, zolang de tweede DNS werkt | Zones bij 2 aanbieders, beide door de app bijgewerkt |
| GitHub | Alleen geen nieuwe versies | Het programma en de code staan in je eigen opslag; ook een eerste server kan daaruit beginnen (*Het programma in je eigen opslag*) |
| Alle servers tegelijk | Uren, niet dagen | *Ergens anders verder* in Beheer begint op een plek die je zelf kiest; `eigen wake` herstelt uit de opslag; het cluster bouwt zichzelf weer op |
| Jouw laptop | Niets | De CLI is alleen nodig om te wekken; `eigen.json` staat in Bitwarden |
| **Je hoofdsleutel** | **Alles onleesbaar** | `eigen key` → op papier, op 2 plekken. Zonder sleutel geen herstel, ook niet door jou. |

## Starten met de beheerconsole (aanbevolen)

`npm run beheer` (of dubbelklik `beheer.cmd` op Windows). De assistent doet alles uit de stappen hieronder automatisch: hoofdsleutel maken en laten bevestigen, buckets aanmaken (de back-up met versiebeheer en object-lock), aanbieders testen en live prijzen ophalen, een plaatsing kiezen, het domein bij deSEC klaarzetten, de relay testen, en de eerste server starten met zichtbare voortgang.

Na de start blijft de console nuttig:
- **Wakker maken** als alles slaapt (de console is dan het enige dat nog "leeft" — draai hem eventueel op een Raspberry Pi thuis).
- **Ergens anders verder** (`src/console/verder.ts`, `web-console/verder.js`): geeft geen enkele server antwoord, of slaapt je cloud, dan kies je zelf een aanbieder, een plek en een grootte, ook bij een aanbieder waar je
  nog niets had. De cloud begint daar met één server en de laatste back-up; meer servers kies je daarna bij Profiel. Hoeveel schijf je cloud nodig heeft staat in `manifest.enc` (`schijf`), dus een server waar niet alles op past valt af. Beheer begint er nooit uit zichzelf mee.
  Of je cloud echt weg is, bepaalt `src/cluster/bereik.ts`: er moet een server zijn die een leider heeft. Alleen een scheidsrechter, of één dataserver zonder meerderheid, telt niet; die laatste krijgt eerst een halve
  minuut om het over te nemen. Antwoordt poort 7946 nergens maar `cloud.` op het web wel, dan houdt je netwerk Beheer tegen, en begint er niets.
- **Terug naar een eerder moment** (`src/cluster/gat.ts`, `src/cluster/terugkijken.ts`): bij *Ergens anders verder* kun je in plaats van de laatste back-up een moment kiezen. Elke opslagplaats krijgt dan een gat: wat er
  tussen dat moment en de nieuwe start in kwam telt niet mee, en van een bestand dat daarna is overschreven of gewist geldt de versie van ervoor. Dat gaat op de tijd die de opslag er zelf bij zette, nooit op een tijd
  uit een naam of uit de inhoud. Het gat hoort bij de instellingen van de opslag (`over`), dus elke server en Beheer kijken er hetzelfde naar, en er wordt niets gewist. Bewaart een opslag geen oude versies, dan is wat
  overschreven werd daar niet meer terug te halen, en komt het uit een andere. Is er ingebroken (*Er is ingebroken* in Beheer), dan kan het ook terwijl de oude cloud nog antwoordt; die gaat daarna op slot. Tests: `test/terugkijken.test.ts`,
  `test/verdertoen.test.ts`.
- **Verder met nieuwe sleutels** (`src/console/nieuwesleutels.ts`, `src/cluster/herkomst.ts`). Bij een inbraak staat *Alles nieuw* voorgekozen: een nieuwe hoofdsleutel, een nieuwe opslag, een nieuwe sleutel van je
  aanbieder en een nieuw wachtwoord.
  - Tot de start staat dat apart in de kluis (`console.nieuweStart`). De oude cloud krijgt er niets van te zien, ook niet via de kopie van je instellingen in de oude opslag. Wat je bij dezelfde aanbieder als nieuwe sleutel
    invult mag niet de oude zijn. Waar je DNS geregeld wordt komt uit de instellingen van het gekozen moment.
  - De oude opslag is daarna alleen nog om te lezen (`herkomst` in `cluster.json`, met het gat erin, dat nu nooit meer eindigt). Wat eruit komt gaat onderweg van de oude naar de nieuwe sleutel, dus de rest van de cloud
    merkt er niets van. Alles wat ontbreekt haalt de server daar zelf op en zet hij in de nieuwe opslag.
  - Staan alle bestanden en een volledige back-up in elke nieuwe opslag, dan vergeet elke server de oude opslag en zijn sleutel (`herkomst_af`), en doen de kopie van je instellingen en Beheer dat ook. Tot die tijd zegt
    het overzicht hoeveel bestanden er nog komen, en wachten de back-uptests. De scheidsrechter krijgt niets van de oude sleutels.
  - Wat in de database zelf op slot zit (codes voor inloggen in twee stappen, toegang tot andere diensten) gaat open met het geheim van vroeger (`vorigeGeheimen`, `src/slotsleutel.ts`) en bij de volgende wijziging op slot
    met het nieuwe. Iedereen logt opnieuw in.
  - Je herstelblad houdt zijn sleutel, want die kennen je servers niet. De opslag die erop staat is wel anders, dus Beheer vraagt om een nieuw blad. De oude hoofdsleutel blijft in je kluis (`console.vorige`), voor als je
    later nog iets in de oude opslag zoekt. Een kluis zonder eigen herstelsleutel krijgt eerst een nieuw blad.
  - Voordat er iemand in kan, sluit de nieuwe cloud af wat van vroeger was (`src/nainbraak/start.ts`): iedereen is uitgelogd, wachtwoorden van anderen, codes voor de tweede stap, app-wachtwoorden en sleutels voor programma's
    vervallen, en de mail krijgt een nieuwe handtekening. Een passkey en een telefoon die mag inloggen blijven, want daarvan heeft de cloud alleen de openbare helft.
  - Wat ook buiten je cloud geldt, zoals de oude sleutels bij je aanbieders, vervangt de eigenaar zelf. *Bij een inbraak* (`src/nainbraak`) laat zien wat er nog openstaat, alleen voor wat er echt is, tot alles gedaan is.
    Een nieuwe tabel met een geheim dat iemand anders kent krijgt daar een regel (`punten`), of gaat weg in `sluitAf`. Tests: `test/nieuwesleutels.test.ts` en `test/nainbraak.test.ts`.
- **Het adres bij een verhuizing** (`src/console/adreswijzer.ts`). Houdt je cloud de DNS bij, dan verhuist het adres vanzelf mee. Regel je de DNS zelf, dan zegt het overzicht welk adres er bij `cloud.` en `mail.` moet
  staan en welk oud adres weg moet, tot het klopt. Bij *Domein koppelen* kan je cloud het overnemen met *Alleen het adres bijhouden* (`alleenAdressen`): hij blijft dan van de regels voor mail af, en bij deSEC krijgt hij
  een eigen sleutel die alleen die vier regels kan wijzigen. Mag jouw token geen sleutels maken, dan gebruikt hij dat token zelf.
- **Back-up testen vanaf je eigen computer**: herstel uit elke opslag, buiten het cluster om.
- **Database downloaden** (ook naar een eerder moment).
- **Instellingen**: wijzigingen in opslag, aanbieders, DNS of relay worden ondertekend naar het draaiende cluster gestuurd.
- **Herstellen op een nieuw toestel** met alleen je herstelblad: *Ik heb al een Eigen Cloud*, een foto van de code, en alles is terug. Overtypen kan ook. Op het blad staan de herstelsleutel en de toegang tot
  hooguit twee opslagplaatsen, liefst bij twee bedrijven (`src/console/herstelsleutel.ts`).
- **De herstelsleutel is niet de hoofdsleutel.** De hoofdsleutel staat ook op je servers, omdat zij de back-ups maken. De herstelsleutel staat alleen op het blad en in je kluis; bij een nieuwe cloud volgt de hoofdsleutel
  eruit (HKDF, niet terug te rekenen). In elke opslagplaats staan twee kopieën: `admin-config.enc` (wat je cloud nodig heeft; je servers kunnen hem openen) en `kluis.enc` (de hele kluis, alleen te openen met het blad).
  Een cloud van vóór dit blad houdt zijn hoofdsleutel en krijgt met *Nieuw blad* een eigen herstelsleutel ernaast. Het oude blad opent daarna de kluis niet meer, de back-ups nog wel.
- **Een draaiende cloud in Beheer zetten** (*Beheer in de app*, `src/cluster/naarapp.ts`): je wachtwoord geeft een code van tien tekens, die één keer werkt en tien minuten geldt. Beheer haalt er alles mee op en maakt
  meteen een herstelblad. Is er al een blad van een ander toestel, dan zegt hij dat eerst (`kluisVan` in de kopie); een ouder toestel zet nooit iets over de kluis van een nieuwer blad heen.
- **Beheer en cloud blijven gelijk** (`src/console/gelijk.ts`, `src/cluster/beheerstand.ts`). Per opslag, aanbieder, DNS-aanbieder en keuze telt wie hem het laatst veranderde, gemeten vanaf de vorige keer dat ze gelijk
  waren; veranderden ze allebei hetzelfde, dan telt de kluis. De kluis zegt erbij van welke stand hij uitging, en klopt die niet meer, dan kijkt hij eerst opnieuw. Daarnaast houdt de leider `admin-config.enc` zelf bij,
  binnen een minuut na elke wijziging (`src/cluster/beheerkopie.ts`). Zo komt een cloud die helemaal weg is terug met wat je het laatst in de app veranderde.

## Starten met de CLI (alternatief)

### 1. Beheerconfiguratie

```bash
npm install
npm run eigen -- init eigen jouwdomein.nl     # maakt eigen.json + hoofdsleutel → schrijf hem op papier
```

Vul in `eigen.json` in:

- **stores**: maak buckets aan bij minstens 2 aanbieders in 2 landen (S3-compatibel: Hetzner Object Storage, Scaleway, UpCloud, OVH, Exoscale, AWS, Google Cloud). Zet bij de back-up-bucket **versiebeheer + object-lock** aan.
- **providers**: inloggegevens per aanbieder (Hetzner, Scaleway, UpCloud, Exoscale, OVHcloud, AWS, Azure, Google Cloud; velden per aanbieder in [PROVIDERS.md](PROVIDERS.md)). Test ze met `npm run eigen -- provider-test hetzner`.
- **dns**: deSEC-token (gratis, Berlijn), of DNS bij Hetzner, Scaleway, Exoscale of OVHcloud (`type` = id van de aanbieder; overige sleutels in `fields`). Zet bij je registrar de NS-records van die aanbieder (en eventueel een tweede).
- **policy.placement**: waar nodes mogen komen, op volgorde van voorkeur. Het voorbeeld spreidt over NL (Scaleway Amsterdam), DE (Hetzner) en FI (UpCloud/Hetzner Helsinki).
- **appEnv**: `SMTP_RELAY` (aanbevolen, zie hieronder).

Bewaar `eigen.json` in Bitwarden: het bevat de hoofdsleutel en alle tokens.

### 2. Images in je eigen opslag (alleen bij een eigen bouw)

```bash
EIGEN_CONFIG=eigen.json scripts/build-images.sh    # vereist Docker op je laptop
```

### 3. Eerste node

Nieuw cluster:

```bash
npm run eigen -- wake scaleway nl-ams-1 DEV1-S
```

Of maak van je bestaande losse server de eerste node: draai op de server `npm run eigen -- first-node <publiek-ip>` en herstart de app.

Binnen een paar minuten vult het cluster zich zelf aan tot het aantal in `policy` (standaard 2 data-nodes + 1 witness). Volg het in **🐌 Servers**.

### 4. Dagelijks gebruik

| Wil je… | Doe |
|---|---|
| zien waar alles draait | tab **🐌 Servers** of `npm run eigen -- status` |
| verhuizen (bijv. alles naar NL) | ↪ Verhuizen op een node-kaart. Nieuwe node erbij → bijwerken → leiderschap overdragen → oude weg |
| extra kopie | + Data-node |
| kosten naar bijna nul | 😴 Slapen. Alles wordt weggeschreven en gecontroleerd, daarna gaan alle servers weg |
| wakker maken | `npm run eigen -- wake` (kiest standaard de plek uit het manifest) |
| iets terughalen van gisteren | `npm run eigen -- restore herstel.sqlite --until 2026-10-08T14:00` |
| back-ups testen | Back-uptests, of `npm run eigen -- drill` vanaf je laptop |
| nieuwe versie uitrollen | gaat vanzelf (zie hieronder), of **Nu bijwerken** onder 🐌 Servers → Software |

## Storingen: voorkomen, doorsturen en herstellen

Zware acties mogen de cloud niet laten omvallen, en valt er toch een server om, dan merk je daar zo min mogelijk van.

- **Verdeler voor zware acties** (`src/druk.ts`): importeren, foto's verwerken, scans, documenten, zoekmodellen en back-ups vragen eerst toestemming
  met `zwaar`, `zwaarRonde` of `geremd`/`volg`, en rusten tussendoor met `adem()`. Is het geheugen krap of stond de server net stil, dan wachten ze.
  Hulpprogramma's starten via `src/hulp.ts` met lage voorrang; loopt er een uit de hand, dan stopt dat en niet de cloud.
- **Rem na een crash**: stopte de cloud onverwacht tijdens een zware actie, dan wacht die 5 minuten, daarna 30 minuten, 2 uur en 6 uur, met een melding.
  Ook de server die het overneemt houdt zich daaraan.
- **Zien en stilzetten** (`src/achtergrond.ts`, scherm Op de achtergrond): de eigenaar ziet per taak hoeveel er ligt en waarom hij wacht, en kan hem een uur, tot
  morgen of langer stilzetten, of meteen laten doen. Dat staat in de instellingen en geldt dus ook na een wissel van server. Back-ups zijn niet stil te zetten.
- **Doorsturen**: Caddy op elke dataserver kijkt of zijn eigen app klaar is (`/healthz?klaar=1`) en stuurt bezoekers anders door naar de andere
  dataserver (één keer, met `X-Eigen-Door`). Is er geen, dan komt er een wachtpagina met status 503. Zo maakt het niet uit welk IP-adres uit de DNS je krijgt.
- **Mailprogramma's** (`src/mail/voordeur.ts`): komt Outlook of Thunderbird op poort 993 of 465 bij de reserve uit, dan geeft die de verbinding door aan de
  hoofdcloud, zonder erin te kijken (de versleuteling loopt van het programma tot de hoofdcloud). Ervoor staat één ondertekende regel met het adres van de
  bezoeker, zodat limieten en blokkades voor die bezoeker tellen. Na een wissel van hoofdcloud gaan zulke verbindingen dicht en verbindt het programma opnieuw.
- **Tijdens het terughalen** antwoordt een server met `src/cluster/opstart.ts` dat hij bezig is, zodat niemand hem voor stil aanziet.
- **Stille server** (`src/cluster/stil.ts`): na 5 minuten een melding, na 10 minuten een herstart bij de aanbieder. Hooguit eens per half uur en
  drie keer per dag, en er wordt niets gewist. Dit kan bij Hetzner, Scaleway en UpCloud, ook via de Dienst; bij andere aanbieders blijft het bij de melding.
- **Zelf opnieuw starten** (`src/cluster/herstart.ts`): vraagt de eigenaar het bij *Alle onderdelen*, dan geeft de hoofdserver eerst de leiding aan een
  reserve die bij is. Is er een andere server stil, dan begint het niet. Zolang het loopt slaat de bewaking die server over.
- **Vastzitten** (`src/cluster/doorloop.ts`, `vastwacht.ts`): een lange stap houdt de rest niet op. Loopt een stap veel langer dan hij ooit nodig heeft
  (een uur, een volledige back-up vier uur), of staat de hoofdlus zelf een half uur stil, dan geeft de leider de leiding aan een reserve die bij is en start
  hij opnieuw; jobs gaan verder waar ze waren. Verandert er aan een job zes uur niets, dan stopt die en mag een nieuwe beginnen. Met minstens twee uur
  ertussen en hooguit zo vaak per etmaal als bij Wat je cloud zelf doet gekozen is; helpt het niet, dan hoort de eigenaar het. Loopt een opslag achter, dan zegt
  Gezondheid waarom: de aanbieder weigert, antwoordt niet, is traag, of je cloud haalt het in.
- **Back-uptest apart** (`src/cluster/backuptestdraad.ts`): terughalen en ontsleutelen gebeurt in een eigen draad met lagere voorrang, die vóór elk bestand ruimte vraagt. Hij haalt twaalf bestanden
  tegelijk op, want bij kleine bestanden is het vooral wachten op de opslag. In het centrale logboek staat per opslag waar de tijd in ging zitten.
  Is er een reserve die bij is, dezelfde versie draait en genoeg ruimte heeft, dan doet die het zware deel (`src/cluster/backuptestreserve.ts`); de
  leider houdt de opdracht en de uitslag, en vraagt elke paar tellen hoe het gaat. Zonder zo'n reserve doet de leider het zelf.
- **Bijwerken** gaat pas door naar de volgende server als de vorige weer gezond en helemaal bij is.
- **Geen patstelling** (`wieDoetMee` in `src/cluster/updates.ts`): een update wacht een half uur op een server die niet antwoordt. Daarna maakt de cloud
  een volledige back-up en werken de andere servers zich bij, ook als er geen reserve is; de cloud is dan een paar minuten weg. Vanzelf hooguit eens per
  dag, met **Nu bijwerken** meteen. De stille server wordt niet vervangen of gewist en volgt zodra hij weer meedoet. Kwam een versie ergens niet goed op,
  dan gaat die versie niet vanzelf naar de rest; een nieuwere wel.
- **Zichzelf helpen** (`src/cluster/redding.ts`): start de cloud op een server vier keer in een uur, dan zoekt die server zelf een nieuwere versie en vraagt
  die aan, zonder de leider. Dat volgt de keuze voor bijwerken en de rustige lijn van klanten. Na het terughalen gaan halve kopieën weg, en opzij gezette
  databases die helemaal in de nieuwe zitten.
- **Eerst het bestand, dan de regel** (`src/cluster/bestandeerst.ts`, `service/eerstekopie.ts`): elk nieuw bestand gaat meteen naar één tweede plek, een opslag of
  als dat hapert een andere server, en daarna naar elke opslag. Pas dan gaat de wijziging in de database die ernaar verwijst naar de andere servers en de
  opslag. Valt de leider ertussenin weg, dan weet de nieuwe leider niets van die mail en haalt de import hem opnieuw op, in plaats van dat er een mail
  zonder bestand overblijft (zo raakten er op 26-12-2026 54 kwijt). Wat samen is opgeslagen gaat ook samen. Staat een bestand na een minuut nog nergens anders
  terwijl er wel verbinding is, dan gaat de rest vast door. Een import houdt in zolang er meer dan honderd bestanden op een tweede plek wachten.
  Vóór een geplande wissel en vóór een volledige back-up gaan de bestanden ook eerst.
- **Elkaar vragen**: wat een server mist en ook niet in de opslag staat, vraagt hij aan elke andere dataserver. Een vorige leider brengt zijn eigen wachtrij nog weg. Een
  server die antwoordt wordt pas weggehaald als er niets meer op staat wat nergens anders staat (`alleendaar.ts`); lukt dat een uur niet, dan blijft hij.
- **Schijfruimte** (`src/schijfruimte.ts`, `src/cluster/plaats.ts`, `schijfwacht.ts`): grote acties blijven van de laatste 3% af (hooguit 1 GB), en wat kan wachten stopt al eerder ("Bij de grens"). Gezondheid
  kijkt naar de schijf van elke server, ook de reserve en de getuige: onder 20% een waarschuwing, onder 10% een probleem. Onder 10% ruimt een dataserver zelf
  op wat zeker weg kan: kopieën van een afgebroken back-up, opzij gezette databases die in twee opslagplaatsen staan, en resten. Terughalen begint pas als het past en stopt vóór de schijf vol is. Past het niet, dan wacht de server, krijgt de eigenaar bericht en gaat hij verder zodra er ruimte is.
- **Bij de grens** (`VRIJ` in `src/schijfruimte.ts`, `src/krapste.ts`, `src/opslag/wachtruimte.ts`): raakt een server vol, dan gaat er niets weg en wordt er niets gekocht. Eerst
  wachten oude mail, imports en bestanden van andere diensten (onder 10% vrij, hooguit 5 GB; op elke server, want elke server bewaart alles), dan ook nieuwe foto's en bestanden
  (onder 5%, hooguit 2 GB, op de server die het werk doet). Wat er dan nog vrij is, blijft over voor nieuwe mail. Alles gaat vanzelf verder als er ruimte is. Komt een server onder
  15% vrij, dan begint hij meteen een ronde om grote bestanden van zijn schijf te halen; de keuzes van de eigenaar gelden daarbij voor elk bestand opnieuw. Wie iets
  opslaat, zegt met `voor` waar het voor is (`reserveSpace`, `src/work.ts`).
- **Bijna vol, de noodregel** (`src/cluster/noodruimte.ts`): is er minder dan 5% vrij, of past er geen volledige back-up, dan gaan er grote bestanden (vanaf 1 MB) van de schijf
  die een dag niet open waren, de langst ongebruikte eerst en niet meer dan nodig. Dat geldt voor elke dataserver, ook als vanzelf ruimte maken uit staat of op eerst vragen, nog in de bedenktijd
  zit of deze server niet meedoet (terughalen begint pas weer bij ruim 22% vrij, dus dat gaat niet heen en weer): een volle schijf legt alles stil. De controle is die van gewoon verplaatsen (`goedekopie.ts`): goede kopieën op twee verschillende plekken.
  Kan er niets af, dan blijft alles staan en zegt Gezondheid waarom.
  Een kopie in een klasse waar lezen geld kost, telt alleen als hij al is nagekeken: de noodregel leest die nooit zelf (`betaaldlezen.ts`). Gewoon ophalen kan verkeer kosten; levert het niets op,
  dan stopt het die dag na 20 GB (`MIS_MAX`).
  Vóór het terughalen is er nog geen database, dus geen dagelijkse controle (`noodherstel.ts`). Dan leest de server de kopieën helemaal en vergelijkt hij de inhoud. Staat alle opslag op
  één plek, dan mag een bestand toch weg als het in twee losse opslagplaatsen daar goed is. Minstens een van die twee mag dan niet in de
  goedkope klasse staan die maar één gebouw gebruikt (`gebouw` in `lagen.ts`): twee daarvan kunnen in hetzelfde gebouw staan. Klopt er een niet of geeft een opslag geen antwoord, dan blijft het staan. Bestanden met
  kopieën op twee plekken gaan eerst (keuze van 31-12-2026). Lezen kost daar hooguit ongeveer € 1 per dag aan verkeer, bij Scaleway zo'n 100 GB (`leesboek.ts`, `nood-gelezen.json` op de server): wat al goed
  bleek gaat eerst, en na een dag gaat het verder. Een klasse met leeskosten doet ook hier niet mee; `leesbaarVoorHerstel` is de plek om dat later binnen de grens van de eigenaar wel te doen. Blijft de schijf te vol, dan
  zegt de server op zijn eigen adres wat de eigenaar kan doen (`opstart.ts`). Wat er gebeurde staat in `nood.json` op de server; de eigenaar ziet het bij Gezondheid en Opslag en kosten.
- **Oude databases na een overname** (`src/cluster/oudedatabase.ts`): de vorige leider haalt alles opnieuw op en zet zijn eigen database opzij, want daar kan iets in staan
  wat niemand anders kreeg. Staat alles ook in de opslag, dan gaat hij vanzelf weg. Anders zoekt de cloud uit welke wijzigingen nergens anders staan en legt die
  apart (`orphans/<tijd>/rest.json`); in het centrale logboek staat hoeveel het er zijn. Daarna gaat de grote database weg, tenzij de eigenaar dat bij Regels uitzet (keuze van Rene, 28-12-2026).
- **Servers gelijk maken** (`src/cluster/sleutelherstel.ts`): vroeger miste een reserve een wijziging van een sleutel, bijvoorbeeld bij het overdragen van een
  account. Zodra elke dataserver `sleutelherstel-v1` kent, vergelijkt de leider de tabellen waar dat kon één keer met elke andere server. Welke server het goed heeft is niet
  bekend, want de leiding wisselt bij elke update. Daarom komt een rij die maar op één server staat er bij de rest bij, en gaat hij alleen weg als vaststaat dat hij over is
  (`overbodig`). Heeft een rij op twee servers een andere inhoud, dan verandert er niets en komt er een regel in het centrale logboek. Alles gaat als gewone wijziging, dus
  ook naar de back-ups.
- **Haperen opsporen** (`src/tragevragen.ts`): duurt een vraag aan de database langer dan een seconde, dan staat hij met naam in het logboek (zonder de
  waarden), en bij een overname ook bij de gebeurtenis. Een hele database lezen gebeurt in een eigen draad (`src/cluster/keuren.ts`).
- **Rekent de cloud te lang**, dan zegt het logboek welk stuk van het programma dat was (`src/stilstandplek.ts`): een draad ernaast kijkt mee zodra de cloud anderhalve
  tel zwijgt. Er staan alleen namen van functies en bestanden in.
  Staat een server langer dan drie tellen stil, dan staat erbij waar de tijd bleef: vragen aan de database, rekenen of wachten (`src/stilstand.ts`).
- **Niet alles bij het starten** (`src/schemas.ts`): de controles op wat een app opstuurt, bijna duizend, ontstaan pas bij het eerste gebruik. In één keer bij het
  starten stond een kleine server er 3 tot 4 seconden van stil. `test/schemas.test.ts` maakt ze wel allemaal, dus een schrijffout blijkt daar.
- **De app in een andere taal** (`src/webschil.ts`): de cloud vertaalt alle schermen één keer per versie. Dat gebeurt nu alvast na het starten, bestand voor bestand;
  eerst deed de eerste bezoeker met een Engels toestel dat, in één ruk, en stond de cloud 6 seconden stil.
- **Zwaar lezen naast de cloud** (`src/leesdraad.ts`): vlak na een herstart staat er niets in het geheugen en komt elke vraag van de schijf. Eén zware vraag
  hield dan iedereen op, tot de reserve het overnam (28-12-2026: 23 seconden). Zulke vragen lopen nu in een eigen draad die alleen kan lezen, twee tegelijk
  voor mensen en één voor de achtergrond; na twee minuten stopt een vraag met een melding. `test/hoofddraad.test.ts` meet elk scherm.
- **Eerst warm, dan leiden** (`src/warm.ts`): elke dataserver leest na een start, en daarna elke paar minuten, alle indexen en kleine tabellen een keer door. Bij het
  bijwerken en bij het teruggeven van de leiding wacht de cloud tot die eerste ronde klaar is, hooguit tien minuten. Valt de leider uit, dan wacht niemand daarop.
- **Grote bestanden in beurten** (`src/schijfbeurten.ts`): een database terughalen, een volledige back-up maken en ze weer weghalen gaat per 32 MB echt naar de schijf.
  Anders staat er gigabytes klaar in het geheugen, en wacht elke kleine wijziging tot die allemaal weg zijn.
- **Centraal logboek** (`src/centraallog`, scherm Centraal logboek): elke server, ook de getuige, houdt zijn regels bij in een eigen bestandje naast de database
  (`logboek.sqlite`), dus ook als de database of de leider hapert. Alles wat via `console.warn` en `console.error` gaat en elke `service.event` komt er vanzelf in, zonder
  wachtwoorden en mailadressen; dezelfde fout is één regel met een aantal. Elke dataserver haalt elke minuut op wat hij van de andere nog niet heeft. Valt er een uit, dan
  staan zijn laatste regels dus bij de rest. Er gaat niets naar buiten. Het onderhoud vanuit GitHub krijgt de laatste regels alleen versleuteld mee, en niet als dat bij Regels uit
  staat. Hoe lang alles blijft is ook een keuze bij Regels.
- **Eén fout blijft klein** (`src/afronden.ts`, `src/stroom.ts`, `src/grens.ts`): een vergeten fout of een verbroken verbinding komt in het logboek en de rest gaat
  door; een fout in lopende code laat het programma wel opnieuw beginnen. Vragen aan aanbieders stoppen na 30 seconden. Bij het stoppen gaat de deur dicht en
  mag wat bezig is nog af (hooguit 7 seconden, Docker wacht er tien). Doorsturen naar de hoofdserver wacht op een trage ontvanger, zodat een groot bestand het
  geheugen niet vult.
- **Vlot met veel gegevens**: `npx tsx scripts/proef-schermen.ts` opent elk scherm van een nagemaakte cloud met 60.000 mails en noemt wat te lang duurt.
- **Zwaar werk alleen 's nachts** kan de eigenaar kiezen bij Regels (`src/druktijd.ts`), voor een kleine server.
- **De app** toont een eigen scherm als de cloud niet antwoordt, probeert het zelf opnieuw en kan dan ook worden bijgewerkt (via GitHub).

Naspelen met echte processen en een echte Caddy: `CADDY=/pad/naar/caddy npx tsx scripts/proef-storing.ts 1000`. Gemeten op 26-12-2026, met een lopende
import en een hoofdserver die een halve minuut wegblijft en daarna alles terughaalt: aan beide deuren 8 tot 10 seconden geen antwoord (vóór deze aanpak: 36 seconden bij de hoofdserver, zolang hij weg was).

### Je eigen apparaten: in de lijst, maar geen server

Een telefoon die meebeslist of een kopie bewaart, en een NAS met de kopie thuis, staan onder je servers bij "Je eigen apparaten", met wat erop draait. Ze staan ook bij Eigen servers, Alle
onderdelen, Toestellen en in de tekening van Waar alles staat. Het is overal dezelfde lijst: `eigenApparaten` (`src/zekerheid/apparaten.ts`), met de zinnen in `web/shared/apparaat.js`. Een telefoon
die allebei doet is één regel, omdat beide het nummer van het toestel kennen.

Ze staan met opzet niet in de tabel `nodes`. Een server met gegevens moet dag en nacht aan staan en van buiten te bereiken zijn, heeft de sleutel van de hele cloud, en telt mee bij uitval, updates
en vervangen. Een telefoon slaapt, verhuist en raakt kwijt. Daarom krijgt hij alleen wat dat verdraagt: een stem die alleen telt als hij er is, en een kopie die nooit als volledige back-up telt.
Nieuwe taak voor een eigen apparaat? Zet hem in `Apparaat` en in `takenVan`, dan staat hij overal.

**Een kastje thuis** kan ook zo'n eigen apparaat zijn (`src/kastjes`, kastje/LEESMIJ.md). Het meldt zich aan met een code die de app van de eigenaar haalt, één keer werkt en alleen past bij het certificaat van dat
kastje. Daarna vraagt het zelf elke minuut wat het moet doen; er hoeft dus geen poort open. Het antwoord is een taak uit een vaste lijst, nooit een opdracht of een programma. De taken staan in
`src/kastjes/rollen.ts`; een scherm biedt alleen aan wat daar staat én wat dit kastje zegt aan te kunnen. Nu is dat: een kopie bewaren. Het kastje krijgt nooit een sleutel van de cloud, alleen de versleutelde kopie.

### Een cloud die terugkomt nadat je ergens anders verderging

Ging je cloud op een andere plek verder, dan kan de oude later toch weer aangaan: een storing die voorbij is, of een server die je vergat. Twee clouds met dezelfde gegevens mogen nooit allebei leiden.

- **Het briefje** (`src/cluster/opvolging.ts`): begint een cloud ergens met een back-up, dan zet hij in elke opslagplaats `opvolging.enc` met het tijdstip. Zijn eigen tijdstip staat alleen in de instellingen op de server
  zelf en gaat met de hartslag naar de andere servers, nooit in de database: die komt immers uit de back-up van de oude.
- **Op slot**: een leider kijkt bij het begin en daarna elke minuut. Staat er een later tijdstip dan het zijne, dan neemt hij niets meer aan, verstuurt hij niets en zegt hij dat je cloud nu ergens anders draait. Dat blijft zo na
  een herstart. Geeft geen enkele opslag antwoord, dan gaat een cloud die draait gewoon door: een storing bij de opslag mag je cloud niet stilzetten.
- **De oude servers** (`src/cluster/oudeservers.ts`): de nieuwe cloud zet ze uit zodra de aanbieder weer antwoordt, en haalt ze niet weg. Er kan iets op staan van na de laatste back-up. Weghalen doet de eigenaar, met zijn
  wachtwoord, bij *Alle onderdelen*. Zolang ze er staan rekent de aanbieder ze meestal door.
- **Eerlijk**: een oude leider merkt het pas als hij de opslag weer kan lezen, dus binnen ongeveer een minuut. Wat hij in die minuut aanneemt, staat alleen op die oude server.

## Eigen servers

Elke rol kan op je eigen apparatuur draaien, ook de back-up. In de app: Instellingen, Mijn cloud, Servers en aanbieders, **Eigen servers**. Kies een rol, geef de naam en je
wachtwoord, en plak de opdracht op de machine (`src/cluster/eigenserver.ts`).

| | Hoofdcloud of reserve | Scheidsrechter | Back-up |
|---|---|---|---|
| Processor, minstens / beter | 1 kern / 2 kernen | 1 kern | 1 kern |
| Geheugen, minstens / beter | 2 GB / 4 GB | 1 GB | 1 GB |
| Vrije schijf, minstens | 25 GB, en meer naarmate je meer bewaart (1,25 keer je gegevens plus 10 GB) | 10 GB | 1,5 keer je back-up plus 10 GB |
| Vrije schijf, beter | 3 keer je gegevens plus 10 GB, minstens 80 GB, SSD | 20 GB | 3 keer je back-up plus 10 GB, minstens 50 GB |
| Uploaden, minstens / beter | 10 / 50 Mbit/s | elke vaste lijn | 10 / 50 Mbit/s |
| Poorten open (TCP) | 25, 80, 443, 465, 993, 7946 | 7946 | 7947 |

Altijd nodig: een 64-bits processor van Intel, AMD of ARM, Ubuntu 22.04+, Debian 12+ of Raspberry Pi OS (64-bits),
altijd aan, en een vast IPv4-adres dat van buiten te bereiken is. Achter één adres past één server met gegevens. De assistent met het model
Middel vraagt 4 GB en 2 kernen, met Groot 8 GB en 4 kernen (`motor/modellen.json`).

- De getallen staan in `src/cluster/eigeneisen.ts`; het scherm toont ze en het script weigert een machine die eronder zit. Het geheugen in rust is
  gemeten (210 MB met een lege cloud, een scheidsrechter 110 MB). De uploadsnelheden zijn een richtlijn, geen meting.
- **De code** in de opdracht laat één server toe, geldt twee uur en staat alleen als hash in de database. De configuratie gaat ermee versleuteld over de lijn.
- **De machine** houdt zijn eigen SSH-, Docker- en firewallinstellingen; staat `ufw` aan, dan komen alleen de poorten erbij. Weghalen: `sudo /opt/eigen/weg.sh ja`.
- **Valt hij uit**, dan krijg je bericht; opnieuw starten kan alleen jij. Of er na een tijd een betaalde server voor in de plaats komt, kies je bij Regels
  (`src/cluster/eigenregels.ts`); standaard niet.
- **Een back-up op een eigen machine of NAS** (`src/opslag`, `src/cluster/eigenopslag.ts`) heeft alleen Docker nodig, dus ook een NAS met een
  64-bits processor kan het. Het is een kleine opslagserver die S3 spreekt, voor één cloud. Voor de rest is het een gewone extra back-up, met naam `eigen-…`.
  Over het netwerk kan er niets gewist worden, ook niet met de juiste sleutel; van wat overschreven wordt blijft de vorige inhoud in `.oud`
  staan, en oude volledige back-ups ruimt de machine zelf op, na het aantal dagen dat je bij het toevoegen koos (later: `.beheer.sh bewaren 90`, alleen op de machine zelf). De lijn is http met een handtekening: de inhoud is al versleuteld, maar wie meekijkt ziet
  wel de namen en groottes van de bestanden. Een programma halen we er alleen vandaan met de vingerafdruk erbij.
  Bijwerken doe je zelf: `sudo bash <map>/.beheer.sh bijwerken`. Terughalen kan uit de map zelf, met de opdracht in `LEESMIJ.txt`.
  Zonder vast adres of open poort: gebruik de kopie thuis, die haalt de NAS of een kastje zelf op.
- **Dezelfde plek**: wat achter hetzelfde internetadres staat, telt bij Profiel en Waar alles staat als één plek.
- **Raspberry Pi en andere ARM-machines.** Een model 4 of 5 met 2 GB voor de hoofdcloud of reserve, een model 3 met 1 GB als scheidsrechter of back-up, liefst met een
  SSD. Elke uitgave heeft onder één versienummer een image voor Intel/AMD en een voor ARM (`ci.yml`, taak `images`, elk op zijn eigen soort machine); Docker
  haalt vanzelf het goede. Alles is gelijk, behalve:
  - De assistent en het uitschrijven rekenen met opdrachten die pas een Raspberry Pi 5 kent. Op een ouder model bieden we ze niet aan (`src/processor.ts`).
  - De kopie van het programma in je eigen opslag is er alleen voor Intel en AMD. Een ARM-machine haalt het altijd uit de registry.
  - Terug naar een versie van vóór ARM kan niet zolang er een ARM-machine meedoet (`arm` in `src/cluster/vorige.ts`).
  - Raspberry Pi OS heeft soms een 64-bits kern met een 32-bits systeem eromheen. Het script herkent dat en weigert.
- **Nog niet geprobeerd op een echte machine.** Het aansluiten is getest met echte processen, het script op een nagebootste machine.

## Afschalen en opschalen met een profiel

Elk profiel is te kiezen vanaf elk ander profiel (`src/cluster/profiel.ts`). Kiezen verandert niets aan de servers; dat doet de knop Nu doorvoeren.

- **Kleiner**: met "Kleinere servers" (standaard bij Allergoedkoopst, Zuinig en Voordelig) mag het advies een server kiezen met minder geheugen dan nu. Er past
  altijd in wat je cloud de laatste twee dagen gebruikte met een derde erbij, en wat de assistent op de server nodig heeft; nooit minder dan 2 GB.
- **De schijf** (`src/cluster/schijfnodig.ts`): een nieuwe server krijgt de goedkoopste schijf waar alles op past, met wat er in 90 dagen bij komt en 20% vrij. Je cloud telt wat
  een nieuwe server zou ophalen: grote oude bestanden met twee bewezen kopieën in de opslag niet, de rest wel, ook wat eerder van de schijf ging omdat die vol raakte. Dat gebeurt op de
  achtergrond, hooguit eens per 6 uur; tot het klaar is telt wat er nu op de hoofdserver staat. Past zo'n server niet bij de keuzes, dan staat er een bij waar het nu op past, met de
  waarschuwing dat hij eerder vol raakt, en dan gaat het niet vanzelf. Een server die er al staat wordt hier niet om vervangen.
- **Voorstel om te groeien** (`src/cluster/groeivoorstel.ts`): één keer per dag kijkt de leider welke server als eerste vol is. Is dat binnen 30 dagen en helpt verplaatsen naar
  de opslag niet genoeg, dan komt er één melding met wat een grotere schijf op dezelfde plek extra kost. Bij Opslag staan Doen, Later en Andere mogelijkheden. Er begint niets
  zonder Doen, en vlak ervoor haalt je cloud de prijs opnieuw op. Een langzamere schijf stelt hij niet voor. Later vraagt hij opnieuw na de helft van de tijd die er nog is, hooguit
  14 dagen. Kost het meer dan de grens, dan zijn er drie keuzes: de grens verhogen met een genoemd bedrag, zuiniger bewaren, of zo laten. Een hogere grens koopt niets; daarna
  staat Doen er. Het voorstel verdwijnt pas als er weer ruimte is voor meer dan 45 dagen.
- **Vanzelf groter worden** (`src/cluster/groeikeuze.ts`, `groeivanzelf.ts`): de eigenaar kiest bij Opslag en kosten tussen eerst vragen (de standaard), vanzelf en niet doen. Niemand
  krijgt vanzelf zonder dat hij het zelf koos, en het kan pas met een bevestigde grens. Een dag van tevoren komt er een melding met het nieuwe bedrag; bij Opslag staat
  Tegenhouden. Na die dag rekent je cloud opnieuw, en is het duurder of anders, dan begint de dag opnieuw. De keuze en de grens leest hij nog eens vlak voor hij begint, en in de opdracht
  zelf vlak voor er iets besteld wordt (`jobs.ts`, `groei` in de opdracht). Hooguit één verandering per 30 dagen, tenzij de schijf binnen 14 dagen vol is. Het blijft een vraag met de reden erbij
  als de eigenaar zijn DNS zelf bijhoudt, een prijs niet bekend is, het boven de grens komt (ook met de eenmalige kosten), hij de aanbieder uitsloot, een ander de servers betaalt,
  of de melding uit staat. Kan de aanbieder het formaat niet leveren, dan kondigt je cloud één keer het volgende aan, en daarna is het een vraag. Terugdraaien zet de keuze terug op
  eerst vragen. Zelf doorvoeren bij Profiel is een andere vraag, namelijk of je cloud mag verhuizen naar wat bij het profiel past; een volle schijf is daar nooit een reden voor. De twee
  zetten elkaar niet aan of uit, en terugdraaien zet alleen uit wat de aanpassing deed. Kondigde Profiel al iets aan, dan wacht groter worden daarop. De keuze bij Profiel verandert dus niet, maar het profiel maakt een server die zo groter werd niet uit zichzelf weer kleiner (`plaats_gegroeid`).
  Kondigde een aanbieder al een hogere prijs aan voor deze of volgende maand, en is de prijslijst nog van vóór die verhoging, dan telt je cloud het hoogste van de twee maanden. Zo koopt hij op de 30e niets dat op de 1e boven de grens komt. Staat de nieuwe prijs al in de lijst, dan komt er niets meer bij.
  Dit is alleen getest met nagebootste aanbieders, nog niet met echte servers.
- **Vanzelf kleiner worden** (`src/cluster/krimpvoorstel.ts`, `krimpvanzelf.ts`): naast de keuze voor een grotere server, in hetzelfde formulier bij Opslag en kosten. Eerst vragen blijft de standaard. Is een server 60 dagen lang voor minder dan de helft in gebruik, en scheelt een kleinere minstens € 3 per maand, dan komt er een voorstel. Op de kleinere schijf blijft minstens 30% vrij. Vanzelf kan alleen als de eigenaar het zelf koos, met een bevestigde grens, een dag van tevoren, en hooguit één verandering per 30 dagen. De eenmalige kosten van twee servers naast elkaar moeten ook binnen de grens passen. Groter worden gaat voor. Terugdraaien zet alleen de keuze voor kleiner terug op eerst vragen. Dit is alleen getest met nagebootste aanbieders.
- **Zelf een maat kiezen** (`src/cluster/servermaat.ts`): bij Alle onderdelen kiest de eigenaar per server een maat. Die maat blijft de ondergrens. Groter dan die maat vraagt je cloud eerst. Per server kan hij ook Kleiner maken, eerst vragen, of de server met rust laten. De knop Laat de cloud weer kiezen haalt die keuze weg. Groter maken zet vanzelf voor de hele cloud niet meer uit. Dit is alleen getest met nagebootste aanbieders.
- **Hoe lang overzetten duurt** (`src/cluster/kopieertijd.ts`): zolang er minder bestanden te halen zijn dan ooit eerder, loopt de tijd door. Komt het een dag lang niet verder, dan
  gaat alles terug. Bij Profiel staat hoeveel er nog komt en wat twee servers intussen kosten. Duurt het langer dan een dag, dan krijgt de eigenaar daar één melding over.
- **DNS die je zelf bijhoudt** (`src/cluster/adreshand.ts`): je cloud kan de regels niet wijzigen, maar wel lezen, bij de nameservers van het domein zelf. Hij laat
  de nieuwe server eerst alles ophalen en een certificaat halen, zegt dan welk adres erbij en weg moet, en wacht (hooguit 14 dagen) tot het klopt. Daarna wacht hij
  tot niemand het oude antwoord nog bewaart (de ttl, minstens een half uur), test het herstellen, en haalt pas dan de oude server weg. Een regel naar een server
  die weg is zou je bezoekers en je mail bij de volgende huurder van dat adres brengen. Wijst de DNS al naar de nieuwe server, dan gaat die bij een fout of
  bij Stoppen niet meer weg.
- **Back-ups**: wat je loskoppelde om te besparen doet 30 dagen lang weer mee zodra je een profiel met meer back-ups doorvoert.

## Aanbieders kiezen of uitsluiten

Bij Profiel, **Aanbieders**, kiest de eigenaar per aanbieder: gebruiken, alleen voor servers, alleen voor opslag, of niet (`src/cluster/aanbiederkeuze.ts`,
instelling `plaats_aanbieders`; zonder keuze mag alles). Het geldt voor het advies, voor zelfherstel en voor de extra server bij een update.

- **Niets verhuist of verdwijnt vanzelf**, ook niet als "Vanzelf doorvoeren" aanstaat. Wat er al staat werkt door tot de eigenaar het advies doorvoert.
- **Zelfherstel** vervangt een uitgevallen server bij een aanbieder die wel mag. Kan dat nergens, dan bij de aanbieder waar hij al stond: liever dat dan geen reserve.
- **Back-ups** bij een uitgesloten aanbieder gaan pas los als er genoeg andere zijn (met "alle back-ups": minstens twee) en na een hersteltest.
- Een server die de eigenaar zelf ergens laat maken, mag altijd. Een aanbieder voor alleen het adres (DNS) staat er niet bij.

## Bijwerken naar een nieuwe versie

Elke build op `main` maakt nieuwe images met een versienummer (`<package.json-versie>.<bouwnummer>`). De leider kijkt
elke 5 minuten in de registry (het pakket moet op openbaar staan) of er een nieuwere versie is, en doet dan wat jij
hebt ingesteld onder **🐌 Servers → Software**:

| Stand | Wat er gebeurt |
|---|---|
| Automatisch bijwerken (standaard) | meteen, dag en nacht; of alleen 's nachts tussen 03:00 en 05:00 (instelbaar) |
| Alleen melden | melding in de gebeurtenissen en bij Gezondheid; jij kiest **Nu bijwerken** |
| Uit | niet kijken, niet bijwerken |

**Terug naar een eerdere versie** (`src/cluster/vorige.ts`): valt een versie tegen, dan kiest de eigenaar onder Software een versie die
hier al goed draaide. Dat zijn de laatste drie (hooguit 30 dagen geleden), en van de afgelopen week ook de laatste van elke dag. Eerst komt
er een volledige back-up, dan gaan de servers één voor één terug, met dezelfde controle als bij een update.

- De gegevens gaan niet terug in de tijd. Migraties voegen alleen iets toe, dus een oudere versie laat nieuwere tabellen met rust.
- Automatisch bijwerken wacht daarna een week. *Nu bijwerken* kan altijd. Lukt het teruggaan niet, dan vervalt het wachten.
- Ligt er een server stil, dan gaan de andere zonder hem terug. Komt hij in die week terug op de nieuwere versie, dan volgt hij vanzelf.
  Heb je maar één werkende dataserver, dan is je cloud een paar minuten weg.
- Lukt de back-up vooraf niet, dan stopt het teruggaan. Daarna kan het ook zonder back-up; dat vraagt een apart vinkje.
- Versies met een lek of een ernstige fout vallen af. Draait een cloud er nog een, dan wacht het automatisch bijwerken niet
  (`rustig.json`, zie BROKER.md).
- De Android-app gaat niet mee: Android staat geen oudere versie over een nieuwere toe.

Zo gaat een update:

1. Alleen als alle servers gezond zijn, of als er een al een half uur stil is (zie "Storingen"). De doelversie ligt vast als `image@sha256:…`, zodat elke server precies
   hetzelfde krijgt, ook servers die tijdens de update nieuw worden aangemaakt. Is de versie niet aantoonbaar van ons, dan begint de update niet;
   elke server kijkt dat voor het ophalen zelf ook nog na (TRUST.md, "Is een versie echt?").
2. Eén server tegelijk: eerst de witness, dan de andere dataservers, de leider als laatste (na het overdragen van
   de leiding). Je cloud blijft al die tijd werken.
   Heeft je cloud maar één dataserver, dan werkt die zichzelf bij en is je cloud een paar minuten weg.
3. **Op de plek zelf**: de app vraagt de updater op de server (`/opt/eigen/eigen-update.sh`, door cloud-init
   geïnstalleerd, gestart via systemd) om de nieuwe images te laden. Die accepteert alleen vaste versies uit de
   eigen registry-map, start ze, en kijkt tot 5 minuten of de server gezond terugkomt met de nieuwe versie. Zo
   niet, dan zet hij zelf de vorige versie terug, stopt de update en blijven de andere servers onaangeroerd.
   Hetzelfde IP-adres, geen gegevens kopiëren.
   **Proefdraaien** (`src/cluster/proef.ts`, *Wanneer bijwerken* → *Vangnet*; standaard uit): na het overdragen blijft de
   oude hoofdserver nog 10 minuten, een uur of een dag op de vorige versie staan. Valt de reserve in die tijd weg, of kiest de eigenaar
   *Vorige versie terug*, dan heeft de oude hoofdserver de leiding weer, stopt de update en gaan de andere servers terug naar zijn versie.
   Die versie komt niet vanzelf opnieuw. Het wachten stopt eerder met *Nu afronden*, bij een dringende herstelversie, en als de oude
   hoofdserver een minuut achterloopt: dat gebeurt zodra de nieuwe versie een tabel vult die de vorige niet kent. Er komt pas weer een
   nieuwe versie als de proef voorbij is.
   **Tijdelijke extra server** (`src/cluster/extraserver.ts`, *Wanneer bijwerken* → *Vangnet*; standaard uit): vooraf komt er een server bij met de
   nieuwe versie, in hetzelfde datacenter als de hoofdserver of bij een andere cloud (uit `placement`). Heeft hij alles en is hij met een geldig
   certificaat te bereiken, dan neemt hij de leiding over, eventueel met proefdraaien; daarna gaan de hoofdserver en de rest mee en verdwijnt hij
   weer. Met maar één server en geen scheidsrechter komt er tijdelijk ook een scheidsrechter bij, zodat de cloud tijdens het bijwerken bereikbaar
   blijft. Bezoekers blijven bij de eigen servers binnenkomen, dus de DNS hoeft niet te veranderen. Hooguit eens per week, of naar keuze per maand of per drie dagen (Let's
   Encrypt geeft vijf certificaten per week voor dezelfde naam); bij een dringende herstelversie en bij teruggaan niet. Lukt het niet, dan gaat de update
   op de eigen servers. Het opruimen (`ruimExtraOp`) staat los van de update-taak, zodat er ook na een fout geen server blijft staan.
   Per profiel staat een voorstel klaar (`PAST_BIJ` in bijwerktijd.ts); het gaat nooit vanzelf aan.
   **Inzicht**: *Wanneer bijwerken* en *Onderhoud* laten met de echte servers en keuzes zien hoe een update of een storing verloopt
   (`web/features/verloop.js`; verander je de volgorde, pas die dan ook aan) en wie elke keuze maakte, wanneer en waarom
   (`src/onderhoud/herkomst.ts`). Wie een instelling voor de eigenaar wijzigt, geeft `reden` mee. Ook de wachttijden zijn een keuze: na
   elke server en op een stille server (`bijwerktijd.ts`), en tot bericht, opnieuw starten en vervangen (`src/onderhoud/grenzen.ts`).
   **Voortgang** (`src/cluster/updateverloop.ts` en `voortgang.ts`, *Voortgang van updates*, `web/features/voortgang.js`): de update-taak onthoudt in zijn stand wanneer
   elk onderdeel begon (`verloop`), per server: ophalen, opnieuw starten, bijhalen, kijken. Dat gaat mee als de leiding wisselt en blijft na afloop
   staan. Hoelang het nog duurt komt uit de laatste vijf updates. Komt er een stap bij in `updateStep`, geef hem dan een `Fase` en een zin in `FASE`.
4. Servers van vóór deze functie (zonder updater) worden **vervangen** door een nieuwe server met de nieuwe versie.
5. Bij een eigen bouw (een andere registry) bewaart de eerste dataserver de nieuwe images ook in je eigen opslag (`images/…`), zodat nieuwe
   servers ook zonder die registry kunnen starten. Voor onze eigen uitgaven doet *Het programma in je eigen opslag* dat.

### Het programma in je eigen opslag

Zonder GitHub moet je cloud ook kunnen terugkomen. Daarom staat in elke opslagplaats onder `programma/` de versie die je cloud draait
(`src/cluster/programma.ts`, bijgehouden door `programmaronde.ts`):

- **Wat er staat**: de server en de webserver in losse delen (`blobs/sha256/…`), de code als één bestand (`code/`), en `nu.json` met ons kenmerk en de
  lijsten waarmee elk deel te controleren is. Dezelfde map kan Docker ook zo inladen, voor de kopie thuis.
- **Na te kijken zonder GitHub**: onze handtekening noemt de vingerafdruk van de versie, die noemt de lijst, en die noemt elk deel. Klopt er iets niet, dan telt
  de kopie niet. Een versie waar alleen de verklaring van GitHub bij zit bewaren we daarom niet; dan blijft de vorige staan.
- **Hoe vaak**: hooguit eens per week per opslagplaats, want een versie is bijna een halve gigabyte en een back-up op slot houdt alles een tijd vast. Eerder als er
  nog geen kopie is, als er iets mist, als die versie niet meer mag (`rustig.json`), of na teruggaan naar een oudere versie. Een oudere versie kan met de
  gegevens van een nieuwere overweg, en werkt zichzelf bij zodra GitHub er weer is.
- **Wie het gebruikt**: elke nieuwe server probeert eerst de registry en neemt anders deze kopie, ook de allereerste server die je vanuit de app of de console
  begint. Het opstartscript krijgt één tijdelijke link naar een script in je opslag, met de vingerafdruk ervan; dat haalt elk deel op en kijkt het na.
- **Opruimen**: delen van een vorige versie gaan weg zodra ze niet meer op slot staan, net als de kopieën in `images/` van vroeger. Een eigen machine doet dat zelf.
- **Alleen voor Intel en AMD.** Een ARM-machine haalt zijn versie altijd uit de registry.

Wat er niet in zit: Ubuntu en Docker zelf. Een nieuwe server haalt die bij Ubuntu en Docker, niet bij GitHub.

Let op bij het ontwikkelen: een update laat oude en nieuwe versies even naast elkaar draaien. Wijzigingen aan de
databasestructuur moeten dus met oude volgers kunnen leven (nieuwe kolommen of tabellen pas gebruiken als alle
servers zijn bijgewerkt).

## Meerdere gebruikers: schema en rollende updates

Een cloud kan meerdere gebruikers hebben (gezin, extra gebruikers), elk met eigen mail, agenda's en foto's. De
eigenaar is gebruiker 1 en staat **niet** in een tabel: zijn wachtwoord en adres blijven in `settings`
(`password_hash`, `mail_from`), zoals altijd. Extra gebruikers staan in de nieuwe tabel `users` (id 2, 3, …; een
verwijderde gebruiker blijft als lege rij staan zodat een id nooit opnieuw wordt uitgedeeld).

**Schemawijziging (src/userSchema.ts), alleen DDL, op elke server lokaal bij het starten:**

- `messages`, `calendars`: kolom `user_id INTEGER NOT NULL DEFAULT 1` via `ALTER TABLE … ADD COLUMN`. Bestaande rijen
  horen daarmee zonder één schrijfactie bij de eigenaar.
- `events`, `photos`, `albums`: tabel opnieuw opgebouwd (SQLite-procedure: zonder foreign keys, kopie, oude weg,
  hernoemen) met `user_id DEFAULT 1` en de unieke sleutel per gebruiker (`UNIQUE(user_id, uid)`, `(user_id, sha256)`,
  `(user_id, name)`), zodat twee mensen dezelfde uitnodiging, foto of albumnaam kunnen hebben. Rij-id's blijven gelijk.
  De kopie gaat buiten de triggers om, dus er komt niets in `_changelog`; elke server doet het zelf en komt op
  dezelfde inhoud uit.
- `messages`: unieke Message-ID per gebruiker (`messages_user_msgid`) in plaats van over de hele cloud.
- Nieuwe tabel `users`. Wordt vanzelf gerepliceerd (alle tabellen zonder `_` ervoor), maar pas beschreven als de
  eigenaar iemand toevoegt.

De migratie schrijft nooit rijen. Daardoor werkt ze ook op een volger (waar schrijven geblokkeerd is), en ze draait
ook bij **herstel uit de back-up** vóórdat de wijzigingen na de snapshot worden toegepast (`backup.ts`): een snapshot
van een oudere versie plus nieuwere wijzigingen geeft zo de juiste eigenaar per rij.

**Waarom dit veilig is tijdens een rollende update (oude en nieuwe servers naast elkaar):**

- Toepassen (`applyOne` in changelog.ts) gebruikt alleen kolommen die de ontvangende database kent. Een oude volger
  die een wijziging mét `user_id` krijgt, slaat die kolom over zonder fout; een nieuwe volger die een wijziging
  zonder `user_id` krijgt (van een oude leider), vult de standaard 1 in. Zolang er alleen een eigenaar is, is dat
  in beide richtingen precies goed.
- Een **onbekende tabel** laat het toepassen wel mislukken (de hele portie wordt teruggedraaid, niets half; de volger
  loopt achter tot hij is bijgewerkt). En een oude server zou `user_id` van een extra gebruiker negeren. Daarom:
  **gebruikers toevoegen kan pas als elke dataserver de nieuwe versie draait.** Elke server meldt in `nodeInfo` welke
  mogelijkheden hij heeft (`features: ["users"]`, oudere servers melden niets); de leider houdt die bij in
  `node_info` en weigert tot dan het toevoegen met een uitleg (`runtime.usersBlocked`, `updates.usersBlocked`).
  Vóór de eerste extra gebruiker is er niets dat een oude server verkeerd kan doen.
- Bestaande sessies blijven geldig: een token zonder gebruiker (`<verloopt>.<handtekening>`) is de eigenaar. Een
  extra gebruiker krijgt `<verloopt>.<id>-<generatie>.<handtekening>`; de generatie gaat omhoog bij een nieuw
  wachtwoord, uitschakelen of verwijderen, zodat oude sessies vervallen. Het eerste deel blijft de verlooptijd (de
  Android-app leest die).
- Mail die een volger als secundaire MX aanneemt, krijgt de ontvangers uit de SMTP-envelop mee als eerste regel
  (`X-Eigen-Envelope-To`), zodat de leider hem in de juiste mailbox(en) zet. Een oude leider ziet daar een extra
  kopregel in en zet het bericht bij de eigenaar: goed zolang er nog geen extra gebruikers zijn.
- Teruggaan naar een oudere versie nádat er extra gebruikers zijn, wordt niet ondersteund (die kent `users` niet).

Bestanden (mail, bijlagen, foto's) blijven op inhoud geadresseerd en versleuteld in de opslag zoals voorheen; van wie
iets is, staat alleen in de database. Twee gebruikers met dezelfde foto delen het bestand; een bestand wordt pas lokaal
weggehaald als geen enkele rij het meer gebruikt.

## Eerlijk over de grenzen

- **Live API's niet getest.** De adapters voor Hetzner, Scaleway, Exoscale, OVHcloud, AWS, Azure en Google Cloud (zie [PROVIDERS.md](PROVIDERS.md)) volgen de API-documentatie en zijn getest tegen nagebootste API's, niet tegen echte accounts. Begin met `provider-test` en één handmatige `spawn` per aanbieder. De S3-client is getest tegen de officiële AWS-testvector en een S3-server (moto).
- **Mailreputatie.** Elke nieuwe server heeft een nieuw IP-adres. Bij Hetzner moet je poort 25 laten openzetten, en ook andere aanbieders blokkeren die vaak standaard. Gebruik daarom `SMTP_RELAY` (bijv. Scaleway TEM, Frans) voor uitgaande mail: dan maakt verhuizen niets uit voor je bezorging.
- **DNS-01-certificaten** vereisen het Caddy-image uit `Dockerfile.caddy` (modules `caddy-dns/desec`, `caddy-dns/hetzner/v2`, `caddy-dns/scaleway`, `caddy-dns/ovh` en, voor de Eigen Cloud Dienst, `caddy-dns/acmedns`). Alleen met DNS bij Exoscale gebruikt Caddy HTTP-01 (zie PROVIDERS.md). Controleer of je Hetzner-zone al naar de Cloud-API is gemigreerd.
- **De DNS bijhouden**: de hoofdserver kijkt elke tien minuten of de adressen kloppen, en stuurt alleen wat anders is (`src/cluster/dnsgezet.ts`). Alles gaat opnieuw na
  een wissel van hoofdserver, één keer per dag, en met de knop DNS-records bijwerken bij Gezondheid. Gaat het mis, dan wacht hij steeds langer, of zo lang als de aanbieder vraagt.
- **deSEC** hanteert standaard een minimale TTL van 1 uur. Dat is geen probleem voor failover (die hangt niet van DNS af), alleen voor het toevoegen van nieuwe IP-adressen.
- **Scheidsrechter**: je eigen opslag kan het zijn (zie [Je eigen opslag beslist mee](#je-eigen-opslag-beslist-mee)) of je telefoon (zie [Je telefoon beslist mee](#je-telefoon-beslist-mee)), en elke server die stemt maar geen gegevens heeft volstaat, dus ook een kleine machine thuis, zoals een Raspberry Pi (zie Eigen servers).
- **De aanbieder van een draaiende server** kan in theorie altijd bij het geheugen. Versleuteling beschermt je opslag, je back-ups en de perioden waarin alles slaapt.
- **Tijd**: de nodes vergelijken tijdstempels (±60 s), dus NTP moet aan staan. Cloud-init installeert chrony.

## Testen

```bash
npm test                      # alle tests, waaronder end-to-end tests van het cluster, de console, de dienst en het bijwerken
SKIP_CLUSTER=1 npm test       # zonder de clustertest
```

De clustertest start echte processen (lokale "aanbieder") en doorloopt: vermenigvuldigen → repliceren → doorsturen → bestanden → secundaire MX → leider doden (failover) → zelfherstel → leider bevriezen met een niet-gerepliceerde schrijfactie (fencing + zelfherstel van de oude leider) → herstel naar een tijdstip → brandoefening → tijdmachine → de leider zelf verhuizen → slapen → wekken.
De consoletest doorloopt de hele assistent tot een draaiend cluster, stuurt een instelling door, test de back-up, laat slapen, wekt (en controleert dat de data terug is) en herstelt op een "nieuwe computer" met alleen de sleutel.
