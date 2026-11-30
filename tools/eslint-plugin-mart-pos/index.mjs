const CLOCK_FILE_PATTERN = /(^|\/)(clock|system-clock)(\/index)?\.[cm]?[jt]sx?$/i;

const EXPLICIT_MONEY_PATTERN = /(paisa|money)/i;

const MONEY_NAME_PATTERN =
  /(paisa|money|amount|price|subtotal|discount|tax|total|balance|cost|tendered|change|cash|credit|debit|payable|receivable|margin|revenue)/i;

const NON_MONEY_SUFFIX_PATTERN =
  /([a-z0-9_](Count|Index|Length|Width|Height|Size|Px|Radius|Opacity|Ms|Sec)|^(count|index|length|width|height|size|px|radius|opacity|ms|sec))$/;

const SQL_STATEMENT_PATTERN =
  /\b(SELECT\s+[\s\S]*\bFROM\b|INSERT\s+INTO\b|UPDATE\s+[A-Za-z0-9_."`]+\s+SET\b|DELETE\s+FROM\b|DROP\s+(TABLE|INDEX|VIEW)\b|ALTER\s+TABLE\b)/i;

const SQL_PREFIX_PATTERN =
  /^\s*(SELECT\s+|INSERT\s+INTO\s+|UPDATE\s+[A-Za-z0-9_."`]+\s+SET\s+|DELETE\s+FROM\s+|DROP\s+(TABLE|INDEX|VIEW)\s+|ALTER\s+TABLE\s+)/i;

function isMoneyName(name) {
  if (EXPLICIT_MONEY_PATTERN.test(name)) return true;
  if (NON_MONEY_SUFFIX_PATTERN.test(name) && !/discount/i.test(name)) return false;
  return MONEY_NAME_PATTERN.test(name);
}

function nodeContainsMoneyIdentifier(node) {
  if (!node || typeof node !== "object") return false;
  if (node.type === "Identifier") {
    return isMoneyName(node.name);
  }
  if (node.type === "MemberExpression") {
    return (
      nodeContainsMoneyIdentifier(node.object) ||
      (!node.computed && node.property.type === "Identifier" && isMoneyName(node.property.name))
    );
  }
  if (node.type === "BinaryExpression" || node.type === "LogicalExpression") {
    return nodeContainsMoneyIdentifier(node.left) || nodeContainsMoneyIdentifier(node.right);
  }
  if (node.type === "UnaryExpression") {
    return nodeContainsMoneyIdentifier(node.argument);
  }
  if (node.type === "CallExpression") {
    return (
      nodeContainsMoneyIdentifier(node.callee) ||
      node.arguments.some((arg) => nodeContainsMoneyIdentifier(arg))
    );
  }
  if (node.type === "TSAsExpression" || node.type === "TSTypeAssertion") {
    return nodeContainsMoneyIdentifier(node.expression);
  }
  return false;
}

function getAssignedMoneyTarget(node) {
  const parent = node.parent;
  if (!parent) return false;
  if (parent.type === "VariableDeclarator" && parent.id.type === "Identifier") {
    return isMoneyName(parent.id.name);
  }
  if (parent.type === "AssignmentExpression") {
    return nodeContainsMoneyIdentifier(parent.left);
  }
  return false;
}

function isFloatLiteral(node) {
  return (
    node &&
    node.type === "Literal" &&
    typeof node.value === "number" &&
    !Number.isInteger(node.value)
  );
}

function collectPlusParts(node) {
  if (!node) return { strings: [], hasDynamic: false };
  if (node.type === "BinaryExpression" && node.operator === "+") {
    const left = collectPlusParts(node.left);
    const right = collectPlusParts(node.right);
    return {
      strings: [...left.strings, ...right.strings],
      hasDynamic: left.hasDynamic || right.hasDynamic,
    };
  }
  if (node.type === "Literal" && typeof node.value === "string") {
    return { strings: [node.value], hasDynamic: false };
  }
  if (node.type === "TemplateLiteral" && node.expressions.length === 0) {
    return { strings: [node.quasis.map((q) => q.value.raw).join("")], hasDynamic: false };
  }
  return { strings: [" __EXPR__ "], hasDynamic: true };
}

const noDirectDateRule = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow direct Date calls outside the Clock service (AGENTS.md rule 5).",
    },
    schema: [],
  },
  create(context) {
    const normalizedPath = context.filename.replaceAll("\\", "/");
    if (CLOCK_FILE_PATTERN.test(normalizedPath)) {
      return {};
    }

    return {
      NewExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "Date") {
          context.report({
            node,
            message:
              "Direct new Date() is forbidden outside the Clock service. Inject Clock instead.",
          });
        }
      },
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "Date") {
          context.report({
            node,
            message:
              "Direct Date() call is forbidden outside the Clock service. Inject Clock instead.",
          });
          return;
        }
        if (
          node.callee.type === "MemberExpression" &&
          node.callee.object.type === "Identifier" &&
          node.callee.object.name === "Date"
        ) {
          context.report({
            node,
            message:
              "Direct Date.* call is forbidden outside the Clock service. Inject Clock instead.",
          });
        }
      },
    };
  },
};

