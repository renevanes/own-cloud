package nl.eigencloud.app;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collection;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

import nl.eigencloud.core.Json;
import nl.eigencloud.core.Vertaler;

/**
 * Wat er op de widgets staat ({@link Widgets}), zonder Android: van de gegevens uit de cloud naar regels tekst.
 * {@code besloten}: het beginscherm is voor iedereen in de buurt te zien, dus dan geen titels.
 */
final class WidgetTekst {
    static final class Regel {
        String titel, onder = "", link, kleur, datum;
        long id;
        boolean klaar;
    }

    private final Vertaler taal;
    private static final long OUD = 3 * 3600_000L;
    private final long nu;
    private final TimeZone zone;
    private final boolean uren24;

    /** Minuten als uren, zoals overal in Werk: 1:05. */
    static String duur(int minuten) { return String.format(Locale.ROOT, "%d:%02d", minuten / 60, minuten % 60); }

    WidgetTekst(long nu, TimeZone zone, boolean uren24) { this(nu, zone, uren24, Vertaler.GEEN); }

    WidgetTekst(long nu, TimeZone zone, boolean uren24, Vertaler taal) {
        this.nu = nu;
        this.zone = zone;
        this.uren24 = uren24;
        this.taal = taal;
    }

    private String vorm(String patroon, long ms) {
        SimpleDateFormat f = new SimpleDateFormat(patroon, taal.streek);
        f.setTimeZone(zone);
        return f.format(new Date(ms));
    }

    private String tijd(long ms) { return vorm(uren24 ? "HH:mm" : "h:mm a", ms); }

    /** Middernacht, zoveel dagen na vandaag. Via de kalender, want een dag is niet altijd 24 uur. */
    long dag(int na) {
        Calendar k = Calendar.getInstance(zone, taal.streek);
        k.setTimeInMillis(nu);
        k.set(k.get(Calendar.YEAR), k.get(Calendar.MONTH), k.get(Calendar.DAY_OF_MONTH) + na, 0, 0, 0);
        k.set(Calendar.MILLISECOND, 0);
        return k.getTimeInMillis();
    }

    String vandaag() { return vorm("yyyy-MM-dd", nu); }

    private String dagTekst(long ms) {
        if (ms >= dag(-1) && ms < dag(0)) return t("Gisteren");
        if (ms >= dag(0) && ms < dag(1)) return t("Vandaag");
        if (ms >= dag(1) && ms < dag(2)) return t("Morgen");
        String s = vorm("EEE d MMM", ms).replace(".", "");
        return s.substring(0, 1).toUpperCase(taal.streek) + s.substring(1);
    }

    /** Midden in een zin. Namen van dagen en maanden houden hun hoofdletter waar dat hoort (Engels). */
    private String klein(long ms) {
        String s = dagTekst(ms);
        return taal == Vertaler.GEEN || !s.matches(".*\\d.*") ? s.toLowerCase(taal.streek) : s;
    }

    private String t(String s) { return taal.tekst(s); }

    /** Begin en eind op deze telefoon. Hele dagen staan in UTC en horen op dezelfde kalenderdag te blijven. */
    private long moment(Object e, String wat) {
        Number n = Json.num(e, wat);
        if (n == null) return 0;
        if (!Json.truthy(Json.path(e, "heel"))) return n.longValue();
        Calendar utc = Calendar.getInstance(TimeZone.getTimeZone("UTC"), taal.streek), hier = Calendar.getInstance(zone, taal.streek);
        utc.setTimeInMillis(n.longValue());
        hier.clear();
        hier.set(utc.get(Calendar.YEAR), utc.get(Calendar.MONTH), utc.get(Calendar.DAY_OF_MONTH));
        return hier.getTimeInMillis();
    }

