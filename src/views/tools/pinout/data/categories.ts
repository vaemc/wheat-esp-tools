import type { PinInfo } from "../chips/types";

export interface Category {
  id: string;
  color: string;
  textColor: string;
  match: (pin: PinInfo) => boolean;
}

const containsAny = (haystack: string, needles: string[]) =>
  needles.some((n) => haystack.toUpperCase().includes(n.toUpperCase()));

const anyIomuxIncludes = (pin: PinInfo, needles: string[]) =>
  pin.iomux.some((f) => containsAny(f.name, needles));

const anyLpioIncludes = (pin: PinInfo, needles: string[]) =>
  pin.lpio.some((f) => containsAny(f.name, needles));

const anyAnalogIncludes = (pin: PinInfo, needles: string[]) =>
  pin.analog.some((a) => containsAny(a, needles));

export const CATEGORIES: Category[] = [
  {
    id: "boot",
    color: "#dc2626",
    textColor: "#ffffff",
    match: (p) => !!p.strapping,
  },
  {
    id: "power",
    color: "#f59e0b",
    textColor: "#1a1300",
    match: (p) =>
      p.type.includes("电源") ||
      /^Power/i.test(p.type) ||
      /^GND$/i.test(p.name) ||
      /^VDD/i.test(p.name) ||
      /^VBAT/i.test(p.name) ||
      /VDDO/i.test(p.name),
  },
  {
    id: "gpio",
    color: "#3b82f6",
    textColor: "#ffffff",
    match: (p) =>
      (p.type === "IO" || p.type.includes("IO")) &&
      !p.type.includes("专用") &&
      !/^VDD|^GND|^Power/i.test(p.type),
  },
  {
    id: "lp",
    color: "#14b8a6",
    textColor: "#ffffff",
    match: (p) => p.lpio.length > 0,
  },
  {
    id: "adc",
    color: "#22c55e",
    textColor: "#03200d",
    match: (p) => anyAnalogIncludes(p, ["ADC"]),
  },
  {
    id: "touch",
    color: "#a855f7",
    textColor: "#ffffff",
    match: (p) => anyAnalogIncludes(p, ["TOUCH"]),
  },
  {
    id: "uart",
    color: "#f97316",
    textColor: "#ffffff",
    match: (p) =>
      anyIomuxIncludes(p, ["UART"]) || anyLpioIncludes(p, ["LP_UART"]),
  },
  {
    id: "spi",
    color: "#0ea5e9",
    textColor: "#ffffff",
    match: (p) => anyIomuxIncludes(p, ["SPI"]),
  },
  {
    id: "jtag",
    color: "#eab308",
    textColor: "#1a1500",
    match: (p) => anyIomuxIncludes(p, ["MTCK", "MTDI", "MTMS", "MTDO"]),
  },
  {
    id: "usb",
    color: "#06b6d4",
    textColor: "#003035",
    match: (p) =>
      anyIomuxIncludes(p, ["USB"]) ||
      anyAnalogIncludes(p, ["USB"]) ||
      /^DM$|^DP$/i.test(p.name) ||
      /^USB_D[PM]$/i.test(p.name),
  },
  {
    id: "mipi",
    color: "#ec4899",
    textColor: "#ffffff",
    match: (p) =>
      /DSI|CSI|MIPI/i.test(p.name) || anyIomuxIncludes(p, ["MIPI"]),
  },
  {
    id: "flash",
    color: "#6366f1",
    textColor: "#ffffff",
    match: (p) =>
      /^FLASH/i.test(p.name) ||
      /PSRAM/i.test(p.name) ||
      /VDDO_FLASH|VDDO_PSRAM|VDD_FLASHIO/i.test(p.name),
  },
  {
    id: "gmac",
    color: "#84cc16",
    textColor: "#0a1100",
    match: (p) => anyIomuxIncludes(p, ["GMAC"]),
  },
  {
    id: "sdio",
    color: "#d946ef",
    textColor: "#ffffff",
    match: (p) => anyIomuxIncludes(p, ["SD1", "SDIO", "SD2_"]),
  },
  {
    id: "analog",
    color: "#ef4444",
    textColor: "#ffffff",
    match: (p) =>
      (p.type.includes("模拟") || /^Analog$/i.test(p.type)) &&
      !/^VDD|^GND/i.test(p.name),
  },
  {
    id: "comp",
    color: "#fb7185",
    textColor: "#ffffff",
    match: (p) => anyAnalogIncludes(p, ["ANA_COMP", "PAD_COMP"]),
  },
];

export const CATEGORY_BY_ID: Record<string, Category> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c])
);

/** Returns the primary category id for a pin (used for default coloring). */
export function primaryCategory(pin: PinInfo): string {
  if (CATEGORY_BY_ID.power!.match(pin)) return "power";
  if (CATEGORY_BY_ID.flash!.match(pin)) return "flash";
  if (CATEGORY_BY_ID.mipi!.match(pin)) return "mipi";
  if (CATEGORY_BY_ID.usb!.match(pin)) return "usb";
  if (CATEGORY_BY_ID.analog!.match(pin)) return "analog";
  if (CATEGORY_BY_ID.adc!.match(pin)) return "adc";
  if (CATEGORY_BY_ID.touch!.match(pin)) return "touch";
  if (CATEGORY_BY_ID.lp!.match(pin)) return "lp";
  if (CATEGORY_BY_ID.gpio!.match(pin)) return "gpio";
  return "gpio";
}

/** Returns ALL category ids that match a pin (used for filtering / chips). */
export function allCategories(pin: PinInfo): string[] {
  return CATEGORIES.filter((c) => c.match(pin)).map((c) => c.id);
}
