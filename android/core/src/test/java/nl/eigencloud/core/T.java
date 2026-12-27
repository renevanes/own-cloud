package nl.eigencloud.core;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.util.Map;
import java.util.Objects;

/** Minimal test harness (no JUnit available): assertions, failure count, fixtures and outputs. */
final class T {
    private T() {}

    static int failures = 0;
    static int checks = 0;

    static void check(boolean ok, String what) {
        checks++;
        if (!ok) {
            failures++;
            System.out.println("  FAIL: " + what);
        }
    }

    static void eq(Object expected, Object actual, String what) {
        checks++;
        if (!Objects.equals(expected, actual)) {
            failures++;
            String e = String.valueOf(expected), a = String.valueOf(actual);
            if (e.length() > 400 || a.length() > 400) {
                int i = 0;
                while (i < e.length() && i < a.length() && e.charAt(i) == a.charAt(i)) i++;
                int from = Math.max(0, i - 60);
                e = "…" + e.substring(from, Math.min(e.length(), i + 120));
                a = "…" + a.substring(from, Math.min(a.length(), i + 120));
            }
            System.out.println("  FAIL: " + what + "\n    expected: " + e + "\n    actual:   " + a);
        }
    }

    /** Asserts that the runnable throws and the message contains {@code part}. */
    static void throwsWith(String part, ThrowingRunnable r, String what) {
        checks++;
        try {
            r.run();
            failures++;
            System.out.println("  FAIL: " + what + " (no exception)");
        } catch (Exception e) {
            if (part != null && (e.getMessage() == null || !e.getMessage().contains(part))) {
                failures++;
                System.out.println("  FAIL: " + what + " (message: " + e.getMessage() + ")");
            }
        }
    }

    interface ThrowingRunnable { void run() throws Exception; }

    /** Runs a test body and exits with 0/1, printing a summary. */
    static void main(String name, ThrowingRunnable body) {
        try {
            body.run();
        } catch (Throwable e) {
            failures++;
            System.out.println("  FAIL: uncaught " + e);
            e.printStackTrace(System.out);
        }
        System.out.println("  " + name + ": " + (checks - failures) + "/" + checks + " checks passed");
        System.exit(failures == 0 ? 0 : 1);
    }

    static String buildDir() { return System.getProperty("build.dir", "build"); }

    static Map<String, Object> golden() throws IOException {
        File f = new File(buildDir(), "golden.json");
        return Json.parseObject(new String(Files.readAllBytes(f.toPath()), "UTF-8"));
    }

    static void writeOut(String name, Object json) throws IOException {
        File dir = new File(buildDir(), "java-out");
        dir.mkdirs();
        try (FileOutputStream o = new FileOutputStream(new File(dir, name))) { o.write(Bytes.utf8(Json.stringify(json, 1))); }
    }

    /** Alle opslag in de gedeelde code naar deze nepserver; leeg = de echte adressen. */
    static volatile String testS3 = "";

    /** De gedeelde console-code, zoals de app hem in een webweergave draait; hier in Node (scripts/android-kern.ts). */
    static ConsoleApi kern(ConsoleApi api) {
        String url = env("KERN_URL");
        if (url == null) throw new IllegalStateException("KERN_URL niet gezet");
        api.kern = new ConsoleApi.Kern() {
            private java.util.List<Object> routes;

            @Override public synchronized java.util.List<Object> routes() {
                try {
                    if (routes == null) routes = Json.asList(Json.parse(Http.request("GET", url, null, null, 10_000).text()));
                } catch (IOException e) { throw new IllegalStateException(e); }
                return routes;
            }

            /** De nagebootste aanbieders van de test ({@link Endpoints}) gaan mee; in de app gelden de echte. */
            @Override public Map<String, Object> vraag(Map<String, Object> v, ConsoleApi.Bewaar bewaar) throws IOException {
                Map<String, Object> o = Json.map(v, "omgeving");
                o.putAll(Json.obj("EIGEN_HETZNER_API", Endpoints.HETZNER, "EIGEN_SCW_API", Endpoints.SCALEWAY, "EIGEN_UPCLOUD_API", Endpoints.UPCLOUD, "EIGEN_DESEC_URL", Endpoints.DESEC,
                        "EIGEN_EXO_API", Endpoints.EXOSCALE, "EIGEN_OVH_API", Endpoints.OVH, "EIGEN_AWS_API", Endpoints.AWS, "EIGEN_AZURE_LOGIN", Endpoints.AZURE_LOGIN, "EIGEN_AZURE_API", Endpoints.AZURE,
                        "EIGEN_AZURE_PRICES", Endpoints.AZURE_PRICES, "EIGEN_GOOGLE_TOKEN", Endpoints.GOOGLE_TOKEN, "EIGEN_GOOGLE_API", Endpoints.GOOGLE, "EIGEN_OPENPROVIDER_URL", Endpoints.OPENPROVIDER,
                        "EIGEN_AANBIEDERS_URL", Endpoints.AANBIEDERS, "EIGEN_DOH_URLS", String.join(",", Endpoints.DOH), "EIGEN_TEST_S3", testS3));
                Map<String, Object> r = Json.parseObject(Http.request("POST", url, Http.headers("content-type", "application/json"), Bytes.utf8(Json.stringify(v)), 60_000).text());
                if (r.get("bewaard") != null) for (Object b : Json.listAt(r, "bewaard")) bewaar.bewaar(Json.map(b, "was"), Json.map(b, "nieuw"));
                return r;
            }
        };
        return api;
    }

    /** Eén vraag aan de gedeelde code met deze configuratie; wat verandert komt in {@code c}. Een fout wordt een IOException met de tekst. */
    static Map<String, Object> vraag(Map<String, Object> c, String method, String path, Map<String, Object> body) throws IOException {
        Map<String, Object> r = kern(new ConsoleApi(new java.io.File("bestaat-niet"), null, null)).kern
                .vraag(Json.obj("method", method, "path", path, "body", body, "config", c, "launch", null, "omgeving", Json.obj()), (was, nieuw) -> { });
        if (r.get("config") != null) { c.clear(); c.putAll(Json.map(r, "config")); }
        if (Json.num(r, "status").intValue() >= 400) throw new IOException(Json.str(r, "body", "error"));
        return Json.map(r, "body");
    }

    static String env(String k) { return System.getenv(k); }
}
