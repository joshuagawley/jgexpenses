//! Request helpers shared by the route tests.

use std::fmt::Display;

use axum::{
    Router,
    body::Body,
    http::{Request, header::CONTENT_TYPE, request::Builder},
    response::Response,
};
use http_body_util::BodyExt;
use serde::de::DeserializeOwned;
use tower::ServiceExt;

fn request(method: &str, uri: impl AsRef<str>, user: impl Display) -> Builder {
    Request::builder()
        .method(method)
        .uri(uri.as_ref())
        .header("x-dev-user-id", user.to_string())
}

/// An anonymous GET.
pub async fn get(app: &Router, uri: &str) -> Response {
    let req = Request::builder().uri(uri).body(Body::empty()).unwrap();
    app.clone().oneshot(req).await.unwrap()
}

pub async fn send(
    app: &Router,
    method: &str,
    uri: impl AsRef<str>,
    user: impl Display,
) -> Response {
    let req = request(method, uri, user).body(Body::empty()).unwrap();
    app.clone().oneshot(req).await.unwrap()
}

pub async fn send_json(
    app: &Router,
    method: &str,
    uri: impl AsRef<str>,
    user: impl Display,
    body: impl Into<Body>,
) -> Response {
    let req = request(method, uri, user)
        .header(CONTENT_TYPE, "application/json")
        .body(body.into())
        .unwrap();
    app.clone().oneshot(req).await.unwrap()
}

pub async fn json<T: DeserializeOwned>(resp: Response) -> T {
    serde_json::from_slice(&resp.into_body().collect().await.unwrap().to_bytes()).unwrap()
}
