/**
 * Writes an edit into an analysis file's own text. The edit is the
 * difference between the views the text built and the views as they are now;
 * only the settings that differ are touched, so comments, field aliases,
 * order, and every line the reader skipped stay as written.
 *
 * The edited text is read again and compared with the views. Text that
 * would not rebuild them is never returned.
 */
import isEqual from "react-fast-compare";
import {
  DSL_CHART_KEYWORDS,
  DSL_OTHER_KEYWORDS,
  chartReference,
  implicitName,
  unquoted,
  viewHeaders,
} from "@/lib/dsl/compile";
import type { DslChartPart, DslExportParts } from "@/lib/dsl/export";
import {
  layoutLines,
  parseLayout,
  placeLayout,
  type LayoutRow,
} from "@/lib/dsl/layout";
import {
  parseDocument,
  splitPair,
  tokenize,
  type DslDeclaration,
} from "@/lib/dsl/parse";
import { encodeScalar, formatPath, parsePath } from "@/lib/dsl/paths";
import { block } from "@/lib/dsl/print";
import { compileProjectText, exportSourceText } from "@/lib/dsl/project";
import { wordForPath } from "@/lib/dsl/schema";
import {
  aliasLine,
  aliasPart,
  aliasesOf,
  readChild,
  readPart,
  spanEdit,
  spliceEdits,
  withoutGap,
  type Aliases,
  type ChartText,
  type Edit,
} from "@/lib/notebook/writeBack";
import type { AnalysisScalar } from "@/types/AnalysisProject";
import type { ChartLayout } from "@/types/ChartTypes";
import type { SavedChartSettings } from "@/types/SavedDataTypes";
import {
  analysisParts,
  analysisViewQueries,
  exportAnalysisText,
  readAnalysisText,
  type AnalysisTextContext,
  type AnalysisTextResult,
  type AnalysisTextView,
} from "./analysisText";

type Parts = ReturnType<typeof analysisParts>;

/** An edit the author's text has no place for. */
class NoPlace extends Error {}

export function isChart(declaration: DslDeclaration) {
  return (
    Object.hasOwn(DSL_CHART_KEYWORDS, declaration.keyword) ||
    declaration.keyword === "chart"
  );
}

const nameOf = (chart: DslDeclaration) => chart.name ?? implicitName(chart);
const raw = (item: DslDeclaration, key: string) =>
  item.pairs.filter((pair) => pair.key === key).at(-1)?.value.raw;
const atOf = ({ x, y, w, h }: ChartLayout) => `${x},${y},${w},${h}`;
const isAt = (key: string) => key === "at";

/** A head as `block` prints it, under the author's name for the chart. */
function named(head: string, name: string | undefined) {
  const words = tokenize(head).tokens.map((token) => token.text);
  const bare = words.filter((word) => !word.startsWith("@"));
  if (name !== undefined) {
    bare.splice(bare[0] === "chart" ? 2 : 1, 0, `@${name}`);
  }
  return bare.join(" ");
}

const withoutAt = (tokens: string[]) =>
  tokens.filter((token) => !token.startsWith("at="));

/**
 * What views show, one line for each definition, view, and chart, so two
 * readings of them can be compared. A chart's generated name and its place
 * among the lines say nothing.
 */
function meaning(views: AnalysisTextView[], { parts, definitions }: Parts) {
  return [
    ...definitions.map((item) => JSON.stringify(item)),
    ...views.flatMap((view, index) => {
      const part = parts[index]!;
      const places = new Map(
        view.settings.charts.map((chart) => [chart.id, atOf(chart.layout)])
      );
      return [
        JSON.stringify([
          index,
          part.view[0],
          [...part.context].sort(),
          inputsOf(view),
        ]),
        ...part.charts.map((chart) =>
          chartMeaning(index, chart, places.get(chart.id))
        ),
      ];
    }),
  ].sort();
}

const chartMeaning = (view: number, chart: DslChartPart, at?: string) =>
  JSON.stringify([
    view,
    named(chart.head, undefined),
    withoutAt(chart.tokens).sort(),
    chart.children,
    at,
  ]);

/** The query a view reads, and its parameter values. */
const inputsOf = ({ name, queryId, bindings = {} }: AnalysisTextView) =>
  JSON.stringify([name, queryId, Object.entries(bindings).sort()]);

/** A declaration that `block` printed, as the splice compares them. */
function printedText(lines: string[], aliases: Aliases): ChartText {
  const { positional, pairs, ...rest } = readChild(lines.join("\n"));
  return {
    ...rest,
    positional: positional.map((value) => aliasLine(value, aliases, 0)),
    pairs: new Map(
      [...pairs].map(
        ([key, value]) => splitPair(aliasLine(`${key}=${value}`, aliases, 0))!
      )
    ),
  };
}

/** The text's lines with edits, removed lines, and added lines. */
class Lines {
  readonly edits: Edit[] = [];
  private readonly dropped = new Set<number>();
  private readonly added = new Map<
    number,
    Array<{ lines: string[]; id?: string }>
  >();
  readonly lines: string[];

  constructor(
    text: string,
    private readonly declarations: DslDeclaration[]
  ) {
    this.lines = text.split("\n");
  }

  /** Removes a declaration that has its lines to itself. */
  drop(item: DslDeclaration) {
    const inside = (line: number) =>
      line >= item.span.line && line <= item.endLine;
    const shares = this.declarations.some(
      (other) =>
        other !== item &&
        (inside(other.span.line) ||
          (other.keyword === "view" && inside(other.endLine)))
    );
    if (shares) throw new NoPlace();
    for (let line = item.span.line; line <= item.endLine; line++) {
      this.dropped.add(line);
    }
  }

  /** Adds lines after a line, or above the first with 0. */
  add(after: number, lines: string[], id?: string) {
    this.added.set(after, [...(this.added.get(after) ?? []), { lines, id }]);
  }

  /** The comments on a declaration's own lines. */
  comments(item: DslDeclaration) {
    return this.lines
      .slice(item.span.line - 1, item.endLine)
      .flatMap((line) => {
        const last = tokenize(line).tokens.at(-1);
        const rest = line.slice(last ? last.column + last.text.length : 0);
        return rest.trim() ? [rest.trim()] : [];
      });
  }

