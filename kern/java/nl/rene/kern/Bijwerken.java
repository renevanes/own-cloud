package nl.rene.kern;

import android.content.Context;
import org.json.JSONObject;

/**
 * Bijwerken voor elke app (kern 2.7.0): controleren, vanzelf downloaden en installeren, elk op een eigen draad, met
 * de uitkomst en de voortgang als JSON naar de interface (kern/web/script/bijwerken.js, {@code onUpdateStatus}).
 * De app geeft bij het starten één {@link Melder} (die de JSON naar de pagina stuurt die nu draait) en eventueel wat
 * er moet gebeuren als Android het recht om te installeren nog niet gaf ({@link #rechtVragen}).
 *
 * Wat naar de interface gaat ({@code state}): progress (kind, phase, done, total), web, apk (versionName, klaar,
 * vanzelf, reden), uptodate, busy, needs-permission, play, error (error, klaar, bewaard); {@code kind} = web of apk,
 * {@code manual} = de gebruiker vroeg het zelf.
 */
public final class Bijwerken {
    private Bijwerken() { }

    /** Stuurt een uitkomst (JSON) naar de interface die nu draait; null of geen pagina = niets. */
    public interface Melder { void meld(String json); }

    private static volatile Melder melder;
    private static volatile Runnable recht;

    /** De app geeft hoe een uitkomst bij de interface komt (naar de pagina die nu draait). */
    public static void melder(Melder m) { melder = m; }
    /** Wat er gebeurt als Android het recht om te installeren nog niet gaf (bijv. de instellingen openen). */
    public static void rechtVragen(Runnable r) { recht = r; }

    static void meld(String json) {
        Melder m = melder;
        if (m != null) try { m.meld(json); } catch (Throwable ignored) { }
    }

    /** Voortgang naar de interface (state "progress"), hooguit 5 keer per seconde. */
    public static Updater.Progress voortgang(String kind) {
        return new Updater.Throttle((ph, done, total) -> {
            try { meld(new JSONObject().put("state", "progress").put("kind", kind).put("phase", ph).put("done", done).put("total", total).toString()); }
            catch (Exception ignored) { }
        }, 200, System::currentTimeMillis);
    }

    // ---------- wanneer vanzelf kijken ----------

    /** Hoe vaak vanzelf kijken: elke keer als de app opengaat (hooguit eens per {@link #KIJK_MS}). */
    public static final long KIJK_MS = 30 * 60_000L;
    /** Vanzelf kijken: altijd, alleen via wifi of nooit (alleen met de hand). Standaard altijd (een app zonder keuze, zoals Tools, kijkt altijd). */
    public static final String KIJK_ALTIJD = "auto", KIJK_WIFI = "wifi", KIJK_HAND = "manual";

    public static String kijken(Context c) { return stand(Updater.keuze(c).getString("kijken", KIJK_ALTIJD)); }
    public static void kijkenZet(Context c, String stand) { Updater.keuze(c).edit().putString("kijken", stand(stand)).apply(); }
    /** Zuiver: een onbekende stand wordt altijd. */
    public static String stand(String s) { return KIJK_WIFI.equals(s) || KIJK_HAND.equals(s) ? s : KIJK_ALTIJD; }

    /** Zuiver: nu vanzelf kijken? Niet in de Play-versie, niet met de hand, niet op betaald netwerk bij wifi, hooguit eens per half uur. */
    public static boolean magKijken(String stand, boolean betaaldNet, boolean play, long nu, long laatst) {
        stand = stand(stand);
        if (play || KIJK_HAND.equals(stand)) return false;
        if (KIJK_WIFI.equals(stand) && betaaldNet) return false;
        return nu - laatst > KIJK_MS || nu < laatst;
    }

    /** Bij openen van de app: kijken als het mag (zie {@link #magKijken}). */
    public static void kijkVanzelf(Context c) {
        Context app = c.getApplicationContext();
        String stand = kijken(app);
        long nu = System.currentTimeMillis(), laatst = Updater.prefs(app).getLong("lastCheck", 0);
        // Eerst wat goedkoop is (op de hoofddraad): het netwerk alleen bekijken als het ertoe doet
        if (Updater.viaPlay(app) || KIJK_HAND.equals(stand) || !magKijken(stand, false, false, nu, laatst)) return;
        if (KIJK_WIFI.equals(stand) && Updater.betaaldNet(app)) return;
        controleer(app, false);
    }

    // ---------- controleren ----------

