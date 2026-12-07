# Station 存储/数据库指南

> 源码位置: `apps/station/frame/core/store/`

## 1. 架构概览

Station 的存储层基于 GORM 封装, 采用**依赖注入 + 全局访问器**模式. 核心设计:

- `Store` 接口抽象了所有存储操作
- 通过 `InjectStore` 注入具体实现, `GetStore`/`GetRDS` 全局获取
- 支持多数据库实例 (通过 `RDSMap`)
- 驱动注册机制 (`RegisterDriver`) 解耦数据库方言
- `InitTableHooks` 钩子模式实现分布式表迁移

```
驱动注册 (SQLite/PostgreSQL)
       │
       ▼
  nativeStore.Init()
       │
       ├── 按 RDSMap 配置创建 gorm.DB 实例
       ├── InjectStore() 全局注入
       └── 执行 afterInitHooks (AutoMigrate)
       │
       ▼
  业务层通过 store.GetRDS(ctx) 获取 *gorm.DB
```

---

## 2. Store 接口

```go
// frame/core/store/store.go
type Store interface {
    Init(ctx context.Context, opts ...option.Option) error
    RDS(ctx context.Context, opts ...RDSDMLOption) (*gorm.DB, error)
    Name() string
}
```

| 方法 | 说明 |
|------|------|
| `Init` | 初始化存储, 创建数据库连接 |
| `RDS` | 获取 GORM DB 实例, 可通过 `RDSDMLOption` 指定库名 |
| `Name` | 返回存储实现的名称 (如 `"native"`) |

---

## 3. 全局访问器

### 3.1 GetRDS - 获取数据库实例

```go
func GetRDS(ctx context.Context, opts ...RDSDMLOption) (*gorm.DB, error)
```

这是业务代码最常用的入口:

```go
// 获取默认数据库
rds, err := store.GetRDS(ctx)

// 获取指定名称的数据库
rds, err := store.GetRDS(ctx, store.WithRDSDBName("ai_chat"))

// 获取指定 RDS 实例
rds, err := store.GetRDS(ctx, store.WithRDSName("postgres"))
```

### 3.2 GetStore - 获取 Store 实例

```go
func GetStore(ctx context.Context, opts ...GetOption) (Store, error)
```

当需要直接操作 Store 接口时使用, 通常不需要直接调用.

### 3.3 InjectStore - 注入 Store 实现

```go
func InjectStore(ctx context.Context, s Store) error
```

由框架在启动时调用, 将具体的 Store 实现注入到全局单例. 此方法只能调用一次, 重复调用返回 `ErrStoreAlreadyInjected`.

---

## 4. RDS 查询选项

```go
// frame/core/store/options.go
type RDSDMLOption func(*RDSDMLOptions)

type RDSDMLOptions struct {
    Name   string   // RDS 实例名称 (标识不同的数据库连接)
    DBName string   // 数据库名称 (同一实例下的不同库)
}
```

两个选项函数:

```go
// 选择特定 RDS 实例 (对应 YAML 中 gorm 数组的 name 字段)
store.WithRDSName("postgres")

// 选择特定数据库名 (在同一 RDS 实例下切换库)
store.WithRDSDBName("ai_chat")
```

使用场景:

```go
// 场景一: 系统只有一个默认数据库
rds, err := store.GetRDS(ctx)

// 场景二: 子服务使用独立数据库
rds, err := store.GetRDS(ctx, store.WithRDSDBName("oss"))

// 场景三: 连接不同类型的数据库实例
rds, err := store.GetRDS(ctx, store.WithRDSName("postgres"))
```

---

## 5. GORM 驱动注册

```go
// frame/core/store/gorm.go
func RegisterDriver(name string, open func(dsn string) gorm.Dialector)
func GetDialector(name string) func(name string) gorm.Dialector
```

驱动需要在 `init()` 中注册, 名称对应 YAML 配置中的 `driver` 字段:

```go
// frame/core/plugin/store/rds/sqlite/
func init() {
    store.RegisterDriver("sqlite", func(dsn string) gorm.Dialector {
        return sqlite.Open(dsn)
    })
}
```

重复注册同名驱动会 panic.

### 5.1 YAML 驱动配置

