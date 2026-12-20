package nl.rene.kern;

import nl.rene.kern.Regio;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Taal van de app (Instellingen → Regio en taal → Taal): Nederlands (standaard) of Engels.
 * Nederlands is de brontekst in de code, net als in de interface (kern/web/script/taal.js):
 * <pre>
 *   Taal.t(ctx, "Backup klaar")                         → "Backup finished" als de app Engels is
 *   Taal.t(ctx, "{n} berichten bewaard", "n", 12)       → plaatshouders als naam/waarde-paren
 *   Taal.tn(ctx, n, "Eén bericht", "{n} berichten")     → enkelvoud of meervoud
 *   Taal.T("Radio")                                     → alleen een markering voor vaste lijsten (vertaald bij gebruik)
 * </pre>
 * Eén woordenboek voor Java en de interface: web/src/taal/en.json (in de APK: assets/taal/en.json, via build.sh).
 * De taal volgt de keuze in de interface (Android.regioSet → Regio), nooit de taal van de telefoon.
 * tools/taal.js (tests/ui/taal-dekking.test.js) controleert dat elke Taal.t-tekst een Engelse vertaling heeft.
 */
public final class Taal {

    private Taal() { }

    public static final String ASSET = "taal/en.json";
    /** Meldingskanalen van de app: {id, naam, uitleg} in het Nederlands (Tools: NotifCenter.KINDS, gezet in App). */
    public static volatile String[][] kanalen = new String[0][];
    private static volatile Map<String, Object> en;
    private static volatile Map<String, String> back;
    private static final Pattern WS = Pattern.compile("[ \\t\\r\\n]+");
    private static final Pattern PH = Pattern.compile("\\{(\\w+)\\}");

    /** Staat de app in het Engels? */
    public static boolean en(Context c) { return c != null && "en".equals(Regio.cfg(c).lang); }

    /** "nl" of "en" */
    public static String lang(Context c) { return en(c) ? "en" : "nl"; }

    /** Markering voor een vaste tekst die later met {@link #t(Context, String)} vertaald wordt. */
    public static String T(String nl) { return nl; }

    public static String t(Context c, String nl) { return en(c) ? tr(dict(c), true, nl) : nl; }

    public static String t(Context c, String nl, Object... kv) { return tr(en(c) ? dict(c) : null, en(c), nl, kv); }

    public static String tn(Context c, long n, String one, String many, Object... kv) {
        Object[] all = new Object[kv.length + 2];
        all[0] = "n"; all[1] = n;
        System.arraycopy(kv, 0, all, 2, kv.length);
        return t(c, n == 1 ? one : many, all);
    }

    /** Puur (getest in TaalTest): vertaal s met woordenboek d (als en) en vul de plaatshouders in. */
    public static String tr(Map<String, Object> d, boolean en, String s, Object... kv) {
        if (s == null) return "";
        String r = s;
        if (en && d != null) {
            String k = norm(s);
            Object e = d.get(k);
            if (e instanceof String[]) e = ((String[]) e)[one(kv) ? 0 : 1];
            if (e instanceof String) {
                int a = 0, b = s.length();
                while (a < b && Character.isWhitespace(s.charAt(a))) a++;
                while (b > a && Character.isWhitespace(s.charAt(b - 1))) b--;
                r = s.substring(0, a) + e + s.substring(b);
            }
        }
        return kv == null || kv.length < 2 ? r : fill(r, kv);
    }

    private static boolean one(Object[] kv) {
        if (kv == null) return false;
        for (int i = 0; i + 1 < kv.length; i += 2) if ("n".equals(kv[i])) return kv[i + 1] instanceof Number && ((Number) kv[i + 1]).doubleValue() == 1;
        return false;
    }

    public static String fill(String s, Object... kv) {
        if (s.indexOf('{') < 0) return s;
        Matcher m = PH.matcher(s);
        StringBuffer b = new StringBuffer();
        while (m.find()) {
            String v = null;
            for (int i = 0; i + 1 < kv.length; i += 2) if (m.group(1).equals(String.valueOf(kv[i]))) { v = String.valueOf(kv[i + 1]); break; }
            m.appendReplacement(b, Matcher.quoteReplacement(v == null ? m.group() : v));
        }
        m.appendTail(b);
        return b.toString();
    }

    /** Zoals de sleutels in en.json: witruimte samengevoegd, zonder zachte afbreekstreepjes, zonder randspaties. */
    public static String norm(String s) { return WS.matcher(s.replace("\u00ad", "")).replaceAll(" ").trim(); }

    /** Het woordenboek uit JSON: tekst → vertaling (String) of {enkelvoud, meervoud} (String[2]). */
    public static Map<String, Object> parse(String json) {
        Map<String, Object> m = new java.util.LinkedHashMap<>(); // volgorde van en.json (gesorteerd): terugzoeken is dan altijd hetzelfde
        try {
            JSONObject o = new JSONObject(json);
            for (Iterator<String> it = o.keys(); it.hasNext(); ) {
                String k = it.next();
                Object v = o.get(k);
                if (v instanceof JSONArray && ((JSONArray) v).length() == 2) m.put(k, new String[]{((JSONArray) v).getString(0), ((JSONArray) v).getString(1)});
                else if (v instanceof String) m.put(k, v);
            }
        } catch (Exception ignored) { }
        return m;
    }

