# 安全加固逻辑与上游同步保护清单

本文记录本项目针对“未充值用户消耗额度、余额不足仍向上游发送请求、普通用户创建无限额度 Token、批量注册获取额度”等风险增加的本地安全逻辑。

上游同步时，`core/new-api` 中的这些逻辑不能被删除、整文件替换或用上游旧实现覆盖。上游的新功能可以合并，但必须继续满足本文列出的安全不变量。

## 安全不变量

1. 普通用户不能创建 `unlimited_quota=true` 的 Token。
2. 普通用户不能把已有的普通 Token 修改成 `unlimited_quota=true`。
3. 未设置角色时按普通用户处理，不能因为角色上下文缺失而放行无限额度 Token。
4. 收费请求发送到上游之前，必须完成用户钱包/订阅和 Token 的原子预扣；预扣失败时不能发送上游请求。
5. 钱包余额不足时不能通过结算阶段把钱包扣成负数。实际用量超过预扣量时，补扣仍必须经过余额检查。
6. Token 额度不足时，普通 Token 不能继续发送请求；只有明确授权的无限额度 Token 才能跳过 Token 额度限制。
7. 新用户不能因为默认 Token、注册赠送额度或邀请奖励自动获得可无限消耗的额度。生产环境默认关闭自动 Token，注册和新用户额度应按生产配置显式控制。
8. 注册接口、关键接口的限流配置必须保留，不能在 Compose 或环境模板中被恢复为不受保护的默认值。

## 关键实现位置

| 风险/功能 | 文件 | 必须保留的实现 |
| --- | --- | --- |
| 无限额度 Token 权限 | `core/new-api/controller/token.go` | `validateUnlimitedQuotaPermission`；`AddToken` 和 `UpdateToken` 调用该函数 |
| 钱包原子预扣 | `core/new-api/model/quota_reserve.go` | `TryReserveUserQuota` 使用原子检查并扣减 |
| Token 原子预扣 | `core/new-api/model/quota_reserve.go` | `TryReserveTokenQuota` 使用原子检查并扣减 |
| 钱包资金来源 | `core/new-api/service/funding_source.go` | `WalletFunding.PreConsume` 必须调用 `TryReserveUserQuota`，余额不足返回 `ErrInsufficientWalletQuota` |
| 统一预扣入口 | `core/new-api/service/billing_session.go` | 预扣失败映射为余额不足错误，不能继续提交上游请求 |
| 普通 Token 请求拦截 | `core/new-api/service/quota.go` | `PreConsumeTokenQuota` 必须调用 `TryReserveTokenQuota` |
| 注册/限流环境默认值 | `.env.docker.example`、`docker-compose.prod.yml` | `GENERATE_DEFAULT_TOKEN=false`、注册限流、关键接口限流 |
| 环境变量读取 | `core/new-api/common/init.go` | `GENERATE_DEFAULT_TOKEN`、`REGISTER_RATE_LIMIT_*`、`CRITICAL_RATE_LIMIT_*` 的读取逻辑 |

## 生产环境推荐配置

生产环境的 `.env.docker` 至少确认以下配置。实际是否允许注册，还应在系统设置中确认 `RegisterEnabled=false`、`PasswordRegisterEnabled=false`，并将 `QuotaForNewUser=0`、`QuotaForInviter=0` 作为安全默认值。

```env
GENERATE_DEFAULT_TOKEN=false
REGISTER_RATE_LIMIT_ENABLE=true
REGISTER_RATE_LIMIT=1
REGISTER_RATE_LIMIT_DURATION=86400
CRITICAL_RATE_LIMIT_ENABLE=true
CRITICAL_RATE_LIMIT=20
CRITICAL_RATE_LIMIT_DURATION=1200
```

## 上游同步操作要求

同步前必须保证 `core/new-api` 工作区干净，并先提交本地安全修复。推荐流程：

```bash
cd /home/jing/new-api-platform
git status --short
git -C core/new-api status --short

./scripts/sync-upstream.sh --check
./scripts/sync-upstream.sh --merge
./scripts/assemble-extensions.sh
./scripts/verify-core-compatibility.sh
```

如果发生冲突：

1. 不能直接执行 `git checkout --theirs` 覆盖 `controller/token.go`、`model/quota_reserve.go`、`service/billing_session.go`、`service/funding_source.go` 或 `service/quota.go`。
2. 保留上游的结算一致性、幂等性和错误处理改进，再把本文列出的本地安全不变量合并回去。
3. 重新运行安全测试和兼容性检查，确认后才能提交 merge commit。
4. 不能为了通过检查而删除测试、删除断言或降低余额校验。

## 同步后的强制验证

```bash
cd /home/jing/new-api-platform
./scripts/assemble-extensions.sh
./scripts/verify-core-compatibility.sh

cd core/new-api
go test ./service ./model
go test ./controller -run 'Test(AddTokenRejectsUnlimitedQuotaForCommonUser|AddTokenAllowsUnlimitedQuotaForAdministrator|UpdateTokenRejectsUnlimitedQuotaForCommonUser)$'
```

如果上述关键文件、函数或测试缺失，视为同步失败，不能推送。只有确认安全逻辑仍存在，才可以提交 `core/new-api` 子模块指针并推送外层仓库。

## 变更原则

- 上游同步可以重构实现，但不能改变上述安全不变量。
- 平台功能优先放在 `extensions/`；需要修改 core 时，必须在本文和冲突手册中登记稳定接缝。
- 新增安全修复时，必须同时更新本文、添加回归测试，并在 `scripts/verify-core-compatibility.sh` 中增加不可删除的关键断言。

## 上游同步时的安全覆盖判定原则

同步 `upstream/main` 时，不能仅因为上游版本更新就覆盖本地安全修复。对于每一项可能被上游删除、弱化或替换的本地安全逻辑，必须按以下顺序处理：

1. **先识别覆盖范围**：比较上游变更是否触及额度预扣、钱包结算、Token 权限、注册/关键接口限流、默认额度、会话安全、依赖版本或 Docker 生产配置。
2. **再判断覆盖后的安全性**：检查上游实现是否仍满足本文“安全不变量”，并通过代码审查、回归测试和并发/错误路径测试确认。仅仅“代码可以编译”或“上游已有类似功能”不能视为安全等价。
3. **无风险才允许覆盖**：如果上游实现经过确认满足相同或更强的安全约束，且没有引入绕过路径，才可以采用上游实现。
4. **有风险必须保留本地安全策略**：如果上游会删除、放宽或绕过本地安全约束，则应先合并上游的正常功能、修复、性能和兼容性改动，再将本地安全策略重新应用到合并结果；不得使用 `git checkout --theirs` 覆盖受保护文件。
5. **安全优先于同步完整性**：宁可保留本地安全实现并记录待适配项，也不能为了追平上游而接受普通用户创建无限额度 Token、余额不足仍发送请求、注册限流消失或默认配置失去保护。
6. **同步完成后必须验证**：重新检查关键符号和配置，执行安全回归测试、依赖审计、构建、Core 兼容性检查及格式检查；只有全部通过后，才允许提交和推送。

本原则适用于未来所有上游同步，不因上游版本、提交作者或合并是否无冲突而改变。无冲突合并不代表安全等价，安全判定必须单独完成。
