// taal: niet vertalen (dit bestand staat in de kopie thuis, in beide talen; er is dan geen server die kan vertalen)
/** LEESMIJ.txt in de kopie thuis: genoeg om je cloud terug te halen, ook als er van Eigen Cloud niets meer over is. */
export const IMAGE = "ghcr.io/renevanes/eigen-cloud:latest";
export const OPDRACHT = `docker run --rm -it -p 3000:3000 -v /pad/naar/deze/map:/kopie:ro -v /pad/naar/lege/map:/data ${IMAGE} node dist/zekerheid/terughalen.js`;

export const LEESMIJ = `KOPIE THUIS VAN JE EIGEN CLOUD

Dit is een versleutelde kopie van je hele cloud: mail, agenda, contacten, foto's en bestanden.
Zonder je herstelsleutel (8 groepen van 8 tekens, op je herstelblad) kan niemand hem lezen, ook jij niet.
Bewaar die sleutel dus NIET alleen op dit apparaat.

Terughalen
1. Zorg voor een computer of NAS met Docker, en een lege map met genoeg ruimte.
2. Draai deze opdracht, met jouw eigen mappen erin:

   ${OPDRACHT}

3. Typ je herstelsleutel. Alles wordt gecontroleerd en uitgepakt in de lege map.
4. Open daarna http://het-adres-van-dit-apparaat:3000 en log in zoals je gewend bent.

Wat je dan ziet is een kopie om in te kijken en uit te halen wat je nodig hebt. Hij ontvangt en verstuurt geen mail.
Haal een keer per jaar op deze manier iets terug. Dan weet je zeker dat het werkt.

Is Eigen Cloud er niet meer? De bestanden zijn versleuteld met AES-256-GCM; de opzet staat in
src/cluster/crypto.ts en src/cluster/backup.ts van https://github.com/renevanes/own-cloud.
Bewaar voor de zekerheid ook het programma zelf: docker save ${IMAGE} -o eigen-cloud.tar

----------------------------------------------------------------------------------------------------

HOME COPY OF YOUR EIGEN CLOUD

This is an encrypted copy of your whole cloud. Nobody can read it without your recovery key (8 groups of
8 characters). To restore it, run the command above with your own folders, type your recovery key, and open
http://address-of-this-device:3000. You then see a copy to look things up in; it does not send or receive mail.
`;
