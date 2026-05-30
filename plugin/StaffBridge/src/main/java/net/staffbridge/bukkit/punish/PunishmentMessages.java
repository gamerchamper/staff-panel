package net.staffbridge.bukkit.punish;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer;
import org.bukkit.command.CommandSender;
import org.bukkit.configuration.file.FileConfiguration;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/** Formatted staff feedback and player-facing punishment screens. */
public final class PunishmentMessages {

    private static final LegacyComponentSerializer LEGACY = LegacyComponentSerializer.legacySection();
    private static final String BAR = "§8§m                              §r";
    private static final DateTimeFormatter EXPIRY_FMT =
            DateTimeFormatter.ofPattern("MMM d, yyyy 'at' h:mm a").withZone(ZoneId.systemDefault());

    private PunishmentMessages() {
    }

    public record Settings(
            @NotNull String networkName,
            @NotNull String discordInvite,
            @NotNull String appealMessage,
            @NotNull String scopeLabel,
            boolean networkScope
    ) {
        @NotNull
        public static Settings from(@NotNull FileConfiguration cfg) {
            String network = firstNonBlank(
                    cfg.getString("messages.network-name"),
                    cfg.getString("network-name"),
                    cfg.getString("server-name"),
                    "this server"
            );
            String invite = firstNonBlank(
                    cfg.getString("messages.discord-invite"),
                    cfg.getString("discord-invite"),
                    ""
            ).trim();
            String appeal = firstNonBlank(
                    cfg.getString("messages.appeal-message"),
                    cfg.getString("appeal-message"),
                    "Think this was a mistake? Join our Discord and open a support ticket to appeal."
            );
            String scope = firstNonBlank(
                    cfg.getString("messages.scope-label"),
                    cfg.getString("scope-label"),
                    "this server"
            );
            return new Settings(network, invite, appeal, scope, false);
        }

        public boolean hasAppealSection() {
            return !appealMessage.isBlank() || !discordInvite.isBlank();
        }
    }

    @NotNull
    public static Component banScreen(@NotNull Settings settings, @NotNull PunishmentRecord rec) {
        return LEGACY.deserialize(buildBanText(settings, rec));
    }

    @NotNull
    public static Component kickScreen(@NotNull Settings settings, @NotNull String reason) {
        return LEGACY.deserialize(buildKickText(settings, reason));
    }

    @NotNull
    public static Component warnScreen(@NotNull Settings settings, @NotNull String reason) {
        return LEGACY.deserialize(buildWarnText(settings, reason));
    }

    @NotNull
    public static Component muteNotice(@NotNull Settings settings) {
        return LEGACY.deserialize(buildMuteText(settings));
    }

    public static void sendStaffSuccess(
            @NotNull CommandSender sender,
            @NotNull Settings settings,
            @NotNull String type,
            @NotNull String target,
            @NotNull String reason,
            @Nullable Long expiresAt
    ) {
        for (String line : staffSuccessLines(settings, type, target, reason, expiresAt)) {
            sender.sendMessage(line);
        }
    }

    /** In-game alert lines broadcast to online staff with {@code staffbridge.notify}. */
    @NotNull
    public static List<String> staffAlertLines(
            @NotNull Settings settings,
            @NotNull String type,
            @NotNull String target,
            @NotNull String reason,
            @NotNull String staffUsername,
            @Nullable Long expiresAt,
            @NotNull String source
    ) {
        String action = typeLabel(type);
        String accent = accentForType(type);
        List<String> lines = new ArrayList<>();
        lines.add("§8§m────── §" + accent + "§lStaff alert §8§m──────§r");
        lines.add(" §7Action  §f" + action);
        lines.add(" §7Target  §f" + sanitize(target));
        lines.add(" §7Staff   §f" + sanitize(staffUsername));
        lines.add(" §7Via     §f" + sourceLabel(source));
        lines.add(" §7Duration §f" + durationLabel(expiresAt, type));
        lines.add(" §7Reason  §f" + sanitize(reason));
        lines.add(BAR);
        return lines;
    }

