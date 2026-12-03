# 寻味非遗 · 宝塔部署手册

## 1. 准备服务器

建议使用 Ubuntu 22.04、24.04 或其他带 systemd 的 Linux。软件商店安装 Nginx。域名添加一条 A 记录指向服务器公网 IPv4，按需添加 AAAA 记录。服务器安全组和防火墙放行 80、443。中国大陆服务器使用自有域名时，按服务商要求办理接入和备案。

Ubuntu 或 Debian 的服务端依赖可这样安装。

```bash
sudo apt-get update && sudo apt-get install -y python3 git curl
```

检查 `/usr/bin/python3 --version` 至少为 3.10。安装脚本使用本地端口 8088，只监听 `127.0.0.1`。宝塔终端若以 root 运行，可以省略 `sudo`。部署不需要配置数据库账号。

## 2. 一键安装和绑定域名

在宝塔终端执行，把 `food.example.com` 改成已解析到服务器的实际域名。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --domain food.example.com
```

脚本安装应用，通过宝塔的 Nginx 站点配置目录绑定域名并校验反代，随后启动 GitHub 自动更新。默认访问 `http://food.example.com`。新站点配置写在 `/www/server/panel/vhost/nginx/xunwei-feiyi.conf`，直接由 Nginx 管理，宝塔「网站」列表无需再创建重复站点。脚本会拒绝覆盖其他站点或有手动改动的配置。使用 IPv4 的 A 记录即可。

版本目录为 `/opt/xunwei-feiyi/releases/`，活动版本链接为 `/opt/xunwei-feiyi/current`。数据库在 `/var/lib/xunwei-feiyi`，应用配置在 `/etc/xunwei-feiyi.env`。可以检查：

```bash
curl -fsS http://food.example.com/api/health
sudo systemctl status xunwei-feiyi --no-pager
```

健康接口应返回 `{"ok":true}`。已通过宝塔创建反向代理的旧部署，按第 5 节接入自动更新。

## 3. HTTPS

有该域名已签发的证书时，在安装命令里加上 `--cert` 和 `--key`，指向本机的证书链与私钥。脚本配置 443 并将 HTTP 重定向到 HTTPS。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --domain food.example.com --cert /etc/letsencrypt/live/food.example.com/fullchain.pem --key /etc/letsencrypt/live/food.example.com/privkey.pem
```

证书的签发和续期由现有证书工具管理。证书续期后重载宝塔 Nginx，以载入新证书。通过宝塔面板管理的旧站点可继续从该站点的「SSL」界面管理证书。

[宝塔官方反向代理文档](https://docs.bt.cn/user-guide/site/reverse-proxy)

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
