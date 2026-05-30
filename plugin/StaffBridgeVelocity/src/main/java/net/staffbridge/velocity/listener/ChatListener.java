package net.staffbridge.velocity.listener;

import com.google.gson.JsonObject;
import com.velocitypowered.api.event.PostOrder;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.player.PlayerChatEvent;
import com.velocitypowered.api.proxy.Player;
import net.staffbridge.velocity.StaffBridgeVelocity;
import net.staffbridge.velocity.chat.ChatMetaHelper;
import net.staffbridge.velocity.punish.PunishmentMessages;
import org.jetbrains.annotations.NotNull;

public final class ChatListener {

    private final StaffBridgeVelocity plugin;

    public ChatListener(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
    }

    @Subscribe(order = PostOrder.FIRST)
    public void onChatMute(@NotNull PlayerChatEvent event) {
        if (plugin.punishments().isMuted(event.getPlayer().getUsername())) {
            event.setResult(PlayerChatEvent.ChatResult.denied());
            event.getPlayer().sendMessage(PunishmentMessages.muteNotice(plugin.punishmentMessageSettings()));
        }
    }

    @Subscribe(order = PostOrder.LAST)
    public void onChat(@NotNull PlayerChatEvent event) {
        if (!plugin.isConnected()) {
            return;
        }
        Player player = event.getPlayer();
        String message = event.getMessage();
        ChatMetaHelper.ChatMeta meta = ChatMetaHelper.resolve(plugin.proxy(), player);

        JsonObject data = new JsonObject();
        data.addProperty("uuid", meta.uuid);
        data.addProperty("player", meta.playerName);
        data.addProperty("displayName", meta.displayName);
        if (meta.prefix != null) {
            data.addProperty("prefix", meta.prefix);
        }
        if (meta.suffix != null) {
            data.addProperty("suffix", meta.suffix);
        }
        if (meta.primaryGroup != null) {
            data.addProperty("primaryGroup", meta.primaryGroup);
        }
        if (meta.skinTexture != null) {
            data.addProperty("skinTexture", meta.skinTexture);
        }
        data.addProperty("message", message);
        data.addProperty("messageLegacy", meta.messageLegacy + "§f: " + message);
        data.addProperty("channel", "proxy");
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridge().sendEvent("chat", data);
    }
}
