# Order Flow Screener 订单流微观结构量化终端 v2.8 (全中文统一底层架构版)

本项目已完成底层架构重构：彻底淘汰早期的伪实时 Python 单文件模拟器，全面基于上游 [zadescoxp/order-flow-screener](https://github.com/zadescoxp/order-flow-screener) **v2.8.0 真实实时 TypeScript 订单流引擎**构建，实现 **Web 部署、Docker 容器与 Windows 桌面安装包 (`OrderFlowScreener-Setup-win64.exe`) 一体化统一代码库**。

## 一、 核心底层重构亮点

| 架构模块 | 重构方案与关键改进 |
| :--- | :--- |
| **单一实时核心引擎 (`lib/`)** | 彻底移除随机伪造引擎，直接运行 v2.8.0 真实交易所 WebSocket 适配器（Siebly SDK + 原生流）、迟到成交修正、秒级深度热力图快照、吸收/冰山单检测器、250ms Lead/Lag 互相关、3D 曲面引擎与 IndexedDB 录制回放 |
| **全中文化与双语引擎 (`lib/i18n/`)** | 默认全中文专业金融术语，顶栏支持 `中 / EN` 一键热切换；移除 Google Fonts 外链与 GA4 追踪，全面改用内嵌 `public/fonts/` 本地 Geist + 微软雅黑字体栈 |
| **安全服务端配置层 (`lib/server/`)** | 原子写入 `~/.order_flow_screener/config.json`，所有管理接口严格校验本机来源（无 `CORS: *`）并对所有 API Key 脱敏返回，彻底杜绝明文密钥泄露 |
| **AI 订单流流式研判 (`AIAnalysisDrawer`)** | 实时抽取终端真实 `MicrostructureSnapshot`（足迹图/VWAP/POC/CVD/OBI/OI 四象限/爆仓/吸收/冰山），支持 Ollama / LM Studio / vLLM 免 Key 与 9 大云端模型 SSE 流式诊断，离线自动切换真实数据确定性诊断，并提供本机 `/api/v1/chat/completions` OpenAI 兼容网关 |
| **12 大数据源并发测速与热生效** | `Promise.allSettled` 真并发延迟探测全部 12 家交易所/外汇网关；修复 Finnhub Key 写死编译期的缺陷，保存后立即热生效 |
| **KVP 兼容本地数据中心 (`LocalDataCenter`)** | 参考 KVP (Trading Hub) 架构实现按月二进制 `.bin`（105 字节精确兼容 C# `Decimal`）历史 K 线缓存与 `VTK1` 压缩 `.vtk` 逐笔归档；支持免 Key 拉取 Binance Vision 月/日包、Bybit 公开归档与 OKX 历史 K 线，支持后台 `KlineKeeper` 增量同步、CSV 导出、以及**只读一键挂载本机已有 KVP 数据目录**零重复下载 |
| **历史 K 线与足迹图无缝回填 (`HistoricalKlineChart`)** | 新增独立「历史 K 线」工作台（蜡烛 / OHLC 柱 / 平均 K 线 / 收盘线、1m~1D 周期、24H~2Y 快捷/自定义区间、EMA 20/50 + VWAP + BOLL + 成交量/Delta/CVD 副图、离线仅读本地模式与实时右缘拼接）；主足迹图支持左侧自动回填 KVP 风格合成历史 K 线，并可直接加载本地 `.vtk` 日包做真实逐笔足迹复盘 |
| **Windows 一体化桌面端 (`desktop/`)** | `Next.js standalone` + Electron 桌面壳（`ELECTRON_RUN_AS_NODE=1` 内嵌 Node，无需用户预装 Node/Python），支持 256px 图标、系统托盘、`openPath` 本地数据目录直开、`--mode self-test` 端到端 CI 自检及 Inno Setup `/VERYSILENT` 静默升级 |

## 二、 支持的市场与核心功能（完整同步 v2.8.0）

- **4 大市场**：加密货币永续合约（10 家交易所）、加密货币现货（9 家交易所）、美股/ETF/Pre-IPO 永续合约（95 支标的 + 美股交易时段提示）、OANDA 外汇 20 货币对（Finnhub）与贵金属永续。
- **足迹图与热力图**：Bid×Ask / Delta / Volume 三模式、对角失衡 & 堆叠失衡、单 K 线 POC、当日 70% 价值区与 VWAP ±1σ/±2σ、挂单流动性热力图 & 成交热力图、吸收 (`ABS`) 与冰山单 (`Iceberg`)、前日 `pPOC/pVAH/pVAL/pVWAP` 与 7 日裸 `nPOC`、TradingView 风格双轴缩放。
- **深度量化研究与 3D 曲面**：Spot vs Perp USD CVD 资金驱动拆分、12h–7d 预估爆仓热力图、4 大实时 3D 立体曲面（流动性 / 强平集群 / 跨所资金费率 / OI 分布）、自由拖拽网格布局、9 大预警、真实录制回放与全格式 CSV/PNG/Markdown/HTML 导出。

## 三、 本地开发、Web 部署与桌面打包

### 1. Web / 本地开发模式
```powershell
npm ci
npm run dev
# 访问 http://localhost:3000
```

### 2. 运行全部单元测试与生产构建
```powershell
npm test
npm run lint
npm run build
npm start
```

### 3. 本地打包 Windows 桌面版与安装程序
```powershell
npm run build
npm --prefix desktop install
node scripts/build-desktop.mjs
.\dist\OrderFlowScreener\OrderFlowScreener.exe --mode self-test
iscc installer/order-flow-screener.iss
```
安装包输出路径：`dist\OrderFlowScreener-Setup-win64.exe`。
