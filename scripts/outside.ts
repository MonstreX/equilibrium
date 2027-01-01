/**
 * The libraries that stay beside the built code of the main process, as they have native parts. All others are built into
 * it: a hard disk needs seconds for some hundred small files (ADR-0018). `src/main/link/place.ts` names them, too.
 */
export const OUTSIDE = ["node-pty"];
