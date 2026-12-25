import { TableBox } from "../TableBox.tsx";

type Props = { columns: string[]; rows: string[][] };

export function Table({ columns, rows }: Props) {
  return (
    <TableBox>
      <table className="num">
        <thead>
          <tr>
            {columns.map((column, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: static rows
              <th key={i} scope="col">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, r) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static rows
            <tr key={r}>
              {row.map((cell, i) =>
                i === 0 ? (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static cells
                  <th key={i} scope="row">
                    {cell}
                  </th>
                ) : (
                  // biome-ignore lint/suspicious/noArrayIndexKey: static cells
                  <td key={i}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </TableBox>
  );
}

/** The "show as table" view of a drawn chart. */
export function DataTable(props: Props) {
  return (
    <details className="cap">
      <summary className="fold">Tablo olarak göster</summary>
      <Table {...props} />
    </details>
  );
}
