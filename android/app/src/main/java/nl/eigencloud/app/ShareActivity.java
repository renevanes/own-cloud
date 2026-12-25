package nl.eigencloud.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.widget.Toast;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * "Delen → Eigen Cloud" zet foto's en video's in Foto's, "Delen → Bestanden in Eigen Cloud" zet elk soort bestand in
 * Bestanden, en "Delen → Later lezen" bewaart een link met de pagina erbij. Alles op de achtergrond.
 */
public final class ShareActivity extends Activity {
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        Intent in = getIntent();
        ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_SEND.equals(in.getAction())) {
            Uri u = in.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) uris.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(in.getAction())) {
            ArrayList<Uri> l = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (l != null) uris.addAll(l);
        }
        // Alleen wat een andere app echt aanbiedt; nooit een pad of iets uit deze app zelf.
        uris.removeIf(u -> u == null || !"content".equals(u.getScheme()) || String.valueOf(u.getAuthority()).startsWith(getPackageName()));
        if (uris.isEmpty()) {
            GedeeldeLink link = GedeeldeLink.uit(in.getCharSequenceExtra(Intent.EXTRA_TEXT), in.getCharSequenceExtra(Intent.EXTRA_SUBJECT));
            if (link != null) { kiesCloud(cloud -> bewaar(cloud, link)); return; }
            Toast.makeText(this, Taal.t(this, "Dit kan niet in je cloud worden gezet. Deel een bestand of een link."), Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        ClipData clip = ClipData.newRawUri("media", uris.get(0));
        for (int i = 1; i < uris.size(); i++) clip.addItem(new ClipData.Item(uris.get(i)));
        kiesCloud(cloud -> deel(cloud, clip));
    }

    /** Eén cloud: meteen. Bij meer clouds altijd vragen: iets van thuis hoort niet per ongeluk bij je werk. */
    private void kiesCloud(Consumer<Context> verder) {
        List<Context> clouds = new ArrayList<>();
        for (int nr : Clouds.alle(this)) if (CloudApi.fromApp(Clouds.in(this, nr)) != null) clouds.add(Clouds.in(this, nr));
        if (clouds.isEmpty()) {
            Toast.makeText(this, Taal.t(this, "Open eerst Eigen Cloud en log in"), Toast.LENGTH_LONG).show();
            startActivity(new Intent(this, MainActivity.class));
            finish();
        } else if (clouds.size() == 1) verder.accept(clouds.get(0));
        else {
            String[] namen = new String[clouds.size()];
            for (int i = 0; i < namen.length; i++) namen[i] = Clouds.naam(clouds.get(i));
            new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                    .setTitle(Taal.t(this, "In welke cloud?"))
                    .setItems(namen, (d, i) -> verder.accept(clouds.get(i)))
                    .setNegativeButton(Taal.t(this, "Annuleren"), (d, w) -> finish())
                    .setOnCancelListener(d -> finish())
                    .show();
        }
    }

    private void bewaar(Context cloud, GedeeldeLink link) {
        Notify.channels(this);
        SyncJob.shareLink(cloud, link);
        Toast.makeText(this, Taal.t(this, "Wordt bewaard in Later lezen"), Toast.LENGTH_SHORT).show();
        finish();
    }

    private void deel(Context cloud, ClipData clip) {
        Intent in = getIntent();
        int n = clip.getItemCount();
        Notify.channels(this);
        try {
            SyncJob.share(cloud, clip, in.getComponent() != null && in.getComponent().getClassName().endsWith(".ShareFiles"));
        } catch (SecurityException e) { // de andere app gaf het bestand niet echt vrij
            Toast.makeText(this, Taal.t(this, "Deze app geeft het bestand niet door. Bewaar het eerst op je telefoon."), Toast.LENGTH_LONG).show();
            finish();
            return;
        }
        Toast.makeText(this, Taal.t(this, n == 1 ? "Wordt in je cloud gezet" : n + " bestanden worden in je cloud gezet"), Toast.LENGTH_SHORT).show();
        finish();
    }

    static String displayName(Context c, Uri u) {
        try (Cursor cur = c.getContentResolver().query(u, new String[]{OpenableColumns.DISPLAY_NAME}, null, null, null)) {
            if (cur != null && cur.moveToFirst() && !cur.isNull(0)) return cur.getString(0);
        } catch (RuntimeException ignored) {
            // geen naam
        }
        String last = u.getLastPathSegment();
        return last == null ? "gedeeld" : last;
    }
}
