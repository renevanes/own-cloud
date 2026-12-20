# De kern aanpassen (ook vanuit een andere app)

Er is één kern: die in Tools (`kern/`). Een kopie in een andere app wordt nooit zelf aangepast.

## Wie mag wat
- Een agent in Tools werkt aan de kern zoals aan de rest van Tools (stappenplan in `AGENTS.md`).
- Een agent in een andere app die iets in de kern nodig heeft: zie "Vanuit een andere app" hieronder. Zeg in het
  bericht aan Rene altijd expliciet dat je ook `renevanes/renes-tools` gaat aanpassen, vóórdat je dat doet.

## Voorwaarden voor elke wijziging in de kern
1. **Algemeen**: geen namen, packages of schermen van een app; wat een app anders wil, gaat via het contract
   (`AppGegevens`, `Kern.Omgeving`, `kernApp`/`kernHaak`). `tests/kern/controle.py` bewaakt dat.
2. **Achterwaarts verenigbaar** binnen dezelfde hoofdversie: een bestaande app blijft werken zonder aanpassing.
   Moet het contract breken: hoofdversie omhoog, en in `WIJZIGINGEN.md` precies wat elke app moet doen. Tot kern 2.0.0
   gebruikte alleen Tools de kern en mocht 1.x het contract nog veranderen; vanaf 2.0.0 is het contract vast.
3. **Niet zwakker**: de updatecontrole, handtekeningen, het slot, sleutels en privacyregels uit `AGENTS.md`
   ("Beveiliging") worden nooit zwakker, ook niet als één app dat makkelijker zou vinden.
4. **Getest**: een test in `kern/tests/jvm` (of `tests/ui` voor de interface), en alle tests van Tools blijven groen.
5. **Versie en log**: `kern/VERSION` en `Kern.VERSIE` omhoog (semver), een regel in `WIJZIGINGEN.md`.
6. **Review**: een onafhankelijke review met de beveiligingslijst, zoals bij elke wijziging in Tools.
7. **Klein of groot**: een fout of kleine uitbreiding meteen; een nieuw onderdeel of een nieuwe hoofdversie eerst een
   kort voorstel aan Rene (keuzekaarten).

## Vanuit een andere app
Werk in een branch van Tools (`claude/kern-<onderwerp>`), volg het stappenplan van Tools tot en met publiceren, en maak
daarna in je eigen app een nieuwe kopie (`OVERSTAPPEN.md`, "Een nieuwere kern"). Nooit in de kopie zelf.
