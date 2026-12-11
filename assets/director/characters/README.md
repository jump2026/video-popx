# 导演台默认人物

八种体型的独立 GLB（male / female / muscular / slim / teen / child / broad / chibi），字节数和 SHA-256 见 sources.json。每种体型是独立网格，没有把同一人物拉伸充作其他体型。

加载约定：先归一化到 1.75 米身高、底部归零、绕 Y 轴 -90 度。运行时从本站白名单 /director/characters/*.glb 加载，不请求外部站点，不携带用户凭证。

director-characters.js 保留原生蒙皮骨架与绑定姿态，通过独立编辑关节转换到各骨骼父坐标系；每实例独立骨架与材质、共享只读几何和纹理。默认资产缺少面部表情与手指骨骼，不支持相应动捕。
