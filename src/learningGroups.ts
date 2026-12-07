import type { Entity } from "./models";

export type LearningGroup = "memory" | "judgment";
export const learningGroupLabels = {
  memory: "暗記",
  judgment: "正誤",
} as const;
export const systemLearningTags = new Set([
  "暗記",
  "正誤",
  "計算式",
  "数値",
  "ひっかけ",
  "一問一答",
  "○×",
  "選択式",
]);
export const isLearningMaterial = (e: Entity) =>
  !e.deletedAt && (e.kind === "card" || e.kind === "question");
const ownTags = (e: Entity): string[] =>
  Array.isArray(e.tags)
    ? e.tags.filter((x): x is string => typeof x === "string")
    : [];

function memoryType(e: Entity): "formula" | "number" | undefined {
  if (e.cardType === "formula" || e.cardType === "number") return e.cardType;
  const text = String(e.question || ""),
    answer = String(e.answer || "").trim();
  if (
    /計算式|公式|求める式/.test(text) ||
    /\\(?:frac|times|div|sum|sqrt)\b/.test(answer)
  )
    return "formula";
  if (
    /^(?:約|満|第)?[0-9０-９]+(?:[.,．，][0-9０-９]+)*(?:\s*(?:%|％|日|年|か月|ヶ月|月|週|時間|分|秒|円|万円|億円|倍|人|件|歳|回))?$/.test(
      answer,
    )
  )
    return "number";
  return undefined;
}
/** Classification only: never generate or rewrite a question, answer, or choice. */
export function suggestedLearningGroup(e: Entity): LearningGroup {
  if (e.learningGroup === "memory" || e.learningGroup === "judgment")
    return e.learningGroup;
  if (e.cardType === "formula" || e.cardType === "number") return "memory";
  const tags = ownTags(e);
  if (tags.some((t) => /ひっかけ|引っかけ|正誤|○×/.test(t))) return "judgment";
  if (tags.some((t) => /^(暗記|計算式|公式|数値|数値確認)$/.test(t)))
    return "memory";
  if (memoryType(e)) return "memory";
  return "judgment";
}
export function learningTags(e: Entity): string[] {
  const tags = ownTags(e).filter((t) => t !== "暗記" && t !== "正誤");
  tags.push(learningGroupLabels[suggestedLearningGroup(e)]);
  if (memoryType(e) === "formula") tags.push("計算式");
  else if (memoryType(e) === "number") tags.push("数値");
  else if (e.kind === "card") tags.push("一問一答");
  if (/ひっかけ|引っかけ/.test([e.question, ...ownTags(e)].join(" ")))
    tags.push("ひっかけ");
  if (e.kind === "question") {
    const choices = Array.isArray(e.choices) ? e.choices : [];
    tags.push(
      choices.length === 2 && choices.includes("○") && choices.includes("×")
        ? "○×"
        : "選択式",
    );
  }
  return [...new Set(tags)].sort((a, b) => a.localeCompare(b, "ja"));
}
