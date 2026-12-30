package nl.eigencloud.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.os.SystemClock;
import android.util.Log;

import java.io.IOException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.function.Predicate;

import nl.eigencloud.core.Json;

/**
 * Een Eigen Cloud op een kastje thuis (kastje/LEESMIJ.md): vinden, koppelen en ernaartoe. Voor de rest van de app is het een gewone cloud, op een adres op de
 * telefoon zelf dat nooit verandert; {@link KastjeLijn} brengt alles versleuteld naar het kastje. Waar dat staat onthoudt de app, en als je router het
 * verplaatst zoekt hij het zelf weer op, aan de vingerafdruk.
 */
final class Kastje {
    private Kastje() {}

    /** Per cloud: {vinger, adres}. */
    private static final String KASTJE = "kastje";
    private static final String SOORT = "_eigen-cloud._tcp.";
    /** Een kastje dat al bij een cloud hoort die ergens anders staat. */
    private static final String LID = "_eigen-kastje._tcp.";
    private static final Map<Integer, KastjeLijn> LIJNEN = new ConcurrentHashMap<>();
    private static boolean let;

    /** Een kastje dat op je netwerk antwoordt. */
    static final class Gevonden {
        final String adres, vinger;
        /** Wat het over zichzelf zegt, of null als de app dat nog niet vroeg. */
        final Map<String, Object> stand;

        Gevonden(String adres, String vinger) { this(adres, vinger, null); }

        Gevonden(String adres, String vinger, Map<String, Object> stand) { this.adres = adres; this.vinger = vinger; this.stand = stand; }

        /** Is het nog van niemand? */
        boolean vrij() { return stand != null && Boolean.TRUE.equals(stand.get("vrij")); }

        Map<String, Object> json() { return Json.obj("adres", adres, "vinger", vinger, "code", KastjeRegel.code(vinger), "stand", stand); }
    }

    // ───────── Een cloud die een kastje is ─────────

    private static Map<String, Object> stand(Context c) {
        String s = Prefs.str(c, KASTJE);
        try { return s == null ? null : Json.parseObject(s); } catch (RuntimeException e) { return null; }
    }

    static boolean is(Context c) { return Prefs.str(c, KASTJE) != null; }

    static String vinger(Context c) { return Json.str(stand(c), "vinger"); }

    static String adres(Context c) { return Json.str(stand(c), "adres"); }

    private static void zet(Context c, String vinger, String adres) { Prefs.setStr(c, KASTJE, Json.stringify(Json.obj("vinger", vinger, "adres", adres))); }

    /** Waar deze cloud in huis staat, of null als het geen kastje is. */
    static String huis(Context c, String url) {
        for (int nr : Clouds.alle(c)) { Context hier = Clouds.in(c, nr); if (is(hier) && url.equals(Prefs.cloudUrl(hier))) return KastjeRegel.host(adres(hier)); }
        return null;
    }

    /** Mag er iets naar het adres van deze cloud? Bij een kastje alleen als onze eigen lijn daar luistert, en niet een andere app. */
    static boolean klaar(Context c) { return !is(c) || LIJNEN.containsKey(Clouds.nr(c)); }

