
import { MomentComposerImages, MomentComposerImagesProps } from '@peers-touch/ui-composite';
import { useMobileI18n } from '../../app/mobileI18n';

export function MomentDraftImages({ images, disabled, onRemoveImage }:
  Omit<MomentComposerImagesProps, 'copy'>) {
  const { t } = useMobileI18n();
  return <MomentComposerImages layout="compact" images={images} disabled={disabled}
    copy={{ removeImage: t('mobile.moments.removeImage'), retryImage: t('common.action.retry') }}
    onRemoveImage={onRemoveImage} />;
}
