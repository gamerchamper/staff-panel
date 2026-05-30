package net.staffbridge.velocity.punish;

import com.google.gson.JsonObject;
import com.velocitypowered.api.proxy.Player;
import net.kyori.adventure.text.Component;
import net.staffbridge.velocity.punish.PunishmentMessages;
import net.staffbridge.velocity.StaffBridgeVelocity;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.UUID;

public final class PunishmentService {

    private final StaffBridgeVelocity plugin;

    public PunishmentService(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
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
        return execute(type, playerName, reason, staff, expiresAt, ip, source, null, null);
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
            @Nullable String banKickText,
            @Nullable String kickMessage
    ) {
        PunishmentManager punishments = plugin.punishments();
        PunishmentMessages.Settings msg = plugin.punishmentMessageSettings();
        JsonObject result = new JsonObject();
        if (!playerName.isBlank()) {
            result.addProperty("playerName", playerName);
        }

        switch (type) {
            case "mute" -> {
                punishments.apply("mute", playerName, reason, staff, expiresAt, null);
                result.addProperty("message", "Muted " + playerName);
            }
            case "unmute" -> {
                punishments.deactivateType(playerName, "mute");
                result.addProperty("message", "Unmuted " + playerName);
            }
            case "warn" -> {
                plugin.proxy().getPlayer(playerName).ifPresent(p ->
                        p.sendMessage(PunishmentMessages.warnScreen(msg, reason)));
                result.addProperty("message", "Warned " + playerName);
            }
            case "kick" -> {
                Player p = plugin.proxy().getPlayer(playerName)
                        .orElseThrow(() -> new IllegalStateException("Player not online"));
                String screen = kickMessage != null && !kickMessage.isBlank()
                        ? kickMessage : null;
                p.disconnect(punishments.kickMessage(reason, screen));
                result.addProperty("message", "Kicked " + playerName);
                if (screen != null) {
                    result.addProperty("kickMessage", screen);
                }
            }
            case "ban", "tempban" -> {
                PunishmentRecord rec = punishments.apply(type, playerName, reason, staff, expiresAt, null, banKickText);
                plugin.proxy().getPlayer(playerName).ifPresent(p -> p.disconnect(punishments.banKickMessage(rec)));
                result.addProperty("message", ("tempban".equals(type) ? "Temp-banned " : "Banned ") + playerName);
                if (banKickText != null && !banKickText.isBlank()) {
                    result.addProperty("banKickText", banKickText);
                }
            }
            case "unban" -> {
                punishments.deactivateType(playerName, "ban");
                punishments.deactivateType(playerName, "tempban");
                result.addProperty("message", "Unbanned " + playerName);
            }
            case "ipban" -> {
                if (ip == null || ip.isBlank()) {
                    throw new IllegalArgumentException("IP required");
                }
                PunishmentRecord rec = punishments.apply("ipban", playerName.isBlank() ? ip : playerName,
                        reason, staff, expiresAt, ip, banKickText);
                if (!playerName.isBlank()) {
                    plugin.proxy().getPlayer(playerName).ifPresent(p -> p.disconnect(punishments.banKickMessage(rec)));
                }
                result.addProperty("message", "IP banned " + ip);
                result.addProperty("ip", ip);
                if (banKickText != null && !banKickText.isBlank()) {
                    result.addProperty("banKickText", banKickText);
                }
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

        plugin.proxy().getPlayer(playerName).ifPresent(p ->
                result.addProperty("playerUuid", p.getUniqueId().toString()));

        boolean fromPanel = "panel".equalsIgnoreCase(source) || "panel_sync".equalsIgnoreCase(source);
        if (!fromPanel) {
            notifyPanel(type, playerName, result, reason, staff, expiresAt, ip);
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
        var legacy = net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer.legacySection();
        for (Player online : plugin.proxy().getAllPlayers()) {
            if (!online.hasPermission(PunishmentMessages.STAFF_NOTIFY_PERMISSION)) {
                continue;
            }
            if ("ingame".equalsIgnoreCase(source) && online.getUsername().equalsIgnoreCase(staff)) {
                continue;
            }
            for (String line : lines) {
                online.sendMessage(legacy.deserialize(line));
            }
        }
    }

    private void notifyPanel(
            @NotNull String type,
            @NotNull String playerName,
            @NotNull JsonObject result,
            @NotNull String reason,
            @NotNull String staff,
            @Nullable Long expiresAt,
            @Nullable String ip
    ) {
        if (!plugin.isConnected()) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("type", type);
        data.addProperty("playerName", playerName.isBlank() && ip != null ? ip : playerName);
        if (result.has("playerUuid")) {
            data.addProperty("playerUuid", result.get("playerUuid").getAsString());
        }
        if (ip != null) {
            data.addProperty("ip", ip);
        }
        data.addProperty("reason", reason);
        data.addProperty("staffUsername", staff);
        data.addProperty("source", "ingame");
        data.addProperty("punishmentUid", UUID.randomUUID().toString());
        if (expiresAt != null) {
            data.addProperty("expiresAt", expiresAt);
        }
        plugin.bridge().sendEvent("punishment", data);
    }
}
