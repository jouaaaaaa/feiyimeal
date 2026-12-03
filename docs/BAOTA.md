# 寻味非遗 · 宝塔部署手册

## 1. 准备服务器

建议使用 Ubuntu 22.04、24.04 或其他带 systemd 的 Linux。软件商店安装 Nginx。域名添加一条 A 记录指向服务器公网 IPv4，按需添加 AAAA 记录。服务器安全组和防火墙放行 80、443。中国大陆服务器使用自有域名时，按服务商要求办理接入和备案。

Ubuntu 或 Debian 的服务端依赖可这样安装。

```bash
sudo apt-get update && sudo apt-get install -y python3 git curl
```

检查 `/usr/bin/python3 --version` 至少为 3.10。安装脚本使用本地端口 8088，只监听 `127.0.0.1`。宝塔终端若以 root 运行，可以省略 `sudo`。部署不需要配置数据库账号。

## 2. 一行安装

在一个还没有 `feiyimeal` 目录的工作目录执行。

```bash
git clone --depth 1 https://github.com/jouaaaaaa/feiyimeal.git && cd feiyimeal && sudo bash install.sh
```

如果 GitHub 下载不便，可上传源码 ZIP 到服务器，通过宝塔「文件」解压，进入解压后的项目目录执行 `sudo bash install.sh`。

脚本把版本文件放在 `/opt/xunwei-feiyi/releases/`，活动版本链接为 `/opt/xunwei-feiyi/current`。服务用独立系统账号启动，数据放在 `/var/lib/xunwei-feiyi`，配置在 `/etc/xunwei-feiyi.env`。安装后检查：

```bash
curl -fsS http://127.0.0.1:8088/api/health
sudo systemctl status xunwei-feiyi --no-pager
```

健康接口应返回 `{"ok":true}`。如 8088 被占用，可先用 `sudo ss -ltnp '( sport = :8088 )'` 确认占用服务。

## 3. 宝塔绑定域名和 HTTPS

1. 打开「网站 → 反向代理 → 添加反向代理」，填入实际域名，目标填 `http://127.0.0.1:8088`。较早版本可进入网站设置中的「反向代理」添加同一目标。
2. 保留原始请求的 Host 请求头。若需要编辑站点的 Nginx 配置，在现有应用代理块内核对 `proxy_set_header Host $http_host;`。同一代理块只保留一条 Host 设置。全站代理缓存关闭，以便练习记录按各浏览器读取。
3. 在站点的「SSL」页面申请或导入证书。证书生效后开启强制 HTTPS。
4. 打开域名测试首页、档案搜索和一轮练习，再访问 `https://你的域名/api/health`。可以用手机浏览器通过网址或二维码试玩。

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

在原 Git 工作目录拉取更新，再重跑安装脚本。新版本健康检查失败时，脚本会尝试恢复旧版本。

```bash
cd feiyimeal && git pull --ff-only && sudo bash install.sh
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
