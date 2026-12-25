package nl.eigencloud.core;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.security.KeyStore;
import java.util.Map;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;

/** De lijn met een Chromecast, tegen een nagebootst apparaat met een eigen certificaat. */
public class CastTest {
    static final BlockingQueue<CastBericht> binnen = new LinkedBlockingQueue<>();
    static final BlockingQueue<Map<String, Object>> stand = new LinkedBlockingQueue<>();
    static SSLSocket lijn;

    static Map<String, Object> wacht(String type) throws Exception {
        for (long tot = System.nanoTime() + 10_000_000_000L; System.nanoTime() < tot; ) {
            CastBericht b = binnen.poll(200, TimeUnit.MILLISECONDS);
            if (b == null) continue;
            Map<String, Object> m = Json.parseObject(b.tekst);
            if (type.equals(m.get("type"))) { m.put("naar", b.naar); return m; }
        }
        throw new IllegalStateException("geen " + type);
    }

    static Map<String, Object> tot(String staat) throws Exception {
        for (long tot = System.nanoTime() + 10_000_000_000L; System.nanoTime() < tot; ) { Map<String, Object> m = stand.poll(200, TimeUnit.MILLISECONDS); if (m != null && staat.equals(m.get("staat"))) return m; }
        throw new IllegalStateException("nooit " + staat);
    }

    static void zeg(String over, Object o) throws IOException { synchronized (lijn) { new CastBericht("web-1", "sender-0", "urn:x-cast:com.google.cast." + over, Json.stringify(o)).schrijf(lijn.getOutputStream()); } }

    static void media(int id, String staat, double plek, String reden) throws IOException {
        Map<String, Object> s = Json.obj("mediaSessionId", id, "playerState", staat, "currentTime", plek, "media", Json.obj("duration", 90));
        if (reden != null) s.put("idleReason", reden);
        zeg("media", Json.obj("type", "MEDIA_STATUS", "status", Json.list(s)));
    }

