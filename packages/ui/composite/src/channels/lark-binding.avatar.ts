export const larkBotAvatarMaximumBytes = 3 * 1024 * 1024;

/** Transient file preparation shared by both hosts; no upload or persistence. */
export async function readLarkBotAvatar(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg'].includes(file.type) || !file.size || file.size > larkBotAvatarMaximumBytes) {
    throw new Error('invalid avatar');
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('invalid avatar'));
    reader.onerror = () => reject(new Error('invalid avatar'));
    reader.readAsDataURL(file);
  });
  await new Promise<void>((resolve, reject) => {
    const image = new Image();
    image.onload = () => image.naturalWidth <= 4096 && image.naturalHeight <= 4096
      ? resolve() : reject(new Error('invalid avatar'));
    image.onerror = () => reject(new Error('invalid avatar'));
    image.src = dataUrl;
  });
  return dataUrl;
}
