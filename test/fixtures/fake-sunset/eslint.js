// Fake `@coditas-ai/sunset-ui/eslint`: the 9 error rules and 3 warning rules named in spec §7d,
// with simple implementations. The real plugin is richer; the names and severities are the same.
const PKG = /^@coditas-ai\/sunset-ui(\/|$)/;
const SEALED = new Set(["className", "style", "asChild", "render"]);
const FOREIGN =
  /^(@mui\/|@emotion\/|antd($|\/)|@ant-design\/|@chakra-ui\/|react-bootstrap|bootstrap|@radix-ui\/|@headlessui\/|@mantine\/|lucide-react|react-icons|@heroicons\/|@fortawesome\/|@tabler\/icons|@shadcn\/|@\/components\/ui)/;
const GLYPHS = new Set([
  "Check",
  "X",
  "CaretDown",
  "CaretUp",
  "CaretLeft",
  "CaretRight",
  "ArrowRight",
  "ArrowLeft",
  "Spinner",
]);

const nameOf = (opening) => (opening.name.type === "JSXIdentifier" ? opening.name.name : undefined);
const attrName = (attr) =>
  attr.type === "JSXAttribute" && attr.name.type === "JSXIdentifier" ? attr.name.name : undefined;
const text = (node) => (node.type === "Literal" && typeof node.value === "string" ? node.value : undefined);

/** Local names of everything imported from the package (`sunset`) or from Phosphor (`phosphor`). */
function trackImports(context) {
  const sunset = new Set();
  const phosphor = new Map();
  return {
    sunset,
    phosphor,
    visitor: {
      ImportDeclaration(node) {
        const from = String(node.source.value);
        for (const spec of node.specifiers) {
          if (PKG.test(from)) sunset.add(spec.local.name);
          if (from === "@phosphor-icons/react" && spec.type === "ImportSpecifier") {
            phosphor.set(spec.local.name, spec.imported.name);
          }
        }
      },
    },
  };
}

function rule(description, build) {
  return {
    meta: { type: "problem", docs: { description }, schema: [], messages: { m: "{{ message }}" } },
    create: build,
  };
}
const report = (context, node, message) => context.report({ node, messageId: "m", data: { message } });

