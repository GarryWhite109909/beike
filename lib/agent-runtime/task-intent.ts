import { composerTokens } from '@/lib/workbench/composer-tokens';
import { skillHandleName } from '@/lib/workbench/composer-skills';

// These entry points plan a lesson. Tutoring, grading, slide editing and
// building a requested interactive classroom are independent tasks.
const preparationSkills = new Set([
  'lesson-coach',
  'university-lesson-plan',
  'k12-core-literacy-planning',
]);

export function isPreparationSkill(name?: string): boolean {
  return !!name && preparationSkills.has(name);
}

// Match the user's instruction, not quoted examples, titles or code.
function instructionText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(
      /```[\s\S]*?(?:```|$)|^\s*>.*$|“[^”\n]*”|「[^」\n]*」|《[^》\n]*》|"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/gm,
      ' … ',
    )
    .trim();
}

export function preparationSelection(text: string, selected?: string): string | undefined {
  if (isPreparationSkill(selected)) return selected;
  return composerTokens(instructionText(text))
    .map(({ text }) => skillHandleName(text) ?? undefined)
    .find(isPreparationSkill);
}

export function excludesPreparation(text: string): boolean {
  const instruction = instructionText(text);
  return /(?:不要|不用|无需|别|不想|不是|不需要|不必|停止|取消|退出|禁止|不做|不再|暂不|不去|不)[^,。!?;\n]{0,10}(?:备课|备.{0,8}课|写教案|设计课程)|只(?:要|需|用|想)?(?:帮我)?(?:搜|查|找|检索|给.{0,5}(?:链接|资料|来源))/.test(
    instruction,
  );
}

// Instant composer hints and offline fallback only. The runner uses a semantic
// decision when the model is available. Hints never select a button.
export function requestsPreparation(text: string, selected?: string): boolean {
  if (excludesPreparation(text)) return false;
  if (preparationSelection(text, selected)) return true;
  const instruction = instructionText(text);
  return instruction.split(/[,。!?;\n]|然后|接着|之后|并且/).some((part) => {
    const clause = part.trim();
    if (
      /(?:如何|怎么|什么意思|是什么|什么是|翻译|解释|搜|检索|查|找|关于|推荐|示例|范例|模板|备课(?:资料|素材|资源|工具|软件|平台|模块|按钮|技能|方法|流程|技巧|组|时|前|后))/.test(
        clause,
      )
    )
      return false;
    return /^(?:备课|请备课)(?:$|[ :【])|(?:帮我|请你|请|给我|替我|一起|协助我|开始|继续|现在|再|并|需要你|为我|来|进行|根据|针对|围绕|我要|我想).{0,48}备课|(?:^|帮我|请|给我|替我|为我|一起|准备|来)备(?:[一二三四五六七八九十两\d]+[节堂]|这[节堂]).{0,30}课|(?:写|设计|做|拟|生成|准备).{0,20}(?:教案|教学设计|[一这][节堂].{0,20}课$)|\b(?:plan a lesson|write a lesson plan)\b/i.test(
      clause,
    );
  });
}

export function requestsResearch(text: string): boolean {
  const instruction = instructionText(text);
  if (
    /(?:不要|不用|无需|别|不许|禁止|不能|不必|不)[^,。!?;\n]{0,5}(?:联网|上网|搜|查找|检索)|仅(?:根据|使用)附件/.test(
      instruction,
    )
  )
    return false;
  return /(?:搜一下|搜一搜|搜集|搜下|搜些|帮我搜|(?:^|请|帮我|给我|先|再|联网|上网)(?:搜索|检索|查找)(?!框|功能|算法)|查一查|查一下|找(?:一下|些|点|几|一[些份下篇])|(?:找|查|搜|检索).{0,16}(?:资料|文献|来源|原文|链接)|深度调研|调研一下|联网查|上网查|\b(?:search (?:for|the web)|look up|research on|find sources)\b)/i.test(
    instruction,
  );
}
