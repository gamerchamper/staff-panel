package net.staffbridge.bukkit.limbo;

import org.bukkit.configuration.file.FileConfiguration;
import org.jetbrains.annotations.NotNull;

/** Config for redirecting backend kicks to a Velocity/Bungee limbo server. */
public record LimboSettings(
        boolean enabled,
        @NotNull String serverName,
        boolean showReasonInChat,
        int messageDelayTicks,
        boolean redirectBannedLogins
) {
    @NotNull
    public static LimboSettings from(@NotNull FileConfiguration config) {
        boolean enabled = config.getBoolean("limbo.enabled", false);
        String server = config.getString("limbo.server", "limbo");
        if (server == null || server.isBlank()) {
            server = "limbo";
        }
        int delay = config.getInt("limbo.message-delay-ticks", 40);
        if (delay < 0) {
            delay = 0;
        }
        return new LimboSettings(
                enabled,
                server.trim(),
                config.getBoolean("limbo.show-reason-in-chat", true),
                delay,
                config.getBoolean("limbo.redirect-banned-logins", true)
        );
    }

    /** When limbo is on, banned logins go to limbo instead of a proxy "unable to connect" kick. */
    public boolean useLimboForBannedLogins() {
        return enabled && redirectBannedLogins && !serverName.isBlank();
    }
}
