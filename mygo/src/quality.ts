import type { PersonDataResponse, PersonSummary, ValidationIssue } from "./types";

type Obj = Record<string, any>;

export interface CheckPersonResult {
  issues: ValidationIssue[];
  idNo: string;
  archive: Obj | null;
}

const text = (value: unknown): string => (value == null ? "" : String(value));
const isBlank = (value: unknown): boolean => text(value).trim().length === 0;
const list = (value: unknown): Obj[] =>
  Array.isArray(value) ? value.filter((item): item is Obj => item != null) : [];

function parseIntStrict(value: unknown): number | null {
  const source = text(value).trim();
  return /^[+-]?\d+$/.test(source) ? Number.parseInt(source, 10) : null;
}

function wholeMonthDifference(firstTimestamp: number, secondTimestamp: number): number {
  let first = new Date(firstTimestamp);
  let second = new Date(secondTimestamp);
  if (first > second) [first, second] = [second, first];

  let months =
    (second.getUTCFullYear() - first.getUTCFullYear()) * 12 +
    second.getUTCMonth() -
    first.getUTCMonth();
  if (second.getUTCDate() < first.getUTCDate()) months -= 1;
  return Math.max(0, months);
}

export function classifyIssue(message: string): string {
  if (message.includes("月经")) return "月经史";
  if (["子女", "怀孕", "活产", "流产"].some((word) => message.includes(word))) return "生育史";
  if (["吸烟", "饮酒", "烟酒"].some((word) => message.includes(word))) return "烟酒史";
  if (["放射", "照射", "剂量计"].some((word) => message.includes(word))) return "放射职业史";
  if (["职业史", "工龄", "防护措施"].some((word) => message.includes(word))) return "职业史";
  if (["病史", "确诊"].some((word) => message.includes(word))) return "既往病史";
  if (["配偶", "婚"].some((word) => message.includes(word))) return "婚姻史";
  return "档案信息";
}

function normalizeArchive(archive: Obj): void {
  archive.ocpRadiationList = list(archive.ocpRadiationList);
  archive.workHistoryList = list(archive.workHistoryList);
  archive.diseaseHistoryList = list(archive.diseaseHistoryList);
  archive.rayWorkHistoryList = list(archive.rayWorkHistoryList);
  if (archive.lifeHistory == null) archive.lifeHistory = {};
}