  indent(line: number) {
    return /^\s*/.exec(this.lines[line - 1] ?? "")![0].replace("\r", "");
  }

  /** The text, and where each kept line and added chart starts in it. */
  print() {
    const next = [...this.lines];
    const touched = new Set<number>();
    // From the end of each line, so an edit moves none that follow it.
    // Settings added at one place keep their order.
    const order = this.edits
      .map((edit, index) => ({ edit, index }))
      .sort(
        (a, b) =>
          b.edit.line - a.edit.line ||
          b.edit.start - a.edit.start ||
          b.index - a.index
      );
    for (const { edit } of order) {
      const line = next[edit.line - 1]!;
      next[edit.line - 1] =
        line.slice(0, edit.start) + edit.text + line.slice(edit.end);
      touched.add(edit.line);
    }
    const end = this.lines[0]!.endsWith("\r") ? "\r" : "";
    const out: string[] = [];
    const starts = new Map<number, number | string>();
    const addAfter = (line: number) => {
      for (const { lines, id } of this.added.get(line) ?? []) {
        if (id !== undefined) starts.set(out.length + 1, id);
        out.push(...lines.map((item) => item + end));
      }
    };
    addAfter(0);
    next.forEach((line, index) => {
      const at = index + 1;
      // A settings line whose last setting was removed goes with it.
      const emptied =
        touched.has(at) && !line.trim() && this.lines[index]!.trim();
      if (!this.dropped.has(at) && !emptied) {
        starts.set(out.length + 1, at);
        out.push(...withoutGap(line, this.lines[index]!).split("\n"));
      }
      addAfter(at);
    });
    return { text: out.join("\n"), starts };
  }
}

interface Plan {
  /** Write a field as the alias the text gives it. */
  aliased: boolean;
  /** Print each changed chart again, when its settings can't be spliced. */
  reprint: boolean;
}

const PLANS: Plan[] = [
  { aliased: true, reprint: false },
  { aliased: false, reprint: false },
  { aliased: true, reprint: true },
  { aliased: false, reprint: true },
];

/** A setting of a shared chart that one view changes on its own line. */
interface ViewLine {
  set: Map<string, string>;
  children?: string[];
  /** The view's own chart, which takes the shared one's place there. */
  copy?: { id: string; head: string; tokens: string[]; children: string[] };
}

const NO_TEXT: ChartText = {
  word: "",
  positional: [],
  pairs: new Map(),
  children: [],
};
const onePair = (key: string, value?: string): ChartText => ({
  ...NO_TEXT,
  pairs: new Map(value === undefined ? [] : [[key, value]]),
});

/** Words that define something every view shares. */
const DEFINITIONS = [
  "eda",
  "dashboard",
  "grid",
  "theme",
  "source",
  "alias",
  "field",
  "calc",
  "scale",
  "group",
];

/** One try at writing the edit into the text, under one plan. */
class TextEdit {
  private readonly declarations: DslDeclaration[];
  private readonly headers: DslDeclaration[];
  private readonly out: Lines;
  private readonly aliases: Aliases;
  /** Each alias's field. */
  private readonly fields: Map<string, string>;
  /** The charts a text with views defines above them, by name. */
  private readonly shared = new Map<string, DslDeclaration>();
  /** Each view's own line for a shared chart, by the shared chart's line. */
  private readonly references: Map<number, DslDeclaration>[];
  /** What each view's line for a shared chart must say, by chart name. */
  private readonly viewLines: Map<string, ViewLine>[];
  /** The lines of the shared charts removed from each view. */
  private readonly gone: Set<number>[];
  /**
   * The names of each view's own copies of shared charts, by the shared
   * chart's line. One line can't list other fields for each view, so a view
   * that changes them gets its own chart, and the other views keep the line.
   */
  private readonly copies: Map<number, string>[];

  constructor(
    text: string,
    private readonly read: AnalysisTextResult,
    private readonly views: AnalysisTextView[],
    private readonly from: Parts,
    private readonly to: Parts,
    /**
     * Charts as an earlier try's text says them under a changed query. That
     * text already held the edits.
     */
    private readonly reread: ReadonlyMap<string, DslChartPart>,
    private readonly plan: Plan,
    /**
     * Charts whose position must be written, as `view id`, since the text
     * alone places them elsewhere.
     */
    private readonly pinned: ReadonlySet<string>
  ) {
    this.declarations = parseDocument(text).declarations;
    this.headers = viewHeaders(this.declarations);
    this.out = new Lines(text, this.declarations);
    this.aliases = plan.aliased ? aliasesOf(text) : new Map();
    this.fields = new Map(
      this.declarations.flatMap((item) =>
        item.alias ? [[item.alias.name, item.alias.field.items[0]!.text]] : []
      )
    );
    for (const item of this.headers.length ? this.declarations : []) {
      const name = nameOf(item);
      if (item.view === undefined && isChart(item) && name !== undefined) {
        if (!this.shared.has(name)) this.shared.set(name, item);
      }
    }
    this.references = views.map(
      (_, index) =>
        new Map(
          this.declarations.flatMap((item) => {
            const chart =
              item.view === index &&
              !isChart(item) &&
              !DSL_OTHER_KEYWORDS.includes(item.keyword)
                ? this.shared.get(unquoted(item.keyword))
                : undefined;
            return chart ? [[chart.span.line, item] as const] : [];
          })
        )
    );
    this.viewLines = views.map(() => new Map());
    this.gone = views.map(() => new Set());
    this.copies = views.map((_, index) => this.copiesIn(index));
  }

  print() {
    this.editDefinitions();
    this.editQueries();
    this.views.forEach((_, index) => {
      this.editSettings(index);
      this.editCharts(index);
    });
    this.views.forEach((_, index) => this.writeViewLines(index));
    // A shared chart that no view shows any more goes with its last view.
    for (const item of this.shared.values()) {
      const { line } = item.span;
      const users = this.usersOf(line);
      if (users.length && this.unused(line)) {
        this.out.drop(item);
      }
    }
    return this.out.print();
  }