    /** Bij het starten van de app, vóór er iets naar een cloud gaat. Zonder kastje gebeurt er niets. */
    static void start(Context c) {
        List<Integer> kastjes = new ArrayList<>();
        for (int nr : Clouds.alle(c)) if (is(Clouds.in(c, nr))) kastjes.add(nr);
        if (kastjes.isEmpty()) return;
        // Netwerk mag niet op de UI-thread. Dit is alleen een deur op de telefoon zelf openen, dus zo klaar.
        Thread t = new Thread(() -> { for (int nr : kastjes) { Context hier = Clouds.in(c, nr); try { open(hier, Prefs.cloudUrl(hier)); } catch (IOException | RuntimeException e) { Log.w(App.TAG, "kastje: de lijn gaat niet open, " + e.getClass().getSimpleName()); } } }, "eigen-kastje-start");
        t.start();
        try { t.join(2_000); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
    }

    private static synchronized void open(Context hier, String url) throws IOException {
        int nr = Clouds.nr(hier);
        if (LIJNEN.containsKey(nr)) return;
        URI u = URI.create(url);
        LIJNEN.put(nr, new KastjeLijn(InetAddress.getByName(u.getHost()), u.getPort(), vinger(hier), new Huis(hier)));
        letOp(hier);
    }

    /** Dit kastje erbij, als een van je clouds; geeft zijn nummer. Kennen we het al, dan onthoudt de app alleen waar het nu staat. */
    static int erbij(Context c, String vinger, String adres) throws IOException {
        for (int nr : Clouds.alle(c)) { Context hier = Clouds.in(c, nr); if (vinger.equals(vinger(hier))) { zet(hier, vinger, adres); return nr; } }
        int nr = Clouds.vrij(c), gok = new SecureRandom().nextInt(Integer.MAX_VALUE);
        Context hier = Clouds.in(c, nr);
        for (int keer = 0; ; keer++) {
            String url = KastjeRegel.hier(nr, gok + keer);
            Prefs.get(c).edit().putString(Prefs.naam(hier, KASTJE), Json.stringify(Json.obj("vinger", vinger, "adres", adres))).commit();
            try { open(hier, url); } catch (IOException e) { if (keer < 20) continue; Prefs.get(c).edit().remove(Prefs.naam(hier, KASTJE)).commit(); throw new IOException("De app kan op deze telefoon geen lijn naar je kastje openen. Start je telefoon opnieuw en probeer het nog eens."); }
            Clouds.zetErbij(c, nr, url, "kastje " + KastjeRegel.code(vinger));
            return nr;
        }
    }

    /** Losgekoppeld. */
    static void weg(int nr) { KastjeLijn l = LIJNEN.remove(nr); if (l != null) l.close(); }

    // ───────── Ernaartoe ─────────

    private static final class Huis implements KastjeLijn.Plek {
        private final Context c;
        private String laatst;
        private long gezocht, mis;

        Huis(Context c) { this.c = c; laatst = adres(c); }

        @Override public Socket verbind(int ms) throws IOException {
            synchronized (this) { if (SystemClock.elapsedRealtime() < mis) throw new IOException(); } // niet elke vraag van een pagina opnieuw laten wachten
            String a = waar();
            return naar(c, KastjeRegel.host(a), KastjeRegel.poort(a), ms);
        }

        @Override public synchronized boolean verhuisd(String was) {
            long nu = SystemClock.elapsedRealtime();
            String a = adres(c);
            if (a == null) return false; // net losgekoppeld
            if (!a.equals(was)) return true; // een andere vraag vond hem al
            mis = nu + 3_000;
            if (!Thuisnetwerk.mag(c) || thuis(c) == null || gezocht > 0 && nu - gezocht < 30_000) return false;
            String v = vinger(c), nieuw = null;
            for (Gevonden g : zoek(c, 4_000, false, x -> x.vinger.equals(v), null)) if (g.vinger.equals(v)) nieuw = g.adres;
            gezocht = SystemClock.elapsedRealtime();
            if (nieuw == null || nieuw.equals(a)) return false;
            zet(c, v, nieuw);
            mis = 0;
            return true;
        }

        /** Na het loskoppelen nog even het laatste adres: het kastje hoort nog dat deze telefoon weg is. */
        @Override public synchronized String waar() { String a = adres(c); return a == null ? laatst : (laatst = a); }

        synchronized void opnieuw() { gezocht = mis = 0; }
    }

    /** Het netwerk thuis: wifi of een kabel. Ook als dat even geen internet heeft en Android voor de rest mobiel internet gebruikt. */
    @SuppressWarnings("deprecation")
    private static Network thuis(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm != null) for (Network n : cm.getAllNetworks()) {
            NetworkCapabilities k = cm.getNetworkCapabilities(n);
            if (k != null && !k.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && (k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return n;
        }
        return null;
    }

    private static Socket naar(Context c, String host, int poort, int ms) throws IOException {
        InetSocketAddress heen = new InetSocketAddress(InetAddress.getByName(host), poort);
        Network n = thuis(c);
        if (n != null) {
            Socket s = new Socket();
            try { n.bindSocket(s); s.connect(heen, ms); return s; } catch (IOException e) { s.close(); if (!vpn(c)) throw e; }
        }
        // Onderweg met een eigen VPN naar huis lukt het ook; zonder VPN hooguit een kleine poging.
        Socket s = new Socket();
        try { s.connect(heen, vpn(c) ? ms : Math.min(ms, 2_000)); return s; } catch (IOException e) { s.close(); throw e; }
    }

    private static boolean vpn(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        NetworkCapabilities k = cm == null ? null : cm.getNetworkCapabilities(cm.getActiveNetwork());
        return k != null && k.hasTransport(NetworkCapabilities.TRANSPORT_VPN);
    }

    /** Kom je thuis of ga je weg, dan meteen opnieuw kijken in plaats van wachten op een verbinding die er niet meer is. */
    private static void letOp(Context c) {
        if (let) return;
        let = true;
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        if (cm == null) return;
        try {
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                private Network was;
                @Override public void onAvailable(Network n) { boolean anders = was != null && !was.equals(n); was = n; for (KastjeLijn l : LIJNEN.values()) { if (l.plek() instanceof Huis) ((Huis) l.plek()).opnieuw(); if (anders) l.verbreek(); } }
            });
        } catch (RuntimeException e) { /* zonder merkt de app het bij de volgende vraag */ }
    }

