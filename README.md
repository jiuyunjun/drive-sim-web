# Drive Sim Web

[English](#english) | [中文](#中文)

A browser-based 3D driving simulator for practicing Japanese driving test courses. No install, no backend — pick a built-in course map (or upload your own top-down image) and drive.

浏览器里的 3D 驾驶模拟器，用于练习日本驾照考试场地路线。无需安装、无需后端——选择内置考场地图（或上传自己的俯视图）即可开车。

**Live demo / 在线体验:** https://drive.lazydoglab.com

---

## English

### Features

- **Built-in course maps** for 20+ Japanese driving test centers (Kanagawa, Tokyo Fuchu / Samezu, Osaka, Aichi Hirabari, Okinawa, Sapporo, and more), each with a preset scale and start position
- **Custom maps**: upload any top-down image as the ground texture, adjust its real-world width (up to 1000 m) and set your own spawn point
- **Two vehicles**: Toyota Corolla sedan and a CB400-style motorcycle, each with its own steering feel
- **Three camera views**: chase, first-person cockpit, and free orbit camera
- **Driving aids**: left / center / right mirrors, mini map (drag, zoom, click to teleport), turn signals with sound
- **Tunable feel**: max speed, steering sensitivity, auto-centering, adjustable acceleration curve, volume
- **Mobile support**: landscape touch controls (swipe steering, throttle / brake / reverse buttons, optional linear throttle lever), haptic road feedback, installable as a PWA
- **Course editor**: draw a route (click or freehand), place Japanese road signs, timed traffic signals, cones, poles, barriers, concrete blocks, high walls and hedges with rounded corners for blind junctions, a narrow bridge (一本橋), slopes for hill starts, overpasses that can be driven over and under, working level crossings and pedestrians, then test drive it from any point. Cones fall over and barriers stop you; driving is not scored
- **Community courses**: publish a course with a name, nickname and message, share it by link, rank by likes, or build on someone else's course with every version kept in an edit history (optional Firebase backend, see [Course sharing](#course-sharing))
- **Test-day stories**: which test center, exam type and route people were given, and how it went
- **Tiled maps**: a small overview loads first, then full-resolution tiles only around the vehicle
- **Graphics quality** presets (Low / Medium / High / Auto) and time of day (day / sunset / night with headlights)
- **Gamepad support**: left stick steers, RT / LT throttle and brake, A reverses, LB / RB signals, Y view, B goes back 3 seconds, Start resets
- **Trilingual UI**: 中文 / English / 日本語, with the browser language offered on the front page
- All settings persist in the browser's local storage

### Controls (keyboard)

| Key | Action |
| --- | --- |
| W A S D / Arrow keys | Drive & steer |
| Space | Brake |
| Q / E | Left / right turn signal |
| V | Cycle camera views |
| R | Go back 3 seconds of driving (press again for more) |
| O | Reset vehicle |

### Running locally

The site is pure static files under `public/`. It must be served over HTTP (opening `index.html` directly from disk will not work because of ES modules).

```bash
# Option 1: helper script (opens the browser, falls back to a free port if 8000 is taken)
python scripts/serve.py
# Windows: double-click start.bat

# Option 2: any static server
cd public
python -m http.server 8000
```

Then open http://localhost:8000/. Three.js `0.180.0` is loaded from unpkg via an import map, so an internet connection is required.

### Project structure

```text
public/
  index.html               Japanese front page; offers Chinese and English by browser language
  zh/ en/ ja/index.html    Localized entry pages
  zh/ en/ ja/courses/      Generated course pages for search engines (do not edit by hand)
  assets/
    app.js                 Scene, vehicle physics, audio, mirrors, mini map, settings
    i18n.js                Translations for all three languages
    car-model.js, corolla-*.js, cb400-model.js, rider.js, soft-shapes.js   Procedural vehicle models
    mobile-experience.js   Haptics and render-quality helpers
    ui-layout.js, style.css
    scenery.js, sky.js     Surroundings, road surface detail, sky and time of day
    course-data.js         Course format, validation, route / collision geometry (pure functions)
    course-editor.js, course-objects.js, course-mode.js   Editor, 3D objects, driving and dialogs
    community.js           Community dialogs: courses, edit history, test-day stories
    course-service.js      Storage for all of that (Firestore, loaded on demand)
    ground-tiles.js        Loads map tiles around the vehicle
    maps/                  Built-in maps: <name>.webp/.jpg + <name>.json, listed in index.json
  sw.js                    Service worker (PWA)
scripts/
  serve.py                 Local static server
  generate-map-assets.ps1  Builds .webp + default .json for new map images (needs ImageMagick)
tests/                     npm test (unit), npm run test:browser, npm run test:firebase (sharing, needs Java 21)
```

### Adding a built-in map

1. Put the course image (e.g. `MyCourse.jpg`) into `public/assets/maps/`.
2. Run `generate-map-assets.bat` (Windows + ImageMagick). It creates `MyCourse.webp`, a default `MyCourse.json` and adds the map to `index.json`.
3. Tune the JSON in-game: adjust scale, park at the start position, click **Set Spawn**, then **Copy Current JSON** and paste it into the file.

```json
{
  "image": "MyCourse.webp",
  "mapWidth": 450,
  "maxSpeed": 17,
  "startPose": { "x": 51.6, "z": -82.3, "heading": 0.2758 }
}
```

Then run `python scripts/generate-map-tiles.py` (needs Pillow) to cut it into tiles; a map without tiles still works but loads whole. Finally, add the course name to the lists in the three `index.html` files, register its slug and prefecture in `public/assets/map-regions.js`, and run `node scripts/build-course-pages.mjs`.

### Course sharing

The site works without a backend; the community list then just says it is not open yet. To enable it, once per Firebase project:

1. Enable **Anonymous** under Authentication → Sign-in method in the Firebase console.
2. Create the database: `firebase firestore:databases:create "(default)" --location asia-northeast1` (the location cannot be changed later).
3. Deploy rules and indexes: `firebase deploy --only firestore`. GitHub Actions deploys Hosting only, so repeat this whenever `firestore.rules` changes.

For local work, run `firebase emulators:start --only auth,firestore` (needs Java 21) and open `http://localhost:8000/en/index.html?emulator`. To remove an inappropriate course, delete its document from the `courses` or `reports` collection in the console. Anything reported by 3 people is hidden automatically (the `flags` field); set it back to 0 to restore it. GitHub Actions redeploys once a day to write new posts into the course pages.

### Deployment

`main` is deployed to Firebase Hosting automatically by GitHub Actions (`.github/workflows/`). To deploy your own fork, change the project ID in `.firebaserc` and the workflows, and add a `FIREBASE_SERVICE_ACCOUNT_*` repository secret.

### Contributing

Issues and pull requests are welcome. Any user-facing text must be updated in all three languages (`public/assets/i18n.js` and the three `index.html` pages). Use UTF-8 for all files.

### License

Source code is released under the [MIT License](LICENSE).

The course map images in `public/assets/maps/` are based on publicly available course diagrams and are included for practice reference only; rights belong to their respective owners, and they are **not** covered by the MIT License. The LazyDog Lab logos in `logos/` and `public/assets/logos/` are also excluded. If you are a rights holder and want an image removed, please open an issue.

---

## 中文

### 功能

- **内置考场地图**：收录 20 多个日本驾照考试场（神奈川、东京府中 / 鲛洲、大阪、爱知平针、冲绳、札幌等），每张图都预设了比例与起点
- **自定义地图**：上传任意俯视图作为地面贴图，可调整实际宽度（最大 1000 米）并设置自己的起点
- **两种车型**：丰田卡罗拉轿车与 CB400 风格摩托车，转向手感各不相同
- **三种视角**：跟车视角、第一人称驾驶舱、自由观察视角
- **驾驶辅助**：左 / 中 / 右后视镜，小地图（拖拽、缩放、点击传送），带提示音的转向灯
- **手感可调**：最高车速、转向灵敏度、方向盘自动回正、可调加速曲线、音量
- **移动端支持**：横屏触控操作（滑动转向，油门 / 刹车 / 倒车按钮，可选线性油门拨杆）、路面震动反馈，可作为 PWA 安装
- **路线编辑器**：点击或手绘画出路线，放置日本路标、可调时长的信号灯、锥桶、标杆、围挡、水泥墩、可做成圆角 L 形的高墙和高树篱（用于看不清的路口）、一本桥、坡道（可练坡道起步）、上下都能走的高架桥、会落杆过车的铁路道口和行人，从任意一点开始试驾；锥桶会倒、围挡会挡车，但不评价开得好不好
- **大家的路线**：给路线命名、署名、留言后发布，用链接分享，按点赞数排行；也可以在别人的路线上接着改，每一版都留在修改链里（后端为可选的 Firebase，见[路线分享](#路线分享)）
- **考后吐槽**：在哪个考场、考什么、抽到哪条路线、现场怎么样
- **地图分块加载**：先加载小尺寸全图，再只加载车辆附近的高清切块
- **画质档位**：低 / 中 / 高 / 自动，时段可选白天 / 傍晚 / 夜间（自动开车灯）
- **手柄支持**：左摇杆转向，RT / LT 油门与刹车，A 倒车，LB / RB 转向灯，Y 切换视角，B 快退 3 秒，Start 重置
- **三语界面**：中文 / English / 日本語，首页按浏览器语言提示入口
- 所有设置自动保存在浏览器本地

### 键盘操作

| 按键 | 功能 |
| --- | --- |
| W A S D / 方向键 | 驾驶与转向 |
| 空格 | 刹车 |
| Q / E | 左 / 右转向灯 |
| V | 切换视角 |
| R | 快退 3 秒（只算行驶时间，可连按） |
| O | 重置车辆 |

### 本地运行

站点是 `public/` 下的纯静态文件，必须通过 HTTP 访问（直接双击打开 `index.html` 会因 ES Module 限制而无法运行）。

```bash
# 方式一：辅助脚本（自动打开浏览器，8000 端口被占用时自动换端口）
python scripts/serve.py
# Windows：双击 start.bat

# 方式二：任意静态服务器
cd public
python -m http.server 8000
```

然后访问 http://localhost:8000/。Three.js `0.180.0` 通过 import map 从 unpkg 加载，需要联网。

### 目录结构

```text
public/
  index.html               日文首页，按浏览器语言提示中文 / 英文入口
  zh/ en/ ja/index.html    三种语言的入口页面
  zh/ en/ ja/courses/      面向搜索引擎的考场页面（脚本生成，不要手改）
  assets/
    app.js                 场景、车辆物理、音效、后视镜、小地图、设置
    i18n.js                三语文案
    car-model.js, corolla-*.js, cb400-model.js, rider.js, soft-shapes.js   程序化生成的车辆模型
    mobile-experience.js   震动反馈与画质辅助函数
    ui-layout.js, style.css
    scenery.js, sky.js     周边环境、路面细节、天空与时段
    course-data.js         路线数据格式、校验、路线与碰撞几何（纯函数）
    course-editor.js, course-objects.js, course-mode.js   编辑器、3D 物件、路线驾驶与弹窗
    community.js           社区弹窗：路线、修改链、考后吐槽
    course-service.js      以上内容的存储（Firestore，按需加载）
    ground-tiles.js        加载车辆附近的地图切块
    maps/                  内置地图：<名称>.webp/.jpg + <名称>.json，在 index.json 中登记
  sw.js                    Service Worker（PWA）
scripts/
  serve.py                 本地静态服务器
  generate-map-assets.ps1  为新地图生成 .webp 和默认 .json（需要 ImageMagick）
  build-course-pages.mjs   生成考场页面与 sitemap.xml
firestore.rules            路线分享的安全规则
tests/                     npm test（单元）、npm run test:browser（浏览器）、npm run test:firebase（分享功能，需要 Java 21）
```

### 添加内置地图

1. 把考场图片（如 `MyCourse.jpg`）放进 `public/assets/maps/`。
2. 运行 `generate-map-assets.bat`（Windows + ImageMagick），会生成 `MyCourse.webp`、默认的 `MyCourse.json`，并登记到 `index.json`。
3. 在游戏里微调：调整比例，把车停到起点，点击“设为起点”，再点“复制当前 JSON”，粘贴回文件即可。

JSON 格式见上方英文部分示例。

4. 运行 `python scripts/generate-map-tiles.py`（需要 Pillow）生成切块；没有切块的地图会整张加载。
5. 把考场名称加进三个 `index.html` 的路线列表，在 `public/assets/map-regions.js` 里登记 slug 和都道府县，然后运行 `node scripts/build-course-pages.mjs`。

### 路线分享

没有后端时站点照常运行，“大家的路线”只会提示尚未开放。首次开通（每个 Firebase 项目一次）：

1. 在 Firebase 控制台 Authentication → Sign-in method 启用“匿名”登录。
2. 创建数据库：`firebase firestore:databases:create "(default)" --location asia-northeast1`（地区创建后不能更改）。
3. 发布规则与索引：`firebase deploy --only firestore`。GitHub Actions 只部署 Hosting，以后修改 `firestore.rules` 也要手动执行这一步。

本地调试：运行 `firebase emulators:start --only auth,firestore`（需要 Java 21），再打开 `http://localhost:8000/zh/index.html?emulator`。要删除不当内容，可在控制台的 `courses` 或 `reports` 集合里直接删除文档。被 3 人举报的内容会自动隐藏（`flags` 字段），确认没问题可把它改回 0。GitHub Actions 每天凌晨会重新部署一次，把新内容写进考场页面。

### 部署

`main` 分支由 GitHub Actions（`.github/workflows/`）自动部署到 Firebase Hosting。若要部署自己的 fork，请修改 `.firebaserc` 与 workflow 中的项目 ID，并添加 `FIREBASE_SERVICE_ACCOUNT_*` 仓库 Secret。

### 参与贡献

欢迎提交 Issue 和 Pull Request。任何用户可见文案都必须同步更新三种语言（`public/assets/i18n.js` 以及三个 `index.html` 页面）。所有文件请使用 UTF-8 编码。

### 许可证

源代码基于 [MIT License](LICENSE) 开源。

`public/assets/maps/` 中的考场地图图片基于公开的考场路线图制作，仅供练习参考，版权归各自权利人所有，**不**属于 MIT 许可范围。`logos/` 与 `public/assets/logos/` 中的 LazyDog Lab 标志同样不在授权范围内。如您是权利人并希望移除某张图片，请提交 Issue。
