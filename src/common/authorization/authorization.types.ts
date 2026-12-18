import type { Request } from "express";

export interface AuthenticatedPrincipal {
  id: string;
  email: string;
  roles: string[];
  permissions: string[];
}

export type AuthenticatedRequest = Request & {
  user?: AuthenticatedPrincipal;
};
