# Fundament: meer mensen in één cloud

Afspraken voor alles wat voor gezinnen, zelfstandigen, bedrijven, dienstverleners en bouwers gemaakt wordt. Gebruik wat hier
staat en maak geen eigen versie. Mist er iets, breid het hier uit.

| Wat | Waar | Hoe je het gebruikt |
|---|---|---|
| Rollen | `src/rollen/index.ts`, tabel `rollen` | `heeftRecht(userId, "kosten")`, `requireRecht("logboek")` als `preHandler`. Nieuw recht of nieuwe rol: één regel bij `RECHTEN`. |
| Logboek van de cloud | `src/rollen/logboek.ts`, tabel `cloud_log` | Een route: één regel bij `HANDELINGEN`. Iets zonder route: `schrijf(wie, { soort, over, detail })`; `wie` is een gebruiker of de naam van iemand van buiten. Iemands eigen regels: `lees({ over: userId, aantal })`. Zet de soort ook in `GROEPEN` en de zin in `web/features/toegang.js`. |
| Wie heeft toegang | `src/rollen/toegang.ts` | Nieuwe manier van delen of een sleutel voor een ander: erbij in `overzicht()`, met intrekken. |
| Groepen | `src/groepen/index.ts` (lezen), `src/groepen/delen.ts` (delen), `src/groepen/routes.ts` | `groepenVan(person)`, `ledenVan(id)`, `isGroepslid(id, person)`, `beheertGroep(id, person)`. Iets met een groep delen: `deelMetGroep({ groep_id, kind, resource_id, owner_id, role })`; is het van de groep zelf, dan is `owner_id` de groep. Verdwijnt een ding: `stopDelen(kind, id)`. In de webapp: `me().groepen`, menu `als: ["groep"]`. |
| Mail aan een groep | `src/groepen/post.ts`, tabel `groep_post` | `bijWie(id, door)`: in welke postvakken mail voor een groep komt. `alleenBinnen(id)` en `magGroepenMailen(wie, ontvangers)`: wie erheen mag mailen. Een nieuw adres neemt geen mail van buiten aan. |
| Nieuwe eigenaar | `src/eigenaar/index.ts`, instelling `owner_id` | De eigenaar vraagt, de ander neemt aan. Er verhuizen geen gegevens; alleen `OWNER_ID` verandert. Gebruik `OWNER_ID` daarom altijd op het moment zelf: nooit een losse 1 en niet bewaard bij het laden. Hoort iets bij de cloud van de vorige eigenaar persoonlijk (zoals een koppeling), dan ruimt `draagCloudOver` het op. |
| Delen tot een datum | `src/delen/einde.ts`, tabel `deling_einde` | `tot` in `POST /api/sharing`, of `zetEinde(delingId, tot)` na `deelMetGroep`. Elke minuut stopt wat voorbij is. |
| Gasten | tabel `gasten` | `gast(userId)`. |
| Andere clouds | `src/verbonden`, `web/features/verbonden.js` | Iemand met een eigen cloud is hier een *schaduw*: een rij in `users` en `gasten` die nooit kan inloggen (`isSchaduw(id)`; `ECHTE_GAST` in een lijst van gasten). Delen met een schaduw gaat via `resource_shares` als bij iedereen; `uit.ts` geeft het door. Wat je krijgt is een kopie waarvan de schaduw de eigenaar is (`delingen.ts`). Een nieuwe soort: `SOORTEN` in `schaduw.ts` en lezen en schrijven in `dingen.ts`. Een ander onderdeel vraagt iets via `haak.ts`, nooit rechtstreeks. |
| Soort gebruik | `src/gebruik/index.ts` | `registreerOnderdeel({ id, naam, uitleg, voor: ["gezin"] })` in je eigen bestand, `requireOnderdeel("id")` op je routes, `als: ["deel-id"]` in het menu, `me().onderdelen` in de webapp (wat voor diegene aan staat). Wat niet in een pakket zit, zet de Dienst uit met de instelling `onderdelen_dienst`. |
| Uitbreidingen | `src/gebruik/uitbreidingen.ts`, `web/uitbreidingen/` | Een onderdeel met `pakket: "documenten"` staat bij Uitbreidingen en ieder zet het voor zichzelf aan of uit; `label` is `stabiel`, `proef` of `prive` (nooit bij klanten van een aanbieder, en voor anderen pas als de eigenaar dat wil). Met `scherm: true` staat de code in `web/uitbreidingen/<id>.js` (uitleg in `LEESMIJ.md` daar), op `#deel/<id>`; die laadt pas als hij nodig is. In taken en meldingen: `onderdeelAan("id", userId)`. |
| Instellingen met lagen | `src/beleid/index.ts` | `registreerInstelling({ … })` en `geldt("id", userId)` geeft `{ waarde, stand, laag }`. Lagen: dienst, cloud, groep, persoon. Zetten: `zetBeleid("dienst", { id: { stand: "verplicht", waarde } })`. Een aangemelde instelling staat vanzelf op het scherm Regels (cloud, groep en jijzelf); `delen-buiten` in `src/bestanden/linkslot.ts` is het voorbeeld. Mag deze persoon naar buiten delen? Vraag `linksVan(userId)`, niet alleen `linksOn()`. |
| Werkomgeving instellen | `src/inrichten/index.ts` | De korte lijst na het eerste inloggen (Instellingen, Werkomgeving). Een keuze die ertoe doet: één regel in `stappen()`, bij `mij`, `cloud` of `groep`. Kan een laag erboven hem invullen of vastzetten, gebruik dan `metLagen`. |
| Omgevingen | `src/omgevingen`, `web/features/omgevingen.js` | Werk en privé uit elkaar, voor één persoon; een ander ziet er niets van. Heeft jouw onderdeel lijsten, mappen of iets anders wat bij één omgeving hoort: een regel in `DINGEN` (`dingen.ts`), `inOmgevingSql` in je lijst op de server, en op het scherm `stip` en `thuis`. Zonder plek hoort het bij de omgeving van zijn groep, en anders bij je eerste. Losse dingen verplaatsen: `web/features/verplaatsen.js` (`kies` voor één ding of een keuze, `knop` en `chip` om te tonen) en op de server een regel in `LOS` (`kiezen.ts`) en een stap in `breng.ts`. Mail heeft een eigen plek per gesprek (`gesprek.ts`): vraag een lijst mail van een omgeving met `mailHierSql`, nooit alleen op postvak. |
| Huisstijl | `src/huisstijl`, `web/features/huisstijl.js` | Eigen naam, logo en kleur van de cloud. Een nieuwe pagina: zet `/huisstijl.css` na `tokens.css` en gebruik `var(--accent)`, nooit een vaste kleur. De kleuren zijn altijd leesbaar gemaakt (`kleur.ts`), in licht en donker. |
| Meer eigen bedrijven | `src/omgevingen/zaken.ts` | Elke omgeving van het soort bedrijf heeft eigen klanten, uren, facturen, nummers en btw. In een route onder `werkSetup`: `hier(…)` achter de WHERE van een lijst, `moetZaak(me)` bij alles wat nooit van twee bedrijven samen mag (dan geeft de server 428 en vraagt Werk eerst welk bedrijf), `maakt(me)` voor wie een factuur maakt, `zetZaak` voor iets nieuws en `perZaak` op de achtergrond. Gaat het over één ding, gebruik dan `bedrijfVan(me, r.maker)`. Een instelling per bedrijf: `zaakSleutel(me, wat)`. |
| Noodhulp | `src/noodhulp/index.ts` | Eén persoon die tijdelijk bij het beheer kan, als de eigenaar ja zegt of 7 dagen niet reageert. Mag noodhulp iets nieuws, zet het bij `HERSTEL` met een eigen route; `requireOwner` blijft alleen voor de eigenaar. |
| Vertrek en overdracht | `src/vertrek/index.ts` | `registreerVertrek({ id, naam, tabellen: ["klanten"] })`: wissen en overdragen gaan dan vanzelf mee, en `naam` staat in de lijst waaruit iemand kiest wat er overgaat (`src/vertrek/overdracht.ts`). |
| Domeinen en adressen | `src/domeinen/index.ts` | `extraAdressen(id)`: de extra adressen van een persoon, postvak of groep; `onsDomein(domein)`: nemen we er mail voor aan? Vergelijk een domein nooit zelf met `config.mailDomains`. Kies een ander adres als afzender met `van` in `enqueueMail`. |

