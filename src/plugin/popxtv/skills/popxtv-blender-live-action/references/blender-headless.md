# Blender 在命令行里怎么跑

这份讲技术操作：环境检查、本地文件放哪、计划文件怎么写、怎么搭场景、怎么出预览和截图、怎么传回画布。拍什么、怎么排镜头看 `handbook.md`。

脚本都在 `scripts/`，用 Blender 自带的 Python 跑，不装任何第三方包。在 Blender 4.5 LTS 和 5.2 LTS 上实测过；更老的版本没测，跑出错就照实告诉用户、建议装新版。

## 1. 环境检查

```bash
blender --version
blender -b --factory-startup -P scripts/probe_env.py -- --out /tmp/popxtv-probe
```

`blender` 不在 PATH 里但用户说装过，先问他装在哪，用完整路径。第二条命令最后一行是 `POPXTV_PROBE {...}`：

- `engines` / `stills`：哪几个渲染器真能出图。白模预演默认用 Workbench（`BLENDER_WORKBENCH`），快，没有显卡也能跑；它不能用时才考虑 EEVEE 或 Cycles（`render_previs.py --engine eevee|cycles`）。
- `mp4.ok`：能不能直接写 mp4。是 false 时这台 Blender 写不了视频（多半是精简过的发行版包），照实告诉用户，建议装 blender.org 的官方包；不要改用别的工具绕过去。
- 第一次用 EEVEE 要编译着色器，几十秒是正常的。

## 2. 本地文件放哪

在当前工作目录下建一个 `popxtv-previs/<英文短名>/`，所有东西放在里面，交付时把这个目录告诉用户：

```
popxtv-previs/kitchen-fight/
  plan.json          计划文件；大改之前先复制一份 plan_v1.json 留底
  refs/              从画布下载的视图 1、视图 2、各张设定图
  scene.blend        Blender 工程
  match/             从两台参考机位渲的对照图
  check_low.mp4      低清自查版，角上带帧号和时间
  stills/            里程碑截图
  previs_v1.mp4      给 Seedance 当参考的干净版（改一次升一个号）
  ticket.json        上传票，传完可以删
```

文件名一律英文和数字：上传时文件名要放进请求头，中文名会被拒。

`.blend` 和白模视频默认都留着，不删。

## 3. 计划文件（plan.json）

场景、走位、镜头全写在这一份 JSON 里，脚本照它搭；改场景就改它再重跑，不在 Blender 里手调（手调的东西下一次重建就没了）。`scripts/plan.example.json` 是一份能直接跑的样例（两个人在厨房吵架、一个人摔门出去），先照它的形状写。

坐标：房间地面中心是原点，单位米；x 往东、y 往北、z 朝上。北墙在 +y、南墙在 -y、东墙在 +x、西墙在 -x。时间 `t` 都是秒。

| 字段 | 写什么 |
|---|---|
| `title`、`fps`、`duration_s`、`resolution` | 片名；帧率（默认 24）；总时长；输出宽高，跟最终视频的画幅走（横版 1280×720，竖版 720×1280） |
| `room` | `width`（东西向）、`depth`（南北向）、`height`、`wall_thickness`、`ceiling`（要不要天花）、`walls`（建哪几面，默认四面）、`wall_shade` / `floor_shade`（0–1 的灰度） |
| `room.openings[]` | 门窗洞：`wall`（north/south/east/west）、`kind`（door/window，只是备注）、`center`（洞中心在这面墙上的坐标：南北墙填 x，东西墙填 y）、`width`、`height`、`sill`（离地高，门是 0） |
| `props[]` | 家具和关键道具：`name`、`shape`（box / cylinder / sphere）、`size`（[x, y, z] 米）、`at`（底面中心 [x, y, z]）、`rot`（绕竖轴转多少度）、`shade`（灰度）或 `color`（`#rrggbb`） |
| `lights[]` | 实景光源：`name`、`type`（AREA / POINT / SPOT / SUN）、`at`、`aim`（朝哪个点）、`power`（瓦）、`size`、`color`（[r, g, b] 0–1）。Workbench 预览看不出灯，留着是为了把参考里的光向和色温记下来 |
| `reference_cameras[]` | 两台参考机位：`name`（视图1 / 视图2）、`at`、`aim`、`lens`（毫米，全画幅换算）。脚本建出来叫「参考机位·视图1」 |
| `actors[]` | 走位代理：`name`、`color`（`#rrggbb`，每人一种，全程不变）、`height`、`radius`、`keys[]`（`t`、`at` 为 [x, y]、`face` 朝向角：0 朝东、90 朝北）、`gestures[]`（`t`、`dur`、`dir`：forward / left / right / up / down、`label`） |
| `camera` | 拍摄机位：`lens`、`keys[]`（`t`、`at` 为 [x, y, z]、`aim` 为注视点坐标，或者 `aim_actor` 填演员名、跟着那个人的头，可加 `aim_dz` 上下微调；`lens` 填了就在这一帧打焦段关键帧） |
| `markers[]` | 时间线标记：`t`、`label`。谁进画、镜头停稳、碰道具、每句台词的头和尾、谁有反应、全片收在哪，各打一个 |
| `show_facing` | true 时每个代理头上多一截小方块指着他面朝的方向，排视线时打开 |

几条写法上的经验：

- 某个人站着不动，就在起止两个时刻写同样的 `at`；镜头要停住，同理连写两个一样的 key。中间的过渡是缓入缓出。
- 人转身时 `face` 直接写目标角度，脚本会挑转得少的那个方向。
- `aim_actor` 只在 key 那一刻对准人的头，两个 key 之间人走得快的话，镜头会稍微跟不上 —— 在中间多加一个 key。
- `gestures` 只在要交代某个动作时加（开门、放下杯子、把书塞回书架、点烟），平时不加。

