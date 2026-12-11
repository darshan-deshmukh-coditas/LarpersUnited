import type { MouseEventHandler, ReactNode } from "react";

/** Sealed: no className, style, asChild or render. */
interface Aria {
  "aria-label"?: string;
  "aria-labelledby"?: string;
}

export interface SunsetProviderProps {
  theme?: "light" | "dark" | "system";
  contrast?: "aa" | "default";
  navigate?: (to: string) => void;
  children?: ReactNode;
}
export function SunsetProvider(props: SunsetProviderProps): ReactNode;
export function useSunsetPortalContainer(): HTMLElement | null;

export interface ButtonProps extends Aria {
  variant?: "default" | "secondary" | "destructive";
  size?: "sm" | "default" | "lg";
  fullWidth?: boolean;
  square?: boolean;
  noHover?: boolean;
  href?: string;
  target?: string;
  rel?: string;
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: MouseEventHandler<HTMLElement>;
  children?: ReactNode;
}
export function Button(props: ButtonProps): ReactNode;
export function Link(props: { href: string; children?: ReactNode }): ReactNode;

export function Page(props: { children?: ReactNode }): ReactNode;
export function PageHeader(props: { title: string; description?: string; children?: ReactNode }): ReactNode;
export function Section(props: { title?: string; level?: 2 | 3 | 4; children?: ReactNode }): ReactNode;
export function Stack(props: { children?: ReactNode }): ReactNode;

export function Dialog(props: {
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  children?: ReactNode;
}): ReactNode;
export function DialogTrigger(props: { children?: ReactNode }): ReactNode;
export function DialogContent(props: { children?: ReactNode }): ReactNode;
export function DialogTitle(props: { children?: ReactNode }): ReactNode;
export function DialogFooter(props: { children?: ReactNode }): ReactNode;
export function DialogClose(props: { children?: ReactNode }): ReactNode;
