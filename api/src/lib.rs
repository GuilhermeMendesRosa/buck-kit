pub mod db;
pub mod domain;
pub mod http;

use axum::Router;
use sqlx::SqlitePool;

pub fn app(pool: SqlitePool) -> Router {
    let (router, _) = http::router().split_for_parts();
    router.with_state(pool)
}

pub fn openapi() -> utoipa::openapi::OpenApi {
    http::router().split_for_parts().1
}
