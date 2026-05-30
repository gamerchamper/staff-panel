package net.staffbridge.bukkit.console;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayDeque;
import java.util.Deque;

public final class ConsoleBuffer {

    private static final int MAX_LINES = 2000;

    private final Deque<ConsoleLine> lines = new ArrayDeque<>();
    private long nextId = 0;

    public synchronized void add(@NotNull String level, @NotNull String message, long ts) {
        String trimmed = message.trim();
        if (trimmed.isEmpty()) {
            return;
        }
        if (!lines.isEmpty()) {
            ConsoleLine last = lines.peekLast();
            if (last.message.equals(trimmed) && Math.abs(last.ts - ts) < 400) {
                return;
            }
        }
        lines.addLast(new ConsoleLine(level, trimmed, ts, ++nextId));
        while (lines.size() > MAX_LINES) {
            lines.removeFirst();
        }
    }

    public synchronized int size() {
        return lines.size();
    }

    public synchronized boolean containsRecentMessage(@NotNull String message, long windowMs) {
        long cutoff = System.currentTimeMillis() - Math.max(0, windowMs);
        ConsoleLine[] snap = lines.toArray(new ConsoleLine[0]);
        for (int i = snap.length - 1; i >= 0; i--) {
            ConsoleLine line = snap[i];
            if (line.ts < cutoff) {
                break;
            }
            if (line.message.equals(message)) {
                return true;
            }
        }
        return false;
    }

    @NotNull
    public synchronized JsonArray toJson(int limit, long since) {
        java.util.ArrayList<ConsoleLine> matching = new java.util.ArrayList<>();
        for (ConsoleLine line : lines) {
            if (line.ts > since) {
                matching.add(line);
            }
        }
        return sliceToJson(matching, limit);
    }

    @NotNull
    public synchronized JsonArray toJsonById(int limit, long sinceId) {
        java.util.ArrayList<ConsoleLine> matching = new java.util.ArrayList<>();
        for (ConsoleLine line : lines) {
            if (line.id > sinceId) {
                matching.add(line);
            }
        }
        return sliceToJson(matching, limit);
    }

    @NotNull
    public synchronized JsonArray recentJson(int limit) {
        ConsoleLine[] snap = lines.toArray(new ConsoleLine[0]);
        java.util.ArrayList<ConsoleLine> matching = new java.util.ArrayList<>();
        int start = Math.max(0, snap.length - limit);
        for (int i = start; i < snap.length; i++) {
            matching.add(snap[i]);
        }
        return sliceToJson(matching, matching.size());
    }

    @NotNull
    private JsonArray sliceToJson(@NotNull java.util.List<ConsoleLine> matching, int limit) {
        JsonArray arr = new JsonArray();
        int start = Math.max(0, matching.size() - limit);
        for (int i = start; i < matching.size(); i++) {
            ConsoleLine line = matching.get(i);
            JsonObject o = new JsonObject();
            o.addProperty("id", line.id);
            o.addProperty("level", line.level);
            o.addProperty("message", line.message);
            o.addProperty("ts", line.ts);
            arr.add(o);
        }
        return arr;
    }

    public record ConsoleLine(@NotNull String level, @NotNull String message, long ts, long id) {
    }
}
