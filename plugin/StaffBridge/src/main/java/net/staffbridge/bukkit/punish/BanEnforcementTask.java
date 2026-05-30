package net.staffbridge.bukkit.punish;

import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.limbo.BannedLoginLimboHandler;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;

/**
 * Periodic sweep: remove any online player who has an active ban, tempban, or ipban.
 */
public final class BanEnforcementTask implements Runnable {

    private final StaffBridgePlugin plugin;
    private final BannedLoginLimboHandler bannedLoginLimbo;

    public BanEnforcementTask(
            @NotNull StaffBridgePlugin plugin,
            @NotNull BannedLoginLimboHandler bannedLoginLimbo
    ) {
        this.plugin = plugin;
        this.bannedLoginLimbo = bannedLoginLimbo;
    }

    @Override
    public void run() {
        if (!plugin.getConfig().getBoolean("ban-enforcement.enabled", true)) {
            return;
        }
        PunishmentManager punishments = plugin.punishments();
        PunishmentService punishmentService = plugin.punishmentService();

        for (Player player : Bukkit.getOnlinePlayers()) {
            if (!player.isOnline()) {
                continue;
            }
            if (bannedLoginLimbo.isPending(player.getUniqueId())) {
                continue;
            }

            String ip = player.getAddress() != null
                    ? player.getAddress().getAddress().getHostAddress()
                    : null;
            var ban = punishments.findBan(player.getName(), player.getUniqueId(), ip);
            ban.ifPresent(rec -> punishmentService.enforceActiveBan(player, rec));
        }
    }

    public static long intervalTicks(@NotNull StaffBridgePlugin plugin) {
        int seconds = plugin.getConfig().getInt("ban-enforcement.interval-seconds", 15);
        if (seconds < 5) {
            seconds = 5;
        }
        return seconds * 20L;
    }
}