  /** A key in one spelling, whatever alias or path the text wrote it with. */
  private plainKey(type: string, key: string) {
    const path = parsePath(key);
    if (!path) return key;
    const at = ["where", "select"].includes(path.segments[0]!) ? 1 : 0;
    const segments = path.segments.map((segment, index) =>
      index === at ? (this.fields.get(segment) ?? segment) : segment
    );
    return wordForPath(type, segments.join(".")) ?? formatPath(segments);
  }

  /** Settings under the keys a declaration spells them with. */
  private spelled(item: DslDeclaration, type: string, value: ChartText) {
    const keys = new Map(
      item.pairs.map((pair) => [this.plainKey(type, pair.key), pair.key])
    );
    return {
      ...value,
      pairs: new Map(
        [...value.pairs].map(([key, next]) => [
          keys.get(this.plainKey(type, key)) ?? key,
          next,
        ])
      ),
    };
  }

  private splice(item: DslDeclaration, before: ChartText, after: ChartText) {
    const edits = spliceEdits(this.out.lines, item, before, after);
    if (!edits) throw new NoPlace();
    this.out.edits.push(...edits);
  }

  private setPair(item: DslDeclaration, key: string, value?: string) {
    const was = raw(item, key);
    if (was === value) return;
    this.splice(
      { ...item, positional: [] },
      onePair(key, was),
      onePair(key, value)
    );
  }

  /** Edits a declaration, or prints it again when the edit has no place. */
  private change(
    item: DslDeclaration,
    type: string,
    before: ChartText,
    after: ChartText,
    printed: () => string[],
    id?: string
  ) {
    const edits = this.plan.reprint
      ? undefined
      : spliceEdits(
          this.out.lines,
          item,
          this.spelled(item, type, before),
          this.spelled(item, type, after)
        );
    if (edits) {
      this.out.edits.push(...edits);
      return;
    }
    const indent = this.out.indent(item.span.line);
    this.out.drop(item);
    this.out.add(
      item.endLine,
      printed().map((line) => indent + line),
      id
    );
  }

  private get top() {
    return (this.declarations[0]?.span.line ?? 1) - 1;
  }

  private addDefinition(lines: string[], word: string) {
    const above = this.declarations.filter(
      (item) => item.view === undefined && DEFINITIONS.includes(item.keyword)
    );
    const after =
      above.filter((item) => item.keyword === word).at(-1) ?? above.at(-1);
    this.out.add(after?.endLine ?? this.top, lines);
  }

  /** Fields, calculations, color scales, and grouped summaries. */
  private editDefinitions() {
    const byKey = ({ definitions }: Parts) =>
      new Map(definitions.map((item) => [`${item.kind} ${item.name}`, item]));
    const [were, are] = [byKey(this.from), byKey(this.to)];
    for (const key of new Set([...were.keys(), ...are.keys()])) {
      const before = were.get(key);
      const after = are.get(key);
      if (before?.lines.join("\n") === after?.lines.join("\n")) continue;
      const { kind, name } = (before ?? after)!;
      if (kind === "field" || kind === "calcField") {
        this.editField(name, before?.lines, after?.lines);
        continue;
      }
      const item = this.declarations
        .filter((other) => other.keyword === kind && other.name === name)
        .at(-1);
      if (!after) {
        if (item) this.out.drop(item);
      } else if (!item) {
        this.addDefinition(after.lines, kind);
      } else if (kind === "calc") {
        const next = parseDocument(after.lines[0]!).declarations[0]!;
        this.out.edits.push(
          spanEdit(item.expression!.span, next.expression!.text)
        );
      } else {
        const now = printedText(after.lines, this.aliases);
        this.change(
          item,
          "",
          before
            ? printedText(before.lines, this.aliases)
            : { ...now, pairs: new Map() },
          now,
          () => after.lines
        );
      }
    }
  }

  /** A field's settings, on its alias line or its `field` lines. */
  private editField(name: string, before?: string[], after?: string[]) {
    const written = this.declarations.filter((item) =>
      item.alias
        ? item.alias.field.items[0]?.text === name
        : item.keyword === "field" &&
          [name, this.aliases.get(name)].includes(
            item.positional[0]?.value.items[0]?.text
          )
    );
    const [was, now] = [before, after].map((lines) =>
      lines ? printedText(lines, new Map()).pairs : new Map<string, string>()
    ) as [Map<string, string>, Map<string, string>];
    const fresh: string[] = [];
    for (const key of new Set([...was.keys(), ...now.keys()])) {
      if (was.get(key) === now.get(key)) continue;
      const owner =
        written.filter((item) => raw(item, key) !== undefined).at(-1) ??
        written.at(-1);
      if (owner) this.setPair(owner, key, now.get(key));
      else if (now.has(key)) fresh.push(`${key}=${now.get(key)}`);
      else throw new NoPlace();
    }
    if (fresh.length) {
      this.addDefinition(block(`field ${encodeScalar(name)}`, fresh), "field");
    }
  }

  /** The query and the parameter values each view reads. */
  private editQueries() {
    const { views, headers, read } = this;
    const moved = views.map(
      (view, index) => view.queryId !== read.views[index]!.queryId
    );
    // Views that take the file's query, which its `eda` line may name.
    const plain = views.flatMap((_, index) => {
      const header = headers[index];
      return header && raw(header, "query") !== undefined ? [] : [index];
    });
    const queries = new Set(plain.map((index) => views[index]!.queryId));
    const whole = queries.size === 1 && plain.some((index) => moved[index]);
    if (whole) {
      const query = encodeScalar([...queries][0]!);
      const eda = this.declarations.find((item) => item.keyword === "eda");
      if (eda) this.setPair(eda, "query", query);
      else this.out.add(this.top, [`eda query=${query}`]);
    }
    views.forEach((view, index) => {
      const header = headers[index];
      const changes = new Map<string, AnalysisScalar | undefined>();
      if (moved[index] && !(whole && plain.includes(index))) {
        changes.set("query", view.queryId);
      }
      const was = read.views[index]!.bindings ?? {};
      const now = view.bindings ?? {};
      for (const key of Object.keys({ ...was, ...now })) {
        if (was[key] !== now[key]) changes.set(`bind.${key}`, now[key]);
      }
      if (changes.size && !header) throw new NoPlace();
      for (const [key, value] of changes) {
        this.setPair(
          header!,
          key,
          value === undefined ? undefined : encodeScalar(value)
        );
      }
    });
  }

