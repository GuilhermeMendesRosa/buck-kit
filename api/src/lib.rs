pub mod auth;
pub mod db;
pub mod domain;
pub mod http;
pub mod mcp;

use axum::Router;
use axum::middleware::from_fn_with_state;
use sqlx::SqlitePool;

/// Rotas protegidas pela API key (ADR 0014), o MCP em `/mcp` (ADR 0018) e as abertas
/// (`/api/health`).
pub fn app(pool: SqlitePool) -> Router {
    let (protected, _) = http::router().split_for_parts();
    let protected = protected
        .nest_service("/mcp", mcp::service(pool.clone()))
        .route_layer(from_fn_with_state(pool.clone(), auth::require_api_key));
    let (public, _) = http::public_router().split_for_parts();
    protected.merge(public).with_state(pool)
}

/// `api create-api-key` cria uma key nova (e devolve) em vez de subir o servidor.
pub async fn new_api_key_if_asked(pool: &SqlitePool, first_arg: Option<String>) -> Option<String> {
    if first_arg.as_deref() != Some("create-api-key") {
        return None;
    }
    Some(auth::create_api_key(pool).await.expect("create api key"))
}

/// Endereço do servidor: `BIND_ADDR` ou, no dev, `127.0.0.1:3000`.
pub fn bind_addr(env: Option<String>) -> String {
    env.unwrap_or_else(|| "127.0.0.1:3000".to_owned())
}

pub fn openapi() -> utoipa::openapi::OpenApi {
    http::router()
        .merge(http::public_router())
        .split_for_parts()
        .1
}
