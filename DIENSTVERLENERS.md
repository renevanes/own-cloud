# Eigen Cloud als eigen dienst aanbieden: plan

Voor wie Eigen Cloud aan anderen levert: Rene zelf, een andere aanbieder, of een IT-bedrijf dat voor zijn klanten zorgt. Dit is
de uitwerking van fase 5 uit het plan voor alle doelgroepen. Hoe de Dienst zelf werkt, staat in BROKER.md; de rollen in ROLLEN.md.

## Wat vaststaat

- Meekijken bij een klant kan alleen na toestemming: de klant zet het zelf aan, het stopt vanzelf, en alles staat in een logboek dat
  de klant kan lezen (Rene, 25-12-2026).
- Bestellen door klanten en mail naar buiten blijven dicht tot Rene daar apart ja op zegt.
- De Dienst ziet van een cloud alleen techniek: versie, gezondheid, opslag, aantal gebruikers en servers.

## De delen

1. **Werkplek** (`src/broker/werkplek`, `web-dienst/clouds.js`, `web-dienst/hulp.js`): alle clouds op één scherm met waarom ze aandacht
   vragen, kans op vertrek, marge en groei; klantgroepen, ook voor berichten; notities bij een klant; hulpvragen verdelen, voorrang,
   notities voor collega's, vaste antwoorden, cijfers en het oordeel van de klant; een openbare storingspagina.
2. **Wederverkopers** (`src/broker/wederverkoop`, `web-dienst/wederverkopers.js`, `web-dienst/eigen.js`): eigen klanten, eigen naam en contact, eigen medewerkers die alleen die klanten zien, en een overzicht van hun
   aandeel per maand. De Dienst betaalt niets vanzelf uit.
3. **Meekijken met toestemming** (`src/meekijken`, `web/features/meekijken.js`; bewijs van de Dienst: `src/broker/meekijken.ts`): in de cloud
   zelf, dus ook te gebruiken zonder aanbieder. De klant kiest onderdelen en duur en geeft een code door die één keer werkt. De helper opent
   `/d/meekijken` en ziet eigen pagina's die alleen lezen. De klant krijgt een melding, ziet elke stap terug en kan meteen stoppen. Opent een
   medewerker de pagina vanuit de Dienst, dan bevestigt de Dienst wie hij is; het bewijs geeft zelf geen toegang.
4. **Regels en pakketten** (`src/broker/regels`, `web-dienst/regels.js`; in de cloud `src/beleid/dienst.ts`): per instelling vrij laten, vooraf
   invullen of vastzetten, voor alle klanten of voor één klantgroep, en per bundel welke onderdelen erbij horen. De clouds vertellen zelf welke
   instellingen en onderdelen ze kennen; een nieuwe `registreerInstelling` of `registreerOnderdeel` staat dus vanzelf in het beheer.
5. **Prijs, klussen en collectief** (`src/broker/prijs`, `src/broker/samen`): waar het geld heen gaat, hooguit één herziening per jaar, los werk
   met een prijs vooraf, en klanten die meestemmen over wat er gebouwd wordt.
6. **Alleen hulp** (`src/broker/apart`): de klant houdt zijn servers op eigen naam, de aanbieder krijgt een vast bedrag voor hulp.

## Aannames

- Alleen hulp kost 7,50 per maand met btw. De aanbieder kan dat wijzigen; wie het al heeft, houdt zijn prijs.
- Een cloud zit in hooguit één klantgroep, zodat er later één stel regels geldt.
- "Kan vertrekken" is een signaal, geen voorspelling: betalingen die vaker mislukken, een cloud die stil is of vaak een probleem heeft,
  een vraag die te lang wacht, een slecht oordeel, of een cloud die na een maand nog leeg is.
- "Loopt achter": drie weken dezelfde versie terwijl een andere klant een nieuwere heeft.
- De storingspagina staat uit tot je hem aanzet, en toont alleen berichten die je zelf voor alle klanten openbaar plaatst. Een datalek of een
  automatisch bericht komt er nooit op.
- Notities bij een klant zijn voor medewerkers, maar de klant mag ze opvragen (AVG).
- De klant van een wederverkoper sluit zijn abonnement bij de Dienst, met de prijzen en voorwaarden van de Dienst. De wederverkoper krijgt een
  percentage; standaard staat er 25%, over de vergoeding van de aanbieder. Eigen prijzen per wederverkoper kunnen later.
- Een klant hoort bij hooguit één wederverkoper. Gaat hij over, dan telt een betaling voor wie hem had op het moment van betalen.
- Meekijken duurt 1 uur, 4 uur of 1 dag, vanaf het maken van de code. Er loopt er één tegelijk. Het logboek ervan blijft een jaar staan.
- Een helper ziet nooit inhoud: van mail de afzender, het onderwerp en de datum, van een afspraak de titel en de tijd, van bestanden de naam, van
  foto's alleen aantallen. De kluis, wachtwoorden en sleutels zijn er nooit bij. Techniek staat vooraf aan, de rest kiest de klant zelf.
- Een helper wijzigt niets. Hij kan een tip in tekst sturen; de klant doet het zelf.
- De eigenaar van een cloud ziet bij Wie heeft toegang wie er meekijkt en kan het stoppen. Met de instelling `meekijken` kan een laag het verbieden.
- Een regel voor een klantgroep gaat voor de regel voor alle klanten. Een wederverkoper stelt geen regels in.
- Haalt een aanbieder een onderdeel uit een bundel, dan geldt dat ook voor bestaande klanten. Er gaat niets weg, en het beheer waarschuwt ervoor.
- Neemt een cloud afscheid van zijn aanbieder, dan vervallen de regels vanzelf.
