package net.staffbridge.velocity.console;

import net.staffbridge.velocity.StaffBridgeVelocity;
import org.apache.logging.log4j.Level;
import org.apache.logging.log4j.LogManager;
import org.apache.logging.log4j.core.LogEvent;
import org.apache.logging.log4j.core.LoggerContext;
import org.apache.logging.log4j.core.appender.AbstractAppender;
import org.apache.logging.log4j.core.config.Configuration;
import org.apache.logging.log4j.core.config.Property;
import org.apache.logging.log4j.core.layout.PatternLayout;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/** Streams Velocity proxy log4j output to the staff panel. */
public final class ProxyConsoleHook extends AbstractAppender {

    private final StaffBridgeVelocity plugin;

    private ProxyConsoleHook(@NotNull StaffBridgeVelocity plugin) {
        super("StaffBridgeVelocityConsole", null, PatternLayout.createDefaultLayout(), true, Property.EMPTY_ARRAY);
        this.plugin = plugin;
    }

    public static void install(@NotNull StaffBridgeVelocity plugin) {
        ProxyConsoleHook appender = new ProxyConsoleHook(plugin);
        appender.start();
        LoggerContext ctx = (LoggerContext) LogManager.getContext(false);
        Configuration config = ctx.getConfiguration();
        config.getRootLogger().addAppender(appender, Level.INFO, null);
        ctx.updateLoggers();
        plugin.log().info("[StaffBridge] Proxy console log hook installed.");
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
        plugin.forwardConsoleLine(event.getLevel().name(), msg, event.getTimeMillis());
    }
}
