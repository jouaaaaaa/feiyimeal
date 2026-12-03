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

## 4. 打开地图和 AI 点评

在线底图和 AI 点评可以单独启用。空配置时，中国标准地图、地点标记、地域索引和规则点评可直接使用。

### 天地图

1. 登录[天地图开发者控制台](https://console.tianditu.gov.cn/api/key)，申请浏览器端 Key，并按控制台要求将网站实际域名加入白名单。
2. 编辑 `/etc/xunwei-feiyi.env`，加上 `XUNWEI_TIANDITU_KEY=你的浏览器端Key`，然后执行 `sudo systemctl restart xunwei-feiyi`。
3. 打开美食地图，页面会默认加载天地图。确认路网、地名和地点标记可见，点开标记后能显示本地项目介绍。底图菜单可切回标准地图。放大后的地名与街道由天地图提供，项目点位仍表示大致申报地或代表性传承地。

天地图 SDK 从天地图的 HTTPS 服务加载。应用会把浏览器端 Key 下发给地图页面，配置时使用域名白名单限制其使用范围。

### 高德地图

1. 在高德开放平台为站点申请 **Web 端 JS API** Key，按实际域名设置访问限制。
2. 把公钥填入 `/etc/xunwei-feiyi.env` 的 `XUNWEI_AMAP_KEY`。
3. 在当前站点 Nginx 的 `server { ... }` 内加上高德官方示例的 `/_AMapService/` 代理，换成你的服务端安全密钥。保留应用的 `location /`。例如，基础地图可使用下列转发段：

```nginx
location /_AMapService/ {
    set $args "$args&jscode=填入服务端安全密钥";
    proxy_pass https://restapi.amap.com/;
    proxy_ssl_server_name on;
    proxy_set_header Host restapi.amap.com;
    proxy_connect_timeout 5s;
    proxy_read_timeout 10s;
}
```

4. 保存配置并重载 Nginx，再执行 `sudo systemctl restart xunwei-feiyi`。在美食地图的底图菜单选择「高德地图」校验瓦片、标记、域名授权和公示信息。地图密钥及代理应按服务商要求限制调用范围和额度。

[高德 JS API 2.0 安全密钥和反代指南](https://lbs.amap.com/api/javascript-api-v2/guide/abc/jscode)

### AI 点评

用 `sudoedit /etc/xunwei-feiyi.env` 填写以下配置，随后重启服务。

```dotenv
XUNWEI_AI_ENDPOINT=https://api.openai.com/v1/chat/completions
XUNWEI_AI_MODEL=填入服务商提供的模型标识
XUNWEI_AI_KEY=填入服务商密钥
XUNWEI_AI_DAILY_LIMIT=80
```

兼容服务需要支持 HTTPS Chat Completions。也可把接口替换为服务器能访问的兼容模型服务。服务端只发送菜品档案摘记、规则分数和操作反馈，不发送浏览器标识或 IP。模型输出与规则成绩分开显示。默认每 24 小时全站最多 80 次请求，每个浏览器每小时最多 6 次，生成成功的短评会缓存。可将日额度设为 0 来停用。设置 AI 前请保持环境文件权限为 `0600`。

## 5. 更新、备份和排错

一键安装默认用 systemd 每 5 分钟检查 GitHub 的 `main` 分支。只有新提交才会部署。版本健康检查失败会切回旧版，已失败的提交会等下一次代码更新，也可手动重试。数据库、应用密钥和域名配置在版本目录外。更新服务只替换应用文件。

已有宝塔站点代理到 `127.0.0.1:8088` 时，可单独升级应用并开启定时器，保留现有域名和证书配置。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --enable-updates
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
| 在线地图空白 | 检查浏览器的加载错误和当前地图服务的域名白名单。高德还需核对 `/_AMapService/` 代理。 |
| 只显示规则点评 | 检查模型服务可达性、密钥、模型名和额度，然后重启。 |

查看日志：

```bash
sudo journalctl -u xunwei-feiyi -n 80 --no-pager
```
