# Rollen: aanbieder, consument, en wie wat doet in één cloud

Vastgelegd na het interview van 11 oktober 2026 (bijgesteld: elke aanbieder is zijn eigen platform). Dit is het doel;
wat al gebouwd is staat in BROKER.md en de README. Het verschil binnen één cloud staat hieronder, naast aanbieder en consument.

## In het kort

Eén app, twee kanten daarbuiten. **Consumenten** gebruiken hun cloud (mail, agenda, foto's) en regelen hun abonnement.
**Aanbieders** draaien zelf de Eigen Cloud Dienst, met hun eigen accounts, prijzen en huisstijl, en beheren hun
klanten. Er is geen centraal platform dat aanbieders goedkeurt of geld afroomt: de software is open source en elke
aanbieder is zelfstandig. Aanbieders verbeteren de software samen via GitHub.

Binnen één cloud is er geen apart soort account dat "beheerder" heet. De beheerder van de cloud is de **eigenaar**.
"Beheerder" alleen met het stuk ervoor: technisch beheerder, beheerder van een groep, of beheerder van de Dienst.

```
Open-source project (GitHub: renevanes/own-cloud)
   ├─ beheerders van de repository (eerst Rene): keuren wijzigingen en de lijst van aanbieders goed
   ├─ centraal en gedeeld: de app in de releases · de lijst van aanbieders · de gratis-adressendienst
   └─ Aanbieder A, B, … — elk een eigen Dienst met eigen Scaleway, Mollie, deSEC, prijzen, merk
        ├─ medewerkers: eigenaar · beheer · support · financiën
        └─ consumenten → hun cloud → eigenaar en gebruikers (gezin)
```

## Binnen één cloud

De eigenaar is ook gewoon gebruiker: hij heeft zijn eigen mail, agenda en foto's. Daarnaast beheert hij de cloud.
Hij alleen: mensen toevoegen, rechten en rollen uitdelen, regels, domein, de volle kluis, Beheer, abonnement,
overdracht en de maandgrens. Wat een ander bewaart, ziet hij alleen als diegene het zelf deelt.

Iedereen anders is **gebruiker** (in de code vaak lid). Een gebruiker heeft een eigen postvak, agenda, foto's en
bestanden. Anderen zien daar niets van, ook de eigenaar niet, tenzij iemand zelf iets deelt.

Een **gast** is geen gebruiker. Die ziet alleen wat met hem gedeeld is.

De eigenaar kan een gebruiker een **rol** geven. Een rol is een stuk beheer, nooit het hele eigenaarschap, en nooit
toegang tot wat een ander bewaart:

| Rol | Mag wel | Mag nooit |
|---|---|---|
| Betaler | Alle kosten, budget, vaste kosten | De maandgrens bevestigen. Dat blijft de eigenaar. |
| Controleur | Wie waarbij kan, het logboek | Iets wijzigen |
| Administratie | Goedgekeurde onkosten zien en bijhouden wat is uitbetaald | |
| Technisch beheerder | Bijwerken, back-up maken en testen, servers, kosten bekijken | Mail, bestanden, mensen, het adres, sleutels. De volle kluis van de eigenaar. |

Daarnaast, los van die rollen:

- **Noodhulp**: één persoon die tijdelijk mag helpen als de eigenaar weg is
- **Beheerder van een groep**: kiest wie erin zit, en mag de regels van die groep strenger zetten
- **Ouder** in een gezin: zet afspraken voor een kind, en leest niet mee
- **Functie in een vereniging**: volgt uit het bestuur, niet uit de eigenaar van de cloud

**Beheer** (de console) is van wie de kluis heeft. De volle kluis blijft van de eigenaar.

Medewerkers van een aanbieder zijn geen eigenaar van de cloud van een klant. Zij zien technische stand, nooit mail
of foto's.

## Besluiten

| Onderwerp | Besluit |
|---|---|
| Model | Elke aanbieder draait zelf een Dienst (de huidige src/broker), met eigen Scaleway-organisatie, Mollie, deSEC en mailadres. Geen goedkeuring door Rene, geen afdracht. |
| Waar beheren | In dezelfde app: wie bij een Dienst als medewerker inlogt, krijgt het gedeelte *Aanbieder*. |
| Dienst opzetten | Vanuit de app, net als een cloud: accounts koppelen (Scaleway, Mollie, deSEC, mail), de app zet de Dienst op een server en houdt hem bij met de rollende updates. Docker volgens BROKER.md blijft mogelijk. |
| Bijdragen | Via GitHub: voorstellen (pull requests) die de beheerders van de repository beoordelen. Wat zij samenvoegen komt in de volgende versie voor iedereen. |
| Jouw rol (Rene) | Aanbieder zoals ieder ander, én beheerder van de repository. |
| Centraal | (1) De app in de releases, voor alle aanbieders. (2) De lijst van aanbieders: een bestand in de repository; een aanbieder voegt zich toe met een pull request. (3) De gratis-adressendienst. |
| Gratis adressen | Een centrale adressendienst beheert een gedeelde zone (bijv. `naam.eigencloud.nl`). Aanbieders op de lijst vragen met hun sleutel een naam aan; die verwijst door (NS/DS) naar de DNS van hun eigen Dienst. |
| Koppeling consument ↔ aanbieder | Uitnodigingslink of code van de aanbieder, of kiezen uit de lijst in de app. |
| Rollen binnen een aanbieder | Eigenaar (alles, ook medewerkers), Beheer (klanten, clouds, berichten), Support (inzien, hulpvragen), Financiën (betalingen, facturen, achterstanden). |
| Inloggen medewerkers | Code per mail, daarna verplicht vingerafdruk (toestelsleutel) of een authenticator-app. |
| Huisstijl | Naam, logo, accentkleur en contact van de aanbieder in de app, na koppeling. De app heet Eigen Cloud. |
| Geld | Volledig zelfstandig: eigen Mollie, eigen prijzen, facturen op naam van de aanbieder (zoals de Dienst nu al doet). |
| Privacy | Medewerkers zien alleen technische gegevens: status, gezondheid, opslaggebruik, versie, kosten. Nooit mail, agenda of foto's. |
| Routes voor de consument | Alle routes blijven: via een aanbieder (eerste keuze), zelf met één Scaleway-sleutel, of zelf per onderdeel. |
| Overstappen | Naar een andere aanbieder = verhuizen met de bestaande verhuisfunctie: nieuwe servers bij de nieuwe aanbieder, gegevens versleuteld overgezet, oude opgeruimd. Ook naar zelf beheren. |
| Volgorde | Alles in één keer. |

## Aanbieder: wat hij kan (in de app, per rol)

- Zijn Dienst opzetten, koppelen aan zijn accounts, bijwerken en bewaken.
- Klanten en abonnementen: zoeken, status, opschorten, hervatten, opzeggen, opruimen.
- Geld: betalingen, facturen, achterstanden, terugbetalen, omzet per maand.
- Servers en kosten: wat draait er per klant, gezondheid, opslaggebruik, versie, kosten bij Scaleway naast de prijs.
- Aanbod: bundels en prijzen, prijs per extra gebruiker, voorwaarden en privacy, huisstijl.
- Uitnodigingslinks en codes; zichzelf aanmelden voor de lijst (de app maakt het voorstel klaar).
- Hulpvragen beantwoorden; berichten en storingen aan eigen klanten; automatische meldingen bij ongezonde clouds.
- Medewerkers uitnodigen met een rol.

### Waar de aanbieder het vindt (gebouwd)

- **Ingang**: *Aanbieder worden* op het startscherm van de app en van de console, en bovenaan elk scherm van de console.
  Een eigen cloud is niet nodig (kluis alleen voor de Dienst). Daarna heet de ingang *<naam> beheren*.
- **Eén navigatie, Je dienst**: Overzicht, Bedrijf, Accounts en sleutels, Aanbod en prijzen, Huisstijl, Voorwaarden en
  privacy, Medewerkers, Klanten, Hulpvragen, Berichten, Adressendienst, Op de lijst, Server en back-ups, Kosten, Updates. Wat in de kluis staat
  (server, sleutels, plek, DNS) regelt de console; wat in de database van de Dienst staat, opent het beheer meteen op die
  pagina. Wijzigingen die nog naar de Dienst moeten, staan bovenaan.
- **DNS**: zonder cloud zet de console het adres van de Dienst zelf bij een DNS-aanbieder naar keuze.

## Consument: wat hij kan

- Alles wat er nu is: cloud gebruiken, opzetten, abonnement, facturen, bijwerken, opnieuw instellen.
- Een aanbieder kiezen uit de lijst of via een uitnodiging; daarna diens huisstijl en contact in de app.
- **Hulp vragen** in de app, met antwoord van de aanbieder (en een melding).
- **Berichten en storingen** van zijn aanbieder; automatisch een melding als zijn eigen cloud ongezond is.
- **Overstappen** naar een andere aanbieder of naar zelf beheren (verhuizen).
- **Gezin en extra gebruikers**: meer mensen in één cloud, elk met eigen mail, agenda en foto's. Aantal per bundel, extra tegen een prijs per gebruiker die de aanbieder bepaalt.

## Wat er technisch bij komt (schets)

- **Dienst** (src/broker): medewerkers met rollen en tweede inlogstap (toestelsleutel, TOTP); beheer-API met rechtencontrole; huisstijl; uitnodigingscodes; hulpvragen en berichten; prijs per extra gebruiker; technische status van clouds (ondertekend, zonder inhoud); verhuizen naar een andere Dienst.
- **Dienst opzetten vanuit de app**: zelfde aanpak als een cloud (server bij Scaleway, image van ghcr.io, rollende updates, back-up van de database naar eigen opslag).
- **Lijst van aanbieders**: `aanbieders.json` in de repository (naam, adres van de Dienst, land, contact, sleutel); de app leest hem van GitHub (met de lijst uit de app als reserve). De beheerders zetten `"standaard": true` op hooguit één regel (nu ESAPE, de Dienst van Rene): de eerste keuze in de app, zolang die Dienst antwoordt.
- **Gratis-adressendienst**: kleine centrale dienst (draait bij Rene, op de server van zijn Dienst, opgezet en beheerd vanuit de app) die namen in de gedeelde zone uitgeeft aan aanbieders op de lijst, met hun sleutel ondertekend. Diensten vinden hem via `adressen` op de standaardregel van de lijst.
- **App**: gedeelte *Aanbieder*; kiezen van een aanbieder; huisstijl; hulp, berichten, overstappen.
- **Cloud** (src/): meerdere gebruikers (nu is er één mailbox en één wachtwoord): eigen mailbox, agenda en foto's per gebruiker, beheerd door de eerste gebruiker; limiet uit de bundel. Dit is het grootste onderdeel.

## Nog te regelen (buiten de code)

- Een domein voor de gedeelde gratis adressen, bij deSEC, met een hogere zonelimiet (de mail daarvoor maakt de app:
  Je dienst → Adressendienst → Hogere zonelimiet aanvragen).
- Regels voor de lijst van aanbieders (bijv. KvK, contact, voorwaarden); aanmelden gaat vanuit de app (CONTRIBUTING.md).
- Juridisch per aanbieder: de Dienst host voorwaarden, privacyverklaring en verwerkersovereenkomst en maakt een voorbeeld
  uit de gegevens van de aanbieder; die moet het nog laten nakijken.
