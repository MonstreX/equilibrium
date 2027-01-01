/** The addresses of the closed frames for pages of agents, see ADR-0019. Nothing else has this scheme. */
export const FRAME_SCHEME = "equilibrium-frame";

/** Every page has a host of its own, so it also has a process of its own and cannot hold up another one. */
export const newFrameUrl = (): string => `${FRAME_SCHEME}://${crypto.randomUUID()}/`;

const FRAME_URL = new RegExp(`^${FRAME_SCHEME}://[0-9a-f-]{36}/$`);
export const isFrameUrl = (url: string): boolean => FRAME_URL.test(url);
