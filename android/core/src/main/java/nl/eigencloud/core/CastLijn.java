package nl.eigencloud.core;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.security.GeneralSecurityException;
import java.security.cert.X509Certificate;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * De lijn met één Chromecast (of een luidspreker met Google Cast), zonder onderdelen van Google in de app. We starten er de standaardspeler
 * en geven het openbare adres van de uitzending, de titel en het plaatje; het geluid haalt het apparaat zelf op. Er gaat nooit een sleutel
 * van je cloud heen. Naar het voorbeeld van René Tools (Cast).
 *
 * Het apparaat tekent zijn eigen certificaat en vernieuwt dat om de paar dagen, dus controleren kan niet. Daarom alleen adressen in het
 * eigen netwerk ({@link #thuis}), en alleen wat hierboven staat.
 */
public final class CastLijn {
    private static final String LIJN = "urn:x-cast:com.google.cast.tp.connection", HART = "urn:x-cast:com.google.cast.tp.heartbeat",
            APPARAAT = "urn:x-cast:com.google.cast.receiver", GELUID = "urn:x-cast:com.google.cast.media", WIJ = "sender-0", ONTVANGER = "receiver-0",
            SPELER = "CC1AD845"; // de standaardspeler

    private final InetAddress adres;
    private final int poort;
    private final Consumer<Map<String, Object>> melder;
    private final ScheduledExecutorService klok = Executors.newSingleThreadScheduledExecutor(r -> { Thread t = new Thread(r, "eigen-cast"); t.setDaemon(true); return t; });
    /** Van wat hiervoor speelde: berichten daarover tellen niet meer. */
    private final Set<Integer> oud = new HashSet<>();
    private SSLSocket sok;
    private OutputStream uit;
    private Map<String, Object> stuk;
    private String kanaal, sessie, staat = "verbinden";
    private int teller, speelt = -1, laadt = -1;
    private double plek, duur, volume = -1;
    private boolean dicht;

    /** @param melder krijgt {staat, plek, duur, volume}: staat = verbinden, laden, speelt, pauze, klaar, fout (dit geluid kan niet) of weg (de lijn is dicht) */
    public CastLijn(InetAddress adres, int poort, Consumer<Map<String, Object>> melder) {
        if (!thuis(adres)) throw new IllegalArgumentException("Alleen apparaten in je eigen netwerk");
        this.adres = adres;
        this.poort = poort;
        this.melder = melder;
    }

    /** Alleen het eigen netwerk, nooit internet. */
    public static boolean thuis(InetAddress a) {
        return a.isSiteLocalAddress() || a.isLinkLocalAddress() || a.isLoopbackAddress() || (a.getAddress().length == 16 && (a.getAddress()[0] & 0xfe) == 0xfc);
    }

    /** Mag dit adres naar een apparaat? Alleen openbare adressen, zonder naam of wachtwoord erin. */
    public static boolean mag(String url) { return url != null && url.length() <= 4000 && url.matches("(?i)https?://[^/@\\s]+(/\\S*)?"); }

    // ───────── Bedienen ─────────

    /** @param s {url, titel, sub, beeld, live, plek, snelheid} */
    public synchronized void speel(Map<String, Object> s) {
        if (!mag(Json.str(s, "url"))) throw new IllegalArgumentException("Dit geluid kan niet naar een ander apparaat");
        stuk = s;
        if (sok == null && teller == 0) {
            teller = 1;
            Thread t = new Thread(this::luister, "eigen-cast-lijn");
            t.setDaemon(true);
            t.start();
        } else if (kanaal != null) laad();
    }

    public void verder() { media(Json.obj("type", "PLAY")); }

    public void pauze() { media(Json.obj("type", "PAUSE")); }

    public void naar(double s) { media(Json.obj("type", "SEEK", "currentTime", Math.max(0, s))); }

    public void snelheid(double s) { media(Json.obj("type", "SET_PLAYBACK_RATE", "playbackRate", s)); }

    public void volume(double v) { stuur(ONTVANGER, APPARAAT, Json.obj("type", "SET_VOLUME", "volume", Json.obj("level", Math.max(0, Math.min(1, v))))); }

    /** Het geluid daar uit, en de lijn dicht. */
    public void stop() {
        String s;
        synchronized (this) { s = sessie; }
        if (s != null) wacht(stuur(ONTVANGER, APPARAAT, Json.obj("type", "STOP", "sessionId", s)));
        sluit(null);
    }

    private static void wacht(java.util.concurrent.Future<?> f) {
        try { if (f != null) f.get(2, TimeUnit.SECONDS); }
        catch (InterruptedException e) { Thread.currentThread().interrupt(); }
        catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException e) { /* dan zonder */ }
    }

    // ───────── De lijn ─────────

    private void luister() {
        try {
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(null, new TrustManager[]{new EigenApparaat()}, null);
            SSLSocket s = (SSLSocket) ctx.getSocketFactory().createSocket();
            synchronized (this) { if (dicht) return; sok = s; }
            s.connect(new InetSocketAddress(adres, poort), 8_000);
            s.setSoTimeout(20_000); // elke vijf tellen vragen we iets: blijft het zo lang stil, dan is het weg
            s.startHandshake();
            synchronized (this) { uit = s.getOutputStream(); }
            stuur(ONTVANGER, LIJN, Json.obj("type", "CONNECT"));
            stuur(ONTVANGER, APPARAAT, Json.obj("type", "LAUNCH", "appId", SPELER));
            klok.scheduleWithFixedDelay(this::hart, 5, 5, TimeUnit.SECONDS);
            klok.schedule(() -> { boolean stil; synchronized (this) { stil = kanaal == null; } if (stil) sluit("weg"); }, 15, TimeUnit.SECONDS);
            while (true) bericht(CastBericht.lees(s.getInputStream()));
        } catch (IOException | GeneralSecurityException | RuntimeException e) { sluit("weg"); }
    }

    private void hart() {
        stuur(ONTVANGER, HART, Json.obj("type", "PING"));
        boolean bezig;
        synchronized (this) { bezig = speelt >= 0; }
        if (bezig) media(Json.obj("type", "GET_STATUS"));
    }

    private void media(Map<String, Object> o) {
        String k;
        synchronized (this) { if (kanaal == null || speelt < 0) return; k = kanaal; o.put("mediaSessionId", speelt); }
        stuur(k, GELUID, o);
    }

    /** Altijd vanaf de eigen draad: de bediening komt van het scherm, en dat mag niet wachten op het netwerk. */
    private java.util.concurrent.Future<?> stuur(String naar, String over, Map<String, Object> o) {
        synchronized (this) { if (!HART.equals(over) && !LIJN.equals(over)) o.put("requestId", ++teller); }
        String tekst = Json.stringify(o);
        try {
            return klok.submit(() -> {
                OutputStream u;
                synchronized (this) { u = uit; }
                if (u != null) try { new CastBericht(WIJ, naar, over, tekst).schrijf(u); } catch (IOException e) { sluit("weg"); }
            });
        } catch (RejectedExecutionException e) { return null; } // al dicht
    }

    private void sluit(String laatste) {
        SSLSocket s;
        synchronized (this) { if (dicht) return; dicht = true; s = sok; }
        klok.shutdownNow();
        if (s != null) try { s.close(); } catch (IOException e) { /* al dicht */ }
        if (laatste != null) meld(laatste);
    }

    private void meld(String nieuw) {
        Map<String, Object> m;
        synchronized (this) { staat = nieuw; m = Json.obj("staat", staat, "plek", plek, "duur", duur, "volume", volume); }
        melder.accept(m);
    }

    private synchronized void laad() {
        if (speelt >= 0) oud.add(speelt);
        speelt = -1;
        boolean live = Boolean.TRUE.equals(stuk.get("live"));
        Number begin = Json.num(stuk, "plek"), snel = Json.num(stuk, "snelheid");
        plek = live || begin == null ? 0 : begin.doubleValue();
        duur = 0;
        String url = Json.str(stuk, "url"), beeld = Json.str(stuk, "beeld");
        Map<String, Object> over = Json.obj("metadataType", live ? 0 : 3, "title", stuk.get("titel"), live ? "subtitle" : "artist", stuk.get("sub"));
        if (mag(beeld)) over.put("images", Json.list(Json.obj("url", beeld)));
        Map<String, Object> o = Json.obj("type", "LOAD", "sessionId", sessie, "autoplay", true, "currentTime", plek,
                "media", Json.obj("contentId", url, "contentUrl", url, "contentType", CastBericht.soort(url), "streamType", live ? "LIVE" : "BUFFERED", "metadata", over));
        if (!live && snel != null) o.put("playbackRate", snel);
        stuur(kanaal, GELUID, o);
        laadt = teller;
    }

    private void bericht(CastBericht b) {
        Map<String, Object> p;
        try { p = Json.asMap(Json.parse(b.tekst)); } catch (RuntimeException e) { return; }
        if (p == null) return;
        String soort = String.valueOf(p.get("type"));
        if (HART.equals(b.over)) { if ("PING".equals(soort)) stuur(b.van, HART, Json.obj("type", "PONG")); }
        else if (LIJN.equals(b.over)) { if ("CLOSE".equals(soort)) sluit("weg"); }
        else if (APPARAAT.equals(b.over)) { if ("LAUNCH_ERROR".equals(soort)) sluit("weg"); else if ("RECEIVER_STATUS".equals(soort)) apparaat(Json.map(p, "status")); }
        else if (GELUID.equals(b.over)) geluid(soort, p);
    }

    private void apparaat(Map<String, Object> st) {
        if (st == null) return;
        boolean begin = false, weg = false;
        synchronized (this) {
            Number v = Json.num(st, "volume", "level");
            if (v != null) volume = v.doubleValue();
            Map<String, Object> onze = null;
            for (Object a : Json.listAt(st, "applications")) if (SPELER.equals(Json.str(a, "appId"))) onze = Json.asMap(a);
            String k = Json.str(onze, "transportId");
            if (k == null) weg = kanaal != null; // iemand startte er iets anders
            else if (!k.equals(kanaal)) {
                if (kanaal != null) weg = true; // de speler is door een ander opnieuw gestart: die is nu de baas
                else { kanaal = k; sessie = Json.str(onze, "sessionId"); begin = true; }
            }
            if (begin) { stuur(kanaal, LIJN, Json.obj("type", "CONNECT")); laad(); }
        }
        if (weg) sluit("weg"); else meld(begin ? "laden" : staat);
    }

    private void geluid(String soort, Map<String, Object> p) {
        String nieuw = null;
        synchronized (this) {
            if ("LOAD_FAILED".equals(soort) || "INVALID_REQUEST".equals(soort)) { Number r = Json.num(p, "requestId"); if (r != null && r.intValue() == laadt) nieuw = "fout"; }
            else if ("MEDIA_STATUS".equals(soort)) {
                List<Object> l = Json.listAt(p, "status");
                if (l.isEmpty()) return;
                Object s = l.get(0);
                Number id = Json.num(s, "mediaSessionId"), t = Json.num(s, "currentTime"), d = Json.num(s, "media", "duration");
                if (id == null || oud.contains(id.intValue())) return;
                speelt = id.intValue();
                if (t != null && goed(t.doubleValue())) plek = t.doubleValue();
                if (d != null && goed(d.doubleValue())) duur = d.doubleValue();
                String ps = String.valueOf(Json.str(s, "playerState")), reden = Json.str(s, "idleReason");
                if ("PLAYING".equals(ps)) nieuw = "speelt";
                else if ("PAUSED".equals(ps)) nieuw = "pauze";
                else if ("BUFFERING".equals(ps) || "LOADING".equals(ps)) nieuw = "laden";
                else if ("FINISHED".equals(reden) || "ERROR".equals(reden) || "CANCELLED".equals(reden)) {
                    oud.add(speelt); // één keer melden
                    speelt = -1;
                    nieuw = "FINISHED".equals(reden) ? "klaar" : "ERROR".equals(reden) ? "fout" : "pauze";
                }
            }
        }
        if (nieuw != null) meld(nieuw);
    }

    private static boolean goed(double s) { return s >= 0 && s <= 30 * 86_400.0; }

    private static final class EigenApparaat implements X509TrustManager {
        @Override public void checkClientTrusted(X509Certificate[] c, String a) {}
        @Override public void checkServerTrusted(X509Certificate[] c, String a) {}
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }
}
