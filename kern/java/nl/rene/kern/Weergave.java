package nl.rene.kern;

import android.app.Activity;
import android.os.Build;
import android.view.ViewGroup;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebSettings;
import android.webkit.WebView;

/**
 * De techniek onder de weergave van een app die haar interface in een WebView toont (kern, sinds 2.5.0; keuze van
 * Rene, 21-12-2026: de techniek delen, elke app haar eigen look). Hoe de app eruitziet en wat ze in de pagina laadt,
 * beslist de app; dit zijn alleen de vaste stappen die elke app anders zelf (en soms net anders) zou doen.
 * Zie ook {@link WeergaveBewaking} (vastgelopen weergave, Android 10+) en {@link BeeldControle} (leeg scherm, Android 8+).
 */
public final class Weergave {
    private Weergave() { }

    /**
     * Instellingen voor een WebView met de eigen interface van de app: JavaScript en opslag van de pagina aan, geen
     * file://- of content://-adressen (de pagina laadt alleen eigen inhoud). Niet voor een venster met websites van
     * buiten: dat krijgt strengere instellingen van de app zelf.
     */
    public static WebSettings eigenPagina(WebView web) {
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        return s;
    }

    /**
     * Het weergaveproces stopte (vastgelopen of door Android opgeruimd; het is gedeeld door alle WebViews van de app).
     * Roep dit aan vanuit onRenderProcessGone: een regel in het logboek (soort, vaste woorden), de WebView weg en het
     * venster opnieuw opbouwen in plaats van de hele app te laten vallen. Geeft true terug (voor onRenderProcessGone).
     * Android roept onRenderProcessGone pas vanaf 8 (API 26) aan; op 7 wordt dit dus nooit uitgevoerd (de klasse laadt daar wel).
     */
    public static boolean gestopt(Activity a, WebView v, RenderProcessGoneDetail d, String soort) {
        boolean vast = false;
        try { vast = Build.VERSION.SDK_INT >= 26 && d != null && d.didCrash(); } catch (Throwable ignored) { }
        Kern.log(a, soort, "weergave gestopt" + (vast ? " (vastgelopen)" : ""));
        try { ((ViewGroup) v.getParent()).removeView(v); } catch (Throwable ignored) { }
        try { v.destroy(); } catch (Throwable ignored) { }
        if (!a.isFinishing() && !a.isDestroyed()) a.recreate();
        return true;
    }
}
