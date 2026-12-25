package nl.eigencloud.app;

import android.annotation.TargetApi;
import android.app.Activity;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.IOException;

import nl.eigencloud.core.Json;

/**
 * "Wil jij nu inloggen?" Je typt het getal dat op het andere scherm staat en bevestigt met je vingerafdruk of
 * schermvergrendeling. Een eigen scherm van de app, dus geen webpagina die iets anders kan laten zien dan je tekent.
 */
@TargetApi(29) // eerder kan een telefoon niet worden ingesteld (Goedkeuren.kan)
public final class GoedkeurActivity extends Activity {
    private final Handler main = new Handler(Looper.getMainLooper());
    private String id;
    private EditText getal;
    private Button goed, nee;
    private TextView fout;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        id = getIntent().getStringExtra("id");
        long over = getIntent().getLongExtra("over", 0);
        if (id == null || over <= 0 || b != null) { finish(); return; }
        setContentView(scherm());
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_STATE_VISIBLE | WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
        getal.requestFocus();
        main.postDelayed(() -> klaar("De vraag om in te loggen is verlopen."), over);
    }

    @Override
    protected void onDestroy() {
        main.removeCallbacksAndMessages(null);
        super.onDestroy();
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private TextView tekst(String s, int sp, int kleur) {
        TextView t = new TextView(this);
        t.setText(Taal.t(this, s));
        t.setTextSize(sp);
        t.setTextColor(kleur);
        t.setPadding(0, 0, 0, dp(12));
        return t;
    }

    private View scherm() {
        int donker = 0xff101916, zacht = 0xff5a6763;
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setPadding(dp(24), dp(56), dp(24), dp(24));
        TextView kop = tekst("Wil jij nu inloggen?", 26, donker);
        kop.setAccessibilityHeading(true);
        l.addView(kop);
        l.addView(tekst(getIntent().getStringExtra("apparaat") + ", " + Taal.t(this, "vanaf adres " + getIntent().getStringExtra("ip")) + ". "
                + Taal.t(this, getIntent().getBooleanExtra("zelfde", false) ? "Dat is hetzelfde netwerk als deze telefoon." : "Dat is een ander netwerk dan deze telefoon."), 16, donker));
        l.addView(tekst("Typ het getal dat op dat scherm staat. Heeft iemand anders je een getal gegeven? Kies dan nee.", 16, zacht));
        getal = new EditText(this);
        getal.setInputType(InputType.TYPE_CLASS_NUMBER);
        getal.setFilters(new InputFilter[]{new InputFilter.LengthFilter(2)});
        getal.setTextSize(36);
        getal.setGravity(Gravity.CENTER);
        getal.setContentDescription(Taal.t(this, "Getal op het andere scherm"));
        l.addView(getal);
        fout = tekst("", 15, 0xffb3261e);
        fout.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        l.addView(fout);
        goed = new Button(this, null, android.R.attr.buttonStyle);
        goed.setText(Taal.t(this, "Goedkeuren"));
        goed.setAllCaps(false);
        goed.setEnabled(false);
        // Ligt er een ander venster overheen, dan telt een tik niet.
        goed.setFilterTouchesWhenObscured(true);
        goed.setOnClickListener(v -> bevestig());
        l.addView(goed);
        nee = new Button(this, null, android.R.attr.borderlessButtonStyle);
        nee.setText(Taal.t(this, "Nee, dit ben ik niet"));
        nee.setAllCaps(false);
        nee.setOnClickListener(v -> stuur("nee", Json.obj(), "Geweigerd. Er is niemand ingelogd."));
        l.addView(nee);
        getal.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) { /* niets */ }

            @Override public void onTextChanged(CharSequence s, int a, int b, int c) { /* niets */ }

            @Override public void afterTextChanged(Editable s) { goed.setEnabled(s.length() == 2); }
        });
        ScrollView sv = new ScrollView(this);
        sv.addView(l);
        return sv;
    }

    private void bevestig() {
        String n = getal.getText().toString();
        bezig(true);
        Goedkeuren.goed(this, id, n, new Goedkeuren.Klaar() {
            @Override public void goed(String handtekening) {
                stuur("goed", Json.obj("sleutel", Goedkeuren.sleutel(GoedkeurActivity.this), "getal", n, "handtekening", handtekening), "Goedgekeurd. Het andere scherm logt nu in.");
            }

            @Override public void fout(String uitleg) { mis(uitleg); }
        });
    }

    private void bezig(boolean ja) {
        goed.setEnabled(!ja && getal.length() == 2);
        nee.setEnabled(!ja);
        if (ja) fout.setText("");
    }

    private void mis(String uitleg) {
        if (isFinishing()) return;
        bezig(false);
        fout.setText(Taal.t(this, uitleg));
    }

    private void stuur(String wat, Object body, String gelukt) {
        bezig(true);
        new Thread(() -> {
            try {
                CloudApi api = CloudApi.fromApp(Clouds.in(this, getIntent().getIntExtra(MainActivity.EXTRA_CLOUD, Clouds.nr(this))));
                if (api == null) throw new IOException("Log eerst in de app in");
                api.sendJson("POST", "/api/security/telefoon/vragen/" + id + "/" + wat, body);
                main.post(() -> klaar(gelukt));
            } catch (CloudApi.Refused e) {
                // Verkeerd getal of verlopen: deze vraag is voorbij.
                main.post(() -> { if (e.definitief()) klaar(e.getMessage()); else mis(e.getMessage()); });
            } catch (IOException | RuntimeException e) {
                main.post(() -> mis("Geen verbinding met je cloud. Probeer het opnieuw."));
            }
        }, "eigen-goedkeuren").start();
    }

    private void klaar(String tekst) {
        if (isFinishing()) return;
        Toast.makeText(this, Taal.t(this, tekst), Toast.LENGTH_LONG).show();
        finish();
    }
}
