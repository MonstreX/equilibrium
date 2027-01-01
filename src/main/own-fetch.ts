import { session } from "electron";

/** For what the app itself loads, with the network as the system has set it up. The session of the window lets nothing out, see `serveFrames`. */
export const ownFetch = (url: string, options?: RequestInit): Promise<Response> =>
  session.fromPartition("own").fetch(url, options);
