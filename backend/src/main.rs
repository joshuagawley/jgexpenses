use std::net::SocketAddr;

use tracing_subscriber::{EnvFilter, layer::SubscriberExt, util::SubscriberInitExt};

use jgexpenses_backend::{cloud_logging, config::AppConfig, routes::build_router, state::AppState};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let _ = dotenvy::dotenv();

    let logs = tracing_subscriber::registry()
        .with(EnvFilter::try_from_default_env().unwrap_or_else(|_| "info".into()));
    // Cloud Run always sets K_SERVICE; there, emit JSON that Cloud Logging parses
    // (severity, message, fields). Elsewhere keep human-readable output.
    if std::env::var_os("K_SERVICE").is_some() {
        logs.with(cloud_logging::layer(std::io::stdout)).init();
    } else {
        logs.with(tracing_subscriber::fmt::layer()).init();
    }

    let config = AppConfig::from_env()?;
    let addr = SocketAddr::from(([0, 0, 0, 0], config.port));
    let state = AppState::from_config(config).await?;
    state.fx_ingestor.spawn_startup_catchup();
    let due_state = state.clone();
    tokio::spawn(async move {
        match due_state.record_all_due(chrono::Utc::now()).await {
            Ok((groups, recorded)) if groups > 0 => {
                tracing::info!(
                    groups,
                    expenses = recorded.expenses,
                    settlements = recorded.settlements,
                    "recorded due items on startup"
                );
            }
            Ok(_) => {}
            Err(err) => {
                tracing::warn!(error = %err, "recording due items on startup failed");
            }
        }
    });

    let app = build_router(state);
    let listener = tokio::net::TcpListener::bind(addr).await?;
    tracing::info!(%addr, "jgexpenses backend listening");

    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;

    Ok(())
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
    tracing::info!("shutdown signal received");
}
