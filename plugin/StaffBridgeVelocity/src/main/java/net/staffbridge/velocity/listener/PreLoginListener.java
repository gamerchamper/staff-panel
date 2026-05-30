package net.staffbridge.velocity.listener;

import com.velocitypowered.api.event.PostOrder;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.connection.PreLoginEvent;
import net.staffbridge.velocity.StaffBridgeVelocity;
import org.jetbrains.annotations.NotNull;

import java.net.InetSocketAddress;

public final class PreLoginListener {

    private final StaffBridgeVelocity plugin;

    public PreLoginListener(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
    }

    @Subscribe(order = PostOrder.NORMAL)
    public void onPreLogin(@NotNull PreLoginEvent event) {
        String ip = null;
        InetSocketAddress remote = event.getConnection().getRemoteAddress();
        if (remote != null && remote.getAddress() != null) {
            ip = remote.getAddress().getHostAddress();
        }
        var ban = plugin.punishments().findBan(event.getUsername(), event.getUniqueId(), ip);
        if (ban.isPresent()) {
            event.setResult(PreLoginEvent.PreLoginComponentResult.denied(
                    plugin.punishments().banKickMessage(ban.get())));
        }
    }
}
