package net.staffbridge.bukkit.command;

import net.staffbridge.bukkit.StaffBridgePlugin;
import org.bukkit.command.Command;
import org.bukkit.command.CommandExecutor;
import org.bukkit.command.CommandSender;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;

import com.google.gson.JsonObject;

public final class LinkCommand implements CommandExecutor {

    private final StaffBridgePlugin plugin;

    public LinkCommand(@NotNull StaffBridgePlugin plugin) {
        this.plugin = plugin;
    }

    @Override
    public boolean onCommand(
            @NotNull CommandSender sender,
            @NotNull Command command,
            @NotNull String label,
            @NotNull String[] args
    ) {
        if (!(sender instanceof Player player)) {
            sender.sendMessage("§cRun this command in-game as a player.");
            return true;
        }
        if (args.length < 1) {
            sender.sendMessage("§cUsage: /sblink <code>");
            sender.sendMessage("§7Generate a code in the staff panel under Discord → Account linking.");
            return true;
        }
        if (!plugin.isBridgeConnected()) {
            sender.sendMessage("§cStaffBridge is not connected to the panel.");
            return true;
        }

        String code = args[0].trim();
        JsonObject payload = new JsonObject();
        payload.addProperty("code", code);
        payload.addProperty("uuid", player.getUniqueId().toString());
        payload.addProperty("username", player.getName());

        player.sendMessage("§7Linking Minecraft account to staff panel…");
        plugin.bridgeClient().sendRequest("minecraft_link", payload, response -> {
            org.bukkit.Bukkit.getScheduler().runTask(plugin, () -> {
                boolean ok = response.has("ok") && response.get("ok").getAsBoolean();
                if (ok && response.has("data") && response.get("data").isJsonObject()) {
                    JsonObject data = response.getAsJsonObject("data");
                    String panelUser = data.has("panelUsername")
                            ? data.get("panelUsername").getAsString()
                            : "your panel account";
                    player.sendMessage("§aLinked to staff panel account: §f" + panelUser);
                    player.sendMessage("§7In-game punishments will now credit this staff account.");
                    return;
                }
                String err = response.has("error") ? response.get("error").getAsString() : "Link failed";
                player.sendMessage("§c" + err);
            });
        });
        return true;
    }
}
