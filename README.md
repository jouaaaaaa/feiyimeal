# 寻味非遗

寻味非遗是一个中文饮食技艺数字档案和互动烹饪平台。首页可浏览精选档案，也可在中国非遗美食地图上缩放和筛选。同地记录合并为地图点，点击即可切换项目介绍。条目按国家级、省级、市级、县级及关联示例标注。收录数及地区覆盖以站内「查看收录范围」为准。

## 运行

需要 Python 3.10 或更新版本。无需安装 Python 包、Node.js、MySQL 或 Docker。

```bash
python3 app.py
```

浏览器打开 <http://127.0.0.1:8088>。数据默认写入 `runtime/progress.sqlite3`。应用默认只监听回环地址。

右上角外观设置可选择浅色、深色或跟随系统，也可以关闭首页的背景动画。

## 账号与后台

从右上角进入「我的主页」查看收藏和练习记录，也可注册或登录。游客数据保存在当前浏览器，登录后可在个人主页导入账号。图谱档案和工坊关卡各自开放五星评分和评论。

登录后在「我的主页」选择「修改密码」，验证当前密码并设置新密码。保存后，其他设备需要重新登录。

在运行应用的目录中创建管理员，按提示设置至少 10 个字符的密码。

```bash
python3 app.py --create-admin admin
```

管理员忘记密码时，在使用同一份数据库的服务器上执行下面的命令，并按提示输入新密码。替换 `admin` 为现有管理员用户名。重置后，管理员的旧会话会全部退出。

```bash
python3 app.py --reset-admin-password admin
```

登录后从「我的主页」打开「管理员后台」，也可以直接访问 `/#admin`。后台可新增、编辑、发布和下架图谱档案或工坊关卡，停用和恢复普通用户，移除评分及评论。

## 宝塔部署

宝塔的软件商店安装并启动 Nginx 后，把命令中的域名和邮箱换成自己的。脚本安装应用、申请 Let's Encrypt 证书、配置 HTTPS 和续期，并每 5 分钟检查 GitHub 更新。`--agree-tos` 表示同意 [Let's Encrypt 服务条款](https://letsencrypt.org/repository/)。

```bash
curl -fsSL https://raw.githubusercontent.com/jouaaaaaa/feiyimeal/main/install-baota.sh | sudo bash -s -- --domain food.example.com --email admin@example.com --agree-tos
```

[完整部署手册](docs/BAOTA.md) 包含自带证书、已有站点升级、日志和备份操作。

## 平台功能

- **美食图谱**可按关键词、省级地区和类别筛选。详情页把档案关联到地域、类别、食材和技法，节点可跳回相关档案。麻婆豆腐页明确关联的是「川菜烹饪技艺」名录。
- **全国寻味**用 ECharts 渲染随应用部署的阿里云 DataV.GeoAtlas 行政区边界，可按省级地区、非遗级别和关键词筛选地点和档案。
- **烹饪工坊**提供 84 道菜的 3D 操作演练。「跟着学」按步骤提示下一步操作，「自由探索」可任选工作台试手法，盛盘后按配比、操作顺序和手法评分。菜谱展示食材、步骤和其来源给出的实做参考时间，两种练习均无倒计时。历史成绩可在个人主页的「练习」查看。
- **技艺点评**默认按得分反馈和对应文化档案生成规则点评。配置 Chat Completions 服务后，模型可在结算时根据该档案的事实摘记和客观反馈撰写短评。AI 服务不可用时保留规则点评。

## 维护和扩充

| 文件 | 用途 |
| --- | --- |
| `data/dishes.json` | 档案、地域、位置、分类、图谱节点和官方出处 |
| `data/recipes.json` | 原有关卡规则 |
| `data/lessons.json` | 菜谱食材、实做参考时间与工艺展示范围 |
| `data/cookbook.json` | 菜谱集的 73 个衍生关卡，通过 `dishId` 连回档案 |
| `rules.py` / `web/rules.js` | 服务器复算和浏览器即时判分 |
| `app.py`、`community.py`、`catalog_admin.py` | 静态文件、档案及账号 API、SQLite 和可选 AI 点评 |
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

地点标记表示申报地或代表性传承地的近似位置。档案配图包括生成的菜品示意图与带独立项目名称的主题图卡。

「公开配方」关卡在游戏页给出可查的配方来源。称量选取其中部分可核实的用量，火候及操作计时为教学模拟。

「菜谱集」关卡依据用户提供的《中国非遗美食菜谱集》改编。同一非遗档案可关联多个练习。用量优先选取原文中有明确数量的食材，六必居酱菜使用模拟数量。腌制和熟成类关卡仅模拟备料、器具及工序顺序。

行政区地图方案参考[阿里云开发者社区示例](https://developer.aliyun.com/article/1547089)，边界数据来自 [DataV.GeoAtlas](https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json)，随应用部署。渲染依赖 Apache ECharts 5.6.0，参见[许可](docs/LICENSE-echarts.txt)与[第三方声明](docs/NOTICE-echarts.txt)。

随应用分发的 Noto Sans SC 与 Noto Serif SC 字体子集遵循 [SIL Open Font License 1.1](web/assets/OFL-noto.txt)。
