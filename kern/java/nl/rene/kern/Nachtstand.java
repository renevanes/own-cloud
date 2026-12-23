package nl.rene.kern;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.app.UiModeManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.TimeZone;

/**
 * Het opstartscherm van Android (Android 12+: de achtergrond met het pictogram vóórdat de app zelf tekent) in de kleur
 * van het thema van de app, ook als dat 's avonds vanzelf donker wordt (kern, sinds 2.6.0; in Tools sinds 30-11-2026).
 * Android tekent dat scherm zelf, vóór er code van de app draait; het volgt alleen de nachtstand van de app, die Android
 * onthoudt (UiModeManager.setApplicationNightMode). Die zetten we gelijk met {@link ThemaKeuze}: Systeem = volgt de
 * telefoon, anders donker of licht zoals de app nu is. Bij een automatische wissel (op tijd, zonsondergang, tijdelijk
 * andersom) zet een wekker zonder wekken (AlarmManager.RTC, precies als dat mag) de nachtstand om op het moment van de
 * wissel. De app geeft de ontvanger van die wekker (niet geëxporteerd) en roept dan opnieuw {@link #pas} aan.
 * Wat de app zelf regelt: een opstartthema met {@code windowSplashScreenBackground} in values en values-night, en
 * {@code uiMode} in configChanges van elk scherm (anders start een scherm opnieuw als de nachtstand wisselt).
 * Het zuivere deel (welke nachtstand, volgende wissel) is getest in NachtstandTest.
 */
public final class Nachtstand {

    private Nachtstand() { }

    /** Code van de wekker (per actie van de app een eigen wekker). */
    private static final int REQ = 4931;
    /** Wat we deze keer van het proces al aan Android gaven (-1 = nog niets): niet steeds opnieuw vragen. */
    private static volatile int gezet = -1;

    /**
     * De nachtstand van de app gelijk zetten met het thema, en de wekker voor de volgende wissel naar {@code ontvanger}
     * met {@code actie}. Mag vaker; nooit op de hoofddraad nodig, wel veilig.
     */
    public static void pas(Context c, Class<? extends BroadcastReceiver> ontvanger, String actie) {
        if (Build.VERSION.SDK_INT < 31 || c == null) return;
        try {
            String json = ThemaKeuze.get(c);
            int want = gewenst(json, ThemaKeuze.dark(c), System.currentTimeMillis());
            if (want != gezet) {
                UiModeManager um = c.getSystemService(UiModeManager.class);
                if (um != null) { um.setApplicationNightMode(want); gezet = want; }
            }
            plan(c, json, ontvanger, actie);
        } catch (Throwable e) {
            Kern.log(c, "THEMA", "nachtstand zetten mislukt: " + e.getClass().getSimpleName());
        }
    }

    /**
     * Systeem (of nog niets gekozen) = de telefoon volgen; anders vast donker of licht zoals de app nu is. Op tijd of zon
     * zonder venster en zonder geldig rooster rekent ThemaKeuze met de stand van de telefoon: dan ook die volgen (anders zou
     * de vastgezette stand zichzelf in stand houden).
     */
    public static int gewenst(String json, boolean donker, long now) {
        String mode = modus(json);
        if (mode.isEmpty() || "system".equals(mode)) return UiModeManager.MODE_NIGHT_AUTO;
        if (("time".equals(mode) || "sun".equals(mode)) && !eigenTijden(json, now)) return UiModeManager.MODE_NIGHT_AUTO;
        return donker ? UiModeManager.MODE_NIGHT_YES : UiModeManager.MODE_NIGHT_NO;
    }

