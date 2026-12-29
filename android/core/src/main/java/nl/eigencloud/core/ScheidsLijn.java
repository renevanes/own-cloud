package nl.eigencloud.core;

import java.io.IOException;
import java.net.SocketTimeoutException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * De lijn waarover deze telefoon meestemt (src/cluster/telefoon/lijn.ts). Naar elke server met gegevens hangt één vraag die openblijft tot de server
 * iets wil weten; het antwoord gaat mee met de volgende vraag. In rust is dat hooguit een paar keer per tien minuten een klein bericht.
 *
 * Alle vragen lopen op hetzelfde moment af, zodat de telefoon maar één keer wakker wordt voor alle servers samen.
 */
public final class ScheidsLijn {
    /** Wat de telefoon zelf moet kunnen; op Android is dat ScheidsDienst. */
    public interface Toestel extends Scheidsrechter.Klok, Scheidsrechter.Bewaren {
        /** Blijf wakker tot {@code false}; wordt per lijn aangeroepen. */
        void wakker(String lijn, boolean aan);
        /** Er veranderde iets aan {@link #stand}. */
        void veranderd();
        /** De cloud kent deze telefoon niet meer: stop, en vergeet de sleutel. */
        void geweigerd();
        /** Er kwam een nieuw rijtje servers mee; bewaren voor de volgende keer. */
        void servers(String json);
    }

    /** Zo lang mag een vraag openstaan, in ms. Verbreekt een netwerk stille lijnen eerder, dan schuift hij een stap terug. */
    static final long[] RITME = { 60_000, 120_000, 240_000 };
    private static final long[] PAUZE = { 1000, 3000, 10_000, 30_000, 120_000, 300_000 };
    /** Zo vaak achter elkaar geweigerd: dan is deze telefoon losgekoppeld. Eén keer kan ook zijn dat een server hem nog niet kent. */
    private static final int WEIGERINGEN = 3;
    private static final int SPELING = 20_000;

    private final Toestel toestel;
    private final String sleutel;
    private final Scheidsrechter rechter;
    private final Map<String, Een> lijnen = new LinkedHashMap<>();
    private Map<String, String> servers = new LinkedHashMap<>();
    private String host;
    private int ritme = RITME.length - 1;
    private int goed;
    private boolean stop;
    private boolean stemt;

    public ScheidsLijn(Toestel toestel, String id, String sleutel, String host, List<Object> servers, String bewaard) { this(toestel, id, sleutel, host, servers, bewaard, Scheidsrechter.GEDULD_MS); }

    ScheidsLijn(Toestel toestel, String id, String sleutel, String host, List<Object> servers, String bewaard, long geduld) {
        this.toestel = toestel;
        this.sleutel = sleutel;
        this.host = host;
        rechter = new Scheidsrechter(id, toestel, toestel, bewaard, geduld);
        zet(servers);
    }

    /** Zorgt dat er naar elke server een lijn is. */
    public synchronized void start() {
        for (String id : servers.keySet()) if (!stop && !lijnen.containsKey(id)) { Een e = new Een(id); lijnen.put(id, e); e.start(); }
    }

    public void stop() {
        List<Een> l;
        synchronized (this) { stop = true; l = new ArrayList<>(lijnen.values()); }
        for (Een e : l) e.verbreek();
    }

    /** Het netwerk is terug of anders, of de wekker ging: probeer meteen wat stil ligt, zonder een goede lijn te verbreken. */
    public void wek(boolean anderNetwerk) {
        List<Een> l;
        synchronized (this) { l = new ArrayList<>(lijnen.values()); }
        for (Een e : l) if (anderNetwerk || e.overtijd()) e.verbreek(); else e.kom();
    }

    /** Hoeveel servers hij nu bereikt, op hoeveel, en of hij nu meestemt. */
    public synchronized Map<String, Object> stand() {
        int op = 0;
        for (Een e : lijnen.values()) if (e.open) op++;
        return Json.obj("op", op, "van", servers.size(), "stemt", stemt && op > 0);
    }

    private synchronized boolean zet(List<Object> l) {
        Map<String, String> n = new LinkedHashMap<>();
        if (l != null) for (Object x : l) { String id = Json.str(x, "id"), adres = Json.str(x, "adres"); if (id != null && adres != null) n.put(id, adres); }
        if (n.isEmpty() || n.equals(servers)) return false;
        servers = n;
        return true;
    }

    private synchronized String adres(String id) { return stop ? null : servers.get(id); }

    private synchronized long wacht() {
        long p = RITME[ritme], nu = toestel.nu(), over = p - Math.floorMod(nu, p);
        return over < p / 4 ? over + p : over;
    }

    /** Viel een lijn stil zonder dat iemand het zei, dan houdt dit netwerk het niet zo lang vol. */
    private synchronized void leer(boolean stil) {
        if (stil) { goed = 0; if (ritme > 0) ritme--; }
        else if (++goed >= 60) { goed = 0; if (ritme < RITME.length - 1) ritme++; }
    }

    private void verwerk(Map<String, Object> r) {
        boolean anders = zet(Json.listAt(r, "servers")), wel = Boolean.TRUE.equals(Json.path(r, "stemt"));
        String h = Json.str(r, "host");
        synchronized (this) {
            if (h != null && !h.equals(host)) { host = h; anders = true; }
            if (wel != stemt) { stemt = wel; toestel.veranderd(); }
        }
        if (!anders) return;
        List<Object> l = new ArrayList<>();
        synchronized (this) { for (Map.Entry<String, String> e : servers.entrySet()) l.add(Json.obj("id", e.getKey(), "adres", e.getValue())); }
        toestel.servers(Json.stringify(Json.obj("host", host, "servers", l)));
        start();
    }

