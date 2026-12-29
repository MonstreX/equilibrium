/** Another program, such as a backup, may hold a file for a moment: tries again for up to two seconds. */
export function patiently<T>(action: () => T): T {
  for (let attempt = 1; attempt < 20; attempt++) {
    try {
      return action();
    } catch {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
    }
  }
  return action();
}