export function checkPerson(
  detail: PersonDataResponse | null,
  summary: PersonSummary,
  day: string,
  signatureStatus: string,
): CheckPersonResult {
  const issues: ValidationIssue[] = [];
  const data = detail?.data;
  const regCode = text(summary.regCode);
  const personName = text(summary.regName);

  const report = (examType: string, description: string, signatureFileMissing?: true): void => {
    issues.push({
      regCode,
      name: personName,
      examType,
      category: classifyIssue(description),
      description,
      checkDate: day,
      signatureFileMissing,
    });
  };

  if (data == null) {
    report("档案信息", "档案主信息为空");
    return { issues, idNo: "", archive: null };
  }

  const archive = data.arcMainManage as Obj | null;
  if (archive == null) {
    report("档案信息", "档案主信息为空");
    return { issues, idNo: text(data.idNo), archive: null };
  }

  normalizeArchive(archive);
  const regTypeName = text(data.regTypeNames);

  if (signatureStatus === "missing_file") {
    report(regTypeName, "人员签名文件在云端不存在", true);
  } else if (signatureStatus === "missing") {
    report(regTypeName, "人员签名为空");
  } else if (signatureStatus === "failed") {
    report(regTypeName, "人员签名文件核验失败，请重试");
  }

  const add = (description: string): void => report(regTypeName, description);
  let idNo = "";
  try {
    idNo = text(data.idNo).trim();
    if (!idNo) {
      report("档案信息", "身份证号为空");
    }

    const sex = Number(data.sex ?? 0);
    const menstrual = archive.menstrualHistory as Obj | null;
    if (sex === 2 && menstrual != null) {
      const ccnl = Number(menstrual.ccnl ?? 0);
      if (ccnl < 8 || ccnl > 20) add(`初潮年龄不合理 ${ccnl}`);

      if (menstrual.tjnl == null) {
        const period = parseIntStrict(menstrual.jq);
        if (period != null) {
          if (period < 1 || period > 10) add(`经期不合理 ${period}`);
        } else {
          add(`经期填写不正确 ${text(menstrual.jq)}`);
        }

        const cycleText = text(menstrual.yjzq);
        const cycle = parseIntStrict(menstrual.yjzq);
        if (cycle != null) {
          if (cycle < 10 || cycle > 180) add(`月经周期不合理 ${menstrual.yjzq}`);
        } else if (menstrual.yjzq != null && cycleText.includes("-")) {
          const parts = cycleText.split("-");
          const min = parts.length === 2 ? parseIntStrict(parts[0]) : null;
          const max = parts.length === 2 ? parseIntStrict(parts[1]) : null;
          if (min != null && max != null) {
            if (min > max || min < 10 || max > 180) {
              add(`月经周期不合理 ${text(menstrual.yjzq)}`);
            }
          } else {
            add(`月经周期填写不正确 ${text(menstrual.yjzq)}`);
          }
        } else {
          add(`月经周期填写不正确 ${text(menstrual.yjzq)}`);
        }
      }
    }

    const birthHistory = archive.childbearingHistory as Obj | null;
    const childCount = birthHistory?.quantityOfChildren;
    if (childCount != null) {
      const count = parseIntStrict(childCount);
      if (count == null || count < 0 || count >= 5) {
        add(`子女数量不合理，应为 0 至 4 的整数，当前值为${text(childCount).trim() || "空白"}`);
      }
    }

    if (regTypeName === "健康体检" && Number(data.marriage ?? 0) === 1) {
      if (birthHistory == null || birthHistory.quantityOfChildren == null) {
        add("已婚必须填子女数量");
      }

      const children = Number(birthHistory?.quantityOfChildren ?? 0);
      if (sex === 2 && children > 0) {
        const pregnant = birthHistory?.hycs;
        const liveBirths = birthHistory?.hccs;
        if (pregnant == null) add("已婚必须填怀孕次数");
        if (liveBirths == null) add("已婚必须填活产次数");
        if (Number(pregnant ?? 0) > 0 && Number(pregnant) - children > 0) {
          if (birthHistory?.lccs == null) add("已婚必须填流产次数");
        }
      }
    }

    if (regTypeName === "职业体检") {
      if (Number(data.marriage ?? 0) === 1) {
        if (birthHistory == null || birthHistory.quantityOfChildren == null) {
          add("已婚必须填子女数量");
        }
      }
      if (
        Number(data.hazardYears ?? 0) !== Number(data.workYears ?? 0) ||
        Number(data.hazardMonths ?? 0) !== Number(data.workMonths ?? 0)
      ) {
        add("工龄和接害工龄不一致");
      }
    }

    if (regTypeName === "放射体检") {
      const radiations = list(archive.ocpRadiationList);
      if (radiations.length > 0) {
        for (const radiation of radiations) {
          if (isBlank(radiation.code)) add("照射种类代码为空");
        }
      } else {
        add("照射种类为空");
      }

      const childbearing = archive.childbearingHistory as Obj | null;
      if (Number(data.marriage ?? 0) === 1 && childbearing != null) {
        if (childbearing.quantityOfChildren == null) {
          add("子女数量为空");
        } else if (Number(childbearing.quantityOfChildren) > 0) {
          if (isBlank(childbearing.znjkzk)) add("子女健康状况为空");
        }
      }

      const marriage = archive.marriageHistory as Obj | null;
      if (marriage != null && Number(marriage.whenMarried ?? 0) > 0) {
        if (isBlank(marriage.pozyjkzk)) add("配偶健康状况为空");
        if (isBlank(marriage.pojcfsxqk)) add("配偶接触放射信息情况为空");
      }
    }

    for (const ray of list(archive.rayWorkHistoryList)) {
      if (isBlank(ray.fsxlx)) add("放射线类型为空");
      const dailyHours = Number(ray.mrgzss ?? 0);
      if (dailyHours === 0 || dailyHours > 12) add(`放射每日工作时数不合理 ${dailyHours}`);
      if (isBlank(ray.glzss)) add("过量照射史为空");
      if (ray.pdgrjl == null) add("是否佩戴剂量计为空");
    }

    for (const disease of list(archive.diseaseHistoryList)) {
      const diagnoseTimeText = text(disease.whenDiagnose);
      if (isBlank(diagnoseTimeText)) {
        add("既往病史确诊时间为空");
      } else if (diagnoseTimeText !== "不详") {
        let diagnoseTime = diagnoseTimeText.trim();
        if (diagnoseTime.endsWith("年")) diagnoseTime = diagnoseTime.slice(0, -1);
        const year = parseIntStrict(diagnoseTime);
        if (year != null) {
          if (year > new Date().getFullYear()) add(`既往病史确诊年份超过当前年份 ${year}`);
        } else {
          add(`既往病史确诊时间格式不正确 ${diagnoseTimeText}`);
        }
      }
    }

    const smoking = archive.smokingDrinkingHistory as Obj | null;
    if (smoking == null) {
      add("无烟酒史");
    } else {
      if (smoking.xyqk == null) {
        add("吸烟情况未填写 请修改后重新保存");
      } else if (text(smoking.xyqk) !== "0") {
        const dailyCigarettes = parseIntStrict(smoking.mtxybs);
        if (dailyCigarettes != null) {
          if (dailyCigarettes < 1 || dailyCigarettes > 50) {
            add(`每天吸烟数量不合理 ${dailyCigarettes}`);
          }
        } else {
          add(`每天吸烟数量不正确 ${text(smoking.mtxybs)}`);
        }

        const years = Number(smoking.xyns ?? 0);
        if (years < 1 || years > 80) add(`吸烟年限不合理 ${years}`);
      }

      if (smoking.yjqk == null) {
        add("饮酒情况未填写 请修改后重新保存");
      } else if (text(smoking.yjqk) !== "0") {
        const dailyAlcohol = parseIntStrict(smoking.mtyjl);
        if (dailyAlcohol != null) {
          if (dailyAlcohol < 1 || dailyAlcohol > 500) {
            add(`每天饮酒量不合理 ${dailyAlcohol}`);
          }
        } else {
          add(`每天饮酒量不正确 ${text(smoking.mtyjl)}`);
        }

        const years = Number(smoking.yjns ?? 0);
        if (years < 1 || years > 80) add(`饮酒年限不合理 ${years}`);
      }
    }

    const totalWorkMonths = Number(data.workYears ?? 0) * 12 + Number(data.workMonths ?? 0);
    let detailWorkMonths = 0;
    const seenEmployers = new Set<string>();

    for (const work of list(archive.workHistoryList)) {
      if (work.whenRetire == null) work.whenRetire = Number(archive.whenInq ?? 0);
      if (Number(work.whenRetire) < Number(work.whenWork ?? 0)) {
        add("职业史入职离职时间不正确");
      }
      detailWorkMonths += wholeMonthDifference(
        Number(work.whenWork ?? 0),
        Number(work.whenRetire ?? 0),
      );
      if (isBlank(work.fhcs)) add("防护措施为空");
      if (!isBlank(work.employer)) seenEmployers.add(text(work.employer));
    }

    for (const ray of list(archive.rayWorkHistoryList)) {
      const employer = text(ray.employer);
      if (!isBlank(employer) && seenEmployers.has(employer)) continue;

      if (ray.whenRetire == null) ray.whenRetire = Number(archive.whenInq ?? 0);
      if (Number(ray.whenRetire) < Number(ray.whenWork ?? 0)) {
        add("放射职业史入职离职时间不正确");
      }
      detailWorkMonths += wholeMonthDifference(
        Number(ray.whenWork ?? 0),
        Number(ray.whenRetire ?? 0),
      );
      if (!isBlank(employer)) seenEmployers.add(employer);
    }

    if (Math.abs(totalWorkMonths - detailWorkMonths) > 2) {
      add("工龄计算不正确");
    }
  } catch {
    report("档案信息", "数据结构异常，已跳过该人员");
  }

  return { issues, idNo, archive };
}

