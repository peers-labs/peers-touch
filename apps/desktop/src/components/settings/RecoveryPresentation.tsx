import { RecoverySurface, type RecoverySurfaceProps } from '@peers-touch/ui-composite/recovery';

export function RecoveryPresentation(props: RecoverySurfaceProps) {
  return <RecoverySurface model={props.model} locale={props.locale} words={props.words}
    feedback={props.feedback} phraseSaved={props.phraseSaved} generating={props.generating}
    phraseError={props.phraseError} restored={props.restored}
    onGenerate={props.onGenerate} onSavedChange={props.onSavedChange}
    onCopy={props.onCopy} onBackup={props.onBackup} onRefresh={props.onRefresh}
    onRestore={props.onRestore} onRestoreInputChange={props.onRestoreInputChange} />;
}
