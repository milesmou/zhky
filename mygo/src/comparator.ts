import type { PersonDataResponse } from "./types";

type Obj = Record<string, any>;

export const STATUS_CONSISTENT = "一致";
export const STATUS_DIFFERENT = "数据不一致";
export const STATUS_NOT_UPLOADED = "未上传";
export const STATUS_ARCHIVE_MISSING = "档案缺失";
export const STATUS_INQUIRY_UNFINISHED = "问诊未完成";
export const STATUS_FAILED = "查询失败";

export interface CompareResult {
  status: string;
  difference: string;
}

const text = (value: unknown): string => (value == null ? "" : String(value));
const normalize = (value: unknown): string => text(value).trim();
const show = (value: unknown): string => (normalize(value) ? normalize(value) : "空");

export function compareLocalCloud(
  local: { regManage?: Obj | null; arcMainManage?: Obj | null },
  cloud: PersonDataResponse | null,
): CompareResult {
  const differences: string[] = [];
  const regManage = local.regManage ?? {};
  const cloudData = cloud?.data;
  if (cloudData == null) {
    return { status: STATUS_NOT_UPLOADED, difference: "云端未找到该人员记录" };
  }

  const cloudArchive = cloudData.arcMainManage as Obj | null;
  if (cloudArchive == null) {
    return {
      status: STATUS_ARCHIVE_MISSING,
      difference: "云端存在人员记录，但档案主信息为空",
    };
  }

  compareRegistration(differences, regManage, cloudData);
  compareArchive(differences, local.arcMainManage ?? null, cloudArchive);

  const inquiryUnfinished = Number(cloudData.inquiryState ?? 0) === 0;
  if (inquiryUnfinished) differences.push("问诊状态：未完成");

  if (differences.length === 0) return { status: STATUS_CONSISTENT, difference: "—" };
  if (inquiryUnfinished && differences.length === 1) {
    return { status: STATUS_INQUIRY_UNFINISHED, difference: "云端问诊状态为未完成" };
  }
  return { status: STATUS_DIFFERENT, difference: differences.join("；") };
}

function compareRegistration(differences: string[], local: Obj, cloud: Obj): void {
  addText(differences, "姓名", local.regName, cloud.regName);
  addText(differences, "性别", sexText(local.sex), sexText(cloud.sex));
  addLongDate(differences, "出生日期", local.birthday, cloud.birthday);
  addText(differences, "身份证号", local.idNo, cloud.idNo);
  addText(differences, "手机号", local.mobile, cloud.mobile);
  addText(differences, "婚姻", marriageText(local.marriage), marriageText(cloud.marriage));
  addText(differences, "工作单位", local.customerName, cloud.customerName);
  addText(differences, "部门", local.customerDeptName, cloud.customerDeptName);
  addLongDate(differences, "登记日期", local.regDate, cloud.regDate);
  addInt(differences, "年龄", local.age, cloud.age);

  const localTypes = normalizeSet(
    (Array.isArray(local.regTypeList) ? local.regTypeList : []).map((item: Obj) => item?.peTypeName),
  );
  const cloudTypes = normalizeSet(splitNames(cloud.regTypeNames));
  addText(differences, "体检类型", localTypes, cloudTypes);

  const localHazards = normalizeHazardSet(
    (Array.isArray(local.regHazardList) ? local.regHazardList : []).map(
      (item: Obj) => item?.hazardName,
    ),
  );
  const cloudHazards = normalizeHazardSet(
    (Array.isArray(cloud.regHazardList) ? cloud.regHazardList : []).map(
      (item: Obj) => item?.hazardName,
    ),
  );
  addText(differences, "危害因素", localHazards, cloudHazards);
}

