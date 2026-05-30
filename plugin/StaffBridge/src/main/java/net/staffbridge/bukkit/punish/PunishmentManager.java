package net.staffbridge.bukkit.punish;

import net.kyori.adventure.text.Component;
import org.bukkit.Bukkit;
import org.bukkit.OfflinePlayer;
import org.bukkit.entity.Player;
import org.bukkit.plugin.java.JavaPlugin;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.io.File;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

public final class PunishmentManager {

    private final JavaPlugin plugin;
    private final File file;
    private final Map<UUID, PunishmentRecord> byId = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> mutesByName = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> mutesByUuid = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> bansByName = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> bansByUuid = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> ipBans = new ConcurrentHashMap<>();

    public PunishmentManager(@NotNull JavaPlugin plugin) {
        this.plugin = plugin;
        this.file = new File(plugin.getDataFolder(), "punishments.yml");
    }

    public void load() {
        byId.clear();
        mutesByName.clear();
        mutesByUuid.clear();
        bansByName.clear();
        bansByUuid.clear();
        ipBans.clear();
        if (!file.exists()) {
            return;
        }
        var cfg = org.bukkit.configuration.file.YamlConfiguration.loadConfiguration(file);
        if (!cfg.isConfigurationSection("entries")) {
            return;
        }
        for (String key : cfg.getConfigurationSection("entries").getKeys(false)) {
            try {
                UUID id = UUID.fromString(key);
                if (!cfg.getBoolean("entries." + key + ".active", false)) {
                    continue;
                }
                PunishmentRecord rec = new PunishmentRecord(
                        id,
                        parseUuid(cfg.getString("entries." + key + ".player-uuid")),
                        cfg.getString("entries." + key + ".player-name", ""),
                        cfg.getString("entries." + key + ".ip"),
                        cfg.getString("entries." + key + ".type", ""),
                        cfg.getString("entries." + key + ".reason", ""),
                        cfg.getString("entries." + key + ".staff", ""),
                        cfg.contains("entries." + key + ".expires") && !cfg.getBoolean("entries." + key + ".permanent", true)
                                ? cfg.getLong("entries." + key + ".expires") : null,
                        true,
                        cfg.getLong("entries." + key + ".created", System.currentTimeMillis()),
                        cfg.getString("entries." + key + ".ban-kick-text")
                );
                if (rec.playerName().isEmpty() && (rec.ip() == null || rec.ip().isBlank())) {
                    continue;
                }
                byId.put(id, rec);
                index(rec);
            } catch (IllegalArgumentException ignored) {
            }
        }
    }

    public void save() throws IOException {
        var cfg = new org.bukkit.configuration.file.YamlConfiguration();
        for (PunishmentRecord rec : byId.values()) {
            if (!rec.active()) {
                continue;
            }
            String path = "entries." + rec.id();
            cfg.set(path + ".type", rec.type());
            cfg.set(path + ".player-name", rec.playerName());
            cfg.set(path + ".player-uuid", rec.playerUuid() != null ? rec.playerUuid().toString() : null);
            cfg.set(path + ".ip", rec.ip());
            cfg.set(path + ".reason", rec.reason());
            cfg.set(path + ".staff", rec.staffUsername());
            cfg.set(path + ".active", true);
            cfg.set(path + ".created", rec.createdAt());
            if (rec.expiresAt() != null) {
                cfg.set(path + ".expires", rec.expiresAt());
                cfg.set(path + ".permanent", false);
            } else {
                cfg.set(path + ".permanent", true);
            }
            if (rec.banKickText() != null && !rec.banKickText().isBlank()) {
                cfg.set(path + ".ban-kick-text", rec.banKickText());
            }
        }
        if (!plugin.getDataFolder().exists()) {
            plugin.getDataFolder().mkdirs();
        }
        cfg.save(file);
    }

