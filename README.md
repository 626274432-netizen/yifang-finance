# 一方财务工作台

[打开手动资料试用](https://626274432-netizen.github.io/yifang-finance/#lin//docs)

[试用指引](outputs/staff-collab/TRIAL.md) · [合同模拟审批](https://626274432-netizen.github.io/yifang-finance/#lin//contracts)

公开试用只用虚构资料。可在同一标签页切换四个岗位，动手登记资料、核对归属、模拟补件、检查缺件、演练合同审批和阶段性交接。其他页面保留为只读示例。浏览器演练按标签页暂存，不能跨设备共享，不读取企微消息，不接受真实附件。

修改手动收件后请运行 `python3 tools/build-trial.py` 同步共享组件。追加输出文件路径可制作独立 HTML。安装 Playwright 和 Chrome 后，运行 `node tools/test-trial.cjs <完整试用网址>` 检查页面。

## 在 Mac 上运行办理工作台

在安装了 Python 3 的 Mac 上克隆或解压仓库，在仓库目录运行：

```sh
zsh outputs/staff-collab/start-trial.command
```

脚本会打开本机员工登录页。在登录页选择一个演练岗位，即可体验建单、认领、审核和归档。演练台账在首次运行时初始化并保存在 `outputs/staff-collab/collab-data/customer-trial`。生成月报 PDF 需要本机 LibreOffice。图片识别使用 Mac 的 Vision 框架和 Swift 命令行工具。

| 路径 | 内容 |
|---|---|
| `docs/` | GitHub Pages 公开演示页面 |
| `outputs/staff-collab/` | 四岗协作前端、Python 服务、报表模板与自动化测试 |
| `outputs/staff-intake/` | 早期资料交接模块源码 |
| `workbench/` | 早期单机工作台及企业微信辅助工具源码 |

正式业务环境需配置受控的后端、员工权限和独立数据库。真实业务数据与企业微信凭据请保存在业务环境中。
