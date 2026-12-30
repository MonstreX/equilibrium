import { expect, it, vi } from "vitest";
import { Turns } from "../../src/renderer/terminal/turns";

it("lets nothing overtake what still has to wait", async () => {
  const done: string[] = [];
  const failed = vi.fn();
  const turns = new Turns(failed);
  let read: (text: string) => void = () => undefined;
  turns.add(async () => {
    done.push(await new Promise<string>((resolve) => (read = resolve)));
  });
  expect(turns.isBusy).toBe(true);
  turns.add(() => void done.push("Enter"));
  await new Promise((resolve) => setTimeout(resolve));
  expect(done).toEqual([]);
  read("pasted");
  await vi.waitFor(() => expect(turns.isBusy).toBe(false));
  expect(done).toEqual(["pasted", "Enter"]);
  expect(failed).not.toHaveBeenCalled();
});

it("goes on after a failure and tells it", async () => {
  const done: string[] = [];
  const failed = vi.fn();
  const turns = new Turns(failed);
  const error = new Error("no clipboard");
  turns.add(() => Promise.reject(error));
  turns.add(() => void done.push("Enter"));
  await vi.waitFor(() => expect(turns.isBusy).toBe(false));
  expect(failed.mock.calls).toEqual([[error]]);
  expect(done).toEqual(["Enter"]);
});
