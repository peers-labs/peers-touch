import { useState } from 'react';
import type { ComputerUseState } from '@peers-touch/ui-composite/computer-use';

export interface PreviewTaskIdentity {
  sessionRef: string;
  conversationId: string;
  turnId: string;
  attemptId: string;
  viewGeneration: number;
}

export function samePreviewTask(first: PreviewTaskIdentity, second: PreviewTaskIdentity) {
  return first.sessionRef === second.sessionRef
    && first.conversationId === second.conversationId
    && first.turnId === second.turnId
    && first.attemptId === second.attemptId
    && first.viewGeneration === second.viewGeneration;
}

function sampleIdentity(id: string): PreviewTaskIdentity {
  return {
    sessionRef: `sample-session.${id}`, conversationId: `sample-conversation.${id}`,
    turnId: `sample-turn.${id}`, attemptId: `sample-attempt.${id}`, viewGeneration: 1,
  };
}

export interface PreviewObject extends PreviewTaskIdentity {
  id: string;
  application: string;
  windowTitle: string;
  document: string;
  state: ComputerUseState;
  confirmed: boolean;
  pending?: boolean;
  targetVisible: boolean;
  frameReady: boolean;
  captureFailed: boolean;
  active: boolean;
  controlsVisible: boolean;
}

function isActive(object: PreviewObject) {
  return object.active && object.state !== 'stopped' && object.state !== 'stop_unconfirmed';
}

/** Sample resources only. Selection never changes the sampled execution state. */
export function useComputerUsePreviewObjects(scenario: string | null) {
  const [preview, setPreview] = useState(() => ({
    objects: [{
    ...sampleIdentity('sample-textedit'),
    id: 'sample-textedit', application: 'TextEdit', windowTitle: 'Work memo',
    document: '整理今天的工作，保留原有笔记。\n\n左上方的角标跟随当前应用。',
    state: scenario === 'action-unavailable' ? 'unavailable' as const : 'running' as const,
    confirmed: false, targetVisible: true, active: true, controlsVisible: true,
    frameReady: scenario !== 'mirror-loading', captureFailed: scenario === 'mirror-error',
    }, ...(scenario === 'three-objects' ? [{
      ...sampleIdentity('sample-notes'),
      id: 'sample-notes', application: 'Notes', windowTitle: 'Research notes',
      document: 'Notes · independent research', state: 'running' as const,
      confirmed: false, targetVisible: true, active: true, controlsVisible: true,
      frameReady: true, captureFailed: false,
    }, {
      ...sampleIdentity('sample-textedit-second'),
      id: 'sample-textedit-second', application: 'TextEdit', windowTitle: 'Second work memo',
      document: 'TextEdit · a second independent document', state: 'paused' as const,
      confirmed: false, targetVisible: true, active: true, controlsVisible: true,
      frameReady: true, captureFailed: false,
    }] : [])] as PreviewObject[],
    viewOrder: scenario === 'three-objects'
      ? ['sample-notes', 'sample-textedit-second', 'sample-textedit'] : ['sample-textedit'],
    selectedId: 'sample-textedit' as string | null,
    taskObjectId: 'sample-textedit',
  }));
  const { objects, viewOrder, selectedId, taskObjectId } = preview;
  // A retired task may still need cancellation recovery, but is never a mirror subject.
  const selected = objects.find(object => object.id === (selectedId ?? taskObjectId))!;
  const activeObjects = viewOrder.flatMap(id => {
    const object = objects.find(object => object.id === id);
    return object && isActive(object) ? [object] : [];
  });
  const select = (id: string) => setPreview(current => {
    if (!current.objects.some(object => object.id === id && isActive(object))) return current;
    return { ...current, selectedId: id, taskObjectId: id,
      viewOrder: [...current.viewOrder.filter(objectId => objectId !== id), id] };
  });
  const update = (id: string, changes: Partial<PreviewObject>) => setPreview(current => {
    const objects = current.objects.map(object => object.id === id ? { ...object, ...changes } : object);
    const viewOrder = current.viewOrder.filter(id => objects.some(object => object.id === id && isActive(object)));
    const selectedId = viewOrder.includes(current.selectedId ?? '')
      ? current.selectedId : viewOrder[viewOrder.length - 1] ?? null;
    return { ...current, objects, viewOrder, selectedId,
      taskObjectId: selectedId ?? current.taskObjectId };
  });
  const updateSelected = (changes: Partial<PreviewObject>) => update(selected.id, changes);
  const switchApplication = () => {
    const application = selected.application === 'TextEdit' ? 'Notes' : 'TextEdit';
    const id = application === 'Notes' ? 'sample-notes' : 'sample-textedit';
    setPreview(current => {
      const existing = current.objects.find(object => object.id === id);
      // Viewing an ended resource never restarts it.
      if (existing && !isActive(existing)) return current;
      return { ...current, objects: existing ? current.objects : [...current.objects, {
        ...sampleIdentity(id),
        id, application, windowTitle: 'Research notes', document: 'Notes · a separate application document',
        state: 'running', confirmed: false, targetVisible: true, frameReady: false,
        captureFailed: false, active: true, controlsVisible: true,
      }], selectedId: id, taskObjectId: id,
      viewOrder: [...current.viewOrder.filter(objectId => objectId !== id), id] };
    });
  };
  return { objects, activeObjects, selected, selectedId, select, update, updateSelected, switchApplication };
}
