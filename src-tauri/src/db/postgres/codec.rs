use crate::db::utils::bytes_to_utf8_or_hex;
use serde_json::{json, Value};
use std::error::Error;
use tokio_postgres::types::{FromSql, Type};
use tokio_postgres::Row;

pub(crate) struct PgAnyValue(pub(crate) Value);

pub(crate) fn decode_pg_numeric(raw: &[u8]) -> Option<String> {
    if raw.len() < 8 {
        return None;
    }
    let ndigits = u16::from_be_bytes([raw[0], raw[1]]) as usize;
    let weight = i16::from_be_bytes([raw[2], raw[3]]) as i32;
    let sign = u16::from_be_bytes([raw[4], raw[5]]);
    let dscale = u16::from_be_bytes([raw[6], raw[7]]) as usize;
    if sign == 0xC000 {
        return Some("NaN".to_string());
    }
    if raw.len() < 8 + ndigits * 2 {
        return None;
    }
    if ndigits == 0 {
        if dscale > 0 {
            return Some(format!("0.{}", "0".repeat(dscale)));
        }
        return Some("0".to_string());
    }
    let mut digits = Vec::with_capacity(ndigits);
    for i in 0..ndigits {
        let off = 8 + i * 2;
        digits.push(u16::from_be_bytes([raw[off], raw[off + 1]]));
    }

    let mut out = String::new();
    if sign == 0x4000 {
        out.push('-');
    }

    if weight < 0 {
        out.push('0');
    } else {
        for idx in 0..=weight {
            let d = digits.get(idx as usize).copied().unwrap_or(0);
            if idx == 0 {
                out.push_str(&d.to_string());
            } else {
                out.push_str(&format!("{:04}", d));
            }
        }
    }

    if dscale > 0 {
        out.push('.');
        let mut frac = String::new();
        for idx in (weight + 1)..(weight + 1 + ((dscale as i32 + 3) / 4)) {
            if idx < 0 {
                frac.push_str("0000");
            } else {
                let d = digits.get(idx as usize).copied().unwrap_or(0);
                frac.push_str(&format!("{:04}", d));
            }
        }
        frac.truncate(dscale);
        while frac.len() < dscale {
            frac.push('0');
        }
        out.push_str(&frac);
    }

    Some(out)
}

impl<'a> FromSql<'a> for PgAnyValue {
    fn from_sql(ty: &Type, raw: &'a [u8]) -> Result<Self, Box<dyn Error + Sync + Send>> {
        if *ty == Type::BOOL {
            let b = bool::from_sql(ty, raw)?;
            return Ok(PgAnyValue(Value::Bool(b)));
        }
        if *ty == Type::INT2 {
            let v = i16::from_sql(ty, raw)?;
            return Ok(PgAnyValue(json!(v)));
        }
        if *ty == Type::INT4 {
            let v = i32::from_sql(ty, raw)?;
            return Ok(PgAnyValue(json!(v)));
        }
        if *ty == Type::INT8 {
            let v = i64::from_sql(ty, raw)?;
            return Ok(PgAnyValue(json!(v)));
        }
        if *ty == Type::OID {
            let v = u32::from_sql(ty, raw)?;
            return Ok(PgAnyValue(json!(v)));
        }
        if *ty == Type::FLOAT4 {
            let v = f32::from_sql(ty, raw)?;
            return Ok(PgAnyValue(json!(v)));
        }
        if *ty == Type::FLOAT8 {
            let v = f64::from_sql(ty, raw)?;
            return Ok(PgAnyValue(json!(v)));
        }
        if *ty == Type::NUMERIC {
            if let Some(s) = decode_pg_numeric(raw) {
                return Ok(PgAnyValue(Value::String(s)));
            }
        }
        if *ty == Type::TIMESTAMP {
            if let Ok(dt) = chrono::NaiveDateTime::from_sql(ty, raw) {
                return Ok(PgAnyValue(Value::String(
                    dt.format("%Y-%m-%d %H:%M:%S%.6f").to_string(),
                )));
            }
        }
        if *ty == Type::TIMESTAMPTZ {
            if let Ok(dt) = chrono::DateTime::<chrono::Utc>::from_sql(ty, raw) {
                return Ok(PgAnyValue(Value::String(
                    dt.with_timezone(&chrono::Local)
                        .format("%Y-%m-%d %H:%M:%S%.6f%:z")
                        .to_string(),
                )));
            }
        }
        if *ty == Type::DATE {
            if let Ok(d) = chrono::NaiveDate::from_sql(ty, raw) {
                return Ok(PgAnyValue(Value::String(d.format("%Y-%m-%d").to_string())));
            }
        }
        if *ty == Type::TIME {
            if let Ok(t) = chrono::NaiveTime::from_sql(ty, raw) {
                return Ok(PgAnyValue(Value::String(t.format("%H:%M:%S").to_string())));
            }
        }
        if *ty == Type::UUID && raw.len() == 16 {
            if let Ok(u) = uuid::Uuid::from_slice(raw) {
                return Ok(PgAnyValue(Value::String(u.to_string())));
            }
        }
        if *ty == Type::JSON || *ty == Type::JSONB {
            if let Ok(v) = Value::from_sql(ty, raw) {
                return Ok(PgAnyValue(v));
            }
        }
        if *ty == Type::BYTEA {
            return Ok(PgAnyValue(Value::String(format!("0x{}", hex::encode(raw)))));
        }
        Ok(PgAnyValue(Value::String(bytes_to_utf8_or_hex(raw))))
    }