    private void index(@NotNull PunishmentRecord rec) {
        String nameKey = rec.playerName().toLowerCase(Locale.ROOT);
        if ("mute".equals(rec.type())) {
            if (!nameKey.isEmpty()) {
                mutesByName.computeIfAbsent(nameKey, k -> new ArrayList<>()).add(rec.id());
            }
            if (rec.playerUuid() != null) {
                mutesByUuid.computeIfAbsent(rec.playerUuid().toString(), k -> new ArrayList<>()).add(rec.id());
            }
        }
        if (isBanType(rec.type())) {
            if (!nameKey.isEmpty()) {
                bansByName.computeIfAbsent(nameKey, k -> new ArrayList<>()).add(rec.id());
            }
            if (rec.playerUuid() != null) {
                bansByUuid.computeIfAbsent(rec.playerUuid().toString(), k -> new ArrayList<>()).add(rec.id());
            }
        }
        if ("ipban".equals(rec.type()) && rec.ip() != null && !rec.ip().isBlank()) {
            ipBans.computeIfAbsent(rec.ip().toLowerCase(Locale.ROOT), k -> new ArrayList<>()).add(rec.id());
        }
    }

    private static boolean isBanType(@NotNull String type) {
        return "ban".equals(type) || "tempban".equals(type);
    }

    public boolean isMuted(@NotNull String playerName, @Nullable UUID uuid) {
        if (activeOfType(playerName, uuid, "mute", mutesByName, mutesByUuid)) {
            return true;
        }
        return false;
    }

    public boolean isMuted(@NotNull String playerName) {
        return isMuted(playerName, null);
    }

    public boolean isBanned(@NotNull String playerName, @Nullable UUID uuid) {
        return activeOfType(playerName, uuid, "ban", bansByName, bansByUuid)
                || activeOfType(playerName, uuid, "tempban", bansByName, bansByUuid);
    }

    public boolean isIpBanned(@Nullable String ip) {
        if (ip == null || ip.isBlank()) {
            return false;
        }
        List<UUID> ids = ipBans.get(ip.toLowerCase(Locale.ROOT));
        if (ids == null) {
            return false;
        }
        return anyActive(ids, "ipban");
    }

    @NotNull
    public Optional<PunishmentRecord> findBan(@NotNull String playerName, @Nullable UUID uuid, @Nullable String ip) {
        Optional<PunishmentRecord> byName = findActiveRecord(playerName, uuid, bansByName, bansByUuid, "ban");
        if (byName.isPresent()) {
            return byName;
        }
        Optional<PunishmentRecord> byTemp = findActiveRecord(playerName, uuid, bansByName, bansByUuid, "tempban");
        if (byTemp.isPresent()) {
            return byTemp;
        }
        if (ip != null && !ip.isBlank()) {
            List<UUID> ids = ipBans.get(ip.toLowerCase(Locale.ROOT));
            if (ids != null) {
                for (UUID id : ids) {
                    PunishmentRecord rec = getActive(id, "ipban");
                    if (rec != null) {
                        return Optional.of(rec);
                    }
                }
            }
        }
        return Optional.empty();
    }

    @NotNull
    public String banKickLegacy(@NotNull PunishmentRecord rec) {
        if (rec.banKickText() != null && !rec.banKickText().isBlank()) {
            return rec.banKickText();
        }
        return PunishmentMessages.buildBanText(
                ((net.staffbridge.bukkit.StaffBridgePlugin) plugin).punishmentMessageSettings(),
                rec
        );
    }

    @NotNull
    public Component banKickMessage(@NotNull PunishmentRecord rec) {
        return net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer.legacySection()
                .deserialize(banKickLegacy(rec));
    }

    /** Compact message that survives Velocity server-connect kicks. */
    @NotNull
    public Component proxyDisconnectBan(@NotNull PunishmentRecord rec) {
        return PunishmentMessages.proxyDisconnectBan(
                ((net.staffbridge.bukkit.StaffBridgePlugin) plugin).punishmentMessageSettings(),
                rec
        );
    }

