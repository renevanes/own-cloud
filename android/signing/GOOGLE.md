# De app aanmelden bij Google

Google laat telefoons stap voor stap alleen nog apps installeren **en bijwerken** van makers die bekend zijn, ook buiten de Play Store.
Onze app werkt zichzelf bij, dus zonder aanmelding stopt dat. Nagekeken bij Google op 29-12-2026.

| Wanneer | Wat |
|---|---|
| Sinds 30-09-2026 | Brazilië, Indonesië, Singapore en Thailand, voor winkels die meedoen |
| Vanaf januari 2027 | Wereldwijd, eerst zeven winkels (Google Play, Galaxy Store, Honor, Oppo, Xiaomi, Transsion, Vivo) |
| Vóór maart 2027 | Ook de andere winkels. Daarna alle manieren van installeren, in alle landen, verspreid over een paar maanden |

Een datum voor Nederland noemt Google niet. **Reken op maart 2027.** Het geldt voor telefoons met Android 8 en hoger waar Google op staat.

## Wat de app zelf doet

Houdt een telefoon een nieuwe versie tegen, dan merkt de app dat (`Weigering.java`). Hij blijft werken, probeert het één keer per dag opnieuw
en zegt in gewone taal wat je kunt doen (`web/shared/updateweigering.js`). Is de aanmelding rond, dan gaat bijwerken vanzelf weer goed.
`test/toestel/weigering.ts` speelt beide na op een nagebootste telefoon.

Zonder aanmelding kan het alleen met een omweg: Opties voor ontwikkelaars aanzetten, daar "Apps van niet-geverifieerde ontwikkelaars toestaan"
kiezen, opnieuw opstarten, een dag wachten en dan "Toch installeren". Dat vraag je niet aan klanten.

## Wat nodig is

Een account voor **volledige verspreiding** in de Android Developer Console, eenmalig $ 25. Het gratis account is voor hooguit 50 telefoons.

| Als bedrijf (ons advies, want dat verkoopt de app ook) | Als persoon |
|---|---|
| D-U-N-S-nummer (gratis, tot 30 dagen wachten) | Niet nodig |
| Uittreksel van de Kamer van Koophandel of btw-bewijs, met precies de naam die bij het D-U-N-S-nummer staat | Bewijs van je adres |
| Identiteitsbewijs van iemand die het bedrijf mag vertegenwoordigen | Identiteitsbewijs |
| Website die in Google Search Console van jou is, met hetzelfde Google-account | Niet nodig |
| Mailadres en telefoonnummer (Google stuurt een code) | Zelfde |

Bij een bedrijf ziet iedereen het bedrijf als maker, bij een persoon je eigen naam. Is het D-U-N-S-nummer er begin februari nog niet, dan is
aanmelden als persoon de uitweg.

## De stappen

Wie het account maakt, doet stap 1, 2, 3 en 5 zelf. Stap 4 is van ons.

1. Maak het account op <https://developer.android.com/developer-verification> en wacht op de goedkeuring.
2. Kies **Packages** en vul de naam van de app in: `nl.eigencloud.app`.
3. Kies of vul de vingerafdruk van de eigen sleutel in (SHA-256):
   `79:D1:81:B2:BB:89:7F:6C:4F:45:71:9F:66:44:A7:EC:F2:31:1F:7B:50:AC:F0:C1:F7:E6:13:F2:A9:0C:C7:FF`
   Google laat dan een stukje tekst zien. Dat is geen geheim.
4. **Het bewijs.** Start de workflow "Handtekening van de app" met dat stukje tekst. Die zet het in de laatste uitgave
   (`assets/adi-registration.properties`), tekent hem met alleen de eigen sleutel (`scripts/app-aanmelden.sh`) en geeft
   `Eigen-Cloud-bewijs-voor-Google.apk` onderaan de pagina van die run (30 dagen te downloaden, met een GitHub-account). Met `gh`:
   `gh api -X POST repos/renevanes/own-cloud/actions/workflows/app-overstap.yml/dispatches -f ref=main -f 'inputs[stukje]=…'`
5. Kies **Upload APK** en geef dat bestand. Google mailt zodra de app op Registered staat.
6. Kijk daarna op een echte telefoon of een nieuwe versie er vanzelf op komt.

## De testsleutel niet aanmelden

Google vraagt misschien om ook de oude sleutel toe te voegen (`71:2B:0B:1B:…:75:D3`). **Doe dat niet.** Die sleutel is openbaar (`test/`): iedereen kan er
een app mee tekenen die `nl.eigencloud.app` heet, en die zou Google dan voor die van ons houden. Het raakt alleen telefoons met Android 8,
want die zien nog de oude handtekening. Daar werkt de app door, maar bijwerken gaat met de omweg.

Wacht niet te lang: heeft geen enkele sleutel 50 installaties, dan krijgt de eerste die zich meldt de naam. Is een ander ons voor, dan moeten wij
uitleggen waarom de naam van ons is, en kijkt Google dat na.

Niet zeker: Google schrijft niets over een app die van sleutel wisselde (`overstap.lineage`). Daarom draagt het bewijs alleen de eigen sleutel. Of
de controle op een telefoon bij een gewone uitgave ook de nieuwe sleutel neemt, blijkt pas bij stap 6.

## Bronnen

[uitleg](https://developer.android.com/developer-verification/guides),
[veelgestelde vragen](https://developer.android.com/developer-verification/guides/faq),
[volledige verspreiding](https://developer.android.com/developer-verification/guides/full-distribution),
[aanmelden](https://developer.android.com/developer-verification/guides/android-developer-console),
[sleutels](https://support.google.com/android-developer-console/answer/16641418),
[de omweg op de telefoon](https://support.google.com/android/answer/17588095).
