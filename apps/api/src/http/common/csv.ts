export function csv(rows: unknown[][]) {
  return (
    rows
      .map((row) =>
        row
          .map((cell) => {
            const text = cell instanceof Date ? cell.toISOString() : String(cell ?? "");
            const prefix = /^[\s]*[+@=-]/.test(text) && !/^-\d+$/.test(text) ? "'" : "";

            return `"${prefix}${text.replaceAll('"', '""')}"`;
          })
          .join(","),
      )
      .join("\r\n") + "\r\n"
  );
}
