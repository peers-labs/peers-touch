import { Flex, Icon, Text } from '@peers-touch/ui';

/** A stable selection track beside primary text and optional secondary context. */
export function ChoiceMark({ selected }: { selected: boolean }) {
  return <span className="pa-choice-mark">{selected && <Icon iconId="check" size={14} />}</span>;
}

export function ChoiceLabel({ label, description }: { label: string; description?: string }) {
  return (
    <Flex direction="column" align="flex-start" className="pa-choice-copy">
      <Text truncate>{label}</Text>
      {description && <Text truncate tone="muted" className="pa-choice-description">{description}</Text>}
    </Flex>
  );
}
