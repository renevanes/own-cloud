# Compliance: klaar voor een controle

Wie Eigen Cloud gebruikt voor zijn werk, krijgt vragen: van klanten, van een auditor of van een toezichthouder. Dit gaat over wat de
app daarbij doet, wat de maker en een aanbieder doen, en wat een organisatie altijd zelf moet doen.

**Een certificaat krijgt een organisatie, nooit een app.** ISO 27001, NEN 7510 en SOC 2 gaan over hoe mensen werken. Schrijf dus nergens,
ook niet op de site, dat Eigen Cloud een certificaat heeft of "aan ISO 27001 voldoet". Wel waar is: Eigen Cloud neemt een deel
van de maatregelen voor zijn rekening, en laat zien welk deel. Dit is geen juridisch advies.

## In de app

*Instellingen, Mijn cloud, Veiligheid en toegang, Compliance* (`src/compliance`, `web/features/compliance.js`).

- **27 onderwerpen in gewone taal.** Samen dekken ze de 93 maatregelen van ISO 27001 en de hoofdstukken 4 tot en met 10. Bij elk staat
  wat je cloud op dit moment ziet, wat Eigen Cloud altijd doet, en wat je zelf vastlegt. Voor dat laatste staat een voorstel klaar.
- **Je kiest welke normen voor jou gelden.** Dan zie je alleen wat daarvoor nodig is, met het nummer uit de norm erbij.
- **Acht lijsten**: risico's, verwerkingen van persoonsgegevens (artikel 30 van de AVG), voorvallen met de 72 uur van een datalek, vragen van
  mensen over hun gegevens met de maand om te antwoorden, leveranciers, apparaten en programma's, doelen en verbeterpunten. Wat je cloud al weet, staat klaar. Een voorstel telt pas mee als iemand het nakeek.
- **Een dossier** in één zipbestand voor de auditor: een leesbaar overzicht, alle maatregelen met hun stand (verklaring van
  toepasselijkheid), de lijsten, de privacyverklaring, het verloop, het bewijs per maand, wat er vanzelf gebeurde, de back-uptests, de onderdelen van anderen en een controlesom per bestand. Namen en het logboek alleen als je
  ze aanvinkt. Er gaat standaard een slot op, en in het logboek van de cloud komt wie het dossier maakte.
- **Wie mag wat**: de eigenaar legt vast. Iemand met de rol *controleur* leest mee en maakt het dossier.

## Wat de app uit handen neemt

Bovenaan het scherm staat wat er nu te doen is (`takenlijst.ts`): eerst waar een termijn op zit, dan wat beter kan, dan de AVG en dan ISO 27001. Een taak wordt
nergens bewaard. Is het geregeld, dan is hij weg.

- **Hoe zelfstandig** kiest de eigenaar per soort werk (`zelf.ts`): het gaat vanzelf, het staat klaar tot hij ja zegt, of hij doet het zelf. In het begin gaan
  alleen meten en bewijs bewaren vanzelf. Een tekst legt je cloud nooit zelf vast, want alleen een mens weet of jullie echt zo werken.
- **Lijsten die blijven kloppen**: van elke regel bewaart je cloud wat hij voorstelde toen iemand hem opsloeg. Verandert dat voorstel, dan staat erbij wat er anders
  moet. Wat iemand zelf invulde wijzigt hij niet zonder ja.
- **Stukken** (`documenten.ts`): de privacyverklaring, het onderzoek naar risico's (DPIA, artikel 35), het antwoord op een vraag van iemand, en de melding en het bericht
  bij een datalek. Wat je cloud niet weet staat tussen blokhaken, en zo kun je het niet vastleggen.
- **Een openbare pagina** (`pagina.ts`, `/d/privacy`): de privacyverklaring, met een formulier voor vragen. Allebei uit tot de eigenaar ze aanzet. Er gaat geen mail uit.
- **Veilig werken voor iedereen** (`samen.ts`, `akkoord.ts`, `lessen.ts`, `web/features/veiligwerken.js`): iedereen leest de afspraken en zegt ja, doet zes korte lessen en kan iets
  melden. Uit tot de eigenaar het aanzet. Een akkoord geldt voor de tekst die iemand las, een les een jaar. Een melding komt bij Voorvallen en telt meteen de 72 uur af.
- **Nalopen wie erbij kan** (`nalopen.ts`): alle mensen, gasten, gedeelde dingen, links en koppelingen op een rij, uit dezelfde bron als het scherm Wie heeft toegang. Wat de
  eigenaar zag en besloot blijft bewaard met een controlegetal. Wat weg moet, blijft een taak tot het weg is.
- **Apparaten, doelen en verbeterpunten** (`bezittingen.ts`, `doelen.ts`): servers en toestellen vult je cloud zelf in, en zes doelen meet hij zelf. Een verbeterpunt gaat nooit weg,
  want een auditor kijkt of je ze afmaakt. Een controleur mag er een opschrijven.
