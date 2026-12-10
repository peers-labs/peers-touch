fn main() {
    prost_build::Config::new()
        .compile_protos(
            &["../../../domain/federation/federation_ledger.proto"],
            &["../../.."],
        )
        .expect("compile actual federation contract for conformance");
    println!("cargo:rerun-if-changed=../../../domain/federation/federation_ledger.proto");
}
