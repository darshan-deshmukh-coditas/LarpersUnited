import { UserModel } from "./users.schema.js";

export async function listUsers(): Promise<unknown[]> {
  return UserModel.findAll();
}

export async function findUser(id: string): Promise<unknown> {
  return UserModel.findByPk(id);
}

export async function createUser(values: { name: string }): Promise<unknown> {
  return UserModel.create(values);
}
