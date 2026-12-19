//! JSON lines that Cloud Logging parses as structured entries: `severity`, `message`,
//! `time`, source location, the enclosing span's fields, and event fields in camelCase.
//! <https://cloud.google.com/logging/docs/structured-logging>

use std::fmt;

use chrono::{SecondsFormat, Utc};
use serde::Serialize;
use serde_json::{Map, Value};
use tracing::{
    Event, Level, Subscriber,
    field::{Field, Visit},
};
use tracing_subscriber::{
    Layer,
    fmt::{
        FmtContext, FormatEvent, FormattedFields, MakeWriter,
        format::{JsonFields, Writer},
    },
    registry::{LookupSpan, SpanRef},
};

pub fn layer<S, W>(make_writer: W) -> impl Layer<S>
where
    S: Subscriber + for<'a> LookupSpan<'a>,
    W: for<'w> MakeWriter<'w> + 'static,
{
    tracing_subscriber::fmt::layer()
        .json()
        .event_format(CloudLoggingFormat)
        .with_writer(make_writer)
}

struct CloudLoggingFormat;

#[derive(Serialize)]
struct SourceLocation<'a> {
    file: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    line: Option<String>,
}

#[derive(Serialize)]
struct LogEntry<'a> {
    time: String,
    target: &'a str,
    severity: &'static str,
    #[serde(
        rename = "logging.googleapis.com/sourceLocation",
        skip_serializing_if = "Option::is_none"
    )]
    source_location: Option<SourceLocation<'a>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    span: Option<&'a Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    spans: Option<&'a [Value]>,
    #[serde(flatten)]
    fields: Map<String, Value>,
}

struct FmtIoWriter<'a, 'b>(&'a mut Writer<'b>);

impl std::io::Write for FmtIoWriter<'_, '_> {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        let s = std::str::from_utf8(buf).map_err(std::io::Error::other)?;
        self.0.write_str(s).map_err(std::io::Error::other)?;
        Ok(buf.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

fn collect_spans<S>(
    ctx: &FmtContext<'_, S, JsonFields>,
    event: &Event<'_>,
) -> (Option<Value>, Vec<Value>)
where
    S: Subscriber + for<'a> LookupSpan<'a>,
{
    let explicit_parent = event.parent().and_then(|id| ctx.span(id));
    let spans: Vec<Value> = ctx.lookup_current().map_or_else(Vec::new, |leaf| {
        leaf.scope().from_root().map(|s| span_json(&s)).collect()
    });
    let explicit_val = explicit_parent.map(|s| span_json(&s));
    (explicit_val, spans)
}

impl<S> FormatEvent<S, JsonFields> for CloudLoggingFormat
where
    S: Subscriber + for<'a> LookupSpan<'a>,
{
    fn format_event(
        &self,
        ctx: &FmtContext<'_, S, JsonFields>,
        mut writer: Writer<'_>,
        event: &Event<'_>,
    ) -> fmt::Result {
        let meta = event.metadata();
        let source_location = meta.file().map(|file| SourceLocation {
            file,
            line: meta.line().map(|l| l.to_string()),
        });

        let (explicit_span, spans_vec) = collect_spans(ctx, event);
        let span = explicit_span.as_ref().or_else(|| spans_vec.last());
        let spans = span.map(|_| spans_vec.as_slice());

        let mut fields = Map::new();
        event.record(&mut CamelCaseFields(&mut fields));

        let entry = LogEntry {
            time: Utc::now().to_rfc3339_opts(SecondsFormat::AutoSi, true),
            target: meta.target(),
            severity: severity(*meta.level()),
            source_location,
            span,
            spans,
            fields,
        };
        serde_json::to_writer(FmtIoWriter(&mut writer), &entry).map_err(|_| fmt::Error)?;
        writeln!(writer)
    }
}

fn severity(level: Level) -> &'static str {
    match level {
        Level::ERROR => "ERROR",
        Level::WARN => "WARNING",
        Level::INFO => "INFO",
        _ => "DEBUG",
    }
}

/// The span's fields as `JsonFields` recorded them, plus its `name`.
fn span_json<S>(span: &SpanRef<'_, S>) -> Value
where
    S: for<'a> LookupSpan<'a>,
{
    let mut fields = span
        .extensions()
        .get::<FormattedFields<JsonFields>>()
        .and_then(|f| serde_json::from_str::<Map<String, Value>>(f).ok())
        .unwrap_or_default();
    fields.insert("name".into(), span.name().into());
    Value::Object(fields)
}

struct CamelCaseFields<'a>(&'a mut Map<String, Value>);

impl CamelCaseFields<'_> {
    fn insert(&mut self, field: &Field, value: Value) {
        self.0.insert(camel_case(field.name()), value);
    }
}

impl Visit for CamelCaseFields<'_> {
    fn record_f64(&mut self, field: &Field, value: f64) {
        self.insert(field, value.into());
    }
    fn record_i64(&mut self, field: &Field, value: i64) {
        self.insert(field, value.into());
    }
    fn record_u64(&mut self, field: &Field, value: u64) {
        self.insert(field, value.into());
    }
    fn record_bool(&mut self, field: &Field, value: bool) {
        self.insert(field, value.into());
    }
    fn record_str(&mut self, field: &Field, value: &str) {
        self.insert(field, value.into());
    }
    fn record_debug(&mut self, field: &Field, value: &dyn fmt::Debug) {
        self.insert(field, format!("{value:?}").into());
    }
}

fn camel_case(snake: &str) -> String {
    let mut out = String::with_capacity(snake.len());
    let mut upper_next = false;
    for c in snake.chars() {
        if c == '_' {
            upper_next = !out.is_empty();
        } else if upper_next {
            out.extend(c.to_uppercase());
            upper_next = false;
        } else {
            out.push(c);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::camel_case;

    #[test]
    fn camel_cases_snake_field_names() {
        assert_eq!(camel_case("message"), "message");
        assert_eq!(camel_case("user_agent"), "userAgent");
        assert_eq!(camel_case("_private__name"), "privateName");
    }
}
