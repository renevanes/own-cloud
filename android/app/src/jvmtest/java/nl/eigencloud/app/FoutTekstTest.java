package nl.eigencloud.app;

import java.util.List;

import nl.rene.kern.Logboek;

/** Test van de opmaak van het foutlogboek (draait in android/kern-test.sh, met echte Android-klassen). */
public final class FoutTekstTest {
    private static void ok(boolean b, String wat) { if (!b) throw new AssertionError(wat); }

    public static void main(String[] a) {
        long at = 1_782_000_000_000L;
        Throwable diep = new IllegalStateException("rene@voorbeeld.nl via https://cloud.voorbeeld.nl/api?x=1 en /storage/emulated/0/DCIM/IMG 1.jpg");
        diep.setStackTrace(new StackTraceElement[]{new StackTraceElement("nl.eigencloud.app.PhotoBackup", "run", "PhotoBackup.java", 88)});
        Throwable e = new RuntimeException("buitenste", diep);
        StackTraceElement[] lang = new StackTraceElement[1000];
        java.util.Arrays.fill(lang, new StackTraceElement("nl.eigencloud.app.MainActivity", "open", "MainActivity.java", 117));
        e.setStackTrace(lang);
        String s = FoutTekst.melding(at, "CRASH", "1.45", FoutTekst.fout("main", e));

        List<FoutTekst.Melding> m = FoutTekst.leesAlles(s);
        ok(m.size() == 1, "één melding");
        ok(m.get(0).at == at && "CRASH".equals(m.get(0).soort) && "1.45".equals(m.get(0).versie), "kop heen en terug");
        String t = m.get(0).tekst;
        ok(t.contains("\tat nl.eigencloud.app.MainActivity.open(MainActivity.java:117)"), "stapelregel blijft heel: " + t);
        ok(t.contains("Caused by: java.lang.IllegalStateException") && t.contains("PhotoBackup.java:88"), "oorzaak staat erin: " + t);
        ok(!t.contains("rene@") && !t.contains("cloud.voorbeeld") && !t.contains("DCIM"), "opgeschoond: " + t);
        ok(t.length() < 3000, "lange stapel ingekort: " + t.length());

        Throwable kring1 = new RuntimeException("a"), kring2 = new RuntimeException("b", kring1);
        kring1.initCause(kring2);
        ok(FoutTekst.fout("x", kring1).split("Caused by").length == 2, "oorzaken in een kring stoppen");
        ok(FoutTekst.leesAlles(FoutTekst.melding(at, "SCHERM", "1", null)).size() == 1, "lege tekst blijft een melding");
        ok(FoutTekst.melding(at, "SCHERM", "1", new String(new char[500_000]).replace('\0', 'x') ).length() < 10_000, "heel lange tekst ingekort");

        StringBuilder log = new StringBuilder();
        for (int i = 0; i < 50; i++) log.append(FoutTekst.melding(at + i * 1000L, "SCHERM", "1", "TypeError: nummer " + i));
        String kort = FoutTekst.inkorten(log.toString(), 500);
        List<FoutTekst.Melding> over = FoutTekst.leesAlles(kort);
        ok(kort.length() <= 500 && over.size() > 2 && over.get(over.size() - 1).tekst.endsWith("49"), "nieuwste blijven: " + kort);

        // Versturen gaat met het merkteken van de kern: alleen wat nieuw is, ook nadat het logboek is ingekort.
        String tot = Logboek.nieuw(log.toString(), "")[1];
        ok(Logboek.nieuw(log.toString(), tot)[0].isEmpty(), "niets nieuws");
        String erbij = kort + FoutTekst.melding(at + 60_000, "CRASH", "1", "nieuw");
        List<FoutTekst.Melding> n = FoutTekst.leesAlles(Logboek.nieuw(erbij, tot)[0]);
        ok(n.size() == 1 && "nieuw".equals(n.get(0).tekst), "alleen de nieuwe");
        ok(FoutTekst.leesAlles(Logboek.nieuw(erbij, null)[0]).size() == over.size() + 1, "zonder merkteken alles");

        String anr = "----- pid 1 -----\n\"Signal Catcher\" daemon\n  at niet.Dit(X.java:1)\n\n\"main\" prio=5 tid=1 Blocked\n  | group=\"main\"\n  at nl.eigencloud.app.Prefs.get(Prefs.java:40)\n  - waiting to lock\n  at nl.eigencloud.app.MainActivity.open(MainActivity.java:9)\n\n\"Andere\"\n  at ook.Niet(Y.java:2)\n";
        ok("\tat nl.eigencloud.app.Prefs.get(Prefs.java:40)\n\tat nl.eigencloud.app.MainActivity.open(MainActivity.java:9)\n".equals(FoutTekst.hoofddraad(anr)), "hoofddraad: " + FoutTekst.hoofddraad(anr));
        ok(FoutTekst.hoofddraad(null).isEmpty(), "geen trace");
        System.out.println("FoutTekstTest geslaagd");
    }
}