const noFloatMoneyRule = {
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow floating-point literals and Number/Math float operations on money values (AGENTS.md rule 1).",
    },
    schema: [],
  },
  create(context) {
    return {
      VariableDeclarator(node) {
        if (
          node.id.type === "Identifier" &&
          isMoneyName(node.id.name) &&
          isFloatLiteral(node.init)
        ) {
          context.report({
            node: node.init,
            message: "Floating-point money literal is forbidden. Store integer paisa via Money.",
          });
        }
      },
      AssignmentExpression(node) {
        if (nodeContainsMoneyIdentifier(node.left) && isFloatLiteral(node.right)) {
          context.report({
            node: node.right,
            message: "Floating-point money assignment is forbidden. Store integer paisa via Money.",
          });
        }
      },
      CallExpression(node) {
        const assignedToMoney = getAssignedMoneyTarget(node);

        if (
          node.callee.type === "Identifier" &&
          (node.callee.name === "parseFloat" || node.callee.name === "Number")
        ) {
          const hasMoneyArg = node.arguments.some((arg) => nodeContainsMoneyIdentifier(arg));
          if (assignedToMoney || hasMoneyArg) {
            context.report({
              node,
              message: `${node.callee.name}() is forbidden on money values. Use integer paisa Money helpers.`,
            });
          }
          return;
        }

        if (
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.type === "Identifier"
        ) {
          const prop = node.callee.property.name;
          if (
            (prop === "toFixed" || prop === "toPrecision") &&
            (assignedToMoney || nodeContainsMoneyIdentifier(node.callee.object))
          ) {
            context.report({
              node,
              message: `.${prop}() is forbidden on money values. Format Money through domain formatters.`,
            });
            return;
          }

          if (
            node.callee.object.type === "Identifier" &&
            node.callee.object.name === "Math" &&
            (prop === "round" || prop === "floor" || prop === "ceil" || prop === "trunc")
          ) {
            const hasMoneyArg = node.arguments.some((arg) => nodeContainsMoneyIdentifier(arg));
            if (assignedToMoney || hasMoneyArg) {
              context.report({
                node,
                message: `Math.${prop}() is forbidden on money values. Use exact integer half-up helpers in packages/domain.`,
              });
            }
          }
        }
      },
      BinaryExpression(node) {
        if (node.operator !== "/" && node.operator !== "*") return;
        const leftIsMoney = nodeContainsMoneyIdentifier(node.left);
        const rightIsMoney = nodeContainsMoneyIdentifier(node.right);
        if (!leftIsMoney && !rightIsMoney) return;

        if (node.operator === "/" || isFloatLiteral(node.left) || isFloatLiteral(node.right)) {
          context.report({
            node,
            message:
              "Floating-point multiplication or division on money is forbidden. Use integer paisa Money helpers.",
          });
        }
      },
    };
  },
};

const noStringBuiltSqlRule = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow string-built or interpolated raw SQL queries (Blueprint 4.4).",
    },
    schema: [],
  },
  create(context) {
    return {
      TemplateLiteral(node) {
        if (node.expressions.length === 0) return;
        const reconstructed = node.quasis.map((q) => q.value.raw).join(" __EXPR__ ");
        if (SQL_STATEMENT_PATTERN.test(reconstructed) || SQL_PREFIX_PATTERN.test(reconstructed)) {
          context.report({
            node,
            message:
              "Interpolated SQL string detected. Use parameterized queries or Kysely query builders.",
          });
        }
      },
      BinaryExpression(node) {
        if (node.operator !== "+") return;
        if (
          node.parent &&
          node.parent.type === "BinaryExpression" &&
          node.parent.operator === "+"
        ) {
          return;
        }
        const { strings, hasDynamic } = collectPlusParts(node);
        if (!hasDynamic) return;
        const combined = strings.join("");
        if (SQL_STATEMENT_PATTERN.test(combined) || SQL_PREFIX_PATTERN.test(combined)) {
          context.report({
            node,
            message:
              "Concatenated SQL string detected. Use parameterized queries or Kysely query builders.",
          });
        }
      },
      CallExpression(node) {
        if (
          node.callee.type === "MemberExpression" &&
          !node.callee.computed &&
          node.callee.property.type === "Identifier" &&
          node.callee.property.name === "raw"
        ) {
          const firstArg = node.arguments[0];
          if (
            firstArg &&
            ((firstArg.type === "TemplateLiteral" && firstArg.expressions.length > 0) ||
              (firstArg.type === "BinaryExpression" && firstArg.operator === "+"))
          ) {
            context.report({
              node,
              message:
                "Dynamic string passed to .raw(). Use bound parameters instead of string building.",
            });
          }
        }
      },
    };
  },
};

const martPosPlugin = {
  meta: {
    name: "eslint-plugin-mart-pos",
    version: "0.0.0",
  },
  rules: {
    "no-direct-date": noDirectDateRule,
    "no-float-money": noFloatMoneyRule,
    "no-string-built-sql": noStringBuiltSqlRule,
  },
};

export default martPosPlugin;
