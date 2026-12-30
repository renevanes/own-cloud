package nl.eigencloud.app;

import android.annotation.SuppressLint;
import android.annotation.TargetApi;
import android.app.Activity;
import android.content.Context;
import android.content.res.ColorStateList;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.Insets;
import android.graphics.LinearGradient;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.graphics.drawable.RippleDrawable;
import android.os.Build;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import java.io.IOException;
import java.io.InputStream;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

/**
 * De voorkant van de app: een landschap met een groet, in de kleuren, de hoeken en de letter van je thema. Je ziet hem op het slot ({@link SlotActivity}) en zolang je cloud
 * nog opent ({@link MainActivity}); het inlogscherm van je cloud ziet er net zo uit (web/features/voorkant.js). Er staat niets op uit je cloud, want je bent nog niet binnen.
 * Welke foto het is en hoeveel schaduw de letters nodig hebben, staat in {@link VoorkantRegel}. De foto's zitten in de app.
 */
@SuppressLint("ViewConstructor") // nooit uit een layout
final class Voorkant extends FrameLayout {
    private static Bitmap laatste;
    private static String laatsteNaam;

    private final String thema, hoe;
    private final boolean donker;
    private final int uur;
    private final Bitmap foto;
    private final Paint verf = new Paint(Paint.FILTER_BITMAP_FLAG), waas = new Paint();
    private final Matrix plek = new Matrix();
    private final LinearLayout kolom, kop;
    private final TextView groet, datum;
    private Integer boven, onder;
    /** Ligt hij alleen over de app heen, of heeft hij zelf knoppen? */
    private boolean kijken, weg;
    /** De kleuren achter de balken van de telefoon zijn bekend of veranderd. */
    private Runnable gemeten = () -> { };

