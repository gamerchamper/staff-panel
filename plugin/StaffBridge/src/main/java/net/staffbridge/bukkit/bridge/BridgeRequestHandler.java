package net.staffbridge.bukkit.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import net.staffbridge.bukkit.StaffBridgePlugin;
import net.staffbridge.bukkit.chat.ChatMetaHelper;
import net.staffbridge.bukkit.files.ServerFiles;
import net.staffbridge.bukkit.punish.PunishmentService;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;

import java.io.IOException;
import org.jetbrains.annotations.NotNull;

public final class BridgeRequestHandler {

    private final StaffBridgePlugin plugin;
    private final PunishmentService punishmentService;

    public BridgeRequestHandler(@NotNull StaffBridgePlugin plugin) {
        this.plugin = plugin;
        this.punishmentService = plugin.punishmentService();
    }

    public void handle(@NotNull JsonObject msg) {
        String id = msg.get("id").getAsString();
        String action = msg.get("action").getAsString();
        JsonObject payload = msg.has("payload") && msg.get("payload").isJsonObject()
                ? msg.get("payload").getAsJsonObject() : new JsonObject();

        try {
            JsonObject data = switch (action) {
                case "players" -> players();
                case "inventory" -> inventory(payload);
                case "punish" -> punish(payload);
                case "command" -> command(payload);
                case "console_history" -> consoleHistory(payload);
                case "console_command" -> consoleCommand(payload);
                case "fs_list" -> fsList(payload);
                case "fs_read" -> fsRead(payload);
                case "fs_write" -> fsWrite(payload);
                default -> throw new IllegalArgumentException("Unknown action: " + action);
            };
            plugin.bridgeClient().reply(id, true, data, null);
        } catch (Exception ex) {
            plugin.bridgeClient().reply(id, false, null, ex.getMessage());
        }
    }

    @NotNull
    public JsonObject heartbeatData() {
        JsonObject data = new JsonObject();
        JsonArray players = new JsonArray();
        for (Player p : Bukkit.getOnlinePlayers()) {
            JsonObject o = new JsonObject();
            o.addProperty("name", p.getName());
            o.addProperty("uuid", p.getUniqueId().toString());
            String skinTexture = ChatMetaHelper.skinTextureOf(p);
            if (skinTexture != null) {
                o.addProperty("skinTexture", skinTexture);
            }
            players.add(o);
        }
        data.add("players", players);
        data.addProperty("maxPlayers", Bukkit.getMaxPlayers());
        data.addProperty("onlineCount", Bukkit.getOnlinePlayers().size());
        try {
            double[] tpsArr = Bukkit.getServer().getTPS();
            if (tpsArr != null && tpsArr.length > 0) {
                data.addProperty("tps", Math.round(tpsArr[0] * 100.0) / 100.0);
            }
        } catch (Throwable ignored) {
            /* non-Paper */
        }
        Runtime rt = Runtime.getRuntime();
        data.addProperty("memoryUsedMb", (rt.totalMemory() - rt.freeMemory()) / 1048576L);
        data.addProperty("memoryMaxMb", rt.maxMemory() / 1048576L);
        return data;
    }

    @NotNull
    private JsonObject players() {
        return heartbeatData();
    }

    @NotNull
    private JsonObject inventory(@NotNull JsonObject payload) {
        String name = payload.get("playerName").getAsString();
        Player player = Bukkit.getPlayerExact(name);
        if (player == null) {
            throw new IllegalStateException("Player not online: " + name);
        }
        return InventorySnapshots.snapshot(player);
    }