- **Bewijs per maand** (`bewijs.ts`): wat je cloud toen zag, met een controlegetal dat de maand ervoor meetelt.
- **Nieuws over lekken** (`lekken.ts`, 5.7 en 8.8): één keer per dag de openbare adviezen van het NCSC, zonder account en zonder iets over jullie mee te sturen. Bewaard wordt alleen wat gaat over een
  systeem op jullie toestellen, een programma uit de lijst of een eigen woord. Begint pas als de eigenaar iets bij Compliance vastlegde.
- **Bewijs bij een voorval** (`vastzetten.ts`, 5.28): wat er vanaf drie dagen ervoor in de logboeken stond, met een controlegetal. Alleen de eigenaar kan het openen, want er staan namen in.
- **Iets opvallends** (`signalen.ts`, 5.25): veel mislukte pogingen om in te loggen bij één persoon. Je cloud beslist niet of het een voorval is, dat doet de eigenaar.
- **Verwerkersovereenkomst voor een klant** (`verwerker.ts`, artikel 28): een soort contract bij Ondertekenen (`src/tekenen/contract.ts`). Een zin over beveiliging komt er alleen in als je cloud
  ziet dat hij klopt.
- **AI die meeschrijft** (`ai.ts`): standaard het eigen model. Alleen hier mag de eigenaar ook een AI van buiten koppelen (`src/koppelingen/ai.ts`). Die krijgt alleen de tekst
  in het veld en de naam van het onderwerp, en pas nadat de eigenaar dat woord voor woord zag. Een AI legt niets vast en keurt niets goed.
- **Wat er gebeurde** (`gedaan.ts`): alles wat je cloud en de AI deden, en wat iemand in één keer goedkeurde.

Een stand komt altijd ergens vandaan (`meten.ts`, `stand.ts`):

| Stand | Wanneer |
|---|---|
| Geregeld | Wat je cloud ziet is goed, en wat je zelf moest vastleggen is vastgelegd |
| Let op | Je cloud ziet iets wat beter kan. Een verklaring verandert dat niet |
| Nog invullen | Er moet nog iets worden vastgelegd, of het is tijd om het opnieuw na te kijken |
| Aanvaard | De eigenaar laat het bewust zo, met de reden erbij en een datum om het opnieuw te bekijken |
| Niet van toepassing | De eigenaar schreef op waarom |

## Wie doet wat

| | De app | Maker of aanbieder | De organisatie die de cloud gebruikt |
|---|---|---|---|
| Techniek | Meet en laat zien, houdt logboek bij, werkt zichzelf bij | Bouwt, test en brengt uit; richt servers in | Zet tweede inlogstap, regels en bewaartijden zoals het moet |
| Mensen | Laat zien wie erbij kan, legt afspraken voor en geeft korte lessen | Eigen medewerkers en hun rechten | Afspraken, geheimhouding, uitleg, vertrek |
| Leveranciers | Noemt de aanbieders waar de cloud draait | Verwerkersovereenkomst met klanten, subverwerkers bijhouden | Contract met elke eigen leverancier |
| Voorvallen | Houdt de termijn bij | Meldt lekken in de software, en een datalek aan de klant | Beslist, meldt en vertelt het de mensen zelf |
| Bewijs | Dossier | Openbare code, tests en uitgaven | Jaarlijkse controle en een gesprek met de leiding |

## Normen en wetten

Nagekeken op 28-12-2026. Bij een nieuwe uitgave: pas `src/compliance/normen.ts` aan (daar staan ook de bronnen) en `NAGEKEKEN`.

**Waar een eigenaar zelf mee te maken kan hebben.** Deze kiest hij in de app.

| Norm | Uitgave | Hoe de app erbij helpt |
|---|---|---|
| AVG | (EU) 2016/679 | Register van verwerkingen, datalekken met termijn, bewaartijden, gegevens meenemen, een voorbeeld van een verwerkersovereenkomst bij de Dienst |
| ISO 27001 | 2022, met de wijziging van 2024 | Alle 93 maatregelen met stand en reden, de risicolijst en de verslagen |
| ISO 27017 en 27018 | 2026 en 2025 | Wie wat doet, teruggeven en wissen, een lek melden aan de klant |
| ISO 27701 | 2025 | Verwijst naar de tabellen A.1 (je eigen gegevens), A.2 (gegevens voor een ander) en A.3 (beveiliging) |
| NEN 7510 | 2024 | Dezelfde maatregelen als ISO 27001. Eigen Cloud is geen patiëntendossier; NEN 7513 (wie opende welk dossier) hoort bij dat dossier |
| BIO2 | 1.3 | Dezelfde maatregelen als ISO 27001 |
| Cyberbeveiligingswet (NIS2) | Sinds 15-08-2026 | De tien maatregelen van artikel 21. Voor een aanbieder: [BROKER.md](BROKER.md), "Cyberbeveiligingswet" |
| SOC 2 | TSC 2017, uitleg uit 2022 | Verwijst per onderwerp naar de criteria |

