import { intToRoman } from '../core/ast/roman';
import { XmlElement, findChild, findChildren, parseXml } from './xmlDom';

export interface DocxStyleNumberingInfo {
  basedOn?: string;
  numId?: string;
  ilvl?: number;
}

export interface ResolvedListPrefix {
  label: string;
  suff: 'tab' | 'space' | 'nothing';
}

export interface DocxNumberingResolver {
  nextPrefix(
    directNumId: string | undefined,
    directIlvl: number | undefined,
    styleId: string | undefined
  ): ResolvedListPrefix | null;
}

interface NumberingLevelDef {
  ilvl: number;
  start: number;
  numFmt: string;
  lvlText: string;
  suff: 'tab' | 'space' | 'nothing';
  lvlRestart?: number;
  isLgl: boolean;
  pStyle?: string;
  caps: boolean;
}

interface AbstractNumDef {
  abstractNumId: string;
  numStyleLink?: string;
  levels: Map<number, NumberingLevelDef>;
}

interface LevelOverrideDef {
  startOverride?: number;
  lvl?: NumberingLevelDef;
}

interface NumDef {
  numId: string;
  abstractNumId?: string;
  levelOverrides: Map<number, LevelOverrideDef>;
}

function getWAttr(el: XmlElement | undefined, name: string): string | undefined {
  if (!el) return undefined;
  return el.attrs[`w:${name}`] ?? el.attrs[name];
}

function parseBoolFlag(el: XmlElement | undefined): boolean {
  if (!el) return false;
  const val = getWAttr(el, 'val')?.trim().toLowerCase();
  if (!val) return true;
  return val !== '0' && val !== 'false' && val !== 'off';
}

function formatOoxmlLetter(n: number, upper: boolean): string {
  if (n <= 0) return '';
  const zeroBased = n - 1;
  const letterIdx = zeroBased % 26;
  const repeatCount = Math.floor(zeroBased / 26) + 1;
  const baseCode = upper ? 65 : 97;
  const ch = String.fromCharCode(baseCode + letterIdx);
  return ch.repeat(repeatCount);
}

function formatNumberingValue(value: number, numFmt: string): string {
  switch (numFmt) {
    case 'none':
      return '';
    case 'decimal':
      return String(value);
    case 'decimalZero':
      return value >= 0 && value < 10 ? `0${value}` : String(value);
    case 'lowerLetter':
      return formatOoxmlLetter(value, false);
    case 'upperLetter':
      return formatOoxmlLetter(value, true);
    case 'lowerRoman':
      return value > 0 ? intToRoman(value).toLowerCase() : String(value);
    case 'upperRoman':
      return value > 0 ? intToRoman(value) : String(value);
    case 'ordinal':
      return `${value}º`;
    default:
      return String(value);
  }
}

function parseLevelElement(lvlEl: XmlElement): NumberingLevelDef | null {
  const ilvlRaw = getWAttr(lvlEl, 'ilvl');
  const ilvl = ilvlRaw !== undefined ? parseInt(ilvlRaw, 10) : NaN;
  if (Number.isNaN(ilvl)) return null;

  const startRaw = getWAttr(findChild(lvlEl, 'start'), 'val');
  const startParsed = startRaw !== undefined ? parseInt(startRaw, 10) : NaN;
  const start = Number.isNaN(startParsed) ? 1 : startParsed;

  const numFmt = getWAttr(findChild(lvlEl, 'numFmt'), 'val') ?? 'decimal';
  const lvlText = getWAttr(findChild(lvlEl, 'lvlText'), 'val') ?? '';

  const suffRaw = getWAttr(findChild(lvlEl, 'suff'), 'val');
  const suff: 'tab' | 'space' | 'nothing' =
    suffRaw === 'space' || suffRaw === 'nothing' ? suffRaw : 'tab';

  const restartRaw = getWAttr(findChild(lvlEl, 'lvlRestart'), 'val');
  const restartParsed = restartRaw !== undefined ? parseInt(restartRaw, 10) : NaN;
  const lvlRestart = Number.isNaN(restartParsed) ? undefined : restartParsed;

  const isLgl = parseBoolFlag(findChild(lvlEl, 'isLgl'));
  const pStyle = getWAttr(findChild(lvlEl, 'pStyle'), 'val');

  const rPrEl = findChild(lvlEl, 'rPr');
  const caps = rPrEl ? parseBoolFlag(findChild(rPrEl, 'caps')) : false;

  return {
    ilvl,
    start,
    numFmt,
    lvlText,
    suff,
    lvlRestart,
    isLgl,
    pStyle,
    caps,
  };
}

