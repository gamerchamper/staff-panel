package net.staffbridge.bukkit.limbo;

import net.kyori.adventure.text.Component;
import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.punish.PunishmentManager;
import net.staffbridge.bukkit.punish.PunishmentRecord;
import org.bukkit.Bukkit;
import org.bukkit.GameMode;
import org.bukkit.Location;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;
import org.bukkit.event.player.PlayerInteractEvent;
import org.bukkit.event.player.PlayerMoveEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.spigotmc.event.player.PlayerSpawnLocationEvent;
import org.bukkit.potion.PotionEffect;
import org.bukkit.potion.PotionEffectType;
import org.jetbrains.annotations.NotNull;

import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Banned players allowed through pre-login for limbo redirect are frozen as early as login.
 */
public final class BannedLoginLimboHandler implements Listener {

    private static final long FALLBACK_TICKS = 100L;
    private static final int BLINDNESS_TICKS = 20 * 30;

    private final StaffBridgePlugin plugin;
    private final LimboRedirect limbo;
    private final Set<UUID> pending = ConcurrentHashMap.newKeySet();

    public BannedLoginLimboHandler(@NotNull StaffBridgePlugin plugin, @NotNull LimboRedirect limbo) {
        this.plugin = plugin;
        this.limbo = limbo;
    }

    public boolean isPending(@NotNull UUID uuid) {
        return pending.contains(uuid);
    }

    /**
     * Called at {@link org.bukkit.event.player.PlayerLoginEvent} before the player enters the world.
     */
    public void freezeForBannedLogin(@NotNull Player player) {
        pending.add(player.getUniqueId());
        // Potion effects and some player state cannot be applied during PlayerLoginEvent (no connection yet).
    }

    /**
     * Called at {@link org.bukkit.event.player.PlayerJoinEvent} HIGHEST — starts limbo redirect.
     */
    public void handleBannedJoin(@NotNull Player player, @NotNull PunishmentRecord ban) {
        if (!pending.contains(player.getUniqueId())) {
            freezeForBannedLogin(player);
        } else {
            applyFreeze(player);
        }

        PunishmentManager punishments = plugin.punishments();
        String legacy = punishments.banKickLegacy(ban);
        Component message = punishments.banKickMessage(ban);

        if (!limbo.redirect(player, message, legacy)) {
            pending.remove(player.getUniqueId());
            limbo.forceKick(player, message);
            return;
        }

        Bukkit.getScheduler().runTaskLater(plugin, () -> {
            if (!pending.contains(player.getUniqueId()) || !player.isOnline()) {
                return;
            }
            pending.remove(player.getUniqueId());
            plugin.getLogger().warning(
                    "[StaffBridge] Limbo redirect timed out for " + player.getName() + " — applying ban kick."
            );
            limbo.forceKick(player, message);
        }, FALLBACK_TICKS);
    }

    private static void applyFreeze(@NotNull Player player) {
        if (!player.isOnline()) {
            return;
        }
        player.setGameMode(GameMode.SPECTATOR);
        player.setAllowFlight(true);
        player.setFlying(true);
        player.setCollidable(false);
        player.setWalkSpeed(0f);
        player.setFlySpeed(0f);
        try {
            player.addPotionEffect(new PotionEffect(
                    PotionEffectType.BLINDNESS, BLINDNESS_TICKS, 1, false, false, false
            ));
        } catch (Exception ignored) {
            // Connection may not be ready on very early spawn/login edges.
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onSpawnLocation(@NotNull PlayerSpawnLocationEvent event) {
        if (!isPending(event.getPlayer().getUniqueId())) {
            return;
        }
        Location spawn = event.getPlayer().getWorld().getSpawnLocation();
        event.setSpawnLocation(spawn);
        applyFreeze(event.getPlayer());
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onMove(@NotNull PlayerMoveEvent event) {
        if (isPending(event.getPlayer().getUniqueId())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onInteract(@NotNull PlayerInteractEvent event) {
        if (isPending(event.getPlayer().getUniqueId())) {
            event.setCancelled(true);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST, ignoreCancelled = true)
    public void onCommand(@NotNull PlayerCommandPreprocessEvent event) {
        if (isPending(event.getPlayer().getUniqueId())) {
            event.setCancelled(true);
        }
    }

    @EventHandler
    public void onQuit(@NotNull PlayerQuitEvent event) {
        pending.remove(event.getPlayer().getUniqueId());
    }
}
