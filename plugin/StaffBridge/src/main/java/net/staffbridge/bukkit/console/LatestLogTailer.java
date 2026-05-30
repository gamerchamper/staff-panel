package net.staffbridge.bukkit.console;

import net.staffbridge.bukkit.StaffBridgePlugin;
import org.bukkit.Bukkit;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.io.File;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Tails logs/latest.log — reliable on Paper where Log4j appender hooks often miss game output.
 */
public final class LatestLogTailer implements Runnable {

    private static final Pattern ANSI = Pattern.compile("\u001B\\[[0-9;]*m");
    private static final int START_TAIL_BYTES = 96 * 1024;

    private final StaffBridgePlugin plugin;
    private long offset = -1;
    private String partial = "";
    private boolean warnedMissingLog;

    public LatestLogTailer(@NotNull StaffBridgePlugin plugin) {
        this.plugin = plugin;
    }

    @Override
    public void run() {
        File logFile = resolveLatestLog();
        if (logFile == null) {
            if (!warnedMissingLog) {
                warnedMissingLog = true;
                plugin.getLogger().warning("[StaffBridge] Could not find logs/latest.log — live console will not stream.");
            }
            return;
        }
        if (offset < 0) {
            plugin.getLogger().info("[StaffBridge] Tailing console log: " + logFile.getAbsolutePath());
        }
        try {
            long len = logFile.length();
            if (offset < 0) {
                offset = Math.max(0, len - START_TAIL_BYTES);
            }
            if (len < offset) {
                offset = 0;
                partial = "";
            }
            if (len <= offset) {
                return;
            }
            try (RandomAccessFile raf = new RandomAccessFile(logFile, "r")) {
                raf.seek(offset);
                byte[] buf = new byte[(int) Math.min(len - offset, 256 * 1024)];
                int read = raf.read(buf);
                if (read <= 0) {
                    return;
                }
                offset += read;
                String chunk = partial + new String(buf, 0, read, StandardCharsets.UTF_8);
                int lastNl = chunk.lastIndexOf('\n');
                if (lastNl < 0) {
                    partial = chunk;
                    return;
                }
                partial = chunk.substring(lastNl + 1);
                String body = chunk.substring(0, lastNl);
                for (String raw : body.split("\n")) {
                    publishLine(raw);
                }
            }
        } catch (Exception ex) {
            plugin.getLogger().warning("[StaffBridge] Log tail failed: " + ex.getMessage());
        }
    }

    private void publishLine(@NotNull String raw) {
        String line = stripAnsi(raw).trim();
        if (line.isEmpty()) {
            return;
        }
        long ts = System.currentTimeMillis();
        Runnable task = () -> plugin.publishConsoleLine("INFO", line, ts);
        if (Bukkit.isPrimaryThread()) {
            task.run();
        } else {
            Bukkit.getScheduler().runTask(plugin, task);
        }
    }

    @NotNull
    private static String stripAnsi(@NotNull String s) {
        return ANSI.matcher(s).replaceAll("");
    }

    @Nullable
    private File resolveLatestLog() {
        File[] candidates = new File[] {
                resolveFromWorldContainer(),
                new File("logs/latest.log"),
                new File("logs/latest.log").getAbsoluteFile(),
        };
        String userDir = System.getProperty("user.dir");
        if (userDir != null) {
            candidates = append(candidates, new File(userDir, "logs/latest.log"));
        }
        for (File candidate : candidates) {
            if (candidate != null && candidate.isFile() && candidate.canRead()) {
                return candidate;
            }
        }
        return null;
    }

    @Nullable
    private File resolveFromWorldContainer() {
        File worldContainer = plugin.getServer().getWorldContainer();
        if (worldContainer == null) {
            return null;
        }
        File serverRoot = worldContainer.getParentFile();
        if (serverRoot == null) {
            return null;
        }
        return new File(serverRoot, "logs/latest.log");
    }

    @NotNull
    private static File[] append(@NotNull File[] base, @NotNull File extra) {
        File[] out = new File[base.length + 1];
        System.arraycopy(base, 0, out, 0, base.length);
        out[base.length] = extra;
        return out;
    }
}