/**
 * Constrói um resolvedor sequencial e determinístico de listas automáticas do Word
 * (`word/numbering.xml`), suportando múltiplos `numId`, `lvlOverride`/`startOverride`,
 * `lvlRestart`, `isLgl`, `numStyleLink` e herança de `<w:numPr>` via `word/styles.xml`.
 */
export function createDocxNumberingResolver(
  numberingXml?: string,
  styles?: ReadonlyMap<string, DocxStyleNumberingInfo>
): DocxNumberingResolver | null {
  if (!numberingXml) return null;

  const root = parseXml(numberingXml);
  if (!root) return null;

  const abstractNums = new Map<string, AbstractNumDef>();
  for (const absEl of findChildren(root, 'abstractNum')) {
    const abstractNumId = getWAttr(absEl, 'abstractNumId');
    if (!abstractNumId) continue;
    const numStyleLink = getWAttr(findChild(absEl, 'numStyleLink'), 'val');
    const levels = new Map<number, NumberingLevelDef>();
    for (const lvlEl of findChildren(absEl, 'lvl')) {
      const parsed = parseLevelElement(lvlEl);
      if (parsed) {
        levels.set(parsed.ilvl, parsed);
      }
    }
    abstractNums.set(abstractNumId, { abstractNumId, numStyleLink, levels });
  }

  const nums = new Map<string, NumDef>();
  for (const numEl of findChildren(root, 'num')) {
    const numId = getWAttr(numEl, 'numId');
    if (!numId) continue;
    const abstractNumId = getWAttr(findChild(numEl, 'abstractNumId'), 'val');
    const levelOverrides = new Map<number, LevelOverrideDef>();
    for (const ovEl of findChildren(numEl, 'lvlOverride')) {
      const ilvlRaw = getWAttr(ovEl, 'ilvl');
      const ilvl = ilvlRaw !== undefined ? parseInt(ilvlRaw, 10) : NaN;
      if (Number.isNaN(ilvl)) continue;

      const startOvRaw = getWAttr(findChild(ovEl, 'startOverride'), 'val');
      const startOvParsed = startOvRaw !== undefined ? parseInt(startOvRaw, 10) : NaN;
      const startOverride = Number.isNaN(startOvParsed) ? undefined : startOvParsed;

      const lvlEl = findChild(ovEl, 'lvl');
      const lvl = lvlEl ? parseLevelElement(lvlEl) ?? undefined : undefined;
      levelOverrides.set(ilvl, { startOverride, lvl });
    }
    nums.set(numId, { numId, abstractNumId, levelOverrides });
  }

  const effectiveLevelsCache = new Map<string, Map<number, NumberingLevelDef> | null>();

  const resolveEffectiveLevels = (
    numId: string,
    visitedNumIds = new Set<string>()
  ): Map<number, NumberingLevelDef> | null => {
    if (effectiveLevelsCache.has(numId)) {
      return effectiveLevelsCache.get(numId) ?? null;
    }
    if (visitedNumIds.has(numId)) return null;

    const numDef = nums.get(numId);
    if (!numDef || !numDef.abstractNumId) {
      effectiveLevelsCache.set(numId, null);
      return null;
    }

    const absDef = abstractNums.get(numDef.abstractNumId);
    if (!absDef) {
      effectiveLevelsCache.set(numId, null);
      return null;
    }

    const effective = new Map<number, NumberingLevelDef>();
    if (absDef.levels.size > 0) {
      for (const [ilvl, lvl] of absDef.levels) {
        effective.set(ilvl, { ...lvl });
      }
    } else if (absDef.numStyleLink && styles) {
      const linkedNumId = styles.get(absDef.numStyleLink)?.numId;
      if (linkedNumId) {
        const nextVisited = new Set(visitedNumIds);
        nextVisited.add(numId);
        const linkedLevels = resolveEffectiveLevels(linkedNumId, nextVisited);
        if (linkedLevels) {
          for (const [ilvl, lvl] of linkedLevels) {
            effective.set(ilvl, { ...lvl });
          }
        }
      }
    }

    for (const [ilvl, ov] of numDef.levelOverrides) {
      if (ov.lvl) {
        effective.set(ilvl, { ...ov.lvl });
      }
      if (ov.startOverride !== undefined) {
        const current = effective.get(ilvl);
        if (current) {
          effective.set(ilvl, { ...current, start: ov.startOverride });
        }
      }
    }

    effectiveLevelsCache.set(numId, effective);
    return effective;
  };

  const styleToNumPr = new Map<string, { numId: string; ilvl: number }>();
  for (const numId of nums.keys()) {
    const levels = resolveEffectiveLevels(numId);
    if (!levels) continue;
    for (const [ilvl, lvlDef] of levels) {
      if (lvlDef.pStyle && !styleToNumPr.has(lvlDef.pStyle)) {
        styleToNumPr.set(lvlDef.pStyle, { numId, ilvl });
      }
    }
  }

  const resolveStyleNumRef = (
    styleId: string | undefined
  ): { numId?: string; ilvl?: number } | null => {
    if (!styleId) return null;

    const visited = new Set<string>();
    let currentId: string | undefined = styleId;
    let resolvedIlvl: number | undefined;

    while (currentId && !visited.has(currentId)) {
      visited.add(currentId);
      const info: DocxStyleNumberingInfo | undefined = styles?.get(currentId);
      if (resolvedIlvl === undefined && info?.ilvl !== undefined) {
        resolvedIlvl = info.ilvl;
      }

      if (info?.numId === '0') {
        return { numId: '0', ilvl: resolvedIlvl };
      }
      if (info?.numId) {
        return { numId: info.numId, ilvl: resolvedIlvl };
      }

      const reverseRef = styleToNumPr.get(currentId);
      if (reverseRef) {
        return {
          numId: reverseRef.numId,
          ilvl: resolvedIlvl ?? reverseRef.ilvl,
        };
      }

      currentId = info?.basedOn;
    }

    return resolvedIlvl !== undefined ? { ilvl: resolvedIlvl } : null;
  };

  const countersByNumId = new Map<string, Map<number, number>>();

  return {
    nextPrefix(directNumId, directIlvl, styleId) {
      if (directNumId === '0') return null;

      const styleRef = resolveStyleNumRef(styleId);
      const effectiveNumId = directNumId ?? styleRef?.numId;
      if (!effectiveNumId || effectiveNumId === '0') return null;

      const effectiveIlvl = directIlvl ?? styleRef?.ilvl ?? 0;
      const effectiveLevels = resolveEffectiveLevels(effectiveNumId);
      const lvlDef = effectiveLevels?.get(effectiveIlvl);
      if (!effectiveLevels || !lvlDef) return null;

      let state = countersByNumId.get(effectiveNumId);
      if (!state) {
        state = new Map<number, number>();
        countersByNumId.set(effectiveNumId, state);
      }

      const prevVal = state.get(effectiveIlvl);
      const nextVal = prevVal === undefined ? lvlDef.start : prevVal + 1;
      state.set(effectiveIlvl, nextVal);

      for (const deeperLevel of Array.from(state.keys())) {
        if (deeperLevel <= effectiveIlvl) continue;
        const deeperDef = effectiveLevels.get(deeperLevel);
        const restart = deeperDef?.lvlRestart;
        if (restart === 0) continue;
        if (restart === undefined || effectiveIlvl <= restart - 1) {
          state.delete(deeperLevel);
        }
      }

      if (lvlDef.numFmt === 'bullet') return null;

      let rendered = lvlDef.lvlText.replace(/%([1-9])/g, (_full, digit: string) => {
        const refLevel = parseInt(digit, 10) - 1;
        const refDef = effectiveLevels.get(refLevel);
        const val = state!.get(refLevel) ?? refDef?.start ?? 1;
        const fmt =
          lvlDef.isLgl && refLevel < effectiveIlvl
            ? 'decimal'
            : (refDef?.numFmt ?? 'decimal');
        return formatNumberingValue(val, fmt);
      });

      if (lvlDef.caps) {
        rendered = rendered.toLocaleUpperCase('pt-BR');
      }

      if (rendered.trim().length === 0) return null;

      return {
        label: rendered,
        suff: lvlDef.suff,
      };
    },
  };
}
