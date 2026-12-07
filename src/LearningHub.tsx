import { useCallback, useEffect, useMemo, useState } from "react";
import { CardsView, PracticeView } from "./Learning";
import { scopedCards, UNCLASSIFIED } from "./cardScope";
import {
  applyLearningClassification,
  previewLearningClassification,
  type LearningClassification,
} from "./classifyLearning";
import {
  isLearningMaterial,
  learningGroupLabels,
  learningTags,
  suggestedLearningGroup,
  type LearningGroup,
} from "./learningGroups";
import type { Entity } from "./models";

export function LearningHub({
  entities,
  onError,
  onBulk,
  initialGroup = "memory",
  onGroupChange,
}: {
  entities: Entity[];
  onError: (e: unknown) => void;
  onBulk?: () => void;
  initialGroup?: LearningGroup;
  onGroupChange?: (group: LearningGroup) => void;
}) {
  const [group, setGroup] = useState<LearningGroup>(initialGroup);
  const [target, setTarget] = useState("");
  const [subject, setSubject] = useState("");
  const [tag, setTag] = useState("");
  const [query, setQuery] = useState("");
  const [cardActive, setCardActive] = useState(false);
  const [quizActive, setQuizActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<LearningClassification[] | null>(null);
  const [approved, setApproved] = useState(false);
  const [message, setMessage] = useState("");
  const locked = cardActive || quizActive || busy;
  const materials = entities.filter(isLearningMaterial);
  const targets = entities.filter((e) => e.kind === "target" && !e.deletedAt);
  const subjects = entities.filter(
    (e) =>
      e.kind === "subject" &&
      !e.deletedAt &&
      targets.some((t) => t.id === e.targetId),
  );
  const scope = scopedCards(materials, entities, target, subject);
  const grouped = scope.filter((e) => suggestedLearningGroup(e) === group);
  const tags = [...new Set(grouped.flatMap(learningTags))].sort((a, b) =>
    a.localeCompare(b, "ja"),
  );
  const visible = grouped.filter(
    (e) =>
      (!tag || learningTags(e).includes(tag)) &&
      [e.question, e.answer, ...learningTags(e)]
        .join(" ")
        .toLowerCase()
        .includes(query.toLowerCase()),
  );
  const ids = new Set(visible.map((e) => e.id));
  // Keep hierarchy, attempts and other records intact; only the material pool is narrowed.
  const filtered = useMemo(
    () => entities.filter((e) => !isLearningMaterial(e) || ids.has(e.id)),
    [entities, group, target, subject, tag, query],
  );
  useEffect(() => {
    if (!locked && tag && !grouped.some((e) => learningTags(e).includes(tag)))
      setTag("");
  }, [entities, group, target, subject, tag, locked]);
  const chooseGroup = (next: LearningGroup) => {
    setGroup(next);
    setTag("");
    onGroupChange?.(next);
  };
  const restoreGroup = useCallback(
    (items: Entity[]) => {
      if (items.length) {
        const next = suggestedLearningGroup(items[0]);
        setGroup(next);
        setTag("");
        onGroupChange?.(next);
      }
    },
    [onGroupChange],
  );
  const apply = async () => {
    if (busy || !approved || !preview?.length) return;
    setBusy(true);
    try {
      const count = await applyLearningClassification(preview);
      setMessage(
        `${count}件を分類・タグ付けしました。問題・解答と履歴は保持しています。`,
      );
      setPreview(null);
      setApproved(false);
    } catch (e) {
      setApproved(false);
      setMessage(e instanceof Error ? e.message : String(e));
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="stack learning-hub">
      <h1>暗記カード・問題</h1>
      <div
        className="tabs learning-group-tabs"
        role="tablist"
        aria-label="学習の種類"
      >
        {(["memory", "judgment"] as const).map((next) => (
          <button
            key={next}
            role="tab"
            aria-selected={group === next}
            aria-controls="learning-materials"
            disabled={locked}
            className={group === next ? "active" : ""}
            onClick={() => chooseGroup(next)}
          >
            {learningGroupLabels[next]}{" "}
            <span className="count">
              {scope.filter((e) => suggestedLearningGroup(e) === next).length}
            </span>
          </button>
        ))}
      </div>
      <fieldset disabled={locked} className="learning-hub-filters grid">
        <label className="field">
          学習対象で絞り込み
          <select
            value={target}
            onChange={(e) => {
              setTarget(e.target.value);
              setSubject("");
              setTag("");
            }}
          >
            <option value="">すべての試験</option>
            {targets.map((t) => (
              <option value={t.id} key={t.id}>
                {t.title}
              </option>
            ))}
            <option value={UNCLASSIFIED}>未分類</option>
          </select>
        </label>
        <label className="field">
          科目で絞り込み
          <select
            value={subject}
            onChange={(e) => {
              setSubject(e.target.value);
              setTag("");
            }}
          >
            <option value="">すべての科目</option>
            {subjects
              .filter((s) => !target || s.targetId === target)
              .map((s) => (
                <option key={s.id} value={s.id}>
                  {target
                    ? s.title
                    : `${targets.find((t) => t.id === s.targetId)?.title} / ${s.title}`}
                </option>
              ))}
            <option value={UNCLASSIFIED}>未分類</option>
          </select>
        </label>
        <label className="field">
          教材タグ
          <select value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">すべてのタグ</option>
            {tags.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          教材を検索
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="問題・解答・タグ"
          />
        </label>
      </fieldset>
      {locked && (
        <p className="muted">
          学習・編集を閉じると分類や絞り込みを変更できます。中断した出題は元の内容で再開します。
        </p>
      )}
      <details className="learning-classification">
        <summary>既存教材の分類・タグ付け</summary>
        <p className="muted">
          未設定の教材も表示時に分類します。保存する場合は変更案を確認してください。計算式・数値は暗記、それ以外は正誤が基本です。区分タグ（暗記・正誤）は選択先に合わせて更新し、その他のタグ・内容・所属・復習履歴は保持します。
        </p>
        <button
          disabled={locked}
          onClick={() => {
            setPreview(previewLearningClassification(entities));
            setApproved(false);
            setMessage("");
          }}
        >
          分類案を作成
        </button>
        {preview && (
          <section
            className="stack classification-preview"
            aria-label="教材分類の変更案"
          >
            <p>{preview.length}件の変更案</p>
            <div className="classification-rows">
              {preview.map((row, i) => (
                <label className="field" key={row.id}>
                  <span>{row.question}</span>
                  <select
                    aria-label={`分類先：${row.question}`}
                    disabled={busy}
                    value={row.group}
                    onChange={(e) => {
                      const next = e.target.value as LearningGroup;
                      setPreview(
                        preview.map((r, n) =>
                          n === i
                            ? {
                                ...r,
                                group: next,
                                tags: learningTags({
                                  ...entities.find((x) => x.id === r.id)!,
                                  learningGroup: next,
                                }),
                              }
                            : r,
                        ),
                      );
                      setApproved(false);
                    }}
                  >
                    <option value="memory">暗記</option>
                    <option value="judgment">正誤</option>
                  </select>
                  <small>
                    現在のタグ：
                    {(Array.isArray(entities.find((x) => x.id === row.id)?.tags)
                      ? (entities.find((x) => x.id === row.id)!
                          .tags as string[])
                      : []
                    ).join("・") || "なし"}
                    <br />
                    変更後：{row.tags.join("・")}
                  </small>
                </label>
              ))}
            </div>
            <label>
              <input
                type="checkbox"
                checked={approved}
                disabled={busy || !preview.length}
                onChange={(e) => setApproved(e.target.checked)}
              />{" "}
              分類先とタグを確認しました
            </label>
            <div className="row">
              <button
                className="primary"
                disabled={locked || !approved || !preview.length}
                onClick={() => void apply()}
              >
                確認した分類を保存
              </button>
              <button
                disabled={busy}
                onClick={() => {
                  setPreview(null);
                  setApproved(false);
                }}
              >
                変更案を閉じる
              </button>
            </div>
          </section>
        )}
        {message && <p role="status">{message}</p>}
      </details>
      <div
        id="learning-materials"
        role="tabpanel"
        className="stack"
        aria-label={`${learningGroupLabels[group]}の教材`}
      >
        <p className="muted" role="status">
          表示中 {visible.length}
          件。問題をタップして解答を確認できます。○×・選択式は小テストで回答を記録します。
        </p>
        <div hidden={quizActive && !cardActive}>
          <CardsView
            entities={filtered}
            onError={onError}
            onBulk={onBulk}
            embedded
            initialLearningGroup={group}
            onActivityChange={setCardActive}
            onRestoreGroup={restoreGroup}
            initialScope={{
              targetId:
                targets.find((t) => t.id === target)?.id ||
                subjects.find((s) => s.id === subject)?.targetId ||
                "",
              subjectId: subjects.find((s) => s.id === subject)?.id || "",
            }}
          />
        </div>
        <div hidden={cardActive}>
          <PracticeView
            entities={filtered}
            onError={onError}
            embedded
            initialLearningGroup={group}
            onActivityChange={setQuizActive}
            onRestoreGroup={restoreGroup}
            initialScope={{
              targetId:
                targets.find((t) => t.id === target)?.id ||
                subjects.find((s) => s.id === subject)?.targetId ||
                "",
              subjectId: subjects.find((s) => s.id === subject)?.id || "",
            }}
          />
        </div>
        {!visible.length && !locked && (
          <p className="notice">
            該当する教材がありません。タブ・科目・タグの条件を変更するか、新しく登録してください。
          </p>
        )}
      </div>
    </div>
  );
}
