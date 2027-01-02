# agents.md

## 项目概况

- 项目名称：`drive-sim-web`
- 当前形态：纯前端静态页面，站点入口位于 `public/`；唯一的可选后端是路线分享用的 Firestore，未开通时站点必须照常可用
- 运行方式：通过本地静态文件服务器启动，不要直接双击 `index.html`
- 3D 依赖来源：`index.html` 中通过 `importmap` 从 `unpkg` 加载 `three` 与附加模块

## 协作约束

- 所有新增或修改文件统一使用 UTF-8 编码
- 每次独立修改单独提交，提交信息要能说明改动目的
- 不要无理由重命名现有入口文件
- 未经确认，不要把资源改成需要后端服务才能运行的形态
- 站点必须保持中文 / English / 日本語 三语 i18n；根目录 `/` 的标题和正文固定为日文，不得按浏览器语言改写（搜索引擎用英语浏览器渲染，会把首页收录成英文）；中文、英文浏览器的访客在根目录看到本语言的入口提示，“出发”按钮进入 `/zh/index.html` 或 `/en/index.html`
- 以后新增或修改用户可见文案时，三种语言入口与运行时文案都要同步更新，不能只改单一语言页面

## UTF-8 读写要求

- 读取和保存文本文件时，统一按 UTF-8 处理，不要改成 GBK、ANSI、Shift_JIS 或 UTF-16
- 终端里看到乱码时，先区分“控制台显示问题”和“文件真实编码问题”，不要仅凭终端输出判断文件损坏
- 修改文件前后，优先使用能明确按 UTF-8 读写的工具和流程
- 如果需要做编码校验，优先做字节级验证，不要只看肉眼显示结果

### 推荐做法

- 编辑时优先使用支持 UTF-8 的编辑器或补丁式修改流程
- 在 PowerShell 中查看文件内容时，如果显示异常，先不要直接重存文件
- 需要验证时，可用 Node.js 按 UTF-8 读取并做 round-trip 校验：文件字节 -> UTF-8 字符串 -> UTF-8 字节，前后完全一致即可视为编码正常
- 若文件内容需要批量转换，先备份，再明确指定源编码和目标编码，避免误转码

### 处理原则

- 未经确认，不要因为终端乱码就批量重写仓库文件
- 如果文件本身已是 UTF-8，只修正查看方式，不重复转码
- 新增文档默认使用 UTF-8 无 BOM，除非工具链明确要求 BOM

## 本地开发

1. 在仓库根目录启动静态服务器，例如：

```bash
python -m http.server 8000
```

2. 浏览器打开：

```text
http://localhost:8000/
```

## 代码结构

- `public/index.html`：日文首页，附中文 / 英文入口提示
- `public/zh/index.html`、`public/en/index.html`、`public/ja/index.html`：三种语言入口页面
- `public/assets/app.js`：Three.js 场景、车辆控制、音效、后视镜、小地图、设置持久化
- `public/assets/i18n.js`：三语文案与页面翻译逻辑
- `public/assets/theme.css`：全站共用的颜色和字体（驾校教习手册风格：表格纸、绿色油墨、红笔圈选、教科书字体）；其他样式文件只引用这里的变量，不要再写死颜色，不用毛玻璃、渐变和发光
- `public/assets/style.css`：界面样式
- `public/assets/fonts/`：由 `scripts/build-fonts.py` 从开源字体按用到的字裁剪；新增界面文案后重新运行，漏跑时缺的字会退回系统字体
- `public/assets/course-*.js`、`community.js`、`course.css`：路线编辑、路线驾驶、社区路线与修改链、考后吐槽；不评价驾驶水平（产品决定）；数据格式和校验集中在 `course-data.js`，修改上限时要同步 `firestore.rules`
- `public/{zh,en,ja}/courses/`、`public/sitemap.xml`：由 `scripts/build-course-pages.mjs` 生成，不要手改；新增地图或改名后重新运行
- `public/assets/maps/tiles/`：由 `scripts/generate-map-tiles.py` 从原图切出，新增地图后运行
- `public/assets/corolla-body.js`：轿车外壳由连续曲面函数切片生成，相邻部件共用边界；改线条请改曲面函数，不要单独挪部件
- `public/assets/mirrors.js`：后视镜。每面镜子按驾驶员眼睛的位置算一次反射（外后视镜是凸面镜），车上的镜面和屏幕小窗共用这张画面；驾驶员眼睛的位置只在这里的 `DRIVER_EYES` 定义
- `public/assets/cabin-light.js`：车内材质和光照。建模时按能看到多少车窗烘焙明暗；车内新部件要用 `cabinMaterial`，不要用车外材质。改内饰后运行 `tests/browser/cabin.test.mjs`，它检查有没有漏缝、仪表和镜面有没有被挡住
- 坡道和一本桥只是给物件加高度函数（`course-data.js` 的 `groundHeight`），路线数据仍是平面坐标
- `tests/`：改动后运行 `npm test`；动到界面或驾驶逻辑再运行 `npm run test:browser`（首次先 `npm ci` 和 `npx playwright install chromium`）
- `public/assets/rewind.js`：快退 3 秒的行驶记录，只计车在动的时间；重置、换地图、改比例和点小地图移动时清空
- `public/assets/analytics.js`：Google Analytics 用的平台判断和行驶计量；比较地图使用量看 `map_drive`（开出 5 米才算），不要看 `select_map`（跟着链接打开网页也会触发）；网址没有指定考场时必须先让访客选图，不要自动打开某一张，否则统计会偏向第一张；不发送访客上传的文件名
- `public/favicon*`、`public/assets/icons/`：由 `scripts/build-icons.py` 从 lazydog-homepage 的狗图标加初心者マーク生成；图片长期缓存，换图时要换文件名
- `public/sw.js`：新增或删除 `assets/` 下的脚本、样式时，同步更新缓存清单并递增版本号
- `public/assets/maps/`：内置地图资源与同名 JSON 配置
- `start.bat`：本地启动辅助脚本

## GCP 预备要求

- 当前项目适合优先部署到 GCP 的静态托管路径，例如 Cloud Storage + Cloud CDN，或 Firebase Hosting
- 如果后续要上 Cloud Run，应先补充明确的静态服务入口，例如 `nginx` 或轻量 Node.js server
- 若继续依赖 `unpkg`，上线前要确认外网访问策略；更稳妥的做法是后续将前端依赖改为本地锁定版本
- 部署前应补充：
  - 生产环境缓存策略
  - 资源版本管理
  - 基础可用性检查
  - 控制台报错检查

## 后续建议

- 优先补一个正式的 `README.md`，解决当前说明文件编码异常的问题
- 为 GCP 部署增加 `Dockerfile` 或静态托管配置文件
- 补充最基本的发布说明与回滚步骤