    @NotNull
    public PunishmentRecord apply(@NotNull String type, @NotNull String playerName, @NotNull String reason,
                                  @NotNull String staff, @Nullable Long expiresAt, @Nullable String ip) {
        return apply(type, playerName, reason, staff, expiresAt, ip, null);
    }

    @NotNull
    public PunishmentRecord apply(@NotNull String type, @NotNull String playerName, @NotNull String reason,
                                  @NotNull String staff, @Nullable Long expiresAt, @Nullable String ip,
                                  @Nullable String banKickText) {
        String normalizedType = "tempban".equals(type) ? "tempban" : type;
        if ("mute".equals(normalizedType)) {
            deactivateType(playerName, "mute");
        } else if (isBanType(normalizedType)) {
            deactivateType(playerName, "ban");
            deactivateType(playerName, "tempban");
        }
        if ("ipban".equals(normalizedType) && ip != null) {
            deactivateIp(ip);
        }
        UUID playerUuid = resolveUuid(playerName);
        PunishmentRecord rec = new PunishmentRecord(
                UUID.randomUUID(), playerUuid, playerName, ip, normalizedType, reason, staff, expiresAt, true,
                System.currentTimeMillis(), banKickText);
        byId.put(rec.id(), rec);
        index(rec);
        try {
            save();
        } catch (IOException e) {
            plugin.getLogger().warning("Could not save punishments: " + e.getMessage());
        }
        return rec;
    }

    public void deactivateType(@NotNull String playerName, @NotNull String type) {
        String nameKey = playerName.toLowerCase(Locale.ROOT);
        if ("mute".equals(type)) {
            deactivateIndex(mutesByName.get(nameKey));
            UUID uuid = resolveUuid(playerName);
            if (uuid != null) {
                deactivateIndex(mutesByUuid.get(uuid.toString()));
            }
        } else if (isBanType(type) || "ban".equals(type)) {
            deactivateIndex(bansByName.get(nameKey));
            UUID uuid = resolveUuid(playerName);
            if (uuid != null) {
                deactivateIndex(bansByUuid.get(uuid.toString()));
            }
        }
    }

    public void deactivateIp(@NotNull String ip) {
        List<UUID> ids = ipBans.get(ip.toLowerCase(Locale.ROOT));
        deactivateIndex(ids);
    }

    private void deactivateIndex(@Nullable List<UUID> ids) {
        if (ids == null) {
            return;
        }
        for (UUID id : new ArrayList<>(ids)) {
            deactivate(id);
        }
    }

    public void deactivate(@NotNull UUID id) {
        PunishmentRecord rec = byId.get(id);
        if (rec == null) {
            return;
        }
        byId.put(id, new PunishmentRecord(rec.id(), rec.playerUuid(), rec.playerName(), rec.ip(), rec.type(),
                rec.reason(), rec.staffUsername(), rec.expiresAt(), false, rec.createdAt(), rec.banKickText()));
        try {
            save();
        } catch (IOException e) {
            plugin.getLogger().warning("Could not save punishments: " + e.getMessage());
        }
    }

