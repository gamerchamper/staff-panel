package net.staffbridge.bukkit.command;

import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.punish.DurationParser;
import net.staffbridge.bukkit.punish.PunishmentMessages;
import net.staffbridge.bukkit.punish.PunishmentService;
import org.bukkit.Bukkit;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.command.TabCompleter;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collection;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.stream.Collectors;
import org.bukkit.util.StringUtil;

public final class PunishCommands implements CommandExecutor, TabCompleter {

    private static final List<String> DURATION_SUGGESTIONS = List.of(
            "5m", "15m", "30m", "45m", "1h", "2h", "6h", "12h", "1d", "3d", "7d", "14d", "30d", "1w"
    );

    private static final List<String> REASON_SUGGESTIONS = List.of(
            "Hacking",
            "X-ray",
            "Griefing",
            "Spam",
            "Advertising",
            "Harassment",
            "Inappropriate language",
            "Exploiting",
            "Ban evasion",
            "Alt account",
            "Staff disrespect",
            "No reason provided"
    );

    private final StaffBridgePlugin plugin;
    private final PunishmentService punishmentService;

    public PunishCommands(@NotNull StaffBridgePlugin plugin, @NotNull PunishmentService punishmentService) {
        this.plugin = plugin;
        this.punishmentService = punishmentService;
    }

    @Override
    public boolean onCommand(
            @NotNull CommandSender sender,
            @NotNull Command command,
            @NotNull String label,
            @NotNull String[] args
    ) {
        String perm = command.getPermission();
        if (perm != null && !sender.hasPermission(perm)) {
            sender.sendMessage("§cYou do not have permission.");
            return true;
        }
        if (args.length < 1) {
            sender.sendMessage("§c" + usage(command.getName()));
            return true;
        }

        String cmd = command.getName().toLowerCase(Locale.ROOT);
        String staff = sender.getName();
        String staffUuid = sender instanceof Player p ? p.getUniqueId().toString() : null;
        try {
            switch (cmd) {
                case "sbban" -> handleBan(sender, args, staff, staffUuid, false);
                case "sbtempban" -> handleBan(sender, args, staff, staffUuid, true);
                case "sbunban" -> handleSimple(sender, args, staff, staffUuid, "unban", false);
                case "sbmute" -> handleTimed(sender, args, staff, staffUuid, "mute", true);
                case "sbunmute" -> handleSimple(sender, args, staff, staffUuid, "unmute", false);
                case "sbkick" -> handleSimple(sender, args, staff, staffUuid, "kick", false);
                case "sbwarn" -> handleSimple(sender, args, staff, staffUuid, "warn", false);
                case "sbipban" -> handleIpBan(sender, args, staff, staffUuid);
                case "sbipunban" -> handleIpUnban(sender, args, staff, staffUuid);
                default -> sender.sendMessage("§cUnknown command.");
            }
        } catch (Exception ex) {
            sender.sendMessage("§c" + ex.getMessage());
        }
        return true;
    }

    private void handleBan(@NotNull CommandSender sender, @NotNull String[] args, @NotNull String staff, @Nullable String staffUuid, boolean temp) {
        String player = args[0];
        Long expiresAt = null;
        int reasonStart = 1;
        if (temp) {
            if (args.length < 2) {
                throw new IllegalArgumentException("Usage: /sbtempban <player> <duration> [reason]  (e.g. 30m, 2h, 1d)");
            }
            expiresAt = DurationParser.parseExpiresAt(args[1]);
            if (expiresAt == null) {
                throw new IllegalArgumentException("Invalid duration. Use 30m, 2h, 1d, etc.");
            }
            reasonStart = 2;
        }
        String reason = joinReason(args, reasonStart);
        var result = punishmentService.execute(temp ? "tempban" : "ban", player, reason, staff, expiresAt, null, "ingame", staffUuid);
        PunishmentMessages.sendStaffSuccess(sender, plugin.punishmentMessageSettings(), temp ? "tempban" : "ban", player, reason, expiresAt);
    }

    private void handleTimed(
            @NotNull CommandSender sender,
            @NotNull String[] args,
            @NotNull String staff,
            @Nullable String staffUuid,
            @NotNull String type,
            boolean durationRequired
    ) {
        String player = args[0];
        Long expiresAt = null;
        int reasonStart = 1;
        if (durationRequired) {
            if (args.length < 2) {
                throw new IllegalArgumentException("Usage: /sbmute <player> <duration> [reason]");
            }
            expiresAt = DurationParser.parseExpiresAt(args[1]);
            if (expiresAt == null) {
                throw new IllegalArgumentException("Invalid duration. Use 30m, 2h, 1d, etc.");
            }
            reasonStart = 2;
        }
        String reason = joinReason(args, reasonStart);
        var result = punishmentService.execute(type, player, reason, staff, expiresAt, null, "ingame", staffUuid);
        PunishmentMessages.sendStaffSuccess(sender, plugin.punishmentMessageSettings(), type, player, reason, expiresAt);
    }

    private void handleSimple(
            @NotNull CommandSender sender,
            @NotNull String[] args,
            @NotNull String staff,
            @Nullable String staffUuid,
            @NotNull String type,
            boolean ignored
    ) {
        String player = args[0];
        String reason = joinReason(args, 1);
        var result = punishmentService.execute(type, player, reason, staff, null, null, "ingame", staffUuid);
        PunishmentMessages.sendStaffSuccess(sender, plugin.punishmentMessageSettings(), type, player, reason, null);
    }

