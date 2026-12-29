import type { IPty } from "node-pty";

/**
 * Parts of node-pty 1.2 that it does not declare, and that it has only in Windows. With `useConptyDll` it reports the end only when the last program
 * in the console has ended, and never ends the thread that reads the output.
 */
interface Agent {
  _$onProcessExit?(code: number): void;
  _conoutSocketWorker?: { dispose(): void };
  onError(listener: (error: Error) => void): void;
  outSocket: { once(event: "ready_datapipe", listener: () => void): void };
}

const agentOf = (pty: IPty) => (pty as IPty & { _agent?: Agent })._agent;

/**
 * The number of the shell. In Windows node-pty starts it only a moment after `spawn`, and tells nobody why that has
 * failed. No output comes before this.
 */
export async function shellStarted(pty: IPty): Promise<number> {
  const agent = agentOf(pty);
  if (!agent) return pty.pid;
  return new Promise((resolve, reject) => {
    agent.onError(reject);
    agent.outSocket.once("ready_datapipe", () => resolve(pty.pid));
  });
}

/**
 * Calls `listener` when the shell itself has ended; programs it has started may still run in its console. In Linux that is
 * what the exit of the terminal says.
 */
export function onShellExit(pty: IPty, listener: (code: number) => void): void {
  const agent = agentOf(pty);
  const original = agent?._$onProcessExit;
  if (!agent || !original) return;
  agent._$onProcessExit = (code) => {
    original.call(agent, code);
    listener(code);
  };
}

/** Calls `listener` when nothing is left in the terminal. In Linux the code of a shell that a signal has ended is 0. */
export function onEnd(pty: Pick<IPty, "onExit">, listener: (code: number) => void): void {
  pty.onExit(({ exitCode, signal }) => listener(exitCode || (signal ? 128 + signal : 0)));
}

/** Ends the thread that has read the output of a terminal. */
export function releaseReader(pty: IPty): void {
  agentOf(pty)?._conoutSocketWorker?.dispose();
}
