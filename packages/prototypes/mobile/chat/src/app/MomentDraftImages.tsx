
import { MomentComposerImages } from '@peers-touch/ui-composite';
import { useT } from '../../../../shared/ui-system/prefs';

export function MomentDraftImages({ sources, onRemove }: {
  sources: readonly string[];
  onRemove: (index: number) => void;
}) {
  const { t } = useT();
  const images = sources.map((src, index) => ({
    id: String(index),
    src,
    alt: t('mobile.imageToSend', { n: index + 1 }),
  }));
  return <MomentComposerImages layout="compact" images={images}
    copy={{ removeImage: t('mobile.removeImage'), retryImage: t('common.retry') }}
    onRemoveImage={id => onRemove(Number(id))} />;
}
