package net.staffbridge.bukkit.punish;

import com.google.gson.JsonObject;
import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer;
import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.limbo.LimboRedirect;
import org.bukkit.Bukkit;
import org.bukkit.OfflinePlayer;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.UUID;

/** Applies punishments locally and reports them to the staff panel when connected. */
public final class PunishmentService {

    private static final LegacyComponentSerializer LEGACY = LegacyComponentSerializer.legacySection();

    private final StaffBridgePlugin plugin;

    public PunishmentService(@NotNull StaffBridgePlugin plugin) {
        this.plugin = plugin;
    }

    /**
     * Remove a player who should not be online (ban / tempban / ipban). Used by punish commands and periodic sweeps.
     */
    public void enforceActiveBan(@NotNull Player player, @NotNull PunishmentRecord ban) {
        removeOnlinePlayer(player, plugin.punishments().banKickLegacy(ban));
    }

    /**
     * Remove an online player with the full formatted screen; uses limbo when configured.
     */
    private void removeOnlinePlayer(@NotNull Player player, @NotNull String legacyScreen) {
        Component message = LEGACY.deserialize(legacyScreen);
        LimboRedirect limbo = plugin.limboRedirect();
        if (limbo.isActive()) {
            if (!limbo.redirect(player, message, legacyScreen)) {
                player.kick(message);
            }
            return;
        }
        player.kick(message);
    }

    @NotNull
    public JsonObject execute(
            @NotNull String type,
            @NotNull String playerName,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable Long expiresAt,
            @Nullable String ip
    ) {
        return execute(type, playerName, reason, staff, expiresAt, ip, "ingame");
    }

    @NotNull
    public JsonObject execute(
            @NotNull String type,
            @NotNull String playerName,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable Long expiresAt,
            @Nullable String ip,
            @NotNull String source
    ) {
        return execute(type, playerName, reason, staff, expiresAt, ip, source, null);
    }

    @NotNull
    public JsonObject execute(
            @NotNull String type,
            @NotNull String playerName,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable Long expiresAt,
            @Nullable String ip,
            @NotNull String source,
            @Nullable String staffUuid
    ) {
        return execute(type, playerName, reason, staff, expiresAt, ip, source, staffUuid, null, null);
    }

    @NotNull
    public JsonObject execute(
            @NotNull String type,
            @NotNull String playerName,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable Long expiresAt,
            @Nullable String ip,
            @NotNull String source,
            @Nullable String staffUuid,
            @Nullable String banKickText,
            @Nullable String kickMessage
    ) {
        PunishmentManager punishments = plugin.punishments();
        PunishmentMessages.Settings msg = plugin.punishmentMessageSettings();
        JsonObject result = new JsonObject();
        if (!playerName.isBlank()) {
            result.addProperty("playerName", playerName);
        }
        String panelBanText = banKickText;
        String panelKickText = kickMessage;

        switch (type) {
            case "mute" -> {
                if (playerName.isBlank()) {
                    throw new IllegalArgumentException("Player name required");
                }
                punishments.apply("mute", playerName, reason, staff, expiresAt, null);
                result.addProperty("message", "Muted " + playerName);
            }
            case "unmute" -> {
                if (playerName.isBlank()) {
                    throw new IllegalArgumentException("Player name required");
                }
                punishments.deactivateType(playerName, "mute");
                result.addProperty("message", "Unmuted " + playerName);
            }
            case "warn" -> {
                if (playerName.isBlank()) {
                    throw new IllegalArgumentException("Player name required");
                }
                Player p = Bukkit.getPlayerExact(playerName);
                if (p != null) {
                    p.sendMessage(PunishmentMessages.warnScreen(msg, reason));
                }
                result.addProperty("message", "Warned " + playerName);
            }
            case "kick" -> {
                if (playerName.isBlank()) {
                    throw new IllegalArgumentException("Player name required");
                }
                Player p = Bukkit.getPlayerExact(playerName);
                if (p == null) {
                    throw new IllegalStateException("Player not online");
                }
                if (panelKickText == null || panelKickText.isBlank()) {
                    panelKickText = PunishmentMessages.buildKickText(msg, reason);
                }
                removeOnlinePlayer(p, panelKickText);
                result.addProperty("message", "Kicked " + playerName);
                result.addProperty("kickMessage", panelKickText);
            }
            case "ban", "tempban" -> {
                if (playerName.isBlank()) {
                    throw new IllegalArgumentException("Player name required");
                }
                PunishmentRecord banRec = punishments.apply(type, playerName, reason, staff, expiresAt, null, banKickText);
                String banLegacy = punishments.banKickLegacy(banRec);
                Player p = Bukkit.getPlayerExact(playerName);
                if (p != null) {
                    removeOnlinePlayer(p, banLegacy);
                }
                if (panelBanText == null || panelBanText.isBlank()) {
                    panelBanText = banLegacy;
                }
                result.addProperty("banKickText", panelBanText);
                result.addProperty("message", ("tempban".equals(type) ? "Temp-banned " : "Banned ") + playerName);
            }
            case "unban" -> {
                if (playerName.isBlank()) {
                    throw new IllegalArgumentException("Player name required");
                }
                punishments.deactivateType(playerName, "ban");
                punishments.deactivateType(playerName, "tempban");
                result.addProperty("message", "Unbanned " + playerName);
            }
            case "ipban" -> {
                if (ip == null || ip.isBlank()) {
                    throw new IllegalArgumentException("IP required");
                }
                PunishmentRecord ipRec = punishments.apply("ipban", playerName.isBlank() ? ip : playerName,
                        reason, staff, expiresAt, ip, banKickText);
                if (!playerName.isBlank()) {
                    Player p = Bukkit.getPlayerExact(playerName);
                    if (p != null) {
                        punishments.findBan(playerName, p.getUniqueId(), ip)
                                .ifPresent(rec -> removeOnlinePlayer(p, punishments.banKickLegacy(rec)));
                    }
                }
                if (panelBanText == null || panelBanText.isBlank()) {
                    panelBanText = punishments.banKickLegacy(ipRec);
                }
                result.addProperty("banKickText", panelBanText);
                result.addProperty("message", "IP banned " + ip);
                result.addProperty("ip", ip);
            }
            case "ipunban" -> {
                if (ip == null || ip.isBlank()) {
                    throw new IllegalArgumentException("IP required");
                }
                punishments.deactivateIp(ip);
                result.addProperty("message", "IP unbanned " + ip);
                result.addProperty("ip", ip);
            }
            default -> throw new IllegalArgumentException("Unknown punishment: " + type);
        }

        String playerUuid = resolveUuid(playerName);
        if (playerUuid != null) {
            result.addProperty("playerUuid", playerUuid);
        }

        boolean fromPanel = "panel".equalsIgnoreCase(source) || "panel_sync".equalsIgnoreCase(source);
        if (!fromPanel) {
            notifyPanel(type, playerName, playerUuid, reason, staff, staffUuid, expiresAt, ip, result,
                    panelBanText, panelKickText);
        }
        if (!"panel_sync".equalsIgnoreCase(source)) {
            broadcastStaffAlert(type, playerName, reason, staff, expiresAt, ip, source);
        }
        return result;
    }

