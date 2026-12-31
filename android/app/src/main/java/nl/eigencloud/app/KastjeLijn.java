package nl.eigencloud.app;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Semaphore;
import java.util.concurrent.SynchronousQueue;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * De lijn naar een kastje thuis. Zo'n kastje heeft geen domeinnaam en dus geen certificaat dat Android kent. Daarom luistert de app op een vast adres
 * op de telefoon zelf en stuurt hij alles daarvan versleuteld door naar het kastje. Of het echt jouw kastje is, ziet hij aan de vingerafdruk van het
 * certificaat, die hij bij het koppelen onthield: klopt die niet, dan gaat er niets heen.
 *
 * Voor de rest van de app is het daardoor een gewone cloud op een vast adres, ook als je router het kastje een ander adres geeft.
 */
final class KastjeLijn implements Closeable {
    /** Waar het kastje nu staat, en wat er te doen is als het daar niet blijkt te staan. */
    interface Plek {
        /** Een verbinding naar het kastje, nog zonder versleuteling. */
        Socket verbind(int ms) throws IOException;
        /** Waar het volgens de app staat. */
        String waar();
        /** Het lukte daar niet, of er stond een ander apparaat. Staat het kastje intussen ergens anders? */
        boolean verhuisd(String was);
    }

    private static final int WACHT = 5_000, SAMEN = 64, KOP = 16 * 1024;
    private static final SecureRandom TOEVAL = new SecureRandom();

    private final ServerSocket deur;
    private final String naam;
    private final SSLContext slot;
    private final Plek plek;
    private final Set<Socket> open = ConcurrentHashMap.newKeySet();
    private final Semaphore plaats = new Semaphore(SAMEN);
    private final ExecutorService werk = new ThreadPoolExecutor(0, Integer.MAX_VALUE, 20, TimeUnit.SECONDS, new SynchronousQueue<>(), r -> {
        Thread t = new Thread(r, "eigen-kastje");
        t.setDaemon(true);
        return t;
    });

    /** Lukt het adres op de telefoon niet, dan houdt een andere app het bezet: dan komt er een fout, en mag er niets naar dat adres. */
    KastjeLijn(InetAddress hier, int poort, String vinger, Plek plek) throws IOException {
        this.plek = plek;
        slot = slot(vinger);
        deur = new ServerSocket();
        try { deur.bind(new InetSocketAddress(hier, poort), SAMEN); } catch (IOException e) { deur.close(); throw e; }
        naam = hier.getHostAddress() + ":" + deur.getLocalPort();
        werk.execute(this::luister);
    }

    int poort() { return deur.getLocalPort(); }

    Plek plek() { return plek; }

    private SSLSocket kastje() throws IOException {
        String was = plek.waar();
        try { return binnen(plek.verbind(WACHT), slot); } catch (IOException e) {
            if (!plek.verhuisd(was)) throw e;
            return binnen(plek.verbind(WACHT), slot);
        }
    }

    private void luister() {
        while (!deur.isClosed()) {
            Socket s;
            try { s = deur.accept(); } catch (IOException e) { if (deur.isClosed()) return; continue; }
            if (!plaats.tryAcquire()) { sluit(s); continue; }
            open.add(s);
            werk.execute(() -> {
                try { gesprek(s); } catch (IOException | RuntimeException e) { /* de andere kant is weg */ } finally { sluit(s); open.remove(s); plaats.release(); }
            });
        }
    }

    private void gesprek(Socket s) throws IOException {
        s.setTcpNoDelay(true);
        s.setSoTimeout(60_000);
        byte[] begin = kop(s.getInputStream());
        if (begin == null) return;
        // Een website in je browser kan een eigen naam laten wijzen naar dit adres en zo doen alsof hij het kastje zelf is. Dan staat die naam in de vraag.
        if (!naam.equalsIgnoreCase(veld(begin, "host"))) { antwoord(s, 421); return; }
        SSLSocket kastje;
        try { kastje = kastje(); } catch (IOException e) { antwoord(s, 502); return; }
        open.add(kastje);
        try {
            s.setSoTimeout(0);
            kastje.setSoTimeout(0);
            OutputStream heen = kastje.getOutputStream();
            heen.write(begin);
            heen.flush();
            werk.execute(() -> { try { schuif(s.getInputStream(), heen); } catch (IOException e) { /* dicht */ } finally { sluit(kastje); sluit(s); } });
            schuif(kastje.getInputStream(), s.getOutputStream());
        } finally { sluit(kastje); open.remove(kastje); }
    }

    /** Het begin van het gesprek, tot en met de lege regel. null als er niets (meer) komt. */
    private static byte[] kop(InputStream in) throws IOException {
        ByteArrayOutputStream uit = new ByteArrayOutputStream();
        byte[] b = new byte[4096];
        for (int n; uit.size() < KOP && (n = in.read(b)) >= 0; ) {
            uit.write(b, 0, n);
            if (new String(uit.toByteArray(), StandardCharsets.ISO_8859_1).contains("\r\n\r\n")) return uit.toByteArray();
        }
        return uit.size() == 0 ? null : uit.toByteArray();
    }

    private static String veld(byte[] kop, String naam) {
        String s = new String(kop, StandardCharsets.ISO_8859_1);
        int eind = s.indexOf("\r\n\r\n");
        for (String r : (eind < 0 ? s : s.substring(0, eind)).split("\r\n")) if (r.regionMatches(true, 0, naam + ":", 0, naam.length() + 1)) return r.substring(naam.length() + 1).trim();
        return null;
    }

