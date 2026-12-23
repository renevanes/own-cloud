package nl.eigencloud.app;

import android.content.Context;
import android.os.LocaleList;
import android.webkit.CookieManager;

import java.io.IOException;
import java.util.Arrays;
import java.util.List;

/**
 * De taal van de app. Nederlands staat in de code; bij het bouwen maakt scripts/taal-app.ts voor elke andere taal uit taal/
 * de schermen in assets/www-&lt;taal&gt;. Wie niets koos, krijgt de taal van zijn telefoon; kennen we die niet, dan Nederlands.
 */
final class Taal {
    private Taal() {}

    private static final String KEUZE = "taal";
    private static List<String> talen;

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
