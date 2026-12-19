import type { RecoveryStage } from './recovery.types';

const en = {
  title: 'Encrypted backup & recovery',
  subtitle: 'Back up your encryption identity and eligible message history. Restore them on a replacement device with your saved phrase.',
  backupStatus: 'Backup upload', protectionStatus: 'Recovery protection',
  none: 'No backup yet', unknown: 'Not checked yet', uploaded: 'Uploaded',
  awaitingUpload: 'Upload confirmation pending', ready: 'Ready', pending: 'Not ready yet',
  noBackup: 'Create a backup so you can recover after losing this device.',
  protectionDesc: 'Ready means the uploaded backup and its recovery keys have both been verified.',
  statusFailed: 'Could not update the status. The last confirmed result is kept.',
  refresh: 'Retry status check', busy: 'Wait for the current operation to finish.',
  noIdentity: 'This device has no encryption identity yet. You can restore an existing backup with your saved phrase.',
  phrase: 'Recovery phrase', phraseDesc: 'Keep these 24 words offline. Anyone who has them can access your encrypted backup.',
  generate: 'Generate recovery phrase', generating: 'Generating…',
  hidden: 'Your phrase is hidden. Reveal it to save the 24 words.',
  reveal: 'Reveal', hide: 'Hide', copy: 'Copy',
  saved: 'I have saved these 24 words safely',
  savedHint: 'Confirm that you saved the phrase before uploading. Copying alone does not confirm it.',
  savedDone: 'Phrase saving confirmed. Keep your offline copy safe.',
  create: 'Upload encrypted backup', retryUpload: 'Retry upload confirmation',
  retryKeys: 'Finish recovery protection', retryCreate: 'Retry backup',
  creating: 'Completing backup…',
  generateFirst: 'Generate a recovery phrase first.', saveFirst: 'Confirm that you saved the phrase first.',
  pendingUpload: 'Retry checks the same reserved backup. It does not generate another phrase or replace the backup.',
  pendingKeys: 'The backup is uploaded. This action retries the unfinished recovery-key preparation using the same backup.',
  retryAfterUpload: 'The backup remains available. Retry to finish recovery protection.',
  backupFailed: 'Backup step failed', restoreFailed: 'Restore failed',
  restoreOpen: 'Restore from backup', restoreBlocked: 'Finish this device’s pending backup before restoring.',
  noRestore: 'No confirmed backup is available to restore.',
  localPhraseLabel: 'Recovery phrase on this device',
  localFileLabel: 'Encrypted backup file',
  notGenerated: 'Not generated yet', notSaved: 'Not saved yet',
  generatedState: 'Generated', savedState: 'Saved',
  exportFile: 'Save encrypted backup file…', exporting: 'Saving…',
  exportDone: 'Encrypted backup file saved. Keep it somewhere safe.',
  exportFailed: 'Could not save the encrypted backup file.',
  exportDesc: 'Write the same encrypted backup to a file you choose; the phrase is still required to restore it.',
  restoreTitle: 'Restore encrypted identity & history',
  restoreDesc: 'Enter the 24 words saved for the latest backup.',
  restoreInfo: 'Restoring replaces this device’s encrypted identity and recoverable history.',
  restoreInput: 'Saved recovery phrase', restorePlaceholder: '24 words separated by spaces',
  forgotPhrase: 'Forgot your recovery phrase?',
  forgotPhraseHelp: 'The 24 words are the only key that can decrypt this backup; Peers cannot reset or recover them for you. If you still have the original device that created the backup, open Security there and reveal or regenerate the phrase, then upload a new backup. If both that device and the phrase are gone, the encrypted backup cannot be decrypted and a new identity is required.',
  cancel: 'Cancel', dismissNotice: 'Dismiss', restore: 'Restore', need24: 'Enter exactly 24 words.',
  restored: 'Restore completed', restoredDesc: 'The encrypted identity and recoverable history are installed on this device.',
  generateFailed: 'Could not generate the recovery phrase.', copied: 'Recovery phrase copied.',
  copyFailed: 'Could not copy the phrase.', backupDone: 'Backup uploaded and recovery protection ready.',
  stages: {
    prepare: 'Preparing the encrypted backup', upload: 'Uploading the encrypted backup',
    receipt: 'Verifying the upload receipt', head: 'Checking the latest backup',
    local_key: 'Saving the recovery key on this device', lease: 'Connecting recovery protection',
    prekeys: 'Publishing recovery keys', inventory: 'Checking recovery-key availability',
    finalize: 'Finishing the local backup record',
  } satisfies Record<RecoveryStage, string>,
};

