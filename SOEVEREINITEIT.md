# Soevereiniteit van aanbieders

De app (Instellingen, *Beoordeling*) en de beheerconsole laten per aanbieder zien wie er macht heeft over je gegevens. Alles
staat in één bestand: `web/shared/soevereiniteit.js`. De cloud, de console en de Android-app laden datzelfde bestand. Soevereiniteit is één van de criteria waarop aanbieders beoordeeld worden; hoe de rest werkt staat in
AANBIEDERS-TOETSEN.md.

## Feiten en oordeel zijn gescheiden

- **Een feit** heeft een tekst, een peildatum en een bron. `zelf: true` betekent dat de aanbieder het zelf zegt. `via`
  betekent dat we het in een overzicht van een ander lazen. Weten we iets niet, dan staat dat er. Een keurmerk heeft ook een `stand`
  (ja, deels of nee): die telt mee voor het criterium beveiliging.
- **Het oordeel** vult niemand in. `klasse()` rekent het uit:

| Oordeel | Regel |
|---|---|
| Europees | eigenaar in Europa, en geen vestiging of datacenter buiten Europa gevonden (`buiten: []`) |
| Europees, let op | eigenaar in Europa, maar ook actief daarbuiten (`buiten: ["US"]`) of dat is niet bekend (`buiten: null`) |
| Deels Europees | Europees bedrijf, maar de beslissende eigenaar zit elders (bijvoorbeeld Mexico) |
| Buiten de EU | eigenaar of bedrijf valt onder een wet uit `WETTEN` (VS, China), of allebei zitten buiten Europa |

Europa is hier de EU, Noorwegen, IJsland, Liechtenstein en Zwitserland. Voor een hele cloud telt de zwakste schakel, zoals
in het kader van de Europese Commissie.

## Welke onafhankelijke maatstaven er zijn (stand 23-12-2026)

| Maatstaf | Wat het zegt | Bruikbaar? |
|---|---|---|
| Cloud Sovereignty Framework van de Europese Commissie (SEAL 0 tot 4, acht onderdelen) | echt over soevereiniteit | ja, maar alleen vier winnaars van één aanbesteding (17-04-2026) hebben een uitslag |
| SecNumCloud 3.2 (ANSSI, Frankrijk) | beveiliging en bescherming tegen recht van buiten de EU, per dienst | ja, per dienst |
| BSI C5, ISO 27001 | goede beveiliging; ook Amerikaanse aanbieders hebben het | zegt niets over eigenaar |
| EUCS (Europees keurmerk) | nog niet vastgesteld | nee |
| Cloud and AI Development Act | voorstel van 03-06-2026 met vier niveaus | nog niet |

## Bijwerken

1. Loop de bronnen na, pas tekst en `datum` aan en zet `NAGEKEKEN` op vandaag. Dit hoort bij de vaste rondes in
   AANBIEDERS-TOETSEN.md.
2. Een nieuwe aanbieder krijgt een blok met de id van zijn adapter. `test/soevereiniteit.test.ts` faalt zolang dat ontbreekt,
   of als hij een datacenter heeft in een land dat niet in het blok staat.
3. `AFHANKELIJK` is de lijst van wat elke Eigen Cloud nodig heeft, welke aanbieder je ook kiest. Komt er zo'n dienst bij of
   valt er een af, werk hem dan bij.
