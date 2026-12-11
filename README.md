# 一方财务工作台

[打开公开演示](https://626274432-netizen.github.io/yifang-finance/)

公开页面使用虚构业务资料。可以切换四个岗位、两个演练单位和十四个业务页面。GitHub Pages 发布 `docs/` 中的 HTML、CSS 和 JavaScript。

## 在 Mac 上运行办理工作台

在安装了 Python 3 的 Mac 上克隆或解压仓库，在仓库目录运行：

```sh
zsh outputs/staff-collab/start-test-group.command
```

脚本会打开本机员工登录页。在登录页选择一个演练岗位，即可体验建单、认领、审核和归档。演练台账在首次运行时初始化并保存在 `outputs/staff-collab/collab-data/local-test-group`。生成月报 PDF 需要本机 LibreOffice。图片识别使用 Mac 的 Vision 框架和 Swift 命令行工具。

| 路径 | 内容 |
|---|---|
| `docs/` | GitHub Pages 公开演示页面 |
| `outputs/staff-collab/` | 四岗协作前端、Python 服务、报表模板与自动化测试 |
| `outputs/staff-intake/` | 早期资料交接模块源码 |
| `workbench/` | 早期单机工作台及企业微信辅助工具源码 |

正式业务环境需配置受控的后端、员工权限和独立数据库。真实业务数据与企业微信凭据请保存在业务环境中。
