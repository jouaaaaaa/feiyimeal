#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

die() { printf '%s\n' "$*" >&2; exit 1; }

install_app() {
  export GIT_TERMINAL_PROMPT=0
  timeout 120 git clone --quiet --single-branch --branch main -- "$remote" "$work/source"
  local commit
  commit="$(git -C "$work/source" rev-parse HEAD)"
  /bin/bash "$work/source/install.sh" --commit "$commit"
}

install_timer() {
  install -d -m 0755 "$target/bin"
  install -m 0755 "$work/source/install.sh" "$target/bin/install.sh"
  install -m 0755 "$work/source/deploy/update.sh" "$target/bin/update.sh"
  install -m 0644 "$work/source/deploy/"xunwei-feiyi-update.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now xunwei-feiyi-update.timer
}

stage_nginx() {
  changed=1
  install -m 0644 "$work/site.conf" "$live_config"
  "$nginx" -T >"$work/new-nginx.conf" || die "Nginx 校验失败，正在恢复旧配置。"
  grep -Fxq "# configuration file $live_config:" "$work/new-nginx.conf" ||
    die "宝塔 Nginx 未包含站点配置目录。"
  "$nginx" -s reload || die "重载 Nginx 失败，正在恢复旧配置。"
}

render_nginx() {
  local chain="$1" key="$2"
  local ipv6=""
  if [[ -r /proc/sys/net/ipv6/conf/all/disable_ipv6 && "$(cat /proc/sys/net/ipv6/conf/all/disable_ipv6)" == 0 ]]; then
    ipv6=1
  fi
  {
    printf 'server {\n    listen 80;\n'
    if [[ -n "$ipv6" ]]; then printf '    listen [::]:80;\n'; fi
    printf '    server_name %s;\n' "$domain"
    if (( acme_site )); then
      cat <<NGINX
    location ^~ /.well-known/acme-challenge/ {
        root $acme_webroot;
        default_type text/plain;
        try_files \$uri =404;
    }
NGINX
    fi
    if [[ -n "$chain" ]]; then
      printf '    location / { return 301 https://%s$request_uri; }\n}\n' "$domain"
      printf 'server {\n    listen 443 ssl;\n'
      if [[ -n "$ipv6" ]]; then printf '    listen [::]:443 ssl;\n'; fi
      printf '    server_name %s;\n    ssl_certificate %s;\n    ssl_certificate_key %s;\n' "$domain" "$chain" "$key"
    fi
    cat <<'NGINX'
    location / {
        proxy_pass http://127.0.0.1:8088;
        proxy_http_version 1.1;
        proxy_set_header Host $http_host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_cache off;
    }
}
NGINX
  } >"$work/site.conf"
}

request_certificate() {
  local challenge="$acme_webroot/.well-known/acme-challenge"
  install -d -m 0755 "$acme_webroot" "$acme_webroot/.well-known" "$challenge"
  probe="$(mktemp "$challenge/feiyimeal-test-XXXXXX")"
  local token="${probe##*/}" response=""
  printf '%s' "$token" >"$probe"
  chmod 0644 "$probe"
  for _ in {1..6}; do
    response="$(curl --noproxy '*' -fsS --max-time 3 --resolve "$domain:80:127.0.0.1" \
      "http://$domain/.well-known/acme-challenge/$token" || true)"
    [[ "$response" != "$token" ]] || break
    sleep 1
  done
  [[ "$response" == "$token" ]] || die "HTTP-01 验证路径未生效，正在恢复旧 Nginx 配置。"
  rm -f -- "$probe"
  probe=""

  timeout 240 "$certbot" certonly --webroot -w "$acme_webroot" -d "$domain" \
    --cert-name "$domain" --email "$email" --agree-tos --non-interactive --keep-until-expiring \
    --config-dir "$acme_config" --work-dir "$acme_state/work" --logs-dir "$acme_state/logs" ||
      die "证书申请失败，请核对域名 DNS、公网 80 端口及 Certbot 日志。正在恢复旧 Nginx 配置。"
  [[ -s "$acme_chain" && -s "$acme_key" ]] || die "Certbot 未生成证书链或私钥。"
}

install_cert_timer() {
  install -m 0755 "$work/source/deploy/renew-cert.sh" "$target/bin/renew-cert.sh"
  printf '%s\n' "$domain" > /etc/xunwei-feiyi-acme.domain
  install -m 0644 "$work/source/deploy/"xunwei-feiyi-cert-renew.{service,timer} /etc/systemd/system/
  systemctl daemon-reload
  systemctl enable --now xunwei-feiyi-cert-renew.timer
}

