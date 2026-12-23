package nl.rene.kern;

import org.json.JSONObject;

/** Bijwerken (kern 2.7.0): wanneer vanzelf kijken, en wat de interface hoort na vanzelf downloaden en installeren. */
public class BijwerkenTest {
    static void check(boolean ok, String reason) { if (!ok) throw new AssertionError(reason); }
    public static void main(String[] args) throws Exception {
        long nu = 10_000_000L, lang = nu - Bijwerken.KIJK_MS - 1, kort = nu - 60_000L;
        check(Bijwerken.magKijken("auto", true, false, nu, lang), "altijd: ook op betaald netwerk na een half uur");
        check(!Bijwerken.magKijken("auto", false, false, nu, kort), "hooguit eens per half uur");
        check(!Bijwerken.magKijken("auto", false, true, nu, lang), "Play-versie: nooit zelf");
        check(!Bijwerken.magKijken("manual", false, false, nu, lang), "met de hand: nooit vanzelf");
        check(!Bijwerken.magKijken("wifi", true, false, nu, lang), "alleen wifi: niet op betaald netwerk");
        check(Bijwerken.magKijken("wifi", false, false, nu, lang), "alleen wifi: wel op wifi");
        check(Bijwerken.magKijken("auto", false, false, nu, nu + 3_600_000L), "klok teruggezet: toch kijken");
        check("auto".equals(Bijwerken.stand(null)) && "auto".equals(Bijwerken.stand("raar")) && "wifi".equals(Bijwerken.stand("wifi")), "onbekende stand = altijd");

        check(Bijwerken.naVanzelf(null, null, "1.2") == null, "niets gedaan: niets melden");
        JSONObject k = new JSONObject(Bijwerken.naVanzelf(null, "1.3", "1.2"));
        check("apk".equals(k.getString("state")) && k.getBoolean("klaar") && k.getBoolean("vanzelf") && "1.3".equals(k.getString("versionName")) && !k.has("reden"), "klaar: " + k);
        JSONObject m = new JSONObject(Bijwerken.naVanzelf("geen ruimte", null, "1.2"));
        check(!m.has("klaar") && "geen ruimte".equals(m.getString("reden")) && "1.2".equals(m.getString("versionName")), "mislukt: " + m);

        check(Bijwerken.naInstalleren(null, null) == null, "installatie loopt: Android meldt zelf");
        check("busy".equals(new JSONObject(Bijwerken.naInstalleren("busy", null)).getString("state")), "bezig");
        JSONObject u = new JSONObject(Bijwerken.naInstalleren("uptodate", null));
        check("uptodate".equals(u.getString("state")) && u.getBoolean("manual"), "al bij: " + u);
        check("needs-permission".equals(new JSONObject(Bijwerken.naInstalleren("needs-permission", "1.3")).getString("state")), "recht nodig");
        JSONObject f = new JSONObject(Bijwerken.naInstalleren("Update mislukt", "1.3"));
        check("error".equals(f.getString("state")) && "apk".equals(f.getString("kind")) && "1.3".equals(f.getString("klaar")) && f.getBoolean("bewaard"), "fout met bewaarde download: " + f);
        JSONObject g = new JSONObject(Bijwerken.naInstalleren("Update mislukt", null));
        check(!g.has("klaar") && "Update mislukt".equals(g.getString("error")), "fout zonder download: " + g);
        System.out.println("BijwerkenTest OK");
    }
}
