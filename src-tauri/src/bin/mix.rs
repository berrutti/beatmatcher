use std::path::{Path, PathBuf};

fn fail(message: &str) -> ! {
    eprintln!("{message}");
    std::process::exit(1);
}

fn bms_path_for(script: &Path) -> PathBuf {
    let name = script
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("mix");
    let stem = name
        .strip_suffix(".mix.json")
        .or_else(|| name.strip_suffix(".json"))
        .unwrap_or(name);
    script.with_file_name(format!("{stem}.bms"))
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let (script_path, render_path) = match args.as_slice() {
        [script] => (script, None),
        [script, flag, out] if flag == "--render" => (script, Some(out)),
        _ => fail("usage: mix <file.mix.json> [--render <out.wav|out.flac>]"),
    };

    let json = std::fs::read_to_string(script_path)
        .unwrap_or_else(|error| fail(&format!("{script_path}: {error}")));
    let compiled = app_lib::mix_script::compile(&json).unwrap_or_else(|error| fail(&error));
    let bms_path = bms_path_for(Path::new(script_path));
    std::fs::write(&bms_path, &compiled.bms)
        .unwrap_or_else(|error| fail(&format!("{}: {error}", bms_path.display())));

    for line in &compiled.summary {
        println!("{line}");
    }
    println!("wrote {}", bms_path.display());

    if let Some(out) = render_path {
        app_lib::mix_script::render(&compiled.bms, Path::new(out))
            .unwrap_or_else(|error| fail(&error));
        println!("rendered {out}");
    }
}