    /** Active ban/tempban player names for tab completion. */
    @NotNull
    public List<String> activeBanPlayerNames() {
        Set<String> seen = new java.util.LinkedHashSet<>();
        List<String> out = new ArrayList<>();
        for (PunishmentRecord rec : byId.values()) {
            if (!rec.active() || !isBanType(rec.type())) {
                continue;
            }
            String name = rec.playerName();
            if (name.isBlank()) {
                continue;
            }
            String key = name.toLowerCase(Locale.ROOT);
            if (seen.add(key)) {
                out.add(name);
            }
        }
        out.sort(String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    /** Active muted player names for tab completion. */
    @NotNull
    public List<String> activeMutedPlayerNames() {
        Set<String> seen = new java.util.LinkedHashSet<>();
        List<String> out = new ArrayList<>();
        for (PunishmentRecord rec : byId.values()) {
            if (!rec.active() || !"mute".equals(rec.type())) {
                continue;
            }
            String name = rec.playerName();
            if (name.isBlank()) {
                continue;
            }
            String key = name.toLowerCase(Locale.ROOT);
            if (seen.add(key)) {
                out.add(name);
            }
        }
        out.sort(String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    /** Active IP-ban addresses for tab completion. */
    @NotNull
    public List<String> activeIpBanAddresses() {
        Set<String> seen = new java.util.LinkedHashSet<>();
        List<String> out = new ArrayList<>();
        for (PunishmentRecord rec : byId.values()) {
            if (!rec.active() || !"ipban".equals(rec.type())) {
                continue;
            }
            String ip = rec.ip();
            if (ip == null || ip.isBlank()) {
                continue;
            }
            String key = ip.toLowerCase(Locale.ROOT);
            if (seen.add(key)) {
                out.add(ip);
            }
        }
        out.sort(String.CASE_INSENSITIVE_ORDER);
        return out;
    }

    private boolean activeOfType(@NotNull String playerName, @Nullable UUID uuid, @NotNull String type,
                                 @NotNull Map<String, List<UUID>> byName,
                                 @NotNull Map<String, List<UUID>> byUuid) {
        return findActiveRecord(playerName, uuid, byName, byUuid, type).isPresent();
    }

    @NotNull
    private Optional<PunishmentRecord> findActiveRecord(@NotNull String playerName, @Nullable UUID uuid,
                                                        @NotNull Map<String, List<UUID>> byName,
                                                        @NotNull Map<String, List<UUID>> byUuid,
                                                        @NotNull String type) {
        String nameKey = playerName.toLowerCase(Locale.ROOT);
        List<UUID> ids = byName.get(nameKey);
        if (ids != null) {
            for (UUID id : ids) {
                PunishmentRecord rec = getActive(id, type);
                if (rec != null) {
                    return Optional.of(rec);
                }
            }
        }
        if (uuid != null) {
            List<UUID> uuids = byUuid.get(uuid.toString());
            if (uuids != null) {
                for (UUID id : uuids) {
                    PunishmentRecord rec = getActive(id, type);
                    if (rec != null) {
                        return Optional.of(rec);
                    }
                }
            }
        }
        return Optional.empty();
    }

    private boolean anyActive(@NotNull List<UUID> ids, @NotNull String type) {
        for (UUID id : ids) {
            if (getActive(id, type) != null) {
                return true;
            }
        }
        return false;
    }

    @Nullable
    private PunishmentRecord getActive(@NotNull UUID id, @NotNull String type) {
        PunishmentRecord rec = byId.get(id);
        if (rec == null || !rec.active() || !type.equals(rec.type())) {
            if (rec != null && rec.active() && isBanType(type) && isBanType(rec.type())) {
                /* tempban vs ban */
            } else {
                return null;
            }
        }
        if (!rec.active()) {
            return null;
        }
        if (!type.equals(rec.type()) && !(isBanType(type) && isBanType(rec.type()))) {
            return null;
        }
        long now = System.currentTimeMillis();
        if (rec.expiresAt() != null && rec.expiresAt() < now) {
            deactivate(id);
            return null;
        }
        return rec;
    }

    @Nullable
    private static UUID parseUuid(@Nullable String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        try {
            return UUID.fromString(raw);
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    @Nullable
    private UUID resolveUuid(@NotNull String name) {
        Player online = Bukkit.getPlayerExact(name);
        if (online != null) {
            return online.getUniqueId();
        }
        OfflinePlayer off = Bukkit.getOfflinePlayerIfCached(name);
        if (off != null && off.hasPlayedBefore()) {
            return off.getUniqueId();
        }
        return null;
    }
}
