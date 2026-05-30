package net.staffbridge.velocity.command;

import com.velocitypowered.api.command.CommandSource;
import com.velocitypowered.api.command.SimpleCommand;
import com.velocitypowered.api.proxy.Player;
import net.kyori.adventure.text.Component;
import net.staffbridge.velocity.StaffBridgeVelocity;
import net.staffbridge.velocity.punish.DurationParser;
import org.jetbrains.annotations.NotNull;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;

public final class StaffBridgeCommand implements SimpleCommand {

    private final StaffBridgeVelocity plugin;

    public StaffBridgeCommand(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
    }

    @Override
    public void execute(@NotNull Invocation invocation) {
        CommandSource source = invocation.source();
        String[] args = invocation.arguments();
        if (args.length == 0) {
            sendHelp(source);
            return;
        }
        String sub = args[0].toLowerCase(Locale.ROOT);
        if (sub.equals("reload")) {
            plugin.loadConfig();
            plugin.connectBridge();
            source.sendMessage(Component.text("StaffBridge reloaded."));
            return;
        }
        if (sub.equals("status")) {
            source.sendMessage(Component.text("Panel connection: " + (plugin.isConnected() ? "online" : "offline")));
            return;
        }

        String staff = source instanceof Player p ? p.getUsername() : "console";
        String[] rest = Arrays.copyOfRange(args, 1, args.length);
        try {
            switch (sub) {
                case "ban" -> runBan(source, rest, staff, false);
                case "tempban" -> runBan(source, rest, staff, true);
                case "unban" -> runSimple(source, rest, staff, "unban");
                case "mute" -> runTimed(source, rest, staff, "mute");
                case "unmute" -> runSimple(source, rest, staff, "unmute");
                case "kick" -> runSimple(source, rest, staff, "kick");
                case "warn" -> runSimple(source, rest, staff, "warn");
                case "ipban" -> runIpBan(source, rest, staff);
                case "ipunban" -> runIpUnban(source, rest, staff);
                default -> sendHelp(source);
            }
        } catch (Exception ex) {
            source.sendMessage(Component.text("Error: " + ex.getMessage()));
        }
    }

    private void runBan(@NotNull CommandSource source, @NotNull String[] args, @NotNull String staff, boolean temp) {
        if (args.length < 1) {
            throw new IllegalArgumentException("Usage: /staffbridge " + (temp ? "tempban" : "ban") + " <player> [duration] [reason]");
        }
        String player = args[0];
        Long expiresAt = null;
        int reasonStart = 1;
        if (temp) {
            if (args.length < 2) {
                throw new IllegalArgumentException("Duration required (e.g. 30m, 2h)");
            }
            expiresAt = DurationParser.parseExpiresAt(args[1]);
            if (expiresAt == null) {
                throw new IllegalArgumentException("Invalid duration");
            }
            reasonStart = 2;
        }
        String reason = joinReason(args, reasonStart);
        var result = plugin.punishmentService().execute(temp ? "tempban" : "ban", player, reason, staff, expiresAt, null);
        source.sendMessage(Component.text(result.get("message").getAsString()));
    }

    private void runTimed(@NotNull CommandSource source, @NotNull String[] args, @NotNull String staff, @NotNull String type) {
        if (args.length < 2) {
            throw new IllegalArgumentException("Usage: /staffbridge mute <player> <duration> [reason]");
        }
        Long expiresAt = DurationParser.parseExpiresAt(args[1]);
        if (expiresAt == null) {
            throw new IllegalArgumentException("Invalid duration");
        }
        String reason = joinReason(args, 2);
        var result = plugin.punishmentService().execute(type, args[0], reason, staff, expiresAt, null);
        source.sendMessage(Component.text(result.get("message").getAsString()));
    }

    private void runSimple(@NotNull CommandSource source, @NotNull String[] args, @NotNull String staff, @NotNull String type) {
        if (args.length < 1) {
            throw new IllegalArgumentException("Player name required");
        }
        String reason = joinReason(args, 1);
        var result = plugin.punishmentService().execute(type, args[0], reason, staff, null, null);
        source.sendMessage(Component.text(result.get("message").getAsString()));
    }

