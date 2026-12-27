package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlarmManager;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.Paint;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.format.DateFormat;
import android.view.View;
import android.widget.RemoteViews;
import android.widget.Toast;

import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;

import nl.eigencloud.core.Json;

/**
 * Agenda en taken op het beginscherm. De telefoon bewaart alleen wat erop staat (titel en tijd; geen plaats, notitie of
 * gasten) en haalt dat op bij elke ronde van {@link SyncJob} en als je de app verlaat, en alleen als er een widget staat.
 * Er staat nooit meer op dan er past: geen lijst om door te schuiven. Afvinken wacht een paar tellen, zodat een tik per
 * ongeluk nog terug kan, en gaat zonder verbinding later vanzelf mee.
 */
final class Widgets {
    private Widgets() {}

    static final String VINK = "nl.eigencloud.app.WIDGET_VINK", KLOK = "nl.eigencloud.app.WIDGET_KLOK", GEZET = "nl.eigencloud.app.WIDGET_GEZET", BESLOTEN = "besloten", CLOUD = "cloud";
    static final long BEDENKTIJD = 6_000;
    private static final String AGENDA = "widget.agenda", TAKEN = "widget.taken", VAN = "widget.van", KLAAR = "widget.klaar", UIT = "widget.uit";
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();
    private static final Object NET = new Object(), STAND = new Object();
    /** Telt op bij uitloggen: wat een ronde van daarvoor nog binnenkrijgt, wordt niet meer bewaard. */
    private static int beurt;

    // ───────── Welke widgets er staan, en wat erop mag ─────────

