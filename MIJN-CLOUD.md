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
| `DESEC_TOKEN` | Token van [deSEC](https://desec.io) (*Token Management*), met het recht om domeinen aan te maken |
| `CLOUD_WACHTWOORD` | Nieuw wachtwoord van minstens 16 tekens. Je logt er de eerste keer mee in, en het versleutelt de herstelsleutel van je back-ups. **Bewaar het ook ergens anders:** zonder dit wachtwoord kan deze workflow je cloud niet terughalen |

Kies daarna *Actions → Mijn cloud → Run workflow*:

- **status**: draait de cloud, en van wanneer is de laatste back-up?
- **opzetten**: maakt opslag en een server en wacht tot je kunt inloggen. Is de server weg, dan komt alles terug uit de
  back-up. Bestaat de server al, dan verandert er niets.
- **opnieuw**: vervangt een server die niet meer antwoordt, of zet de cloud op een ander adres.

## Aannames, en hoe je ze wijzigt

| Aanname | Standaard | Wijzigen |
|---|---|---|
| Adres | het domein in je deSEC-account; is er geen, dan `<github-naam>.dedyn.io` (bezet: `-cloud`, `cloud-` of `-eigen` erbij) | `CLOUD_DOMEIN` (secret of variabele), daarna **opnieuw** |
| Naam voor de @ | `rene` | variabele `CLOUD_NAAM`, vóór de eerste keer opzetten |
| Plek van de server | Amsterdam (`nl-ams1`) | variabele `CLOUD_REGIO` vóór het opzetten, later *Verhuizen* in de app |
| Formaat | het kleinste met 2 GB geheugen, schijf 50 GB | later *Verhuizen* in de app |
| Aantal servers | één, zonder automatische overname | later *+ Data-node* in de app |
| Back-ups | versleuteld bij UpCloud in Frankfurt | een tweede opslag erbij in de console |
| Inlogwachtwoord | `CLOUD_WACHTWOORD` | in de app; de secret blijft daarna zoals hij was, want die opent de herstelsleutel |

## Goed om te weten

- **Nieuwe versies** haalt de cloud zelf op: 's nachts tussen 03:00 en 05:00, zoals elke cloud. Met één server is hij
  dan even weg. Start een nieuwe versie niet goed, dan zet hij de vorige terug.
- **Mail**: UpCloud blokkeert poort 25 tot support die opent. Tot dan komt er geen mail binnen.
- **Proefaccount**: na de proef haalt UpCloud server én opslag weg als er niet is gestort. De back-up staat bij dezelfde
  aanbieder en is dan ook weg.
- **Openbare logboeken**: de workflow toont geen adressen, IP-adressen of sleutels.
- **Code**: `src/console/mijncloud.ts`, `src/cluster/adapters/upcloud-opslag.ts`; test: `test/mijn-cloud.test.ts`.
