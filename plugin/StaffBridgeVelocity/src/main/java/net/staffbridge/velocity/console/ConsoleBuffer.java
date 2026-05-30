package net.staffbridge.velocity.console;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;

public final class ConsoleBuffer {

    private static final int MAX_LINES = 2000;

    private final Deque<ConsoleLine> lines = new ArrayDeque<>();
    private long nextId = 0;

    public synchronized void add(@NotNull String level, @NotNull String message, long ts) {
        if (message.isBlank()) {
            return;
        }
        lines.addLast(new ConsoleLine(level, message.trim(), ts, ++nextId));
        while (lines.size() > MAX_LINES) {
            lines.removeFirst();
        }
    }

    @NotNull
    public synchronized JsonArray toJson(int limit, long since) {
        ArrayList<ConsoleLine> matching = new ArrayList<>();
        for (ConsoleLine line : lines) {
            if (line.ts > since) {
                matching.add(line);
            }
        }
        return sliceToJson(matching, limit);
    }

    @NotNull
    public synchronized JsonArray toJsonById(int limit, long sinceId) {
        ArrayList<ConsoleLine> matching = new ArrayList<>();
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
        ArrayList<ConsoleLine> matching = new ArrayList<>();
        int start = Math.max(0, snap.length - limit);
        for (int i = start; i < snap.length; i++) {
            matching.add(snap[i]);
        }
        return sliceToJson(matching, matching.size());
    }

    @NotNull
    private JsonArray sliceToJson(@NotNull List<ConsoleLine> matching, int limit) {
        JsonArray arr = new JsonArray();
        int start = Math.max(0, matching.size() - limit);
        for (int i = start; i < matching.size(); i++) {
            arr.add(lineToJson(matching.get(i)));
        }
        return arr;
    }

    @NotNull
    private static JsonObject lineToJson(@NotNull ConsoleLine line) {
        JsonObject o = new JsonObject();
        o.addProperty("id", line.id);
        o.addProperty("level", line.level);
        o.addProperty("message", line.message);
        o.addProperty("ts", line.ts);
        return o;
    }

    public record ConsoleLine(@NotNull String level, @NotNull String message, long ts, long id) {
    }
}
