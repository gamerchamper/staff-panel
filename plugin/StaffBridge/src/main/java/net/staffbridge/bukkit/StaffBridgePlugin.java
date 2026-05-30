package net.staffbridge.bukkit;

import net.staffbridge.bukkit.bridge.BridgeRequestHandler;
import net.staffbridge.bukkit.bridge.PanelBridgeClient;
import net.staffbridge.bukkit.console.ConsoleBuffer;
import net.staffbridge.bukkit.console.ConsoleLogHook;
import net.staffbridge.bukkit.console.LatestLogTailer;
import net.staffbridge.bukkit.command.LinkCommand;
import net.staffbridge.bukkit.command.PunishCommands;
import net.staffbridge.bukkit.limbo.BannedLoginLimboHandler;
import net.staffbridge.bukkit.limbo.LimboRedirect;
import net.staffbridge.bukkit.listener.BridgeListeners;
import net.staffbridge.bukkit.listener.KickLimboListener;
import net.staffbridge.bukkit.listener.PrivateMessageListener;
import net.staffbridge.bukkit.punish.BanEnforcementTask;
import net.staffbridge.bukkit.punish.PunishmentManager;
import net.staffbridge.bukkit.punish.PunishmentMessages;
import net.staffbridge.bukkit.punish.PunishmentService;
import com.google.gson.JsonObject;
import org.bukkit.command.Command;
import org.bukkit.command.CommandSender;
import org.bukkit.plugin.java.JavaPlugin;
import org.bukkit.scheduler.BukkitTask;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.net.URI;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;

public final class StaffBridgePlugin extends JavaPlugin {

    private PunishmentManager punishments;
    private PunishmentService punishmentService;
    private LimboRedirect limboRedirect;
    private BannedLoginLimboHandler bannedLoginLimboHandler;
    private final ConsoleBuffer consoleBuffer = new ConsoleBuffer();
    private BridgeRequestHandler requestHandler;
    @Nullable
    private PanelBridgeClient bridgeClient;
    @Nullable
    private BukkitTask heartbeatTask;
    @Nullable
    private BukkitTask reconnectTask;
    @Nullable
    private BukkitTask consoleTailTask;
    @Nullable
    private BukkitTask banEnforcementTask;

    @Override
    public void onEnable() {
        saveDefaultConfig();
        punishments = new PunishmentManager(this);
        punishments.load();
        punishmentService = new PunishmentService(this);
        requestHandler = new BridgeRequestHandler(this);
        limboRedirect = new LimboRedirect(this);
        bannedLoginLimboHandler = new BannedLoginLimboHandler(this, limboRedirect);

        registerPunishCommands();
        registerLinkCommand();
        registerProxyChannels();

        getServer().getPluginManager().registerEvents(
                new BridgeListeners(this, limboRedirect, bannedLoginLimboHandler), this);
        getServer().getPluginManager().registerEvents(bannedLoginLimboHandler, this);
        getServer().getPluginManager().registerEvents(new KickLimboListener(this, limboRedirect), this);
        getServer().getPluginManager().registerEvents(new PrivateMessageListener(this), this);

        logLimboStartup();

        try {
            ConsoleLogHook.install(this);
        } catch (Exception ex) {
            getLogger().warning("[StaffBridge] Console hook failed: " + ex.getMessage());
        }

        connectBridge();

        consoleTailTask = getServer().getScheduler().runTaskTimerAsynchronously(this, new LatestLogTailer(this), 20L, 20L);

        heartbeatTask = getServer().getScheduler().runTaskTimer(this, () -> {
            if (bridgeClient != null && bridgeClient.isConnected()) {
                bridgeClient.sendHeartbeat();
            }
        }, 40L, 40L);

        startBanEnforcementTask();

        getLogger().info("StaffBridge enabled — connect panel URL in config.yml");
    }

    @Override
    public void onDisable() {
        if (heartbeatTask != null) {
            heartbeatTask.cancel();
        }
        if (reconnectTask != null) {
            reconnectTask.cancel();
        }
        if (consoleTailTask != null) {
            consoleTailTask.cancel();
        }
        if (banEnforcementTask != null) {
            banEnforcementTask.cancel();
        }
        if (bridgeClient != null) {
            bridgeClient.close();
        }
        ConsoleLogHook.uninstall();
    }

    public void connectBridge() {
        String url = getConfig().getString("panel-url", "ws://127.0.0.1:3847/mc-bridge");
        String token = getConfig().getString("bridge-token", "");
        String serverId = getConfig().getString("server-id", "default");
        String serverName = getConfig().getString("server-name", serverId);
        if (token.isEmpty() || token.contains("CHANGE_ME")) {
            getLogger().warning("[StaffBridge] Set bridge-token in config.yml to match the staff panel.");
            return;
        }
        try {
            String qs = "token=" + URLEncoder.encode(token, StandardCharsets.UTF_8)
                    + "&serverId=" + URLEncoder.encode(serverId, StandardCharsets.UTF_8)
                    + "&serverName=" + URLEncoder.encode(serverName, StandardCharsets.UTF_8)
                    + "&type=paper";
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
            getLogger().warning("[StaffBridge] Could not connect: " + ex.getMessage());
            scheduleReconnect();
        }
    }

    public void scheduleReconnect() {
        if (reconnectTask != null) {
            return;
        }
        int seconds = getConfig().getInt("reconnect-seconds", 5);
        reconnectTask = getServer().getScheduler().runTaskLater(this, () -> {
            reconnectTask = null;
            connectBridge();
        }, seconds * 20L);
    }

