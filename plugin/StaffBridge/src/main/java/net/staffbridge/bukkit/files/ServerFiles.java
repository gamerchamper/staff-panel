package net.staffbridge.bukkit.files;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import org.bukkit.Bukkit;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Collectors;

public final class ServerFiles {

    private static final int MAX_READ_BYTES = 512 * 1024;
    private static final int MAX_LIST = 500;

    private ServerFiles() {
    }

    @NotNull
    public static Path serverRoot() {
        File plugins = Bukkit.getServer().getPluginsFolder();
        File viaPlugins = plugins != null ? plugins.getParentFile() : null;
        if (viaPlugins != null) {
            return viaPlugins.toPath().toAbsolutePath().normalize();
        }

        File worldContainer = Bukkit.getServer().getWorldContainer();
        File viaWorld = worldContainer != null ? worldContainer.getAbsoluteFile().getParentFile() : null;
        if (viaWorld != null) {
            return viaWorld.toPath().toAbsolutePath().normalize();
        }

        if (worldContainer != null) {
            return worldContainer.toPath().toAbsolutePath().normalize();
        }

        return Path.of(".").toAbsolutePath().normalize();
    }

    @NotNull
    public static Path resolveSafe(@NotNull String relative) throws IOException {
        Path root = serverRoot();
        String rel = relative.isEmpty() || relative.equals("/") ? "." : relative;
        Path resolved = root.resolve(rel.replace('\\', '/')).normalize();
        if (!resolved.startsWith(root)) {
            throw new IOException("Path outside server directory");
        }
        return resolved;
    }

    @NotNull
    public static JsonObject list(@NotNull String relativePath) throws IOException {
        Path dir = resolveSafe(relativePath.isEmpty() ? "." : relativePath);
        if (!Files.exists(dir)) {
            throw new IOException("Path not found");
        }
        if (!Files.isDirectory(dir)) {
            throw new IOException("Not a directory");
        }
        JsonObject result = new JsonObject();
        result.addProperty("path", rootRelative(dir));
        JsonArray entries = new JsonArray();
        List<Path> children;
        try (var stream = Files.list(dir)) {
            children = stream.limit(MAX_LIST).collect(Collectors.toList());
        }
        children.sort(
                Comparator.<Path>comparingInt(p -> Files.isDirectory(p) ? 0 : 1)
                        .thenComparing(p -> p.getFileName().toString().toLowerCase())
        );
        for (Path child : children) {
            JsonObject e = new JsonObject();
            String name = child.getFileName().toString();
            e.addProperty("name", name);
            e.addProperty("path", rootRelative(child));
            e.addProperty("directory", Files.isDirectory(child));
            if (!Files.isDirectory(child)) {
                try {
                    e.addProperty("size", Files.size(child));
                } catch (IOException ignored) {
                    e.addProperty("size", 0);
                }
            }
            entries.add(e);
        }
        result.add("entries", entries);
        return result;
    }

    @NotNull
    public static JsonObject read(@NotNull String relativePath) throws IOException {
        Path file = resolveSafe(relativePath);
        if (!Files.exists(file) || Files.isDirectory(file)) {
            throw new IOException("File not found");
        }
        long size = Files.size(file);
        if (size > MAX_READ_BYTES) {
            throw new IOException("File too large (max 512KB). Size: " + size);
        }
        String content = Files.readString(file, StandardCharsets.UTF_8);
        JsonObject result = new JsonObject();
        result.addProperty("path", rootRelative(file));
        result.addProperty("size", size);
        result.addProperty("content", content);
        return result;
    }

    @NotNull
    public static JsonObject write(@NotNull String relativePath, @NotNull String content) throws IOException {
        Path file = resolveSafe(relativePath);
        if (Files.isDirectory(file)) {
            throw new IOException("Cannot write to directory");
        }
        Path parent = file.getParent();
        if (parent != null) {
            Files.createDirectories(parent);
        }
        Files.writeString(file, content, StandardCharsets.UTF_8);
        JsonObject result = new JsonObject();
        result.addProperty("path", rootRelative(file));
        result.addProperty("ok", true);
        return result;
    }

    @NotNull
    private static String rootRelative(@NotNull Path path) {
        Path root = serverRoot();
        Path abs = path.toAbsolutePath().normalize();
        if (abs.equals(root)) {
            return ".";
        }
        return root.relativize(abs).toString().replace('\\', '/');
    }
}
