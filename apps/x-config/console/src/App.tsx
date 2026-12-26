import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Checkbox,
  Dialog,
  FeedbackHost,
  Icon,
  Select,
  Spin,
  Tag,
  TextArea,
  TextField,
  UIProvider,
  createFeedbackChannel,
  type Availability,
} from "@peers-touch/ui";
import {
  Check,
  FileDiff,
  History,
  LogOut,
  Plus,
  Radio,
  RefreshCw,
  Server,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { ApiError, api } from "./api";
import { messages } from "./messages";
import { catalogDiff, publicationState } from "./model";
import type {
  Catalog,
  CatalogEndpoint,
  CatalogRelease,
  Draft,
  EditableItem,
  Finding,
  Publication,
  Session,
} from "./types";
import { emptyCatalog } from "./types";
import "./style.css";

const platformOptions = ["macos", "windows", "linux", "ios", "android"];
const architectureOptions = ["arm64", "x86_64", "universal"];

// The console owns one window feedback channel; its host renders inside the
// peers-ui overlay host (toasts/confirm dialogs) rather than a static message
// singleton.
const feedbackChannel = createFeedbackChannel();

function disabledAvailability(reason: string): Availability {
  return { kind: "disabled", reason };
}

export function App() {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [catalog, setCatalog] = useState<Catalog>(emptyCatalog);
  const [sourceBaseline, setSourceBaseline] = useState<Catalog>(emptyCatalog);
  const [publishedBaseline, setPublishedBaseline] = useState<Catalog>(emptyCatalog);
  const [publications, setPublications] = useState<Publication[]>([]);
  const [historyStale, setHistoryStale] = useState(true);
  const [dataReady, setDataReady] = useState(false);
  const [tab, setTab] = useState<"catalog" | "history">("catalog");
  const [filter, setFilter] = useState<"all" | "endpoint" | "release">("all");
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<EditableItem | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [findings, setFindings] = useState<Finding[]>([]);
  const [notice, setNotice] = useState<
    "conflict" | "failed" | "history_stale" | "published" | null
  >(null);
  const [busy, setBusy] = useState(false);
  const loadGeneration = useRef(0);
  const localEditGeneration = useRef(0);
  const reloadInFlight = useRef(false);

  const unsavedDiff = useMemo(
    () => catalogDiff(sourceBaseline, catalog),
    [sourceBaseline, catalog],
  );
  const publicationDiff = useMemo(
    () => catalogDiff(publishedBaseline, catalog),
    [publishedBaseline, catalog],
  );
  const sourceState = historyStale
    ? "stale"
    : publicationState(publications, draft?.content_sha256 ?? "");
  const initialPublication = publications.length === 0;
  const renewalPublication =
    publications.length > 0 && publicationDiff.length === 0;
  const shownEndpoints = catalog.endpoints.filter((item) =>
    filter !== "release" &&
    `${item.display_name} ${item.seed_id}`.toLowerCase().includes(query.toLowerCase()));
  const shownReleases = catalog.releases.filter((item) =>
    filter !== "endpoint" &&
    `${item.release_id} ${item.version}`.toLowerCase().includes(query.toLowerCase()));

  useEffect(() => {
    void bootstrap();
  }, []);

  async function bootstrap() {
    let currentSession: Session;
    try {
      currentSession = await api.session();
    } catch (error) {
      setSession(null);
      if (!(error instanceof ApiError && error.status === 401)) {
        setNotice("failed");
      }
      return;
    }
    setSession(currentSession);
    try {
      await loadData();
    } catch {
      setNotice("failed");
    } finally {
      setDataReady(true);
    }
  }

  async function loadData(options: { preserveLocalCatalog?: boolean } = {}) {
    const generation = ++loadGeneration.current;
    const editGeneration = localEditGeneration.current;
    const loadedDraft = await api.loadDraft("stable").catch((error) => {
      if (error instanceof ApiError && error.status === 404) return null;
      throw error;
    });
    if (generation !== loadGeneration.current) return;
    const next = loadedDraft?.catalog ?? emptyCatalog();
    setDraft(loadedDraft);
    setSourceBaseline(cloneCatalog(next));
    if (
      !options.preserveLocalCatalog &&
      editGeneration === localEditGeneration.current
    ) {
      setCatalog(cloneCatalog(next));
    }
    setFindings([]);
    try {
      const history = await api.publications("stable");
      if (generation !== loadGeneration.current) return;
      setPublications(history.publications);
      setPublishedBaseline(cloneCatalog(
        history.publications[0]?.catalog ?? emptyCatalog(),
      ));
      setHistoryStale(false);
      setNotice(null);
    } catch {
      if (generation !== loadGeneration.current) return;
      setHistoryStale(true);
      setNotice("history_stale");
    }
  }

  async function reloadData(preserveLocalCatalog: boolean) {
    if (reloadInFlight.current) return;
    reloadInFlight.current = true;
    setBusy(true);
    try {
      await loadData({ preserveLocalCatalog });
    } catch {
      setNotice("failed");
    } finally {
      reloadInFlight.current = false;
      setBusy(false);
    }
  }

  async function validate() {
    setBusy(true);
    try {
      const result = await api.validate(catalog);
      setFindings(result.findings);
      return result;
    } finally {
      setBusy(false);
    }
  }

  async function saveDraft() {
    setBusy(true);
    try {
      const result = await api.validate(catalog);
      setFindings(result.findings);
      if (!result.valid) return null;
      const saved = await api.saveDraft(draft?.revision ?? "", catalog);
      setDraft(saved);
      setSourceBaseline(cloneCatalog(saved.catalog));
      setNotice(null);
      return saved;
    } catch (error) {
      if (error instanceof ApiError && error.code === "draft_conflict") {
        setNotice("conflict");
        return null;
      }
      setNotice("failed");
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (
      !acknowledged ||
      (!publicationDiff.length &&
        !initialPublication &&
        !renewalPublication) ||
      historyStale
    ) return;
    setBusy(true);
    try {
      const result = await api.validate(catalog);
      setFindings(result.findings);
      if (!result.valid) return;
      const saved = unsavedDiff.length || !draft
        ? await api.saveDraft(draft?.revision ?? "", catalog)
        : draft;
      if (!saved) return;
      const published = await api.publish(
        saved.catalog.channel,
        saved.revision,
        saved.content_sha256,
      );
      setDraft(saved);
      setSourceBaseline(cloneCatalog(saved.catalog));
      setPublishedBaseline(cloneCatalog(saved.catalog));
      setPublications((current) => [
        published,
        ...current.filter(
          (item) => item.publication_id !== published.publication_id,
        ),
      ]);
      setHistoryStale(false);
      setReviewOpen(false);
      setAcknowledged(false);
      await loadData({ preserveLocalCatalog: true });
    } catch (error) {
      if (error instanceof ApiError && error.code === "draft_conflict") {
        setNotice("conflict");
      } else {
        setNotice("failed");
      }
    } finally {
      setBusy(false);
    }
  }

  function commitEditor() {
    if (!editor) return;
    if (editor.type === "endpoint") {
      const endpoints = [...catalog.endpoints];
      if (editor.index < 0) endpoints.push(editor.value);
      else endpoints[editor.index] = editor.value;
      setCatalog({ ...catalog, endpoints });
    } else {
      const releases = [...catalog.releases];
      if (editor.index < 0) releases.push(editor.value);
      else releases[editor.index] = editor.value;
      setCatalog({ ...catalog, releases });
    }
    localEditGeneration.current += 1;
    setEditor(null);
    setFindings([]);
    setAcknowledged(false);
  }

  function removeEditor() {
    if (!editor || editor.index < 0) return;
    if (editor.type === "endpoint") {
      setCatalog({
        ...catalog,
        endpoints: catalog.endpoints.filter((_, index) => index !== editor.index),
      });
    } else {
      setCatalog({
        ...catalog,
        releases: catalog.releases.filter((_, index) => index !== editor.index),
      });
    }
    localEditGeneration.current += 1;
    setEditor(null);
    setAcknowledged(false);
  }

  async function restore(revision: string) {
    if (!draft) return;
    setBusy(true);
    try {
      const restored = await api.restore("stable", revision, draft.revision);
      setDraft(restored);
      setCatalog(cloneCatalog(restored.catalog));
      setSourceBaseline(cloneCatalog(restored.catalog));
      setTab("catalog");
    } catch (error) {
      setNotice(error instanceof ApiError && error.code === "draft_conflict" ? "conflict" : "failed");
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await api.logout();
    setSession(null);
  }

  const loading = session === undefined || (session !== null && !dataReady);

  return (
    <UIProvider theme="light">
      <FeedbackHost channel={feedbackChannel} />
      {loading ? (
        <div className="xcfg-loading"><Spin /></div>
      ) : (
        <div className="x-config-console" data-state={sourceState}>
          <Header
            signedIn={!!session}
            onLogout={() => void logout()}
          />
          {!session ? (
            <main className="xcfg-signin">
              <ShieldCheck size={32} />
              <h1>{messages.signInTitle}</h1>
              <p>{messages.signInBody}</p>
              <Button
                actionId="auth.sign-in"
                emphasis="primary"
                onActivate={() => {
                  window.location.assign("/api/admin/auth/start");
                }}
              >{messages.signIn}</Button>
            </main>
          ) : (
            <>
              <RevisionStrip
                draft={draft}
                diffCount={unsavedDiff.length}
                state={sourceState}
              />
              <div className="xcfg-body">
                <Navigation tab={tab} onChange={setTab} />
                <main className="xcfg-main">
                  <StateAlerts
                    state={sourceState}
                    notice={notice}
                    findings={findings}
                    busy={busy}
                    onReload={() => void reloadData(notice === "conflict")}
                  />
                  {tab === "catalog" ? (
                    <>
                      <div className="xcfg-page-heading">
                        <div>
                          <h1>{messages.catalog}</h1>
                          <p>{messages.catalogDescription}</p>
                        </div>
                        <div className="xcfg-heading-actions">
                          <Button
                            actionId="endpoint.add"
                            leading={<Plus size={16} />}
                            execution={busy ? "pending" : "idle"}
                            onActivate={() => setEditor(newEndpoint())}
                          >{messages.addEndpoint}</Button>
                          <Button
                            actionId="release.add"
                            leading={<Upload size={16} />}
                            execution={busy ? "pending" : "idle"}
                            onActivate={() => setEditor(newRelease())}
                          >{messages.addRelease}</Button>
                        </div>
                      </div>
                      <div className="xcfg-toolbar">
                        <div className="xcfg-filters">
                          {(["all", "endpoint", "release"] as const).map((value) => (
                            <button
                              key={value}
                              aria-pressed={filter === value}
                              onClick={() => setFilter(value)}
                            >{value === "all" ? messages.filterAll : value === "endpoint" ? messages.filterEndpoint : messages.filterRelease}</button>
                          ))}
                        </div>
                        <TextField
                          frameClassName="xcfg-search"
                          aria-label={messages.searchLabel}
                          placeholder={messages.searchPlaceholder}
                          value={query}
                          clearable
                          onClear={() => setQuery("")}
                          onChange={(event) => setQuery(event.target.value)}
                        />
                      </div>
                      <section className="xcfg-list">
                        {!shownEndpoints.length && !shownReleases.length ? (
                          <div className="xcfg-empty">
                            <Server size={26} />
                            <strong>{messages.empty}</strong>
                          </div>
                        ) : (
                          <>
                            {shownEndpoints.map((endpoint) => (
                              <EndpointRow
                                key={endpoint.seed_id}
                                value={endpoint}
                                onEdit={() => setEditor({
                                  type: "endpoint",
                                  index: catalog.endpoints.indexOf(endpoint),
                                  value: { ...endpoint, regions: [...endpoint.regions] },
                                })}
                              />
                            ))}
                            {shownReleases.map((release) => (
                              <ReleaseRow
                                key={release.release_id}
                                value={release}
                                onEdit={() => setEditor({
                                  type: "release",
                                  index: catalog.releases.indexOf(release),
                                  value: { ...release },
                                })}
                              />
                            ))}
                          </>
                        )}
                      </section>
                      <footer className="xcfg-actions">
                        <span>{unsavedDiff.length ? messages.unsavedChanges(unsavedDiff.length) : messages.noChanges}</span>
                        <div>
                          <Button
                            actionId="draft.save"
                            execution={busy ? "pending" : "idle"}
                            availability={
                              !busy && !unsavedDiff.length
                                ? disabledAvailability(messages.noChanges)
                                : undefined
                            }
                            onActivate={() => void saveDraft()}
                          >{messages.save}</Button>
                          <Button
                            actionId="catalog.validate"
                            leading={<Check size={16} />}
                            execution={busy ? "pending" : "idle"}
                            onActivate={() => void validate()}
                          >{messages.validate}</Button>
                          <Button
                            actionId="review.open"
                            emphasis="primary"
                            leading={<FileDiff size={16} />}
                            execution={busy ? "pending" : "idle"}
                            availability={
                              !busy && sourceState === "stale"
                                ? disabledAvailability(messages.statusStale)
                                : undefined
                            }
                            onActivate={() => {
                              setReviewOpen(true);
                              void validate();
                            }}
                          >{messages.review}</Button>
                        </div>
                      </footer>
                    </>
                  ) : (
                    <HistoryView
                      publications={publications}
                      busy={busy}
                      stale={historyStale}
                      onRestore={(revision) => void restore(revision)}
                      onBack={() => setTab("catalog")}
                    />
                  )}
                </main>
              </div>
            </>
          )}
          <EditorModal
            editor={editor}
            onChange={setEditor}
            onCancel={() => setEditor(null)}
            onDelete={removeEditor}
            onSave={commitEditor}
          />
          <ReviewModal
            open={reviewOpen}
            diff={publicationDiff}
            initial={initialPublication}
            renewal={renewalPublication}
            findings={findings}
            acknowledged={acknowledged}
            busy={busy}
            onAcknowledged={setAcknowledged}
            onClose={() => setReviewOpen(false)}
            onSubmit={() => void publish()}
          />
        </div>
      )}
    </UIProvider>
  );
}

function Header(props: {
  signedIn: boolean;
  onLogout: () => void;
}) {
  return <header className="xcfg-header">
    <div className="xcfg-brand">
      <Radio size={22} />
      <div><strong>{messages.brand}</strong><span>{messages.subtitle}</span></div>
    </div>
    <div className="xcfg-header-actions">
      <Tag>stable</Tag>
      {props.signedIn && (
        <Button
          actionId="auth.logout"
          leading={<LogOut size={16} />}
          onActivate={props.onLogout}
        >{messages.logout}</Button>
      )}
    </div>
  </header>;
}

function RevisionStrip(props: {
  draft: Draft | null;
  diffCount: number;
  state: string;
}) {
  return <aside className="xcfg-revision" aria-label={messages.revisionStatus}>
    <div><span>{messages.sourceRevision}</span><strong>{props.draft?.revision.slice(0, 9) ?? messages.notCreated}</strong></div>
    <div><span>{messages.currentDraft}</span><strong>{props.diffCount ? String(props.diffCount) : messages.noChanges}</strong></div>
    <div className="xcfg-revision-state" role="status">
      <ShieldCheck size={16} />
      <strong>{props.state === "published" ? messages.statusPublished : props.state === "stale" ? messages.statusStale : messages.statusEditable}</strong>
    </div>
    <span className="xcfg-readback">{messages.publishBoundary}</span>
  </aside>;
}

function Navigation(props: {
  tab: "catalog" | "history";
  onChange: (value: "catalog" | "history") => void;
}) {
  return <nav className="xcfg-nav" aria-label={messages.navigation}>
    <button className={props.tab === "catalog" ? "active" : ""} onClick={() => props.onChange("catalog")}>
      <Server size={17} />{messages.catalog}
    </button>
    <button className={props.tab === "history" ? "active" : ""} onClick={() => props.onChange("history")}>
      <History size={17} />{messages.history}
    </button>
    <div className="xcfg-nav-note">{messages.suggestionBoundary}</div>
  </nav>;
}

function StateAlerts(props: {
  state: string;
  notice: string | null;
  findings: Finding[];
  busy: boolean;
  onReload: () => void;
}) {
  return <div className="xcfg-alerts">
    {props.state === "stale" && (
      <Alert
        tone="warning"
        title={messages.historyUnavailable}
        description={messages.historyUnavailableBody}
      />
    )}
    {props.notice === "failed" && (
      <Alert tone="danger" title={messages.operationFailed} description={messages.operationFailedBody} />
    )}
    {props.notice === "conflict" && (
      <Alert
        tone="warning"
        title={messages.sourceConflict}
        action={
          <Button
            actionId="source.reload"
            execution={props.busy ? "pending" : "idle"}
            onActivate={props.onReload}
          >{messages.reloadSource}</Button>
        }
      />
    )}
    {props.state === "published" && (
      <Alert tone="success" icon={<Icon iconId="check" size={16} />} title={messages.publishedReadback} />
    )}
    {!!props.findings.length && (
      <Alert
        tone="danger"
        title={messages.validationFailed(props.findings.length)}
        description={<ul>{props.findings.map((finding, index) => (
          <li key={`${finding.field}-${finding.code}-${index}`}>
            <code>{finding.field || "catalog"}</code> · {finding.message} · {finding.owner}
          </li>
        ))}</ul>}
      />
    )}
  </div>;
}

function EndpointRow(props: { value: CatalogEndpoint; onEdit: () => void }) {
  return <article className="xcfg-entry">
    <div className="xcfg-entry-icon">{props.value.kind === "relay" ? <Radio size={19} /> : <Server size={19} />}</div>
    <div className="xcfg-entry-content">
      <div className="xcfg-entry-title">
        <strong>{props.value.display_name}</strong>
        <Tag className="xcfg-kind-tag">{props.value.kind === "relay" ? messages.relay : messages.directStation}</Tag>
      </div>
      <code>{props.value.seed_id}</code>
      <span>{props.value.regions.join(" · ") || messages.regionsUnset}</span>
    </div>
    <div className="xcfg-entry-trust"><ShieldCheck size={14} /><span>{messages.trustImported}</span></div>
    <div className="xcfg-entry-actions"><Button actionId="endpoint.edit" onActivate={props.onEdit}>{messages.edit}</Button></div>
  </article>;
}

function ReleaseRow(props: { value: CatalogRelease; onEdit: () => void }) {
  return <article className="xcfg-entry">
    <div className="xcfg-entry-icon"><Upload size={19} /></div>
    <div className="xcfg-entry-content">
      <div className="xcfg-entry-title"><strong>{props.value.release_id}</strong><Tag className="xcfg-kind-tag">{messages.releaseConfig}</Tag></div>
      <code>{props.value.manifest_url}</code>
      <span>{props.value.version} · {props.value.platform}/{props.value.architecture}</span>
    </div>
    <div className="xcfg-entry-trust"><ShieldCheck size={14} /><span>{messages.releaseSigned}</span></div>
    <div className="xcfg-entry-actions"><Button actionId="release.edit" onActivate={props.onEdit}>{messages.edit}</Button></div>
  </article>;
}

function HistoryView(props: {
  publications: Publication[];
  busy: boolean;
  stale: boolean;
  onRestore: (revision: string) => void;
  onBack: () => void;
}) {
  return <>
    <div className="xcfg-page-heading">
      <div><h1>{messages.history}</h1><p>{messages.historyDescription}</p></div>
      <Button actionId="history.back" leading={<RefreshCw size={16} />} onActivate={props.onBack}>{messages.back}</Button>
    </div>
    <section className="xcfg-list">
      {!props.publications.length ? <div className="xcfg-empty"><History size={26} /><strong>{messages.noPublications}</strong></div> :
        props.publications.map((publication) => (
          <article className="xcfg-history" key={publication.publication_id}>
            <strong>{publication.source_revision.slice(0, 9)}</strong>
            <span>{messages.publicationStatePublished}</span>
            <span>{new Date(publication.published_at).toLocaleString()}</span>
            <Button
              actionId="publication.restore"
              execution={props.busy ? "pending" : "idle"}
              availability={
                !props.busy && props.stale
                  ? disabledAvailability(messages.statusStale)
                  : undefined
              }
              onActivate={() => props.onRestore(publication.source_revision)}
            >{messages.restore}</Button>
          </article>
        ))}
    </section>
  </>;
}

function EditorModal(props: {
  editor: EditableItem | null;
  onChange: (value: EditableItem | null) => void;
  onCancel: () => void;
  onDelete: () => void;
  onSave: () => void;
}) {
  const { editor } = props;
  return <Dialog
    title={editor?.index === -1 ? messages.editorAdd : messages.editorEdit}
    open={!!editor}
    onDismiss={() => props.onCancel()}
    footer={null}
  >
    {editor?.type === "endpoint" && (
      <div className="xcfg-editor">
        <label>{messages.type}<Select
          aria-label={messages.type}
          value={editor.value.kind}
          onValueChange={(kind) => {
            if (typeof kind !== "string") return;
            props.onChange({
              ...editor, value: { ...editor.value, kind: kind as CatalogEndpoint["kind"] },
            });
          }}
          options={[
            { value: "relay", label: messages.relay },
            { value: "direct_station", label: messages.directStation },
          ]}
        /></label>
        <label>{messages.seedId}<TextField value={editor.value.seed_id} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, seed_id: event.target.value },
        })} /></label>
        <label>{messages.displayName}<TextField value={editor.value.display_name} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, display_name: event.target.value },
        })} /></label>
        <label>{messages.connectionMaterial}<TextArea rows={5} value={editor.value.connection_material_base64} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, connection_material_base64: event.target.value },
        })} /></label>
        {editor.value.kind === "direct_station" && (
          <label>{messages.stationConsent}<TextArea rows={4} value={editor.value.station_advertisement_base64 ?? ""} onChange={(event) => props.onChange({
            ...editor, value: { ...editor.value, station_advertisement_base64: event.target.value },
          })} /></label>
        )}
        <label>{messages.regions}<TextField value={editor.value.regions.join(", ")} onChange={(event) => props.onChange({
          ...editor,
          value: {
            ...editor.value,
            regions: event.target.value.split(",").map((value) => value.trim()).filter(Boolean).sort(),
          },
        })} /></label>
        <label>{messages.availableUntil}<TextField value={editor.value.available_until ?? ""} placeholder="2026-10-19T00:00:00Z" onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, available_until: event.target.value },
        })} /></label>
        <EditorFooter {...props} />
      </div>
    )}
    {editor?.type === "release" && (
      <div className="xcfg-editor">
        <label>{messages.releaseId}<TextField value={editor.value.release_id} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, release_id: event.target.value },
        })} /></label>
        <div className="xcfg-form-grid">
          <label>{messages.platform}<Select
            aria-label={messages.platform}
            value={editor.value.platform}
            options={platformOptions.map((value) => ({ value, label: value }))}
            onValueChange={(platform) => {
              if (typeof platform !== "string") return;
              props.onChange({
                ...editor, value: { ...editor.value, platform: platform as CatalogRelease["platform"] },
              });
            }}
          /></label>
          <label>{messages.architecture}<Select
            aria-label={messages.architecture}
            value={editor.value.architecture}
            options={architectureOptions.map((value) => ({ value, label: value }))}
            onValueChange={(architecture) => {
              if (typeof architecture !== "string") return;
              props.onChange({
                ...editor, value: { ...editor.value, architecture: architecture as CatalogRelease["architecture"] },
              });
            }}
          /></label>
        </div>
        <div className="xcfg-form-grid">
          <label>{messages.version}<TextField value={editor.value.version} onChange={(event) => props.onChange({
            ...editor, value: { ...editor.value, version: event.target.value },
          })} /></label>
          <label>{messages.minimumVersion}<TextField value={editor.value.minimum_supported_version} onChange={(event) => props.onChange({
            ...editor, value: { ...editor.value, minimum_supported_version: event.target.value },
          })} /></label>
        </div>
        <label>{messages.manifestUrl}<TextField value={editor.value.manifest_url} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, manifest_url: event.target.value },
        })} /></label>
        <label>{messages.manifestSha256}<TextField value={editor.value.manifest_sha256} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, manifest_sha256: event.target.value },
        })} /></label>
        <label>{messages.releaseSigningKeyId}<TextField value={editor.value.release_signing_key_id} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, release_signing_key_id: event.target.value },
        })} /></label>
        <label>{messages.releaseNotesUrl}<TextField value={editor.value.release_notes_url} onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, release_notes_url: event.target.value },
        })} /></label>
        <label>{messages.publishedAt}<TextField value={editor.value.published_at} placeholder="2026-10-18T00:00:00Z" onChange={(event) => props.onChange({
          ...editor, value: { ...editor.value, published_at: event.target.value },
        })} /></label>
        <EditorFooter {...props} />
      </div>
    )}
  </Dialog>;
}

