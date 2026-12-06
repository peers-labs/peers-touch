import { useEffect, useState } from 'react';
import {
  Alert, AudioPlayer, Button, Collapsible, DiagramPreview, Dialog, FileTypeGlyph,
  Flex, Image, ListRow, ListSection, Spin, Text, Tree, VideoPlayer,
  type TreeNode,
} from '@peers-touch/ui';
import type { OutputView } from './types';
import { OutputDocumentReader } from './OutputDocumentReader';
import { exportOriginalArtifact, originalArtifactSHA } from '@peers-touch/client-chat-core/original-artifact';
import { outputOriginals } from './output-originals';

/** The directory is an index of this result, never the entire workspace. */
function outputTree(outputs: readonly OutputView[]): TreeNode[] {
  const roots: TreeNode[] = [];
  for (const output of outputs) {
    let nodes = roots, prefix = '';
    const segments = output.path.split('/');
    segments.forEach((name, index) => {
      prefix = prefix ? `${prefix}/${name}` : name;
      if (index === segments.length - 1) nodes.push({
        id: output.id, label: name, icon: <FileTypeGlyph filename={name} mimeType={output.mime} size={15} />,
      });
      else {
        let folder = nodes.find(node => node.id === `dir:${prefix}`);
        if (!folder) {
          folder = { id: `dir:${prefix}`, label: name, children: [] };
          nodes.push(folder);
        }
        nodes = folder.children as TreeNode[];
      }
    });
  }
  return roots;
}

async function download(output: OutputView) {
  const bytes = new TextEncoder().encode(output.body ?? '');
  const original = outputOriginals(output);
  const href = output.body !== undefined
    ? URL.createObjectURL(original.bundle
      ? await exportOriginalArtifact(bytes, BigInt(bytes.length), await originalArtifactSHA(bytes), output.mime, original.bundle, original.resources)
      : new Blob([output.body], { type: output.mime }))
    : output.resource.source;
  if (!href) return;
  const anchor = document.createElement('a');
  anchor.href = href; anchor.download = original.bundle ? `${output.name}.zip` : output.name;
  anchor.rel = 'noopener noreferrer';
  anchor.click();
  if (output.body !== undefined) window.setTimeout(() => URL.revokeObjectURL(href), 0);
}

