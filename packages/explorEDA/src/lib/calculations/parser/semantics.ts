import { type CalculationValue, type Expression } from "../types";
import * as ohm from "ohm-js";

// Define the grammar inline
const grammarSource = `Calculation {
  Expression = IfExpr | TernaryExpr | LogicalExpr

  LogicalExpr = LogicalExpr "||" AndExpr  -- binary
              | AndExpr                        -- term

  AndExpr = AndExpr "&&" ComparisonExpr  -- binary
          | ComparisonExpr              -- term

  ComparisonExpr = ComparisonExpr ComparisonOp AddExpr  -- binary
                 | AddExpr                              -- term

  AddExpr = AddExpr ("+" | "-") MulExpr  -- binary
         | MulExpr                       -- term

  MulExpr = MulExpr ("*" | "/") PowerExpr  -- binary
         | PowerExpr                       -- term

  PowerExpr = Term "^" PowerExpr  -- binary
           | Term                 -- term

  TernaryExpr = LogicalExpr "?" Expression ":" Expression
  Term = UnaryExpr | FunctionCall | ParenTerm | fieldReference | number | string | boolean | null | identifier
  fieldReference = "[" string "]"
  UnaryExpr = UnaryOperator Term
  FunctionCall = identifier "(" ListOf<Expression, ","> ")"
  ParenTerm = "(" Expression ")"
  IfExpr = "if" Expression "then" Expression "else" Expression

  ComparisonOp = "==" | "!=" | "<=" | ">=" | "<" | ">"
  UnaryOperator = "-" | "+" | "!"

  identifier = ~keyword (letter | "_") (letter | digit | "_")*
  number = digit+ ("." digit+)?
  string = "\\"" stringChar* "\\""
  stringChar = ~("\\"" | "\\\\") any  -- nonEscape
             | "\\\\" any              -- escape
  boolean = ("true" | "false") ~(letter | digit | "_")
  null = "null" ~(letter | digit | "_")

  // Built-in keywords
  keyword = ("if" | "then" | "else" | "true" | "false" | "null") ~(letter | digit | "_")

  // Whitespace handling
  space += comment
  comment = "//" (~"\\n" any)* "\\n"  // Single line comments
}`;

// Create the grammar
const grammar = ohm.grammar(grammarSource);

export interface ParsedExpression {
  type: string;
  value?: CalculationValue;
  children?: ParsedExpression[];
  operator?: string;
  left?: ParsedExpression;
  right?: ParsedExpression;
  name?: string;
  arguments?: ParsedExpression[];
  operand?: ParsedExpression;
  condition?: ParsedExpression;
  trueBranch?: ParsedExpression;
  falseBranch?: ParsedExpression;
  dependencies?: string[];
  expression?: string;
}

type Node = ohm.Node;

// Create semantics
const semantics = grammar.createSemantics();

