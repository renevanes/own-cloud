package nl.eigencloud.core;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.kopie.KopieRonde;
import nl.eigencloud.core.kopie.Leesslot;

/**
 * De kopie op je telefoon als los programma, voor test/telefoonkopie.test.ts: dezelfde code als in de app, tegen een echte cloud.
 * <pre>
 *   ronde &lt;map&gt; &lt;adres&gt; &lt;sessie&gt; &lt;delen, of -&gt; &lt;nu in ms&gt; &lt;vrije ruimte&gt; &lt;stop na zoveel bestanden, of 0&gt; &lt;hooguit zoveel bytes, of 0&gt; &lt;slot, of -&gt; &lt;ja = akkoord&gt;
 *   houden &lt;binnen op&gt;:&lt;naam&gt; …
 *   kenmerk &lt;db&gt; &lt;bestanden&gt;
 *   open &lt;bestand&gt; &lt;uit&gt; &lt;db|bestand&gt; &lt;herstelsleutel&gt;      of  "sleutels:&lt;db&gt;:&lt;bestanden&gt;"
 * </pre>
 */
public final class KopieProef {
    public static void main(String[] a) throws Exception {
        try {
            System.out.println(Json.stringify("ronde".equals(a[0]) ? ronde(a) : "open".equals(a[0]) ? open(a) : "kenmerk".equals(a[0]) ? Leesslot.vanCloud(a[1], a[2]).kenmerk() : houden(a)));
        } catch (IOException | IllegalArgumentException e) {
            System.out.println(Json.stringify(Json.obj("fout", e.getMessage())));
        }
    }

    private static Object ronde(String[] a) throws IOException {
        long nu = Long.parseLong(a[5]), vrij = Long.parseLong(a[6]), begin = KopieRonde.maat(new File(a[1]));
        int stopNa = Integer.parseInt(a[7]);
        int[] gehaald = {0};
        String[] slot = {null};
        List<String> namen = new ArrayList<>();
        KopieRonde.Uitslag u = new KopieRonde(new File(a[1]), new KopieRonde.Bron() {
            @Override public InputStream lijst(String delen, long max) throws IOException { return haal("/api/telefoonkopie/lijst?delen=" + delen + "&max=" + max); }

            @Override public InputStream bestand(String naam) throws IOException {
                synchronized (namen) { gehaald[0]++; namen.add(naam); }
                return haal("/api/telefoonkopie/bestand?naam=" + URLEncoder.encode(naam, "UTF-8"));
            }

            @Override public String slot() { return slot[0]; }

            private InputStream haal(String pad) throws IOException {
                HttpURLConnection c = (HttpURLConnection) new URL(a[2] + pad).openConnection();
                c.setRequestProperty("authorization", "Bearer " + a[3]);
                if (c.getResponseCode() == 200 && !pad.contains("naam=")) slot[0] = c.getHeaderField("x-kopie-slot");
                if (c.getResponseCode() == 200) return c.getInputStream();
                if (c.getResponseCode() == 404 && pad.contains("naam=")) return null;
                if (c.getResponseCode() == 503) throw new KopieRonde.Later("nu niet");
                throw new IOException("status " + c.getResponseCode());
            }
        }, new KopieRonde.Toestel() {
            @Override public long nu() { return nu; }
            @Override public long vrij() { return vrij + begin - KopieRonde.maat(new File(a[1])); } // wat hij ophaalt gaat eraf, wat hij weggooit komt erbij
            @Override public boolean stop() { synchronized (namen) { return stopNa > 0 && gehaald[0] >= stopNa; } }
            @Override public void voortgang(int bestanden, int totaal, long bytes, long totaalBytes) { }
        }).draai("-".equals(a[4]) ? "" : a[4], Long.parseLong(a[8]), "-".equals(a[9]) ? null : a[9], "ja".equals(a[10]));
        return Json.obj("klaar", u.klaar, "veel", u.veel, "anderSlot", u.anderSlot, "slot", u.slot, "vol", u.vol, "heel", u.heel, "bestanden", u.bestanden, "totaal", u.totaal, "bytes", u.bytes, "gemist", u.gemist, "rest", u.rest, "restBytes", u.restBytes, "opgehaald", u.opgehaald, "fout", u.fout == null ? null : u.fout.getMessage(), "namen", namen);
    }

    private static Object open(String[] a) throws IOException {
        String[] s = a[4].split(":");
        Leesslot.Sleutels k = s.length == 3 ? Leesslot.vanCloud(s[1], s[2]) : Leesslot.uitHerstelsleutel(a[4]);
        boolean db = "db".equals(a[3]);
        try (FileInputStream in = new FileInputStream(a[1]); FileOutputStream uit = new FileOutputStream(a[2])) { Leesslot.lees(in, db ? k.db : k.bestanden, db, uit); }
        return Json.obj("goed", true);
    }

    /** Welke van deze back-ups van de database blijven staan. */
    private static Object houden(String[] a) {
        Map<String, Long> binnen = new HashMap<>();
        for (String s : Arrays.asList(a).subList(1, a.length)) binnen.put(s.substring(s.indexOf(':') + 1), Long.parseLong(s.substring(0, s.indexOf(':'))));
        return KopieRonde.houden(binnen);
    }
}
