export interface ProjectRow {
  id: string;
  name: string;
}

export function ProjectsTable({ rows }: { rows: ProjectRow[] }) {
  return (
    <table>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <td>{row.name}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
