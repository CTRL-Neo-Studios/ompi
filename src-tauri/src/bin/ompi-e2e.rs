//! `cargo run --features e2e --bin ompi-e2e -- [--port N] [--workspace DIR] [--data DIR] [--agent DIR] [--model P/ID]`
//! Runs the e2e host (see `src/e2e.rs`). `bun run e2e` starts it with the Nuxt dev server.

use std::path::PathBuf;

fn main() {
    let tmp = std::env::temp_dir().join("ompi-e2e");
    let mut opts = ompi_lib::e2e::Options {
        port: 0,
        workspace: tmp.join("workspace"),
        data: tmp.join("data"),
        agent: tmp.join("agent"),
        model: "ollama/gemma4:latest".into(),
    };
    let mut args = std::env::args().skip(1);
    while let Some(flag) = args.next() {
        let value = args.next().unwrap_or_else(|| usage(&format!("{flag} needs a value")));
        match flag.as_str() {
            "--port" => opts.port = value.parse().unwrap_or_else(|_| usage("--port takes a number")),
            "--workspace" => opts.workspace = PathBuf::from(value),
            "--data" => opts.data = PathBuf::from(value),
            "--agent" => opts.agent = PathBuf::from(value),
            "--model" => opts.model = value,
            _ => usage(&format!("unknown flag {flag}")),
        }
    }
    // omp keeps sessions, logins and settings in its agent folder. The e2e host gives omp a
    // folder of its own, so test sessions never land in the user's store. Set before any thread
    // starts: omp discovery and every spawned omp inherit it.
    if let Err(e) = std::fs::create_dir_all(&opts.agent) {
        usage(&format!("{}: {e}", opts.agent.display()));
    }
    std::env::set_var("PI_CODING_AGENT_DIR", &opts.agent);
    let runtime = tokio::runtime::Runtime::new().expect("a tokio runtime");
    if let Err(e) = runtime.block_on(ompi_lib::e2e::serve(opts)) {
        eprintln!("ompi-e2e: {e}");
        std::process::exit(1);
    }
}

fn usage(msg: &str) -> ! {
    eprintln!("ompi-e2e: {msg}\nusage: ompi-e2e [--port N] [--workspace DIR] [--data DIR] [--agent DIR] [--model P/ID]");
    std::process::exit(2);
}
