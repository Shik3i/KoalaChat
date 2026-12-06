import type { Message, StatsStreamEvent } from "./connector";
import { StatsAccumulator, type RoomStats } from "./room-stats";

type WorkerRequest =
  | { type: "init"; since?: number }
  | { type: "batch"; events: (Message | StatsStreamEvent)[] }
  | { type: "snapshot"; id: number; complete: boolean };

type WorkerResponse =
  | { type: "snapshot"; id: number; stats: RoomStats };

let accumulator = new StatsAccumulator();

self.addEventListener("message", (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === "init") {
    accumulator = new StatsAccumulator({ since: msg.since });
    return;
  }
  if (msg.type === "batch") {
    accumulator.addBatch(msg.events);
    return;
  }
  if (msg.type === "snapshot") {
    const response: WorkerResponse = {
      type: "snapshot",
      id: msg.id,
      stats: accumulator.snapshot({ complete: msg.complete }),
    };
    self.postMessage(response);
  }
});