    private void runIpBan(@NotNull CommandSource source, @NotNull String[] args, @NotNull String staff) {
        if (args.length < 1) {
            throw new IllegalArgumentException("Usage: /staffbridge ipban <player|ip> [duration] [reason]");
        }
        String target = args[0];
        String ip;
        String playerName = "";
        if (target.contains(".")) {
            ip = target;
        } else {
            playerName = target;
            Player online = plugin.proxy().getPlayer(target).orElseThrow(() ->
                    new IllegalStateException("Player must be online (or use an IP)"));
            if (online.getRemoteAddress() == null) {
                throw new IllegalStateException("Could not resolve player IP");
            }
            ip = online.getRemoteAddress().getAddress().getHostAddress();
        }
        Long expiresAt = null;
        int reasonStart = 1;
        if (args.length >= 2 && DurationParser.parseExpiresAt(args[1]) != null) {
            expiresAt = DurationParser.parseExpiresAt(args[1]);
            reasonStart = 2;
        }
        String reason = joinReason(args, reasonStart);
        var result = plugin.punishmentService().execute("ipban", playerName, reason, staff, expiresAt, ip);
        source.sendMessage(Component.text(result.get("message").getAsString()));
    }

    private void runIpUnban(@NotNull CommandSource source, @NotNull String[] args, @NotNull String staff) {
        if (args.length < 1) {
            throw new IllegalArgumentException("Usage: /staffbridge ipunban <ip>");
        }
        var result = plugin.punishmentService().execute("ipunban", "", "IP unban", staff, null, args[0]);
        source.sendMessage(Component.text(result.get("message").getAsString()));
    }

    @NotNull
    private static String joinReason(@NotNull String[] args, int from) {
        if (from >= args.length) {
            return "Staff action";
        }
        return String.join(" ", Arrays.copyOfRange(args, from, args.length));
    }

    private void sendHelp(@NotNull CommandSource source) {
        source.sendMessage(Component.text("StaffBridge: reload | status"));
        source.sendMessage(Component.text("Punishments (staffbridge.punish.* — default denied):"));
        source.sendMessage(Component.text("  ban, tempban, unban, mute, unmute, kick, warn, ipban, ipunban"));
        source.sendMessage(Component.text("Example: /staffbridge tempban Steve 1h griefing"));
    }

    @Override
    public boolean hasPermission(@NotNull Invocation invocation) {
        String[] args = invocation.arguments();
        if (args.length == 0) {
            return invocation.source().hasPermission("staffbridge.admin")
                    || invocation.source().hasPermission("staffbridge.punish.ban");
        }
        String sub = args[0].toLowerCase(Locale.ROOT);
        if (sub.equals("reload") || sub.equals("status")) {
            return invocation.source().hasPermission("staffbridge.admin");
        }
        String perm = punishPermission(sub);
        return perm != null && invocation.source().hasPermission(perm);
    }

    @Override
    public List<String> suggest(@NotNull Invocation invocation) {
        String[] args = invocation.arguments();
        if (args.length == 0) {
            return List.of("reload", "status", "ban", "tempban", "mute", "kick", "warn", "unban", "unmute", "ipban", "ipunban");
        }
        if (args.length == 1) {
            String p = args[0].toLowerCase(Locale.ROOT);
            return List.of("reload", "status", "ban", "tempban", "mute", "kick", "warn", "unban", "unmute", "ipban", "ipunban")
                    .stream().filter(s -> s.startsWith(p)).collect(Collectors.toList());
        }
        if (args.length == 2) {
            String sub = args[0].toLowerCase(Locale.ROOT);
            if (sub.equals("tempban") || sub.equals("mute") || sub.equals("ipban")) {
                return List.of("15m", "30m", "1h", "6h", "1d");
            }
            if (!sub.equals("ipunban") && !sub.equals("unban") && !sub.equals("unmute")) {
                String partial = args[1].toLowerCase(Locale.ROOT);
                return plugin.proxy().getAllPlayers().stream()
                        .map(Player::getUsername)
                        .filter(n -> n.toLowerCase(Locale.ROOT).startsWith(partial))
                        .collect(Collectors.toList());
            }
        }
        return List.of();
    }

    @org.jetbrains.annotations.Nullable
    private static String punishPermission(@NotNull String sub) {
        return switch (sub) {
            case "ban" -> "staffbridge.punish.ban";
            case "tempban" -> "staffbridge.punish.tempban";
            case "unban" -> "staffbridge.punish.unban";
            case "mute" -> "staffbridge.punish.mute";
            case "unmute" -> "staffbridge.punish.unmute";
            case "kick" -> "staffbridge.punish.kick";
            case "warn" -> "staffbridge.punish.warn";
            case "ipban" -> "staffbridge.punish.ipban";
            case "ipunban" -> "staffbridge.punish.ipunban";
            default -> null;
        };
    }
}
