# 笼笼 GIF 图册与插入示例

## 首选范例 · 登录与注册

[登录和注册模板](../web/account.js)把两位笼笼放在同一张纸的两角。桌面端让角色从底边探出，中间留给落款。手机端将她们移到欢迎语两侧，底部渐隐，给键盘和表单留出空间。密码框获得焦点时，左侧笼笼捂眼，右侧仙子侧身。整个切换由 CSS 的 `:focus-within` 触发，无需读取输入值。

个人主页沿用双角布局。中间的头像、昵称和入口独立排版，切换浏览记录、评价和练习时只改变左侧角色。

## 单角范例 · 美食档案

[美食档案](../web/app.js)在标题区右侧留出一块位置，笼笼的衣摆自然淡出。长菜名可在左栏换行。相同布局也用于[评分与评论](../web/reviews.js)，让角色随操作变化。读者看到倾听的笼笼，输入时她提笔，保存成功后举起信封。

```html
<div class="review-heading">
  <span class="dragon-corner" data-dragon="listen" aria-hidden="true"></span>
  <h2 id="review-title" tabindex="-1">图谱评分与评论</h2>
</div>
```

横幅用 `dragon-banner` 贴住下沿。弹窗标题栏用 `dragon-mini`，和关闭按钮各占一格。所有装饰都禁用指针事件，交互入口仍由按钮和链接提供。

## 21 组动作

| | | |
| :---: | :---: | :---: |
| <img src="../web/assets/dragon-welcome.gif" width="128" alt="挥手迎客"><br>**挥手迎客** · `welcome`<br>登录、注册、美食档案 | <img src="../web/assets/dragon-fairy.gif" width="128" alt="仙子奉茶"><br>**仙子奉茶** · `fairy`<br>登录、注册、个人主页 | <img src="../web/assets/dragon-shy.gif" width="128" alt="捂眼"><br>**捂眼** · `shy`<br>密码输入、修改密码 |
| <img src="../web/assets/dragon-compass.gif" width="128" alt="看地图"><br>**看地图** · `compass`<br>美食地图、收录范围 | <img src="../web/assets/dragon-book.gif" width="128" alt="翻阅典籍"><br>**翻阅典籍** · `book`<br>美食图谱、浏览记录 | <img src="../web/assets/dragon-guess.gif" width="128" alt="寻找线索"><br>**寻找线索** · `guess`<br>猜菜、确认弹窗、未找到页面 |
| <img src="../web/assets/dragon-listen.gif" width="128" alt="侧耳倾听"><br>**侧耳倾听** · `listen`<br>等待读者评价 | <img src="../web/assets/dragon-stamp.gif" width="128" alt="执笔记录"><br>**执笔记录** · `stamp`<br>写评论、编辑档案 | <img src="../web/assets/dragon-letter.gif" width="128" alt="捧信"><br>**捧信** · `letter`<br>保存评价、分享 |
| <img src="../web/assets/dragon-heart.gif" width="128" alt="比心"><br>**比心** · `heart`<br>家乡美食支持、四至五星 | <img src="../web/assets/dragon-tea.gif" width="128" alt="品茶"><br>**品茶** · `tea`<br>地点详情、一至三星 | <img src="../web/assets/dragon-hop.gif" width="128" alt="欢呼"><br>**欢呼** · `hop`<br>趣味非遗、猜对、投票成功 |
| <img src="../web/assets/dragon-steam.gif" width="128" alt="端点心"><br>**端点心** · `steam`<br>首页、烹饪关卡 | <img src="../web/assets/dragon-wok.gif" width="128" alt="炒菜"><br>**炒菜** · `wok`<br>烹饪工坊、自由下厨 | <img src="../web/assets/dragon-noodles.gif" width="128" alt="吃面"><br>**吃面** · `noodles`<br>粉面类关卡 |
| <img src="../web/assets/dragon-fortune.gif" width="128" alt="摇签筒"><br>**摇签筒** · `fortune`<br>今日风味签 | <img src="../web/assets/dragon-lantern.gif" width="128" alt="提灯"><br>**提灯** · `lantern`<br>抽签结果、小馆开张 | <img src="../web/assets/dragon-seal.gif" width="128" alt="盖章"><br>**盖章** · `seal`<br>通关文牒 |
| <img src="../web/assets/dragon-foil.gif" width="128" alt="亮卡"><br>**亮卡** · `foil`<br>风味卡牌、玩法指引 | <img src="../web/assets/dragon-abacus.gif" width="128" alt="拨算盘"><br>**拨算盘** · `abacus`<br>回收卡牌、小馆结算、后台概览 | <img src="../web/assets/dragon-trophy.gif" width="128" alt="捧杯"><br>**捧杯** · `trophy`<br>排行榜、猜菜结算、小馆通关 |

