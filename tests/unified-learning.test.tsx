// @vitest-environment jsdom
import "fake-indexeddb/auto";
import React, { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLiveQuery } from "dexie-react-hooks";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { db, saveEntity, setPreferences } from "../src/db";
import * as storage from "../src/db";
import { LearningHub } from "../src/LearningHub";
import { CardsView, PracticeView } from "../src/Learning";
import App from "../src/App";
let host: HTMLDivElement, root: Root;
const onError = vi.fn();
async function flush() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20));
  });
}
async function render(ui: ReactNode) {
  await act(async () => root.render(ui));
  await flush();
}
async function click(el: HTMLElement) {
  await act(async () => el.click());
  await flush();
}
function button(text: string, within: ParentNode = host) {
  const el = [...within.querySelectorAll<HTMLButtonElement>("button")].find(
    (e) => e.textContent?.trim() === text,
  );
  if (!el) throw Error("Missing button " + text);
  return el;
}
function field(text: string, within: ParentNode = host) {
  const label = [...within.querySelectorAll("label")].find((e) =>
    e.textContent?.trim().startsWith(text),
  );
  const el = label?.querySelector<
    HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
  >("input,select,textarea");
  if (!el) throw Error("Missing field " + text);
  return el;
}
async function change(
  el: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement,
  value: string,
) {
  await act(async () => {
    const proto =
      el instanceof HTMLSelectElement
        ? HTMLSelectElement.prototype
        : el instanceof HTMLTextAreaElement
          ? HTMLTextAreaElement.prototype
          : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, "value")!.set!.call(el, value);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? "change" : "input", {
        bubbles: true,
      }),
    );
  });
  await flush();
}
function tab(group: string) {
  return [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (e) => e.textContent?.trim().startsWith(group),
  )!;
}
function shownQuestions() {
  return [...host.querySelectorAll<HTMLElement>(".card-question")]
    .filter((e) => !e.closest("[hidden]"))
    .map((e) => e.textContent);
}
function Hub({
  initialGroup = "memory",
}: {
  initialGroup?: "memory" | "judgment";
}) {
  const entities = useLiveQuery(() => db.records.toArray(), [], []);
  return (
    <LearningHub
      entities={entities}
      onError={onError}
      initialGroup={initialGroup}
    />
  );
}
async function fixture() {
  await saveEntity({
    kind: "target",
    id: "exam-A",
    title: "架空試験A",
    goalMinutes: 60,
  } as any);
  await saveEntity({
    kind: "target",
    id: "exam-B",
    title: "架空試験B",
    goalMinutes: 60,
  } as any);
  for (const exam of ["A", "B"])
    await saveEntity({
      kind: "subject",
      id: "sub-" + exam,
      title: "同名科目",
      targetId: "exam-" + exam,
      requiredMinutes: 60,
      importance: 3,
      mastery: 0,
    } as any);
  const c = (
    id: string,
    question: string,
    answer: string,
    extra: Record<string, unknown> = {},
  ) =>
    saveEntity({
      kind: "card",
      id,
      question,
      answer,
      targetId: "exam-A",
      subjectId: "sub-A",
      ...extra,
    } as any);
  await c("formula", "架空の式は？", "a/b", {
    cardType: "formula",
    tags: ["重要"],
  });
  await c("number", "架空の期限は？", "30日", {
    cardType: "number",
    targetId: "exam-B",
    subjectId: "sub-B",
  });
  await c("trap", "架空の例外の確認", "架空の説明", {
    tags: ["ひっかけ", "重要"],
  });
  await c("qa", "架空の通常の確認", "架空の答え");
  await saveEntity({
    kind: "question",
    id: "tf",
    question: "架空の記述は正しいか",
    answer: "○",
    choices: ["○", "×"],
    tags: ["ひっかけ"],
    targetId: "exam-A",
    subjectId: "sub-A",
  } as any);
  await saveEntity({
    kind: "question",
    id: "choice",
    question: "架空の選択問題",
    answer: "B",
    choices: ["A", "B", "C"],
    targetId: "exam-A",
    subjectId: "sub-A",
  } as any);
}
beforeEach(async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  vi.restoreAllMocks();
  onError.mockClear();
  await Promise.all(db.tables.map((t) => t.clear()));
  localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
    configurable: true,
    value: vi.fn(),
  });
  Object.defineProperty(window, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
  vi.spyOn(window, "confirm").mockReturnValue(true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  await new Promise((r) => setTimeout(r, 5));
});
describe("one learning workspace", () => {
  it("classifies existing materials in two tabs without writing data", async () => {
    await fixture();
    const before = await db.records.toArray(),
      outbox = await db.outbox.toArray();
    await render(<Hub />);
    expect(shownQuestions()).toEqual(["架空の式は？", "架空の期限は？"]);
    await click(tab("正誤"));
    expect(shownQuestions()).toEqual(
      expect.arrayContaining([
        "架空の例外の確認",
        "架空の通常の確認",
        "架空の記述は正しいか",
        "架空の選択問題",
      ]),
    );
    await change(field("教材タグ"), "ひっかけ");
    expect(shownQuestions()).toEqual([
      "架空の例外の確認",
      "架空の記述は正しいか",
    ]);
    expect(await db.records.toArray()).toEqual(before);
    expect(await db.outbox.toArray()).toEqual(outbox);
  });
  it("shares exam, subject and tag filters across card and question formats", async () => {
    await fixture();
    await render(<Hub />);
    await change(field("学習対象で絞り込み"), "exam-A");
    await change(field("科目で絞り込み"), "sub-A");
    expect(shownQuestions()).toEqual(["架空の式は？"]);
    await change(field("教材タグ"), "計算式");
    expect(shownQuestions()).toEqual(["架空の式は？"]);
    await click(tab("正誤"));
    expect(field("教材タグ").value).toBe("");
    expect(shownQuestions()).toHaveLength(4);
    await change(field("教材を検索"), "選択問題");
    expect(shownQuestions()).toEqual(["架空の選択問題"]);
  });
  it("starts subject review from the shared scope and retains it in the checkpoint", async () => {
    await fixture();
    await render(<Hub />);
    await click(
      host.querySelector<HTMLElement>(".card-review-controls summary")!,
    );
    await change(field("出題モード"), "subject");
    expect(button("評価を記録して復習").disabled).toBe(true);
    await change(field("科目で絞り込み"), "sub-A");
    expect(button("評価を記録して復習").disabled).toBe(false);
    await click(button("評価を記録して復習"));
    expect(tab("正誤").disabled).toBe(true);
    const checkpoint = await db.syncMeta.get("learning-run:v1:cards");
    expect((checkpoint!.value as any).subject).toBe("sub-A");
    expect(shownQuestions()).toEqual(["架空の式は？"]);
    await click(button("カード一覧"));
    expect(tab("正誤").disabled).toBe(false);
  });
  it("requires preview approval to persist classification and keeps original content", async () => {
    await fixture();
    const before = await db.records.toArray();
    await render(<Hub />);
    await click(
      host.querySelector<HTMLElement>(".learning-classification summary")!,
    );
    await click(button("分類案を作成"));
    expect(button("確認した分類を保存").disabled).toBe(true);
    expect(await db.records.toArray()).toEqual(before);
    const cb = host.querySelector<HTMLInputElement>(
      '.classification-preview input[type="checkbox"]',
    )!;
    await click(cb);
    await click(button("確認した分類を保存"));
    expect((await db.records.get("formula"))!.learningGroup).toBe("memory");
    expect((await db.records.get("tf"))!.kind).toBe("question");
    expect((await db.records.get("tf"))!.choices).toEqual(["○", "×"]);
    expect(host.textContent).toContain("6件を分類・タグ付けしました");
  });
  it("browses original answers and choices without recording attempts or FSRS history", async () => {
    await fixture();
    await render(<Hub initialGroup="judgment" />);
    const face = [
      ...host.querySelectorAll<HTMLButtonElement>(".card-face"),
    ].find((e) => e.textContent?.includes("架空の記述は正しいか"))!;
    await click(face);
    expect(host.textContent).toContain("正解：○");
    expect(await db.records.where("kind").equals("attempt").count()).toBe(0);
    expect((await db.records.get("qa"))!.history).toHaveLength(0);
  });
  it("resumes an answered quiz from the unified screen after remount", async () => {
    await fixture();
    await render(<Hub key="first" initialGroup="judgment" />);
    await change(field("教材タグ"), "ひっかけ");
    await click(button("小テストを始める"));
    await click(button("×"));
    expect(tab("暗記").disabled).toBe(true);
    await click(button("演習一覧に戻る"));
    await render(<Hub key="second" />);
    await click(button("小テストの続きから再開"));
    expect(host.textContent).toContain("不正解");
    expect(tab("正誤").getAttribute("aria-selected")).toBe("true");
    expect(await db.records.where("kind").equals("attempt").count()).toBe(1);
  });
  it("locks card creation against double save and prevents closing while saving", async () => {
    await fixture();
    await render(
      <CardsView entities={await db.records.toArray()} onError={onError} />,
    );
    await click(button("カード作成"));
    await change(field("問題"), "架空の新規問題");
    await change(field("解答 ·"), "架空の新規解答");
    const real = storage.saveEntity;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    vi.spyOn(storage, "saveEntity").mockImplementationOnce(async (...args) => {
      await held;
      return real(...args);
    });
    const save = button("カードを保存");
    await act(async () => {
      save.click();
      save.click();
    });
    await flush();
    expect(save.disabled).toBe(true);
    expect(button("閉じる").disabled).toBe(true);
    expect(button("カード作成").disabled).toBe(true);
    await act(async () => {
      release();
      await held;
    });
    await flush();
    expect(
      await db.records.filter((e) => e.question === "架空の新規問題").count(),
    ).toBe(1);
  });
  it("locks question creation against double save", async () => {
    await render(<PracticeView entities={[]} onError={onError} />);
    await click(button("問題を登録"));
    await change(field("問題文"), "架空の新しい○×");
    const real = storage.saveEntity;
    let release!: () => void;
    const held = new Promise<void>((r) => {
      release = r;
    });
    vi.spyOn(storage, "saveEntity").mockImplementationOnce(async (...args) => {
      await held;
      return real(...args);
    });
    const save = button("問題を保存");
    await act(async () => {
      save.click();
      save.click();
    });
    await flush();
    expect(save.disabled).toBe(true);
    expect(button("閉じる").disabled).toBe(true);
    await act(async () => {
      release();
      await held;
    });
    await flush();
    expect(await db.records.where("kind").equals("question").count()).toBe(1);
  });
  it("places timer controls before settings and preserves pause/resume/cancel behavior", async () => {
    await fixture();
    await setPreferences({
      lastTimer: { targetId: "exam-A", subjectId: "sub-A", mode: "stopwatch" },
    });
    await render(<App />);
    await click(button("計測"));
    const controls = host.querySelector(".timer-controls")!,
      settings = host.querySelector(".timer-quick-panel fieldset")!;
    expect(
      controls.compareDocumentPosition(settings) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    await click(button("計測を開始"));
    await click(button("一時停止"));
    expect((await db.timers.get("active"))!.runningSince).toBeNull();
    await click(button("再開"));
    expect((await db.timers.get("active"))!.runningSince).not.toBeNull();
    vi.mocked(window.confirm).mockReturnValueOnce(false);
    await click(button("計測をキャンセル"));
    expect(await db.timers.get("active")).toBeDefined();
  });
});

describe("question tag editing", () => {
  it("keeps typed separators until blur and saves multiple custom tags", async () => {
    await render(<Hub initialGroup="judgment" />);
    await click(button("問題を登録"));
    await change(field("問題文"), "架空のタグ確認");
    const input = field("教材のタグ（");
    await act(async () => input.focus());
    await change(input, "独自,");
    expect(input.value).toBe("独自,");
    await change(input, "独自,補足");
    await act(async () => input.blur());
    await flush();
    await click(button("問題を保存"));
    const q = await db.records.where("kind").equals("question").first();
    expect(q!.tags).toEqual(
      expect.arrayContaining(["独自", "補足", "正誤", "○×"]),
    );
    expect(q!.learningGroup).toBe("judgment");
  });
});

describe("home entry category", () => {
  it("opens the category containing due cards rather than an empty memory tab", async () => {
    await saveEntity({
      kind: "card",
      question: "架空の通常確認",
      answer: "架空の答え",
    } as any);
    await render(<App />);
    await click(button("カードの復習 1枚"));
    expect(tab("正誤").getAttribute("aria-selected")).toBe("true");
    expect(shownQuestions()).toContain("架空の通常確認");
  });
});