  /** The declarations in a view, or every one in a text without views. */
  private ownOf(index: number) {
    const header = this.headers[index];
    return this.declarations.filter(
      (item) => item.keyword !== "view" && item.view === header?.view
    );
  }

  private showsChart(index: number, item: DslDeclaration) {
    return (
      isChart(item) || [...this.references[index]!.values()].includes(item)
    );
  }

  /** Adds lines inside a view, with its indent. */
  private addToView(index: number, line: number, lines: string[], id?: string) {
    const header = this.headers[index];
    if (header && header.endLine === header.span.line) throw new NoPlace();
    const first = this.ownOf(index)[0];
    const indent = !header
      ? ""
      : first
        ? this.out.indent(first.span.line)
        : `${this.out.indent(header.span.line)}  `;
    this.out.add(
      line,
      lines.map((item) => indent + item),
      id
    );
  }

  /** The end of a view's settings, above its charts. */
  private settingsEnd(index: number) {
    const last = this.ownOf(index)
      .filter(
        (item) =>
          !isChart(item) &&
          item.keyword !== "layout" &&
          (item.alias || DSL_OTHER_KEYWORDS.includes(item.keyword))
      )
      .at(-1);
    return last?.endLine ?? this.headers[index]?.span.line ?? this.top;
  }

  /** The grid, the theme, the Rows view, and the workspace filters. */
  private editSettings(index: number) {
    const units = (part: DslExportParts) => {
      const lines = [...(part.view[0] ?? []), ...part.context];
      return new Map(
        parseDocument(lines.join("\n")).declarations.map((item) => [
          item.keyword === "filter"
            ? `filter ${item.pairs[0]!.key}`
            : item.keyword,
          lines.slice(item.span.line - 1, item.endLine),
        ])
      );
    };
    const old = units(this.from.parts[index]!);
    const now = units(this.to.parts[index]!);
    for (const key of new Set([...old.keys(), ...now.keys()])) {
      const before = old.get(key);
      const after = now.get(key);
      if (before?.join("\n") === after?.join("\n")) continue;
      const word = key.split(" ")[0]!;
      const field =
        word === "filter" ? this.plainKey("", key.slice(7)) : undefined;
      const pairOf = (item: DslDeclaration) =>
        item.pairs.find((pair) => this.plainKey("", pair.key) === field);
      const item = this.declarations
        .filter(
          (other) =>
            other.keyword === word &&
            (other.view === undefined || other.view === index) &&
            (field === undefined || pairOf(other))
        )
        .at(-1);
      // A line that other views share stays; this view gets its own.
      if (!item || (item.view === undefined && this.headers.length > 1)) {
        if (!after || (item && field !== undefined)) throw new NoPlace();
        this.addToView(index, this.settingsEnd(index), after);
        continue;
      }
      const [left, right] = [before, after].map((lines) =>
        lines ? printedText(lines, this.aliases) : { ...NO_TEXT, word }
      ) as [ChartText, ChartText];
      const written = this.spelled(item, "", left);
      if (!after && item.pairs.every((pair) => written.pairs.has(pair.key))) {
        this.out.drop(item);
        continue;
      }
      this.change(item, "", left, right, () => after ?? []);
    }
  }

  /** The declaration that defines a chart the view built. */
  private chartOf(index: number, id: string) {
    const { line } = this.read.viewCharts[index]!.charts.find(
      (chart) => chart.id === id
    )!;
    const found = this.declarations.filter(
      (item) => item.span.line === line && isChart(item)
    );
    if (found.length !== 1) throw new NoPlace();
    return found[0]!;
  }

  private isShared(item: DslDeclaration) {
    return !!this.headers.length && item.view === undefined;
  }

  /** The views that show, or would show, the shared chart on a line. */
  private usersOf(line: number) {
    return this.views.flatMap((_, index) =>
      this.linesIn(index).includes(line) ? [index] : []
    );
  }

  /** The lines of every chart a view built or skipped. */
  private linesIn(index: number) {
    const { charts, skippedCharts } = this.read.viewCharts[index]!;
    return [...charts, ...skippedCharts].map((chart) => chart.line);
  }

  /** Shared charts whose fields one view changed while others show them. */
  private copiesIn(index: number) {
    // A view's own line can give the head's settings, such as x=, but not
    // its fields.
    const headOf = (parts: Parts, id: string) => {
      const part = parts.parts[index]!.charts.find((item) => item.id === id);
      return part && headText(part);
    };
    const taken = new Set(this.shared.keys());
    for (const item of this.ownOf(index)) {
      const name = isChart(item) ? nameOf(item) : undefined;
      if (name !== undefined) taken.add(name);
    }
    const copies = new Map<number, string>();
    for (const [name, { span }] of this.shared) {
      const { line } = span;
      const id = this.read.viewCharts[index]!.charts.find(
        (chart) => chart.line === line
      )?.id;
      if (id === undefined || this.usersOf(line).length < 2) continue;
      const now = headOf(this.to, id);
      const was = headOf(this.from, id);
      if (was === undefined || now === undefined) continue;
      const said = this.reread.get(`${index} ${id}`);
      if (was === now && (!said || headText(said) === now)) continue;
      const base = name.replace(/[^\w-]+/g, "-");
      let count = 2;
      while (taken.has(`${base}-${count}`)) count++;
      taken.add(`${base}-${count}`);
      copies.set(line, `${base}-${count}`);
    }
    return copies;
  }

  /** Whether every view removed a shared chart or has its own copy. */
  private unused(line: number) {
    return this.usersOf(line).every(
      (view) => this.gone[view]!.has(line) || this.copies[view]!.has(line)
    );
  }

  private viewLine(index: number, name: string) {
    const line: ViewLine = this.viewLines[index]!.get(name) ?? {
      set: new Map(),
    };
    this.viewLines[index]!.set(name, line);
    return line;
  }

  private layoutOf(index: number) {
    return this.ownOf(index)
      .filter((item) => item.keyword === "layout")
      .at(-1);
  }

