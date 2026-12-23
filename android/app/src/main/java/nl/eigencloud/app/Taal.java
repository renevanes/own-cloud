package nl.eigencloud.app;

import android.content.Context;
import android.os.LocaleList;
import android.webkit.CookieManager;

import java.io.IOException;
import java.io.InputStream;
import java.util.Arrays;
import java.util.List;

import nl.eigencloud.core.Bytes;
import nl.eigencloud.core.Vertaler;

/**
 * De taal van de app. Nederlands staat in de code; bij het bouwen maakt scripts/taal-app.ts voor elke andere taal uit taal/
 * de schermen in assets/www-&lt;taal&gt;. Wie niets koos, krijgt de taal van zijn telefoon; kennen we die niet, dan Nederlands.
 */
final class Taal {
    private Taal() {}

    private static final String KEUZE = "taal";
    private static List<String> talen;
    private static String geladen = "nl";
    private static Vertaler vertaler = Vertaler.GEEN;

    /** De talen naast Nederlands waarvoor deze app schermen heeft. */
    private static synchronized List<String> talen(Context c) {
        if (talen == null) {
            try {
                String[] mappen = c.getAssets().list("");
                talen = Arrays.asList(Arrays.stream(mappen == null ? new String[0] : mappen).filter((m) -> m.startsWith("www-")).map((m) -> m.substring(4)).toArray(String[]::new));
            } catch (IOException e) {
                talen = Arrays.asList();
            }
        }
        return talen;
    }

    /** De taal nu: "nl", "en", … */
    static String nu(Context c) {
        String keuze = Prefs.get(c).getString(KEUZE, "");
        if (keuze.equals("nl") || talen(c).contains(keuze)) return keuze;
        LocaleList lijst = c.getResources().getConfiguration().getLocales();
        for (int i = 0; i < lijst.size(); i++) {
            String t = lijst.get(i).getLanguage();
            if (t.equals("nl") || talen(c).contains(t)) return t;
        }
        return "nl";
    }

    /** Wat de app zelf zegt, in de taal van nu. De teksten komen uit assets/taal-&lt;taal&gt;.json (scripts/taal-app.ts). */
    static synchronized Vertaler van(Context c) {
        String taal = nu(c);
        if (!taal.equals(geladen)) {
            Vertaler v = Vertaler.GEEN;
            if (!taal.equals("nl")) try (InputStream in = c.getAssets().open("taal-" + taal + ".json")) { v = Vertaler.van(Bytes.utf8(Bytes.readAll(in))); } catch (IOException e) { /* dan Nederlands */ }
            vertaler = v;
            geladen = taal;
        }
        return vertaler;
    }

    /** Eén tekst van de app zelf, vlak voordat hij in beeld komt. Nooit voor iets van de gebruiker (een onderwerp, een titel). */
    static String t(Context c, String s) { return van(c).tekst(s); }

    /** Bewaart de keuze ("auto" = de taal van de telefoon), ook voor de schermen van je cloud in deze app. */
    static boolean kies(Context c, String taal) {
        boolean auto = "auto".equals(taal);
        if (!auto && !"nl".equals(taal) && !talen(c).contains(taal)) return false;
        Prefs.get(c).edit().putString(KEUZE, auto ? "" : taal).apply();
        String koek = "taal=" + (auto ? "" : taal) + "; Path=/; Max-Age=" + (auto ? 0 : 31536000) + "; SameSite=Lax";
        CookieManager cm = CookieManager.getInstance();
        cm.setCookie(Assets.ORIGIN, koek);
        String cloud = Prefs.cloudUrl(c);
        if (cloud != null) cm.setCookie(cloud, koek);
        return true;
    }
}
