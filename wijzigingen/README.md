# Wijzigingen die nog gepubliceerd moeten worden

Elk `.txt`-bestand hier beschrijft één wijziging in regels voor de gebruiker (Nederlands, zonder technische termen).
Maak ze met `scripts/wijziging.sh "regel" ...`. Hoort een zin bij een scherm, zet er dan het scherm bij:
`scripts/wijziging.sh "Bij Profiel zie je wat je zelf anders koos." --plek "#instellingen/profiel"`.
De zin blijft gewone taal. Zonder plek blijft de zin gewoon staan. Bij publiceren (`scripts/publish.sh`) of bij het samenvoegen van een
pull request (CI) worden alle bestanden hier samen de volgende versie in `changelog.json`, en verdwijnen ze. Oude versies zonder plek blijven leesbaar.
Regels die al bij een eerdere versie staan, tellen niet mee: een voorstel dat bovenop een ander voorstel is gemaakt, kan de
bestanden van dat andere nog eens meebrengen.

Pas `VERSION` en `changelog.json` nooit zelf aan: zo kunnen meerdere agents en mensen tegelijk werken zonder botsingen.
Zie [AGENTS.md](../AGENTS.md).
