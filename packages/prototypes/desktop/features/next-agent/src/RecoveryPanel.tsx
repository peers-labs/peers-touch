import { useEffect, useState } from 'react';
import { Button } from '@peers-touch/ui';
import type { Workspace } from './useWorkspace';
import { recoveryPrerequisite } from './recovery';

export function RecoveryPanel({ w }: { w: Workspace }) {
  const t = w.task, f = t.failure;
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!f?.notBefore) return;
    const id = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(id);
  }, [f?.notBefore]);
  if (!f || t.phase !== 'failed') return null;
  const delay = Math.max(0, Math.ceil(((f.notBefore ?? 0) - now) / 1000));
  const blocked = f.delivery === 'unknown' ? '先核对上次执行结果，避免重放操作。'
    : f.kind === 'authentication' ? '恢复授权后重新发送，或换模型；原输入可带回草稿。'
      : recoveryPrerequisite(t) ? recoveryPrerequisite(t)
        : f.attempt >= f.maxAttempts ? '自动重试预算已用完，保留原请求后处理配置。'
          : delay ? `${delay} 秒后可重试；原输入和工具回执保留。` : undefined;
  return <section className="na-decision" aria-label="运行失败与恢复">
    <h2>{f.title}</h2><p>{f.detail}</p><p>本次结果：{{ executed: '已执行', 'not-executed': '未执行', unknown: '未知' }[f.delivery]} · 重试 {f.attempt}/{f.maxAttempts}（模拟）</p>
    {delay > 0 && <p role="status">等待重试 · {delay} 秒</p>}
    <div className="na-actions">
      {f.delivery === 'unknown' ? <Button actionId="recovery.inspect" label="核对上次进展" emphasis="primary"
        onActivate={() => w.patch({ phase: 'reconcile', outcome: 'unknown', queuePaused: true })}/>
        : f.kind === 'check' ? <Button actionId="check.repair" label="继续修复并检查" emphasis="primary" onActivate={w.retryRun}/>
          : <Button actionId="run.retry" label="重试未完成部分" emphasis="primary" availability={blocked ? { kind: 'disabled', reason: blocked } : undefined} onActivate={w.retryRun}/>}
      <Button actionId="failure.draft" label="把原请求带回草稿" onActivate={w.recoverDraft}/>
      <Button actionId="failure.output" label="查看失败与已有结果" emphasis="quiet"
        onActivate={() => w.openObject(f.kind === 'tool' ? 'tools' : f.kind === 'check' ? 'terminal' : 'context')}/>
      <Button actionId="failure.pause" label="保持暂停" emphasis="quiet" onActivate={() => w.patch({ phase: 'paused', queuePaused: true })}/>
    </div>
    <p>换模型后重新发送会创建新一轮，保留原轮采用项。未知结果须先核对。</p>
  </section>;
}
