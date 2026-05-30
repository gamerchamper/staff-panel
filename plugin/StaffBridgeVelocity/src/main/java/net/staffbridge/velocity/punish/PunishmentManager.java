package net.staffbridge.velocity.punish;

import com.google.gson.Gson;
import com.google.gson.GsonBuilder;
import com.google.gson.JsonObject;
import com.velocitypowered.api.proxy.Player;
import com.velocitypowered.api.proxy.ProxyServer;
import net.kyori.adventure.text.Component;
import net.staffbridge.velocity.StaffBridgeVelocity;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

public final class PunishmentManager {

    private static final Gson GSON = new GsonBuilder().setPrettyPrinting().create();

    private final StaffBridgeVelocity plugin;
    private final Path file;
    private final Map<UUID, PunishmentRecord> byId = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> mutesByName = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> bansByName = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> bansByUuid = new ConcurrentHashMap<>();
    private final Map<String, List<UUID>> ipBans = new ConcurrentHashMap<>();

    public PunishmentManager(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
        this.file = plugin.dataDirectory().resolve("punishments.json");
    }

    public void load() {
        byId.clear();
        mutesByName.clear();
        bansByName.clear();
        bansByUuid.clear();
        ipBans.clear();
        if (!Files.exists(file)) {
            return;
        }
        try {
            String raw = Files.readString(file, StandardCharsets.UTF_8);
            JsonObject root = GSON.fromJson(raw, JsonObject.class);
            if (root == null || !root.has("entries")) {
                return;
            }
            for (String key : root.getAsJsonObject("entries").keySet()) {
                JsonObject o = root.getAsJsonObject("entries").getAsJsonObject(key);
                if (!o.has("active") || !o.get("active").getAsBoolean()) {
                    continue;
                }
                PunishmentRecord rec = new PunishmentRecord(
                        UUID.fromString(key),
                        o.has("playerUuid") && !o.get("playerUuid").isJsonNull()
                                ? UUID.fromString(o.get("playerUuid").getAsString()) : null,
                        o.has("playerName") ? o.get("playerName").getAsString() : "",
                        o.has("ip") && !o.get("ip").isJsonNull() ? o.get("ip").getAsString() : null,
                        o.get("type").getAsString(),
                        o.get("reason").getAsString(),
                        o.get("staff").getAsString(),
                        o.has("expires") && (!o.has("permanent") || !o.get("permanent").getAsBoolean())
                                ? o.get("expires").getAsLong() : null,
                        true,
                        o.get("created").getAsLong(),
                        o.has("banKickText") && !o.get("banKickText").isJsonNull()
                                ? o.get("banKickText").getAsString() : null
                );
                byId.put(rec.id(), rec);
                index(rec);
            }
        } catch (Exception ex) {
            plugin.log().warn("[StaffBridge] Could not load punishments: {}", ex.getMessage());
        }
    }

    public void save() {
        try {
            JsonObject root = new JsonObject();
            JsonObject entries = new JsonObject();
            for (PunishmentRecord rec : byId.values()) {
                if (!rec.active()) {
                    continue;
                }
                JsonObject o = new JsonObject();
                o.addProperty("type", rec.type());
                o.addProperty("playerName", rec.playerName());
                if (rec.playerUuid() != null) {
                    o.addProperty("playerUuid", rec.playerUuid().toString());
                }
                if (rec.ip() != null) {
                    o.addProperty("ip", rec.ip());
                }
                o.addProperty("reason", rec.reason());
                o.addProperty("staff", rec.staffUsername());
                o.addProperty("active", true);
                o.addProperty("created", rec.createdAt());
                if (rec.expiresAt() != null) {
                    o.addProperty("expires", rec.expiresAt());
                    o.addProperty("permanent", false);
                } else {
                    o.addProperty("permanent", true);
                }
                if (rec.banKickText() != null && !rec.banKickText().isBlank()) {
                    o.addProperty("banKickText", rec.banKickText());
                }
                entries.add(rec.id().toString(), o);
            }
            root.add("entries", entries);
            Files.createDirectories(file.getParent());
            Files.writeString(file, GSON.toJson(root), StandardCharsets.UTF_8);
        } catch (IOException ex) {
            plugin.log().warn("[StaffBridge] Could not save punishments: {}", ex.getMessage());
        }
    }

    private void index(@NotNull PunishmentRecord rec) {
        String nameKey = rec.playerName().toLowerCase(Locale.ROOT);
        if ("mute".equals(rec.type()) && !nameKey.isEmpty()) {
            mutesByName.computeIfAbsent(nameKey, k -> new ArrayList<>()).add(rec.id());
        }
        if (isBanType(rec.type())) {
            if (!nameKey.isEmpty()) {
                bansByName.computeIfAbsent(nameKey, k -> new ArrayList<>()).add(rec.id());
            }
            if (rec.playerUuid() != null) {
                bansByUuid.computeIfAbsent(rec.playerUuid().toString(), k -> new ArrayList<>()).add(rec.id());
            }
        }
        if ("ipban".equals(rec.type()) && rec.ip() != null) {
            ipBans.computeIfAbsent(rec.ip().toLowerCase(Locale.ROOT), k -> new ArrayList<>()).add(rec.id());
        }
    }