## 增加或替换动作

1. 在 `web/assets` 中配对放置透明循环动图 `dragon-动作名.gif` 和同构图静态图 `dragon-动作名.webp`。
2. 在 [dragon-guide.css](../web/dragon-guide.css) 中为 `data-dragon` 声明两种资源，并在 [app.py](../app.py) 的 `DRAGON_GIFS` 中登记动作名。外观设置或系统要求减少动态效果时，网页自动使用静态图。
3. 在对应模板的标题或横幅中放入装饰元素。切换动作时更新 `dataset.dragon`，保持位置和尺寸不变。在窄屏、大字号和深色模式下检查文字与按钮。

## 笼笼的语音

展开笼笼或点「打招呼」可听当前页面的提示。点立绘、请吃点心、变身、转圈和跑步都有对应台词。语音按钮记住静音状态，重新开启时播放一句试听。收起、进入对话或切到后台会停止播放。网页加载和待机时保持安静。

台词统一维护在 [mascot-voice.json](../data/mascot-voice.json)。两个形态共用同一段[原创音色样本](../tools/longlong.flac)，由 [Qwen3-TTS VoiceDesign](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-VoiceDesign) 根据中文文字描述生成。短句要轻快、有笑意，保留自然换气。动作由人声表现，句尾不叠加电子铃声。试听 [问候](../web/assets/voice/greet-0.mp3)、[点心](../web/assets/voice/treat-3.mp3) 和 [变身](../web/assets/voice/morphFairy-0.mp3)。

在开发机的 Python 虚拟环境中准备 PyTorch 和带 libmp3lame 的 FFmpeg。按 [Qwen3-TTS](https://github.com/QwenLM/Qwen3-TTS) 的说明配置运行环境。首次合成会加载 `Qwen/Qwen3-TTS-12Hz-0.6B-Base`，已有模型时可以用 `--model 本地目录` 离线运行。

```sh
python -m pip install "qwen-tts==0.1.1"
python tools/build_mascot_voice.py
python tools/build_mascot_voice.py --check
```

默认只合成改动、缺失或校验不符的台词。可换用 `--seed` 试听不同语气，或用 `--takes 目录` 导入按台词 ID 命名、已试听的单声道 WAV。导入只需 NumPy、SoundFile 和 FFmpeg。`--all` 会覆盖整套成品，重新合成可能与已挑选的版本有差异。发布前要听实际 MP3，检查停顿、重音、气声及角色音色的一致性。`--check` 只校验文件和台词，使用 Python 标准库。

新增动作需在 [mascot.js](../web/mascot.js) 中通过台词 ID 触发，删除台词时一并移除对应 MP3。

将台词、`web/assets/voice/`、生成的 `web/mascot-voice.js` 和 `data/mascot-voice.sha256` 一起提交。自动更新服务从 GitHub main 同步 `web` 和 `data`，服务器无需合成模型。新版安装脚本在切换版本前检查文件，带 Git 版本号的应用在启动时也会校验，校验失败会触发原有部署回滚机制。浏览器按音频内容摘要更新缓存。
