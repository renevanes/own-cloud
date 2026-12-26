package nl.eigencloud.core.gmail;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;

import nl.eigencloud.core.Json;

/**
 * Away message for "Gmail op deze telefoon", sent through Gmail while the phone syncs. Same limits as in the cloud
 * (src/mail/away.ts, RFC 3834), so it never becomes a source of spam or a mail loop: only for new inbox mail from one
 * sender that Gmail itself found genuine, with your address in To or Cc; never for lists, automatic mail or noreply
 * addresses; at most once a week per sender and 50 a day; nothing for mail that is older than two days.
 */
final class GmailAway {
    private GmailAway() {}

    static final long DAY = 24 * 3600_000L, WEEK = 7 * DAY;
    static final int PER_DAY = 50;
    private static final String KEY = "away";
    private static final Pattern ROBOT = Pattern.compile("^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster|bounces?|notifications?|newsletters?|nieuwsbrief|news|root|daemon|list|owner|request)([-_+.=].*)?$|[-_.](noreply|no-reply|bounces?|owner|request)$", Pattern.CASE_INSENSITIVE);
    private static final Pattern ADDRESS = Pattern.compile("[^\\s@<>,;]+@[^\\s@<>,;]+\\.[^\\s@<>,;]+");

    private static long n(Map<String, Object> j, String k) { return j.get(k) instanceof Number ? ((Number) j.get(k)).longValue() : 0; }

    /** For the screen. */
    static Map<String, Object> view(GmailStore store, long now) {
        Map<String, Object> j = store.json(KEY);
        long from = n(j, "from"), until = n(j, "until");
        boolean on = Boolean.TRUE.equals(j.get("on")) && now < until;
        return Json.obj("on", on, "active", on && from <= now, "from", from, "until", until, "text", Json.str(j, "text") == null ? "" : Json.str(j, "text"));
    }

    static void save(GmailStore store, Map<String, Object> b, long now) {
        Map<String, Object> j = store.json(KEY);
        boolean on = Boolean.TRUE.equals(b.get("on"));
        j.put("on", on);
        if (on) {
            String text = Json.str(b, "text") == null ? "" : Json.str(b, "text").trim();
            long from = n(b, "from"), until = n(b, "until");
            if (text.isEmpty()) throw new IllegalArgumentException("Schrijf eerst je afwezigheidsbericht");
            if (text.length() > 5000) throw new IllegalArgumentException("Je afwezigheidsbericht is te lang");
            if (until <= now) throw new IllegalArgumentException("Kies een einddatum die nog moet komen");
            if (until <= from) throw new IllegalArgumentException("De einddatum ligt vóór de begindatum");
            if (until - from > 367 * DAY) throw new IllegalArgumentException("Kies een periode van hooguit een jaar");
            j.put("from", from);
            j.put("until", until);
            j.put("text", text);
        }
        store.putJson(KEY, j);
    }

    /** May this message get an answer at all (before its full headers are fetched)? */
    static boolean candidate(GmailStore store, GmailStore.Msg m, long now) {
        Map<String, Object> v = view(store, now);
        return Boolean.TRUE.equals(v.get("active")) && m.date >= n(v, "from") && m.date > now - 2 * DAY && m.box.equals(GmailStore.ALL)
                && m.labels.contains("\\Inbox") && !m.labels.contains("\\Sent") && !m.draft;
    }

    /** The address to answer, or null when this message must not get an answer. */
    static String recipient(Mime.Headers h, String me) {
        if (h.all("From").size() != 1) return null;
        List<Mime.Address> from = Mime.parseAddresses(h.get("From"));
        if (from.size() != 1) return null;
        String a = from.get(0).email.toLowerCase(Locale.ROOT);
        if (!ADDRESS.matcher(a).matches() || same(a, me) || ROBOT.matcher(a.substring(0, a.indexOf('@'))).find()) return null;
        for (String[] x : h.list) {
            String name = x[0].toLowerCase(Locale.ROOT), v = x[1].trim().toLowerCase(Locale.ROOT);
            if (name.equals("auto-submitted") && !v.startsWith("no")) return null;
            if (name.equals("precedence") && v.matches(".*(bulk|junk|list|auto).*")) return null;
            if (name.equals("x-auto-response-suppress") && v.matches(".*(all|oof|autoreply).*")) return null;
            if (name.equals("return-path") && v.equals("<>")) return null;
            if (name.matches("(list-|x-autoreply|x-autorespond|x-loop|feedback-id).*")) return null;
        }
        boolean forMe = false;
        for (String field : new String[]{"to", "cc"}) for (String v : h.all(field)) for (Mime.Address t : Mime.parseAddresses(v)) if (same(t.email, me)) forMe = true;
        return forMe && genuine(h, a.substring(a.indexOf('@') + 1)) ? a : null;
    }