    private static boolean isBanType(@NotNull String type) {
        return "ban".equals(type) || "tempban".equals(type);
    }

    public boolean isMuted(@NotNull String playerName) {
        return findActive(playerName, null, mutesByName, "mute").isPresent();
    }

    @NotNull
    public Optional<PunishmentRecord> findBan(@NotNull String playerName, @Nullable UUID uuid, @Nullable String ip) {
        Optional<PunishmentRecord> ban = findActive(playerName, uuid, bansByName, "ban");
        if (ban.isPresent()) {
            return ban;
        }
        ban = findActive(playerName, uuid, bansByName, "tempban");
        if (ban.isPresent()) {
            return ban;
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
    public Component banKickMessage(@NotNull PunishmentRecord rec) {
        if (rec.banKickText() != null && !rec.banKickText().isBlank()) {
            return net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer.legacySection()
                    .deserialize(rec.banKickText());
        }
        return PunishmentMessages.banScreen(plugin.punishmentMessageSettings(), rec);
    }

    @NotNull
    public Component kickMessage(@NotNull String reason, @Nullable String customText) {
        if (customText != null && !customText.isBlank()) {
            return net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer.legacySection()
                    .deserialize(customText);
        }
        return PunishmentMessages.kickScreen(plugin.punishmentMessageSettings(), reason);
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
        if ("mute".equals(type)) {
            deactivateType(playerName, "mute");
        } else if (isBanType(type)) {
            deactivateType(playerName, "ban");
            deactivateType(playerName, "tempban");
        }
        if ("ipban".equals(type) && ip != null) {
            deactivateIp(ip);
        }
        UUID playerUuid = resolveUuid(playerName);
        PunishmentRecord rec = new PunishmentRecord(
                UUID.randomUUID(), playerUuid, playerName, ip, type, reason, staff, expiresAt, true,
                System.currentTimeMillis(), banKickText);
        byId.put(rec.id(), rec);
        index(rec);
        save();
        return rec;
    }

    public void deactivateType(@NotNull String playerName, @NotNull String type) {
        String key = playerName.toLowerCase(Locale.ROOT);
        if ("mute".equals(type)) {
            deactivateIndex(mutesByName.get(key));
        } else {
            deactivateIndex(bansByName.get(key));
            UUID uuid = resolveUuid(playerName);
            if (uuid != null) {
                deactivateIndex(bansByUuid.get(uuid.toString()));
            }
        }
    }

    public void deactivateIp(@NotNull String ip) {
        deactivateIndex(ipBans.get(ip.toLowerCase(Locale.ROOT)));
    }

    private void deactivateIndex(@Nullable List<UUID> ids) {
        if (ids == null) {
            return;
        }
        for (UUID id : new ArrayList<>(ids)) {
            PunishmentRecord rec = byId.get(id);
            if (rec != null) {
                byId.put(id, new PunishmentRecord(rec.id(), rec.playerUuid(), rec.playerName(), rec.ip(),
                        rec.type(), rec.reason(), rec.staffUsername(), rec.expiresAt(), false, rec.createdAt(),
                        rec.banKickText()));
            }
        }
        save();
    }

    @NotNull
    private Optional<PunishmentRecord> findActive(@NotNull String playerName, @Nullable UUID uuid,
                                                  @NotNull Map<String, List<UUID>> byName,
                                                  @NotNull String type) {
        List<UUID> ids = byName.get(playerName.toLowerCase(Locale.ROOT));
        if (ids != null) {
            for (UUID id : ids) {
                PunishmentRecord rec = getActive(id, type);
                if (rec != null) {
                    return Optional.of(rec);
                }
            }
        }
        if (uuid != null) {
            List<UUID> uuids = bansByUuid.get(uuid.toString());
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

    @Nullable
    private PunishmentRecord getActive(@NotNull UUID id, @NotNull String type) {
        PunishmentRecord rec = byId.get(id);
        if (rec == null || !rec.active()) {
            return null;
        }
        if (!type.equals(rec.type()) && !(isBanType(type) && isBanType(rec.type()))) {
            return null;
        }
        if (rec.expiresAt() != null && rec.expiresAt() < System.currentTimeMillis()) {
            deactivate(id);
            return null;
        }
        return rec;
    }

    private void deactivate(@NotNull UUID id) {
        PunishmentRecord rec = byId.get(id);
        if (rec != null) {
            byId.put(id, new PunishmentRecord(rec.id(), rec.playerUuid(), rec.playerName(), rec.ip(),
                    rec.type(), rec.reason(), rec.staffUsername(), rec.expiresAt(), false, rec.createdAt(),
                    rec.banKickText()));
            save();
        }
    }

    @Nullable
    private UUID resolveUuid(@NotNull String name) {
        return plugin.proxy().getPlayer(name).map(Player::getUniqueId).orElse(null);
    }

    public ProxyServer proxy() {
        return plugin.proxy();
    }
}
