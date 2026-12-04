//! Autenticação por API key (ADR 0014). O banco guarda só o hash da key.

use axum::extract::{Request, State};
use axum::http::StatusCode;
use axum::http::header::AUTHORIZATION;
use axum::middleware::Next;
use axum::response::{IntoResponse, Response};
use sha2::{Digest, Sha256};
use sqlx::SqlitePool;

use crate::db;
use crate::http::ApiError;

/// SHA-256 da key, em hexadecimal minúsculo.
pub fn hash(key: &str) -> String {
    Sha256::digest(key.as_bytes())
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

/// Gera uma key nova (32 bytes aleatórios do SQLite, em hexadecimal), grava o hash e
/// devolve a key. É a única vez que a key aparece em claro.
pub async fn create_api_key(pool: &SqlitePool) -> Result<String, sqlx::Error> {
    let key: String = sqlx::query_scalar("SELECT lower(hex(randomblob(32)))")
        .fetch_one(pool)
        .await?;
    db::insert_api_key(pool, &hash(&key)).await?;
    Ok(key)
}

fn bearer(request: &Request) -> Option<&str> {
    request
        .headers()
        .get(AUTHORIZATION)?
        .to_str()
        .ok()?
        .strip_prefix("Bearer ")
}

/// Middleware: deixa passar só quem manda `Authorization: Bearer <key>` com uma key
/// cadastrada. Sem isso, 401.
pub async fn require_api_key(
    State(pool): State<SqlitePool>,
    request: Request,
    next: Next,
) -> Response {
    let Some(key) = bearer(&request) else {
        return StatusCode::UNAUTHORIZED.into_response();
    };
    match db::api_key_exists(&pool, &hash(key)).await {
        Ok(true) => next.run(request).await,
        Ok(false) => StatusCode::UNAUTHORIZED.into_response(),
        Err(error) => ApiError::Database(error).into_response(),
    }
}