main() {
  domain=""
  cert=""
  private_key=""
  email=""
  local updates_only=0 agree=0 acme_site=0
  probe=""
  while (( $# )); do
    case "$1" in
      --domain|--cert|--key|--email)
        [[ -n "${2:-}" ]] || die "参数 $1 缺少值。"
        case "$1" in
          --domain) domain="${2,,}" ;;
          --cert) cert="$2" ;;
          --key) private_key="$2" ;;
          --email) email="$2" ;;
        esac
        shift 2 ;;
      --agree-tos) agree=1; shift ;;
      --enable-updates) updates_only=1; shift ;;
      -h|--help)
        printf '用法：sudo bash install-baota.sh --domain food.example.com [--email admin@example.com --agree-tos | --cert /绝对路径/fullchain.pem --key /绝对路径/privkey.pem]\n已有部署：sudo bash install-baota.sh --enable-updates\n'
        return ;;
      *) die "未知参数：$1" ;;
    esac
  done

  local label='[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?'
  if (( ! updates_only )); then
    [[ "${#domain}" -le 253 && "$domain" =~ ^$label(\.$label)+$ && "$domain" =~ [a-z] ]] ||
      die "请使用 --domain 指定完整英文域名。中文域名使用 Punycode。"
  elif [[ -n "$domain$cert$private_key$email" || "$agree" == 1 ]]; then
    die "--enable-updates 独立使用，保留原域名配置。"
  fi
  [[ -z "$cert" && -z "$private_key" || -n "$cert" && -n "$private_key" ]] ||
    die "HTTPS 需要同时提供 --cert 和 --key。"
  if [[ -n "$email" || "$agree" == 1 ]]; then
    [[ "$email" =~ ^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$ && "$agree" == 1 && -z "$cert$private_key" ]] ||
      die "自动签发请同时使用 --email 和 --agree-tos，条款见 https://letsencrypt.org/repository/ 。"
  fi
  for path in "$cert" "$private_key"; do
    [[ -z "$path" || ( "$path" =~ ^/[a-zA-Z0-9_./-]+$ && -f "$path" && -r "$path" ) ]] ||
      die "证书和私钥必须是已存在的可读绝对路径，路径中请使用字母、数字、点、下划线或连字符。"
  done
  [[ "$EUID" == 0 && -d /run/systemd/system ]] || die "请在运行 systemd 的 Linux 宝塔终端中以 root 执行。"

  nginx=/www/server/nginx/sbin/nginx
  vhost=/www/server/panel/vhost/nginx
  target=/opt/xunwei-feiyi
  remote=https://github.com/jouaaaaaa/feiyimeal.git
  local acme_config=/etc/xunwei-feiyi-acme acme_state=/var/lib/xunwei-feiyi-acme
  local acme_webroot="$acme_state/webroot"
  local acme_chain="$acme_config/live/$domain/fullchain.pem"
  local acme_key="$acme_config/live/$domain/privkey.pem"
  local certbot=certbot
  if (( updates_only )); then
    [[ -L "$target/current" && -f /etc/systemd/system/xunwei-feiyi.service ]] ||
      die "未找到已有部署，请使用 --domain 完整安装。"
  else
    [[ -x "$nginx" && -d "$vhost" ]] || die "请先在宝塔软件商店安装并启动 Nginx。"
  fi

  local packages=()
  command -v curl >/dev/null || packages+=(curl)
  command -v git >/dev/null || packages+=(git)
  command -v flock >/dev/null || packages+=(util-linux)
  [[ -x /usr/bin/python3 ]] || packages+=(python3)
  if [[ -n "$email" ]] && ! command -v certbot >/dev/null; then
    if [[ -x /snap/bin/certbot ]]; then
      certbot=/snap/bin/certbot
    else
      packages+=(certbot)
    fi
  fi
  if (( ${#packages[@]} )); then
    command -v apt-get >/dev/null || die "请先用系统包管理器安装：${packages[*]}。"
    apt-get update
    apt-get install -y "${packages[@]}"
  fi
  /usr/bin/python3 -c 'import sys; sys.exit(sys.version_info < (3, 10))' || die "需要 Python 3.10 或更高版本。"

  install -d -m 0755 "$target"
  exec 8>"$target/.update.lock"
  flock -n 8 || die "安装或更新正在运行。"
  work="$(mktemp -d "$target/.bootstrap-XXXXXX")"
  live_config="$vhost/xunwei-feiyi.conf"
  changed=0
  cleanup() {
    if [[ -n "$probe" ]]; then rm -f -- "$probe"; fi
    if (( changed )); then
      if [[ -f "$work/old.conf" ]]; then
        install -m 0644 "$work/old.conf" "$live_config"
      else
        rm -f -- "$live_config"
      fi
      "$nginx" -t && "$nginx" -s reload || true
    fi
    rm -rf -- "$work"
  }
  trap cleanup EXIT

  if (( updates_only )); then
    install_app
    install_timer
    printf '已启用 GitHub main 自动更新，检查间隔为 5 分钟。\n'
    return
  fi

  "$nginx" -T >"$work/current-nginx.conf" || die "现有 Nginx 配置无效，请修复后重试。"
  if [[ -e "$live_config" || -L "$live_config" ]]; then
    [[ -f "$live_config" && ! -L "$live_config" && -f "$target/.managed-nginx.sha256" ]] ||
      die "已有同名 Nginx 配置，已保留。"
    local current_hash
    current_hash="$(sha256sum < "$live_config")"
    [[ "$current_hash" == "$(cat "$target/.managed-nginx.sha256")" ]] ||
      die "Nginx 配置有手动改动，已保留。"
    cp -- "$live_config" "$work/old.conf"
  fi
  /usr/bin/python3 - "$work/current-nginx.conf" "$domain" "$live_config" <<'PY'
import re
import sys
from pathlib import Path

dump, domain, managed = sys.argv[1:]
sections = re.split(r"(?m)^# configuration file (.+):\s*\n", Path(dump).read_text())
for file, body in zip(sections[1::2], sections[2::2]):
    if file == managed:
        continue
    uncommented = re.sub(r"(?m)#.*$", "", body)
    for names in re.findall(r"\bserver_name\s+([^;]+);", uncommented):
        if domain in [name.strip("'\"").lower().rstrip(".") for name in names.split()]:
            sys.exit(f"域名 {domain} 已在 {file} 中配置，请保留现有站点并按部署手册升级。")
PY

  local previous_chain="" previous_key=""
  if [[ -f "$work/old.conf" ]] && grep -Fxq "    server_name $domain;" "$work/old.conf"; then
    previous_chain="$(awk '$1 == "ssl_certificate" {sub(/;$/, "", $2); print $2}' "$work/old.conf")"
    previous_key="$(awk '$1 == "ssl_certificate_key" {sub(/;$/, "", $2); print $2}' "$work/old.conf")"
  fi

  install_app

  if [[ -n "$email" ]]; then
    acme_site=1
    render_nginx "$previous_chain" "$previous_key"
    stage_nginx
    request_certificate
    cert="$acme_chain"
    private_key="$acme_key"
  elif [[ -z "$cert" && -n "$previous_chain" ]]; then
    cert="$previous_chain"
    private_key="$previous_key"
  fi
  if [[ "$cert" == "$acme_chain" ]]; then acme_site=1; fi

  local scheme=http port=80
  if [[ -n "$cert" ]]; then scheme=https; port=443; fi
  render_nginx "$cert" "$private_key"
  stage_nginx
  local proxy_ok=0
  for _ in {1..8}; do
    if curl --noproxy '*' -fsS --max-time 3 --resolve "$domain:$port:127.0.0.1" "$scheme://$domain/api/health" |
        /usr/bin/python3 -c 'import json,sys; sys.exit(json.load(sys.stdin) != {"ok": True})' 2>/dev/null; then
      proxy_ok=1
      break
    fi
    sleep 1
  done
  (( proxy_ok )) || die "通过域名访问应用健康接口失败，正在恢复旧 Nginx 配置。"
  sha256sum < "$live_config" > "$target/.managed-nginx.sha256"
  changed=0

  install_timer
  if (( acme_site )); then
    install_cert_timer
  elif [[ -f /etc/systemd/system/xunwei-feiyi-cert-renew.timer ]]; then
    systemctl disable --now xunwei-feiyi-cert-renew.timer
  fi
  printf '安装完成：%s://%s\nGitHub main 自动检查间隔为 5 分钟。\n' "$scheme" "$domain"
}

main "$@"