    /** Heeft de keuze een venster of een rooster dat nu geldt (dan hangt ThemaKeuze.dark niet van de telefoon af)? */
    public static boolean eigenTijden(String json, long now) {
        try {
            JSONObject o = new JSONObject(json);
            JSONArray w = o.optJSONArray("win");
            if (w != null && w.length() == 2) return true;
            JSONArray s = o.optJSONArray("sched");
            JSONArray first = s == null || s.length() == 0 ? null : s.optJSONArray(0);
            return first != null && first.optLong(0, Long.MAX_VALUE) <= now && now < o.optLong("end", 0);
        } catch (Exception e) { return false; }
    }

    public static String modus(String json) {
        if (json == null || json.isEmpty()) return "";
        try { return new JSONObject(json).optString("mode", "system"); } catch (Exception e) { return ""; }
    }

    private static void plan(Context c, String json, Class<? extends BroadcastReceiver> ontvanger, String actie) {
        if (ontvanger == null || actie == null) return;
        AlarmManager am = c.getSystemService(AlarmManager.class);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(c, REQ, new Intent(c, ontvanger).setAction(actie),
                PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
        // "Automatisch op tijd" rekent in de app-zone, net als ThemaKeuze.dark (ook over de zomertijd heen)
        long t = volgende(json, System.currentTimeMillis(), Regio.zone(c));
        if (t <= 0) { am.cancel(pi); return; }
        // Zonder wekken (RTC): gaat af zodra de telefoon wakker is (scherm aan). Precies als de app dat mag, anders
        // binnen tien minuten: een gewone set() mag Android uren later laten afgaan.
        long op = t + 5_000L;
        if (Build.VERSION.SDK_INT < 31 || am.canScheduleExactAlarms()) am.setExact(AlarmManager.RTC, op, pi);
        else am.setWindow(AlarmManager.RTC, op, 10 * 60_000L, pi);
    }

    /**
     * Wanneer het thema van de app de volgende keer vanzelf wisselt (ms), of 0 als dat niet gebeurt (Systeem, Licht,
     * Donker). now = tijd in ms, tz = de app-zone (de grenzen van het venster zijn wandklok in die zone).
     */
    public static long volgende(String json, long now, TimeZone tz) {
        if (json == null || json.isEmpty()) return 0;
        JSONObject o;
        try { o = new JSONObject(json); } catch (Exception e) { return 0; }
        String mode = o.optString("mode", "system");
        if (!"time".equals(mode) && !"sun".equals(mode)) return 0; // Systeem volgt de telefoon vanzelf; Licht en Donker wisselen niet
        long best = Long.MAX_VALUE;
        JSONArray tmp = o.optJSONArray("tmp");
        if (tmp != null && tmp.length() == 3 && now < tmp.optLong(1, 0)) best = Math.min(best, tmp.optLong(1, 0));
        boolean rooster = false;
        JSONArray s = o.optJSONArray("sched");
        long eind = o.optLong("end", 0);
        if (s != null && s.length() > 0 && now < eind) {
            JSONArray first = s.optJSONArray(0);
            if (first != null && first.optLong(0, Long.MAX_VALUE) <= now) {
                rooster = true;
                for (int i = 0; i < s.length(); i++) {
                    JSONArray e = s.optJSONArray(i);
                    long t = e == null ? 0 : e.optLong(0, 0);
                    if (t > now) { best = Math.min(best, t); break; }
                }
                best = Math.min(best, eind); // na het rooster: weer het venster
            } else if (first != null) best = Math.min(best, first.optLong(0, Long.MAX_VALUE)); // het rooster begint nog
        }
        JSONArray w = o.optJSONArray("win");
        if (!rooster && w != null && w.length() == 2) {
            int a = w.optInt(0, 0), b = w.optInt(1, 0);
            if (a != b) for (int grens : new int[]{a, b}) {
                int g = ((grens % 1440) + 1440) % 1440; // 1440 = middernacht
                long t = Regio.nextAt(tz, g / 60, g % 60, 0, now);
                if (t > 0) best = Math.min(best, t);
            }
        }
        return best == Long.MAX_VALUE ? 0 : best;
    }
}
