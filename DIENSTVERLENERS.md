# Eigen Cloud als eigen dienst aanbieden: plan

Voor wie Eigen Cloud aan anderen levert: Rene zelf, een andere aanbieder, of een IT-bedrijf dat voor zijn klanten zorgt. Dit is
de uitwerking van fase 5 uit het plan voor alle doelgroepen. Hoe de Dienst zelf werkt, staat in BROKER.md; de rollen in ROLLEN.md.

## Wat vaststaat

- Meekijken bij een klant kan alleen na toestemming: de klant zet het zelf aan, het stopt vanzelf, en alles staat in een logboek dat
  de klant kan lezen (Rene, 25-12-2026).
- Bestellen door klanten en mail naar buiten blijven dicht tot Rene daar apart ja op zegt.
- De Dienst ziet van een cloud alleen techniek: versie, gezondheid, opslag, aantal gebruikers en servers.

## De vier delen

1. **Werkplek** (`src/broker/werkplek`, `web-dienst/clouds.js`, `web-dienst/hulp.js`): alle clouds op één scherm met waarom ze aandacht
   vragen, kans op vertrek, marge en groei; klantgroepen, ook voor berichten; notities bij een klant; hulpvragen verdelen, voorrang,
   notities voor collega's, vaste antwoorden, cijfers en het oordeel van de klant; een openbare storingspagina.
2. **Wederverkopers** (`src/broker/wederverkoop`, `web-dienst/wederverkopers.js`, `web-dienst/eigen.js`): eigen klanten, eigen naam en contact, eigen medewerkers die alleen die klanten zien, en een overzicht van hun
   aandeel per maand. De Dienst betaalt niets vanzelf uit.
3. **Meekijken met toestemming**: in de cloud zelf, dus ook te gebruiken zonder aanbieder.
4. **Regels en pakketten**: per klantgroep regels, en per bundel welke onderdelen erbij horen.

## Aannames

- Een cloud zit in hooguit één klantgroep, zodat er later één stel regels geldt.
- "Kan vertrekken" is een signaal, geen voorspelling: betalingen die vaker mislukken, een cloud die stil is of vaak een probleem heeft,
  een vraag die te lang wacht, een slecht oordeel, of een cloud die na een maand nog leeg is.
- "Loopt achter": drie weken dezelfde versie terwijl een andere klant een nieuwere heeft.
- De storingspagina staat uit tot je hem aanzet, en toont alleen berichten die je zelf voor alle klanten openbaar plaatst. Een datalek of een
  automatisch bericht komt er nooit op.
- Notities bij een klant zijn voor medewerkers, maar de klant mag ze opvragen (AVG).
- De klant van een wederverkoper sluit zijn abonnement bij de Dienst, met de prijzen en voorwaarden van de Dienst. De wederverkoper krijgt een
  percentage; standaard staat er 10%. Eigen prijzen per wederverkoper kunnen later.
- Een klant hoort bij hooguit één wederverkoper. Gaat hij over, dan telt een betaling voor wie hem had op het moment van betalen.