    @NotNull
    public static String sourceLabel(@NotNull String source) {
        return switch (source.toLowerCase(Locale.ROOT)) {
            case "panel" -> "Staff Panel";
            case "ingame" -> "In-game";
            case "discord" -> "Discord";
            default -> sanitize(source);
        };
    }

    public static final String STAFF_NOTIFY_PERMISSION = "staffbridge.notify";

    @NotNull
    public static List<String> staffSuccessLines(
            @NotNull Settings settings,
            @NotNull String type,
            @NotNull String target,
            @NotNull String reason,
            @Nullable Long expiresAt
    ) {
        String action = typeLabel(type);
        String accent = accentForType(type);
        List<String> lines = new ArrayList<>();
        lines.add("§8§m────────── §" + accent + "§l✔ " + action + " issued §8§m──────────§r");
        lines.add(" §7Target  §f" + sanitize(target));
        lines.add(" §7Reason  §f" + sanitize(reason));
        lines.add(" §7Duration §f" + durationLabel(expiresAt, type));
        if (settings.hasAppealSection() && isRemoval(type)) {
            lines.add(" §7Note    §8Players can appeal via Discord if configured.");
        }
        lines.add(BAR);
        return lines;
    }

    /**
     * Short kick message for proxy/server-connect denies (Velocity shows this instead of "unable to connect").
     */
    @NotNull
    public static String proxyDisconnectBanLegacy(@NotNull Settings settings, @NotNull PunishmentRecord rec) {
        String type = rec.type() == null ? "ban" : rec.type().toLowerCase(Locale.ROOT);
        String label = "ipban".equals(type) ? "IP banned" : "Banned";
        return "§c§l" + label + " from " + settings.networkName()
                + "\n§7Reason: §f" + sanitize(rec.reason())
                + "\n§7Duration: " + durationColored(rec.expiresAt(), type);
    }

    @NotNull
    public static Component proxyDisconnectBan(@NotNull Settings settings, @NotNull PunishmentRecord rec) {
        return LEGACY.deserialize(proxyDisconnectBanLegacy(settings, rec));
    }

    @NotNull
    public static String buildBanText(@NotNull Settings settings, @NotNull PunishmentRecord rec) {
        String type = rec.type() == null ? "ban" : rec.type().toLowerCase(Locale.ROOT);
        String title = "ipban".equals(type)
                ? "§4§lIP SUSPENSION"
                : settings.networkScope()
                ? "§4§lNETWORK BAN"
                : "§4§lSERVER BAN";
        StringBuilder sb = new StringBuilder();
        sb.append("§c§l✕ ").append(title).append("\n\n");
        sb.append(BAR).append("\n\n");
        sb.append("§7You cannot join §f").append(settings.networkName()).append("§7 right now.\n\n");
        sb.append("§c§lReason\n§f").append(sanitize(rec.reason())).append("\n\n");
        sb.append("§c§lDuration\n").append(durationColored(rec.expiresAt(), type)).append("\n\n");
        appendAppealSection(sb, settings);
        return sb.toString();
    }

    @NotNull
    public static String buildKickText(@NotNull Settings settings, @NotNull String reason) {
        StringBuilder sb = new StringBuilder();
        sb.append("§6§l⚠ §e§lKICKED\n\n");
        sb.append(BAR).append("\n\n");
        sb.append("§7You were removed from §f").append(settings.networkName()).append("§7.\n\n");
        sb.append("§6§lReason\n§f").append(sanitize(reason)).append("\n\n");
        appendAppealSection(sb, settings);
        return sb.toString();
    }

