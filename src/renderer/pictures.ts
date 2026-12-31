import type { ChatImage } from "@shared/types";

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];

/** Pictures are passed on as they are; of other files only the path is. */
export const isPicture = ({ type }: File): boolean => IMAGE_TYPES.includes(type);

export function readPicture(file: File): Promise<ChatImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const base64 = String(reader.result).split(",")[1] ?? "";
      resolve({ mediaType: file.type as ChatImage["mediaType"], base64 });
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}
