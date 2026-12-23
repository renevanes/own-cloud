package nl.rene.kern;

import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;

/**
 * Werk dat Rene zelf startte (een document herkennen, een backup maken, een export, een PDF maken) gaat door als het
 * scherm uitgaat of de app uit beeld gaat. Zonder dit legt Android de app kort daarna stil: de processor slaapt en een
 * app zonder iets zichtbaars wordt bevroren, zodat het werk pas verdergaat (of mislukt) als je de app weer opent.
 *
 * Zolang er iets loopt: een gedeeltelijke wakelock (de processor blijft wakker, het scherm niet) en, als het langer
 * dan {@link #DIENST_NA_MS} duurt, een voorgronddienst met een stille melding (de dienst van de app, zie {@link #init}). Alles telt op:
 * de dienst stopt pas als het laatste werk klaar is. Gebruik: {@code new Thread(Doorwerken.door("soort", () -> …), "naam")}
 * of {@code try (Doorwerken.Klaar k = Doorwerken.begin("soort")) { … }}. Alleen vaste soorten, nooit namen of inhoud.
 */
public final class Doorwerken {
    private Doorwerken() { }

    public static final String CHANNEL = "doorwerken";
    public static final int NOTIF_ID = 4911;
    /** Kort werk (de meeste stappen) krijgt geen melding: pas na deze tijd de voorgronddienst. */
    public static final long DIENST_NA_MS = 1500;
    /** Vangnet: de wakelock houdt nooit langer dan dit de processor wakker, ook als iets blijft hangen. */
    public static final long MAX_MS = 3 * 60 * 60_000L;

    private static volatile Context app;
    private static final Object LOCK = new Object();
    private static int bezig;
    private static PowerManager.WakeLock wl;
    private static Handler h;
    /** Wat er nu loopt en wat net klaar is (alleen vaste soorten en tijden, in het geheugen) voor het scherm Bezig. */
    private static final java.util.ArrayList<Klaar> LOOPT = new java.util.ArrayList<>();
    private static final java.util.ArrayDeque<long[]> KLAAR_TIJD = new java.util.ArrayDeque<>();
    private static final java.util.ArrayDeque<String> KLAAR_SOORT = new java.util.ArrayDeque<>();
    /** Hoeveel klaar gemelde stappen het scherm Bezig nog toont, en hoe lang. */
    public static final int KLAAR_MAX = 10;
    public static final long KLAAR_MS = 30 * 60_000L;

    /** De voorgronddienst van de app (Tools: DoorwerkDienst) en hoe die hoort dat alles klaar is (op de hoofddraad). */
    private static volatile Class<? extends android.app.Service> dienst;
    private static volatile Runnable dienstKlaar;

    /**
     * Eén keer bij het starten van de app (App.onCreate). Zonder dienst blijft alleen de wakelock: het werk loopt door met
     * het scherm uit, maar Android kan een app uit beeld dan wel bevriezen.
     */
    public static void init(Context c, Class<? extends android.app.Service> dienst, Runnable klaar) {
        Doorwerken.dienst = dienst; dienstKlaar = klaar;
        app = c.getApplicationContext();
    }

    /** Hoeveel werk er nu loopt. */
    public static int bezig() { synchronized (LOCK) { return bezig; } }

    /** Het werk, met wakker blijven zolang het loopt; vangt elke fout (zoals {@link Kern#veilig}). */
    public static Runnable door(String soort, Runnable werk) {
        Runnable veilig = Kern.veilig(werk);
        return () -> {
            Klaar k = begin(soort);
            try { veilig.run(); } finally { k.close(); }
        };
    }

