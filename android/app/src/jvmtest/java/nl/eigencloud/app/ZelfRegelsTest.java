package nl.eigencloud.app;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

public final class ZelfRegelsTest {
    private static final long MIN = 60_000L, UUR = 60 * MIN, NU = 1_800_000_000_000L;

    static void is(Map<String, Object> d, String wil) {
        String s = d.get("stand") + "/" + d.get("code") + (d.containsKey("n") ? " " + d.get("n") : "");
        if (!s.startsWith(wil)) throw new AssertionError("wil: " + wil + ", is: " + s);
    }

    static List<Long> rondes(long... geleden) { List<Long> l = new ArrayList<>(); for (long g : geleden) l.add(NU - g); return l; }

    static List<ZelfRegels.Foto> fotos(int n) { List<ZelfRegels.Foto> l = new ArrayList<>(); for (int i = 0; i < n; i++) l.add(new ZelfRegels.Foto(1000 - i, 1000 - i)); return l; }

    public static void main(String[] args) {
        // Een gat van acht uur is langer dan Android zelf ooit wacht.
        is(ZelfRegels.achtergrond(rondes(20 * UUR, 12 * UUR, 7 * UUR, 30 * MIN, 12 * MIN), NU, NU - 21 * UUR, false), "let/lang {uur=8, min=12}");
        is(ZelfRegels.achtergrond(rondes(12 * UUR, 7 * UUR, 30 * MIN, 12 * MIN), NU, NU - 13 * UUR, false), "goed/ok {min=12, gat=390}");
        is(ZelfRegels.achtergrond(rondes(), NU, NU - UUR, false), "later/nieuw");
        is(ZelfRegels.achtergrond(rondes(), NU, NU - 5 * UUR, false), "mis/stil {uur=5}");
        is(ZelfRegels.achtergrond(rondes(30 * UUR), NU, NU - 90 * UUR, false), "mis/stil {uur=24}");
        is(ZelfRegels.achtergrond(rondes(30 * UUR), NU, NU - UUR, false), "later/nieuw"); // de telefoon stond uit: dat is geen fout van Android
        is(ZelfRegels.achtergrond(rondes(5 * MIN), NU, NU - 90 * UUR, true), "mis/beperkt");
        String s = "";
        for (int i = 0; i < 300; i++) s = ZelfRegels.erbij(s, i);
        List<Long> l = ZelfRegels.tijden(s);
        if (l.size() != 120 || l.get(119) != 299 || !ZelfRegels.tijden("x,,5").equals(Arrays.asList(5L)) || !ZelfRegels.tijden(null).isEmpty()) throw new AssertionError("rondes onthouden");

        is(ZelfRegels.fotos(fotos(3), Arrays.asList("er", "wacht", "prullenbak"), 1, 4), "goed/ok {n=3, er=2, wacht=1, weg=1, bewerkt=0, mis=0, nog=4}");
        is(ZelfRegels.fotos(fotos(3), Arrays.asList("er", "nee", "er"), 1, 0), "mis/ontbreekt {n=3, er=2, wacht=0, weg=0, bewerkt=0, mis=1");
        // Sinds wanneer weten we niet: wat ouder is dan de oudste die er staat, telt niet. Wat ertussen mist wel.
        is(ZelfRegels.fotos(fotos(4), Arrays.asList("er", "er", "nee", "nee"), 0, 0), "goed/ok {n=2");
        is(ZelfRegels.fotos(fotos(4), Arrays.asList("er", "nee", "er", "nee"), 0, 0), "mis/ontbreekt {n=3");
        is(ZelfRegels.fotos(fotos(4), Arrays.asList("er", "er", "nee", "nee"), 1, 0), "mis/ontbreekt {n=4");
        is(ZelfRegels.fotos(fotos(4), Arrays.asList("er", "er", "nee", "nee"), 999, 0), "goed/ok {n=2");
        is(ZelfRegels.fotos(fotos(2), Arrays.asList("nee", "nee"), 0, 0), "mis/geen {n=2}");
        is(ZelfRegels.fotos(fotos(2), Arrays.asList("nee", "nee"), 5000, 3), "later/leeg {nog=3}"); // van voor "alleen nieuwe foto's"
        is(ZelfRegels.fotos(fotos(0), new ArrayList<>(), 0, 0), "later/leeg");
        is(ZelfRegels.fotos(Arrays.asList(new ZelfRegels.Foto(1000, 9000), new ZelfRegels.Foto(900, 900)), Arrays.asList("nee", "er"), 1, 0), "let/bewerkt {n=2, er=1, wacht=0, weg=0, bewerkt=1, mis=0");

        Map<String, String> a = new HashMap<>(), b = new HashMap<>();
        a.put("1", "x"); a.put("2", "y"); b.put("1", "x"); b.put("2", "y");
        is(ZelfRegels.gelijk("agenda", a, b, 0, false), "goed/ok {n=2}");
        is(ZelfRegels.gelijk("agenda", a, b, 2, true), "let/wacht {n=2, wacht=2}");
        b.put("2", "z"); b.put("3", "q");
        is(ZelfRegels.gelijk("agenda", a, b, 0, true), "mis/verschil {n=2, mis=2}");
        is(ZelfRegels.gelijk("agenda", a, b, 0, false), "later/bezig");
        is(ZelfRegels.gelijk("agenda", new HashMap<>(), new HashMap<>(), 0, true), "goed/ok {n=0}");
    }
}
