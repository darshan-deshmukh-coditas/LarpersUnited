import { createElement as h, createContext, useContext, useId, useState } from "react";
import { createPortal } from "react-dom";
import { SunsetProvider, useMaybeSunsetContext, useSunsetNavigate } from "./provider.js";

export { SunsetProvider };

const SEALED = ["className", "style", "asChild", "render"];

/** The real library drops these props and warns once per component in development. */
function seal(name, props) {
  const dropped = SEALED.filter((key) => key in props);
  if (dropped.length > 0) {
    console.warn(`[sunset-ui] <${name}> doesn't accept ${dropped.join(", ")}; dropped.`);
  }
}

export function Button(props) {
  seal("Button", props);
  const {
    variant = "default",
    fullWidth,
    square,
    noHover,
    href,
    target,
    rel,
    type = "button",
    children,
  } = props;
  const common = {
    className: "sn-button",
    "data-variant": variant,
    "data-full-width": fullWidth === true ? "true" : undefined,
    "data-square": square === true ? "true" : undefined,
    "data-no-hover": noHover === true ? "true" : undefined,
    "aria-label": props["aria-label"],
    onClick: props.onClick,
  };
  if (href !== undefined) return h("a", { ...common, href, target, rel }, children);
  return h("button", { ...common, type, disabled: props.disabled }, children);
}

export function Link(props) {
  seal("Link", props);
  const navigate = useSunsetNavigate();
  const { href, children } = props;
  const onClick = (event) => {
    if (navigate === undefined || href.startsWith("http") || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    navigate(href);
  };
  return h("a", { className: "sn-link", href, onClick }, children);
}

export function Page(props) {
  seal("Page", props);
  return h("main", { className: "sn-page" }, props.children);
}

export function PageHeader({ title, description, children, ...rest }) {
  seal("PageHeader", rest);
  return h(
    "header",
    null,
    h("h1", null, title),
    description === undefined ? null : h("p", null, description),
    children,
  );
}

export function Section({ title, level = 2, children, ...rest }) {
  seal("Section", rest);
  return h(
    "section",
    { className: "sn-section" },
    title === undefined ? null : h(`h${String(level)}`, null, title),
    children,
  );
}

export function Stack({ children, ...rest }) {
  seal("Stack", rest);
  return h("div", { className: "sn-stack" }, children);
}

const DialogContext = createContext(null);

export function Dialog({ open, defaultOpen = false, onOpenChange, children }) {
  const [inner, setInner] = useState(defaultOpen);
  const isOpen = open ?? inner;
  const setOpen = (next) => {
    if (open === undefined) setInner(next);
    onOpenChange?.(next);
  };
  const titleId = useId();
  return h(DialogContext.Provider, { value: { isOpen, setOpen, titleId } }, children);
}

export function DialogTrigger({ children }) {
  const dialog = useContext(DialogContext);
  return h(Button, { onClick: () => dialog.setOpen(true) }, children);
}

/** Throws when it opens outside a SunsetProvider: the real one throws on every render. */
export function DialogContent({ children, ...rest }) {
  seal("DialogContent", rest);
  const dialog = useContext(DialogContext);
  const sunset = useMaybeSunsetContext();
  if (!dialog.isOpen) return null;
  if (sunset === null)
    throw new Error("[sunset-ui] <DialogContent> must be rendered inside <SunsetProvider>.");
  const { container } = sunset;
  const body = h(
    "div",
    null,
    h("div", { className: "sn-overlay", onClick: () => dialog.setOpen(false) }),
    h(
      "div",
      { className: "sn-dialog", role: "dialog", "aria-modal": "true", "aria-labelledby": dialog.titleId },
      children,
    ),
  );
  return container === null ? body : createPortal(body, container);
}

export function DialogTitle({ children }) {
  const dialog = useContext(DialogContext);
  return h("h2", { id: dialog.titleId }, children);
}

export function DialogFooter({ children }) {
  return h("div", { className: "sn-dialog-footer" }, children);
}

export function DialogClose({ children }) {
  const dialog = useContext(DialogContext);
  return h(Button, { variant: "secondary", onClick: () => dialog.setOpen(false) }, children);
}
