import { Modal } from "ant-design-vue";
import i18n from "@/locales/i18n";

export function confirmErase(port: string, writing: boolean): Promise<boolean> {
  const { t } = i18n.global;
  return new Promise((resolve) => {
    Modal.confirm({
      title: t("flash.eraseAllFlash"),
      content: t("workspace.confirm", { port }),
      okType: "danger",
      okText: t(writing ? "workspace.eraseWrite" : "flash.eraseAllFlash"),
      cancelText: t("flash.mergeNameCancel"),
      autoFocusButton: "cancel",
      onOk: () => resolve(true),
      onCancel: () => resolve(false),
      afterClose: () => resolve(false),
    });
  });
}
