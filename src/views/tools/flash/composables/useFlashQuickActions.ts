import type { Ref } from "vue";
import { openFileInExplorer } from "@/utils/common";
import {
  eraseFlash as eraseFlashOp,
  readFlash,
  reportEspflashError,
} from "@/utils/espflash";
import { nowMs } from "@/utils/datetime";
import { joinTempWorkDir } from "@/utils/tempWorkDir";

/** 擦除整片 Flash、读取整片 Flash */
export function useFlashQuickActions(baudRate: Ref<string>) {
  async function eraseFlash(port: string) {
    try {
      await eraseFlashOp(port, baudRate.value);
    } catch (e) {
      reportEspflashError(e, "flash.flashFailed");
    }
  }

  async function readFlashAll(port: string) {
    try {
      const savePath = await joinTempWorkDir("firmware", `read-${nowMs()}.bin`);
      await readFlash(port, baudRate.value, "0", "ALL", savePath);
      await openFileInExplorer(savePath);
    } catch (e) {
      reportEspflashError(e, "flash.flashFailed");
    }
  }

  return {
    eraseFlash,
    readFlash: readFlashAll,
  };
}
