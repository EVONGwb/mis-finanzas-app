export function Table({ headers, children }) {
  if (!headers) {
    return (
      <div className="app-table-wrap" style={{ width: "100%", overflowX: "auto", borderRadius: "12px", border: "1px solid var(--color-border)" }}>
        <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, minWidth: "600px" }}>
          {children}
        </table>
      </div>
    );
  }

  return (
    <div className="app-table-wrap" style={{ width: "100%", overflowX: "auto", borderRadius: "12px", border: "1px solid var(--color-border)" }}>
      <table style={{ width: "100%", borderCollapse: "separate", borderSpacing: 0, minWidth: "600px" }}>
        <thead>
          <tr style={{ backgroundColor: "var(--color-surface-hover)" }}>
            {headers.map((h, i) => (
              <th key={i} style={{
                padding: "0.8rem 1rem",
                textAlign: "left",
                fontSize: "0.75rem",
                fontWeight: 600,
                color: "var(--color-text-secondary)",
                textTransform: "uppercase",
                letterSpacing: "0.05em",
                borderBottom: "1px solid var(--color-border)",
                whiteSpace: "nowrap"
              }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {children}
        </tbody>
      </table>
    </div>
  );
}

export function TableRow({ children }) {
  return (
    <tr className="app-table-row" style={{
      transition: "background-color 0.1s"
    }}
    onMouseOver={(e) => e.currentTarget.style.backgroundColor = "var(--color-surface-hover)"}
    onMouseOut={(e) => e.currentTarget.style.backgroundColor = "transparent"}
    >
      {children}
    </tr>
  );
}

export function TableCell({ children, className = "", align = "left" }) {
  return (
    <td className={`app-table-cell ${className}`.trim()} style={{
      padding: "0.8rem 1rem",
      fontSize: "0.875rem",
      color: "var(--color-text)",
      borderBottom: "1px solid var(--color-border)",
      textAlign: align,
      verticalAlign: "middle"
    }}>
      {children}
    </td>
  );
}
