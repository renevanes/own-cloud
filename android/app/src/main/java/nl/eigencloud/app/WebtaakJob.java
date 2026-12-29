package nl.eigencloud.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;
import android.os.Handler;
import android.os.Looper;

import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import nl.eigencloud.core.Json;

/**
 * Webtaken op de achtergrond ({@link WebtaakRun}). Elk uur vraagt de app aan je cloud welke taken aan de beurt zijn; daarvan doet hij er één tegelijk. Alleen
 * taken die op deze telefoon zijn voorgedaan. Een taak die iets verstuurt of wijzigt loopt hier nooit: daar hoort jouw ja bij.
 */
public final class WebtaakJob extends JobService {
    private static final int PERIODIC = 7303, NU = 7304;
    private volatile boolean gestopt;

    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null || js.getPendingJob(PERIODIC) != null) return;
        js.schedule(new JobInfo.Builder(PERIODIC, new ComponentName(c, WebtaakJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setRequiresBatteryNotLow(true).setPeriodic(3_600_000L).setPersisted(true).build());
    }

    static void cancel(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js != null) js.cancel(PERIODIC);
    }

    /** Is er nog een aan de beurt? */
    private static void nogEen(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js != null) js.schedule(new JobInfo.Builder(NU, new ComponentName(c, WebtaakJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setMinimumLatency(60_000).build());
    }

    @Override
    public boolean onStartJob(JobParameters params) {
        gestopt = false;
        Context c = getApplicationContext();
        new Thread(() -> {
            for (int nr : Clouds.alle(c)) if (kies(Clouds.in(c, nr), params)) return;
            jobFinished(params, false);
        }, "eigen-webtaken").start();
        return true;
    }

    /** Geeft true als er iets te doen is; dan sluit die ronde de taak zelf af. */
    private boolean kies(Context c, JobParameters params) {
        List<Object> hier = FactuurSites.taken(c, false);
        CloudApi api = CloudApi.fromApp(c);
        if (hier.isEmpty() || api == null) return false;
        Map<String, Object> gevonden = null;
        try {
            Object lijst = api.getOrNull("/api/webtaken");
            if (lijst == null) return false;
            List<Object> er = new ArrayList<>();
            String id = null;
            for (Object t : Json.listAt(lijst, "items")) {
                String x = Json.str(t, "id");
                er.add(x);
                if (id == null && hier.contains(x) && "telefoon".equals(Json.str(t, "waar")) && Json.truthy(Json.path(t, "beurt")) && !Json.truthy(Json.path(t, "vraagtJa"))) id = x;
            }
            // In je cloud weggehaald: dan hoeft deze telefoon er ook niets meer van te weten.
            for (Object x : hier) if (!er.contains(x)) FactuurSites.vergeetTaak(c, String.valueOf(x), true);
            if (id != null) gevonden = Json.asMap(api.getOrNull("/api/webtaken/" + id + "/werk"));
        } catch (IOException | RuntimeException e) {
            // geen verbinding, of het onderdeel staat uit: de volgende keer weer
        }
        Map<String, Object> taak = gevonden;
        if (taak == null) return false;
        new Handler(Looper.getMainLooper()).post(() -> {
            boolean loopt = !gestopt && WebtaakRun.begin(c, api, taak, null, null, (reden) -> {
                jobFinished(params, false);
                if (!gestopt && !reden.equals("gestopt")) nogEen(c);
            });
            if (!loopt) jobFinished(params, false);
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters params) {
        gestopt = true;
        WebtaakRun r = WebtaakRun.LOPEND.get();
        if (r != null && !WebtaakActivity.open) r.stop();
        return false;
    }
}