const zh: typeof en = {
  title: '加密备份与恢复',
  subtitle: '备份加密身份与可恢复的消息历史。更换设备后，可用已保存的恢复短语恢复。',
  backupStatus: '备份上传', protectionStatus: '恢复保护',
  none: '尚未备份', unknown: '尚未检查', uploaded: '已上传',
  awaitingUpload: '等待确认上传结果', ready: '已就绪', pending: '尚未就绪',
  noBackup: '创建备份后，丢失此设备时才可以恢复。',
  protectionDesc: '备份上传与恢复密钥均核对完成，才表示恢复保护已就绪。',
  statusFailed: '暂时无法更新状态，保留上次已确认的结果。',
  refresh: '重新检查状态', busy: '请等待当前操作完成。',
  noIdentity: '此设备尚无加密身份，可使用已保存的恢复短语恢复已有备份。',
  phrase: '恢复短语', phraseDesc: '请离线保管这 24 个单词。拥有短语的人可以读取你的加密备份。',
  generate: '生成恢复短语', generating: '正在生成…',
  hidden: '短语已隐藏，点击显示后保存这 24 个单词。',
  reveal: '显示', hide: '隐藏', copy: '复制',
  saved: '我已安全保存这 24 个单词',
  savedHint: '保存后勾选确认，再上传备份。复制到剪贴板不等于已保存。',
  savedDone: '已确认保存，请妥善保管离线副本。',
  create: '上传加密备份', retryUpload: '重试上传确认',
  retryKeys: '完成恢复保护', retryCreate: '重试备份',
  creating: '正在完成备份…',
  generateFirst: '请先生成恢复短语。', saveFirst: '请先确认已安全保存恢复短语。',
  pendingUpload: '重试会核对这次已保留的备份，不会重新生成短语或替换备份。',
  pendingKeys: '备份已上传，此操作使用同一份备份重试未完成的恢复密钥准备。',
  retryAfterUpload: '已上传的备份仍可使用，请重试完成恢复保护。',
  backupFailed: '备份步骤未完成', restoreFailed: '恢复失败',
  restoreOpen: '从备份恢复', restoreBlocked: '请先完成此设备上尚未结束的备份，再执行恢复。',
  noRestore: '尚无已确认的备份可供恢复。',
  localPhraseLabel: '本机恢复短语',
  localFileLabel: '加密备份文件',
  notGenerated: '尚未生成', notSaved: '尚未保存',
  generatedState: '已生成', savedState: '已保存',
  exportFile: '保存加密备份文件…', exporting: '正在保存…',
  exportDone: '加密备份文件已保存，请妥善保管。',
  exportFailed: '无法保存加密备份文件。',
  exportDesc: '把同一份加密备份写入你选择的文件；恢复时仍需这 24 个单词。',
  restoreTitle: '恢复加密身份与消息',
  restoreDesc: '输入最近一次备份对应的 24 个恢复单词。',
  restoreInfo: '恢复会替换此设备上的加密身份与可恢复的消息历史。',
  restoreInput: '已保存的恢复短语', restorePlaceholder: '输入 24 个单词，以空格分隔',
  forgotPhrase: '忘记恢复短语怎么办？',
  forgotPhraseHelp: '这 24 个单词是解密备份的唯一密钥，Peers 无法替你重置或找回。如果你仍保留创建备份的原设备，请在该设备的「安全」中显示或重新生成恢复短语，并重新上传一份备份；若原设备和短语都已丢失，该加密备份无法解密，只能创建新身份。',
  cancel: '取消', dismissNotice: '关闭提示', restore: '恢复', need24: '请输入恰好 24 个单词。',
  restored: '恢复已完成', restoredDesc: '加密身份与可恢复的消息历史已安装到此设备。',
  generateFailed: '暂时无法生成恢复短语。', copied: '恢复短语已复制。',
  copyFailed: '无法复制恢复短语。', backupDone: '备份已上传，恢复保护已就绪。',
  stages: {
    prepare: '准备加密备份', upload: '上传加密备份',
    receipt: '核验上传回执', head: '核对最新备份',
    local_key: '保存此设备的恢复密钥', lease: '连接恢复保护服务',
    prekeys: '发布恢复密钥', inventory: '检查恢复密钥可用性',
    finalize: '完成本地备份记录',
  },
};

export function recoveryCopy(locale = 'en'): typeof en {
  return locale.startsWith('zh') ? zh : en;
}

/** Translate known operational reasons, keeping unknown diagnostics intact. */
export function recoveryMessage(message: string, locale = 'en'): string {
  if (!locale.startsWith('zh')) return message;
  const reasons: Record<string, string> = {
    'secure content supervisor is not active': '恢复保护服务尚未启动。请稍后重试“完成恢复保护”。',
    'secure content native device scope is stale': '恢复保护连接已变化。请重新检查状态后重试。',
    'Recovery protection session changed': '恢复保护连接已变化。请重新检查状态后重试。',
    'Recovery keys for this backup are not available yet': '此备份的恢复密钥尚未就绪。请重试完成恢复保护。',
    'Station has not confirmed this backup as the latest revision': '站点尚未确认此备份为最新版本。请重新检查状态后重试。',
    'Recovery account or Station changed': '账号或站点已变化。请在当前账号下重新检查状态。',
    'Another device committed a newer recovery backup': '另一台设备已提交更新的备份。请重新检查状态，保留最新备份对应的恢复短语。',
  };
  if (reasons[message]) return reasons[message];
  const transport = message.match(/^secure content transport failed \(status=(Some\((\d+)\)|None), code=(-?\d+)\)$/);
  if (transport) {
    const status = transport[2];
    const reason = status === '401' ? '恢复保护连接认证已失效，请重新登录后重试。'
      : status === '403' ? '站点拒绝恢复密钥操作，请检查当前账号的权限后重试。'
        : '暂时无法访问恢复密钥服务，请稍后重试。';
    return `${reason}（状态：${status ?? '未收到响应'}，错误码：${transport[3]}）`;
  }
  return message;
}
