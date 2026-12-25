package nl.eigencloud.app;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Bundle;
import android.provider.Settings;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;

/**
 * De zwevende speler: een klein balkje over andere apps met pauze en sluiten, dat je kunt verslepen. Alleen als jij het aanzet, er iets
 * speelt en Eigen Cloud niet in beeld is. {@link Speler} houdt hem bij.
 */
final class Zweef {
    static final String AAN = "speler.zweef";
    private static int inBeeld;
    private static Runnable bijWissel;

    private final Context c;
    private final WindowManager wm;
    private final Runnable open;
    private final java.util.function.Consumer<String> doe;
    private LinearLayout balk;
    private ImageView hoes, knop;
    private WindowManager.LayoutParams plek;

    Zweef(Context c, Runnable open, java.util.function.Consumer<String> doe) { this.c = c; this.open = open; this.doe = doe; wm = c.getSystemService(WindowManager.class); }

    /** Bijhouden of er een scherm van Eigen Cloud open staat. */
    static void start(Application app) {
        app.registerActivityLifecycleCallbacks(new Application.ActivityLifecycleCallbacks() {
            @Override public void onActivityStarted(Activity a) { inBeeld++; wissel(); }
            @Override public void onActivityStopped(Activity a) { inBeeld--; wissel(); }
            @Override public void onActivityCreated(Activity a, Bundle b) {}
            @Override public void onActivityResumed(Activity a) {}
            @Override public void onActivityPaused(Activity a) {}
            @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
            @Override public void onActivityDestroyed(Activity a) {}
        });
    }

    private static void wissel() { Runnable r = bijWissel; if (r != null) r.run(); }

    static void luister(Runnable r) { bijWissel = r; }

    static boolean aan(Context c) { return Prefs.flag(c, AAN) && Settings.canDrawOverlays(c); }

    /** "aan", "uit" of "vraag" (Android vraagt eerst toestemming; {@code vraag} opent dat scherm). */
    static String zet(Context c, String doe, java.util.function.Consumer<Intent> vraag) {
        if ("uit".equals(doe)) Prefs.setFlag(c, AAN, false);
        else if ("aan".equals(doe)) {
            if (!Settings.canDrawOverlays(c)) { vraag.accept(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + c.getPackageName()))); return "vraag"; }
            Prefs.setFlag(c, AAN, true);
        }
        return aan(c) ? "aan" : "uit";
    }

    void toon(boolean speelt, Bitmap plaatje) {
        if (inBeeld > 0 || !aan(c)) { weg(); return; }
        if (balk == null && !maak()) return;
        if (plaatje != null) hoes.setImageBitmap(plaatje); else hoes.setImageResource(R.drawable.ic_notify);
        knop.setImageResource(speelt ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play);
        knop.setContentDescription(Taal.t(c, speelt ? "Pauzeren" : "Afspelen"));
        knop.setOnClickListener(v -> doe.accept(speelt ? "pauze" : "speel"));
    }

    void weg() {
        if (balk == null) return;
        try { wm.removeView(balk); } catch (IllegalArgumentException e) { /* al weg */ }
        balk = null;
    }

    private int dp(float n) { return Math.round(n * c.getResources().getDisplayMetrics().density); }

    private ImageView beeld(String naam) {
        ImageView i = new ImageView(c);
        i.setPadding(dp(12), dp(12), dp(12), dp(12));
        i.setContentDescription(Taal.t(c, naam));
        i.setLayoutParams(new LinearLayout.LayoutParams(dp(48), dp(48)));
        return i;
    }

    private boolean maak() {
        balk = new LinearLayout(c);
        GradientDrawable vlak = new GradientDrawable();
        vlak.setColor(0xf0171c1a);
        vlak.setCornerRadius(dp(28));
        balk.setBackground(vlak);
        balk.setPadding(dp(4), dp(4), dp(4), dp(4));
        hoes = beeld("Eigen Cloud openen");
        hoes.setPadding(dp(6), dp(6), dp(6), dp(6));
        hoes.setOnClickListener(v -> open.run());
        knop = beeld("Pauzeren");
        ImageView sluit = beeld("Stoppen");
        sluit.setImageResource(android.R.drawable.ic_menu_close_clear_cancel);
        sluit.setOnClickListener(v -> doe.accept("stop"));
        for (View v : new View[]{hoes, knop, sluit}) { balk.addView(v); sleep(v); }
        plek = new WindowManager.LayoutParams(WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.WRAP_CONTENT, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS, PixelFormat.TRANSLUCENT);
        plek.gravity = Gravity.TOP | Gravity.START;
        plek.setTitle("eigencloud-speler");
        plek.x = (int) Prefs.num(c, "speler.zweef.x");
        plek.y = (int) Prefs.num(c, "speler.zweef.y");
        if (plek.y <= 0) { plek.x = dp(12); plek.y = dp(120); }
        binnen();
        try { wm.addView(balk, plek); return true; }
        catch (RuntimeException e) { balk = null; return false; } // toestemming net ingetrokken
    }

    /** Binnen het scherm houden, ook na draaien. */
    private void binnen() {
        android.util.DisplayMetrics m = c.getResources().getDisplayMetrics();
        plek.x = Math.max(0, Math.min(plek.x, m.widthPixels - dp(152)));
        plek.y = Math.max(dp(24), Math.min(plek.y, m.heightPixels - dp(80)));
    }

    /** Slepen vanaf elk stukje van het balkje; een korte tik blijft een tik. */
    private void sleep(View v) {
        int marge = ViewConfiguration.get(c).getScaledTouchSlop();
        float[] van = new float[2];
        int[] was = new int[2];
        boolean[] sleept = {false};
        v.setOnTouchListener((x, e) -> {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN: van[0] = e.getRawX(); van[1] = e.getRawY(); was[0] = plek.x; was[1] = plek.y; sleept[0] = false; return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = e.getRawX() - van[0], dy = e.getRawY() - van[1];
                    if (!sleept[0] && Math.hypot(dx, dy) < marge) return true;
                    sleept[0] = true;
                    plek.x = was[0] + Math.round(dx);
                    plek.y = was[1] + Math.round(dy);
                    binnen();
                    if (balk != null) wm.updateViewLayout(balk, plek);
                    return true;
                case MotionEvent.ACTION_UP:
                    if (sleept[0]) { Prefs.setNum(c, "speler.zweef.x", plek.x); Prefs.setNum(c, "speler.zweef.y", plek.y); } else x.performClick();
                    return true;
                default: return true;
            }
        });
    }
}