  /** The position a chart's line gives it, as `x,y,w,h`. */
  private atOf(index: number, id: string) {
    const item = this.chartOf(index, id);
    const reference = this.isShared(item)
      ? this.references[index]!.get(item.span.line)
      : undefined;
    return (reference && raw(reference, "at")) ?? raw(item, "at");
  }

  /**
   * The name a chart has once this edit is written. A chart without one of
   * its own goes by its field, so another field renames it.
   */
  private nameAfter(index: number, id: string, built: Set<string>) {
    const partIn = (parts: Parts) =>
      parts.parts[index]!.charts.find((part) => part.id === id);
    const now = partIn(this.to);
    if (!built.has(id)) return now?.name;
    const item = this.chartOf(index, id);
    const copy = this.copies[index]!.get(item.span.line);
    if (copy !== undefined) return copy;
    const was = partIn(this.from);
    if (item.name !== undefined || !was || !now) return nameOf(item);
    const [old, next] = [was, now].map((part) => {
      const { keyword } = item;
      const text = [named(part.head, undefined), ...part.tokens].join(" ");
      const said = parseDocument(aliasLine(text, this.aliases)).declarations[0];
      return said && implicitName({ ...said, keyword });
    });
    return old === next ? nameOf(item) : next;
  }

  /** The charts that went, the ones that changed, and the new ones. */
  private editCharts(index: number) {
    const { charts } = this.views[index]!.settings;
    const built = new Set(
      this.read.viewCharts[index]!.charts.map((chart) => chart.id!)
    );
    for (const id of built) {
      if (charts.some((chart) => chart.id === id)) continue;
      const item = this.chartOf(index, id);
      if (this.isShared(item)) {
        const reference = this.references[index]!.get(item.span.line);
        if (reference) this.out.drop(reference);
        this.gone[index]!.add(item.span.line);
      } else {
        this.out.drop(item);
      }
    }

    const pins = this.placeCharts(index, built);
    const partsOf = (parts: Parts) =>
      new Map(
        parts.parts[index]!.charts.map((part) => [
          part.id,
          aliasPart(part, this.aliases),
        ])
      );
    const [were, are] = [partsOf(this.from), partsOf(this.to)];
    const saidOf = (id: string) => {
      const part = this.reread.get(`${index} ${id}`);
      return part && aliasPart(part, this.aliases);
    };
    // New charts follow the ones the view has, in their order.
    const last = this.ownOf(index)
      .filter((item) => this.showsChart(index, item))
      .at(-1);
    const layout = this.layoutOf(index);
    const end =
      last?.endLine ??
      (layout ? layout.span.line - 1 : this.settingsEnd(index));
    for (const chart of charts) {
      const { id } = chart;
      const at = pins.has(id) ? atOf(chart.layout) : undefined;
      const part = are.get(id);
      if (!built.has(id)) {
        if (!part) throw new NoPlace();
        this.addChart(index, end, part, at);
        continue;
      }
      const item = this.chartOf(index, id);
      const old = were.get(id);
      // A chart that can't be written now keeps the text it has.
      const [before, after] =
        old && part
          ? withReread(
              readPart(old, isAt),
              readPart(part, isAt),
              saidOf(id) && readPart(saidOf(id)!, isAt)
            )
          : [NO_TEXT, NO_TEXT].map((text) => ({ ...text, pairs: new Map() }));
      const was = this.atOf(index, id);
      if (was !== undefined) before!.pairs.set("at", was);
      if ((at ?? was) !== undefined) after!.pairs.set("at", (at ?? was)!);
      if (sameText(before!, after!)) continue;
      if (this.isShared(item)) {
        this.changeShared(index, item, chart, before!, after!);
        continue;
      }
      this.change(
        item,
        chart.type,
        before!,
        after!,
        () => {
          if (!part) throw new NoPlace();
          const place = after!.pairs.get("at");
          return block(
            named(part.head, item.name),
            [
              ...(place === undefined ? [] : [`at=${place}`]),
              ...withoutAt(part.tokens),
            ],
            part.children
          );
        },
        id
      );
    }
  }

  private addChart(
    index: number,
    end: number,
    part: DslChartPart,
    at?: string
  ) {
    const tokens = [
      ...(at === undefined ? [] : [`at=${at}`]),
      ...withoutAt(part.tokens),
    ];
    if (!this.shared.has(part.name)) {
      const lines = block(part.head, tokens, part.children);
      this.addToView(index, end, lines, part.id);
      return;
    }
    const line = this.viewLine(index, part.name);
    line.set = readPart({ ...part, tokens }, () => false).pairs;
    line.children = part.children;
  }

  /**
   * Writes where charts sit in the view's layout block, and returns the
   * charts whose own line must say it with at=.
   */
  private placeCharts(index: number, built: Set<string>) {
    const view = this.views[index]!;
    const was = this.read.views[index]!.settings;
    const { charts } = view.settings;
    const columns = view.settings.gridSettings.columnCount;
    const layout = this.layoutOf(index);
    const rows = layout ? parseLayout(layout, []) : [];
    const placed = placeLayout(
      rows,
      was.gridSettings.columnCount,
      (name) => name,
      []
    );
    const wereAt = new Map(
      was.charts.map((chart) => [chart.id, atOf(chart.layout)])
    );
    const nameIn = (id: string) => this.nameAfter(index, id, built);
    const oldNames = new Map(
      [...built].map((id) => [id, nameOf(this.chartOf(index, id))])
    );
    /** Whether the layout block places a chart, or can. */
    const inBlock = (id: string) => {
      const name = nameIn(id);
      return (
        !!layout &&
        name !== undefined &&
        !this.pinned.has(`${index} ${id}`) &&
        (placed.has(oldNames.get(id) ?? name) ||
          !built.has(id) ||
          this.atOf(index, id) === undefined)
      );
    };
    const pins = new Set(
      charts.flatMap(({ id, layout: place }) => {
        const moved = wereAt.get(id) !== atOf(place);
        const hasAt = built.has(id) && this.atOf(index, id) !== undefined;
        return !inBlock(id) &&
          (this.pinned.has(`${index} ${id}`) ||
            !built.has(id) ||
            (moved && hasAt))
          ? [id]
          : [];
      })
    );
    const same =
      charts.length === built.size &&
      charts.every(
        ({ id, layout: place }) =>
          wereAt.get(id) === atOf(place) && nameIn(id) === oldNames.get(id)
      );
    if (!layout || (same && !pins.size)) return pins;

    // Cells of charts the reader skipped stay where they are, or go below
    // the rest at their size once another chart takes their place.
    const cells = charts.flatMap(({ id, layout: place }) =>
      inBlock(id) ? [{ id, name: nameIn(id)!, layout: place }] : []
    );
    const all: Array<{ id?: string; name: string; layout: ChartLayout }> = [
      ...cells,
    ];
    const known = new Set(oldNames.values());
    for (const [name, place] of placed) {
      if (known.has(name)) continue;
      const free =
        place.x + place.w <= columns &&
        !all.some((cell) => overlaps(cell.layout, place));
      const y = Math.max(...all.map((cell) => cell.layout.y + cell.layout.h));
      const w = Math.min(place.w, columns);
      all.push({ name, layout: free ? place : { x: 0, y, w, h: place.h } });
    }
    const next = layoutLines(all, columns);
    if (!next) {
      // Charts that overlap have no rows; each says its own place.
      for (const { id, name, layout: place } of all) {
        if (id !== undefined) pins.add(id);
        else if (this.shared.has(name)) {
          this.viewLine(index, name).set.set("at", atOf(place));
        }
      }
    }
    writeRows(this.out, layout, rows, next ?? [], columns);
    return pins;
  }

