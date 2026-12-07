const labels = {
  zh: {
    approve: '批准执行', skip: '跳过并继续', context: '批准前说明',
    technical: '技术详情', expires: '有效期限', decision: '原始批准记录',
    pending: '正在提交原始决定', unavailable: '原始批准信息尚未恢复',
  },
  en: {
    approve: 'Approve execution', skip: 'Skip and continue', context: 'Before approval',
    technical: 'Technical details', expires: 'Expires', decision: 'Original approval',
    pending: 'Submitting the original decision', unavailable: 'The original approval is not restored yet',
  },
};

export function toolCallLabels(locale: string) {
  return locale.startsWith('zh') ? labels.zh : labels.en;
}
