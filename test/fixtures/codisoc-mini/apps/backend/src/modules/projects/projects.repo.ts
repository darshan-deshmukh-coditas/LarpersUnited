import { ProjectModel } from "./projects.schema.js";

export async function listProjects(): Promise<unknown[]> {
  return ProjectModel.findAll();
}

export async function findProject(id: string): Promise<unknown> {
  return ProjectModel.findByPk(id);
}

export async function createProject(values: { name: string }): Promise<unknown> {
  return ProjectModel.create(values);
}
