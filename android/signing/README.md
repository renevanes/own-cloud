# Handtekening van de app

Android werkt een app alleen bij als de nieuwe versie van dezelfde maker komt. Dat bewijst de handtekening.

## Testsleutel en eigen sleutel

- Tot de overstap tekent de CI met de **openbare testsleutel** in [test/](test/). Iedereen kan daarmee een APK tekenen die
  Android als "dezelfde maker" ziet. Installeer Eigen Cloud daarom alleen via de app zelf of uit de releases van
  renevanes/own-cloud.
- Na de overstap tekent de CI met de **eigen sleutel** van Rene (secret `ANDROID_SLEUTEL`). De testsleutel is dan waardeloos.

Of de overstap gedaan is, staat in de repository: bestaat [eigen/](eigen/) met `certificaat.pem` en `overstap.lineage`, dan
is hij gedaan. Beide bestanden zijn openbaar en bevatten geen geheim.

Aanmelden bij Google (nodig vóór maart 2027): [GOOGLE.md](GOOGLE.md).

## De app blijft staan

De testsleutel wijst de eigen sleutel aan als opvolger (sleutelwissel van APK Signature Scheme v3, vanaf Android 9). Een
telefoon met de oude app werkt dus gewoon bij: niets verwijderen, gegevens blijven staan. Daarna:

- weigert de telefoon elke APK met alleen de testsleutel (de testsleutel krijgt geen recht om terug te gaan);
- hoort `overstap.lineage` bij **elke** volgende versie, ook jaren later, want er kan altijd nog een telefoon met een oude
  versie zijn. Haal `eigen/` dus nooit weg. Zonder secret stopt de CI, want terug naar de testsleutel kan niet.

Uitzonderingen: Android 8 kent geen opvolging en blijft de testhandtekening zien. En de updater in versie 1.59 en ouder
herkent een opvolger nog niet; die telefoon opent de nieuwe APK één keer zelf (over de oude heen, zonder te verwijderen).

`proef/proef.sh` speelt dit na op nagebootste telefoons; de workflow "Handtekening van de app" draait het bij elk voorstel dat
de ondertekening raakt.

## De overstap doen (één keer)

1. Breng eerst een versie uit met de updater die een opvolger herkent, en wacht tot de telefoons die hebben.
2. Rene opent [sleutel-maken.html](sleutel-maken.html) in zijn browser. De sleutel ontstaat daar en gaat nergens heen. Hij
   bewaart hem in zijn wachtwoordkluis en plakt hem in GitHub als secret `ANDROID_SLEUTEL`
   in de omgeving `ondertekenen` (zie hieronder).
3. Start de workflow "Handtekening van de app" met de hand. Die toont `certificaat.pem` en `overstap.lineage` (base64).
4. Leg beide vast in `android/signing/eigen/`. De eerstvolgende versie draagt de eigen handtekening.

## De omgeving `ondertekenen`

Elke taak die ondertekent draait in de GitHub-omgeving `ondertekenen`. Zet het secret daar neer en niet bij de gewone secrets: dan krijgt alleen code die op `main`
staat de sleutel te zien, en een taak op een andere tak nooit (`test/geheimengithub.test.ts` bewaakt dat elke taak met een sleutel in zo'n omgeving zit).

1. *Settings → Environments → ondertekenen* (ontbreekt hij, maak hem dan met *New environment*). Kies bij *Deployment branches and tags* voor *Selected branches and
   tags* en voeg alleen `main` toe. *Required reviewers* blijft uit: anders wacht elke versie op je.
2. *Add environment secret*, naam `ANDROID_SLEUTEL`, en plak de sleutel uit je wachtwoordkluis.
3. Kijk of de volgende versie gewoon uitkomt. Haal daarna `ANDROID_SLEUTEL` weg bij *Settings → Secrets and variables → Actions*. Heb je hem niet in je wachtwoordkluis,
   laat hem daar dan staan: GitHub laat hem nooit meer zien.

## De sleutel bewaren

- GitHub laat een secret nooit meer zien. De kopie in de wachtwoordkluis is de enige reserve. Is de sleutel echt weg, dan moet
  iedereen de app één keer verwijderen en opnieuw installeren.
- De sleutel hoort nooit in de repository, een log, een gesprek of een projectmap. Ook niet versleuteld.
- Is hij uitgelekt: maak een nieuwe en breid de opvolging uit met `apksigner rotate --in eigen/overstap.lineage`.

## Dezelfde sleutel voor de servers en het computerprogramma

Met deze sleutel ondertekent de CI ook elke serverversie (TRUST.md, "Is een versie echt?"), het programma op je computer (`computer/pak`) en de lijst met stijlen (`stijlen/`). Een andere
sleutel betekent voor de servers:

1. Zet het nieuwe secret `ANDROID_SLEUTEL` en het nieuwe `eigen/certificaat.pem` erin, en zet de openbare helft bovenaan in `SLEUTELS` in
   `src/cluster/uitgave.ts` (`node -e 'console.log(new (require("crypto").X509Certificate)(fs.readFileSync("android/signing/eigen/certificaat.pem")).publicKey.export({format:"jwk"}))'`).
   Laat de oude staan, behalve als die is uitgelekt.
2. Doe dat in één voorstel. Servers kennen de nieuwe sleutel dan nog niet, maar nemen deze ene versie aan op de verklaring van GitHub. Daarna kennen
   ze hem. Het computerprogramma heeft die tweede weg niet: dat moet iemand dan één keer opnieuw installeren.
   Een cloud die de nieuwe sleutel nog niet kent, houdt tot die versie de stijlen die hij heeft.
3. Bij het uitgeven staat er één keer een waarschuwing dat de vorige versie onze handtekening niet herkent. Dat hoort zo; daarna is hij weg.

De sleutel van vóór versie 1.17 is ooit openbaar geworden en die van 1.17 is nooit gebruikt. Gebruik geen van beide.
