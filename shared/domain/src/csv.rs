//! RFC 4180 CSV reading shared by bank statement and Splitwise imports.

#[derive(Debug, Clone, Copy, PartialEq, Eq, thiserror::Error)]
#[error("unterminated quote in CSV")]
pub struct UnterminatedQuote;

/// Splits `input` into rows of fields, dropping rows whose fields are all blank.
pub fn parse_rfc4180(input: &str) -> Result<Vec<Vec<String>>, UnterminatedQuote> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut field = String::new();
    let mut chars = input.chars().peekable();
    let mut in_quotes = false;

    while let Some(ch) = chars.next() {
        if in_quotes {
            if ch == '"' {
                if chars.peek() == Some(&'"') {
                    chars.next();
                    field.push('"');
                } else {
                    in_quotes = false;
                }
            } else {
                field.push(ch);
            }
            continue;
        }
        match ch {
            '"' if field.is_empty() => in_quotes = true,
            ',' => row.push(std::mem::take(&mut field)),
            '\r' => {
                if chars.peek() == Some(&'\n') {
                    chars.next();
                }
                finish_csv_row(&mut rows, &mut row, &mut field);
            }
            '\n' => finish_csv_row(&mut rows, &mut row, &mut field),
            other => field.push(other),
        }
    }
    if in_quotes {
        return Err(UnterminatedQuote);
    }
    if !field.is_empty() || !row.is_empty() {
        finish_csv_row(&mut rows, &mut row, &mut field);
    }
    Ok(rows)
}

fn finish_csv_row(rows: &mut Vec<Vec<String>>, row: &mut Vec<String>, field: &mut String) {
    row.push(std::mem::take(field));
    if row.iter().any(|cell| !cell.trim().is_empty()) {
        rows.push(std::mem::take(row));
    } else {
        row.clear();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_quoted_fields_and_skips_blank_rows() {
        let input = "a,b\r\n\n,,\n\"x, y\",\"say \"\"hi\"\"\"\nlast,row";
        assert_eq!(
            parse_rfc4180(input).unwrap(),
            vec![
                vec!["a".to_owned(), "b".to_owned()],
                vec!["x, y".to_owned(), "say \"hi\"".to_owned()],
                vec!["last".to_owned(), "row".to_owned()],
            ]
        );
        assert_eq!(parse_rfc4180("\"open,1"), Err(UnterminatedQuote));
    }
}
