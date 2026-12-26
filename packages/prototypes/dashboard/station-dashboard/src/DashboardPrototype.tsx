import { useMemo, useState } from "react";
import {
  Alert,
  Button,
  DataTable,
  Descriptions,
  Dialog,
  Drawer,
  FeedbackHost,
  Field,
  Flex,
  Form,
  FormField,
  Heading,
  NumberField,
  Popconfirm,
  Segmented,
  Tag,
  Text,
  TextArea,
  TextField,
  Tooltip,
  UIProvider,
  createFeedbackChannel,
  useFormController,
  type FeedbackChannel,
  type TableColumn,
  type Tone,
} from "@peers-touch/ui";
import {
  Activity,
  ArrowRight,
  Check,
  CircleGauge,
  Copy,
  KeyRound,
  LayoutDashboard,
  Link2,
  Network,
  Plus,
  RefreshCw,
  Route,
  Server,
  ShieldCheck,
  Ticket,
  Unplug,
  UserRound,
  Users,
} from "lucide-react";
import {
  ATTACHMENT_STAGES,
  INITIAL_ATTACHMENTS,
  INITIAL_INVITATIONS,
  RELAY_AP,
  RELAY_EU,
  RELAY_SERVICE,
  STATION,
  buildRoutes,
  type AttachmentRow,
  type AttachmentState,
  type InvitationRow,
  type OperatorView,
  type RouteRow,
} from "./prototypeData";
import "./index.css";
import { ModelServiceAdminWireflow, ModelServiceWireflowTheme } from '../../../shared/ModelServiceWireflow';
import { isModelWireflow } from '../../../shared/modelServiceWireflowState';
import { AIProviderSettingsPrototype } from './AIProviderSettingsPrototype';
import { ProviderPluginManagerPrototype } from './ProviderPluginManagerPrototype';

const dashboardFeedback = createFeedbackChannel();

interface InvitationFormValues {
  label: string;
  stationPeerId: string;
  clients: number;
  bandwidth: number;
}

type StationPage = "overview" | "attachments" | "routes" | "node" | "models";
type RelayPage = "invitations" | "attachments" | "service";
type AttachMode = "attach" | "migrate";
type ImportStep = "import" | "verified";

const SAMPLE_INVITATION =
  "pt-relay-invite:v1:relay-ap:12D3KooWRelayAP9tH4mQ2w8r:home-station:8XQ2-K7MP";

const stateMeta: Record<
  AttachmentState,
  { label: string; tone: Tone }
> = {
  NOT_CONFIGURED: { label: "未配置", tone: "neutral" },
  INVITE_ISSUED: { label: "邀请已签发", tone: "info" },
  STATION_ACCEPTED: { label: "已接受", tone: "info" },
  PROVING_IDENTITY: { label: "身份证明", tone: "info" },
  ENROLLING: { label: "准入中", tone: "info" },
  RESERVING: { label: "预留中", tone: "info" },
  PUBLISHING_ROUTE: { label: "发布路由", tone: "info" },
  ACTIVE: { label: "可用", tone: "success" },
  RENEWING: { label: "续期中", tone: "info" },
  DEGRADED: { label: "降级", tone: "warning" },
  RECOVERING: { label: "恢复中", tone: "info" },
  REVOKING: { label: "撤销中", tone: "warning" },
  DETACHED: { label: "已卸载", tone: "neutral" },
};

function AttachmentStateTag({ state }: { state: AttachmentState }) {
  const meta = stateMeta[state];
  return (
    <Tag className="state-tag" tone={meta.tone}>
      {meta.label}
    </Tag>
  );
}

function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <header className="page-header">
      <div className="page-heading">
        <Heading level={4} className="page-title">{title}</Heading>
        <Text tone="secondary" className="page-description">{description}</Text>
      </div>
      {actions ? <div className="page-actions">{actions}</div> : null}
    </header>
  );
}

function SectionHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="section-header">
      <div>
        <Text strong className="section-title">{title}</Text>
        {description ? (
          <>
            <br />
            <Text tone="secondary" className="section-description">{description}</Text>
          </>
        ) : null}
      </div>
      {action}
    </div>
  );
}

function IdentityPanel({
  kind,
  name,
  peerId,
  origin,
}: {
  kind: "Station" | "Relay";
  name: string;
  peerId: string;
  origin: string;
}) {
  return (
    <div className="identity-panel">
      <span className="identity-mark">
        {kind === "Station" ? <Network size={19} /> : <Server size={19} />}
      </span>
      <div className="identity-main">
        <Flex direction="row" gap={8} align="center">
          <Text strong className="identity-name">{name}</Text>
          <Tag tone="success">Ready</Tag>
        </Flex>
        <br />
        <Text tone="secondary" className="identity-role">{kind} role process</Text>
      </div>
      <div className="identity-meta">
        <div className="mono">{peerId}</div>
        <Text tone="secondary">{origin}</Text>
      </div>
    </div>
  );
}

function NavButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      actionId={`dashboard.nav.${label}`}
      className={`nav-button ${active ? "active" : ""}`}
      leading={icon}
      onActivate={onClick}
      emphasis="quiet"
    >
      {label}
    </Button>
  );
}

export function DashboardPrototype() {
  const params = new URLSearchParams(location.search);
  const theme = params.get('theme') === 'dark' ? 'dark' : 'light';
  const surface = params.get('surface');
  return (
    <UIProvider theme={theme}>
      <FeedbackHost channel={dashboardFeedback} />
      {surface === 'provider-plugins' ? (
        <ProviderPluginManagerPrototype />
      ) : surface === 'ai-provider-settings' ? (
        <AIProviderSettingsPrototype />
      ) : (
        <StationDashboardPrototype channel={dashboardFeedback} />
      )}
    </UIProvider>
  );
}

function StationDashboardPrototype({ channel }: { channel: FeedbackChannel }) {
  const notify = useMemo(() => ({
    success: (message: string) => channel.notify({ message, tone: "success" }),
    error: (message: string) => channel.notify({ message, tone: "danger" }),
  }), [channel]);
  const [operatorView, setOperatorView] = useState<OperatorView>("station");
  const [stationPage, setStationPage] = useState<StationPage>(isModelWireflow() ? "models" : "overview");
  const [relayPage, setRelayPage] = useState<RelayPage>("invitations");
  const [attachments, setAttachments] =
    useState<AttachmentRow[]>(INITIAL_ATTACHMENTS);
  const [invitations, setInvitations] =
    useState<InvitationRow[]>(INITIAL_INVITATIONS);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachMode, setAttachMode] = useState<AttachMode>("attach");
  const [importStep, setImportStep] = useState<ImportStep>("import");
  const [invitationPackage, setInvitationPackage] =
    useState(SAMPLE_INVITATION);
  const [issueOpen, setIssueOpen] = useState(false);
  const [issuedPackage, setIssuedPackage] = useState("");
  const [migrationOpen, setMigrationOpen] = useState(false);
  const invitationForm = useFormController<InvitationFormValues>({
    label: "Home Station",
    stationPeerId: STATION.stationPeerId,
    clients: 8,
    bandwidth: 64,
  });

  const activeAttachments = useMemo(
    () => attachments.filter((item) => item.state !== "DETACHED"),
    [attachments],
  );
  const routes = useMemo(() => buildRoutes(attachments), [attachments]);

  const openAttachmentImport = (mode: AttachMode) => {
    setAttachMode(mode);
    setImportStep("import");
    setInvitationPackage(SAMPLE_INVITATION);
    setAttachOpen(true);
  };

  const verifyInvitation = () => {
    if (!invitationPackage.trim().startsWith("pt-relay-invite:")) {
      notify.error("无法验证邀请包，请粘贴 Relay 签发的完整内容。");
      return;
    }
    setImportStep("verified");
  };

  const attachDestination = () => {
    const destination: AttachmentRow = {
      key: "attachment-ap",
      relayName: RELAY_AP.name,
      relayPeerId: RELAY_AP.relayPeerId,
      controlOrigin: RELAY_AP.controlOrigin,
      stationName: STATION.name,
      stationPeerId: STATION.stationPeerId,
      nodePeerId: STATION.nodePeerId,
      generation: 1,
      visibility: "Public",
      state: "ACTIVE",
      credential: "53m remaining",
      reservation: "58m remaining",
      route: "57m remaining",
      observed: "now",
    };
    setAttachments((current) => [
      ...current.filter((item) => item.key !== destination.key),
      destination,
    ]);
    setAttachOpen(false);
    setStationPage("attachments");
    if (attachMode === "migrate") {
      setMigrationOpen(true);
    }
    notify.success(
      attachMode === "migrate"
        ? "目标 Relay 已独立挂载，源 Relay 保持可用。"
        : "Relay 已挂载并发布 Circuit 路由。",
    );
  };

  const detachRelay = (key: string) => {
    setAttachments((current) =>
      current.map((item) =>
        item.key === key
          ? {
              ...item,
              state: "DETACHED",
              route: "withdrawn",
              reservation: "closed",
              credential: "destroyed",
              detachedReason: "Station detached",
            }
          : item,
      ),
    );
    notify.success("本地路由已撤回，Station 不再使用该 Relay。");
  };

  const retryAttachment = (key: string) => {
    setAttachments((current) =>
      current.map((item) =>
        item.key === key
          ? { ...item, state: "ACTIVE", observed: "now", issue: undefined }
          : item,
      ),
    );
    notify.success("当前 generation 已恢复，未创建新的挂载。");
  };

  const revokeFromRelay = (key: string) => {
    setAttachments((current) =>
      current.map((item) =>
        item.key === key
          ? {
              ...item,
              state: "DETACHED",
              route: "withdrawn",
              reservation: "closed",
              credential: "revoked",
              detachedReason: "Relay revoked",
            }
          : item,
      ),
    );
    notify.success("准入已撤销，旧 generation 已失效。");
  };

  const issueInvitation = (values: {
    label: string;
    stationPeerId: string;
    clients: number;
    bandwidth: number;
  }) => {
    const nextPackage = `pt-relay-invite:v1:relay-eu:${RELAY_EU.relayPeerId}:${values.stationPeerId}:4PZ8-N6QK`;
    setInvitations((current) => [
      {
        key: `invite-${Date.now()}`,
        stationPeerId: values.stationPeerId,
        label: values.label,
        quota: `${values.clients} clients · ${values.bandwidth} MiB/s`,
        status: "Active",
        expires: "24h",
      },
      ...current,
    ]);
    setIssuedPackage(nextPackage);
  };

  const stationAttachmentColumns: TableColumn<AttachmentRow>[] = [
    {
      id: "relay",
      label: "Relay 节点",
      renderCell: (row) => (
        <div>
          <Text strong>{row.relayName}</Text>
          <div className="mono">{row.relayPeerId}</div>
        </div>
      ),
    },
    {
      id: "generation",
      label: "Generation",
      value: "generation",
      width: 108,
      renderCell: (row) => <span className="mono">gen {row.generation}</span>,
    },
    {
      id: "facts",
      label: "凭据 / 预留 / 路由",
      width: 214,
      renderCell: (row) => (
        <Text tone="secondary">
          {row.credential} · {row.reservation} · {row.route}
        </Text>
      ),
    },
    {
      id: "state",
      label: "状态",
      value: "state",
      width: 92,
      renderCell: (row) => <AttachmentStateTag state={row.state} />,
    },
    {
      id: "actions",
      label: "",
      width: 230,
      renderCell: (row) =>
        row.state === "DETACHED" ? (
          <Text tone="secondary">{row.detachedReason}</Text>
        ) : (
          <Flex direction="row" gap={4} align="center">
            {row.state === "DEGRADED" ? (
              <Button
                actionId={`dashboard.attachment.retry.${row.key}`}
                leading={<RefreshCw size={14} />}
                onActivate={() => retryAttachment(row.key)}
                density="compact"
              >
                恢复
              </Button>
            ) : null}
            <Button
              actionId={`dashboard.attachment.migrate.${row.key}`}
              onActivate={() => openAttachmentImport("migrate")}
              density="compact"
            >
              迁移
            </Button>
            <Popconfirm
              actionId={`dashboard.attachment.detach.${row.key}`}
              title="卸载该 Relay？"
              description="Station 将先撤回本地路由，再关闭预留并销毁凭据。"
              confirmLabel="卸载"
              cancelLabel="取消"
              onConfirm={() => detachRelay(row.key)}
            >
              <Button
                actionId={`dashboard.attachment.detach-trigger.${row.key}`}
                tone="danger"
                leading={<Unplug size={14} />}
                density="compact"
              >
                卸载
              </Button>
            </Popconfirm>
          </Flex>
        ),
    },
  ];

  const routeColumns: TableColumn<RouteRow>[] = [
    {
      id: "route",
      label: "路由",
      renderCell: (row) => (
        <Flex direction="row" gap={8} align="center">
          {row.kind === "Direct" ? (
            <ShieldCheck size={16} />
          ) : (
            <Route size={16} />
          )}
          <div>
            <Text strong>{row.via}</Text>
            <br />
            <Text tone="secondary">{row.kind}</Text>
          </div>
        </Flex>
      ),
    },
    {
      id: "destination",
      label: "目标",
      value: "destination",
      renderCell: (row) => <span className="mono">{row.destination}</span>,
    },
    { id: "visibility", label: "可见性", value: "visibility", width: 110 },
    { id: "expires", label: "有效期", value: "expires", width: 120 },
    {
      id: "state",
      label: "状态",
      value: "state",
      width: 100,
      renderCell: (row) => (
        <Tag tone={row.state === "Active" ? "success" : "warning"}>{row.state}</Tag>
      ),
    },
  ];

  const invitationColumns: TableColumn<InvitationRow>[] = [
    {
      id: "station",
      label: "目标 Station",
      renderCell: (row) => (
        <div>
          <Text strong>{row.label}</Text>
          <div className="mono">{row.stationPeerId}</div>
        </div>
      ),
    },
    { id: "quota", label: "配额", value: "quota", width: 180 },
    { id: "expires", label: "有效期", value: "expires", width: 110 },
    {
      id: "status",
      label: "状态",
      value: "status",
      width: 100,
      renderCell: (row) => (
        <Tag tone={row.status === "Active" ? "success" : "neutral"}>{row.status}</Tag>
      ),
    },
    {
      id: "action",
      label: "",
      width: 92,
      renderCell: (row) =>
        row.status === "Active" ? (
          <Popconfirm
            actionId={`dashboard.invitation.revoke.${row.key}`}
            title="撤销邀请？"
            confirmLabel="撤销"
            cancelLabel="取消"
            onConfirm={() =>
              setInvitations((current) =>
                current.map((item) =>
                  item.key === row.key
                    ? { ...item, status: "Revoked" }
                    : item,
                ),
              )
            }
          >
            <Button
              actionId={`dashboard.invitation.revoke-trigger.${row.key}`}
              tone="danger"
              density="compact"
            >
              撤销
            </Button>
          </Popconfirm>
        ) : null,
    },
  ];

  const relayAttachmentColumns: TableColumn<AttachmentRow>[] = [
    {
      id: "station",
      label: "已准入 Station",
      renderCell: (row) => (
        <div>
          <Text strong>{row.stationName}</Text>
          <div className="mono">{row.stationPeerId}</div>
        </div>
      ),
    },
    {
      id: "nodePeerId",
      label: "Node PeerID",
      value: "nodePeerId",
      renderCell: (row) => <span className="mono">{row.nodePeerId}</span>,
    },
    {
      id: "generation",
      label: "Generation",
      value: "generation",
      width: 110,
      renderCell: (row) => <span className="mono">gen {row.generation}</span>,
    },
    {
      id: "state",
      label: "状态",
      value: "state",
      width: 90,
      renderCell: (row) => <AttachmentStateTag state={row.state} />,
    },
    {
      id: "action",
      label: "",
      width: 116,
      renderCell: (row) =>
        row.state !== "DETACHED" ? (
          <Popconfirm
            actionId={`dashboard.admission.revoke.${row.key}`}
            title="撤销该 Station 的准入？"
            description="Relay 将推进 generation 并拒绝旧凭据和路由。"
            confirmLabel="撤销准入"
            cancelLabel="取消"
            onConfirm={() => revokeFromRelay(row.key)}
          >
            <Button
              actionId={`dashboard.admission.revoke-trigger.${row.key}`}
              tone="danger"
              density="compact"
            >
              撤销准入
            </Button>
          </Popconfirm>
        ) : (
          <Text tone="secondary">已清理</Text>
        ),
    },
  ];

  const stationContent = (() => {
    if (stationPage === "attachments") {
      return (
        <>
          <PageHeader
            title="Relay 挂载"
            description="当前 Station 可挂载多个彼此独立的 Relay 目标"
            actions={
              <Button
                actionId="dashboard.attachment.open-import"
                leading={<Plus size={15} />}
                onActivate={() => openAttachmentImport("attach")}
                emphasis="primary"
              >
                导入 Relay 邀请
              </Button>
            }
          />
          <div className="page-canvas stable-page">
            <Alert
              tone="info"
              title="每次挂载都从 Relay 签发的邀请包开始"
              description="不扫描、不推荐也不自动选择 Relay。迁移会创建新的独立挂载，源挂载在确认前保持可用。"
            />
            <section className="section">
              <SectionHeader
                title="已配置挂载"
                description="可用状态要求凭据、Circuit v2 预留、签名路由与 generation 一致"
              />
              <DataTable
                className="data-table"
                columns={stationAttachmentColumns}
                rows={attachments}
                rowKey="key"
                presentation="embedded"
              />
            </section>
          </div>
        </>
      );
    }

    if (stationPage === "routes") {
      return (
        <>
          <PageHeader
            title="路由候选"
            description="Direct 与各 Relay Circuit 路由保持独立"
          />
          <div className="page-canvas stable-page">
            <section className="section">
              <SectionHeader
                title="已验证路由"
                description="一个 Relay 的故障或撤销不会改写其他路由"
              />
              <DataTable
                className="data-table"
                columns={routeColumns}
                rows={routes}
                rowKey="key"
                presentation="embedded"
              />
            </section>
          </div>
        </>
      );
    }

    if (stationPage === "node") {
      return (
        <>
          <PageHeader
            title="Station 节点"
            description="当前运行实例固定为 Station 角色"
          />
          <div className="page-canvas stable-page">
            <IdentityPanel
              kind="Station"
              name={STATION.name}
              origin={STATION.directOrigin}
              peerId={STATION.stationPeerId}
            />
            <section className="section">
              <SectionHeader
                title="运行身份"
                description="节点角色由启动配置决定，运行中不可切换"
              />
              <Descriptions
                className="padded-description"
                columns={1}
                items={[
                  { id: "role", label: "Role", content: "station" },
                  {
                    id: "node",
                    label: "Node PeerID",
                    content: <span className="mono">{STATION.nodePeerId}</span>,
                  },
                  {
                    id: "relay",
                    label: "Relay pool",
                    content: `${activeAttachments.length} independent target(s)`,
                  },
                ]}
              />
            </section>
          </div>
        </>
      );
    }

    return (
      <>
        <PageHeader
          title="连接概览"
          description="Station 身份在 Direct 与 Relay 路由之间保持稳定"
          actions={
            <Button
              actionId="dashboard.attachment.open-import-overview"
              leading={<Plus size={15} />}
              onActivate={() => openAttachmentImport("attach")}
              emphasis="primary"
            >
              导入 Relay 邀请
            </Button>
          }
        />
        <div className="page-canvas stable-page">
          <IdentityPanel
            kind="Station"
            name={STATION.name}
            origin={STATION.directOrigin}
            peerId={STATION.stationPeerId}
          />
          <div className="fact-strip">
            <div className="fact">
              <Text tone="secondary" className="fact-label">可用路由</Text>
              <span className="fact-value">
                {routes.filter((item) => item.state === "Active").length}
              </span>
              <Text className="fact-detail" tone="secondary">
                Direct + Circuit candidates
              </Text>
            </div>
            <div className="fact">
              <Text tone="secondary" className="fact-label">Relay 挂载</Text>
              <span className="fact-value">{activeAttachments.length}</span>
              <Text className="fact-detail" tone="secondary">
                independent Relay generations
              </Text>
            </div>
            <div className="fact">
              <Text tone="secondary" className="fact-label">当前 Node</Text>
              <span className="fact-value">node-a</span>
              <Text className="fact-detail mono" tone="secondary">
                {STATION.nodePeerId}
              </Text>
            </div>
          </div>
          <section className="section">
            <SectionHeader
              title="路由可用性"
              description="Relay 故障不会重写 Direct 候选"
              action={
                <Button
                  actionId="dashboard.routes.view-all"
                  onActivate={() => setStationPage("routes")}
                  emphasis="quiet"
                >
                  查看全部 <ArrowRight size={14} />
                </Button>
              }
            />
            <DataTable
              className="data-table"
              columns={routeColumns}
              rows={routes}
              rowKey="key"
              presentation="embedded"
            />
          </section>
          <section className="section">
            <SectionHeader
              title="权限边界"
              description="邀请准入归 Relay，挂载意图与路由发布归 Station"
            />
            <div className="authority-flow">
              <div>
                <Text strong className="flow-title">Relay Operator</Text>
                <Text tone="secondary" className="flow-desc">签发邀请 · 配额 · 撤销准入</Text>
              </div>
              <ArrowRight size={18} />
              <div>
                <Text strong className="flow-title">Station Operator</Text>
                <Text tone="secondary" className="flow-desc">导入邀请 · 迁移 · 卸载</Text>
              </div>
              <ArrowRight size={18} />
              <div>
                <Text strong className="flow-title">Station Runtime</Text>
                <Text tone="secondary" className="flow-desc">证明 · 预留 · 发布 · 续期</Text>
              </div>
            </div>
          </section>
        </div>
      </>
    );
  })();

  const relayContent = (() => {
    const relayOwnedAttachments = attachments.filter(
      (item) => item.relayPeerId === RELAY_EU.relayPeerId,
    );

    if (relayPage === "attachments") {
      return (
        <>
          <PageHeader
            title="已准入挂载"
            description="本 Relay 节点只管理自己签发的准入与 generation"
          />
          <div className="page-canvas stable-page">
            <section className="section">
              <SectionHeader
                title="当前挂载"
                description="撤销只影响本 Relay，不会修改其他 Relay 的预留"
              />
              <DataTable
                className="data-table"
                columns={relayAttachmentColumns}
                rows={relayOwnedAttachments}
                rowKey="key"
                presentation="embedded"
              />
            </section>
          </div>
        </>
      );
    }

    if (relayPage === "service") {
      return (
        <>
          <PageHeader
            title="Relay 服务"
            description="当前运行实例固定为独立 Relay 角色进程"
          />
          <div className="page-canvas stable-page">
            <IdentityPanel
              kind="Relay"
              name={RELAY_EU.name}
              origin={RELAY_EU.controlOrigin}
              peerId={RELAY_EU.relayPeerId}
            />
            <div className="fact-strip">
              <div className="fact">
                <Text tone="secondary" className="fact-label">Reservations</Text>
                <span className="fact-value">
                  {RELAY_SERVICE.reservations}
                </span>
                <Text tone="secondary">
                  of {RELAY_SERVICE.maxReservations}
                </Text>
              </div>
              <div className="fact">
                <Text tone="secondary" className="fact-label">Published routes</Text>
                <span className="fact-value">{RELAY_SERVICE.routes}</span>
                <Text tone="secondary">volatile projections</Text>
              </div>
              <div className="fact">
                <Text tone="secondary" className="fact-label">Admitted nodes</Text>
                <span className="fact-value">
                  {RELAY_SERVICE.admittedNodes}
                </span>
                <Text tone="secondary">this Relay only</Text>
              </div>
            </div>
            <Alert
              tone="info"
              title="独立 Relay 节点"
              description="Relay Pool 是 Station 侧对多个独立 Relay 目标的配置；当前没有共享 Relay 集群身份或 Relay-to-Relay mesh。"
            />
          </div>
        </>
      );
    }

    return (
      <>
        <PageHeader
          title="准入邀请"
          description="本 Relay 为指定 Station 签发一次性、有期限的邀请"
          actions={
            <Button
              actionId="dashboard.invitation.open-issue"
              leading={<Plus size={15} />}
              onActivate={() => {
                invitationForm.reset();
                setIssuedPackage("");
                setIssueOpen(true);
              }}
              emphasis="primary"
            >
              签发邀请
            </Button>
          }
        />
        <div className="page-canvas stable-page">
          <IdentityPanel
            kind="Relay"
            name={RELAY_EU.name}
            origin={RELAY_EU.controlOrigin}
            peerId={RELAY_EU.relayPeerId}
          />
          <section className="section">
            <SectionHeader
              title="邀请记录"
              description="明文 secret 仅在签发时显示一次"
            />
            <DataTable
              className="data-table"
              columns={invitationColumns}
              rows={invitations}
              rowKey="key"
              presentation="embedded"
            />
          </section>
        </div>
      </>
    );
  })();

  return (
    <>
    <div className="app-shell">
      <aside className="side-nav">
        <div className="brand">
          <span className="brand-mark">
            {operatorView === "station" ? (
              <Network size={18} />
            ) : (
              <Server size={18} />
            )}
          </span>
          <div className="brand-copy">
            <Text strong className="brand-title">
              {operatorView === "station"
                ? "Station Dashboard"
                : "Relay Console"}
            </Text>
            <br />
            <Text tone="secondary" className="brand-subtitle">
              {operatorView === "station" ? STATION.name : RELAY_EU.name}
            </Text>
          </div>
        </div>
          <nav className="nav-list">
            {operatorView === "station" ? (
              <>
                {isModelWireflow() && <NavButton
                  active={stationPage === "models"}
                  icon={<KeyRound size={16} />}
                  label="模型服务"
                  onClick={() => setStationPage("models")}
                />}
                <NavButton
                  active={stationPage === "overview"}
                  icon={<LayoutDashboard size={16} />}
                  label="概览"
                  onClick={() => setStationPage("overview")}
                />
                <NavButton
                  active={stationPage === "attachments"}
                  icon={<Link2 size={16} />}
                  label="Relay 挂载"
                  onClick={() => setStationPage("attachments")}
                />
                <NavButton
                  active={stationPage === "routes"}
                  icon={<Route size={16} />}
                  label="路由"
                  onClick={() => setStationPage("routes")}
                />
                <NavButton
                  active={stationPage === "node"}
                  icon={<Server size={16} />}
                  label="节点"
                  onClick={() => setStationPage("node")}
                />
              </>
            ) : (
              <>
                <NavButton
                  active={relayPage === "invitations"}
                  icon={<Ticket size={16} />}
                  label="准入邀请"
                  onClick={() => setRelayPage("invitations")}
                />
                <NavButton
                  active={relayPage === "attachments"}
                  icon={<Users size={16} />}
                  label="已准入挂载"
                  onClick={() => setRelayPage("attachments")}
                />
                <NavButton
                  active={relayPage === "service"}
                  icon={<CircleGauge size={16} />}
                  label="Relay 服务"
                  onClick={() => setRelayPage("service")}
                />
              </>
            )}
          </nav>
          <Button
            actionId="dashboard.operator"
            className="operator-button"
            leading={<UserRound size={15} />}
            emphasis="quiet"
          >
            A. Morgan
          </Button>
        </aside>
        <main className="work-area">
          <div className="context-bar acceptance-context">
            <Flex direction="row" gap={8} align="center" className="context-group">
              <Tag tone="warning">原型验收专用</Tag>
              <Text strong className="context-label">验收视角</Text>
              <Tooltip label="只切换两个独立模拟节点的运维界面；生产运行时没有此控件，也不会改变节点角色。">
                <Segmented
                  options={[
                    { label: "Station 节点", value: "station" },
                    { label: "Relay 节点", value: "relay" },
                  ]}
                  onValueChange={(value) =>
                    setOperatorView(value as OperatorView)
                  }
                  value={operatorView}
                />
              </Tooltip>
            </Flex>
            <Text className="context-origin" tone="secondary">
              {operatorView === "station"
                ? `${STATION.name} · role=station · ${STATION.stationPeerId}`
                : `${RELAY_EU.name} · role=relay · ${RELAY_EU.relayPeerId}`}
            </Text>
          </div>
          <div className="page-scroll">
            {operatorView === "station" && stationPage === "models"
              ? <ModelServiceWireflowTheme><ModelServiceAdminWireflow /></ModelServiceWireflowTheme>
              : operatorView === "station" ? stationContent : relayContent}
          </div>
        </main>
      </div>

      <Dialog
        footer={null}
        onDismiss={() => setAttachOpen(false)}
        open={attachOpen}
        title={
          attachMode === "migrate"
            ? "导入目标 Relay 邀请并迁移"
            : "导入 Relay 邀请"
        }
        width={680}
      >
        {importStep === "import" ? (
          <div className="dialog-form">
            <Alert
              tone="info"
              title="需要 Relay Operator 提供的邀请包"
              description="当前版本不提供 Relay 自动发现、目录、推荐或自动选择。"
            />
            <Field label="邀请包" required style={{ marginTop: 18 }}>
              <TextArea
                autoGrow
                minimumRows={4}
                maximumRows={6}
                onChange={(event) =>
                  setInvitationPackage(event.target.value)
                }
                value={invitationPackage}
              />
            </Field>
            <Flex direction="row" gap={8} className="dialog-actions">
              <Button actionId="dashboard.attach.cancel" onActivate={() => setAttachOpen(false)}>取消</Button>
              <Button
                actionId="dashboard.attach.verify"
                emphasis="primary"
                onActivate={verifyInvitation}
              >
                验证邀请
              </Button>
            </Flex>
          </div>
        ) : (
          <div className="dialog-form">
            <Alert
              tone="success"
              title="邀请签名与目标 Station 已验证"
              description="挂载只改变该 Node 的 Circuit 连接，不改变 Station 身份、Session、Federation 或业务权限。"
            />
            <Descriptions
              className="padded-description"
              columns={1}
              items={[
                {
                  id: "relay",
                  label: "Relay",
                  content: RELAY_AP.name,
                },
                {
                  id: "peer",
                  label: "Relay PeerID",
                  content: (
                    <span className="mono">{RELAY_AP.relayPeerId}</span>
                  ),
                },
                {
                  id: "station",
                  label: "Intended Station",
                  content: (
                    <span className="mono">{STATION.stationPeerId}</span>
                  ),
                },
                {
                  id: "quota",
                  label: "Quota",
                  content: "8 clients · 64 MiB/s · expires in 24h",
                },
              ]}
            />
            <ol className="lifecycle-rail">
              {ATTACHMENT_STAGES.map((stage, index) => (
                <li className="lifecycle-stage complete" key={stage}>
                  <span className="stage-dot">
                    {index + 1}
                  </span>
                  <span>
                    <strong>{stateMeta[stage].label}</strong>
                    <small>{index === 5 ? "joined readback" : "owner fact"}</small>
                  </span>
                </li>
              ))}
            </ol>
            <Flex direction="row" gap={8} className="dialog-actions">
              <Button actionId="dashboard.attach.back" onActivate={() => setImportStep("import")}>返回</Button>
              <Button
                actionId="dashboard.attach.confirm"
                emphasis="primary"
                onActivate={attachDestination}
              >
                {attachMode === "migrate" ? "挂载目标 Relay" : "确认并挂载"}
              </Button>
            </Flex>
          </div>
        )}
      </Dialog>

      <Dialog
        footer={null}
        onDismiss={() => setIssueOpen(false)}
        open={issueOpen}
        title="签发 Station 准入邀请"
        width={640}
      >
        {issuedPackage ? (
          <div className="dialog-form">
            <Alert
              tone="warning"
              title="一次性 secret 仅显示本次"
              description="请通过受控渠道交给目标 Station Operator。"
            />
            <div className="secret-block">
              <span className="mono">{issuedPackage}</span>
              <Button
                actionId="dashboard.invitation.copy"
                aria-label="复制邀请包"
                leading={<Copy size={15} />}
                onActivate={() => {
                  void navigator.clipboard.writeText(issuedPackage);
                  notify.success("邀请包已复制");
                }}
              />
            </div>
            <Button
              actionId="dashboard.invitation.done"
              emphasis="primary"
              onActivate={() => setIssueOpen(false)}
            >
              完成
            </Button>
          </div>
        ) : (
          <Form
            className="dialog-form"
            controller={invitationForm}
            onCommit={(values) => issueInvitation(values)}
          >
            <FormField
              name="label"
              label="Station 名称"
              rules={[{ required: true, message: "请填写 Station 名称" }]}
            >
              <TextField leading={<Network size={14} />} />
            </FormField>
            <FormField
              name="stationPeerId"
              label="目标 Station PeerID"
              rules={[{ required: true, message: "请填写目标 Station PeerID" }]}
            >
              <TextField leading={<KeyRound size={14} />} />
            </FormField>
            <div className="form-grid">
              <FormField name="clients" label="最大客户端">
                <NumberField min={1} />
              </FormField>
              <FormField name="bandwidth" label="带宽 MiB/s">
                <NumberField min={1} />
              </FormField>
              <Field label="有效期">
                <TextField disabled value="24 hours" />
              </Field>
            </div>
            <Flex direction="row" gap={8} className="dialog-actions">
              <Button actionId="dashboard.invitation.cancel" onActivate={() => setIssueOpen(false)}>取消</Button>
              <Button
                actionId="dashboard.invitation.submit"
                behavior="submit"
                leading={<Ticket size={15} />}
                emphasis="primary"
              >
                签发邀请
              </Button>
            </Flex>
          </Form>
        )}
      </Dialog>

      <Drawer
        onDismiss={() => setMigrationOpen(false)}
        open={migrationOpen}
        width={720}
        title="迁移确认"
      >
        <Alert
          tone="success"
          title="两个 Relay 路由均已可用"
          description="目标挂载拥有独立 generation；源挂载尚未被修改。"
        />
        <div className="migration-map">
          <div>
            <Text tone="secondary">源挂载</Text>
            <Text strong>{RELAY_EU.name}</Text>
            <AttachmentStateTag state="ACTIVE" />
          </div>
          <ArrowRight size={18} />
          <div>
            <Text tone="secondary">目标挂载</Text>
            <Text strong>{RELAY_AP.name}</Text>
            <AttachmentStateTag state="ACTIVE" />
          </div>
        </div>
        <section className="section">
          <SectionHeader
            title="路由连续性"
            description="Direct 与源 Relay 在目标挂载验证期间持续可用"
          />
          <div className="route-summary">
            {routes
              .filter((route) => route.state === "Active")
              .map((route) => (
                <div className="route-summary-row" key={route.key}>
                  <span className="route-summary-icon">
                    {route.kind === "Direct" ? (
                      <ShieldCheck size={16} />
                    ) : (
                      <Route size={16} />
                    )}
                  </span>
                  <div className="route-summary-main">
                    <Text strong>{route.via}</Text>
                    <div className="mono">{route.destination}</div>
                  </div>
                  <Text tone="secondary">{route.expires}</Text>
                  <Tag tone="success">{route.state}</Tag>
                </div>
              ))}
          </div>
        </section>
        <Flex direction="row" gap={8} className="dialog-actions">
          <Button actionId="dashboard.migration.keep" onActivate={() => setMigrationOpen(false)}>保留两个挂载</Button>
          <Button
            actionId="dashboard.migration.detach-source"
            leading={<Check size={15} />}
            onActivate={() => {
              detachRelay("attachment-eu");
              setMigrationOpen(false);
            }}
            emphasis="primary"
          >
            卸载源 Relay
          </Button>
        </Flex>
      </Drawer>
    </>
  );
}

export default DashboardPrototype;