    static int[] ids(Context c, Class<?> soort) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        return m == null ? new int[0] : m.getAppWidgetIds(new ComponentName(c, soort)); // null: dit toestel kent geen widgets
    }

    private static boolean staatEr(Context c) { return ids(c, AgendaWidget.class).length + ids(c, TakenWidget.class).length > 0; }

    /** Los van de andere instellingen: "app leegmaken" mag een besloten widget niet ineens open zetten. */
    private static SharedPreferences keuzes(Context c) { return c.getSharedPreferences("widgets", Context.MODE_PRIVATE); }

    static boolean besloten(Context c, int id) { return keuzes(c).getBoolean("besloten." + id, false); }

    static void besloten(Context c, int id, boolean aan) { keuzes(c).edit().putBoolean("besloten." + id, aan).apply(); }

    /** De enige vraag bij een widget. Wie meekijkt op je beginscherm ziet wat erop staat, zonder de app te openen. */
    static void vraag(Activity a, boolean agenda, boolean nu, Consumer<Boolean> antwoord, Runnable dicht) {
        int[] keuze = {nu ? 1 : 0};
        new AlertDialog.Builder(a, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                .setTitle(Taal.t(a, "Wat mag iedereen op je scherm zien?"))
                .setSingleChoiceItems(new String[]{Taal.t(a, agenda ? "Titels en tijden" : "Je taken"), Taal.t(a, agenda ? "Alleen tijden" : "Alleen aantallen")}, keuze[0], (d, w) -> keuze[0] = w)
                .setPositiveButton(Taal.t(a, "Klaar"), (d, w) -> antwoord.accept(keuze[0] == 1))
                .setNegativeButton(Taal.t(a, "Annuleren"), null)
                .setOnDismissListener(d -> dicht.run())
                .show();
    }

    /** Vanuit de app: vragen wat erop mag, en dan of het beginscherm hem neerzet. Daarna komt {@link #GEZET} binnen. */
    static void erbij(Activity a, boolean agenda) {
        AppWidgetManager m = AppWidgetManager.getInstance(a);
        if (m == null || !m.isRequestPinAppWidgetSupported()) {
            Toast.makeText(a, Taal.t(a, "Houd een lege plek op je beginscherm ingedrukt en kies Widgets, Eigen Cloud."), Toast.LENGTH_LONG).show();
            return;
        }
        Class<?> soort = agenda ? AgendaWidget.class : TakenWidget.class;
        vraag(a, agenda, false, besloten -> {
            // Android vult het nummer van de widget in, dus deze mag gewijzigd worden. Hij gaat alleen naar onze eigen klasse.
            PendingIntent gezet = PendingIntent.getBroadcast(a, 1, new Intent(a, soort).setAction(GEZET).putExtra(BESLOTEN, besloten),
                    PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0));
            m.requestPinAppWidget(new ComponentName(a, soort), null, gezet);
        }, () -> { });
    }

    static void weg(Context c, int[] ids) {
        SharedPreferences.Editor e = keuzes(c).edit();
        for (int id : ids) e.remove("besloten." + id);
        e.apply();
        if (staatEr(c)) return;
        synchronized (STAND) { for (int nr : Clouds.alle(c)) leeg(Clouds.in(c, nr)); } // geen widget meer: ook geen gegevens
        c.getSystemService(AlarmManager.class).cancel(klok(c));
    }

    /** De agenda's die je in de app hebt verborgen (localStorage van je cloud, web/features/gezin.js): ook hier niet tonen. */
    static void verborgen(Context c, Object idLijst) {
        if (Json.asList(idLijst) == null) return;
        String s = Json.stringify(idLijst);
        if (s.equals(Prefs.str(c, UIT))) return;
        Prefs.setStr(c, UIT, s);
        teken(c);
    }

    // ───────── Ophalen en versturen ─────────

    /** Op de achtergrond bijwerken; {@code na}: eerst zo lang wachten (wat je net wijzigde moet eerst in de cloud staan). */
    static void ververs(Context context, long na) {
        Context c = Clouds.vast(context.getApplicationContext());
        if (!staatEr(c)) return;
        POOL.execute(() -> {
            try {
                if (na > 0) Thread.sleep(na);
                CloudApi api = CloudApi.fromApp(c);
                if (api != null) sync(c, api);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } catch (IOException | RuntimeException e) {
                teken(c); // de gewone ronde (elk kwartier) probeert het weer
            }
        });
    }

    static void sync(Context c, CloudApi api) throws IOException {
        if (!staatEr(c)) return;
        synchronized (NET) {
            int mijn;
            synchronized (STAND) { mijn = beurt; }
            if (api.afgemeld()) return; // begonnen vóór het uitloggen
            verstuur(c, api, mijn);
            if (Clouds.nr(c) != Clouds.actief(c)) return; // staat niet op het beginscherm: alleen wat je er al had afgevinkt
            WidgetTekst w = tekst(c);
            Map<Long, String> kleur = new HashMap<>();
            for (Object a : Json.asList(api.getJson("/api/calendars"))) kleur.put(Json.num(a, "id").longValue(), Json.str(a, "color"));
            List<Object> afspraken = new ArrayList<>();
            // Een dag ruimer: hele dagen staan in UTC.
            for (Object e : Json.asList(api.getJson("/api/events?from=" + (w.dag(0) - 86_400_000L) + "&to=" + w.dag(8)))) {
                Number agenda = Json.num(e, "calendar_id");
                if (afspraken.size() < 200) afspraken.add(Json.obj("id", Json.num(e, "id"), "titel", Json.str(e, "title"), "begin", Json.num(e, "occurrence_start"), "eind", Json.num(e, "occurrence_end"),
                        "heel", Json.truthy(Json.path(e, "all_day")), "agenda", agenda, "kleur", agenda == null ? null : kleur.get(agenda.longValue())));
            }
            List<Object> taken = new ArrayList<>();
            Object r = api.getOrNull("/api/taken?aantal=100"); // null: een cloud van voor de taken
            for (Object t : Json.listAt(r, "items")) taken.add(Json.obj("id", Json.num(t, "id"), "titel", Json.str(t, "titel"), "datum", Json.str(t, "datum")));
            synchronized (STAND) {
                if (mijn != beurt) return;
                Prefs.setDicht(c, AGENDA, Json.stringify(afspraken));
                Prefs.setDicht(c, TAKEN, Json.stringify(Json.obj("totaal", r == null ? 0 : Json.num(r, "totaal"), "items", taken)));
                Prefs.setNum(c, VAN, System.currentTimeMillis());
            }
        }
        teken(c);
    }

    /** Afvinken of dat weer ongedaan maken; versturen gebeurt na de {@link #BEDENKTIJD}. */
    static void vink(Context c, long id, String datum) {
        synchronized (STAND) {
            List<Object> l = lijst(c, KLAAR);
            if (!l.removeIf(k -> sleutel(k).equals(id + ":" + datum))) l.add(Json.obj("id", id, "datum", datum, "om", System.currentTimeMillis()));
            Prefs.setStr(c, KLAAR, Json.stringify(l));
        }
        teken(c);
    }

    /** Na de bedenktijd versturen wat dan nog is afgevinkt. Geen verbinding: dan doet {@link SyncJob#naVink} het zodra die er is. */
    static void naVink(Context c) {
        try {
            Thread.sleep(BEDENKTIJD);
            synchronized (STAND) { if (lijst(c, KLAAR).isEmpty()) return; }
            CloudApi api = CloudApi.fromApp(c);
            if (api == null) throw new CloudApi.NotLoggedIn();
            sync(c, api);
            Herinneringen.sync(c, api); // van een taak die klaar is hoeft ook geen herinnering meer
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException | RuntimeException e) {
            teken(c); // blijft afgevinkt staan; SyncJob.naVink verstuurt hem als er verbinding is
        }
    }

    private static void verstuur(Context c, CloudApi api, int mijn) throws IOException {
        List<Object> klaar;
        synchronized (STAND) { klaar = lijst(c, KLAAR); }
        for (Object k : klaar) {
            if (System.currentTimeMillis() - Json.num(k, "om").longValue() < BEDENKTIJD - 100) continue;
            synchronized (STAND) { if (mijn != beurt || !vinken(c).contains(sleutel(k))) continue; } // intussen teruggezet
            String taak = "/api/taken/" + Json.num(k, "id").longValue();
            try {
                api.sendJson("POST", taak + "/klaar", Json.obj("klaar", true, "datum", Json.str(k, "datum")));
                boolean terug;
                synchronized (STAND) { terug = mijn == beurt && !vinken(c).contains(sleutel(k)); }
                if (terug) { // teruggezet terwijl hij net onderweg was; een herhalende taak staat dan al op de volgende keer
                    api.sendJson("POST", taak + "/klaar", Json.obj("klaar", false));
                    api.sendJson("PATCH", taak, Json.obj("datum", Json.str(k, "datum")));
                    continue;
                }
            } catch (CloudApi.Refused e) {
                if (!e.definitief()) throw e; // anders: de taak bestaat niet meer
            }
            synchronized (STAND) {
                if (mijn != beurt) return;
                List<Object> nog = lijst(c, KLAAR);
                nog.removeIf(x -> sleutel(x).equals(sleutel(k)));
                Prefs.setStr(c, KLAAR, Json.stringify(nog));
                // Ook als het ophalen hierna mislukt, staat hij niet opnieuw open op het scherm.
                Object t = lees(c, TAKEN);
                List<Object> items = new ArrayList<>(Json.listAt(t, "items"));
                if (items.removeIf(x -> sleutel(x).equals(sleutel(k))))
                    Prefs.setDicht(c, TAKEN, Json.stringify(Json.obj("totaal", Json.num(t, "totaal").longValue() - 1, "items", items)));
            }
        }
    }

    /** Je opende een andere cloud: op het beginscherm staat steeds de cloud die open is. */
    static void gewisseld(Context context) {
        teken(context);
        ververs(context, 0);
    }

    /** Uitgelogd of losgekoppeld: niets van die cloud meer op het beginscherm. */
    static void forget(Context c) {
        synchronized (STAND) { leeg(c); Prefs.setStr(c, UIT, null); }
        teken(c);
    }

    private static void leeg(Context c) {
        beurt++;
        for (String k : new String[]{AGENDA, TAKEN, KLAAR}) Prefs.setStr(c, k, null);
        Prefs.setNum(c, VAN, 0);
    }

    private static Object lees(Context c, String naam) { String s = Prefs.dicht(c, naam); return s == null ? null : Json.parse(s); }

    private static List<Object> lijst(Context c, String naam) { List<Object> l = Json.asList(lees(c, naam)); return l == null ? new ArrayList<>() : new ArrayList<>(l); }

    private static String sleutel(Object t) { return Json.num(t, "id").longValue() + ":" + Json.str(t, "datum"); }

    private static Set<String> vinken(Context c) {
        Set<String> s = new HashSet<>();
        for (Object k : lijst(c, KLAAR)) s.add(sleutel(k));
        return s;
    }

    // ───────── Tekenen ─────────

    private static WidgetTekst tekst(Context c) { return new WidgetTekst(System.currentTimeMillis(), TimeZone.getDefault(), DateFormat.is24HourFormat(c), Taal.van(c)); }

    /** Alle widgets opnieuw tekenen uit wat op de telefoon staat, en de klok zetten op het volgende moment dat er iets verandert. */
    static void teken(Context context) {
        Context c = Clouds.telefoon(context); // altijd de cloud die open is
        int[] agenda = ids(c, AgendaWidget.class), taken = ids(c, TakenWidget.class);
        if (agenda.length + taken.length == 0) return;
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        synchronized (STAND) {
            for (int id : agenda) m.updateAppWidget(id, maak(c, m, id, true));
            for (int id : taken) m.updateAppWidget(id, maak(c, m, id, false));
            // Zonder de telefoon wakker te maken: het hoeft pas te kloppen als je kijkt.
            c.getSystemService(AlarmManager.class).set(AlarmManager.RTC, tekst(c).volgende(lijst(c, AGENDA)) + 500, klok(c));
        }
    }

    private static PendingIntent klok(Context c) {
        return PendingIntent.getBroadcast(c, 0, new Intent(c, AgendaWidget.class).setAction(KLOK), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static RemoteViews maak(Context c, AppWidgetManager m, int id, boolean agenda) {
        Bundle o = m.getAppWidgetOptions(id);
        // Android geeft de hoogte staand (max) en liggend (min).
        int staand = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT), liggend = o.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
        // Android 16 houdt de widget van het vergrendelscherm (values-v36); mocht hij er toch komen, dan zonder titels.
        boolean slot = o.getInt(AppWidgetManager.OPTION_APPWIDGET_HOST_CATEGORY) == AppWidgetProviderInfo.WIDGET_CATEGORY_KEYGUARD;
        boolean besloten = slot || besloten(c, id);
        return new RemoteViews(maak(c, agenda, besloten, liggend > 0 ? liggend : 110), maak(c, agenda, besloten, staand > 0 ? staand : 180));
    }

    private static RemoteViews maak(Context c, boolean agenda, boolean besloten, int hoogte) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget);
        WidgetTekst w = tekst(c);
        String deel = agenda ? "#agenda" : "#taken";
        v.setTextViewText(R.id.naam, Taal.t(c, agenda ? "Agenda" : "Taken"));
        v.setOnClickPendingIntent(R.id.kop, open(c, deel));
        v.setOnClickPendingIntent(R.id.leeg, open(c, deel));
        v.setOnClickPendingIntent(R.id.plus, open(c, "#vandaag")); // daar staat "snel toevoegen"
        v.removeAllViews(R.id.regels);
        long van = Prefs.num(c, VAN);
        if (van == 0) return leeg(v, Taal.t(c, "Open Eigen Cloud om dit te vullen."));

        Object t = lees(c, TAKEN);
        List<Object> items = agenda ? lijst(c, AGENDA) : Json.listAt(t, "items");
        long totaal = agenda ? 0 : Json.num(t, "totaal").longValue();
        List<WidgetTekst.Regel> regels = agenda ? w.agenda(items, uit(c), besloten) : besloten ? w.aantallen(items, totaal) : w.taken(items, vinken(c));
        if (agenda) totaal = regels.size();
        // Wat er past: de kop is 48 hoog, een regel ook, of meer als je grotere letters hebt gekozen.
        int regel = Math.max(48, Math.round(8 + 36 * c.getResources().getConfiguration().fontScale));
        int n = Math.min(regels.size(), Math.max(1, (hoogte - 56) / regel));
        String oud = w.oud(van), nog = totaal > n && (agenda || !besloten) ? Taal.t(c, "Nog " + (totaal - n)) : null;
        v.setTextViewText(R.id.stand, oud != null ? oud : nog != null ? nog : "");
        if (regels.isEmpty()) return leeg(v, Taal.t(c, agenda ? "Geen afspraken, de komende week." : "Niets te doen."));
        v.setViewVisibility(R.id.leeg, View.GONE);
        v.setViewVisibility(R.id.regels, View.VISIBLE);
        for (WidgetTekst.Regel x : regels.subList(0, n)) v.addView(R.id.regels, regel(c, x, agenda, besloten));
        return v;
    }

    private static RemoteViews leeg(RemoteViews v, String tekst) {
        v.setTextViewText(R.id.leeg, tekst);
        v.setViewVisibility(R.id.leeg, View.VISIBLE);
        v.setViewVisibility(R.id.regels, View.GONE);
        return v;
    }

    private static RemoteViews regel(Context c, WidgetTekst.Regel x, boolean agenda, boolean besloten) {
        RemoteViews r = new RemoteViews(c.getPackageName(), agenda || besloten ? R.layout.widget_afspraak : R.layout.widget_taak);
        r.setTextViewText(R.id.titel, x.titel);
        r.setTextViewText(R.id.onder, x.onder);
        r.setViewVisibility(R.id.onder, x.onder.isEmpty() ? View.GONE : View.VISIBLE);
        r.setOnClickPendingIntent(R.id.regel, open(c, x.link));
        if (agenda || besloten) { r.setInt(R.id.kleur, "setColorFilter", kleur(c, x.kleur)); return r; }
        r.setImageViewResource(R.id.vink, x.klaar ? R.drawable.widget_klaar : R.drawable.widget_open);
        r.setContentDescription(R.id.vink, Taal.t(c, x.klaar ? "Terugzetten" : "Klaar") + ": " + x.titel);
        if (x.klaar) r.setInt(R.id.titel, "setPaintFlags", Paint.STRIKE_THRU_TEXT_FLAG | Paint.ANTI_ALIAS_FLAG);
        Intent i = new Intent(c, TakenWidget.class).setAction(VINK).setData(Uri.fromParts("taak", x.id + ":" + x.datum, null)).putExtra(CLOUD, Clouds.nr(c));
        r.setOnClickPendingIntent(R.id.vink, PendingIntent.getBroadcast(c, Clouds.nr(c), i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        return r;
    }

    private static int kleur(Context c, String hex) {
        try { if (hex != null) return Color.parseColor(hex); } catch (IllegalArgumentException e) { /* geen kleur: dan de onze */ }
        return c.getColor(R.color.widget_accent);
    }

    private static Set<Long> uit(Context c) {
        Set<Long> s = new HashSet<>();
        for (Object o : lijst(c, UIT)) if (o instanceof Number) s.add(((Number) o).longValue());
        return s;
    }

    private static PendingIntent open(Context c, String hash) { return Notify.openApp(c, hash, 3_000_000 + (hash.hashCode() & 0xfffff)); }
}
