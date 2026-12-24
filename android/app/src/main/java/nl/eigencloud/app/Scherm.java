package nl.eigencloud.app;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

/** Een scherm dat zelf de camera, een bestandskiezer of een bevestiging van Android opent: dat telt niet als weggaan ({@link Appslot}). */
abstract class Scherm extends Activity {
    @Override
    public void startActivityForResult(Intent i, int req, Bundle opties) {
        if (req >= 0) Appslot.uitstap(); // startActivity komt hier ook langs, met -1
        super.startActivityForResult(i, req, opties);
    }
}
