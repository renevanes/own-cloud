package nl.eigencloud.app;

import android.app.ActivityManager;
import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.Context;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.provider.MediaStore;

import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.function.Consumer;

import nl.eigencloud.core.Json;

/**
 * Loopt op deze telefoon na wat alleen de app zelf kan zien: komt hij ook bij je cloud als je hem niet open hebt, laat Android hem werken, staan je
 * nieuwste foto's er echt, en staat er in je agenda-app en contacten-app hetzelfde als in je cloud. De rest doet de pagina (web/features/zelfcontrole.js).
 *
 * Er wordt alleen gelezen en vergeleken. Vooraf laat hij de app zijn gewone ronde doen; verder verandert er niets, ook niet in je agenda of foto's.
 */
final class Zelfcontrole {
    private Zelfcontrole() {}

    /** Wanneer Android de app zelf liet werken, en de uitslag van je herstelblad in Beheer. Horen bij de telefoon, niet bij één cloud. */
    static final String RONDES = "zelf.rondes", BLAD = "zelf.blad";
    /** Zoveel van de nieuwste foto's; heel grote niet, die kosten te veel tijd. */
    private static final int FOTOS = 40;
    private static final long TE_GROOT = 200_000_000;
    private static final long WACHT_MS = 60_000;

    private static final AtomicBoolean BEZIG = new AtomicBoolean();

    /** Een ronde die Android zelf startte ({@link SyncJob}). */
    static void ronde(Context c) { Prefs.setStr(c, RONDES, ZelfRegels.erbij(Prefs.str(c, RONDES), System.currentTimeMillis())); }

    /** {@code naarPagina} krijgt elke uitkomst zodra die er is, en aan het eind {klaar: true}. */
    static void start(Context c, Consumer<Object> naarPagina) {
        if (!BEZIG.compareAndSet(false, true)) return; // loopt al: de pagina krijgt die uitkomsten
        new Thread(() -> {
            try {
                doe(c, d -> naarPagina.accept(Json.obj("type", "zelfcontrole", "deel", d)));
            } finally {
                BEZIG.set(false);
                naarPagina.accept(Json.obj("type", "zelfcontrole", "klaar", true));
            }
        }, "eigen-zelfcontrole").start();
    }

    private interface Kijk { Map<String, Object> na() throws IOException; }

    private static void doe(Context c, Consumer<Map<String, Object>> meld) {
        CloudApi api = CloudApi.fromApp(c);
        Map<String, Object> lijn = veilig("verbinding", () -> verbinding(api));
        meld.accept(lijn);
        meld.accept(veilig("achtergrond", () -> achtergrond(c)));
        if (!"goed".equals(lijn.get("stand"))) { // zonder cloud valt er niets te vergelijken
            for (String id : new String[] {"fotos", "agenda", "contacten"}) meld.accept(ZelfRegels.deel(id, "later", "verbinding"));
            return;
        }
        long begin = System.currentTimeMillis();
        SyncJob.runNow(c);
        meld.accept(veilig("fotos", () -> fotos(c, api)));
        boolean vers = wachtOpRonde(c, begin);
        meld.accept(veilig("agenda", () -> agenda(c, api, vers)));
        meld.accept(veilig("contacten", () -> contacten(c, api, vers)));
    }

    private static Map<String, Object> veilig(String id, Kijk kijk) {
        try {
            return kijk.na();
        } catch (CloudApi.NotLoggedIn e) {
            return ZelfRegels.deel(id, "mis", "login");
        } catch (IOException | RuntimeException e) {
            return fout(id, e.getMessage());
        }
    }

    private static Map<String, Object> fout(String id, String zin) {
        Map<String, Object> d = ZelfRegels.deel(id, "mis", "fout");
        d.put("fout", zin == null ? "" : zin.substring(0, Math.min(300, zin.length())));
        return d;
    }

    /** Dezelfde weg als de app op de achtergrond neemt, dus los van deze pagina. */
    private static Map<String, Object> verbinding(CloudApi api) throws IOException {
        if (api == null) return ZelfRegels.deel("verbinding", "mis", "login");
        long t = SystemClock.elapsedRealtime();
        api.getJson("/api/me");
        return ZelfRegels.deel("verbinding", "goed", "ok", "ms", SystemClock.elapsedRealtime() - t);
    }

    private static Map<String, Object> achtergrond(Context c) {
        long nu = System.currentTimeMillis(), aan = nu - SystemClock.elapsedRealtime(), erop = 0;
        try { erop = c.getPackageManager().getPackageInfo(c.getPackageName(), 0).lastUpdateTime; } catch (PackageManager.NameNotFoundException e) { /* dat zijn we zelf */ }
        boolean dicht = Build.VERSION.SDK_INT >= 28 && c.getSystemService(ActivityManager.class).isBackgroundRestricted();
        return ZelfRegels.achtergrond(ZelfRegels.tijden(Prefs.str(c, RONDES)), nu, Math.max(aan, erop), dicht);
    }

    /** Tot de gewone ronde langs agenda en contacten is geweest. Zit hij nog midden in een lange back-up van foto's, dan wachten we daar niet op. */
    private static boolean wachtOpRonde(Context c, long begin) {
        for (long tot = begin + WACHT_MS; System.currentTimeMillis() < tot; SystemClock.sleep(500)) if (Prefs.num(c, SyncJob.KLAAR) >= begin) return true;
        return false;
    }

