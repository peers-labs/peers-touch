/**
 * The retained Agent settings specimen consumes the same Skills/MCP surfaces
 * as global Settings. Personal capability management has one form owner.
 */
import { useState } from 'react';
import { Button, Empty, Flex, Icon, ScrollArea, Tag, Text, TextField } from '@peers-touch/ui';
import { makeTranslate, usePrefs } from '../../../prefs';
import { SEED_CATALOG } from '../ai-settings-data';
import { SettingsSection } from '../SettingsPrimitives';
export { SkillsSection, McpSection } from '../../../settings/sections/AiSections';

export function DiscoverSection() {
  const prefs = usePrefs();
  const t = makeTranslate(prefs.locale);
  const [query, setQuery] = useState('');
  const [installed, setInstalled] = useState<Set<string>>(
    () => new Set(SEED_CATALOG.filter(item => item.installed).map(item => item.id)));
  const packages = SEED_CATALOG.filter(item => {
    const q = query.trim().toLocaleLowerCase();
    return !q || item.name.toLocaleLowerCase().includes(q)
      || item.publisher.toLocaleLowerCase().includes(q) || item.type.toLocaleLowerCase().includes(q);
  });
  return <SettingsSection iconId="search" title={t('agent.ai.discover.title')} showHeading={false} testId="discover">
    <TextField aria-label={t('agent.ai.discover.search')} placeholder={t('agent.ai.discover.search')}
      value={query} onValueChange={setQuery} />
    <ScrollArea className="pa-catalog__scroll">
      {packages.length === 0 ? <Empty description={t('agent.ai.discover.empty')} /> :
        <Flex direction="column" gap={6}>
          {packages.map(item => <Flex key={item.id} direction="row" align="center" gap={10}
            className="pa-catalog__row" data-pt-package={item.id}>
            <span className="pa-catalog__text">
              <Text strong>{item.name}</Text>
              <Text tone="muted" className="pa-catalog__publisher">{item.publisher}</Text>
            </span>
            <Tag tone="neutral">{item.type}</Tag>
            <span className="pa-wb-spacer" />
            {installed.has(item.id) ?
              <Button actionId={`ai.discover.${item.id}.uninstall`} emphasis="quiet" density="compact"
                label={t('agent.ai.discover.uninstall')}
                onActivate={() => setInstalled(current => {
                  const next = new Set(current); next.delete(item.id); return next;
                })} /> :
              <Button actionId={`ai.discover.${item.id}.install`} emphasis="secondary" density="compact"
                leading={<Icon iconId="plus" size={13} />} label={t('agent.ai.discover.install')}
                onActivate={() => setInstalled(current => new Set(current).add(item.id))} />}
          </Flex>)}
        </Flex>}
    </ScrollArea>
  </SettingsSection>;
}