function EditorFooter(props: {
  editor: EditableItem | null;
  onDelete: () => void;
  onCancel: () => void;
  onSave: () => void;
}) {
  return <div className="xcfg-editor-footer">
    {props.editor && props.editor.index >= 0 && (
      <Button actionId="editor.delete" tone="danger" onActivate={props.onDelete}>{messages.delete}</Button>
    )}
    <Button actionId="editor.cancel" onActivate={props.onCancel}>{messages.cancel}</Button>
    <Button actionId="editor.save" emphasis="primary" onActivate={props.onSave}>{messages.save}</Button>
  </div>;
}

function ReviewModal(props: {
  open: boolean;
  diff: ReturnType<typeof catalogDiff>;
  initial: boolean;
  renewal: boolean;
  findings: Finding[];
  acknowledged: boolean;
  busy: boolean;
  onAcknowledged: (value: boolean) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const nothingToPublish = !props.diff.length && !props.initial && !props.renewal;
  const blocked = nothingToPublish || !props.acknowledged || !!props.findings.length;
  const blockedReason = props.findings.length
    ? messages.fixValidation
    : !props.acknowledged
      ? messages.exactDiff
      : messages.noUnsavedChanges;

  return <Dialog title={messages.reviewTitle} open={props.open} onDismiss={() => props.onClose()} footer={null}>
    <div className="xcfg-diff">
      {props.diff.length ? props.diff.map((item) => (
        <div className="xcfg-diff-item" key={item.id}>
          <strong>{item.label}</strong>
          <span>{item.kind === "added" ? messages.diffAdded : item.kind === "modified" ? messages.diffModified : messages.diffRemoved}</span>
        </div>
      )) : <Alert
        tone="info"
        title={
          props.initial
            ? messages.initialPublication
            : props.renewal
              ? messages.renewPublication
              : messages.noUnsavedChanges
        }
      />}
      {props.findings.length ? (
        <Alert tone="danger" title={messages.fixValidation} />
      ) : (
        <Alert
          tone="info"
          icon={<Icon iconId="info" size={16} />}
          title={messages.publishReady}
          description={messages.publishBoundary}
        />
      )}
      <Checkbox
        checked={props.acknowledged}
        onCheckedChange={props.onAcknowledged}
      >
        {messages.exactDiff}
      </Checkbox>
      <div className="xcfg-editor-footer">
        <Button actionId="review.return-edit" leading={<X size={15} />} onActivate={props.onClose}>{messages.returnEdit}</Button>
        <Button
          actionId="review.submit"
          emphasis="primary"
          execution={props.busy ? "pending" : "idle"}
          availability={
            !props.busy && blocked
              ? disabledAvailability(blockedReason)
              : undefined
          }
          onActivate={props.onSubmit}
        >{messages.submit}</Button>
      </div>
    </div>
  </Dialog>;
}

function newEndpoint(): EditableItem {
  return {
    type: "endpoint",
    index: -1,
    value: {
      seed_id: "",
      kind: "relay",
      display_name: "",
      connection_material_base64: "",
      regions: [],
      available_until: "",
    },
  };
}

function newRelease(): EditableItem {
  return {
    type: "release",
    index: -1,
    value: {
      release_id: "",
      platform: "macos",
      architecture: "arm64",
      version: "",
      minimum_supported_version: "",
      manifest_url: "",
      manifest_sha256: "",
      release_signing_key_id: "",
      release_notes_url: "",
      published_at: "",
    },
  };
}

function cloneCatalog(value: Catalog): Catalog {
  return JSON.parse(JSON.stringify(value)) as Catalog;
}
