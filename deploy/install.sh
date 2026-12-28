#!/bin/sh
set -eu
umask 022

# 只接收由本地打包脚本上传的独立版本目录，保留旧版本便于回切。
src=$(pwd)
version=$1
case "$version" in ''|*[!0-9-]*) echo 'Invalid release name' >&2; exit 2;; esac
base=/opt/aaa-wargame
dest="$base/releases/$version"
test ! -e "$dest"
install -d -m 755 "$base" "$base/releases" "$dest" "$dest/web"
install -m 755 "$src/wargame" "$dest/wargame"
cp -R "$src/web/." "$dest/web/"
find "$dest/web" -type d -exec chmod 755 {} +
find "$dest/web" -type f -exec chmod 644 {} +
test -f "$dest/web/index.html"
test -f "$dest/web/marne.png"
service=/etc/systemd/system/aaa-wargame.service
if [ -f "$service" ]; then
    cmp "$src/aaa-wargame.service" "$service"
else
    install -m 644 "$src/aaa-wargame.service" "$service"
fi
previous=$(readlink "$base/current" || true)
ln -s "$dest" "$base/next-$version"
mv -Tf "$base/next-$version" "$base/current"
systemctl daemon-reload
systemctl enable aaa-wargame.service
systemctl restart aaa-wargame.service
if ! curl -fsS --retry 4 --retry-connrefused --retry-delay 1 http://127.0.0.1:19146/api/health; then
    if [ -n "$previous" ]; then
        ln -s "$previous" "$base/revert-$version"
        mv -Tf "$base/revert-$version" "$base/current"
        systemctl restart aaa-wargame.service
    fi
    echo 'Failed service health check' >&2
    exit 1
fi
printf '\nRelease %s started.\n' "$version"
