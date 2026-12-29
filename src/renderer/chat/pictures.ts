import type { ChatImage } from "@shared/types";

/** A key for every picture; the same picture may be in one message twice. */
export function withKeys(images: ChatImage[]): { key: string; image: ChatImage }[] {
  const seen = new Map<string, number>();
  return images.map((image) => {
    const end = image.base64.slice(-64);
    const count = seen.get(end) ?? 0;
    seen.set(end, count + 1);
    return { key: `${count}:${end}`, image };
  });
}
