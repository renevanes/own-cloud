# Mijn cloud — je eigen cloud vanuit deze repository

Voor de eigenaar van deze repository (of van een kopie ervan): één eigen cloud bij UpCloud, opgezet met een knop in
GitHub. Het is één van de manieren om Eigen Cloud te draaien. Zelf hosten, een cloud via de app of een aanbieder, en zelf
aanbieder worden staan daar los van (zie [README.md](README.md) en [ROLLEN.md](ROLLEN.md)); daar bewaart ieder zijn eigen
sleutels in zijn eigen kluis.

## Nodig

Zet bij *Settings → Secrets and variables → Actions* deze secrets:

| Secret | Wat |
|---|---|
| `UPCLOUD_TOKEN` | API-token van [UpCloud](https://hub.upcloud.com) |
| `CLOUD_WACHTWOORD` | Nieuw wachtwoord van minstens 16 tekens. Je logt er de eerste keer mee in, en het versleutelt de herstelsleutel van je back-ups. **Bewaar het ook ergens anders:** zonder dit wachtwoord kan deze workflow je cloud niet terughalen |

Voor de extra back-up (mag later): `SCALEWAY_ACCESS_KEY` en `SCALEWAY_SECRET_KEY`, zie [Extra back-up](#extra-back-up-en-hersteltest).

Kies daarna *Actions → Mijn cloud → Run workflow*:

- **status**: draait de cloud, welke versie, en van wanneer is de laatste back-up?
- **opzetten**: maakt opslag en een server en wacht tot je kunt inloggen. Is de server weg, dan komt alles terug uit de
  back-up. Bestaat de server al, dan verandert er niets.
- **bijwerken**: zet meteen de nieuwste versie erop. Meestal niet nodig: de cloud doet dat zelf.
- **herstarten**: zet de server uit en weer aan, met behoud van alles. Handig als je de DNS-regel pas later hebt gezet: de cloud
  vraagt dan meteen zijn certificaat aan in plaats van te wachten op zijn volgende poging.
- **reserve-herstarten**: start de server van je reserve bij Scaleway opnieuw als die niet meer antwoordt. De schijf en alles erop blijven staan,
  en je hoofdcloud werkt door. Die maakt eerst een verse volledige back-up, zodat de reserve snel weer bij is.
- **reserve-herstellen**: als herstarten niet helpt. De server van je reserve zet dan zelf de nieuwste versie erop, krijgt wat extra
  wisselgeheugen en begint opnieuw. Zolang stuurt hij bezoekers door naar je hoofdcloud. Er wordt niets van je gewist. Met een leessleutel lees je wat er misging.
- **reserve-vervangen**: als ook herstellen niet helpt. Je reserve bij Scaleway krijgt een nieuwe server met een schijf van 50 GB. Er komt eerst een
  verse volledige back-up en een kopie van de oude schijf (die blijft bij Scaleway staan en kost geld tot je hem weghaalt). De oude server gaat
  pas weg als de nieuwe klaar is. De nieuwe heeft een ander IP-adres; pas daarna de DNS-regel aan.
- **reserve-schone-schijf**: geeft je reserve bij UpCloud een schone schijf met de nieuwste inrichting, op hetzelfde adres. Voor als die schijf
  volloopt met oude versies waar je cloud zelf niet bij kan. Er komt eerst een verse volledige back-up en je hoofdcloud werkt door. Dit gaat
  alleen door als alle servers meedoen en je domein ook naar je hoofdcloud wijst. De oude schijf blijft bewaard (en kost geld) tot je
  **oude-schijf-weg** kiest. Komt de server niet op tijd bij, dan gaat de oude schijf er vanzelf weer in.
- **hoofd-schone-schijf**: hetzelfde voor de server die nu je hoofdcloud is, bij UpCloud of Scaleway. De reserve neemt het zolang over; daarna
  gaat de leiding vanzelf terug. Bij Scaleway komt er een nieuwe server met hetzelfde adres en een versleutelde map. Dit gaat alleen door als
  de reserve al je bestanden heeft en je domein ook naar de reserve wijst.
- **pasje-aan**: laat je cloud het tijdelijke pasje van GitHub accepteren. Daarna gaan **status**, **bijwerken**, **reserve-herstarten**, **reserve-vervangen**, **reserve-schone-schijf** en **hoofd-schone-schijf** zonder wachtwoord: GitHub geeft
  elke taak een ondertekend bewijs dat een paar minuten geldig is, en je cloud controleert dat het van deze workflow op `main` komt. Meer dan dit
  kan er niet mee, en je cloud kijkt zelf of het nodig en veilig is en houdt zich aan je keuze bij Wat je cloud zelf doet. Uitzetten doe je in de app bij Mijn cloud, Onderhoud en back-ups, Bewaking en onderhoud.
- **noodsleutel-aan**: laat `NOODSLEUTEL` je back-ups openen in plaats van `CLOUD_WACHTWOORD`, zie [Noodsleutel](#noodsleutel).
- **hoofd-bijwerken**: zet de nieuwste versie op alleen je hoofdcloud. Voor als de reserve stil ligt en je cloud daarom wacht met bijwerken.
  Er komt eerst een verse volledige back-up. Je cloud is een paar minuten weg; komt de nieuwe versie niet gezond op, dan gaat de vorige terug.
- **servers-bijwerken**: zet de nieuwste versie rechtstreeks op je servers, één voor één: eerst de reserve, als laatste de server die leidt. Heb je geen reserve, dan gaat het zoals bij hoofd-bijwerken.
  Voor als je cloud zijn eigen bijwerken niet afmaakt. Dit gaat alleen door als elke server met je gegevens helemaal bij is, zodat er altijd een
  tweede is die alles heeft. Je cloud is een paar tellen weg als de leiding wisselt.
- **firewall-dicht**: zet de firewall van UpCloud voor je server; alleen de poorten van je cloud blijven open. De cloud doet dit
  ook zelf, elke 6 uur. **firewall-open** is de noodknop: alles weer open, tot je *firewall-dicht* kiest.
- **vernieuwen**: geeft je server een nieuwe, versleutelde schijf met de nieuwste beveiliging, op hetzelfde adres. Je cloud is
  dan tien tot twintig minuten weg en haalt alles terug uit de opslag. De oude schijf blijft bewaard (en kost geld) tot je
  **oude-schijf-weg** kiest. Lukt het vervangen niet, dan gaat de oude schijf er vanzelf weer in.
- **opnieuw**: vervangt een server die niet meer antwoordt, of zet de cloud op een ander adres.
- **back-up**: koppelt een extra back-up bij Scaleway en wacht tot alles daar ook staat.
- **naar-scaleway** en **naar-upcloud**: zet je cloud over naar de andere aanbieder, zie [Wisselen](#wisselen-tussen-upcloud-en-scaleway).
- **hersteltest**: haalt je cloud op een tijdelijke server terug uit alleen die extra back-up, en haalt de server daarna weer weg.
- **hersteltest-upcloud**: hetzelfde met de kopie bij UpCloud (**kopie-upcloud**). Mag altijd, ook met een reserve ernaast.
- **uitslag-melden**: zet de uitslag van een hersteltest van eerder in je app, zie [Uitslag in je app](#uitslag-in-je-app).
- **terug-uit-upcloud**: alleen als al je servers weg zijn en ook Scaleway niets meer heeft, zie [Alles weg](#alles-weg).

## Noodsleutel

Je cloud doet het onderhoud zelf. Sleutels van buiten zijn alleen nodig als je hele cloud weg is, of voor een grote verbouwing. Die horen in de
omgeving `noodgeval`: GitHub geeft ze pas aan een taak als jij die goedkeurt.

1. *Settings → Environments → New environment*, naam `noodgeval`. Zet *Required reviewers* aan met jezelf, en bij *Deployment branches* alleen
   `main`. Laat *Prevent self-review* uit, want je bent de enige.
2. Maak daar de secret `NOODSLEUTEL`: minstens 20 willekeurige tekens. **Bewaar hem ook buiten GitHub.** Zonder deze sleutel krijgt niemand je
   cloud nog terug uit de back-up, ook wij niet.
3. Kies **noodsleutel-aan** en keur de taak goed. Bij elke opslagplaats wordt de sleutel weggezet en teruggelezen.
4. Haal daarna `CLOUD_WACHTWOORD` weg bij de gewone secrets, en kies in de app een nieuw wachtwoord.
5. Zet ook de sleutels van je aanbieders in deze omgeving en haal ze bij de gewone secrets weg. GitHub laat een oude waarde niet meer zien; maak
   dus liefst nieuwe sleutels, en trek de oude in. Je cloud heeft zijn eigen sleutels en merkt er niets van als je alleen die van GitHub vervangt;
   gebruikt hij dezelfde, laat de oude dan staan tot de nieuwe in de app is ingevuld.

Zonder vinkje bij *noodgeval* gaan **status**, **bijwerken**, **uitslag-melden** en de ingrepen aan de reserve via het pasje, zonder sleutels. Antwoordt je cloud
helemaal niet meer, kies dan dezelfde actie met het vinkje aan.

## Je repository op slot

Uit deze repository komen de versies die je servers draaien. Vier instellingen, één keer:

1. **De geschiedenis van `main` staat vast.** *Settings → Rules → Rulesets → New branch ruleset*: naam naar keuze, *Enforcement status* op *Active*, bij *Target branches*
   *Include default branch*, en vink *Restrict deletions* en *Block force pushes* aan. Laat *Require a pull request* uit: de uitgave zet zelf het versienummer op `main`.
2. **Een uitgave verandert niet meer.** *New tag ruleset*, *Active*, bij *Target tags* het patroon `v*`, en vink *Restrict updates*, *Restrict deletions* en *Block force pushes* aan.
3. **Geen sleutels in de code.** *Settings → Advanced Security*: klik op *Enable* naast *Secret Protection* en daarna naast *Push protection*. Voor een openbare repository is dat gratis.
4. **De sleutel waarmee we ondertekenen** in zijn eigen omgeving: [android/signing/README.md](android/signing/README.md#de-omgeving-ondertekenen).

Zet bij je GitHub-account ook inloggen in twee stappen aan, met een code die niet via je eigen cloudmail komt.
Wil je dat een nieuwe versie eerst even uit is voordat je eigen cloud hem neemt? Dat kies je in de app: *Mijn cloud, Servers, Je cloud bijwerken*, bij *Eerst even aankijken*.

## Extra back-up en hersteltest

De server en de gewone back-up staan allebei bij UpCloud. Stopt dat account, dan is allebei weg. Daarom kan er een tweede back-up
bij: Scaleway in Amsterdam. Eenmalig nodig:

1. Een account bij [Scaleway](https://console.scaleway.com) met een betaalmethode.
2. Een [API-sleutel](https://console.scaleway.com/iam/api-keys) voor jezelf (niet voor een applicatie). Antwoord "ja" op de vraag of je hem
   voor Object Storage gebruikt, en kies het project waar de back-up in komt.
3. De twee delen als secrets `SCALEWAY_ACCESS_KEY` en `SCALEWAY_SECRET_KEY`.

Kies dan **back-up**. Je cloud draait gewoon door. De workflow maakt met jouw sleutel een aparte sleutel voor de cloud, die kan lezen en
toevoegen maar niets kan wissen. Zo kan ook iemand die op je server inbreekt de back-up niet weggooien. Mag jouw sleutel dat niet maken, dan
zegt de workflow dat en gebruikt de cloud jouw sleutel. Daarna gaat elke wijziging vanzelf naar beide plekken. De extra back-up
bewaart van alles ook de vorige versies, en houdt per ongeluk wissen 30 dagen tegen. Kies je niets, dan ruimt niemand hem op en groeit hij langzaam: elke
dag komt er een volledige kopie van de database bij (foto's en bijlagen staan er maar één keer in).

**back-ups-uitdunnen** haalt oude back-ups van de database weg bij Scaleway, waar je cloud dat zelf bewust niet mag. Kies eerst in de app bij Mijn cloud,
Onderhoud en back-ups, Back-ups hoe lang ze blijven; bewaar je daar alles, dan doet deze actie niets. Je ziet er ook vooraf wat er weg zou gaan. Losse back-ups
gaan pas weg na hun einddatum, of als je ze zelf weghaalde. GitHub vraagt je elke keer om goedkeuring. Eens per kwartaal is genoeg.
Zonder GitHub kan hetzelfde in Beheer, bij Instellingen, Back-ups opruimen (PROVIDERS.md, "Oude back-ups opruimen"). Code:
`src/console/backupsuitdunnen.ts` en `src/cluster/uitdunnen.ts`, test: `test/uitdunnen.test.ts`.

**hersteltest** bewijst dat terughalen werkt, met alleen `CLOUD_WACHTWOORD` en wat er bij Scaleway staat: de database wordt teruggezet,
elk bestand nagekeken, en de cloud gestart; daarna opent de test je mail, je agenda en een foto. De tijdelijke server doet niets naar buiten en je echte cloud verandert niet. Het duurt
meestal een kwartier en kost een paar cent. Zelf controleert je cloud elke week al of beide back-ups leesbaar zijn.

**hersteltest-upcloud** bewijst hetzelfde voor de kopie bij UpCloud, zoals het zou gaan als al je servers en alles bij Scaleway weg zijn: met alleen
`UPCLOUD_TOKEN` en `NOODSLEUTEL`. De tijdelijke server krijgt een sleutel die alleen kan lezen, dus de kopie kan er niet door veranderen. Hij kijkt ook
of de laatste wijzigingen van je echte cloud erin zitten. Vul je `lees_sleutel` in, dan staan de aantallen en eventuele fouten versleuteld in het
logboek. Zodra de teruggehaalde cloud start gaat zijn netwerk dicht (`src/cluster/netdicht.ts`): in een back-up staan ook je koppelingen met andere
diensten, en een oefening mag daar niets veranderen. Code: `src/console/hersteltest.ts`, test: `test/hersteltest-upcloud.test.ts`.

### Uitslag in je app

Na een hersteltest meldt de workflow zelf aan je cloud wat eruit kwam, ook als hij mislukte. Dat gaat met het pasje van GitHub, dus **pasje-aan** moet een keer
gekozen zijn. De test staat dan in de app bij Mijn cloud, Onderhoud en back-ups, Back-uptests, als test van buiten je cloud en met een link naar het verslag.
Je cloud neemt alleen getallen en vaste woorden aan, en de uitslag is er alleen om te laten zien: hij telt niet mee voor wanneer de volgende test komt.
Kon je cloud de uitslag niet aannemen, dan verandert dat niets aan de test; dan staat hij alleen op GitHub.

Zo'n test alsnog in je app zetten gaat met **uitslag-melden**. Vul bij `uitslag` in wat eruit kwam, met de tijden in milliseconden sinds 1970:
`{"run":123,"opslag":"upcloud-kopie","ok":true,"stap":"klaar","begin":…,"eind":…,"tot":…,"totaal":10,"mist":0,"stuk":0,"bytes":1000}`.
`run` is het nummer van de taak op GitHub, `opslag` de naam van de opslagplaats en `tot` tot wanneer de kopie bij was. `stap` zegt tot waar hij kwam: `database`,
`bestanden`, `starten`, `klaar`, of `achter` als alles terugkwam maar de laatste wijzigingen ontbraken. Dezelfde test komt er maar één keer in.
Code: `src/cluster/buitentest.ts` en `src/console/metpasje.ts`.

Is er bij UpCloud niets meer, dan haalt **opzetten** je cloud terug uit de extra back-up. Daarvoor zijn dezelfde secrets nodig, en een
`UPCLOUD_TOKEN` van een (nieuw) account.

### Alles weg

Zijn al je servers weg en is er ook bij Scaleway niets meer, dan haalt **terug-uit-upcloud** je cloud terug uit de kopie bij UpCloud. Daarvoor zijn
alleen `UPCLOUD_TOKEN` en `NOODSLEUTEL` nodig. Het gaat alleen door als geen enkele server antwoordt en er 20 minuten niets nieuws in de kopie kwam:
er mogen nooit twee clouds naast elkaar draaien. Er komt één nieuwe server naast de opslag. Een oude server bij UpCloud gaat weg en zijn schijf
blijft bewaard. Daarna laat je het A-record naar de nieuwe server wijzen, en koppel je in de app weer een reserve en een tweede back-up.
Heb je je herstelsleutel op papier, dan kan het ook met de app of de console. Code: `src/console/terugkopie.ts`, test: `test/hersteltest-upcloud.test.ts`.

## Wisselen tussen UpCloud en Scaleway

Heb je de extra back-up, dan staan je gegevens altijd bij allebei. Je cloud draait op één server, bij één van de twee, en jij kiest
welke. **naar-scaleway** kijkt eerst of alles in beide opslagplaatsen staat, zet de server bij UpCloud uit, maakt er een in
Amsterdam bij Scaleway en wacht tot die alles heeft teruggehaald. De opslag blijft bij beide staan. De oude server blijft uitgezet
bewaard en kan geld kosten, tot je **oude-server-weg** kiest of terugwisselt (dan wordt hij vervangen).
**naar-upcloud** doet hetzelfde de andere kant op. Je bent meestal ongeveer tien minuten weg.

- **DNS**: de nieuwe server heeft een ander IP-adres. Beheer je de DNS zelf, dan pas je na het wisselen het A-record aan. Haalt je
  cloud daarna niet snel een certificaat op, kies dan **herstarten**.
- **Is UpCloud weg** (account gestopt, opslag verwijderd), dan werkt **naar-scaleway** ook: je cloud komt terug zoals in de laatste kopie.
- **Mislukt het maken van de nieuwe server**, dan gaat de oude weer aan. Er staan nooit twee servers tegelijk aan, want dan gaan
  wijzigingen verloren. Zet een oude server dus ook niet zelf weer aan.
- Draait je cloud bij Scaleway, dan werken alleen **status**, **herstarten**, de twee wissels, **oude-server-weg**, **tweede-opslag** (een tweede kopie van alles bij Scaleway in Parijs, in plaats van die bij UpCloud; er wordt niets gewist), **reserve** (een tweede server in Parijs die het vanzelf overneemt, en een getuige in Warschau of, met het secret `HCLOUD_TOKEN`, bij Hetzner in Helsinki; staat de getuige nog ergens anders, dan verhuist hij: eerst de nieuwe erbij, dan de oude weg; wisselen doe je daarna in de app), **kopie-upcloud** (ook een kopie van alles bij UpCloud, met een sleutel waarmee je cloud alleen iets kan toevoegen; staat die kopie er al, dan krijgt je cloud alsnog zo'n sleutel, en je servers een eigen account bij UpCloud), **reserve-upcloud** (als **reserve**, maar met de tweede server bij UpCloud in Frankfurt; haal eerst een oude server daar weg met **oude-server-weg**), **overname-proef** (zet Amsterdam echt even uit, kijkt of de reserve het vanzelf overneemt, en zet alles weer terug), **opslagsoorten** (kijkt met een klein testbestand of bewaren in een goedkopere soort opslag echt werkt; aan je eigen bestanden verandert niets), **verbruik-lezen** (laat je cloud bij Scaleway lezen wat je verbruikt, zodat het bij Kosten staat; alleen lezen, betalen of wijzigen kan hij er niet mee) en **formaat** (zet je server op het goedkoopste passende formaat; hij is even uit). Bijwerken doet je cloud zelf.
- **Aannames**: Amsterdam (`nl-ams-1`), het goedkoopste formaat met 2 GB geheugen, een schijf van 25 GB. Je Scaleway-sleutel blijft in
  GitHub en komt niet op de server.
- **Hapert de hoofdcloud**, dan neemt de reserve het over. Is de hoofdcloud weer stabiel en helemaal bij, dan krijgt hij de leiding vanzelf
  terug: na 10 minuten, de tweede keer binnen een etmaal na een uur, de derde keer na 6 uur, en daarna niet meer tot het rustig is. Uitzetten
  kan bij Servers. De reden staat daar bij de gebeurtenissen. Code: `src/cluster/terug.ts`, test: `test/terug.test.ts`.
- Code: `src/console/wissel.ts`, test: `test/wisselen.test.ts`.

## Het adres

Je cloud komt op `cloud.<domein>`, met als domein bijvoorbeeld `mijn.esape.nl`: een subdomein, zodat je bestaande website en mail
ongemoeid blijven. Na **opzetten** zet je één keer één regel in de DNS van je domein:

| Type | Naam | Waarde |
|---|---|---|
| A | `*.mijn` | het IPv4-adres van je server (UpCloud Hub → Servers) |

Daarna haalt de cloud zelf zijn certificaat op. Na **opnieuw** heeft de server een ander IP-adres en pas je deze regel aan.

Liever helemaal automatisch, of wil je later mail ontvangen? Beheer het domein dan bij [deSEC](https://desec.io) en zet het token
in de secret `DESEC_TOKEN`; de cloud zet dan alle regels zelf. Gratis namen onder dedyn.io geeft deSEC voorlopig niet meer uit.

### Het adres volgt vanzelf, bij twee aanbieders

Met een reserve wil je dat het adres meegaat zonder handwerk, ook als een DNS-aanbieder uitvalt. **adres-volgt** geeft je cloud een
eigen stukje DNS (`mijn.voorbeeld.nl`) bij deSEC en OVHcloud tegelijk. Hij zet daar zelf `cloud` en `mail` op de servers die het doen;
een server die anderhalve minuut stil is, gaat eruit en komt vanzelf terug. Andere regels zet hij niet, dus ook geen mailregels.

1. Maak bij deSEC een token dat domeinen mag maken en tokens mag beheren, en zet het in de secret `DNS_DESEC`.
2. Bestel bij OVHcloud een losse DNS-zone voor `mijn.voorbeeld.nl` en maak een sleutel die alleen `/domain/zone/mijn.voorbeeld.nl` mag
   gebruiken (GET, POST en DELETE). Plak de drie sleutels samen in de secret `DNS_OVH`.
3. Kies **adres-volgt**. Er verandert nog niets: het domein erboven wijst nog naar de oude DNS.
4. Zet alle regels van `voorbeeld.nl` ook bij deSEC en OVHcloud, met voor `mijn` de nameservers van allebei. Kies **dns-vergelijken**:
   die vraagt elke regel op bij de oude en de nieuwe nameservers. Verhuis pas als alles gelijk is, en zet DNSSEC eerst uit.

**Liever je eigen domein laten staan?** Neem een apart domein (`adressen.nl`), zet `CLOUD_ADRES` (secret of variabele) op één naam daarin,
bijvoorbeeld `jansen.adressen.nl`, en maak de OVHcloud-zone en -sleutel voor `adressen.nl`. **adres-volgt** houdt dan alleen die naam bij.
Zet bij `adressen.nl` de nameservers van deSEC en OVHcloud, en laat `*.mijn.voorbeeld.nl` met één CNAME naar `jansen.adressen.nl` wijzen.
Stap 4 is dan niet nodig. De OVHcloud-sleutel in je cloud kan het hele domein `adressen.nl` wijzigen: geef hem niet aan de cloud van een ander.

deSEC bewaart een adres minstens een uur, OVHcloud een minuut. Bij Hetzner kan zo'n los stukje DNS niet.
Code: `src/cluster/adresvolgt.ts` en `src/console/adresvolgt.ts`, test: `test/adresvolgt.test.ts`.

## Aannames, en hoe je ze wijzigt

| Aanname | Standaard | Wijzigen |
|---|---|---|
| Domein | `mijn.esape.nl` (alleen in deze repository; in een kopie vul je het zelf in) | `CLOUD_DOMEIN` (secret of variabele), daarna **opnieuw** |
| Cloud waar de app bij de eerste start heen gaat | geen: de app vraagt het. Een telefoon die al gekoppeld is, blijft gekoppeld | op de telefoon: *Instellingen → Telefoon → Loskoppelen* en een andere kiezen; voor iedereen: variabele `EIGEN_CLOUD_URL`, daarna een nieuwe versie |
| Naam voor de @ | `rene` | variabele `CLOUD_NAAM`, vóór de eerste keer opzetten |
| Plek van de server | Amsterdam (`nl-ams1`) | variabele `CLOUD_REGIO` vóór het opzetten, later *Verhuizen* in de app |
| Formaat | het kleinste met 2 GB geheugen, schijf 50 GB | later *Verhuizen* in de app |
| Aantal servers | één, zonder automatische overname | later *+ Data-node* in de app |
| Back-ups | versleuteld bij UpCloud in Frankfurt | een extra back-up erbij met **back-up** |
| Extra back-up | Scaleway in Amsterdam | nog niet vanuit GitHub; wel in de console |
| Inlogwachtwoord | `CLOUD_WACHTWOORD` | in de app; zonder [noodsleutel](#noodsleutel) blijft de secret zoals hij was, want die opent dan de herstelsleutel |

## Goed om te weten

- **Nieuwe versies** haalt de cloud zelf op: hij kijkt elke 5 minuten en werkt zich meteen bij, dag en nacht. Met één server is hij
  dan even weg. Liever alleen 's nachts? Kies dat bij *Servers → Software*. Start een nieuwe versie niet goed, dan zet hij de vorige terug.
- **Mail**: UpCloud blokkeert poort 25 tot support die opent. Tot dan komt er geen mail binnen.
- **Mail naar buiten** staat uit tot je hem zelf aanzet met je wachtwoord (*Instellingen → Mail*). Mail binnen de cloud werkt wel.
  Daarna gelden per gebruiker hooguit 100 ontvangers per uur en 300 per dag (`src/mail/slot.ts`).
- **Proefaccount**: na de proef haalt UpCloud server én opslag weg als er niet is gestort. De back-up staat bij dezelfde
  aanbieder en is dan ook weg, tenzij je de extra back-up hebt.
- **Beveiliging van de server** (`hostLock` in `src/cluster/cloudinit.ts`): versleutelde schijf, SSH uit, updates van Ubuntu en
  Docker vanzelf (met zo nodig een herstart tussen 0 en 4 uur UTC), en de app draait zonder beheerdersrechten. Dit wordt bij het
  maken van een server gezet; een server van vóór die tijd krijgt het pas als hij vervangen wordt. Tijdens een proefaccount
  bepaalt UpCloud zelf de firewall. Nakijken op een echte wegwerpserver: *Actions → Live-test bij een aanbieder*, met
  *beveiliging* aan.
- **Openbare logboeken**: de workflow toont geen IP-adressen of sleutels. Het domein is wel openbaar: het staat in de
  workflow, en elk certificaat komt in een openbaar register.
- **Code**: `src/console/mijncloud.ts`, `src/console/extraopslag.ts`, `src/cluster/adapters/upcloud-opslag.ts`,
  `src/cluster/herstelproef.ts`; tests: `test/mijn-cloud.test.ts`, `test/extra-backup.test.ts`.