export function OutputCollection({ outputs, title = '本轮产出' }: {
  outputs: readonly OutputView[];
  title?: string;
}) {
  const [selected, setSelected] = useState<string>();
  const [expanded, setExpanded] = useState<string[]>([]);
  const [resolved, setResolved] = useState<Record<string, OutputView>>({});
  const items = outputs.map(output => resolved[output.id] ?? output);
  const output = items.find(item => item.id === selected);
  const [pending, setPending] = useState<string>();
  const [downloadError, setDownloadError] = useState<string>();
  useEffect(() => {
    if (!pending) return;
    // A local fixture re-fetch. It changes only resource availability, never Turn status.
    const timer = window.setTimeout(() => {
      const item = outputs.find(item => item.id === pending);
      if (item?.recoveryBody !== undefined) setResolved(previous => ({ ...previous, [item.id]: {
        ...item, body: item.recoveryBody,
        resource: { ...item.resource, state: 'available', failureReason: undefined },
      } }));
      setPending(undefined);
    }, 350);
    return () => window.clearTimeout(timer);
  }, [pending, outputs]);
  if (!outputs.length) return null;
  return <>
    <ListSection inset className="pa-output-collection" data-pt-output-collection
      title={`${title} · ${items.length}`}>
      {items.map(item => <ListRow key={item.id} wrap="never" data-pt-output={item.id}
        label={<Button actionId={`output.open.${item.id}`} emphasis="quiet" density="compact"
          contentAlign="start" fullWidth title={`${item.name} · ${item.mime} · ${item.sizeLabel}`}
          onActivate={() => setSelected(item.id)}>
          {item.presentation === 'image' && item.resource.state === 'available'
            ? <Image resource={item.resource} width={52} height={36} alt={item.name}
              fallback={<FileTypeGlyph filename={item.name} mimeType={item.mime} size={18} />} />
            : <FileTypeGlyph filename={item.name} mimeType={item.mime} size={18} />}
          <Text truncate>{item.name}</Text>
        </Button>}
        control={<Text tone={item.resource.state === 'available' ? 'muted' : 'warning'}>
          {item.resource.state === 'available'
            ? item.presentation === 'audio' ? '播放音频'
              : item.presentation === 'video' ? '播放视频'
                : item.presentation === 'image' ? '查看图片'
                  : item.presentation === 'html' ? '预览页面' : '查看'
            : item.resource.state === 'loading' ? '加载中' : '暂不可用'}
        </Text>} />)}
      <Collapsible title="查看目录结构" keepMounted={false}>
        <Tree nodes={outputTree(items)} label="本轮产出目录" expanded={expanded} onExpandedChange={setExpanded}
          onSelect={id => {
            if (items.some(item => item.id === id)) setSelected(id);
            else if (id.startsWith('dir:')) setExpanded(previous => previous.includes(id)
              ? previous.filter(item => item !== id) : [...previous, id]);
          }} />
      </Collapsible>
    </ListSection>
    {output && <Dialog open title={output.name} width={920} closeLabel="关闭预览"
      onDismiss={() => setSelected(undefined)}
      footer={<Flex direction="row" gap={8}>
        <Button actionId={`output.download.${output.id}`} label="下载文件"
          availability={output.resource.state !== 'available'
            ? { kind: 'disabled', reason: output.resource.failureReason ?? '文件尚未加载完成' } : undefined}
          onActivate={() => { setDownloadError(undefined); void download(output).catch(cause => setDownloadError(String(cause))); }} />
        <Button actionId="output.close" label="返回回答" emphasis="quiet" onActivate={() => setSelected(undefined)} />
      </Flex>}>
      <Flex direction="column" gap={12} className="pa-output-preview" data-pt-output-preview={output.presentation}>
        <Text tone="muted">{output.path} · {output.mime} · {output.sizeLabel}</Text>
        {downloadError && <Alert tone="warning" title="下载失败，原始内容仍然保留" description={downloadError} />}
        {pending === output.id ? <Spin label="正在重新获取示例文件" />
          : output.resource.state !== 'available' ? <>
            {output.resource.state === 'loading' && <Spin label="正在加载文件" />}
            <Alert tone="warning" title={output.resource.failureReason ?? '文件暂不可用'}
              description="回答与已完成的结果仍然保留。" />
            {output.recoveryBody !== undefined && <Button actionId={`output.recover.${output.id}`}
              label="重新获取示例" onActivate={() => setPending(output.id)} />}
          </> : <OutputBody output={output} />}
      </Flex>
    </Dialog>}
  </>;
}

function OutputBody({ output }: { output: OutputView }) {
  switch (output.presentation) {
    case 'image': return <Image resource={output.resource} preview previewLabel="放大图片" loadingLabel="正在加载图片" />;
    case 'audio': return <AudioPlayer resource={output.resource} label="播放音频示例" />;
    case 'video': return <VideoPlayer resource={output.resource} label="播放视频示例" />;
    case 'html': case 'markdown': return <OutputDocumentReader key={output.id} output={output} />;
    case 'diagram': return <DiagramPreview source={output.body ?? ''} label="执行与产出流程" />;
    case 'code': case 'data': case 'text': return <OutputDocumentReader key={output.id} output={output} />;
    case 'download': return <Alert variant="inline" tone="info"
      title={output.mime === 'application/pdf' ? 'PDF 文件可下载后查看' : '此类型提供文件下载'}
      description="这里没有内置预览；文件内容和类型保持原样。" />;
  }
}
