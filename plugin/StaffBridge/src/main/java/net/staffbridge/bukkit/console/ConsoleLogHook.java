package net.staffbridge.bukkit.console;

import net.staffbridge.bukkit.StaffBridgePlugin;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.Appender;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.LoggerContext;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Configuration;
import org.apache.logging.log4j.core.config.LoggerConfig;
import org.apache.logging.log4j.core.config.Property;
import org.apache.logging.log4j.core.layout.PatternLayout;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/**
 * Streams log4j output to the staff panel. Uses the server's Log4j context (not the plugin's).
 */
public final class ConsoleLogHook extends AbstractAppender {

    public static final String APPENDER_NAME = "StaffBridgeConsole";

    private static ClassLoader serverClassLoader;

    private final StaffBridgePlugin plugin;

    private ConsoleLogHook(@NotNull StaffBridgePlugin plugin) {
        super(APPENDER_NAME, null, PatternLayout.createDefaultLayout(), true, Property.EMPTY_ARRAY);
        this.plugin = plugin;
    }

    public static void install(@NotNull StaffBridgePlugin plugin) {
        uninstall();
        serverClassLoader = plugin.getServer().getClass().getClassLoader();
        ConsoleLogHook appender = new ConsoleLogHook(plugin);
        appender.start();
        boolean attached = attachToContext(appender, (LoggerContext) LogManager.getContext(serverClassLoader, false));
        if (!attached) {
            attached = attachToContext(appender, (LoggerContext) LogManager.getContext(false));
        }
        if (!attached) {
            plugin.getLogger().warning("[StaffBridge] Console log hook could not attach to any Log4j context.");
            return;
        }
        plugin.getLogger().info("[StaffBridge] Console log hook installed.");
    }

    private static boolean attachToContext(@NotNull ConsoleLogHook appender, @NotNull LoggerContext ctx) {
        try {
            Configuration config = ctx.getConfiguration();
            attach(appender, config.getRootLogger());
            for (String name : new String[] {
                    pluginLoggerName(),
                    "net.minecraft.server",
                    "net.minecraft",
                    "Minecraft",
                    "com.mojang",
                    "org.bukkit.craftbukkit",
                    "org.bukkit",
                    "io.papermc.paper",
                    "io.papermc",
            }) {
                attach(appender, config.getLoggerConfig(name));
            }
            ctx.updateLoggers();
            return true;
        } catch (Exception ex) {
            return false;
        }
    }

    @NotNull
    private static String pluginLoggerName() {
        return StaffBridgePlugin.class.getPackageName();
    }

    private static void attach(@NotNull ConsoleLogHook appender, @NotNull LoggerConfig loggerConfig) {
        loggerConfig.addAppender(appender, Level.ALL, null);
    }

    public static void uninstall() {
        detachFromContext((LoggerContext) LogManager.getContext(false));
        ClassLoader cl = serverClassLoader != null ? serverClassLoader : ConsoleLogHook.class.getClassLoader();
        detachFromContext((LoggerContext) LogManager.getContext(cl, false));
    }

    private static void detachFromContext(@NotNull LoggerContext ctx) {
        Configuration config = ctx.getConfiguration();
        Appender existing = config.getAppender(APPENDER_NAME);
        if (existing != null) {
            existing.stop();
            config.getRootLogger().removeAppender(APPENDER_NAME);
            ctx.updateLoggers();
        }
    }

    @Override
    public void append(@Nullable LogEvent event) {
        if (event == null) {
            return;
        }
        String msg = event.getMessage().getFormattedMessage();
        if (msg == null || msg.isBlank()) {
            return;
        }
        String level = event.getLevel().name();
        long ts = event.getTimeMillis();
        plugin.publishConsoleLine(level, msg, ts);
    }
}