const rules = {
  "no-seal-bypass": rule("No className, style, asChild or render on a Sunset component", (context) => {
    const t = trackImports(context);
    return {
      ...t.visitor,
      JSXOpeningElement(node) {
        const name = nameOf(node);
        if (name === undefined || !t.sunset.has(name)) return;
        for (const attr of node.attributes) {
          const a = attrName(attr);
          if (a !== undefined && SEALED.has(a))
            report(context, attr, `<${name}> is sealed: '${a}' is not allowed.`);
        }
      },
    };
  }),
  "no-raw-color": rule("No raw colours", (context) => {
    const colour = /(?:^|[\s:(,'"])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b|\b(?:rgba?|hsla?)\(/i;
    return {
      Literal(node) {
        const value = text(node);
        if (value === undefined || node.parent.type === "ImportDeclaration") return;
        if (
          node.parent.type === "JSXAttribute" &&
          ["href", "id", "htmlFor", "to"].includes(attrName(node.parent))
        )
          return;
        if (colour.test(value)) report(context, node, `Raw colour in '${value}'. Use a Sunset token.`);
      },
    };
  }),
  "no-arbitrary-values": rule("No arbitrary Tailwind values", (context) => {
    const arbitrary = /(?:^|\s)[\w:!-]+-\[[^\]]+\]/;
    return {
      JSXAttribute(node) {
        if (attrName(node) !== "className" || node.value === null) return;
        const value = node.value.type === "Literal" ? text(node.value) : undefined;
        if (value !== undefined && arbitrary.test(value))
          report(context, node, `Arbitrary value in className '${value}'.`);
      },
    };
  }),
  "no-token-override": rule("Never set --sunset-* or --sn-* variables", (context) => {
    const set = /--(?:sunset|sn)-[\w-]+\s*:/;
    const bare = /^--(?:sunset|sn)-/;
    return {
      Literal(node) {
        const value = text(node);
        if (value === undefined) return;
        const isKey = node.parent.type === "Property" && node.parent.key === node;
        const isSetProperty =
          node.parent.type === "CallExpression" && node.parent.callee.property?.name === "setProperty";
        if (set.test(value) || (isKey && bare.test(value)) || (isSetProperty && bare.test(value))) {
          report(context, node, `Sets a Sunset token: '${value}'.`);
        }
      },
    };
  }),
  "no-foreign-ui-imports": rule("No other UI kit or icon set", (context) => ({
    ImportDeclaration(node) {
      const from = String(node.source.value);
      if (FOREIGN.test(from)) report(context, node, `'${from}' is not part of Sunset UI.`);
    },
  })),
  "require-provider": rule("The app root renders inside SunsetProvider", (context) => {
    let provider = false;
    const roots = [];
    return {
      JSXOpeningElement(node) {
        if (nameOf(node) === "SunsetProvider") provider = true;
      },
      CallExpression(node) {
        const callee = node.callee;
        if (
          callee.type === "MemberExpression" &&
          callee.property.name === "render" &&
          node.arguments[0]?.type === "JSXElement"
        ) {
          roots.push(node);
        }
      },
      "Program:exit"() {
        if (!provider)
          for (const root of roots) report(context, root, "Render the app inside <SunsetProvider>.");
      },
    };
  }),
  "controlled-pair": rule("A controlled prop needs its handler", (context) => {
    const t = trackImports(context);
    const pairs = [
      ["checked", "onCheckedChange"],
      ["value", "onValueChange"],
      ["open", "onOpenChange"],
    ];
    return {
      ...t.visitor,
      JSXOpeningElement(node) {
        const name = nameOf(node);
        if (name === undefined || !t.sunset.has(name)) return;
        const have = new Set(node.attributes.map(attrName));
        for (const [prop, handler] of pairs) {
          if (have.has(prop) && !have.has(handler)) report(context, node, `'${prop}' needs '${handler}'.`);
        }
      },
    };
  }),
  "trigger-child": rule("No own button, a or input inside a Trigger", (context) => {
    const t = trackImports(context);
    return {
      ...t.visitor,
      JSXElement(node) {
        const name = nameOf(node.openingElement);
        if (name === undefined || !t.sunset.has(name) || !name.endsWith("Trigger")) return;
        for (const child of node.children) {
          if (
            child.type === "JSXElement" &&
            ["button", "a", "input"].includes(nameOf(child.openingElement))
          ) {
            report(
              context,
              child,
              `Put the text in <${name}>, not an own <${nameOf(child.openingElement)}>.`,
            );
          }
        }
      },
    };
  }),
  "overlay-stacking": rule("No dialog on a dialog or drawer on a drawer", (context) => {
    const t = trackImports(context);
    const stack = [];
    const overlay = (node) => {
      const name = nameOf(node.openingElement);
      return name !== undefined && t.sunset.has(name) && (name === "Dialog" || name === "Drawer")
        ? name
        : undefined;
    };
    return {
      ...t.visitor,
      JSXElement(node) {
        const name = overlay(node);
        if (name === undefined) return;
        if (stack.includes(name)) report(context, node, `A ${name} inside a ${name}.`);
        stack.push(name);
      },
      "JSXElement:exit"(node) {
        if (overlay(node) !== undefined) stack.pop();
      },
    };
  }),
  "icon-weight": rule("Picture icons are duotone, glyphs use the default weight", (context) => {
    const t = trackImports(context);
    return {
      ...t.visitor,
      JSXOpeningElement(node) {
        const name = nameOf(node);
        const icon = name === undefined ? undefined : t.phosphor.get(name);
        if (icon === undefined) return;
        const weight = node.attributes.find((a) => attrName(a) === "weight");
        if (GLYPHS.has(icon) && weight !== undefined)
          report(context, node, `${icon} is a glyph: use the default weight.`);
        if (!GLYPHS.has(icon) && weight === undefined)
          report(context, node, `${icon} is a picture icon: use weight="duotone".`);
      },
    };
  }),
  "no-own-gap": rule("No own gap", (context) => ({
    JSXAttribute(node) {
      const value =
        attrName(node) === "className" && node.value?.type === "Literal" ? text(node.value) : undefined;
      if (value !== undefined && /(?:^|\s)gap(?:-[xy])?-/.test(value))
        report(context, node, `Own gap in className '${value}'.`);
    },
  })),
  "card-size": rule("No card heights or widths", (context) => {
    const t = trackImports(context);
    return {
      ...t.visitor,
      JSXOpeningElement(node) {
        if (nameOf(node) !== "Card" || !t.sunset.has("Card")) return;
        for (const attr of node.attributes) {
          if (["width", "height", "minHeight", "maxWidth"].includes(attrName(attr)))
            report(context, attr, "Cards have no own size.");
        }
      },
    };
  }),
};

const WARNINGS = new Set(["icon-weight", "no-own-gap", "card-size"]);
const plugin = { meta: { name: "sunset" }, rules };

export default {
  ...plugin,
  configs: {
    recommended: {
      plugins: { sunset: plugin },
      rules: Object.fromEntries(
        Object.keys(rules).map((name) => [`sunset/${name}`, WARNINGS.has(name) ? "warn" : "error"]),
      ),
    },
  },
};
