import { createUser, findUser, listUsers } from "./users.repo.js";

export async function getAllUsers(): Promise<unknown[]> {
  return listUsers();
}

export async function getUser(id: string): Promise<unknown> {
  const found = await findUser(id);
  if (found === null) throw new Error("User not found");
  return found;
}

export async function addUser(name: string): Promise<unknown> {
  return createUser({ name });
}