semantics.addOperation<ParsedExpression>("eval", {
  Expression(e: Node): ParsedExpression {
    return e.eval();
  },
  LogicalExpr_binary(left: Node, op: Node, right: Node): ParsedExpression {
    return {
      type: "basic",
      operator: op.sourceString,
      expression: op.sourceString,
      left: left.eval(),
      right: right.eval(),
    };
  },
  LogicalExpr_term(term: Node): ParsedExpression {
    return term.eval();
  },
  AndExpr_binary(left: Node, op: Node, right: Node): ParsedExpression {
    return {
      type: "basic",
      operator: op.sourceString,
      left: left.eval(),
      right: right.eval(),
    };
  },
  AndExpr_term(term: Node): ParsedExpression {
    return term.eval();
  },
  ComparisonExpr_binary(left: Node, op: Node, right: Node): ParsedExpression {
    return {
      type: "basic",
      operator: op.sourceString,
      expression: op.sourceString,
      left: left.eval(),
      right: right.eval(),
    };
  },
  ComparisonExpr_term(term: Node): ParsedExpression {
    return term.eval();
  },
  AddExpr_binary(left: Node, op: Node, right: Node): ParsedExpression {
    return {
      type: "basic",
      operator: op.sourceString,
      expression: op.sourceString,
      left: left.eval(),
      right: right.eval(),
    };
  },
  AddExpr_term(term: Node): ParsedExpression {
    return term.eval();
  },
  MulExpr_binary(left: Node, op: Node, right: Node): ParsedExpression {
    return {
      type: "basic",
      operator: op.sourceString,
      expression: op.sourceString,
      left: left.eval(),
      right: right.eval(),
    };
  },
  MulExpr_term(term: Node): ParsedExpression {
    return term.eval();
  },
  PowerExpr_binary(left: Node, op: Node, right: Node): ParsedExpression {
    return {
      type: "basic",
      operator: op.sourceString,
      expression: op.sourceString,
      left: left.eval(),
      right: right.eval(),
    };
  },
  PowerExpr_term(term: Node): ParsedExpression {
    return term.eval();
  },
  LogicalExpr(expr: Node): ParsedExpression {
    return expr.eval();
  },
  ComparisonExpr(expr: Node): ParsedExpression {
    return expr.eval();
  },
  AddExpr(expr: Node): ParsedExpression {
    return expr.eval();
  },
  MulExpr(expr: Node): ParsedExpression {
    return expr.eval();
  },
  PowerExpr(expr: Node): ParsedExpression {
    return expr.eval();
  },
  TernaryExpr(
    condition: Node,
    _q: Node,
    trueBranch: Node,
    _c: Node,
    falseBranch: Node
  ): ParsedExpression {
    void _q;
    void _c;
    return {
      type: "ternary",
      condition: condition.eval(),
      trueBranch: trueBranch.eval(),
      falseBranch: falseBranch.eval(),
      expression: "?:",
      name: `${condition.sourceString} ? ${trueBranch.sourceString} : ${falseBranch.sourceString}`,
    };
  },
  IfExpr(
    _if: Node,
    condition: Node,
    _then: Node,
    trueBranch: Node,
    _else: Node,
    falseBranch: Node
  ): ParsedExpression {
    void _if;
    void _then;
    void _else;
    return {
      type: "ternary",
      condition: condition.eval(),
      trueBranch: trueBranch.eval(),
      falseBranch: falseBranch.eval(),
      expression: "if",
      name: `if ${condition.sourceString} then ${trueBranch.sourceString} else ${falseBranch.sourceString}`,
    };
  },
  UnaryExpr(op: Node, expr: Node): ParsedExpression {
    return {
      type: "unary",
      operator: op.sourceString,
      expression: op.sourceString,
      operand: expr.eval(),
    };
  },
  FunctionCall(
    name: Node,
    _open: Node,
    args: Node,
    _close: Node
  ): ParsedExpression {
    void _open;
    void _close;
    return {
      type: "function",
      name: name.sourceString,
      arguments: args.asIteration().children.map((arg: Node) => arg.eval()),
    };
  },
  ParenTerm(_open: Node, expr: Node, _close: Node): ParsedExpression {
    void _open;
    void _close;
    return expr.eval();
  },
  number(digits: Node, _dot: Node, decimals: Node): ParsedExpression {
    void digits;
    void _dot;
    void decimals;
    return {
      type: "literal",
      value: parseFloat(this.sourceString),
      expression: this.sourceString,
    };
  },
  string(_open: Node, chars: Node, _close: Node): ParsedExpression {
    void _open;
    void _close;
    return {
      type: "literal",
      value: JSON.parse(this.sourceString),
      expression: chars.sourceString,
    };
  },
  fieldReference(_open: Node, field: Node, _close: Node): ParsedExpression {
    return {
      type: "identifier",
      name: field.eval().value as string,
      expression: this.sourceString,
    };
  },
  boolean(_value: Node): ParsedExpression {
    void _value;
    return {
      type: "literal",
      value: this.sourceString === "true",
      expression: this.sourceString,
    };
  },
  null(_value: Node): ParsedExpression {
    void _value;
    return {
      type: "literal",
      value: null,
      expression: "null",
    };
  },
  identifier(first: Node, rest: Node): ParsedExpression {
    void first;
    void rest;
    return {
      type: "identifier",
      name: this.sourceString,
      expression: this.sourceString,
    };
  },
});

interface FieldMention {
  name: string;
  start: number;
  end: number;
}

const mentions = (nodes: Node[]): FieldMention[] =>
  nodes.flatMap((node) => node.fieldMentions());

const mention = (node: Node): FieldMention[] => [
  {
    name: node.eval().name,
    start: node.source.startIdx,
    end: node.source.endIdx,
  },
];

// Where the text names a field, as `Units` or `["Unit Price"]`.
semantics.addOperation<FieldMention[]>("fieldMentions", {
  _nonterminal: (...children: Node[]) => mentions(children),
  _iter: (...children: Node[]) => mentions(children),
  _terminal: () => [],
  FunctionCall: (_name: Node, _open: Node, args: Node, _close: Node) =>
    args.fieldMentions(),
  fieldReference(_open: Node, _field: Node, _close: Node) {
    return mention(this);
  },
  identifier(_first: Node, _rest: Node) {
    return mention(this);
  },
});