```yaml
peers:
  store:
    rds:
      gorm:
        - name: sqlite
          driver: sqlite
          default: true
          enable: true
          dsn: "file:peers.db?cache=shared&_fk=1"

        - name: postgres
          driver: postgres
          enable: false
          default: false
          dsn: "host=localhost user=peer password=peer dbname=peer_native port=5432 sslmode=disable"

        - name: oss
          driver: postgres
          enable: false
          default: false
          dsn: "host=localhost user=peers_touch password=peers_touch dbname=peers_touch port=5432 sslmode=disable"
```

每个 RDS 配置项:

| 字段 | 说明 |
|------|------|
| `name` | 实例标识名, 用于 `WithRDSName` 查找 |
| `driver` | 驱动名, 对应 `RegisterDriver` 注册的名称 |
| `default` | 是否为默认实例, `GetRDS(ctx)` 不带选项时使用 |
| `enable` | 是否启用, `false` 时跳过初始化 |
| `dsn` | GORM 连接字符串 |

---

## 6. Native Store 实现

`frame/core/plugin/native/store/native.go` 是框架内置的 Store 实现:

```go
type nativeStore struct {
    opts       *store.Options
    defaultRDS string            // 默认 RDS 实例名
    db         map[string]*gorm.DB  // name -> gorm.DB 实例池
}
```

初始化流程:

```go
func (n *nativeStore) Init(ctx context.Context, opts ...option.Option) error {
    // 1. 遍历 RDSMap, 为每个 enabled 的配置创建 gorm.DB
    for _, rds := range n.opts.RDSMap {
        if rds.Enable {
            dialector := store.GetDialector(rds.Driver)
            n.db[rds.Name], _ = gorm.Open(dialector(rds.DSN), gormConfig)
            if rds.Default {
                n.defaultRDS = rds.Name
            }
        }
    }

    // 2. 注入到全局 store
    store.InjectStore(ctx, n)

    // 3. 执行所有 afterInitHooks (AutoMigrate 等)
    for _, hook := range store.GetAfterInitHooks() {
        hook(ctx, n.db[n.defaultRDS])
    }
}
```

---

## 7. InitTableHooks 模式

这是 Station 中实现**分布式表自动迁移**的核心模式. 各模块通过 `init()` 注册迁移钩子, 框架在 Store 初始化完成后统一执行.

### 7.1 API

```go
// frame/core/store/rds.go
func InitTableHooks(funcs ...func(ctx context.Context, rds *gorm.DB))
func GetAfterInitHooks() []func(ctx context.Context, rds *gorm.DB)
```

### 7.2 使用方式一: 集中式迁移

在 `model/db/automigrate.go` 中集中注册所有核心表:

```go
// frame/touch/model/db/automigrate.go
func init() {
    store.InitTableHooks(func(ctx context.Context, rds *gorm.DB) {
        err := rds.AutoMigrate(
            &Actor{}, &ActorTouchMeta{}, &PeerAddress{}, &ActorStatus{},
            &OAuthClient{}, &OAuthAuthCode{}, &OAuthToken{},
            &Conversation{}, &ConvMember{}, &Message{},
            &Post{}, &PostContent{}, &PostMedia{},
            &Follow{}, &PollVote{},
        )
        if err != nil {
            panic(fmt.Errorf("auto migrate failed: %v", err))
        }
    })
}
```

### 7.3 使用方式二: 模块级迁移

每个子服务在自己的 model 包中注册:

```go
// app/subserver/conversation/infrastructure/persistence/schema.go
func init() {
    store.InitTableHooks(func(ctx context.Context, rds *gorm.DB) {
        err := rds.AutoMigrate(
            &ConversationModel{},
            &ConversationMemberModel{},
            &ConversationEventModel{},
            &ConversationReadCursorModel{},
        )
        if err != nil {
            panic(fmt.Errorf("conversation auto migrate failed: %v", err))
        }
    })
}
```

### 7.4 使用方式三: 插件 init 中注册

```go
// app/subserver/oss/plugin.go
func init() {
    config.RegisterOptions(&ossOptions)
    store.InitTableHooks(func(ctx context.Context, rds *gorm.DB) {
        _ = rds.AutoMigrate(&ossmodel.FileMeta{})
    })
    plugin.SubserverPlugins["oss"] = &ossPlugin{}
}
```