    public static void main(String[] args) {
        T.main("CastTest", () -> {
            ByteArrayOutputStream b = new ByteArrayOutputStream();
            String lang = "é".repeat(300);
            new CastBericht("a", "b", "c", lang).schrijf(b);
            CastBericht terug = CastBericht.lees(new ByteArrayInputStream(b.toByteArray()));
            T.check(terug.van.equals("a") && terug.naar.equals("b") && terug.over.equals("c") && terug.tekst.equals(lang), "heen en terug");
            T.throwsWith("te groot", () -> CastBericht.lees(new ByteArrayInputStream(new byte[]{1, 0, 0, 0})), "te groot");
            T.throwsWith("Kapot", () -> CastBericht.lees(new ByteArrayInputStream(new byte[]{0, 0, 0, 3, 0x12, 0x7f, 1})), "kapot");
            T.eq("audio/mp4", CastBericht.soort("https://a.example/x.M4A?u=1"), "soort");
            T.check(CastLijn.mag("https://a.example/1.mp3") && !CastLijn.mag("https://ik:geheim@a.example/1.mp3") && !CastLijn.mag("/api/podcasts/1") && !CastLijn.mag("blob:https://a.example/1"), "alleen openbare adressen");
            T.throwsWith("eigen netwerk", () -> new CastLijn(InetAddress.getByName("8.8.8.8"), 8009, m -> { }), "nooit internet");

            File ks = new File(System.getProperty("build.dir"), "cast.p12");
            ks.delete();
            new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-keyalg", "RSA", "-alias", "a", "-dname", "CN=tv", "-storetype", "PKCS12", "-storepass", "proefproef", "-keystore", ks.getPath()).inheritIO().start().waitFor();
            KeyStore k = KeyStore.getInstance("PKCS12");
            try (InputStream in = new FileInputStream(ks)) { k.load(in, "proefproef".toCharArray()); }
            KeyManagerFactory f = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            f.init(k, "proefproef".toCharArray());
            SSLContext ctx = SSLContext.getInstance("TLS");
            ctx.init(f.getKeyManagers(), null, null);
            SSLServerSocket tv = (SSLServerSocket) ctx.getServerSocketFactory().createServerSocket(0, 5, InetAddress.getLoopbackAddress());
            Thread t = new Thread(() -> {
                try { while (true) { lijn = (SSLSocket) tv.accept(); try { while (true) binnen.add(CastBericht.lees(lijn.getInputStream())); } catch (IOException e) { /* volgende */ } } } catch (IOException e) { /* klaar */ }
            });
            t.setDaemon(true);
            t.start();

            CastLijn c = new CastLijn(InetAddress.getLoopbackAddress(), tv.getLocalPort(), stand::add);
            c.speel(Json.obj("url", "https://a.example/1.mp3", "titel", "Zee", "sub", "Ochtend", "beeld", "/api/geheim", "live", false, "plek", 12, "snelheid", 1.5));
            T.eq("CC1AD845", wacht("LAUNCH").get("appId"), "de standaardspeler");
            Object app = Json.obj("type", "RECEIVER_STATUS", "status", Json.obj("volume", Json.obj("level", 0.4), "applications", Json.list(Json.obj("appId", "CC1AD845", "transportId", "web-1", "sessionId", "s1"))));
            zeg("receiver", app);
            Map<String, Object> laad = wacht("LOAD");
            T.check("web-1".equals(laad.get("naar")) && "https://a.example/1.mp3".equals(Json.str(laad, "media", "contentUrl")) && Json.num(laad, "currentTime").intValue() == 12 && Json.num(laad, "playbackRate").doubleValue() == 1.5, "laden vanaf je plek: " + Json.stringify(laad));
            T.check(Json.path(laad, "media", "metadata", "images") == null, "geen adres van je eigen cloud");
            media(1, "PLAYING", 13, null);
            Map<String, Object> s = tot("speelt");
            T.check(Json.num(s, "plek").intValue() == 13 && Json.num(s, "duur").intValue() == 90 && Json.num(s, "volume").doubleValue() == 0.4, "stand: " + Json.stringify(s));
            c.naar(40); Map<String, Object> z = wacht("SEEK");
            T.check(Json.num(z, "currentTime").intValue() == 40 && Json.num(z, "mediaSessionId").intValue() == 1, "spoelen");
            c.pauze(); wacht("PAUSE"); c.volume(3); T.eq(1, Json.num(wacht("SET_VOLUME"), "volume", "level").intValue(), "volume begrensd");
            zeg("tp.heartbeat", Json.obj("type", "PING")); wacht("PONG");
            media(1, "IDLE", 0, "FINISHED"); tot("klaar");
            // Het volgende stuk op dezelfde lijn; wat nog over het vorige binnenkomt telt niet.
            c.speel(Json.obj("url", "https://a.example/2.mp3", "titel", "Twee", "live", true)); T.eq("LIVE", Json.str(wacht("LOAD"), "media", "streamType"), "live");
            stand.clear(); media(1, "PLAYING", 80, null); media(2, "BUFFERING", 0, null); tot("laden"); T.check(stand.stream().noneMatch(m -> "speelt".equals(m.get("staat"))), "oud bericht");
            c.stop(); T.eq("s1", wacht("STOP").get("sessionId"), "daar ook uit");

            stand.clear();
            CastLijn d = new CastLijn(InetAddress.getLoopbackAddress(), tv.getLocalPort(), stand::add);
            d.speel(Json.obj("url", "https://a.example/3.mp3")); wacht("LAUNCH"); zeg("receiver", app);
            Number nr = Json.num(wacht("LOAD"), "requestId"); zeg("media", Json.obj("type", "LOAD_FAILED", "requestId", nr)); tot("fout");
            zeg("receiver", Json.obj("type", "RECEIVER_STATUS", "status", Json.obj("applications", Json.list(Json.obj("appId", "ANDERS"))))); tot("weg");
            tv.close();
        });
    }
}
