package nl.eigencloud.app;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.KeyStore;
import java.security.cert.X509Certificate;
import java.util.Arrays;
import java.util.concurrent.atomic.AtomicInteger;

import javax.net.ssl.KeyManagerFactory;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLServerSocket;
import javax.net.ssl.SSLSocket;

/** De lijn van de app naar een kastje thuis, tegen een nagebootst kastje met een echt eigen certificaat. */
public final class KastjeLijnTest {
    private static final InetAddress HIER = adres("127.0.77.9");

    private static InetAddress adres(String s) { try { return InetAddress.getByName(s); } catch (IOException e) { throw new AssertionError(e); } }

    private static void waar(boolean b, String wat) { if (!b) throw new AssertionError(wat); }

    /** Zoals Caddy op het kastje: antwoordt op elke vraag met wat er binnenkwam, tot de ander ophangt. */
    private static final class Nagebootst implements AutoCloseable {
        final SSLServerSocket deur;
        final String vinger;
        final AtomicInteger vragen = new AtomicInteger();
        volatile String gehoord = "";
        volatile boolean bezet;

        Nagebootst(File map, String naam) throws Exception {
            File p12 = new File(map, naam + ".p12");
            Process p = new ProcessBuilder(System.getProperty("java.home") + "/bin/keytool", "-genkeypair", "-alias", "k", "-keyalg", "EC", "-dname", "CN=eigencloud.local", "-validity", "9000",
                    "-storetype", "PKCS12", "-keystore", p12.getPath(), "-storepass", "geheim123").redirectErrorStream(true).start();
            p.getInputStream().readAllBytes();
            waar(p.waitFor() == 0, "keytool");
            KeyStore ks = KeyStore.getInstance("PKCS12");
            try (InputStream in = new FileInputStream(p12)) { ks.load(in, "geheim123".toCharArray()); }
            KeyManagerFactory km = KeyManagerFactory.getInstance(KeyManagerFactory.getDefaultAlgorithm());
            km.init(ks, "geheim123".toCharArray());
            SSLContext c = SSLContext.getInstance("TLS");
            c.init(km.getKeyManagers(), null, null);
            vinger = KastjeLijn.vinger((X509Certificate) ks.getCertificate("k"));
            deur = (SSLServerSocket) c.getServerSocketFactory().createServerSocket(0, 50, InetAddress.getLoopbackAddress());
            Thread t = new Thread(() -> { while (!deur.isClosed()) try { SSLSocket s = (SSLSocket) deur.accept(); Thread w = new Thread(() -> gesprek(s)); w.setDaemon(true); w.start(); } catch (IOException e) { return; } });
            t.setDaemon(true);
            t.start();
        }

        private void gesprek(SSLSocket s) {
            try (s) {
                byte[] b = new byte[65536];
                int n = s.getInputStream().read(b);
                if (n <= 0) return;
                vragen.incrementAndGet();
                String vraag = new String(b, 0, n, StandardCharsets.UTF_8);
                if (vraag.startsWith("GET /kastje-stand.json ")) { s.getOutputStream().write("HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"fase\":\"klaar\"}".getBytes(StandardCharsets.UTF_8)); return; }
                if (vraag.startsWith("POST /kastje/aanmelden ")) { gehoord = vraag; s.getOutputStream().write((bezet ? "HTTP/1.1 409 Conflict\r\nConnection: close\r\n\r\n{\"fout\":\"bezet\"}" : "HTTP/1.1 200 OK\r\nConnection: close\r\n\r\n{\"ok\":true}").getBytes(StandardCharsets.UTF_8)); return; }
                for (; n > 0; n = s.getInputStream().read(b)) { s.getOutputStream().write(b, 0, n); s.getOutputStream().flush(); }
            } catch (IOException e) { /* de proef hing op */ }
        }

        @Override public void close() throws IOException { deur.close(); }
    }

    private static final class Plek implements KastjeLijn.Plek {
        volatile int poort, nieuw;
        volatile int gezocht;

        Plek(int poort) { this.poort = poort; }

        @Override public Socket verbind(int ms) throws IOException { return new Socket(InetAddress.getLoopbackAddress(), poort); }
        @Override public String waar() { return String.valueOf(poort); }
        @Override public boolean verhuisd(String was) { gezocht++; if (nieuw == 0) return false; poort = nieuw; return true; }
    }

    private static String vraag(KastjeLijn l, String host, byte[] lijf) throws IOException {
        try (Socket s = new Socket(HIER, l.poort())) {
            s.setSoTimeout(10_000);
            byte[] kop = ("POST /x HTTP/1.1\r\nHost: " + host + "\r\nContent-Length: " + lijf.length + "\r\n\r\n").getBytes(StandardCharsets.UTF_8);
            Thread t = new Thread(() -> { try { s.getOutputStream().write(kop); s.getOutputStream().write(lijf); s.getOutputStream().flush(); } catch (IOException e) { /* geweigerd */ } });
            t.start();
            ByteArrayOutputStream uit = new ByteArrayOutputStream();
            byte[] b = new byte[65536];
            int alles = kop.length + lijf.length;
            for (int n; uit.size() < alles && (n = s.getInputStream().read(b)) >= 0; ) uit.write(b, 0, n);
            return new String(uit.toByteArray(), StandardCharsets.ISO_8859_1);
        }
    }

