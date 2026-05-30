package net.staffbridge.velocity;

import com.google.inject.Inject;
import com.velocitypowered.api.event.Subscribe;
import com.velocitypowered.api.event.proxy.ProxyInitializeEvent;
import com.velocitypowered.api.event.proxy.ProxyShutdownEvent;
import com.velocitypowered.api.plugin.Plugin;
import com.velocitypowered.api.plugin.annotation.DataDirectory;
import com.velocitypowered.api.proxy.ProxyServer;
import com.google.gson.JsonObject;
import net.staffbridge.velocity.bridge.BridgeRequestHandler;
import net.staffbridge.velocity.bridge.PanelBridgeClient;
import net.staffbridge.velocity.command.StaffBridgeCommand;
import net.staffbridge.velocity.console.ConsoleBuffer;
import net.staffbridge.velocity.console.ProxyConsoleHook;
import net.staffbridge.velocity.listener.ChatListener;
import net.staffbridge.velocity.listener.ConnectionListener;
import net.staffbridge.velocity.listener.LoginListener;
import net.staffbridge.velocity.listener.PreLoginListener;
import net.staffbridge.velocity.listener.PrivateMessageListener;
import net.staffbridge.velocity.punish.PunishmentManager;
import net.staffbridge.velocity.punish.PunishmentMessages;
import net.staffbridge.velocity.punish.PunishmentService;
import org.jetbrains.annotations.NotNull;
import org.slf4j.Logger;

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Properties;
import java.util.concurrent.TimeUnit;

@Plugin(
        id = "staffbridgevelocity",
        name = "StaffBridgeVelocity",
        version = "1.0.3",
        authors = {"Normal"}
)
public final class StaffBridgeVelocity {

    @Inject private ProxyServer server;
    @Inject private Logger logger;
    @Inject @DataDirectory private Path dataDirectory;

    private Properties config;
    private final ConsoleBuffer consoleBuffer = new ConsoleBuffer();
    private BridgeRequestHandler requestHandler;
    private PanelBridgeClient bridgeClient;
    private PunishmentManager punishments;
    private PunishmentService punishmentService;
    private volatile boolean reconnectScheduled;

    @Subscribe
    public void onProxyInit(ProxyInitializeEvent event) {
        loadConfig();
        punishments = new PunishmentManager(this);
        punishments.load();
        punishmentService = new PunishmentService(this);
        requestHandler = new BridgeRequestHandler(this);

        server.getEventManager().register(this, new ChatListener(this));
        server.getEventManager().register(this, new PreLoginListener(this));
        server.getEventManager().register(this, new LoginListener(this));
        server.getEventManager().register(this, new ConnectionListener(this));
        server.getEventManager().register(this, new PrivateMessageListener(this));

        server.getCommandManager().register(
                server.getCommandManager()
                        .metaBuilder("staffbridge")
                        .aliases("sbridge")
                        .plugin(this)
                        .build(),
                new StaffBridgeCommand(this));

        try {
            ProxyConsoleHook.install(this);
        } catch (Exception ex) {
            logger.warn("[StaffBridge] Proxy console hook failed: {}", ex.getMessage());
        }

        connectBridge();
        server.getScheduler()
                .buildTask(this, () -> {
                    if (bridgeClient != null && bridgeClient.isConnected()) {
                        bridgeClient.sendHeartbeat();
                    }
                })
                .repeat(2, TimeUnit.SECONDS)
                .schedule();
    }

    @Subscribe
    public void onShutdown(ProxyShutdownEvent event) {
        if (bridgeClient != null) {
            bridgeClient.close();
        }
    }

