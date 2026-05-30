package net.staffbridge.bukkit.punish;

import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public final class DurationParser {

    private static final Pattern DURATION = Pattern.compile("^(\\d+)([smhdw])?$", Pattern.CASE_INSENSITIVE);

    private DurationParser() {
    }

    /**
     * @return expiry timestamp (epoch ms) or null if invalid
     */
    @Nullable
    public static Long parseExpiresAt(@NotNull String raw) {
        String s = raw.trim().toLowerCase(Locale.ROOT);
        if (s.isEmpty()) {
            return null;
        }
        Matcher m = DURATION.matcher(s);
        if (!m.matches()) {
            return null;
        }
        long amount = Long.parseLong(m.group(1));
        String unit = m.group(2);
        if (unit == null) {
            unit = "m";
        }
        long millis = switch (unit) {
            case "s" -> amount * 1000L;
            case "m" -> amount * 60_000L;
            case "h" -> amount * 3_600_000L;
            case "d" -> amount * 86_400_000L;
            case "w" -> amount * 604_800_000L;
            default -> 0L;
        };
        if (millis <= 0) {
            return null;
        }
        return System.currentTimeMillis() + millis;
    }
}