### 7.5 使用方式四: 服务初始化中注入依赖

除了 AutoMigrate, 钩子也可用于初始化依赖:

```go
// frame/touch/social/service/post_service.go
func init() {
    store.InitTableHooks(func(ctx context.Context, rds *gorm.DB) {
        gormDB = rds
        postRepo = repository.NewPostRepository(rds)
        postContentRepo = repository.NewPostContentRepository(rds)
        likeRepo = repository.NewLikeRepository(rds)
        postConverter = converter.NewPostConverter(likeRepo)
    })
}
```

---

## 8. Subserver 中的数据库使用模式

### 8.1 在 Init 中获取 RDS 并迁移

这是 subserver 中最常见的模式:

```go
func (s *aiChatSubServer) Init(ctx context.Context, opts ...option.Option) error {
    // 获取指定名称的数据库
    rds, err := store.GetRDS(ctx, store.WithRDSDBName(s.opts.DBName))
    if err != nil {
        return err
    }

    // 自动迁移表结构
    if err = rds.AutoMigrate(
        &models.User{},
        &models.Provider{},
        &models.Session{},
        &models.Topic{},
        &models.Message{},
    ); err != nil {
        return err
    }

    return nil
}
```

### 8.2 在服务层获取 RDS

服务层方法中按需获取:

```go
type memberService struct {
    dbName string
}

func (s *memberService) getDB(ctx context.Context) (*gorm.DB, error) {
    return store.GetRDS(ctx, store.WithRDSDBName(s.dbName))
}

func (s *memberService) AddMember(ctx context.Context, groupULID, actorDID string) error {
    rds, err := s.getDB(ctx)
    if err != nil {
        return err
    }
    return rds.Create(&model.GroupMember{
        GroupULID: groupULID,
        ActorDID:  actorDID,
    }).Error
}
```

### 8.3 DDD 架构中的 Repository 模式

friend_chat 子服务展示了更标准的 DDD 用法:

```go
// infrastructure 层
func (s *subServer) Init(ctx context.Context, opts ...option.Option) error {
    rds, err := store.GetRDS(ctx)
    if err != nil {
        return err
    }

    // 创建 Repository
    repo := infrastructure.NewGormRepo(rds)
    if err := repo.AutoMigrate(); err != nil {
        return err
    }

    // 注入到应用服务
    s.service = application.NewService(repo)
    return nil
}
```

---

## 9. 事务使用模式

GORM 事务在 Station 中的标准写法:

```go
func (s *service) TransferFunds(ctx context.Context, from, to string, amount int) error {
    rds, err := store.GetRDS(ctx)
    if err != nil {
        return err
    }

    return rds.Transaction(func(tx *gorm.DB) error {
        if err := tx.Model(&Account{}).
            Where("id = ?", from).
            Update("balance", gorm.Expr("balance - ?", amount)).Error; err != nil {
            return err
        }

        if err := tx.Model(&Account{}).
            Where("id = ?", to).
            Update("balance", gorm.Expr("balance + ?", amount)).Error; err != nil {
            return err
        }

        return nil
    })
}
```

---

业务服务持有事务 `tx` 时，所有依赖同一状态的读取、授权校验和写入必须使用
这个 `tx`。通过已有的 `WithDB`、事务参数或服务 DB 注入入口传递，
不能在事务内重新调用 `store.GetRDS` 获取另一连接；单连接池会因此互相等待，
多连接池也可能读到与当前提交不一致的状态。

持久运行身份和快照中的时间使用 UTC。比较或摘要按同一规范化时间表示处理，
不能让 DB 读回的时区或位置名称改变原执行、binding 或配置快照身份。

原生文件回收跨 Agent 与 OSS Owner 时，先在 Agent 事务内核对并暂存原执行来源，
释放事务后由 OSS 保存字节及依赖。随后开启新的 Agent 事务，重新核对原授权、
位置和重放身份，在同一事务提交 Artifact 元数据与关联事件。只有提交成功后
才能通知事件订阅者。存储未完成保留具体待回收状态，不发布虚假的成果完成。
当前例子见 `apps/station/app/subserver/agent/service/native_artifact.go` 的
`persistNativeArtifactCapture`。

