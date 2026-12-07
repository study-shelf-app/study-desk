import { db, saveEntity } from "./db";
import type { Entity } from "./models";
import {
  isLearningMaterial,
  learningTags,
  suggestedLearningGroup,
  type LearningGroup,
} from "./learningGroups";
export interface LearningClassification {
  id: string;
  kind: "card" | "question";
  version: number;
  question: string;
  group: LearningGroup;
  tags: string[];
}
export function previewLearningClassification(
  entities: Entity[],
): LearningClassification[] {
  return entities.filter(isLearningMaterial).flatMap((e) => {
    const row: LearningClassification = {
      id: e.id,
      kind: e.kind as "card" | "question",
      version: e.version,
      question: String(e.question),
      group: suggestedLearningGroup(e),
      tags: learningTags(e),
    };
    return e.learningGroup === row.group &&
      JSON.stringify(e.tags || []) === JSON.stringify(row.tags)
      ? []
      : [row];
  });
}
/** Update classification fields only, after validating every row, in one transaction. */
export async function applyLearningClassification(
  rows: LearningClassification[],
) {
  return db.transaction("rw", [db.records, db.outbox], async () => {
    if (!rows.length || new Set(rows.map((r) => r.id)).size !== rows.length)
      throw new Error("分類案を作り直してください。");
    const current: Entity[] = [];
    for (const row of rows) {
      const e = await db.records.get(row.id);
      if (
        !e ||
        !isLearningMaterial(e) ||
        e.kind !== row.kind ||
        e.version !== row.version ||
        !["memory", "judgment"].includes(row.group)
      )
        throw new Error(
          "教材が別の画面で変更されました。分類案を作り直してください。",
        );
      current.push(e);
    }
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i],
        e = current[i];
      await saveEntity(
        {
          ...e,
          learningGroup: row.group,
          tags: learningTags({ ...e, learningGroup: row.group }),
        },
        e.version,
      );
    }
    return rows.length;
  });
}
