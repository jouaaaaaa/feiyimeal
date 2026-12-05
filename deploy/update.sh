#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

target=/opt/xunwei-feiyi
remote=https://github.com/jouaaaaaa/feiyimeal.git
repo="$target/update-repository"
rejected="$target/.rejected-revision"
die() { printf '%s\n' "$*" >&2; exit 1; }

[[ "$EUID" == 0 ]] || die "请以 root 运行更新服务。"
[[ "$#" == 0 || ( "$#" == 1 && "$1" == "--retry" ) ]] || die "用法：update.sh [--retry]"
exec 8>"$target/.update.lock"
flock -n 8 || die "安装或更新正在运行。"

if [[ ! -d "$repo/objects" ]]; then
  git init --bare --quiet "$repo"
fi
export GIT_TERMINAL_PROMPT=0
git_repo() { git --git-dir="$repo" "$@"; }
timeout 100 git --git-dir="$repo" fetch --no-tags --quiet "$remote" refs/heads/main:refs/remotes/github/main
candidate="$(git_repo rev-parse 'refs/remotes/github/main^{commit}')"
current="$(cat "$target/current/.git-revision" 2>/dev/null || true)"
if [[ "$candidate" == "$current" ]]; then
  printf '当前已是最新版本 %s\n' "$candidate"
  exit 0
fi
if [[ -n "$current" ]] && ! git_repo merge-base --is-ancestor "$current" "$candidate"; then
  die "GitHub main 不是当前版本的快进更新。保留现有版本。"
fi
if [[ "$#" == 0 && -f "$rejected" && "$(cat "$rejected")" == "$candidate" ]]; then
  printf '提交 %s 上次部署失败，等待新提交或手动重试。\n' "$candidate"
  exit 0
fi

# Keep the updated on-disk payload to ordinary files/directories.
payload=(app.py rules.py community.py catalog_admin.py data web)
if git_repo ls-tree -r "$candidate" -- "${payload[@]}" | awk '$1 !~ /^100(644|755)$/ {found=1} END { exit !found }'; then
  die "更新包包含不支持的文件类型。"
fi
snapshot="$(mktemp -d "$target/.candidate-XXXXXX")"
trap 'rm -rf -- "$snapshot"' EXIT
git_repo archive "$candidate" "${payload[@]}" | tar -xf - -C "$snapshot" --no-same-owner
printf '正在部署 GitHub main %s\n' "$candidate"
if /bin/bash "$target/bin/install.sh" --application "$snapshot" "$candidate"; then
  rm -f -- "$rejected"
else
  printf '%s\n' "$candidate" > "$rejected"
  die "部署未通过。请查看应用和自动更新日志。"
fi
