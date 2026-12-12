import type { Server } from "node:http";

export interface EmailAccount {
  email: string;
  name?: string;
  /** From `hashPassword`. */
  passwordHash: string;
}

export interface LoginAppOptions {
  /** `false` builds the broken copy used by login-no-state. */
  checkState?: boolean;
  /** Adds email and password sign-in next to Potato SSO. */
  emailLogin?: { accounts: EmailAccount[]; secret?: string };
}

export function createLoginApp(options?: LoginAppOptions): Server;
export function hashPassword(password: string): string;