    Voorkant(Context c) {
        super(c);
        thema = Prefs.str(c, Prefs.THEMA);
        donker = ThemaRegel.donker(thema, (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES);
        hoe = VoorkantRegel.hoe(thema);
        uur = nu();
        foto = "geen".equals(hoe) ? null : laad(c, VoorkantRegel.foto(thema, uur));
        verf.setColorFilter(new ColorMatrixColorFilter(VoorkantRegel.matrix(thema, donker)));
        setBackgroundColor(kleur("--bg"));
        setWillNotDraw(false);

        groet = tekst(VoorkantRegel.groet(uur), 46, 380);
        groet.setLetterSpacing(-0.045f);
        groet.setIncludeFontPadding(false);
        String dag = new SimpleDateFormat("EEEE d MMMM", Locale.forLanguageTag(Taal.nu(c))).format(new Date());
        datum = tekst(null, 16, 480);
        datum.setText(dag.substring(0, 1).toUpperCase(Locale.ROOT) + dag.substring(1));
        datum.setPadding(0, dp(8), 0, 0);
        kop = new LinearLayout(c);
        kop.setOrientation(LinearLayout.VERTICAL);
        kop.addView(groet);
        kop.addView(datum);
        kolom = new LinearLayout(c);
        kolom.setOrientation(LinearLayout.VERTICAL);
        kolom.addView(kop);
        kolom.addView(new View(c), new LinearLayout.LayoutParams(0, dp(24), 1)); // wat hieronder komt staat onderaan
        ScrollView rol = new ScrollView(c); // op zijn kant of met grote letters past het niet altijd
        rol.setFillViewport(true);
        rol.setVerticalScrollBarEnabled(false);
        rol.addView(kolom);
        addView(rol, new LayoutParams(LayoutParams.MATCH_PARENT, LayoutParams.MATCH_PARENT));
        ruimte(0, 0);
    }

    private static int nu() { return Calendar.getInstance().get(Calendar.HOUR_OF_DAY); }

    /** Bleef hij uren open staan, dan klopt de groet niet meer. */
    boolean verlopen() { return uur != nu(); }

    void gemeten(Runnable r) { gemeten = r; }

    /** De kleur van de foto bovenaan en onderaan, voor achter de balken van de telefoon; null zonder foto. */
    Integer boven() { return boven; }

    Integer onder() { return onder; }

    /** Een foto is een paar MB in het geheugen: het slot en het scherm eronder gebruiken dezelfde. Alleen op de hoofddraad. */
    private static Bitmap laad(Context c, String naam) {
        if (naam.equals(laatsteNaam)) return laatste;
        try (InputStream in = c.getAssets().open("www/beelden/achterfotos/" + naam + "-tel.webp")) {
            laatste = BitmapFactory.decodeStream(in);
            laatsteNaam = naam;
            return laatste;
        } catch (IOException | OutOfMemoryError e) {
            return null; // een foto uit een nieuwere cloud dan deze app: dan gewoon de kleur van je thema
        }
    }

    /** Over de app heen zolang die laadt: er is nog niets om op te tikken, en een schermlezer slaat het over. */
    void alleenKijken() {
        kijken = true;
        setDescendantFocusability(FOCUS_BLOCK_DESCENDANTS);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
    }

    /** Langzaam weg; een tik komt meteen aan bij wat eronder ligt. */
    void verdwijn() {
        weg = true;
        animate().alpha(0).setDuration(220).withEndAction(() -> { if (getParent() != null) ((ViewGroup) getParent()).removeView(this); });
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) { return kijken ? !weg : super.dispatchTouchEvent(e); }

    // ───────── De foto ─────────

    @Override
    protected void onLayout(boolean anders, int l, int t, int r, int b) {
        super.onLayout(anders, l, t, r, b);
        meet();
    }

    /** Kijkt wat er achter de groet staat, en kiest de letters en de schaduw daarbij. */
    private void meet() {
        int breed = getWidth(), hoog = getHeight();
        if (breed == 0 || hoog == 0) return;
        int letters = kleur("--text");
        if (foto != null) {
            float maat = Math.max((float) breed / foto.getWidth(), (float) hoog / foto.getHeight());
            plek.setScale(maat, maat);
            plek.postTranslate((breed - foto.getWidth() * maat) / 2, (hoog - foto.getHeight() * maat) / 2);
            float vak = dp(4);
            int top = kop.getTop() + groet.getTop(), einde = kop.getTop() + datum.getBottom();
            VoorkantRegel.Letters k = VoorkantRegel.letters(stuk(0, top, breed, einde, vak));
            letters = k.kleur;
            int uitloop = Math.min(hoog, einde + dp(130));
            waas.setShader(k.waas >>> 24 == 0 ? null : new LinearGradient(0, 0, 0, uitloop, new int[]{k.waas, k.waas, k.waas & 0xffffff}, new float[]{0, (float) einde / uitloop, 1}, Shader.TileMode.CLAMP));
            waas.setColor(k.waas >>> 24 == 0 ? Color.TRANSPARENT : Color.BLACK);
            int rand = VoorkantRegel.meng(gemiddeld(stuk(0, 0, breed, dp(8), vak)), k.waas | 0xff000000, (k.waas >>> 24) / 255.0), voet = gemiddeld(stuk(0, hoog - dp(8), breed, hoog, vak));
            if (boven == null || boven != rand || onder != voet) { boven = rand; onder = voet; post(() -> gemeten.run()); }
        }
        groet.setTextColor(letters);
        datum.setTextColor(letters);
    }

    /** Een stuk van de foto zoals hij op het scherm staat, met één punt per vakje. */
    private int[] stuk(int links, int top, int rechts, int einde, float vak) {
        int b = Math.max(1, Math.round((rechts - links) / vak)), h = Math.max(1, Math.round((einde - top) / vak));
        Bitmap klein = Bitmap.createBitmap(b, h, Bitmap.Config.ARGB_8888);
        Canvas doek = new Canvas(klein);
        doek.scale(1 / vak, 1 / vak);
        doek.translate(-links, -top);
        doek.drawBitmap(foto, plek, verf);
        int[] uit = new int[b * h];
        klein.getPixels(uit, 0, b, 0, 0, b, h);
        klein.recycle();
        return uit;
    }

    private static int gemiddeld(int[] vak) {
        long r = 0, g = 0, b = 0;
        for (int k : vak) { r += k >> 16 & 255; g += k >> 8 & 255; b += k & 255; }
        return Color.rgb((int) (r / vak.length), (int) (g / vak.length), (int) (b / vak.length));
    }

    @Override
    protected void onDraw(Canvas doek) {
        super.onDraw(doek);
        if (foto == null) return;
        doek.drawBitmap(foto, plek, verf);
        if (waas.getShader() != null) doek.drawRect(0, 0, getWidth(), getHeight(), waas);
    }

    // ───────── Ruimte ─────────

    /** Van rand tot rand: de foto loopt door achter de balken van de telefoon, de letters en knoppen blijven ervan vrij. */
    @Override
    public WindowInsets onApplyWindowInsets(WindowInsets in) {
        // Hangt hij rechtstreeks in het venster, dan heeft Android er op een oudere telefoon al ruimte af gehaald voor de rest van de app.
        WindowInsets alles = getParent() == getRootView() ? getRootWindowInsets() : in;
        if (Build.VERSION.SDK_INT >= 30 && alles != null) vrij(alles);
        return in;
    }

    @TargetApi(30)
    private void vrij(WindowInsets in) {
        Insets i = in.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
        kolom.setPadding(i.left, 0, i.right, 0);
        ruimte(i.top, i.bottom);
    }

    private void ruimte(int top, int einde) {
        kop.setPadding(dp(26), top + dp(56), dp(26), 0);
        kolom.setPadding(kolom.getPaddingLeft(), 0, kolom.getPaddingRight(), einde + dp(12));
    }

    // ───────── Wat erop staat ─────────

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private int kleur(String naam) { return VoorkantRegel.kleur(thema, donker, naam); }

    /** Een regel in de letter van je thema. {@code dik}: 400 is gewoon, 600 is vet. res/font/geist.ttf is de Geist uit web/fonts, in de vorm die Android kan lezen. */
    private TextView tekst(String zin, int maat, int dik) {
        TextView t = new TextView(getContext());
        zet(t, maat, dik);
        if (zin != null) t.setText(Taal.t(getContext(), zin));
        return t;
    }

    private void zet(TextView t, int maat, int dik) {
        String letter = VoorkantRegel.letter(thema, donker);
        t.setTextSize(maat);
        if ("geist".equals(letter)) {
            t.setTypeface(getResources().getFont(R.font.geist));
            t.setFontVariationSettings("'wght' " + dik);
        } else t.setTypeface("schreef".equals(letter) ? Typeface.SERIF : dik < 400 ? Typeface.create("sans-serif-light", Typeface.NORMAL) : dik >= 550 ? Typeface.create("sans-serif-medium", Typeface.NORMAL) : Typeface.SANS_SERIF);
    }

    /** Het beeldmerk in de kleur van je thema. */
    private Drawable merk() {
        GradientDrawable vlak = new GradientDrawable();
        vlak.setColor(kleur("--merk"));
        vlak.setCornerRadius(dp(13));
        Drawable huis = getContext().getDrawable(R.drawable.merk_huis).mutate();
        huis.setTint(kleur("--merk"));
        return new LayerDrawable(new Drawable[]{vlak, getContext().getDrawable(R.drawable.merk_wolk), huis});
    }

    /** Een vel onderaan, met het beeldmerk en een kop. Wat erin komt zet je er met {@code addView} bij. Geeft de regel onder de kop in {@code regel[0]}, voor een melding. */
    LinearLayout vel(String titel, TextView[] regel) {
        LinearLayout vel = new LinearLayout(getContext());
        vel.setOrientation(LinearLayout.VERTICAL);
        vel.setPadding(dp(20), dp(20), dp(20), dp(12));
        GradientDrawable vlak = new GradientDrawable();
        vlak.setColor(kleur("--panel"));
        vlak.setCornerRadius(dp(ThemaRegel.maat(thema, donker, "--radius-l", 18) + 6));
        vel.setBackground(vlak);
        vel.setElevation(dp(10));

        LinearLayout rij = new LinearLayout(getContext());
        rij.setGravity(Gravity.CENTER_VERTICAL);
        View merk = new View(getContext());
        merk.setBackground(merk());
        rij.addView(merk, new LinearLayout.LayoutParams(dp(46), dp(46)));
        LinearLayout namen = new LinearLayout(getContext());
        namen.setOrientation(LinearLayout.VERTICAL);
        namen.setPadding(dp(13), 0, 0, 0);
        TextView kopregel = tekst(titel, 20, 620), melding = tekst(null, 14, 450);
        kopregel.setTextColor(kleur("--text"));
        kopregel.setLetterSpacing(-0.02f);
        if (Build.VERSION.SDK_INT >= 28) kopregel.setAccessibilityHeading(true);
        melding.setTextColor(kleur("--danger"));
        melding.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        namen.addView(kopregel);
        namen.addView(melding);
        rij.addView(namen, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));
        vel.addView(rij);
        regel[0] = melding;

        int breed = Math.min(getResources().getDisplayMetrics().widthPixels - dp(24), dp(440)); // op een tablet niet over de hele breedte
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(breed, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.gravity = Gravity.CENTER_HORIZONTAL;
        kolom.addView(vel, p);
        kolom.setClipToPadding(false);
        kolom.setClipChildren(false);
        return vel;
    }

    /** Een knop over de hele breedte. {@code icoon} mag 0 zijn; zonder {@code vol} is het een knop met alleen letters. */
    Button knop(String zin, int icoon, boolean vol, OnClickListener tik) {
        Button b = new Button(getContext(), null, 0);
        zet(b, 16, vol ? 600 : 520);
        b.setText(Taal.t(getContext(), zin));
        b.setAllCaps(false);
        b.setMinHeight(dp(50));
        b.setGravity(Gravity.CENTER);
        b.setClickable(true);
        b.setFocusable(true);
        int inkt = kleur(vol ? "--accent-ink" : "--accent");
        float hoek = dp(ThemaRegel.maat(thema, donker, "--hoek-knop", 10));
        GradientDrawable vlak = new GradientDrawable(), masker = new GradientDrawable();
        vlak.setColor(vol ? kleur("--accent") : Color.TRANSPARENT);
        vlak.setCornerRadius(hoek);
        masker.setColor(Color.WHITE);
        masker.setCornerRadius(hoek);
        b.setBackground(new RippleDrawable(ColorStateList.valueOf(inkt & 0xffffff | 0x33000000), vlak, masker));
        b.setTextColor(inkt);
        b.setPadding(dp(16), dp(8), dp(16), dp(8));
        if (icoon != 0) {
            Drawable d = getContext().getDrawable(icoon).mutate();
            d.setTint(inkt);
            b.setCompoundDrawablesRelativeWithIntrinsicBounds(d, null, null, null);
            b.setCompoundDrawablePadding(dp(9));
            // Android zet het icoon tegen de rand; hier hoort het naast de letters.
            b.addOnLayoutChangeListener((v, l, t, r, o, l2, t2, r2, o2) -> {
                float samen = b.getPaint().measureText(b.getText().toString()) + d.getIntrinsicWidth() + dp(9);
                int naast = Math.max(dp(16), Math.round((r - l - samen) / 2));
                if (naast != b.getPaddingLeft()) b.post(() -> b.setPadding(naast, dp(8), naast, dp(8)));
            });
        }
        b.setOnClickListener(tik);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(vol ? 18 : 4);
        b.setLayoutParams(p);
        return b;
    }

    /** Duurt het openen wat langer, dan staat er onderaan waar het op wacht. */
    void wacht(String zin) {
        TextView t = tekst(zin, 15, 480);
        t.setTextColor(foto == null ? kleur("--text") : ThemaRegel.licht(onder == null ? kleur("--bg") : onder) ? 0xff0b1622 : Color.WHITE);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(26), 0, dp(26), dp(28));
        kolom.addView(t);
    }

    /**
     * Wat Android zelf even toont voordat de app er is (het icoon op een vlak): licht of donker zoals jij koos, ook als je telefoon op het andere staat. Android onthoudt dit
     * voor de volgende keer.
     */
    static void begin(Activity a) {
        if (Build.VERSION.SDK_INT < 31) return;
        String thema = Prefs.str(a, Prefs.THEMA);
        boolean licht = !ThemaRegel.donker(thema, true), donker = ThemaRegel.donker(thema, false);
        a.getSplashScreen().setSplashScreenTheme(licht ? R.style.Begin_Licht : donker ? R.style.Begin_Donker : 0);
    }
}
