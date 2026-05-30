package net.staffbridge.bukkit.bridge;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import net.staffbridge.bukkit.StaffBridgePlugin;
import org.bukkit.Bukkit;
import org.java_websocket.client.WebSocketClient;
import org.java_websocket.handshake.ServerHandshake;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.net.URI;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;

public final class PanelBridgeClient extends WebSocketClient {

    private static final Gson GSON = new Gson();

    private final StaffBridgePlugin plugin;
    private final Map<String, Consumer<JsonObject>> pending = new ConcurrentHashMap<>();

    private final Object sendLock = new Object();

    public PanelBridgeClient(@NotNull StaffBridgePlugin plugin, @NotNull URI uri) {
        super(uri);
        this.plugin = plugin;
    }

    @Override
    public void onOpen(ServerHandshake handshake) {
        plugin.getLogger().info("[StaffBridge] Connected to staff panel.");
        sendHeartbeat();
    }

    @Override
    public void onMessage(String message) {
        JsonObject msg = GSON.fromJson(message, JsonObject.class);
        if (msg == null) {
            return;
        }
        if (msg.has("id") && msg.has("action")) {
            Bukkit.getScheduler().runTask(plugin, () -> plugin.requestHandler().handle(msg));
            return;
        }
        if (msg.has("id")) {
            String id = msg.get("id").getAsString();
            Consumer<JsonObject> cb = pending.remove(id);
            if (cb != null) {
                cb.accept(msg);
            }
        }
    }

    @Override
    public void onClose(int code, String reason, boolean remote) {
        plugin.getLogger().warning("[StaffBridge] Disconnected from panel: " + reason);
        plugin.scheduleReconnect();
    }

    @Override
    public void onError(Exception ex) {
        plugin.getLogger().warning("[StaffBridge] WebSocket error: " + ex.getMessage());
    }

    public void sendEvent(@NotNull String event, @NotNull JsonObject data) {
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "event");
        msg.addProperty("event", event);
        msg.add("data", data);
        String json = GSON.toJson(msg);
        Runnable deliver = () -> {
            if (!isOpen()) {
                return;
            }
            synchronized (sendLock) {
                send(json);
            }
        };
        if (Bukkit.isPrimaryThread()) {
            deliver.run();
        } else {
            Bukkit.getScheduler().runTask(plugin, deliver);
        }
    }

    public void sendHeartbeat() {
        JsonObject data = plugin.requestHandler().heartbeatData();
        sendEvent("heartbeat", data);
    }

    public void reply(@NotNull String id, boolean ok, @Nullable JsonObject data, @Nullable String error) {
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

    public void sendRequest(
            @NotNull String action,
            @NotNull JsonObject payload,
            @NotNull java.util.function.Consumer<JsonObject> callback
    ) {
        if (!isOpen()) {
            JsonObject err = new JsonObject();
            err.addProperty("ok", false);
            err.addProperty("error", "Not connected to staff panel");
            callback.accept(err);
            return;
        }
        String id = java.util.UUID.randomUUID().toString();
        pending.put(id, callback);
        JsonObject msg = new JsonObject();
        msg.addProperty("type", "request");
        msg.addProperty("id", id);
        msg.addProperty("action", action);
        msg.add("payload", payload);
        send(GSON.toJson(msg));
    }

    public boolean isConnected() {
        return isOpen();
    }
}
