// taal: niet vertalen (dit bestand staat in de kopie thuis, in beide talen; er is dan geen server die kan vertalen)
/** LEESMIJ.txt in de kopie thuis: genoeg om je cloud terug te halen, ook als er van Eigen Cloud niets meer over is. */
export const IMAGE = "ghcr.io/renevanes/eigen-cloud:latest";
/** Het programma uit de kopie zelf (map programma, cluster/programma.ts); zo is er niemand anders bij nodig. */
export const LADEN = "tar -C /pad/naar/deze/map/programma -cf - oci-layout index.json manifest.json blobs | docker load";
export const OPDRACHT = "docker run --rm -it -p 3000:3000 -v /pad/naar/deze/map:/kopie:ro -v /pad/naar/lege/map:/data eigen-cloud:kopie node dist/zekerheid/terughalen.js";

export const LEESMIJ = `KOPIE THUIS VAN JE EIGEN CLOUD

Dit is een versleutelde kopie van je hele cloud: mail, agenda, contacten, foto's en bestanden.
Zonder je herstelsleutel (8 groepen van 8 tekens, op je herstelblad) kan niemand hem lezen, ook jij niet.
Bewaar die sleutel dus NIET alleen op dit apparaat.

Terughalen
1. Zorg voor een computer of NAS met Docker, en een lege map met genoeg ruimte.
2. Laad het programma in. Het staat in deze kopie, in de map programma:

   ${LADEN}

3. Draai deze opdracht, met jouw eigen mappen erin:

   ${OPDRACHT}

4. Typ je herstelsleutel. Daarna vraagt het programma van welke dag. Druk op Enter voor het nieuwste. Is er iets misgegaan,
   zoals een inbraak? Typ dan de dag waarop dat begon: je krijgt je cloud zoals hij vlak daarvoor was.
   Alles wordt gecontroleerd en uitgepakt in de lege map.
5. Open daarna http://het-adres-van-dit-apparaat:3000 en log in zoals je gewend bent.

Wat je dan ziet is een kopie om in te kijken en uit te halen wat je nodig hebt. Hij ontvangt en verstuurt geen mail.
Haal een keer per jaar op deze manier iets terug. Dan weet je zeker dat het werkt.

Zijn er bestanden in deze map beschadigd? Maakt je NAS momentopnamen (snapshots), kies dan in stap 3 deze map in een
momentopname van eerder. Laat de map hier staan zoals hij is.

Heeft je cloud nieuwe sleutels gekregen, bijvoorbeeld na een inbraak? Wat er daarvoor al stond gaat alleen open met je
oude herstelblad. Bewaar dat dus, en gebruik voor de nieuwe kopie een nieuwe map.

Is er geen map programma, of heeft je apparaat een ARM-processor (zoals een Raspberry Pi)? Sla stap 2 dan over en zet
in stap 3 ${IMAGE} op de plek van eigen-cloud:kopie. Dan komt het programma van internet.

Is Eigen Cloud er niet meer? Je hebt alles hier: het programma, en de code waar het uit gemaakt is in programma/code.
De bestanden zijn versleuteld met AES-256-GCM; de opzet staat in src/cluster/crypto.ts en src/cluster/backup.ts.

----------------------------------------------------------------------------------------------------

HOME COPY OF YOUR EIGEN CLOUD

This is an encrypted copy of your whole cloud. Nobody can read it without your recovery key (8 groups of
8 characters). To restore it, run the two commands above with your own folders: the first loads the program from this
copy, the second asks for your recovery key, and then for a day. Press Enter for the newest copy. If something went wrong,
such as a break-in, type the day it began, like 20-12-2026: you get your cloud as it was just before that.
Then open http://address-of-this-device:3000. You see a copy to look things up in; it does not send or receive mail.
On an ARM device, skip the first command and use ${IMAGE}.
If files in this folder are damaged and your NAS makes snapshots, use this folder from an earlier snapshot in the second
command. If your cloud got new keys, what was here before only opens with your old recovery sheet: keep it, and use a new
folder for the new copy.
`;
