package net.staffbridge.bukkit.chat;

import com.destroystokyo.paper.profile.PlayerProfile;
import com.destroystokyo.paper.profile.ProfileProperty;
import net.luckperms.api.LuckPerms;
import net.luckperms.api.LuckPermsProvider;
import net.luckperms.api.model.user.User;
import net.luckperms.api.query.QueryOptions;
import org.bukkit.Bukkit;
import org.bukkit.entity.Player;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.util.Collection;
import java.util.Optional;

public final class ChatMetaHelper {

    private ChatMetaHelper() {
    }

    public static boolean luckPermsPresent() {
        return Bukkit.getPluginManager().getPlugin("LuckPerms") != null;
    }

    @NotNull
    public static ChatMeta resolve(@NotNull Player player) {
        ChatMeta meta = new ChatMeta();
        meta.playerName = player.getName();
        meta.uuid = player.getUniqueId().toString();
        meta.displayName = LegacyTexts.section(player.displayName());
        meta.skinTexture = skinTextureOf(player);

        if (luckPermsPresent()) {
            try {
                LuckPerms lp = LuckPermsProvider.get();
                User user = lp.getUserManager().getUser(player.getUniqueId());
                if (user != null) {
                    QueryOptions opts = lp.getContextManager().getQueryOptions(player);
                    meta.prefix = LegacyTexts.ampersandString(
                            user.getCachedData().getMetaData(opts).getPrefix());
                    meta.suffix = LegacyTexts.ampersandString(
                            user.getCachedData().getMetaData(opts).getSuffix());
                    meta.primaryGroup = user.getPrimaryGroup();
                }
            } catch (Exception ignored) {
                /* LuckPerms optional */
            }
        }

        if ((meta.displayName == null || meta.displayName.isBlank())
                && (meta.prefix != null || meta.suffix != null)) {
            meta.displayName = nullToEmpty(meta.prefix) + meta.playerName + nullToEmpty(meta.suffix);
        }
        if (meta.displayName == null || meta.displayName.isBlank()) {
            meta.displayName = meta.playerName;
        }

        meta.messageLegacy = formatLegacyLine(meta);
        return meta;
    }

    @Nullable
    public static String skinTextureOf(@NotNull Player player) {
        try {
            PlayerProfile profile = player.getPlayerProfile();
            Collection<ProfileProperty> props = profile.getProperties();
            if (props != null) {
                for (ProfileProperty prop : props) {
                    if ("textures".equalsIgnoreCase(prop.getName())) {
                        String value = prop.getValue();
                        if (value != null && !value.isBlank()) {
                            return value;
                        }
                    }
                }
            }
            if (profile.getTextures() != null && profile.getTextures().getSkin() != null) {
                return profile.getTextures().getSkin().toString();
            }
        } catch (Exception ignored) {
            /* optional */
        }
        return null;
    }

    @NotNull
    private static String formatLegacyLine(@NotNull ChatMeta meta) {
        StringBuilder sb = new StringBuilder();
        if (meta.prefix != null) {
            sb.append(meta.prefix);
        }
        sb.append(meta.displayName != null ? meta.displayName : meta.playerName);
        if (meta.suffix != null) {
            sb.append(meta.suffix);
        }
        return sb.toString();
    }

    @NotNull
    private static String nullToEmpty(@Nullable String s) {
        return s == null ? "" : s;
    }

    public static final class ChatMeta {
        public String uuid;
        public String playerName;
        public String displayName;
        @Nullable public String prefix;
        @Nullable public String suffix;
        @Nullable public String primaryGroup;
        @Nullable public String skinTexture;
        public String messageLegacy;
    }
}
