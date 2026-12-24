# De app aanmelden bij Google

Google laat telefoons op termijn alleen nog apps installeren van makers die bekend zijn, ook buiten de Play Store. In vier
landen geldt dat sinds 30-09-2026 voor een aantal winkels. Vanaf januari 2027 komen er stap voor stap landen bij; een datum voor
Nederland is er nog niet. Een app die niet is aangemeld, kun je dan alleen nog installeren **en bijwerken** na een omweg met een dag
wachten. Uitgezocht op 24-12-2026.

## Wat nodig is

Een account voor **volledige verspreiding** in de Android Developer Console. Het gratis account is er voor hooguit 50 telefoons en
alleen voor nieuwe apps, dus dat past niet.

| | Als bedrijf | Als persoon |
|---|---|---|
| Kosten | $ 25, één keer | $ 25, één keer |
| Nodig | D-U-N-S-nummer (gratis, tot 28 dagen wachten), papieren van het bedrijf, een website die in Google Search Console van jou is, identiteitsbewijs | Identiteitsbewijs en bewijs van je adres |
| Wie zie je als maker | Het bedrijf | Je eigen naam |

**Advies: als bedrijf**, want dat verkoopt de app ook. Vraag het D-U-N-S-nummer als eerste aan; daar zit de wachttijd.

## De stappen

1. Maak het account op <https://developer.android.com/developer-verification> en doorloop de controle.
2. Kies **Packages**, en vul de naam van de app in: `nl.eigencloud.app`.
3. Vul de vingerafdruk van de eigen sleutel in (SHA-256):
   `79:D1:81:B2:BB:89:7F:6C:4F:45:71:9F:66:44:A7:EC:F2:31:1F:7B:50:AC:F0:C1:F7:E6:13:F2:A9:0C:C7:FF`
4. Vraagt Google om bewijs, dan krijg je een stukje tekst. Zet dat in `android/app/src/main/assets/adi-registration.properties`.
   Het is geen geheim. De CI bouwt en tekent de volgende versie; upload die APK bij Google.
5. Voeg daarna met **Add key** ook de oude testsleutel toe. Telefoons met Android 8 zien nog die handtekening:
   `71:2B:0B:1B:CA:63:F0:D9:DB:08:1A:8E:30:01:E1:FA:3B:C9:18:59:0A:79:59:96:66:D1:88:80:DF:2E:75:D3`
   Weigert Google dat, dan is dat geen ramp: het raakt alleen Android 8.

**Let op:** die testsleutel is openbaar. Iemand anders kan er dus een app met dezelfde naam mee tekenen. Google geeft een naam aan de
sleutel met de meeste installaties, en bij een kleine app aan wie zich het eerst aanmeldt. Wacht dus niet te lang.

Niet zeker: Google beschrijft niet hoe het omgaat met een sleutelwissel (`overstap.lineage`). Kijk daarom bij stap 4 of Google de
APK aan de eigen sleutel koppelt.

Bronnen: [veelgestelde vragen](https://developer.android.com/developer-verification/guides/faq),
[volledige verspreiding](https://developer.android.com/developer-verification/guides/full-distribution),
[aanmelden](https://developer.android.com/developer-verification/guides/android-developer-console),
[sleutel toevoegen](https://support.google.com/android-developer-console/answer/16641418).
