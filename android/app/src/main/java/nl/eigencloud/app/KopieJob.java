package nl.eigencloud.app;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Houdt de kopie op deze telefoon bij ({@link Kopie}). Android start ons alleen op wifi en aan de lader, en geeft ongeveer 10 minuten; is er dan nog werk,
 * dan plannen we meteen de volgende. "Nu bijwerken" wacht alleen op wifi.
 */
public final class KopieJob extends JobService {
    private static final int VAST = 7201, VERDER = 7202, NU = 7203;
    private static final ExecutorService POOL = Executors.newSingleThreadExecutor();
    private volatile boolean stopped;

    private static JobInfo.Builder taak(Context c, int id) {
        return new JobInfo.Builder(id, new ComponentName(c, KopieJob.class)).setRequiredNetworkType(JobInfo.NETWORK_TYPE_UNMETERED);
    }

    /** De vaste taak, zolang er bij een van je clouds een kopie aan staat. */
    static void plan(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        boolean nodig = false;
        for (int nr : Clouds.alle(c)) nodig |= Kopie.aan(Clouds.in(c, nr));
        if (!nodig) { js.cancel(VAST); js.cancel(VERDER); js.cancel(NU); }
        else if (js.getPendingJob(VAST) == null) js.schedule(taak(c, VAST).setRequiresCharging(true).setPeriodic(2 * 3_600_000L).setPersisted(true).build());
    }

    static void nu(Context c) { c.getSystemService(JobScheduler.class).schedule(taak(c, NU).build()); }

    @Override
    public boolean onStartJob(JobParameters p) {
        stopped = false;
        Context c = getApplicationContext();
        int id = p.getJobId();
        POOL.execute(() -> {
            long tot = System.currentTimeMillis() + 8 * 60_000L;
            boolean meer = false;
            try {
                List<Integer> alle = Clouds.alle(c);
                for (int i = 0; i < alle.size() && !stopped; i++) {
                    Context hier = Clouds.in(c, alle.get(i));
                    if (id == NU ? !Kopie.aan(hier) : !Kopie.beurt(hier)) continue;
                    long nu = System.currentTimeMillis();
                    meer |= Kopie.ronde(hier, () -> stopped, nu + (tot - nu) / (alle.size() - i));
                }
            } finally {
                jobFinished(p, false);
                // Pas na jobFinished: een taak met hetzelfde nummer inplannen terwijl hij loopt, zou hem stoppen.
                if (meer && !stopped) c.getSystemService(JobScheduler.class).schedule(taak(c, id == NU ? NU : VERDER).setRequiresCharging(id != NU).build());
            }
        });
        return true;
    }

    @Override
    public boolean onStopJob(JobParameters p) {
        stopped = true;
        return true; // later verder waar hij was
    }
}
