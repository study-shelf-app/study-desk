import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { db, saveEntity, trashEntity } from "../src/db";
import { createBackup, previewImport, entityContentKey } from "../src/exchange";
import {
  previewLearningClassification,
  applyLearningClassification,
} from "../src/classifyLearning";
import { learningTags, suggestedLearningGroup } from "../src/learningGroups";
import {
  parseLearningPackage,
  previewLearningImport,
} from "../src/conversationTransfer";
import type { Entity, Flashcard, Question } from "../src/models";
const row = (
  question: string,
  answer: string,
  extra: Record<string, unknown> = {},
) =>
  ({
    id: "fixture",
    createdAt: "2026-12-01T00:00:00Z",
    updatedAt: "2026-12-01T00:00:00Z",
    version: 1,
    kind: "card",
    question,
    answer,
    ...extra,
  }) as Entity;
beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});
describe("learning classification without rewriting content", () => {
  it("classifies formulas, numbers, trap and generic cards with explicit override", () => {
    expect(
      suggestedLearningGroup(row("何か", "説明", { cardType: "formula" })),
    ).toBe("memory");
    expect(
      suggestedLearningGroup(row("何か", "説明", { cardType: "number" })),
    ).toBe("memory");
    expect(suggestedLearningGroup(row("計算式は？", "a/b"))).toBe("memory");
    expect(suggestedLearningGroup(row("率は？", "20％"))).toBe("memory");
    expect(
      suggestedLearningGroup(
        row("確認事項は？", "説明", { tags: ["ひっかけ"] }),
      ),
    ).toBe("judgment");
    expect(suggestedLearningGroup(row("何か", "説明"))).toBe("judgment");
    expect(
      suggestedLearningGroup(row("何か", "20", { learningGroup: "judgment" })),
    ).toBe("judgment");
    expect(
      suggestedLearningGroup(row("何か", "説明", { learningGroup: "memory" })),
    ).toBe("memory");
  });
  it("recalculates only reserved group labels, preserving custom tags", () => {
    const tags = learningTags(
      row("架空の公式", "a/b", {
        cardType: "formula",
        learningGroup: "memory",
        tags: ["正誤", "自分の重要タグ"],
      }),
    );
    expect(tags).toEqual(
      expect.arrayContaining(["暗記", "計算式", "自分の重要タグ"]),
    );
    expect(tags).not.toContain("正誤");
    expect(new Set(tags).size).toBe(tags.length);
  });
  it("classifies old cards and choices at display time without persisting anything", async () => {
    const c = await saveEntity({
      kind: "card",
      question: "架空の数値",
      answer: "30日",
    } as any);
    const q = await saveEntity({
      kind: "question",
      question: "架空の記述",
      answer: "○",
      choices: ["○", "×"],
    } as any);
    const before = await db.records.toArray();
    const outbox = await db.outbox.toArray();
    expect(suggestedLearningGroup(c)).toBe("memory");
    expect(learningTags(q)).toContain("○×");
    const p = previewLearningClassification(before);
    expect(p).toHaveLength(2);
    expect(await db.records.toArray()).toEqual(before);
    expect(await db.outbox.toArray()).toEqual(outbox);
  });
  it("persists group and tags while preserving full card, question and attempts", async () => {
    const c = (await saveEntity({
      kind: "card",
      question: "架空の式",
      answer: "a/b",
      cardType: "formula",
      tags: ["自分のタグ"],
    } as any)) as Flashcard;
    const q = (await saveEntity({
      kind: "question",
      question: "架空の選択問題",
      answer: "B",
      choices: ["A", "B", "C"],
      wrongCount: 2,
      source: "架空の出典",
    } as any)) as Question;
    const attempt = await saveEntity({
      kind: "attempt",
      questionId: q.id,
      total: 1,
      correct: 0,
      cause: "知識不足",
      date: "2026-12-01",
    } as any);
    const preview = previewLearningClassification(await db.records.toArray());
    await applyLearningClassification(preview);
    for (const original of [c, q]) {
      const updated = await db.records.get(original.id);
      const { learningGroup, tags, version, updatedAt, ...domain } = updated!;
      const {
        tags: oldTags,
        version: oldVersion,
        updatedAt: oldUpdated,
        ...oldDomain
      } = original;
      expect(domain).toEqual(oldDomain);
      expect(version).toBe(oldVersion + 1);
      expect((await db.outbox.get(original.id))!.version).toBe(version);
    }
    expect(await db.records.get(attempt.id)).toEqual(attempt);
    expect(previewLearningClassification(await db.records.toArray())).toEqual(
      [],
    );
  });
  it("rejects stale preview atomically before updating any row", async () => {
    const a = await saveEntity({
      kind: "card",
      question: "架空A",
      answer: "20",
    } as any);
    const b = await saveEntity({
      kind: "card",
      question: "架空B",
      answer: "説明",
    } as any);
    const preview = previewLearningClassification([a, b]);
    await saveEntity({ ...b, answer: "別画面の変更" }, b.version);
    const before = await db.records.toArray(),
      outbox = await db.outbox.toArray();
    await expect(applyLearningClassification(preview)).rejects.toThrow(
      "別の画面",
    );
    expect(await db.records.toArray()).toEqual(before);
    expect(await db.outbox.toArray()).toEqual(outbox);
  });
  it("keeps the original question kind and choice wording when manually reclassifying", async () => {
    const q = await saveEntity({
      kind: "question",
      question: "架空の確認",
      answer: "○",
      choices: ["○", "×"],
      tags: ["正誤", "独自"],
    } as any);
    const preview = previewLearningClassification([q]);
    preview[0].group = "memory";
    await applyLearningClassification(preview);
    const saved = await db.records.get(q.id);
    expect(saved!.kind).toBe("question");
    expect(saved!.choices).toEqual(["○", "×"]);
    expect(saved!.answer).toBe("○");
    expect(saved!.tags).toContain("独自");
    expect(saved!.tags).not.toContain("正誤");
    expect(saved!.learningGroup).toBe("memory");
  });
  it("keeps backup equality and idless import duplicate checks across retagging", async () => {
    const c = await saveEntity({
      kind: "card",
      question: "架空の式",
      answer: "a/b",
      cardType: "formula",
      tags: ["Z", "A"],
    } as any);
    const identity = entityContentKey(c);
    await applyLearningClassification(previewLearningClassification([c]));
    const changed = await db.records.get(c.id);
    expect(entityContentKey(changed!)).toBe(identity);
    const preview = await previewImport(await createBackup());
    expect(preview.duplicates).toBe(1);
    expect(preview.conflicts).toBe(0);
    expect(changed!.learningGroup).toBe("memory");
  });
  it("rejects invalid group and excludes trashed materials", async () => {
    await expect(
      saveEntity({
        kind: "card",
        question: "架空",
        answer: "20",
        learningGroup: "invalid",
      } as any),
    ).rejects.toThrow("learningGroup");
    const c = await saveEntity({
      kind: "card",
      question: "架空",
      answer: "20",
    } as any);
    await trashEntity(c.id);
    expect(previewLearningClassification(await db.records.toArray())).toEqual(
      [],
    );
  });
});

describe("learning category import", () => {
  it("preserves explicit group overrides through the standard GPT import", async () => {
    const item = {
      kind: "card",
      question: "架空の数値は？",
      answer: "20",
      learningGroup: "judgment",
      tags: ["ひっかけ"],
      originalText: "架空の確認用原文",
    };
    const raw = JSON.stringify({
      format: "study-desk-learning",
      schemaVersion: 1,
      items: [item],
    });
    const parsed = parseLearningPackage(raw);
    const preview = await previewLearningImport(parsed, {
      targetId: "",
      subjectId: "",
      unitId: "",
    });
    expect(preview.records[0].learningGroup).toBe("judgment");
    expect(preview.records[0].tags).toContain("ひっかけ");
    expect(() =>
      parseLearningPackage(
        JSON.stringify({
          format: "study-desk-learning",
          schemaVersion: 1,
          items: [{ ...item, learningGroup: "invalid" }],
        }),
      ),
    ).toThrow("learningGroup");
  });
});