function compareArchive(differences: string[], local: Obj | null, cloud: Obj): void {
  if (local == null) return;

  const menstrual = local.menstrualHistory as Obj | null;
  if (menstrual != null) {
    const cloudMenstrual = cloud.menstrualHistory as Obj | null;
    if (cloudMenstrual == null) {
      differences.push("云端缺少月经史");
    } else {
      addInt(differences, "月经史 初潮年龄", menstrual.ccnl, cloudMenstrual.ccnl);
      addNullableInt(differences, "月经史 停经年龄", menstrual.tjnl, cloudMenstrual.tjnl);
      addText(differences, "月经史 经期", menstrual.jq, cloudMenstrual.jq);
      addText(differences, "月经史 月经周期", menstrual.yjzq, cloudMenstrual.yjzq);
      addLongDate(differences, "月经史 末次月经时间", menstrual.mcyjsj, cloudMenstrual.mcyjsj);
    }
  }

  const childbearing = local.childbearingHistory as Obj | null;
  if (childbearing != null) {
    const cloudChildbearing = cloud.childbearingHistory as Obj | null;
    if (cloudChildbearing == null) {
      differences.push("云端缺少生育史");
    } else {
      addNullableInt(
        differences,
        "生育史 子女数量",
        childbearing.quantityOfChildren,
        cloudChildbearing.quantityOfChildren,
      );
      addNullableInt(differences, "生育史 流产次数", childbearing.lccs, cloudChildbearing.lccs);
      addInt(differences, "生育史 怀孕次数", childbearing.hycs, cloudChildbearing.hycs);
      addInt(differences, "生育史 活产次数", childbearing.hccs, cloudChildbearing.hccs);
      addText(
        differences,
        "生育史 子女健康状况",
        childbearing.znjkzk,
        cloudChildbearing.znjkzk,
      );
    }
  }

  const life = local.lifeHistory as Obj | null;
  if (life != null) {
    const cloudLife = cloud.lifeHistory as Obj | null;
    if (cloudLife == null) {
      differences.push("云端缺少生活史");
    } else {
      addText(differences, "生活史 个人生活史", life.grshs, cloudLife.grshs);
      addText(differences, "生活史 家族史", life.jzs, cloudLife.jzs);
      addText(differences, "生活史 过敏史", life.gms, cloudLife.gms);
      addText(differences, "生活史 传染病史", life.crbs, cloudLife.crbs);
      addText(differences, "生活史 手术史", life.sss, cloudLife.sss);
      addText(differences, "生活史 输血史", life.sxs, cloudLife.sxs);
    }
  }

  const marriage = local.marriageHistory as Obj | null;
  if (marriage != null) {
    const cloudMarriage = cloud.marriageHistory as Obj | null;
    if (cloudMarriage == null) {
      differences.push("云端缺少婚姻史");
    } else {
      addLongDate(differences, "婚姻史 结婚时间", marriage.whenMarried, cloudMarriage.whenMarried);
      addText(differences, "婚姻史 配偶健康状况", marriage.pozyjkzk, cloudMarriage.pozyjkzk);
      addText(
        differences,
        "婚姻史 配偶接触放射情况",
        marriage.pojcfsxqk,
        cloudMarriage.pojcfsxqk,
      );
    }
  }

  const smoking = local.smokingDrinkingHistory as Obj | null;
  if (smoking != null) {
    const cloudSmoking = cloud.smokingDrinkingHistory as Obj | null;
    if (cloudSmoking == null) {
      differences.push("云端缺少烟酒史");
    } else {
      addText(differences, "烟酒史 吸烟情况", smoking.xyqk, cloudSmoking.xyqk);
      addText(differences, "烟酒史 每天吸烟支数", smoking.mtxybs, cloudSmoking.mtxybs);
      addInt(differences, "烟酒史 吸烟年限", smoking.xyns, cloudSmoking.xyns);
      addText(differences, "烟酒史 饮酒情况", smoking.yjqk, cloudSmoking.yjqk);
      addText(differences, "烟酒史 每天饮酒量", smoking.mtyjl, cloudSmoking.mtyjl);
      addInt(differences, "烟酒史 饮酒年限", smoking.yjns, cloudSmoking.yjns);
    }
  }

  compareList(
    differences,
    "职业史",
    local.workHistoryList,
    cloud.workHistoryList,
    (target, left, right, index) => {
      addText(target, `职业史第${index}条 单位`, left.employer, right.employer);
      addText(target, `职业史第${index}条 工种`, left.workType, right.workType);
      addText(target, `职业史第${index}条 危害因素`, left.hazardName, right.hazardName);
      addText(target, `职业史第${index}条 防护措施`, left.fhcs, right.fhcs);
    },
  );

  compareList(
    differences,
    "既往病史",
    local.diseaseHistoryList,
    cloud.diseaseHistoryList,
    (target, left, right, index) => {
      addText(target, `既往病史第${index}条 疾病类型`, left.diseaseType, right.diseaseType);
      addText(target, `既往病史第${index}条 疾病名称`, left.diseaseName, right.diseaseName);
      addText(target, `既往病史第${index}条 确诊机构`, left.diagnoseOrg, right.diagnoseOrg);
      addText(target, `既往病史第${index}条 确诊时间`, left.whenDiagnose, right.whenDiagnose);
      addText(target, `既往病史第${index}条 其他信息`, left.otherInfo, right.otherInfo);
    },
  );

  compareList(
    differences,
    "放射职业史",
    local.rayWorkHistoryList,
    cloud.rayWorkHistoryList,
    (target, left, right, index) => {
      addText(target, `放射职业史第${index}条 单位`, left.employer, right.employer);
      addText(target, `放射职业史第${index}条 工种`, left.workType, right.workType);
      addText(target, `放射职业史第${index}条 放射线类型`, left.fsxlx, right.fsxlx);
      addInt(target, `放射职业史第${index}条 每日工作时数`, left.mrgzss, right.mrgzss);
      addText(target, `放射职业史第${index}条 过量照射史`, left.glzss, right.glzss);
      addNullableInt(target, `放射职业史第${index}条 佩戴剂量计`, left.pdgrjl, right.pdgrjl);
    },
  );

  compareList(
    differences,
    "照射种类",
    local.ocpRadiationList,
    cloud.ocpRadiationList,
    (target, left, right, index) => {
      addText(target, `照射种类第${index}条 代码`, left.code, right.code);
      addInt(target, `照射种类第${index}条 辐射源`, left.radiationSource, right.radiationSource);
    },
  );

  const localHasSignature = normalize(local.signatureFileId) !== "";
  const cloudHasSignature = normalize(cloud.signatureFileId) !== "";
  if (localHasSignature !== cloudHasSignature) {
    differences.push(
      `签名文件（本地:${localHasSignature ? "有" : "无"} 云端:${cloudHasSignature ? "有" : "无"}）`,
    );
  }
}

