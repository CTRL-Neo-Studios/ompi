//! `cargo run --features e2e --bin ompi-e2e -- [--port N] [--workspace DIR] [--data DIR] [--model P/ID]`
//! Runs the e2e host (see `src/e2e.rs`). `bun run e2e` starts it with the Nuxt dev server.

use std::path::PathBuf;

#[tokio::main]
async fn main() {
    let tmp = std::env::temp_dir().join("ompi-e2e");
    let mut opts = ompi_lib::e2e::Options {
        port: 0,
        workspace: tmp.join("workspace"),
        data: tmp.join("data"),
        model: "ollama/gemma4:latest".into(),
    };
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let value = args.next().unwrap_or_else(|| usage(&format!("{flag} needs a value")));
        match flag.as_str() {
            "--port" => opts.port = value.parse().unwrap_or_else(|_| usage("--port takes a number")),
            "--workspace" => opts.workspace = PathBuf::from(value),
            "--data" => opts.data = PathBuf::from(value),
            "--model" => opts.model = value,
            _ => usage(&format!("unknown flag {flag}")),
        }
    }
    if let Err(e) = ompi_lib::e2e::serve(opts).await {
        eprintln!("ompi-e2e: {e}");
        std::process::exit(1);
    }
}

fn usage(msg: &str) -> ! {
    eprintln!("ompi-e2e: {msg}\nusage: ompi-e2e [--port N] [--workspace DIR] [--data DIR] [--model P/ID]");
    std::process::exit(2);
}
