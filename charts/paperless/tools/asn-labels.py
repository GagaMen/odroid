#!/usr/bin/env python3
"""Print archive serial number (ASN) labels for paperless-ngx.

Writes a PDF for Avery Zweckform L4731REV sheets (A4, 7 x 27 labels of
25.4 x 10 mm). Each label carries a QR code with the ASN, e.g. ASN00042, and
the number in plain text. Stuck on the first page of a paper original, the
code is read while the scan is consumed and fills in the document's ASN.

Usage:
  asn-labels.py                            one sheet, ASN00001 to ASN00189
  asn-labels.py --start 190 --sheets 2     two sheets, continuing at 190
  asn-labels.py --outline                  draws the label borders, for a
                                           test print on plain paper

Print at actual size (100 %, no "fit to page"). If the codes sit off the
labels, measure the offset on a plain-paper print and pass it with
--offset-x/--offset-y; positive values move right and down.

The script prints the start number for the next sheet. Continue from there
rather than from paperless's highest ASN: labels that are printed but not yet
used still carry the numbers in between.
"""
import argparse
import sys
import zlib
from pathlib import Path

# --- Sheet geometry, Avery Zweckform L4731REV (mm) ---------------------------
PAGE_W, PAGE_H = 210.0, 297.0
COLS, ROWS = 7, 27
LABEL_W, LABEL_H = 25.4, 10.0
PITCH_X, PITCH_Y = 27.9, 10.0  # label width plus the 2.5 mm gap between columns
LEFT = (PAGE_W - (COLS - 1) * PITCH_X - LABEL_W) / 2  # 8.6, grid centred
TOP = 13.0  # measured on a sheet: 13 mm above the grid, 14 mm below

# --- Label layout (mm, relative to the label's top-left corner) --------------
QR_SIZE = 8.0  # 21 modules of 0.38 mm: about 4.5 pixels each at 300 dpi
QR_X, QR_Y = 1.2, (LABEL_H - QR_SIZE) / 2
# 2 mm, five modules: the text stays outside the code's quiet zone
TEXT_X = QR_X + QR_SIZE + 2.0
PREFIX_BASELINE, PREFIX_PT = 4.2, 6
NUMBER_BASELINE, NUMBER_PT = 8.0, 10

PT_PER_MM = 72 / 25.4


# --- QR code, version 1 (21 x 21), alphanumeric mode --------------------------
# Version 1 holds up to 25 alphanumeric characters, far more than an ASN needs.
# The strongest error correction level that fits is used, since the codes are
# small and a scanner may smudge or skew them.
QR_ALPHANUMERIC = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:"
QR_SIZE_MODULES = 21
# level: (data codewords, error correction codewords, format bits)
QR_LEVELS = {"H": (9, 17, 2), "Q": (13, 13, 3), "M": (16, 10, 0), "L": (19, 7, 1)}


def gf_mul(x, y):
    z = 0
    for i in reversed(range(8)):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        z ^= ((y >> i) & 1) * x
    return z


def rs_divisor(degree):
    result = [0] * (degree - 1) + [1]
    root = 1
    for _ in range(degree):
        for j in range(degree):
            result[j] = gf_mul(result[j], root)
            if j + 1 < degree:
                result[j] ^= result[j + 1]
        root = gf_mul(root, 0x02)
    return result


def rs_remainder(data, divisor):
    result = [0] * len(divisor)
    for byte in data:
        factor = byte ^ result.pop(0)
        result.append(0)
        for i, coef in enumerate(divisor):
            result[i] ^= gf_mul(coef, factor)
    return result


