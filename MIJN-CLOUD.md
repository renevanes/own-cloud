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

Kies daarna *Actions → Mijn cloud → Run workflow*:

- **status**: draait de cloud, welke versie, en van wanneer is de laatste back-up?
- **opzetten**: maakt opslag en een server en wacht tot je kunt inloggen. Is de server weg, dan komt alles terug uit de
  back-up. Bestaat de server al, dan verandert er niets.
- **bijwerken**: zet meteen de nieuwste versie erop. Meestal niet nodig: de cloud doet dat zelf.
- **herstarten**: zet de server uit en weer aan, met behoud van alles. Handig als je de DNS-regel pas later hebt gezet: de cloud
  vraagt dan meteen zijn certificaat aan in plaats van te wachten op zijn volgende poging.
- **opnieuw**: vervangt een server die niet meer antwoordt, of zet de cloud op een ander adres.
- **back-up**: maakt een extra back-up bij een andere aanbieder (Scaleway, Amsterdam), kopieert alles erheen en test of
  terugzetten werkt. Je cloud blijft gewoon draaien. Zie [Extra back-up](#extra-back-up-bij-een-andere-aanbieder).
- **oefenen**: zet je cloud echt terug op een tijdelijke server, uit elke back-up apart, start de app erop en haalt de server
  weer weg. Je echte cloud merkt er niets van. Kost een paar cent.

## Extra back-up bij een andere aanbieder

Je server en je gewone back-up staan allebei bij UpCloud. Met een tweede plek overleven je gegevens ook een gestopt account.

1. Maak een account bij [Scaleway](https://account.scaleway.com/register) en zet er een betaalkaart bij. Je betaalt alleen wat je
   gebruikt, ongeveer € 1,60 per maand per 100 GB zonder btw.
2. Maak een [API-sleutel](https://console.scaleway.com/iam/api-keys) voor jezelf. Antwoord "ja" op de vraag of je hem voor Object
   Storage gaat gebruiken en kies je project.
3. Zet de twee delen hier als secrets: `SCALEWAY_ACCESS_KEY` (begint met SCW) en `SCALEWAY_SECRET_KEY`.
4. Kies **back-up** in de workflow.

De workflow maakt met jouw sleutel een aparte sleutel voor de cloud. Die kan lezen en toevoegen, maar niets wissen. Wat in de
extra back-up staat, is bovendien 30 dagen niet te wissen. Daarna mag je jouw eigen sleutel bij Scaleway en de twee secrets
weghalen; voor terughalen maak je dan een nieuwe.

**Is bij UpCloud alles weg?** Zet het token van een nieuw UpCloud-account in `UPCLOUD_TOKEN`, controleer dat de twee secrets
van Scaleway er staan en kies **opzetten**. Je cloud komt dan terug uit de extra back-up. Zonder die twee secrets maakt
**opzetten** een nieuwe, lege cloud.

## Het adres

Je cloud komt op `cloud.<domein>`, met als domein bijvoorbeeld `mijn.esape.nl`: een subdomein, zodat je bestaande website en mail
ongemoeid blijven. Na **opzetten** zet je één keer één regel in de DNS van je domein:

| Type | Naam | Waarde |
|---|---|---|
| A | `*.mijn` | het IPv4-adres van je server (UpCloud Hub → Servers) |

Daarna haalt de cloud zelf zijn certificaat op. Na **opnieuw** heeft de server een ander IP-adres en pas je deze regel aan.

Liever helemaal automatisch, of wil je later mail ontvangen? Beheer het domein dan bij [deSEC](https://desec.io) en zet het token
in de secret `DESEC_TOKEN`; de cloud zet dan alle regels zelf. Gratis namen onder dedyn.io geeft deSEC voorlopig niet meer uit.

## Aannames, en hoe je ze wijzigt

| Aanname | Standaard | Wijzigen |
|---|---|---|
| Domein | `mijn.esape.nl` (alleen in deze repository; in een kopie vul je het zelf in) | `CLOUD_DOMEIN` (secret of variabele), daarna **opnieuw** |
| Cloud waar de app bij de eerste start heen gaat | `https://cloud.mijn.esape.nl` (alleen in deze repository) | op de telefoon: *Meer → Telefoon → Loskoppelen* en een andere kiezen; voor iedereen: variabele `EIGEN_CLOUD_URL` (of `geen`), daarna een nieuwe versie |
| Naam voor de @ | `rene` | variabele `CLOUD_NAAM`, vóór de eerste keer opzetten |
| Plek van de server | Amsterdam (`nl-ams1`) | variabele `CLOUD_REGIO` vóór het opzetten, later *Verhuizen* in de app |
| Formaat | het kleinste met 2 GB geheugen, schijf 50 GB | later *Verhuizen* in de app |
| Aantal servers | één, zonder automatische overname | later *+ Data-node* in de app |
| Back-ups | versleuteld bij UpCloud in Frankfurt | een tweede plek erbij met **back-up** |
| Inlogwachtwoord | `CLOUD_WACHTWOORD` | in de app; de secret blijft daarna zoals hij was, want die opent de herstelsleutel |

## Goed om te weten

- **Nieuwe versies** haalt de cloud zelf op: hij kijkt elke 5 minuten en werkt zich meteen bij, dag en nacht. Met één server is hij
  dan even weg. Liever alleen 's nachts? Kies dat bij *Waar draait je cloud → Software*. Start een nieuwe versie niet goed, dan zet hij de vorige terug.
- **Mail**: UpCloud blokkeert poort 25 tot support die opent. Tot dan komt er geen mail binnen.
- **Mail naar buiten** staat uit tot je hem zelf aanzet met je wachtwoord (*Instellingen → Mail*). Mail binnen de cloud werkt wel.
  Daarna gelden per gebruiker hooguit 100 ontvangers per uur en 300 per dag (`src/mail/slot.ts`).
- **Proefaccount**: na de proef haalt UpCloud server én opslag weg als er niet is gestort. De gewone back-up staat bij dezelfde
  aanbieder en is dan ook weg; de extra back-up niet.
- **Openbare logboeken**: de workflow toont geen IP-adressen of sleutels. Het domein is wel openbaar: het staat in de
  workflow, en elk certificaat komt in een openbaar register.
- **Code**: `src/console/mijncloud.ts`, `src/console/extraopslag.ts`, `src/cluster/oefening.ts`,
  `src/cluster/adapters/upcloud-opslag.ts`; tests: `test/mijn-cloud.test.ts`, `test/extra-back-up.test.ts`.
