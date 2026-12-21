# 数据库工作区回归记录

## 运行方式

从仓库根目录执行 `node tests/db/smoke.cjs`。需要本机 Chrome 和可由 Node 加载的 Playwright。可选环境变量 `OUT` 指向现有的截图目录。脚本在内存中构建独立入口，拦截全部浏览器请求，通过 Tauri mockIPC 驱动真实 React 客户端。不会连接服务器或读取已保存的连接。

## 已验证

| 范围 | 本次结果 |
| --- | --- |
| 构建 | `pnpm build`、`cargo check --manifest-path src-tauri/Cargo.toml`、`git diff --check` 通过 |
| 五库加载 | 960 × 600 深色英文和 1920 × 1080 浅色中文均通过，检查连接状态栏和浏览器异常 |
| SQL 结果 | SQLite 模拟 365 行，每页 50 行。切换对照、折线和翻页后仍只有一次执行。验证 50,000 行提示、无数值列、空结果和查询失败 |
| 编辑 | SQLite 模拟取消、切标签保留、放弃和部分写入。三行中第三行失败，重试后总写入请求为四次。MySQL、PostgreSQL 模拟断线导致写入结果未知，关闭表标签时禁止直接重试 |
| 搜索与监控 | PostgreSQL 默认只搜当前库，手动跨库区分同名表和无权限库。切至 SQL 后仅采集核心指标，切走连接后暂停，模拟断开重连后速率重新计数。另检查计数重置、零值和采样间断 |
| SQLite 文件 | 单独编译本项目 SQLite 管理器和新增的 Rust 测试，使用临时真实文件验证零字节、建表、建视图和文件大小变化。1 项通过 |

## 未完成的验证

完整 `cargo test --manifest-path src-tauri/Cargo.toml` 在 Windows 加载测试程序时返回 `0xc0000139 STATUS_ENTRYPOINT_NOT_FOUND`，未进入测试主体。独立 SQLite 测试无法覆盖 Tauri 桥接。

启动 `pnpm tauri dev --no-watch` 时默认端口已有开发服务，换用临时端口后构建遇到 Windows 文件占用错误 32。保留原有开发会话。主窗口与独立窗口间的迁移、批量关闭、真实数据库的权限和重连、MongoDB 文档读写与 Redis 键值操作尚待在隔离桌面环境联调。
