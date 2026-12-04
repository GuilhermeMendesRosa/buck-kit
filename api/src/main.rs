use tokio::net::TcpListener;

#[tokio::main]
async fn main() {
    let url =
        std::env::var("DATABASE_URL").unwrap_or_else(|_| "sqlite://buck-kit.db?mode=rwc".into());
    let pool = api::db::connect(&url).await.expect("open database");
    let listener = TcpListener::bind("127.0.0.1:3000")
        .await
        .expect("bind 127.0.0.1:3000");
    println!("buck-kit api em http://127.0.0.1:3000");
    axum::serve(listener, api::app(pool)).await.expect("serve");
}
