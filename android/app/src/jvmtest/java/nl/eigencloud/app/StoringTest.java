package nl.eigencloud.app;

public final class StoringTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    public static void main(String[] args) {
        long m = 60_000L, t = 1_000_000_000L;
        long s = Storing.sinds(0, 0, t);
        check(s == t, "eerste keer mis: vanaf nu");
        check(!Storing.melden(s, t, false), "nog niet meteen melden");
        s = Storing.sinds(s, t, t + 15 * m);
        check(s == t && !Storing.melden(s, t + 15 * m, false), "een kwartier kan een update zijn");
        s = Storing.sinds(s, t + 15 * m, t + 30 * m);
        check(Storing.melden(s, t + 30 * m, false), "na een half uur wel");
        check(!Storing.melden(s, t + 45 * m, true), "maar één keer");
        check(Storing.sinds(s, t + 30 * m, t + 300 * m) == t + 300 * m, "na uren zonder poging opnieuw tellen");
        check(Storing.sinds(t + 10 * m, t + 10 * m, t) == t, "klok teruggezet: opnieuw tellen");
        check(Storing.weg(0) && Storing.weg(502) && !Storing.weg(200) && !Storing.weg(404) && !Storing.weg(429), "wanneer is de cloud weg");
    }
}
