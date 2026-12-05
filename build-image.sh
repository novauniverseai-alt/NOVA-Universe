#!/usr/bin/env bash
# Сборка образа Alpine (32-бит x86 — v86 эмулирует только его) для NOVA VM.
# Запускать на Linux/macOS с Docker и git, с интернетом. НЕ проверялось в среде, где я это писал —
# при расхождении с вашей версией v86 сверяйтесь с её tools/docker/alpine и README.
set -euo pipefail
OUT="${1:-$PWD/alpine-out}"
V86_DIR="${V86_DIR:-$PWD/v86}"
HERE="$(cd "$(dirname "$0")" && pwd)"

[ -d "$V86_DIR" ] || git clone --depth 1 https://github.com/copy/v86 "$V86_DIR"
mkdir -p "$OUT"

cat > "$OUT/Dockerfile" <<'DOCKER'
FROM --platform=linux/386 i386/alpine:3.20
RUN apk add --no-cache linux-virt mkinitfs busybox \
      python3 py3-flask py3-flask-cors py3-requests \
      git sqlite py3-pypdf py3-openpyxl py3-pillow nodejs npm
# корень — 9p: нужны модули virtio/9p в initramfs
RUN echo 'features="base virtio 9p"' > /etc/mkinitfs/mkinitfs.conf && \
    mkinitfs -o /boot/initramfs-virt $(ls /lib/modules)
RUN mkdir -p /opt/nova/io /opt/nova/workspace /tmp && \
    printf '%s\n' \
      '::sysinit:/bin/mount -t proc proc /proc' \
      '::sysinit:/bin/mount -t sysfs sys /sys' \
      '::sysinit:/bin/mount -t devtmpfs dev /dev' \
      '::sysinit:/bin/mount -t tmpfs tmp /tmp' \
      '::sysinit:/bin/hostname nova' \
      'ttyS0::respawn:/usr/bin/python3 -u /opt/nova/nova_bridge.py' \
      '::ctrlaltdel:/sbin/reboot' > /etc/inittab
COPY nova_bridge.py /opt/nova/nova_bridge.py
DOCKER
cp "$HERE/nova_bridge.py" "$OUT/nova_bridge.py"

docker build --platform=linux/386 -t nova-alpine "$OUT"
CID=$(docker create --platform=linux/386 nova-alpine)
rm -rf "$OUT/rootfs" && mkdir -p "$OUT/rootfs"
docker export "$CID" | tar -x -C "$OUT/rootfs" && docker rm "$CID" >/dev/null

# ядро для v86 — из образа; fs.json + плоская папка файлов — штатными утилитами v86
cp "$OUT/rootfs/boot/vmlinuz-virt" "$OUT/bzImage"
cp "$OUT/rootfs/boot/initramfs-virt" "$OUT/initramfs"
python3 "$V86_DIR/tools/fs2json.py" --out "$OUT/fs.json" "$OUT/rootfs"
mkdir -p "$OUT/flat"
python3 "$V86_DIR/tools/copy-to-sha256.py" "$OUT/rootfs" "$OUT/flat"

cat <<MSG

Готово. Положите в папку vm/ рядом с index.html:
  $OUT/bzImage      → vm/alpine/bzImage
  $OUT/fs.json      → vm/alpine/fs.json
  $OUT/flat/        → vm/alpine/flat/
а из сборки v86 (npm i v86 или https://github.com/copy/v86/releases):
  libv86.js, v86.wasm → vm/
  seabios.bin, vgabios.bin (из v86/bios/) → vm/
MSG
