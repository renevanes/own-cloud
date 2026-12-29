# Een nieuwe tabel of index

Eén bestand per migratie, zodat twee mensen die tegelijk iets toevoegen niet op dezelfde regel of hetzelfde nummer botsen.

1. Maak `src/migraties/<nummer>-<onderwerp>.ts`. Het nummer is het tijdstip in UTC: `date -u +%Y%m%d%H%M`, twaalf cijfers. Het
   onderwerp is kleine letters, cijfers en streepjes.
2. Inhoud:

   ```ts
   export default { name: "Widgets", sql: `
     CREATE TABLE IF NOT EXISTS widgets (id TEXT PRIMARY KEY, user_id INTEGER NOT NULL);
   ` };
   ```

Hij draait vanzelf, één keer per server, na de oude genummerde migraties in `src/migrations.ts`. Die lijst
groeit niet meer.

- Gebruik altijd `IF NOT EXISTS`: servers met verschillende versies draaien naast elkaar.
- Alleen iets toevoegen: geen tabel of kolom weghalen, hernoemen of omzetten. Een cloud kan terug naar een eerdere versie, en die
  werkt dan met jouw tabellen (`test/vorige.test.ts` let hierop).
- Bewaar geen kale bytes (een `Buffer`), ook niet in een kolom van het soort `BLOB`: een wijziging reist als JSON naar de andere servers, en
  op een cloud met een reserve mislukt dat. Schrijf met `alsTekst` en lees met `alsBytes` (`src/bytes.ts`). De tests weigeren kale bytes.
- Reken niet op de volgorde ten opzichte van een migratie die iemand anders tegelijk maakt; die kan later uitkomen met een
  eerder nummer, en draait dan alsnog.
- Hernoem of wijzig een uitgekomen migratie nooit; maak een nieuwe.
