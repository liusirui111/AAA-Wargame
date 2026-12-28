# 战线 1914 协作指南

## 从需求到发布

一项需求对应一个短期分支和一个合并请求。开发从 `develop` 开始，两条战线在这里联调。准备发版时，由版本负责人汇总改动和验收结果，发起 `develop` 到 `main` 的合并请求。

| 分支或标签 | 用途 | 示例 |
| --- | --- | --- |
| `main` | 公开源码基线，保留每次整版合入记录 | 东线战役整版合入 |
| `develop` | 集成引擎、界面、协议与测试 | 自定义结算分数联调 |
| `feat/*` | 新玩法或工具 | `feat/east-victory` |
| `fix/*` | 可复现的缺陷 | `fix/bridge-routing` |
| `test/*`、`docs/*` | 验收脚本、玩家说明 | `test/rout-recovery` |
| `v主版本.次版本.修订号` | 已验收的可玩版本，指向 `main` 上对应提交 | `v0.1.0` |

短期分支合入 `develop` 时可压缩为一次中文提交。整版合入 `main` 时保留合并历史，让下一版能沿用共同祖先。线上紧急修复从 `main` 分出，验收合入后及时同步回 `develop`。修复已公开的错误提交用新提交或 `git revert`，禁止强推覆盖历史。

## 多人并行

1. 负责人先明确改动范围和验收条件。涉及引擎状态、存档、房间协议或前端类型时，先约定字段、默认行为和旧档处理。
2. 各人使用独立克隆或工作树。多人共用同一个目录时，只由集成人切换分支和暂存文件，避免把他人的未完工作带进提交。
3. 提交前查看暂存差异，按文件选择改动。用中文概括行为，例如「修复友军占桥时援军反复绕路」。保留已有注释，新增注释用中文，程序日志和报错用英文。
4. 提交合并请求时注明测试版本、复现步骤、通过和失败项。界面改动附脱敏截图。代码改动后，用新提交重跑受影响的检查。

## 本地验证

使用 Go 1.25、Node.js 24。下列命令在仓库根目录的 PowerShell 7 中执行。

```powershell
npm --prefix web ci
$env:WARGAME_AI_GRAND = "1"
$env:WARGAME_AI_EAST = "1"
.\scripts\check.ps1
node --test web/src/settlement-session.test.mjs
go test -tags desktop -run '^TestPreview' -count=1 ./cmd/desktop
```

两个环境变量启用大地图实图推演。桌面检查使用 Windows 和已构建的 `web/dist`。窗口实测另需 WebView2，步骤见[本地启动](README.md#本地启动)。Linux 或 macOS 可以分别运行 `go test ./...`、`go vet ./...`、`npm --prefix web test` 和 `npm --prefix web run build`。

联机回归使用独立端口和空存档目录。先完成网页构建，在一个终端启动测试服务。

```powershell
go run . -addr 127.0.0.1:19391 -data ./work/ci-rooms
```

在另一个终端运行整组检查。

```powershell
.\scripts\test-campaigns.ps1 -BaseUrl http://127.0.0.1:19391/
```

结束后在服务终端按 Ctrl+C。不要把测试指向玩家房间。工作流仅执行构建和自动化检查，不部署服务器。发布前另验 Windows 实际窗口、重连、旧存档和本版改动涉及的战例。安装包、校验和与版本说明随 GitHub Release 发布。

## 公开内容

提交源码、依赖锁文件、必要美术资源和经过核对的文档。保留仓库中的 Windows 图标资源，修改图标时可运行 `scripts/build-icon.ps1` 重新生成。真实联机地址只留在本机配置或私有构建参数中。不要提交凭据、对局存档、临时工作目录、测试日志或原始截图。