  /** Changes a shared chart in one view, and only there. */
  private changeShared(
    index: number,
    item: DslDeclaration,
    { id, type }: SavedChartSettings,
    before: ChartText,
    after: ChartText
  ) {
    const name = nameOf(item);
    if (name === undefined) throw new NoPlace();
    const { line } = item.span;
    const reference = this.references[index]!.get(line);
    const [left, right] = [before, after].map((text) =>
      this.spelled(reference ?? item, type, this.spelled(item, type, text))
    ) as [ChartText, ChartText];
    const copy = this.copies[index]!.get(line);
    if (copy !== undefined) {
      const pairs = new Map(
        [...item.pairs, ...(reference?.pairs ?? [])].map((pair) => [
          pair.key,
          pair.value.raw,
        ])
      );
      for (const key of new Set([
        ...left.pairs.keys(),
        ...right.pairs.keys(),
      ])) {
        const now = right.pairs.get(key);
        if (left.pairs.get(key) === now) continue;
        if (now === undefined) pairs.delete(key);
        else pairs.set(key, now);
      }
      this.viewLine(index, name).copy = {
        id,
        head: named([right.word, ...right.positional].join(" "), copy),
        tokens: [...pairs].map(([key, value]) => `${key}=${value}`),
        children: right.children,
      };
      return;
    }
    const others = this.usersOf(line).filter((other) => other !== index);
    const head = ({ word, positional }: ChartText) => ({
      ...NO_TEXT,
      word,
      positional,
    });
    if (!sameText(head(left), head(right))) {
      if (others.length) throw new NoPlace();
      this.splice(item, head(left), head(right));
    }
    if (left.children.join("\n") !== right.children.join("\n")) {
      this.viewLine(index, name).children = right.children;
    }
    for (const key of new Set([...left.pairs.keys(), ...right.pairs.keys()])) {
      const now = right.pairs.get(key);
      if (left.pairs.get(key) === now) continue;
      const inReference = reference && raw(reference, key) !== undefined;
      const inShared = raw(item, key);
      if (now !== undefined) {
        if (!inReference && !others.length && key !== "at") {
          this.setPair(item, key, now);
        } else {
          this.viewLine(index, name).set.set(key, now);
        }
        continue;
      }
      if (inReference) this.setPair(reference, key);
      else if (inShared === undefined) throw new NoPlace();
      if (inShared === undefined) continue;
      // The setting goes from this view only: the others now name it.
      this.setPair(item, key);
      for (const other of others) {
        const theirs = this.references[other]!.get(line);
        if (theirs && raw(theirs, key) !== undefined) continue;
        const { set } = this.viewLine(other, name);
        if (!set.has(key)) set.set(key, inShared);
      }
    }
  }

  /** A view's lines for shared charts. */
  private writeViewLines(index: number) {
    const wanted = this.viewLines[index]!;
    const gone = this.gone[index]!;
    const references = this.references[index]!;
    const layout = this.layoutOf(index);
    if (!wanted.size && !gone.size) return;
    const own = this.ownOf(index);
    const end = own.filter((item) => this.showsChart(index, item)).at(-1);
    const names = new Set(wanted.keys());
    if (!layout && !references.size) {
      // Naming one chart hides the rest, so the view names each it showed.
      const lines = this.linesIn(index);
      for (const [name, { span }] of this.shared) {
        if (lines.includes(span.line) && !gone.has(span.line)) names.add(name);
      }
    }
    // A named chart comes before the ones only the layout names, so the ones
    // that came before it are named too, to keep their order.
    let after = false;
    for (const [name, { span }] of [...this.shared].reverse()) {
      if (references.has(span.line) || gone.has(span.line)) continue;
      if (names.has(name)) after = true;
      else if (after && this.linesIn(index).includes(span.line)) {
        names.add(name);
      }
    }
    const copies = this.copies[index]!;
    if (
      !layout &&
      [...this.shared].every(
        ([name, { span }]) =>
          copies.has(span.line) ||
          (!names.has(name) &&
            (gone.has(span.line) || !references.has(span.line)))
      )
    ) {
      // A view that names no shared chart shows them all; a layout with the
      // view's own charts keeps them out.
      const last = own.at(-1)?.endLine ?? this.headers[index]!.span.line;
      const { charts, gridSettings } = this.views[index]!.settings;
      const built = new Set(
        this.read.viewCharts[index]!.charts.map((chart) => chart.id!)
      );
      const cells = charts.flatMap(({ id, layout: place }) => {
        const name = this.nameAfter(index, id, built);
        return name === undefined ||
          this.pinned.has(`${index} ${id}`) ||
          !built.has(id) ||
          this.atOf(index, id) !== undefined
          ? []
          : [{ name, layout: place }];
      });
      const rows = layoutLines(cells, gridSettings.columnCount) ?? [];
      this.addToView(index, last, [
        "layout {",
        ...rows.map((row) => `  ${row}`),
        "}",
      ]);
    }
    const place = (reference?: DslDeclaration) =>
      reference?.endLine ??
      end?.endLine ??
      (layout ? layout.span.line - 1 : this.settingsEnd(index));
    for (const [name, item] of this.shared) {
      const { span } = item;
      if (!names.has(name)) continue;
      const { set, children, copy }: ViewLine = wanted.get(name) ?? {
        set: new Map(),
      };
      const reference = references.get(span.line);
      if (copy) {
        // A shared line that no view shows now goes, but not its comments.
        const notes = [
          ...(this.unused(span.line) ? this.out.comments(item) : []),
          ...(reference ? this.out.comments(reference) : []),
        ];
        if (reference) this.out.drop(reference);
        if (notes.length) this.addToView(index, place(reference), notes);
        this.addToView(
          index,
          place(reference),
          block(copy.head, copy.tokens, copy.children),
          copy.id
        );
        continue;
      }
      if (reference && !children) {
        for (const [key, value] of set) this.setPair(reference, key, value);
        continue;
      }
      const pairs = new Map(
        reference?.pairs.map((pair) => [pair.key, pair.value.raw])
      );
      for (const [key, value] of set) pairs.set(key, value);
      if (reference) this.out.drop(reference);
      this.addToView(
        index,
        place(reference),
        block(
          chartReference(name),
          [...pairs].map(([key, value]) => `${key}=${value}`),
          children
        )
      );
    }
  }
}

