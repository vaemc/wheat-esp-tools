import { watch } from "vue";
import { usePortStore } from "@/stores/port";
import { usePartitionTableStore } from "@/stores/partitionTable";

/** Cached pages share the port and table offset. Even A → B → A invalidates a pending read. */
export function usePartitionSource(invalidate: () => void) {
  const ports = usePortStore();
  const table = usePartitionTableStore();
  let generation = 0;
  watch([() => ports.selectedPort, () => table.tableOffset], () => {
    generation++;
    invalidate();
  }, { flush: "sync" });

  return () => {
    const port = ports.selectedPort;
    if (!port) throw new Error("NO_PORT");
    const request = generation;
    const isCurrent = () => generation === request;
    return {
      port,
      isCurrent,
      check() {
        if (!isCurrent()) throw new Error("STALE_PARTITION");
      },
    };
  };
}
