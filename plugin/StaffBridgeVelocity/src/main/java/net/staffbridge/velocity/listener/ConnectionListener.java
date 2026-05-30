package net.staffbridge.velocity.listener;

import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.DisconnectEvent;
import com.velocitypowered.api.event.player.ServerConnectedEvent;
import net.staffbridge.velocity.StaffBridgeVelocity;
import org.jetbrains.annotations.NotNull;

public final class ConnectionListener {

    private final StaffBridgeVelocity plugin;

    public ConnectionListener(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
    }

    @Subscribe
    public void onDisconnect(@NotNull DisconnectEvent event) {
        sendHeartbeatIfConnected();
    }

    @Subscribe
    public void onServerConnected(@NotNull ServerConnectedEvent event) {
        sendHeartbeatIfConnected();
    }

    private void sendHeartbeatIfConnected() {
        if (plugin.isConnected()) {
            plugin.bridge().sendHeartbeat();
        }
    }
}