function normalizedEqual(first: unknown, second: unknown): boolean {
  return (
    first === second ||
    ((first == null || typeof first === "string") &&
      (second == null || typeof second === "string") &&
      isBlank(first) &&
      isBlank(second))
  );
}

function propertiesEqual(items: unknown[], names: string[]): boolean {
  if (items.length <= 1 || names.length === 0) return true;
  for (const name of names) {
    const baseline = (items[0] as Obj | null)?.[name];
    for (let index = 1; index < items.length; index += 1) {
      if (!normalizedEqual(baseline, (items[index] as Obj | null)?.[name])) return false;
    }
  }
  return true;
}

function nestedListsEqual(lists: Obj[][], names: string[]): boolean {
  if (lists.length <= 1) return true;
  const length = lists[0].length;
  if (lists.some((item) => item.length !== length)) return false;
  for (let index = 0; index < length; index += 1) {
    if (!propertiesEqual(lists.map((item) => item[index]), names)) return false;
  }
  return true;
}

export function checkMultiReports(
  groups: Map<string, PersonDataResponse[]>,
  day: string,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  for (const people of groups.values()) {
    if (people.length <= 1) continue;

    const regCodes: string[] = [];
    const menstrualHistories: (Obj | null)[] = [];
    const childbearingHistories: (Obj | null)[] = [];
    const smokingHistories: (Obj | null)[] = [];
    const lifeHistories: Obj[] = [];
    const diseaseHistories: Obj[][] = [];

    for (const person of people) {
      const data = person.data;
      if (data == null) continue;
      const archive = data.arcMainManage as Obj | null;
      if (archive == null) continue;
      normalizeArchive(archive);
      regCodes.push(text(data.regCode));
      if (Number(data.sex ?? 0) === 2) {
        menstrualHistories.push((archive.menstrualHistory as Obj | null) ?? null);
      }
      childbearingHistories.push((archive.childbearingHistory as Obj | null) ?? null);
      smokingHistories.push((archive.smokingDrinkingHistory as Obj | null) ?? null);
      const life = (archive.lifeHistory as Obj | null) ?? {};
      if (isBlank(life.jzs)) life.jzs = "无";
      if (isBlank(life.gms)) life.gms = "无";
      lifeHistories.push(life);
      diseaseHistories.push(list(archive.diseaseHistoryList));
    }

    if (people.length <= 1 || regCodes.length <= 1) continue;
    const first = people[0].data;
    if (first == null) continue;

    const report = (description: string): void => {
      issues.push({
        regCode: text(first.regCode),
        name: text(first.regName),
        examType: "多报告",
        category: "多报告一致性",
        description,
        checkDate: day,
      });
    };

    if (
      !propertiesEqual(menstrualHistories, ["ccnl", "tjnl", "jq", "yjzq", "mcyjsj"])
    ) {
      report(`月经史不一致：${regCodes.join(",")}`);
    }
    if (!propertiesEqual(childbearingHistories, ["quantityOfChildren", "lccs"])) {
      report(`生育史不一致：${regCodes.join(",")}`);
    }
    if (
      !propertiesEqual(smokingHistories, ["xyqk", "mtxybs", "xyns", "yjqk", "mtyjl", "yjns"])
    ) {
      report(`烟酒史不一致：${regCodes.join(",")}`);
    }
    if (!propertiesEqual(lifeHistories, ["jzs", "gms"])) {
      report(`家族史或过敏史不一致：${regCodes.join(",")}`);
    }
    if (
      !nestedListsEqual(diseaseHistories, [
        "diseaseType",
        "diseaseName",
        "diagnoseOrg",
        "whenDiagnose",
        "isRecovery",
        "otherInfo",
      ])
    ) {
      report(`既往病史不一致：${regCodes.join(",")}`);
    }
  }
  return issues;
}

