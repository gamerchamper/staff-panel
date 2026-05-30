package net.staffbridge.bukkit.bridge;

import com.google.gson.JsonObject;
import net.staffbridge.bukkit.StaffBridgePlugin;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/** Sends moderation feed events to the staff panel over the bridge. */
public final class ModerationEvents {

    private ModerationEvents() {
    }

    public static void emit(
            @NotNull StaffBridgePlugin plugin,
            @NotNull String eventType,
            @Nullable Player player,
            @Nullable String playerName,
            @Nullable String reason,
            @Nullable String punishmentType,
            @Nullable String staffUsername,
            @Nullable String messagePreview
    ) {
        if (!plugin.isBridgeConnected()) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("event_type", eventType);
        String name = playerName;
        if ((name == null || name.isBlank()) && player != null) {
            name = player.getName();
        }
        if (name != null && !name.isBlank()) {
            data.addProperty("player_name", name);
        }
        if (player != null) {
            data.addProperty("player_uuid", player.getUniqueId().toString());
            if (player.getAddress() != null && player.getAddress().getAddress() != null) {
                data.addProperty("ip", player.getAddress().getAddress().getHostAddress());
            }
        }
        if (reason != null && !reason.isBlank()) {
            data.addProperty("reason", reason);
        }
        if (punishmentType != null && !punishmentType.isBlank()) {
            data.addProperty("punishment_type", punishmentType);
        }
        if (staffUsername != null && !staffUsername.isBlank()) {
            data.addProperty("staff_username", staffUsername);
        }
        if (messagePreview != null && !messagePreview.isBlank()) {
            data.addProperty("message_preview", messagePreview.length() > 300
                    ? messagePreview.substring(0, 300) : messagePreview);
        }
        data.addProperty("server_id", plugin.getConfig().getString("server-id", "default"));
        data.addProperty("server_name", plugin.getConfig().getString("server-name", "Server"));
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridgeClient().sendEvent("moderation_event", data);
    }
}