    /** Wat nog komt of nu bezig is, op volgorde. {@code uit}: agenda's die je in de app hebt verborgen. */
    List<Regel> agenda(List<Object> afspraken, Collection<Long> uit, boolean besloten) {
        List<Object> over = new ArrayList<>();
        for (Object e : afspraken) {
            Number agenda = Json.num(e, "agenda");
            if (agenda != null && uit.contains(agenda.longValue())) continue;
            if (moment(e, "eind") > nu && moment(e, "begin") < dag(7)) over.add(e);
        }
        over.sort((a, b) -> Long.compare(moment(a, "begin"), moment(b, "begin")));
        List<Regel> r = new ArrayList<>();
        for (Object e : over) {
            long van = moment(e, "begin"), tot = moment(e, "eind");
            boolean heel = Json.truthy(Json.path(e, "heel")), bezig = van <= nu;
            String eind = tot <= dag(1) || tot - van < 86_400_000L ? tijd(tot) : klein(tot);
            // Een hele dag eindigt om middernacht: de laatste dag is die ervoor.
            String wanneer = heel ? tot - 1 >= (bezig ? dag(1) : van + 90_000_000L) ? t("tot en met " + klein(tot - 1)) : t("hele dag")
                    : bezig ? t("nu, tot " + eind) : t(tijd(van) + " tot " + eind);
            Regel x = new Regel();
            x.id = Json.num(e, "id").longValue();
            x.titel = besloten ? t("Afspraak") : Json.str(e, "titel");
            x.onder = van >= dag(1) ? dagTekst(van) + ", " + wanneer : wanneer.substring(0, 1).toUpperCase(taal.streek) + wanneer.substring(1);
            x.kleur = Json.str(e, "kleur");
            x.link = "#meldingen/agenda/" + x.id + "/" + Json.num(e, "begin").longValue();
            r.add(x);
        }
        return r;
    }

    /** Open taken; wat je net afvinkte ({@code klaar}, als "id:datum") staat er nog even doorgestreept bij. */
    List<Regel> taken(List<Object> taken, Collection<String> klaar) {
        List<Regel> r = new ArrayList<>();
        for (Object t : taken) {
            Regel x = new Regel();
            x.id = Json.num(t, "id").longValue();
            x.titel = Json.str(t, "titel");
            x.datum = Json.str(t, "datum");
            x.klaar = klaar.contains(x.id + ":" + x.datum);
            x.link = "#taken/" + x.id;
            if (x.klaar) x.onder = t("Klaar. Tik nog eens om terug te zetten.");
            else if (x.datum != null) {
                String[] d = x.datum.split("-");
                Calendar k = Calendar.getInstance(zone, taal.streek);
                k.clear();
                k.set(Integer.parseInt(d[0]), Integer.parseInt(d[1]) - 1, Integer.parseInt(d[2]));
                x.onder = (x.datum.compareTo(vandaag()) < 0 ? t("Te laat, " + klein(k.getTimeInMillis())) : dagTekst(k.getTimeInMillis()));
            }
            r.add(x);
        }
        return r;
    }

    /** Alleen aantallen: hoeveel er voor vandaag (of te laat) zijn, en hoeveel in totaal. */
    List<Regel> aantallen(List<Object> taken, long totaal) {
        long nuNodig = 0;
        for (Object t : taken) { String d = Json.str(t, "datum"); if (d != null && d.compareTo(vandaag()) <= 0) nuNodig++; }
        Regel a = new Regel();
        a.titel = t(nuNodig == 0 ? "Niets voor vandaag" : nuNodig == 1 ? "1 taak voor vandaag" : nuNodig + " taken voor vandaag");
        a.onder = t(totaal + " open in totaal");
        a.link = "#taken";
        List<Regel> r = new ArrayList<>();
        r.add(a);
        return r;
    }

    /** Gegevens van uren geleden (geen verbinding): zeg van wanneer ze zijn. Anders null. */
    String oud(long opgehaald) {
        if (nu - opgehaald < OUD) return null;
        return t("Van " + (opgehaald >= dag(0) ? tijd(opgehaald) : klein(opgehaald)));
    }

    /** Wanneer de tekst vanzelf verandert: een afspraak begint of eindigt, of er begint een nieuwe dag. */
    long volgende(List<Object> afspraken) {
        long v = dag(1);
        for (Object e : afspraken) for (String wat : new String[]{"begin", "eind"}) { long m = moment(e, wat); if (m > nu) v = Math.min(v, m); }
        return v;
    }
}
