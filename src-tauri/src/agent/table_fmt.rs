use serde_json::{Map, Value};

pub const MAX_SQL_ROWS: usize = 200;

pub fn sql_row_limit(args: &Value) -> usize {
    args.get("max_rows").and_then(Value::as_u64)
        .unwrap_or(MAX_SQL_ROWS as u64).clamp(1, MAX_SQL_ROWS as u64) as usize
}

const MAX_CELL_CHARS: usize = 120;

pub fn val_to_cell_str(v: Option<&Value>) -> String {
    let raw = match v {
        None | Some(Value::Null) => "NULL".to_string(),
        Some(Value::String(s)) => s.replace('\r', "").replace('\n', " ↵ "),
        Some(Value::Bool(b)) => if *b { "true" } else { "false" }.to_string(),
        Some(Value::Number(n)) => n.to_string(),
        Some(other) => other.to_string().replace('\r', "").replace('\n', " ↵ "),
    };
    if raw.chars().count() > MAX_CELL_CHARS {
        let short: String = raw.chars().take(MAX_CELL_CHARS).collect();
        format!("{}...", short)
    } else {
        raw
    }
}

pub fn format_mysql_table(
    columns: &[String],
    rows: &[Map<String, Value>],
    total_fetched: usize,
    max_rows: usize,
) -> String {
    if columns.is_empty() {
        return "Empty set (0 rows)".to_string();
    }

    let shown_rows = if rows.len() > max_rows {
        &rows[..max_rows]
    } else {
        rows
    };

    let mut widths: Vec<usize> = columns
        .iter()
        .map(|c| c.chars().count().max(1))
        .collect();

    let mut matrix: Vec<Vec<String>> = Vec::with_capacity(shown_rows.len());
    for r in shown_rows {
        let mut line_cells = Vec::with_capacity(columns.len());
        for (i, col) in columns.iter().enumerate() {
            let cell = val_to_cell_str(r.get(col));
            let w = cell.chars().count();
            if w > widths[i] {
                widths[i] = w;
            }
            line_cells.push(cell);
        }
        matrix.push(line_cells);
    }

    let build_sep = |widths: &[usize]| -> String {
        let mut s = String::from("+");
        for w in widths {
            s.push_str(&"-".repeat(w + 2));
            s.push('+');
        }
        s
    };

    let build_row = |cells: &[String], widths: &[usize]| -> String {
        let mut s = String::from("|");
        for (i, cell) in cells.iter().enumerate() {
            let pad = widths[i].saturating_sub(cell.chars().count());
            s.push(' ');
            s.push_str(cell);
            s.push_str(&" ".repeat(pad + 1));
            s.push('|');
        }
        s
    };

    let sep = build_sep(&widths);
    let mut out = String::new();
    out.push_str(&sep);
    out.push('\n');
    out.push_str(&build_row(columns, &widths));
    out.push('\n');
    out.push_str(&sep);
    out.push('\n');

    for row_cells in &matrix {
        out.push_str(&build_row(row_cells, &widths));
        out.push('\n');
    }
    out.push_str(&sep);

    if total_fetched > shown_rows.len() {
        out.push_str(&format!(
            "\n({} rows shown, truncated at {} rows limit)",
            shown_rows.len(),
            max_rows
        ));
    } else {
        out.push_str(&format!("\n({} rows in set)", shown_rows.len()));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn mysql_and_postgres_share_preview_bounds() {
        assert_eq!(sql_row_limit(&json!({})), 200);
        assert_eq!(sql_row_limit(&json!({"max_rows":0})), 1);
        assert_eq!(sql_row_limit(&json!({"max_rows":16})), 16);
        assert_eq!(sql_row_limit(&json!({"max_rows":99999})), 200);
    }
}