## 10. Model 定义规范

### 10.1 Iron Rules

1. **Every field must have an explicit `gorm:"column:xxx"` tag.** Relying on GORM's default NamingStrategy is forbidden — it silently corrupts abbreviation-heavy field names (DID, ULID, CID, SPKID, OPKID, PTID, MIME, URL, etc.).
2. **Every model must have a `TableName()` method.** GORM's default table-name generation splits abbreviations and may collide across subservers.
3. The framework provides a custom `NamingStrategy` with `NameReplacer` as defense-in-depth, but explicit tags are the primary contract. NamingStrategy alone is not sufficient — explicit tags are mandatory.

### 10.2 Column Tag Convention

- Column names use `snake_case`.
- Project abbreviations are kept as indivisible units: `did`, `ulid`, `cid`, `spk_id`, `opk_id`, `ptid`, `mime`, `url`.
- Standard GORM tags (`primaryKey`, `index`, `uniqueIndex`, `size`, `default`, `type`, `not null`, `autoCreateTime`, `autoUpdateTime`) are appended after `column:xxx` with `;` separator.

### 10.3 TableName Convention

- Frame-level models (under `frame/`): prefix `touch_`, e.g., `touch_actor`, `touch_peer`.
- Subserver models use the stable resource owner name, e.g.
  `conversations`, `conversation_members`, and `conversation_events`.
- This eliminates cross-subserver collisions without encoding retired
  implementation module names into table contracts.

### 10.4 Standard Model Example

```go
// ConversationMemberModel represents a member within a Conversation.
type ConversationMemberModel struct {
    ConversationID string    `gorm:"column:conversation_id;primaryKey"`
    PTID           string    `gorm:"column:ptid;primaryKey"`
    Role           string `gorm:"column:role;size:32;not null"`
    Muted          bool   `gorm:"column:muted;not null;default:false"`
    JoinedSequence uint64 `gorm:"column:joined_sequence;not null"`
}

func (*ConversationMemberModel) TableName() string { return "conversation_members" }

// SessionRecord represents a user login session.
type SessionRecord struct {
    SessionID    string     `gorm:"column:session_id;primaryKey;size:64"`
    UserID       string     `gorm:"column:user_id;index;size:64"`
    Email        string     `gorm:"column:email;size:256"`
    DeviceType   DeviceType `gorm:"column:device_type;size:32;default:'desktop'"`
    IPAddress    string     `gorm:"column:ip_address;size:45"`
    UserAgent    string     `gorm:"column:user_agent;size:512"`
    CreatedAt    time.Time  `gorm:"column:created_at"`
    ExpiresAt    time.Time  `gorm:"column:expires_at;index"`
    LastActiveAt time.Time  `gorm:"column:last_active_at"`
    Revoked      bool       `gorm:"column:revoked;default:false"`
}

func (*SessionRecord) TableName() string { return "touch_session_records" }
```

---

## 11. 错误处理

Store 包定义了标准错误:

```go
var ErrDBNotFound = errors.New("database not found")
var ErrStoreNotDefined = errors.New("store not defined")
var ErrStoreInitFailed = func(name string) error {
    return fmt.Errorf("store[%s] init failed", name)
}
var ErrStoreAlreadyInjected = errors.New("store already injected")
```

业务代码中应正确处理:

```go
rds, err := store.GetRDS(ctx)
if err != nil {
    if errors.Is(err, store.ErrStoreNotDefined) {
        // Store 尚未初始化
    }
    return err
}
```

---

## 12. 测试中的 Mock Store

单元测试中使用内存 SQLite:

```go
type MockStore struct {
    db *gorm.DB
}

func (m *MockStore) Init(ctx context.Context, opts ...option.Option) error { return nil }

func (m *MockStore) RDS(ctx context.Context, opts ...store.RDSDMLOption) (*gorm.DB, error) {
    return m.db, nil
}

func (m *MockStore) Name() string { return "mock-store" }

func setupMockStore() error {
    db, err := gorm.Open(sqlite.Open("file::memory:?cache=shared"), &gorm.Config{})
    if err != nil {
        return err
    }
    return store.InjectStore(context.Background(), &MockStore{db: db})
}
```
