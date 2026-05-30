package net.staffbridge.bukkit.listener;

import net.kyori.adventure.text.Component;
import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.limbo.LimboRedirect;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerKickEvent;
import org.jetbrains.annotations.NotNull;

/**
 * Intercepts in-game backend kicks and sends the player to limbo with the full kick reason.
 * Login bans are blocked at pre-login — not redirected here.
 */
public final class KickLimboListener implements Listener {

    private final LimboRedirect limbo;

    public KickLimboListener(@NotNull StaffBridgePlugin plugin, @NotNull LimboRedirect limbo) {
        this.limbo = limbo;
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onKick(@NotNull PlayerKickEvent event) {
        if (!limbo.isActive()) {
            return;
        }
        if (limbo.shouldBypassLimbo(event.getPlayer())) {
            return;
        }
        Component reason = event.reason();
        if (limbo.redirect(event.getPlayer(), reason)) {
            event.setCancelled(true);
            event.leaveMessage(Component.empty());
        }
    }
}
