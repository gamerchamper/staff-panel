package net.staffbridge.velocity.punish;

import org.jetbrains.annotations.Nullable;

import java.util.UUID;

public record PunishmentRecord(
        UUID id,
        @Nullable UUID playerUuid,
        String playerName,
        @Nullable String ip,
        String type,
        String reason,
        String staffUsername,
        @Nullable Long expiresAt,
        boolean active,
        long createdAt,
        @Nullable String banKickText
) {
}