function overlaps(a: ChartLayout, b: ChartLayout) {
  return (
    a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h
  );
}

/** A chart's word and fields, without its settings. */
function headText(part: DslChartPart) {
  const { word, positional } = readPart(part);
  return [word, ...positional].join(" ");
}

/**
 * A chart's text before and after the edit, where `said` is how an earlier
 * try's text reads under a changed query. What either reading says
 * otherwise than `after` is a change.
 */
function withReread(before: ChartText, after: ChartText, said?: ChartText) {
  if (!said) return [before, after];
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a) === JSON.stringify(b);
  const pairs = new Map(before.pairs);
  for (const key of new Set([...said.pairs.keys(), ...after.pairs.keys()])) {
    if (before.pairs.get(key) !== after.pairs.get(key)) continue;
    const value = said.pairs.get(key);
    if (value === undefined) pairs.delete(key);
    else pairs.set(key, value);
  }
  return [
    {
      ...before,
      pairs,
      positional: same(before.positional, after.positional)
        ? said.positional
        : before.positional,
      children: same(before.children, after.children)
        ? said.children
        : before.children,
    },
    after,
  ];
}

function sameText(a: ChartText, b: ChartText) {
  const all = ({ word, positional, pairs, children }: ChartText) =>
    JSON.stringify([word, positional, [...pairs].sort(), children]);
  return all(a) === all(b);
}

/** Replaces the layout lines that changed; a line that says the same stays. */
function writeRows(
  out: Lines,
  layout: DslDeclaration,
  rows: LayoutRow[],
  next: string[],
  columns: number
) {
  if (layout.endLine === layout.span.line) throw new NoPlace();
  const says = (row: LayoutRow) => {
    const sized = row.cells.reduce((sum, cell) => sum + (cell.width ?? 0), 0);
    const free = row.cells.filter((cell) => cell.width === undefined).length;
    return JSON.stringify([
      row.height,
      row.cells.flatMap((cell) =>
        Array.from(
          { length: cell.width ?? Math.floor((columns - sized) / free) },
          () => cell.name ?? null
        )
      ),
    ]);
  };
  const printed = parseLayout(
    parseDocument(["layout {", ...next, "}"].join("\n")).declarations[0]!,
    []
  ).map(says);
  const written = rows.map(says);
  let start = 0;
  while (
    start < Math.min(rows.length, next.length) &&
    written[start] === printed[start]
  ) {
    start++;
  }
  let end = 0;
  while (
    end < Math.min(rows.length, next.length) - start &&
    written.at(-1 - end) === printed.at(-1 - end)
  ) {
    end++;
  }
  const old = rows.slice(start, rows.length - end);
  const fresh = next.slice(start, next.length - end);
  old.forEach((row, index) => {
    const child = layout.children.find(
      (item) => item.span.line === row.span.line
    )!;
    const last = child.positional.at(-1)!.span;
    out.edits.push({
      line: row.span.line,
      start: child.span.column - 1,
      end: last.column - 1 + last.length,
      text: fresh[index] ?? "",
    });
  });
  if (fresh.length > old.length) {
    const after = rows[start + old.length - 1]?.span.line ?? layout.span.line;
    const indent = rows.length
      ? out.indent(rows[0]!.span.line)
      : `${out.indent(layout.span.line)}  `;
    out.add(
      after,
      fresh.slice(old.length).map((line) => indent + line)
    );
  }
}

/**
 * Whether a reading says what the views hold. `printed` is a reading of the
 * views' own printed text: what it lacks, no text can say, so the reading
 * may lack it too.
 */
function agrees(said: string[], goal: string[], printed: () => string[]) {
  if (said.join("\n") === goal.join("\n")) return true;
  const own = printed();
  return (
    said.length >= Math.min(own.length, goal.length) &&
    said.length <= Math.max(own.length, goal.length) &&
    said.every((item) => goal.includes(item) || own.includes(item)) &&
    goal.every((item) => said.includes(item) || !own.includes(item))
  );
}

/**
 * The analysis's text with the edits its views hold, or undefined when the
 * text has no place for them. `read` is what the text built; `context` is
 * the project as it is now.
 */
