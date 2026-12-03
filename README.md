# 寻味非遗

寻味非遗是一个中文饮食技艺数字档案和互动烹饪平台。首页是一张可缩放的中国非遗美食地图。同地记录合并为地图点，点击即可切换项目介绍。条目按国家级、省级、市级、县级及关联示例标注。收录数及地区覆盖以站内「查看收录范围」为准。

## 运行

需要 Python 3.10 或更新版本。无需安装 Python 包、Node.js、MySQL 或 Docker。

```bash
python3 app.py
```

浏览器打开 <http://127.0.0.1:8088>。数据默认写入 `runtime/progress.sqlite3`。应用默认只监听回环地址。浏览器收藏保存在本地，练习记录按匿名浏览器标识保存到 SQLite。

## 宝塔部署

宝塔的软件商店安装并启动 Nginx 后，把命令中的域名和邮箱换成自己的。脚本安装应用、申请 Let's Encrypt 证书、配置 HTTPS 和续期，并每 5 分钟检查 GitHub 更新。`--agree-tos` 表示同意 [Let's Encrypt 服务条款](https://letsencrypt.org/repository/)。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --domain food.example.com --email admin@example.com --agree-tos
```

[完整部署手册](docs/BAOTA.md) 包含自带证书、已有站点升级、日志和备份操作。

## 平台功能

- **美食图谱**可按关键词、省级地区和类别筛选。详情页把档案关联到地域、类别、食材和技法，节点可跳回相关档案。麻婆豆腐页明确关联的是「川菜烹饪技艺」名录。
- **全国寻味**默认尝试用 ECharts 加载阿里云 DataV.GeoAtlas 行政区边界，数据不可用时显示内置中国标准地图和档案标点，可按省级地区、非遗级别和关键词筛选。配置浏览器端 Key 后可切换天地图，或配置高德 JS API 和反向代理使用高德底图。
- **烹饪工坊**提供 84 个 Three.js 关卡。可在 3D 场景中拖食材、用电子秤备料、操作炒锅或烤炉、转旋钮调火候，并用划动练习落刀、揉压、颠锅或刷面，再上桌。支持实时和手动计时，WebGL 2 不可用时仍可用 Canvas 渲染同一场景。Three.js 已随源码打包，宝塔部署无需安装 Node.js。浏览器即时算分，服务器复算并保存。
- **技艺点评**默认按得分反馈和对应文化档案生成规则点评。配置 Chat Completions 服务后，模型可在结算时根据该档案的事实摘记和客观反馈撰写短评。AI 服务不可用时保留规则点评。

## 维护和扩充

| 文件 | 用途 |
| --- | --- |
| `data/dishes.json` | 档案、地域、位置、分类、图谱节点和官方出处 |
| `data/recipes.json` | 原有关卡规则 |
| `data/cookbook.json` | 菜谱集的 73 个衍生关卡，通过 `dishId` 连回档案 |
| `rules.py` / `web/rules.js` | 服务器复算和浏览器即时判分 |
| `app.py` | 静态文件、档案 API、SQLite 和可选 AI 点评 |
| `web/` | 响应式界面、图谱、地图和游戏 |
| `deploy/` | systemd 服务文件 |

档案简介为独立编写的简述，详情页链接原始名录。美食配图为生成示意图。游戏数值用于教学模拟，作为传承配方发布前需人工核验。本项目是网页平台，可在手机浏览器使用。地方项目按已核对公告分批收录。

更新关卡结构后同步修改 `rules.py` 和 `web/rules.js`，并更新 `RULESET_VERSION`。可使用以下命令验证评分和 API。

```bash
python3 -m unittest discover -s tests -v
```

项目源码采用 [MIT 许可](LICENSE)。Three.js 0.187.0 及其 MIT 许可见 [第三方许可](docs/LICENSE-three.txt)。在线底图由所选地图服务商提供，中国非物质文化遗产网内容通过外链引用。

## 名录与素材出处

国家级档案依据[中国非物质文化遗产网五批公开名录](https://www.ihchina.cn/project)筛选饮食相关子项。地方项目来自具体的省、市、县区公告及文旅部门名录，逐条保留来源链接。点击项目名下的级别前，可在「查看收录范围」核对不同级别的覆盖情况。全国各地的地方项目尚未收齐。

地图底图为自然资源部标准地图 GS(2023)2762号，通过[公开发布的标准地图资料](https://rdlink.upephk.com/marketing/www/corrigenda/downloads/pri/gs/ags/map_P5.pdf#page=2)取得完整嵌入图。地点标记是网页交互层，表示申报地或代表性传承地的近似位置。底图及外部资料保留原权利声明。档案配图包括生成的菜品示意图与带独立项目名称的主题图卡。

「公开配方」关卡在游戏页给出可查的配方来源。称量选取其中部分可核实的用量，火候及操作计时为教学模拟。

「菜谱集」关卡依据用户提供的《中国非遗美食菜谱集》改编。同一非遗档案可关联多个练习。用量优先选取原文中有明确数量的食材，六必居酱菜使用模拟数量。腌制和熟成类关卡仅模拟备料、器具及工序顺序。

行政区地图方案参考[阿里云开发者社区示例](https://developer.aliyun.com/article/1547089)，边界数据来自 [DataV.GeoAtlas](https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json)，随应用部署。渲染依赖 Apache ECharts 5.6.0，参见[许可](docs/LICENSE-echarts.txt)与[第三方声明](docs/NOTICE-echarts.txt)。配置天地图 Key 时仍优先使用天地图。
