#!/usr/bin/env python3
"""
pack.py STAGE_DIR OUT_DIR [--part-mb 90]

Упаковывает готовые файлы (v86 + образ Alpine) в формат, который скачивает установщик NOVA:
  OUT_DIR/manifest.json            описание: список файлов [путь, размер], части пакета, версия
  OUT_DIR/nova-alpine.pack.gz.000…  один gzip-поток из склеенных файлов, порезанный на части ≤ part-mb МБ
                                   (у GitHub Pages лимит 100 МБ на файл)
"""
import gzip, hashlib, json, os, sys

def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    part_mb = 90
    if "--part-mb" in sys.argv:
        part_mb = int(sys.argv[sys.argv.index("--part-mb") + 1]); args = [a for a in args if a != str(part_mb)]
    stage, out = args[0], args[1]
    os.makedirs(out, exist_ok=True)

    files = []
    for root, _, names in os.walk(stage):
        for n in names:
            full = os.path.join(root, n)
            files.append((os.path.relpath(full, stage).replace(os.sep, "/"), os.path.getsize(full), full))
    files.sort()
    if not files:
        sys.exit("В STAGE_DIR нет файлов")

    tmp = os.path.join(out, "pack.tmp.gz")
    with gzip.open(tmp, "wb", compresslevel=9) as gz:
        for _, _, full in files:
            with open(full, "rb") as f:
                while True:
                    b = f.read(1 << 20)
                    if not b: break
                    gz.write(b)

    limit = part_mb * 1024 * 1024
    parts = []
    with open(tmp, "rb") as f:
        i = 0
        while True:
            chunk = f.read(limit)
            if not chunk: break
            name = f"nova-alpine.pack.gz.{i:03d}"
            with open(os.path.join(out, name), "wb") as o: o.write(chunk)
            parts.append({"file": name, "bytes": len(chunk)}); i += 1
    os.remove(tmp)

    version = hashlib.sha256("\n".join(f"{p}:{s}" for p, s, _ in files).encode()).hexdigest()[:12]
    manifest = {
        "format": 1, "version": version,
        "files": [[p, s] for p, s, _ in files],
        "unpacked_bytes": sum(s for _, s, _ in files),
        "pack_bytes": sum(p["bytes"] for p in parts),
        "parts": parts,
    }
    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False)
    print(f"files={len(files)} unpacked={manifest['unpacked_bytes']/1e6:.1f}MB pack={manifest['pack_bytes']/1e6:.1f}MB parts={len(parts)} version={version}")

main()
