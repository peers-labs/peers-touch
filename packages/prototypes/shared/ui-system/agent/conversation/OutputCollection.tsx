import { useContext, useEffect, useState } from 'react';
import {
  Alert, Button, Collapsible, Dialog, FileTypeGlyph,
  Flex, Image, ListRow, ListSection, Spin, Text, Tree,
  type TreeNode,
} from '@peers-touch/ui';
import type { OutputView } from './types';
import { OutputBody, downloadOutput } from './output-preview';
import { OutputOpenContext } from './output-open-context';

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

export function OutputCollection({ outputs, title = '本轮产出' }: {
  outputs: readonly OutputView[];
  title?: string;
}) {
  // Hosts with a right Workbench board open artifacts there (Trae-style);
  // standalone surfaces without the provider keep the modal preview.
  const openInBoard = useContext(OutputOpenContext);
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

  const openItem = (item: OutputView) => {
    if (openInBoard) openInBoard(item);
    else setSelected(item.id);
  };

  return <>
    <ListSection inset className="pa-output-collection" data-pt-output-collection
      title={`${title} · ${items.length}`}>
      {items.map(item => <ListRow key={item.id} wrap="never" data-pt-output={item.id}
        label={<Button actionId={`output.open.${item.id}`} emphasis="quiet" density="compact"
          contentAlign="start" fullWidth title={`${item.name} · ${item.mime} · ${item.sizeLabel}`}
          onActivate={() => openItem(item)}>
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
            const hit = items.find(item => item.id === id);
            if (hit) openItem(hit);
            else if (id.startsWith('dir:')) setExpanded(previous => previous.includes(id)
              ? previous.filter(item => item !== id) : [...previous, id]);
          }} />
      </Collapsible>
    </ListSection>
    {output && !openInBoard && <Dialog open title={output.name} width={920} closeLabel="关闭预览"
      onDismiss={() => setSelected(undefined)}
      footer={<Flex direction="row" gap={8}>
        <Button actionId={`output.download.${output.id}`} label="下载文件"
          availability={output.resource.state !== 'available'
            ? { kind: 'disabled', reason: output.resource.failureReason ?? '文件尚未加载完成' } : undefined}
          onActivate={() => { setDownloadError(undefined); void downloadOutput(output).catch(cause => setDownloadError(String(cause))); }} />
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
