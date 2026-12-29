import { parentPort, workerData } from "node:worker_threads";
import { DamagedIndex, TextIndex } from "../chat/text-index";
import type { TextAnswer, TextCall, TextOrder } from "../chat/texts";
import { saidTo } from "./said";

/** The thread with the index of texts. It works for `Texts`, which starts it. */
const index = new TextIndex(workerData as string);
const readings = new Map<number, AbortController>();

async function read({ id, args }: Extract<TextCall, { method: "read" }>) {
  const [sessions, provider, isAnew] = args;
  const own = new AbortController();
  readings.set(id, own);
  try {
    return await index.read(sessions, saidTo(provider), own.signal, isAnew);
  } finally {
    readings.delete(id);
  }
}

function answerTo(call: TextCall): unknown {
  switch (call.method) {
    case "read":
      return read(call);
    case "find":
      return index.find(...call.args);
    case "remove":
      return index.remove(...call.args);
    case "keep":
      return index.keep(...call.args);
    case "size":
      return index.size();
    case "clear":
      for (const own of readings.values()) own.abort();
      return index.clear();
  }
}

parentPort?.on("message", async (order: TextOrder) => {
  if ("stop" in order) {
    readings.get(order.stop)?.abort();
    return;
  }
  const { id } = order;
  const answer = await Promise.resolve()
    .then(() => answerTo(order))
    .then(
      (value): TextAnswer => ({ id, value }),
      (error: Error): TextAnswer => ({ id, error: error.message, isDamaged: error instanceof DamagedIndex }),
    );
  parentPort?.postMessage(answer);
});