    /** Controleren op een eigen draad; daarna vanzelf downloaden als er een nieuwe app is en dat mag. */
    public static void controleer(Context c, boolean handmatig) {
        Context app = c.getApplicationContext();
        new Thread(Kern.veilig(() -> {
            JSONObject r;
            try { r = Updater.check(app, voortgang("web"), handmatig); }
            catch (Throwable t) { r = fout("Controleren op updates mislukt"); }
            try { r.put("kind", "web").put("manual", handmatig); } catch (Exception ignored) { }
            meld(r.toString());
            try {
                if ("apk".equals(r.optString("state")) && !r.optBoolean("klaar") && Updater.magVanzelf(app)) vanzelf(app, r.optString("versionName"));
            } catch (Throwable t) { Kern.log(app, "UPDATE", "vanzelf downloaden mislukt (" + t.getClass().getSimpleName() + ")"); }
        }), "update-controle").start();
    }

    // ---------- vanzelf downloaden ----------

    /** Vanzelf downloaden op een eigen draad (gaat door als het scherm uitgaat). */
    public static void vanzelf(Context c, String versie) {
        Context app = c.getApplicationContext();
        new Thread(Doorwerken.door("update-vanzelf", () -> vanzelfHier(app, versie)), "update-vanzelf").start();
    }

    /** Op deze draad vanzelf downloaden (ook vanuit een dagelijkse taak); een lopende download meldt zelf. */
    public static void vanzelfHier(Context c, String versie) {
        String reden = Updater.vanzelfNu(c, voortgang("apk"));
        if ("bezig".equals(reden)) return;
        JSONObject k = Updater.klaar(c);
        String uit = naVanzelf(reden, k == null ? null : k.optString("versionName"), versie);
        if (uit != null) meld(uit);
    }

    /** Zuiver: wat de interface hoort na vanzelf downloaden; null = niets gedaan (uit, geen netwerk, pauze of al bij). */
    public static String naVanzelf(String reden, String klaarVersie, String versie) {
        if (klaarVersie == null && reden == null) return null;
        try {
            JSONObject r = new JSONObject().put("state", "apk").put("kind", "apk").put("vanzelf", true)
                    .put("versionName", klaarVersie != null ? klaarVersie : versie == null ? "" : versie);
            if (klaarVersie != null) r.put("klaar", true);
            if (reden != null) r.put("reden", reden);
            return r.toString();
        } catch (Exception e) { return null; }
    }

    // ---------- installeren ----------

    /** De nieuwe app downloaden (als hij nog niet klaarstaat) en installeren, op een eigen draad. */
    public static void installeer(Context c) {
        Context app = c.getApplicationContext();
        new Thread(Doorwerken.door("update-installatie", () -> {
            String probleem;
            try { probleem = Updater.downloadAndInstall(app, voortgang("apk")); }
            catch (OutOfMemoryError e) { probleem = "Te weinig geheugen voor de update"; }
            catch (Throwable t) { probleem = "Update mislukt: " + (t.getMessage() == null ? t.getClass().getSimpleName() : t.getMessage()); }
            if ("needs-permission".equals(probleem)) {
                Runnable r = recht;
                if (r != null) Doorwerken.handler().post(Kern.veilig(r));
            }
            boolean fout = probleem != null && !"busy".equals(probleem) && !"uptodate".equals(probleem) && !"needs-permission".equals(probleem);
            JSONObject k = fout ? Updater.klaar(app) : null;
            String uit = naInstalleren(probleem, k == null ? null : k.optString("versionName"));
            if (uit != null) meld(uit);
        }), "update-installatie").start();
    }

    /**
     * Zuiver: wat de interface hoort na installeren; null = de installatie loopt (Android meldt zelf, via het
     * installatiescherm van de app). {@code klaarVersie}: de download staat nog klaar (alleen nog installeren).
     */
    public static String naInstalleren(String probleem, String klaarVersie) {
        if (probleem == null) return null;
        try {
            if ("busy".equals(probleem)) return new JSONObject().put("state", "busy").put("kind", "apk").toString();
            if ("uptodate".equals(probleem)) return new JSONObject().put("state", "uptodate").put("kind", "apk").put("manual", true).toString();
            if ("needs-permission".equals(probleem)) return new JSONObject().put("state", "needs-permission").put("kind", "apk").toString();
            JSONObject e = fout(probleem).put("kind", "apk");
            if (klaarVersie != null) e.put("klaar", klaarVersie).put("bewaard", true);
            return e.toString();
        } catch (Exception e) { return null; }
    }

    static JSONObject fout(String tekst) {
        JSONObject r = new JSONObject();
        try { r.put("state", "error").put("error", tekst); } catch (Exception ignored) { }
        return r;
    }
}
