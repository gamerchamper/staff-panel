package net.staffbridge.velocity.bridge;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import net.staffbridge.velocity.StaffBridgeVelocity;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.net.URI;

public final class PanelBridgeClient extends WebSocketClient {

    private static final Gson GSON = new Gson();
    private final StaffBridgeVelocity plugin;

    public PanelBridgeClient(@NotNull StaffBridgeVelocity plugin, @NotNull URI uri) {
        super(uri);
        this.plugin = plugin;
    }

    @Override
    public void onOpen(ServerHandshake handshake) {
        plugin.log().info("[StaffBridge] Connected to staff panel (Velocity).");
        sendHeartbeat();
    }

    @Override
    public void onMessage(String message) {
        JsonObject msg = GSON.fromJson(message, JsonObject.class);
        if (msg == null) {
            return;
        }
        if (msg.has("id") && msg.has("action")) {
            plugin.proxy().getScheduler()
                    .buildTask(plugin, () -> plugin.requestHandler().handle(msg))
                    .schedule();
        }
    }

    @Override
    public void onClose(int code, String reason, boolean remote) {
        plugin.log().warn("[StaffBridge] Disconnected: {}", reason);
        plugin.scheduleReconnect();
    }

    @Override
    public void onError(Exception ex) {
        plugin.log().warn("[StaffBridge] WebSocket error: {}", ex.getMessage());
    }

    public void sendEvent(@NotNull String event, @NotNull JsonObject data) {
        if (!isOpen()) {
            return;
        }
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "event");
        msg.addProperty("event", event);
        msg.add("data", data);
        send(GSON.toJson(msg));
    }

    public void sendHeartbeat() {
        sendEvent("heartbeat", plugin.requestHandler().heartbeatData());
    }

    public void reply(@NotNull String id, boolean ok, @Nullable JsonObject data, @Nullable String error) {
        if (!isOpen()) {
            return;
        }
        JsonObject msg = new JsonObject();
        msg.addProperty("id", id);
        msg.addProperty("ok", ok);
        if (data != null) {
            msg.add("data", data);
        }
        if (error != null) {
            msg.addProperty("error", error);
        }
        send(GSON.toJson(msg));
    }

    public boolean isConnected() {
        return isOpen();
    }
}