    /** Begin van werk dat door moet lopen; altijd sluiten (try-with-resources). Mislukt het wakker houden, dan loopt het werk gewoon. */
    public static Klaar begin(String soort) {
        Context c = app;
        Klaar k = new Klaar(soort);
        synchronized (LOCK) {
            bezig++;
            LOOPT.add(k);
            // Elk nieuw werk verlengt de wakelock (niet geteld: één wakelock, de teller staat hierboven)
            if (c != null) try {
                if (wl == null) {
                    PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
                    wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, c.getPackageName() + ":doorwerken");
                    wl.setReferenceCounted(false);
                }
                wl.acquire(MAX_MS);
            } catch (Throwable ignored) { }
            if (c != null && bezig == 1) {
                try {
                    if (h == null) h = new Handler(Looper.getMainLooper());
                    h.removeCallbacks(DIENST);
                    h.postDelayed(DIENST, DIENST_NA_MS);
                } catch (Throwable ignored) { }
            }
        }
        return k;
    }

    /** Na DIENST_NA_MS nog bezig: de voorgronddienst (Android houdt de app dan actief, ook uit beeld). Altijd op de hoofddraad. */
    private static final Runnable DIENST = Doorwerken::startDienst;

    private static void startDienst() {
        Context c = app; Class<? extends android.app.Service> d = dienst;
        synchronized (LOCK) { if (bezig == 0 || c == null || d == null) return; }
        try {
            Intent i = new Intent(c, d);
            if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
        } catch (Throwable e) {
            // Android 12+ weigert dit soms vanaf de achtergrond; de wakelock houdt de processor dan in elk geval wakker.
            Kern.log(c, "APP", "doorwerken: dienst geweigerd (" + e.getClass().getSimpleName() + ")");
        }
    }

    private static void einde(Klaar k) {
        synchronized (LOCK) {
            if (LOOPT.remove(k)) {
                KLAAR_SOORT.addFirst(k.soort);
                KLAAR_TIJD.addFirst(new long[] { k.sinds, System.currentTimeMillis() });
                while (KLAAR_SOORT.size() > KLAAR_MAX) { KLAAR_SOORT.removeLast(); KLAAR_TIJD.removeLast(); }
            }
            if (bezig > 0) bezig--;
            if (bezig > 0) return;
            try { if (h != null) h.removeCallbacks(DIENST); } catch (Throwable ignored) { }
            try { if (wl != null && wl.isHeld()) wl.release(); } catch (Throwable ignored) { }
            // Stoppen via de hoofddraad, in dezelfde volgorde als het starten (DIENST): nooit een stop die een start inhaalt
            Runnable klaar = dienstKlaar;
            if (klaar != null) try { if (h != null) h.post(klaar); else klaar.run(); } catch (Throwable ignored) { }
        }
    }
    /** Hoofddraad: de handler voor de dienst van de app (stoppen, vangnet). */
    public static Handler handler() { synchronized (LOCK) { if (h == null) h = new Handler(Looper.getMainLooper()); return h; } }

    /**
     * Voor het scherm Bezig (een tik op de melding): {"nu": tijd, "loopt": [{soort, sinds}], "klaar": [{soort, sinds, klaar}]}.
     * Alleen vaste soorten en tijden; wat langer dan {@link #KLAAR_MS} klaar is valt weg.
     */
    public static String json() {
        long nu = System.currentTimeMillis();
        StringBuilder b = new StringBuilder("{\"nu\":").append(nu).append(",\"loopt\":[");
        synchronized (LOCK) {
            for (int i = 0; i < LOOPT.size(); i++) {
                Klaar k = LOOPT.get(i);
                if (i > 0) b.append(',');
                b.append("{\"soort\":").append(tekst(k.soort)).append(",\"sinds\":").append(k.sinds).append('}');
            }
            b.append("],\"klaar\":[");
            java.util.Iterator<String> s = KLAAR_SOORT.iterator();
            java.util.Iterator<long[]> t = KLAAR_TIJD.iterator();
            boolean eerste = true;
            while (s.hasNext() && t.hasNext()) {
                String soort = s.next(); long[] tijd = t.next();
                if (nu - tijd[1] > KLAAR_MS) continue;
                if (!eerste) b.append(',');
                eerste = false;
                b.append("{\"soort\":").append(tekst(soort)).append(",\"sinds\":").append(tijd[0]).append(",\"klaar\":").append(tijd[1]).append('}');
            }
        }
        return b.append("]}").toString();
    }

    /** Een soort als JSON-tekst (zonder org.json, zodat de JVM-test het ook kan). */
    private static String tekst(String s) {
        StringBuilder b = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch == '"' || ch == '\\') b.append('\\').append(ch);
            else if (ch < 0x20) b.append(String.format(java.util.Locale.ROOT, "\\u%04x", (int) ch));
            else b.append(ch);
        }
        return b.append('"').toString();
    }

    /** Hoort bij één begin(); sluiten mag vaker (telt één keer). */
    public static final class Klaar implements AutoCloseable {
        public final String soort;
        public final long sinds = System.currentTimeMillis();
        private boolean dicht;
        Klaar(String soort) { this.soort = soort == null ? "" : soort; }
        @Override public void close() {
            synchronized (this) { if (dicht) return; dicht = true; }
            einde(this);
        }
    }
}
