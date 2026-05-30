package net.staffbridge.bukkit.listener;

import com.google.gson.JsonObject;
import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.chat.ChatMetaHelper;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.bukkit.event.EventHandler;
import org.bukkit.event.EventPriority;
import org.bukkit.event.Listener;
import org.bukkit.event.player.PlayerCommandPreprocessEvent;
import org.bukkit.event.player.PlayerQuitEvent;
import org.jetbrains.annotations.NotNull;

import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Logs /msg, /tell, /w, /whisper, /pm, /m and /r /reply to the staff panel.
 */
public final class PrivateMessageListener implements Listener {

    private static final String[] MSG_COMMANDS = { "msg", "tell", "w", "whisper", "pm", "m" };
    private static final String[] REPLY_COMMANDS = { "r", "reply" };

    private final StaffBridgePlugin plugin;
    private final Map<UUID, String> lastPartner = new ConcurrentHashMap<>();

    public PrivateMessageListener(@NotNull StaffBridgePlugin plugin) {
        this.plugin = plugin;
    }

    @EventHandler(priority = EventPriority.MONITOR, ignoreCancelled = true)
    public void onCommand(@NotNull PlayerCommandPreprocessEvent event) {
        if (!plugin.isBridgeConnected()) {
            return;
        }
        String raw = event.getMessage().trim();
        if (!raw.startsWith("/")) {
            return;
        }
        String body = raw.substring(1);
        int sp = body.indexOf(' ');
        String label = (sp < 0 ? body : body.substring(0, sp)).toLowerCase(Locale.ROOT);
        int colon = label.indexOf(':');
        if (colon >= 0) {
            label = label.substring(colon + 1);
        }

        Player sender = event.getPlayer();
        for (String cmd : MSG_COMMANDS) {
            if (label.equals(cmd)) {
                handleMsgCommand(sender, body);
                return;
            }
        }
        for (String cmd : REPLY_COMMANDS) {
            if (label.equals(cmd)) {
                handleReplyCommand(sender, body);
                return;
            }
        }
    }

    private void handleMsgCommand(@NotNull Player sender, @NotNull String body) {
        String[] parts = body.split(" ", 3);
        if (parts.length < 3 || parts[2].isBlank()) {
            return;
        }
        String targetName = parts[1];
        String message = parts[2];
        lastPartner.put(sender.getUniqueId(), targetName);
        Player target = Bukkit.getPlayerExact(targetName);
        if (target != null) {
            lastPartner.put(target.getUniqueId(), sender.getName());
        }
        emitPm(sender, targetName, message);
    }

    private void handleReplyCommand(@NotNull Player sender, @NotNull String body) {
        String[] parts = body.split(" ", 2);
        if (parts.length < 2 || parts[1].isBlank()) {
            return;
        }
        String targetName = lastPartner.get(sender.getUniqueId());
        if (targetName == null || targetName.isBlank()) {
            return;
        }
        emitPm(sender, targetName, parts[1]);
    }

    private void emitPm(@NotNull Player sender, @NotNull String targetName, @NotNull String message) {
        ChatMetaHelper.ChatMeta meta = ChatMetaHelper.resolve(sender);
        JsonObject data = new JsonObject();
        data.addProperty("uuid", meta.uuid);
        data.addProperty("player", meta.playerName);
        data.addProperty("displayName", meta.displayName);
        if (meta.prefix != null) data.addProperty("prefix", meta.prefix);
        if (meta.suffix != null) data.addProperty("suffix", meta.suffix);
        if (meta.primaryGroup != null) data.addProperty("primaryGroup", meta.primaryGroup);
        data.addProperty("message", message);
        data.addProperty("messageLegacy", meta.messageLegacy + "§f → " + targetName + "§7: §f" + message);
        data.addProperty("channel", "pm");
        data.addProperty("recipient", targetName);
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridgeClient().sendEvent("chat", data);
    }

    @EventHandler
    public void onQuit(@NotNull PlayerQuitEvent event) {
        lastPartner.remove(event.getPlayer().getUniqueId());
    }
}
