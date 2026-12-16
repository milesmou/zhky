import test from "node:test";
import assert from "node:assert/strict";
import { importOutcome, watchImport } from "../src/flowImport.ts";

const record = { id: "new", fileName: "sample.json", importedBy: "operator", importLog: "导入成功" };
const args = [new Set(["old"]), record.fileName, record.importedBy];

test("only a new matching record can confirm success", () => {
  assert.equal(importOutcome([record], ...args), "成功");
  for (const patch of [
    { id: "old" }, { id: "" }, { fileName: "other.json" },
    { importLog: "上传成功" }, { importLog: "尚未导入成功" }, { importLog: "正在处理" },
  ]) {
    assert.equal(importOutcome([{ ...record, ...patch }], ...args), undefined);
  }
});

test("failure and ambiguity never produce success", () => {
  assert.equal(importOutcome([{ ...record, importLog: "导入失败：格式错误" }], ...args), "失败");
  assert.equal(importOutcome([record, { ...record, id: "another" }], ...args), "待确认");
  const other = { ...record, id: "other", importedBy: "other", importLog: "导入失败" };
  assert.equal(importOutcome([other, record], ...args), "成功");
  assert.equal(importOutcome([other, record], new Set(), record.fileName, ""), "待确认");
  assert.equal(importOutcome([other, record], new Set(), record.fileName, "unknown"), "待确认");
});

test("a unique new file stops polling even when the server displays a different operator", async () => {
  const fileName = "20261216_113032-示例（问诊）.json";
  const current = { ...record, fileName, importedBy: "外检人员" };
  const rows = [
    { ...record, fileName: "another.json" },
    { ...current, id: "import-2" },
    { ...current, id: "old", importLog: "导入失败" },
  ];
  let calls = 0;
  const read = async () => { calls++; return rows; };
  assert.equal(await watchImport(read, args[0], fileName, "account", new AbortController().signal, 1, 1000), "成功");
  assert.equal(calls, 1);
  assert.equal(importOutcome(rows, args[0], fileName, ""), "成功");
});

test("poll until the server finishes", async () => {
  let calls = 0;
  const read = async () => ++calls === 1 ? [{ ...record, importLog: "处理中" }] : [record];
  assert.equal(await watchImport(read, ...args, new AbortController().signal, 1, 1000), "成功");
  assert.equal(calls, 2);
});

test("stopping while a read is pending and timeout both leave the result unconfirmed", async () => {
  const controller = new AbortController();
  const pending = () => new Promise(() => {});
  const result = watchImport(pending, ...args, controller.signal);
  controller.abort();
  assert.equal(await result, "待确认");
  assert.equal(await watchImport(pending, ...args, new AbortController().signal, 1, 10), "待确认");
});
