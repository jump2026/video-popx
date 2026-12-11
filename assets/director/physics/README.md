# 导演台 Bullet / Ammo

来源：https://github.com/kripken/ammo.js ，提交 0f92865b2f2cff3602ff2cf203101cde0edf2c37，许可见 LICENSE。

应用直接使用已提交的 ES module 和 WebAssembly；npm install / npm start 不需要编译器、不下载运行时引擎。
维护者使用 Emscripten 3.1.69、CMake 和 Ninja 执行 scripts/build-director-ammo.sh 重建。scripts/vendor/ammo-director.patch 完整记录现代 Emscripten 构建选项、绑定接口和生成文件依赖；绑定修改也会重新链接二进制。

增加锥形扭转的六参数限位/固定阈值、滑动的线性/角度电机、软体空气动力学模型设置及姿态匹配。约束参数解释依据 nanoem emapp/src/physics/Bullet.cc 的对应分支。仍拒绝未确认语义的近接锚点。姿态匹配会反演静止形状协方差，服务端与浏览器共同拒绝共面/近退化输入，防止发散。
