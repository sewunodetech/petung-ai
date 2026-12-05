/** Downscale a photo in the browser before upload (max side 1600 px, WebP/JPEG). */
export async function compressImage(file: Blob, max = 1600): Promise<Blob> {
  const bmp = await createImageBitmap(file).catch(() => null);
  if (!bmp) return file;
  const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * scale);
  c.height = Math.round(bmp.height * scale);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  const webp = await new Promise<Blob | null>((r) => c.toBlob(r, "image/webp", 0.8));
  if (webp && webp.type === "image/webp") return webp;
  return (await new Promise<Blob | null>((r) => c.toBlob(r, "image/jpeg", 0.8))) ?? file;
}
