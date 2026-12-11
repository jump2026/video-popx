# 动作捕捉模型

本站通过白名单静态路由提供模型、JS和WASM，摄像头及本地视频帧在浏览器内推理。

| 模型 | 文件 | SHA-256 |
|---|---|---|
| 身体 | pose_landmarker_lite.task | 59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a |
| 面部 | face_landmarker.task | 64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff |
| 手部 | hand_landmarker.task | fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1 |

来源：
- https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
- https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task
- https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task

面部/手部文件已校验完整ZIP结构与CRC。运行时使用锁定的 @mediapipe/tasks-vision。人物结果顺序使用中心距离追踪；交叉/遮挡以及真实角色骨轴仍需要真人校准。面部须含ARKit同名或常见PMX表情，手指须有已映射骨骼；内置程序人偶仅支持身体。模型初始化通过不等于真人捕捉精度通过。
