package nl.eigencloud.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.view.Gravity;
import android.view.View;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/**
 * Het slot van de app ({@link Appslot}): vraagt meteen om je vingerafdruk of gezicht, en anders om de pincode, het patroon of het
 * wachtwoord van je telefoon. Ligt over het scherm heen waar je was; dat blijft precies zoals het stond.
 */
public final class SlotActivity extends Activity {
    private static final int REQ_SCHERMSLOT = 1;

    private TextView fout;
    /** Net in beeld gekomen: vanzelf vragen. Breek je af, dan niet meteen weer; daar is de knop voor. */
    private boolean vanzelf;
    private CancellationSignal bezig;

    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        setContentView(scherm());
    }

    @Override
    protected void onStart() {
        super.onStart();
        vanzelf = true;
        verder();
    }

    @Override
    protected void onResume() {
        super.onResume();
        verder();
        if (hasWindowFocus()) vraagVanzelf();
    }

    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) vraagVanzelf(); // eerder kan Android de vraag meteen weer wegdoen
    }

    @Override
    protected void onStop() {
        super.onStop();
        // Android 10 toont de pincode als een eigen scherm: dan juist niet afbreken.
        if (Build.VERSION.SDK_INT >= 30) stop();
    }

    @Override
    protected void onDestroy() {
        stop();
        super.onDestroy();
    }

    /** Terug is weg uit de app, niet langs het slot. */
    @Override
    public void onBackPressed() { moveTaskToBack(true); }

    /** Niet (meer) op slot, bijvoorbeeld omdat de schermvergrendeling van de telefoon weg is: door naar de app. */
    private void verder() { if (!isFinishing() && !Appslot.dicht(this)) finish(); }

    private void open() {
        Appslot.ontgrendeld();
        finish();
    }

    private void stop() {
        CancellationSignal s = bezig;
        bezig = null;
        if (s != null) s.cancel();
    }

    private void vraagVanzelf() {
        if (vanzelf && bezig == null && !isFinishing()) vraag();
    }

    private void vraag() {
        vanzelf = false;
        fout.setText("");
        if (Build.VERSION.SDK_INT < 29) { schermslot(); return; }
        stop();
        CancellationSignal s = bezig = new CancellationSignal();
        BiometricPrompt.Builder b = new BiometricPrompt.Builder(this).setTitle(Taal.t(this, "Eigen Cloud openen")).setConfirmationRequired(false);
        if (Build.VERSION.SDK_INT >= 30) b.setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_WEAK | BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        else b.setDeviceCredentialAllowed(true);
        try {
            b.build().authenticate(s, getMainExecutor(), new BiometricPrompt.AuthenticationCallback() {
                @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult r) { if (bezig == s) { bezig = null; open(); } }

                @Override public void onAuthenticationError(int code, CharSequence melding) {
                    if (bezig != s) return;
                    bezig = null;
                    if (code != BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED && code != BiometricPrompt.BIOMETRIC_ERROR_CANCELED) fout.setText(melding);
                }
            });
        } catch (RuntimeException e) { // een telefoon die deze vraag niet kent
            bezig = null;
            schermslot();
        }
    }

    /** Het gewone ontgrendelscherm van Android. Werkt op elke telefoon, ook als de vingerafdruklezer het niet doet. */
    @SuppressWarnings("deprecation") // de opvolger is BiometricPrompt, en dit is juist de uitweg daarvoor
    private void schermslot() {
        vanzelf = false;
        stop();
        Intent i = getSystemService(KeyguardManager.class).createConfirmDeviceCredentialIntent(Taal.t(this, "Eigen Cloud openen"), null);
        if (i == null) { verder(); return; }
        try {
            startActivityForResult(i, REQ_SCHERMSLOT);
        } catch (RuntimeException e) {
            fout.setText(Taal.t(this, "Je telefoon kan het ontgrendelscherm niet openen. Probeer het opnieuw."));
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req != REQ_SCHERMSLOT) { super.onActivityResult(req, result, data); return; }
        vanzelf = false;
        if (result == RESULT_OK) open();
    }

    private int dp(int n) { return Math.round(n * getResources().getDisplayMetrics().density); }

    private View scherm() {
        LinearLayout l = new LinearLayout(this);
        l.setOrientation(LinearLayout.VERTICAL);
        l.setGravity(Gravity.CENTER);
        l.setPadding(dp(32), dp(32), dp(32), dp(32));
        ImageView logo = new ImageView(this);
        logo.setImageDrawable(getApplicationInfo().loadIcon(getPackageManager()));
        l.addView(logo, new LinearLayout.LayoutParams(dp(80), dp(80)));
        TextView kop = new TextView(this);
        kop.setText(Taal.t(this, "Eigen Cloud is op slot"));
        kop.setTextAppearance(android.R.style.TextAppearance_Material_Headline);
        kop.setGravity(Gravity.CENTER);
        kop.setPadding(0, dp(20), 0, dp(12));
        if (Build.VERSION.SDK_INT >= 28) kop.setAccessibilityHeading(true);
        l.addView(kop);
        fout = new TextView(this);
        fout.setTextSize(16);
        fout.setGravity(Gravity.CENTER);
        fout.setPadding(0, 0, 0, dp(12));
        fout.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        l.addView(fout);
        l.addView(knop("Ontgrendelen", android.R.attr.buttonStyle, v -> vraag()));
        l.addView(knop("Pincode, patroon of wachtwoord", android.R.attr.borderlessButtonStyle, v -> schermslot()));
        ScrollView sv = new ScrollView(this);
        sv.setFillViewport(true);
        sv.addView(l);
        return sv;
    }

    private Button knop(String tekst, int stijl, View.OnClickListener tik) {
        Button b = new Button(this, null, stijl);
        b.setText(Taal.t(this, tekst));
        b.setAllCaps(false);
        b.setOnClickListener(tik);
        return b;
    }
}
