package net.staffbridge.bukkit.bridge;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.Material;
import org.bukkit.entity.Player;
import org.bukkit.inventory.ItemStack;
import org.bukkit.inventory.PlayerInventory;
import org.jetbrains.annotations.NotNull;

public final class InventorySnapshots {

    private InventorySnapshots() {
    }

    @NotNull
    public static JsonObject snapshot(@NotNull Player player) {
        JsonObject root = new JsonObject();
        root.addProperty("player", player.getName());
        root.addProperty("uuid", player.getUniqueId().toString());
        JsonArray slots = new JsonArray();
        PlayerInventory inv = player.getInventory();

        appendSlots(slots, inv.getStorageContents(), 0);
        appendSlots(slots, inv.getArmorContents(), 100);
        appendSlots(slots, new ItemStack[]{inv.getItemInOffHand()}, 200);

        root.add("slots", slots);
        return root;
    }

    private static void appendSlots(@NotNull JsonArray slots, @NotNull ItemStack[] items, int offset) {
        for (int i = 0; i < items.length; i++) {
            ItemStack stack = items[i];
            JsonObject slot = new JsonObject();
            slot.addProperty("index", offset + i);
            if (stack == null || stack.getType().isAir()) {
                slot.addProperty("empty", true);
            } else {
                slot.addProperty("material", stack.getType().getKey().toString());
                slot.addProperty("amount", stack.getAmount());
                if (stack.hasItemMeta() && stack.getItemMeta().hasDisplayName()) {
                    slot.addProperty("displayName", stack.getItemMeta().getDisplayName());
                }
            }
            slots.add(slot);
        }
    }
}
