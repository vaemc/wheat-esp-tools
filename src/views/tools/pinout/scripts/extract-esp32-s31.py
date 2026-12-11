"""Extract ESP32-S31 pin data from the Chinese datasheet PDF.

Reads the pin overview, IO MUX, LP IO MUX and analog-function tables from
《ESP32-S31 系列芯片技术规格书》 and writes scripts/out/esp32-s31.json in the
same shape as the other chips (consumed by build-chips-data.cjs).

    python extract-esp32-s31.py [path-to-datasheet.pdf]
"""
from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import fitz

DEFAULT_PDF = Path(r"P:\Download\esp32-s31_datasheet_cn.pdf")
OUT = Path(__file__).resolve().parent / "out" / "esp32-s31.json"

TYPE_MAP = {"IO": "IO", "模拟": "Analog", "电源": "Power"}
RESET_RE = re.compile(
    r"^(IE|WPU|WPD|USB_PU|DRV=\d+)(, (IE|WPU|WPD|USB_PU|DRV=\d+))*$"
)
PIN_RE = re.compile(r"(?m)^(\d{1,2})\n([A-Z][A-Z0-9_/]*)\n(IO|模拟|电源)\n")


def clean_cell(value: str | None) -> str:
    if not value:
        return ""
    parts = [p for p in value.replace("\n", " ").split() if p.strip("_")]
    return "_".join(parts)


def parse_overview(doc: fitz.Document) -> dict[int, dict]:
    # Pages 18–20 (1-based). Stop before the footnote block.
    text = "\n".join(doc[i].get_text() for i in (17, 18, 19))
    cut = text.find("1. 加粗")
    if cut < 0:
        cut = text.find("1 加粗")
    if cut > 0:
        text = text[:cut]

    matches = list(PIN_RE.finditer(text))
    pins: dict[int, dict] = {}
    for idx, m in enumerate(matches):
        number = int(m.group(1))
        if number < 1 or number > 81:
            continue
        tail_end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        tail = text[m.end() : tail_end]
        supply = ""
        resets: list[str] = []
        for line in tail.splitlines():
            line = line.strip()
            if not line or line in {"IO MUX", "LP IO MUX", "模拟", "见下页"}:
                continue
            if line.startswith("VDD") and not supply:
                supply = line
                continue
            if RESET_RE.match(line):
                resets.append(line)
        pins[number] = {
            "number": number,
            "name": m.group(2),
            "type": TYPE_MAP[m.group(3)],
            "supply": supply,
            "resetAt": resets[0] if resets else "",
            "resetAfter": resets[1] if len(resets) > 1 else "",
        }
    return pins


def parse_iomux(doc: fitz.Document) -> dict[int, list[dict]]:
    out: dict[int, list[dict]] = {}
    # IO MUX table spans pages 23–25.
    for page_index in (22, 23, 24):
        for table in doc[page_index].find_tables().tables:
            for row in table.extract():
                cells = [clean_cell(c) for c in row]
                if not cells or not cells[0].isdigit():
                    continue
                number = int(cells[0])
                funcs = []
                # F0..F4 occupy columns 2..11 as (name, type) pairs.
                for fi in range(5):
                    name = cells[2 + fi * 2] if len(cells) > 2 + fi * 2 else ""
                    kind = cells[3 + fi * 2] if len(cells) > 3 + fi * 2 else ""
                    if name:
                        funcs.append({"f": f"F{fi}", "name": name, "type": kind or "I/O/T"})
                cnnt = cells[12] if len(cells) > 12 else ""
                if cnnt and cnnt not in {f["name"] for f in funcs}:
                    funcs.append({"f": "CNNT", "name": cnnt, "type": "CNNT"})
                out[number] = funcs
    return out


def parse_lpio(doc: fitz.Document) -> dict[int, list[dict]]:
    out: dict[int, list[dict]] = {}
    for table in doc[25].find_tables().tables:
        header = " ".join(clean_cell(c) for c in table.extract()[0])
        if "LP_IO" not in header and "LP" not in header:
            # Second table on the page is the LP IO MUX matrix; its header
            # row is the grouped title, the next row names the columns.
            rows = table.extract()
            if not rows or "序号" not in " ".join(c or "" for c in rows[0]):
                # fall through and still try numeric rows
                pass
        for row in table.extract():
            cells = [clean_cell(c) for c in row]
            if not cells or not cells[0].isdigit():
                continue
            number = int(cells[0])
            funcs = []
            # columns: pin, lp name, then F0 type F1 type F2 type F3 type
            for fi in range(4):
                name = cells[2 + fi * 2] if len(cells) > 2 + fi * 2 else ""
                kind = cells[3 + fi * 2] if len(cells) > 3 + fi * 2 else ""
                if name:
                    funcs.append({"f": f"F{fi}", "name": name, "type": kind or "I/O/T"})
            if funcs:
                out[number] = funcs
    return out


def parse_analog(doc: fitz.Document) -> dict[int, list[str]]:
    text = "\n".join(doc[i].get_text() for i in (26, 27))
    out: dict[int, list[str]] = {}
    for m in re.finditer(r"(?m)^(\d{1,2})\nGPIO\d+\n([A-Z][A-Z0-9_]+)\n", text):
        number = int(m.group(1))
        if 1 <= number <= 81:
            out.setdefault(number, []).append(m.group(2))
    return out


def main() -> None:
    pdf = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_PDF
    doc = fitz.open(pdf)
    overview = parse_overview(doc)
    iomux = parse_iomux(doc)
    lpio = parse_lpio(doc)
    analog = parse_analog(doc)

    missing = [n for n in range(1, 82) if n not in overview]
    if missing:
        raise SystemExit(f"pin overview missing numbers: {missing}")

    pins = []
    io_without_mux = []
    for n in range(1, 82):
        pin = overview[n]
        pin["iomux"] = iomux.get(n, [])
        pin["lpio"] = lpio.get(n, [])
        pin["analog"] = analog.get(n, [])
        if pin["type"] == "IO" and not pin["iomux"]:
            io_without_mux.append(n)
        pins.append(pin)

    if io_without_mux:
        raise SystemExit(f"IO pins without IO MUX: {io_without_mux}")

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(pins, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")

    print(f"wrote {OUT}")
    print(f"pins {len(pins)}")
    print(f"iomux {sum(1 for p in pins if p['iomux'])}")
    print(f"lpio {sum(1 for p in pins if p['lpio'])} pins {sorted(lpio)}")
    print(f"analog {sum(1 for p in pins if p['analog'])}")
    print("sample", json.dumps(pins[4], ensure_ascii=False))
    print("spics", json.dumps(pins[35], ensure_ascii=False))
    print("usb", json.dumps(pins[45], ensure_ascii=False))
    print("gnd", json.dumps(pins[80], ensure_ascii=False))


if __name__ == "__main__":
    main()