function compareList(
  differences: string[],
  label: string,
  localValue: unknown,
  cloudValue: unknown,
  compareItem: (target: string[], left: Obj, right: Obj, index: number) => void,
): void {
  const local = Array.isArray(localValue) ? localValue : [];
  const cloud = Array.isArray(cloudValue) ? cloudValue : [];
  if (local.length !== cloud.length) {
    differences.push(`${label}数量（本地:${local.length} 云端:${cloud.length}）`);
    return;
  }
  for (let index = 0; index < local.length; index += 1) {
    const left = local[index] as Obj | null;
    const right = cloud[index] as Obj | null;
    if (left == null || right == null) continue;
    compareItem(differences, left, right, index + 1);
  }
}

function addText(differences: string[], label: string, local: unknown, cloud: unknown): void {
  if (normalize(local) === normalize(cloud)) return;
  differences.push(`${label}（本地:${show(local)} 云端:${show(cloud)}）`);
}

function addInt(differences: string[], label: string, local: unknown, cloud: unknown): void {
  const left = Number(local ?? 0);
  const right = Number(cloud ?? 0);
  if (left === right) return;
  differences.push(`${label}（本地:${left} 云端:${right}）`);
}

function addNullableInt(
  differences: string[],
  label: string,
  local: unknown,
  cloud: unknown,
): void {
  const left = Number(local ?? 0);
  const right = Number(cloud ?? 0);
  if (left === right) return;
  differences.push(`${label}（本地:${left} 云端:${right}）`);
}

function addLongDate(differences: string[], label: string, local: unknown, cloud: unknown): void {
  const left = Number(local ?? 0);
  const right = Number(cloud ?? 0);
  if (left === right) return;
  differences.push(`${label}（本地:${dateText(left)} 云端:${dateText(right)}）`);
}

function sexText(sex: unknown): string {
  const value = Number(sex ?? 0);
  if (value === 1) return "男";
  if (value === 2) return "女";
  return String(value);
}

function marriageText(marriage: unknown): string {
  const value = Number(marriage ?? 0);
  switch (value) {
    case 0:
      return "未婚";
    case 1:
      return "已婚";
    case 2:
      return "离异";
    case 3:
      return "丧偶";
    default:
      return String(value);
  }
}

function dateText(unixMilliseconds: number): string {
  if (!Number.isFinite(unixMilliseconds) || unixMilliseconds <= 0) return "空";
  const date = new Date(unixMilliseconds);
  if (Number.isNaN(date.getTime())) return String(unixMilliseconds);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

function splitNames(value: unknown): string[] {
  const source = text(value);
  if (!source.trim()) return [];
  return source
    .split(/[,，、;；]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeSet(values: unknown[]): string {
  const names: string[] = [];
  for (const value of values) {
    if (isBlank(value)) continue;
    names.push(text(value).trim());
  }
  const unique = new Map<string, string>();
  for (const name of names) {
    if (!unique.has(name.toLowerCase())) unique.set(name.toLowerCase(), name);
  }
  return Array.from(unique.values()).sort().join("、");
}

function normalizeHazardSet(values: unknown[]): string {
  const names: string[] = [];
  for (const value of values) {
    if (isBlank(value)) continue;
    names.push(...splitNames(value));
  }
  return normalizeSet(names);
}

function isBlank(value: unknown): boolean {
  return text(value).trim() === "";
}
