package nl.eigencloud.app;

import java.io.ByteArrayInputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Map;

/** Waar een wachtwoord ingevuld mag worden, en dat alleen een echte pdf telt. */
public final class FactuurRegelsTest {
    static void check(boolean ok, String wat) { if (!ok) throw new AssertionError(wat); }

    static final class Verbinding extends HttpURLConnection {
        final int code;
        final String locatie, inhoud;
        boolean dicht;

        Verbinding(String url, int code, String locatie, String inhoud) throws java.io.IOException { super(new URL(url)); this.code = code; this.locatie = locatie; this.inhoud = inhoud; }
        @Override public int getResponseCode() { return code; }
        @Override public String getHeaderField(String naam) { return "Location".equals(naam) ? locatie : "Content-Disposition".equals(naam) ? "attachment; filename=F2026.pdf" : null; }
        @Override public Map<String, List<String>> getHeaderFields() { return Collections.emptyMap(); }
        @Override public InputStream getInputStream() { return new ByteArrayInputStream(inhoud.getBytes(StandardCharsets.UTF_8)); }
        @Override public void disconnect() { dicht = true; }
        @Override public boolean usingProxy() { return false; }
        @Override public void connect() { }
    }

    static final class Website implements FactuurRegels.Bron {
        int code = 200, pdfs;
        String locatie, inhoud = "%PDF-1.4\nvoorbeeld", naam;
        final List<Verbinding> open = new ArrayList<>();

        @Override public HttpURLConnection open(String url) throws java.io.IOException { Verbinding h = new Verbinding(url, code, locatie, inhoud); open.add(h); return h; }
        @Override public String cookie(String url) { return null; }
        @Override public void zetCookie(String url, String waarde) { }
        @Override public boolean neem(byte[] b, String n) { naam = n; pdfs++; return true; }
        boolean haal() throws Exception { return FactuurRegels.haal("https://leverancier.test/f.pdf", null, null, "test", this); }
    }

    public static void main(String[] args) throws Exception {
        List<String> kpn = List.of("kpn.com");
        for (String goed : new String[]{"https://kpn.com", "https://mijn.zakelijk.kpn.com/login?x=1", "HTTPS://Mijn.KPN.com:443/a|b"}) check(FactuurRegels.eigenSite(goed, kpn), goed);
        for (String fout : new String[]{null, "", "http://kpn.com/", "https://kpn.com.kwaad.test/", "https://nepkpn.com/", "https://kpn.com@kwaad.test/", "https://kwaad.test\\@kpn.com/", "https://kwaad.test/kpn.com", "https://kwaad.test#.kpn.com",
                "javascript:https://kpn.com", "about:blank", "https://kwaad.test?|.kpn.com"}) check(!FactuurRegels.eigenSite(fout, kpn), "geweigerd: " + fout);
        check(!FactuurRegels.eigenSite("https://kpn.com", List.of()) && !FactuurRegels.eigenSite("https://kpn.com", List.of("")), "zonder domein nergens");
        String js = FactuurRegels.vulJs("wachtwoord", "a\"b\\c</script>\u2028", "{}", "https://Mijn.kpn.com:443/x");
        check(js.startsWith("(location.origin===\"https://mijn.kpn.com\"?") && js.contains("a\\\"b\\\\c") && !js.contains("\u2028"), js);
        check(FactuurRegels.vulJs("wachtwoord", "geheim", "{}", "http://kpn.com").indexOf("geheim") < 0, "zonder https komt het wachtwoord niet in het script");

        check("Factuur 12.pdf".equals(FactuurRegels.naamUit("attachment; filename=\"Factuur 12.pdf\"")) && "é1.pdf".equals(FactuurRegels.naamUit("attachment; filename=x.pdf; filename*=UTF-8''%C3%A91.pdf")), "naam uit de kop");
        check(FactuurRegels.naamUit("attachment; filename=\"../../x\"").indexOf('/') < 0 && FactuurRegels.naamUit(null).isEmpty(), "geen mappen in een naam");
        check("F-2026.pdf".equals(FactuurRegels.naamUitAdres("https://x.nl/a/F-2026.pdf?t=1")) && FactuurRegels.naamUitAdres("https://x.nl/download").isEmpty(), "naam uit het adres");

        String kenmerk = "acct_1Ab/live_YWNjdF8xQWI,x-_0200a", pdf = "https://pay.stripe.com/invoice/" + kenmerk + "/pdf?s=";
        check((pdf + "ap").equals(FactuurRegels.stripePdf("https://invoice.stripe.com/i/" + kenmerk + "?s=ap")) && (pdf + "il").equals(FactuurRegels.stripePdf("https://invoice.stripe.com/i/" + kenmerk + "?s=il&x=1")), "factuurpagina van Stripe");
        check((pdf + "ap").equals(FactuurRegels.stripePdf("https://invoice.stripe.com/i/" + kenmerk)) && (pdf + "ap").equals(FactuurRegels.stripePdf(pdf + "ap")), "zonder vraagdeel, en de pdf zelf");
        for (String fout : new String[]{null, "", "http://invoice.stripe.com/i/" + kenmerk, "https://invoice.stripe.com.kwaad.test/i/" + kenmerk, "https://kwaad.test/?https://invoice.stripe.com/i/" + kenmerk, "https://billing.stripe.com/p/session/x", "https://invoice.stripe.com/i/acct_1Ab/../x"})
            check(FactuurRegels.stripePdf(fout) == null, "geen factuurpagina: " + fout);

        Website w = new Website();
        check(w.haal() && w.pdfs == 1 && "F2026.pdf".equals(w.naam), "een pdf");
        Website stripe = new Website();
        check(FactuurRegels.haal("https://invoice.stripe.com/i/" + kenmerk + "?s=ap", null, null, "test", stripe) && stripe.open.get(0).getURL().toString().equals(pdf + "ap"), "de pdf achter de factuurpagina");
        w.code = 404; check(!w.haal(), "404");
        w.code = 200; w.inhoud = "<html>Inloggen</html>"; check(!w.haal() && w.pdfs == 1, "een inlogpagina is geen pdf");
        w.code = 302; w.locatie = "http://leverancier.test/f.pdf"; int voor = w.open.size(); check(!w.haal() && w.open.size() == voor + 1, "niet verder zonder https");
        w.locatie = "https://leverancier.test/lus"; voor = w.open.size(); check(!w.haal() && w.open.size() == voor + 6, "een rondje houdt op");
        check(w.open.stream().allMatch(v -> v.dicht), "alles weer dicht");
    }
}