## 4. 搭场景，跟两张视图对上

```bash
blender -b --factory-startup -P scripts/build_previs.py -- --plan popxtv-previs/kitchen-fight/plan.json --blend popxtv-previs/kitchen-fight/scene.blend
blender -b popxtv-previs/kitchen-fight/scene.blend -P scripts/render_previs.py -- --stills 1 --camera 参考机位·视图1 --stills-dir popxtv-previs/kitchen-fight/match/v1
blender -b popxtv-previs/kitchen-fight/scene.blend -P scripts/render_previs.py -- --stills 1 --camera 参考机位·视图2 --stills-dir popxtv-previs/kitchen-fight/match/v2
```

第一条最后一行是 `POPXTV_BUILD {...}`：`cast` 是颜色和人的对照，`markers` 是时间线标记落在第几帧，`warnings` 列出镜头出了房间、镜头穿进家具、人和家具重叠的帧段 —— 每一条都要处理（改路径、挪家具或挪人），只有「镜头故意从门窗洞外往里拍」这一种可以留着，并在交付时说明。

然后把 `match/` 里的两张对照图和 `refs/` 里的视图 1、视图 2 都打开看，逐项比：墙角和门窗洞在画面里的位置、家具的左中右排布和前后遮挡、家具相对人高的比例、视平线高度。对不上就改 `plan.json` 里的尺寸、摆位或参考机位的 `at` / `aim` / `lens`，重跑这三条，直到从两台参考机位看过去都对得上。室内照片的视角一般在 20–28 毫米之间，先从 24 试。

## 5. 预览、自查、出正式版

```bash
# 低清自查：半分辨率，画面角上印帧号、时间、标记名和焦段
blender -b popxtv-previs/kitchen-fight/scene.blend -P scripts/render_previs.py -- --out popxtv-previs/kitchen-fight/check_low.mp4 --scale 50 --stamp
# 每个标记一张截图
blender -b popxtv-previs/kitchen-fight/scene.blend -P scripts/render_previs.py -- --stills markers --stills-dir popxtv-previs/kitchen-fight/stills --scale 50
# 正式版：全分辨率、画面干净，这一版才传上去给 Seedance 当参考
blender -b popxtv-previs/kitchen-fight/scene.blend -P scripts/render_previs.py -- --out popxtv-previs/kitchen-fight/previs_v1.mp4
# 只渲一段（第一次试跑 Seedance 用）：第 97 到 216 帧，24 帧每秒就是 5 秒
blender -b popxtv-previs/kitchen-fight/scene.blend -P scripts/render_previs.py -- --out popxtv-previs/kitchen-fight/trial_v1.mp4 --frames 97-216
```

最后一行是 `POPXTV_RENDER {...}`，里面有输出文件、帧段、秒数和渲染耗时。

你自己看不了视频，所以自查靠截图：标记截图逐张看，必要时用 `--stills 帧号,帧号,…` 在两个标记之间再多取几帧，看镜头移动中间有没有穿墙、有没有一下子甩过去。带帧号的 `check_low.mp4` 只用来给用户看、跟他对时间点（「第 4.5 秒那里」），**不要拿它当 Seedance 的参考**：画面上的字会被模型学进成片。

耗时参考：一台 24 核、没有显卡的云端机器上，Workbench 渲 1280×720 大约每帧半秒，10 秒的片子两分钟上下；半分辨率快三四倍。别的机器以 `probe_env.py` 测的为准。渲得慢时先用 `--scale 50` 把镜头排定，最后只渲一次全分辨率。

## 6. 用户要看过程时

没有屏幕的机器上，你给得出的「过程」是这几样：参考机位对照图、标记截图、低清自查视频。在每个里程碑（布景搭完、走位排完、镜头排完、正式版渲完）把当时的图传上画布，告诉用户在画布上看哪几张卡。

- 截图和低清视频都照下一节上传，落成素材卡；名字写清楚是哪一步（「白模过程·01 布景对照视图1」）。卡多了可以用 `manage_group`（`action: create`）收进一个分组。
- 说清楚这些是阶段性的渲染结果，不是他实时看着你操作；不要说「你已经看到了过程」。
- 用户在本机、有桌面时，可以告诉他 `scene.blend` 的路径，他自己用 Blender 打开看；你仍然只通过脚本改它。

## 7. 传回画布

1. `upload_ticket`：`file_name` 填文件名（英文），`file_size` 填字节数（`stat -c %s 文件` 或 `wc -c < 文件`）。视频最大 500 MB，mp4 / mov / webm。
2. 把回包原样存成 `ticket.json`，然后：
   ```bash
   python3 scripts/upload_parts.py --ticket popxtv-previs/kitchen-fight/ticket.json --file popxtv-previs/kitchen-fight/previs_v1.mp4
   ```
   没有 python3 就换成 `blender -b --factory-startup -P scripts/upload_parts.py -- --ticket … --file …`。它按顺序一片片发，遇到 409 按服务端说的那一片接着发，最后一行打 `POPXTV_UPLOAD {"path": …, "upload_id": …}`。
3. `upload_complete`：`path`、`upload_id` 照上一步填，拿到 `file_ref`。
4. `create_node`：`nodeType: video`（截图用 `image`），`name` 起好名字（「白模·厨房争吵 v1」），`params` 只给 `{"path": "<file_ref>"}`，**不写 prompt** —— 这样落成一张素材卡，可以直接连给别的卡当参考。
5. `read_node` 看一眼：名字以回包为准（重名会被加序号），时长和尺寸对不对。

上传票六小时内有效，每申请一次就是一张新票；文件改过就重新申请。