    public static Map<String, Object> dict(Context c) {
        Map<String, Object> d = en;
        if (d != null) return d;
        synchronized (Taal.class) {
            if (en != null) return en;
            Map<String, Object> m = Collections.emptyMap();
            try (InputStream in = c.getAssets().open(ASSET)) {
                ByteArrayOutputStream o = new ByteArrayOutputStream();
                byte[] b = new byte[65536];
                for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
                m = parse(new String(o.toByteArray(), StandardCharsets.UTF_8));
            } catch (Throwable t) { Kern.log(c, "TAAL", "fout: " + t.getClass().getSimpleName()); }
            en = m;
            return m;
        }
    }

    /** Engels → Nederlands (alleen gewone teksten), voor het terugzetten van namen die Android bewaart. */
    public static Map<String, String> reverse(Map<String, Object> d) {
        // Meerdere Nederlandse teksten met dezelfde vertaling: de eerste in de (gesorteerde) volgorde, altijd dezelfde
        Map<String, String> r = new java.util.LinkedHashMap<>();
        for (Map.Entry<String, Object> e : d.entrySet()) if (e.getValue() instanceof String && !r.containsKey(e.getValue())) r.put((String) e.getValue(), e.getKey());
        return r;
    }

    /** Een naam die Android bewaart (meldingskanaal) in de taal van nu: van Nederlands naar Engels of terug. */
    public static String switchName(Context c, String name) {
        if (name == null) return null;
        Map<String, Object> d = dict(c);
        if (en(c)) { Object e = d.get(norm(name)); return e instanceof String ? (String) e : name; }
        Map<String, String> r = back;
        if (r == null) back = r = reverse(d);
        String nl = r.get(name);
        return nl == null ? name : nl;
    }

