import type { ChatImage } from "@shared/types";

/** A photo as PNG may become larger than a message takes. */
const LARGE = 5 * 1024 * 1024;

export const addressOf = ({ mediaType, base64 }: ChatImage): string => `data:${mediaType};base64,${base64}`;

/** `null` for a picture that cannot be marked: a moving one would stand still after it. */
export function markable(address: string): ChatImage | null {
  const found = /^data:(image\/png|image\/jpeg);base64,([\w+/=]+)$/.exec(address);
  return found && { mediaType: found[1] as ChatImage["mediaType"], base64: found[2] };
}

async function loaded(address: string): Promise<HTMLImageElement> {
  const image = new Image();
  image.src = address;
  await image.decode();
  return image;
}

/**
 * Picture and marks as one picture. The marks are the drawing that was seen on the screen, so they look the same. A small
 * picture becomes as large as it was shown (`scale`), or the marks could not be read.
 */
export async function flatten(picture: ChatImage, drawing: SVGSVGElement, scale: number): Promise<ChatImage> {
  const ground = await loaded(addressOf(picture));
  const larger = Math.max(1, scale);
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(ground.naturalWidth * larger);
  canvas.height = Math.round(ground.naturalHeight * larger);
  const pen = canvas.getContext("2d");
  if (!pen) throw new Error("No canvas");
  const copy = drawing.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("width", String(canvas.width));
  copy.setAttribute("height", String(canvas.height));
  const text = new XMLSerializer().serializeToString(copy);
  const marks = await loaded(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`);
  pen.imageSmoothingQuality = "high";
  pen.drawImage(ground, 0, 0, canvas.width, canvas.height);
  pen.drawImage(marks, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL("image/png");
  const isLarge = picture.mediaType === "image/jpeg" && png.length * 0.75 > LARGE;
  const done = markable(isLarge ? canvas.toDataURL("image/jpeg", 0.92) : png);
  if (!done) throw new Error("The canvas gave no picture.");
  return done;
}