    private void handleIpBan(@NotNull CommandSender sender, @NotNull String[] args, @NotNull String staff, @Nullable String staffUuid) {
        String target = args[0];
        String ip;
        String playerName = "";
        if (target.contains(".")) {
            ip = target;
        } else {
            playerName = target;
            Player online = Bukkit.getPlayerExact(target);
            if (online == null || online.getAddress() == null) {
                throw new IllegalArgumentException("Player must be online to IP-ban by name (or use an IP address)");
            }
            ip = online.getAddress().getAddress().getHostAddress();
        }
        Long expiresAt = null;
        int reasonStart = 1;
        if (args.length >= 2 && DurationParser.parseExpiresAt(args[1]) != null) {
            expiresAt = DurationParser.parseExpiresAt(args[1]);
            reasonStart = 2;
        }
        String reason = joinReason(args, reasonStart);
        var result = punishmentService.execute("ipban", playerName, reason, staff, expiresAt, ip, "ingame", staffUuid);
        String displayTarget = playerName.isBlank() ? ip : playerName;
        PunishmentMessages.sendStaffSuccess(sender, plugin.punishmentMessageSettings(), "ipban", displayTarget, reason, expiresAt);
    }

    private void handleIpUnban(@NotNull CommandSender sender, @NotNull String[] args, @NotNull String staff, @Nullable String staffUuid) {
        String ip = args[0];
        var result = punishmentService.execute("ipunban", "", "IP unban", staff, null, ip, "ingame", staffUuid);
        PunishmentMessages.sendStaffSuccess(sender, plugin.punishmentMessageSettings(), "ipunban", ip, "IP unban", null);
    }

    @NotNull
    private static String joinReason(@NotNull String[] args, int from) {
        if (from >= args.length) {
            return "Staff action";
        }
        return String.join(" ", Arrays.copyOfRange(args, from, args.length));
    }

    @NotNull
    private static String usage(@NotNull String name) {
        return switch (name.toLowerCase(Locale.ROOT)) {
            case "sbban" -> "/sbban <player> [reason]";
            case "sbtempban" -> "/sbtempban <player> <duration> [reason]";
            case "sbunban" -> "/sbunban <player>";
            case "sbmute" -> "/sbmute <player> <duration> [reason]";
            case "sbunmute" -> "/sbunmute <player>";
            case "sbkick" -> "/sbkick <player> [reason]";
            case "sbwarn" -> "/sbwarn <player> [reason]";
            case "sbipban" -> "/sbipban <player|ip> [duration] [reason]";
            case "sbipunban" -> "/sbipunban <ip>";
            default -> "/" + name;
        };
    }

    @Override
    public @Nullable List<String> onTabComplete(
            @NotNull CommandSender sender,
            @NotNull Command command,
            @NotNull String alias,
            @NotNull String[] args
    ) {
        String perm = command.getPermission();
        if (perm != null && !sender.hasPermission(perm)) {
            return Collections.emptyList();
        }

        String cmd = command.getName().toLowerCase(Locale.ROOT);
        String partial = args.length > 0 ? args[args.length - 1] : "";
        int argIndex = args.length - 1;

        return switch (cmd) {
            case "sbban", "sbwarn", "sbkick" -> completePlayerThenReason(argIndex, partial);
            case "sbunban" -> completeSingleArg(argIndex, partial, plugin.punishments().activeBanPlayerNames());
            case "sbunmute" -> completeSingleArg(argIndex, partial, plugin.punishments().activeMutedPlayerNames());
            case "sbtempban", "sbmute" -> completePlayerDurationReason(argIndex, partial);
            case "sbipban" -> completeIpBanArgs(argIndex, partial, args);
            case "sbipunban" -> completeSingleArg(argIndex, partial, plugin.punishments().activeIpBanAddresses());
            default -> Collections.emptyList();
        };
    }

    private List<String> completePlayerThenReason(int argIndex, @NotNull String partial) {
        if (argIndex == 0) {
            return matchPartial(partial, onlinePlayerNames());
        }
        if (argIndex >= 1) {
            return matchPartial(partial, REASON_SUGGESTIONS);
        }
        return Collections.emptyList();
    }

    private List<String> completePlayerDurationReason(int argIndex, @NotNull String partial) {
        if (argIndex == 0) {
            return matchPartial(partial, onlinePlayerNames());
        }
        if (argIndex == 1) {
            return matchPartial(partial, DURATION_SUGGESTIONS);
        }
        if (argIndex >= 2) {
            return matchPartial(partial, REASON_SUGGESTIONS);
        }
        return Collections.emptyList();
    }

    private List<String> completeIpBanArgs(int argIndex, @NotNull String partial, @NotNull String[] args) {
        if (argIndex == 0) {
            if (partial.contains(".")) {
                return Collections.emptyList();
            }
            return matchPartial(partial, onlinePlayerNames());
        }
        if (argIndex == 1) {
            List<String> options = new ArrayList<>(DURATION_SUGGESTIONS);
            options.addAll(REASON_SUGGESTIONS);
            return matchPartial(partial, options);
        }
        if (argIndex >= 2) {
            return matchPartial(partial, REASON_SUGGESTIONS);
        }
        return Collections.emptyList();
    }

    private static List<String> completeSingleArg(int argIndex, @NotNull String partial, @NotNull List<String> options) {
        if (argIndex == 0) {
            return matchPartial(partial, options);
        }
        return Collections.emptyList();
    }

    @NotNull
    private static List<String> onlinePlayerNames() {
        return Bukkit.getOnlinePlayers().stream()
                .map(Player::getName)
                .sorted(String.CASE_INSENSITIVE_ORDER)
                .collect(Collectors.toList());
    }

    @NotNull
    private static List<String> matchPartial(@NotNull String partial, @NotNull Collection<String> options) {
        List<String> out = new ArrayList<>();
        StringUtil.copyPartialMatches(partial, options, out);
        return out;
    }
}
