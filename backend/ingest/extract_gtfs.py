"""
Rebuild bus.zip from its split parts (if needed), extract every GTFS member,
and verify each one against the CRC-32 stored in the ZIP.

- Original files are never modified. Extraction writes into data/gtfs/.
- If a member fails its CRC (e.g. a corrupted part), it is NOT written under
  its real name. For stop_times.txt only, the longest prefix of rows that
  are syntactically valid is salvaged into stop_times.recovered.txt, with the
  final (possibly truncated) trip dropped. build_db.py prefers the real
  stop_times.txt whenever it exists.

Usage:
    python -m ingest.extract_gtfs --zip path/to/bus.zip
    python -m ingest.extract_gtfs --parts p00 p01 p02 ... (in order)
"""
import argparse
import re
import struct
import sys
import zipfile
import zlib
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "data" / "gtfs"
ROW = re.compile(rb"^[^,\n]+,\d{1,2}:\d\d:\d\d,\d{1,2}:\d\d:\d\d,[^,\n]+,\d+,[0-9.]*,[01]?\r?\n$")


def _data_start(f, off):
    f.seek(off)
    h = f.read(30)
    if len(h) < 30 or h[:4] != b"PK\x03\x04":
        return None
    n, m = struct.unpack("<HH", h[26:30])
    return off + 30 + n + m


def extract(zip_path: Path, out: Path = OUT):
    out.mkdir(parents=True, exist_ok=True)
    z = zipfile.ZipFile(zip_path)
    # zipfile reports offsets shifted by any size mismatch before the central
    # directory; try both the recorded and the shifted position.
    cd_shift = z.infolist()[0].header_offset if z.infolist() else 0
    report = []
    with open(zip_path, "rb") as f:
        for info in z.infolist():
            start = _data_start(f, info.header_offset - cd_shift) or _data_start(f, info.header_offset)
            if start is None:
                report.append((info.filename, "header not found", 0, info.file_size))
                continue
            f.seek(start)
            d = zlib.decompressobj(-15) if info.compress_type == 8 else None
            remaining, crc, total = info.compress_size, 0, 0
            tmp = out / (info.filename + ".tmp")
            err = None
            with open(tmp, "wb") as o:
                try:
                    while remaining:
                        c = f.read(min(1 << 20, remaining))
                        remaining -= len(c)
                        b = d.decompress(c) if d else c
                        o.write(b)
                        total += len(b)
                        crc = zlib.crc32(b, crc)
                except zlib.error as e:
                    err = str(e)
            ok = err is None and crc == info.CRC and total == info.file_size
            if ok:
                tmp.replace(out / info.filename)
                report.append((info.filename, "OK (CRC verified)", total, info.file_size))
            elif info.filename == "stop_times.txt":
                rows, trips = _salvage_stop_times(tmp, out / "stop_times.recovered.txt")
                tmp.unlink()
                report.append((info.filename, f"CORRUPT – salvaged {rows:,} valid rows / {trips:,} complete trips "
                                              f"into stop_times.recovered.txt", total, info.file_size))
            else:
                tmp.unlink()
                report.append((info.filename, f"CORRUPT ({err or 'CRC mismatch'}) – not extracted", total, info.file_size))
    for name, status, got, exp in report:
        print(f"{name:22} {status}  [{got:,}/{exp:,} bytes]")
    return report


def _salvage_stop_times(src: Path, dst: Path):
    rows, last_trip, buf = 0, None, []
    with open(src, "rb") as f, open(dst, "wb") as o:
        o.write(f.readline())
        for line in f:
            if not ROW.match(line):
                break
            trip = line.split(b",", 1)[0]
            if trip != last_trip and buf:
                o.writelines(buf)
                rows += len(buf)
                buf = []
            last_trip = trip
            buf.append(line)
        # the last trip may be cut off by the corruption: drop it
    trips = 0
    with open(dst, "rb") as f:
        next(f)
        prev = None
        for line in f:
            t = line.split(b",", 1)[0]
            if t != prev:
                trips += 1
                prev = t
    return rows, trips


def join_parts(parts, dest: Path):
    dest.parent.mkdir(parents=True, exist_ok=True)
    with open(dest, "wb") as o:
        for p in parts:
            o.write(Path(p).read_bytes())
    return dest


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--zip")
    ap.add_argument("--parts", nargs="+", help="split parts in order (part00 part01 ...)")
    ap.add_argument("--out", default=str(OUT))
    a = ap.parse_args()
    if not a.zip and not a.parts:
        sys.exit("give --zip or --parts")
    for f in ([a.zip] if a.zip else a.parts):
        if not Path(f).is_file():
            sys.exit(f"ERROR: file not found: {f}\nUse the real location of your bus.zip (or its parts).")
    zp = Path(a.zip) if a.zip else join_parts(a.parts, Path(a.out).parent / "bus.zip")
    extract(zp, Path(a.out))
