# Een beveiligingsfout melden

Heb je een fout gevonden waarmee iemand bij gegevens van een ander kan komen? Meld hem dan niet in een openbaar issue, maar
mail naar **support@esape.nl**. Schrijf erbij om welke versie het gaat, wat er kan gebeuren en hoe we het kunnen nadoen.

- Je krijgt binnen 2 werkdagen antwoord.
- Geef ons tijd om het op te lossen voordat je erover schrijft. We houden je op de hoogte.
- Probeer het alleen op je eigen cloud, en kijk niet in gegevens van anderen.

Hetzelfde adres staat op elke cloud en op de Dienst in `/.well-known/security.txt` (`src/meldadres.ts`; `test/meldadres.test.ts`
kijkt of ze gelijk zijn). Bij elke uitgave zit `softwarelijst.cdx.json`: alle onderdelen van anderen met hun versie en licentie, als CycloneDX.

Alleen de nieuwste versie krijgt herstel. De app, clouds en diensten werken zichzelf bij; clouds van klanten bij een aanbieder
krijgen een herstel voor een ernstige fout meteen (BROKER.md, "Rustige updates").

Is een lek gedicht en het herstel uit, dan staat op de [pagina Veiligheid](https://renevanes.github.io/own-cloud/veiligheid.html) wat het was, in welke
versies het zat en wat je moet doen. Wil je daar met je naam bij, zeg dat dan.

**Voor wie de software uitbrengt:** wordt een fout misbruikt, dan geldt sinds 11-09-2026 de Cyber Resilience Act: melden bij het NCSC binnen
24 uur, aanvullen binnen 72 uur, en een eindverslag. Leg het vast in het beheer van de Dienst, bij Datalekken (BROKER.md, "Datalekken"). Hoe de papieren voor
deze wet bij elke versie gemaakt worden staat in [cra/LEESMIJ.md](cra/LEESMIJ.md).

*English: please report security issues by email to support@esape.nl, not in a public issue.*
