package net.staffbridge.bukkit.listener;

import com.google.gson.JsonObject;
import io.papermc.paper.event.player.AsyncChatEvent;
import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.bridge.ModerationEvents;
import net.staffbridge.bukkit.chat.ChatMetaHelper;
import net.staffbridge.bukkit.chat.LegacyTexts;
import net.staffbridge.bukkit.limbo.BannedLoginLimboHandler;
import net.staffbridge.bukkit.limbo.LimboRedirect;
import net.staffbridge.bukkit.limbo.LimboSettings;
import net.staffbridge.bukkit.punish.PunishmentMessages;
import net.staffbridge.bukkit.punish.PunishmentRecord;
import org.bukkit.Bukkit;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.entity.Player;
import org.bukkit.event.player.AsyncPlayerPreLoginEvent;
import org.bukkit.event.player.PlayerJoinEvent;
import org.bukkit.event.player.PlayerLoginEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import net.kyori.adventure.audience.Audience;
import org.jetbrains.annotations.NotNull;
import java.util.Optional;

public final class BridgeListeners implements Listener {

    private final StaffBridgePlugin plugin;
    private final LimboRedirect limbo;
    private final BannedLoginLimboHandler bannedLoginLimbo;

    public BridgeListeners(
            @NotNull StaffBridgePlugin plugin,
            @NotNull LimboRedirect limbo,
            @NotNull BannedLoginLimboHandler bannedLoginLimbo
    ) {
        this.plugin = plugin;
        this.limbo = limbo;
        this.bannedLoginLimbo = bannedLoginLimbo;
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onChat(@NotNull AsyncChatEvent event) {
        if (!plugin.isBridgeConnected()) {
            return;
        }
        String message = LegacyTexts.section(event.message());
        ChatMetaHelper.ChatMeta meta = ChatMetaHelper.resolve(event.getPlayer());

        JsonObject data = new JsonObject();
        data.addProperty("uuid", meta.uuid);
        data.addProperty("player", meta.playerName);
        data.addProperty("displayName", meta.displayName);
        if (meta.prefix != null) data.addProperty("prefix", meta.prefix);
        if (meta.suffix != null) data.addProperty("suffix", meta.suffix);
        if (meta.primaryGroup != null) data.addProperty("primaryGroup", meta.primaryGroup);
        if (meta.skinTexture != null) data.addProperty("skinTexture", meta.skinTexture);
        data.addProperty("message", message);
        data.addProperty("messageLegacy", meta.messageLegacy + "§f: " + message);
        String channel = "global";
        String recipient = null;
        int playerViewers = 0;
        for (Audience viewer : event.viewers()) {
            if (viewer instanceof Player p) {
                playerViewers++;
                if (!p.getUniqueId().equals(event.getPlayer().getUniqueId())) {
                    recipient = p.getName();
                }
            }
        }
        if (playerViewers == 2 && recipient != null) {
            channel = "pm";
            data.addProperty("recipient", recipient);
        }
        data.addProperty("channel", channel);
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridgeClient().sendEvent("chat", data);
    }

    @EventHandler(priority = EventPriority.HIGH)
    public void onPreLogin(@NotNull AsyncPlayerPreLoginEvent event) {
        String ip = event.getAddress() != null ? event.getAddress().getHostAddress() : null;
        var ban = plugin.punishments().findBan(event.getName(), event.getUniqueId(), ip);
        if (ban.isPresent()) {
            ModerationEvents.emit(plugin, "join_denied", null, event.getName(),
                    ban.get().reason(), ban.get().type(), ban.get().staffUsername(), null);
            LimboSettings limboCfg = limbo.settings();
            if (limboCfg.useLimboForBannedLogins()) {
                return;
            }
            event.disallow(
                    AsyncPlayerPreLoginEvent.Result.KICK_BANNED,
                    plugin.punishments().proxyDisconnectBan(ban.get())
            );
            return;
        }
        if (plugin.isBridgeConnected() && event.getAddress() != null) {
            JsonObject data = new JsonObject();
            data.addProperty("uuid", event.getUniqueId().toString());
            data.addProperty("player", event.getName());
            data.addProperty("ip", event.getAddress().getHostAddress());
            data.addProperty("ts", System.currentTimeMillis());
            plugin.bridgeClient().sendEvent("player_join", data);
        }
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onLogin(@NotNull PlayerLoginEvent event) {
        String ip = event.getAddress() != null ? event.getAddress().getHostAddress() : null;
        var ban = plugin.punishments().findBan(event.getPlayer().getName(), event.getPlayer().getUniqueId(), ip);
        if (ban.isEmpty()) {
            return;
        }
        if (limbo.settings().useLimboForBannedLogins()) {
            bannedLoginLimbo.freezeForBannedLogin(event.getPlayer());
            return;
        }
        event.disallow(
                PlayerLoginEvent.Result.KICK_BANNED,
                plugin.punishments().proxyDisconnectBan(ban.get())
        );
    }

    /**
     * Earliest join handling: hide broadcast, freeze already applied at login, start limbo immediately.
     */
    @EventHandler(priority = EventPriority.HIGHEST)
    public void onJoinBanned(@NotNull PlayerJoinEvent event) {
        Player player = event.getPlayer();
        Optional<PunishmentRecord> ban = findActiveBan(player);
        if (ban.isEmpty()) {
            return;
        }
        event.joinMessage(null);
        if (limbo.settings().useLimboForBannedLogins()) {
            bannedLoginLimbo.handleBannedJoin(player, ban.get());
        }
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onJoin(@NotNull PlayerJoinEvent event) {
        if (findActiveBan(event.getPlayer()).isPresent()) {
            return;
        }
        if (!plugin.isBridgeConnected()) {
            return;
        }
        plugin.bridgeClient().sendHeartbeat();
        Bukkit.getScheduler().runTaskLater(plugin, () -> sendPlayerSkin(event.getPlayer()), 20L);
    }

    private void sendPlayerSkin(@NotNull Player player) {
        if (!player.isOnline() || !plugin.isBridgeConnected()) {
            return;
        }
        String skinTexture = ChatMetaHelper.skinTextureOf(player);
        if (skinTexture == null) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("uuid", player.getUniqueId().toString());
        data.addProperty("player", player.getName());
        data.addProperty("skinTexture", skinTexture);
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridgeClient().sendEvent("player_skin", data);
    }

    @EventHandler(priority = EventPriority.HIGHEST)
    public void onQuitSuppressBannedMessage(@NotNull PlayerQuitEvent event) {
        if (bannedLoginLimbo.isPending(event.getPlayer().getUniqueId())
                || findActiveBan(event.getPlayer()).isPresent()) {
            event.quitMessage(null);
        }
    }

    @EventHandler
    public void onQuit(@NotNull PlayerQuitEvent event) {
        if (plugin.isBridgeConnected()) {
            plugin.bridgeClient().sendHeartbeat();
        }
    }

    @NotNull
    private Optional<PunishmentRecord> findActiveBan(@NotNull Player player) {
        String ip = null;
        if (player.getAddress() != null && player.getAddress().getAddress() != null) {
            ip = player.getAddress().getAddress().getHostAddress();
        }
        return plugin.punishments().findBan(player.getName(), player.getUniqueId(), ip);
    }

    @EventHandler(priority = EventPriority.LOWEST)
    public void onChatMute(@NotNull AsyncChatEvent event) {
        if (bannedLoginLimbo.isPending(event.getPlayer().getUniqueId())) {
            event.setCancelled(true);
            return;
        }
        if (plugin.punishments().isMuted(event.getPlayer().getName(), event.getPlayer().getUniqueId())) {
            event.setCancelled(true);
            event.getPlayer().sendMessage(PunishmentMessages.muteNotice(plugin.punishmentMessageSettings()));
            String preview = LegacyTexts.section(event.message());
            ModerationEvents.emit(plugin, "mute_blocked", event.getPlayer(), null,
                    "Muted player attempted chat", "mute", null, preview);
        }
    }
}
