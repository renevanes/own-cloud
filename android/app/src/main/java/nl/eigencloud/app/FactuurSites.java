package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.text.InputType;
import android.view.WindowManager;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * Je gebruikersnaam en wachtwoord bij websites van leveranciers. Ze staan alleen op deze telefoon ({@link DeviceSecrets}); je cloud en
 * de pagina's van je cloud zien ze nooit, want je typt ze in een venster van de app zelf. Bij elk wachtwoord staat op welke domeinen het
 * ingevuld mag worden: die zag je toen je het opschreef, en je cloud kan daar niets bij zetten.
 */
final class FactuurSites {
    private FactuurSites() {}

    /** Elke cloud heeft zijn eigen lijst. */
    private static String naam(Context c) { return "websites" + Clouds.achter(c); }

    /** De taak loopt zolang er bij een van je clouds een website bekend is. */
    static void plan(Context c) {
        for (int nr : Clouds.alle(c)) if (!bekend(Clouds.in(c, nr)).isEmpty()) { FactuurJob.schedule(c); return; }
        FactuurJob.cancel(c);
    }

    static final class Gegevens {
        final String gebruiker, wachtwoord;
        final List<String> domeinen;

        Gegevens(String gebruiker, String wachtwoord, List<String> domeinen) {
            this.gebruiker = gebruiker;
            this.wachtwoord = wachtwoord;
            this.domeinen = domeinen;
        }
    }

    private static Map<String, Object> alles(Context c) {
        String s = DeviceSecrets.get(c, naam(c));
        Map<String, Object> m = s == null ? null : Json.asMap(Json.parse(s));
        return m != null && String.valueOf(Prefs.cloudUrl(c)).equals(Json.str(m, "cloud")) && Json.map(m, "sites") != null ? m : Json.obj("cloud", Prefs.cloudUrl(c), "sites", Json.obj());
    }

    static synchronized Gegevens van(Context c, String id) {
        Map<String, Object> g = Json.map(alles(c), "sites", id);
        if (g == null) return null;
        List<String> d = new ArrayList<>();
        for (Object x : Json.listAt(g, "domeinen")) d.add(String.valueOf(x));
        String gebruiker = Json.str(g, "gebruiker"), wachtwoord = Json.str(g, "wachtwoord");
        return new Gegevens(gebruiker == null ? "" : gebruiker, wachtwoord == null ? "" : wachtwoord, d);
    }

    /** Van welke websites deze telefoon de gegevens heeft. */
    static synchronized List<Object> bekend(Context c) { return new ArrayList<>(Json.map(alles(c), "sites").keySet()); }

    /** {@code g} null: vergeten. */
    private static synchronized boolean zet(Context c, String id, Gegevens g) {
        Map<String, Object> m = alles(c), sites = Json.map(m, "sites");
        if (g == null) sites.remove(id);
        else sites.put(id, Json.obj("gebruiker", g.gebruiker, "wachtwoord", g.wachtwoord, "domeinen", new ArrayList<Object>(g.domeinen)));
        boolean ok = DeviceSecrets.put(c, naam(c), sites.isEmpty() ? null : Json.stringify(m));
        plan(c);
        return ok;
    }

    static void vergeet(Context c, String id) { zet(c, id, null); }

    static void vergeetAlles(Context c) {
        DeviceSecrets.remove(c, naam(c));
        plan(c);
    }

    /** Het venster waarin je ze opschrijft. */
    static void vraag(Activity a, String id, String naam, List<String> domeinen, Runnable daarna) {
        Context hier = Clouds.vast(a);
        Gegevens nu = van(hier, id);
        float dp = a.getResources().getDisplayMetrics().density;
        LinearLayout vak = new LinearLayout(a);
        vak.setOrientation(LinearLayout.VERTICAL);
        vak.setPadding((int) (22 * dp), (int) (8 * dp), (int) (22 * dp), 0);
        TextView uitleg = new TextView(a);
        String waar = Taal.t(a, "Blijft op deze telefoon. De app vult het alleen in op deze adressen.");
        uitleg.setText(waar + "\n" + String.join(", ", domeinen));
        EditText gebruiker = new EditText(a), wachtwoord = new EditText(a);
        gebruiker.setHint(Taal.t(a, "Gebruikersnaam of mailadres"));
        gebruiker.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_EMAIL_ADDRESS);
        wachtwoord.setHint(Taal.t(a, nu != null && !nu.wachtwoord.isEmpty() ? "Wachtwoord (leeg laten: blijft zoals het is)" : "Wachtwoord"));
        wachtwoord.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_PASSWORD);
        if (nu != null) gebruiker.setText(nu.gebruiker);
        vak.addView(uitleg);
        vak.addView(gebruiker);
        vak.addView(wachtwoord);
        AlertDialog d = new AlertDialog.Builder(a).setTitle(naam).setView(vak)
                .setNegativeButton(Taal.t(a, "Annuleren"), null)
                .setPositiveButton(Taal.t(a, "Bewaren"), (x, y) -> {
                    String w = wachtwoord.getText().toString(), g = gebruiker.getText().toString().trim();
                    // Een ander domein dan toen: het oude wachtwoord gaat daar niet vanzelf mee naartoe.
                    boolean zelfde = nu != null && nu.domeinen.containsAll(domeinen);
                    Context c = hier;
                    new Thread(() -> {
                        zet(c, id, new Gegevens(g, w.isEmpty() && zelfde ? nu.wachtwoord : w, domeinen));
                        a.runOnUiThread(daarna);
                    }, "eigen-website-gegevens").start();
                }).create();
        if (d.getWindow() != null) d.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE); // niet op een schermafdruk
        d.show();
    }
}
