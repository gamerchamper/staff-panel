/** Discord default upload limit (non-Nitro / standard bot uploads). */
export const DISCORD_MAX_FILE_BYTES = 25 * 1024 * 1024;
export const DISCORD_MAX_FILES_PER_MESSAGE = 10;

export function validateDiscordUploadFiles(files) {
  const list = Array.isArray(files) ? files : [];
  if (list.length > DISCORD_MAX_FILES_PER_MESSAGE) {
    throw new Error(`Maximum ${DISCORD_MAX_FILES_PER_MESSAGE} files per message`);
  }
  for (const f of list) {
    const size = f.size ?? f.buffer?.length ?? 0;
    const name = f.originalname || f.name || 'file';
    if (size > DISCORD_MAX_FILE_BYTES) {
      throw new Error(`"${name}" exceeds Discord's 25 MB upload limit`);
    }
  }
  return list;
}
