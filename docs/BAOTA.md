# 寻味非遗 · 宝塔部署手册

## 1. 准备服务器

建议使用 Ubuntu 22.04、24.04 或带 systemd 的 Debian 12。宝塔 Nginx 需要已经安装并启动。域名的 A 记录指向服务器公网 IPv4。有 AAAA 记录时也要指向这台服务器，并确认 IPv6 可达。服务器安全组和防火墙放行 TCP 80 和 443。中国大陆服务器按服务商要求办理接入和备案。

下载命令需要 `curl`。Debian / Ubuntu 上，脚本会用 APT 补齐缺少的 Python、Git、util-linux、Certbot 等依赖。Python 至少为 3.10。应用监听 `127.0.0.1:8088`，使用 SQLite，无需配置数据库账号。其他发行版若缺依赖，先用本机的包管理器安装。

## 2. 一键安装应用、绑定域名和申请 HTTPS

在宝塔终端执行。替换域名和邮箱。命令中的 `--agree-tos` 表示你同意 [Let's Encrypt 的服务条款](https://letsencrypt.org/repository/)。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --domain food.example.com --email admin@example.com --agree-tos
```

脚本安装应用，并用 Certbot 的 HTTP-01 验证申请证书。验证完成后，脚本启用 HTTPS、配置 HTTP 跳转，并启用证书续期和 GitHub 自动更新。续期成功后会校验并重载宝塔 Nginx。HTTP-01 首次签发和续期都需要公网 80 保持开放。

新站点配置位于 `/www/server/panel/vhost/nginx/xunwei-feiyi.conf`，由宝塔 Nginx 直接加载。无需在宝塔网站列表创建同名站点。脚本会保留其他站点和手动改过的配置。遇到同名站点时，可按第 5 节开启自动更新。脚本管理的旧 HTTP 站点可直接用同一域名重跑本节命令，升级到 HTTPS。

版本目录为 `/opt/xunwei-feiyi/releases/`，活动版本链接为 `/opt/xunwei-feiyi/current`。数据库在 `/var/lib/xunwei-feiyi`，应用配置在 `/etc/xunwei-feiyi.env`。检查部署和两个定时任务：

```bash
curl -fsS https://food.example.com/api/health
systemctl list-timers 'xunwei-feiyi-*.timer'
```

## 3. 自带证书、证书排查与 HTTP 选项

已有证书时，可用 `--cert` 和 `--key` 提供服务器上的绝对路径。证书续期由签发这份证书的工具负责。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --domain food.example.com --cert /etc/letsencrypt/live/food.example.com/fullchain.pem --key /etc/letsencrypt/live/food.example.com/privkey.pem
```

只填 `--domain` 的首次安装使用 HTTP。如果同一域名已有脚本管理的 HTTPS 配置，重跑时会复用当前证书。证书申请失败时，安装脚本会恢复原先的 Nginx 配置。

自动签发的证书和续期配置存放在 `/etc/xunwei-feiyi-acme/`，日志位于 `/var/lib/xunwei-feiyi-acme/logs/`。验证续期或手动触发：

```bash
sudo /opt/xunwei-feiyi/bin/renew-cert.sh --dry-run
sudo systemctl start xunwei-feiyi-cert-renew.service
sudo journalctl -u xunwei-feiyi-cert-renew.service -n 50 --no-pager
```

[Let's Encrypt HTTP-01 文档](https://letsencrypt.org/docs/challenge-types/#http-01-challenge) · [宝塔官方反向代理文档](https://docs.bt.cn/user-guide/site/reverse-proxy)

## 4. 地图和 AI 点评

地图使用随应用部署的阿里云 DataV.GeoAtlas 行政区边界，可以直接使用。设置 AI 点评是可选的。

用 `sudoedit /etc/xunwei-feiyi.env` 填写以下配置，随后重启服务。

```dotenv
XUNWEI_AI_ENDPOINT=https://api.openai.com/v1/chat/completions
XUNWEI_AI_MODEL=填入服务商提供的模型标识
XUNWEI_AI_KEY=填入服务商密钥
XUNWEI_AI_DAILY_LIMIT=80
```

兼容服务需要支持 HTTPS Chat Completions。也可把接口替换为服务器能访问的兼容模型服务。服务端只发送菜品档案摘记、规则分数和操作反馈，不发送浏览器标识或 IP。模型输出与规则成绩分开显示。默认每 24 小时全站最多 80 次请求，每个浏览器每小时最多 6 次，生成成功的短评会缓存。可将日额度设为 0 来停用。设置 AI 前请保持环境文件权限为 `0600`。

小龙女对话在站内「管理员后台 → 小龙女 · AI 设置」单独配置，不读取上述点评环境变量。密钥由服务器保存；请保护站点数据库及其备份，不要上传到公开仓库。修改或关闭小龙女的模型配置无需重启。详见[小龙女设置说明](../README.md#小龙女--ai-设置)。

## 5. 更新、备份和排错

一键安装默认用 systemd 每 5 分钟检查 GitHub 的 `main` 分支。只有新提交才会部署。版本健康检查失败会切回旧版，已失败的提交会等下一次代码更新，也可手动重试。数据库、应用密钥和域名配置在版本目录外。更新服务只替换应用文件。

已有宝塔站点代理到 `127.0.0.1:8088` 时，可单独升级应用并开启定时器，保留现有域名和证书配置。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --enable-updates
```

已安装旧版的站点首次升级到账号版时，使用上述命令更新自动更新脚本。部署完成后，在服务器上以服务用户创建管理员。

```bash
sudo -u xunwei-feiyi env XUNWEI_DATA_DIR=/var/lib/xunwei-feiyi \
  /usr/bin/python3 /opt/xunwei-feiyi/current/app.py --create-admin admin
```

在站点登录后访问 `/#admin`。对外提供账号登录时使用 HTTPS，自行配置反向代理时将 `X-Forwarded-Proto` 设为 `$scheme`，`X-Real-IP` 设为 `$remote_addr`，并保留原始 Host。

忘记管理员密码时，以同一服务用户和数据目录执行重置，按提示输入新密码。

```bash
sudo -u xunwei-feiyi env XUNWEI_DATA_DIR=/var/lib/xunwei-feiyi \
  /usr/bin/python3 /opt/xunwei-feiyi/current/app.py --reset-admin-password admin
```

```bash
# 查看下次检查时间与日志
systemctl list-timers xunwei-feiyi-update.timer
sudo journalctl -u xunwei-feiyi-update.service -n 50 --no-pager

# 立刻检查一次
sudo systemctl start xunwei-feiyi-update.service

# 在修复服务器问题后重新尝试之前失败的提交
sudo /opt/xunwei-feiyi/bin/update.sh --retry

# 暂停自动更新
sudo systemctl disable --now xunwei-feiyi-update.timer
```

使用 SQLite 在线备份 API 可在服务运行时取得一致性快照。此命令将备份写到独立的 root 目录，并保留现有备份。

```bash
sudo install -d -m 0700 /root/xunwei-backups
sudo /usr/bin/python3 - <<'PY'
from datetime import datetime, timezone
from pathlib import Path
import os
import sqlite3
os.umask(0o077)
stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
target = Path("/root/xunwei-backups") / f"progress-{stamp}.sqlite3"
with sqlite3.connect("file:/var/lib/xunwei-feiyi/progress.sqlite3?mode=ro", uri=True) as source:
    with sqlite3.connect(target) as backup:
        source.backup(backup)
print(target)
PY
```

另用私密位置备份 `/etc/xunwei-feiyi.env`。备份不应放在 Nginx 可公开访问的目录或仓库。恢复时先停止应用，保留现有数据库及同名 `-wal`、`-shm` 文件，之后把快照恢复为 `progress.sqlite3`，归属设为 `xunwei-feiyi:xunwei-feiyi`、权限设为 `0600`，再启动。收藏存在访客自己的浏览器中。

| 情况 | 检查 |
| --- | --- |
| 宝塔返回 502 | 先检查本机健康接口和应用服务日志，再核对代理地址。 |
| 评分保存提示失败 | 核对原始 Host 保留，并关闭该站代理缓存，检查应用日志。 |
| 地图加载失败 | 确认应用能正常提供 `/assets/china-administrative.json` 和 ECharts 静态资源。 |
| 只显示规则点评 | 检查模型服务可达性、密钥、模型名和额度，然后重启。 |

查看日志：

```bash
sudo journalctl -u xunwei-feiyi -n 80 --no-pager
```
