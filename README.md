# DSH Thinking Probe

DSH（DeepSeek Harness）自定义提供商**思考强度探测**插件。

针对 `llm-pi-ai` 适配的自定义 OpenAI 兼容网关，在「设置」页一键做能力探测，自动判断该网关是否支持 `reasoning_effort`、`thinking` 对象、`developer` 角色，并把结果写回设置——模型选择器立刻出现强度下拉。

## 它解决什么问题

DSH 的 `llm-pi-ai` 适配层把每个用户自定义提供商都路由到 [pi-ai](https://github.com/badlogic/pi-mono) 目录调用同一组 OpenAI 兼容方言。但 `llm-pi-ai` 的 `compat` schema 只暴露了两个开关：

- `thinkingFormat`：方言选择（`openai` / `deepseek`）
- `supportsReasoningEffort`：是否发送 `reasoning_effort` 字段

实际网关行为千差万别：

| 网关类型 | 期望行为 | 实际行为 |
|---|---|---|
| 标准 OpenAI 兼容 | 接受 `developer` 角色 + `reasoning_effort` | ✓ |
| 小红书 dots 这类私有网关 | 接受 `reasoning_effort` 但**拒绝 `developer` 角色** | ✗ 400 |
| DeepSeek 官方镜像 | 接受 `thinking: {type:'enabled'}` 对象 | ✓ |
| 部分第三方中转 | 接受所有请求但 `reasoning_effort` 是空跑 | ✓ 但无效果 |

直接打开 `reasoning_effort` 会出现「声明了档位但网关 400」的情况。本插件通过真实探测告诉你这个网关到底支持什么方言，并给出**每种场景的修复方案**——点一下按钮就把档位和 compat 写回设置。

## 功能

- **3 阶段并发探测**：基础连通性 → `reasoning_effort` 6 个档位 → `thinking` 对象，所有阶段内部 `Promise.all` 并发
- **进度可视化**：旋转图标 + 进度条 + 阶段标签 + 已完成数 / 总数 + 实时计时（精度 100ms）
- **结果明细表**：每条探测一行（图标 / 中文名 / 探针参数 / HTTP 状态码 / 耗时 / 错误摘要），失败行可看到具体 4xx 错误原因
- **裁决条**：成功 / 警告 / 失败三种配色，标题 + 详细说明
- **多档修复方案**：每种探测结果都有对应推荐操作（应用档位 / 强制 system 角色 / 不声明 / 重试），推荐项带角标
- **自适应强制 system 角色**：写入 `compat.supportsDeveloperRole` 后自动回读验证，未生效会明确报错（不需要的 DSH 用户完全无感）
- **停止按钮**：探测中可以随时取消，子进程立刻被 `terminate()`
- **早停**：基础阶段全失败时跳过 `reasoning_effort` 和 `thinking` 阶段，省 6s+
- **可重入**：同一模型重复点「探测」会自动取消前一次，不会排队

## 安装

DSH 通过 `cordis.patch.yml` 加载 npm 包。

```bash
# 用 DSH 自带的 plugin 命令
dsh plugin --profile web add /path/to/dsh-thinking-probe
```

或者手动复制并在 `cordis.yml` 加 patch：

```bash
cp -r /path/to/dsh-thinking-probe ~/.dsh/patches/
```

```yaml
# ~/.dsh/cordis.yml
patches:
  - ./patches/dsh-thinking-probe/cordis.patch.yml
```

重启 DSH。**无需任何手动修改 node_modules**。

## 使用

1. 重启 DSH
2. 进入「设置 → 思考强度探测」
3. 选择一个自定义提供商（必须是 `openai-completions` 协议且 baseURL 已配置）
4. 点击模型行的「探测」
5. 看到实时进度条 + 完成后结果表 + 裁决条
6. 选择一个推荐方案（一键写入），模型选择器立刻出现强度下拉

## 探测算法

每个阶段在独立的子进程跑，对 `baseURL/chat/completions` 发一组最小请求（`max_tokens=1`，仅 system 消息）：

```
base 阶段（并发 3 路）：
  - baseline         { messages:[{role:system}], max_tokens:1 }
  - baseline-plain   { messages:[{role:system}] }              ← 不带 max_tokens
  - developer-role   { messages:[{role:developer}], max_tokens:1 }

efforts 阶段（并发 6 路）：
  - effort-low / medium / high / xhigh / max / none
    { messages:[{role:system}], max_tokens:1, reasoning_effort:<level> }

thinking 阶段（并发 2 路）：
  - thinking-enabled  { messages:[{role:system}], max_tokens:1, thinking:{type:'enabled'} }
  - thinking-disabled { messages:[{role:system}], max_tokens:1, thinking:{type:'disabled'} }
```

每个请求 3 秒超时，硬截止 20 秒，子进程隔离运行避免污染 Host。

## 裁决逻辑

| 探测结果 | 裁决 | 推荐方案 |
|---|---|---|
| 全部失败 | 无法连接网关或认证失败 | 检查 BaseURL/Key |
| `developer-role` 失败 + 至少一个 effort 档位通过 | 网关接受 `reasoning_effort` 但拒 `developer` | **强制 system 角色**（如 schema 不支持会明确报错） |
| `developer-role` 失败 + 全部 effort 失败 | 网关只支持标准 system 角色 | 不声明 |
| `developer-role` 通过 + 多个 effort 档位通过 | 网关支持完整 reasoning_effort 方言 | 应用 `off` + 通过的档位 |
| `developer-role` 通过 + effort 全失败 + thinking 通过 | 网关支持 DeepSeek 风格 thinking 对象 | 应用 `thinking` 方言 |
| effort 全失败 + 错误信息含 `one of: ...` | 网关档位命名不一样 | 按网关提示应用 |
| 触发了 429 / RPM 限流 | 结论不全 | 稍后重试 |

## 关于「强制 system 角色」

点击「强制 system 角色」按钮时，插件会：

1. 把 `compat.supportsDeveloperRole: false` 写入该提供商的 settings
2. **立刻回读验证**字段是否还在 settings 里
3. 如果在 → 成功，DSH 启用思考时会用 `system` 角色而不是 `developer`
4. 如果不在 → 报错提示（说明你装的 `dsh-llm-pi-ai` schema 不接受该字段）

这是**自适应**：99% 的用户装完即用，无需任何操作。少数 DSH 装在私有 npm 源上、`dsh-llm-pi-ai` 版本很老的用户会看到错误提示，按下面打补丁即可：

### 强制启用补丁（仅报错时需要）

修改 DSH 安装目录下：

```
node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-llm-pi-ai/lib/index.js
```

两处改动：

**1. `compatProfile` schema（约 1335 行）加一行：**

```js
const compatProfile = z.object({
  thinkingFormat: z.union(SUPPORTED_THINKING_FORMATS),
  supportsReasoningEffort: z.boolean(),
  supportsDeveloperRole: z.boolean()   // ← 加这一行
});
```

**2. `resolveModelCompat` 函数（约 1068 行）让它读出并透传：**

```js
const thinkingFormat = entry.compat?.thinkingFormat ?? route?.thinkingFormat;
const supportsReasoningEffort = entry.compat?.supportsReasoningEffort ?? route?.supportsReasoningEffort;
const supportsDeveloperRole = entry.compat?.supportsDeveloperRole ?? route?.supportsDeveloperRole;
if (thinkingFormat === void 0 && supportsReasoningEffort === void 0 && supportsDeveloperRole === void 0) return {};
const api = entry.api ?? route?.api;
const base = route?.compat;
return { compat: {
  ...base?.api === api ? base.compat : void 0,
  ...thinkingFormat === void 0 ? {} : { thinkingFormat },
  ...supportsReasoningEffort === void 0 ? {} : { supportsReasoningEffort },
  ...supportsDeveloperRole === void 0 ? {} : { supportsDeveloperRole }
} };
```

> `pnpm install` / DSH 重装会丢失这个补丁。长期方案是给 `dsh-llm-pi-ai` 提 PR。

## 限制

- **仅支持 `openai-completions` 协议的提供商**（这是 pi-ai 调用 OpenAI 方言的协议名）
- **需要网关已配置 BaseURL 才能探测**（在 DSH 的「模型」页设置）
- **探测时使用最小请求**（`max_tokens=1`），无法区分「网关接受请求但参数不生效」的情况——比如某些中转返回 200 但忽略 `reasoning_effort`，这种需要在真实对话中验证
- **每次探测最多 11 个 HTTP 请求**，会计入网关速率限制

## 开发

```bash
# 克隆仓库
git clone https://github.com/petrel001/dsh-thinking-probe.git
cd dsh-thinking-probe

# 跑测试（13 个用例覆盖语法、并发、早停）
npm test

# 直接引用本地路径到 DSH
dsh plugin --profile web add /path/to/dsh-thinking-probe
```

## 文件结构

```
dsh-thinking-probe/
├── src/
│   ├── index.js      # Host: 设置 RPC 端点 list/run/cancel/apply，生成探测子进程
│   └── client.js     # Client: 设置页 UI，通过 ModuleLoader 注入
├── cordis.patch.yml  # DSH bundle loader 配置
├── package.json      # npm 元数据 + dsh 段
├── README.md
├── LICENSE
├── CHANGELOG.md
└── test/
    └── run-probe.mjs # 单元测试
```

## 协议

MIT
