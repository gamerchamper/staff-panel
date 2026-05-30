package net.staffbridge.velocity.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.velocitypowered.api.proxy.Player;
import net.staffbridge.velocity.StaffBridgeVelocity;
import net.staffbridge.velocity.chat.ChatMetaHelper;
import org.jetbrains.annotations.NotNull;

/**
 * Handles panel requests on the Velocity proxy.
 * Supports network player list and proxy console; punishments, files, and inventories
 * require a backend Paper server.
 */
public final class BridgeRequestHandler {

    private final StaffBridgeVelocity plugin;

    public BridgeRequestHandler(@NotNull StaffBridgeVelocity plugin) {
        this.plugin = plugin;
    }

    public void handle(@NotNull JsonObject msg) {
        String id = msg.get("id").getAsString();
        String action = msg.get("action").getAsString();
        JsonObject payload = msg.has("payload") && msg.get("payload").isJsonObject()
                ? msg.get("payload").getAsJsonObject()
                : new JsonObject();

        try {
            JsonObject data = switch (action) {
                case "players" -> players();
                case "punish" -> punish(payload);
                case "console_history" -> consoleHistory(payload);
                case "console_command" -> consoleCommand(payload);
                default -> throw new IllegalArgumentException("Unknown action: " + action);
            };
            plugin.bridge().reply(id, true, data, null);
        } catch (Exception ex) {
            plugin.bridge().reply(id, false, null, ex.getMessage());
        }
    }

    @NotNull
    public JsonObject heartbeatData() {
        JsonObject data = new JsonObject();
        JsonArray players = new JsonArray();
        for (Player p : plugin.proxy().getAllPlayers()) {
            JsonObject o = new JsonObject();
            o.addProperty("name", p.getUsername());
            o.addProperty("uuid", p.getUniqueId().toString());
            o.addProperty("server", p.getCurrentServer()
                    .map(s -> s.getServerInfo().getName())
                    .orElse("unknown"));
            String skinTexture = ChatMetaHelper.skinTextureOf(p);
            if (skinTexture != null) {
                o.addProperty("skinTexture", skinTexture);
            }
            players.add(o);
        }
        data.add("players", players);
        data.addProperty("onlineCount", players.size());
        data.addProperty("proxy", true);
        data.addProperty("pluginVersion", "1.0.3");
        JsonArray capabilities = new JsonArray();
        capabilities.add("players");
        capabilities.add("punish");
        capabilities.add("console_history");
        capabilities.add("console_command");
        data.add("capabilities", capabilities);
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
        return plugin.punishmentService().execute(type, playerName, reason, staff, expiresAt, ip, source,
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
        plugin.log().info("[StaffBridge] Proxy console ({}) : {}", staff, command);
        final String cmd = command;
        plugin.proxy().getCommandManager().executeAsync(
                plugin.proxy().getConsoleCommandSource(),
                cmd
        );
        JsonObject result = new JsonObject();
        result.addProperty("ok", true);
        result.addProperty("message", "Command sent to Velocity proxy console.");
        return result;
    }
}