    public void loadConfig() {
        Path file = dataDirectory.resolve("config.properties");
        config = new Properties();
        if (!Files.exists(file)) {
            try {
                Files.createDirectories(dataDirectory);
                try (InputStream in = getClass().getResourceAsStream("/config.properties")) {
                    if (in != null) {
                        Files.copy(in, file);
                    }
                }
            } catch (IOException e) {
                logger.warn("Could not create config: {}", e.getMessage());
            }
        }
        try {
            if (Files.exists(file)) {
                try (var in = Files.newInputStream(file)) {
                    config.load(in);
                }
            }
        } catch (IOException e) {
            logger.warn("Could not load config: {}", e.getMessage());
        }
        config.putIfAbsent("panel-url", "ws://127.0.0.1:3847/mc-bridge");
        config.putIfAbsent("bridge-token", "CHANGE_ME");
        config.putIfAbsent("server-id", "velocity");
        config.putIfAbsent("server-name", "Network");
        config.putIfAbsent("reconnect-seconds", "5");
        config.putIfAbsent("messages.network-name", config.getProperty("server-name", "Network"));
        config.putIfAbsent("messages.discord-invite", "");
        config.putIfAbsent(
                "messages.appeal-message",
                "Think this was a mistake? Join our Discord and open a support ticket to appeal."
        );
        config.putIfAbsent("messages.scope-label", "this network");
    }

    @NotNull
    public PunishmentMessages.Settings punishmentMessageSettings() {
        return PunishmentMessages.Settings.from(config);
    }

    public void connectBridge() {
        String url = config.getProperty("panel-url");
        String token = config.getProperty("bridge-token");
        String serverId = config.getProperty("server-id");
        String serverName = config.getProperty("server-name");
        if (token.isEmpty() || token.contains("CHANGE_ME")) {
            logger.warn("[StaffBridge] Set bridge-token in config.properties");
            return;
        }
        try {
            String qs = "token=" + URLEncoder.encode(token, StandardCharsets.UTF_8)
                    + "&serverId=" + URLEncoder.encode(serverId, StandardCharsets.UTF_8)
                    + "&serverName=" + URLEncoder.encode(serverName, StandardCharsets.UTF_8)
                    + "&type=velocity";
            URI uri = URI.create(url + (url.contains("?") ? "&" : "?") + qs);
            if (bridgeClient != null) {
                try {
                    bridgeClient.close();
                } catch (Exception ignored) {
                }
            }
            bridgeClient = new PanelBridgeClient(this, uri);
            bridgeClient.connect();
        } catch (Exception ex) {
            logger.warn("[StaffBridge] Connect failed: {}", ex.getMessage());
            scheduleReconnect();
        }
    }

    public void scheduleReconnect() {
        if (reconnectScheduled) {
            return;
        }
        reconnectScheduled = true;
        int sec = Integer.parseInt(config.getProperty("reconnect-seconds", "5"));
        server.getScheduler()
                .buildTask(this, () -> {
                    reconnectScheduled = false;
                    connectBridge();
                })
                .delay(sec, TimeUnit.SECONDS)
                .schedule();
    }

    public ProxyServer proxy() {
        return server;
    }

    public Logger log() {
        return logger;
    }

    public boolean isConnected() {
        return bridgeClient != null && bridgeClient.isConnected();
    }

    public PanelBridgeClient bridge() {
        if (bridgeClient == null) {
            throw new IllegalStateException("Bridge not connected");
        }
        return bridgeClient;
    }

    public BridgeRequestHandler requestHandler() {
        if (requestHandler == null) {
            throw new IllegalStateException("Plugin not initialized");
        }
        return requestHandler;
    }

    @NotNull
    public ConsoleBuffer consoleBuffer() {
        return consoleBuffer;
    }

    @NotNull
    public PunishmentManager punishments() {
        if (punishments == null) {
            throw new IllegalStateException("Plugin not initialized");
        }
        return punishments;
    }

    @NotNull
    public PunishmentService punishmentService() {
        if (punishmentService == null) {
            throw new IllegalStateException("Plugin not initialized");
        }
        return punishmentService;
    }

    @NotNull
    public Path dataDirectory() {
        return dataDirectory;
    }

    public void forwardConsoleLine(@NotNull String level, @NotNull String message, long ts) {
        consoleBuffer.add(level, message, ts);
        if (bridgeClient == null || !bridgeClient.isConnected()) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("level", level);
        data.addProperty("message", message);
        data.addProperty("ts", ts);
        bridgeClient.sendEvent("console", data);
    }
}
