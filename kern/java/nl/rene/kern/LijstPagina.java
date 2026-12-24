package nl.rene.kern;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;
import java.util.function.IntConsumer;

/**
 * Pagina's in plaats van lange lijsten in de vensters van Java (wens van Rene, 18-12-2026: "geen lange pagina's of lange
 * lijsten die scrollen vereisen", ook geen Meer tonen). Werkt zoals {@code uiPagDeel} in de interface: zoveel rijen per
 * pagina als Rene koos bij Instellingen → Weergave (store {@code lijstPagina}, via het instellingenbestand {@code webstore}),
 * en eronder de balk ‹ 1 2 … 9 › met "16–30 van 340". De pagina zelf houdt het venster bij (alleen in het geheugen).
 * Test: {@code LijstPaginaTest}.
 */
public final class LijstPagina {
    private LijstPagina() { }

    public static final int[] KEUZE = {10, 15, 20, 25};
    public static final int STD = 15;

    /** Zuiver: rijen per pagina uit de bewaarde interface-instellingen (JSON van {@code webstore}/{@code all}). */
    public static int grootteUit(String webstore) {
        try {
            String v = new JSONObject(webstore == null ? "" : webstore).optString("rt.lijstPagina", "");
            int n = Integer.parseInt(v.trim());
            for (int k : KEUZE) if (k == n) return n;
        } catch (Exception ignored) { }
        return STD;
    }

    /**
     * Rijen per pagina. De bewaarde interface-instellingen zijn tot honderden kB JSON en dit wordt bij elke weergave
     * gevraagd (elke zoekletter in een lijst van Java): zolang Android dezelfde tekst teruggeeft (hetzelfde object, de
     * instellingen veranderden niet), de vorige uitkomst.
     */
    public static int grootte(Context c) {
        String s = c.getSharedPreferences("webstore", Context.MODE_PRIVATE).getString("all", "");
        Object[] w = laatst;
        if (w != null && w[0] == s) return (Integer) w[1];
        int n = grootteUit(s);
        laatst = new Object[]{s, n};
        return n;
    }
    private static volatile Object[] laatst;

    public static int paginas(int totaal, int g) { return Math.max(1, (Math.max(0, totaal) + g - 1) / g); }

    /** De pagina binnen de grenzen (een lijst die korter werd). */
    public static int klem(int p, int totaal, int g) { return Math.min(Math.max(0, p), paginas(totaal, g) - 1); }

    /** Zuiver: de rijen van pagina {@code p} (al geklemd). */
    public static <T> List<T> deel(List<T> l, int p, int g) {
        int van = Math.min(l.size(), p * g), tot = Math.min(l.size(), van + g);
        return new ArrayList<>(l.subList(van, tot));
    }

    /** Zuiver: welke paginaknoppen er staan (0-gebaseerd); -1 = "…". De eerste, de laatste, de huidige en {@code buren}
     *  ernaast (op een smal scherm 0: anders past de balk niet). */
    public static List<Integer> knoppen(int p, int n) { return knoppen(p, n, 1); }

    public static List<Integer> knoppen(int p, int n, int buren) {
        List<Integer> r = new ArrayList<>();
        for (int i = 0; i < n; i++) {
            if (i == 0 || i == n - 1 || Math.abs(i - p) <= buren) r.add(i);
            else if (r.get(r.size() - 1) != -1) r.add(-1);
        }
        return r;
    }

    /** De balk, of null bij één pagina. {@code naar} krijgt de gekozen pagina. */
    public static View balk(Context c, int p, int totaal, int g, int ink, int muted, int primary, int onPrimary, boolean en,
                     IntConsumer naar) {
        int n = paginas(totaal, g);
        if (n <= 1) return null;
        float d = c.getResources().getDisplayMetrics().density;
        LinearLayout v = new LinearLayout(c);
        v.setOrientation(LinearLayout.VERTICAL);
        v.setGravity(Gravity.CENTER_HORIZONTAL);
        v.setPadding(0, Math.round(6 * d), 0, Math.round(6 * d));
        LinearLayout rij = new LinearLayout(c);
        rij.setOrientation(LinearLayout.HORIZONTAL);
        rij.setGravity(Gravity.CENTER);
        v.addView(rij, new LinearLayout.LayoutParams(-1, -2));
        rij.addView(knop(c, d, "‹", en ? "Previous page" : "Vorige pagina", p > 0, false, ink, primary, onPrimary,
                () -> naar.accept(p - 1)));
        // Elke knop is minstens 48dp breed (44 + marge): met de buren erbij zijn het er tot 9, dat past alleen op een breed scherm
        float breed = c.getResources().getDisplayMetrics().widthPixels / d;
        for (int i : knoppen(p, n, breed >= 480 ? 1 : 0)) {
            if (i < 0) { rij.addView(knop(c, d, "…", null, false, false, muted, primary, onPrimary, null)); continue; }
            String label = (en ? "Page " : "Pagina ") + (i + 1) + (en ? " of " : " van ") + n
                    + (i == p ? (en ? ", current page" : ", huidige pagina") : "");
            final int naarI = i;
            rij.addView(knop(c, d, String.valueOf(i + 1), label, i != p, i == p, ink, primary, onPrimary,
                    () -> naar.accept(naarI)));
        }
        rij.addView(knop(c, d, "›", en ? "Next page" : "Volgende pagina", p < n - 1, false, ink, primary, onPrimary,
                () -> naar.accept(p + 1)));
        TextView tel = new TextView(c);
        tel.setText(Regio.num(c, p * g + 1, 0) + "–" + Regio.num(c, Math.min(totaal, p * g + g), 0)
                + (en ? " of " : " van ") + Regio.num(c, totaal, 0));
        tel.setTextSize(13); tel.setTextColor(muted); tel.setGravity(Gravity.CENTER);
        tel.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        v.addView(tel, new LinearLayout.LayoutParams(-1, -2));
        return v;
    }

    private static TextView knop(Context c, float d, String tekst, String label, boolean aan, boolean huidig, int ink,
                                 int primary, int onPrimary, Runnable klik) {
        TextView b = new TextView(c);
        b.setText(tekst);
        b.setTextSize(16);
        b.setGravity(Gravity.CENTER);
        boolean puntjes = label == null;
        b.setMinWidth(Math.round((puntjes ? 16 : 44) * d)); b.setMinHeight(Math.round(44 * d));
        b.setPadding(puntjes ? 0 : Math.round(6 * d), 0, puntjes ? 0 : Math.round(6 * d), 0);
        b.setSelected(huidig);
        b.setTextColor(huidig ? onPrimary : ink);
        if (huidig) {
            b.setTypeface(Typeface.DEFAULT_BOLD);
            GradientDrawable g = new GradientDrawable();
            g.setCornerRadius(22 * d); g.setColor(primary);
            b.setBackground(g);
        }
        if (label == null) b.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        else b.setContentDescription(label);
        if (aan && klik != null) { b.setOnClickListener(x -> klik.run()); b.setClickable(true); }
        else if (!huidig && label != null) { b.setEnabled(false); b.setAlpha(0.35f); }
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(-2, -2);
        lp.leftMargin = Math.round(2 * d); lp.rightMargin = Math.round(2 * d);
        b.setLayoutParams(lp);
        return b;
    }
}
