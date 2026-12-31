package nl.eigencloud.app;

import java.util.List;

import nl.eigencloud.core.Json;

/** Wat er nieuw is na een update van de app, ook als je veel versies oversloeg. */
public final class VersieLijstTest {
    public static void main(String[] args) {
        List<Object> log = Json.asList(Json.parse("[{\"version\":\"1.12\",\"changes\":[\"c\"]},{\"version\":\"1.11\",\"changes\":[]},{\"version\":\"1.10\"},{\"version\":\"1.9\"},{\"version\":\"1.8\"},{\"version\":\"1.7\"},{\"version\":\"1.6\"}]"));
        is(namen(VersieLijst.sinds(log, "1.6")), "1.12 1.11 1.10 1.9 1.8 1.7");
        is(namen(VersieLijst.sinds(log, "1.11")), "1.12");
        is(namen(VersieLijst.sinds(log, "1.12")), "");
        is(namen(VersieLijst.sinds(log, null)), "1.12");
        is(namen(VersieLijst.sinds(log, "0.3")), "1.12");
        is(namen(VersieLijst.sinds(List.of(), "1.6")), "");
        System.out.println("ok");
    }

    private static String namen(List<Object> l) {
        StringBuilder b = new StringBuilder();
        for (Object e : l) b.append(b.length() > 0 ? " " : "").append(Json.str(e, "version"));
        return b.toString();
    }

    private static void is(String is, String moet) {
        if (!is.equals(moet)) throw new AssertionError("\"" + is + "\" moet zijn: \"" + moet + "\"");
    }
}