const HEADERS = ["体检编号", "姓名", "体检类型", "异常项目", "问题描述"];

export function formatQualityReport(issues: ValidationIssue[]): string {
  const rows = [
    HEADERS,
    ...issues.map((issue) => [
      issue.regCode,
      issue.name,
      issue.examType,
      issue.category,
      issue.description,
    ]),
  ].map((row) => row.map((value) => text(value).replace(/\t/g, " ").replace(/\r|\n/g, " ")));

  const widths = new Array(HEADERS.length - 1).fill(0);
  for (const row of rows) {
    for (let column = 0; column < widths.length; column += 1) {
      widths[column] = Math.max(widths[column], displayWidth(row[column] ?? ""));
    }
  }

  let output = "";
  for (const row of rows) {
    for (let column = 0; column < row.length; column += 1) {
      const value = row[column] ?? "";
      output += value;
      if (column < widths.length) {
        output += " ".repeat(Math.max(0, widths[column] - displayWidth(value) + 2));
      }
    }
    output += "\r\n";
  }
  return output;
}

function displayWidth(value: string): number {
  let width = 0;
  for (const character of value) {
    if (/[\p{Mn}\p{Me}\p{Cf}]/u.test(character)) continue;
    const code = character.codePointAt(0) ?? 0;
    const isWide =
      (code >= 0x1100 && code <= 0x115f) ||
      code === 0x2329 ||
      code === 0x232a ||
      (code >= 0x2e80 && code <= 0xa4cf && code !== 0x303f) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe10 && code <= 0xfe19) ||
      (code >= 0xfe30 && code <= 0xfe6f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x3fffd);
    width += isWide ? 2 : 1;
  }
  return width;
}