def qr_codewords(text):
    for level, (data_len, ecc_len, format_bits) in QR_LEVELS.items():
        if 13 + 11 * (len(text) // 2) + 6 * (len(text) % 2) <= data_len * 8:
            break
    else:
        sys.exit(f"too long for a version 1 QR code: {text!r}")

    bits = []

    def put(value, length):
        bits.extend((value >> i) & 1 for i in reversed(range(length)))

    put(0b0010, 4)  # alphanumeric mode
    put(len(text), 9)
    values = [QR_ALPHANUMERIC.index(c) for c in text]
    for i in range(0, len(values) - 1, 2):
        put(values[i] * 45 + values[i + 1], 11)
    if len(values) % 2:
        put(values[-1], 6)
    capacity = data_len * 8
    put(0, min(4, capacity - len(bits)))  # terminator
    put(0, -len(bits) % 8)
    data = [int("".join(map(str, bits[i:i + 8])), 2) for i in range(0, len(bits), 8)]
    pad = 0xEC
    while len(data) < data_len:
        data.append(pad)
        pad ^= 0xEC ^ 0x11
    return data + rs_remainder(data, rs_divisor(ecc_len)), format_bits


QR_MASKS = [
    lambda x, y: (x + y) % 2 == 0,
    lambda x, y: y % 2 == 0,
    lambda x, y: x % 3 == 0,
    lambda x, y: (x + y) % 3 == 0,
    lambda x, y: (x // 3 + y // 2) % 2 == 0,
    lambda x, y: x * y % 2 + x * y % 3 == 0,
    lambda x, y: (x * y % 2 + x * y % 3) % 2 == 0,
    lambda x, y: ((x + y) % 2 + x * y % 3) % 2 == 0,
]


def qr_penalty(modules):
    n = len(modules)
    lines = ["".join("1" if m else "0" for m in row) for row in modules]
    lines += ["".join("1" if modules[y][x] else "0" for y in range(n)) for x in range(n)]
    score = 0
    for line in lines:
        run = 1
        for a, b in zip(line, line[1:] + "x"):
            if a == b:
                run += 1
            else:
                if run >= 5:
                    score += run - 2
                run = 1
        score += 40 * (line.count("10111010000") + line.count("00001011101"))
    for y in range(n - 1):
        for x in range(n - 1):
            if modules[y][x] == modules[y][x + 1] == modules[y + 1][x] == modules[y + 1][x + 1]:
                score += 3
    dark = sum(map(sum, modules))
    score += 10 * int(abs(dark * 100 / (n * n) - 50) // 5)
    return score


def qr_matrix(text):
    """Returns the modules as rows of booleans, True for dark."""
    n = QR_SIZE_MODULES
    codewords, level_bits = qr_codewords(text)
    modules = [[False] * n for _ in range(n)]
    function = [[False] * n for _ in range(n)]

    def fn(x, y, dark):
        modules[y][x] = dark
        function[y][x] = True

    for i in range(n):  # timing patterns
        fn(6, i, i % 2 == 0)
        fn(i, 6, i % 2 == 0)
    for cx, cy in ((3, 3), (n - 4, 3), (3, n - 4)):  # finders with separators
        for dy in range(-4, 5):
            for dx in range(-4, 5):
                if 0 <= cx + dx < n and 0 <= cy + dy < n:
                    fn(cx + dx, cy + dy, max(abs(dx), abs(dy)) not in (2, 4))

    def format_bits(mask):
        data = level_bits << 3 | mask
        rem = data
        for _ in range(10):
            rem = (rem << 1) ^ ((rem >> 9) * 0x537)
        bits = (data << 10 | rem) ^ 0x5412
        bit = [(bits >> i) & 1 == 1 for i in range(15)]
        for i in range(6):
            fn(8, i, bit[i])
        fn(8, 7, bit[6])
        fn(8, 8, bit[7])
        fn(7, 8, bit[8])
        for i in range(9, 15):
            fn(14 - i, 8, bit[i])
        for i in range(8):
            fn(n - 1 - i, 8, bit[i])
        for i in range(8, 15):
            fn(8, n - 15 + i, bit[i])
        fn(8, n - 8, True)  # always dark

    format_bits(0)  # reserves the format areas before the data goes in

    i = 0
    total = len(codewords) * 8
    for right in range(n - 1, 0, -2):
        if right <= 6:
            right -= 1  # skips the vertical timing pattern
        upward = (right + 1) & 2 == 0
        for vert in range(n):
            y = n - 1 - vert if upward else vert
            for x in (right, right - 1):
                if not function[y][x] and i < total:
                    modules[y][x] = (codewords[i >> 3] >> (7 - (i & 7))) & 1 == 1
                    i += 1

    best = None
    for mask, rule in enumerate(QR_MASKS):
        for y in range(n):
            for x in range(n):
                if not function[y][x] and rule(x, y):
                    modules[y][x] = not modules[y][x]
        format_bits(mask)
        score = qr_penalty(modules)
        if best is None or score < best[0]:
            best = (score, mask, [row[:] for row in modules])
        for y in range(n):  # undo the mask
            for x in range(n):
                if not function[y][x] and rule(x, y):
                    modules[y][x] = not modules[y][x]
    return best[2]


# --- PDF ---------------------------------------------------------------------
def pdf_text(s):
    return s.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")


def label_ops(x, y_top, prefix, number_text, outline):
    """PDF operators for one label; x and y_top in mm from the page's top-left."""

    def pt_x(mm):
        return mm * PT_PER_MM

    def pt_y(mm_from_top):
        return (PAGE_H - mm_from_top) * PT_PER_MM

    ops = []
    if outline:
        ops.append(
            f"0.3 w {pt_x(x):.2f} {pt_y(y_top + LABEL_H):.2f} "
            f"{pt_x(LABEL_W):.2f} {pt_x(LABEL_H):.2f} re S"
        )
    module = QR_SIZE / QR_SIZE_MODULES
    for row, cells in enumerate(qr_matrix(prefix + number_text)):
        col = 0
        while col < QR_SIZE_MODULES:  # one rectangle per run of dark modules
            if not cells[col]:
                col += 1
                continue
            start = col
            while col < QR_SIZE_MODULES and cells[col]:
                col += 1
            ops.append(
                f"{pt_x(x + QR_X + start * module):.3f} "
                f"{pt_y(y_top + QR_Y + (row + 1) * module):.3f} "
                f"{pt_x((col - start) * module):.3f} {pt_x(module):.3f} re"
            )
    ops.append("f")
    ops.append(
        f"BT /F1 {PREFIX_PT} Tf {pt_x(x + TEXT_X):.2f} {pt_y(y_top + PREFIX_BASELINE):.2f} Td "
        f"({pdf_text(prefix)}) Tj ET"
    )
    ops.append(
        f"BT /F2 {NUMBER_PT} Tf {pt_x(x + TEXT_X):.2f} {pt_y(y_top + NUMBER_BASELINE):.2f} Td "
        f"({pdf_text(number_text)}) Tj ET"
    )
    return ops


def write_pdf(path, pages):
    """pages: one list of PDF operators per page."""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        None,  # page tree, filled in below
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
    ]
    kids = []
    for ops in pages:
        stream = zlib.compress("\n".join(ops).encode("latin-1"))
        objects.append(
            b"<< /Length %d /Filter /FlateDecode >>\nstream\n" % len(stream)
            + stream
            + b"\nendstream"
        )
        content_ref = len(objects)
        objects.append(
            (
                "<< /Type /Page /Parent 2 0 R "
                f"/MediaBox [0 0 {PAGE_W * PT_PER_MM:.3f} {PAGE_H * PT_PER_MM:.3f}] "
                "/Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> "
                f"/Contents {content_ref} 0 R >>"
            ).encode()
        )
        kids.append(f"{len(objects)} 0 R")
    objects[1] = f"<< /Type /Pages /Kids [{' '.join(kids)}] /Count {len(kids)} >>".encode()

    out = bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % number + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    for offset in offsets:
        out += b"%010d 00000 n \n" % offset
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref,
    )
    Path(path).write_bytes(out)


def main():
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--start", type=int, default=1, help="first ASN (default 1)")
    parser.add_argument("--sheets", type=int, default=1, help="number of sheets (default 1)")
    parser.add_argument(
        "--prefix", default="ASN",
        help="ASN prefix, as paperless's PAPERLESS_CONSUMER_ASN_BARCODE_PREFIX (default ASN)",
    )
    parser.add_argument("--digits", type=int, default=5, help="zero-padded width (default 5)")
    parser.add_argument("--offset-x", type=float, default=0.0, help="shift right in mm")
    parser.add_argument("--offset-y", type=float, default=0.0, help="shift down in mm")
    parser.add_argument("--outline", action="store_true", help="draw the label borders")
    parser.add_argument("-o", "--output", type=Path, help="default: asn-<first>-<last>.pdf")
    args = parser.parse_args()

    if args.start < 1 or args.sheets < 1:
        sys.exit("--start and --sheets must be at least 1")
    bad = sorted(set(args.prefix) - set(QR_ALPHANUMERIC))
    if bad:
        sys.exit(f"--prefix may only use 0-9, A-Z, space and $%*+-./: (not {''.join(bad)!r})")

    first = args.start
    last = first + args.sheets * COLS * ROWS - 1
    output = args.output or Path(f"asn-{first:0{args.digits}d}-{last:0{args.digits}d}.pdf")

    pages = []
    number = first
    for _ in range(args.sheets):
        ops = []
        for row in range(ROWS):
            for col in range(COLS):
                ops += label_ops(
                    LEFT + col * PITCH_X + args.offset_x,
                    TOP + row * PITCH_Y + args.offset_y,
                    args.prefix,
                    f"{number:0{args.digits}d}",
                    args.outline,
                )
                number += 1
        pages.append(ops)
    write_pdf(output, pages)

    print(
        f"{last - first + 1} labels, {args.prefix}{first:0{args.digits}d} to "
        f"{args.prefix}{last:0{args.digits}d} -> {output}"
    )
    print(f"next sheet: --start {last + 1}")


if __name__ == "__main__":
    main()