export function editAnalysisText(
  text: string,
  read: AnalysisTextResult,
  views: AnalysisTextView[],
  { project, tables, name }: AnalysisTextContext
): string | undefined {
  if (
    views.length !== read.views.length ||
    views.some((view, index) => view.name !== read.views[index]!.name)
  ) {
    return undefined;
  }
  const inputs = views.map(inputsOf).join();
  const sameInputs = read.views.map(inputsOf).join() === inputs;
  const sameSettings = views.every((view, index) =>
    isEqual(view.settings, read.views[index]!.settings)
  );
  if (sameInputs && sameSettings) {
    return text;
  }
  // The query a view takes when the text names none.
  const unnamed = analysisViewQueries(text).findIndex(
    (item) => item.queryId === undefined
  );
  const defaultQueryId = read.views[unnamed]?.queryId;
  const context = { project, tables, name, defaultQueryId };
  // Both are written against the query a view reads now, so a chart that
  // query can't build differs only by what someone changed.
  const was = read.views.map((view, index) => ({
    ...view,
    queryId: views[index]!.queryId,
    bindings: views[index]!.bindings,
  }));
  const from = analysisParts(was, context);
  const to = analysisParts(views, context);
  // A chart's color= makes its scale. The text never wrote that scale, so
  // it goes with the last chart that uses it.
  const { declarations } = parseDocument(text);
  const loaded = new Set(from.definitions.map((item) => JSON.stringify(item)));
  to.definitions = to.definitions.filter(
    (item) =>
      item.kind !== "scale" ||
      !loaded.has(JSON.stringify(item)) ||
      declarations.some(
        (other) => other.keyword === "scale" && other.name === item.name
      ) ||
      views.some((view) =>
        view.settings.charts.some((chart) => chart.colorScaleId === item.name)
      )
  );
  const goal = meaning(views, to);
  if (sameInputs && meaning(was, from).join("\n") === goal.join("\n")) {
    return text;
  }
  let printed: string[] | undefined;
  const readPrinted = () => {
    if (!printed) {
      const own = readAnalysisText(
        exportAnalysisText(views, context).text,
        context
      );
      printed = meaning(own.views, analysisParts(own.views, context));
    }
    return printed;
  };
  for (const plan of PLANS) {
    const pinned = new Set<string>();
    // Charts the text says otherwise under a changed query.
    const reread = new Map<string, DslChartPart>();
    // The ones no text can say, since the query lacks a field they name.
    const unsayable = new Set<string>();
    for (;;) {
      let edited: ReturnType<Lines["print"]>;
      try {
        edited = new TextEdit(
          text,
          read,
          views,
          from,
          to,
          reread,
          plan,
          pinned
        ).print();
      } catch (error) {
        if (error instanceof NoPlace) break;
        throw error;
      }
      const again = readAnalysisText(edited.text, context);
      if (again.views.length !== views.length) break;
      let more = false;
      // The charts by the names the views have for them.
      const seen = again.views.map((view, index) => {
        const lines = read.viewCharts[index]!;
        const ids = new Map(
          again.viewCharts[index]!.charts.map((chart) => {
            const start = edited.starts.get(chart.line);
            return [
              chart.id!,
              typeof start === "string"
                ? start
                : lines.charts.find((item) => item.line === start)?.id,
            ];
          })
        );
        // A chart the first read skipped can build once a query changes.
        const charts = view.settings.charts.flatMap((chart) => {
          const id = ids.get(chart.id);
          if (id === undefined) return [];
          const { annotations } = chart;
          // An annotation's generated ID starts with its chart's.
          const own = `${chart.id}-`;
          return [
            {
              ...chart,
              id,
              ...(annotations && {
                annotations: annotations.map((item) =>
                  item.id.startsWith(own)
                    ? { ...item, id: `${id}-${item.id.slice(own.length)}` }
                    : item
                ),
              }),
            },
          ];
        });
        return { ...view, settings: { ...view.settings, charts } };
      });
      const parts = analysisParts(seen, context);
      let same = again.views.map(inputsOf).join() === inputs;
      seen.forEach(({ settings }, index) => {
        for (const { id, layout } of settings.charts) {
          const key = `${index} ${id}`;
          const partIn = (all: Parts) =>
            all.parts[index]!.charts.find((part) => part.id === id);
          const [said, wanted] = [partIn(parts), partIn(to)];
          const place = views[index]!.settings.charts.find(
            (chart) => chart.id === id
          )?.layout;
          if (!place || !said || !wanted) continue;
          const moved = atOf(place) !== atOf(layout);
          if (moved && !pinned.has(key)) {
            pinned.add(key);
            more = true;
          }
          const differs =
            chartMeaning(index, said) !== chartMeaning(index, wanted);
          if (differs && !sameInputs && !unsayable.has(key)) {
            if (reread.delete(key)) unsayable.add(key);
            else reread.set(key, said);
            more = true;
          }
          same &&= !moved && (!differs || unsayable.has(key));
        }
      });
      // When only a query changed, lines it has no fields for stay as written.
      if (
        (sameSettings && same) ||
        agrees(meaning(seen, parts), goal, readPrinted)
      ) {
        return edited.text;
      }
      if (!more) break;
    }
  }
  return undefined;
}

/**
 * The text with its own sources as they are now, or undefined when a
 * changed one can't be found in it.
 */
export function editSources(
  text: string,
  sources: Array<{ id: string; before?: string; after?: string }>
): string | undefined {
  let edited = text;
  for (const { id, before, after } of sources) {
    if (before === after) continue;
    const { declarations } = parseDocument(edited);
    const found = declarations.filter(
      (item) => item.keyword === "source" && item.name === id
    );
    const item = found[0];
    if (!item || found.length > 1) return undefined;
    const reads = (candidate: string) => {
      const { project, paths } = compileProjectText(candidate, {
        fragment: true,
      });
      const source = project.sources.find((each) => each.id === id);
      return source && exportSourceText(source, paths[id]);
    };
    const out = new Lines(edited, declarations);
    const lines = (value: string) => value.trimEnd().split("\n");
    const edits =
      before &&
      after &&
      spliceEdits(
        out.lines,
        item,
        printedText(lines(before), new Map()),
        printedText(lines(after), new Map())
      );
    if (edits) {
      out.edits.push(...edits);
      const spliced = out.print().text;
      if (reads(spliced) === after) {
        edited = spliced;
        continue;
      }
      out.edits.length = 0;
    }
    try {
      out.drop(item);
    } catch (error) {
      if (error instanceof NoPlace) return undefined;
      throw error;
    }
    if (after) out.add(item.endLine, lines(after));
    edited = out.print().text;
  }
  return edited;
}
