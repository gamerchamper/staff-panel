package net.staffbridge.bukkit.chat;

import net.kyori.adventure.text.Component;
import net.kyori.adventure.text.serializer.legacy.LegacyComponentSerializer;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

/** Serialize Adventure / legacy &amp; chat to § format for the staff panel. */
public final class LegacyTexts {

    private static final LegacyComponentSerializer SECTION = LegacyComponentSerializer.builder()
            .character('§')
            .hexColors()
            .useUnusualXRepeatedCharacterHexFormat()
            .build();

    private static final LegacyComponentSerializer AMPERSAND = LegacyComponentSerializer.builder()
            .character('&')
            .hexColors()
            .useUnusualXRepeatedCharacterHexFormat()
            .build();

    private LegacyTexts() {
    }

    @NotNull
    public static String section(@NotNull Component component) {
        return SECTION.serialize(component);
    }

    /** LuckPerms and other plugins often use &amp; codes in prefix/suffix strings. */
    @Nullable
    public static String ampersandString(@Nullable String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        return SECTION.serialize(AMPERSAND.deserialize(raw));
    }

}
