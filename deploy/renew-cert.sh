#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "${1:-}" == "--reload" ]]; then
  nginx=/www/server/nginx/sbin/nginx
  "$nginx" -t
  exec "$nginx" -s reload
fi

domain="$(cat /etc/xunwei-feiyi-acme.domain)"
certbot=certbot
if ! command -v certbot >/dev/null && [[ -x /snap/bin/certbot ]]; then
  certbot=/snap/bin/certbot
fi

exec "$certbot" renew --non-interactive \
  --config-dir /etc/xunwei-feiyi-acme \
  --work-dir /var/lib/xunwei-feiyi-acme/work \
  --logs-dir /var/lib/xunwei-feiyi-acme/logs \
  --cert-name "$domain" \
  --deploy-hook "/opt/xunwei-feiyi/bin/renew-cert.sh --reload" "$@"