    // ───────── Vinden ─────────

    /** Wat staat er op dit adres? null: geen kastje. Blokkeert. */
    static Gevonden kijk(Context c, String adres, int ms) {
        try {
            String[] r = KastjeLijn.kijk(naar(c, KastjeRegel.host(adres), KastjeRegel.poort(adres), ms));
            Map<String, Object> stand = KastjeRegel.stand(r[1]);
            return KastjeRegel.vinger(r[0]) && stand != null ? new Gevonden(adres, r[0], stand) : null;
        } catch (IOException | RuntimeException e) { return null; }
    }

    /**
     * Kastjes op je netwerk. Eerst vragen wie er een is (mDNS); hoort de app niets, dan de naam bij de router, en met {@code alles} ook elk adres op je
     * netwerk: sommige routers geven zo'n vraag niet door van de kabel naar de wifi. Blokkeert. {@code meld} krijgt elk kastje zodra het er is.
     */
    static List<Gevonden> zoek(Context c, int ms, boolean alles, Predicate<Gevonden> genoeg, java.util.function.Consumer<Gevonden> meld) {
        Map<String, Gevonden> uit = new LinkedHashMap<>();
        Predicate<Gevonden> bij = g -> {
            if (g == null) return false;
            synchronized (uit) { if (uit.putIfAbsent(g.vinger, g) != null) return false; }
            if (meld != null) meld.accept(g);
            return genoeg != null && genoeg.test(g);
        };
        if (roep(c, ms, bij, SOORT) || !uit.isEmpty()) return new ArrayList<>(uit.values());
        for (String naam : namen(c)) {
            try {
                for (InetAddress a : InetAddress.getAllByName(naam)) {
                    String adres = KastjeRegel.adres(a.getHostAddress());
                    if (adres != null && bij.test(kijk(c, adres, 1_500))) return new ArrayList<>(uit.values());
                }
            } catch (IOException | RuntimeException e) { /* de router kent die naam niet */ }
        }
        if (alles && uit.isEmpty()) langs(c, bij);
        synchronized (uit) { return new ArrayList<>(uit.values()); }
    }

    /**
     * Voor een cloud die er al is: elk kastje op je netwerk, ook als het al van iemand is, met wat het over zichzelf zegt. {@code alles}: hoort de app
     * niets, kijk dan ook op elk adres. Blokkeert.
     */
    static void thuis(Context c, int ms, boolean alles, java.util.function.Consumer<Gevonden> meld) {
        Set<String> al = ConcurrentHashMap.newKeySet();
        Predicate<Gevonden> bij = g -> { if (g != null && al.add(g.vinger)) meld.accept(g); return false; };
        // Wat het kastje rondroept is niet te vertrouwen: we kijken zelf welk certificaat er hangt.
        roep(c, ms, g -> g != null && !al.contains(g.vinger) && bij.test(kijk(c, g.adres, 2_500)), SOORT, LID);
        if (alles && al.isEmpty()) langs(c, bij);
    }

    /** Geeft het kastje het adres van je cloud en een code die één keer werkt. null: gelukt, anders een woord voor het scherm. Blokkeert. */
    static String meldAan(Context c, String adres, String vinger, String cloud, String code) {
        try {
            // Het kastje belt eerst zelf je cloud, en probeert dat een paar keer; dan pas komt er antwoord.
            return KastjeRegel.aangemeld(KastjeLijn.stuur(naar(c, KastjeRegel.host(adres), KastjeRegel.poort(adres), 5_000), vinger, "/kastje/aanmelden", Json.stringify(Json.obj("cloud", cloud, "code", code)), 75_000));
        } catch (IOException | RuntimeException e) { return "weg"; }
    }

