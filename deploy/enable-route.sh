#!/bin/sh
set -eu
# 仅向现有站点引入单独的游戏路由，配置检查失败时还原原文件。
src=$(pwd)
site=$1
anchor=$2
version=$3
snippet=/etc/nginx/snippets/aaa-wargame.conf
line="    include $snippet;"
test -f "$site"
if grep -Fqx "$line" "$site"; then
    cmp "$src/aaa-wargame.conf" "$snippet"
    nginx -t
    exit 0
fi
test ! -e "$snippet"
test "$(grep -Fxc "$anchor" "$site")" = 1
backup="/opt/aaa-wargame/nginx-before-$version.conf"
test ! -e "$backup"
install -m 600 "$site" "$backup"
install -m 644 "$src/aaa-wargame.conf" "$snippet"
python3 - "$site" "$anchor" "$line" <<'PY'
import pathlib,sys
p=pathlib.Path(sys.argv[1])
content=p.read_bytes()
anchor=sys.argv[2].encode()+b"\n"
assert content.count(anchor)==1
p.write_bytes(content.replace(anchor,anchor+sys.argv[3].encode()+b"\n"))
PY
if ! nginx -t || ! systemctl reload nginx; then
    cat "$backup" > "$site"
    echo 'Nginx activation failed. Restored the original site.' >&2
    exit 1
fi
echo 'Game location activated.'
