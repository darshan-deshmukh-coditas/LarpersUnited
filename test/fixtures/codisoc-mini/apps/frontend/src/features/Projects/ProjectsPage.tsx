import { ProjectsTable, type ProjectRow } from "./columns/ProjectsTable";

const rows: ProjectRow[] = [{ id: "1", name: "Factory" }];

export default function ProjectsPage() {
  return (
    <main>
      <h1>Projects</h1>
      <ProjectsTable rows={rows} />
    </main>
  );
}
