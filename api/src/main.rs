use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let url =
        std::env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite://buck-kit.db?mode=rwc".into());
    let pool = api::db::connect(&url).await.expect("open database");
    if let Some(key) = api::new_api_key_if_asked(&pool, std::env::args().nth(1)).await {
        return println!("{key}");
    }
    let addr = api::bind_addr(std::env::var("BIND_ADDR").ok());
    let listener = TcpListener::bind(&addr).await.expect("bind");
    println!("buck-kit api em http://{addr}");
    axum::serve(listener, api::app(pool)).await.expect("serve");
}
