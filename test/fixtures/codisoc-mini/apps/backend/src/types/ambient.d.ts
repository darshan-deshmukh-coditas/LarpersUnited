// Minimal stand-ins so the fixture typechecks with no node_modules installed.
declare module "express" {
  export interface Request {
    params: Record<string, string>;
    body: unknown;
  }
  export interface Response {
    json(body: unknown): Response;
    status(code: number): Response;
  }
  export type Handler = (req: Request, res: Response) => void | Promise<void>;
  export interface Router {
    get(path: string, ...handlers: Handler[]): Router;
    post(path: string, ...handlers: Handler[]): Router;
    put(path: string, ...handlers: Handler[]): Router;
    delete(path: string, ...handlers: Handler[]): Router;
    use(path: string, router: Router): Router;
  }
  export function Router(): Router;
  export default function express(): Router & { listen(port: number): void };
}

declare module "sequelize" {
  export const DataTypes: { STRING: string; INTEGER: string; UUID: string };
  export class Model {
    static init(
      attributes: Record<string, unknown>,
      options: { sequelize: Sequelize; tableName: string },
    ): void;
    static findAll(options?: unknown): Promise<unknown[]>;
    static findByPk(id: string): Promise<unknown>;
    static create(values: unknown): Promise<unknown>;
  }
  export class Sequelize {
    constructor(url: string);
    define(name: string, attributes: Record<string, unknown>): typeof Model;
  }
}
