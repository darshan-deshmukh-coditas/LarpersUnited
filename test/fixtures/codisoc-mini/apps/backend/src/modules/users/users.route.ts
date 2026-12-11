import { Router, type Request, type Response } from "express";
import { addUser, getUser, getAllUsers } from "./users.service.js";

export const usersRouter = Router();

usersRouter.get("/", async (_req: Request, res: Response) => {
  res.json(await getAllUsers());
});

usersRouter.get("/:id", async (req: Request, res: Response) => {
  res.json(await getUser(req.params["id"] ?? ""));
});

usersRouter.post("/", async (req: Request, res: Response) => {
  const body = req.body as { name: string };
  res.status(201).json(await addUser(body.name));
});
