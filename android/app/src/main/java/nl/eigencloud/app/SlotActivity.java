package nl.eigencloud.app;

import android.app.Activity;
import android.app.KeyguardManager;
import android.content.Intent;
import android.content.res.Configuration;
import android.hardware.biometrics.BiometricManager;
import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.TextView;

/**
 * Het slot van de app ({@link Appslot}): vraagt meteen om je vingerafdruk of gezicht, en anders om de pincode, het patroon of het
 * wachtwoord van je telefoon. Ligt over het scherm heen waar je was; dat blijft precies zoals het stond. Hoe het eruitziet staat in {@link Voorkant}.
 */
public final class SlotActivity extends Activity {
    private static final int REQ_SCHERMSLOT = 1;

    private TextView fout;
    /** De foto met de groet; {@link Rand} geeft de balken van de telefoon dezelfde kleuren. */
    Voorkant voorkant;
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
        if (voorkant.verlopen()) setContentView(scherm());
        verder();
    }

    /** De telefoon werd licht of donker, of ging op zijn kant. */
    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        setContentView(scherm());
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

    @SuppressWarnings("deprecation") // de opvolger is er pas vanaf Android 14
    private void open() {
        Appslot.ontgrendeld();
        finish();
        overridePendingTransition(0, android.R.anim.fade_out);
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
        meld("");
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
                    if (code != BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED && code != BiometricPrompt.BIOMETRIC_ERROR_CANCELED) meld(melding);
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
            meld(Taal.t(this, "Je telefoon kan het ontgrendelscherm niet openen. Probeer het opnieuw."));
        }
    }

    @Override
    protected void onActivityResult(int req, int result, Intent data) {
        if (req != REQ_SCHERMSLOT) { super.onActivityResult(req, result, data); return; }
        vanzelf = false;
        if (result == RESULT_OK) open();
    }

    private View scherm() {
        String stond = fout == null ? "" : fout.getText().toString();
        TextView[] regel = new TextView[1];
        voorkant = new Voorkant(this);
        voorkant.gemeten(() -> Rand.kleur(this));
        LinearLayout vel = voorkant.vel("Eigen Cloud is op slot", regel);
        fout = regel[0];
        meld(stond);
        vel.addView(voorkant.knop("Ontgrendelen", R.drawable.vingerafdruk, true, v -> vraag()));
        vel.addView(voorkant.knop("Pincode, patroon of wachtwoord", 0, false, v -> schermslot()));
        return voorkant;
    }

    private void meld(CharSequence zin) {
        fout.setText(zin);
        fout.setVisibility(zin.length() == 0 ? View.GONE : View.VISIBLE);
    }
}
