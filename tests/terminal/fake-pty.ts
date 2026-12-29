import { vi } from "vitest";

/** Stands in for a pseudo-terminal: the test plays the shell. */
export class FakePty {
  static last: FakePty;
  /** Why no shell can be started. */
  static problem: Error | undefined;
  pid = 1;
  pause = vi.fn();
  resume = vi.fn();
  write = vi.fn();
  kill = vi.fn();
  print: (data: string) => void = () => undefined;
  exit: (event: { exitCode: number }) => void = () => undefined;
  /** The parts of node-pty that `pty.ts` uses. */
  _agent = {
    _$onProcessExit: vi.fn<(code: number) => void>(),
    _conoutSocketWorker: { dispose: vi.fn() },
    onError: (listener: (error: Error) => void) => {
      if (FakePty.problem) listener(FakePty.problem);
    },
    outSocket: {
      once: (_event: string, listener: () => void) => {
        if (!FakePty.problem) listener();
      },
    },
  };

  constructor(
    public cols: number,
    public rows: number,
  ) {
    FakePty.last = this;
  }

  onData(listener: (data: string) => void) {
    this.print = listener;
  }
  onExit(listener: (event: { exitCode: number }) => void) {
    this.exit = listener;
  }
  resize(cols: number, rows: number) {
    this.cols = cols;
    this.rows = rows;
  }
}
