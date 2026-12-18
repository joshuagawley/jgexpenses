//! JSON lines that Cloud Logging parses as structured entries: `severity`, `message`,
//! `time`, source location, the enclosing span's fields, and event fields in camelCase.
//! <https://cloud.google.com/logging/docs/structured-logging>

use std::fmt;

use chrono::{SecondsFormat, Utc};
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
        let mut entry = Map::new();
        entry.insert(
            "time".into(),
            Utc::now()
                .to_rfc3339_opts(SecondsFormat::AutoSi, true)
                .into(),
        );
        entry.insert("target".into(), meta.target().into());
        entry.insert("severity".into(), severity(*meta.level()).into());
        if let Some(file) = meta.file() {
            let mut location = Map::new();
            location.insert("file".into(), file.into());
            if let Some(line) = meta.line() {
                location.insert("line".into(), line.to_string().into());
            }
            entry.insert(
                "logging.googleapis.com/sourceLocation".into(),
                location.into(),
            );
        }

        let span = event
            .parent()
            .and_then(|id| ctx.span(id))
            .or_else(|| ctx.lookup_current());
        if let Some(span) = span {
            entry.insert("span".into(), span_json(&span));
            let spans = ctx.lookup_current().map_or_else(Vec::new, |leaf| {
                leaf.scope().from_root().map(|s| span_json(&s)).collect()
            });
            entry.insert("spans".into(), Value::Array(spans));
        }

        event.record(&mut CamelCaseFields(&mut entry));
        let line = serde_json::to_string(&entry).map_err(|_| fmt::Error)?;
        writeln!(writer, "{line}")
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
