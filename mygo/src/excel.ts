import type ExcelJS from "exceljs";
import type {
  CachedQualityPerson,
  HazardExcelRow,
  SmokingPersonRow,
} from "./types";

type CellValue = ExcelJS.CellValue;

export function parseHazards(remark: string, hazard: string): string[] {
  let source = remark.trim() ? remark : hazard;
  source = source.replaceAll("加危害：", "").replaceAll("加危害:", "");
  const names = source
    .split(/[，,、;；]/)
    .map((item) => item.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const name of names) {
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(name);
  }
  return result;
}

export async function parseHazardWorkbook(bytes: Uint8Array): Promise<HazardExcelRow[]> {
  const { default: Excel } = await import("exceljs");
  const workbook = new Excel.Workbook();
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  await workbook.xlsx.load(buffer);

  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("Excel 中没有工作表。");

  const headerRow = sheet.getRow(1);
  const headers = new Map<string, number>();
  headerRow.eachCell((cell, column) => {
    const name = cellText(cell.value).trim();
    if (name) headers.set(name, column);
  });

  if (!headers.has("体检编号")) {
    throw new Error("Excel 缺少“体检编号”列。");
  }

  const value = (row: number, name: string): string => {
    const column = headers.get(name);
    if (!column) return "";
    return cellText(sheet.getRow(row).getCell(column).value).trim();
  };

  const rows: HazardExcelRow[] = [];
  for (let row = 2; row <= sheet.rowCount; row += 1) {
    const regCode = value(row, "体检编号");
    const name = value(row, "姓名");
    const packageName = value(row, "套餐");
    const monitoringType = value(row, "监护种类");
    const hazard = value(row, "职业危害");
    const remark = value(row, "备注");
    if (!regCode && !name && !packageName && !monitoringType && !hazard && !remark) {
      continue;
    }
    rows.push({
      体检编号: regCode,
      姓名: name,
      套餐: packageName,
      监护种类: monitoringType,
      职业危害: hazard,
      备注: remark,
      requiredHazards: parseHazards(remark, hazard),
    });
  }
  return rows;
}

function cellText(value: CellValue): string {
  if (value == null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (value instanceof Date) {
    return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())}`;
  }
  if (Array.isArray((value as { richText?: unknown[] }).richText)) {
    return (value as { richText: { text: string }[] }).richText
      .map((item) => item.text)
      .join("");
  }
  const object = value as unknown as Record<string, unknown>;
  if (typeof object.text === "string") return object.text;
  if (object.result != null) return cellText(object.result as CellValue);
  return String(value);
}

export function selectSmokingPeople(people: CachedQualityPerson[]): SmokingPersonRow[] {
  const rows: SmokingPersonRow[] = [];
  for (const person of people) {
    const smoking = person.detail?.data?.arcMainManage?.smokingDrinkingHistory;
    const setting = String(smoking?.xyqk ?? "").trim();
    if (!setting || setting === "0") continue;

    const summary = person.summary;
    const detail = person.detail?.data;
    const sex = Number(summary.sex ?? 0) || Number(detail?.sex ?? 0);
    const age =
      Number(summary.age ?? 0) > 0
        ? Number(summary.age)
        : Number(detail?.age ?? 0) > 0
          ? Number(detail?.age)
          : null;
    rows.push({
      date: person.checkDate,
      name: firstNonEmpty(summary.regName, detail?.regName),
      sex: firstNonEmpty(
        summary.sexName,
        detail?.sexName,
        sex === 1 ? "男" : sex === 2 ? "女" : "",
      ),
      age,
      dailyCigarettes: String(smoking?.mtxybs ?? ""),
      years: Number(smoking?.xyns ?? 0),
      organization: firstNonEmpty(
        summary.employerEnterpriseName,
        detail?.employerEnterpriseName,
        summary.customerName,
        detail?.customerName,
      ),
    });
  }
  return rows;
}

export async function buildSmokingWorkbook(rows: SmokingPersonRow[]): Promise<Uint8Array> {
  const { default: Excel } = await import("exceljs");
  const workbook = new Excel.Workbook();
  const sheet = workbook.addWorksheet("抽烟人员信息", {
    views: [{ state: "frozen", ySplit: 2 }],
  });

  const widths = [12, 16, 10, 9, 10, 10, 30, 18];
  sheet.columns = widths.map((width) => ({ width }));

  const headers = ["日期", "姓名", "性别", "年龄", "", "", "单位", "备注"];
  const subHeaders = ["", "", "", "", "支/天", "年限", "", ""];
  for (let column = 1; column <= 8; column += 1) {
    sheet.getCell(1, column).value = headers[column - 1];
    sheet.getCell(2, column).value = subHeaders[column - 1];
  }

  for (const range of ["A1:A2", "B1:B2", "C1:C2", "D1:D2", "E1:F1", "G1:G2", "H1:H2"]) {
    sheet.mergeCells(range);
  }

  for (let row = 1; row <= 2; row += 1) {
    const current = sheet.getRow(row);
    current.height = 25;
    current.eachCell((cell) => {
      cell.font = { name: "Microsoft YaHei UI", size: 11, bold: true };
      cell.alignment = { horizontal: "center", vertical: "middle" };
      cell.border = thinBorder();
    });
  }

  const totalRows = Math.max(rows.length, 15);
  for (let index = 0; index < totalRows; index += 1) {
    const rowNumber = index + 3;
    const current = sheet.getRow(rowNumber);
    current.height = 22;
    const data = rows[index];
    if (data) {
      const values = [
        data.date,
        data.name,
        data.sex,
        data.age,
        data.dailyCigarettes,
        data.years ? String(data.years) : "",
        data.organization,
        "",
      ];
      values.forEach((value, column) => {
        current.getCell(column + 1).value = value;
      });
    }
    for (let column = 1; column <= 8; column += 1) {
      const cell = current.getCell(column);
      cell.font = { name: "Microsoft YaHei UI", size: 11 };
      cell.alignment = {
        horizontal: column === 7 ? "left" : "center",
        vertical: "middle",
      };
      cell.border = thinBorder();
    }
  }

  const output = await workbook.xlsx.writeBuffer();
  return new Uint8Array(output as ArrayBuffer);
}

function thinBorder(): Partial<ExcelJS.Borders> {
  const side = { style: "thin" as const };
  return { top: side, left: side, bottom: side, right: side };
}

function firstNonEmpty(...values: unknown[]): string {
  for (const value of values) {
    const text = value == null ? "" : String(value).trim();
    if (text) return text;
  }
  return "";
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}