    fn from_sql_null(_ty: &Type) -> Result<Self, Box<dyn Error + Sync + Send>> {
        Ok(PgAnyValue(Value::Null))
    }

    fn accepts(_ty: &Type) -> bool {
        true
    }
}

pub(crate) fn row_val(row: &Row, idx: usize) -> Value {
    row.try_get::<_, PgAnyValue>(idx)
        .map(|v| v.0)
        .unwrap_or(Value::Null)
}

pub fn row_str(row: &Row, idx: usize) -> String {
    match row_val(row, idx) {
        Value::Null => String::new(),
        Value::String(s) => s,
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        other => other.to_string(),
    }
}

pub(crate) fn row_i64(row: &Row, idx: usize) -> i64 {
    match row_val(row, idx) {
        Value::Number(n) => n.as_i64().or_else(|| n.as_f64().map(|f| f as i64)).unwrap_or(0),
        Value::String(s) => s.trim().parse::<i64>().unwrap_or(0),
        Value::Bool(b) => i64::from(b),
        _ => 0,
    }
}

pub(crate) fn row_i32(row: &Row, idx: usize) -> i32 {
    row_i64(row, idx) as i32
}

pub(crate) fn row_bool(row: &Row, idx: usize) -> bool {
    match row_val(row, idx) {
        Value::Bool(b) => b,
        Value::Number(n) => n.as_i64().unwrap_or(0) != 0,
        Value::String(s) => matches!(s.trim().to_lowercase().as_str(), "t" | "true" | "1" | "yes"),
        _ => false,
    }
}

pub(crate) fn pg_sql_literal(v: &Value) -> String {
    match v {
        Value::Null => "NULL".to_string(),
        Value::Bool(b) => {
            if *b {
                "TRUE".to_string()
            } else {
                "FALSE".to_string()
            }
        }
        Value::Number(n) => n.to_string(),
        Value::String(s) => format!("'{}'", s.replace('\'', "''")),
        other => format!("'{}'", other.to_string().replace('\'', "''")),
    }
}

pub fn quote_pg_ident(s: &str) -> String {
    format!("\"{}\"", s.replace('"', "\"\""))
}

pub(crate) fn validate_pg_privileges(privileges: &str) -> Result<String, String> {
    let trimmed = privileges.trim();
    if trimmed.is_empty() {
        return Err("权限列表不能为空".to_string());
    }
    let parts: Vec<&str> = trimmed.split(',').map(|s| s.trim()).collect();
    let mut out = Vec::with_capacity(parts.len());
    for p in parts {
        if p.is_empty()
            || !p
                .chars()
                .all(|c| c.is_ascii_alphabetic() || c == ' ' || c == '_')
        {
            return Err(format!("非法的权限名称: {}", p));
        }
        out.push(p.to_ascii_uppercase());
    }
    Ok(out.join(", "))
}
