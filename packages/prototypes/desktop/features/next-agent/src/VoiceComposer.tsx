import { useState } from 'react';
import { Button, Dialog, TextArea } from '@peers-touch/ui';
import { voiceProblem } from './dailyCapabilities';
import type { Workspace } from './useWorkspace';

export function VoiceComposer({ w }: { w: Workspace }) {
  const [open, setOpen] = useState(false);
  const t = w.task, d = t.voiceInput, problem = voiceProblem(w.state.voice);
  return <>
    <Button actionId="voice.open" label="语音" emphasis="quiet" density="compact" onActivate={() => setOpen(true)}/>
    <Dialog open={open} title="语音输入" closeLabel="返回任务，保留转写" onDismiss={() => setOpen(false)}>
      <p>录音与转写为模拟。可演练口述、转写失败、修改文字及加入草稿，不会自动发送。</p>
      {problem && <p role="status">{problem}</p>}
      <Button actionId="voice.start" label="开始录音演练" availability={problem || d?.status === 'recording'
        ? { kind: 'disabled', reason: problem ?? '已在录音演练中，先结束。' } : undefined}
        onActivate={() => w.patch({ voiceInput: { status: 'recording', spoken: d?.spoken ?? '', transcript: d?.transcript ?? '', config: { ...w.state.voice } } })}/>
      {d && <>
        <p role="status">{d.status === 'recording' ? '正在录音（模拟）' : d.status === 'ready' ? '转写就绪，可修改文字' : d.status === 'interrupted' ? '录音中断，口述与文字保留' : '转写失败，口述与文字保留'} · {d.config.language}</p>
        <TextArea aria-label="模拟口述文字" value={d.spoken} onValueChange={spoken => w.patch({ voiceInput: { ...d, spoken, adopted: false } })} minimumRows={3}/>
        <Button actionId="voice.transcribe" label={d.status === 'recording' ? '结束录音并转写' : '重新转写保留的口述'} availability={!d.spoken.trim()
          ? { kind: 'disabled', reason: '先输入用于演练的口述文字。' } : undefined} onActivate={() => w.patch({ voiceInput: w.state.voice.fixture === 'network'
            ? { ...d, status: 'failed', problem: '转写连接中断（模拟），口述与已有转写保留。修复连接后重试。' }
            : { ...d, status: 'ready', transcript: d.spoken, problem: undefined, adopted: false } })}/>
        {d.problem && <p role="status">{d.problem}</p>}
        <TextArea aria-label="语音转写草稿" value={d.transcript} onValueChange={transcript => w.patch({ voiceInput: { ...d, transcript, adopted: false } })} minimumRows={4}/>
        <Button actionId="voice.use" label={d.adopted ? '已加入任务草稿' : '追加到任务草稿'} emphasis="primary"
          availability={d.status !== 'ready' || !d.transcript.trim() || d.adopted ? { kind: 'disabled', reason: d.adopted ? '已经加入，避免重复追加；可修改文字后再次使用。' : '成功转写并确认文字后加入。' } : undefined}
          onActivate={() => { w.patch({ draft: [t.draft, d.transcript.trim()].filter(Boolean).join('\n'), voiceInput: { ...d, adopted: true } }); setOpen(false); }}/>
      </>}
    </Dialog>
  </>;
}
