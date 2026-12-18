import { RecoverySurface, type RecoverySurfaceProps } from '@peers-touch/ui-composite/recovery';

export function RecoveryPresentation(props: RecoverySurfaceProps) {
  return <RecoverySurface locale={props.locale} feedback={props.feedback} model={props.model}
    words={props.words} phraseSaved={props.phraseSaved} generating={props.generating}
    phraseError={props.phraseError} restored={props.restored}
    onGenerate={props.onGenerate} onSavedChange={props.onSavedChange}
    onCopy={props.onCopy} onBackup={props.onBackup} onExportFile={props.onExportFile}
    onRefresh={props.onRefresh}
    onRestore={props.onRestore} onRestoreInputChange={props.onRestoreInputChange} />;
}
