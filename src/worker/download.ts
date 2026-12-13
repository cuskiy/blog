import type { MediaFile } from "../lib/assets.ts";

export async function matches(bytes: ArrayBuffer, file: MediaFile): Promise<boolean> {
  if (bytes.byteLength !== file.size) return false;
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, "0")).join("") === file.hash;
}

export async function readSoundFont(
  response: Response,
  file: MediaFile,
  progress: (percent: number) => void,
): Promise<ArrayBuffer> {
  if (response.status !== 200 || response.body === null) {
    throw new Error(`SoundFont returned HTTP ${response.status}`);
  }
  const reader = response.body.getReader();
  const bytes = new Uint8Array(file.size);
  let offset = 0;
  let last = 0;
  for (;;) {
    const chunk = await reader.read();
    if (chunk.done) break;
    if (offset + chunk.value.length > bytes.length) {
      await reader.cancel();
      throw new Error("SoundFont exceeds its published size");
    }
    bytes.set(chunk.value, offset);
    offset += chunk.value.length;
    const percent = Math.floor((100 * offset) / bytes.length);
    if (percent !== last && percent < 100) {
      progress(percent);
      last = percent;
    }
  }
  if (offset === bytes.length) progress(100);
  if (offset !== bytes.length || !(await matches(bytes.buffer, file))) {
    throw new Error("Incomplete or mismatched SoundFont");
  }
  return bytes.buffer;
}