    /** Geeft true als er genoeg is. */
    private static boolean roep(Context c, int ms, Predicate<Gevonden> bij, String... soorten) {
        NsdManager m = c.getSystemService(NsdManager.class);
        if (m == null) return false;
        BlockingQueue<NsdServiceInfo> rij = new LinkedBlockingQueue<>();
        List<NsdManager.DiscoveryListener> oren = new ArrayList<>();
        long eind = SystemClock.elapsedRealtime() + ms;
        for (String soort : soorten) {
            NsdManager.DiscoveryListener oor = oor(rij);
            try { m.discoverServices(soort, NsdManager.PROTOCOL_DNS_SD, oor); oren.add(oor); } catch (RuntimeException e) { /* dan zonder deze */ }
        }
        if (oren.isEmpty()) return false;
        try {
            for (long nog; (nog = eind - SystemClock.elapsedRealtime()) > 0; ) {
                NsdServiceInfo s = rij.poll(nog, TimeUnit.MILLISECONDS);
                if (s != null && bij.test(waar(m, s, Math.max(1_000, nog)))) return true;
            }
        } catch (InterruptedException e) { Thread.currentThread().interrupt(); } finally {
            for (NsdManager.DiscoveryListener oor : oren) try { m.stopServiceDiscovery(oor); } catch (RuntimeException e) { /* was nog niet begonnen */ }
        }
        return false;
    }

    private static NsdManager.DiscoveryListener oor(BlockingQueue<NsdServiceInfo> rij) {
        return new NsdManager.DiscoveryListener() {
            @Override public void onServiceFound(NsdServiceInfo s) { rij.add(s); }
            @Override public void onServiceLost(NsdServiceInfo s) {}
            @Override public void onDiscoveryStarted(String soort) {}
            @Override public void onDiscoveryStopped(String soort) {}
            @Override public void onStartDiscoveryFailed(String soort, int fout) {}
            @Override public void onStopDiscoveryFailed(String soort, int fout) {}
        };
    }

    @SuppressWarnings("deprecation") // de opvolger is er pas vanaf Android 14
    private static Gevonden waar(NsdManager m, NsdServiceInfo s, long ms) throws InterruptedException {
        CountDownLatch klaar = new CountDownLatch(1);
        Gevonden[] uit = new Gevonden[1];
        try {
            m.resolveService(s, new NsdManager.ResolveListener() {
                @Override public void onResolveFailed(NsdServiceInfo i, int fout) { klaar.countDown(); }
                @Override public void onServiceResolved(NsdServiceInfo i) {
                    byte[] v = i.getAttributes().get("vinger");
                    String vinger = v == null ? "" : new String(v, StandardCharsets.US_ASCII), adres = i.getHost() == null ? null : KastjeRegel.adres(i.getHost().getHostAddress() + ":" + i.getPort());
                    if (adres != null && KastjeRegel.vinger(vinger)) uit[0] = new Gevonden(adres, vinger);
                    klaar.countDown();
                }
            });
        } catch (RuntimeException e) { return null; }
        klaar.await(ms, TimeUnit.MILLISECONDS);
        return uit[0];
    }

    private static LinkProperties lijn(Context c) {
        ConnectivityManager cm = c.getSystemService(ConnectivityManager.class);
        Network n = thuis(c);
        return cm == null || n == null ? null : cm.getLinkProperties(n);
    }

    /** Zo heet een kastje bij veel routers. */
    private static Set<String> namen(Context c) {
        Set<String> uit = new LinkedHashSet<>();
        LinkProperties l = lijn(c);
        if (l != null && l.getDomains() != null) for (String d : l.getDomains().split("[ ,]+")) if (!d.isEmpty()) uit.add("eigencloud." + d);
        uit.add("eigencloud.local");
        uit.add("eigencloud");
        return uit;
    }

    /** Elk adres in je eigen netwerk, als dat een gewoon thuisnetwerk is (hooguit 254 apparaten). */
    private static void langs(Context c, Predicate<Gevonden> bij) {
        LinkProperties l = lijn(c);
        if (l == null) return;
        for (LinkAddress a : l.getLinkAddresses()) {
            if (!(a.getAddress() instanceof Inet4Address) || a.getPrefixLength() < 24 || a.getPrefixLength() > 30) continue;
            byte[] b = a.getAddress().getAddress();
            int maat = 1 << (32 - a.getPrefixLength()), eerste = (b[3] & 0xff) & -maat;
            ExecutorService werk = Executors.newFixedThreadPool(32);
            for (int i = eerste + 1; i < eerste + maat - 1; i++) {
                if (i == (b[3] & 0xff)) continue;
                String adres = (b[0] & 0xff) + "." + (b[1] & 0xff) + "." + (b[2] & 0xff) + "." + i;
                werk.execute(() -> bij.test(kijk(c, adres, 700)));
            }
            werk.shutdown();
            try { if (!werk.awaitTermination(15, TimeUnit.SECONDS)) werk.shutdownNow(); } catch (InterruptedException e) { werk.shutdownNow(); Thread.currentThread().interrupt(); }
            return;
        }
    }
}
