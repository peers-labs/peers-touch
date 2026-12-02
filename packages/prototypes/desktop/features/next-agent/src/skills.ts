import type { Extension, SkillConfig } from './capabilities';

export function skillConfig(e: Extension): SkillConfig {
  return e.skill ?? { document: `---\nname: ${e.id}\ndescription: ${e.name}\n---\n\n${e.config}`,
    source: '原型内置', version: '1.0.0', scope: 'personal', root: '/workspace/peers-demo',
    trigger: 'explicit', keywords: '', resources: [] };
}
export function parseSkill(document: string): { name: string; description: string; body: string; problem?: string } {
  const match = document.replace(/\r\n/g, '\n').match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const name = match?.[1].match(/^name:\s*["']?([a-z0-9][a-z0-9-]*)["']?\s*$/m)?.[1] ?? '';
  const description = match?.[1].match(/^description:\s*(.+)$/m)?.[1].replace(/^["']|["']$/g, '') ?? '';
  const body = match?.[2].trim() ?? '';
  return { name, description, body, problem: !match ? 'SKILL.md 需要 --- 包围的 name、description 前置字段。'
    : !name ? 'name 需为小写字母、数字和连字符。' : !description ? '请填写单行 description，说明何时使用。'
      : !body ? '请填写技能正文，原文保留。' : undefined };
}
export function skillProblem(skill: SkillConfig): string | undefined {
  const parsed = parseSkill(skill.document);
  if (parsed.problem) return parsed.problem;
  if (!skill.source.trim() || !skill.version.trim()) return '填写来源与锁定版本。';
  if (skill.scope === 'root' && !skill.root.startsWith('/')) return '工作根范围需为绝对路径，例如 /workspace/peers-demo。';
  if (skill.trigger === 'keywords' && !skill.keywords.trim()) return '填写至少一个触发词，或改为显式调用。';
  if (skill.resources.some(r => !r.path || r.path.startsWith('/') || r.path.split(/[\\/]/).some(p => p === '..')))
    return '资源需为技能包内相对路径，不能包含 .. 或绝对路径。';
  if (new Set(skill.resources.map(r => r.path)).size !== skill.resources.length) return '资源路径重复，请合并或重命名。';
  if (skill.document.length + skill.resources.reduce((sum, r) => sum + r.text.length, 0) > 200000) return '技能包正文超过 200 KB，请缩小资源。';
  return undefined;
}
export function loadedSkills(extensions: Extension[], text: string, root: string) {
  const commands = [...text.matchAll(/\/skill\s+([a-z0-9-]+)/g)].map(m => m[1]);
  const requested = commands.map(name => extensions.find(e => e.kind === 'Skill' && parseSkill(skillConfig(e).document).name === name));
  if (requested.some(e => !e)) return { skills: [] as Extension[], problem: '指定的技能未绑定或不存在。在 Profile 绑定后重试，输入保留。' };
  const skills = extensions.filter(e => e.kind === 'Skill' && (commands.includes(parseSkill(skillConfig(e).document).name)
    || (e.enabled && skillConfig(e).trigger === 'keywords' && skillConfig(e).keywords.split(/[，,]/).some(word => word.trim() && text.includes(word.trim())))));
  for (const e of skills) {
    if (!e.enabled) return { skills: [], problem: `技能「${e.name}」已停用，请在 Settings → AI 启用或移除调用。` };
    const skill = skillConfig(e);
    const problem = skillProblem(skill) ?? (skill.scope === 'root' && skill.root !== root ? `技能「${e.name}」只适用 ${skill.root}，当前为 ${root}。` : undefined);
    if (problem) return { skills: [], problem };
  }
  return { skills: skills.map(e => ({ ...structuredClone(e), skill: skillConfig(e), config: parseSkill(skillConfig(e).document).body })) };
}
