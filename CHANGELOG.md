# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2024-XX-XX

### Added
- **「强制 system 角色」功能回归**：dev-role 失败 + effort 档位通过的场景下，可以一键写入 `compat.supportsDeveloperRole=false`。
- **自适应验证**：写入后立即回读 settings，若 schema 丢弃该字段则返回明确错误（不静默失败）。绝大多数用户装完即用，仅少数老版 `dsh-llm-pi-ai` 用户需要打补丁。

## [0.2.0] - 2024-XX-XX

### Removed
- 「强制 system 角色」功能（一版本后又恢复，见 0.3.0）
- 手动修改 `dsh-llm-pi-ai` 的说明（拆分为可选补丁放 README 末尾）

### Changed
- 简化 `analyzeResult`：dev-role 失败时只推荐「不声明」（后又恢复，见 0.3.0）
- README 重写：安装更简洁

## [0.1.0] - 2024-XX-XX

### Added
- Initial release
- 3-phase probe (base / efforts / thinking) with parallel execution within each phase
- Real-time progress UI: spinner, phase label, completed/total, elapsed timer (100ms precision)
- Per-probe result table with friendly Chinese labels, status icon, HTTP code, latency, error preview
- Color-coded verdict banner with multiple recovery options (recommended option highlighted)
- Stop button: cancels in-flight subprocess via `handle.terminate()`
- Early stop when base phase fails entirely (saves 6s+ on unreachable gateways)
- Auto-cancel previous probe when re-clicking on the same model
- Forced system-role plan for gateways that reject `developer` role but accept `reasoning_effort`
- Bundled 4-scenario test script (`npm test`)