    @NotNull
    private JsonObject punish(@NotNull JsonObject payload) {
        String type = payload.get("type").getAsString();
        String playerName = payload.has("playerName") ? payload.get("playerName").getAsString() : "";
        String reason = payload.has("reason") ? payload.get("reason").getAsString() : "Staff action";
        String staff = payload.has("staffUsername") ? payload.get("staffUsername").getAsString() : "panel";
        Long expiresAt = payload.has("expiresAt") && !payload.get("expiresAt").isJsonNull()
                ? payload.get("expiresAt").getAsLong() : null;
        String ip = payload.has("ip") && !payload.get("ip").isJsonNull()
                ? payload.get("ip").getAsString() : null;
        String banKickText = payload.has("banKickText") && !payload.get("banKickText").isJsonNull()
                ? payload.get("banKickText").getAsString() : null;
        String kickMessage = payload.has("kickMessage") && !payload.get("kickMessage").isJsonNull()
                ? payload.get("kickMessage").getAsString() : null;
        String source = payload.has("source") ? payload.get("source").getAsString() : "panel";
        return punishmentService.execute(type, playerName, reason, staff, expiresAt, ip, source, null,
                banKickText, kickMessage);
    }

    @NotNull
    private JsonObject consoleHistory(@NotNull JsonObject payload) {
        int limit = payload.has("limit") ? payload.get("limit").getAsInt() : 300;
        long sinceId = payload.has("sinceId") && !payload.get("sinceId").isJsonNull()
                ? payload.get("sinceId").getAsLong() : 0L;
        long since = payload.has("since") && !payload.get("since").isJsonNull()
                ? payload.get("since").getAsLong() : 0L;
        JsonObject result = new JsonObject();
        result.addProperty("bufferLines", plugin.consoleBuffer().size());
        if (sinceId > 0) {
            result.add("lines", plugin.consoleBuffer().toJsonById(limit, sinceId));
        } else if (since > 0) {
            result.add("lines", plugin.consoleBuffer().toJson(limit, since));
        } else {
            result.add("lines", plugin.consoleBuffer().recentJson(limit));
        }
        return result;
    }

    @NotNull
    private JsonObject consoleCommand(@NotNull JsonObject payload) {
        String command = payload.get("command").getAsString().trim();
        if (command.startsWith("/")) {
            command = command.substring(1);
        }
        String staff = payload.has("staffUsername") ? payload.get("staffUsername").getAsString() : "panel";
        final String cmd = command;
        plugin.getLogger().info("[StaffBridge] Console (" + staff + "): " + cmd);
        org.bukkit.Bukkit.getScheduler().runTask(plugin, () ->
                org.bukkit.Bukkit.dispatchCommand(org.bukkit.Bukkit.getConsoleSender(), cmd));
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("message", "Command sent to server console.");
        return result;
    }

    @NotNull
    private JsonObject fsList(@NotNull JsonObject payload) {
        try {
            String path = payload.has("path") ? payload.get("path").getAsString() : "";
            return ServerFiles.list(path);
        } catch (IOException e) {
            throw new IllegalStateException(e.getMessage(), e);
        }
    }

    @NotNull
    private JsonObject fsRead(@NotNull JsonObject payload) {
        try {
            return ServerFiles.read(payload.get("path").getAsString());
        } catch (IOException e) {
            throw new IllegalStateException(e.getMessage(), e);
        }
    }

    @NotNull
    private JsonObject fsWrite(@NotNull JsonObject payload) {
        try {
            return ServerFiles.write(
                    payload.get("path").getAsString(),
                    payload.get("content").getAsString()
            );
        } catch (IOException e) {
            throw new IllegalStateException(e.getMessage(), e);
        }
    }

    @NotNull
    private JsonObject command(@NotNull JsonObject payload) {
        String command = payload.get("command").getAsString();
        String staff = payload.has("staffUsername") ? payload.get("staffUsername").getAsString() : "panel";
        plugin.getLogger().info("[StaffBridge] " + staff + " ran command: " + command);
        boolean ok = Bukkit.dispatchCommand(Bukkit.getConsoleSender(), command);
        JsonObject result = new JsonObject();
        result.addProperty("output", ok ? "Command dispatched." : "Command failed.");
        return result;
    }
}
