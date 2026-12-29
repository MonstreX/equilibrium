import type { IPty } from "node-pty";
import { expect, it, vi } from "vitest";
import { onEnd } from "../../src/main/terminal/pty";

it.each([
  [{ exitCode: 0 }, 0],
  [{ exitCode: 3, signal: 0 }, 3],
  // An agent whose shell was killed has not been ended by the user.
  [{ exitCode: 0, signal: 9 }, 137],
])("takes %j for the end with code %i", (end, code) => {
  const heard = vi.fn();
  const onExit: IPty["onExit"] = (listener) => {
    listener(end);
    return { dispose: () => undefined };
  };
  onEnd({ onExit }, heard);
  expect(heard).toHaveBeenCalledWith(code);
});
