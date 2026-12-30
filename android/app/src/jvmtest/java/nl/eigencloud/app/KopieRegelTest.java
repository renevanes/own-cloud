package nl.eigencloud.app;

public final class KopieRegelTest {
    static final long UUR = 3_600_000L, DAG = 24 * UUR, NU = 1_798_000_000_000L;

    static void beurt(boolean moet, int uur, long geleden, boolean week, String wat) {
        if (KopieRegel.beurt(NU, uur, NU - geleden, week) != moet) throw new AssertionError(wat);
    }

    static void klopt(boolean ja, String wat) { if (!ja) throw new AssertionError(wat); }

    public static void main(String[] args) {
        if (!KopieRegel.beurt(NU, 14, 0, false)) throw new AssertionError("de eerste keer meteen, ook overdag");
        if (!KopieRegel.beurt(NU, 14, NU + DAG, false)) throw new AssertionError("de klok is teruggezet: dan telt het vorige tijdstip niet");
        beurt(false, 2, 3 * UUR, false, "vannacht al gedaan");
        beurt(true, 2, 23 * UUR, false, "de volgende nacht weer");
        beurt(true, 23, 20 * UUR, false, "ook vroeg in de nacht");
        beurt(false, 14, 30 * UUR, false, "overdag wacht hij op de nacht");
        beurt(true, 14, 2 * DAG, false, "een nacht gemist: dan ook overdag");
        beurt(false, 2, 5 * DAG, true, "elke week is niet elke nacht");
        beurt(true, 2, 7 * DAG - 5 * UUR, true, "na een week weer");
        beurt(false, 14, 7 * DAG, true, "ook dan liefst 's nachts");
        beurt(true, 14, 8 * DAG, true, "en anders een dag later overdag");

        // Alleen als er iets weggaat, vraagt de app het eerst.
        klopt(!KopieRegel.minder("bijlagen,bestanden", "bijlagen,bestanden,fotos", 0, 500), "er komt iets bij");
        klopt(KopieRegel.minder("bijlagen,bestanden", "bijlagen", 0, 500), "een deel minder");
        klopt(!KopieRegel.minder("klein", "fotos", 0, 500), "bij de grote foto's horen de kleine");
        klopt(KopieRegel.minder("mail", "mail", 400, 500) && !KopieRegel.minder("mail", "mail", 600, 500), "minder ruimte dan hij nu neemt");
        klopt(!KopieRegel.minder("", "mail", 0, 0), "de eerste keer");

        // Een kopie die apart staat blijft dertig dagen.
        String naam = KopieRegel.naam(NU, 2);
        klopt(KopieRegel.tot(naam) == NU + 30 * DAG, "dertig dagen");
        klopt(!KopieRegel.voorbij(naam, NU + 29 * DAG) && KopieRegel.voorbij(naam, NU + 30 * DAG), "en dan weg");
        klopt(KopieRegel.apart(null).isEmpty(), "geen map");
        java.io.File map = new java.io.File(System.getProperty("java.io.tmpdir"), "kopieregel-" + System.nanoTime());
        for (String n : new String[] {naam, KopieRegel.naam(NU + DAG, 0), "kopie", "kopie-c2", "kopie.weg-12ab", "kopie-bewaard-x"}) klopt(new java.io.File(map, n).mkdirs(), n);
        java.util.List<java.io.File> l = KopieRegel.apart(map.listFiles());
        klopt(l.size() == 2 && l.get(1).getName().equals(naam), "alleen wat apart staat, de nieuwste eerst");
        nl.eigencloud.core.kopie.KopieRonde.weg(map);
    }
}