/** Renames the fields an expression names; text that doesn't parse stays. */
export function renameExpressionFields(
  input: string,
  rename: (field: string) => string | undefined
): string {
  const match = grammar.match(input);
  if (match.failed()) return input;
  let text = input;
  for (const { name, start, end } of (
    semantics(match).fieldMentions() as FieldMention[]
  ).reverse()) {
    const next = rename(name);
    // A new name, such as `orders.units`, may need the bracketed form.
    if (next !== undefined)
      text = `${text.slice(0, start)}[${JSON.stringify(next)}]${text.slice(end)}`;
  }
  return text;
}

export function parseExpression(input: string): Expression {
  const matchResult = grammar.match(input);

  if (matchResult.failed()) {
    throw new Error(`Parse error: ${matchResult.message}`);
  }

  const parsed = semantics(matchResult).eval();

  // Convert the parsed expression to our Expression type
  return convertToExpression(parsed, input);
}

function convertToExpression(
  parsed: ParsedExpression,
  rawInput: string
): Expression {
  const id = crypto.randomUUID();

  switch (parsed.type) {
    case "basic":
      if (!parsed.left || !parsed.right) {
        throw new Error("Basic expression must have left and right operands");
      }
      return {
        id,
        type: "basic",
        name: `${parsed.left?.name || ""} ${parsed.operator} ${
          parsed.right?.name || ""
        }`,
        expression: parsed.operator || "",
        dependencies: getDependencies(parsed),
        left: convertToExpression(parsed.left, ""),
        right: convertToExpression(parsed.right, ""),
        operator: parsed.operator || "",
        rawInput,
      };
    case "unary":
      if (!parsed.operand) {
        throw new Error("Unary expression must have an operand");
      }
      return {
        id,
        type: "unary",
        name: `${parsed.operator}${parsed.operand?.name || ""}`,
        expression: parsed.operator || "",
        dependencies: getDependencies(parsed),
        operand: convertToExpression(parsed.operand, ""),
        operator: parsed.operator || "",
        rawInput,
      };
    case "ternary":
      if (!parsed.condition || !parsed.trueBranch || !parsed.falseBranch) {
        throw new Error(
          "Ternary expression must have condition and both branches"
        );
      }
      return {
        id,
        type: "ternary",
        name:
          parsed.name ||
          `${parsed.condition?.name || ""} ? ${
            parsed.trueBranch?.name || ""
          } : ${parsed.falseBranch?.name || ""}`,
        expression: parsed.expression || "?:",
        dependencies: getDependencies(parsed),
        condition: convertToExpression(parsed.condition, ""),
        trueBranch: convertToExpression(parsed.trueBranch, ""),
        falseBranch: convertToExpression(parsed.falseBranch, ""),
        rawInput,
      };
    case "function":
      return {
        id,
        type: "function",
        name: parsed.name || "",
        expression: "",
        functionName: parsed.name || "",
        arguments:
          parsed.arguments?.map((arg) => convertToExpression(arg, "")) || [],
        dependencies: getDependencies(parsed),
        rawInput,
      };
    case "identifier":
      // Create a literal expression for identifiers instead of basic
      return {
        id,
        type: "literal",
        name: parsed.name || "",
        expression: parsed.name || "",
        dependencies: [parsed.name || ""],
        value: parsed.name || "",
        rawInput,
      };
    case "literal":
      return {
        id,
        type: "literal",
        name: String(parsed.value),
        expression: String(parsed.value),
        dependencies: [],
        value: parsed.value,
        rawInput,
      };
    default:
      throw new Error(`Unsupported expression type: ${parsed.type}`);
  }
}

function getDependencies(parsed: ParsedExpression): string[] {
  const deps = new Set<string>();

  function collect(expr: ParsedExpression) {
    if (expr.type === "identifier") {
      deps.add(expr.name || "");
    }
    if (expr.arguments) {
      expr.arguments.forEach(collect);
    }
    if (expr.left) {
      collect(expr.left);
    }
    if (expr.right) {
      collect(expr.right);
    }
    if (expr.operand) {
      collect(expr.operand);
    }
    if (expr.condition) {
      collect(expr.condition);
      collect(expr.trueBranch!);
      collect(expr.falseBranch!);
    }
  }

  collect(parsed);
  return Array.from(deps);
}

export default semantics;