## Regels

- **De eigenaar is gebruiker 1** en mag alles. Verder is iedereen lid, met hooguit één rol. Een rol kan een einddatum hebben.
- **Een rol opent nooit wat een ander bewaart.** Ook de eigenaar ziet geen mail, foto's of bestanden van een ander. Wil je dat
  iemand ergens bij kan, dan deelt degene van wie het is dat zelf, of het is van een groep.
- **Een groep is een rij in `users` zonder wachtwoord**, met een rij in `postvakken` (net als een extra postvak) en een in `groepen`.
  Een groep kan dus eigenaar zijn van een map, agenda, takenlijst en mail. Leden krijgen toegang via `resource_shares`
  (meteen aangenomen, id `groep:…`; `werkBij` houdt ze gelijk, schrijf ze nooit zelf) en `postvak_leden`. Vraag toegang altijd via `resourceAccess` en de `…AccessSql` in `src/delen/toegang.ts`.
- **Een gast is een rij in `users` zonder adres in deze cloud**, met een rij in `gasten`. Een gast ziet alleen wat met hem gedeeld is.
- **Een andere cloud ziet of vult niets zonder ja.** Eerst een link die iemand zelf gaf, dan per ding aannemen. Elk verzoek is getekend met de sleutel
  die bij het kennismaken is vastgelegd (`sleutel.ts`), en hoort bij één kennis van één persoon. Regel `delen-clouds` zet het meteen stil.
- **Het logboek noemt nooit een inhoud**: geen namen van bestanden, onderwerpen of bedragen, wel welke soort en wie.
- **Uitzetten verbergt, het wist niets.** Een onderdeel weer aanzetten geeft alles terug.
- **Eigen gegevens per persoon** in een nieuwe tabel: kolom `user_id`, en aanmelden met `registreerVertrek`.
- **Servers met verschillende versies draaien naast elkaar.** Nieuw schrijven pas als elke server het kent: eigen naam in `FEATURES`
  (`src/cluster/updates.ts`) en `runtime.featureMissing(…)`.
