import { Empty, Text, Flex} from '@peers-touch/ui';
import { Cloud, FileText, HardDrive } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { ChatFileArtifact } from '../../../store/chatArtifacts';
import { usePortalStore } from '../../../store/portal';

interface ArtifactListViewProps {
  artifacts: ChatFileArtifact[];
}

export function ArtifactListView({ artifacts }: ArtifactListViewProps) {
  const { t } = useTranslation('agent');

  if (artifacts.length === 0) {
    return (
      <Empty
        icon={<FileText size={24} />}
        description={t('agent.portal.artifact.empty')}
        style={{ padding: '48px 16px' }}
      />
    );
  }

  return (
    <Flex gap={8}>
      {artifacts.map((artifact) => {
        return (
          <Flex
            key={artifact.id}
            direction="row"
            align="center"
            gap={10}
            style={{
              padding: '10px 12px',
              borderRadius: 'var(--pt-radius-sm)',
              border: '1px solid var(--pt-border)',
              cursor: 'pointer',
              transition: 'background 0.15s',
            }}
            onClick={() => usePortalStore.getState().openArtifact(artifact)}
            onMouseEnter={(e) => {
              (e.currentTarget as HTMLElement).style.background = 'var(--pt-subtle)';
            }}
            onMouseLeave={(e) => {
              (e.currentTarget as HTMLElement).style.background = 'transparent';
            }}
          >
            <FileText size={16} color="var(--pt-secondary)" />
            <Flex style={{ flex: 1, overflow: 'hidden' }}>
              <Text truncate style={{ fontSize: 13, fontWeight: 500 }}>
                {artifact.name}
              </Text>
              <Text tone="secondary" style={{ fontSize: 11 }}>
                {artifact.localAvailable ? <HardDrive size={11} /> : <Cloud size={11} />}
                {' '}
                {artifact.localAvailable
                  ? t('agent.portal.artifact.onDevice')
                  : artifact.stationObjectRef
                    ? t('agent.portal.artifact.stationCopy')
                    : t('agent.portal.artifact.originalDevice')}
              </Text>
            </Flex>
          </Flex>
        );
      })}
    </Flex>
  );
}
