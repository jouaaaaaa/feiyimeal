#!/usr/bin/env bash
set -Eeuo pipefail
umask 022

service=xunwei-feiyi
target=/opt/xunwei-feiyi
env_file=/etc/xunwei-feiyi.env
unit_file=/etc/systemd/system/xunwei-feiyi.service
source_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
release=""
link_tmp=""
activated=0
previous_release=""
previous_unit=""

die() { printf '%s\n' "$*" >&2; exit 1; }

cleanup() {
  if [[ -n "$link_tmp" ]]; then rm -f -- "$link_tmp"; fi
  if [[ -n "$release" && "$activated" == 0 ]]; then rm -rf -- "$release"; fi
  if [[ -n "$previous_unit" ]]; then rm -f -- "$previous_unit"; fi
}
trap cleanup EXIT

[[ "$EUID" == 0 ]] || die "请运行 sudo bash install.sh。"
[[ -d /run/systemd/system ]] || die "此脚本需要由 systemd 管理的 Linux；本地可使用 python3 app.py。"
[[ -f "$source_dir/app.py" && -f "$source_dir/deploy/$service.service" ]] || die "请先解压源代码或用 git clone 获取完整目录。"
[[ -x /usr/bin/python3 ]] && /usr/bin/python3 -c 'import sys; raise SystemExit(sys.version_info < (3, 10))' ||
  die "请安装 /usr/bin/python3，版本需为 3.10 或更高。"
for command in curl flock install useradd getent; do
  command -v "$command" >/dev/null || die "缺少命令 $command。请先安装系统依赖。"
done

install -d -m 0755 "$target" "$target/releases"
exec 9>"$target/.install.lock"
flock -n 9 || die "另一个安装任务正在运行。"
if [[ ! -L "$target/current" && -e "$target/current" ]]; then die "安装目录的 current 已被其他文件占用。"; fi
if [[ -L "$target/current" ]]; then previous_release="$(readlink -- "$target/current")"; fi

if ! getent passwd "$service" >/dev/null; then
  useradd --system --user-group --no-create-home --shell /usr/sbin/nologin "$service"
fi
if [[ ! -e "$env_file" ]]; then install -m 0600 "$source_dir/.env.example" "$env_file"; fi

release="$(mktemp -d "$target/releases/$(date -u +%Y%m%dT%H%M%S)-XXXXXX")"
chmod 0755 "$release"
install -m 0644 "$source_dir/app.py" "$source_dir/rules.py" "$release/"
cp -R -- "$source_dir/data" "$source_dir/web" "$release/"
find "$release" -type d -exec chmod 0755 {} +
find "$release" -type f -exec chmod 0644 {} +
/usr/bin/python3 -m py_compile "$release/app.py" "$release/rules.py"

if [[ -f "$unit_file" ]]; then
  previous_unit="$(mktemp "$target/.unit-XXXXXX")"
  cp -- "$unit_file" "$previous_unit"
fi
install -m 0644 "$source_dir/deploy/$service.service" "$unit_file"
link_tmp="$target/.next-$$"
ln -s -- "$release" "$link_tmp"
mv -Tf -- "$link_tmp" "$target/current"

healthy=0
if systemctl daemon-reload && systemctl restart "$service"; then
  for _ in {1..15}; do
    if systemctl is-active --quiet "$service" && curl -fsS --max-time 2 http://127.0.0.1:8088/api/health | /usr/bin/python3 -c 'import json,sys; sys.exit(json.load(sys.stdin) != {"ok": True})' 2>/dev/null; then
      healthy=1
      break
    fi
    sleep 1
  done
fi

if [[ "$healthy" == 0 ]]; then
  systemctl stop "$service" || true
  if [[ -n "$previous_release" ]]; then
    ln -s -- "$previous_release" "$link_tmp"
    mv -Tf -- "$link_tmp" "$target/current"
    if [[ -n "$previous_unit" ]]; then install -m 0644 "$previous_unit" "$unit_file"; fi
    systemctl daemon-reload || true
    systemctl start "$service" || true
    die "新版本未通过健康检查，已恢复旧版本链接。运行 sudo journalctl -u $service -n 50 查看日志。"
  fi
  rm -f -- "$target/current" "$unit_file"
  systemctl daemon-reload || true
  die "服务未通过健康检查。运行 sudo journalctl -u $service -n 50 查看日志。"
fi

activated=1
systemctl enable "$service"
printf '寻味非遗已启动。宝塔反向代理地址为 http://127.0.0.1:8088\n'
