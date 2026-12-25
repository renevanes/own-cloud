package nl.eigencloud.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;
import android.os.PersistableBundle;

import java.io.IOException;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * Facturen ophalen op de achtergrond ({@link FactuurRun}). Een paar keer per dag kijkt de app welke websites volgens je cloud aan de
 * beurt zijn; daarvan doet hij er één tegelijk, want Android geeft een taak ongeveer tien minuten.
 */
public final class FactuurJob extends JobService {
    private static final int PERIODIC = 7301, NU = 7302;
    private volatile boolean gestopt;

    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null || js.getPendingJob(PERIODIC) != null) return;
        js.schedule(new JobInfo.Builder(PERIODIC, new ComponentName(c, FactuurJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setRequiresBatteryNotLow(true).setPeriodic(4 * 3_600_000L).setPersisted(true).build());
    }

    static void cancel(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js != null) js.cancel(PERIODIC);
    }

    /** Eén website nu ({@code id}), of de volgende die aan de beurt is (null). */
    static void nu(Context c, String id) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null) return;
        PersistableBundle extra = new PersistableBundle();
        if (id != null) {
            extra.putString("id", id);
            extra.putInt("cloud", Clouds.nr(c));
        }
        JobInfo.Builder b = new JobInfo.Builder(NU, new ComponentName(c, FactuurJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setExtras(extra);
        js.schedule((id != null ? b.setOverrideDeadline(1_000) : b.setMinimumLatency(60_000)).build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        gestopt = false;
        Context c = getApplicationContext();
        String vraag = params.getExtras().getString("id");
        new Thread(() -> {
            if (vraag != null) { if (!kies(Clouds.in(c, params.getExtras().getInt("cloud", 0)), params, vraag)) jobFinished(params, false); return; }
            for (int nr : Clouds.alle(c)) if (kies(Clouds.in(c, nr), params, null)) return; // één tegelijk; daarna kijkt hij weer bij allemaal
            jobFinished(params, false);
        }, "eigen-facturen").start();
        return true;
    }

    /** Geeft true als er iets op te halen is; dan sluit die ronde de taak zelf af. */
    private boolean kies(Context c, JobParameters params, String vraag) {
        Map<String, Object> site = null;
        CloudApi api = CloudApi.fromApp(c);
        try {
            String id = vraag;
            if (api != null && id == null) for (Object s : Json.listAt(api.getOrNull("/api/inkoop-websites"), "items")) {
                String x = Json.str(s, "id");
                if (id == null && x != null && Json.truthy(Json.path(s, "beurt")) && FactuurSites.van(c, x) != null) id = x;
            }
            if (api != null && id != null) site = Json.asMap(api.getOrNull("/api/inkoop-websites/" + id + "/werk"));
        } catch (IOException | RuntimeException e) {
            // geen verbinding, of het onderdeel staat uit: de volgende keer weer
        }
        Map<String, Object> werk = site;
        if (werk == null) return false;
        FactuurSites.Gegevens geheim = FactuurSites.van(c, Json.str(werk, "id"));
        new Handler(Looper.getMainLooper()).post(() -> {
            boolean loopt = !gestopt && FactuurRun.begin(c, api, werk, geheim, null, (reden, nieuw) -> {
                jobFinished(params, false);
                if (!gestopt && !reden.equals("gestopt")) nu(c, null); // is er nog een aan de beurt?
            });
            if (!loopt) jobFinished(params, false);
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        gestopt = true;
        FactuurRun r = FactuurRun.LOPEND.get();
        if (r != null && !FactuurActivity.open) r.stop();
        return false;
    }
}