    /** Net als een webserver die zijn cloud niet bereikt: de app kent dat al en laat zien dat je cloud even weg is. */
    private static void antwoord(Socket s, int status) throws IOException {
        s.getOutputStream().write(("HTTP/1.1 " + status + " -\r\nContent-Length: 0\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n").getBytes(StandardCharsets.ISO_8859_1));
        s.shutdownOutput();
        s.setSoTimeout(1_000);
        byte[] b = new byte[8192];
        long tot = System.nanoTime() + 1_000_000_000L;
        try { while (System.nanoTime() < tot && s.getInputStream().read(b) >= 0) { /* anders gooit het netwerk ons antwoord weg */ } } catch (IOException e) { /* klaar */ }
    }

    private static void schuif(InputStream van, OutputStream naar) throws IOException {
        byte[] b = new byte[32 * 1024];
        for (int n; (n = van.read(b)) >= 0; ) { naar.write(b, 0, n); naar.flush(); }
    }

    /** Je telefoon wisselde van netwerk: wat nog openstaat hoort bij het oude. */
    void verbreek() { for (Socket s : open) sluit(s); }

    @Override public void close() {
        sluit(deur);
        verbreek();
        werk.shutdown();
    }

    private static void sluit(Closeable c) { try { c.close(); } catch (IOException | RuntimeException e) { /* was al dicht */ } }

    // ───────── Het certificaat ─────────

    static String vinger(X509Certificate c) throws CertificateException {
        try {
            StringBuilder s = new StringBuilder();
            for (byte b : MessageDigest.getInstance("SHA-256").digest(c.getEncoded())) s.append(String.format("%02x", b));
            return s.toString();
        } catch (GeneralSecurityException e) { throw new CertificateException(e); }
    }

    /** Alleen het certificaat met deze vingerafdruk. Een ander, hoe echt ook, is een ander kastje. */
    static SSLContext slot(String vinger) throws IOException {
        return slot(new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] keten, String soort) throws CertificateException { throw new CertificateException(); }
            @Override public void checkServerTrusted(X509Certificate[] keten, String soort) throws CertificateException {
                if (keten == null || keten.length == 0 || !MessageDigest.isEqual(vinger(keten[0]).getBytes(StandardCharsets.US_ASCII), vinger.getBytes(StandardCharsets.US_ASCII))) throw new CertificateException();
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        });
    }

    private static SSLContext slot(X509TrustManager t) throws IOException {
        try {
            SSLContext c = SSLContext.getInstance("TLS");
            c.init(null, new TrustManager[]{t}, TOEVAL);
            return c;
        } catch (GeneralSecurityException e) { throw new IOException(e); }
    }

    private static SSLSocket binnen(Socket kaal, SSLContext slot) throws IOException {
        SSLSocket s = null;
        try {
            kaal.setTcpNoDelay(true);
            kaal.setKeepAlive(true);
            kaal.setSoTimeout(WACHT);
            s = (SSLSocket) slot.getSocketFactory().createSocket(kaal, kaal.getInetAddress().getHostAddress(), kaal.getPort(), true);
            s.startHandshake(); // hier kijkt hij naar de vingerafdruk; pas daarna gaat er iets heen
            return s;
        } catch (IOException | RuntimeException e) {
            sluit(s == null ? kaal : s);
            throw e instanceof IOException ? (IOException) e : new IOException(e);
        }
    }

    private static String antwoord(SSLSocket s, String vraag) throws IOException {
        s.getOutputStream().write(vraag.getBytes(StandardCharsets.UTF_8));
        s.getOutputStream().flush();
        ByteArrayOutputStream uit = new ByteArrayOutputStream();
        byte[] b = new byte[4096];
        for (int n; uit.size() < KOP && (n = s.getInputStream().read(b)) >= 0; ) uit.write(b, 0, n);
        return new String(uit.toByteArray(), StandardCharsets.UTF_8);
    }

    /** Eén vraag aan precies dit kastje, nog voor het van iemand is. Heeft het een ander certificaat, dan gaat er niets heen. {@code wacht}: zo lang mag het antwoord duren. */
    static String stuur(Socket kaal, String vinger, String pad, String json, int wacht) throws IOException {
        SSLSocket s = binnen(kaal, slot(vinger));
        try {
            s.setSoTimeout(wacht);
            return antwoord(s, "POST " + pad + " HTTP/1.1\r\nHost: " + kaal.getInetAddress().getHostAddress() + "\r\nX-Eigen-Cloud: app\r\nContent-Type: application/json\r\nContent-Length: " + json.getBytes(StandardCharsets.UTF_8).length + "\r\nConnection: close\r\n\r\n" + json);
        } finally { sluit(s); }
    }

    /** Eerste kennismaking, nog voor het koppelen: welk certificaat hangt er, en wat zegt het kastje over zichzelf. Er gaat alleen een vraag heen die iedereen mag stellen. */
    static String[] kijk(Socket kaal) throws IOException {
        String[] vinger = new String[1];
        SSLSocket s = binnen(kaal, slot(new X509TrustManager() {
            @Override public void checkClientTrusted(X509Certificate[] keten, String soort) throws CertificateException { throw new CertificateException(); }
            @Override public void checkServerTrusted(X509Certificate[] keten, String soort) throws CertificateException {
                if (keten == null || keten.length == 0) throw new CertificateException();
                vinger[0] = vinger(keten[0]); // je krijgt de controlecode ervan te zien en zegt zelf of het klopt
            }
            @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
        }));
        try { return new String[]{vinger[0], antwoord(s, "GET /kastje-stand.json HTTP/1.1\r\nHost: " + kaal.getInetAddress().getHostAddress() + "\r\nConnection: close\r\n\r\n")}; } finally { sluit(s); }
    }
}
