package net.staffbridge.bukkit.limbo;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer;
import net.staffbridge.bukkit.StaffBridgePlugin;
import org.bukkit.Bukkit;
import org.bukkit.NamespacedKey;
import org.bukkit.entity.Player;
import org.bukkit.persistence.PersistentDataType;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.io.ByteArrayOutputStream;
import java.io.DataOutputStream;
import java.io.IOException;
import java.util.logging.Level;

/**
 * Sends players to a limbo/hub server on the proxy instead of disconnecting from the network.
 * Uses the standard BungeeCord plugin channel (supported by Velocity when
 * {@code bungee-plugin-message-channel} is enabled).
 */
public final class LimboRedirect {

    private static final String BUNGEE_CHANNEL = "BungeeCord";
    private static final LegacyComponentSerializer LEGACY = LegacyComponentSerializer.legacySection();

    private final StaffBridgePlugin plugin;
    private final NamespacedKey forceKickKey;

    public LimboRedirect(@NotNull StaffBridgePlugin plugin) {
        this.plugin = plugin;
        this.forceKickKey = new NamespacedKey(plugin, "limbo_force_kick");
    }

    @NotNull
    public NamespacedKey forceKickKey() {
        return forceKickKey;
    }

    @NotNull
    public LimboSettings settings() {
        return LimboSettings.from(plugin.getConfig());
    }

    public boolean isActive() {
        LimboSettings s = settings();
        return s.enabled() && !s.serverName().isBlank();
    }

    public boolean shouldBypassLimbo(@NotNull Player player) {
        return player.getPersistentDataContainer().has(forceKickKey, PersistentDataType.BYTE);
    }

    /**
     * @return true if limbo redirect was scheduled (caller should cancel the kick)
     */
    public boolean redirect(@NotNull Player player, @NotNull Component reason) {
        return redirect(player, reason, null);
    }

    /**
     * @param legacyOverride full §-formatted screen (preferred — avoids component serialization loss)
     * @return true if limbo redirect was scheduled
     */
    public boolean redirect(
            @NotNull Player player,
            @NotNull Component reason,
            @Nullable String legacyOverride
    ) {
        if (!isActive()) {
            return false;
        }
        LimboSettings s = settings();
        String legacy = legacyOverride != null && !legacyOverride.isBlank()
                ? legacyOverride
                : LEGACY.serialize(reason);

        Runnable schedule = () -> {
            if (!player.isOnline()) {
                return;
            }
            if (s.showReasonInChat()) {
                deliverFullScreen(player, legacy);
            }
            int delay = s.messageDelayTicks();
            Runnable connectTask = () -> {
                if (!player.isOnline()) {
                    return;
                }
                if (!connect(player, s.serverName())) {
                    plugin.getLogger().warning(
                            "[StaffBridge] Limbo redirect failed for " + player.getName()
                                    + " — falling back to network kick."
                    );
                    forceKick(player, reason);
                }
            };
            if (delay <= 0) {
                connectTask.run();
            } else {
                Bukkit.getScheduler().runTaskLater(plugin, connectTask, delay);
            }
        };

        if (Bukkit.isPrimaryThread()) {
            schedule.run();
        } else {
            Bukkit.getScheduler().runTask(plugin, schedule);
        }
        return true;
    }

    /** Kick that must not be intercepted by limbo (fallback when redirect fails). */
    public void forceKick(@NotNull Player player, @NotNull Component reason) {
        player.getPersistentDataContainer().set(forceKickKey, PersistentDataType.BYTE, (byte) 1);
        player.kick(reason);
        player.getPersistentDataContainer().remove(forceKickKey);
    }

    public boolean connect(@NotNull Player player, @NotNull String serverName) {
        if (!player.isOnline()) {
            return false;
        }
        if (!Bukkit.getMessenger().isOutgoingChannelRegistered(plugin, BUNGEE_CHANNEL)) {
            plugin.getLogger().warning("[StaffBridge] BungeeCord outgoing channel is not registered.");
            return false;
        }
        try {
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            DataOutputStream out = new DataOutputStream(bytes);
            out.writeUTF("Connect");
            out.writeUTF(serverName);
            player.sendPluginMessage(plugin, BUNGEE_CHANNEL, bytes.toByteArray());
            return true;
        } catch (IOException ex) {
            plugin.getLogger().log(Level.WARNING, "[StaffBridge] Limbo connect encoding failed", ex);
            return false;
        }
    }

    /**
     * Send the full multi-line kick/ban screen (line-by-line so § codes and spacing are preserved).
     */
    private static void deliverFullScreen(@NotNull Player player, @NotNull String legacy) {
        if (legacy.isBlank()) {
            return;
        }
        Component combined = Component.empty();
        boolean first = true;
        for (String line : legacy.split("\n", -1)) {
            if (!first) {
                combined = combined.append(Component.newline());
            }
            first = false;
            if (!line.isEmpty()) {
                combined = combined.append(LEGACY.deserialize(line));
            }
        }
        player.sendMessage(combined);
    }
}
