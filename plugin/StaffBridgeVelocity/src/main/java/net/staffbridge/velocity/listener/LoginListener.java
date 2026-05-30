package net.staffbridge.velocity.listener;

import com.google.gson.JsonObject;
import com.velocitypowered.api.event.PostOrder;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.LoginEvent;
import com.velocitypowered.api.proxy.Player;
import net.staffbridge.velocity.StaffBridgeVelocity;
import net.staffbridge.velocity.chat.ChatMetaHelper;
import org.jetbrains.annotations.NotNull;

import java.net.InetSocketAddress;

public final class LoginListener {

    private final StaffBridgeVelocity plugin;

    public LoginListener(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
    }

    @Subscribe(order = PostOrder.NORMAL)
    public void onLogin(@NotNull LoginEvent event) {
        if (!plugin.isConnected()) {
            return;
        }
        Player player = event.getPlayer();
        JsonObject data = new JsonObject();
        data.addProperty("uuid", player.getUniqueId().toString());
        data.addProperty("player", player.getUsername());
        InetSocketAddress remote = player.getRemoteAddress();
        if (remote != null && remote.getAddress() != null) {
            data.addProperty("ip", remote.getAddress().getHostAddress());
        }
        String skinTexture = ChatMetaHelper.skinTextureOf(player);
        if (skinTexture != null) {
            data.addProperty("skinTexture", skinTexture);
        }
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridge().sendEvent("player_join", data);

        plugin.proxy().getScheduler()
                .buildTask(plugin, () -> sendPlayerSkin(player))
                .delay(java.time.Duration.ofSeconds(1))
                .schedule();
    }

    private void sendPlayerSkin(@NotNull Player player) {
        if (!player.isActive() || !plugin.isConnected()) {
            return;
        }
        String skinTexture = ChatMetaHelper.skinTextureOf(player);
        if (skinTexture == null) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("uuid", player.getUniqueId().toString());
        data.addProperty("player", player.getUsername());
        data.addProperty("skinTexture", skinTexture);
        data.addProperty("ts", System.currentTimeMillis());
        plugin.bridge().sendEvent("player_skin", data);
    }
}
