import { writeFlash } from "@/utils/espflash";
import { confirmErase } from "@/utils/confirmErase";
import { usePortStore } from "@/stores/port";
import type { useFlashOptions } from "@/composables/useFlashOptions";

type FlashOptions = Pick<
  ReturnType<typeof useFlashOptions>,
  "baudRate" | "spiMode" | "eraseBeforeFlash"
>;

export function useQuickFlash(options: FlashOptions) {
  async function flashFirmware(path: string) {
    const port = usePortStore().selectedPort;
    if (!port) {
      throw new Error("NO_PORT");
    }

    const eraseAll = options.eraseBeforeFlash.value;
    if (eraseAll && !(await confirmErase(port, true))) return;
    if (usePortStore().selectedPort !== port) throw new Error("NO_PORT");

    await writeFlash(
      port,
      options.baudRate.value,
      [{ offset: "0x0", path }],
      {
        flashMode: options.spiMode.value,
        eraseAll,
      }
    );
  }

  return { flashFirmware };
}
