import express from "express";
import { projectsRouter } from "./modules/projects/projects.route.js";
import { usersRouter } from "./modules/users/users.route.js";

export const app = express();
app.use("/api/users", usersRouter);
app.use("/api/projects", projectsRouter);