    /** Na een andere taal: de namen van de meldingskanalen (Instellingen → Meldingen van Android) mee laten gaan. */
    public static void channels(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            List<NotificationChannel> list = nm.getNotificationChannels();
            for (NotificationChannel ch : list) {
                // Een bekende soort: naam en uitleg rechtstreeks uit kanalen (Nederlands) en vertaald; anders terugzoeken
                String[] kind = null;
                for (String[] k : kanalen) if (k[0].equals(ch.getId())) kind = k;
                String was = String.valueOf(ch.getName()), now = kind != null ? t(c, kind[1]) : switchName(c, was);
                String dWas = ch.getDescription(), dNow = kind != null ? t(c, kind[2]) : dWas == null ? null : switchName(c, dWas);
                if (now.equals(was) && (dNow == null || dNow.equals(dWas))) continue;
                NotificationChannel n = new NotificationChannel(ch.getId(), now, ch.getImportance());
                if (dNow != null) n.setDescription(dNow);
                if (ch.getGroup() != null) n.setGroup(ch.getGroup());
                nm.createNotificationChannel(n);
            }
        } catch (Throwable t) { Kern.log(c, "TAAL", "fout: " + t.getClass().getSimpleName()); }
    }

    // ---------------------------------------------------------------- tekst die al in elkaar gezet is

    private static volatile List<Object[]> pats;

    /** Sleutels met plaatshouders als patroon: "Auto redial: {wie}" → ^Auto redial: (.+?)$ (langste vaste tekst eerst). */
    public static List<Object[]> patterns(Map<String, Object> d) {
        List<Object[]> out = new java.util.ArrayList<>();
        for (Map.Entry<String, Object> e : d.entrySet()) {
            String k = e.getKey();
            if (k.indexOf('{') < 0 || !(e.getValue() instanceof String)) continue;
            Matcher m = PH.matcher(k);
            StringBuilder re = new StringBuilder("^");
            List<String> names = new java.util.ArrayList<>();
            int at = 0, lit = 0;
            while (m.find()) {
                re.append(Pattern.quote(k.substring(at, m.start()))).append("(.+?)");
                lit += m.start() - at;
                names.add(m.group(1));
                at = m.end();
            }
            re.append(Pattern.quote(k.substring(at))).append("$");
            lit += k.length() - at;
            if (lit < 4) continue; // alleen plaatshouders: past op alles
            try { out.add(new Object[]{Pattern.compile(re.toString(), Pattern.DOTALL), names, e.getValue(), lit}); } catch (Exception ignored) { }
        }
        java.util.Collections.sort(out, (a, b) -> (Integer) b[3] - (Integer) a[3]);
        return out;
    }

    /** Vertaal een tekst zoals Rene hem ziet: precies een sleutel, of een sleutel met plaatshouders (puur, getest). */
    public static String tx(Map<String, Object> d, List<Object[]> ps, String s) {
        if (s == null || s.isEmpty()) return s;
        String k = norm(s);
        Object e = d.get(k);
        if (e instanceof String) return tr(d, true, s);
        if (ps != null && k.length() < 2000) {
            for (Object[] p : ps) {
                Matcher m = ((Pattern) p[0]).matcher(k);
                if (!m.matches()) continue;
                @SuppressWarnings("unchecked") List<String> names = (List<String>) p[1];
                Object[] kv = new Object[names.size() * 2];
                // Het ingevulde deel is meestal iets van Rene (een naam, een bestand, de tekst van een herinnering): zoals het is
                for (int i = 0; i < names.size(); i++) { kv[2 * i] = names.get(i); kv[2 * i + 1] = m.group(i + 1); }
                return fill((String) p[2], kv);
            }
        }
        return s;
    }


    /** Uitkomsten van tx onthouden (dezelfde voortgangsmelding komt vaak terug): niet steeds alle patronen proberen. */
    private static final TxCache TX_CACHE = new TxCache();
    public static final class TxCache extends java.util.LinkedHashMap<String, String> {
        TxCache() { super(64, 0.75f, true); }
        @Override protected boolean removeEldestEntry(Map.Entry<String, String> e) { return size() > 300; }
        public synchronized String hit(String k) { return super.get(k); }
        public synchronized void keep(String k, String v) { super.put(k, v); }
    }

    public static String tx(Context c, CharSequence s) {
        if (s == null || !en(c)) return s == null ? null : s.toString();
        String k = s.toString(), hit = TX_CACHE.hit(k);
        if (hit != null) return hit;
        Map<String, Object> d = dict(c);
        List<Object[]> ps = pats;
        if (ps == null) pats = ps = patterns(d);
        String r = tx(d, ps, k);
        TX_CACHE.keep(k, r);
        return r;
    }

    /** Extra in een melding: deze velden zijn gegevens van Rene (tekst van een herinnering, bestandsnaam, zender, titel)
     *  en worden niet vertaald. Gebruik: Taal.keep(builder, Notification.EXTRA_TEXT, …) vóór build(). */
    public static final String KEEP = "nl.rene.kern.taal.keep";
    public static android.app.Notification.Builder keep(android.app.Notification.Builder b, String... fields) {
        try { b.getExtras().putStringArray(KEEP, fields); } catch (Throwable ignored) { }
        return b;
    }

    /** Een melding in de taal van de app: titel, tekst, lange tekst en knoppen (één plek vlak voor notify). */
    public static android.app.Notification n(Context c, android.app.Notification n) {
        if (n == null || !en(c)) return n;
        try {
            android.os.Bundle x = n.extras;
            String[] keep = x == null ? null : x.getStringArray(KEEP);
            java.util.Set<String> vast = new java.util.HashSet<>(keep == null ? java.util.Collections.<String>emptyList() : java.util.Arrays.asList(keep));
            if (x != null) for (String k : new String[]{android.app.Notification.EXTRA_TITLE, android.app.Notification.EXTRA_TEXT, android.app.Notification.EXTRA_BIG_TEXT,
                    android.app.Notification.EXTRA_SUB_TEXT, android.app.Notification.EXTRA_INFO_TEXT, android.app.Notification.EXTRA_SUMMARY_TEXT}) {
                CharSequence v = x.getCharSequence(k);
                if (v != null && !vast.contains(k) && !(v instanceof android.text.Spanned)) x.putCharSequence(k, tx(c, v));
            }
            if (n.tickerText != null && vast.isEmpty()) n.tickerText = tx(c, n.tickerText);
            if (n.actions != null && !vast.contains("actions")) for (android.app.Notification.Action a : n.actions) if (a != null && a.title != null) a.title = tx(c, a.title);
            if (n.publicVersion != null && n.publicVersion != n) n(c, n.publicVersion);
        } catch (Throwable t) { Kern.log(c, "TAAL", "fout: " + t.getClass().getSimpleName()); }
        return n;
    }

    /** Tekst in een widget in de taal van de app. */
    public static void text(Context c, android.widget.RemoteViews v, int id, CharSequence s) { v.setTextViewText(id, tx(c, s)); }

    /** Vaste teksten uit een widget-layout (die Android zelf in het Nederlands toont): alleen in het Engels zetten. */
    public static void layout(Context c, android.widget.RemoteViews v, int[] ids, String[] nl) {
        if (!en(c)) return;
        for (int i = 0; i < ids.length && i < nl.length; i++) v.setTextViewText(ids[i], t(c, nl[i]));
    }

    public static void describe(Context c, android.widget.RemoteViews v, int[] ids, String[] nl) {
        if (!en(c)) return;
        for (int i = 0; i < ids.length && i < nl.length; i++) v.setContentDescription(ids[i], t(c, nl[i]));
    }

    /** Het hele woordenboek als JSON voor de Telefoon-skin (alleen in het Engels; anders ""). */
    public static String json(Context c) {
        if (!en(c)) return "";
        try (InputStream in = c.getAssets().open(ASSET)) {
            ByteArrayOutputStream o = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            for (int n; (n = in.read(b)) > 0; ) o.write(b, 0, n);
            return new String(o.toByteArray(), StandardCharsets.UTF_8);
        } catch (Throwable t) { return ""; }
    }
}
