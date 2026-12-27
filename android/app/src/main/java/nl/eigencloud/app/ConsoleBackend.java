package nl.eigencloud.app;

import android.content.Context;

import java.io.File;

import nl.eigencloud.core.ConsoleApi;

/**
 * De beheerconsole op de telefoon: dezelfde schermen en dezelfde code als op de computer ({@link JsKern}). De kluis ({@link ConsoleApi}) staat in de
 * app-map, alleen voor deze app leesbaar.
 */
final class ConsoleBackend {
    private ConsoleBackend() {}

    private static ConsoleApi instance;

    static synchronized ConsoleApi get(Context c) {
        if (instance == null) {
            Context app = Clouds.telefoon(c).getApplicationContext();
            // Zodra een nieuw gestarte cloud bereikbaar is, weet de app waar hij is.
            JsKern kern = new JsKern(app, url -> {
                if (Prefs.cloudUrl(app) == null) Clouds.erbij(app, url);
            });
            instance = new ConsoleApi(new File(new File(app.getFilesDir(), "beheer"), "kluis.json"), kern);
            instance.dienstUrl = BuildConfig.DIENST_URL;
        }
        return instance;
    }
}