    // ───────── Foto's ─────────

    private static Map<String, Object> fotos(Context c, CloudApi api) throws IOException {
        if (!Prefs.flag(c, Prefs.BACKUP_PHOTOS)) return ZelfRegels.deel("fotos", "uit", "uit");
        if (!PhotoBackup.permitted(c)) return ZelfRegels.deel("fotos", "mis", "toegang");
        ContentResolver cr = c.getContentResolver();
        boolean origineel = Build.VERSION.SDK_INT >= 29 && c.checkSelfPermission("android.permission.ACCESS_MEDIA_LOCATION") == PackageManager.PERMISSION_GRANTED;
        List<ZelfRegels.Foto> l = new ArrayList<>();
        List<Object> sommen = new ArrayList<>();
        try (Cursor cur = PhotoBackup.gedaan(c)) {
            while (cur != null && cur.moveToNext() && l.size() < FOTOS) {
                if (cur.getLong(2) > TE_GROOT) continue;
                Uri u = ContentUris.withAppendedId(PhotoBackup.collection("images"), cur.getLong(0));
                String som = FotoRuimte.som(cr, origineel ? MediaStore.setRequireOriginal(u) : u);
                if (som == null) continue; // niet te lezen, dus ook nooit meegegaan
                l.add(new ZelfRegels.Foto(cur.getLong(1), cur.getLong(3)));
                sommen.add(som);
            }
        }
        int nog = Math.max(0, PhotoBackup.pending(c));
        if (l.isEmpty()) return ZelfRegels.fotos(l, new ArrayList<>(), 0, nog);
        Object r;
        try { r = api.sendJson("POST", "/api/zelfcontrole/fotos", Json.obj("sha256", sommen)); } catch (CloudApi.Refused e) {
            if (e.status == 404) return ZelfRegels.deel("fotos", "later", "cloud"); // de app is nieuwer dan je cloud
            throw e;
        }
        List<String> staat = new ArrayList<>();
        for (Object o : Json.asList(Json.path(r, "staat"))) staat.add(String.valueOf(o));
        if (staat.size() != l.size()) throw new IOException("Onverwacht antwoord van je cloud");
        Map<String, Object> d = ZelfRegels.fotos(l, staat, Prefs.num(c, PhotoBackup.VANAF), nog);
        Object proef = Json.path(r, "proef");
        // Er een terughalen: komt hij byte voor byte hetzelfde terug, dan staat hij er echt.
        if (proef != null && !"mis".equals(d.get("stand")) && !sommen.get(Json.num(proef, "nr").intValue()).equals(terug(api, Json.str(proef, "id")))) return ZelfRegels.deel("fotos", "mis", "terug");
        return d;
    }

    private static String terug(CloudApi api, String id) throws IOException {
        HttpURLConnection h = api.stroom("/api/photos/" + Uri.encode(id) + "/original");
        try {
            if (h.getResponseCode() != 200) return null;
            try (InputStream in = h.getInputStream()) { return FotoRuimte.som(in); }
        } finally {
            h.disconnect();
        }
    }

    // ───────── Agenda en contacten ─────────

    private static Map<String, Object> agenda(Context c, CloudApi api, boolean vers) throws IOException {
        boolean uit = Prefs.flag(c, Prefs.CALENDAR), in = Prefs.flag(c, Prefs.CALENDAR_IN);
        if (!uit && !in) return ZelfRegels.deel("agenda", "uit", "uit");
        if (uit ? !CalendarSync.permitted(c) : !TelefoonAgenda.permitted(c)) return ZelfRegels.deel("agenda", "mis", "toegang");
        String mis = in ? Prefs.str(c, "calendarIn.error") : null;
        if (mis == null && uit) mis = Prefs.str(c, "calendar.error");
        if (mis != null) return fout("agenda", mis);
        if (!uit) return vers ? ZelfRegels.deel("agenda", "goed", "heen", "n", Prefs.num(c, "calendarIn.count")) : ZelfRegels.deel("agenda", "later", "bezig");
        long nu = System.currentTimeMillis();
        return ZelfRegels.gelijk("agenda", CalendarSync.inCloud(c, api, nu), CalendarSync.hier(c, nu), CalendarSync.wacht(c), vers);
    }

    private static Map<String, Object> contacten(Context c, CloudApi api, boolean vers) throws IOException {
        boolean uit = Prefs.flag(c, Prefs.CONTACTS), in = Prefs.flag(c, Prefs.CONTACTS_IN);
        if (!uit && !in) return ZelfRegels.deel("contacten", "uit", "uit");
        if (uit && !ContactsSync.permitted(c) || !uit && c.checkSelfPermission("android.permission.READ_CONTACTS") != PackageManager.PERMISSION_GRANTED) return ZelfRegels.deel("contacten", "mis", "toegang");
        String mis = in ? Prefs.str(c, "contactsIn.error") : null;
        if (mis == null && uit) mis = Prefs.str(c, "contacts.error");
        if (mis != null) return fout("contacten", mis);
        if (!uit) return vers ? ZelfRegels.deel("contacten", "goed", "heen", "n", Prefs.num(c, "contactsIn.count")) : ZelfRegels.deel("contacten", "later", "bezig");
        Map<String, String> hier = ContactsSync.hier(c);
        return ZelfRegels.gelijk("contacten", ContactsSync.inCloud(c, api, hier.keySet()), hier, ContactsSync.wacht(c), vers);
    }
}