    @Override
    public boolean onCommand(@NotNull CommandSender sender, @NotNull Command command,
                             @NotNull String label, @NotNull String[] args) {
        if (!sender.hasPermission("staffbridge.admin")) {
            sender.sendMessage("No permission.");
            return true;
        }
        if (args.length >= 1 && args[0].equalsIgnoreCase("reload")) {
            reloadConfig();
            connectBridge();
            startBanEnforcementTask();
            sender.sendMessage("§aStaffBridge reloaded.");
            return true;
        }
        if (args.length >= 1 && args[0].equalsIgnoreCase("status")) {
            boolean on = bridgeClient != null && bridgeClient.isConnected();
            sender.sendMessage("§7Panel connection: " + (on ? "§aonline" : "§coffline"));
            sender.sendMessage("§7Console buffer: §f" + consoleBuffer().size() + " §7lines");
            return true;
        }
        sender.sendMessage("§7/staffbridge reload | status");
        sender.sendMessage("§7Punishments: §fsbban, sbtempban, sbunban, sbmute, sbunmute, sbkick, sbwarn, sbipban, sbipunban");
        sender.sendMessage("§7Link panel account: §fsblink <code>");
        sender.sendMessage("§7Grant permissions under §fstaffbridge.punish.* §7(default §cdenied§7).");
        return true;
    }

    private void registerLinkCommand() {
        LinkCommand executor = new LinkCommand(this);
        org.bukkit.command.PluginCommand cmd = getCommand("sblink");
        if (cmd != null) {
            cmd.setExecutor(executor);
        } else {
            getLogger().warning("Command not registered in plugin.yml: sblink");
        }
    }

    private void registerPunishCommands() {
        PunishCommands executor = new PunishCommands(this, punishmentService);
        String[] names = {
                "sbban", "sbtempban", "sbunban", "sbmute", "sbunmute",
                "sbkick", "sbwarn", "sbipban", "sbipunban"
        };
        for (String name : names) {
            org.bukkit.command.PluginCommand cmd = getCommand(name);
            if (cmd != null) {
                cmd.setExecutor(executor);
                cmd.setTabCompleter(executor);
            } else {
                getLogger().warning("Command not registered in plugin.yml: " + name);
            }
        }
    }

    private void startBanEnforcementTask() {
        if (banEnforcementTask != null) {
            banEnforcementTask.cancel();
            banEnforcementTask = null;
        }
        if (!getConfig().getBoolean("ban-enforcement.enabled", true)) {
            return;
        }
        long intervalTicks = BanEnforcementTask.intervalTicks(this);
        BanEnforcementTask task = new BanEnforcementTask(this, bannedLoginLimboHandler);
        banEnforcementTask = getServer().getScheduler().runTaskTimer(this, task, intervalTicks, intervalTicks);
        getLogger().info(
                "[StaffBridge] Ban enforcement sweep every " + (intervalTicks / 20L) + "s (ban/tempban/ipban)"
        );
    }

    private void registerProxyChannels() {
        getServer().getMessenger().registerOutgoingPluginChannel(this, "BungeeCord");
    }

    private void logLimboStartup() {
        if (!limboRedirect.isActive()) {
            return;
        }
        var s = limboRedirect.settings();
        getLogger().info("[StaffBridge] Limbo redirect enabled -> server '" + s.serverName() + "'");
        if (!isProxyBackendMode()) {
            getLogger().warning(
                    "[StaffBridge] Proxy mode may be off — enable spigot.yml settings.bungeecord: true "
                            + "(or Paper velocity forwarding) for limbo redirects to work."
            );
        }
    }

    @NotNull
    public LimboRedirect limboRedirect() {
        return limboRedirect;
    }

    @SuppressWarnings("deprecation")
    private boolean isProxyBackendMode() {
        try {
            return org.bukkit.Bukkit.spigot().getConfig().getBoolean("settings.bungeecord", false);
        } catch (Exception ignored) {
            return false;
        }
    }

    @NotNull
    public PunishmentMessages.Settings punishmentMessageSettings() {
        return PunishmentMessages.Settings.from(getConfig());
    }

    @NotNull
    public PunishmentManager punishments() {
        return punishments;
    }

    @NotNull
    public PunishmentService punishmentService() {
        return punishmentService;
    }

    @NotNull
    public BridgeRequestHandler requestHandler() {
        return requestHandler;
    }

    @NotNull
    public ConsoleBuffer consoleBuffer() {
        return consoleBuffer;
    }

    public void publishConsoleLine(@NotNull String level, @NotNull String message, long ts) {
        if (message.isBlank()) {
            return;
        }
        Runnable task = () -> {
            consoleBuffer().add(level, message, ts);
            forwardConsoleLine(level, message, ts);
        };
        if (getServer().getPluginManager().isPluginEnabled(this)) {
            if (org.bukkit.Bukkit.isPrimaryThread()) {
                task.run();
            } else {
                getServer().getScheduler().runTask(this, task);
            }
        }
    }

    public void forwardConsoleLine(@NotNull String level, @NotNull String message, long ts) {
        if (bridgeClient == null || !bridgeClient.isConnected()) {
            return;
        }
        JsonObject data = new JsonObject();
        data.addProperty("level", level);
        data.addProperty("message", message);
        data.addProperty("ts", ts);
        bridgeClient.sendEvent("console", data);
    }

    public boolean isBridgeConnected() {
        return bridgeClient != null && bridgeClient.isConnected();
    }

    @NotNull
    public PanelBridgeClient bridgeClient() {
        if (bridgeClient == null) {
            throw new IllegalStateException("Bridge not connected");
        }
        return bridgeClient;
    }
}