    @NotNull
    private static String buildWarnText(@NotNull Settings settings, @NotNull String reason) {
        StringBuilder sb = new StringBuilder();
        sb.append("§e§l⚠ WARNING\n");
        sb.append(BAR).append("\n");
        sb.append("§7Staff on §f").append(settings.networkName()).append("§7 has warned you.\n\n");
        sb.append("§e§lReason\n§f").append(sanitize(reason)).append("\n\n");
        sb.append("§7Repeated violations may lead to a mute or ban.");
        if (settings.hasAppealSection()) {
            sb.append("\n\n§8Questions? See §9Discord §8in the server list.");
        }
        return sb.toString();
    }

    @NotNull
    private static String buildMuteText(@NotNull Settings settings) {
        StringBuilder sb = new StringBuilder();
        sb.append("§c§l🔇 §cYou are muted\n");
        sb.append(BAR).append("\n");
        sb.append("§7You cannot chat on §f").append(settings.networkName()).append("§7 while muted.");
        if (settings.hasAppealSection()) {
            sb.append("\n\n§7Appeal via §9Discord§7 if you believe this is an error.");
            if (!settings.discordInvite.isBlank()) {
                sb.append("\n§9").append(settings.discordInvite());
            }
        }
        return sb.toString();
    }

    private static void appendAppealSection(@NotNull StringBuilder sb, @NotNull Settings settings) {
        if (!settings.hasAppealSection()) {
            sb.append(BAR);
            return;
        }
        sb.append(BAR).append("\n\n");
        sb.append("§b§lAppeal\n");
        if (!settings.appealMessage().isBlank()) {
            sb.append("§7").append(settings.appealMessage()).append("\n");
        }
        if (!settings.discordInvite().isBlank()) {
            sb.append("\n§9§n").append(settings.discordInvite()).append("§r");
        }
        sb.append("\n\n").append(BAR);
    }

    @NotNull
    private static String durationColored(@Nullable Long expiresAt, @NotNull String type) {
        if ("kick".equals(type) || "warn".equals(type)) {
            return "§7Immediate";
        }
        if (expiresAt == null) {
            return "§cPermanent";
        }
        return "§eUntil " + EXPIRY_FMT.format(Instant.ofEpochMilli(expiresAt));
    }

    @NotNull
    private static String durationLabel(@Nullable Long expiresAt, @NotNull String type) {
        if (isRemoval(type)) {
            return "§aLifted immediately";
        }
        if ("kick".equals(type) || "warn".equals(type)) {
            return "§7One-time";
        }
        if (expiresAt == null) {
            return "§cPermanent";
        }
        return "§eUntil " + EXPIRY_FMT.format(Instant.ofEpochMilli(expiresAt));
    }

    @NotNull
    private static String typeLabel(@NotNull String type) {
        return switch (type.toLowerCase(Locale.ROOT)) {
            case "tempban" -> "Temp ban";
            case "ipban" -> "IP ban";
            case "ipunban" -> "IP unban";
            case "unban" -> "Unban";
            case "unmute" -> "Unmute";
            default -> type.substring(0, 1).toUpperCase(Locale.ROOT) + type.substring(1).toLowerCase(Locale.ROOT);
        };
    }

    @NotNull
    private static String accentForType(@NotNull String type) {
        return switch (type.toLowerCase(Locale.ROOT)) {
            case "warn" -> "e";
            case "kick" -> "6";
            case "mute", "ban", "tempban", "ipban" -> "c";
            case "unmute", "unban", "ipunban" -> "a";
            default -> "a";
        };
    }

    private static boolean isRemoval(@NotNull String type) {
        return switch (type.toLowerCase(Locale.ROOT)) {
            case "unmute", "unban", "ipunban" -> true;
            default -> false;
        };
    }

    @NotNull
    private static String sanitize(@Nullable String raw) {
        if (raw == null || raw.isBlank()) {
            return "No reason provided";
        }
        return raw.replace('\n', ' ').replace('\r', ' ').trim();
    }

    @NotNull
    private static String firstNonBlank(@Nullable String... values) {
        for (String v : values) {
            if (v != null && !v.isBlank()) {
                return v.trim();
            }
        }
        return "";
    }
}