    private void broadcastStaffAlert(
            @NotNull String type,
            @NotNull String playerName,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable Long expiresAt,
            @Nullable String ip,
            @NotNull String source
    ) {
        PunishmentMessages.Settings msg = plugin.punishmentMessageSettings();
        String target = !playerName.isBlank() ? playerName : (ip != null && !ip.isBlank() ? ip : "—");
        var lines = PunishmentMessages.staffAlertLines(
                msg, type, target, reason, staff, expiresAt, source);
        for (Player online : Bukkit.getOnlinePlayers()) {
            if (!online.hasPermission(PunishmentMessages.STAFF_NOTIFY_PERMISSION)) {
                continue;
            }
            if ("ingame".equalsIgnoreCase(source) && online.getName().equalsIgnoreCase(staff)) {
                continue;
            }
            for (String line : lines) {
                online.sendMessage(line);
            }
        }
    }

    private void notifyPanel(
            @NotNull String type,
            @NotNull String playerName,
            @Nullable String playerUuid,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable String staffUuid,
            @Nullable Long expiresAt,
            @Nullable String ip,
            @NotNull JsonObject result,
            @Nullable String banKickText,
            @Nullable String kickMessage
    ) {
        if (!plugin.isBridgeConnected()) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("type", type);
        data.addProperty("playerName", playerName.isBlank() ? (ip != null ? ip : "—") : playerName);
        if (playerUuid != null) {
            data.addProperty("playerUuid", playerUuid);
        }
        if (staffUuid != null && !staffUuid.isBlank()) {
            data.addProperty("staffUuid", staffUuid);
        }
        if (ip != null && !ip.isBlank()) {
            data.addProperty("ip", ip);
        }
        data.addProperty("reason", reason);
        data.addProperty("staffUsername", staff);
        data.addProperty("source", "ingame");
        data.addProperty("punishmentUid", UUID.randomUUID().toString());
        if (expiresAt != null) {
            data.addProperty("expiresAt", expiresAt);
        }
        if (result.has("message")) {
            data.addProperty("message", result.get("message").getAsString());
        }
        if (banKickText != null && !banKickText.isBlank()) {
            data.addProperty("banKickText", banKickText);
        }
        if (kickMessage != null && !kickMessage.isBlank()) {
            data.addProperty("kickMessage", kickMessage);
        }
        plugin.bridgeClient().sendEvent("punishment", data);
    }

    @Nullable
    private static String resolveUuid(@NotNull String playerName) {
        if (playerName.isBlank()) {
            return null;
        }
        Player online = Bukkit.getPlayerExact(playerName);
        if (online != null) {
            return online.getUniqueId().toString();
        }
        OfflinePlayer off = Bukkit.getOfflinePlayerIfCached(playerName);
        if (off != null && off.hasPlayedBefore()) {
            return off.getUniqueId().toString();
        }
        return null;
    }
}