    /**
     * Gmail's own verdict: the topmost Authentication-Results, which Gmail adds on arrival. DMARC must pass; without a
     * DMARC policy, SPF or DKIM must pass for the domain in From.
     */
    private static boolean genuine(Mime.Headers h, String domain) {
        String top = h.get("Authentication-Results");
        if (top == null) return false;
        String[] parts = top.toLowerCase(Locale.ROOT).replaceAll("\\([^()]*\\)", " ").split(";");
        if (!parts[0].trim().split("\\s+")[0].equals("mx.google.com")) return false;
        boolean aligned = false;
        for (int i = 1; i < parts.length; i++) {
            String p = " " + parts[i].trim().replaceAll("\\s+", " ") + " ";
            if (p.startsWith(" dmarc=")) {
                if (p.startsWith(" dmarc=pass ")) return p.contains(" header.from=" + domain + " ");
                if (!p.startsWith(" dmarc=none ")) return false;
            }
            if (p.startsWith(" spf=pass ") && (p.contains("@" + domain + " ") || p.contains(" smtp.mailfrom=" + domain + " "))) aligned = true;
            if (p.startsWith(" dkim=pass ") && (p.contains(" header.i=@" + domain + " ") || p.contains(" header.d=" + domain + " "))) aligned = true;
        }
        return aligned;
    }

    /** The same mailbox: without +tag, and for Gmail addresses without dots. */
    static boolean same(String a, String b) { return plain(a).equals(plain(b)); }

    private static String plain(String a) {
        String x = a.trim().toLowerCase(Locale.ROOT);
        int at = x.lastIndexOf('@');
        if (at < 0) return x;
        String local = x.substring(0, at), domain = x.substring(at + 1);
        if (local.indexOf('+') > 0) local = local.substring(0, local.indexOf('+'));
        if (domain.equals("googlemail.com")) domain = "gmail.com";
        if (domain.equals("gmail.com")) local = local.replace(".", "");
        return local + "@" + domain;
    }

    /** Puts the answer in the outbox. Logged first: after a failure someone rather gets no answer than two. */
    static boolean answer(GmailStore store, GmailStore.Msg m, String to, String me, long now) throws IOException {
        if (!store.awayFirst(to, now, WEEK, DAY, PER_DAY)) return false;
        MailBuilder.Draft d = new MailBuilder.Draft();
        d.from = new Mime.Address("", me);
        d.to.add(new Mime.Address("", to));
        d.subject = "Automatisch antwoord: " + (m.subject.length() > 200 ? m.subject.substring(0, 200) : m.subject);
        d.text = Json.str(store.json(KEY), "text");
        d.inReplyTo = m.msgId;
        d.references = m.refs;
        d.automatic = true;
        queue(store, d, me, m.id);
        return true;
    }

    /** Writes a message to the outbox; the next sync sends it. */
    static long queue(GmailStore store, MailBuilder.Draft d, String me, String replyTo) throws IOException {
        String msgId = MailBuilder.newMessageId(me);
        long seq = store.outboxCreate(msgId, d.subject, d.recipients(), replyTo);
        File out = store.outboxFile(seq), tmp = new File(out.getPath() + ".tmp");
        try (OutputStream o = new FileOutputStream(tmp)) {
            MailBuilder.write(d, System.currentTimeMillis(), msgId, o);
        }
        if (!tmp.renameTo(out)) throw new IOException("Kon het bericht niet bewaren");
        store.outboxReady(seq);
        return seq;
    }
}
