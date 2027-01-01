import { onLinux } from "../host";

let isFast: boolean | undefined;

/** On Linux without a graphics card WebGL is there, too, but it leaves rows of the terminal out. */
export function drawsWhole(): boolean {
  if (!onLinux()) return true;
  if (isFast === undefined) {
    const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
    isFast = gl !== null;
    gl?.getExtension("WEBGL_lose_context")?.loseContext();
  }
  return isFast;
}
