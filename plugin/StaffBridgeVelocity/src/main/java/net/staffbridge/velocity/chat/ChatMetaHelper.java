package net.staffbridge.velocity.chat;

import com.velocitypowered.api.proxy.Player;
import com.velocitypowered.api.proxy.ProxyServer;
import com.velocitypowered.api.util.GameProfile;
import net.luckperms.api.LuckPerms;
import net.luckperms.api.LuckPermsProvider;
import net.luckperms.api.model.user.User;
import net.luckperms.api.query.QueryOptions;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

public final class ChatMetaHelper {

    private ChatMetaHelper() {
    }

    public static boolean luckPermsPresent(@NotNull ProxyServer server) {
        return server.getPluginManager().getPlugin("luckperms").isPresent();
    }

    @NotNull
    public static ChatMeta resolve(@NotNull ProxyServer server, @NotNull Player player) {
        ChatMeta meta = new ChatMeta();
        meta.playerName = player.getUsername();
        meta.uuid = player.getUniqueId().toString();
        meta.displayName = meta.playerName;
        meta.skinTexture = skinTextureOf(player);

        if (luckPermsPresent(server)) {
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
            GameProfile profile = player.getGameProfile();
            if (profile.getProperties() != null) {
                for (GameProfile.Property prop : profile.getProperties()) {
                    if ("textures".equalsIgnoreCase(prop.getName())) {
                        return prop.getValue();
                    }
                }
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
