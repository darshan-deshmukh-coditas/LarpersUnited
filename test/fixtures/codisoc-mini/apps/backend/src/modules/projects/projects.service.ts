import { createProject, findProject, listProjects } from "./projects.repo.js";

export async function getAllProjects(): Promise<unknown[]> {
  return listProjects();
}

export async function getProject(id: string): Promise<unknown> {
  const found = await findProject(id);
  if (found === null) throw new Error("Project not found");
  return found;
}

export async function addProject(name: string): Promise<unknown> {
  return createProject({ name });
}
