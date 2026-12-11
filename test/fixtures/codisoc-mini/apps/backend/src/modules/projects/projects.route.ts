import { Router, type Request, type Response } from "express";
import { addProject, getProject, getAllProjects } from "./projects.service.js";

export const projectsRouter = Router();

projectsRouter.get("/", async (_req: Request, res: Response) => {
  res.json(await getAllProjects());
});

projectsRouter.get("/:id", async (req: Request, res: Response) => {
  res.json(await getProject(req.params["id"] ?? ""));
});

projectsRouter.post("/", async (req: Request, res: Response) => {
  const body = req.body as { name: string };
  res.status(201).json(await addProject(body.name));
});