    public static void main(String[] args) throws Exception {
        File map = Files.createTempDirectory("kastje").toFile();
        try (Nagebootst mijn = new Nagebootst(map, "mijn"); Nagebootst ander = new Nagebootst(map, "ander")) {
            Plek plek = new Plek(mijn.deur.getLocalPort());
            try (KastjeLijn l = new KastjeLijn(HIER, 0, mijn.vinger, plek)) {
                String host = "127.0.77.9:" + l.poort();
                byte[] foto = new byte[3_000_000];
                Arrays.fill(foto, (byte) 'f');
                String terug = vraag(l, host, foto);
                waar(terug.startsWith("POST /x") && terug.endsWith("ffff") && terug.length() > 3_000_000, "alles heen en weer terug, ook een grote foto");
                waar(plek.gezocht == 0, "dan hoeft er niet gezocht te worden");

                int was = mijn.vragen.get();
                waar(vraag(l, "kwaad.nl:" + l.poort(), new byte[0]).startsWith("HTTP/1.1 421 "), "een website met een eigen naam komt er niet in");
                waar(mijn.vragen.get() == was, "en het kastje hoort er niets van");

                // De deur is van ons: een andere app kan er niet naast gaan zitten.
                try (KastjeLijn dubbel = new KastjeLijn(HIER, l.poort(), mijn.vinger, plek)) { throw new AssertionError("de poort was al bezet"); } catch (IOException e) { /* zoals het hoort */ }

                // Op het adres van het kastje zit nu een ander apparaat: niets heen, ook geen inlog.
                plek.poort = ander.deur.getLocalPort();
                waar(vraag(l, host, new byte[10]).startsWith("HTTP/1.1 502 "), "een ander certificaat is een ander kastje");
                waar(ander.vragen.get() == 0 && plek.gezocht == 1, "dat andere apparaat kreeg niets te horen, en de app ging zoeken");

                // De router gaf het kastje een ander adres: de app vindt het en gaat door.
                plek.nieuw = mijn.deur.getLocalPort();
                waar(vraag(l, host, "hallo".getBytes(StandardCharsets.UTF_8)).endsWith("hallo"), "verhuisd en teruggevonden");

                // Wisselen van netwerk: wat openstond gaat dicht, een nieuwe vraag werkt meteen.
                try (Socket s = new Socket(HIER, l.poort())) {
                    s.setSoTimeout(5_000);
                    s.getOutputStream().write(("GET / HTTP/1.1\r\nHost: " + host + "\r\n\r\n").getBytes(StandardCharsets.UTF_8));
                    waar(s.getInputStream().read(new byte[4096]) > 0, "antwoord");
                    l.verbreek();
                    int n;
                    try { n = s.getInputStream().read(); } catch (IOException e) { n = -1; }
                    waar(n == -1, "de oude lijn is dicht");
                }
                waar(vraag(l, host, "ook".getBytes(StandardCharsets.UTF_8)).endsWith("ook"), "en daarna weer gewoon");
            }
            String[] k = KastjeLijn.kijk(new Socket(InetAddress.getLoopbackAddress(), mijn.deur.getLocalPort()));
            waar(k[0].equals(mijn.vinger) && k[1].contains("\"fase\""), "kennismaken: het certificaat en wat het kastje zegt");

            // Aanmelden: het adres en de code gaan alleen naar het kastje waarvan jij de controlecode zag.
            int gehoord = ander.vragen.get();
            try { KastjeLijn.stuur(new Socket(InetAddress.getLoopbackAddress(), ander.deur.getLocalPort()), mijn.vinger, "/kastje/aanmelden", "{\"code\":\"geheim\"}", 5_000); throw new AssertionError("een ander kastje kreeg de code"); } catch (IOException e) { waar(ander.vragen.get() == gehoord, "het andere kastje hoorde niets"); }
            String[] uit = new String[2];
            for (int i = 0; i < 2; i++) { mijn.bezet = i == 1; uit[i] = String.valueOf(KastjeRegel.aangemeld(KastjeLijn.stuur(new Socket(InetAddress.getLoopbackAddress(), mijn.deur.getLocalPort()), mijn.vinger, "/kastje/aanmelden", "{\"code\":\"één\"}", 5_000))); }
            waar(uit[0].equals("null") && uit[1].equals("bezet"), "gelukt, en daarna al van iemand");
            waar(mijn.gehoord.contains("\r\nX-Eigen-Cloud: app\r\n") && mijn.gehoord.endsWith("\r\n\r\n{\"code\":\"één\"}") && !mijn.gehoord.contains("Origin"), "zoals het kastje het vraagt");
        }
    }
}
