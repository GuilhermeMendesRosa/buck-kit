//! Imprime o contrato OpenAPI: `cargo run --bin openapi > openapi.json`.

fn main() {
    println!(
        "{}",
        api::openapi().to_pretty_json().expect("serialize openapi")
    );
}