**Waar de maker of een aanbieder mee te maken heeft.** Dit staat in de app alleen ter uitleg.

| Norm | Wat er is |
|---|---|
| Cyber Resilience Act | Een vast adres voor meldingen op elke cloud en op de Dienst (`/.well-known/security.txt`), de afspraken in [SECURITY.md](SECURITY.md), een lijst van alle onderdelen bij elke uitgave (`softwarelijst.cdx.json`, CycloneDX), ondertekende versies en gratis updates die vanzelf gaan. Bij elke versie hoort een technisch dossier met de risicoanalyse, de uitslagen van de proeven en het verschil met de vorige versie. Zie [cra/LEESMIJ.md](cra/LEESMIJ.md). De verklaring is nog niet getekend; dat moet voor 11-12-2027, en pas daarna hoort er een CE-markering bij |
| Data Act | Maandelijks opzegbaar, 30 dagen bewaren na het einde, alles mee in gewone bestanden en niets rekenen voor overstappen. Zo staat het ook in de voorbeeldvoorwaarden (`src/broker/juridisch.ts`) |
| OWASP ASVS 5.0 | Geen certificaat, wel de lijst waarmee iemand van buiten de app kan nalopen |
| EN 301 549 (WCAG 2.2 AA) | Een proef meet bij elke wijziging op elk scherm of alles een naam heeft, groot genoeg is en met het toetsenbord werkt (`test/helpers/voorlezen.ts`), en of tekst leesbaar is in elk thema. Een onderzoek met mensen die een schermlezer gebruiken vervangt dat niet |

Een aanbieder die zelf een certificaat wil, gebruikt hetzelfde scherm in zijn eigen cloud voor zijn eigen organisatie. Voor datalekken bij klanten
heeft de Dienst een eigen register (BROKER.md, "Datalekken").

## Als je iets bouwt

- **Een onderdeel met gegevens van mensen** krijgt een regel in `VERWERKINGEN` (`src/compliance/registers.ts`), met `als` als het een los onderdeel
  is. Staat er niets over anderen in, dan hoort het bij `GEEN_VERWERKING`. `test/compliance.test.ts` faalt als je het vergeet.
- **Een instelling of controle die de veiligheid raakt**: laat `meten.ts` hem zien bij het onderwerp waar hij bij hoort. Meet, en neem niets aan. Weet
  je cloud het niet, zeg dan dat.
- **Verandert wat Eigen Cloud altijd doet**, pas dan `vast` aan in `src/compliance/onderwerpen.ts`. Daar staat alleen wat altijd en overal waar is.
- **Een open zwakke plek** hoort niet in deze repository, ook niet in een voorstel of in dit bestand. Zie [SECURITY.md](SECURITY.md).

## Bronnen

- ISO 27001: [ISO](https://www.iso.org/standard/27001). ISO 27017: [inhoud van de uitgave van 2026](https://webstore.ansi.org/preview-pages/ISO/preview_ISO+IEC+27017-2026.pdf).
  ISO 27018: [ANSI](https://blog.ansi.org/ansi/iso-iec-27018-2025-practice-protecting-pii/). ISO 27701: [DNV](https://www.dnv.com/assurance/Management-Systems/new-iso/transition/revision-of-iso-iec-27701/).
- NEN 7510: [Kiwa](https://www.kiwa.com/nl/nl/expertisegebieden/cyber-security/nieuws/update-nen-7510-wijzigingen-en-transitieperiode/). BIO2: [Digitale Overheid](https://www.nldigitalgovernment.nl/overview/government-information-security-baseline/).
- Cyberbeveiligingswet: [Rijksoverheid](https://www.rijksoverheid.nl/actueel/nieuws/2026/08/15/cyberbeveiligingswet-en-wet-weerbaarheid-kritieke-entiteiten-vanaf-vandaag-van-kracht).
- Cyber Resilience Act: [Europese Commissie](https://digital-strategy.ec.europa.eu/en/factpages/cyber-resilience-act-implementation), [de wet](https://eur-lex.europa.eu/eli/reg/2024/2847/2024-11-20/eng).
- Data Act: [DLA Piper](https://www.dlapiper.com/en-ae/insights/publications/law-in-tech/2026/cloud-exit-under-the-eu-data-act).
- SOC 2: [Cloud Security Alliance](https://cloudsecurityalliance.org/articles/soc-2-is-getting-an-update-what-the-revised-trust-services-criteria-mean-for-your-organization).
- OWASP ASVS: [GitHub](https://github.com/OWASP/ASVS). EN 301 549: [Deque](https://www.deque.com/blog/en-301-549-v4-1-1-is-final-what-changed-what-it-means-and-what-you-should-do/).