    /** Eén server kent deze telefoon niet meer: laat de lijnen die stil liggen het ook meteen vragen, in plaats van pas na hun pauze. */
    private void vraagAnderen(Een mij) {
        List<Een> l;
        synchronized (this) { l = new ArrayList<>(lijnen.values()); }
        for (Een e : l) if (e != mij && !e.open) e.kom();
    }

    private synchronized boolean allesGeweigerd() {
        for (String id : servers.keySet()) { Een e = lijnen.get(id); if (e == null || e.nee < WEIGERINGEN) return false; }
        return !stop;
    }

    /** De lijn met één server. */
    private final class Een extends Thread {
        private final String server;
        private final Object rust = new Object();
        private volatile Verbinding v;
        private volatile long tot;
        volatile boolean open;
        volatile int nee;
        private boolean kom;

        Een(String server) { super("scheids-" + server); this.server = server; setDaemon(true); }

        void verbreek() { Verbinding x = v; if (x != null) x.dicht(); kom(); }
        void kom() { synchronized (rust) { kom = true; rust.notifyAll(); } }
        /** Had de server allang iets moeten zeggen? Terwijl de telefoon slaapt loopt de tijdslimiet van de verbinding zelf niet door. */
        boolean overtijd() { return v != null && tot > 0 && toestel.nu() > tot; }

        private void zet(boolean o) { if (o != open) { open = o; toestel.veranderd(); } }

        @Override public void run() {
            List<Object> antwoorden = new ArrayList<>();
            int mis = 0;
            toestel.wakker(server, true);
            try {
                for (String adres; (adres = adres(server)) != null; ) {
                    long wacht = wacht(), begin = toestel.nu();
                    try {
                        if (v == null || !v.adres.equals(adres)) { if (v != null) v.dicht(); antwoorden.clear(); v = new Verbinding(adres, host); }
                        byte[] vraag = Bytes.utf8(Json.stringify(Json.obj("wacht", wacht, "antwoorden", antwoorden)));
                        antwoorden = new ArrayList<>();
                        v.stuur(sleutel, vraag);
                        tot = begin + wacht + SPELING;
                        // Vanaf hier mag hij slapen: het antwoord van de server maakt hem wakker.
                        toestel.wakker(server, false);
                        Http.Response r;
                        try { r = v.lees((int) wacht + SPELING); } finally { toestel.wakker(server, true); tot = 0; }
                        if (r.status == 401) {
                            nee++;
                            if (allesGeweigerd()) { ScheidsLijn.this.stop(); toestel.geweigerd(); return; }
                            if (nee == 1) vraagAnderen(this);
                            throw new IOException("geweigerd");
                        }
                        if (r.status != 200) throw new IOException("status " + r.status);
                        mis = 0; nee = 0;
                        zet(true);
                        Map<String, Object> j = Json.parseObject(r.text());
                        verwerk(j);
                        List<Object> berichten = Json.listAt(j, "berichten");
                        if (berichten != null) for (Object b : berichten) antwoorden.add(Json.obj("nr", Json.path(b, "nr"), "uit", rechter.antwoord(Json.map(b, "m"))));
                        if (antwoorden.isEmpty()) leer(false);
                    } catch (Exception e) {
                        // Ook een antwoord dat niet bewaard kon worden komt hier: dan zegt hij liever niets.
                        antwoorden = new ArrayList<>();
                        if (e instanceof SocketTimeoutException && toestel.nu() - begin >= wacht) leer(true);
                        if (v != null) v.dicht();
                        v = null;
                        zet(false);
                        // Geweigerd: tel de pauzes opnieuw vanaf het begin, ook als deze server er lang niet was. Zo weet hij snel of hij echt is losgekoppeld.
                        rust(PAUZE[Math.min(nee > 0 ? nee - 1 : mis, PAUZE.length - 1)]);
                        mis++;
                    }
                }
            } finally {
                if (v != null) v.dicht();
                zet(false);
                synchronized (ScheidsLijn.this) { lijnen.remove(server); }
                toestel.wakker(server, false);
            }
        }

        private void rust(long ms) {
            synchronized (rust) {
                if (!kom) {
                    if (nee == 0 || nee > WEIGERINGEN) toestel.wakker(server, false);
                    try { rust.wait(ms); } catch (InterruptedException e) { interrupt(); }
                    toestel.wakker(server, true);
                }
                kom = false;
            }
        }
    }

    /** Eén verbinding die openblijft voor de volgende vraag, rechtstreeks met het adres van de server maar met de naam van je cloud. */
    private static final class Verbinding {
        final String adres;
        private final Http.Vast vast;

        Verbinding(String adres, String host) throws IOException { this.adres = adres; vast = new Http.Vast(adres, host, 15_000); }

        void stuur(String sleutel, byte[] body) throws IOException {
            Map<String, String> h = new HashMap<>();
            h.put("Content-Type", "application/json");
            h.put("Authorization", "Bearer " + sleutel);
            h.put("X-Eigen-Door", "1"); // deze server moet zelf antwoorden, en de vraag niet doorgeven aan een ander
            vast.stuur("POST", "/scheids/lijn", h, body);
        }

        Http.Response lees(int maxMs) throws IOException { return vast.lees(maxMs); }

        void dicht() { vast.dicht(); }
    }
}
