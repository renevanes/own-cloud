package nl.eigencloud.app;

import android.app.Activity;
import android.content.Intent;
import android.content.IntentSender;
import android.os.Bundle;

/**
 * Elk scherm van de app dat iets uit je cloud toont. Houdt voor het slot ({@link Appslot}) bij wanneer je echt weggaat, en wat de app zelf
 * opent: de camera, een bestandskiezer, een bevestiging van Android of een ander eigen scherm telt niet als weggaan.
 */
abstract class Scherm extends Activity {
    @Override
    public void startActivityForResult(Intent i, int req, Bundle opties) { // startActivity komt hier ook langs, met -1
        boolean eigen = i.getComponent() != null && getPackageName().equals(i.getComponent().getPackageName());
        // De keuze "delen met" ligt over dit scherm heen. Kies je daar een app, dan gaat dit scherm alsnog uit beeld en ben je wel weg.
        if (eigen || Intent.ACTION_CHOOSER.equals(i.getAction())) Appslot.eroverheen();
        else if (req >= 0) Appslot.uitstap();
        super.startActivityForResult(i, req, opties);
    }

    /** Een vraag of venster van Android zelf, zoals foto's verwijderen of afdrukken. */
    @Override
    public void startIntentSenderForResult(IntentSender i, int req, Intent extra, int masker, int waarden, int vlaggen, Bundle opties) throws IntentSender.SendIntentException {
        Appslot.uitstap();
        super.startIntentSenderForResult(i, req, extra, masker, waarden, vlaggen, opties);
    }

    @Override
    public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        if (results.length > 0) Appslot.beantwoord(); // leeg: afgebroken, bijvoorbeeld omdat je intussen weg was
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        Appslot.verlaat();
    }

    /** Terug vanaf het onderste scherm is weg uit de app; Android noemt dat geen vertrek. */
    @Override
    @SuppressWarnings("deprecation") // zie Rand: de schermen houden hun eigen onBackPressed
    public void onBackPressed() {
        if (isTaskRoot()) Appslot.weg();
        super.onBackPressed();
    }
}
