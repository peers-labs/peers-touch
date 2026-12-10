use std::io::{self, Write};
use std::path::PathBuf;

// This is the current Agent package consumed by native clients. The package
// remains authored only in model/domain/agent, including its imported types.
const AGENT_PROTOS: &[&str] = &[
    "agent.proto",
    "agent_config.proto",
    "agent_command.proto",
    "agent_search.proto",
    "browser_session.proto",
    "capability.proto",
    "evaluation.proto",
    "home.proto",
    "memory.proto",
    "package_catalog.proto",
    "provider.proto",
    "skill.proto",
    "terminal_session.proto",
    "turn_stream.proto",
];

fn main() {
    let proto_root = PathBuf::from("../../model");
    let mut output = io::stdout().lock();
    let protos: Vec<_> = AGENT_PROTOS
        .iter()
        .map(|name| proto_root.join("domain/agent").join(name))
        .collect();
    for path in &protos {
        assert!(path.is_file(), "required Agent proto is missing: {}", path.display());
    }
    // Imported contract changes must also invalidate the compiled projection.
    for directory in ["domain/agent", "domain/actor", "domain/provider_plugin"] {
        writeln!(output, "cargo:rerun-if-changed={}", proto_root.join(directory).display())
            .expect("emit Agent contract build input");
    }
    // The merged Agent provider contract imports the provider-plugin package.
    // Generate that closure inside this crate so the native Agent projection
    // stays self-contained instead of reaching into the desktop host crate.
    let provider_plugin_proto = proto_root.join("domain/provider_plugin/provider_plugin.proto");
    assert!(
        provider_plugin_proto.is_file(),
        "required Provider plugin proto is missing: {}",
        provider_plugin_proto.display()
    );
    // Two-step projection, matching the desktop build: first generate the
    // provider-plugin package itself, then compile the Agent closure with its
    // import extern-mapped to this crate's generated module.
    prost_build::Config::new()
        .compile_protos(&[provider_plugin_proto], &[&proto_root])
        .expect("compile provider plugin contract");
    prost_build::Config::new()
        .extern_path(".peers_touch.model.actor.v1", "::messaging_core::proto::actor")
        .extern_path(
            ".peers.provider_plugin.v1",
            "crate::proto::provider_plugin::v1",
        )
        .compile_protos(&protos, &[&proto_root])
        .expect("compile shared native Agent contracts");
}
